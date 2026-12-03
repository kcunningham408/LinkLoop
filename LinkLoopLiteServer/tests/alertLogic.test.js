'use strict';
/**
 * Pure-predicate tests for jobs/alertLogic.js — the decision rules
 * extracted mechanically from jobs/alertChecker.js (audit item A12).
 * No I/O, no timers: every test passes explicit timestamps.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../jobs/alertLogic');

const NOW = 1700000000000; // fixed instant for every test
const MIN = 60 * 1000;
const readings = (values, stepMin = 5) =>
  values.map((value, i) => ({ value, timestamp: new Date(NOW + i * stepMin * MIN) }));

describe('constants match the production alert engine', () => {
  test('thresholds', () => {
    assert.equal(logic.ALERT_THRESHOLDS.urgent_low, 54);
    assert.equal(logic.ALERT_THRESHOLDS.low, 70);
    assert.equal(logic.ALERT_THRESHOLDS.high, 250);
    assert.equal(logic.ALERT_THRESHOLDS.urgent_high, 300);
    assert.equal(logic.ALERT_THRESHOLDS.rapid_change, 50);
  });
  test('timing windows', () => {
    assert.equal(logic.ESCALATION_DELAY_MS, 10 * MIN);
    assert.equal(logic.NO_DATA_AFTER_MS, 45 * MIN);
    assert.equal(logic.NO_DATA_MAX_AGE_MS, 24 * 60 * MIN);
    assert.equal(logic.NO_DATA_DEDUPE_WINDOW_MS, 2 * 60 * MIN);
    assert.equal(logic.ANTI_SPAM_WINDOW_MS, 30 * MIN);
    assert.equal(logic.PREDICT_HORIZON_MIN, 20);
    assert.equal(logic.PREDICT_MIN_SLOPE, 1.0);
  });
});

describe('classifyGlucoseAlert — thresholds and ordering', () => {
  const classify = (v, low = 70, high = 250) => logic.classifyGlucoseAlert(v, low, high);
  test('54 and below is urgent_low', () => {
    assert.equal(classify(54), 'urgent_low');
    assert.equal(classify(40), 'urgent_low');
  });
  test('below the low threshold (but above 54) is low', () => {
    assert.equal(classify(55), 'low');
    assert.equal(classify(69), 'low');
  });
  test('at the low threshold and in range is no alert', () => {
    assert.equal(classify(70), null);
    assert.equal(classify(120), null);
    assert.equal(classify(250), null); // at high threshold: rule is strictly above
  });
  test('above the high threshold (but below 300) is high', () => {
    assert.equal(classify(251), 'high');
    assert.equal(classify(299), 'high');
  });
  test('300 and above is urgent_high', () => {
    assert.equal(classify(300), 'urgent_high');
    assert.equal(classify(400), 'urgent_high');
  });
  test('ordering: urgent bands win over the user thresholds', () => {
    assert.equal(classify(54, 80, 200), 'urgent_low');  // also below custom low
    assert.equal(classify(300, 80, 200), 'urgent_high'); // also above custom high
    assert.equal(classify(75, 80, 200), 'low');
    assert.equal(classify(210, 80, 200), 'high');
  });
});

describe('isWithinAntiSpamWindow — 30-minute dedupe window', () => {
  test('an alert from 29 minutes ago dedupes', () => {
    assert.equal(logic.isWithinAntiSpamWindow(new Date(NOW - 29 * MIN), NOW), true);
  });
  test('exactly 30 minutes ago is still inside (query is $gte)', () => {
    assert.equal(logic.isWithinAntiSpamWindow(new Date(NOW - 30 * MIN), NOW), true);
  });
  test('31 minutes ago is outside the window', () => {
    assert.equal(logic.isWithinAntiSpamWindow(new Date(NOW - 31 * MIN), NOW), false);
  });
});

describe('shouldEscalate — 10-minute escalation timing', () => {
  const alertAt = (createdMs) => ({
    status: 'active',
    escalation: { level: 1, nextEscalationAt: new Date(logic.escalationDueAt(createdMs)) },
  });
  test('escalation is due exactly 10 minutes after creation', () => {
    assert.equal(logic.escalationDueAt(NOW), NOW + 10 * MIN);
  });
  test('not due at 9 minutes, due at 10 minutes', () => {
    const alert = alertAt(NOW);
    assert.equal(logic.shouldEscalate(alert, NOW + 9 * MIN), false);
    assert.equal(logic.shouldEscalate(alert, NOW + 10 * MIN), true);
    assert.equal(logic.shouldEscalate(alert, NOW + 11 * MIN), true);
  });
  test('acknowledged or resolved alerts never escalate', () => {
    const alert = alertAt(NOW);
    alert.status = 'acknowledged';
    assert.equal(logic.shouldEscalate(alert, NOW + 60 * MIN), false);
  });
  test('level 2 alerts do not escalate again', () => {
    const alert = alertAt(NOW);
    alert.escalation.level = 2;
    assert.equal(logic.shouldEscalate(alert, NOW + 60 * MIN), false);
  });
  test('no scheduled escalation time means not due', () => {
    const alert = alertAt(NOW);
    alert.escalation.nextEscalationAt = null;
    assert.equal(logic.shouldEscalate(alert, NOW + 60 * MIN), false);
  });
});

describe('shouldAlertNoData — 45-minute watchdog decision', () => {
  const at = (ageMs, extra = {}) =>
    logic.shouldAlertNoData({ latestTimestamp: new Date(NOW - ageMs), ...extra }, NOW);
  test('a 44-minute gap is not yet an alert', () => {
    assert.equal(at(44 * MIN), false);
  });
  test('a 45-minute gap fires (boundary)', () => {
    assert.equal(at(45 * MIN), true);
    assert.equal(at(46 * MIN), true);
  });
  test('gaps up to 24 hours fire; beyond 24 hours the account is treated as idle', () => {
    assert.equal(at(24 * 60 * MIN), true);
    assert.equal(at(24 * 60 * MIN + MIN), false);
  });
  test('an active sensor status suppresses the alert', () => {
    assert.equal(at(46 * MIN, { sensorUntil: new Date(NOW + 30 * MIN) }), false);
    assert.equal(at(46 * MIN, { sensorUntil: new Date(NOW - MIN) }), true);
  });
  test('no readings at all means no alert', () => {
    assert.equal(logic.shouldAlertNoData({ latestTimestamp: null }, NOW), false);
    assert.equal(logic.shouldAlertNoData({}, NOW), false);
  });
});

describe('computeProjection — predictive threshold crossing', () => {
  test('steady fall projects a low crossing', () => {
    // 110 -> 86 over 20 min = 1.2 mg/dL/min; 85 is 15 above the 70 line
    assert.deepEqual(logic.computeProjection(readings([110, 104, 98, 92, 86]), 85, 70, 'down'), { minutesToCross: 13 });
  });
  test('steady rise projects a high crossing', () => {
    // 190 -> 214 over 20 min = 1.2 mg/dL/min; 230 is 20 below the 250 line
    assert.deepEqual(logic.computeProjection(readings([190, 196, 202, 208, 214]), 230, 250, 'up'), { minutesToCross: 17 });
  });
  test('fewer than 4 readings cannot project', () => {
    assert.equal(logic.computeProjection(readings([110, 104, 98]), 85, 70, 'down'), null);
  });
  test('a meaningful reversal breaks the projection', () => {
    assert.equal(logic.computeProjection(readings([110, 104, 110, 98, 92]), 85, 70, 'down'), null);
  });
  test('a small (<=2 mg/dL) reversal is tolerated as noise', () => {
    assert.deepEqual(logic.computeProjection(readings([120, 114, 115, 106, 98]), 100, 70, 'down'), { minutesToCross: 27 });
  });
  test('flat readings do not project', () => {
    assert.equal(logic.computeProjection(readings([100, 100, 100, 100, 100]), 90, 70, 'down'), null);
  });
  test('movement slower than 1 mg/dL per minute does not project', () => {
    assert.equal(logic.computeProjection(readings([100, 99, 98, 97, 96]), 90, 70, 'down'), null);
  });
  test('a window shorter than 10 minutes is not trusted', () => {
    const short = [110, 100, 90, 80].map((value, i) => ({ value, timestamp: new Date(NOW + i * 75000) }));
    assert.equal(logic.computeProjection(short, 85, 70, 'down'), null);
  });
  test('already past the threshold is not a projection', () => {
    assert.equal(logic.computeProjection(readings([110, 104, 98, 92, 86]), 65, 70, 'down'), null);
  });
});

describe('alertConditionCleared — recovery check for open state alerts', () => {
  test('a low alert clears once the value is back at or above the low threshold', () => {
    assert.equal(logic.alertConditionCleared('low', 69, 70, 250), false);
    assert.equal(logic.alertConditionCleared('low', 70, 70, 250), true);
    assert.equal(logic.alertConditionCleared('low', 293, 70, 250), true);
  });

  test('an urgent_low alert clears at the low threshold, not merely above the urgent line', () => {
    assert.equal(logic.alertConditionCleared('urgent_low', 60, 70, 250), false);
    assert.equal(logic.alertConditionCleared('urgent_low', 72, 70, 250), true);
  });

  test('a high alert clears once the value is back at or below the high threshold', () => {
    assert.equal(logic.alertConditionCleared('high', 251, 70, 250), false);
    assert.equal(logic.alertConditionCleared('high', 250, 70, 250), true);
    assert.equal(logic.alertConditionCleared('urgent_high', 240, 70, 250), true);
    assert.equal(logic.alertConditionCleared('urgent_high', 320, 70, 250), false);
  });

  test('trend and event alerts never auto-clear on a single reading', () => {
    assert.equal(logic.alertConditionCleared('predicted_low', 150, 70, 250), false);
    assert.equal(logic.alertConditionCleared('predicted_high', 150, 70, 250), false);
    assert.equal(logic.alertConditionCleared('rapid_drop', 150, 70, 250), false);
    assert.equal(logic.alertConditionCleared('rapid_rise', 150, 70, 250), false);
    assert.equal(logic.alertConditionCleared('no_data', 150, 70, 250), false);
  });

  test('a missing or non-numeric value clears nothing', () => {
    assert.equal(logic.alertConditionCleared('low', null, 70, 250), false);
    assert.equal(logic.alertConditionCleared('low', '', 70, 250), false);
    assert.equal(logic.alertConditionCleared('low', NaN, 70, 250), false);
  });

  test('the warrior thresholds are the ones honored', () => {
    assert.equal(logic.alertConditionCleared('low', 75, 80, 200), false);
    assert.equal(logic.alertConditionCleared('low', 85, 80, 200), true);
    assert.equal(logic.alertConditionCleared('high', 210, 80, 200), false);
    assert.equal(logic.alertConditionCleared('high', 190, 80, 200), true);
  });
});
