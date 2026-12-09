const express = require('express');
const auth = require('../middleware/auth');
const Alert = require('../models/Alert');
const Achievement = require('../models/Achievement');
const CareCircle = require('../models/CareCircle');
const GlucoseReading = require('../models/GlucoseReading');
const Message = require('../models/Message');
const User = require('../models/User');
const { sendPushToUsersFiltered, sendAcknowledgmentPush } = require('../jobs/pushNotifications');
const { checkGlucoseAlert } = require('../jobs/alertChecker');

const router = express.Router();

// ── Guardian achievements — reward circle members who respond to alerts ──
const GUARDIAN_DEFS = {
  guardian_first: { title: 'Guardian', description: 'Acknowledged your first alert', emoji: '🛡️' },
  guardian_10: { title: 'Trusted Guardian', description: 'Responded to 10 alerts', emoji: '⚔️' },
  guardian_25: { title: 'Guardian Angel', description: 'Responded to 25 alerts', emoji: '👼' },
  night_watch: { title: 'Night Watch', description: 'Acknowledged an alert between 11 PM and 6 AM', emoji: '🦉' },
  first_responder: { title: 'First Responder', description: 'Acknowledged an alert within 5 minutes', emoji: '⚡' },
};

async function checkGuardianAchievements(userId, alert, timezone) {
  try {
    const existing = await Achievement.find({ userId, key: { $in: Object.keys(GUARDIAN_DEFS) } }).select('key');
    const has = new Set(existing.map(a => a.key));
    const toUnlock = [];

    const ackCount = await Alert.countDocuments({ 'acknowledgments.userId': userId });
    if (ackCount >= 1 && !has.has('guardian_first')) toUnlock.push('guardian_first');
    if (ackCount >= 10 && !has.has('guardian_10')) toUnlock.push('guardian_10');
    if (ackCount >= 25 && !has.has('guardian_25')) toUnlock.push('guardian_25');

    if (!has.has('night_watch')) {
      const localHour = parseInt(new Intl.DateTimeFormat('en-US', {
        hour: 'numeric', hour12: false, timeZone: timezone || 'America/New_York',
      }).format(new Date()));
      if (localHour >= 23 || localHour < 6) toUnlock.push('night_watch');
    }

    if (!has.has('first_responder') &&
        Date.now() - new Date(alert.createdAt).getTime() <= 5 * 60 * 1000) {
      toUnlock.push('first_responder');
    }

    const unlocked = [];
    for (const key of toUnlock) {
      const def = GUARDIAN_DEFS[key];
      await Achievement.create({ userId, key, ...def, category: 'community' });
      unlocked.push({ key, ...def });
    }
    return unlocked;
  } catch (err) {
    console.error('[Guardian] Achievement check error:', err.message);
    return [];
  }
}

// @route   POST /api/alerts/check
// @desc    Check a glucose reading and create alerts if needed
//          Called after a new reading is logged
// @access  Private
router.post('/check', auth, async (req, res) => {
  try {
    const { glucoseValue } = req.body;
    if (!glucoseValue) {
      return res.status(400).json({ message: 'glucoseValue is required' });
    }

    const alert = await checkGlucoseAlert(req.user.userId, glucoseValue);

    if (!alert) {
      return res.json({ alert: null, message: 'Glucose is in range, no alert needed' });
    }

    res.status(201).json({ alert, notifiedCount: alert.notifiedMembers?.length || 0 });
  } catch (err) {
    console.error('Check alert error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/alerts
// @desc    Get alerts for the user (as T1D owner OR as care circle member)
// @access  Private
router.get('/', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { status = 'all', limit = 20 } = req.query;

    // Alerts where user is the T1D person
    const ownAlertQuery = { userId };

    // Alerts where user was notified as a care circle member
    const notifiedAlertQuery = { 'notifiedMembers.userId': userId };

    const query = { $or: [ownAlertQuery, notifiedAlertQuery] };
    if (status === 'active') {
      query.status = { $in: ['active', 'acknowledged'] };
      // Never hand back a past-expiry alert in the active list. The
      // /active count endpoint already filtered this way; the list did
      // not, so an expired alert could banner the home page. A missing
      // expiresAt (legacy rows) still counts as current.
      query.$and = [{ $or: [{ expiresAt: { $gte: new Date() } }, { expiresAt: null }] }];
    } else if (status !== 'all') {
      query.status = status;
    }

    const alerts = await Alert.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));

    // Mark expired alerts
    const now = new Date();
    for (const alert of alerts) {
      if ((alert.status === 'active' || alert.status === 'acknowledged') && alert.expiresAt && alert.expiresAt < now) {
        alert.status = 'expired';
        await alert.save();
      }
    }

    res.json(alerts);
  } catch (err) {
    console.error('Get alerts error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/alerts/active
// @desc    Get active (unacknowledged) alerts count
// @access  Private
router.get('/active', auth, async (req, res) => {
  try {
    const userId = req.user.userId;
    const count = await Alert.countDocuments({
      $or: [{ userId }, { 'notifiedMembers.userId': userId }],
      status: { $in: ['active', 'acknowledged'] },
      expiresAt: { $gte: new Date() }
    });
    res.json({ activeCount: count });
  } catch (err) {
    console.error('Active alerts error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/alerts/:id
// @desc    Get a single alert with full acknowledgment details
// @access  Private
router.get('/:id', auth, async (req, res) => {
  try {
    const alert = await Alert.findById(req.params.id)
      .populate('acknowledgments.userId', 'name profileEmoji');
    if (!alert) {
      return res.status(404).json({ message: 'Alert not found' });
    }

    const userId = req.user.userId;
    const isOwner = alert.userId.toString() === userId;
    const isNotified = alert.notifiedMembers.some(m => m.userId.toString() === userId);

    if (!isOwner && !isNotified) {
      return res.status(403).json({ message: 'You are not involved in this alert' });
    }

    // Attach the warrior's response protocol so members see their emergency
    // instructions right on the alert (most useful on urgent/escalated alerts)
    const owner = await User.findById(alert.userId).select('responseProtocol');
    res.json({
      ...alert.toObject(),
      responseProtocol: owner?.responseProtocol || null,
    });
  } catch (err) {
    console.error('Get alert error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/alerts/:id/acknowledge
// @desc    Acknowledge an alert — THE KEY FEATURE
// @access  Private
router.post('/:id/acknowledge', auth, async (req, res) => {
  try {
    const alert = await Alert.findById(req.params.id);
    if (!alert) {
      return res.status(404).json({ message: 'Alert not found' });
    }

    // Verify user is involved (owner or notified member)
    const userId = req.user.userId;
    const isOwner = alert.userId.toString() === userId;
    const isNotified = alert.notifiedMembers.some(m => m.userId.toString() === userId);

    if (!isOwner && !isNotified) {
      return res.status(403).json({ message: 'You are not involved in this alert' });
    }

    // Check if already acknowledged by this user
    const alreadyAcked = alert.acknowledgments.some(a => a.userId.toString() === userId);
    if (alreadyAcked) {
      return res.json({ message: 'Already acknowledged', alert });
    }

    const user = await User.findById(userId).select('name profileEmoji timezone');
    const { message = 'Got it, handling it!' } = req.body;

    // Add acknowledgment
    alert.acknowledgments.push({
      userId,
      userName: user?.name || 'Someone',
      userEmoji: user?.profileEmoji || '👤',
      message: message.slice(0, 200),
      acknowledgedAt: new Date()
    });

    // Update status — first acknowledgment changes to 'acknowledged'
    if (alert.status === 'active') {
      alert.status = 'acknowledged';
    }

    // Someone responded — stand down the escalation ladder
    if (alert.escalation?.nextEscalationAt) {
      alert.escalation.nextEscalationAt = null;
    }

    await alert.save();

    // Post acknowledgment message to relevant chats
    const circles = await CareCircle.find({
      ownerId: alert.userId,
      status: 'active',
      $or: [
        { memberId: userId },
        { ownerId: userId }
      ]
    });

    for (const circle of circles) {
      const ackMessage = new Message({
        circleId: circle._id,
        senderId: userId,
        senderName: user?.name || 'Someone',
        senderEmoji: user?.profileEmoji || '👤',
        text: `✅ ${user?.name || 'Someone'} acknowledged: "${message.slice(0, 100)}"`,
        type: 'acknowledgment',
        alertId: alert._id
      });
      await ackMessage.save();
    }

    // Push the acknowledgment to warrior + only the members who were notified about this alert
    // (not every circle member — only those who received the original alert)
    const notifiedMemberIds = alert.notifiedMembers.map(m => m.userId.toString());
    const ackNotifyIds = [...new Set([alert.userId.toString(), ...notifiedMemberIds])].filter(id => id !== userId);
    const ackPushTitle = `✅ Alert Acknowledged`;
    const ackPushBody = `${user?.profileEmoji || ''} ${user?.name || 'Someone'}: "${message.slice(0, 80)}"`.trim();
    sendAcknowledgmentPush(ackNotifyIds, alert.userId.toString(), userId, ackPushTitle, ackPushBody, {
      alertId: alert._id.toString(),
      type: 'acknowledgment',
    }).catch(err => console.error('[Push] Ack notify error:', err));

    // Guardian badges — only for circle members responding to someone else's alert
    let newAchievements = [];
    if (!isOwner) {
      newAchievements = await checkGuardianAchievements(userId, alert, user?.timezone);
    }

    res.json({
      message: 'Alert acknowledged',
      alert,
      acknowledgedBy: {
        name: user?.name,
        emoji: user?.profileEmoji,
        message
      },
      newAchievements,
    });
  } catch (err) {
    console.error('Acknowledge alert error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/alerts/:id/snooze
// @desc    Snooze an alert for N minutes (default 30)
// @access  Private
router.post('/:id/snooze', auth, async (req, res) => {
  try {
    const alert = await Alert.findById(req.params.id);
    if (!alert) return res.status(404).json({ message: 'Alert not found' });

    const userId = req.user.userId;
    const isOwner = alert.userId.toString() === userId;
    const isNotified = alert.notifiedMembers.some(m => m.userId.toString() === userId);
    if (!isOwner && !isNotified) {
      return res.status(403).json({ message: 'You are not involved in this alert' });
    }

    const { minutes = 30 } = req.body;
    const snoozeMins = Math.min(Math.max(parseInt(minutes) || 30, 5), 120); // 5–120 min
    const snoozedUntil = new Date(Date.now() + snoozeMins * 60 * 1000);

    const user = await User.findById(userId).select('name');

    // Remove existing snooze entry for this user, then add fresh one
    alert.snoozedBy = (alert.snoozedBy || []).filter(s => s.userId.toString() !== userId);
    alert.snoozedBy.push({
      userId,
      userName: user?.name || 'Someone',
      snoozedUntil,
    });
    await alert.save();

    res.json({ message: `Alert snoozed for ${snoozeMins} minutes`, snoozedUntil });
  } catch (err) {
    console.error('Snooze alert error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/alerts/:id/resolve
// @desc    Resolve/close an alert
// @access  Private
router.post('/:id/resolve', auth, async (req, res) => {
  try {
    const alert = await Alert.findById(req.params.id);
    if (!alert) {
      return res.status(404).json({ message: 'Alert not found' });
    }

    // Only the T1D owner can resolve
    if (alert.userId.toString() !== req.user.userId) {
      return res.status(403).json({ message: 'Only the alert owner can resolve it' });
    }

    alert.status = 'resolved';
    alert.resolvedAt = new Date();
    await alert.save();

    // Post resolve message to chats
    const user = await User.findById(req.user.userId).select('name profileEmoji');
    const circles = await CareCircle.find({
      ownerId: alert.userId,
      status: 'active'
    });

    for (const circle of circles) {
      const resolveMsg = new Message({
        circleId: circle._id,
        senderId: req.user.userId,
        senderName: '\u2705 Alert System',
        senderEmoji: '\u2705',
        text: `Alert resolved by ${user?.name || 'User'}: "${alert.title}"`,
        type: 'system',
        alertId: alert._id
      });
      await resolveMsg.save();
    }

    // Push "alert resolved" to all circle members (respects alertResolved pref)
    const resolveCircleMemberIds = circles.map(c => c.memberId.toString());
    const resolveNotifyIds = [...new Set(resolveCircleMemberIds)];
    if (resolveNotifyIds.length > 0) {
      const resolvePushTitle = '\u2705 Alert Resolved';
      const resolvePushBody = `${user?.name || 'User'} resolved: "${(alert.title || '').slice(0, 80)}"`;
      sendPushToUsersFiltered(resolveNotifyIds, resolvePushTitle, resolvePushBody, {
        alertId: alert._id.toString(),
        type: 'resolved',
      }, 'alertResolved').catch(err => console.error('[Push] Resolve notify error:', err));
    }

    res.json({ message: 'Alert resolved', alert });
  } catch (err) {
    console.error('Resolve alert error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
