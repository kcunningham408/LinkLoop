/**
 * LinkLoop glucose insights (client-side).
 *
 * Pure functions over the readings the CGM screen already loads
 * ({ value in mg/dL, timestamp, trend }). Descriptive statistics
 * only: they summarize the wearer's own data and never recommend
 * treatment changes.
 *
 *  - GMI: Glucose Management Indicator, the published estimate
 *    GMI (%) = 3.31 + 0.02392 x mean glucose (mg/dL)
 *    (Bergenstal et al., Diabetes Care 2018). An estimate of what a
 *    lab A1C often looks like at this average; not a lab result.
 *  - CV: coefficient of variation, SD / mean x 100. The commonly
 *    cited stability target is 36% or below.
 */

export function meanOf(readings) {
  if (!readings || !readings.length) return null;
  var sum = 0;
  var n = 0;
  readings.forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (isFinite(v)) { sum += v; n++; }
  });
  return n ? sum / n : null;
}

export function gmiFromMean(meanMgdl) {
  if (meanMgdl == null || !isFinite(meanMgdl) || meanMgdl <= 0) return null;
  return Math.round((3.31 + 0.02392 * meanMgdl) * 10) / 10;
}

export function variability(readings) {
  var mean = meanOf(readings);
  if (mean == null || !readings || readings.length < 2) return null;
  var sq = 0;
  var n = 0;
  readings.forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (isFinite(v)) { sq += (v - mean) * (v - mean); n++; }
  });
  // Fewer than two VALID readings cannot show variability: with one
  // valid value the SD computes as 0 and the wearer would be told
  // their glucose never varies. The old guard counted raw entries, so
  // one valid reading plus junk still passed it.
  if (n < 2) return null;
  var sd = Math.sqrt(sq / n);
  return { sd: Math.round(sd), cv: Math.round((sd / mean) * 100) };
}

var BLOCKS = [
  { key: 'night', label: 'Night · 12a–6a', test: function (h) { return h < 6; } },
  { key: 'morning', label: 'Morning · 6a–12p', test: function (h) { return h >= 6 && h < 12; } },
  { key: 'afternoon', label: 'Afternoon · 12p–6p', test: function (h) { return h >= 12 && h < 18; } },
  { key: 'evening', label: 'Evening · 6p–12a', test: function (h) { return h >= 18; } },
];

export function timeOfDayPattern(readings) {
  var out = BLOCKS.map(function (b) { return { key: b.key, label: b.label, sum: 0, count: 0 }; });
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var d = new Date(r.timestamp);
    if (isNaN(d.getTime())) return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var h = d.getHours();
    for (var i = 0; i < BLOCKS.length; i++) {
      if (BLOCKS[i].test(h)) { out[i].sum += v; out[i].count++; break; }
    }
  });
  return out.map(function (b) {
    return { key: b.key, label: b.label, count: b.count, average: b.count ? Math.round(b.sum / b.count) : null };
  });
}

export function rangeEvents(readings, low, high) {
  var lows = 0;
  var highs = 0;
  var longest = 0;
  var run = 0;
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    if (v < low) { lows++; run = 0; }
    else if (v > high) { highs++; run = 0; }
    else { run++; if (run > longest) longest = run; }
  });
  return { lows: lows, highs: highs, longestInRangeStreak: longest };
}

// AGP-style percentile summary of the loaded readings: the 5th, 25th,
// 50th (median), 75th and 95th percentile glucose values, computed by
// linear interpolation over the sorted valid values. This is the data
// behind an Ambulatory Glucose Profile band chart. Returns null when
// there are no valid readings; values are the wearer's own, never
// fabricated or filled in.
export function glucosePercentiles(readings) {
  var values = [];
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (isFinite(v)) values.push(v);
  });
  if (!values.length) return null;
  values.sort(function (a, b) { return a - b; });
  function pct(p) {
    if (values.length === 1) return Math.round(values[0]);
    var idx = (p / 100) * (values.length - 1);
    var lo = Math.floor(idx);
    var hi = Math.ceil(idx);
    if (lo === hi) return Math.round(values[lo]);
    return Math.round(values[lo] + (values[hi] - values[lo]) * (idx - lo));
  }
  return { count: values.length, p5: pct(5), p25: pct(25), median: pct(50), p75: pct(75), p95: pct(95) };
}

// Episode view of out-of-range time: rangeEvents counts individual
// readings, but a caregiver thinks in episodes - one stretch below
// range is one low episode however many readings it spans. Readings
// are consumed in the order given (the loaded list is chronological).
// Returns episode counts and the longest run in each direction.
export function excursionSummary(readings, low, high) {
  var lowEpisodes = 0;
  var highEpisodes = 0;
  var longestLowRun = 0;
  var longestHighRun = 0;
  var runLow = 0;
  var runHigh = 0;
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    if (v < low) { runLow++; runHigh = 0; if (runLow === 1) lowEpisodes++; if (runLow > longestLowRun) longestLowRun = runLow; }
    else if (v > high) { runHigh++; runLow = 0; if (runHigh === 1) highEpisodes++; if (runHigh > longestHighRun) longestHighRun = runHigh; }
    else { runLow = 0; runHigh = 0; }
  });
  return { lowEpisodes: lowEpisodes, highEpisodes: highEpisodes, longestLowRun: longestLowRun, longestHighRun: longestHighRun };
}

// The single longest out-of-range episode in the loaded readings:
// { kind, count, startISO, endISO } where kind is 'low' or 'high',
// count is the readings it spans, and the ISOs are its first and last
// reading timestamps (null when a timestamp cannot be parsed).
// excursionSummary counts episodes and run lengths; this names the
// worst one so a caregiver can find it in the day. First episode wins
// ties. Junk entries are ignored without breaking a run, matching
// excursionSummary. Returns a null-kind result when nothing is out
// of range.
export function longestExcursion(readings, low, high) {
  var best = { kind: null, count: 0, startISO: null, endISO: null };
  var runKind = null;
  var runCount = 0;
  var runStart = null;
  var runEnd = null;
  function closeRun() {
    if (runKind && runCount > best.count) {
      best = { kind: runKind, count: runCount, startISO: runStart, endISO: runEnd };
    }
  }
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var kind = v < low ? 'low' : v > high ? 'high' : null;
    var t = new Date(r.timestamp).getTime();
    var iso = isFinite(t) ? new Date(t).toISOString() : null;
    if (kind && kind === runKind) { runCount++; runEnd = iso; }
    else {
      closeRun();
      runKind = kind;
      runCount = kind ? 1 : 0;
      runStart = kind ? iso : null;
      runEnd = kind ? iso : null;
    }
  });
  closeRun();
  return best;
}

function csvEscapeCell(value) {
  var s = String(value == null ? '' : value);
  if (s.indexOf(',') >= 0 || s.indexOf('"') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function readingsToCsv(readings) {
  var lines = ['timestamp,value_mgdl,trend'];
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp);
    var iso = isNaN(t.getTime()) ? String(r.timestamp || '') : t.toISOString();
    // A missing value exports as an empty field (buildCsvWithNotes in
    // glucoseRound2 already does this; the raw interpolation printed
    // the literal text "undefined"), and the trend is CSV-escaped so
    // a comma in it cannot split the row into a phantom fourth column.
    lines.push(iso + ',' + (r.value == null ? '' : r.value) + ',' + csvEscapeCell(r.trend || ''));
  });
  return lines.join('\n');
}

export default { meanOf, gmiFromMean, variability, timeOfDayPattern, rangeEvents, glucosePercentiles, excursionSummary, longestExcursion, readingsToCsv };
