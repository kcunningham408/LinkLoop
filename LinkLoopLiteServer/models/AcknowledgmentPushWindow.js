const mongoose = require('mongoose');

const acknowledgmentPushWindowSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  claimId: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

acknowledgmentPushWindowSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('AcknowledgmentPushWindow', acknowledgmentPushWindowSchema);
