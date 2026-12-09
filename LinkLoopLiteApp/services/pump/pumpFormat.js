/**
 * pumpFormat.js — Display formatting for pump numbers.
 *
 * One place decides how insulin values look everywhere in the pump UI
 * (home card, Pump screen, delivery strip), so a raw float from the
 * Tandem payload (IOB 1.779793) can never reach the screen again:
 *   - insulin units (IOB, boluses, daily totals): one decimal, trimmed
 *     (1.779793 -> "1.8", 3 -> "3").
 *   - basal rates: up to two decimals, trimmed (0.8 -> "0.8",
 *     0.85 -> "0.85", 1 -> "1").
 *
 * Pure module (no imports) so the node test suite can load it
 * directly, same as tandemEvents.js and pumpKeys.js.
 */

function trimFixed(n, dp) {
  if (n == null) return null;
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return null;
  let s = v.toFixed(dp);
  if (s.indexOf('.') !== -1) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s === '-0' ? '0' : s;
}

/** Insulin units to one decimal: 1.779793 -> "1.8", 3 -> "3". */
export function fmtUnits(n) {
  return trimFixed(n, 1);
}

/** Insulin units with the suffix: 1.779793 -> "1.8u", null -> null. */
export function fmtUnitsU(n) {
  const s = trimFixed(n, 1);
  return s == null ? null : `${s}u`;
}

/** Basal rate in u/hr to two decimals, trimmed: 0.8 -> "0.8". */
export function fmtRate(n) {
  return trimFixed(n, 2);
}
