/**
 * interface.js — the CGM provider contract (overhaul C1).
 *
 * A provider is a plain object that adapts ONE glucose data source to
 * the rest of LinkLoop. The alert engine, the sync crons, and the watch
 * complication pushes never talk to a source directly — a provider's
 * syncUser() stores GlucoseReading documents, and the CALLER (the sync
 * job) fires alert checks and complication pushes from the result.
 * Adding a source (e.g. Libre via LibreLinkUp) means writing one new
 * adapter in this folder and registering it in index.js — nothing in
 * the alert engine or the crons changes.
 *
 * Contract:
 *
 * @typedef {object} CgmProvider
 * @property {string} id
 *   Stable provider id ('dexcom-share', 'dexcom-oauth', 'nightscout').
 *   Used as the analytics dimension and in resolveProvidersForUser().
 * @property {(user: object, payload: object) => Promise<object>} connect
 *   Validate + persist a connection on the user's document (the
 *   provider's own subdocument), mirroring what the connect route does
 *   today. Throws on invalid credentials / unreachable source. The
 *   HTTP routes keep their own handlers; this is the shared shape for
 *   future route consolidation, not a route replacement.
 * @property {(user: object) => Promise<{synced: number, latestValue: (number|null)}|null>} syncUser
 *   Fetch the user's newest readings from the source and store the
 *   ones not already in GlucoseReading (the provider's own dedupe).
 *   Returns { synced, latestValue } — latestValue is the value of the
 *   newest NEWLY stored reading, or null when nothing was stored —
 *   or null when the provider is not configured for this user and the
 *   caller should fall back to another provider (Dexcom Share → OAuth
 *   is the one fallback chain today). MUST NOT fire alert checks or
 *   complication pushes itself: callers own those side effects.
 *   Throws on hard fetch errors so callers can fall back / log.
 * @property {(user: object) => object} status
 *   Connection status derived from the user's stored config only (no
 *   network), shaped like the provider's status route response today.
 * @property {(user: object) => Promise<void>} disconnect
 *   Clear the provider's stored config on the user's document and mark
 *   it disconnected, mirroring the disconnect route today.
 */

const REQUIRED_METHODS = ['connect', 'syncUser', 'status', 'disconnect'];

/**
 * Dev helper: assert that an object satisfies the provider contract.
 * Throws a descriptive Error on the first problem; returns true when
 * the shape is valid. Used by the registry at load time.
 */
function validateProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    throw new Error('CGM provider must be an object');
  }
  if (typeof provider.id !== 'string' || provider.id.length === 0) {
    throw new Error('CGM provider requires a non-empty string `id`');
  }
  for (const method of REQUIRED_METHODS) {
    if (typeof provider[method] !== 'function') {
      throw new Error(`CGM provider "${provider.id}" is missing method ${method}()`);
    }
  }
  return true;
}

module.exports = { validateProvider, REQUIRED_METHODS };
