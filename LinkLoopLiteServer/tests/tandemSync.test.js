'use strict';
/**
 * Server-side Tandem sync (jobs/tandemSync.js + services/tandem/*).
 * A fake Tandem answers login / authorize / token / pumper / pump-logs so
 * the whole flow runs without the network. No database: models are
 * stubbed per the suite's convention.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stubModule, stubPackage } = require('./support/fakes');

process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

// ── Parser parity: the server copy must match the app's source of truth ──
test('server tandemEvents parser is the app parser', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', '..', 'LinkLoopLiteApp', 'services', 'pump', 'tandemEvents.js'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, '..', 'services', 'tandem', 'tandemEvents.js'), 'utf8');
  const normalize = (s) => s
    .replace(/^\/\*\*\n \* SERVER COPY[\s\S]*?\*\/\n/, '')
    .replace(/^export (function|const) /gm, '$1 ')
    .replace(/\nmodule\.exports = \{[^}]*\};\n$/, '\n')
    .trim();
  assert.equal(normalize(server), normalize(app));
});

// ── Fake Tandem ───────────────────────────────────────────────────────
function jwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
}

function makeTandem({ password = 'good', events = null, expSeconds = 3600 } = {}) {
  const calls = [];
  const logins = { count: 0 };
  let tokenCounter = 0;
  const validTokens = new Set();
  const defaultEvents = [
    { eventCode: 279, sequenceNumber: 1, estimatedDateTime: '2026-12-08T10:00:00Z', eventProperties: { commandedRate: 850 } },
    { eventCode: 81, sequenceNumber: 2, estimatedDateTime: '2026-12-08T10:05:00Z', eventProperties: { abc: 62, iob: 1.8, lastBasalRate: 0.85 } },
    { eventCode: 20, sequenceNumber: 3, estimatedDateTime: '2026-12-08T10:10:00Z', eventProperties: { insulinDelivered: 4.5, iob: 2.1 } },
  ];
  const json = (status, body, headers = {}) => ({
    status, ok: status >= 200 && status < 300, url: '',
    headers: { get: (k) => headers[k.toLowerCase()] || null, getSetCookie: () => headers['set-cookie'] ? [headers['set-cookie']] : [] },
    json: async () => body,
  });
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers || {} });
    const u = String(url);
    if (u === 'https://sso.tandemdiabetes.com/') return json(200, {}, { 'set-cookie': 'sso=1; Path=/' });
    if (u.endsWith('/accounts/api/login')) {
      logins.count += 1;
      const body = JSON.parse(options.body);
      assert.equal(options.headers.Cookie, 'sso=1');
      if (body.password !== password) return json(401, {});
      return json(200, { status: 'SUCCESS' }, { 'set-cookie': 'auth=abc; Path=/' });
    }
    if (u.includes('/connect/authorize')) {
      assert.match(u, /code_challenge_method=S256/);
      return { ...json(302, {}), url: 'https://sso.tandemdiabetes.com/auth/callback?code=CODE1' };
    }
    if (u.endsWith('/connect/token')) {
      assert.match(options.body, /code=CODE1/);
      tokenCounter += 1;
      const token = jwt({ exp: Math.floor(Date.now() / 1000) + expSeconds, n: tokenCounter });
      validTokens.add(token);
      return json(200, { access_token: token, id_token: jwt({ pumperId: 'P1' }) });
    }
    const bearer = (options.headers.Authorization || '').replace('Bearer ', '');
    if (!validTokens.has(bearer)) return json(401, {});
    if (u.includes('/bff/pumper/P1')) return json(200, { pumps: [{ assignmentId: 'A1', name: 'Mobi' }] });
    if (u.includes('/bff/pump-logs/A1')) return json(200, { events: events || defaultEvents });
    return json(404, {});
  };
  return { fetch, calls, logins, validTokens, revokeAll: () => validTokens.clear() };
}

// ── Stubs ─────────────────────────────────────────────────────────────
const userUpdates = [];
const users = new Map();
const statuses = [];
stubPackage('node-cron', { schedule: () => {} });
stubModule('models/User.js', {
  updateOne: async (filter, update) => { userUpdates.push({ id: String(filter._id), set: update.$set }); return { modifiedCount: 1 }; },
  findById: (id) => ({ select: async () => users.get(String(id)) || null }),
  find: () => ({ select: async () => [...users.values()] }),
});
stubModule('models/PumpStatus.js', {
  findOne: async () => null,
  findOneAndUpdate: async (filter, update) => { statuses.push(update.$set); return { ...update.$set, updatedAt: new Date() }; },
  updateOne: async () => ({ modifiedCount: 0 }),
});
stubModule('models/CareCircle.js', { find: () => ({ select: () => ({ lean: async () => [] }) }) });
stubModule('jobs/pushNotifications.js', { sendPushToUsersFiltered: async () => {} });

const tandemClient = require('../services/tandem/tandemClient');
const { encryptCredential } = require('../services/credentialVault');
const job = require('../jobs/tandemSync');

function user(id, overrides = {}) {
  return {
    _id: id,
    tandem: {
      connected: true,
      email: 'kc@example.com',
      passwordEncrypted: encryptCredential('good'),
      pumpModelKey: 'tandem-mobi',
      failureCount: 0,
      ...overrides,
    },
  };
}

beforeEach(() => {
  userUpdates.length = 0;
  statuses.length = 0;
  users.clear();
  job._sessions.clear();
});

test('signs in, pulls events, writes PumpStatus with parsed fields', async () => {
  const fake = makeTandem();
  tandemClient.setFetch(fake.fetch);
  const result = await job.syncUser(user('u1'));
  assert.deepEqual(result, { ok: true, code: 'synced' });
  assert.equal(fake.logins.count, 1);
  assert.equal(statuses.length, 1);
  const s = statuses[0];
  assert.equal(s.source, 'tandem');
  assert.equal(s.pumpModel, 'Tandem Mobi');
  assert.equal(s.batteryPercent, 62);
  assert.equal(s.iobUnits, 2.1);
  assert.equal(s.basalRate, 0.85);
  assert.equal(s.publishedBy, null);
  const last = userUpdates.at(-1).set;
  assert.equal(last['tandem.lastError'], null);
  assert.equal(last['tandem.failureCount'], 0);
  assert.ok(last['tandem.lastSync'] instanceof Date);
});

test('reuses the session across ticks and renews once after a 401', async () => {
  const fake = makeTandem();
  tandemClient.setFetch(fake.fetch);
  const u = user('u2');
  await job.syncUser(u);
  await job.syncUser(u);
  assert.equal(fake.logins.count, 1, 'second tick reused the cached session');

  fake.revokeAll();
  const result = await job.syncUser(u);
  assert.deepEqual(result, { ok: true, code: 'synced' });
  assert.equal(fake.logins.count, 2, 'renewed exactly once after the 401');
  assert.equal(statuses.length, 3);
});

test('a rejected password disconnects, erases the stored password, and records the reason', async () => {
  const fake = makeTandem({ password: 'changed' });
  tandemClient.setFetch(fake.fetch);
  const result = await job.syncUser(user('u3'));
  assert.deepEqual(result, { ok: false, code: 'invalid_credentials' });
  const set = userUpdates.at(-1).set;
  assert.equal(set['tandem.connected'], false);
  assert.equal(set['tandem.passwordEncrypted'], null);
  assert.equal(set['tandem.lastError'], 'invalid_credentials');
  assert.equal(statuses.length, 0);
});

test('network failures back off exponentially and keep the credentials', async () => {
  tandemClient.setFetch(async () => { throw new Error('ECONNRESET'); });
  const result = await job.syncUser(user('u4', { failureCount: 2 }));
  assert.deepEqual(result, { ok: false, code: 'network' });
  const set = userUpdates.at(-1).set;
  assert.equal(set['tandem.lastError'], 'network');
  assert.equal(set['tandem.failureCount'], 3);
  assert.equal(set['tandem.passwordEncrypted'], undefined);
  assert.ok(set['tandem.nextRetryAt'] instanceof Date);
  assert.equal(job.backoffMinutes(1), 2);
  assert.equal(job.backoffMinutes(3), 8);
  assert.equal(job.backoffMinutes(9), 60);
});

test('an account with no pump data is reported without touching the password', async () => {
  const fake = makeTandem({ events: [] });
  tandemClient.setFetch(fake.fetch);
  const result = await job.syncUser(user('u5'));
  assert.deepEqual(result, { ok: false, code: 'no_pump_data' });
  assert.equal(userUpdates.at(-1).set['tandem.passwordEncrypted'], undefined);
});

test('a tick syncs every connected user once and skips none', async () => {
  const fake = makeTandem();
  tandemClient.setFetch(fake.fetch);
  users.set('a', user('a'));
  users.set('b', user('b'));
  const summary = await job.runTick();
  assert.deepEqual(summary, { users: 2, synced: 2 });
  assert.equal(statuses.length, 2);
});
