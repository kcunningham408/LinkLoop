'use strict';
/**
 * Insights follow the linked warrior, and Groq calls leave room for the
 * model's reasoning.
 *
 * Two bugs made the AI feel broken:
 *   1. Every insight except /ask read the SIGNED-IN account's readings, so a
 *      caregiver always got "log some glucose readings" (their own account
 *      has none).
 *   2. The model is a reasoning model; token caps of 100-450 let reasoning
 *      use the whole budget and the reply came back EMPTY (reproduced
 *      against the live model at 100 tokens).
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { stubModule, stubPackage, makeRes, routeHandler, FakeQuery } = require('./support/fakes');

const seen = { readingQueries: [], groqCalls: [] };
process.env.GROQ_API_KEY = 'test-key';

stubModule('middleware/auth.js', (req, res, next) => next());
stubModule('middleware/viewingContext.js', {
  // The caregiver (user "member1") is viewing warrior "warrior1".
  resolveViewingContext: async (userId) => (
    userId === 'member1'
      ? { targetUserId: 'warrior1', isViewingOther: true, targetName: 'Shay' }
      : { targetUserId: userId, isViewingOther: false }
  ),
});
stubModule('models/GlucoseReading.js', {
  find: (filter) => {
    seen.readingQueries.push(String(filter.userId));
    const now = Date.now();
    const rows = filter.userId === 'warrior1'
      ? Array.from({ length: 12 }, (_, i) => ({ value: 120 + i, timestamp: new Date(now - i * 300000) }))
      : [];
    return new FakeQuery(rows);
  },
});
stubModule('models/MoodEntry.js', { find: () => new FakeQuery([]) });
stubModule('models/User.js', {
  findById: () => new FakeQuery({ name: 'Shay', settings: { lowThreshold: 70, highThreshold: 180 }, timezone: 'America/New_York' }),
});
for (const m of ['CareCircle', 'Alert', 'Challenge', 'TreatmentEvent']) stubModule(`models/${m}.js`, {});
stubModule('services/aiSafetyFilter.js', {
  filterAIOutput: (text) => ({ text }),
  sanitizeUserTextForPrompt: (t) => t,
  wrapUserNoteForPrompt: (t) => t,
  checkAndConsumeAIBudget: () => ({ allowed: true }),
  DISCLAIMER: '',
  buildSafetyPrompt: () => '',
});
stubPackage('groq-sdk', class Groq {
  constructor() {
    this.chat = {
      completions: {
        create: async (params) => {
          seen.groqCalls.push(params);
          return { choices: [{ message: { content: 'Shay is steady today. 😊' } }] };
        },
      },
    };
  }
});

const aiConfig = require('../config/ai');
const router = require('../routes/insights');

describe('insights follow the linked warrior', () => {
  test('a caregiver\'s AI summary is built from the warrior\'s readings, not their own', async () => {
    const summary = routeHandler(router, 'get', '/ai-summary');
    const res = makeRes();
    await summary({ user: { userId: 'member1' }, query: {} }, res);
    assert.ok(seen.readingQueries.length > 0);
    assert.ok(seen.readingQueries.every((id) => id === 'warrior1'), `queried ${seen.readingQueries}`);
    assert.equal(res.body.aiSummary, 'Shay is steady today. 😊');
  });

  test('a warrior still gets their own data', async () => {
    seen.readingQueries.length = 0;
    const summary = routeHandler(router, 'get', '/ai-summary');
    await summary({ user: { userId: 'warrior1' }, query: {} }, makeRes());
    assert.ok(seen.readingQueries.every((id) => id === 'warrior1'));
  });
});

describe('Groq token budgets leave room for reasoning', () => {
  test('aiTokens adds reasoning headroom on top of the answer length', () => {
    assert.equal(aiConfig.aiTokens(100), 100 + aiConfig.REASONING_HEADROOM);
    assert.ok(aiConfig.REASONING_HEADROOM >= 400);
  });

  test('the summary call asks for answer length plus headroom, never the bare cap', () => {
    const call = seen.groqCalls[0];
    assert.ok(call.max_completion_tokens >= 100 + 400, `got ${call.max_completion_tokens}`);
  });
});
