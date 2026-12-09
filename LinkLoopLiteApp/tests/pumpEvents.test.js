'use strict';
/**
 * Tests for services/pump/tandemEvents.js — pure parsing of the Tandem
 * Source pump-log stream (GET /api/reports/bff/pump-logs). Same loader
 * approach as tests/timeInRange.test.js: the module is ESM with no
 * imports, so strip `export` and evaluate.
 *
 * Fixtures use the real event envelope (verified against tconnectsync's
 * captured pump-log events, 2026-11-28):
 *   { eventCode, sequenceGroup, sequenceNumber, pumpDateTime,
 *     estimatedDateTime, eventProperties: {...} }
 *   279 LID_BASAL_DELIVERY   commandedRate in milliunits/hour
 *   20  LID_BOLUS_COMPLETED  insulinDelivered + iob (units)
 *   21  LID_BOLEX_COMPLETED  extended bolus, same fields
 *   81  LID_DAILY_BASAL      abc = battery percent, iob (units)
 *   313 LID_AA_DAILY_STATUS  pumpControlState (3 = closed loop),
 *                            usermode (0 Normal, 1 Sleep, 2 Exercise)
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadEvents() {
  const file = path.join(__dirname, '..', 'services', 'pump', 'tandemEvents.js');
  const source = fs.readFileSync(file, 'utf8');
  if (/^import\s/m.test(source)) {
    throw new Error('tandemEvents.js gained imports; it must stay a pure module');
  }
  const stripped = source.replace(/^export\s+/gm, '');
  const module = { exports: {} };
  const evaluate = new Function(
    'module', 'exports',
    `${stripped}\nmodule.exports = { parseTandemEvents, aggregateDailyTotals };`
  );
  evaluate(module, module.exports);
  return module.exports;
}

const { parseTandemEvents, aggregateDailyTotals } = loadEvents();

const T0 = Date.UTC(2026, 10, 26, 8, 0, 0);
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
let seq = 1000;
const ev = (code, props, ms) => ({
  deviceAssignmentId: '4ff6bebc-d4d6-4423-b123-eecfcf5a4238',
  eventCode: code,
  sequenceGroup: 0,
  sequenceNumber: seq++,
  pumpDateTime: iso(ms).replace('Z', ''),
  estimatedDateTime: iso(ms),
  eventProperties: props,
});

describe('parseTandemEvents', () => {
  test('extracts basal, bolus, IOB, battery, Control-IQ from a real-envelope stream', () => {
    seq = 1000;
    const events = [
      ev(279, { commandedRate: 600, profileBasalRate: 600 }, T0),
      ev(20, { insulinDelivered: 3.5, insulinRequested: 3.5, iob: 2.1, completionStatus: 3 }, T0 + H),
      ev(279, { commandedRate: 800, profileBasalRate: 600 }, T0 + 2 * H),
      ev(81, { dailyTotalBasal: 9.4, lastBasalRate: 0.8, iob: 1.5, abc: 82 }, T0 + 2 * H),
      ev(313, { pumpControlState: 3, usermode: 1, sensorType: 3 }, T0 + 2 * H),
    ];
    const out = parseTandemEvents(events, { windowEndMs: T0 + 4 * H });
    assert.equal(out.batteryPercent, 82);
    assert.equal(out.reservoirUnits, null); // no pump-log event carries it
    // Current basal rate comes from the freshest basal segment.
    assert.equal(out.basalRate.unitsPerHour, 0.8);
    assert.equal(out.basalRate.timestamp, iso(T0 + 2 * H));
    assert.equal(out.iob.units, 1.5); // latest status wins over the bolus-time IOB
    assert.equal(out.iob.timestamp, iso(T0 + 2 * H));
    assert.equal(out.controlIQ.enabled, true);
    assert.equal(out.controlIQ.mode, 'Sleep');
    assert.equal(out.lastUploadAt, iso(T0 + 2 * H));
    assert.equal(out.basalSegments.length, 2);
    assert.equal(out.basalSegments[0].rate, 0.6); // milliunits/hr converted
    assert.equal(out.basalSegments[0].end, iso(T0 + 2 * H));
    assert.equal(out.basalSegments[1].rate, 0.8);
    assert.equal(out.basalSegments[1].end, iso(T0 + 4 * H));
    assert.equal(out.bolusEvents.length, 1);
    assert.equal(out.bolusEvents[0].units, 3.5);
    assert.equal(out.bolusEvents[0].type, null);
  });

  test('event 81 alone still yields battery, IOB and basal rate (daily status fallback)', () => {
    seq = 5000;
    const events = [ev(81, { dailyTotalBasal: 11.2, lastBasalRate: 0.65, iob: 0.9, abc: 57 }, T0)];
    const out = parseTandemEvents(events, { windowEndMs: T0 + H });
    assert.equal(out.batteryPercent, 57);
    assert.equal(out.iob.units, 0.9);
    assert.equal(out.basalSegments.length, 0);
    // No segments in the window: lastBasalRate (units/hour, not
    // milliunits) is the basal rate source.
    assert.equal(out.basalRate.unitsPerHour, 0.65);
    assert.equal(out.basalRate.timestamp, iso(T0));
  });

  test('extended bolus (21) is typed extended; open loop disables Control-IQ', () => {
    seq = 2000;
    const events = [
      ev(21, { insulinDelivered: 2.0, iob: 0.8 }, T0),
      ev(313, { pumpControlState: 1, usermode: 0 }, T0),
    ];
    const out = parseTandemEvents(events, { windowEndMs: T0 + H });
    assert.equal(out.bolusEvents.length, 1);
    assert.equal(out.bolusEvents[0].type, 'extended');
    assert.equal(out.controlIQ.enabled, false);
    assert.equal(out.controlIQ.mode, 'Normal');
  });

  test('duplicate sequence numbers from overlapping windows are dropped', () => {
    seq = 3000;
    const one = ev(20, { insulinDelivered: 4.0, iob: 1.0 }, T0);
    const out = parseTandemEvents([one, { ...one }], { windowEndMs: T0 + H });
    assert.equal(out.bolusEvents.length, 1);
  });

  test('unknown codes and malformed events are ignored, never guessed', () => {
    seq = 4000;
    const events = [
      ev(999, { commandedRate: 5000 }, T0),
      { eventCode: 279, estimatedDateTime: 'not-a-date', eventProperties: { commandedRate: 500 } },
      { nope: true },
      null,
    ];
    const out = parseTandemEvents(events);
    assert.equal(out.batteryPercent, null);
    assert.equal(out.iob, null);
    assert.equal(out.controlIQ, null);
    assert.equal(out.basalSegments.length, 0);
    assert.equal(out.bolusEvents.length, 0);
  });

  test('empty and malformed input is safe', () => {
    const out = parseTandemEvents([]);
    assert.equal(out.lastUploadAt, null);
    assert.deepEqual(out.dailyTotals, []);
    const out2 = parseTandemEvents(null);
    assert.equal(out2.batteryPercent, null);
  });
});

describe('aggregateDailyTotals', () => {
  test('sums basal by rate x hours and bolus by units, per day', () => {
    const segments = [
      { start: iso(T0), end: iso(T0 + 2 * H), rate: 0.5 }, // 1.0u
      { start: iso(T0 + 2 * H), end: iso(T0 + 4 * H), rate: 1.0 }, // 2.0u
    ];
    const boluses = [
      { timestamp: iso(T0 + H), units: 3.5 },
      { timestamp: iso(T0 + 3 * H), units: 1.5 },
    ];
    const totals = aggregateDailyTotals(segments, boluses);
    assert.equal(totals.length, 1);
    assert.equal(totals[0].basalUnits, 3);
    assert.equal(totals[0].bolusUnits, 5);
    assert.equal(totals[0].totalUnits, 8);
  });

  test('prorates a basal segment across midnight', () => {
    const start = new Date(2026, 10, 26, 23, 0, 0).getTime();
    const segments = [{ start: iso(start), end: iso(start + 2 * H), rate: 1.0 }];
    const totals = aggregateDailyTotals(segments, []);
    assert.equal(totals.length, 2);
    const day1 = totals.find((d) => d.date === '2026-11-26');
    const day2 = totals.find((d) => d.date === '2026-11-27');
    assert.equal(day1.basalUnits, 1);
    assert.equal(day2.basalUnits, 1);
    // Newest day first.
    assert.equal(totals[0].date, '2026-11-27');
  });
});
