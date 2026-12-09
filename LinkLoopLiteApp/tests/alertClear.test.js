'use strict';
/**
 * Tests for removeResolvedAlert in config/alertDisplay.js — the pure
 * list update behind Today's Clear button: once POST /alerts/:id/resolve
 * succeeds, the cleared alert leaves the banner list immediately instead
 * of waiting for the next refresh.
 *
 * Same loader approach as tests/alertDisplay.test.js: the module is ESM
 * (transpiled by Metro in the app) but pure (no imports), so the test
 * loads the real source, strips the `export` keywords, and evaluates it.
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
    `${stripped}\nmodule.exports = { removeResolvedAlert };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { removeResolvedAlert } = loadAlertDisplay();

const a = { _id: 'a1', status: 'active' };
const b = { _id: 'b2', status: 'acknowledged' };
const c = { _id: 'c3', status: 'active' };

describe('removeResolvedAlert', () => {
  test('removes only the cleared alert and keeps the rest in order', () => {
    assert.deepEqual(removeResolvedAlert([a, b, c], 'b2'), [a, c]);
    assert.deepEqual(removeResolvedAlert([a, b, c], 'a1'), [b, c]);
    assert.deepEqual(removeResolvedAlert([a], 'a1'), []);
  });

  test('returns a new array and never mutates the input', () => {
    const input = [a, b, c];
    const out = removeResolvedAlert(input, 'b2');
    assert.notEqual(out, input);
    assert.deepEqual(input, [a, b, c]);
  });

  test('an unknown id changes nothing (same contents, new array)', () => {
    const input = [a, b];
    const out = removeResolvedAlert(input, 'nope');
    assert.deepEqual(out, [a, b]);
    assert.notEqual(out, input);
  });

  test('a null or missing id changes nothing', () => {
    assert.deepEqual(removeResolvedAlert([a, b], null), [a, b]);
    assert.deepEqual(removeResolvedAlert([a, b], undefined), [a, b]);
  });

  test('non-array input yields an empty list instead of throwing', () => {
    assert.deepEqual(removeResolvedAlert(null, 'a1'), []);
    assert.deepEqual(removeResolvedAlert(undefined, 'a1'), []);
    assert.deepEqual(removeResolvedAlert('nope', 'a1'), []);
  });

  test('entries without an _id are kept, not dropped', () => {
    const stray = { status: 'active' };
    assert.deepEqual(removeResolvedAlert([stray, a], 'a1'), [stray]);
  });
});
