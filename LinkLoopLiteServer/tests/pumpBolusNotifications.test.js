const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, makeRes, routeHandler } = require('./support/fakes');

const claimed = new Set();
const pushes = [];
const pass = (req, res, next) => next();
stubModule('middleware/auth.js', pass);
stubModule('middleware/viewingContext.js', {
  resolveViewingContext: async () => ({ targetUserId: 'warrior' }),
});
stubModule('routes/watch.js', { denyWatchScope: pass, requireWatchPatientSelf: pass });
stubModule('models/PumpStatus.js', {
  findOne: async () => null,
  findOneAndUpdate: async (filter, update) => update.$set,
  updateOne: async (filter) => {
    const key = filter.notifiedBolusKeys?.$ne;
    if (!key || claimed.has(key)) return { modifiedCount: 0 };
    claimed.add(key);
    return { modifiedCount: 1 };
  },
});
stubModule('models/CareCircle.js', {
  find: (filter) => {
    assert.deepEqual(filter, { ownerId: 'warrior', status: 'active', 'permissions.viewGlucose': true });
    return { select: () => ({ lean: async () => [{ memberId: 'caregiver' }] }) };
  },
});
stubModule('jobs/pushNotifications.js', {
  sendPushToUsersFiltered: async (...args) => pushes.push(args),
});

const publish = routeHandler(require('../routes/pump'), 'put', '/status');

test('recent boluses notify once across overlapping uploads and old events are ignored', async () => {
  const now = Date.now();
  const request = {
    user: { userId: 'warrior' },
    body: {
      source: 'tandem',
      lastUploadAt: new Date(now).toISOString(),
      bolusEvents: [
        { timestamp: new Date(now - 60_000).toISOString(), units: 1, eventId: '1:10' },
        { timestamp: new Date(now - 30_000).toISOString(), units: 2, eventId: '1:11' },
        { timestamp: new Date(now - 25 * 60 * 60_000).toISOString(), units: 1, eventId: '1:9' },
      ],
    },
  };
  const responses = [makeRes(), makeRes()];
  await Promise.all(responses.map(res => publish(request, res)));
  assert.deepEqual(responses.map(res => res.statusCode), [200, 200]);
  assert.equal(pushes.length, 2);
  for (const [recipients, , , data, category] of pushes) {
    assert.deepEqual(recipients, ['warrior', 'caregiver']);
    assert.deepEqual(data, { type: 'pumpBolus' });
    assert.equal(category, 'pumpBoluses');
  }
});
