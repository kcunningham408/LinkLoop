// One production model setting for every LinkLoop AI feature.
// Override in Render with GROQ_MODEL without requiring a code deploy.
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

module.exports = { GROQ_MODEL };
