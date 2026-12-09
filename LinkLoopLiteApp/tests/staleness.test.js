'use strict';
/**
 * Tests for config/staleness.js — the ONE definition of reading age
 * (Live / Delayed / Stale / No Data) shared by every phone surface.
 *
 * Same loader approach as tests/timeInRange.test.js: staleness.js is
 * ESM but pure (no imports), so the test loads the real source, strips
 * the `export` keywords, and evaluates it.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadStaleness() {
  const file = path.join(__dirname, '..', 'config', 'staleness.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('staleness.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source
    .replace(/^export\s+default\s+.*$/gm, '')
    .replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { statusForAge, LIVE_MAX_MS, DELAYED_MAX_MS, STALE_MAX_MS };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { statusForAge, LIVE_MAX_MS, DELAYED_MAX_MS, STALE_MAX_MS } = loadStaleness();
const MIN = 60 * 1000;

describe('statusForAge bands', () => {
  test('missing or unusable age is No Data', () => {
    assert.equal(statusForAge(null).key, 'nodata');
    assert.equal(statusForAge(undefined).key, 'nodata');
    assert.equal(statusForAge(NaN).key, 'nodata');
  });

  test('under 6 minutes is Live, including small negative clock skew', () => {
    assert.equal(statusForAge(0).key, 'live');
    assert.equal(statusForAge(5 * MIN).key, 'live');
    assert.equal(statusForAge(LIVE_MAX_MS - 1).key, 'live');
    assert.equal(statusForAge(-1 * MIN).key, 'live');
  });

  test('6 to 15 minutes is Delayed', () => {
    assert.equal(statusForAge(LIVE_MAX_MS).key, 'delayed');
    assert.equal(statusForAge(DELAYED_MAX_MS).key, 'delayed');
  });

  test('over 15 and up to 45 minutes is Stale', () => {
    assert.equal(statusForAge(DELAYED_MAX_MS + 1).key, 'stale');
    assert.equal(statusForAge(STALE_MAX_MS).key, 'stale');
  });

  test('over 45 minutes is No Data', () => {
    assert.equal(statusForAge(STALE_MAX_MS + 1).key, 'nodata');
    assert.equal(statusForAge(24 * 60 * MIN).key, 'nodata');
  });

  test('a timestamp far in the future is a bad timestamp, not Live', () => {
    assert.equal(statusForAge(-7 * MIN).key, 'nodata');
    assert.equal(statusForAge(-60 * MIN).key, 'nodata');
  });

  test('labels match the shared wording', () => {
    assert.equal(statusForAge(0).label, 'Live');
    assert.equal(statusForAge(10 * MIN).label, 'Delayed');
    assert.equal(statusForAge(30 * MIN).label, 'Stale');
    assert.equal(statusForAge(60 * MIN).label, 'No Data');
  });
});
