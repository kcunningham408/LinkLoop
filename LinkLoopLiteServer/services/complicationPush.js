/**
 * Complication Push Service — sends APNs `complication` pushes to Apple Watch
 * so the watch-face glucose complication updates the moment the server gets
 * a new reading, instead of waiting for the widget's next timeline refresh.
 *
 * ── How complication pushes work ─────────────────────────────────────
 * • The watch app registers a PushKit token (PKPushType.complication) and
 *   saves it to User.watchComplicationToken via POST /api/push/register-watch.
 * • The push MUST use header `apns-push-type: complication` and topic
 *   `<watch app bundle id>.complication`.
 * • Apple grants roughly **50 complication pushes per device per day**.
 *   Dexcom produces ~288 readings/day, so we CANNOT push every reading.
 *
 * ── Budget strategy (hybrid) ─────────────────────────────────────────
 * The widget already self-refreshes every ~5-15 min (its own timeline), so
 * pushes are reserved for moments that matter:
 *   urgent  — value < 55 mg/dL ............................. always push
 *   event   — range crossing (in↔low, in↔high) or fast trend  push if < 45/day
 *   routine — everything else ... push if < 30/day AND ≥20 min since last push
 * This gives instant updates for dangerous moments and a ~20 min "heartbeat"
 * the rest of the day, while never tripping Apple's throttle.
 */
const axios = require('axios');
const { getAPNsToken } = require('./notificationService');

const WATCH_COMPLICATION_TOPIC = 'com.vibecmd.linkloop.watchkitapp.complication';
const APNS_HOST = process.env.APNS_USE_SANDBOX === 'true'
  ? 'https://api.sandbox.push.apple.com'
  : 'https://api.push.apple.com';

const HARD_CAP = 50;                 // Apple's per-device daily budget
const DAILY_BUDGET = 45;             // our soft cap (safety margin)
const EVENT_RESERVE = 15;            // pushes kept back for events/urgent
const ROUTINE_MIN_INTERVAL_MS = 20 * 60 * 1000;
const ROUTINE_RELAXED_INTERVAL_MS = 35 * 60 * 1000;

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Adaptive routine cadence: when glucose is flat and comfortably mid-range
 * the widget's own timeline refresh is plenty, so we stretch the heartbeat
 * to 35 min and bank the saved pushes for volatile periods later in the day.
 */
function routineIntervalMs(value, trend, low, high) {
  const t = String(trend || '').toLowerCase();
  const moving = t.includes('rising') || t.includes('falling');
  const nearEdge = value < low + 15 || value > high - 20;
  return (moving || nearEdge) ? ROUTINE_MIN_INTERVAL_MS : ROUTINE_RELAXED_INTERVAL_MS;
}

/** Classify a reading relative to the warrior's previous range state. */
function classifyReading(value, trend, prevState, low, high) {
  const state = value < low ? 'low' : value > high ? 'high' : 'in';
  const t = String(trend || '').toLowerCase();
  let kind = 'routine';
  if (value < 55) kind = 'urgent';
  else if (prevState && state !== prevState) kind = 'event';
  else if (t.includes('fast')) kind = 'event';
  return { state, kind };
}

/** Check this recipient's daily budget for a push of the given kind. */
function allowPush(user, kind, minIntervalMs = ROUTINE_MIN_INTERVAL_MS) {
  if (!user || typeof user !== 'object') return false;
  const day = utcDay();
  const cp = user.complicationPush || {};
  const sameDay = cp.day === day;
  const rawCount = sameDay ? Number(cp.count) : 0;
  const count = Number.isFinite(rawCount) ? rawCount : 0;

  if (count >= HARD_CAP) return false;
  if (kind === 'urgent') return true;
  if (kind === 'event') return count < DAILY_BUDGET;

  // routine
  if (count >= DAILY_BUDGET - EVENT_RESERVE) return false;
  if (sameDay && cp.lastPushAt &&
      Date.now() - new Date(cp.lastPushAt).getTime() < minIntervalMs) {
    return false;
  }
  return true;
}

async function sendComplicationAPNs(deviceToken, payload) {
  const authToken = await getAPNsToken();
  if (!authToken) return { ok: false, badToken: false };

  try {
    await axios.post(`${APNS_HOST}/3/device/${deviceToken}`, payload, {
      headers: {
        'apns-topic': WATCH_COMPLICATION_TOPIC,
        'apns-push-type': 'complication',
        'apns-priority': '10',
        // A glucose value is stale after ~5 min — don't queue older pushes
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 300),
        'authorization': `bearer ${authToken}`,
      },
      timeout: 10000,
    });
    return { ok: true, badToken: false };
  } catch (err) {
    const status = err.response?.status;
    const reason = err.response?.data?.reason || err.message;
    console.error(`[ComplicationPush] APNs failed (${status || 'n/a'}): ${reason}`);
    const badToken = status === 410 ||
      ['BadDeviceToken', 'Unregistered', 'ExpiredToken', 'DeviceTokenNotForTopic'].includes(reason);
    return { ok: false, badToken };
  }
}

/**
 * Push the warrior's latest reading to every watch that displays it:
 * the warrior's own watch + all active care-circle members' watches.
 * Call this right after new glucose readings are saved.
 */
async function sendComplicationUpdate(warriorUserId, options = {}) {
  const User = require('../models/User');
  const CareCircle = require('../models/CareCircle');
  const GlucoseReading = require('../models/GlucoseReading');

  const warrior = await User.findById(warriorUserId)
    .select('settings watchComplicationToken complicationPush');
  if (!warrior) return;

  const latest = await GlucoseReading.findOne({ userId: warriorUserId })
    .sort({ timestamp: -1 });
  if (!latest) return;

  const low = warrior.settings?.lowThreshold ?? 70;
  const high = warrior.settings?.highThreshold ?? 180;
  const prevState = warrior.complicationPush?.day === utcDay()
    ? warrior.complicationPush?.lastState
    : null;
  let { state, kind } = classifyReading(latest.value, latest.trend, prevState, low, high);
  // Alert-triggered refreshes bypass routine throttling (e.g. predicted_low)
  if (options.forceKind) kind = options.forceKind;

  // Persist the new range state on the warrior for the next crossing check
  await User.updateOne({ _id: warriorUserId }, {
    $set: { 'complicationPush.lastState': state, 'complicationPush.day': utcDay() },
  });

  // Recipients: warrior + active circle members (all see this glucose)
  const memberships = await CareCircle.find({ ownerId: warriorUserId, status: 'active' })
    .populate('memberId', 'watchComplicationToken complicationPush');
  const recipients = [warrior, ...memberships.map(m => m.memberId).filter(Boolean)];

  const payload = {
    aps: {},
    type: 'complication_glucose',
    glucoseValue: latest.value,
    glucoseTrend: latest.trend || 'stable',
    glucoseTimestamp: latest.timestamp.toISOString(),
    lowThreshold: low,
    highThreshold: high,
  };

  for (const recipient of recipients) {
    if (!recipient?.watchComplicationToken) continue;
    if (!allowPush(recipient, kind, routineIntervalMs(latest.value, latest.trend, low, high))) continue;

    const result = await sendComplicationAPNs(recipient.watchComplicationToken, payload);

    if (result.ok) {
      const day = utcDay();
      const sameDay = recipient.complicationPush?.day === day;
      await User.updateOne({ _id: recipient._id }, {
        $set: {
          'complicationPush.day': day,
          'complicationPush.count': (sameDay ? recipient.complicationPush?.count || 0 : 0) + 1,
          'complicationPush.lastPushAt': new Date(),
        },
      });
      // Do not log glucose values — server logs are not a health record.
      console.log(`[ComplicationPush] Sent ${kind} push to user ${recipient._id}`);
    } else if (result.badToken) {
      await User.updateOne({ _id: recipient._id }, { $set: { watchComplicationToken: null } });
      console.log(`[ComplicationPush] Cleared invalid token for user ${recipient._id}`);
    }
  }
}

module.exports = { sendComplicationUpdate, classifyReading, routineIntervalMs, allowPush };
