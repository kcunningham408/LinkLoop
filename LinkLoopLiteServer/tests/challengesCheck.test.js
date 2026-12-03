'use strict';
/**
 * Authorization tests for POST /api/challenges/:id/check (audit item
 * P1-1, fixed in Tier 1): only the challenge owner or an active Care
 * Circle member of the owner may check/mutate a challenge. The real
 * Express router is loaded with fake models in require.cache, and the
 * route handler is invoked directly with stub req/res — no HTTP, no DB.
 */
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, FakeQuery, makeRes, routeHandler } = require('./support/fakes');

const state = { challenge: null, circleMembership: null, circleQueries: [], readingCount: 0 };

stubModule('middleware/auth.js', (req, res, next) => next());
stubModule('models/Challenge.js', { findById: () => new FakeQuery(() => state.challenge) });
stubModule('models/CareCircle.js', {
  findOne: (query) => { state.circleQueries.push(query); return new FakeQuery(() => state.circleMembership); },
});
stubModule('models/GlucoseReading.js', {
  find: () => new FakeQuery(() => []),
  countDocuments: async () => state.readingCount,
});
stubModule('models/MoodEntry.js', { countDocuments: async () => 0 });
stubModule('models/User.js', {
  findById: () => new FakeQuery(() => ({ settings: { lowThreshold: 70, highThreshold: 180 } })),
});

const router = require('../routes/challenges');
const checkHandler = routeHandler(router, 'post', '/:id/check');

function makeChallenge() {
  const now = Date.now();
  return {
    _id: 'challenge-1',
    ownerId: 'owner-1',
    status: 'active',
    type: 'logging',
    target: { value: 2, unit: 'readings' },
    durationDays: 7,
    startDate: new Date(now - 24 * 60 * 60 * 1000),
    endDate: new Date(now + 24 * 60 * 60 * 1000),
    progress: {},
    cheers: [],
    saveCalls: 0,
    async save() { this.saveCalls += 1; return this; },
  };
}

async function runCheck(userId) {
  const req = { params: { id: 'challenge-1' }, user: { userId }, body: {} };
  const res = makeRes();
  await checkHandler(req, res);
  return res;
}

beforeEach(() => {
  state.challenge = makeChallenge();
  state.circleMembership = null;
  state.circleQueries = [];
  state.readingCount = 0;
});

describe('POST /challenges/:id/check authorization', () => {
  test('a stranger (not owner, not in the circle) is rejected with 403 and nothing is mutated', async () => {
    const res = await runCheck('stranger-9');
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /Care Circle/);
    assert.equal(state.challenge.saveCalls, 0);
    // The membership lookup must be scoped to the owner + active status
    assert.equal(state.circleQueries.length, 1);
    assert.equal(state.circleQueries[0].ownerId, 'owner-1');
    assert.equal(state.circleQueries[0].memberId, 'stranger-9');
    assert.equal(state.circleQueries[0].status, 'active');
  });
  test('the owner is allowed and progress is recomputed', async () => {
    state.readingCount = 3;
    const res = await runCheck('owner-1');
    assert.equal(res.statusCode, 200);
    assert.equal(state.challenge.progress.current, 3);
    assert.equal(state.challenge.status, 'completed'); // 3 >= target of 2 readings
    assert.equal(state.circleQueries.length, 0); // owner path needs no circle lookup
  });
  test('an active circle member is allowed', async () => {
    state.circleMembership = { ownerId: 'owner-1', memberId: 'member-2', status: 'active' };
    const res = await runCheck('member-2');
    assert.equal(res.statusCode, 200);
    assert.ok(state.challenge.progress.lastChecked instanceof Date);
  });
  test('a missing or inactive challenge is a 404 before any authorization work', async () => {
    state.challenge = null;
    const res = await runCheck('owner-1');
    assert.equal(res.statusCode, 404);
  });
});
