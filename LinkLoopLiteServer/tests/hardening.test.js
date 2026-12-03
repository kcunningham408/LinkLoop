'use strict';
// Regression tests for 2026-11-19 nightly hardening: malformed inputs to
// pure helpers must return safe defaults instead of throwing / NaN-ing.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, stubPackage } = require('./support/fakes');

// dexcomShareProvider requires credentialVault (stubbed in this mirror).
stubModule('services/credentialVault.js', {
  encryptCredential: (v) => `enc:${v}`,
  decryptCredential: (v) => String(v).replace(/^enc:/, ''),
  isCurrentCredential: (v) => typeof v === 'string' && v.startsWith('enc:'),
});

const { boundedInteger } = require('../utils/validation');
const logic = require('../jobs/alertLogic');
const share = require('../jobs/dexcomShareProvider');

describe('boundedInteger — missing/partial bounds', () => {
  it('works with no options object at all', () => {
    assert.equal(boundedInteger('42', 0), 42);
    assert.equal(boundedInteger('nope', 7), 7);
  });
  it('clamps only the bound that was supplied', () => {
    assert.equal(boundedInteger('5', 0, { min: 10 }), 10);
    assert.equal(boundedInteger('500', 0, { max: 100 }), 100);
    assert.equal(boundedInteger('50', 0, { min: 10, max: 100 }), 50);
  });
});

describe('computeProjection — malformed readings', () => {
  it('returns null for non-array / missing readings instead of throwing', () => {
    assert.equal(logic.computeProjection(null, 85, 70, 'down'), null);
    assert.equal(logic.computeProjection(undefined, 85, 70, 'down'), null);
    assert.equal(logic.computeProjection('nope', 85, 70, 'down'), null);
  });
  it('returns null for non-finite values or timestamps', () => {
    const t = Date.parse('2026-11-01T00:00:00Z');
    const mk = (v, i) => ({ value: v, timestamp: new Date(t + i * 5 * 60000) });
    assert.equal(logic.computeProjection([mk(110, 0), mk(NaN, 1), mk(98, 2), mk(92, 3)], 85, 70, 'down'), null);
    const badTs = [110, 104, 98, 92].map((v, i) => ({ value: v, timestamp: i === 2 ? 'junk' : new Date(t + i * 5 * 60000) }));
    assert.equal(logic.computeProjection(badTs, 85, 70, 'down'), null);
    assert.equal(logic.computeProjection([mk(110, 0), mk(104, 1), mk(98, 2), mk(92, 3)], NaN, 70, 'down'), null);
  });
});

describe('parseShareRecords — malformed records', () => {
  it('returns [] for non-array input', () => {
    assert.deepEqual(share.parseShareRecords(null, 'u1'), []);
    assert.deepEqual(share.parseShareRecords(undefined, 'u1'), []);
  });
  it('skips null entries and non-finite values', () => {
    const out = share.parseShareRecords([
      null,
      { Value: NaN, WT: '/Date(1700000000000)/' },
      { Value: 'abc', WT: '/Date(1700000000000)/' },
      { Value: 120, WT: '/Date(1700000000000)/', Trend: 'Flat' },
    ], 'u1');
    assert.equal(out.length, 1);
    assert.equal(out[0].value, 120);
  });
});

describe('shareBackoffMs — non-finite failure counts', () => {
  it('falls back to the first backoff step', () => {
    assert.equal(share.shareBackoffMs(NaN), 5 * 60 * 1000);
    assert.equal(share.shareBackoffMs(undefined), 5 * 60 * 1000);
    assert.equal(share.shareBackoffMs(99), 60 * 60 * 1000);
  });
});

// ── 2026-11-20 nightly hardening ─────────────────────────────────────
const { pickBooleanFields } = require('../utils/validation');

describe('shareBackoffMs — fractional failure counts', () => {
  it('floors fractional counts instead of returning undefined', () => {
    assert.equal(share.shareBackoffMs(2.7), 15 * 60 * 1000);
    assert.equal(share.shareBackoffMs(1.2), 5 * 60 * 1000);
    assert.equal(share.shareBackoffMs(3.9), 60 * 60 * 1000);
  });
});

describe('pickBooleanFields — malformed allowed list', () => {
  it('returns {} instead of throwing when allowed is not an array', () => {
    assert.deepEqual(pickBooleanFields({ a: true }, null), {});
    assert.deepEqual(pickBooleanFields({ a: true }, 'a'), {});
    assert.deepEqual(pickBooleanFields({ a: true }, undefined), {});
  });
  it('still picks boolean fields for a valid list', () => {
    assert.deepEqual(pickBooleanFields({ a: true, b: 1, c: false }, ['a', 'b', 'c']), { a: true, c: false });
  });
});

describe('collectSnoozedUserIds — malformed snoozedBy', () => {
  it('ignores a non-array snoozedBy instead of throwing', () => {
    const now = Date.now();
    const ids = logic.collectSnoozedUserIds([
      { snoozedBy: { userId: 'u1', snoozedUntil: now + 60000 } },
      { snoozedBy: 'oops' },
      { snoozedBy: [{ userId: 'u2', snoozedUntil: now + 60000 }] },
    ], now);
    assert.deepEqual([...ids], ['u2']);
  });
});

describe('shouldSuppressNotification — malformed snoozedUserIds', () => {
  it('does not throw on a non-iterable snoozedUserIds value', () => {
    const now = Date.now();
    assert.equal(logic.shouldSuppressNotification({
      alertType: 'low', recipientId: 'u1', snoozedUserIds: 42, nowMs: now,
    }), false);
    assert.equal(logic.shouldSuppressNotification({
      alertType: 'low', recipientId: 'u1', snoozedUserIds: { u1: true }, nowMs: now,
    }), false);
  });
  it('still suppresses for array and Set inputs', () => {
    const now = Date.now();
    assert.equal(logic.shouldSuppressNotification({
      alertType: 'low', recipientId: 'u1', snoozedUserIds: ['u1'], nowMs: now,
    }), true);
    assert.equal(logic.shouldSuppressNotification({
      alertType: 'low', recipientId: 'u1', snoozedUserIds: new Set(['u1']), nowMs: now,
    }), true);
  });
});

// ── 2026-11-21 nightly hardening (Cluster A) ──────────────────────────
stubModule('models/GlucoseReading.js', {});
const ns = require('../jobs/nightscoutClient');

describe('collectSnoozedUserIds — malformed alerts list (2026-11-21)', () => {
  it('returns an empty set for a non-array alerts value instead of throwing', () => {
    assert.equal(logic.collectSnoozedUserIds(42, Date.now()).size, 0);
    assert.equal(logic.collectSnoozedUserIds({ snoozedBy: [] }, Date.now()).size, 0);
    assert.equal(logic.collectSnoozedUserIds(null, Date.now()).size, 0);
  });
  it('still collects active snoozers from a valid list', () => {
    const now = Date.now();
    const alerts = [{ snoozedBy: [{ userId: 'u1', snoozedUntil: new Date(now + 60000) }] }];
    assert.deepEqual([...logic.collectSnoozedUserIds(alerts, now)], ['u1']);
  });
});

describe('responseProtocolSnippet — malformed maxLen (2026-11-21)', () => {
  it('falls back to the 120-char default for non-finite or non-positive maxLen', () => {
    const text = '  call mom, then juice  ';
    assert.equal(logic.responseProtocolSnippet(text, NaN), 'call mom, then juice');
    assert.equal(logic.responseProtocolSnippet(text, -5), 'call mom, then juice');
    assert.equal(logic.responseProtocolSnippet(text, 0), 'call mom, then juice');
  });
  it('still honours a valid maxLen', () => {
    assert.equal(logic.responseProtocolSnippet('abcdefghij', 4), 'abcd');
  });
});

describe('nightscoutClient — malformed inputs (2026-11-21)', () => {
  it('parseNightscoutEntries returns [] for non-array input instead of throwing', () => {
    assert.deepEqual(ns.parseNightscoutEntries(null), []);
    assert.deepEqual(ns.parseNightscoutEntries(undefined), []);
    assert.deepEqual(ns.parseNightscoutEntries({ sgv: 120 }), []);
    assert.deepEqual(ns.parseNightscoutEntries('nope'), []);
  });
  it('parseNightscoutEntries still parses valid entries', () => {
    const out = ns.parseNightscoutEntries([
      { sgv: 121, dateString: '2026-11-01T00:00:00.000Z', direction: 'Flat' },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].value, 121);
  });
  it('isBlockedIpv4 returns false for non-string input instead of throwing', () => {
    assert.equal(ns.isBlockedIpv4(null), false);
    assert.equal(ns.isBlockedIpv4(undefined), false);
    assert.equal(ns.isBlockedIpv4(127001), false);
    assert.equal(ns.isBlockedIpv4('127.0.0.1'), true);
    assert.equal(ns.isBlockedIpv4('8.8.8.8'), false);
  });
  it('normalizeNightscoutUrl tolerates a null options argument', () => {
    assert.equal(ns.normalizeNightscoutUrl('example.com', null), 'https://example.com');
    assert.equal(ns.normalizeNightscoutUrl('http://example.com', null), null);
  });
});

describe('alertLogic — null options object (2026-11-22)', () => {
  it('shouldAlertNoData(null) returns false instead of throwing on destructure', () => {
    assert.equal(logic.shouldAlertNoData(null, Date.now()), false);
    assert.equal(logic.shouldAlertNoData({ latestTimestamp: Date.now() - 60 * 60 * 1000 }, Date.now()), true);
  });
  it('shouldSuppressNotification(null) returns false instead of throwing', () => {
    assert.equal(logic.shouldSuppressNotification(null), false);
    assert.equal(logic.shouldSuppressNotification({ alertType: 'no_data', nowMs: Date.now() }), false);
  });
  it('isEscalationSuppressed(null) returns false instead of throwing', () => {
    assert.equal(logic.isEscalationSuppressed(null), false);
    assert.equal(logic.isEscalationSuppressed({ alertType: 'urgent_low', nowMs: Date.now() }), false);
  });
});
describe('dexcomShareProvider — missing dexcomShare subdocument (2026-11-22)', () => {
  it('noteShareAuthFailure tolerates a user with no dexcomShare subdoc', () => {
    const user = {};
    assert.equal(share.noteShareAuthFailure(user), 1);
    assert.equal(user.dexcomShare.shareFailureCount, 1);
    assert.ok(user.dexcomShare.shareNextRetryAt instanceof Date);
  });
  it('resetShareFailureState tolerates a missing subdoc and still resets a populated one', () => {
    assert.doesNotThrow(() => share.resetShareFailureState({}));
    const user = { dexcomShare: { shareFailureCount: 3, shareNextRetryAt: new Date() } };
    share.resetShareFailureState(user);
    assert.equal(user.dexcomShare.shareFailureCount, 0);
    assert.equal(user.dexcomShare.shareNextRetryAt, null);
  });
});

describe('dexcomShareProvider — malformed failure count (2026-11-23)', () => {
  it('noteShareAuthFailure(null) returns 0 instead of throwing', () => {
    assert.equal(share.noteShareAuthFailure(null), 0);
    assert.equal(share.noteShareAuthFailure(undefined), 0);
  });
  it('noteShareAuthFailure coerces a string failure count instead of concatenating it', () => {
    const user = { dexcomShare: { shareFailureCount: '2' } };
    assert.equal(share.noteShareAuthFailure(user), 3);
    assert.equal(user.dexcomShare.shareFailureCount, 3);
  });
  it('noteShareAuthFailure still increments a valid numeric count', () => {
    const user = { dexcomShare: { shareFailureCount: 1 } };
    assert.equal(share.noteShareAuthFailure(user), 2);
    assert.equal(user.dexcomShare.shareFailureCount, 2);
  });
});

// glimmerDigest requires the AI SDK, config, models, and push module;
// stub them all so the pure helpers can be loaded without a database.
stubPackage('groq-sdk', class Groq {});
stubModule('config/ai.js', { GROQ_MODEL: 'test-model', aiTokens: (n) => n + 500 });
stubModule('services/aiSafetyFilter.js', {
  filterAIOutput: (t) => ({ ok: true, text: t }),
  DISCLAIMER: 'Talk to your care team.',
  checkAndConsumeAIBudget: () => true,
});
stubModule('models/GlucoseReading.js', {});
stubModule('models/CareCircle.js', {});
stubModule('models/Digest.js', {});
stubModule('models/GlimmerSetting.js', {});
stubModule('jobs/pushNotifications.js', { sendPushToUsers: async () => {} });
const digest = require('../services/glimmerDigest');

describe('glimmerDigest — malformed stored/input values (2026-11-23)', () => {
  it('localDateString returns null for an unparseable date instead of throwing in its fallback', () => {
    assert.equal(digest.localDateString('garbage', 'America/New_York'), null);
    assert.equal(digest.localDateString(new Date('2026-11-23T12:00:00Z'), 'America/New_York'), '2026-11-23');
  });
  it('formatLocalTime returns null for an unparseable date instead of the literal "Invalid Date"', () => {
    assert.equal(digest.formatLocalTime('garbage', 'America/New_York'), null);
    assert.equal(digest.formatLocalTime(new Date('2026-11-23T12:00:00Z'), 'America/New_York'), '7:00 AM');
  });
  it('overnightWindowForLocalDate returns null for a missing/garbage local date instead of throwing', () => {
    assert.equal(digest.overnightWindowForLocalDate(null, 'America/New_York'), null);
    assert.equal(digest.overnightWindowForLocalDate('garbage', 'America/New_York'), null);
    assert.equal(digest.overnightWindowForLocalDate('2026-02-30', 'America/New_York'), null);
    const w = digest.overnightWindowForLocalDate('2026-11-23', 'America/New_York');
    assert.equal(w.windowStart.toISOString(), '2026-11-23T03:00:00.000Z');
    assert.equal(w.windowEnd.toISOString(), '2026-11-23T11:00:00.000Z');
  });
  it('buildTemplateDigest tolerates a null stats bundle', () => {
    const text = digest.buildTemplateDigest({ name: 'Shayla' }, null);
    assert.ok(text.includes('No overnight readings came in for Shayla'));
    const valid = digest.buildTemplateDigest({ name: 'Shayla' }, { stats: { readingCount: 0, timeInRangePct: null } });
    assert.ok(valid.includes('No overnight readings came in for Shayla'));
  });
  it('buildPushSummary tolerates a null stats bundle', () => {
    assert.equal(digest.buildPushSummary(null), 'Overnight digest is ready in the app.');
    assert.equal(
      digest.buildPushSummary({ stats: { timeInRangePct: 80, notableEvents: [], episodeCount: 0 } }),
      'In range 80% overnight · no lows'
    );
  });
});

// ── 2026-11-24 nightly hardening ─────────────────────────────────────
stubPackage('axios', { post: async () => ({ data: {} }) });
const complication = require('../services/complicationPush');
const notif = require('../services/notificationService');
const resetDelivery = require('../services/passwordResetDelivery');

describe('complicationPush classifyReading/routineIntervalMs — non-string trend', () => {
  it('classifies valid readings unchanged', () => {
    assert.deepEqual(complication.classifyReading(100, 'rising', null, 70, 180), { state: 'in', kind: 'routine' });
    assert.deepEqual(complication.classifyReading(50, 'falling', null, 70, 180), { state: 'low', kind: 'urgent' });
    assert.deepEqual(complication.classifyReading(100, 'fallingFast', null, 70, 180), { state: 'in', kind: 'event' });
  });
  it('does not throw on a numeric trend', () => {
    assert.deepEqual(complication.classifyReading(100, 123, null, 70, 180), { state: 'in', kind: 'routine' });
    assert.equal(complication.routineIntervalMs(100, 123, 70, 180), 35 * 60 * 1000);
  });
  it('routine cadence for valid trends unchanged', () => {
    assert.equal(complication.routineIntervalMs(100, 'rising', 70, 180), 20 * 60 * 1000);
    assert.equal(complication.routineIntervalMs(100, 'stable', 70, 180), 35 * 60 * 1000);
  });
});

describe('complicationPush allowPush — malformed user', () => {
  it('returns false for a null/undefined user instead of throwing', () => {
    assert.equal(complication.allowPush(null, 'urgent'), false);
    assert.equal(complication.allowPush(undefined, 'routine'), false);
  });
  it('valid budget behavior unchanged', () => {
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(complication.allowPush({ complicationPush: { day: today, count: 0 } }, 'routine'), true);
    assert.equal(complication.allowPush({ complicationPush: { day: today, count: 50 } }, 'urgent'), false);
    assert.equal(complication.allowPush({ complicationPush: { day: today, count: 49 } }, 'event'), false);
  });
});

describe('getTrendArrow — non-string trend', () => {
  it('valid trends unchanged', () => {
    assert.equal(notif.getTrendArrow('risingFast'), '↑');
    assert.equal(notif.getTrendArrow('fallingSlightly'), '↘');
    assert.equal(notif.getTrendArrow(null), '→');
  });
  it('does not throw on a numeric trend', () => {
    assert.equal(notif.getTrendArrow(123), '→');
  });
});

describe('deliverPasswordResetCode — malformed user', () => {
  it('returns false for a null user instead of throwing', async () => {
    assert.equal(await resetDelivery.deliverPasswordResetCode(null, '123456'), false);
    assert.equal(await resetDelivery.deliverPasswordResetCode(undefined, '123456'), false);
  });
  it('returns false for a user with no email (unchanged)', async () => {
    assert.equal(await resetDelivery.deliverPasswordResetCode({}, '123456'), false);
  });
});

const entitlements = require('../services/entitlements');

describe('resolvePlan — prototype-named stored plan (2026-11-25)', () => {
  it('does not resolve inherited Object property names as plans', () => {
    const now = new Date();
    assert.equal(entitlements.resolvePlan({ plan: '__proto__', createdAt: now }), 'free');
    assert.equal(entitlements.resolvePlan({ plan: 'constructor', createdAt: now }), 'free');
    assert.equal(entitlements.resolvePlan({ plan: 'toString', createdAt: now }), 'free');
    assert.equal(entitlements.resolvePlan({ plan: 'hasOwnProperty', createdAt: now }), 'free');
  });
  it('getEntitlements does not throw for a prototype-named plan', () => {
    const e = entitlements.getEntitlements({ plan: '__proto__', createdAt: new Date() });
    assert.equal(e.plan, 'free');
    assert.ok(Array.isArray(e.features) && e.features.length > 0);
  });
  it('valid plans unchanged', () => {
    assert.equal(entitlements.resolvePlan({ plan: 'premium', createdAt: new Date() }), 'premium');
    assert.equal(entitlements.resolvePlan({ plan: 'free', createdAt: new Date() }), 'free');
    assert.equal(entitlements.resolvePlan({ createdAt: new Date('2020-01-01T00:00:00Z') }), 'grandfathered');
    assert.equal(entitlements.hasFeature({ plan: 'free', createdAt: new Date() }, 'alerts'), true);
  });
});

describe('classifyGlucoseAlert — missing value (2026-11-25)', () => {
  it('returns null for null/empty/NaN instead of urgent_low', () => {
    assert.equal(logic.classifyGlucoseAlert(null, 70, 250), null);
    assert.equal(logic.classifyGlucoseAlert('', 70, 250), null);
    assert.equal(logic.classifyGlucoseAlert(NaN, 70, 250), null);
    assert.equal(logic.classifyGlucoseAlert(undefined, 70, 250), null);
  });
  it('valid classification unchanged', () => {
    assert.equal(logic.classifyGlucoseAlert(50, 70, 250), 'urgent_low');
    assert.equal(logic.classifyGlucoseAlert(65, 70, 250), 'low');
    assert.equal(logic.classifyGlucoseAlert(120, 70, 250), null);
    assert.equal(logic.classifyGlucoseAlert(260, 70, 250), 'high');
    assert.equal(logic.classifyGlucoseAlert(310, 70, 250), 'urgent_high');
  });
});

const providers = require('../jobs/providers');

describe('getProvider — prototype-named provider id (2026-11-26)', () => {
  it('returns null for inherited Object property names instead of bogus adapters', () => {
    assert.equal(providers.getProvider('__proto__'), null);
    assert.equal(providers.getProvider('constructor'), null);
    assert.equal(providers.getProvider('toString'), null);
    assert.equal(providers.getProvider('hasOwnProperty'), null);
  });
  it('registered providers and unknown ids unchanged', () => {
    assert.equal(providers.getProvider('nightscout').id, 'nightscout');
    assert.equal(providers.getProvider('dexcom-share').id, 'dexcom-share');
    assert.equal(providers.getProvider('dexcom-oauth').id, 'dexcom-oauth');
    assert.equal(providers.getProvider('bogus'), null);
    assert.equal(providers.getProvider(null), null);
    assert.deepEqual(providers.listProviders().map((p) => p.id).sort(), ['dexcom-oauth', 'dexcom-share', 'nightscout']);
    assert.deepEqual(providers.resolveProvidersForUser({ nightscout: { connected: true, url: 'https://x.example' } }), ['nightscout']);
    assert.deepEqual(providers.resolveProvidersForUser(null), []);
  });
});
