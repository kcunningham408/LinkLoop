/**
 * analytics.js — privacy-safe product analytics (overhaul C6).
 *
 * Event-level counters only, stored in our own database (models/
 * AnalyticsCounter): a UTC day, a closed-vocabulary event key, and a
 * count. NEVER user ids, NEVER glucose values, NEVER note text, NEVER
 * free-form dimensions — the vocabulary below is the whole language,
 * and anything outside it is dropped, not stored.
 *
 * track() is fire-and-forget by design: it never throws, never returns
 * a promise the caller must await, and swallows every error. Analytics
 * must never break (or slow down) a product path — sync, alerts, and
 * exports call it inline and move on.
 */

const AnalyticsCounter = require('../models/AnalyticsCounter');

// ── Closed event vocabulary ────────────────────────────────────────
const EVENTS = {
  SYNC_SUCCESS: 'sync_success',
  SYNC_FAILURE: 'sync_failure',
  ALERT_CREATED: 'alert_created',
  DIGEST_GENERATED: 'digest_generated',
  EXPORT_RUN: 'export_run',
};
const KNOWN_EVENTS = new Set(Object.values(EVENTS));

// The only dimensions that exist. A provider dimension is the CGM
// provider id (jobs/providers registry ids); a family dimension is
// the coarse alert family — never the alert's glucose value.
const PROVIDER_IDS = ['dexcom-share', 'dexcom-oauth', 'nightscout'];
const ALERT_FAMILIES = ['low', 'high', 'urgent'];

// Map a concrete alert type to its analytics family. Returns null for
// types with no family (e.g. no_data) — those are not counted here.
function alertFamilyForType(type) {
  switch (type) {
    case 'urgent_low':
    case 'urgent_high':
      return 'urgent';
    case 'low':
    case 'predicted_low':
    case 'rapid_drop':
      return 'low';
    case 'high':
    case 'predicted_high':
    case 'rapid_rise':
      return 'high';
    default:
      return null;
  }
}

/**
 * Record one occurrence of an event.
 * @param {string} event  One of EVENTS.* — unknown events are dropped.
 * @param {object} [dimensions]  At most one closed dimension:
 *   { provider: 'dexcom-share' | 'dexcom-oauth' | 'nightscout' } or
 *   { family: 'low' | 'high' | 'urgent' }.
 *   Out-of-vocabulary dimension values are ignored (the base event is
 *   still counted); a valid dimension is folded into the stored key
 *   as "event:dimension" because the counter schema is intentionally
 *   just (date, event, count).
 */
function track(event, dimensions) {
  try {
    if (!KNOWN_EVENTS.has(event)) return;

    let key = event;
    if (dimensions && typeof dimensions === 'object') {
      if (PROVIDER_IDS.includes(dimensions.provider)) {
        key = `${event}:${dimensions.provider}`;
      } else if (ALERT_FAMILIES.includes(dimensions.family)) {
        key = `${event}:${dimensions.family}`;
      }
    }

    const date = new Date().toISOString().slice(0, 10); // UTC YYYY-MM-DD
    const write = AnalyticsCounter.updateOne(
      { date, event: key },
      { $inc: { count: 1 } },
      { upsert: true }
    );
    // Fire-and-forget: never awaited on a hot path, never throws.
    if (write && typeof write.exec === 'function') {
      write.exec().catch(() => {});
    } else if (write && typeof write.catch === 'function') {
      write.catch(() => {});
    }
  } catch (err) {
    // Analytics must never break a product path — swallow everything.
  }
}

module.exports = { track, EVENTS, PROVIDER_IDS, ALERT_FAMILIES, alertFamilyForType };
