/**
 * graphMath.js — Pure math for the Today glucose graph.
 *
 * No imports, so the node test suite can load it directly.
 */

/**
 * Y range that fits the data and both thresholds with breathing room,
 * rounded to tidy numbers and clamped to a sensible glucose span.
 * Adaptive: a quiet night shows detail, a spike still fits.
 */
export function yRange(values, low, high) {
  const list = (values || []).filter((v) => Number.isFinite(Number(v)));
  const lo = Math.min(low, ...(list.length ? list : [low]));
  const hi = Math.max(high, ...(list.length ? list : [high]));
  let min = Math.max(40, Math.floor((lo - 15) / 10) * 10);
  let max = Math.min(400, Math.ceil((hi + 20) / 10) * 10);
  if (max - min < 120) max = min + 120;
  return { min, max };
}

/**
 * Monotone cubic interpolation (Fritsch-Carlson) as an SVG path. Unlike
 * a Catmull-Rom curve it never overshoots between readings, so the
 * line never invents a peak or a dip that the readings did not have.
 * points: [{x, y}] sorted by x.
 */
export function monotonePath(points) {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M ${points[0].x} ${points[0].y}`;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1].x - points[i].x || 1e-6);
    m.push((points[i + 1].y - points[i].y) / dx[i]);
  }
  const t = new Array(n);
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i];
    d += ` C ${points[i].x + h / 3} ${points[i].y + (t[i] * h) / 3} ${points[i + 1].x - h / 3} ${points[i + 1].y - (t[i + 1] * h) / 3} ${points[i + 1].x} ${points[i + 1].y}`;
  }
  return d;
}

/**
 * A gap in the data longer than this breaks the line instead of
 * drawing a bridge across missing time (sensor warm-up, signal loss).
 * Returns arrays of consecutive points.
 */
export function splitOnGaps(points, maxGapMs) {
  const runs = [];
  let run = [];
  for (const p of points) {
    if (run.length && p.t - run[run.length - 1].t > maxGapMs) {
      runs.push(run);
      run = [];
    }
    run.push(p);
  }
  if (run.length) runs.push(run);
  return runs;
}

/** Nearest reading to an x position, or null. points: [{x}]. */
export function nearestByX(points, x) {
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = Math.abs(points[i].x - x);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Hour tick labels across a window: 3 / 5 evenly spaced stops. */
export function timeTicks(startMs, endMs, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const f = count === 1 ? 0 : i / (count - 1);
    out.push({ f, ms: startMs + f * (endMs - startMs) });
  }
  return out;
}
