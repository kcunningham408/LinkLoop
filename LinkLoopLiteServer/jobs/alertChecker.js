/**
 * alertChecker.js
 * Shared helper — evaluates a glucose value for a user and creates alerts
 * if thresholds are breached.  Called by:
 *   • dexcomSync cron job (after syncing new readings)
 *   • nightscout sync route (after inserting new readings)
 *   • POST /api/alerts/check route (manual & app-triggered)
 *
 * Also owns two scheduled safety jobs (startAlertJobs):
 *   • escalateAlerts — the escalation ladder for unacknowledged urgent alerts
 *   • checkNoDataAlerts — watchdog for CGM signal gaps
 */

const cron            = require('node-cron');
const Alert           = require('../models/Alert');
const CareCircle      = require('../models/CareCircle');
const GlucoseReading  = require('../models/GlucoseReading');
const Message         = require('../models/Message');
const User            = require('../models/User');
const { sendPushToUsersFiltered } = require('./pushNotifications');
const { track: trackAnalytics, EVENTS: ANALYTICS_EVENTS, alertFamilyForType } = require('../services/analytics');

// ── Thresholds & pure decision predicates ──────────────────────────
// Constants and the pure classification / projection / escalation /
// no-data decisions live in ./alertLogic.js (extracted mechanically so
// they can be unit-tested without a database; values are unchanged).
const {
  ALERT_THRESHOLDS,
  NO_DATA_DEDUPE_WINDOW_MS,
  ANTI_SPAM_WINDOW_MS,
  CLAIMED_QUIET_WINDOW_MS,
  CLAIMED_QUIET_TYPES,
  PREDICT_WINDOW_MS,
  PREDICT_HORIZON_MIN,
  classifyGlucoseAlert,
  alertConditionCleared,
  computeProjection,
  escalationDueAt,
  shouldEscalate,
  shouldAlertNoData,
  shouldSuppressNotification,
  isEscalationSuppressed,
  collectSnoozedUserIds,
  responseProtocolSnippet,
} = require('./alertLogic');

// ── Build alert copy ───────────────────────────────────────────────
function buildAlertFromGlucose(value, userName, type) {
  const configs = {
    urgent_low: {
      severity: 'critical',
      title: `🚨 Very Low — ${userName}`,
      message: `${userName}'s glucose reading is ${value} mg/dL. You may want to check in with them.`,
    },
    low: {
      severity: 'urgent',
      title: `📉 Low Reading — ${userName}`,
      message: `${userName}'s glucose is ${value} mg/dL (below their range). You may want to check in.`,
    },
    high: {
      severity: 'warning',
      title: `📈 High Reading — ${userName}`,
      message: `${userName}'s glucose is ${value} mg/dL (above their range).`,
    },
    urgent_high: {
      severity: 'urgent',
      title: `🚨 Very High — ${userName}`,
      message: `${userName}'s glucose is ${value} mg/dL. You may want to check in with them.`,
    },
    rapid_drop: {
      severity: 'urgent',
      title: `⬇️ Dropping Fast — ${userName}`,
      message: `${userName}'s glucose is dropping quickly (now ${value} mg/dL).`,
    },
    rapid_rise: {
      severity: 'warning',
      title: `⬆️ Rising Fast — ${userName}`,
      message: `${userName}'s glucose is rising quickly (now ${value} mg/dL).`,
    },
    predicted_low: {
      severity: 'urgent',
      title: `Heads up — ${userName} may go low soon`,
      message: `${userName}'s glucose is ${value} mg/dL and falling steadily. Projected to go below range within ~${PREDICT_HORIZON_MIN} minutes.`,
    },
    predicted_high: {
      severity: 'warning',
      title: `Heads up — ${userName} is trending high`,
      message: `${userName}'s glucose is ${value} mg/dL and rising steadily. Projected to go above range within ~${PREDICT_HORIZON_MIN} minutes.`,
    },
    no_data: {
      severity: 'warning',
      title: `No readings — ${userName}`,
      message: `No glucose readings from ${userName} in over 45 minutes. This could be a sensor gap or connection issue.`,
    },
  };
  return configs[type] || { severity: 'info', title: 'Notification', message: `Glucose reading: ${value} mg/dL` };
}

// ── Triage context ──────────────────────────────────────────────
/**
 * Build a one-line situational context for an alert so members get a
 * decision-ready push instead of a bare number, e.g.:
 * "3rd low today · falling for 35 min (was 148)".
 * Deterministic (no LLM) — alerts are time-critical.
 */
async function buildTriageContext(userId, alertType, glucoseValue) {
  try {
    const parts = [];
    const isLowType = ['low', 'urgent_low', 'rapid_drop', 'predicted_low'].includes(alertType);
    const isHighType = ['high', 'urgent_high', 'rapid_rise', 'predicted_high'].includes(alertType);

    // Nth occurrence today (same alert family)
    if (isLowType || isHighType) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const familyTypes = isLowType
        ? ['low', 'urgent_low', 'predicted_low']
        : ['high', 'urgent_high', 'predicted_high'];
      const todayCount = await Alert.countDocuments({
        userId,
        type: { $in: familyTypes },
        createdAt: { $gte: startOfDay },
      });
      const nth = todayCount + 1; // this alert isn't saved yet
      if (nth > 1) {
        const ord = nth === 2 ? '2nd' : nth === 3 ? '3rd' : `${nth}th`;
        parts.push(`${ord} ${isLowType ? 'low' : 'high'} today`);
      }
    }

    // Trend duration: how long has glucose been moving in this direction?
    const readings = await GlucoseReading.find({
      userId,
      timestamp: { $gte: new Date(Date.now() - 90 * 60 * 1000) },
    }).sort({ timestamp: -1 }).limit(20).lean();

    if (readings.length >= 3) {
      const dir = isLowType ? -1 : isHighType ? 1 : 0;
      if (dir !== 0) {
        let spanStart = readings[0];
        for (let i = 1; i < readings.length; i++) {
          const delta = readings[i - 1].value - readings[i].value; // newer - older
          if (dir === -1 && delta > 3) break;  // was rising — fall streak ends
          if (dir === 1 && delta < -3) break;
          spanStart = readings[i];
        }
        const minutes = Math.round((new Date(readings[0].timestamp) - new Date(spanStart.timestamp)) / 60000);
        const moved = Math.abs(readings[0].value - spanStart.value);
        if (minutes >= 20 && moved >= 20) {
          parts.push(`${dir === -1 ? 'falling' : 'rising'} for ${minutes} min (was ${spanStart.value})`);
        }
      }
    }

    // Treatment context for lows — has anything been logged recently?
    if (isLowType) {
      try {
        const TreatmentEvent = require('../models/TreatmentEvent');
        const recentTreatment = await TreatmentEvent.findOne({
          userId,
          type: 'carbs',
          timestamp: { $gte: new Date(Date.now() - 30 * 60 * 1000) },
        }).sort({ timestamp: -1 }).lean();
        if (recentTreatment) {
          const mins = Math.round((Date.now() - new Date(recentTreatment.timestamp).getTime()) / 60000);
          parts.push(`carbs logged ${mins < 1 ? 'just now' : `${mins} min ago`}`);
        } else {
          parts.push('no treatment logged');
        }
      } catch (e) { /* context is best-effort */ }
    }

    return parts.length > 0 ? parts.join(' · ') : null;
  } catch (err) {
    console.error('[AlertChecker] Triage context error:', err.message);
    return null;
  }
}

// ── Sustained high check ───────────────────────────────────────────
/**
 * Returns true if glucose has been continuously above `threshold`
 * for at least `delayMinutes` based on stored readings.
 */
async function isSustainedHigh(userId, threshold, delayMinutes) {
  if (!delayMinutes || delayMinutes <= 0) return true; // no delay = immediate

  const since = new Date(Date.now() - delayMinutes * 60 * 1000);
  const readings = await GlucoseReading.find({
    userId,
    timestamp: { $gte: since },
  }).sort({ timestamp: 1 }); // oldest first

  // Need at least 2 readings in the window to confirm sustained
  if (readings.length < 2) return false;

  // Every reading in the window must be above the threshold
  return readings.every(r => r.value > threshold);
}

// ── Create-or-return-existing (audit P1-5) ─────────────────────────
// Saves a new alert; if the (userId, type, readingTimestamp) unique
// index rejects it as a duplicate of the same triggering reading,
// returns the alert that won the race instead of a second alert.
async function saveAlertUnique(alert) {
  try {
    await alert.save();
    return alert;
  } catch (err) {
    if (err && err.code === 11000 && alert.readingTimestamp) {
      const existing = await Alert.findOne({
        userId: alert.userId,
        type: alert.type,
        readingTimestamp: alert.readingTimestamp,
      });
      if (existing) return existing;
    }
    throw err;
  }
}

// ── Main function ──────────────────────────────────────────────────
/**
 * Evaluate a glucose value and create / notify if thresholds breached.
 * @param {string} userId   The warrior's _id
 * @param {number} glucoseValue  mg/dL
 * @returns {object|null}  The created Alert doc, or null if no alert needed.
 */
async function checkGlucoseAlert(userId, glucoseValue) {
  try {
    const user = await User.findById(userId).select('name profileEmoji settings timezone');
    if (!user) return null;

    const userName = user.name || 'User';
    const low  = user.settings?.lowThreshold  || ALERT_THRESHOLDS.low;
    const high = user.settings?.highThreshold || ALERT_THRESHOLDS.high;

    // Retire open glucose-state alerts this reading has cleared: the
    // low alert from earlier must not still be sitting on the home
    // page once she is back at 293. Until now nothing retired a
    // recovered alert except manual resolve and a 2-hour expiry the
    // list endpoint only applied to unacknowledged alerts, so an
    // acknowledged low bannered Today indefinitely. Quiet on purpose:
    // no push and no timeline message; the alert stays in history as
    // resolved, with the time it cleared. Best-effort: a failure here
    // never blocks alert creation.
    try {
      const open = await Alert.find({
        userId,
        status: { $in: ['active', 'acknowledged'] },
        type: { $in: ['low', 'urgent_low', 'high', 'urgent_high'] },
      });
      for (const stale of open) {
        if (!alertConditionCleared(stale.type, glucoseValue, low, high)) continue;
        stale.status = 'resolved';
        stale.resolvedAt = new Date();
        stale.resolvedBy = 'auto_recovered';
        if (stale.escalation) stale.escalation.nextEscalationAt = null;
        await stale.save();
      }
    } catch (e) { /* recovery sweep is best-effort */ }

    // Determine alert type (threshold classification lives in alertLogic.js)
    let alertType = classifyGlucoseAlert(glucoseValue, low, high);

    // For standard highs, check if the warrior has a delay requirement.
    // If so, only create the alert if glucose has been sustained above their threshold.
    if (alertType === 'high') {
      const warriorDelay = user.settings?.highAlertDelay || 0;
      if (warriorDelay > 0) {
        const sustained = await isSustainedHigh(userId, high, warriorDelay);
        if (!sustained) {
          // Not sustained long enough — skip this alert entirely
          alertType = null;
        }
      }
    }

    // Check for rapid changes
    if (!alertType) {
      const prevReading = await GlucoseReading.findOne({
        userId,
        timestamp: { $gte: new Date(Date.now() - 20 * 60 * 1000) },
      }).sort({ timestamp: -1 }).skip(1);

      if (prevReading) {
        const diff = glucoseValue - prevReading.value;
        if (diff <= -ALERT_THRESHOLDS.rapid_change) alertType = 'rapid_drop';
        else if (diff >= ALERT_THRESHOLDS.rapid_change) alertType = 'rapid_rise';
      }
    }

    // Predictive low: in range now, but falling steadily toward the low
    // threshold. Simple linear projection over the last 30 min of readings.
    let projectedMinutes = null;
    if (!alertType && glucoseValue > low) {
      const projection = await projectThresholdCrossing(userId, glucoseValue, low, 'down');
      if (projection && projection.minutesToCross <= PREDICT_HORIZON_MIN) {
        alertType = 'predicted_low';
        projectedMinutes = projection.minutesToCross;
      }
    }

    // Predictive high: mirror of predicted low — rising steadily toward high
    if (!alertType && glucoseValue < high) {
      const projection = await projectThresholdCrossing(userId, glucoseValue, high, 'up');
      if (projection && projection.minutesToCross <= PREDICT_HORIZON_MIN) {
        alertType = 'predicted_high';
        projectedMinutes = projection.minutesToCross;
      }
    }

    if (!alertType) return null;

    // Anti-spam: skip if same type alert active within 30 min
    const recentAlert = await Alert.findOne({
      userId,
      type: alertType,
      status: { $in: ['active', 'acknowledged'] },
      createdAt: { $gte: new Date(Date.now() - ANTI_SPAM_WINDOW_MS) },
    });
    if (recentAlert) return recentAlert;

    // A claimed routine high stays quiet for longer than the 30-minute window.
    if (CLAIMED_QUIET_TYPES.includes(alertType)) {
      const claimed = await Alert.findOne({
        userId,
        type: alertType,
        status: 'acknowledged',
        createdAt: { $gte: new Date(Date.now() - CLAIMED_QUIET_WINDOW_MS) },
      });
      if (claimed) return claimed;
    }

    // The reading that triggered this alert, for the uniqueness key.
    // Callers pass only a value, so use the newest stored reading's
    // timestamp; best-effort (null keeps the alert outside the index).
    let readingTimestamp = null;
    try {
      const latestReading = await GlucoseReading.findOne({ userId }).sort({ timestamp: -1 }).select('timestamp');
      if (latestReading?.timestamp) readingTimestamp = new Date(latestReading.timestamp);
    } catch (e) { /* uniqueness key is best-effort */ }

    // Build alert
    const alertConfig = buildAlertFromGlucose(glucoseValue, userName, alertType);
    if (alertType === 'predicted_low' && projectedMinutes != null) {
      alertConfig.message = `${userName}'s glucose is ${glucoseValue} mg/dL and falling steadily. Projected to go below range in ~${projectedMinutes} minutes.`;
    }
    if (alertType === 'predicted_high' && projectedMinutes != null) {
      alertConfig.message = `${userName}'s glucose is ${glucoseValue} mg/dL and rising steadily. Projected to go above range in ~${projectedMinutes} minutes.`;
    }

    // Enrich with situational context so members can triage from the push alone
    const triage = await buildTriageContext(userId, alertType, glucoseValue);
    if (triage) {
      alertConfig.message += ` — ${triage}.`;
    }

    // Find circle members to notify
    const circleMembers = await CareCircle.find({
      ownerId: userId,
      status: 'active',  // skip 'paused' members
      $or: [
        { 'permissions.receiveLowAlerts': true },
        { 'permissions.receiveHighAlerts': true },
      ],
    }).populate('memberId', 'name profileEmoji settings');

    const isLowType  = ['low', 'urgent_low', 'rapid_drop', 'predicted_low'].includes(alertType);
    const isHighType = ['high', 'urgent_high', 'rapid_rise', 'predicted_high'].includes(alertType);

    // Each member may have their own alert thresholds and high-alert delay.
    // Only notify them if the glucose value actually breaches THEIR thresholds
    // and (for highs) has been sustained long enough per THEIR delay setting.
    const membersToNotify = [];
    for (const m of circleMembers) {
      // Check permission toggles first
      if (isLowType && !m.permissions.receiveLowAlerts) continue;
      if (isHighType && !m.permissions.receiveHighAlerts) continue;

      // Quiet mode: member only wants critical/urgent pushes — routine
      // warnings are summarized in their 7 AM overnight report instead
      if (m.memberId?.settings?.quietMode &&
          !['critical', 'urgent'].includes(alertConfig.severity)) continue;

      // Now check against the member's personal thresholds
      const memberLow  = m.memberId?.settings?.lowThreshold  || ALERT_THRESHOLDS.low;
      const memberHigh = m.memberId?.settings?.highThreshold || ALERT_THRESHOLDS.high;

      // Urgent levels always notify (safety-critical)
      if (glucoseValue <= ALERT_THRESHOLDS.urgent_low) { membersToNotify.push(m); continue; }
      if (glucoseValue >= ALERT_THRESHOLDS.urgent_high) { membersToNotify.push(m); continue; }

      // Rapid changes and predicted crossings always notify if permission is on
      if (['rapid_drop', 'rapid_rise', 'predicted_low', 'predicted_high'].includes(alertType)) { membersToNotify.push(m); continue; }

      // Standard low — immediate, check member's threshold
      if (isLowType && glucoseValue < memberLow) { membersToNotify.push(m); continue; }

      // Standard high — check member's threshold AND their personal delay
      if (isHighType && glucoseValue > memberHigh) {
        const memberDelay = m.memberId?.settings?.highAlertDelay || 0;
        if (memberDelay > 0) {
          const sustained = await isSustainedHigh(userId, memberHigh, memberDelay);
          if (!sustained) continue; // not sustained long enough for this member
        }
        membersToNotify.push(m);
        continue;
      }
    }

    // ── Escalation ladder (urgent alerts only) ──
    // Tier now: warrior + primary responders. Tier +10 min: everyone else.
    // If the warrior has designated NO primary responders, everyone is
    // notified immediately (preserves pre-ladder behavior — safety first).
    const isUrgent = ['urgent_low', 'urgent_high'].includes(alertType);
    const primaries = membersToNotify.filter((m) => m.responderTier === 'primary');
    const useLadder = isUrgent && primaries.length > 0 && primaries.length < membersToNotify.length;

    const immediateMembers = useLadder ? primaries : membersToNotify;
    const deferredExists   = useLadder;

    const notifiedMembers = immediateMembers.map((m) => ({
      userId: m.memberId._id,
      userName: m.memberId.name || m.memberName,
      notifiedAt: new Date(),
    }));

    const alert = new Alert({
      userId,
      userName,
      type: alertType,
      severity: alertConfig.severity,
      title: alertConfig.title,
      message: alertConfig.message,
      glucoseValue,
      readingTimestamp,
      notifiedMembers,
      status: 'active',
      escalation: deferredExists
        ? {
            level: 1,
            nextEscalationAt: new Date(escalationDueAt(Date.now())),
            history: [{ level: 1, at: new Date(), notifiedCount: notifiedMembers.length }],
          }
        : { level: 2, nextEscalationAt: null, history: [] },
    });
    const savedAlert = await saveAlertUnique(alert);
    if (savedAlert !== alert) {
      // The same triggering reading already produced this alert (a
      // concurrent check won the race): return it without re-notifying.
      return savedAlert;
    }
    // Privacy-safe analytics (overhaul C6): count the new alert by
    // coarse family only — never the glucose value. Fire-and-forget.
    trackAnalytics(ANALYTICS_EVENTS.ALERT_CREATED, { family: alertFamilyForType(alertType) });

    // Do not post glucose alerts into direct chat threads.
    // Alerts should live in the Alerts area only, not inside 1:1 DMs.

    // ── Notification suppression (Wave 3a) ──
    // The alert above is created and listed in-app regardless; only the
    // PUSH list is filtered, per recipient. Snooze is stored per alert on
    // Alert.snoozedBy ({ userId, snoozedUntil }) — the app snoozes a
    // single alert, never a type — so a snooze in force on a recent
    // same-type alert suppresses pushes to that same user for later
    // alerts of the type until it lapses. Quiet hours and the warrior's
    // own lowAlerts/highAlerts toggles are applied by the same pure
    // predicate. Urgent-low is never suppressed (alertLogic).
    let snoozedUserIds = new Set();
    try {
      const snoozedAlerts = await Alert.find({
        userId,
        type: alertType,
        status: { $in: ['active', 'acknowledged'] },
        'snoozedBy.snoozedUntil': { $gt: new Date() },
      }).select('snoozedBy').lean();
      snoozedUserIds = collectSnoozedUserIds(snoozedAlerts, Date.now());
    } catch (e) { /* suppression is best-effort — fail open and notify */ }

    // Push notifications (respects glucoseAlerts pref + suppression above)
    const memberUserIds = notifiedMembers.map((m) => m.userId.toString());
    const allNotifyIds  = [userId.toString(), ...memberUserIds];
    const pushNowMs = Date.now();
    const pushIds = allNotifyIds.filter((id) => !shouldSuppressNotification({
      alertType,
      glucoseValue,
      recipientId: id,
      isWarrior: id === userId.toString(),
      snoozedUserIds,
      warriorSettings: user.settings,
      quietHours: user.settings?.quietHours,
      timezone: user.timezone,
      nowMs: pushNowMs,
    }));
    if (pushIds.length < allNotifyIds.length) {
      console.log(`[AlertChecker] Push suppressed for ${allNotifyIds.length - pushIds.length} recipient(s) (snooze / quiet hours / warrior toggles)`);
    }
    if (pushIds.length > 0) {
      sendPushToUsersFiltered(pushIds, alertConfig.title, alertConfig.message, {
        alertId: alert._id.toString(),
        type: 'alert',
        severity: alertConfig.severity,
      }, 'glucoseAlerts').catch((err) => console.error('[Push] Alert notify error:', err));
    }

    // Force a watch complication refresh for urgent situations — bypasses the
    // routine push budget so predicted lows/rapid changes show up immediately
    if (['critical', 'urgent'].includes(alertConfig.severity)) {
      const { sendComplicationUpdate } = require('../services/complicationPush');
      sendComplicationUpdate(userId, { forceKind: 'urgent' })
        .catch((err) => console.error('[ComplicationPush] Alert-triggered push error:', err.message));
    }

    // Do not log glucose values — server logs are not a health record.
    console.log(`[AlertChecker] Created ${alertType} alert for user ${userId}${deferredExists ? ' — ladder armed, escalates in 10 min if unacknowledged' : ''}`);
    return alert;
  } catch (err) {
    console.error(`[AlertChecker] Error for user ${userId}:`, err.message);
    return null;
  }
}

// ── Predictive threshold projection ─────────────────────────────
/**
 * Linear projection: is this user moving steadily enough to cross the given
 * threshold soon? Requires ≥4 readings in the last 30 min, monotonic movement
 * in `direction` ('down'|'up'), and an average rate ≥ PREDICT_MIN_SLOPE
 * mg/dL per minute.
 * @returns {{ minutesToCross: number }|null}
 */
async function projectThresholdCrossing(userId, currentValue, threshold, direction) {
  const readings = await GlucoseReading.find({
    userId,
    timestamp: { $gte: new Date(Date.now() - PREDICT_WINDOW_MS) },
  }).sort({ timestamp: 1 }).lean();

  // The projection math itself is a pure predicate in alertLogic.js.
  return computeProjection(readings, currentValue, threshold, direction);
}

// ── Escalation ladder processor ───────────────────────────────────
/**
 * Finds unacknowledged urgent alerts whose escalation timer has elapsed and
 * notifies the remaining (standard-tier) circle members. Runs on a cron.
 */
async function escalateAlerts() {
  try {
    const due = await Alert.find({
      status: 'active',
      'escalation.level': 1,
      'escalation.nextEscalationAt': { $ne: null, $lte: new Date() },
    });

    for (const alert of due) {
      // Defensive re-check of the due predicate (mirrors the query above;
      // the pure predicate lives in alertLogic.js and is unit-tested).
      if (!shouldEscalate(alert, Date.now())) continue;

      // Wave 3a suppression hold: while this alert carries an active
      // snooze, or the warrior is in quiet hours, the escalation does not
      // notify — and the ladder does not advance either (level and
      // nextEscalationAt stay untouched, so the first tick after the
      // hold lifts escalates normally). Urgent-low is never held.
      let warrior = null;
      try {
        warrior = await User.findById(alert.userId).select('settings timezone responseProtocol');
      } catch (e) { /* best-effort: on lookup failure, escalate as before */ }
      if (isEscalationSuppressed({
        alertType: alert.type,
        snoozedBy: alert.snoozedBy,
        quietHours: warrior?.settings?.quietHours,
        timezone: warrior?.timezone,
        nowMs: Date.now(),
      })) continue;
      const alreadyNotified = new Set(alert.notifiedMembers.map((m) => m.userId.toString()));

      const isLowType = ['urgent_low', 'low', 'rapid_drop', 'predicted_low'].includes(alert.type);
      const circleMembers = await CareCircle.find({
        ownerId: alert.userId,
        status: 'active',
        memberId: { $ne: null },
        ...(isLowType
          ? { 'permissions.receiveLowAlerts': true }
          : { 'permissions.receiveHighAlerts': true }),
      }).populate('memberId', 'name');

      const newMembers = circleMembers.filter(
        (m) => m.memberId && !alreadyNotified.has(m.memberId._id.toString())
      );

      alert.escalation.level = 2;
      alert.escalation.nextEscalationAt = null;
      alert.escalation.history.push({ level: 2, at: new Date(), notifiedCount: newMembers.length });

      for (const m of newMembers) {
        alert.notifiedMembers.push({
          userId: m.memberId._id,
          userName: m.memberId.name || m.memberName,
          notifiedAt: new Date(),
        });
      }
      await alert.save();

      if (newMembers.length > 0) {
        const ids = newMembers.map((m) => m.memberId._id.toString());
        // The warrior's response protocol rides along on escalation
        // pushes only (audit P2-9) — routine alert pushes stay terse.
        const protocol = responseProtocolSnippet(warrior?.responseProtocol);
        sendPushToUsersFiltered(
          ids,
          `Escalated — ${alert.userName} needs a check-in`,
          `${alert.message} No one has responded yet.${protocol ? ` Protocol: ${protocol}` : ''}`,
          { alertId: alert._id.toString(), type: 'alert', severity: 'critical' },
          'glucoseAlerts'
        ).catch((err) => console.error('[Escalation] Push error:', err));
        console.log(`[Escalation] Alert ${alert._id} escalated to full circle (${newMembers.length} more notified)`);
      }
    }
  } catch (err) {
    console.error('[Escalation] Processor error:', err.message);
  }
}

// ── No-data watchdog ─────────────────────────────────────────────
/**
 * Alerts the circle when a CGM-connected warrior stops producing readings.
 * Suppressed while the warrior's sensorStatus is active (warmup, charging…)
 * so expected gaps don't page anyone.
 */
async function checkNoDataAlerts() {
  try {
    const users = await User.find({
      $or: [
        { 'dexcom.connected': true },
        { 'dexcomShare.connected': true },
        { 'nightscout.connected': true },
      ],
    }).select('name settings sensorStatus');

    const now = Date.now();

    for (const user of users) {
      const latest = await GlucoseReading.findOne({ userId: user._id })
        .sort({ timestamp: -1 }).select('timestamp').lean();

      // No-data decision — sensor-status suppression, the 45-minute gap,
      // and the 24-hour staleness cap — is a pure predicate in
      // alertLogic.js. (Previously the sensor check ran before this query;
      // the alert decision for every input is identical.)
      if (!shouldAlertNoData(
        { latestTimestamp: latest?.timestamp, sensorUntil: user.sensorStatus?.until },
        now
      )) continue;

      const age = now - new Date(latest.timestamp).getTime();

      // Anti-spam: one no_data alert per 2 hours
      const recent = await Alert.findOne({
        userId: user._id,
        type: 'no_data',
        createdAt: { $gte: new Date(now - NO_DATA_DEDUPE_WINDOW_MS) },
      });
      if (recent) continue;

      const userName = user.name || 'User';
      const config = buildAlertFromGlucose(null, userName, 'no_data');

      const circleMembers = await CareCircle.find({
        ownerId: user._id,
        status: 'active',
        memberId: { $ne: null },
        'permissions.receiveLowAlerts': true,
      }).populate('memberId', 'name');

      const notifiedMembers = circleMembers.map((m) => ({
        userId: m.memberId._id,
        userName: m.memberId.name || m.memberName,
        notifiedAt: new Date(),
      }));

      const alert = new Alert({
        userId: user._id,
        userName,
        type: 'no_data',
        severity: config.severity,
        title: config.title,
        message: config.message,
        glucoseValue: null,
        readingTimestamp: latest?.timestamp ? new Date(latest.timestamp) : null,
        notifiedMembers,
        status: 'active',
        escalation: { level: 2, nextEscalationAt: null, history: [] },
      });
      const savedAlert = await saveAlertUnique(alert);
      if (savedAlert !== alert) continue; // same stale reading already alerted

      // No-data pushes are deliberately exempt from snooze / quiet-hours /
      // warrior-toggle suppression (Wave 3a): a dead sensor at night is
      // exactly what this watchdog is for.
      const notifyIds = [user._id.toString(), ...notifiedMembers.map((m) => m.userId.toString())];
      sendPushToUsersFiltered(notifyIds, config.title, config.message, {
        alertId: alert._id.toString(),
        type: 'alert',
        severity: config.severity,
      }, 'glucoseAlerts').catch((err) => console.error('[NoData] Push error:', err));

      console.log(`[NoData] Created no_data alert for ${user._id} (last reading ${Math.round(age / 60000)} min ago)`);
    }
  } catch (err) {
    console.error('[NoData] Watchdog error:', err.message);
  }
}

// ── Cron wiring ────────────────────────────────────────────────
function startAlertJobs() {
  cron.schedule('*/2 * * * *', escalateAlerts);      // escalation ladder — every 2 min
  cron.schedule('*/10 * * * *', checkNoDataAlerts);  // signal-gap watchdog — every 10 min
  console.log('⏱  Alert jobs started (escalation every 2 min, no-data watchdog every 10 min)');
}

module.exports = { checkGlucoseAlert, startAlertJobs, escalateAlerts, checkNoDataAlerts };
