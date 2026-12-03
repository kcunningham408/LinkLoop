/**
 * index.js — CGM provider registry (overhaul C1).
 *
 * The single place that knows which CGM sources exist. Sync jobs ask
 * the registry for a provider by id instead of requiring an
 * implementation directly, and resolveProvidersForUser() derives a
 * user's connected providers from their stored config. Adding a
 * source = one new adapter file in this folder + one line here.
 */

const { validateProvider } = require('./interface');
const dexcomShare = require('./dexcomShare');
const dexcomOAuth = require('./dexcomOAuth');
const nightscout = require('./nightscout');

const PROVIDERS = {};
for (const provider of [dexcomShare, dexcomOAuth, nightscout]) {
  validateProvider(provider); // fail fast at boot on a bad adapter
  PROVIDERS[provider.id] = provider;
}

/** The provider adapter for an id, or null when unknown. */
function getProvider(id) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : null;
}

/** All registered provider adapters. */
function listProviders() {
  return Object.values(PROVIDERS);
}

/**
 * Provider ids a user has connected, derived from stored config
 * exactly the way the sync jobs select users today:
 *   - dexcomSync's cron selects users on dexcom.connected OR
 *     dexcomShare.connected (Share listed first — it is the primary,
 *     OAuth is its fallback), and
 *   - nightscoutSync's cron selects on nightscout.connected with a
 *     non-null nightscout.url.
 * Pure and synchronous: reads the user document, touches nothing.
 */
function resolveProvidersForUser(user) {
  const ids = [];
  if (!user) return ids;
  if (user.dexcomShare?.connected) ids.push('dexcom-share');
  if (user.dexcom?.connected) ids.push('dexcom-oauth');
  if (user.nightscout?.connected && user.nightscout?.url) ids.push('nightscout');
  return ids;
}

module.exports = { getProvider, listProviders, resolveProvidersForUser };
