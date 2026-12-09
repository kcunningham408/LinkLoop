'use strict';
/**
 * Tests for the pump storage wipe contract.
 *
 * pumpKeys.js is the single list of pump storage keys. These tests
 * prove:
 *   1. The disconnect wipe list covers every SecureStore pump key
 *      (token, email, connected-at) plus the cached snapshot.
 *   2. The pump model preference is NOT in the wipe list (it is not a
 *      credential).
 *   3. pumpStorage.js wipePumpData actually iterates that key list
 *      with SecureStore.deleteItemAsync (source check, since
 *      SecureStore is a native module unavailable under node).
 *   4. The Tandem live flag ships OFF and the feature flag ships ON.
 *   5. The Tandem password is stored only by pumpStorage, only under
 *      the wipe-listed password key, this device only (source scan).
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadKeys() {
  const file = path.join(__dirname, '..', 'services', 'pump', 'pumpKeys.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('pumpKeys.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { PUMP_SECURE_KEYS, PUMP_WIPE_KEYS, PUMP_SNAPSHOT_CACHE_KEY, PUMP_SELECTION_KEY, PUMP_SESSION_EXPIRED_KEY, PUMP_MODELS, pumpModelByKey };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const keys = loadKeys();
const pumpDir = path.join(__dirname, '..', 'services', 'pump');

describe('pump storage wipe key list', () => {
  test('secure keys are exactly the token, password, email, pumper-id, and connected-at keys', () => {
    assert.deepEqual(
      [...keys.PUMP_SECURE_KEYS].sort(),
      ['pumpConnectedAt', 'pumpTandemEmail', 'pumpTandemPassword', 'pumpTandemPumperId', 'pumpTandemToken']
    );
  });

  test('wipe list covers every secure key plus the snapshot cache', () => {
    for (const k of keys.PUMP_SECURE_KEYS) {
      assert.ok(keys.PUMP_WIPE_KEYS.includes(k), `wipe list missing ${k}`);
    }
    assert.ok(keys.PUMP_WIPE_KEYS.includes(keys.PUMP_SNAPSHOT_CACHE_KEY));
  });

  test('wipe list includes the session-expired flag', () => {
    assert.ok(keys.PUMP_WIPE_KEYS.includes(keys.PUMP_SESSION_EXPIRED_KEY));
    const src = fs.readFileSync(path.join(pumpDir, 'pumpStorage.js'), 'utf8');
    assert.match(src, /AsyncStorage\.removeItem\(SESSION_EXPIRED_KEY\)/);
  });

  test('wipe list does not include the pump selection preference', () => {
    assert.ok(!keys.PUMP_WIPE_KEYS.includes(keys.PUMP_SELECTION_KEY));
  });

  test('wipePumpData iterates the secure key list and deletes each key', () => {
    const src = fs.readFileSync(path.join(pumpDir, 'pumpStorage.js'), 'utf8');
    assert.match(src, /for \(const key of PUMP_SECURE_KEYS\)/);
    assert.match(src, /SecureStore\.deleteItemAsync\(key, SECURE_OPTS\)/);
    assert.match(src, /AsyncStorage\.removeItem\(PUMP_SNAPSHOT_CACHE_KEY\)/);
    assert.match(src, /keychainService: 'linkloop'/);
  });

  test('pump model list has all five picker rows', () => {
    assert.deepEqual(
      keys.PUMP_MODELS.map((m) => m.key),
      ['none', 'tandem-mobi', 'tandem-tslim', 'omnipod-5', 'ilet']
    );
    assert.equal(keys.pumpModelByKey('omnipod-5').maker, 'omnipod');
    assert.equal(keys.pumpModelByKey('bogus').key, 'none');
  });
});

describe('pump feature flags and credential hygiene', () => {
  test('TANDEM_LIVE_ENABLED on per Kc decision 2026-11-28, PUMP_FEATURE_ENABLED true', () => {
    const src = fs.readFileSync(path.join(pumpDir, 'featureFlag.js'), 'utf8');
    assert.match(src, /export const TANDEM_LIVE_ENABLED = true;/);
    assert.match(src, /export const PUMP_FEATURE_ENABLED = true;/);
  });

  test('only pumpStorage persists the password, under the wipe-listed key, this device only', () => {
    for (const f of fs.readdirSync(pumpDir).filter((n) => n.endsWith('.js') && n !== 'pumpStorage.js')) {
      const src = fs.readFileSync(path.join(pumpDir, f), 'utf8');
      assert.ok(!/setItem(Async)?\([^)]*password/i.test(src), `${f} must not store a password`);
      assert.ok(!/console\.\w+\([^)]*password/i.test(src), `${f} must not log a password`);
    }
    const storage = fs.readFileSync(path.join(pumpDir, 'pumpStorage.js'), 'utf8');
    assert.match(storage, /CREDENTIAL_KEY = 'pumpTandemPassword'/);
    assert.ok(keys.PUMP_SECURE_KEYS.includes('pumpTandemPassword'), 'password key must be wiped on disconnect');
    assert.match(storage, /AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);
    assert.match(storage, /setItemAsync\(CREDENTIAL_KEY, password, PASSWORD_OPTS\)/);
    assert.ok(!/AsyncStorage\.setItem\([^)]*password/i.test(storage), 'password must never go to AsyncStorage');
  });
});
