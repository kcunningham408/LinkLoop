// Entitlements configuration (overhaul C3) — the plan/feature matrix.
// One place that says which features each plan includes, in the same
// style as config/ai.js: plain constants, overridable by editing this
// file, no database or store involvement.
//
// GRANDFATHER RULE — read before changing anything here:
// Every feature the app has today is free forever for the founding
// family (and, by the resolution rule in services/entitlements.js, for
// every account that exists when the entitlement system is
// introduced). WHY: LinkLoop was built for the founding family's own
// child; the feature set they rely on daily is never paywalled out
// from under them, and safety features (alerts, escalation, the care
// circle) are never premium for anyone — a paywall must never sit
// between a child and the people watching over them (overhaul Phase C
// decisions list). Premium, when it exists, is for NEW capabilities
// only.

// Every feature the app has today. These are free forever — see above.
const FREE_FOREVER_FEATURES = [
  'glucose_sync',   // CGM sync (Dexcom Share / OAuth, Nightscout)
  'alerts',         // low / high / urgent / rapid / predicted alerts
  'escalation',     // urgent-alert escalation ladder + no-data watchdog
  'care_circle',    // Care Circle members, roles, permissions
  'chat',           // circle + direct messaging
  'insights',       // daily insights / overnight reports / patterns
  'ask_loop',       // Ask Loop AI questions
  'watch',          // Apple Watch app + complications
  'nightscout',     // Nightscout as a CGM source
  'export',         // full data export (overhaul C5)
  'glimmer_digest', // Glimmer overnight / daily digests
];

// Plan matrix. `premium` is an empty placeholder today: no feature is
// premium yet, and nothing in the server gates on this yet.
const PLANS = {
  grandfathered: { features: [...FREE_FOREVER_FEATURES] },
  free:          { features: [...FREE_FOREVER_FEATURES] },
  premium:       { features: [...FREE_FOREVER_FEATURES], premiumFeatures: [] },
};

// Accounts created before this instant resolve to 'grandfathered'
// when they have no explicit plan (services/entitlements.js). Set at
// the introduction of the entitlement system (overhaul Wave 4a).
const ENTITLEMENTS_INTRODUCED_AT = new Date('2026-10-19T00:00:00.000Z');

module.exports = { FREE_FOREVER_FEATURES, PLANS, ENTITLEMENTS_INTRODUCED_AT };
