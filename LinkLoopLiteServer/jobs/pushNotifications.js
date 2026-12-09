const { Expo } = require('expo-server-sdk');
const { randomUUID } = require('crypto');
const User = require('../models/User');
const AcknowledgmentPushWindow = require('../models/AcknowledgmentPushWindow');

const expo = new Expo();
const ACKNOWLEDGMENT_WINDOW_MS = 15 * 60 * 1000;

async function findEligibleUsers(userIds, category) {
  const query = {
    _id: { $in: userIds },
    pushToken: { $ne: null, $exists: true }
  };
  if (category) {
    query[`pushPreferences.${category}`] = category === 'pumpBoluses' ? true : { $ne: false };
    if (category === 'pumpBoluses') query['settings.quietMode'] = { $ne: true };
  }
  const users = await User.find(query).select('pushToken name');
  return users.filter(user => Expo.isExpoPushToken(user.pushToken));
}

/**
 * Send push notifications to a list of user IDs.
 * Fetches their stored pushTokens, filters valid ones, and sends.
 *
 * @param {string[]} userIds     - Array of MongoDB user _id strings
 * @param {string}   title       - Notification title
 * @param {string}   body        - Notification body
 * @param {object}   data        - Extra data payload (e.g. { alertId, type })
 */
async function sendPushToUsers(userIds, title, body, data = {}) {
  if (!userIds || userIds.length === 0) return;

  try {
    const users = await User.find({
      _id: { $in: userIds },
      pushToken: { $ne: null, $exists: true }
    }).select('pushToken name');

    const tokens = users
      .map(u => u.pushToken)
      .filter(t => Expo.isExpoPushToken(t));

    if (tokens.length === 0) {
      console.log('[Push] No valid push tokens found for userIds:', userIds);
      return;
    }

    await sendPushToTokens(tokens, title, body, data);
  } catch (err) {
    console.error('[Push] sendPushToUsers error:', err);
  }
}

/**
 * Send push notifications ONLY to users who have the given preference enabled.
 * Falls back to sendPushToUsers if no category is specified.
 *
 * @param {string[]} userIds   - Array of MongoDB user _id strings
 * @param {string}   title     - Notification title
 * @param {string}   body      - Notification body
 * @param {object}   data      - Extra data payload
 * @param {string}   category  - pushPreferences key: glucoseAlerts, acknowledgments, alertResolved, newMessages, groupMessages
 */
async function sendPushToUsersFiltered(userIds, title, body, data = {}, category = null) {
  if (!userIds || userIds.length === 0) return;

  try {
    const users = await findEligibleUsers(userIds, category);
    const tokens = users.map(u => u.pushToken);

    if (tokens.length === 0) {
      console.log(`[Push] No valid tokens for category "${category}" among ${userIds.length} users`);
      return;
    }

    console.log(`[Push] Sending "${category || 'unfiltered'}" push to ${tokens.length}/${userIds.length} users`);
    await sendPushToTokens(tokens, title, body, data);
  } catch (err) {
    console.error('[Push] sendPushToUsersFiltered error:', err);
  }
}

async function sendAcknowledgmentPush(userIds, ownerId, acknowledgerId, title, body, data) {
  if (!userIds || userIds.length === 0) return;
  const users = await findEligibleUsers(userIds, 'acknowledgments');
  const now = Date.now();
  const claims = await Promise.all(users.map(async user => {
    const key = `${ownerId}:${acknowledgerId}:${user._id}`;
    const claimId = randomUUID();
    try {
      // An unexpired window causes the upsert to collide on _id; this also
      // serializes concurrent acknowledgments across server instances.
      await AcknowledgmentPushWindow.updateOne(
        { _id: key, expiresAt: { $lte: new Date(now) } },
        { $set: { claimId, expiresAt: new Date(now + ACKNOWLEDGMENT_WINDOW_MS) } },
        { upsert: true }
      );
      return { user, key, claimId };
    } catch (err) {
      if (err.code === 11000) return null;
      console.error('[Push] Acknowledgment throttle failed; sending notification:', err);
      return { user, key, claimId: null };
    }
  }));
  const allowed = claims.filter(Boolean);
  if (allowed.length === 0) return;

  let acceptedTokens = new Set();
  try {
    acceptedTokens = await sendPushToTokens(allowed.map(claim => claim.user.pushToken), title, body, data);
  } finally {
    await Promise.all(allowed.filter(claim => claim.claimId && !acceptedTokens.has(claim.user.pushToken))
      .map(async claim => {
        try {
          await AcknowledgmentPushWindow.deleteOne({ _id: claim.key, claimId: claim.claimId });
        } catch (err) {
          console.error('[Push] Failed to release acknowledgment throttle:', err);
        }
      }));
  }
}

/**
 * Send push notifications directly to a list of Expo push tokens.
 *
 * @param {string[]} tokens  - Array of Expo push token strings
 * @param {string}   title   - Notification title
 * @param {string}   body    - Notification body
 * @param {object}   data    - Extra data payload
 */
async function sendPushToTokens(tokens, title, body, data = {}) {
  const acceptedTokens = new Set();
  if (!tokens || tokens.length === 0) return acceptedTokens;

  const validTokens = tokens.filter(t => Expo.isExpoPushToken(t));
  if (validTokens.length === 0) {
    console.log('[Push] No valid Expo push tokens in list');
    return acceptedTokens;
  }

  const messages = validTokens.map(token => ({
    to: token,
    sound: 'default',
    title,
    body,
    data,
    priority: data.priority || 'high',
    channelId: data.channelId || 'alerts',
  }));

  const chunks = expo.chunkPushNotifications(messages);

  for (const chunk of chunks) {
    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);
      console.log(`[Push] Sent ${chunk.length} notifications`);
      // Tickets are not receipts: a ticket only says Expo accepted the
      // message. Match each ticket back to its token (chunks preserve
      // order) so receipts can be checked later (audit P2-12).
      tickets.forEach((ticket, i) => {
        const token = chunk[i]?.to;
        if (ticket.status === 'error') {
          console.error(`[Push] Ticket error: ${ticket.message}`);
          if (ticket.details?.error === 'DeviceNotRegistered' && token) {
            queueStaleTokenCleanup(token);
          }
        } else if (ticket.status === 'ok' && token) {
          acceptedTokens.add(token);
          if (ticket.id) queueReceiptCheck(ticket.id, token);
        }
      });
    } catch (err) {
      console.error('[Push] Chunk send error:', err);
    }
  }
  return acceptedTokens;
}

// ── Push receipts + stale-token cleanup (audit P2-12) ───────────────
// Expo guidance: delivery receipts become available roughly 15 minutes
// after sending and should be fetched in a separate pass rather than
// blocking the send. Pending checks live in memory (ticket ids are
// short-lived; a restart simply drops pending checks, never tokens),
// and one unref'd timer runs the check for everything that is due.
const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const pendingReceiptChecks = []; // { ticketId, token, dueAt }
let receiptTimer = null;

function scheduleReceiptTimer() {
  if (receiptTimer || pendingReceiptChecks.length === 0) return;
  const waitMs = Math.max(0, Math.min(...pendingReceiptChecks.map(c => c.dueAt)) - Date.now());
  receiptTimer = setTimeout(() => {
    receiptTimer = null;
    checkPushReceipts().catch(err => console.error('[Push] Receipt check error:', err.message));
  }, waitMs);
  if (typeof receiptTimer.unref === 'function') receiptTimer.unref();
}

function queueReceiptCheck(ticketId, token) {
  pendingReceiptChecks.push({ ticketId, token, dueAt: Date.now() + RECEIPT_DELAY_MS });
  scheduleReceiptTimer();
}

const pendingStaleTokens = new Set();
let staleCleanupRunning = false;

function queueStaleTokenCleanup(token) {
  pendingStaleTokens.add(token);
  runStaleTokenCleanup().catch(err => console.error('[Push] Stale-token cleanup error:', err.message));
}

// Remove tokens Expo/APNs say are gone from their owning users. Only the
// Expo pushToken slot is keyed by these values. Counts only in logs —
// never token values.
async function runStaleTokenCleanup() {
  if (staleCleanupRunning) return;
  staleCleanupRunning = true;
  try {
    while (pendingStaleTokens.size > 0) {
      const tokens = [...pendingStaleTokens];
      pendingStaleTokens.clear();
      const result = await User.updateMany(
        { pushToken: { $in: tokens } },
        { $set: { pushToken: null } }
      );
      const removed = result?.modifiedCount ?? result?.nModified ?? 0;
      if (removed > 0) console.log(`[Push] Removed ${removed} stale push token(s) (DeviceNotRegistered)`);
    }
  } finally {
    staleCleanupRunning = false;
  }
}

/**
 * Fetch receipts for every due ticket and clean up tokens whose receipt
 * reports DeviceNotRegistered. Exported so a scheduler (or a test) can
 * run it directly; normally invoked by the timer above.
 */
async function checkPushReceipts() {
  const now = Date.now();
  const due = [];
  for (let i = pendingReceiptChecks.length - 1; i >= 0; i--) {
    if (pendingReceiptChecks[i].dueAt <= now) due.push(pendingReceiptChecks.splice(i, 1)[0]);
  }
  scheduleReceiptTimer();
  if (due.length === 0) return { checked: 0, deviceNotRegistered: 0 };

  const tokenByTicketId = new Map(due.map(c => [c.ticketId, c.token]));
  const receiptIds = due.map(c => c.ticketId);
  const chunks = expo.chunkPushNotificationReceiptIds(receiptIds);
  let checked = 0;
  let notRegistered = 0;

  for (const chunk of chunks) {
    let receiptsById;
    try {
      receiptsById = await expo.getPushNotificationReceiptsAsync(chunk);
    } catch (err) {
      console.error('[Push] Receipt fetch error:', err.message);
      continue;
    }
    for (const [ticketId, receipt] of Object.entries(receiptsById || {})) {
      checked += 1;
      if (receipt.status === 'error') {
        console.error(`[Push] Receipt error: ${receipt.message || receipt.details?.error || 'unknown'}`);
        if (receipt.details?.error === 'DeviceNotRegistered') {
          notRegistered += 1;
          const token = tokenByTicketId.get(ticketId);
          if (token) queueStaleTokenCleanup(token);
        }
      }
    }
  }

  console.log(`[Push] Receipt check: ${checked} receipt(s), ${notRegistered} DeviceNotRegistered`);
  return { checked, deviceNotRegistered: notRegistered };
}

module.exports = { sendPushToUsers, sendPushToUsersFiltered, sendAcknowledgmentPush, sendPushToTokens, checkPushReceipts };
