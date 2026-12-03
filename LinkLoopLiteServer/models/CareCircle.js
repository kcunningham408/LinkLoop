const mongoose = require('mongoose');

const careCircleSchema = new mongoose.Schema({
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  memberId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null   // null until a real user joins via invite code
  },
  memberName: {
    type: String,
    required: true
  },
  memberEmoji: {
    type: String,
    default: '👤'
  },
  relationship: {
    type: String,
    enum: ['parent', 'sibling', 'friend', 'school_nurse', 'coach', 't1d_buddy', 'other'],
    default: 'other'
  },
  status: {
    type: String,
    enum: ['pending', 'active', 'paused'],
    default: 'pending'
  },
  permissions: {
    viewGlucose: { type: Boolean, default: true },
    receiveLowAlerts: { type: Boolean, default: true },
    receiveHighAlerts: { type: Boolean, default: false }
  },
  // Escalation ladder tier: primary responders are notified first when an
  // urgent alert goes unacknowledged; standard members are the final tier.
  responderTier: {
    type: String,
    enum: ['primary', 'standard'],
    default: 'standard'
  },
  inviteCode: {
    type: String
  },
  // When the invite code stops working (audit P2-1). Null on codes minted
  // before expiry existed: those legacy codes stay valid until the invite
  // is consumed or regenerated (family continuity) — see routes/circle.js.
  inviteCodeExpiresAt: {
    type: Date,
    default: null
  },
  // Track when each participant last read this conversation (for unread counts)
  ownerLastRead: {
    type: Date,
    default: null
  },
  memberLastRead: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Only enforce uniqueness on active memberships (not pending invites)
careCircleSchema.index({ ownerId: 1, memberId: 1 }, { unique: true, sparse: true, partialFilterExpression: { memberId: { $type: 'objectId' } } });

module.exports = mongoose.model('CareCircle', careCircleSchema);
