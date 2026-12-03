'use strict';
/**
 * Wave 3a suppression tests — pure predicates in jobs/alertLogic.js:
 * snooze honoring, quiet hours, and the warrior's own lowAlerts /
 * highAlerts toggles, plus the escalation hold and the responseProtocol
 * snippet. No I/O: every instant is explicit, and quiet-hours cases use
 * fixed UTC timestamps whose local times are known for the named IANA
 * timezones (EST = UTC-5 in January, EDT = UTC-4 in July, PST = UTC-8).
 *
 * The safety invariant under test throughout: urgent-low (type
 * 'urgent_low' or any value ≤54) is NEVER suppressed, by any mechanism.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../jobs/alertLogic');

const MIN = 60 * 1000;
const NOW = Date.UTC(2024, 0, 15, 12, 0, 0); // arbitrary fixed instant
const NY = 'America/New_York';
const LA = 'America/Los_Angeles';
const QH = { enabled: true, start: '22:00', end: '07:00' }; // overnight window

// Known local times (America/New_York, January = EST, UTC-5):
const T_2230_EST = Date.UTC(2024, 0, 15, 3, 30);  // Jan 14, 22:30 EST — inside QH
const T_0159_EST = Date.UTC(2024, 0, 15, 6, 59);  // Jan 15, 01:59 EST — inside QH
const T_0700_EST = Date.UTC(2024, 0, 15, 12, 0);  // Jan 15, 07:00 EST — window end (exclusive)
const T_1200_EST = Date.UTC(2024, 0, 15, 17, 0);  // Jan 15, 12:00 EST — outside QH
const T_2230_EDT = Date.UTC(2024, 6, 15, 2, 30);  // Jul 14, 22:30 EDT — inside QH (DST)

describe('isSnoozeActive — per-user snooze expiry', () => {
  test('a snooze 30 minutes in the future is active', () => {
    assert.equal(logic.isSnoozeActive({ snoozedUntil: new Date(NOW + 30 * MIN) }, NOW), true);
    assert.equal(logic.isSnoozeActive(new Date(NOW + 30 * MIN), NOW), true);
  });
  test('an expired snooze is not active', () => {
    assert.equal(logic.isSnoozeActive({ snoozedUntil: new Date(NOW - MIN) }, NOW), false);
  });
  test('a snooze expiring exactly now has lapsed', () => {
    assert.equal(logic.isSnoozeActive({ snoozedUntil: new Date(NOW) }, NOW), false);
  });
  test('missing or malformed snoozes are never active', () => {
    assert.equal(logic.isSnoozeActive(null, NOW), false);
    assert.equal(logic.isSnoozeActive(undefined, NOW), false);
    assert.equal(logic.isSnoozeActive({}, NOW), false);
    assert.equal(logic.isSnoozeActive({ snoozedUntil: 'not-a-date' }, NOW), false);
    assert.equal(logic.isSnoozeActive([], NOW), false);
  });
  test('an array (Alert.snoozedBy) is active if ANY entry is in force', () => {
    const snoozedBy = [
      { userId: 'm-1', snoozedUntil: new Date(NOW - 10 * MIN) },
      { userId: 'm-2', snoozedUntil: new Date(NOW + 10 * MIN) },
    ];
    assert.equal(logic.isSnoozeActive(snoozedBy, NOW), true);
    assert.equal(logic.isSnoozeActive([snoozedBy[0]], NOW), false);
  });
});

describe('collectSnoozedUserIds — who is currently snoozing', () => {
  test('collects only users whose snooze is in force, as strings', () => {
    const alerts = [
      { snoozedBy: [{ userId: 'm-1', snoozedUntil: new Date(NOW + 5 * MIN) }] },
      {
        snoozedBy: [
          { userId: 'm-2', snoozedUntil: new Date(NOW - 5 * MIN) }, // expired
          { userId: 'm-3', snoozedUntil: new Date(NOW + 5 * MIN) },
        ],
      },
      { snoozedBy: [] },
      {},
    ];
    assert.deepEqual([...logic.collectSnoozedUserIds(alerts, NOW)].sort(), ['m-1', 'm-3']);
  });
  test('no alerts means nobody is snoozing', () => {
    assert.equal(logic.collectSnoozedUserIds([], NOW).size, 0);
    assert.equal(logic.collectSnoozedUserIds(null, NOW).size, 0);
  });
});

describe('isInQuietHours — overnight window in the warrior timezone', () => {
  test('inside the window late evening and after midnight (wrap)', () => {
    assert.equal(logic.isInQuietHours(QH, T_2230_EST, NY), true);
    assert.equal(logic.isInQuietHours(QH, T_0159_EST, NY), true);
  });
  test('the end is exclusive and midday is outside', () => {
    assert.equal(logic.isInQuietHours(QH, T_0700_EST, NY), false);
    assert.equal(logic.isInQuietHours(QH, T_1200_EST, NY), false);
  });
  test('the same instant is outside the window in a western timezone', () => {
    // 03:30 UTC is 22:30 in New York but 19:30 in Los Angeles.
    assert.equal(logic.isInQuietHours(QH, T_2230_EST, LA), false);
  });
  test('DST is honored (summer EDT offset)', () => {
    assert.equal(logic.isInQuietHours(QH, T_2230_EDT, NY), true);
  });
  test('a same-day window works and its start is inclusive', () => {
    const day = { enabled: true, start: '09:00', end: '17:00' };
    assert.equal(logic.isInQuietHours(day, Date.UTC(2024, 0, 15, 14, 0), NY), true);  // 09:00 EST
    assert.equal(logic.isInQuietHours(day, Date.UTC(2024, 0, 15, 15, 0), NY), true);  // 10:00 EST
    assert.equal(logic.isInQuietHours(day, Date.UTC(2024, 0, 15, 23, 0), NY), false); // 18:00 EST
  });
  test('disabled, malformed, or empty windows are never quiet', () => {
    assert.equal(logic.isInQuietHours({ ...QH, enabled: false }, T_2230_EST, NY), false);
    assert.equal(logic.isInQuietHours(null, T_2230_EST, NY), false);
    assert.equal(logic.isInQuietHours({ enabled: true, start: '10pm', end: '07:00' }, T_2230_EST, NY), false);
    assert.equal(logic.isInQuietHours({ enabled: true, start: '25:00', end: '07:00' }, T_2230_EST, NY), false);
    assert.equal(logic.isInQuietHours({ enabled: true, start: '07:00', end: '07:00' }, T_2230_EST, NY), false);
  });
});

describe('shouldSuppressNotification — snooze is per-recipient', () => {
  const base = { alertType: 'low', glucoseValue: 65, nowMs: NOW };
  test('a snoozing recipient is suppressed; everyone else still gets the push', () => {
    const snoozedUserIds = new Set(['m-1']);
    assert.equal(logic.shouldSuppressNotification({ ...base, recipientId: 'm-1', snoozedUserIds }), true);
    assert.equal(logic.shouldSuppressNotification({ ...base, recipientId: 'm-2', snoozedUserIds }), false);
    assert.equal(logic.shouldSuppressNotification({ ...base, recipientId: 'user-1', isWarrior: true, snoozedUserIds }), false);
  });
  test('snooze also suppresses urgent_high and rapid types for the snoozer', () => {
    const snoozedUserIds = new Set(['m-1']);
    assert.equal(logic.shouldSuppressNotification({ alertType: 'urgent_high', glucoseValue: 320, recipientId: 'm-1', snoozedUserIds, nowMs: NOW }), true);
    assert.equal(logic.shouldSuppressNotification({ alertType: 'rapid_drop', glucoseValue: 120, recipientId: 'm-1', snoozedUserIds, nowMs: NOW }), true);
  });
  test('an expired snooze (empty set from collectSnoozedUserIds) suppresses nobody', () => {
    const snoozedUserIds = logic.collectSnoozedUserIds(
      [{ snoozedBy: [{ userId: 'm-1', snoozedUntil: new Date(NOW - MIN) }] }], NOW);
    assert.equal(logic.shouldSuppressNotification({ ...base, recipientId: 'm-1', snoozedUserIds }), false);
  });
});

describe('shouldSuppressNotification — the urgent-low exemption is absolute', () => {
  const everything = {
    recipientId: 'm-1',
    snoozedUserIds: new Set(['m-1']),
    warriorSettings: { lowAlerts: false, highAlerts: false },
    quietHours: QH,
    timezone: NY,
    nowMs: T_2230_EST, // inside quiet hours
  };
  test('urgent_low type is never suppressed, even snoozed + quiet + toggles off', () => {
    assert.equal(logic.shouldSuppressNotification({ ...everything, alertType: 'urgent_low', glucoseValue: 50, isWarrior: true }), false);
  });
  test('a value at or below 54 is never suppressed whatever the type label', () => {
    assert.equal(logic.shouldSuppressNotification({ ...everything, alertType: 'low', glucoseValue: 54 }), false);
    assert.equal(logic.shouldSuppressNotification({ ...everything, alertType: 'rapid_drop', glucoseValue: 40 }), false);
  });
  test('no_data is never suppressed by any of these mechanisms', () => {
    assert.equal(logic.shouldSuppressNotification({ ...everything, alertType: 'no_data', glucoseValue: null }), false);
  });
});

describe('shouldSuppressNotification — quiet hours', () => {
  const inQH = { quietHours: QH, timezone: NY, nowMs: T_2230_EST, recipientId: 'm-1' };
  test('low, high, and predicted pushes are suppressed for every recipient', () => {
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'low', glucoseValue: 65 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'high', glucoseValue: 260 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'predicted_low', glucoseValue: 85 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'predicted_high', glucoseValue: 230 }), true);
    // The warrior is a recipient too.
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'low', glucoseValue: 65, recipientId: 'user-1', isWarrior: true }), true);
  });
  test('rapid-change and urgent_high pushes still go through in quiet hours', () => {
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'rapid_drop', glucoseValue: 120 }), false);
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'rapid_rise', glucoseValue: 160 }), false);
    assert.equal(logic.shouldSuppressNotification({ ...inQH, alertType: 'urgent_high', glucoseValue: 320 }), false);
  });
  test('outside the window nothing is suppressed', () => {
    assert.equal(logic.shouldSuppressNotification({ ...inQH, nowMs: T_1200_EST, alertType: 'low', glucoseValue: 65 }), false);
  });
});

describe('shouldSuppressNotification — warrior toggles are warrior-only', () => {
  test('lowAlerts off suppresses the low family for the warrior, not for members', () => {
    const opts = { alertType: 'low', glucoseValue: 65, warriorSettings: { lowAlerts: false }, nowMs: NOW };
    assert.equal(logic.shouldSuppressNotification({ ...opts, recipientId: 'user-1', isWarrior: true }), true);
    assert.equal(logic.shouldSuppressNotification({ ...opts, recipientId: 'm-1', isWarrior: false }), false);
    // Family coverage: predicted and rapid lows are the warrior's "low alerts" too.
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'predicted_low', glucoseValue: 85, recipientId: 'user-1', isWarrior: true }), true);
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'rapid_drop', glucoseValue: 120, recipientId: 'user-1', isWarrior: true }), true);
    // The high side is untouched by the low toggle.
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'high', glucoseValue: 260, recipientId: 'user-1', isWarrior: true }), false);
  });
  test('highAlerts off suppresses the high family (incl. urgent_high) for the warrior only', () => {
    const opts = { warriorSettings: { highAlerts: false }, recipientId: 'user-1', isWarrior: true, nowMs: NOW };
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'high', glucoseValue: 260 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'urgent_high', glucoseValue: 320 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'predicted_high', glucoseValue: 230 }), true);
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'low', glucoseValue: 65 }), false);
    assert.equal(logic.shouldSuppressNotification({ ...opts, alertType: 'high', glucoseValue: 260, recipientId: 'm-1', isWarrior: false }), false);
  });
  test('toggles default on: unset settings suppress nothing', () => {
    assert.equal(logic.shouldSuppressNotification({ alertType: 'low', glucoseValue: 65, recipientId: 'user-1', isWarrior: true, warriorSettings: {}, nowMs: NOW }), false);
    assert.equal(logic.shouldSuppressNotification({ alertType: 'low', glucoseValue: 65, recipientId: 'user-1', isWarrior: true, warriorSettings: null, nowMs: NOW }), false);
    assert.equal(logic.shouldSuppressNotification({ alertType: 'high', glucoseValue: 260, recipientId: 'm-1', nowMs: NOW }), false);
  });
});

describe('isEscalationSuppressed — the ladder hold', () => {
  const snoozedBy = [{ userId: 'm-1', snoozedUntil: new Date(T_2230_EST + 30 * MIN) }];
  test('a snoozed urgent_high alert is held while the snooze is in force', () => {
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_high', snoozedBy, nowMs: T_2230_EST }), true);
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_high', snoozedBy, nowMs: T_2230_EST + 31 * MIN }), false);
  });
  test('quiet hours hold an urgent_high escalation', () => {
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_high', quietHours: QH, timezone: NY, nowMs: T_2230_EST }), true);
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_high', quietHours: QH, timezone: NY, nowMs: T_1200_EST }), false);
  });
  test('urgent_low escalations are NEVER held — not by snooze, not by quiet hours', () => {
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_low', snoozedBy, quietHours: QH, timezone: NY, nowMs: T_2230_EST }), false);
  });
  test('no snooze and no quiet hours means no hold', () => {
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_high', nowMs: NOW }), false);
  });
});

describe('responseProtocolSnippet — escalation push copy', () => {
  test('trims surrounding whitespace', () => {
    assert.equal(logic.responseProtocolSnippet('  Call me first  '), 'Call me first');
  });
  test('caps the snippet at 120 characters', () => {
    assert.equal(logic.responseProtocolSnippet('x'.repeat(200)).length, 120);
  });
  test('unset or non-string protocols produce no snippet', () => {
    assert.equal(logic.responseProtocolSnippet(null), '');
    assert.equal(logic.responseProtocolSnippet(undefined), '');
    assert.equal(logic.responseProtocolSnippet(''), '');
    assert.equal(logic.responseProtocolSnippet(42), '');
  });
});
