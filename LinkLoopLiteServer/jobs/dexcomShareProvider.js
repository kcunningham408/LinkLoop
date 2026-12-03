/**
 * dexcomShareProvider.js
 *
 * Implements the Dexcom Share API — the same real-time feed used by the
 * Dexcom Follow app and apps like GlucoseBar / xDrip / Nightscout.
 *
 * Flow:
 *   username + password → accountId → sessionId → glucose readings (real-time, no delay)
 *
 * Reference: https://github.com/t1dtools/GlucoseBar  (DexcomShare.swift)
 *            https://github.com/gagebenne/pydexcom
 */

const axios = require('axios');
const { encryptCredential, decryptCredential, isCurrentCredential } = require('../services/credentialVault');

// Hardcoded Dexcom application ID (public, used by all third-party apps)
const DEXCOM_APPLICATION_ID = 'd89443d2-327c-4a6f-89e5-496bbb0317db';

const SHARE_SERVERS = {
  us:  'https://share2.dexcom.com/ShareWebServices/Services',
  ous: 'https://shareous1.dexcom.com/ShareWebServices/Services',
};

const TREND_MAP = {
  None:             'stable',
  DoubleUp:         'rising_fast',
  SingleUp:         'rising',
  FortyFiveUp:      'rising',
  Flat:             'stable',
  FortyFiveDown:    'falling',
  SingleDown:       'falling',
  DoubleDown:       'falling_fast',
  'NOT COMPUTABLE': 'stable',
  'RATE OUT OF RANGE': 'stable',
};

const TREND_ARROW_MAP = {
  None:             '→',
  DoubleUp:         '↑↑',
  SingleUp:         '↑',
  FortyFiveUp:      '↗',
  Flat:             '→',
  FortyFiveDown:    '↘',
  SingleDown:       '↓',
  DoubleDown:       '↓↓',
  'NOT COMPUTABLE': '→',
  'RATE OUT OF RANGE': '→',
};

// ── Share circuit breaker (audit P1-3) ────────────────────────────
// Consecutive Share auth failures back off 5 min -> 15 min -> 60 min
// (capped). While shareNextRetryAt is in the future, sync attempts for
// the user are skipped cheaply. Any successful Share fetch resets the
// state. State persists on the user's dexcomShare subdocument; older
// documents (and test fakes) without the fields are treated as
// count 0 / no backoff.
const SHARE_BACKOFF_MS = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];
const SHARE_EMPTY_REAUTH_INTERVAL_MS = 60 * 60 * 1000; // at most one empty-triggered re-login per hour

function shareBackoffMs(failureCount) {
  const count = Number.isFinite(failureCount) ? Math.floor(failureCount) : 1;
  const idx = Math.min(Math.max(count, 1) - 1, SHARE_BACKOFF_MS.length - 1);
  return SHARE_BACKOFF_MS[idx];
}

function isShareBackedOff(user, now = Date.now()) {
  const next = user?.dexcomShare?.shareNextRetryAt;
  return !!(next && new Date(next).getTime() > now);
}

// Record one consecutive auth failure on the subdocument (in memory;
// the caller's next save persists it, and failure paths below save).
function noteShareAuthFailure(user) {
  if (!user || typeof user !== 'object') return 0;
  if (!user.dexcomShare) user.dexcomShare = {};
  const stored = Number(user.dexcomShare.shareFailureCount);
  const count = (Number.isFinite(stored) ? stored : 0) + 1;
  user.dexcomShare.shareFailureCount = count;
  user.dexcomShare.shareNextRetryAt = new Date(Date.now() + shareBackoffMs(count));
  return count;
}

function resetShareFailureState(user) {
  if (user.dexcomShare && (user.dexcomShare.shareFailureCount || user.dexcomShare.shareNextRetryAt)) {
    user.dexcomShare.shareFailureCount = 0;
    user.dexcomShare.shareNextRetryAt = null;
  }
}

// New credentials use authenticated AES-256-GCM encryption. The legacy XOR
// decoder exists only so installed users can migrate without reconnecting.
function encryptPassword(plaintext) {
  return encryptCredential(plaintext);
}

function decryptPassword(encrypted) {
  if (isCurrentCredential(encrypted)) return decryptCredential(encrypted);

  const key = process.env.JWT_SECRET;
  if (!key) throw new Error('JWT_SECRET is required to migrate a legacy Dexcom credential');
  const raw = Buffer.from(encrypted, 'base64').toString('binary');
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return result;
}

// ── Step 1: username + password → accountId ───────────────────────
async function getAccountId(username, password, region = 'us') {
  const baseUrl = SHARE_SERVERS[region] || SHARE_SERVERS.us;
  const url = `${baseUrl}/General/AuthenticatePublisherAccount`;

  const response = await axios.post(url, {
    accountName:   username,
    password:      password,
    applicationId: DEXCOM_APPLICATION_ID,
  }, {
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    timeout: 15000,
  });

  // Returns a quoted UUID string: "\"xxxxxxxx-xxxx-...\""
  if (typeof response.data !== 'string') {
    throw new Error('Invalid accountId returned from Dexcom Share');
  }
  const accountId = response.data.replace(/"/g, '').trim();
  if (!accountId || accountId.length < 10) {
    throw new Error('Invalid accountId returned from Dexcom Share');
  }
  return accountId;
}

// ── Step 2: accountId + password → sessionId ─────────────────────
async function getSessionId(accountId, password, region = 'us') {
  const baseUrl = SHARE_SERVERS[region] || SHARE_SERVERS.us;
  const url = `${baseUrl}/General/LoginPublisherAccountById`;

  const response = await axios.post(url, {
    accountId:     accountId,
    password:      password,
    applicationId: DEXCOM_APPLICATION_ID,
  }, {
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    timeout: 15000,
  });

  if (typeof response.data !== 'string') {
    throw new Error('Invalid sessionId returned from Dexcom Share');
  }
  const sessionId = response.data.replace(/"/g, '').trim();
  if (!sessionId || sessionId.length < 10) {
    throw new Error('Invalid sessionId returned from Dexcom Share');
  }
  return sessionId;
}

// ── Step 3: sessionId → real-time glucose readings ────────────────
// minutes: how far back to look (max 1440 = 24h)
// maxCount: max readings to return (288 = 24h at 5-min intervals)
async function fetchShareReadings(sessionId, region = 'us', minutes = 180, maxCount = 36) {
  const baseUrl = SHARE_SERVERS[region] || SHARE_SERVERS.us;
  const url = `${baseUrl}/Publisher/ReadPublisherLatestGlucoseValues`;

  const response = await axios.post(url, {
    sessionId,
    minutes,
    maxCount,
  }, {
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    timeout: 15000,
  });

  return response.data || [];
}

// ── Parse raw Share records into our GlucoseReading shape ─────────
function parseShareRecords(records, userId) {
  const readings = [];
  if (!Array.isArray(records)) return readings;

  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    const value = record.Value;
    if (value == null || !Number.isFinite(Number(value)) || value < 20 || value > 600) continue;

    // WT is a .NET JSON date: "/Date(1234567890000-0800)/" — extract only the ms part
    let timestamp;
    try {
      const ms = parseInt(record.WT.replace(/.*Date\((\d+)[^)]*\).*/, '$1'), 10);
      timestamp = new Date(ms);
    } catch {
      continue;
    }

    if (isNaN(timestamp.getTime())) continue;

    readings.push({
      userId,
      value:      Math.round(value),
      unit:       'mg/dL',
      trend:      TREND_MAP[record.Trend]       || 'stable',
      trendArrow: TREND_ARROW_MAP[record.Trend] || '→',
      source:     'dexcom',
      notes:      '',
      timestamp,
    });
  }

  return readings;
}

// ── Full sync for one user via Share API ──────────────────────────
// Returns { synced: N } on success, throws on hard error.
async function syncUserViaShare(user, GlucoseReading) {
  if (!user.dexcomShare?.connected || !user.dexcomShare?.username || !user.dexcomShare?.passwordEncrypted) {
    return null; // Not configured — caller should fall back to Individual Access API
  }

  // Circuit breaker: skip cheaply while a previous auth-failure backoff
  // is running. Non-null (and no throw) so the cron does not fall through
  // to the OAuth API on the strength of a Share skip alone.
  if (isShareBackedOff(user)) {
    return { synced: 0, skipped: 'share-backoff' };
  }

  const password = decryptPassword(user.dexcomShare.passwordEncrypted);
  const region   = user.dexcomShare.region || 'us';

  // Transparent one-time migration from the legacy reversible format.
  if (!isCurrentCredential(user.dexcomShare.passwordEncrypted)) {
    user.dexcomShare.passwordEncrypted = encryptPassword(password);
    await user.save();
  }

  // ── Helper: full re-auth (both accountId + sessionId) ──────────
  // Called when the stored session is stale, e.g. after a sensor change,
  // app reinstall, or Dexcom-side session expiry.
  async function fullReAuth() {
    console.log(`[DexcomShare] Full re-auth for user ${user._id}...`);
    const newAccountId = await getAccountId(user.dexcomShare.username, password, region);
    user.dexcomShare.accountId = newAccountId;
    const newSessionId = await getSessionId(newAccountId, password, region);
    user.dexcomShare.sessionId = newSessionId;
    await user.save();
    return { accountId: newAccountId, sessionId: newSessionId };
  }

  // Re-authenticate if we don't have a valid sessionId
  let { accountId, sessionId } = user.dexcomShare;

  try {
    if (!accountId) {
      console.log(`[DexcomShare] Getting accountId for user ${user._id}`);
      accountId = await getAccountId(user.dexcomShare.username, password, region);
      user.dexcomShare.accountId = accountId;
    }

    if (!sessionId) {
      console.log(`[DexcomShare] Getting sessionId for user ${user._id}`);
      sessionId = await getSessionId(accountId, password, region);
      user.dexcomShare.sessionId = sessionId;
    }
  } catch (err) {
    // A failed credential login is an auth failure: count it toward the
    // circuit breaker and persist before surfacing the error.
    noteShareAuthFailure(user);
    await user.save();
    throw err;
  }

  // Fetch last 24h of readings — use full day window since Share API can return empty
  // for smaller windows intermittently. maxCount=288 = 24h at 5-min intervals.
  // Dedup below prevents double inserts.
  let rawRecords;
  try {
    rawRecords = await fetchShareReadings(sessionId, region, 1440, 288);
  } catch (err) {
    const code = err.response?.data?.Code;
    const status = err.response?.status;
    // Session or account expired / invalid — full re-auth and retry once.
    // This commonly happens after a sensor change, app reinstall, or long idle period.
    // Dexcom can return various error codes: SessionIdNotFound, SessionNotValid,
    // AccountIdNotFound, InvalidArgument, or just a 500/401.
    if (code === 'SessionIdNotFound' || code === 'SessionNotValid' ||
        code === 'AccountIdNotFound' || code === 'InvalidArgument' ||
        status === 401 || status === 500) {
      console.log(`[DexcomShare] Session/account invalid for user ${user._id} (code=${code}, status=${status}), full re-auth...`);
      try {
        ({ accountId, sessionId } = await fullReAuth());
        rawRecords = await fetchShareReadings(sessionId, region, 1440, 288);
      } catch (retryErr) {
        console.error(`[DexcomShare] Re-auth retry also failed for user ${user._id}:`, retryErr.response?.data || retryErr.message);
        // Clear stale session so next cron cycle starts fresh
        user.dexcomShare.sessionId = null;
        user.dexcomShare.accountId = null;
        // Re-auth with the stored credentials failed — the Dexcom password
        // is wrong or was changed. Mark disconnected (mirrors the OAuth
        // path in dexcomSync.js) so the app shows it and the cron stops
        // attempting Dexcom logins every cycle until the user reconnects.
        user.dexcomShare.connected = false;
        noteShareAuthFailure(user);
        await user.save();
        throw retryErr;
      }
    } else {
      // Unknown error — clear stale session so next cycle retries cleanly
      user.dexcomShare.sessionId = null;
      await user.save();
      throw err;
    }
  }

  // The Share API answered (initial fetch or the re-auth retry): the
  // consecutive-auth-failure streak is over.
  resetShareFailureState(user);

  // Empty result can also mean a silently-expired session (common after sensor
  // change — the old session returns [] instead of an error). Full re-auth once.
  if (!rawRecords || rawRecords.length === 0) {
    // A full credential re-login triggered by an empty result may happen
    // at most once per hour per user; later empty results just report 0.
    const lastEmptyReauth = user.dexcomShare.shareLastEmptyReauthAt
      ? new Date(user.dexcomShare.shareLastEmptyReauthAt).getTime() : 0;
    if (Date.now() - lastEmptyReauth < SHARE_EMPTY_REAUTH_INTERVAL_MS) {
      user.dexcomShare.lastSync = new Date();
      await user.save();
      return { synced: 0 };
    }
    console.log(`[DexcomShare] Empty result for user ${user._id}, forcing full re-auth...`);
    user.dexcomShare.shareLastEmptyReauthAt = new Date();
    try {
      ({ accountId, sessionId } = await fullReAuth());
      rawRecords = await fetchShareReadings(sessionId, region, 1440, 288);
    } catch (retryErr) {
      console.error(`[DexcomShare] Re-auth on empty also failed for user ${user._id}:`, retryErr.response?.data || retryErr.message);
      // If the new sensor is still in warmup, Dexcom legitimately returns nothing.
      // Save what we have and let the next cron cycle try again.
      noteShareAuthFailure(user);
      user.dexcomShare.lastSync = new Date();
      await user.save();
      return { synced: 0 };
    }
  }

  await user.save();

  if (!rawRecords || rawRecords.length === 0) {
    user.dexcomShare.lastSync = new Date();
    await user.save();
    return { synced: 0 };
  }

  // Dedup against existing readings — use 24h window to catch anything already stored
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const existing = await GlucoseReading.find({
    userId: user._id,
    source: 'dexcom',
    timestamp: { $gte: cutoff },
  }).select('timestamp');

  // Round timestamps to nearest second for comparison (Share has ms precision, DB may not)
  const existingSet = new Set(existing.map(r => {
    const d = new Date(r.timestamp);
    d.setMilliseconds(0);
    return d.toISOString();
  }));

  const newReadings = parseShareRecords(rawRecords, user._id)
    .filter(r => {
      const rounded = new Date(r.timestamp);
      rounded.setMilliseconds(0);
      return !existingSet.has(rounded.toISOString());
    });

  if (newReadings.length > 0) {
    await GlucoseReading.insertMany(newReadings);
  }

  user.dexcomShare.lastSync = new Date();
  await user.save();

  // Return the most recent value so callers can trigger alert checks
  const latestValue = newReadings.length > 0
    ? newReadings.reduce((a, b) => (new Date(a.timestamp) > new Date(b.timestamp) ? a : b)).value
    : null;

  return { synced: newReadings.length, latestValue };
}

module.exports = {
  shareBackoffMs,
  noteShareAuthFailure,
  resetShareFailureState,
  isShareBackedOff,
  encryptPassword,
  decryptPassword,
  getAccountId,
  getSessionId,
  fetchShareReadings,
  parseShareRecords,
  syncUserViaShare,
};
