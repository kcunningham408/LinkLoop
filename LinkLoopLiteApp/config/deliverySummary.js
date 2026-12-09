/**
 * deliverySummary — pure summary of a pump delivery window.
 *
 * Backs the accessibility label for components/pump/DeliveryStrip.js:
 * the strip is SVG, so VoiceOver users need the same facts as text —
 * basal range, bolus count, bolus total, largest bolus — computed with
 * exactly the window filtering the strip itself applies, so the spoken
 * summary can never describe data the strip is not showing.
 *
 * Pure module (no imports) on purpose: tests/deliverySummary.test.js
 * loads it the same way tests/timeInRange.test.js loads its module.
 * Keep it import-free.
 */

export function summarizeDelivery(basalSegments, bolusEvents, windowStart, windowEnd) {
  const startMs = windowStart ? new Date(windowStart).getTime() : null;
  const endMs = windowEnd ? new Date(windowEnd).getTime() : null;
  if (startMs == null || endMs == null || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  // Entries arrive from the cached pump snapshot (unvalidated JSON):
  // a null or scalar entry would throw on s.start below and take the
  // Pump screen down, so only real objects are summarized.
  const segs = (Array.isArray(basalSegments) ? basalSegments : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({
      start: new Date(s.start).getTime(),
      end: new Date(s.end).getTime(),
      rate: s.rate,
    }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > startMs && s.start < endMs);
  if (segs.length === 0) return null;

  const rates = segs.map((s) => s.rate).filter((r) => Number.isFinite(r));
  const boluses = (Array.isArray(bolusEvents) ? bolusEvents : [])
    .filter((b) => b && typeof b === 'object')
    .map((b) => ({ ms: new Date(b.timestamp).getTime(), units: b.units }))
    .filter((b) => Number.isFinite(b.ms) && b.ms >= startMs && b.ms <= endMs && Number.isFinite(b.units));

  return {
    segmentCount: segs.length,
    minRate: rates.length ? Math.min(...rates) : null,
    maxRate: rates.length ? Math.max(...rates) : null,
    bolusCount: boluses.length,
    bolusTotal: boluses.reduce((sum, b) => sum + b.units, 0),
    largestBolus: boluses.length ? Math.max(...boluses.map((b) => b.units)) : null,
  };
}

function fmtRate(r) {
  return `${Math.round(r * 100) / 100}`;
}

function fmtUnits(n) {
  return `${Math.round(n * 10) / 10}`;
}

export function deliverySummaryText(basalSegments, bolusEvents, windowStart, windowEnd, windowLabel) {
  const s = summarizeDelivery(basalSegments, bolusEvents, windowStart, windowEnd);
  if (!s) return null;
  const where = windowLabel || 'this window';
  let basalPart;
  if (s.minRate == null) {
    basalPart = 'basal delivery shown as a graph';
  } else if (s.minRate === s.maxRate) {
    basalPart = `basal ran at ${fmtRate(s.minRate)} units per hour`;
  } else {
    basalPart = `basal ranged from ${fmtRate(s.minRate)} to ${fmtRate(s.maxRate)} units per hour`;
  }
  let bolusPart;
  if (s.bolusCount === 0) {
    bolusPart = 'no boluses in this window';
  } else if (s.bolusCount === 1) {
    bolusPart = `1 bolus of ${fmtUnits(s.largestBolus)} units`;
  } else {
    bolusPart = `${s.bolusCount} boluses totaling ${fmtUnits(s.bolusTotal)} units, largest ${fmtUnits(s.largestBolus)} units`;
  }
  return `Insulin delivery, ${where}: ${basalPart}; ${bolusPart}.`;
}
