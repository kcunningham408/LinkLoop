const mongoose = require('mongoose');

/**
 * AnalyticsCounter — privacy-safe product analytics (overhaul C6).
 *
 * One document per (UTC day, event key): how many times a closed-
 * vocabulary event happened, and nothing else. There is deliberately
 * NO user reference, NO glucose value, and NO free-text field in this
 * schema — counters can only ever answer "how often", never "who"
 * or "what was their reading". Event keys are built by
 * services/analytics.js from its closed vocabulary; an optional
 * dimension (provider id / alert family) is folded into the key, e.g.
 * "sync_success:dexcom-share". Written only via atomic $inc upserts.
 */
const analyticsCounterSchema = new mongoose.Schema({
  // UTC day, YYYY-MM-DD
  date: { type: String, required: true },
  // Closed-vocabulary event key (see services/analytics.js)
  event: { type: String, required: true },
  count: { type: Number, default: 0 },
});

analyticsCounterSchema.index({ date: 1, event: 1 }, { unique: true });

module.exports = mongoose.model('AnalyticsCounter', analyticsCounterSchema);
