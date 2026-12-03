'use strict';
/**
 * dexcomOAuth.js — single shared Dexcom OAuth token refresh (audit P1-4).
 *
 * The refresh logic used to be duplicated in jobs/dexcomSync.js and
 * routes/dexcom.js; both copies did the same token POST, the same
 * credentialVault-encrypted write, and the same failure handling
 * (disconnect + clear tokens). They differed only in logging: the sync
 * copy logged the user id, the route copy did not. This helper keeps the
 * sync copy's logging (it never logs token values).
 *
 * Single-flight: concurrent refreshes for the same user share ONE Dexcom
 * request and ONE encrypted token write. Callers that awaited someone
 * else's refresh get the resulting encrypted tokens copied onto their own
 * user document (and saved) so no caller is left holding stale tokens.
 */

const axios = require('axios');
const { encryptCredential, decryptCredential, isCurrentCredential } = require('../services/credentialVault');

const DEXCOM_CLIENT_ID = process.env.DEXCOM_CLIENT_ID;
const DEXCOM_CLIENT_SECRET = process.env.DEXCOM_CLIENT_SECRET;
const DEXCOM_USE_SANDBOX = process.env.DEXCOM_USE_SANDBOX === 'true';

const DEXCOM_BASE = DEXCOM_USE_SANDBOX
  ? 'https://sandbox-api.dexcom.com'
  : 'https://api.dexcom.com';

// userId (string) -> { promise, snapshot }
// snapshot is filled in by the originating caller before its save, so
// followers can adopt the exact encrypted values that were persisted.
const inFlightRefreshes = new Map();

async function doRefresh(user) {
  if (!user.dexcom?.refreshToken) return false;
  if (!user.dexcom.tokenExpiry) return true; // no expiry stored — assume valid

  const now = new Date();
  const expiryBuffer = new Date(user.dexcom.tokenExpiry);
  expiryBuffer.setMinutes(expiryBuffer.getMinutes() - 5);
  if (now < expiryBuffer) return true; // still valid

  const entry = inFlightRefreshes.get(String(user._id));
  try {
    const response = await axios.post(
      `${DEXCOM_BASE}/v3/oauth2/token`,
      new URLSearchParams({
        client_id: DEXCOM_CLIENT_ID,
        client_secret: DEXCOM_CLIENT_SECRET,
        refresh_token: isCurrentCredential(user.dexcom.refreshToken)
          ? decryptCredential(user.dexcom.refreshToken)
          : user.dexcom.refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    const { access_token, refresh_token, expires_in } = response.data;
    user.dexcom.accessToken = encryptCredential(access_token);
    user.dexcom.refreshToken = encryptCredential(refresh_token);
    user.dexcom.tokenExpiry = new Date(Date.now() + expires_in * 1000);
    if (entry) {
      entry.snapshot = {
        accessToken: user.dexcom.accessToken,
        refreshToken: user.dexcom.refreshToken,
        tokenExpiry: user.dexcom.tokenExpiry,
      };
    }
    await user.save();
    return true;
  } catch (err) {
    console.error(`[DexcomOAuth] Token refresh failed for user ${user._id}:`, err.response?.data || err.message);
    user.dexcom.connected = false;
    user.dexcom.accessToken = null;
    user.dexcom.refreshToken = null;
    await user.save();
    return false;
  }
}

/**
 * Refresh the user's Dexcom access token if it is expired (or within
 * 5 minutes of expiry). Returns true when the caller may proceed with
 * the (possibly unchanged) tokens, false when the refresh failed and
 * the connection has been marked disconnected.
 */
async function refreshTokenIfNeeded(user) {
  if (!user?.dexcom?.refreshToken) return false;
  if (!user.dexcom.tokenExpiry) return true;

  const key = String(user._id);
  const existing = inFlightRefreshes.get(key);
  if (existing) {
    const ok = await existing.promise;
    // Adopt the originator's persisted tokens if this caller's document
    // is a different (stale) copy of the same user.
    if (ok && existing.snapshot && user.dexcom.accessToken !== existing.snapshot.accessToken) {
      user.dexcom.accessToken = existing.snapshot.accessToken;
      user.dexcom.refreshToken = existing.snapshot.refreshToken;
      user.dexcom.tokenExpiry = existing.snapshot.tokenExpiry;
      await user.save();
    }
    if (!ok) {
      // The originator already persisted the disconnected state; mirror
      // it onto this copy without a second Dexcom request.
      user.dexcom.connected = false;
      user.dexcom.accessToken = null;
      user.dexcom.refreshToken = null;
    }
    return ok;
  }

  const entry = { promise: null, snapshot: null };
  // Register the entry BEFORE starting the refresh: doRefresh reads the
  // entry from the map to publish its token snapshot for followers.
  inFlightRefreshes.set(key, entry);
  entry.promise = doRefresh(user).finally(() => {
    if (inFlightRefreshes.get(key) === entry) inFlightRefreshes.delete(key);
  });
  return entry.promise;
}

module.exports = { refreshTokenIfNeeded, DEXCOM_BASE };
