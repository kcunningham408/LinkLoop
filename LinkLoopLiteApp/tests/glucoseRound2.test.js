'use strict';
/**
 * Tests for config/glucoseRound2.js — notes log helpers and CSV export.
 * Same strip-loader approach as tests/glucoseInsights.test.js: the
 * module is ESM with no imports, so the test strips `export` keywords
 * and evaluates the real source.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadRound2() {
  const file = path.join(__dirname, '..', 'config', 'glucoseRound2.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('glucoseRound2.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source
    .replace(/^export\s+default\s+/gm, 'module.exports.default = ')
    .replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports.fns = { createNote, sortNotesNewest, buildCsvWithNotes, sensorSession, readingGaps, notesSummary, dailyReadingCounts, notesInWindow, dailyNoteCounts, searchNotes, dailyGlucoseAverages, readingsInWindow, dailyGlucoseRange, notesForDay, weeklyGlucoseAverages, readingsForDay, weeklyGlucoseRange };`
  );
  evaluate(module, module.exports);
  return module.exports.fns;
}

const { sortNotesNewest, buildCsvWithNotes, sensorSession, readingGaps, notesSummary, dailyReadingCounts, notesInWindow, dailyNoteCounts, searchNotes, dailyGlucoseAverages, readingsInWindow, dailyGlucoseRange, notesForDay, weeklyGlucoseAverages, readingsForDay } = loadRound2();
const R = (value, ts) => ({ value, timestamp: ts, trend: 'flat' });

describe('null-entry hardening (merged or stored lists)', () => {
  const mixed = [null, R(100, '2026-01-01T00:00:00.000Z'), 'junk', R(110, '2026-01-01T01:00:00.000Z')];

  test('buildCsvWithNotes skips non-object readings and notes', () => {
    const csv = buildCsvWithNotes(mixed, [null, { timestamp: '2026-01-01T00:30:00.000Z', category: 'food', text: 'snack' }]);
    const lines = csv.split('\n');
    assert.equal(lines[0], 'timestamp,value_mgdl,trend');
    assert.ok(lines.some((l) => l.includes(',100,')));
    assert.ok(lines.some((l) => l.includes('snack')));
  });

  test('readingGaps skips non-object readings', () => {
    const g = readingGaps(mixed, 15);
    assert.equal(g.count, 1);
    assert.equal(g.longestMinutes, 60);
  });

  test('sortNotesNewest skips non-object notes', () => {
    const sorted = sortNotesNewest([null, { timestamp: '2026-01-01T00:00:00.000Z', text: 'a' }, { timestamp: '2026-01-02T00:00:00.000Z', text: 'b' }]);
    assert.equal(sorted.length, 2);
    assert.equal(sorted[0].text, 'b');
  });
});

describe('notesSummary', () => {
  test('counts per category, folds unknown categories into note, reports latest', () => {
    const s = notesSummary([
      { category: 'food', timestamp: '2026-01-01T00:00:00.000Z' },
      { category: 'mood', timestamp: '2026-01-03T00:00:00.000Z' },
      { category: 'weird', timestamp: '2026-01-02T00:00:00.000Z' },
      null,
    ]);
    assert.equal(s.total, 3);
    assert.equal(s.byCategory.food, 1);
    assert.equal(s.byCategory.mood, 1);
    assert.equal(s.byCategory.note, 1);
    assert.equal(s.latestISO, '2026-01-03T00:00:00.000Z');
  });

  test('empty log reports zero and null latest', () => {
    const s = notesSummary([]);
    assert.equal(s.total, 0);
    assert.equal(s.latestISO, null);
  });
});

describe('dailyReadingCounts', () => {
  test('counts readings per UTC day, oldest first, skipping junk', () => {
    const out = dailyReadingCounts([
      R(100, '2026-01-02T01:00:00.000Z'),
      R(110, '2026-01-01T23:00:00.000Z'),
      R(120, '2026-01-02T02:00:00.000Z'),
      null,
      R(130, 'not-a-date'),
    ]);
    assert.deepEqual(out, [
      { dateKey: '2026-01-01', count: 1 },
      { dateKey: '2026-01-02', count: 2 },
    ]);
  });

  test('empty input returns an empty list', () => {
    assert.deepEqual(dailyReadingCounts([]), []);
    assert.deepEqual(dailyReadingCounts(null), []);
  });
});

describe('notesInWindow', () => {
  const notes = [
    { text: 'a', timestamp: '2026-01-01T00:00:00.000Z' },
    { text: 'b', timestamp: '2026-01-05T00:00:00.000Z' },
    { text: 'c', timestamp: '2026-01-10T00:00:00.000Z' },
    { text: 'bad', timestamp: 'nope' },
  ];

  test('returns only in-window notes, newest first, bounds inclusive', () => {
    const out = notesInWindow(notes, Date.parse('2026-01-01T00:00:00.000Z'), Date.parse('2026-01-05T00:00:00.000Z'));
    assert.deepEqual(out.map((n) => n.text), ['b', 'a']);
  });

  test('open-ended bounds work on either side', () => {
    assert.deepEqual(notesInWindow(notes, Date.parse('2026-01-06T00:00:00.000Z'), null).map((n) => n.text), ['c']);
    assert.deepEqual(notesInWindow(notes, null, Date.parse('2026-01-04T00:00:00.000Z')).map((n) => n.text), ['a']);
  });
});

describe('csvEscape carriage returns', () => {
  test('a note containing a CR is quoted so it cannot split the CSV row', () => {
    const csv = buildCsvWithNotes([], [{ timestamp: '2026-01-01T00:00:00.000Z', category: 'food', text: 'a\rb' }]);
    assert.ok(csv.split('\n').some((l) => l.includes('"a\rb"')));
  });
});

describe('dailyNoteCounts', () => {
  test('counts notes per UTC day, oldest first, skipping junk', () => {
    const out = dailyNoteCounts([
      { text: 'a', timestamp: '2026-01-02T01:00:00.000Z' },
      { text: 'b', timestamp: '2026-01-01T23:00:00.000Z' },
      { text: 'c', timestamp: '2026-01-02T02:00:00.000Z' },
      null,
      { text: 'bad', timestamp: 'not-a-date' },
    ]);
    assert.deepEqual(out, [
      { dateKey: '2026-01-01', count: 1 },
      { dateKey: '2026-01-02', count: 2 },
    ]);
  });
  test('empty input returns an empty list', () => {
    assert.deepEqual(dailyNoteCounts([]), []);
    assert.deepEqual(dailyNoteCounts(null), []);
  });
});

describe('searchNotes', () => {
  const notes = [
    { text: 'Ate pasta', category: 'food', timestamp: '2026-01-01T00:00:00.000Z' },
    { text: 'Walked the dog', category: 'activity', timestamp: '2026-01-03T00:00:00.000Z' },
    { text: 'Pasta again', category: 'note', timestamp: '2026-01-02T00:00:00.000Z' },
  ];
  test('matches text case-insensitively, newest first', () => {
    assert.deepEqual(searchNotes(notes, 'PASTA').map((n) => n.text), ['Pasta again', 'Ate pasta']);
  });
  test('matches the category key', () => {
    assert.deepEqual(searchNotes(notes, 'activity').map((n) => n.text), ['Walked the dog']);
  });
  test('blank query returns the whole log newest first', () => {
    assert.deepEqual(searchNotes(notes, '  ').map((n) => n.text), ['Walked the dog', 'Pasta again', 'Ate pasta']);
    assert.deepEqual(searchNotes(notes, 'zzz'), []);
  });
});

describe('dailyGlucoseAverages', () => {
  test('averages per UTC day, oldest first, skipping junk and bad values', () => {
    const out = dailyGlucoseAverages([
      R(100, '2026-01-02T01:00:00.000Z'),
      R(110, '2026-01-01T23:00:00.000Z'),
      R(120, '2026-01-02T02:00:00.000Z'),
      R('90', '2026-01-01T10:00:00.000Z'),
      null,
      R(130, 'not-a-date'),
      { timestamp: '2026-01-02T03:00:00.000Z' },
    ]);
    assert.deepEqual(out, [
      { dateKey: '2026-01-01', count: 2, mean: 100 },
      { dateKey: '2026-01-02', count: 2, mean: 110 },
    ]);
  });
  test('empty input returns an empty list', () => {
    assert.deepEqual(dailyGlucoseAverages([]), []);
    assert.deepEqual(dailyGlucoseAverages(null), []);
  });
});

describe('readingsInWindow', () => {
  const readings = [
    R(100, '2026-01-05T00:00:00.000Z'),
    R(110, '2026-01-01T00:00:00.000Z'),
    R(120, '2026-01-10T00:00:00.000Z'),
    R(130, 'nope'),
    null,
  ];
  test('returns only in-window readings, oldest first, bounds inclusive', () => {
    const out = readingsInWindow(readings, Date.parse('2026-01-01T00:00:00.000Z'), Date.parse('2026-01-05T00:00:00.000Z'));
    assert.deepEqual(out.map((r) => r.value), [110, 100]);
  });
  test('open-ended bounds work on either side', () => {
    assert.deepEqual(readingsInWindow(readings, Date.parse('2026-01-06T00:00:00.000Z'), null).map((r) => r.value), [120]);
    assert.deepEqual(readingsInWindow(readings, null, Date.parse('2026-01-04T00:00:00.000Z')).map((r) => r.value), [110]);
  });
});

describe('csv export missing values', () => {
  test('a reading with no value exports an empty field, never the text undefined', () => {
    const csv = buildCsvWithNotes([{ timestamp: '2026-01-01T00:00:00.000Z', trend: 'flat' }], []);
    const row = csv.split('\n')[1];
    assert.equal(row, '2026-01-01T00:00:00.000Z,,flat');
  });
});

describe('dailyGlucoseRange (2026-12-05)', () => {
  const readings = [
    R(150, '2026-01-02T10:00:00.000Z'), R(90, '2026-01-02T08:00:00.000Z'), R(200, '2026-01-02T12:00:00.000Z'),
    R(120, '2026-01-01T09:00:00.000Z'), R('junk', '2026-01-01T10:00:00.000Z'), R(80, 'nope'), null,
  ];
  test('per-day min/max/count, oldest first, junk skipped', () => {
    assert.deepEqual(dailyGlucoseRange(readings), [
      { dateKey: '2026-01-01', count: 1, min: 120, max: 120 },
      { dateKey: '2026-01-02', count: 3, min: 90, max: 200 },
    ]);
  });
  test('empty input yields an empty list', () => {
    assert.deepEqual(dailyGlucoseRange([]), []);
    assert.deepEqual(dailyGlucoseRange(null), []);
  });
});

describe('notesForDay (2026-12-05)', () => {
  const notes = [
    { text: 'lunch', category: 'food', timestamp: '2026-01-02T12:00:00.000Z' },
    { text: 'run', category: 'activity', timestamp: '2026-01-02T08:00:00.000Z' },
    { text: 'other day', category: 'note', timestamp: '2026-01-03T08:00:00.000Z' },
    null,
  ];
  test('returns only that day, newest first', () => {
    assert.deepEqual(notesForDay(notes, '2026-01-02').map((n) => n.text), ['lunch', 'run']);
  });
  test('malformed day key returns empty, never a guess', () => {
    assert.deepEqual(notesForDay(notes, 'Jan 2'), []);
    assert.deepEqual(notesForDay(notes, null), []);
  });
});

describe('weeklyGlucoseAverages (2026-12-06)', () => {
  // 2026-01-05 is a Monday; 2026-01-04 (Sunday) belongs to the week
  // starting Monday 2025-12-29.
  const readings = [
    R(100, '2026-01-05T08:00:00.000Z'), R(140, '2026-01-07T08:00:00.000Z'),
    R(200, '2026-01-04T08:00:00.000Z'),
    R(120, '2026-01-12T08:00:00.000Z'), R('junk', '2026-01-12T09:00:00.000Z'), R(80, 'nope'), null,
  ];
  test('per-Monday-week mean/count, oldest first, junk skipped', () => {
    assert.deepEqual(weeklyGlucoseAverages(readings), [
      { weekKey: '2025-12-29', count: 1, mean: 200 },
      { weekKey: '2026-01-05', count: 2, mean: 120 },
      { weekKey: '2026-01-12', count: 1, mean: 120 },
    ]);
  });
  test('empty input yields an empty list', () => {
    assert.deepEqual(weeklyGlucoseAverages([]), []);
    assert.deepEqual(weeklyGlucoseAverages(null), []);
  });
});

describe('readingsForDay (2026-12-06)', () => {
  const readings = [
    R(150, '2026-01-02T10:00:00.000Z'), R(90, '2026-01-02T08:00:00.000Z'),
    R(120, '2026-01-03T09:00:00.000Z'), R(80, 'nope'), null,
  ];
  test('returns only that day, oldest first', () => {
    assert.deepEqual(readingsForDay(readings, '2026-01-02').map((r) => r.value), [90, 150]);
  });
  test('malformed day key returns empty, never a guess', () => {
    assert.deepEqual(readingsForDay(readings, 'Jan 2'), []);
    assert.deepEqual(readingsForDay(readings, null), []);
  });
});

describe('sensorSession future start (2026-12-06 fix)', () => {
  const now = Date.parse('2026-01-10T00:00:00.000Z');
  test('daysRemaining never exceeds the session length', () => {
    const s = sensorSession(new Date(now + 86400000).toISOString(), now);
    assert.equal(s.sessionDays, 10);
    assert.equal(s.daysRemaining, 10);
    assert.equal(s.dayOfSession, 1);
  });
  test('a normal mid-session start is unchanged', () => {
    const s = sensorSession(new Date(now - 3 * 86400000).toISOString(), now);
    assert.equal(s.daysRemaining, 7);
    assert.equal(s.dayOfSession, 4);
  });
});

describe('weeklyGlucoseRange (2026-12-07)', () => {
  const { weeklyGlucoseRange } = loadRound2();
  test('groups readings by Monday-start week with min and max', () => {
    const readings = [
      { value: 90, timestamp: '2026-01-05T08:00:00.000Z' },
      { value: 200, timestamp: '2026-01-07T08:00:00.000Z' },
      { value: 120, timestamp: '2026-01-12T08:00:00.000Z' },
    ];
    assert.deepEqual(weeklyGlucoseRange(readings), [
      { weekKey: '2026-01-05', count: 2, min: 90, max: 200 },
      { weekKey: '2026-01-12', count: 1, min: 120, max: 120 },
    ]);
  });
  test('skips junk readings and empty input', () => {
    assert.deepEqual(weeklyGlucoseRange([{ value: 'x', timestamp: '2026-01-05T08:00:00.000Z' }, null, { value: 100, timestamp: 'bad' }]), []);
    assert.deepEqual(weeklyGlucoseRange([]), []);
    assert.deepEqual(weeklyGlucoseRange(null), []);
  });
});
