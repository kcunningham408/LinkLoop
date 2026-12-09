'use strict';
/**
 * Tests for services/pump/pkce.js — PKCE helpers for the Tandem OIDC
 * sign-in. Correctness is pinned to published vectors: FIPS 180-4
 * SHA-256 examples and the RFC 7636 Appendix B challenge. Same loader
 * approach as the other pure-module tests.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadPkce() {
  const file = path.join(__dirname, '..', 'services', 'pump', 'pkce.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('pkce.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { sha256Bytes, base64UrlEncode, generateCodeVerifier, codeChallengeS256 };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { sha256Bytes, base64UrlEncode, generateCodeVerifier, codeChallengeS256 } = loadPkce();
const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const utf8 = (s) => [...Buffer.from(s, 'utf8')];

describe('pkce', () => {
  test('sha256 matches the FIPS vectors', () => {
    assert.equal(hex(sha256Bytes([])), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.equal(hex(sha256Bytes(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('S256 challenge matches RFC 7636 Appendix B', () => {
    assert.equal(
      codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
    );
  });

  test('base64url output has no padding or url-unsafe characters', () => {
    const out = base64UrlEncode(sha256Bytes(utf8('tandem')));
    assert.ok(!/[+/=]/.test(out));
    assert.equal(out.length, 43);
  });

  test('verifiers are 64 unreserved characters and vary', () => {
    const v1 = generateCodeVerifier();
    const v2 = generateCodeVerifier();
    assert.equal(v1.length, 64);
    assert.match(v1, /^[A-Za-z0-9\-._~]{64}$/);
    assert.notEqual(v1, v2);
  });
});
