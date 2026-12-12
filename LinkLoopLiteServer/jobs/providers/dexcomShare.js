/**
 * dexcomShare.js — CGM provider adapter: Dexcom Share (overhaul C1).
 *
 * THIN adapter over jobs/dexcomShareProvider.js — all Share protocol,
 * circuit-breaker, dedupe, and storage logic stays there. This file
 * only translates between the provider contract (./interface.js) and
 * that module's existing functions, mirroring routes/dexcom.js's
 * share-connect / share-status / share-disconnect handlers for the
 * stored-config operations.
 */

const GlucoseReading = require('../../models/GlucoseReading');
const {
  syncUserViaShare,
  encryptPassword,
  getAccountId,
  getSessionId,
} = require('../dexcomShareProvider');

const dexcomShareProvider = {
  id: 'dexcom-share',

  // Mirror of POST /api/dexcom/share-connect: verify the credentials
  // against Dexcom first, then persist them (password encrypted).
  async connect(user, payload = {}) {
    const { username, password, region = 'us' } = payload;
    const accountId = await getAccountId(username, password, region);
    const sessionId = await getSessionId(accountId, password, region);
    user.dexcomShare = {
      username: typeof username === 'string' ? username.trim() : username,
      passwordEncrypted: encryptPassword(password),
      accountId,
      sessionId,
      region,
      connected: true,
      lastSync: null,
      shareFailureCount: 0,
      shareNextRetryAt: null,
      shareLastEmptyReauthAt: null,
      shareReconnectRequired: false,
    };
    await user.save();
    return { connected: true };
  },

  // Delegates to syncUserViaShare. Its result already matches the
  // contract: null when Share is not configured (caller falls back to
  // OAuth), otherwise { synced, latestValue } (latestValue may be
  // absent on the backoff-skip result — normalised to null here).
  async syncUser(user) {
    const result = await syncUserViaShare(user, GlucoseReading);
    if (result === null) return null;
    return { synced: result.synced, latestValue: result.latestValue ?? null };
  },

  // Mirror of GET /api/dexcom/share-status, from stored config only.
  status(user) {
    return {
      connected: user.dexcomShare?.connected || false,
      username: user.dexcomShare?.username || null,
      region: user.dexcomShare?.region || 'us',
      lastSync: user.dexcomShare?.lastSync || null,
    };
  },

  // Mirror of DELETE /api/dexcom/share-disconnect.
  async disconnect(user) {
    user.dexcomShare = {
      username: null,
      passwordEncrypted: null,
      accountId: null,
      sessionId: null,
      region: 'us',
      connected: false,
      lastSync: null,
      shareFailureCount: 0,
      shareNextRetryAt: null,
      shareLastEmptyReauthAt: null,
      shareReconnectRequired: false,
    };
    await user.save();
  },
};

module.exports = dexcomShareProvider;
