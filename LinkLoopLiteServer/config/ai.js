// One production model setting for every LinkLoop AI feature.
// Override in Render with GROQ_MODEL without requiring a code deploy.
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

// The production model is a reasoning model: its hidden reasoning tokens count
// against max_completion_tokens. With the old caps (100-450) the reasoning
// alone could use the whole budget and the call came back with
// finish_reason "length" and EMPTY content (reproduced against the live
// model at 100 tokens), so the AI summary and motivation silently showed
// their canned fallbacks. Every call asks for the visible answer length it
// wants; this adds room for the reasoning on top.
const REASONING_HEADROOM = 500;
const aiTokens = (answerTokens) => answerTokens + REASONING_HEADROOM;

module.exports = { GROQ_MODEL, aiTokens, REASONING_HEADROOM };
