/**
 * LinkLoop round-2 glucose helpers (client-side, pure functions).
 *
 * Descriptive statistics and personal logging only: these helpers
 * organize the wearer's own notes and summarize their own readings.
 * They never recommend treatment, doses, or clinical action.
 *
 *  - Notes log: timestamped free-text notes (food / activity / mood /
 *    other) kept on device and appended to the CSV export.
 *  - Sensor session: age of the current sensor against the standard
 *    10-day session, shown as a plain countdown.
 *  - Weekly summary: a shareable text recap built from the existing
 *    insight statistics for the loaded period.
 *  - Reading gaps: stretches in the loaded readings with no data,
 *    a descriptive completeness view (the freshness substitute: the
 *    CGM header already shows live/stale age, so round 2 adds the
 *    gap history instead of duplicating that banner).
 *  - Display units: mg/dL / mmol/L conversion for the in-app toggle
 *    (mmol/L = mg/dL / 18, one decimal place).
 */

export var SESSION_DAYS = 10;
export var NOTE_CATEGORIES = [
  { key: 'food', label: 'Food' },
  { key: 'activity', label: 'Activity' },
  { key: 'mood', label: 'Mood' },
  { key: 'note', label: 'Note' },
];

var DAY_MS = 86400000;

function validCategory(key) {
  for (var i = 0; i < NOTE_CATEGORIES.length; i++) {
    if (NOTE_CATEGORIES[i].key === key) return key;
  }
  return 'note';
}

export function createNote(text, category, nowMs) {
  var clean = (text || '').trim();
  if (!clean) return null;
  var now = nowMs || Date.now();
  return {
    id: 'note-' + now + '-' + Math.floor(Math.random() * 100000),
    text: clean.slice(0, 280),
    category: validCategory(category),
    timestamp: new Date(now).toISOString(),
  };
}

export function sortNotesNewest(notes) {
  // Skip non-object entries: one corrupt stored note must not crash
  // every screen that sorts the log (same hardening as glucoseInsights).
  return (notes || []).filter(function (n) { return n && typeof n === 'object'; }).slice().sort(function (a, b) {
    var ta = new Date(a.timestamp).getTime();
    var tb = new Date(b.timestamp).getTime();
    return (isFinite(tb) ? tb : 0) - (isFinite(ta) ? ta : 0);
  });
}

function csvEscape(value) {
  var s = String(value == null ? '' : value);
  if (s.indexOf(',') >= 0 || s.indexOf('"') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function buildCsvWithNotes(readings, notes) {
  var lines = ['timestamp,value_mgdl,trend'];
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp);
    var iso = isNaN(t.getTime()) ? String(r.timestamp || '') : t.toISOString();
    lines.push(iso + ',' + (r.value == null ? '' : r.value) + ',' + csvEscape(r.trend || ''));
  });
  var sorted = sortNotesNewest(notes).slice().reverse();
  if (sorted.length) {
    lines.push('');
    lines.push('timestamp,category,note');
    sorted.forEach(function (n) {
      var t = new Date(n.timestamp);
      var iso = isNaN(t.getTime()) ? String(n.timestamp || '') : t.toISOString();
      lines.push(iso + ',' + csvEscape(n.category || 'note') + ',' + csvEscape(n.text || ''));
    });
  }
  return lines.join('\n');
}

export function sensorSession(startIso, nowMs, sessionDays) {
  if (!startIso) return null;
  var start = new Date(startIso).getTime();
  if (!isFinite(start)) return null;
  var days = sessionDays && sessionDays > 0 ? sessionDays : SESSION_DAYS;
  var now = nowMs || Date.now();
  var end = start + days * DAY_MS;
  var elapsedMs = Math.max(0, now - start);
  var ageDays = Math.floor(elapsedMs / DAY_MS);
  // Clamp to the session length: a start time in the future (clock
  // skew, or a start logged before insertion) otherwise reports more
  // days remaining than the session has (11 on a 10-day sensor).
  var daysRemaining = Math.max(0, Math.min(days, Math.ceil((end - now) / DAY_MS)));
  return {
    startISO: new Date(start).toISOString(),
    endISO: new Date(end).toISOString(),
    sessionDays: days,
    dayOfSession: Math.min(days, ageDays + 1),
    ageDays: ageDays,
    daysRemaining: daysRemaining,
    percentElapsed: Math.max(0, Math.min(100, Math.round((elapsedMs / (days * DAY_MS)) * 100))),
    ended: now >= end,
  };
}

export function readingGaps(readings, minGapMinutes) {
  var threshold = (minGapMinutes && minGapMinutes > 0 ? minGapMinutes : 15) * 60000;
  var times = (readings || []).map(function (r) {
    if (!r || typeof r !== 'object') return NaN;
    return new Date(r.timestamp).getTime();
  }).filter(function (t) { return isFinite(t); }).sort(function (a, b) { return a - b; });
  var gaps = [];
  var longest = 0;
  for (var i = 1; i < times.length; i++) {
    var span = times[i] - times[i - 1];
    if (span > threshold) {
      var minutes = Math.round(span / 60000);
      gaps.push({ startISO: new Date(times[i - 1]).toISOString(), endISO: new Date(times[i]).toISOString(), minutes: minutes });
      if (minutes > longest) longest = minutes;
    }
  }
  return { count: gaps.length, longestMinutes: longest, gaps: gaps };
}

export function convertForDisplay(mgdl, unit) {
  var v = typeof mgdl === 'number' ? mgdl : parseFloat(mgdl);
  if (!isFinite(v)) return null;
  if (unit === 'mmol') return Math.round((v / 18) * 10) / 10;
  return Math.round(v);
}

export function formatForDisplay(mgdl, unit) {
  var v = convertForDisplay(mgdl, unit);
  if (v == null) return '--';
  return unit === 'mmol' ? v.toFixed(1) : String(v);
}

export function buildSummaryText(input) {
  var s = input || {};
  var unitLabel = s.unitLabel || 'mg/dL';
  var lines = [];
  lines.push('LinkLoop summary · ' + (s.periodLabel || 'Loaded period'));
  if (s.readingCount != null) lines.push('Readings: ' + s.readingCount);
  if (s.meanText != null) lines.push('Average: ' + s.meanText + ' ' + unitLabel);
  if (s.gmi != null) lines.push('GMI estimate: ' + s.gmi + '% (an estimate from the average, not a lab A1C)');
  if (s.cv != null) lines.push('Variability (CV): ' + s.cv + '%');
  if (s.lows != null && s.highs != null) lines.push('Below range: ' + s.lows + ' · Above range: ' + s.highs);
  if (s.longestStreak != null) lines.push('Best in-range run: ' + s.longestStreak + ' readings');
  (s.patternLines || []).forEach(function (line) { lines.push(line); });
  if (s.sensorLine) lines.push(s.sensorLine);
  if (s.gapsLine) lines.push(s.gapsLine);
  if (s.noteCount) lines.push('Notes logged in this period: ' + s.noteCount);
  lines.push('Descriptive summary of my own readings only.');
  return lines.join('\n');
}

// Rollup of the on-device notes log for the summary header: total
// count, per-category counts (unknown categories fold into 'note',
// matching createNote), and the newest note's timestamp. Counts only
// the wearer's own logged notes; nothing is invented or filled in.
export function notesSummary(notes) {
  var byCategory = {};
  NOTE_CATEGORIES.forEach(function (c) { byCategory[c.key] = 0; });
  var total = 0;
  var latestMs = 0;
  (notes || []).forEach(function (n) {
    if (!n || typeof n !== 'object') return;
    total++;
    byCategory[validCategory(n.category)]++;
    var t = new Date(n.timestamp).getTime();
    if (isFinite(t) && t > latestMs) latestMs = t;
  });
  return { total: total, byCategory: byCategory, latestISO: latestMs ? new Date(latestMs).toISOString() : null };
}

// Readings per UTC calendar day, oldest first: [{ dateKey, count }].
// The per-day companion to readingGaps: gaps show where data is
// missing, this shows how much data each day actually holds.
// Readings with unparseable timestamps are skipped, never guessed.
export function dailyReadingCounts(readings) {
  var byDay = {};
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return;
    var key = new Date(t).toISOString().slice(0, 10);
    byDay[key] = (byDay[key] || 0) + 1;
  });
  return Object.keys(byDay).sort().map(function (dateKey) {
    return { dateKey: dateKey, count: byDay[dateKey] };
  });
}

// Notes whose timestamps fall inside [startMs, endMs], newest first
// (same ordering as sortNotesNewest). Either bound may be null for an
// open-ended window. Notes with unparseable timestamps are excluded:
// a window query must never silently include a note it cannot place.
// Readings-per-day companion for the notes log: notes per UTC
// calendar day, oldest first ([{ dateKey, count }]). Notes with
// unparseable timestamps are skipped, never guessed, matching
// dailyReadingCounts exactly.
export function dailyNoteCounts(notes) {
  var byDay = {};
  (notes || []).forEach(function (n) {
    if (!n || typeof n !== 'object') return;
    var t = new Date(n.timestamp).getTime();
    if (!isFinite(t)) return;
    var key = new Date(t).toISOString().slice(0, 10);
    byDay[key] = (byDay[key] || 0) + 1;
  });
  return Object.keys(byDay).sort().map(function (dateKey) {
    return { dateKey: dateKey, count: byDay[dateKey] };
  });
}

// Case-insensitive substring search over the notes log, matching the
// note text or its category key, newest first (sortNotesNewest order).
// A blank or missing query returns the whole log newest-first, so the
// search box can double as the log's filter with no special case.
export function searchNotes(notes, query) {
  var q = String(query == null ? '' : query).trim().toLowerCase();
  var sorted = sortNotesNewest(notes);
  if (!q) return sorted;
  return sorted.filter(function (n) {
    var text = String(n.text || '').toLowerCase();
    var category = String(validCategory(n.category)).toLowerCase();
    return text.indexOf(q) >= 0 || category.indexOf(q) >= 0;
  });
}

// Average glucose per UTC calendar day, oldest first:
// [{ dateKey, count, mean }] with mean rounded to a whole mg/dL.
// dailyReadingCounts shows how much data each day holds; this shows
// what the day averaged. Readings with unparseable timestamps or
// non-numeric values are skipped, never guessed or filled in.
export function dailyGlucoseAverages(readings) {
  var byDay = {};
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var key = new Date(t).toISOString().slice(0, 10);
    if (!byDay[key]) byDay[key] = { sum: 0, count: 0 };
    byDay[key].sum += v;
    byDay[key].count++;
  });
  return Object.keys(byDay).sort().map(function (dateKey) {
    var d = byDay[dateKey];
    return { dateKey: dateKey, count: d.count, mean: Math.round(d.sum / d.count) };
  });
}

// Readings whose timestamps fall inside [startMs, endMs], oldest
// first (the chronological order reading lists are consumed in).
// The readings companion to notesInWindow: either bound may be null
// for an open-ended window, and readings with unparseable timestamps
// are excluded rather than silently included.
export function readingsInWindow(readings, startMs, endMs) {
  var start = typeof startMs === 'number' && isFinite(startMs) ? startMs : null;
  var end = typeof endMs === 'number' && isFinite(endMs) ? endMs : null;
  return (readings || []).filter(function (r) {
    if (!r || typeof r !== 'object') return false;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return false;
    if (start != null && t < start) return false;
    if (end != null && t > end) return false;
    return true;
  }).sort(function (a, b) {
    return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
  });
}

// Per-day glucose range: [{ dateKey, count, min, max }] oldest first.
// dailyGlucoseAverages shows what a day averaged; this shows the day's
// spread, which is what a caregiver scanning for lows actually needs.
// Readings with unparseable timestamps or non-numeric values are
// skipped, never guessed or filled in.
export function dailyGlucoseRange(readings) {
  var byDay = {};
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var key = new Date(t).toISOString().slice(0, 10);
    if (!byDay[key]) byDay[key] = { count: 0, min: v, max: v };
    byDay[key].count++;
    if (v < byDay[key].min) byDay[key].min = v;
    if (v > byDay[key].max) byDay[key].max = v;
  });
  return Object.keys(byDay).sort().map(function (dateKey) {
    var d = byDay[dateKey];
    return { dateKey: dateKey, count: d.count, min: Math.round(d.min), max: Math.round(d.max) };
  });
}

// Notes logged on one UTC calendar day ('YYYY-MM-DD'), newest first
// (sortNotesNewest order). The day drill-down companion to
// dailyNoteCounts: counts show which days hold notes, this returns
// them. A malformed day key returns an empty list, never a guess.
export function notesForDay(notes, dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  return sortNotesNewest(notes).filter(function (n) {
    var t = new Date(n.timestamp).getTime();
    return isFinite(t) && new Date(t).toISOString().slice(0, 10) === dateKey;
  });
}

// Average glucose per UTC calendar week, oldest first:
// [{ weekKey, count, mean }] where weekKey is the Monday of the week
// (YYYY-MM-DD) and mean is rounded to a whole mg/dL. The weekly
// companion to dailyGlucoseAverages: days show the detail, weeks show
// the trend a caregiver reviews at a check-in. Readings with
// unparseable timestamps or non-numeric values are skipped, never
// guessed or filled in.
export function weeklyGlucoseAverages(readings) {
  var byWeek = {};
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var d = new Date(t);
    var monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    var key = new Date(monday).toISOString().slice(0, 10);
    if (!byWeek[key]) byWeek[key] = { sum: 0, count: 0 };
    byWeek[key].sum += v;
    byWeek[key].count++;
  });
  return Object.keys(byWeek).sort().map(function (weekKey) {
    var w = byWeek[weekKey];
    return { weekKey: weekKey, count: w.count, mean: Math.round(w.sum / w.count) };
  });
}

// Readings logged on one UTC calendar day ('YYYY-MM-DD'), oldest
// first (the chronological order reading lists are consumed in). The
// readings companion to notesForDay: the per-day rollups show which
// days hold data, this returns the day itself for a drill-down. A
// malformed day key returns an empty list, never a guess, and
// readings with unparseable timestamps are excluded.
export function readingsForDay(readings, dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  return (readings || []).filter(function (r) {
    if (!r || typeof r !== 'object') return false;
    var t = new Date(r.timestamp).getTime();
    return isFinite(t) && new Date(t).toISOString().slice(0, 10) === dateKey;
  }).sort(function (a, b) {
    return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
  });
}

// Per-week glucose range: [{ weekKey, count, min, max }] oldest first,
// weekKey the Monday of the week (same keying as
// weeklyGlucoseAverages). Averages show the trend and ranges show the
// spread within each week of a check-in review. Readings with
// unparseable timestamps or non-numeric values are skipped, never
// guessed or filled in.
export function weeklyGlucoseRange(readings) {
  var byWeek = {};
  (readings || []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    var t = new Date(r.timestamp).getTime();
    if (!isFinite(t)) return;
    var v = typeof r.value === 'number' ? r.value : parseFloat(r.value);
    if (!isFinite(v)) return;
    var d = new Date(t);
    var monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    var key = new Date(monday).toISOString().slice(0, 10);
    if (!byWeek[key]) byWeek[key] = { count: 0, min: v, max: v };
    byWeek[key].count++;
    if (v < byWeek[key].min) byWeek[key].min = v;
    if (v > byWeek[key].max) byWeek[key].max = v;
  });
  return Object.keys(byWeek).sort().map(function (weekKey) {
    var w = byWeek[weekKey];
    return { weekKey: weekKey, count: w.count, min: Math.round(w.min), max: Math.round(w.max) };
  });
}

export function notesInWindow(notes, startMs, endMs) {
  var start = typeof startMs === 'number' && isFinite(startMs) ? startMs : null;
  var end = typeof endMs === 'number' && isFinite(endMs) ? endMs : null;
  return sortNotesNewest(notes).filter(function (n) {
    var t = new Date(n.timestamp).getTime();
    if (!isFinite(t)) return false;
    if (start != null && t < start) return false;
    if (end != null && t > end) return false;
    return true;
  });
}

export default {
  SESSION_DAYS: SESSION_DAYS,
  NOTE_CATEGORIES: NOTE_CATEGORIES,
  createNote: createNote,
  sortNotesNewest: sortNotesNewest,
  buildCsvWithNotes: buildCsvWithNotes,
  sensorSession: sensorSession,
  readingGaps: readingGaps,
  convertForDisplay: convertForDisplay,
  formatForDisplay: formatForDisplay,
  buildSummaryText: buildSummaryText,
  notesSummary: notesSummary,
  dailyReadingCounts: dailyReadingCounts,
  notesInWindow: notesInWindow,
  dailyNoteCounts: dailyNoteCounts,
  searchNotes: searchNotes,
  dailyGlucoseAverages: dailyGlucoseAverages,
  readingsInWindow: readingsInWindow,
  dailyGlucoseRange: dailyGlucoseRange,
  notesForDay: notesForDay,
  weeklyGlucoseAverages: weeklyGlucoseAverages,
  readingsForDay: readingsForDay,
  weeklyGlucoseRange: weeklyGlucoseRange,
};
