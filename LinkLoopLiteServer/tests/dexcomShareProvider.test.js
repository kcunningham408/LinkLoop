'use strict';
/**
 * Tests for jobs/dexcomShareProvider.js (audit items P1-2 / A12).
 * axios and the credential vault are stubbed in require.cache before the
 * module loads — no network, no real credentials. Locks in the
 * 2026-12-10 incident fix: a transient Dexcom failure (500/504/timeout)
 * during re-auth must NEVER disconnect a user (that stranded every Share
 * user, because the cron only selected connected users); only an explicit
 * invalid-credential code requires a manual reconnect; users the server
 * auto-disconnected recover automatically once their backoff expires,
 * while intentional disconnects are never retried. An empty result (e.g.
 * sensor warmup) returns { synced: 0 } and leaves the connection alone.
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

const {
  syncUserViaShare, parseShareRecords, isShareAutoDisconnectedRecoverable,
  shouldAttemptShareSync, SHARE_AUTO_DISCONNECTED_QUERY,
} = require('../jobs/dexcomShareProvider');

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

const httpError = (status, data) => {
  const err = new Error(`Request failed with status code ${status}`);
  err.response = { status, data };
  return err;
};

describe('syncUserViaShare — transient re-auth failure (2026-12-10 incident)', () => {
  for (const status of [500, 504]) {
    test(`Dexcom ${status} on re-auth keeps the user connected, with capped backoff`, async () => {
      state.axiosHandler = async (url) => {
        if (url.includes('ReadPublisherLatestGlucoseValues')) throw sessionExpired();
        if (url.includes('AuthenticatePublisherAccount')) throw httpError(status, 'Internal Server Error');
        throw new Error(`unexpected URL: ${url}`);
      };
      const user = makeShareUser();
      await assert.rejects(() => syncUserViaShare(user, FakeGlucoseReading));
      assert.equal(user.dexcomShare.connected, true, 'a transient failure must not disconnect');
      assert.notEqual(user.dexcomShare.shareReconnectRequired, true);
      assert.equal(user.dexcomShare.sessionId, null);
      assert.equal(user.dexcomShare.shareFailureCount, 1);
      assert.ok(user.dexcomShare.shareNextRetryAt > new Date(), 'backoff must be recorded');
      assert.ok(user.dexcomShare.shareNextRetryAt <= new Date(Date.now() + 60 * 60 * 1000), 'backoff is capped');
      assert.ok(user.saveCalls >= 1);
    });
  }

  test('a network timeout on the fetch keeps the user connected and backs off', async () => {
    state.axiosHandler = async () => { const e = new Error('timeout of 15000ms exceeded'); e.code = 'ECONNABORTED'; throw e; };
    const user = makeShareUser();
    await assert.rejects(() => syncUserViaShare(user, FakeGlucoseReading), /timeout/);
    assert.equal(user.dexcomShare.connected, true);
    assert.equal(user.dexcomShare.shareFailureCount, 1);
    assert.ok(user.dexcomShare.shareNextRetryAt > new Date());
  });

  test('an explicit invalid-credential code disconnects and requires manual reconnect', async () => {
    state.axiosHandler = async (url) => {
      if (url.includes('ReadPublisherLatestGlucoseValues')) throw sessionExpired();
      if (url.includes('AuthenticatePublisherAccount')) {
        throw httpError(500, { Code: 'SSO_AuthenticateAccountNotFound' });
      }
      throw new Error(`unexpected URL: ${url}`);
    };
    const user = makeShareUser();
    await assert.rejects(() => syncUserViaShare(user, FakeGlucoseReading));
    assert.equal(user.dexcomShare.connected, false);
    assert.equal(user.dexcomShare.shareReconnectRequired, true);
    assert.equal(isShareAutoDisconnectedRecoverable(user), false, 'recovery must not retry rejected credentials');
    assert.equal(shouldAttemptShareSync(user), false);
  });
});

describe('syncUserViaShare — automatic recovery of auto-disconnected users', () => {
  const stranded = (extra = {}) => makeShareUser({
    connected: false, accountId: null, sessionId: null,
    shareFailureCount: 1, shareNextRetryAt: new Date(Date.now() - 1000), ...extra,
  });

  test('a due auto-disconnected user re-auths once, syncs, and is connected again', async () => {
    let logins = 0;
    state.axiosHandler = async (url) => {
      if (url.includes('AuthenticatePublisherAccount')) { logins += 1; return { data: '"account-1234567890"' }; }
      if (url.includes('LoginPublisherAccountById')) return { data: '"session-1234567890"' };
      if (url.includes('ReadPublisherLatestGlucoseValues')) {
        return { data: [{ Value: 120, WT: '/Date(1700000000000-0800)/', Trend: 'Flat' }] };
      }
      throw new Error(`unexpected URL: ${url}`);
    };
    const user = stranded();
    assert.equal(isShareAutoDisconnectedRecoverable(user), true);
    const result = await syncUserViaShare(user, FakeGlucoseReading);
    assert.equal(result.synced, 1);
    assert.equal(logins, 1, 'one cautious attempt, no loops');
    assert.equal(user.dexcomShare.connected, true);
    assert.equal(user.dexcomShare.shareFailureCount, 0);
    assert.equal(user.dexcomShare.shareNextRetryAt, null);
    assert.equal(user.dexcomShare.shareReconnectRequired, false);
  });

  test('recovery respects a running backoff — no Dexcom call at all', async () => {
    state.axiosHandler = async () => { throw new Error('must not be called'); };
    const user = stranded({ shareNextRetryAt: new Date(Date.now() + 30 * 60 * 1000) });
    assert.deepEqual(await syncUserViaShare(user, FakeGlucoseReading), { synced: 0, skipped: 'share-backoff' });
    assert.equal(user.dexcomShare.connected, false);
  });

  test('a transient failure during recovery stays recoverable for the next due attempt', async () => {
    state.axiosHandler = async () => { throw httpError(504, 'gateway timeout'); };
    const user = stranded();
    await assert.rejects(() => syncUserViaShare(user, FakeGlucoseReading));
    assert.equal(user.dexcomShare.connected, false);
    assert.equal(isShareAutoDisconnectedRecoverable(user), true);
    assert.equal(user.dexcomShare.shareFailureCount, 2);
  });

  test('intentional disconnects and never-failed users are never retried', async () => {
    state.axiosHandler = async () => { throw new Error('must not be called'); };
    // share-disconnect clears the credentials — even leftover failure
    // state must not make the user recoverable.
    const intentional = stranded({ username: null, passwordEncrypted: null });
    assert.equal(isShareAutoDisconnectedRecoverable(intentional), false);
    assert.equal(await syncUserViaShare(intentional, FakeGlucoseReading), null);
    const noFailureState = makeShareUser({ connected: false, shareFailureCount: 0, shareNextRetryAt: null });
    assert.equal(isShareAutoDisconnectedRecoverable(noFailureState), false);
    assert.equal(await syncUserViaShare(noFailureState, FakeGlucoseReading), null);
    const rejected = stranded({ shareReconnectRequired: true });
    assert.equal(await syncUserViaShare(rejected, FakeGlucoseReading), null);
  });

  test('the cron recovery query requires stored credentials and failure state', () => {
    assert.deepEqual(SHARE_AUTO_DISCONNECTED_QUERY['dexcomShare.username'], { $nin: [null, ''] });
    assert.deepEqual(SHARE_AUTO_DISCONNECTED_QUERY['dexcomShare.passwordEncrypted'], { $nin: [null, ''] });
    assert.deepEqual(SHARE_AUTO_DISCONNECTED_QUERY['dexcomShare.shareReconnectRequired'], { $ne: true });
    assert.equal(SHARE_AUTO_DISCONNECTED_QUERY.$or.length, 2);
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
