/**
 * nightscout.js — CGM provider adapter: Nightscout (overhaul C1).
 *
 * THIN adapter over jobs/nightscoutClient.js — the SSRF guard, value /
 * timestamp validation, dedupe, and storage logic stays there, shared
 * with routes/nightscout.js exactly as before. connect/disconnect/
 * status mirror routes/nightscout.js's handlers.
 */

const { encryptCredential } = require('../../services/credentialVault');
const {
  normalizeNightscoutUrl,
  fetchNightscoutStatus,
  syncNightscoutForUser,
} = require('../nightscoutClient');

const nightscoutProvider = {
  id: 'nightscout',

  // Mirror of POST /api/nightscout/connect: normalise + verify the
  // site answers like Nightscout, then persist (secret encrypted).
  // Throws on an unsafe URL or an unreachable / non-Nightscout site.
  async connect(user, payload = {}) {
    const { url, apiSecret, allowInsecureHttp } = payload;
    const allowHttp = allowInsecureHttp === true;
    const nsUrl = normalizeNightscoutUrl(url, { allowInsecureHttp: allowHttp });
    if (!nsUrl) throw new Error('Invalid Nightscout URL');
    const data = await fetchNightscoutStatus(nsUrl, apiSecret);
    if (!data || !data.status) throw new Error('Site does not look like a Nightscout instance');
    user.nightscout.url = nsUrl;
    user.nightscout.apiSecret = apiSecret ? encryptCredential(apiSecret) : null;
    user.nightscout.connected = true;
    user.nightscout.allowInsecureHttp = allowHttp;
    await user.save();
    return { connected: true, url: nsUrl };
  },

  // Delegates to the shared client. Its result carries more than the
  // contract needs ({ entriesCount, synced, latest, latestValue });
  // the extras pass through — callers that know Nightscout (the sync
  // job) use result.latest for their alert check, contract callers
  // use { synced, latestValue }.
  async syncUser(user) {
    const result = await syncNightscoutForUser(user);
    return { ...result, latestValue: result.latestValue ?? null };
  },

  // Mirror of GET /api/nightscout/status, from stored config only.
  status(user) {
    if (!user?.nightscout?.connected) return { connected: false };
    return {
      connected: true,
      url: user.nightscout.url,
      lastSync: user.nightscout.lastSync,
    };
  },

  // Mirror of DELETE /api/nightscout/disconnect.
  async disconnect(user) {
    user.nightscout.url = null;
    user.nightscout.apiSecret = null;
    user.nightscout.connected = false;
    user.nightscout.lastSync = null;
    user.nightscout.allowInsecureHttp = false;
    await user.save();
  },
};

module.exports = nightscoutProvider;
