/**
 * tandemSync.js — server-side Tandem Source pump sync (2026-12-08).
 *
 * Why: the phone only fetched Tandem while Home or the Pump screen was
 * open, so the Circle's and the watch's pump data went stale whenever the
 * warrior's app was closed. This job keeps PumpStatus current every few
 * minutes for every user who stored Tandem credentials (PUT /api/pump/
 * tandem), the way jobs/dexcomSync.js already does for glucose.
 *
 * Per user:
 *   - A sign-in session {token, pumperId, expiresAt} is cached in memory
 *     and reused until 5 minutes before expiry; Tandem has no refresh
 *     token, so renewal is a fresh sign-in with the stored password.
 *   - 401 on the data call: renew once and retry.
 *   - Definitive invalid credentials: disconnect, erase the password,
 *     record lastError so the app can ask the warrior to reconnect.
 *   - Network / WAF / no-data: exponential backoff via nextRetryAt
 *     (2, 4, 8 … 60 min), credentials kept.
 *
 * The snapshot is written through services/pumpStatusStore (same
 * whitelist and newer-wins rule as the phone publish path), so the watch
 * and Circle read it from GET /api/pump/status exactly as before.
 */
const cron = require('node-cron');
const User = require('../models/User');
const tandem = require('../services/tandem/tandemClient');
const { savePumpStatus } = require('../services/pumpStatusStore');
const { decryptCredential } = require('../services/credentialVault');

const RENEW_MARGIN_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MIN = 60;
const PUMP_LABELS = { 'tandem-mobi': 'Tandem Mobi', 'tandem-tslim': 'Tandem t:slim X2' };

// userId -> { token, pumperId, expiresAt }
const sessions = new Map();
// userId -> in-flight promise, so the cron tick and an app-triggered sync
// never sign in twice at once (Tandem rate-limits parallel logins).
const inflight = new Map();

function sessionUsable(session, now = Date.now()) {
  return !!(session && session.token && session.pumperId
    && (!session.expiresAt || session.expiresAt - now > RENEW_MARGIN_MS));
}

function backoffMinutes(failureCount) {
  return Math.min(MAX_BACKOFF_MIN, 2 ** Math.min(failureCount, 6));
}

function snapshotFrom(fields, pumpModelKey) {
  return {
    source: 'tandem',
    pumpModel: PUMP_LABELS[pumpModelKey] || 'Tandem',
    ...fields,
  };
}

async function recordFailure(userId, code, failureCount) {
  const count = (failureCount || 0) + 1;
  await User.updateOne({ _id: userId }, {
    $set: {
      'tandem.lastError': code,
      'tandem.failureCount': count,
      'tandem.nextRetryAt': new Date(Date.now() + backoffMinutes(count) * 60 * 1000),
    },
  });
}

async function disconnectForBadCredentials(userId) {
  sessions.delete(userId);
  await User.updateOne({ _id: userId }, {
    $set: {
      'tandem.connected': false,
      'tandem.passwordEncrypted': null,
      'tandem.lastError': 'invalid_credentials',
      'tandem.nextRetryAt': null,
    },
  });
}

/**
 * One sync for one user. `user` must carry tandem.* including the
 * encrypted password (select('+tandem.passwordEncrypted')). Returns
 * { ok, code } and never throws.
 */
async function syncUser(user, { session: presetSession = null, now = Date.now() } = {}) {
  const userId = String(user._id);
  const t = user.tandem || {};
  if (!t.connected) return { ok: false, code: 'not_connected' };

  let session = presetSession || sessions.get(userId);
  const signIn = async () => {
    if (!t.passwordEncrypted || !t.email) throw new tandem.InvalidCredentialsError(true);
    const fresh = await tandem.login(t.email, decryptCredential(t.passwordEncrypted));
    sessions.set(userId, fresh);
    return fresh;
  };

  try {
    if (!sessionUsable(session, now)) session = await signIn();
    let fields;
    try {
      fields = await tandem.fetchPumpFields(session, t.pumpModelKey, new Date(now));
    } catch (err) {
      if (!(err instanceof tandem.TokenRejectedError)) throw err;
      session = await signIn();
      fields = await tandem.fetchPumpFields(session, t.pumpModelKey, new Date(now));
    }

    await savePumpStatus(user._id, snapshotFrom(fields, t.pumpModelKey), null);
    await User.updateOne({ _id: userId }, {
      $set: { 'tandem.lastSync': new Date(now), 'tandem.lastError': null, 'tandem.failureCount': 0, 'tandem.nextRetryAt': null },
    });
    return { ok: true, code: 'synced' };
  } catch (err) {
    if (err instanceof tandem.InvalidCredentialsError && err.definitive) {
      await disconnectForBadCredentials(userId);
      console.log(`[TandemSync] user ${userId}: credentials rejected; disconnected`);
      return { ok: false, code: 'invalid_credentials' };
    }
    if (err instanceof tandem.TokenRejectedError) {
      // Renewed session still refused: treat as a transient Tandem fault.
      sessions.delete(userId);
    }
    const code = err instanceof tandem.TandemError ? err.code : 'error';
    await recordFailure(userId, code, t.failureCount);
    console.log(`[TandemSync] user ${userId}: ${code}${err.detail ? ` (${err.detail})` : ''}`);
    return { ok: false, code };
  }
}

/** App-triggered sync (right after credentials are stored). */
async function syncUserNow(userId, { session = null, pumpModelKey = null } = {}) {
  const key = String(userId);
  if (inflight.has(key)) return inflight.get(key);
  const run = (async () => {
    const user = await User.findById(userId).select('+tandem.passwordEncrypted tandem');
    if (!user) return { ok: false, code: 'not_found' };
    if (pumpModelKey && user.tandem) user.tandem.pumpModelKey = pumpModelKey;
    return syncUser(user, { session });
  })().finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}

async function runTick(now = Date.now()) {
  const users = await User.find({
    'tandem.connected': true,
    $or: [{ 'tandem.nextRetryAt': null }, { 'tandem.nextRetryAt': { $lte: new Date(now) } }],
  }).select('+tandem.passwordEncrypted tandem');
  let synced = 0;
  for (const user of users) {
    const key = String(user._id);
    if (inflight.has(key)) continue;
    const run = syncUser(user, { now }).finally(() => inflight.delete(key));
    inflight.set(key, run);
    const result = await run;
    if (result.ok) synced += 1;
  }
  if (users.length) console.log(`[TandemSync] ${synced}/${users.length} synced`);
  return { users: users.length, synced };
}

// Tandem uploads about hourly, but the upload moment is unpredictable, so
// a 5-minute poll keeps the Circle within minutes of each upload.
function startTandemSyncJob() {
  cron.schedule('*/5 * * * *', () => {
    runTick().catch(err => console.error('[TandemSync] tick failed:', err.message));
  });
  console.log('[TandemSync] Scheduled every 5 minutes');
}

module.exports = { startTandemSyncJob, runTick, syncUser, syncUserNow, backoffMinutes, _sessions: sessions };
