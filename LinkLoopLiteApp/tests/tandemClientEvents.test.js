'use strict';
/**
 * Regression guard for the 2026-11-29 battery defect: the parser read
 * battery percent from event 81 (LID_DAILY_BASAL, field abc), but
 * tandemClient never requested event 81, so battery always showed a
 * dash on a connected pump. tandemClient.js is not a pure module, so
 * this test scans its source for the requested event id list.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'services', 'pump', 'tandemClient.js'),
  'utf8'
);

function requestedEventIds() {
  const m = /DEFAULT_EVENT_IDS\s*=\s*\[([\s\S]*?)\]/.exec(source);
  assert.ok(m, 'DEFAULT_EVENT_IDS array not found in tandemClient.js');
  return m[1]
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

describe('tandemClient requested event ids', () => {
  test('requests 81 (battery, IOB, lastBasalRate)', () => {
    assert.ok(requestedEventIds().includes(81), 'event 81 must be requested or battery never arrives');
  });
  test('requests the other events the parser reads', () => {
    const ids = requestedEventIds();
    for (const code of [279, 20, 21, 313]) {
      assert.ok(ids.includes(code), `event ${code} must be requested`);
    }
  });
  test('fetches a three-day window so the daily event 81 lands at least twice', () => {
    assert.match(source, /3 \* 24 \* 3600 \* 1000/);
  });
});
