/**
 * design.js — LinkLoop design language: warm ivory canvas, dark ink,
 * solid surfaces, semantic color only (visual overhaul, 2026-12-03).
 *
 * Two designed palettes, not an inversion:
 *   ivory — warm ivory canvas, near-black ink. Default.
 *   night — warm near-black canvas, ivory ink, zone colors lifted for
 *           dark backgrounds.
 *
 * Color rules:
 *   - zone colors (low / inRange / high) appear only where glucose
 *     state is the meaning: the reading, its arrow, graph zones, the
 *     time-in-range bar. Never as decoration.
 *   - everything else is ink on a solid surface. No gradients, no glow.
 *   - `insulin` is the one non-zone data color, used only for boluses.
 *
 * Pure module (no imports) so the node test suite can load it directly.
 */
export const PALETTES = {
  ivory: {
    mode: 'ivory',
    bg: '#F3EEE3',
    surface: '#FBF8F0',
    surfaceSunk: '#EAE3D3',
    line: '#E4DCC9',
    ink: '#1B1A17',
    inkSoft: '#5A564B',
    inkFaint: '#847F72',
    inkOnInk: '#FFFDF8',
    low: '#C2262E',
    inRange: '#1F7A4D',
    high: '#B36A00',
    lowBg: '#FBE6E4',
    highBg: '#F8EAD0',
    inRangeBg: '#DFEEE3',
    insulin: '#5240B0',
    basal: '#8C8676',
    statusBar: 'dark',
  },
  night: {
    mode: 'night',
    bg: '#12110E',
    surface: '#1C1A16',
    surfaceSunk: '#252219',
    line: '#2F2B22',
    ink: '#F4EFE4',
    inkSoft: '#B5AE9E',
    inkFaint: '#827C6E',
    inkOnInk: '#12110E',
    low: '#FF7A7A',
    inRange: '#5BD18B',
    high: '#FFB648',
    lowBg: '#3A1F1F',
    highBg: '#3A2D14',
    inRangeBg: '#1B3226',
    insulin: '#A99BFF',
    basal: '#8F897A',
    statusBar: 'light',
  },
};

export const DEFAULT_MODE = 'ivory';

/**
 * The hero card is always a dark instrument panel (night palette on a
 * deep ink surface), on both the ivory and night canvases. Zone colors
 * are the lifted night versions so they read on the dark surface.
 */
export function heroPalette(p) {
  const bg = p.mode === 'night' ? '#262219' : '#171611';
  return { ...PALETTES.night, bg, surface: bg, surfaceSunk: '#2A271E', line: '#34302A', hero: true };
}

export function paletteFor(mode) {
  return PALETTES[mode] || PALETTES[DEFAULT_MODE];
}

/** Glucose zone for a value against the user's thresholds. */
export function zoneFor(value, low, high) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  if (value < low) return 'low';
  if (value > high) return 'high';
  return 'inRange';
}

/** Zone color from a palette; ink when there is no glucose state. */
export function zoneColor(p, zone) {
  if (zone === 'low') return p.low;
  if (zone === 'high') return p.high;
  if (zone === 'inRange') return p.inRange;
  return p.ink;
}

// Plain-word zone labels: say what it is, not a badge.
export const ZONE_WORD = { low: 'Low', inRange: 'In range', high: 'High' };

/**
 * Time-in-range split from readings against thresholds. Returns whole
 * percentages that sum to 100, or null with no readings. Only real
 * readings count; nothing is estimated.
 */
/** Mean glucose of the readings in the last `hours` before `anchorMs`; null if too few. */
export function windowMean(readings, anchorMs, hours) {
  const from = anchorMs - hours * 3600000;
  const vals = [];
  for (const r of readings || []) {
    const t = new Date(r.timestamp).getTime();
    if (Number.isFinite(t) && t >= from && t <= anchorMs && Number.isFinite(r.value)) vals.push(r.value);
  }
  if (vals.length < 3) return null;
  return { mean: Math.round(vals.reduce((a, v) => a + v, 0) / vals.length), min: Math.min(...vals), max: Math.max(...vals) };
}

/**
 * "Last bolus 2h ago" from the pump's own bolus timestamp, or null. Only
 * shown while the glucose reading is fresh, the pump upload is not stale and
 * the bolus is within 4 hours. It states a past fact; it never advises.
 */
export function bolusLine({ lastBolusMs, nowMs, stale, uploadStale }) {
  if (stale || uploadStale || !Number.isFinite(lastBolusMs)) return null;
  const mins = Math.max(0, Math.round((nowMs - lastBolusMs) / 60000));
  if (mins > 240) return null;
  return mins < 60 ? `Last bolus ${mins}m ago` : `Last bolus ${Math.floor(mins / 60)}h ago`;
}

export function rangeSplit(values, low, high) {
  const list = (values || []).filter((v) => Number.isFinite(Number(v)));
  if (!list.length) return null;
  const lo = list.filter((v) => v < low).length;
  const hi = list.filter((v) => v > high).length;
  const inR = list.length - lo - hi;
  const pct = (n) => Math.round((n / list.length) * 100);
  const out = { low: pct(lo), inRange: pct(inR), high: pct(hi), count: list.length };
  // Rounding can leave 99 or 101; settle it on the largest band.
  const drift = 100 - (out.low + out.inRange + out.high);
  if (drift !== 0) {
    const key = ['inRange', 'high', 'low'].reduce((a, b) => (out[b] > out[a] ? b : a), 'inRange');
    out[key] += drift;
  }
  return out;
}

/**
 * Age text for data that may be old. Pump data is always "last upload".
 * Returns { text, dim } where dim means the value must be visibly
 * dimmed (older than `dimAfterMs`).
 */
export function ageInfo(timestamp, now, dimAfterMs) {
  if (timestamp == null) return { text: 'unknown age', dim: true, ms: null };
  const t = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
  if (!Number.isFinite(t)) return { text: 'unknown age', dim: true, ms: null };
  const ms = Math.max(0, (typeof now === 'number' ? now : Date.now()) - t);
  const min = Math.floor(ms / 60000);
  let text;
  if (min < 1) text = 'just now';
  else if (min < 60) text = `${min} min ago`;
  else if (min < 24 * 60) text = `${Math.floor(min / 60)} hr ago`;
  else text = `${Math.floor(min / (24 * 60))} d ago`;
  return { text, dim: ms > dimAfterMs, ms };
}

// Dimming rules, one place: glucose past the "stale" band (15 min), pump
// past 90 minutes (Tandem uploads about hourly).
export const GLUCOSE_DIM_AFTER_MS = 15 * 60 * 1000;
export const PUMP_DIM_AFTER_MS = 90 * 60 * 1000;

export default { PALETTES, paletteFor, zoneFor, zoneColor, rangeSplit, windowMean, bolusLine, ageInfo };
