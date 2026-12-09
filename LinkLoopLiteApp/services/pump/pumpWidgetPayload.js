/**
 * pumpWidgetPayload.js — The small pump summary the Apple Watch and its
 * complications show.
 *
 * Pure module (no imports) so the node test suite can load it directly.
 * Only display values leave the JS layer: no credentials, no tokens.
 * Timestamps are epoch SECONDS, like the glucose widget payload.
 *
 * Shape: { model, battery, iob, iobAt, basal, ciq, ciqMode,
 *          lastBolus, lastBolusAt, uploadAt, updatedAt }
 * Missing values are null, never 0, so the widget can hide them.
 */

function finite(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return v != null && Number.isFinite(n) ? n : null;
}

function seconds(ts) {
  if (ts == null) return null;
  const ms = typeof ts === 'number' ? ts : new Date(ts).getTime();
  return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
}

function round(n, dp) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** Latest bolus in a snapshot's bolusEvents, or null. */
function latestBolus(events) {
  if (!Array.isArray(events)) return null;
  let best = null;
  for (const e of events) {
    const t = seconds(e && e.timestamp);
    const u = finite(e && e.units);
    if (t == null || u == null || u <= 0) continue;
    if (!best || t > best.t) best = { t, u };
  }
  return best;
}

export function buildPumpWidgetPayload(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.source !== 'tandem') return null;
  const battery = finite(snapshot.batteryPercent);
  const iob = finite(snapshot.iob && snapshot.iob.units);
  const basal = finite(snapshot.basalRate && snapshot.basalRate.unitsPerHour);
  const bolus = latestBolus(snapshot.bolusEvents);
  const ciq = snapshot.controlIQ;
  return {
    model: typeof snapshot.pumpModel === 'string' ? snapshot.pumpModel : 'Tandem',
    battery: battery != null ? Math.round(battery) : null,
    iob: iob != null ? round(iob, 1) : null,
    iobAt: seconds(snapshot.iob && snapshot.iob.timestamp),
    basal: basal != null ? round(basal, 2) : null,
    ciq: ciq && typeof ciq.enabled === 'boolean' ? (ciq.enabled ? 'on' : 'off') : null,
    ciqMode: ciq && typeof ciq.mode === 'string' ? ciq.mode : null,
    lastBolus: bolus ? round(bolus.u, 2) : null,
    lastBolusAt: bolus ? bolus.t : null,
    uploadAt: seconds(snapshot.lastUploadAt),
    updatedAt: Math.round(now / 1000),
  };
}
