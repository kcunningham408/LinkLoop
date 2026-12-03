const mongoose = require('mongoose');

// Per-warrior Glimmer consent/settings (Overhaul — Glimmer guardrail:
// "Consent per person"). The warrior's account holder enables Glimmer
// (enabledByOwner); each circle member's receiving choice lives in
// memberOptIns, keyed by userId string. Only EXPLICIT choices are stored
// — absence means "no explicit choice" and the delivery layer applies
// its documented default (see services/glimmerDigest.js).
const glimmerSettingSchema = new mongoose.Schema({
  warriorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
  },
  enabledByOwner: { type: Boolean, default: false },
  memberOptIns: {
    type: Map,
    of: Boolean,
    default: {},
  },
  // Local hour (0-23, warrior's timezone) at which the overnight digest
  // is generated and pushed.
  digestHourLocal: { type: Number, default: 7 },
  updatedAt: { type: Date, default: Date.now },
});

glimmerSettingSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('GlimmerSetting', glimmerSettingSchema);
