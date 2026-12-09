'use strict';
/**
 * Tests for config/alertDisplay.js — the Today banner rule: an alert
 * whose condition the newest reading has already cleared must never
 * be shown as current.
 *
 * Same loader approach as tests/deliverySummary.test.js: the module
 * is ESM (transpiled by Metro in the app) but pure (no imports), so
 * the test loads the real source, strips the `export` keywords, and
 * evaluates it.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadAlertDisplay() {
  const file = path.join(__dirname, '..', 'config', 'alertDisplay.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('alertDisplay.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { alertStillCurrent };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { alertStillCurrent } = loadAlertDisplay();

const T0 = Date.parse('2026-12-03T08:00:00.000Z');
const MIN = 60 * 1000;
const NOW = T0 + 60 * MIN;
const LOW = 70;
const HIGH = 180;

const lowAlert = (over = {}) => ({
  type: 'low',
  status: 'acknowledged',
  glucoseValue: 55,
  readingTimestamp: new Date(T0).toISOString(),
  createdAt: new Date(T0).toISOString(),
  expiresAt: new Date(T0 + 120 * MIN).toISOString(),
  ...over,
});
const reading = (value, atMs) => ({ value, timestamp: new Date(atMs).toISOString() });

describe('alertStillCurrent', () => {
  test('the reported case: a low alert is not current once she is at 293', () => {
    assert.equal(alertStillCurrent(lowAlert(), reading(293, T0 + 30 * MIN), LOW, HIGH, NOW), false);
  });

  test('a low alert stays current while the newest reading is still low', () => {
    assert.equal(alertStillCurrent(lowAlert(), reading(65, T0 + 30 * MIN), LOW, HIGH, NOW), true);
  });

  test('an urgent_low alert stays current at 60 (above urgent, still below the low threshold)', () => {
    const a = lowAlert({ type: 'urgent_low', glucoseValue: 52 });
    assert.equal(alertStillCurrent(a, reading(60, T0 + 30 * MIN), LOW, HIGH, NOW), true);
    assert.equal(alertStillCurrent(a, reading(70, T0 + 30 * MIN), LOW, HIGH, NOW), false);
  });

  test('a high alert clears when the newest reading is back below the high threshold', () => {
    const a = lowAlert({ type: 'high', glucoseValue: 260 });
    assert.equal(alertStillCurrent(a, reading(150, T0 + 30 * MIN), LOW, HIGH, NOW), false);
    assert.equal(alertStillCurrent(a, reading(240, T0 + 30 * MIN), LOW, HIGH, NOW), true);
  });

  test('a reading older than the alert cannot clear it', () => {
    assert.equal(alertStillCurrent(lowAlert(), reading(293, T0 - 30 * MIN), LOW, HIGH, NOW), true);
  });

  test('with no newer reading at all, the alert stands', () => {
    assert.equal(alertStillCurrent(lowAlert(), null, LOW, HIGH, NOW), true);
  });

  test('an expired alert is never current, whatever the glucose', () => {
    const a = lowAlert({ expiresAt: new Date(T0 + 10 * MIN).toISOString() });
    assert.equal(alertStillCurrent(a, reading(60, T0 + 5 * MIN), LOW, HIGH, NOW), false);
  });

  test('predicted and rapid alerts are trend alerts: only expiry retires them here', () => {
    const p = lowAlert({ type: 'predicted_low', glucoseValue: 95 });
    assert.equal(alertStillCurrent(p, reading(150, T0 + 30 * MIN), LOW, HIGH, NOW), true);
    const r = lowAlert({ type: 'rapid_drop', glucoseValue: 90 });
    assert.equal(alertStillCurrent(r, reading(150, T0 + 30 * MIN), LOW, HIGH, NOW), true);
  });

  test('no alert, no banner', () => {
    assert.equal(alertStillCurrent(null, reading(293, T0), LOW, HIGH, NOW), false);
  });
});
