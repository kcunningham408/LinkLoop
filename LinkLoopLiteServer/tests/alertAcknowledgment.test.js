'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, makeRes, routeHandler } = require('./support/fakes');

const alerts = new Map();
const messages = [];
const pushes = [];
const filteredPushes = [];
const pass = (req, res, next) => next();
stubModule('middleware/auth.js', pass);
stubModule('models/Alert.js', {
  findById: async id => alerts.get(id),
  countDocuments: async () => 0,
});
stubModule('models/Achievement.js', {
  find: () => ({ select: async () => [] }),
  create: async () => {},
});
stubModule('models/CareCircle.js', { find: async () => [{ _id: 'circle', memberId: 'other' }] });
stubModule('models/GlucoseReading.js', {});
stubModule('models/User.js', {
  findById: () => ({ select: async () => ({ name: 'Sam', timezone: 'UTC' }) }),
});
stubModule('models/Message.js', class {
  constructor(data) { this.data = data; }
  async save() { messages.push(this.data); }
});
stubModule('jobs/pushNotifications.js', {
  sendPushToUsersFiltered: async (...args) => { filteredPushes.push(args); },
  sendAcknowledgmentPush: async (...args) => { pushes.push(args); },
});
stubModule('jobs/alertChecker.js', { checkGlucoseAlert: async () => null });

const router = require('../routes/alerts');
const acknowledge = routeHandler(router, 'post', '/:id/acknowledge');
const resolve = routeHandler(router, 'post', '/:id/resolve');

test('each alert keeps its acknowledgment and stops its escalation', async () => {
  for (const id of ['one', 'two']) {
    alerts.set(id, {
      _id: id,
      userId: 'owner',
      notifiedMembers: [{ userId: 'responder' }, { userId: 'other' }],
      acknowledgments: [],
      status: 'active',
      escalation: { nextEscalationAt: new Date() },
      createdAt: new Date(0),
      save: async () => {},
    });
    const res = makeRes();
    await acknowledge({ params: { id }, user: { userId: 'responder' }, body: { message: 'On it' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.message, 'Alert acknowledged');
    assert.equal(alerts.get(id).status, 'acknowledged');
    assert.equal(alerts.get(id).escalation.nextEscalationAt, null);
    assert.equal(alerts.get(id).acknowledgments[0].message, 'On it');
  }
  assert.equal(messages.length, 2);
  assert.equal(pushes.length, 2);
  assert.deepEqual(pushes[0].slice(0, 3), [['owner', 'other'], 'owner', 'responder']);
  assert.equal(pushes[0][5].type, 'acknowledgment');
  assert.equal(pushes[0][3], 'Alert acknowledged');

  const duplicate = makeRes();
  await acknowledge({ params: { id: 'one' }, user: { userId: 'responder' }, body: {} }, duplicate);
  assert.equal(duplicate.body.message, 'Already acknowledged');
  assert.equal(pushes.length, 2);
});

test('resolve push is small and calm', async () => {
  alerts.set('done', {
    _id: 'done', userId: 'owner', title: 'Kiddo: 68, low',
    status: 'active', save: async () => {},
  });
  const res = makeRes();
  await resolve({ params: { id: 'done' }, user: { userId: 'owner' }, body: {} }, res);
  assert.equal(res.body.message, 'Alert resolved');
  assert.equal(filteredPushes.length, 1);
  assert.deepEqual(filteredPushes[0].slice(0, 3), [['other'], 'Alert resolved', 'Kiddo: 68, low']);
});
