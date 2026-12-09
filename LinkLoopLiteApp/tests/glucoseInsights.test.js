'use strict';
/**
 * Tests for config/glucoseInsights.js — pure descriptive statistics
 * over the wearer's own readings.
 *
 * Same loader approach as tests/timeInRange.test.js: the module is
 * ESM with no imports, so the test strips the `export` keywords and
 * evaluates the real source.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadInsights() {
  const file = path.join(__dirname, '..', 'config', 'glucoseInsights.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('glucoseInsights.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source
    .replace(/^export\s+default\s+/gm, 'module.exports.default = ')
    .replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports.fns = { meanOf, gmiFromMean, variability, timeOfDayPattern, rangeEvents, glucosePercentiles, excursionSummary, longestExcursion, readingsToCsv };`
  );
  evaluate(module, module.exports);
  return module.exports.fns;
}

const { meanOf, variability, timeOfDayPattern, rangeEvents, glucosePercentiles, excursionSummary, readingsToCsv } = loadInsights();

const R = (value) => ({ value, timestamp: '2026-11-27T12:00:00Z' });

describe('glucosePercentiles', () => {
  test('returns null with no valid readings', () => {
    assert.equal(glucosePercentiles([]), null);
    assert.equal(glucosePercentiles(null), null);
    assert.equal(glucosePercentiles([{ value: 'nope' }]), null);
  });

  test('computes AGP percentiles over sorted values', () => {
    const readings = [200, 60, 100, 140, 180, 90, 110, 130, 150, 170, 80].map(R);
    const p = glucosePercentiles(readings);
    assert.equal(p.count, 11);
    assert.equal(p.median, 130);
    assert.equal(p.p25, 95);
    assert.equal(p.p75, 160);
    assert.ok(p.p5 >= 60 && p.p5 <= 80);
    assert.ok(p.p95 >= 180 && p.p95 <= 200);
  });

  test('a single reading reports that value at every percentile', () => {
    const p = glucosePercentiles([R(123)]);
    assert.deepEqual(p, { count: 1, p5: 123, p25: 123, median: 123, p75: 123, p95: 123 });
  });

  test('skips junk entries instead of throwing', () => {
    const p = glucosePercentiles([null, 'x', R(100), undefined, R(200)]);
    assert.equal(p.count, 2);
    assert.equal(p.median, 150);
  });
});

describe('null-entry hardening (stored or merged reading lists)', () => {
  const mixed = [null, R(100), 'junk', R(200), undefined];

  test('meanOf ignores non-object entries', () => {
    assert.equal(meanOf(mixed), 150);
  });

  test('variability ignores non-object entries', () => {
    const v = variability(mixed);
    assert.equal(v.sd, 50);
    assert.equal(v.cv, 33);
  });

  test('timeOfDayPattern ignores non-object entries', () => {
    const blocks = timeOfDayPattern(mixed);
    const total = blocks.reduce((s, b) => s + b.count, 0);
    assert.equal(total, 2);
  });

  test('rangeEvents ignores non-object entries', () => {
    const e = rangeEvents(mixed, 70, 180);
    assert.equal(e.highs, 1);
    assert.equal(e.lows, 0);
    assert.equal(e.longestInRangeStreak, 1);
  });

  test('readingsToCsv skips non-object entries and keeps valid rows', () => {
    const csv = readingsToCsv(mixed);
    const lines = csv.split('\n');
    assert.equal(lines[0], 'timestamp,value_mgdl,trend');
    assert.equal(lines.length, 3);
    assert.ok(lines[1].includes(',100,'));
    assert.ok(lines[2].includes(',200,'));
  });

  test('readingsToCsv exports a missing value as an empty field, never undefined', () => {
    const csv = readingsToCsv([{ timestamp: '2026-01-01T00:00:00.000Z', trend: 'flat' }]);
    assert.equal(csv.split('\n')[1], '2026-01-01T00:00:00.000Z,,flat');
  });

  test('readingsToCsv quotes a trend containing a comma so the row keeps 3 columns', () => {
    const csv = readingsToCsv([{ value: 120, timestamp: '2026-01-01T00:00:00.000Z', trend: 'up,fast' }]);
    assert.equal(csv.split('\n')[1], '2026-01-01T00:00:00.000Z,120,"up,fast"');
  });
});

describe('excursionSummary (episodes, not raw reading counts)', () => {
  const { excursionSummary } = loadInsights();
  const R = (value) => ({ value, timestamp: '2026-01-01T00:00:00.000Z' });

  test('counts distinct episodes and longest runs per direction', () => {
    const e = excursionSummary([R(60), R(65), R(100), R(60), R(200), R(210), R(100)], 70, 180);
    assert.equal(e.lowEpisodes, 2);
    assert.equal(e.highEpisodes, 1);
    assert.equal(e.longestLowRun, 2);
    assert.equal(e.longestHighRun, 2);
  });

  test('one long stretch is one episode', () => {
    const e = excursionSummary([R(50), R(55), R(60), R(65)], 70, 180);
    assert.equal(e.lowEpisodes, 1);
    assert.equal(e.longestLowRun, 4);
  });

  test('empty and junk input yields zeroes, never fabricated episodes', () => {
    assert.deepEqual(excursionSummary([], 70, 180), { lowEpisodes: 0, highEpisodes: 0, longestLowRun: 0, longestHighRun: 0 });
    assert.equal(excursionSummary([null, 'junk'], 70, 180).lowEpisodes, 0);
  });
});

describe('variability valid-count guard (2026-12-05)', () => {
  test('one valid reading plus junk is not zero variability', () => {
    assert.equal(variability([R(100), { value: 'junk' }, null]), null);
    assert.equal(variability([R(100)]), null);
  });
  test('two valid readings still compute sd/cv', () => {
    const v = variability([R(100), R(120)]);
    assert.equal(v.sd, 10);
    assert.equal(v.cv, 9);
  });
});

describe('longestExcursion (2026-12-07)', () => {
  const { longestExcursion } = loadInsights();
  const R = (value, ts) => ({ value, timestamp: ts });
  test('names the longest low episode with its timestamps', () => {
    const readings = [
      R(60, '2026-01-05T01:00:00.000Z'), R(55, '2026-01-05T01:05:00.000Z'), R(58, '2026-01-05T01:10:00.000Z'),
      R(120, '2026-01-05T02:00:00.000Z'),
      R(200, '2026-01-05T03:00:00.000Z'), R(210, '2026-01-05T03:05:00.000Z'),
    ];
    assert.deepEqual(longestExcursion(readings, 70, 180), {
      kind: 'low', count: 3, startISO: '2026-01-05T01:00:00.000Z', endISO: '2026-01-05T01:10:00.000Z',
    });
  });
  test('all in range and junk input yield a null kind', () => {
    assert.equal(longestExcursion([R(100), R(120)], 70, 180).kind, null);
    assert.deepEqual(longestExcursion([null, 'junk'], 70, 180), { kind: null, count: 0, startISO: null, endISO: null });
  });
});
