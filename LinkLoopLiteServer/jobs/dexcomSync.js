/**
 * dexcomSync.js
 * Background cron job — runs every 3 minutes, syncs all connected Dexcom users.
 */

const cron   = require('node-cron');
const axios  = require('axios');
const User   = require('../models/User');
const GlucoseReading = require('../models/GlucoseReading');
const { isShareBackedOff, shouldAttemptShareSync, SHARE_AUTO_DISCONNECTED_QUERY } = require('./dexcomShareProvider');
const { getProvider } = require('./providers');
const { track, EVENTS } = require('../services/analytics');
const { checkGlucoseAlert } = require('./alertChecker');
const { sendComplicationUpdate } = require('../services/complicationPush');
const { encryptCredential, decryptCredential, isCurrentCredential } = require('../services/credentialVault');
const { refreshTokenIfNeeded } = require('../utils/dexcomOAuth');

const DEXCOM_CLIENT_ID     = process.env.DEXCOM_CLIENT_ID;
const DEXCOM_CLIENT_SECRET = process.env.DEXCOM_CLIENT_SECRET;
const DEXCOM_USE_SANDBOX   = process.env.DEXCOM_USE_SANDBOX === 'true';

const DEXCOM_BASE = DEXCOM_USE_SANDBOX
  ? 'https://sandbox-api.dexcom.com'
  : 'https://api.dexcom.com';

// Dexcom v3 requires exactly YYYY-MM-DDThh:mm:ss — no Z, no milliseconds
const formatDate = (d) => d.toISOString().slice(0, 19);

const TREND_MAP = {
  doubleUp:       'rising_fast',
  singleUp:       'rising',
  fortyFiveUp:    'rising',
  flat:           'stable',
  fortyFiveDown:  'falling',
  singleDown:     'falling',
  doubleDown:     'falling_fast',
  none:           'stable',
  notComputable:  'stable',
  rateOutOfRange: 'stable',
  unknown:        'stable',
};

const TREND_ARROW_MAP = {
  doubleUp:       '↑↑',
  singleUp:       '↑',
  fortyFiveUp:    '↗',
  flat:           '→',
  fortyFiveDown:  '↘',
  singleDown:     '↓',
  doubleDown:     '↓↓',
  none:           '→',
  notComputable:  '→',
  rateOutOfRange: '→',
  unknown:        '→',
};

// Token refresh lives in utils/dexcomOAuth.js (audit P1-4): one shared
// single-flight helper used by both this job and routes/dexcom.js.

// ── Sync one user ──────────────────────────────────────────────────
// Dispatch goes through the CGM provider registry (overhaul C1,
// jobs/providers): Share first, OAuth as fallback — the same order,
// the same per-user isolation, and the same alert + complication side
// effects as the pre-refactor combined function. Only the "call the
// provider" step changed; the cron below still owns user selection.
async function syncUser(user) {
  // ── Try Dexcom Share first (real-time, no delay) ──────────────
  // Circuit breaker (audit P1-3): while a Share auth-failure backoff is
  // running, skip the Share attempt entirely (the provider also checks
  // itself) and let the OAuth fallback below run if it is connected.
  // shouldAttemptShareSync also covers users the server auto-disconnected
  // on a transient Dexcom failure (stored credentials + recorded backoff);
  // intentional disconnects and explicit credential rejections are excluded.
  if (shouldAttemptShareSync(user) && isShareBackedOff(user)) {
    console.log(`[DexcomShare] Skipping user ${user._id} — Share backoff in effect`);
  } else if (shouldAttemptShareSync(user)) {
    try {
      const result = await getProvider('dexcom-share').syncUser(user);
      if (result !== null) {
        track(EVENTS.SYNC_SUCCESS, { provider: 'dexcom-share' });
        if (result.synced > 0) {
          console.log(`[DexcomShare] Synced ${result.synced} new reading(s) for user ${user._id}`);
          // Auto-check alerts for the latest reading
          if (result.latestValue) {
            checkGlucoseAlert(user._id, result.latestValue).catch(err =>
              console.error(`[DexcomShare] Alert check failed for user ${user._id}:`, err.message));
          }
          // Push fresh value to watch complications (budget-aware)
          sendComplicationUpdate(user._id).catch(err =>
            console.error(`[DexcomShare] Complication push failed for user ${user._id}:`, err.message));
        }
        return; // Share succeeded — skip Individual Access API
      }
    } catch (err) {
      track(EVENTS.SYNC_FAILURE, { provider: 'dexcom-share' });
      console.error(`[DexcomShare] Sync failed for user ${user._id}:`, err.response?.data || err.message);
      // Fall through to Individual Access API below
    }
  }

  // ── Fall back to Individual Access API (OAuth, ~3h delay) ─────
  const oauthResult = await getProvider('dexcom-oauth').syncUser(user);
  if (oauthResult === null) {
    console.log(`[DexcomSync] Skipping user ${user._id} — token invalid/expired`);
    return;
  }
  if (oauthResult.failed) {
    track(EVENTS.SYNC_FAILURE, { provider: 'dexcom-oauth' });
    return;
  }
  track(EVENTS.SYNC_SUCCESS, { provider: 'dexcom-oauth' });
  if (oauthResult.synced > 0) {
    // Auto-check alerts for the most recent synced reading
    checkGlucoseAlert(user._id, oauthResult.latestValue).catch(err =>
      console.error(`[DexcomSync] Alert check failed for user ${user._id}:`, err.message));
    // Push fresh value to watch complications (budget-aware)
    sendComplicationUpdate(user._id).catch(err =>
      console.error(`[DexcomSync] Complication push failed for user ${user._id}:`, err.message));
  }
}

// ── Dexcom OAuth (Individual Access API) sync for one user ────────
// Extracted verbatim from the old combined syncUser (overhaul C1) so the
// dexcom-oauth provider adapter (jobs/providers/dexcomOAuth.js) can call
// it. Behavior is unchanged: alerts and complication pushes are NOT done
// here — the caller (syncUser below) fires them from the returned
// latestValue, exactly where the combined function fired them before.
// Returns null when the OAuth token is invalid/expired (caller skips),
// otherwise { synced, latestValue, failed? }.
async function syncUserViaOAuth(user) {
  const tokenValid = await refreshTokenIfNeeded(user);
  if (!tokenValid) {
    return null; // token invalid/expired — the caller logs the skip
  }

  const endDate = new Date();
  let startDate;

  // Dexcom Individual Access API has a ~3-hour data delay vs the Follow app
  // (Follow uses direct push; the pull API lags behind). Always look back 3 hours
  // so we never miss readings. Dedup logic below prevents double inserts.
  if (user.dexcom.lastSync) {
    startDate = new Date(user.dexcom.lastSync);
    // Always roll back 3 hours to account for Dexcom API delay
    startDate.setHours(startDate.getHours() - 3);
    // Don't look back more than 24 hours
    const maxLookback = new Date(endDate);
    maxLookback.setHours(maxLookback.getHours() - 24);
    if (startDate < maxLookback) startDate = maxLookback;
  } else {
    // First auto-sync — last 3 hours
    startDate = new Date(endDate);
    startDate.setHours(startDate.getHours() - 3);
  }

  try {
    const startStr = formatDate(startDate);
    const endStr   = formatDate(endDate);
    console.log(`[DexcomSync] user ${user._id} querying ${startStr} → ${endStr}`);

    const accessToken = isCurrentCredential(user.dexcom.accessToken)
      ? decryptCredential(user.dexcom.accessToken)
      : user.dexcom.accessToken;
    if (!isCurrentCredential(user.dexcom.accessToken)) {
      user.dexcom.accessToken = encryptCredential(accessToken);
      if (user.dexcom.refreshToken && !isCurrentCredential(user.dexcom.refreshToken)) {
        user.dexcom.refreshToken = encryptCredential(user.dexcom.refreshToken);
      }
      await user.save();
    }

    const egvResponse = await axios.get(`${DEXCOM_BASE}/v3/users/self/egvs`, {
      params: { startDate: startStr, endDate: endStr },
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15000,
    });

    const records = egvResponse.data?.records || [];
    console.log(`[DexcomSync] user ${user._id} got ${records.length} record(s) from Dexcom`);
    if (records.length === 0) {
      user.dexcom.lastSync = endDate;
      await user.save();
      return { synced: 0, latestValue: null };
    }

    // Dedup against existing readings
    const existingReadings = await GlucoseReading.find({
      userId: user._id,
      source: 'dexcom',
      timestamp: { $gte: startDate },
    }).select('timestamp');
    const existingTimestamps = new Set(existingReadings.map(r => r.timestamp.toISOString()));

    const newReadings = [];
    for (const record of records) {
      const value = record.value;
      if (value == null || value < 20 || value > 600) continue;

      // Dexcom returns systemTime without Z — force UTC parse
      const rawTime  = record.systemTime?.endsWith('Z') ? record.systemTime : record.systemTime + 'Z';
      const timestamp = new Date(rawTime);
      if (existingTimestamps.has(timestamp.toISOString())) continue;

      newReadings.push({
        userId:    user._id,
        value:     Math.round(value),
        unit:      'mg/dL',
        trend:     TREND_MAP[record.trend]       || 'stable',
        trendArrow: TREND_ARROW_MAP[record.trend] || '→',
        source:    'dexcom',
        notes:     '',
        timestamp,
      });
    }

    let latestValue = null;
    if (newReadings.length > 0) {
      await GlucoseReading.insertMany(newReadings);
      console.log(`[DexcomSync] Synced ${newReadings.length} new reading(s) for user ${user._id}`);
      latestValue = newReadings.reduce((a, b) => (new Date(a.timestamp) > new Date(b.timestamp) ? a : b)).value;
    }

    user.dexcom.lastSync = endDate;
    user.lastActive = endDate; // track overall last sync as activity
    await user.save();

    return { synced: newReadings.length, latestValue };
  } catch (err) {
    console.error(`[DexcomSync] Sync failed for user ${user._id}:`, err.response?.data || err.message);
    return { synced: 0, latestValue: null, failed: true };
  }
}


// ── Main cron job — every 3 minutes ───────────────────────────────
function startDexcomSyncJob() {
  cron.schedule('*/3 * * * *', async () => {
    console.log('[DexcomSync] Running scheduled sync...');
    try {
      // Find all users with either Dexcom connection active
      const users = await User.find({
        $or: [
          { 'dexcom.connected': true },
          { 'dexcomShare.connected': true },
          // Safe automatic recovery: auto-disconnected Share users whose
          // credentials are still stored (backoff enforced per user above).
          SHARE_AUTO_DISCONNECTED_QUERY,
        ]
      });
      if (users.length === 0) {
        console.log('[DexcomSync] No connected users, skipping.');
        return;
      }
      console.log(`[DexcomSync] Syncing ${users.length} user(s)...`);
      await Promise.allSettled(users.map(syncUser));
      console.log('[DexcomSync] Scheduled sync complete.');
    } catch (err) {
      console.error('[DexcomSync] Cron job error:', err.message);
    }
  });

  console.log('⏱  Dexcom auto-sync cron job started (every 3 minutes)');
}

module.exports = { startDexcomSyncJob, syncUser, syncUserViaOAuth };
