'use strict';
/**
 * Tests for services/pump/pumpFormat.js — the one place pump numbers
 * are formatted for display. Guards the 2026-11-29 screenshot defect:
 * IOB rendered as the raw float "1.779793" and overflowed its column
 * on the home pump card. Same strip-export loader as pumpEvents.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadFormat() {
  const file = path.join(__dirname, '..', 'services', 'pump', 'pumpFormat.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('pumpFormat.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { fmtUnits, fmtUnitsU, fmtRate };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { fmtUnits, fmtUnitsU, fmtRate } = loadFormat();

describe('fmtUnits', () => {
  test('rounds the raw Tandem IOB float to one decimal', () => {
    assert.equal(fmtUnits(1.779793), '1.8');
    assert.equal(fmtUnitsU(1.779793), '1.8u');
  });
  test('trims trailing zeros', () => {
    assert.equal(fmtUnits(3), '3');
    assert.equal(fmtUnits(2.0), '2');
    assert.equal(fmtUnits(0), '0');
    assert.equal(fmtUnits(4.25), '4.3');
  });
  test('null and non-numeric input stay null (UI renders its dash)', () => {
    assert.equal(fmtUnits(null), null);
    assert.equal(fmtUnits(undefined), null);
    assert.equal(fmtUnits('abc'), null);
    assert.equal(fmtUnitsU(null), null);
  });
  test('accepts numeric strings from payloads', () => {
    assert.equal(fmtUnits('2.5'), '2.5');
  });
});

describe('fmtRate', () => {
  test('basal rates keep up to two decimals, trimmed', () => {
    assert.equal(fmtRate(0.8), '0.8');
    assert.equal(fmtRate(0.85), '0.85');
    assert.equal(fmtRate(1), '1');
    assert.equal(fmtRate(2.5), '2.5');
    assert.equal(fmtRate(0.05), '0.05');
  });
  test('null stays null', () => {
    assert.equal(fmtRate(null), null);
  });
});
