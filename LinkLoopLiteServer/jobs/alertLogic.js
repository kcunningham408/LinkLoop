/**
 * alertLogic.js
 * Pure decision predicates for the alert engine, extracted mechanically
 * from jobs/alertChecker.js so the load-bearing rules can be unit-tested
 * without a database. Every constant and comparison here is byte-for-byte
 * the logic alertChecker.js previously inlined — no threshold, timing,
 * or ordering changes. alertChecker.js imports these and keeps doing all
 * I/O (Mongoose queries, push sends, cron wiring) itself.
 */

// ── Thresholds (formerly alertChecker.js) ─────────────────────────────
const ALERT_THRESHOLDS = {
  urgent_low: 54,
  low: 70,
  high: 250,
  urgent_high: 300,
  rapid_change: 50, // mg/dL in 15 min
};

// Escalation ladder timing (urgent alerts only)
const ESCALATION_DELAY_MS = 10 * 60 * 1000;   // 10 min unacknowledged → next tier
// No-data watchdog
const NO_DATA_AFTER_MS    = 45 * 60 * 1000;   // alert when no readings for 45 min
const NO_DATA_MAX_AGE_MS  = 24 * 60 * 60 * 1000; // but not for accounts idle >24h
const NO_DATA_DEDUPE_WINDOW_MS = 2 * 60 * 60 * 1000; // one no_data alert per 2 hours
// Anti-spam for threshold alerts: same type active within 30 min dedupes
const ANTI_SPAM_WINDOW_MS = 30 * 60 * 1000;
// Once a circle member has claimed ("I've got this") a routine high alert,
// the same type stays quiet for longer so the circle is not re-notified for
// a high someone is already handling. Lows and urgent highs are never held
// back this way: they keep the short window.
const CLAIMED_QUIET_WINDOW_MS = 3 * 60 * 60 * 1000;
const CLAIMED_QUIET_TYPES = ['high', 'predicted_high', 'rapid_rise'];
// Predictive low/high
const PREDICT_WINDOW_MS   = 30 * 60 * 1000;   // look back 30 min
const PREDICT_HORIZON_MIN = 20;               // warn if low projected within 20 min
const PREDICT_MIN_SLOPE   = 1.0;              // mg/dL per minute of fall required

/**
 * Threshold classification, in the exact order alertChecker.js applied it:
 * urgent-low first, then low, then urgent-high, then high.
 * @returns {'urgent_low'|'low'|'urgent_high'|'high'|null}
 */
function classifyGlucoseAlert(glucoseValue, low, high) {
  if (glucoseValue == null || glucoseValue === "") return null;
  const value = Number(glucoseValue);
  if (!Number.isFinite(value)) return null;
  if (value <= ALERT_THRESHOLDS.urgent_low) return 'urgent_low';
  if (value < low) return 'low';
  if (value >= ALERT_THRESHOLDS.urgent_high) return 'urgent_high';
  if (value > high) return 'high';
  return null;
}

/**
 * Anti-spam window check, mirroring the alertChecker query
 * `createdAt: { $gte: new Date(now - ANTI_SPAM_WINDOW_MS) }`.
 */
function isWithinAntiSpamWindow(createdAt, nowMs, windowMs = ANTI_SPAM_WINDOW_MS) {
  return new Date(createdAt).getTime() >= nowMs - windowMs;
}

/** When an urgent alert created at `createdMs` becomes due to escalate. */
function escalationDueAt(createdMs) {
  return createdMs + ESCALATION_DELAY_MS;
}

/**
 * Escalation due predicate, mirroring the escalateAlerts query:
 * status 'active', escalation level 1, nextEscalationAt set and <= now.
 * `alertLike` is any object with { status, escalation: { level, nextEscalationAt } }.
 */
function shouldEscalate(alertLike, nowMs) {
  const next = alertLike && alertLike.escalation ? alertLike.escalation.nextEscalationAt : null;
  return Boolean(alertLike)
    && alertLike.status === 'active'
    && alertLike.escalation != null
    && alertLike.escalation.level === 1
    && next != null
    && new Date(next).getTime() <= nowMs;
}

/**
 * No-data watchdog decision, combining the two checks checkNoDataAlerts
 * applied inline: an active sensorStatus suppresses the alert, and the
 * latest reading's age must be at least NO_DATA_AFTER_MS (45 min) but no
 * more than NO_DATA_MAX_AGE_MS (24 h). No latest reading → no alert.
 */
function shouldAlertNoData(input, nowMs) {
  const { latestTimestamp, sensorUntil } = input || {};
  if (sensorUntil && new Date(sensorUntil).getTime() > nowMs) return false;
  if (!latestTimestamp) return false;
  const age = nowMs - new Date(latestTimestamp).getTime();
  return age >= NO_DATA_AFTER_MS && age <= NO_DATA_MAX_AGE_MS;
}

/**
 * Predictive projection math, ported verbatim from
 * alertChecker.projectThresholdCrossing minus its Mongoose query.
 * `readings` must be sorted oldest-first, each { value, timestamp }.
 * Requires ≥4 readings, monotonic movement in `direction` ('down'|'up')
 * with at least 3 strictly-moving steps, a window of at least 10 minutes,
 * and an average rate ≥ PREDICT_MIN_SLOPE mg/dL per minute.
 * @returns {{ minutesToCross: number }|null}
 */
function computeProjection(readings, currentValue, threshold, direction) {
  if (!Array.isArray(readings) || readings.length < 4) return null;
  if (!Number.isFinite(currentValue) || !Number.isFinite(threshold)) return null;
  if (readings.some((r) => !r || !Number.isFinite(r.value))) return null;
  if (readings.some((r) => !Number.isFinite(new Date(r.timestamp).getTime()))) return null;

  // Monotonic movement check — every consecutive delta must match the
  // direction, with at least 3 strictly-moving steps (avoids noise)
  const sign = direction === 'down' ? -1 : 1;
  let movingSteps = 0;
  for (let i = 1; i < readings.length; i++) {
    const delta = readings[i].value - readings[i - 1].value;
    if (delta * sign < -2) return null;   // meaningful reversal — not steady
    if (delta * sign > 0) movingSteps++;
  }
  if (movingSteps < 3) return null;

  // Average slope across the window (mg/dL per minute, positive = toward threshold)
  const first = readings[0];
  const last  = readings[readings.length - 1];
  const minutes = (new Date(last.timestamp) - new Date(first.timestamp)) / 60000;
  if (minutes < 10) return null;          // window too short to trust
  const slope = ((last.value - first.value) * sign) / minutes;
  if (slope < PREDICT_MIN_SLOPE) return null;

  const distance = (threshold - currentValue) * sign;
  const minutesToCross = distance / slope;
  if (minutesToCross <= 0) return null;   // already crossed — regular alert handles it
  return { minutesToCross: Math.round(minutesToCross) };
}

// ── Notification suppression (Wave 3a: snooze, quiet hours, toggles) ──
// These predicates decide only whether a push NOTIFICATION is sent for an
// alert that has already been created. They never affect classification,
// thresholds, escalation timing, or the in-app alert record. One rule is
// absolute: urgent-low (type 'urgent_low', or any reading ≤54 mg/dL) is
// NEVER suppressed — not by snooze, not by quiet hours, not by toggles.

const LOW_FAMILY_TYPES = ['low', 'urgent_low', 'rapid_drop', 'predicted_low'];
const HIGH_FAMILY_TYPES = ['high', 'urgent_high', 'rapid_rise', 'predicted_high'];
// Types quiet hours may suppress: routine low/high and their predictions.
// Rapid-change alerts still push during quiet hours; urgent types follow
// their own rules (urgent_low never suppressed; urgent_high only via
// snooze, the warrior's highAlerts toggle, or the escalation hold).
const QUIET_HOURS_TYPES = ['low', 'high', 'predicted_low', 'predicted_high'];

function isUrgentLow(alertType, glucoseValue) {
  if (alertType === 'urgent_low') return true;
  return glucoseValue != null && glucoseValue <= ALERT_THRESHOLDS.urgent_low;
}

/**
 * Is a snooze still in force at `nowMs`? Accepts a snoozedUntil value
 * (Date / ISO string / ms), one snooze entry { snoozedUntil }, or an
 * array of entries (Alert.snoozedBy). In force strictly while
 * snoozedUntil > now — at the exact expiry instant it has lapsed.
 */
function isSnoozeActive(snooze, nowMs) {
  if (!snooze) return false;
  if (Array.isArray(snooze)) return snooze.some((entry) => isSnoozeActive(entry, nowMs));
  const until = (snooze instanceof Date || typeof snooze === 'string' || typeof snooze === 'number')
    ? snooze
    : snooze.snoozedUntil;
  if (until == null) return false;
  const ms = new Date(until).getTime();
  return Number.isFinite(ms) && ms > nowMs;
}

/**
 * Set of user-id strings with an active snooze across the given alert-like
 * docs ({ snoozedBy: [{ userId, snoozedUntil }] }). Callers pass recent
 * alerts of one type for one warrior; the result scopes suppression to
 * exactly the users who snoozed.
 */
function collectSnoozedUserIds(alerts, nowMs) {
  const ids = new Set();
  for (const alert of Array.isArray(alerts) ? alerts : []) {
    const snoozedBy = alert && Array.isArray(alert.snoozedBy) ? alert.snoozedBy : [];
    for (const entry of snoozedBy) {
      if (entry && entry.userId != null && isSnoozeActive(entry, nowMs)) {
        ids.add(String(entry.userId));
      }
    }
  }
  return ids;
}

/** "HH:MM" (00:00–23:59) → minutes since midnight, or null if malformed. */
function parseHHMM(value) {
  if (typeof value !== 'string') return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Minutes since midnight for `nowMs` in an IANA timezone, via Intl (the
// same mechanism routes/alerts.js uses for its Night Watch achievement).
// Falls back to the schema-default timezone, then to null (never quiet).
function localMinutesOfDay(nowMs, timezone) {
  for (const tz of [timezone, 'America/New_York']) {
    if (!tz) continue;
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz,
      }).formatToParts(new Date(nowMs));
      let hour = Number((parts.find((part) => part.type === 'hour') || {}).value);
      const minute = Number((parts.find((part) => part.type === 'minute') || {}).value);
      if (!Number.isFinite(hour) || !Number.isFinite(minute)) continue;
      if (hour === 24) hour = 0; // some ICU builds render midnight as 24
      return hour * 60 + minute;
    } catch (e) { /* unknown timezone — try the fallback */ }
  }
  return null;
}

/**
 * Is `nowMs` inside the quiet-hours window? The window is [start, end)
 * in the warrior's timezone; start > end wraps past midnight (the normal
 * case, e.g. 22:00–07:00). Disabled, malformed, or empty (start === end)
 * windows are never quiet.
 */
function isInQuietHours(quietHours, nowMs, timezone) {
  if (!quietHours || quietHours.enabled !== true) return false;
  const start = parseHHMM(quietHours.start);
  const end = parseHHMM(quietHours.end);
  if (start == null || end == null || start === end) return false;
  const t = localMinutesOfDay(nowMs, timezone);
  if (t == null) return false;
  return start < end ? (t >= start && t < end) : (t >= start || t < end);
}

/**
 * Per-recipient push-suppression decision for a newly created alert.
 * The alert itself is always created and listed in-app; this only gates
 * the push. Rules, in order:
 *   1. no_data never suppresses — a dead sensor at night is exactly what
 *      the watchdog is for.
 *   2. Urgent-low never suppresses (see header).
 *   3. Snooze: only the user who snoozed, only while their snooze is in
 *      force (snoozedUserIds is precomputed per alert type by the caller).
 *   4. Quiet hours: the warrior's household window; suppresses routine
 *      low/high/predicted pushes for every recipient of this warrior's
 *      alerts (members' own settings are a separate, existing layer).
 *   5. Warrior toggles: lowAlerts/highAlerts apply only when the warrior
 *      is the recipient; circle members are never affected by them.
 */
function shouldSuppressNotification(opts) {
  opts = opts || {};
  const {
    alertType, glucoseValue = null, recipientId = null, isWarrior = false,
    snoozedUserIds = null, warriorSettings = null, quietHours = null,
    timezone = null, nowMs,
  } = opts;
  if (!alertType || alertType === 'no_data') return false;
  if (isUrgentLow(alertType, glucoseValue)) return false;

  if (recipientId != null && snoozedUserIds) {
    const ids = snoozedUserIds instanceof Set
      ? snoozedUserIds
      : Array.isArray(snoozedUserIds)
        ? new Set(snoozedUserIds.map(String))
        : null;
    if (ids && ids.has(String(recipientId))) return true;
  }

  if (QUIET_HOURS_TYPES.includes(alertType) && isInQuietHours(quietHours, nowMs, timezone)) {
    return true;
  }

  if (isWarrior && warriorSettings) {
    if (warriorSettings.lowAlerts === false && LOW_FAMILY_TYPES.includes(alertType)) return true;
    if (warriorSettings.highAlerts === false && HIGH_FAMILY_TYPES.includes(alertType)) return true;
  }
  return false;
}

/**
 * Should a due level-1 → level-2 escalation notification be HELD this
 * tick? Holding changes nothing about the ladder: the alert stays at
 * level 1 with its (already past) nextEscalationAt untouched, so the
 * first processor tick after the hold lifts escalates normally with the
 * full remaining circle. Held while the alert itself carries an active
 * snooze (Alert.snoozedBy) or the warrior is in quiet hours. Urgent-low
 * escalations are never held.
 */
function isEscalationSuppressed(opts) {
  opts = opts || {};
  const { alertType, snoozedBy = null, quietHours = null, timezone = null, nowMs } = opts;
  if (!alertType || alertType === 'urgent_low') return false;
  if (isSnoozeActive(snoozedBy, nowMs)) return true;
  if (isInQuietHours(quietHours, nowMs, timezone)) return true;
  return false;
}

/** Trimmed responseProtocol snippet for escalation pushes ('' if unset). */
/**
 * Glucose-state alert types that describe a condition, not an event.
 * Only these can auto-clear on recovery. Predicted and rapid-change
 * alerts describe a trend (a predicted_low fires while the value is
 * still in range), and no_data is a feed problem; those retire by
 * expiry, never by this check.
 */
const STATE_LOW_TYPES = ['low', 'urgent_low'];
const STATE_HIGH_TYPES = ['high', 'urgent_high'];

/**
 * Recovery check for an open glucose-state alert: has the current
 * reading cleared the condition that fired it? A low-family alert
 * clears when the value is back at or above the warrior's low
 * threshold; a high-family alert clears when the value is back at or
 * below the high threshold. The thresholds are the warrior's own
 * settings, the same ones classifyGlucoseAlert fired on.
 */
function alertConditionCleared(alertType, glucoseValue, low, high) {
  const value = Number(glucoseValue);
  if (!Number.isFinite(value)) return false;
  if (STATE_LOW_TYPES.includes(alertType)) return value >= low;
  if (STATE_HIGH_TYPES.includes(alertType)) return value <= high;
  return false;
}

function responseProtocolSnippet(responseProtocol, maxLen = 120) {
  if (typeof responseProtocol !== 'string') return '';
  const limit = Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : 120;
  return responseProtocol.trim().slice(0, limit);
}

module.exports = {
  ALERT_THRESHOLDS,
  ESCALATION_DELAY_MS,
  NO_DATA_AFTER_MS,
  NO_DATA_MAX_AGE_MS,
  NO_DATA_DEDUPE_WINDOW_MS,
  ANTI_SPAM_WINDOW_MS,
  CLAIMED_QUIET_WINDOW_MS,
  CLAIMED_QUIET_TYPES,
  PREDICT_WINDOW_MS,
  PREDICT_HORIZON_MIN,
  PREDICT_MIN_SLOPE,
  classifyGlucoseAlert,
  STATE_LOW_TYPES,
  STATE_HIGH_TYPES,
  alertConditionCleared,
  isWithinAntiSpamWindow,
  escalationDueAt,
  shouldEscalate,
  shouldAlertNoData,
  computeProjection,
  LOW_FAMILY_TYPES,
  HIGH_FAMILY_TYPES,
  QUIET_HOURS_TYPES,
  isUrgentLow,
  isSnoozeActive,
  collectSnoozedUserIds,
  isInQuietHours,
  shouldSuppressNotification,
  isEscalationSuppressed,
  responseProtocolSnippet,
};
