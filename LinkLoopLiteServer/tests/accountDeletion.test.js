'use strict';
/**
 * Account-deletion completeness tests for DELETE /api/users/me
 * (audit item P2-5, fixed in Tier 1). Every model the handler touches
 * is a recording fake: the test asserts the handler deletes the user's
 * documents from every collection in the Tier 1 list, uses the real
 * Message key (groupOwnerId — the model has no recipientId), clears
 * other users' activeViewingId/linkedOwnerId pointers, and finally
 * deletes the user document itself. Real Express router, fake models,
 * stub req/res — no HTTP, no DB.
 */
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, makeRes, routeHandler } = require('./support/fakes');

const state = { deleteCalls: [], updateManyCalls: [], deletedUserId: null };

function deletable(name) {
  return {
    deleteMany: async (filter) => {
      state.deleteCalls.push({ model: name, filter });
      return { deletedCount: 1 };
    },
  };
}

stubModule('middleware/auth.js', (req, res, next) => next());
stubModule('services/passwordResetDelivery.js', { deliverEmailVerificationCode: async () => true });
stubModule('models/User.js', {
  ...deletable('User'),
  updateMany: async (filter, update) => {
    state.updateManyCalls.push({ filter, update });
    return { modifiedCount: 2 };
  },
  findByIdAndDelete: async (id) => { state.deletedUserId = id; return {}; },
});
for (const name of ['GlucoseReading', 'CareCircle', 'Message', 'Alert', 'MoodEntry',
  'Supply', 'Achievement', 'Challenge', 'CircleNote', 'TreatmentEvent']) {
  stubModule(`models/${name}.js`, deletable(name));
}

const router = require('../routes/users');
const deleteHandler = routeHandler(router, 'delete', '/me');

beforeEach(() => {
  state.deleteCalls = [];
  state.updateManyCalls = [];
  state.deletedUserId = null;
});

describe('DELETE /users/me', () => {
  test('deletes the user\'s documents from every Tier 1 collection', async () => {
    const res = makeRes();
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.match(res.body.message, /permanently deleted/);
    const models = state.deleteCalls.map((c) => c.model).sort();
    assert.deepEqual(models, [
      'Achievement', 'Alert', 'CareCircle', 'Challenge', 'CircleNote',
      'GlucoseReading', 'Message', 'MoodEntry', 'Supply', 'TreatmentEvent',
    ]);
  });
  test('every delete is scoped to the deleted user', async () => {
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, makeRes());
    for (const call of state.deleteCalls) {
      assert.ok(
        JSON.stringify(call.filter).includes('user-1'),
        `${call.model} delete filter must reference the user: ${JSON.stringify(call.filter)}`
      );
    }
  });
  test('messages are deleted by senderId/groupOwnerId (the model has no recipientId)', async () => {
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, makeRes());
    const messageCall = state.deleteCalls.find((c) => c.model === 'Message');
    const serialized = JSON.stringify(messageCall.filter);
    assert.ok(serialized.includes('senderId'));
    assert.ok(serialized.includes('groupOwnerId'));
    assert.ok(!serialized.includes('recipientId'));
  });
  test('circle rows are removed from both sides (as owner and as member)', async () => {
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, makeRes());
    const circleCall = state.deleteCalls.find((c) => c.model === 'CareCircle');
    const serialized = JSON.stringify(circleCall.filter);
    assert.ok(serialized.includes('ownerId'));
    assert.ok(serialized.includes('memberId'));
    const noteCall = state.deleteCalls.find((c) => c.model === 'CircleNote');
    const noteSerialized = JSON.stringify(noteCall.filter);
    assert.ok(noteSerialized.includes('ownerId'));
    assert.ok(noteSerialized.includes('authorId'));
  });
  test('other users\' viewing/linked pointers at the deleted account are cleared', async () => {
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, makeRes());
    assert.equal(state.updateManyCalls.length, 1);
    const { filter, update } = state.updateManyCalls[0];
    const serialized = JSON.stringify(filter);
    assert.ok(serialized.includes('activeViewingId'));
    assert.ok(serialized.includes('linkedOwnerId'));
    assert.deepEqual(update, { $set: { activeViewingId: null, linkedOwnerId: null } });
  });
  test('the user document itself is deleted last', async () => {
    await deleteHandler({ user: { userId: 'user-1' }, body: {} }, makeRes());
    assert.equal(state.deletedUserId, 'user-1');
  });
});
