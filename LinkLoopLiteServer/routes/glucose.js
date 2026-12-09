const express = require('express');
const auth = require('../middleware/auth');
const GlucoseReading = require('../models/GlucoseReading');
const CareCircle = require('../models/CareCircle');
const User = require('../models/User');
const { TARGET_RANGE } = require('../config/targetRange');
const { sendGlucosePushNotification } = require('../services/notificationService');
const { sendComplicationUpdate } = require('../services/complicationPush');
const { boundedInteger } = require('../utils/validation');
const Alert = require('../models/Alert');
const TreatmentEvent = require('../models/TreatmentEvent');
const { track, EVENTS } = require('../services/analytics');
// Watch scope guards (audit P0-2 / overhaul A1): watch-scoped tokens may use
// only the reads below, bound to their minted patientId. Full tokens pass.
const { denyWatchScope, requireWatchPatientSelf, requireWatchPatientMatch } = require('./watch');

const router = express.Router();

// @route   POST /api/glucose
router.post('/', auth, denyWatchScope, async (req, res) => {
  try {
    const { value, trend, trendArrow, source, notes } = req.body;

    // Validate glucose range (CGM values are always 20-600 mg/dL)
    if (value == null || typeof value !== 'number' || value < 20 || value > 600) {
      return res.status(400).json({ message: 'Glucose value must be a number between 20 and 600 mg/dL' });
    }

    // Dedup check: skip if same user posted same value within last 2 minutes
    const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000);
    const existing = await GlucoseReading.findOne({
      userId: req.user.userId,
      value,
      timestamp: { $gte: twoMinAgo }
    });

    if (existing) {
      return res.status(409).json({ message: 'Duplicate reading skipped', reading: existing });
    }

    const reading = new GlucoseReading({
      userId: req.user.userId,
      value,
      trend,
      trendArrow,
      source,
      notes
    });

    await reading.save();

    // Send push notification to all linked members
    const timestamp = reading.timestamp.toISOString();
    sendGlucosePushNotification(req.user.userId, value, trend, timestamp).catch(err => {
      console.error('[Glucose] Push notification error:', err);
    });
    // Push fresh value to watch complications (budget-aware)
    sendComplicationUpdate(req.user.userId).catch(err => {
      console.error('[Glucose] Complication push error:', err);
    });

    res.status(201).json({ message: 'Reading saved', reading });
  } catch (err) {
    console.error('Add glucose error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/glucose
router.get('/', auth, requireWatchPatientSelf, async (req, res) => {
  try {
    const hours = boundedInteger(req.query.hours, 24, { min: 1, max: 24 * 31 });
    const limit = boundedInteger(req.query.limit, 100, { min: 1, max: 1000 });

    const since = new Date();
    since.setHours(since.getHours() - hours);

    const readings = await GlucoseReading.find({
      userId: req.user.userId,
      timestamp: { $gte: since }
    })
      .sort({ timestamp: -1 })
      .limit(limit);

    // Deduplicate by minute
    const seen = new Set();
    const dedupedReadings = readings.filter(r => {
      const key = new Date(r.timestamp).toISOString().slice(0, 16);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    res.json(dedupedReadings);
  } catch (err) {
    console.error('Get glucose error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/glucose/latest
router.get('/latest', auth, requireWatchPatientSelf, async (req, res) => {
  try {
    const reading = await GlucoseReading.findOne({ userId: req.user.userId })
      .sort({ timestamp: -1 });

    if (!reading) {
      return res.status(404).json({ message: 'No readings found' });
    }
    res.json(reading);
  } catch (err) {
    console.error('Get latest glucose error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/glucose/stats
router.get('/stats', auth, denyWatchScope, async (req, res) => {
  try {
    const hours = boundedInteger(req.query.hours, 24, { min: 1, max: 24 * 31 });

    const since = new Date();
    since.setHours(since.getHours() - hours);

    const readings = await GlucoseReading.find({
      userId: req.user.userId,
      timestamp: { $gte: since }
    });

    // Deduplicate by minute
    const seenMin = new Set();
    const dedupedReadings = readings.filter(r => {
      const key = new Date(r.timestamp).toISOString().slice(0, 16);
      if (seenMin.has(key)) return false;
      seenMin.add(key);
      return true;
    });

    if (dedupedReadings.length === 0) {
      return res.json({ count: 0, average: null, timeInRange: null, high: null, low: null });
    }

    const values = dedupedReadings.map(r => r.value);
    const average = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
    const inRange = values.filter(v => v >= TARGET_RANGE.low && v <= TARGET_RANGE.high).length;
    const timeInRange = Math.round((inRange / values.length) * 100);
    const highCount = values.filter(v => v > TARGET_RANGE.high).length;
    const lowCount = values.filter(v => v < TARGET_RANGE.low).length;

    res.json({
      count: dedupedReadings.length,
      average,
      timeInRange,
      high: highCount,
      low: lowCount,
      min: Math.min(...values),
      max: Math.max(...values)
    });
  } catch (err) {
    console.error('Get glucose stats error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── Glucose Export ──────────────────────────────────────────────────────────
// @route   GET /api/glucose/export
// @desc    Export glucose readings as CSV (for doctor visits)
// @access  Private
//
// Overhaul C5 extensions — all additive. A request with none of the new
// params returns exactly the legacy payload (a JSON envelope carrying a
// CSV string for the ?days window, default 30, max 365):
//   ?format=json   Structured export: readings + alerts + treatment
//                  events for the window, as one JSON object.
//   ?format=csv    Raw CSV download (text/csv). Readings only — alerts
//                  and treatment events have no CSV shape here; use
//                  format=json for the full record.
//   ?range=full    All history instead of the ?days window, capped at
//                  MAX_EXPORT_READINGS readings (oldest first); JSON
//                  reports `truncated`, CSV reports it as a leading
//                  '#' comment line. (range=full with no format returns
//                  the JSON shape.)
//   ?ownerId=<id>  Export a warrior's data as their circle member. The
//                  caller must pass the same active-membership +
//                  viewGlucose authorization as GET /member-view/:ownerId
//                  below. Watch-scoped tokens stay denied for everyone
//                  (denyWatchScope above, overhaul A1).
const MAX_EXPORT_READINGS = 100000;

router.get('/export', auth, denyWatchScope, async (req, res) => {
  try {
    // ── Whose data? Self by default; a warrior's, for an authorized
    // circle member, when ?ownerId= names someone else.
    let targetUserId = req.user.userId;
    const ownerId = typeof req.query.ownerId === 'string' && req.query.ownerId
      ? req.query.ownerId : null;
    if (ownerId && ownerId !== String(req.user.userId)) {
      // Mirror the member-view authorization in this file exactly.
      const membership = await CareCircle.findOne({
        ownerId,
        memberId: req.user.userId,
        status: 'active'
      });

      if (!membership) {
        return res.status(403).json({ message: 'Not a member of this loop' });
      }

      if (membership.permissions && membership.permissions.viewGlucose === false) {
        return res.status(403).json({ message: 'Owner has restricted glucose sharing' });
      }

      targetUserId = ownerId;
    }

    const format = typeof req.query.format === 'string'
      ? req.query.format.toLowerCase() : null;
    if (format && format !== 'json' && format !== 'csv') {
      return res.status(400).json({ message: 'format must be json or csv' });
    }
    const fullRange = req.query.range === 'full';
    const days = boundedInteger(req.query.days, 30, { min: 1, max: 365 });

    const buildCsvRows = (list) => list.map(r => {
      const d = new Date(r.timestamp);
      const date = d.toLocaleDateString('en-US');
      const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      const notes = (r.notes || '').replace(/,/g, ';').replace(/\n/g, ' ');
      return `${date},${time},${r.value},${r.trend || ''},${r.source || ''},${notes}`;
    });
    const CSV_HEADER = 'Date,Time,Glucose (mg/dL),Trend,Source,Notes';

    // ── Legacy default: no new params → the original response ──
    if (!format && !fullRange) {
      const since = new Date();
      since.setDate(since.getDate() - days);

      const readings = await GlucoseReading.find({
        userId: targetUserId,
        timestamp: { $gte: since },
      }).sort({ timestamp: 1 });

      // Build CSV
      const csv = [CSV_HEADER, ...buildCsvRows(readings)].join('\n');

      track(EVENTS.EXPORT_RUN);
      return res.json({
        csv,
        count: readings.length,
        days,
        generated: new Date().toISOString(),
      });
    }

    // ── Extended export (format and/or range=full requested) ──
    const since = new Date();
    since.setDate(since.getDate() - days);

    const readingQuery = { userId: targetUserId };
    if (!fullRange) readingQuery.timestamp = { $gte: since };

    // Fetch one past the cap so `truncated` is exact.
    const fetched = await GlucoseReading.find(readingQuery)
      .sort({ timestamp: 1 })
      .limit(MAX_EXPORT_READINGS + 1);
    const truncated = fetched.length > MAX_EXPORT_READINGS;
    const readings = truncated ? fetched.slice(0, MAX_EXPORT_READINGS) : fetched;

    track(EVENTS.EXPORT_RUN);

    if (format === 'csv') {
      const lines = [];
      if (truncated) lines.push(`# Truncated: showing the first ${MAX_EXPORT_READINGS} readings`);
      lines.push(CSV_HEADER, ...buildCsvRows(readings));
      res.set('Content-Type', 'text/csv');
      res.set('Content-Disposition', 'attachment; filename="linkloop-glucose-export.csv"');
      return res.send(lines.join('\n'));
    }

    // JSON shape: readings + alerts + treatment events for the window
    // (or all history when range=full).
    const alertQuery = { userId: targetUserId };
    if (!fullRange) alertQuery.createdAt = { $gte: since };
    const treatmentQuery = { userId: targetUserId };
    if (!fullRange) treatmentQuery.timestamp = { $gte: since };
    const [alerts, treatments] = await Promise.all([
      Alert.find(alertQuery).sort({ createdAt: 1 }).limit(MAX_EXPORT_READINGS),
      TreatmentEvent.find(treatmentQuery).sort({ timestamp: 1 }).limit(MAX_EXPORT_READINGS),
    ]);

    return res.json({
      format: 'json',
      range: fullRange ? 'full' : 'window',
      days: fullRange ? null : days,
      count: readings.length,
      truncated,
      generated: new Date().toISOString(),
      readings,
      alerts,
      treatments,
    });
  } catch (err) {
    console.error('Export glucose error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── Loop Member View ────────────────────────────────────────────────────────
// Loop Members can read their linked warrior's glucose data.
// Verifies the caller has an active CareCircle entry for this owner.

// @route   GET /api/glucose/member-view/:ownerId
router.get('/member-view/:ownerId', auth, requireWatchPatientMatch, async (req, res) => {
  try {
    const { ownerId } = req.params;
    const hours = boundedInteger(req.query.hours, 24, { min: 1, max: 24 * 31 });
    const limit = boundedInteger(req.query.limit, 100, { min: 1, max: 1000 });

    // Confirm caller is an active member of this warrior's circle
    const membership = await CareCircle.findOne({
      ownerId,
      memberId: req.user.userId,
      status: 'active'
    });

    if (!membership) {
      return res.status(403).json({ message: 'Not a member of this loop' });
    }

    // Check the owner's sharing preference
    if (membership.permissions && membership.permissions.viewGlucose === false) {
      return res.status(403).json({ message: 'Owner has restricted glucose sharing' });
    }

    const since = new Date();
    since.setHours(since.getHours() - hours);

    const readings = await GlucoseReading.find({
      userId: ownerId,
      timestamp: { $gte: since }
    })
      .sort({ timestamp: -1 })
      .limit(limit);

    // Deduplicate readings that share the same minute (prevents duplicates
    // from multiple sync sources e.g. Dexcom API + Dexcom Share)
    const seen = new Set();
    const dedupedReadings = readings.filter(r => {
      const key = new Date(r.timestamp).toISOString().slice(0, 16); // YYYY-MM-DDThh:mm
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Get the warrior's actual name + activity info + HER range. A member's
    // own alert thresholds are not the warrior's; stats and zone colors on
    // the member's screens must follow the person whose glucose this is.
    const owner = await User.findById(ownerId).select('name lastActive dexcom.lastSync dexcomShare.lastSync nightscout.lastSync sensorStatus settings.lowThreshold settings.highThreshold');
    const ownerThresholds = {
      low: owner?.settings?.lowThreshold ?? 70,
      high: owner?.settings?.highThreshold ?? 180,
    };

    // Stats follow the standard 70–180 target (config/targetRange.js); the
    // warrior's alert thresholds are returned separately for zone colors.
    const values = dedupedReadings.map(r => r.value);
    const stats = values.length === 0 ? null : {
      count: values.length,
      average: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
      timeInRange: Math.round((values.filter(v => v >= TARGET_RANGE.low && v <= TARGET_RANGE.high).length / values.length) * 100),
      high: values.filter(v => v > TARGET_RANGE.high).length,
      low: values.filter(v => v < TARGET_RANGE.low).length,
      min: Math.min(...values),
      max: Math.max(...values),
    };

    // Pick the most recent sync across all CGM sources
    const syncDates = [owner?.dexcom?.lastSync, owner?.dexcomShare?.lastSync, owner?.nightscout?.lastSync].filter(Boolean);
    const lastCGMSync = syncDates.length > 0 ? new Date(Math.max(...syncDates.map(d => new Date(d).getTime()))) : null;

    // Active sensor status (warmup, charging…) — members see WHY readings stopped
    const sensorStatus = (owner?.sensorStatus?.until && new Date(owner.sensorStatus.until) > new Date())
      ? { reason: owner.sensorStatus.reason, until: owner.sensorStatus.until }
      : null;

    res.json({
      readings: dedupedReadings,
      latest: dedupedReadings[0] || null,
      stats,
      ownerName: owner?.name || 'Warrior',
      ownerThresholds,
      lastActive: owner?.lastActive || null,
      lastCGMSync,
      sensorStatus,
    });
  } catch (err) {
    console.error('Member view glucose error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
