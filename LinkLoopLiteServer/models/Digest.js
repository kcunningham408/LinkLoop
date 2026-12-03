const mongoose = require('mongoose');

// Glimmer overnight digest (Overhaul — Glimmer phase 1).
// One stored digest per warrior per local morning date. `text` is the
// final delivered text (already passed through the AI safety filter, or
// the deterministic template when AI was unavailable / filtered).
// `stats` holds aggregates only — never raw readings.
const digestSchema = new mongoose.Schema({
  warriorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  // YYYY-MM-DD in the warrior's timezone — the morning the digest is for
  // (the overnight window ends at 06:00 local on this date).
  localDate: {
    type: String,
    required: true,
  },
  windowStart: { type: Date, required: true },
  windowEnd: { type: Date, required: true },
  stats: {
    type: Object,
    default: {},
  },
  text: { type: String, required: true },
  aiGenerated: { type: Boolean, default: false },
  filtered: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

// Idempotency: a warrior can only ever have one digest per local date.
digestSchema.index({ warriorId: 1, localDate: 1 }, { unique: true });

module.exports = mongoose.model('Digest', digestSchema);
