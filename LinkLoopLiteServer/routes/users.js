const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const auth = require('../middleware/auth');
const User = require('../models/User');
const GlucoseReading = require('../models/GlucoseReading');
const CareCircle = require('../models/CareCircle');
const Message = require('../models/Message');
const Alert = require('../models/Alert');
const MoodEntry = require('../models/MoodEntry');
const Supply = require('../models/Supply');
const Achievement = require('../models/Achievement');
const Challenge = require('../models/Challenge');
const CircleNote = require('../models/CircleNote');
const TreatmentEvent = require('../models/TreatmentEvent');
const { isPlainObject, pickBooleanFields } = require('../utils/validation');
const { deliverEmailVerificationCode } = require('../services/passwordResetDelivery');
const { getEntitlements } = require('../services/entitlements');

const router = express.Router();
const emailCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many email verification attempts. Please wait and try again.' },
});
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const hashEmailCode = code => crypto.createHmac('sha256', process.env.JWT_SECRET)
  .update(`email-verification:${code}`).digest('hex');

// @route   GET /api/users/me
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('-password');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    // Return normalized object so linkedOwnerId is always a plain string, not an ObjectId
    res.json({
      id: user._id,
      email: user.email || null,
      phone: user.phone || null,
      name: user.name,
      role: user.role,
      linkedOwnerId: user.linkedOwnerId ? user.linkedOwnerId.toString() : null,
      activeViewingId: user.activeViewingId ? user.activeViewingId.toString() : null,
      warriorDisplayName: user.warriorDisplayName || null,
      profileEmoji: user.profileEmoji,
      avatar: user.avatar || null,
      settings: user.settings,
      pushPreferences: user.pushPreferences,
      responseProtocol: user.responseProtocol || null,
      sensorStatus: (user.sensorStatus?.until && new Date(user.sensorStatus.until) > new Date()) ? user.sensorStatus : null,
      patternFlag: user.patternFlag?.text ? user.patternFlag : null,
      // Additive (overhaul C3): the caller's resolved entitlements.
      // Informational only today — nothing gates on it.
      entitlements: getEntitlements(user),
      createdAt: user.createdAt,
    });
  } catch (err) {
    console.error('Get user error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/users/me
router.put('/me', auth, async (req, res) => {
  try {
    const { name, profileEmoji, settings, pushPreferences, warriorDisplayName, avatar, responseProtocol } = req.body;

    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
        return res.status(400).json({ message: 'Name must be between 1 and 80 characters' });
      }
      user.name = name.trim();
    }
    if (profileEmoji !== undefined) {
      if (typeof profileEmoji !== 'string' || profileEmoji.length > 16) {
        return res.status(400).json({ message: 'Invalid profile emoji' });
      }
      user.profileEmoji = profileEmoji;
    }
    // Accept base64 data URI; reject if too large (>400KB raw = ~300KB image)
    if (avatar !== undefined) {
      if (avatar && avatar.length > 400_000) {
        return res.status(400).json({ message: 'Avatar image is too large. Please use a smaller photo.' });
      }
      user.avatar = avatar || null;
    }
    if (settings !== undefined) {
      if (!isPlainObject(settings)) return res.status(400).json({ message: 'Invalid settings' });
      const next = pickBooleanFields(settings, [
        'shareRealTimeGlucose', 'lowAlerts', 'highAlerts', 'healthKitSync',
        'healthKitWriteBack', 'liveActivity', 'quietMode',
      ]);
      if (settings.lowThreshold !== undefined) {
        const value = Number(settings.lowThreshold);
        if (!Number.isFinite(value) || value < 40 || value > 120) return res.status(400).json({ message: 'Low threshold must be between 40 and 120 mg/dL' });
        next.lowThreshold = value;
      }
      if (settings.highThreshold !== undefined) {
        const value = Number(settings.highThreshold);
        if (!Number.isFinite(value) || value < 120 || value > 400) return res.status(400).json({ message: 'High threshold must be between 120 and 400 mg/dL' });
        next.highThreshold = value;
      }
      if (settings.highAlertDelay !== undefined) {
        const value = Number(settings.highAlertDelay);
        if (!Number.isInteger(value) || value < 0 || value > 180) return res.status(400).json({ message: 'High alert delay must be between 0 and 180 minutes' });
        next.highAlertDelay = value;
      }
      if (settings.glucoseUnit !== undefined) {
        if (!['mgdl', 'mmol'].includes(settings.glucoseUnit)) return res.status(400).json({ message: 'Invalid glucose unit' });
        next.glucoseUnit = settings.glucoseUnit;
      }
      if (settings.quietHours !== undefined) {
        if (!isPlainObject(settings.quietHours)) return res.status(400).json({ message: 'Invalid quiet hours' });
        const current = user.settings?.quietHours || {};
        const quietHours = {
          enabled: current.enabled ?? false,
          start: current.start || '22:00',
          end: current.end || '07:00',
        };
        if (settings.quietHours.enabled !== undefined) {
          if (typeof settings.quietHours.enabled !== 'boolean') return res.status(400).json({ message: 'Quiet hours enabled must be a boolean' });
          quietHours.enabled = settings.quietHours.enabled;
        }
        for (const key of ['start', 'end']) {
          if (settings.quietHours[key] !== undefined) {
            if (typeof settings.quietHours[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.quietHours[key])) {
              return res.status(400).json({ message: `Quiet hours ${key} must be HH:MM (00:00-23:59)` });
            }
            quietHours[key] = settings.quietHours[key];
          }
        }
        next.quietHours = quietHours;
      }
      const merged = { ...user.settings.toObject(), ...next };
      if (merged.lowThreshold >= merged.highThreshold) return res.status(400).json({ message: 'Low threshold must be below high threshold' });
      user.settings = merged;
    }
    if (pushPreferences !== undefined) {
      if (!isPlainObject(pushPreferences)) return res.status(400).json({ message: 'Invalid notification preferences' });
      const next = pickBooleanFields(pushPreferences, [
        'glucoseAlerts', 'acknowledgments', 'alertResolved', 'newMessages',
        'groupMessages', 'dailyInsights', 'overnightReports', 'pumpBoluses',
      ]);
      user.pushPreferences = { ...user.pushPreferences.toObject(), ...next };
    }
    if (warriorDisplayName !== undefined) {
      if (warriorDisplayName !== null && (typeof warriorDisplayName !== 'string' || warriorDisplayName.length > 80)) {
        return res.status(400).json({ message: 'Warrior display name is too long' });
      }
      user.warriorDisplayName = warriorDisplayName?.trim() || null;
    }
    if (responseProtocol !== undefined) {
      user.responseProtocol = responseProtocol ? String(responseProtocol).slice(0, 500) : null;
    }

    await user.save();

    res.json({
      message: 'Profile updated',
      user: {
        id: user._id,
        email: user.email || null,
        phone: user.phone || null,
        name: user.name,
        role: user.role,
        linkedOwnerId: user.linkedOwnerId ? user.linkedOwnerId.toString() : null,
        activeViewingId: user.activeViewingId ? user.activeViewingId.toString() : null,
        warriorDisplayName: user.warriorDisplayName || null,
        profileEmoji: user.profileEmoji,
        avatar: user.avatar || null,
        settings: user.settings,
        pushPreferences: user.pushPreferences,
        responseProtocol: user.responseProtocol || null,
      }
    });
  } catch (err) {
    console.error('Update user error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Phone-created accounts must verify an email before using the rest of the app.
router.post('/me/email/request', auth, emailCodeLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!validEmail(email)) return res.status(400).json({ message: 'Enter a valid email address' });

    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (user.email) return res.status(409).json({ message: 'This account already has an email address' });
    if (await User.exists({ email, _id: { $ne: user._id } })) {
      return res.status(409).json({ message: 'That email is already connected to another account' });
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    user.pendingEmail = email;
    user.emailVerificationToken = hashEmailCode(code);
    user.emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
    user.emailVerificationAttempts = 0;
    await user.save();

    try {
      const delivered = await deliverEmailVerificationCode(email, code);
      if (!delivered) throw new Error('Email delivery is not configured');
    } catch (err) {
      user.pendingEmail = null;
      user.emailVerificationToken = null;
      user.emailVerificationExpiry = null;
      await user.save();
      console.error('[EmailVerification] Delivery failed:', err.response?.data || err.message);
      return res.status(503).json({ message: 'Could not send the verification email. Please try again.' });
    }

    res.json({ message: 'Verification code sent' });
  } catch (err) {
    console.error('[EmailVerification] Request failed:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
});

router.post('/me/email/confirm', auth, emailCodeLimiter, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim();
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (user.email) return res.json({ message: 'Email already verified', email: user.email });

    const invalid = !/^\d{6}$/.test(code) || !user.emailVerificationToken ||
      user.emailVerificationToken !== hashEmailCode(code);
    if (invalid) {
      user.emailVerificationAttempts = (user.emailVerificationAttempts || 0) + 1;
      if (user.emailVerificationAttempts >= 5) {
        user.emailVerificationToken = null;
        user.emailVerificationExpiry = null;
      }
      await user.save();
      return res.status(400).json({ message: 'Invalid verification code' });
    }
    if (!user.emailVerificationExpiry || user.emailVerificationExpiry < new Date()) {
      return res.status(400).json({ message: 'Verification code expired. Request a new one.' });
    }
    if (!user.pendingEmail || await User.exists({ email: user.pendingEmail, _id: { $ne: user._id } })) {
      return res.status(409).json({ message: 'That email is no longer available' });
    }

    user.email = user.pendingEmail;
    user.pendingEmail = null;
    user.emailVerificationToken = null;
    user.emailVerificationExpiry = null;
    user.emailVerificationAttempts = 0;
    await user.save();
    res.json({ message: 'Email verified', email: user.email });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: 'That email is already connected to another account' });
    console.error('[EmailVerification] Confirmation failed:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/users/me/sensor-status
// @desc    Set a temporary sensor status (warmup, charging…) that suppresses
//          no-data alerts and is shown to circle members. minutes=0 clears it.
router.put('/me/sensor-status', auth, async (req, res) => {
  try {
    const { reason, minutes } = req.body;
    const mins = parseInt(minutes) || 0;

    if (mins < 0 || mins > 24 * 60) {
      return res.status(400).json({ message: 'minutes must be between 0 and 1440' });
    }

    const sensorStatus = mins > 0
      ? { reason: String(reason || 'Sensor break').slice(0, 100), until: new Date(Date.now() + mins * 60 * 1000) }
      : { reason: null, until: null };

    await User.findByIdAndUpdate(req.user.userId, { sensorStatus });
    res.json({ message: mins > 0 ? 'Sensor status set' : 'Sensor status cleared', sensorStatus: mins > 0 ? sensorStatus : null });
  } catch (err) {
    console.error('Sensor status error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/users/push-token
// @desc    Save or update the user's Expo push token
// @access  Private
router.put('/push-token', auth, async (req, res) => {
  try {
    const { pushToken, timezone } = req.body;
    if (!pushToken) {
      return res.status(400).json({ message: 'pushToken is required' });
    }

    const update = { pushToken };
    if (timezone) update.timezone = timezone;

    await User.findByIdAndUpdate(req.user.userId, update);
    res.json({ message: 'Push token saved' });
  } catch (err) {
    console.error('Save push token error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   DELETE /api/users/me
// @desc    Permanently delete user account and all associated data
router.delete('/me', auth, async (req, res) => {
  try {
    const userId = req.user.userId;

    // Delete all user data in parallel
    await Promise.all([
      GlucoseReading.deleteMany({ userId }),
      CareCircle.deleteMany({ $or: [{ ownerId: userId }, { memberId: userId }] }),
      // Message has no recipientId field; group chats are keyed by groupOwnerId.
      // The old clause silently left the user's group messages behind.
      Message.deleteMany({ $or: [{ senderId: userId }, { groupOwnerId: userId }] }),
      Alert.deleteMany({ userId }),
      MoodEntry.deleteMany({ userId }),
      Supply.deleteMany({ userId }),
      Achievement.deleteMany({ userId }),
      Challenge.deleteMany({ ownerId: userId }),
      CircleNote.deleteMany({ $or: [{ ownerId: userId }, { authorId: userId }] }),
      TreatmentEvent.deleteMany({ userId }),
    ]);

    // Clear other users' pointers at the deleted account so nobody keeps
    // viewing (or being linked to) a user that no longer exists
    await User.updateMany(
      { $or: [{ activeViewingId: userId }, { linkedOwnerId: userId }] },
      { $set: { activeViewingId: null, linkedOwnerId: null } }
    );

    // Delete the user account itself
    await User.findByIdAndDelete(userId);

    console.log(`Account deleted for user ${userId}`);
    res.json({ message: 'Account and all associated data permanently deleted' });
  } catch (err) {
    console.error('Delete account error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
