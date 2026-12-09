'use strict';
/**
 * Tests for config/deliverySummary.js — the pure summary behind the
 * DeliveryStrip accessibility label.
 *
 * Same loader approach as tests/timeInRange.test.js: the module is ESM
 * (transpiled by Metro in the app) but pure (no imports), so the test
 * loads the real source, strips the `export` keywords, and evaluates it.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadDeliverySummary() {
  const file = path.join(__dirname, '..', 'config', 'deliverySummary.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('deliverySummary.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { summarizeDelivery, deliverySummaryText };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { summarizeDelivery, deliverySummaryText } = loadDeliverySummary();

const START = '2026-11-28T00:00:00.000Z';
const END = '2026-11-29T00:00:00.000Z';
const seg = (startH, endH, rate) => ({
  start: `2026-11-28T${String(startH).padStart(2, '0')}:00:00.000Z`,
  end: `2026-11-28T${String(endH).padStart(2, '0')}:00:00.000Z`,
  rate,
});
const bolus = (hour, units) => ({
  timestamp: `2026-11-28T${String(hour).padStart(2, '0')}:30:00.000Z`,
  units,
});

describe('summarizeDelivery', () => {
  test('returns null when the window is missing or inverted', () => {
    assert.equal(summarizeDelivery([seg(1, 5, 0.25)], [], null, END), null);
    assert.equal(summarizeDelivery([seg(1, 5, 0.25)], [], END, START), null);
  });

  test('returns null when no segment overlaps the window', () => {
    const outside = [{
      start: '2026-11-27T20:00:00.000Z',
      end: '2026-11-27T23:00:00.000Z',
      rate: 0.25,
    }];
    assert.equal(summarizeDelivery(outside, [bolus(3, 1.5)], START, END), null);
  });

  test('computes basal range and bolus totals inside the window only', () => {
    const segs = [seg(0, 6, 0.25), seg(6, 12, 0.31), seg(12, 24, 0.27)];
    const boluses = [bolus(7, 2.1), bolus(12, 0.3), bolus(18, 3.2), { timestamp: '2026-11-27T23:30:00.000Z', units: 9.9 }];
    const s = summarizeDelivery(segs, boluses, START, END);
    assert.equal(s.segmentCount, 3);
    assert.equal(s.minRate, 0.25);
    assert.equal(s.maxRate, 0.31);
    assert.equal(s.bolusCount, 3);
    assert.equal(Math.round(s.bolusTotal * 10) / 10, 5.6);
    assert.equal(s.largestBolus, 3.2);
  });

  test('handles a window with no boluses', () => {
    const s = summarizeDelivery([seg(0, 24, 0.25)], [], START, END);
    assert.equal(s.bolusCount, 0);
    assert.equal(s.bolusTotal, 0);
    assert.equal(s.largestBolus, null);
  });
});

describe('deliverySummaryText', () => {
  test('speaks basal range and bolus totals in plain language', () => {
    const text = deliverySummaryText(
      [seg(0, 6, 0.25), seg(6, 24, 0.31)],
      [bolus(7, 2.1), bolus(18, 3.2)],
      START, END, 'the last 24 hours'
    );
    assert.equal(
      text,
      'Insulin delivery, the last 24 hours: basal ranged from 0.25 to 0.31 units per hour; 2 boluses totaling 5.3 units, largest 3.2 units.'
    );
  });

  test('uses the single-rate wording when basal never changes', () => {
    const text = deliverySummaryText([seg(0, 24, 0.25)], [], START, END, 'the last 24 hours');
    assert.equal(
      text,
      'Insulin delivery, the last 24 hours: basal ran at 0.25 units per hour; no boluses in this window.'
    );
  });

  test('uses the singular bolus wording for exactly one bolus', () => {
    const text = deliverySummaryText([seg(0, 24, 0.25)], [bolus(9, 1.4)], START, END);
    assert.match(text, /1 bolus of 1.4 units\./);
  });

  test('returns null when there is nothing to summarize', () => {
    assert.equal(deliverySummaryText([], [], START, END), null);
  });
});
