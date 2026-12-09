'use strict';
/**
 * Tandem has no refresh token, so the client renews the session itself.
 * These tests cover the pure expiry logic that decides when to renew,
 * and a source check that the renewal flow is wired the way it must be.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function load(file, names) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'pump', file), 'utf8');
  if (/^import\s/m.test(source)) throw new Error(`${file} must stay a pure module`);
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  new Function('module', 'global', `${stripped}\nmodule.exports = { ${names.join(', ')} };`)(module, globalThis);
  return module.exports;
}

const { decodeJwtExpiry, tokenNeedsRenewal, TOKEN_RENEW_MARGIN_MS } = load('tandemToken.js', [
  'decodeJwtExpiry',
  'tokenNeedsRenewal',
  'TOKEN_RENEW_MARGIN_MS',
]);

function jwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}

describe('tokenNeedsRenewal', () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const expIn = (ms) => jwt({ exp: Math.floor((now + ms) / 1000) });

  test('reads exp from the JWT payload in ms', () => {
    assert.equal(decodeJwtExpiry(expIn(60_000)), Math.floor((now + 60_000) / 1000) * 1000);
    assert.equal(decodeJwtExpiry('garbage'), null);
  });

  test('missing token needs renewal', () => {
    assert.equal(tokenNeedsRenewal(null, now), true);
  });

  test('a token inside the margin or already expired needs renewal', () => {
    assert.equal(tokenNeedsRenewal(expIn(TOKEN_RENEW_MARGIN_MS - 1000), now), true);
    assert.equal(tokenNeedsRenewal(expIn(-1000), now), true);
  });

  test('a token with time left does not', () => {
    assert.equal(tokenNeedsRenewal(expIn(TOKEN_RENEW_MARGIN_MS + 60_000), now), false);
  });

  test('margin 0 only flags an actually expired token', () => {
    assert.equal(tokenNeedsRenewal(expIn(30_000), now, 0), false);
    assert.equal(tokenNeedsRenewal(expIn(-1), now, 0), true);
  });

  test('a token without a readable exp is used until Tandem answers 401', () => {
    assert.equal(tokenNeedsRenewal(jwt({ sub: 'x' }), now), false);
  });
});

describe('tandemClient renewal wiring', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'pump', 'tandemClient.js'), 'utf8');

  test('renewal is single-flight', () => {
    assert.match(src, /let renewal = null;/);
    assert.match(src, /if \(renewal\) return renewal;/);
  });

  test('only a definitive rejection forgets the stored password', () => {
    assert.match(src, /if \(err\.definitive\) \{\s*await clearStoredPassword\(\);/);
    assert.match(src, /new InvalidCredentialsError\(false\)/);
  });

  test('a 401 renews once and retries instead of wiping the session', () => {
    assert.match(src, /fetchWithSession\(await renewSession\(\), pumpModel\)/);
    assert.ok(!/wipePumpData\(\)/.test(src.replace(/export async function disconnect[\s\S]*$/, '')));
  });
});
