'use strict';
/**
 * Regression guard for the 2026-11-29 connect-flow complaint ("click
 * connect, jump to Settings, scroll, then connect — too much clicking
 * around"). The rule: connecting to Tandem never routes through
 * Settings. The Pump screen picks the pump inline and every Connect
 * action goes straight to the PumpConnect sign-in screen. These are
 * source scans because the screens are RN components, not pure
 * modules.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('pump connect flow routing', () => {
  test('PumpScreen never navigates to Settings', () => {
    const src = read('screens/PumpScreen.js');
    assert.ok(!src.includes("navigate('Settings')"), 'PumpScreen must not bounce the user to Settings');
    assert.ok(!src.includes('Open Settings'), 'the old Open Settings detour must stay gone');
  });
  test('PumpScreen picks the pump inline and connects directly', () => {
    const src = read('screens/PumpScreen.js');
    assert.ok(src.includes('Choose your pump'), 'inline pump picker missing');
    assert.ok(src.includes("navigate('PumpConnect')"), 'direct connect route missing');
  });
  test('home pump card connects directly from its prompts', () => {
    const src = read('components/pump/PumpStatusCard.js');
    assert.ok(src.includes("navigate('PumpConnect')"), 'card connect prompts must open the sign-in flow directly');
    assert.ok(!src.includes("navigate('Settings')"), 'card must not route through Settings');
  });
});
