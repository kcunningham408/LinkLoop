'use strict';
/**
 * Tests for config/graphMath.js — pure math for the Today glucose
 * graph. First coverage for this module. The honesty-critical property
 * is monotonePath's: the Fritsch-Carlson curve never overshoots, so the
 * line never invents a peak or dip the readings did not have; and
 * splitOnGaps breaks the line across missing data instead of bridging.
 *
 * Same loader approach as tests/timeInRange.test.js.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadGraphMath() {
  const file = path.join(__dirname, '..', 'config', 'graphMath.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('graphMath.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source
    .replace(/^export\s+default\s+.*$/gm, '')
    .replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { yRange, monotonePath, splitOnGaps, nearestByX, timeTicks };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { yRange, monotonePath, splitOnGaps, nearestByX, timeTicks } = loadGraphMath();

describe('yRange', () => {
  test('fits the thresholds with padding when there is no data', () => {
    assert.deepEqual(yRange([], 70, 180), { min: 50, max: 200 });
  });

  test('expands to fit a spike above the high threshold', () => {
    assert.deepEqual(yRange([300], 70, 180), { min: 50, max: 320 });
  });

  test('enforces a minimum span so a quiet range still shows detail', () => {
    const r = yRange([100], 90, 110);
    assert.ok(r.max - r.min >= 120, `span ${r.max - r.min} < 120`);
    assert.ok(r.min <= 90 && r.max >= 110);
  });

  test('never drops the floor below 40', () => {
    const r = yRange([45], 70, 180);
    assert.ok(r.min >= 40);
  });
});

describe('monotonePath', () => {
  test('empty and single-point inputs', () => {
    assert.equal(monotonePath([]), '');
    assert.equal(monotonePath([{ x: 3, y: 7 }]), 'M 3 7');
  });

  test('a flat series stays flat — every y in the path is the flat value', () => {
    const d = monotonePath([{ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 20, y: 5 }]);
    const nums = d.replace(/[MC]/g, ' ').split(/\s+/).filter(Boolean).map(Number);
    assert.ok(nums.length >= 6);
    for (let i = 1; i < nums.length; i += 2) {
      assert.equal(nums[i], 5, `y coordinate ${nums[i]} invented a bump`);
    }
    assert.ok(!/NaN|Infinity/.test(d));
  });

  test('control points around a spike never exceed the spike value', () => {
    const d = monotonePath([{ x: 0, y: 0 }, { x: 10, y: 100 }, { x: 20, y: 0 }]);
    const nums = d.replace(/[MC]/g, ' ').split(/\s+/).filter(Boolean).map(Number);
    for (let i = 1; i < nums.length; i += 2) {
      assert.ok(nums[i] <= 100, `y coordinate ${nums[i]} overshoots the peak`);
      assert.ok(nums[i] >= 0, `y coordinate ${nums[i]} undershoots the baseline`);
    }
  });
});

describe('splitOnGaps', () => {
  const pts = [{ t: 0 }, { t: 5 }, { t: 100 }, { t: 105 }];
  test('breaks runs where the gap exceeds the limit', () => {
    const runs = splitOnGaps(pts, 10);
    assert.equal(runs.length, 2);
    assert.deepEqual(runs.map((r) => r.length), [2, 2]);
  });

  test('a gap exactly at the limit does not break the run', () => {
    const runs = splitOnGaps([{ t: 0 }, { t: 10 }, { t: 20 }], 10);
    assert.equal(runs.length, 1);
  });

  test('empty input yields no runs', () => {
    assert.deepEqual(splitOnGaps([], 10), []);
  });
});

describe('nearestByX', () => {
  test('returns the index of the closest point', () => {
    const pts = [{ x: 0 }, { x: 10 }, { x: 20 }];
    assert.equal(nearestByX(pts, 12), 1);
    assert.equal(nearestByX(pts, 19), 2);
    assert.equal(nearestByX(pts, -5), 0);
  });

  test('empty input returns null', () => {
    assert.equal(nearestByX([], 5), null);
  });
});

describe('timeTicks', () => {
  test('evenly spaced stops including both ends', () => {
    assert.deepEqual(timeTicks(0, 100, 3), [
      { f: 0, ms: 0 },
      { f: 0.5, ms: 50 },
      { f: 1, ms: 100 },
    ]);
  });

  test('a single tick sits at the start', () => {
    assert.deepEqual(timeTicks(50, 100, 1), [{ f: 0, ms: 50 }]);
  });
});
