'use strict';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, stubPackage } = require('./support/fakes');

const windows = new Map();
const users = new Map();
const delivered = [];
let now = 1_800_000_000_000;
let failStore = false;
let failPush = false;
let failToken = null;
const originalNow = Date.now;
Date.now = () => now;
after(() => { Date.now = originalNow; });

class FakeExpo {
  static isExpoPushToken(token) { return typeof token === 'string' && token.startsWith('push-'); }
  chunkPushNotifications(messages) { return [messages]; }
  async sendPushNotificationsAsync(messages) {
    if (failPush) throw new Error('push unavailable');
    return messages.map(message => {
      if (message.to === failToken) return { status: 'error', message: 'push rejected' };
      delivered.push(message);
      return { status: 'ok' };
    });
  }
}

stubPackage('expo-server-sdk', { Expo: FakeExpo });
stubModule('models/User.js', {
  find: query => ({
    select: async () => query._id.$in
      .map(id => users.get(id))
      .filter(user => user && user.pushToken &&
        (!query['pushPreferences.acknowledgments'] || user.enabled !== false)),
  }),
});
stubModule('models/AcknowledgmentPushWindow.js', {
  updateOne: async (filter, update) => {
    if (failStore) throw new Error('database unavailable');
    const current = windows.get(filter._id);
    if (current && current.expiresAt > filter.expiresAt.$lte) {
      const error = new Error('duplicate key');
      error.code = 11000;
      throw error;
    }
    windows.set(filter._id, update.$set);
  },
  deleteOne: async filter => {
    if (windows.get(filter._id)?.claimId === filter.claimId) windows.delete(filter._id);
  },
});

const { sendAcknowledgmentPush, sendPushToUsersFiltered } = require('../jobs/pushNotifications');
const send = (recipients, owner = 'owner', actor = 'actor') =>
  sendAcknowledgmentPush(recipients, owner, actor, 'Acknowledged', 'Handled', { type: 'acknowledgment' });

beforeEach(() => {
  windows.clear();
  users.clear();
  delivered.length = 0;
  now = 1_800_000_000_000;
  failStore = false;
  failPush = false;
  failToken = null;
  users.set('a', { _id: 'a', pushToken: 'push-a' });
  users.set('b', { _id: 'b', pushToken: 'push-b' });
});

test('only the first acknowledgment reaches each recipient within 15 minutes', async () => {
  await send(['a']);
  now += 14 * 60_000 + 59_999;
  await send(['a', 'b']);
  assert.deepEqual(delivered.map(message => message.to), ['push-a', 'push-b']);
  now += 1;
  await send(['a', 'b']);
  assert.deepEqual(delivered.map(message => message.to), ['push-a', 'push-b', 'push-a']);
});

test('different people and Circles have independent windows', async () => {
  await send(['a']);
  await send(['a'], 'owner', 'other-person');
  await send(['a'], 'other-circle', 'actor');
  assert.equal(delivered.length, 3);
});

test('concurrent acknowledgments claim the window only once', async () => {
  await Promise.all([send(['a']), send(['a']), send(['a'])]);
  assert.equal(delivered.length, 1);
});

test('disabled and invalid recipients do not consume their windows', async () => {
  users.get('a').enabled = false;
  users.get('b').pushToken = 'invalid';
  await send(['a', 'b']);
  assert.equal(windows.size, 0);
  users.get('a').enabled = true;
  users.get('b').pushToken = 'push-b';
  await send(['a', 'b']);
  assert.equal(delivered.length, 2);
});

test('a failed push releases the window so a later acknowledgment can notify', async () => {
  failPush = true;
  await send(['a']);
  assert.equal(windows.size, 0);
  failPush = false;
  await send(['a']);
  assert.equal(delivered.length, 1);
});

test('a rejected recipient can retry without re-notifying successful recipients', async () => {
  failToken = 'push-b';
  await send(['a', 'b']);
  failToken = null;
  await send(['a', 'b']);
  assert.deepEqual(delivered.map(message => message.to), ['push-a', 'push-b']);
});

test('throttle storage failure does not suppress the acknowledgment notification', async () => {
  failStore = true;
  await send(['a']);
  assert.equal(delivered.length, 1);
});

test('glucose alert notifications are not subject to the acknowledgment window', async () => {
  await send(['a']);
  await sendPushToUsersFiltered(['a'], 'Glucose alert', 'Check glucose', {}, 'glucoseAlerts');
  await sendPushToUsersFiltered(['a'], 'Glucose alert', 'Check glucose', {}, 'glucoseAlerts');
  assert.equal(delivered.length, 3);
});
