const express = require('express');
const auth = require('../middleware/auth');
const PumpStatus = require('../models/PumpStatus');
const CareCircle = require('../models/CareCircle');
const { sendPushToUsersFiltered } = require('../jobs/pushNotifications');
const { resolveViewingContext } = require('../middleware/viewingContext');
// Watch-scoped tokens may never publish pump status (same guard glucose
// writes use); they may read the status of the patient they are bound to.
const { denyWatchScope } = require('./watch');

const router = express.Router();

// Client shape matches the app's local pump snapshot (services/pump), so
// PumpStatusCard renders a shared snapshot exactly like a local one.
function toClient(doc) {
  if (!doc) return null;
  return {
    pumpModel: doc.pumpModel,
    source: doc.source,
    batteryPercent: doc.batteryPercent,
    reservoirUnits: doc.reservoirUnits,
    basalRate:
      doc.basalRate != null
        ? { unitsPerHour: doc.basalRate, timestamp: doc.basalRateAt }
        : null,
    iob:
      doc.iobUnits != null
        ? { units: doc.iobUnits, timestamp: doc.iobAt }
        : null,
    controlIQ:
      doc.controlIQEnabled != null
        ? { enabled: doc.controlIQEnabled, timestamp: doc.controlIQAt }
        : null,
    lastUploadAt: doc.lastUploadAt,
    updatedAt: doc.updatedAt,
  };
}

function cleanNumber(value, min, max) {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function cleanDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function cleanString(value, max) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  return s ? s.slice(0, max) : null;
}

async function notifyPumpBoluses(warriorId, events, uploadAt) {
  if (!Array.isArray(events) || !uploadAt) return;

  const now = Date.now();
  // Ignore historical backfill and future-dated events.
  const cutoff = now - 24 * 60 * 60 * 1000;
  const latest = Math.min(now + 5 * 60 * 1000, uploadAt.getTime());
  const keys = new Set();
  for (const event of events.slice(-512)) {
    const timestamp = cleanDate(event?.timestamp);
    const units = cleanNumber(event?.units, 0, 100);
    if (!timestamp || !units || timestamp.getTime() < cutoff || timestamp.getTime() > latest) continue;
    const eventId = cleanString(event.eventId, 80);
    keys.add(`${timestamp.toISOString()}|${eventId || `${units}|${event.type === 'extended' ? 'extended' : 'standard'}`}`);
  }
  if (!keys.size) return;

  const members = await CareCircle.find({
    ownerId: warriorId,
    status: 'active',
    'permissions.viewGlucose': true,
  }).select('memberId').lean();
  const recipients = [...new Set([warriorId, ...members.map(member => member.memberId)].filter(Boolean).map(String))];

  // Claim each event atomically before sending so concurrent snapshot uploads
  // or app retries cannot send multiple pushes for the same bolus.
  await PumpStatus.updateOne(
    { warriorId },
    { $pull: { notifiedBolusKeys: { $lt: new Date(cutoff).toISOString() } } }
  );
  for (const key of keys) {
    const result = await PumpStatus.updateOne(
      { warriorId, notifiedBolusKeys: { $ne: key } },
      { $addToSet: { notifiedBolusKeys: key } }
    );
    if (!result.modifiedCount) continue;
    await sendPushToUsersFiltered(
      recipients,
      'LinkLoop',
      'A pump bolus was reported.',
      { type: 'pumpBolus' },
      'pumpBoluses'
    );
  }
}

// @route   PUT /api/pump/status
// @desc    Publish the caller's pump status snapshot for the warrior they
//          own or are viewing. The publisher is the warrior herself or an
//          active circle member managing the pump (e.g. a parent whose
//          phone holds the Tandem connection). resolveViewingContext only
//          resolves to another user when circle membership is active, so
//          a member can only ever publish to a warrior they belong to.
//          Whitelisted fields only: credentials can never land here.
router.put('/status', auth, denyWatchScope, async (req, res) => {
  try {
    const body = req.body || {};
    const ctx = await resolveViewingContext(req.user.userId, body.viewAs);
    const warriorId = ctx.targetUserId;

    const incomingUpload = cleanDate(body.lastUploadAt);
    const existing = await PumpStatus.findOne({ warriorId });

    // Never let an older upload overwrite a newer one (a phone coming back
    // online with a cached snapshot must not rewind the shared status).
    if (
      existing &&
      existing.lastUploadAt &&
      incomingUpload &&
      incomingUpload < existing.lastUploadAt
    ) {
      return res.json({ status: toClient(existing), stale: true });
    }

    const update = {
      warriorId,
      pumpModel: cleanString(body.pumpModel, 80),
      source: cleanString(body.source, 40),
      batteryPercent: cleanNumber(body.batteryPercent, 0, 100),
      reservoirUnits: cleanNumber(body.reservoirUnits, 0, 1000),
      basalRate: cleanNumber(body.basalRate?.unitsPerHour, 0, 20),
      basalRateAt: cleanDate(body.basalRate?.timestamp),
      iobUnits: cleanNumber(body.iob?.units, 0, 100),
      iobAt: cleanDate(body.iob?.timestamp),
      controlIQEnabled:
        body.controlIQ && typeof body.controlIQ.enabled === 'boolean'
          ? body.controlIQ.enabled
          : null,
      controlIQAt: cleanDate(body.controlIQ?.timestamp),
      lastUploadAt: incomingUpload,
      publishedBy: req.user.userId,
    };

    const doc = await PumpStatus.findOneAndUpdate(
      { warriorId },
      { $set: update },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    if (update.source === 'tandem') {
      await notifyPumpBoluses(warriorId, body.bolusEvents, incomingUpload)
        .catch(err => console.error('Pump bolus push error:', err.message));
    }
    res.json({ status: toClient(doc) });
  } catch (err) {
    console.error('Publish pump status error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/pump/status
// @desc    Read the shared pump status for the warrior the caller owns or
//          is viewing. Any active Care Circle member of that warrior gets
//          the same snapshot the warrior sees (Kc, 2026-11-28).
router.get('/status', auth, async (req, res) => {
  try {
    // A watch token reads only its bound patient (a warrior's own status, or
    // the circle a member's watch follows); membership is re-checked.
    if (req.tokenScope === 'watch' && !req.watchPatientId) {
      return res.status(403).json({ message: 'Watch token is not permitted for this patient' });
    }
    const viewAs = req.tokenScope === 'watch' ? req.watchPatientId : req.query.viewAs;
    const ctx = await resolveViewingContext(req.user.userId, viewAs);
    if (req.tokenScope === 'watch' && String(ctx.targetUserId) !== req.watchPatientId) {
      return res.status(403).json({ message: 'Watch token is not permitted for this patient' });
    }
    const doc = await PumpStatus.findOne({ warriorId: ctx.targetUserId });
    res.json({
      status: toClient(doc),
      warriorId: ctx.targetUserId,
      isViewingOther: ctx.isViewingOther,
      warriorName: ctx.targetName || null,
    });
  } catch (err) {
    console.error('Get pump status error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
