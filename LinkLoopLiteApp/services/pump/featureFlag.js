/**
 * featureFlag.js — Pump integration feature flags.
 *
 * PUMP_FEATURE_ENABLED: the Pump settings section, Pump view, and
 * PumpConnect screen are present in the app.
 *
 * TANDEM_LIVE_ENABLED: the live Tandem Source network sign-in. This
 * is ON: Kc decided on 2026-11-28 to enable live access and accepted the risk
 * on the terms question documented in the goal files (Phase 0 matrix,
 * section 5.1: Tandem's terms prohibit automated access and enabling
 * unauthorized third-party applications). When false, no code path in
 * this app sends a credential or a request to Tandem.
 */
export const PUMP_FEATURE_ENABLED = true;
export const TANDEM_LIVE_ENABLED = true;

export default { PUMP_FEATURE_ENABLED, TANDEM_LIVE_ENABLED };
