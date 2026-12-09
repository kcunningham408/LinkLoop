'use strict';
/**
 * Tests for config/units.js — the app's glucose unit helpers (mg/dL is
 * the storage/transfer unit everywhere; mmol/L is display-only).
 *
 * Why the loader below exists: units.js is written in ESM syntax (like
 * every app source file, transpiled by Metro/Babel in the app), but the
 * app package has no "type": "module", so plain Node cannot require or
 * import the file directly. The module is pure (no imports, no React
 * Native), so the test loads the REAL source, strips the `export`
 * keywords (the only ESM syntax the file uses), and evaluates it. If
 * units.js ever grows imports or other ESM syntax, this loader throws
 * and the suite fails loudly rather than testing a copy.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadUnits() {
  const file = path.join(__dirname, '..', 'config', 'units.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('units.js gained imports — it is no longer loadable as a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { MGDL_PER_MMOL, mgdlToMmol, mmolToMgdl, UNIT_LABELS, displayGlucose, formatGlucose, glucoseUnitFor };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const units = loadUnits();

describe('mg/dL <-> mmol/L conversion', () => {
  test('uses the standard 18.0182 factor', () => {
    assert.equal(units.MGDL_PER_MMOL, 18.0182);
  });
  test('mgdlToMmol rounds to one decimal', () => {
    assert.equal(units.mgdlToMmol(180), 10.0);
    assert.equal(units.mgdlToMmol(142), 7.9);
    assert.equal(units.mgdlToMmol(70), 3.9);
    assert.equal(units.mgdlToMmol(54), 3.0);
  });
  test('mmolToMgdl rounds to a whole number and round-trips', () => {
    assert.equal(units.mmolToMgdl(7.9), 142);
    assert.equal(units.mmolToMgdl(10.0), 180);
    assert.equal(units.mgdlToMmol(units.mmolToMgdl(5.5)), 5.5);
  });
});

describe('displayGlucose / formatGlucose', () => {
  test('mg/dL display is the rounded stored value', () => {
    assert.equal(units.displayGlucose(142), '142');
    assert.equal(units.displayGlucose(142, 'mgdl'), '142');
    assert.equal(units.displayGlucose(99.6), '100');
  });
  test('mmol display converts and always shows one decimal', () => {
    assert.equal(units.displayGlucose(142, 'mmol'), '7.9');
    assert.equal(units.displayGlucose(180, 'mmol'), '10.0');
  });
  test('missing or invalid values render as -- in both units', () => {
    assert.equal(units.displayGlucose(null), '--');
    assert.equal(units.displayGlucose(undefined, 'mmol'), '--');
    assert.equal(units.displayGlucose('not a number'), '--');
  });
  test('formatGlucose appends the right unit label', () => {
    assert.equal(units.formatGlucose(142), '142 mg/dL');
    assert.equal(units.formatGlucose(142, 'mmol'), '7.9 mmol/L');
    assert.equal(units.formatGlucose(null, 'mmol'), '-- mmol/L');
  });
});

describe('glucoseUnitFor', () => {
  test('reads the unit from user settings, defaulting to mg/dL', () => {
    assert.equal(units.glucoseUnitFor({ settings: { glucoseUnit: 'mmol' } }), 'mmol');
    assert.equal(units.glucoseUnitFor({ settings: { glucoseUnit: 'mgdl' } }), 'mgdl');
    assert.equal(units.glucoseUnitFor({ settings: {} }), 'mgdl');
    assert.equal(units.glucoseUnitFor({}), 'mgdl');
    assert.equal(units.glucoseUnitFor(null), 'mgdl');
    assert.equal(units.glucoseUnitFor(undefined), 'mgdl');
  });
});
