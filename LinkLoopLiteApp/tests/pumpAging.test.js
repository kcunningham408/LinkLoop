'use strict';
/**
 * Tests for services/pump/pumpAging.js — staleness thresholds for pump
 * displays: IOB greys out past 30 minutes, the status strip takes its
 * stale style past 60 minutes (Phase 0 matrix reframes).
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadAging() {
  const file = path.join(__dirname, '..', 'services', 'pump', 'pumpAging.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('pumpAging.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { ageMs, isIobStale, isUploadStale, formatAge, formatTime, formatDateTime, IOB_STALE_MS, UPLOAD_STALE_MS };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { isIobStale, isUploadStale, formatAge, formatTime, formatDateTime, IOB_STALE_MS, UPLOAD_STALE_MS } = loadAging();

const NOW = new Date(2026, 10, 27, 12, 0, 0).getTime();
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();

describe('pump staleness thresholds', () => {
  test('thresholds are 30 and 60 minutes', () => {
    assert.equal(IOB_STALE_MS, 30 * MIN);
    assert.equal(UPLOAD_STALE_MS, 60 * MIN);
  });

  test('IOB is fresh at 29 minutes and stale at 31 minutes', () => {
    assert.equal(isIobStale({ units: 1.5, timestamp: iso(NOW - 29 * MIN) }, NOW), false);
    assert.equal(isIobStale({ units: 1.5, timestamp: iso(NOW - 31 * MIN) }, NOW), true);
  });

  test('missing IOB counts as stale (it renders greyed or hidden, never confident)', () => {
    assert.equal(isIobStale(null, NOW), true);
    assert.equal(isIobStale({ units: 1.5, timestamp: null }, NOW), true);
  });

  test('upload strip is fresh at 59 minutes and stale at 61 minutes', () => {
    assert.equal(isUploadStale(iso(NOW - 59 * MIN), NOW), false);
    assert.equal(isUploadStale(iso(NOW - 61 * MIN), NOW), true);
    assert.equal(isUploadStale(null, NOW), true);
  });

  test('formatAge uses plain words', () => {
    assert.equal(formatAge(iso(NOW - 30 * 1000), NOW), 'just now');
    assert.equal(formatAge(iso(NOW - 12 * MIN), NOW), '12 min ago');
    assert.equal(formatAge(iso(NOW - 3 * 60 * MIN), NOW), '3 hr ago');
    assert.equal(formatAge(null, NOW), 'unknown age');
  });
});

describe('Control-IQ status timestamp', () => {
  test('formatDateTime includes the date, not just a clock time', () => {
    const status = new Date(2026, 10, 25, 23, 59, 0).getTime();
    const text = formatDateTime(status, NOW);
    // Day number is present and the result is not merely "11:59 PM".
    assert.match(text, /\b25\b/);
    assert.notEqual(text, formatTime(status));
  });

  test('adds the year only when the status is from another year', () => {
    const thisYear = formatDateTime(new Date(2026, 0, 2, 23, 59, 0).getTime(), NOW);
    assert.doesNotMatch(thisYear, /2026/);

    const lastYear = formatDateTime(new Date(2025, 0, 2, 23, 59, 0).getTime(), NOW);
    assert.match(lastYear, /2025/);
  });

  test('unknown timestamps render empty, never "Invalid Date"', () => {
    assert.equal(formatDateTime(null, NOW), '');
    assert.equal(formatDateTime('not-a-date', NOW), '');
  });
});
