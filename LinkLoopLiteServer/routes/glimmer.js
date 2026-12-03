const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const CareCircle = require('../models/CareCircle');
const Digest = require('../models/Digest');
const GlimmerSetting = require('../models/GlimmerSetting');
const { denyWatchScope } = require('./watch');
const { explicitOptIn, resolveOptIn } = require('../services/glimmerDigest');

const router = express.Router();

// Authorization mirrors GET /api/glucose/member-view/:ownerId exactly:
// the requester is the warrior themselves, or an ACTIVE CareCircle
// member of that warrior whose membership has not had glucose sharing
// restricted. Watch-scoped tokens are denied here as defense in depth
// (the server-wide watchScopeGuard already 403s /api/glimmer/* because
// it is not on the watch allowlist).
async function authorizeWarriorAccess(req, res, warriorId) {
  if (!warriorId || !mongoose.Types.ObjectId.isValid(String(warriorId))) {
    res.status(400).json({ message: 'A valid warriorId is required' });
    return null;
  }
  const requesterId = req.user.userId;
  if (String(requesterId) === String(warriorId)) {
    return { isOwner: true, membership: null };
  }
  const membership = await CareCircle.findOne({
    ownerId: warriorId,
    memberId: requesterId,
    status: 'active',
  });
  if (!membership) {
    res.status(403).json({ message: 'Not a member of this loop' });
    return null;
  }
  if (membership.permissions && membership.permissions.viewGlucose === false) {
    res.status(403).json({ message: 'Owner has restricted glucose sharing' });
    return null;
  }
  return { isOwner: false, membership };
}

function memberOptInsObject(setting) {
  if (!setting || !setting.memberOptIns) return {};
  const map = setting.memberOptIns;
  if (typeof map.entries === 'function') return Object.fromEntries(map.entries());
  return { ...map };
}

function serializeSetting(setting, warriorId, requesterId, access) {
  const base = setting || {
    enabledByOwner: false,
    digestHourLocal: 7,
    memberOptIns: {},
    updatedAt: null,
  };
  return {
    warriorId: String(warriorId),
    enabledByOwner: !!base.enabledByOwner,
    digestHourLocal: Number.isInteger(base.digestHourLocal) ? base.digestHourLocal : 7,
    memberOptIns: memberOptInsObject(setting),
    // The requester's own consent state: explicit choice (or null when
    // they have never chosen) plus the resolved delivery default.
    myOptIn: explicitOptIn(setting, requesterId),
    myResolvedOptIn: setting
      ? resolveOptIn(setting, requesterId, access.isOwner ? null : access.membership)
      : false,
    isOwner: access.isOwner,
    updatedAt: base.updatedAt || null,
  };
}

function serializeDigest(digest) {
  if (!digest) return null;
  return {
    id: digest._id,
    warriorId: digest.warriorId,
    localDate: digest.localDate,
    windowStart: digest.windowStart,
    windowEnd: digest.windowEnd,
    stats: digest.stats || {},
    text: digest.text,
    aiGenerated: !!digest.aiGenerated,
    filtered: !!digest.filtered,
    createdAt: digest.createdAt,
  };
}

// @route   GET /api/glimmer/digest?warriorId=
// @desc    Latest stored overnight digest for a warrior
// @access  Private — warrior or active circle member (glucose member-view rules)
router.get('/digest', auth, denyWatchScope, async (req, res) => {
  try {
    const warriorId = req.query.warriorId || req.user.userId;
    const access = await authorizeWarriorAccess(req, res, warriorId);
    if (!access) return;

    const [digest, setting] = await Promise.all([
      Digest.findOne({ warriorId }).sort({ localDate: -1 }),
      GlimmerSetting.findOne({ warriorId }),
    ]);
    return res.json({
      digest: serializeDigest(digest),
      enabled: !!(setting && setting.enabledByOwner),
    });
  } catch (err) {
    console.error('Glimmer digest fetch error:', err.message);
    return res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/glimmer/settings?warriorId=
// @access  Private — warrior or active circle member
router.get('/settings', auth, denyWatchScope, async (req, res) => {
  try {
    const warriorId = req.query.warriorId || req.user.userId;
    const access = await authorizeWarriorAccess(req, res, warriorId);
    if (!access) return;

    const setting = await GlimmerSetting.findOne({ warriorId });
    return res.json({ settings: serializeSetting(setting, warriorId, req.user.userId, access) });
  } catch (err) {
    console.error('Glimmer settings fetch error:', err.message);
    return res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/glimmer/settings
// @desc    Body: { warriorId, enabledByOwner?, digestHourLocal?, memberOptIn? }
//          Only the warrior (account holder) may set enabledByOwner /
//          digestHourLocal. Any authorized member (including the
//          warrior) may set ONLY their own memberOptIns entry, via
//          memberOptIn (boolean). A memberOptIns object in the body is
//          accepted but only the caller's own entry is read from it.
// @access  Private — warrior or active circle member
router.put('/settings', auth, denyWatchScope, async (req, res) => {
  try {
    const body = req.body || {};
    const warriorId = body.warriorId || req.query.warriorId || req.user.userId;
    const access = await authorizeWarriorAccess(req, res, warriorId);
    if (!access) return;

    const wantsOwnerFields = body.enabledByOwner !== undefined || body.digestHourLocal !== undefined;
    if (wantsOwnerFields && !access.isOwner) {
      return res.status(403).json({ message: 'Only the account holder can change Glimmer for this warrior' });
    }

    let setting = await GlimmerSetting.findOne({ warriorId });
    if (!setting) {
      setting = new GlimmerSetting({ warriorId });
    }

    if (access.isOwner) {
      if (body.enabledByOwner !== undefined) {
        if (typeof body.enabledByOwner !== 'boolean') {
          return res.status(400).json({ message: 'enabledByOwner must be a boolean' });
        }
        setting.enabledByOwner = body.enabledByOwner;
      }
      if (body.digestHourLocal !== undefined) {
        const hour = Number(body.digestHourLocal);
        if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
          return res.status(400).json({ message: 'digestHourLocal must be an integer between 0 and 23' });
        }
        setting.digestHourLocal = hour;
      }
    }

    // The caller's own opt-in choice — the only memberOptIns entry any
    // member may ever write is their own.
    let ownOptIn;
    if (typeof body.memberOptIn === 'boolean') ownOptIn = body.memberOptIn;
    else if (typeof body.optIn === 'boolean') ownOptIn = body.optIn;
    else if (body.memberOptIns && typeof body.memberOptIns === 'object') {
      const v = body.memberOptIns[String(req.user.userId)];
      if (typeof v === 'boolean') ownOptIn = v;
    }
    if (ownOptIn !== undefined) {
      if (!setting.memberOptIns || typeof setting.memberOptIns.set !== 'function') {
        setting.memberOptIns = new Map();
      }
      setting.memberOptIns.set(String(req.user.userId), ownOptIn);
      setting.markModified('memberOptIns');
    }

    setting.updatedAt = new Date();
    await setting.save();
    return res.json({ settings: serializeSetting(setting, warriorId, req.user.userId, access) });
  } catch (err) {
    console.error('Glimmer settings update error:', err.message);
    return res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
