'use strict';
/** Design tokens and graph math for the Today screen (both pure modules). */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function load(file, names) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'config', file), 'utf8');
  if (/^import\s/m.test(src)) throw new Error(`${file} must stay a pure module`);
  const m = { exports: {} };
  new Function('module', `${src.replace(/^export default[^\n]*\n?/m, '').replace(/^export\s+/gm, '')}\nmodule.exports = { ${names.join(', ')} };`)(m);
  return m.exports;
}

const d = load('design.js', ['PALETTES', 'zoneFor', 'rangeSplit', 'ageInfo', 'heroPalette', 'windowMean', 'bolusLine', 'GLUCOSE_DIM_AFTER_MS', 'PUMP_DIM_AFTER_MS']);
const g = load('graphMath.js', ['yRange', 'monotonePath', 'splitOnGaps', 'nearestByX']);

describe('rangeSplit', () => {
  test('whole percentages that always sum to 100', () => {
    for (const vals of [[100, 120, 300, 50], [100, 100, 100], [60, 61, 62, 200, 201, 100, 100]]) {
      const s = d.rangeSplit(vals, 70, 180);
      assert.equal(s.low + s.inRange + s.high, 100);
    }
  });
  test('no readings means no split, never zeros', () => {
    assert.equal(d.rangeSplit([], 70, 180), null);
    assert.equal(d.rangeSplit([NaN, undefined], 70, 180), null);
  });
  test('boundaries count as in range', () => {
    assert.deepEqual(d.rangeSplit([70, 180], 70, 180), { low: 0, inRange: 100, high: 0, count: 2 });
  });
});

describe('zoneFor and ageInfo', () => {
  test('zones against thresholds', () => {
    assert.equal(d.zoneFor(60, 70, 180), 'low');
    assert.equal(d.zoneFor(250, 70, 180), 'high');
    assert.equal(d.zoneFor(120, 70, 180), 'inRange');
    assert.equal(d.zoneFor(null, 70, 180), null);
  });
  test('glucose dims past 15 min, pump past 90 min, both show their age', () => {
    const now = 1_000_000_000_000;
    assert.equal(d.ageInfo(now - 5 * 60000, now, d.GLUCOSE_DIM_AFTER_MS).dim, false);
    const old = d.ageInfo(now - 32 * 60000, now, d.GLUCOSE_DIM_AFTER_MS);
    assert.equal(old.dim, true);
    assert.equal(old.text, '32 min ago');
    assert.equal(d.ageInfo(now - 80 * 60000, now, d.PUMP_DIM_AFTER_MS).dim, false);
    assert.equal(d.ageInfo(now - 130 * 60000, now, d.PUMP_DIM_AFTER_MS).text, '2 hr ago');
  });
  test('unknown timestamp is dimmed, not shown as fresh', () => {
    assert.equal(d.ageInfo(null, Date.now(), d.PUMP_DIM_AFTER_MS).dim, true);
  });
});

describe('palettes', () => {
  test('ivory and night define the same tokens', () => {
    assert.deepEqual(Object.keys(d.PALETTES.ivory).sort(), Object.keys(d.PALETTES.night).sort());
  });
  test('hero is a dark panel in both modes', () => {
    for (const m of ['ivory', 'night']) assert.equal(d.heroPalette(d.PALETTES[m]).mode, 'night');
  });
});

describe('graphMath', () => {
  test('yRange always contains both thresholds and the data', () => {
    const r = g.yRange([95, 120, 410], 70, 180);
    assert.ok(r.min <= 70 && r.max >= 180 && r.max <= 400);
    const quiet = g.yRange([100, 110], 70, 180);
    assert.ok(quiet.max - quiet.min >= 120);
  });
  test('monotone path never overshoots the data', () => {
    const pts = [{ x: 0, y: 100 }, { x: 10, y: 100 }, { x: 20, y: 40 }, { x: 30, y: 40 }];
    const nums = g.monotonePath(pts).match(/-?\d+(\.\d+)?/g).map(Number);
    const ys = nums.filter((_, i) => i % 2 === 1);
    assert.ok(Math.min(...ys) >= 40 - 1e-9 && Math.max(...ys) <= 100 + 1e-9);
  });
  test('gaps break the line instead of bridging missing time', () => {
    const pts = [{ t: 0 }, { t: 5 * 60000 }, { t: 60 * 60000 }, { t: 65 * 60000 }];
    assert.equal(g.splitOnGaps(pts, 20 * 60000).length, 2);
  });
  test('nearestByX picks the closest reading', () => {
    assert.equal(g.nearestByX([{ x: 0 }, { x: 50 }, { x: 100 }], 62), 1);
    assert.equal(g.nearestByX([], 5), null);
  });
});

describe('windowMean', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const at = (minsAgo, value) => ({ timestamp: new Date(now - minsAgo * 60000).toISOString(), value });
  test('averages only readings inside the window', () => {
    const r = [at(10, 100), at(60, 200), at(120, 300), at(500, 900)];
    assert.deepEqual(d.windowMean(r, now, 3), { mean: 200, min: 100, max: 300 });
  });
  test('returns null with fewer than 3 readings', () => {
    assert.equal(d.windowMean([at(10, 100), at(20, 120)], now, 3), null);
    assert.equal(d.windowMean([], now, 24), null);
  });
  test('ignores readings after the anchor and non-numeric values', () => {
    const r = [at(-30, 400), at(10, 100), at(20, 110), at(30, 120), { timestamp: 'bad', value: 50 }, at(40, undefined)];
    assert.equal(d.windowMean(r, now, 3).mean, 110);
  });
});

describe('bolusLine', () => {
  const base = { lastBolusMs: 1000000, nowMs: 1000000 + 130 * 60000, stale: false, uploadStale: false };
  test('states the age of the last bolus', () => {
    assert.equal(d.bolusLine(base), 'Last bolus 2h ago');
    assert.equal(d.bolusLine({ ...base, nowMs: base.lastBolusMs + 25 * 60000 }), 'Last bolus 25m ago');
  });
  test('is silent for stale glucose, a stale upload, no bolus or an old bolus', () => {
    assert.equal(d.bolusLine({ ...base, stale: true }), null);
    assert.equal(d.bolusLine({ ...base, uploadStale: true }), null);
    assert.equal(d.bolusLine({ ...base, lastBolusMs: null }), null);
    assert.equal(d.bolusLine({ ...base, nowMs: base.lastBolusMs + 300 * 60000 }), null);
  });
});
