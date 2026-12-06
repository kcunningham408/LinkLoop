'use strict';
/**
 * Watch token renewal and watch pump reads.
 *   - watch tokens now last 7 days and renew via POST /api/watch/refresh
 *     on a rolling basis with no absolute age cap (authAt is kept for the
 *     record; revocation is via authTokenVersion only);
 *   - the refresh endpoint accepts an expired watch token whose signature
 *     and tokenVersion still verify (refreshAuth);
 *   - a watch token may GET /pump/status for its bound patient only.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { stubModule, makeRes, routeHandler } = require('./support/fakes');

process.env.JWT_SECRET = 'test-secret';

const pass = (req, res, next) => next();
let userDoc = { _id: 'warrior', authTokenVersion: 3 };
let userLookupError = null;
let resolved = { targetUserId: 'warrior' };
let pumpDoc = null;
const resolveCalls = [];

stubModule('middleware/auth.js', pass);
stubModule('models/User.js', {
  findById: () => ({ select: async () => {
    if (userLookupError) throw userLookupError;
    return userDoc;
  } }),
});
stubModule('middleware/viewingContext.js', {
  resolveViewingContext: async (userId, viewAs) => {
    resolveCalls.push([userId, viewAs]);
    return resolved;
  },
});
stubModule('models/PumpStatus.js', { findOne: async () => pumpDoc });
stubModule('models/CareCircle.js', {});
stubModule('jobs/pushNotifications.js', {});

const watchRouter = require('../routes/watch');
const pumpRouter = require('../routes/pump');
const refresh = routeHandler(watchRouter, 'post', '/refresh');
const getPump = routeHandler(pumpRouter, 'get', '/status');

function watchReq(overrides = {}) {
  return {
    tokenScope: 'watch',
    watchPatientId: 'warrior',
    user: { userId: 'warrior', tokenVersion: 3, authAt: Math.floor(Date.now() / 1000) - 3600 },
    ...overrides,
  };
}

describe('watchScopeGuard allow list', () => {
  const guard = watchRouter.watchScopeGuard;
  const run = (method, path) => {
    const token = jwt.sign({ userId: 'u', scope: 'watch', purpose: 'watch' }, process.env.JWT_SECRET);
    const req = { method, path, header: () => `Bearer ${token}` };
    const res = makeRes();
    let passed = false;
    guard(req, res, () => { passed = true; });
    return passed;
  };

  test('allows pump status reads and token refresh, still blocks pump writes', () => {
    assert.equal(run('GET', '/pump/status'), true);
    assert.equal(run('POST', '/watch/refresh'), true);
    assert.equal(run('PUT', '/pump/status'), false);
    assert.equal(run('POST', '/watch/exchange-token'), false);
  });
});

describe('POST /watch/refresh', () => {
  test('issues a 7-day watch token that keeps authAt and the patient binding', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
    const req = watchReq();
    const res = makeRes();
    await refresh(req, res);
    assert.equal(res.statusCode, 200);
    const claims = jwt.verify(res.body.watchToken, process.env.JWT_SECRET);
    assert.equal(claims.scope, 'watch');
    assert.equal(claims.patientId, 'warrior');
    assert.equal(claims.tokenVersion, 3);
    assert.equal(claims.authAt, req.user.authAt);
    assert.equal(claims.exp - claims.iat, 7 * 24 * 3600);
  });

  test('refuses full account tokens', async () => {
    const res = makeRes();
    await refresh({ tokenScope: 'full', watchPatientId: null, user: { userId: 'warrior' } }, res);
    assert.equal(res.statusCode, 403);
  });

  test('keeps renewing past 30 days after the last phone exchange (rolling renewal)', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
    const res = makeRes();
    await refresh(
      watchReq({ user: { userId: 'warrior', tokenVersion: 3, authAt: Math.floor(Date.now() / 1000) - 90 * 24 * 3600 } }),
      res
    );
    assert.equal(res.statusCode, 200);
    const claims = jwt.verify(res.body.watchToken, process.env.JWT_SECRET);
    assert.equal(claims.scope, 'watch');
    assert.equal(claims.tokenVersion, 3);
  });

  test('a member watch is refused once the circle membership is gone', async () => {
    userDoc = { _id: 'member', authTokenVersion: 0 };
    resolved = { targetUserId: 'member' };
    const res = makeRes();
    await refresh(watchReq({ watchPatientId: 'warrior', user: { userId: 'member', tokenVersion: 0, authAt: Math.floor(Date.now() / 1000) } }), res);
    assert.equal(res.statusCode, 403);
    resolved = { targetUserId: 'warrior' };
  });

  test('does not renew a token revoked after refresh authentication', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 4 };
    const res = makeRes();
    await refresh(watchReq(), res);
    assert.equal(res.statusCode, 401);
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
  });
});

describe('refreshAuth (POST /watch/refresh gate)', () => {
  const refreshAuth = watchRouter.refreshAuth;
  const runAuth = async (token) => {
    const req = { header: () => (token ? `Bearer ${token}` : undefined) };
    const res = makeRes();
    let passed = false;
    await refreshAuth(req, res, () => { passed = true; });
    return { req, res, passed };
  };
  const watchClaims = (overrides = {}) => ({
    userId: 'warrior', sub: 'warrior', scope: 'watch', purpose: 'watch',
    patientId: 'warrior', tokenVersion: 3, authAt: Math.floor(Date.now() / 1000) - 40 * 24 * 3600,
    ...overrides,
  });

  test('accepts an expired watch token whose version still matches', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
    const expired = jwt.sign(watchClaims(), process.env.JWT_SECRET, { expiresIn: '-1h' });
    const { req, res, passed } = await runAuth(expired);
    assert.equal(passed, true);
    assert.equal(res.statusCode, 200);
    assert.equal(req.tokenScope, 'watch');
    assert.equal(req.watchPatientId, 'warrior');
  });

  test('rejects an expired watch token after a version bump (password reset / sign-out-everywhere)', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 4 };
    const expired = jwt.sign(watchClaims(), process.env.JWT_SECRET, { expiresIn: '-1h' });
    const { res, passed } = await runAuth(expired);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
  });

  test('rejects a full account token and a bad signature', async () => {
    userDoc = { _id: 'warrior', authTokenVersion: 3 };
    const full = jwt.sign({ userId: 'warrior', tokenVersion: 3 }, process.env.JWT_SECRET);
    assert.equal((await runAuth(full)).res.statusCode, 401);
    const forged = jwt.sign(watchClaims(), 'a-different-secret');
    assert.equal((await runAuth(forged)).res.statusCode, 401);
    assert.equal((await runAuth(null)).res.statusCode, 401);
  });

  test('reports a temporary user lookup failure without rejecting the token', async () => {
    userLookupError = new Error('database unavailable');
    try {
      const token = jwt.sign(watchClaims(), process.env.JWT_SECRET, { expiresIn: '-1h' });
      const { res, passed } = await runAuth(token);
      assert.equal(passed, false);
      assert.equal(res.statusCode, 503);
    } finally {
      userLookupError = null;
    }
  });
});

describe('GET /pump/status with a watch token', () => {
  test('reads the bound patient, ignoring any viewAs query', async () => {
    resolveCalls.length = 0;
    pumpDoc = { pumpModel: 'Tandem Mobi', batteryPercent: 80, basalRate: 0.85, iobUnits: 1.2, lastUploadAt: new Date() };
    const res = makeRes();
    await getPump(watchReq({ query: { viewAs: 'someone-else' } }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(resolveCalls[0], ['warrior', 'warrior']);
    assert.equal(res.body.status.batteryPercent, 80);
  });

  test('is refused when the token is not bound to the resolved patient', async () => {
    resolved = { targetUserId: 'someone-else' };
    const res = makeRes();
    await getPump(watchReq({ query: {} }), res);
    assert.equal(res.statusCode, 403);
    resolved = { targetUserId: 'warrior' };
  });
});
