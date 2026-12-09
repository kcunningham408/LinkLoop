/**
 * Time in Range computation (client-side, pure).
 *
 * Given readings ({ value in mg/dL, timestamp }) and the wearer's
 * configured low/high thresholds, returns the count and percent of
 * readings below, in, and above range over a trailing window
 * (default past 24 hours). Descriptive only: it summarizes the
 * wearer's own data and never recommends treatment changes.
 *
 * Pure module (no imports) so it can be unit tested with plain Node,
 * same as config/units.js.
 */

export function computeTimeInRange(readings, lowThreshold = 70, highThreshold = 180, windowHours = 24, nowMs = Date.now()) {
  const low = Number.isFinite(lowThreshold) ? lowThreshold : 70;
  const high = Number.isFinite(highThreshold) && highThreshold > low ? highThreshold : 180;
  const cutoff = nowMs - windowHours * 60 * 60 * 1000;

  let below = 0;
  let inRange = 0;
  let above = 0;

  (readings || []).forEach((r) => {
    const v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!Number.isFinite(v)) return;
    if (r.timestamp) {
      const t = new Date(r.timestamp).getTime();
      if (Number.isFinite(t) && t < cutoff) return;
    }
    if (v < low) below++;
    else if (v > high) above++;
    else inRange++;
  });

  const count = below + inRange + above;
  if (count === 0) {
    return { count: 0, below: 0, inRange: 0, above: 0, pctBelow: 0, pctInRange: 0, pctAbove: 0 };
  }
  return {
    count,
    below,
    inRange,
    above,
    pctBelow: Math.round((below / count) * 100),
    pctInRange: Math.round((inRange / count) * 100),
    pctAbove: Math.round((above / count) * 100),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function localDayKey(ms) {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Per-day Time in Range breakdown for the trailing `days` local
 * calendar days ending today, oldest first. Each entry is
 * { dateKey, ...computeTimeInRange result } computed over that
 * calendar day only, so a screen can show a day-by-day table instead
 * of a single blended percentage. Days with no readings report
 * count 0 rather than being skipped, keeping the table honest.
 * Descriptive only, same as computeTimeInRange.
 */
export function dailyTimeInRange(readings, lowThreshold = 70, highThreshold = 180, days = 7, nowMs = Date.now()) {
  const n = Number.isFinite(days) && days > 0 ? Math.floor(days) : 7;
  const today = new Date(nowMs);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const out = [];
  for (let back = n - 1; back >= 0; back--) {
    const dayStart = startOfToday - back * DAY_MS;
    const dayEnd = dayStart + DAY_MS;
    const dayReadings = (readings || []).filter((r) => {
      if (!r || !r.timestamp) return false;
      const t = new Date(r.timestamp).getTime();
      return Number.isFinite(t) && t >= dayStart && t < dayEnd;
    });
    // Window trick: asking computeTimeInRange for the 24h ending at
    // dayEnd keeps exactly this calendar day's readings.
    const stats = computeTimeInRange(dayReadings, lowThreshold, highThreshold, 24, dayEnd - 1);
    out.push({ dateKey: localDayKey(dayStart), ...stats });
  }
  return out;
}

/**
 * Period-over-period comparison: Time in Range for the trailing
 * window versus the immediately preceding window of the same length.
 * Returns { current, previous, delta } where delta holds the
 * percentage-point change (current - previous) for each band, so a
 * screen can say "in range 72% this week, up 5 points from last
 * week" using only the wearer's own readings. Descriptive only.
 */
export function compareTimeInRange(readings, lowThreshold = 70, highThreshold = 180, windowHours = 24, nowMs = Date.now()) {
  const hours = Number.isFinite(windowHours) && windowHours > 0 ? windowHours : 24;
  const current = computeTimeInRange(readings, lowThreshold, highThreshold, hours, nowMs);
  // computeTimeInRange has no start bound, so the previous window is
  // computed exactly by keeping only readings inside it.
  const start = nowMs - 2 * hours * 60 * 60 * 1000;
  const end = nowMs - hours * 60 * 60 * 1000;
  const prevReadings = (readings || []).filter((r) => {
    if (!r || !r.timestamp) return false;
    const t = new Date(r.timestamp).getTime();
    return Number.isFinite(t) && t >= start && t < end;
  });
  const prevExact = computeTimeInRange(prevReadings, lowThreshold, highThreshold, hours, end);
  return {
    current,
    previous: prevExact,
    delta: {
      pctBelow: current.pctBelow - prevExact.pctBelow,
      pctInRange: current.pctInRange - prevExact.pctInRange,
      pctAbove: current.pctAbove - prevExact.pctAbove,
    },
  };
}

/**
 * The best Time in Range day in the trailing `days` local calendar
 * days: { dateKey, pctInRange, count } for the day with the highest
 * in-range percentage among days that hold at least one reading
 * (earliest day wins ties), built on dailyTimeInRange so the numbers
 * agree with the day-by-day table. Returns null when no day in the
 * window has any reading, rather than crowning an empty day.
 * Descriptive only, same as computeTimeInRange.
 */
export function bestTimeInRangeDay(readings, lowThreshold = 70, highThreshold = 180, days = 7, nowMs = Date.now()) {
  const rows = dailyTimeInRange(readings, lowThreshold, highThreshold, days, nowMs);
  let best = null;
  for (const row of rows) {
    if (row.count > 0 && (!best || row.pctInRange > best.pctInRange)) {
      best = { dateKey: row.dateKey, pctInRange: row.pctInRange, count: row.count };
    }
  }
  return best;
}
