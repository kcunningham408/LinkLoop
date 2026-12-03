'use strict';
/**
 * Tests for jobs/dexcomShareProvider.js (audit items P1-2 / A12).
 * axios and the credential vault are stubbed in require.cache before the
 * module loads — no network, no real credentials. Locks in the Tier 1
 * behavior: a failed re-auth with stored Share credentials marks the
 * connection disconnected (connected = false) and clears the session,
 * while an empty result (e.g. sensor warmup) returns { synced: 0 } and
 * leaves the connection alone.
 */
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, stubPackage, FakeQuery } = require('./support/fakes');

const state = { axiosHandler: null, inserted: [], existing: [] };

stubPackage('axios', {
  post: async (url, body) => {
    if (!state.axiosHandler) throw new Error('axios called without a handler');
    return state.axiosHandler(url, body);
  },
});
stubModule('services/credentialVault.js', {
  encryptCredential: () => 'v1:stubbed',
  decryptCredential: () => 'stub-password',
  isCurrentCredential: () => true,
});

const { syncUserViaShare, parseShareRecords } = require('../jobs/dexcomShareProvider');

const FakeGlucoseReading = {
  find: () => new FakeQuery(() => state.existing),
  insertMany: async (docs) => { state.inserted.push(...docs); return docs; },
};

function makeShareUser(dexcomShare = {}) {
  return {
    _id: 'user-1',
    dexcomShare: {
      connected: true,
      username: 'parent-user',
      passwordEncrypted: 'v1:stubbed',
      region: 'us',
      accountId: 'account-1234567890',
      sessionId: 'session-1234567890',
      lastSync: null,
      ...dexcomShare,
    },
    saveCalls: 0,
    async save() { this.saveCalls += 1; return this; },
  };
}

const sessionExpired = () => {
  const err = new Error('session expired');
  err.response = { status: 401, data: { Code: 'SessionNotValid' } };
  return err;
};

beforeEach(() => { state.axiosHandler = null; state.inserted = []; state.existing = []; });

describe('syncUserViaShare — re-auth failure (Tier 1, P1-2)', () => {
  test('failed re-auth sets connected=false, clears the session, and throws', async () => {
    state.axiosHandler = async (url) => {
      if (url.includes('ReadPublisherLatestGlucoseValues')) throw sessionExpired();
      if (url.includes('AuthenticatePublisherAccount')) throw new Error('Invalid credentials');
      throw new Error(`unexpected URL: ${url}`);
    };
    const user = makeShareUser();
    await assert.rejects(() => syncUserViaShare(user, FakeGlucoseReading), /Invalid credentials/);
    assert.equal(user.dexcomShare.connected, false);
    assert.equal(user.dexcomShare.sessionId, null);
    assert.equal(user.dexcomShare.accountId, null);
    assert.ok(user.saveCalls >= 1, 'the disconnected state must be persisted');
  });
});

describe('syncUserViaShare — empty results', () => {
  test('an empty result re-auths once, then returns { synced: 0 } still connected', async () => {
    let fetches = 0;
    state.axiosHandler = async (url) => {
      if (url.includes('ReadPublisherLatestGlucoseValues')) { fetches += 1; return { data: [] }; }
      if (url.includes('AuthenticatePublisherAccount')) return { data: '"account-1234567890"' };
      if (url.includes('LoginPublisherAccountById')) return { data: '"session-1234567890"' };
      throw new Error(`unexpected URL: ${url}`);
    };
    const user = makeShareUser();
    const result = await syncUserViaShare(user, FakeGlucoseReading);
    assert.deepEqual(result, { synced: 0 });
    assert.equal(fetches, 2); // initial fetch + one retry after re-auth
    assert.equal(user.dexcomShare.connected, true); // warmup must NOT disconnect
    assert.ok(user.dexcomShare.lastSync instanceof Date);
  });
  test('a user who is not Share-connected is skipped without any HTTP call', async () => {
    state.axiosHandler = async () => { throw new Error('must not be called'); };
    const user = makeShareUser({ connected: false });
    assert.equal(await syncUserViaShare(user, FakeGlucoseReading), null);
  });
});

describe('syncUserViaShare — happy path', () => {
  test('new readings are parsed, deduped, and inserted', async () => {
    state.axiosHandler = async (url) => {
      if (url.includes('ReadPublisherLatestGlucoseValues')) {
        return { data: [
          { Value: 120, WT: '/Date(1700000000000-0800)/', Trend: 'Flat' },
          { Value: 118, WT: '/Date(1700000300000-0800)/', Trend: 'SingleDown' },
        ] };
      }
      throw new Error(`unexpected URL: ${url}`);
    };
    state.existing = [{ timestamp: new Date(1700000000000) }]; // first reading already stored
    const user = makeShareUser();
    const result = await syncUserViaShare(user, FakeGlucoseReading);
    assert.equal(result.synced, 1);
    assert.equal(result.latestValue, 118);
    assert.equal(state.inserted.length, 1);
    assert.equal(state.inserted[0].value, 118);
    assert.equal(state.inserted[0].trend, 'falling');
  });
});

describe('parseShareRecords', () => {
  test('maps values, trends, and .NET dates; drops out-of-range and malformed records', () => {
    const readings = parseShareRecords([
      { Value: 55, WT: '/Date(1700000000000-0800)/', Trend: 'DoubleDown' },
      { Value: 19, WT: '/Date(1700000000000-0800)/', Trend: 'Flat' },   // below 20 — dropped
      { Value: 601, WT: '/Date(1700000000000-0800)/', Trend: 'Flat' },  // above 600 — dropped
      { Value: null, WT: '/Date(1700000000000-0800)/', Trend: 'Flat' }, // no value — dropped
      { Value: 100, WT: 'not-a-date', Trend: 'Flat' },                  // bad date — dropped
    ], 'user-1');
    assert.equal(readings.length, 1);
    assert.equal(readings[0].value, 55);
    assert.equal(readings[0].trend, 'falling_fast');
    assert.equal(readings[0].trendArrow, '↓↓');
    assert.equal(readings[0].timestamp.getTime(), 1700000000000);
    assert.equal(readings[0].source, 'dexcom');
  });
});
