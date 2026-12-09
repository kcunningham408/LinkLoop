'use strict';
/**
 * Tests for config/timeInRange.js — the pure Time in Range computation
 * behind components/TimeInRangeCard.js.
 *
 * Same loader approach as tests/units.test.js: timeInRange.js is ESM
 * (transpiled by Metro in the app) but pure (no imports), so the test
 * loads the real source, strips the `export` keywords, and evaluates it.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadTimeInRange() {
  const file = path.join(__dirname, '..', 'config', 'timeInRange.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('timeInRange.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { computeTimeInRange, dailyTimeInRange, compareTimeInRange, bestTimeInRangeDay };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { computeTimeInRange, dailyTimeInRange, compareTimeInRange } = loadTimeInRange();

const NOW = new Date('2026-11-27T12:00:00Z').getTime();
const at = (hoursAgo, value) => ({
  value,
  timestamp: new Date(NOW - hoursAgo * 60 * 60 * 1000).toISOString(),
});

describe('computeTimeInRange', () => {
  test('splits below, in range, and above using the given thresholds', () => {
    const readings = [at(1, 60), at(2, 100), at(3, 140), at(4, 200)];
    const r = computeTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.count, 4);
    assert.equal(r.pctBelow, 25);
    assert.equal(r.pctInRange, 50);
    assert.equal(r.pctAbove, 25);
  });

  test('threshold boundary values count as in range', () => {
    const readings = [at(1, 70), at(1, 180)];
    const r = computeTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.pctInRange, 100);
  });

  test('respects custom thresholds', () => {
    const readings = [at(1, 75), at(1, 120)];
    const r = computeTimeInRange(readings, 80, 140, 24, NOW);
    assert.equal(r.pctBelow, 50);
    assert.equal(r.pctInRange, 50);
  });

  test('excludes readings older than the window', () => {
    const readings = [at(1, 100), at(30, 250)];
    const r = computeTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.count, 1);
    assert.equal(r.pctInRange, 100);
  });

  test('empty or invalid input returns zeros', () => {
    assert.deepEqual(computeTimeInRange([], 70, 180, 24, NOW), {
      count: 0, below: 0, inRange: 0, above: 0, pctBelow: 0, pctInRange: 0, pctAbove: 0,
    });
    const r = computeTimeInRange([{ value: 'nope', timestamp: new Date(NOW).toISOString() }], 70, 180, 24, NOW);
    assert.equal(r.count, 0);
    assert.equal(computeTimeInRange(null, 70, 180, 24, NOW).count, 0);
  });

  test('percents are rounded whole numbers', () => {
    const readings = [at(1, 60), at(1, 100), at(1, 110)];
    const r = computeTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.pctBelow, 33);
    assert.equal(r.pctInRange, 67);
  });
});

describe('dailyTimeInRange', () => {
  test('returns one entry per day, oldest first, ending today', () => {
    const days = dailyTimeInRange([], 70, 180, 3, NOW);
    assert.equal(days.length, 3);
    assert.ok(days[0].dateKey < days[1].dateKey);
    assert.ok(days[1].dateKey < days[2].dateKey);
    assert.equal(days[2].count, 0);
  });

  test('buckets readings into their own calendar day only', () => {
    const readings = [at(1, 100), at(26, 250), at(50, 60)];
    const days = dailyTimeInRange(readings, 70, 180, 3, NOW);
    assert.equal(days[2].count, 1);
    assert.equal(days[2].pctInRange, 100);
    assert.equal(days[1].count, 1);
    assert.equal(days[1].pctAbove, 100);
    assert.equal(days[0].count, 1);
    assert.equal(days[0].pctBelow, 100);
  });

  test('skips junk entries without throwing', () => {
    const days = dailyTimeInRange([null, { value: 'x' }, at(2, 120)], 70, 180, 2, NOW);
    assert.equal(days[1].count, 1);
    assert.equal(days[1].pctInRange, 100);
  });
});

describe('compareTimeInRange', () => {
  test('reports current vs previous window with point deltas', () => {
    const readings = [
      at(1, 100), at(2, 110), // current window: all in range
      at(25, 60), at(26, 100), // previous window: half below
    ];
    const r = compareTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.current.pctInRange, 100);
    assert.equal(r.previous.pctInRange, 50);
    assert.equal(r.previous.pctBelow, 50);
    assert.equal(r.delta.pctInRange, 50);
    assert.equal(r.delta.pctBelow, -50);
  });

  test('readings older than two windows are excluded from previous', () => {
    const readings = [at(1, 100), at(100, 250)];
    const r = compareTimeInRange(readings, 70, 180, 24, NOW);
    assert.equal(r.previous.count, 0);
    assert.equal(r.delta.pctInRange, 100);
  });

  test('empty input yields zeros and zero deltas', () => {
    const r = compareTimeInRange([], 70, 180, 24, NOW);
    assert.equal(r.current.count, 0);
    assert.equal(r.previous.count, 0);
    assert.deepEqual(r.delta, { pctBelow: 0, pctInRange: 0, pctAbove: 0 });
  });
});

describe('bestTimeInRangeDay (2026-12-07)', () => {
  const { bestTimeInRangeDay } = loadTimeInRange();
  const NOW = new Date(2026, 0, 10, 12, 0, 0).getTime();
  const onDay = (back, value) => {
    const d = new Date(2026, 0, 10 - back, 10, 0, 0);
    return { value, timestamp: d.toISOString() };
  };
  test('names the day with the highest in-range share', () => {
    const readings = [onDay(1, 100), onDay(1, 250), onDay(0, 100), onDay(0, 110)];
    const best = bestTimeInRangeDay(readings, 70, 180, 7, NOW);
    assert.equal(best.pctInRange, 100);
    assert.equal(best.count, 2);
    assert.equal(best.dateKey, '2026-01-10');
  });
  test('returns null when no day has readings', () => {
    assert.equal(bestTimeInRangeDay([], 70, 180, 7, NOW), null);
    assert.equal(bestTimeInRangeDay(null, 70, 180, 7, NOW), null);
  });
});
