/**
 * pumpStatusStore.js — the one place a pump snapshot becomes the shared
 * PumpStatus document. Used by PUT /api/pump/status (phone publish) and
 * by jobs/tandemSync.js (server-side Tandem sync), so both apply the
 * same whitelist, the same "never rewind a newer upload" rule, and the
 * same bolus notifications.
 */
const PumpStatus = require('../models/PumpStatus');
const CareCircle = require('../models/CareCircle');
const { sendPushToUsersFiltered } = require('../jobs/pushNotifications');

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

/**
 * Store a snapshot for `warriorId`. Whitelisted fields only. Returns
 * { doc, stale } where stale=true means the incoming upload was older
 * than what is stored and nothing was written.
 */
async function savePumpStatus(warriorId, body, publishedBy) {
  const incomingUpload = cleanDate(body.lastUploadAt);
  const existing = await PumpStatus.findOne({ warriorId });

  // Never let an older upload overwrite a newer one (a phone coming back
  // online with a cached snapshot must not rewind the shared status).
  if (existing && existing.lastUploadAt && incomingUpload && incomingUpload < existing.lastUploadAt) {
    return { doc: existing, stale: true };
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
    publishedBy: publishedBy || null,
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
  return { doc, stale: false };
}

module.exports = { savePumpStatus, toClient, cleanDate, cleanNumber, cleanString };
