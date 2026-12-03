const mongoose = require('mongoose');

const acknowledgmentSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  userName: {
    type: String,
    required: true
  },
  userEmoji: {
    type: String,
    default: '👤'
  },
  message: {
    type: String,
    default: 'Got it, handling it!'
  },
  acknowledgedAt: {
    type: Date,
    default: Date.now
  }
}, { _id: true });

const alertSchema = new mongoose.Schema({
  // The T1D user who this alert is about
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  userName: {
    type: String,
    required: true
  },
  // Alert details
  type: {
    type: String,
    enum: ['low', 'urgent_low', 'high', 'urgent_high', 'rapid_drop', 'rapid_rise', 'no_data', 'predicted_low', 'predicted_high'],
    required: true
  },
  severity: {
    type: String,
    enum: ['info', 'warning', 'urgent', 'critical'],
    default: 'warning'
  },
  title: {
    type: String,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  // Glucose value that triggered this alert
  glucoseValue: {
    type: Number,
    default: null
  },
  glucoseUnit: {
    type: String,
    default: 'mg/dL'
  },
  // Timestamp of the glucose reading that triggered this alert (audit
  // P1-5). Optional: legacy alerts and alerts built without a reading
  // leave it null, and the unique index below ignores those documents.
  readingTimestamp: {
    type: Date,
    default: null
  },
  // Which care circle members were notified
  notifiedMembers: [{
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    userName: String,
    notifiedAt: { type: Date, default: Date.now }
  }],
  // ★ THE KEY FEATURE: Acknowledgment tracking
  acknowledgments: [acknowledgmentSchema],
  // Escalation ladder (urgent alerts only):
  //   level 0 = warrior notified, waiting for acknowledgment
  //   level 1 = primary responders notified
  //   level 2 = full circle notified
  // nextEscalationAt = when the next tier fires if still unacknowledged.
  // Cleared (null) on acknowledgment/resolution or when fully escalated.
  escalation: {
    level: { type: Number, default: 2 },        // 2 = no ladder (legacy behavior)
    nextEscalationAt: { type: Date, default: null },
    history: [{
      level: Number,
      at: { type: Date, default: Date.now },
      notifiedCount: Number
    }]
  },
  // Status
  status: {
    type: String,
    enum: ['active', 'acknowledged', 'resolved', 'expired'],
    default: 'active'
  },
  // Auto-resolve after this time (e.g. 2 hours)
  expiresAt: {
    type: Date,
    default: () => new Date(Date.now() + 2 * 60 * 60 * 1000) // 2 hours
  },
  // Snooze: who snoozed and until when
  snoozedBy: [{
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    userName: String,
    snoozedUntil: Date,
    snoozedAt: { type: Date, default: Date.now }
  }],
  createdAt: {
    type: Date,
    default: Date.now
  },
  resolvedAt: {
    type: Date,
    default: null
  },
  // Who or what resolved the alert: a user name for manual resolves,
  // 'auto_recovered' when the alert engine retired it because a newer
  // reading showed the condition had cleared.
  resolvedBy: {
    type: String,
    default: null
  }
});

alertSchema.index({ userId: 1, createdAt: -1 });
// One alert per (user, type, triggering reading) — closes the race where
// two concurrent checks for the same reading both passed the 30-minute
// anti-spam query and both created an alert (audit P1-5). The partial
// filter keeps legacy / no-reading alerts (readingTimestamp not a date)
// out of the index so they can never collide on a null key. NOTE: on a
// database that already contains duplicates for this key, the index
// build will fail until scripts/dedupeAlerts.js --apply has been run.
alertSchema.index(
  { userId: 1, type: 1, readingTimestamp: 1 },
  { unique: true, partialFilterExpression: { readingTimestamp: { $type: 'date' } } }
);
alertSchema.index({ status: 1 });
alertSchema.index({ 'notifiedMembers.userId': 1 });
alertSchema.index({ 'escalation.nextEscalationAt': 1 }, { sparse: true });
alertSchema.index({ expiresAt: 1 });

module.exports = mongoose.model('Alert', alertSchema);
