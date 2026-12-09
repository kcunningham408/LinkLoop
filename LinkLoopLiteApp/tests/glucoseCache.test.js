'use strict';
/**
 * Tests for services/glucoseCache.js — the in-memory hand-off between
 * Home's 24h glucose load and the Pump screen. A failed or empty load must
 * never blank the last good values, and the newest reading wins.
 */
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadCache() {
  const file = path.join(__dirname, '..', 'services', 'glucoseCache.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('glucoseCache.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { setGlucoseCache, getGlucoseCache, latestFromReadings, clearGlucoseCache };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { setGlucoseCache, getGlucoseCache, latestFromReadings, clearGlucoseCache } = loadCache();

beforeEach(() => clearGlucoseCache());

describe('glucoseCache merge', () => {
  test('keeps prior readings and stats when a later update omits them', () => {
    setGlucoseCache({
      latest: { value: 105, timestamp: '2026-11-30T20:00:00Z' },
      readings: [{ value: 105, timestamp: '2026-11-30T20:00:00Z' }],
      stats: { average: 120, timeInRange: 78 },
    });
    setGlucoseCache({ latest: { value: 112, timestamp: '2026-11-30T20:05:00Z' } });

    const state = getGlucoseCache();
    assert.equal(state.readings.length, 1);
    assert.equal(state.stats.average, 120);
    assert.equal(state.latest.value, 112);
    assert.ok(state.updatedAt > 0);
  });

  test('an older latest never regresses a newer cached latest', () => {
    setGlucoseCache({ latest: { value: 130, timestamp: '2026-11-30T20:30:00Z' } });
    setGlucoseCache({ latest: { value: 105, timestamp: '2026-11-30T20:00:00Z' } });
    assert.equal(getGlucoseCache().latest.value, 130);
  });

  test('an older readings series never regresses a newer cached series', () => {
    setGlucoseCache({ readings: [{ value: 130, timestamp: '2026-11-30T20:30:00Z' }] });
    setGlucoseCache({ readings: [{ value: 105, timestamp: '2026-11-30T20:00:00Z' }] });
    assert.equal(getGlucoseCache().readings.length, 1);
    assert.equal(getGlucoseCache().readings[0].value, 130);
  });

  test('an update never blanks good data with an empty readings array', () => {
    setGlucoseCache({ readings: [{ value: 90, timestamp: '2026-11-30T19:00:00Z' }] });
    setGlucoseCache({ readings: [], stats: undefined });
    assert.equal(getGlucoseCache().readings.length, 1);
  });
});

describe('latestFromReadings', () => {
  test('picks the newest timestamp regardless of array order', () => {
    const readings = [
      { value: 100, timestamp: '2026-11-30T19:00:00Z' },
      { value: 130, timestamp: '2026-11-30T20:30:00Z' },
      { value: 110, timestamp: '2026-11-30T20:00:00Z' },
    ];
    assert.equal(latestFromReadings(readings).value, 130);
  });

  test('returns null for empty or unusable input', () => {
    assert.equal(latestFromReadings([]), null);
    assert.equal(latestFromReadings(null), null);
    assert.equal(latestFromReadings([{ value: 100, timestamp: 'nope' }]), null);
  });
});
