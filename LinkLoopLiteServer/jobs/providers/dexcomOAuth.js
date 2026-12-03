/**
 * dexcomOAuth.js — CGM provider adapter: Dexcom Individual Access API
 * (OAuth) (overhaul C1).
 *
 * THIN adapter: sync delegates to syncUserViaOAuth, the per-user OAuth
 * sync exported from jobs/dexcomSync.js (the fetch / dedupe / storage
 * logic lives there, unchanged). The require of dexcomSync is LAZY
 * (inside syncUser) because dexcomSync itself requires this registry —
 * a top-level require here would capture its half-loaded exports.
 *
 * connect/disconnect/status mirror routes/dexcom.js: OAuth connection
 * itself is a browser redirect + code exchange that stays in the
 * route; this connect() is only the token-storage step after an
 * exchange (payload: { accessToken, refreshToken, expiresIn },
 * plaintext tokens — they are encrypted here before storage, exactly
 * as the callback handler stores them).
 */

const { encryptCredential } = require('../../services/credentialVault');

const dexcomOAuthProvider = {
  id: 'dexcom-oauth',

  async connect(user, payload = {}) {
    const { accessToken, refreshToken, expiresIn } = payload;
    user.dexcom = {
      accessToken: encryptCredential(accessToken),
      refreshToken: encryptCredential(refreshToken),
      tokenExpiry: new Date(Date.now() + (expiresIn || 0) * 1000),
      dexcomUserId: user.dexcom?.dexcomUserId || null,
      connected: true,
      lastSync: null,
    };
    await user.save();
    return { connected: true };
  },

  async syncUser(user) {
    // Lazy require — see the header comment (circular with dexcomSync).
    const { syncUserViaOAuth } = require('../dexcomSync');
    const result = await syncUserViaOAuth(user);
    if (result === null) return null; // token invalid/expired — caller skips
    return {
      synced: result.synced,
      latestValue: result.latestValue ?? null,
      // Internal marker for the sync job's analytics: the underlying
      // sync caught a hard error and stored nothing.
      failed: result.failed === true,
    };
  },

  // Mirror of GET /api/dexcom/status, from stored config only.
  status(user) {
    return {
      connected: user.dexcom?.connected || false,
      lastSync: user.dexcom?.lastSync || null,
      hasTokens: !!(user.dexcom?.accessToken && user.dexcom?.refreshToken),
    };
  },

  // Mirror of POST /api/dexcom/disconnect.
  async disconnect(user) {
    user.dexcom = {
      accessToken: null,
      refreshToken: null,
      tokenExpiry: null,
      dexcomUserId: null,
      connected: false,
      lastSync: null,
    };
    await user.save();
  },
};

module.exports = dexcomOAuthProvider;
