'use strict';
/**
 * Integration tests for jobs/alertChecker.js with fake Mongoose models
 * (audit item A12): threshold evaluation, rapid change, predictive
 * alerts, the 30-minute anti-spam dedupe, the escalation ladder, and
 * the no-data watchdog. All models/push/cron are fakes installed in
 * require.cache before the module loads; Date.now is frozen.
 */
const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, stubPackage, FakeQuery, freezeNow } = require('./support/fakes');

const NOW = 1700000000000;
const MIN = 60 * 1000;

const state = {};
function resetState() {
  Object.assign(state, {
    user: null,             // User.findById result
    connectedUsers: [],     // User.find result (no-data watchdog)
    recentAlert: null,      // Alert.findOne default result
    recentAlertFor: null,   // optional (query) => result override
    findOneQueries: [],
    findQueries: [],
    dueAlerts: [],          // Alert.find result (escalation)
    savedAlerts: [],
    todayCount: 0,
    triageReadings: [],     // GlucoseReading.find, sort timestamp -1
    projectionReadings: [], // GlucoseReading.find, sort timestamp 1 + lean
    sustainedReadings: [],  // GlucoseReading.find, sort timestamp 1, no lean
    prevReading: null,      // GlucoseReading.findOne with skip(1)
    latestReading: null,    // GlucoseReading.findOne without skip
    recentTreatment: null,
    circleMembers: [],
    pushCalls: [],
  });
}

class FakeAlert {
  constructor(doc) {
    Object.assign(this, doc);
    this._id = `alert-${state.savedAlerts.length + 1}`;
  }
  async save() {
    if (!state.savedAlerts.includes(this)) state.savedAlerts.push(this);
    return this;
  }
  static findOne(query) {
    state.findOneQueries.push(query);
    return new FakeQuery(() => (state.recentAlertFor ? state.recentAlertFor(query) : state.recentAlert));
  }
  static find(query) {
    state.findQueries.push(query);
    return new FakeQuery(() => state.dueAlerts);
  }
  static async countDocuments() { return state.todayCount; }
}

const FakeUser = {
  findById: () => new FakeQuery(() => state.user),
  find: () => new FakeQuery(() => state.connectedUsers),
};

const FakeGlucoseReading = {
  find: () => new FakeQuery((q) => {
    if (q.calls.sort && q.calls.sort.timestamp === -1) return state.triageReadings;
    if (q.calls.sort && q.calls.sort.timestamp === 1 && 'lean' in q.calls) return state.projectionReadings;
    if (q.calls.sort && q.calls.sort.timestamp === 1) return state.sustainedReadings;
    return [];
  }),
  findOne: () => new FakeQuery((q) => (q.calls.skip !== undefined ? state.prevReading : state.latestReading)),
};

const FakeCareCircle = { find: () => new FakeQuery(() => state.circleMembers) };
const FakeTreatmentEvent = { findOne: () => new FakeQuery(() => state.recentTreatment) };

stubModule('models/Alert.js', FakeAlert);
stubModule('models/User.js', FakeUser);
stubModule('models/GlucoseReading.js', FakeGlucoseReading);
stubModule('models/CareCircle.js', FakeCareCircle);
stubModule('models/TreatmentEvent.js', FakeTreatmentEvent);
stubModule('models/Message.js', {});
stubModule('jobs/pushNotifications.js', {
  sendPushToUsersFiltered: async (...args) => { state.pushCalls.push(args); },
});
stubModule('services/complicationPush.js', { sendComplicationUpdate: async () => {} });
stubPackage('node-cron', { schedule: () => {} });

const { checkGlucoseAlert, escalateAlerts, checkNoDataAlerts, buildAlertFromGlucose } = require('../jobs/alertChecker');

function makeUser(settings = {}) {
  return {
    _id: 'user-1',
    name: 'Kiddo',
    settings: { lowThreshold: 70, highThreshold: 250, highAlertDelay: 0, ...settings },
  };
}

let restoreNow;
beforeEach(() => { resetState(); restoreNow = freezeNow(NOW); state.user = makeUser(); });
afterEach(() => { restoreNow(); });

describe('checkGlucoseAlert — threshold evaluation', () => {
  test('54 creates an urgent_low critical alert', async () => {
    const alert = await checkGlucoseAlert('user-1', 54);
    assert.equal(alert.type, 'urgent_low');
    assert.equal(alert.severity, 'critical');
    assert.equal(state.savedAlerts.length, 1);
  });
  test('55 and 69 create low alerts', async () => {
    assert.equal((await checkGlucoseAlert('user-1', 55)).type, 'low');
    resetState(); state.user = makeUser();
    assert.equal((await checkGlucoseAlert('user-1', 69)).type, 'low');
  });
  test('an in-range value creates no alert', async () => {
    assert.equal(await checkGlucoseAlert('user-1', 120), null);
    assert.equal(state.savedAlerts.length, 0);
  });
  test('251 creates a high alert; 300 creates urgent_high', async () => {
    assert.equal((await checkGlucoseAlert('user-1', 251)).type, 'high');
    resetState(); state.user = makeUser();
    const urgent = await checkGlucoseAlert('user-1', 300);
    assert.equal(urgent.type, 'urgent_high');
    assert.equal(urgent.severity, 'urgent');
  });
  test('the warrior\'s own thresholds are honored', async () => {
    state.user = makeUser({ lowThreshold: 80, highThreshold: 200 });
    assert.equal((await checkGlucoseAlert('user-1', 75)).type, 'low');
    resetState(); state.user = makeUser({ lowThreshold: 80, highThreshold: 200 });
    assert.equal((await checkGlucoseAlert('user-1', 210)).type, 'high');
  });
  test('an unknown user creates no alert', async () => {
    state.user = null;
    assert.equal(await checkGlucoseAlert('missing', 40), null);
  });
});

describe('checkGlucoseAlert — rapid change and prediction', () => {
  test('a drop of 50+ mg/dL from the previous reading is a rapid_drop', async () => {
    state.prevReading = { value: 175, timestamp: new Date(NOW - 5 * MIN) };
    const alert = await checkGlucoseAlert('user-1', 120);
    assert.equal(alert.type, 'rapid_drop');
  });
  test('a rise of 50+ mg/dL is a rapid_rise', async () => {
    state.prevReading = { value: 100, timestamp: new Date(NOW - 5 * MIN) };
    const alert = await checkGlucoseAlert('user-1', 160);
    assert.equal(alert.type, 'rapid_rise');
  });
  test('a steady fall toward the low threshold is a predicted_low', async () => {
    state.projectionReadings = [110, 104, 98, 92, 86].map((value, i) => ({
      value, timestamp: new Date(NOW - 20 * MIN + i * 5 * MIN),
    }));
    const alert = await checkGlucoseAlert('user-1', 85);
    assert.equal(alert.type, 'predicted_low');
    assert.equal(alert.title, 'Kiddo: 85, falling');
    assert.equal(alert.message, '85 mg/dL, falling toward low range.');
  });
  test('a steady rise toward the high threshold is a predicted_high', async () => {
    state.projectionReadings = [190, 196, 202, 208, 214].map((value, i) => ({
      value, timestamp: new Date(NOW - 20 * MIN + i * 5 * MIN),
    }));
    const alert = await checkGlucoseAlert('user-1', 230);
    assert.equal(alert.type, 'predicted_high');
    assert.equal(alert.title, 'Kiddo: 230, rising');
    assert.equal(alert.message, '230 mg/dL, rising toward high range.');
  });
});

describe('checkGlucoseAlert — anti-spam dedupe (30 minutes)', () => {
  test('an active alert of the same type inside 30 min is returned, not duplicated', async () => {
    const existing = { _id: 'existing-1', type: 'low', status: 'active' };
    state.recentAlert = existing;
    const result = await checkGlucoseAlert('user-1', 65);
    assert.equal(result, existing);
    assert.equal(state.savedAlerts.length, 0);
  });
  test('the dedupe query looks back exactly 30 minutes over active/acknowledged alerts', async () => {
    await checkGlucoseAlert('user-1', 65);
    const query = state.findOneQueries.find((q) => q.type === 'low');
    assert.ok(query, 'expected a dedupe query for the low alert');
    assert.deepEqual(query.status, { $in: ['active', 'acknowledged'] });
    assert.equal(query.createdAt.$gte.getTime(), NOW - 30 * MIN);
  });
});

describe('checkGlucoseAlert — claimed highs stay quiet', () => {
  test('a high claimed inside 3 h is returned, not duplicated', async () => {
    const claimed = { _id: 'claimed-1', type: 'high', status: 'acknowledged' };
    state.recentAlertFor = (q) => (q.status === 'acknowledged' && q.type === 'high' ? claimed : null);
    state.user = makeUser({ highAlertDelay: 0 });
    const result = await checkGlucoseAlert('user-1', 280);
    assert.equal(result, claimed);
    assert.equal(state.savedAlerts.length, 0);
    const q = state.findOneQueries.find((x) => x.status === 'acknowledged');
    assert.equal(q.createdAt.$gte.getTime(), NOW - 3 * 60 * MIN);
  });
  test('lows never use the long claimed window', async () => {
    await checkGlucoseAlert('user-1', 65);
    assert.equal(state.findOneQueries.some((x) => x.status === 'acknowledged'), false);
  });
});

describe('checkGlucoseAlert — sustained high delay', () => {
  test('a high alert waits until the high is sustained for the configured delay', async () => {
    state.user = makeUser({ highAlertDelay: 30 });
    state.sustainedReadings = [{ value: 240 }, { value: 262 }]; // one reading below 250 in window
    assert.equal(await checkGlucoseAlert('user-1', 260), null);
    state.sustainedReadings = [{ value: 255 }, { value: 262 }];
    const alert = await checkGlucoseAlert('user-1', 260);
    assert.equal(alert.type, 'high');
  });
});

describe('escalateAlerts — the 10-minute ladder', () => {
  function dueAlert() {
    return {
      _id: 'a-1', userId: 'user-1', userName: 'Kiddo', type: 'urgent_low',
      title: 'Kiddo: 54, urgent low', message: '54 mg/dL, urgent low.', glucoseValue: 54, status: 'active',
      notifiedMembers: [{ userId: 'm-1', userName: 'Mom', notifiedAt: new Date(NOW - 10 * MIN) }],
      escalation: {
        level: 1,
        nextEscalationAt: new Date(NOW - MIN), // due 1 minute ago (armed at creation + 10 min)
        history: [{ level: 1, at: new Date(NOW - 11 * MIN), notifiedCount: 1 }],
      },
      async save() { state.savedAlerts.push(this); return this; },
    };
  }
  test('a due urgent alert escalates to the rest of the circle', async () => {
    const alert = dueAlert();
    state.dueAlerts = [alert];
    state.circleMembers = [
      { memberId: { _id: 'm-1', name: 'Mom' }, memberName: 'Mom' },
      { memberId: { _id: 'm-2', name: 'Dad' }, memberName: 'Dad' },
    ];
    await escalateAlerts();
    assert.equal(alert.escalation.level, 2);
    assert.equal(alert.escalation.nextEscalationAt, null);
    assert.equal(alert.escalation.history.length, 2);
    assert.deepEqual(alert.notifiedMembers.map((m) => m.userId), ['m-1', 'm-2']);
    assert.equal(state.pushCalls.length, 1);
    assert.deepEqual(state.pushCalls[0][0], ['m-2']); // only the newly notified
    assert.equal(state.pushCalls[0][1], 'Kiddo: 54, urgent low');
    assert.equal(state.pushCalls[0][2], '54 mg/dL, urgent low. Not acknowledged yet.');
    assert.equal(state.pushCalls[0][3].severity, 'critical'); // delivery strength unchanged
  });
  test('the escalation query only selects active level-1 alerts whose timer elapsed', async () => {
    await escalateAlerts();
    const query = state.findQueries[0];
    assert.equal(query.status, 'active');
    assert.equal(query['escalation.level'], 1);
    assert.equal(query['escalation.nextEscalationAt'].$ne, null);
    assert.ok(query['escalation.nextEscalationAt'].$lte instanceof Date);
  });
  test('with nobody new to notify, the alert still moves to level 2 without a push', async () => {
    const alert = dueAlert();
    state.dueAlerts = [alert];
    state.circleMembers = [{ memberId: { _id: 'm-1', name: 'Mom' }, memberName: 'Mom' }];
    await escalateAlerts();
    assert.equal(alert.escalation.level, 2);
    assert.equal(state.pushCalls.length, 0);
  });
});

describe('checkNoDataAlerts — the 45-minute watchdog', () => {
  function warrior(sensorStatus = null) {
    return { _id: 'user-1', name: 'Kiddo', settings: {}, sensorStatus };
  }
  test('a 46-minute reading gap creates a no_data alert', async () => {
    state.connectedUsers = [warrior()];
    state.latestReading = { timestamp: new Date(NOW - 46 * MIN) };
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 1);
    assert.equal(state.savedAlerts[0].type, 'no_data');
    assert.equal(state.savedAlerts[0].glucoseValue, null);
  });
  test('a 44-minute gap does not alert', async () => {
    state.connectedUsers = [warrior()];
    state.latestReading = { timestamp: new Date(NOW - 44 * MIN) };
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 0);
  });
  test('an account idle for over 24 hours does not alert', async () => {
    state.connectedUsers = [warrior()];
    state.latestReading = { timestamp: new Date(NOW - 25 * 60 * MIN) };
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 0);
  });
  test('an active sensor status suppresses the alert', async () => {
    state.connectedUsers = [warrior({ reason: 'Sensor warmup', until: new Date(NOW + 30 * MIN) })];
    state.latestReading = { timestamp: new Date(NOW - 46 * MIN) };
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 0);
  });
  test('a no_data alert inside the last 2 hours dedupes', async () => {
    state.connectedUsers = [warrior()];
    state.latestReading = { timestamp: new Date(NOW - 46 * MIN) };
    state.recentAlertFor = (q) => (q.type === 'no_data' ? { _id: 'recent-nodata' } : null);
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 0);
  });
  test('a warrior with no readings at all does not alert', async () => {
    state.connectedUsers = [warrior()];
    state.latestReading = null;
    await checkNoDataAlerts();
    assert.equal(state.savedAlerts.length, 0);
  });
});

describe('checkGlucoseAlert — recovery sweep retires cleared alerts', () => {
  const staleLow = (over = {}) => new FakeAlert({
    userId: 'user-1',
    type: 'low',
    status: 'acknowledged',
    glucoseValue: 55,
    createdAt: new Date(NOW - 60 * MIN),
    readingTimestamp: new Date(NOW - 60 * MIN),
    escalation: { level: 2, nextEscalationAt: new Date(NOW + 10 * MIN), history: [] },
    acknowledgments: [{ userId: 'dad', userName: 'Kevin' }],
    ...over,
  });

  test('an in-range reading resolves an acknowledged low alert (the 293 case)', async () => {
    const stale = staleLow();
    state.dueAlerts = [stale];
    const made = await checkGlucoseAlert('user-1', 150); // in range
    assert.equal(made, null);
    assert.equal(stale.status, 'resolved');
    assert.equal(stale.resolvedBy, 'auto_recovered');
    assert.ok(stale.resolvedAt instanceof Date);
    assert.equal(stale.escalation.nextEscalationAt, null);
  });

  test('a high reading also clears the low alert (her actual 293 reading)', async () => {
    const stale = staleLow();
    state.dueAlerts = [stale];
    await checkGlucoseAlert('user-1', 293);
    assert.equal(stale.status, 'resolved');
    assert.equal(stale.resolvedBy, 'auto_recovered');
  });

  test('a still-low reading leaves the low alert open', async () => {
    const stale = staleLow();
    state.dueAlerts = [stale];
    const made = await checkGlucoseAlert('user-1', 60);
    assert.equal(made.type, 'low');
    assert.equal(stale.status, 'acknowledged');
    assert.equal(stale.resolvedBy, undefined);
  });

  test('a recovered reading resolves an open high alert, and only then', async () => {
    const staleHigh = staleLow({ type: 'high', glucoseValue: 280 });
    state.dueAlerts = [staleHigh];
    await checkGlucoseAlert('user-1', 260); // still above her 250 high threshold
    assert.equal(staleHigh.status, 'acknowledged');
    await checkGlucoseAlert('user-1', 200); // back below it
    assert.equal(staleHigh.status, 'resolved');
    assert.equal(staleHigh.resolvedBy, 'auto_recovered');
  });

  test('trend alerts are left for expiry, not the recovery sweep', async () => {
    const predicted = staleLow({ type: 'predicted_low', glucoseValue: 95 });
    state.dueAlerts = [predicted];
    await checkGlucoseAlert('user-1', 150);
    assert.equal(predicted.status, 'acknowledged');
  });
});

describe('alert copy — small, calm, factual (2026-12-11)', () => {
  const cases = [
    ['urgent_low', 54, 'critical', 'Kiddo: 54, urgent low', '54 mg/dL, urgent low.'],
    ['low', 68, 'urgent', 'Kiddo: 68, low', '68 mg/dL, below range.'],
    ['high', 260, 'warning', 'Kiddo: 260, high', '260 mg/dL, above range.'],
    ['urgent_high', 310, 'urgent', 'Kiddo: 310, very high', '310 mg/dL, very high.'],
    ['rapid_drop', 120, 'urgent', 'Kiddo: 120, falling quickly', '120 mg/dL, falling quickly.'],
    ['rapid_rise', 160, 'warning', 'Kiddo: 160, rising quickly', '160 mg/dL, rising quickly.'],
    ['predicted_low', 106, 'urgent', 'Kiddo: 106, falling', '106 mg/dL, falling toward low range.'],
    ['predicted_high', 230, 'warning', 'Kiddo: 230, rising', '230 mg/dL, rising toward high range.'],
    ['no_data', null, 'warning', 'Kiddo: no recent reading', 'No reading for over 45 minutes.'],
  ];
  for (const [type, value, severity, title, message] of cases) {
    test(`${type}: calm copy, severity unchanged`, () => {
      assert.deepEqual(buildAlertFromGlucose(value, 'Kiddo', type), { severity, title, message });
    });
  }
  test('no alert copy carries alarm wording', () => {
    const banned = /heads up|dropping fast|rising fast|projected|needs attention|needs a check-in|check in with|important|triggered|escalated|🚨|!/i;
    for (const [type, value] of cases) {
      const c = buildAlertFromGlucose(value, 'Kiddo', type);
      assert.doesNotMatch(`${c.title} ${c.message}`, banned, type);
    }
  });
});
