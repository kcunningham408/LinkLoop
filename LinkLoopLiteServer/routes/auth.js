const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { deliverPasswordResetCode } = require('../services/passwordResetDelivery');
const { mintWatchToken } = require('./watch');

const router = express.Router();

// Rate limiters for auth endpoints (brute-force protection)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per window
  message: { message: 'Too many attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});
const resetLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 5, // 5 attempts per window
  message: { message: 'Too many reset attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});
const watchClaimLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: { message: 'Too many pairing attempts. Generate a new code and try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const signUserToken = (user, expiresIn = '30d') => jwt.sign(
  { userId: user._id, tokenVersion: user.authTokenVersion ?? 0 },
  process.env.JWT_SECRET,
  { expiresIn }
);

// Precomputed dummy bcrypt hash (audit P2-3): login compares the supplied
// password against this when no account matches, so the not-found path
// costs the same bcrypt work as the found path and response timing does
// not reveal whether an account exists. The plaintext behind it is a
// throwaway constant that belongs to no account.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('linkloop-timing-equalizer-not-a-credential', 10);

const hashOneTimeCode = (purpose, code) => crypto
  .createHmac('sha256', process.env.JWT_SECRET)
  .update(`${purpose}:${code}`)
  .digest('hex');

// Normalize phone: strip non-digits, ensure 10+ digits
const normalizePhone = (phone) => {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return null;
  // Store last 10 digits with +1 prefix for US
  return '+1' + digits.slice(-10);
};

// Build user response object
const userResponse = (user) => ({
  id: user._id,
  email: user.email || null,
  phone: user.phone || null,
  name: user.name,
  role: user.role,
  linkedOwnerId: user.linkedOwnerId || null,
  activeViewingId: user.activeViewingId || null,
  profileEmoji: user.profileEmoji,
  avatar: user.avatar || null,
  settings: user.settings,
  createdAt: user.createdAt
});

// @route   POST /api/auth/register
// @desc    Register a new user with email OR phone
// @access  Public
router.post('/register', authLimiter, async (req, res) => {
  try {
    const { email, phone, password, name, role } = req.body;

    if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
      return res.status(400).json({ message: 'Password must be between 10 and 128 characters' });
    }
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
      return res.status(400).json({ message: 'Name is required' });
    }
    if (!email && !phone) {
      return res.status(400).json({ message: 'Email or phone number is required' });
    }

    // Normalize phone if provided
    const normalizedPhone = normalizePhone(phone);
    if (phone && !normalizedPhone) {
      return res.status(400).json({ message: 'Invalid phone number — must be at least 10 digits' });
    }

    // Check if user already exists by email or phone (audit P2-2):
    // a duplicate must NOT reveal that the email/phone is registered, so
    // it gets the same 201 status and success message family as a real
    // registration — just without a token or user payload (no session is
    // created, and no duplicate account is created server-side). A real
    // new user proceeds below; someone re-registering an existing
    // address should simply sign in.
    const duplicateResponse = () => res.status(201).json({
      message: 'Account created successfully',
      verificationRequired: true,
    });
    if (email) {
      const existingEmail = await User.findOne({ email: email.toLowerCase().trim() });
      if (existingEmail) return duplicateResponse();
    }
    if (normalizedPhone) {
      const existingPhone = await User.findOne({ phone: normalizedPhone });
      if (existingPhone) return duplicateResponse();
    }

    // Create new user
    const userData = {
      password,
      name: name.trim(),
      role: ['warrior', 'member'].includes(role) ? role : 'warrior'
    };
    if (email) userData.email = email.toLowerCase().trim();
    if (normalizedPhone) userData.phone = normalizedPhone;

    const user = new User(userData);
    try {
      await user.save();
    } catch (saveErr) {
      // Lost a registration race on the unique email/phone index: same
      // neutral response as the pre-check above, never an existence leak.
      if (saveErr && saveErr.code === 11000) return duplicateResponse();
      throw saveErr;
    }

    // Create JWT token
    const token = signUserToken(user);

    res.status(201).json({
      message: 'Account created successfully',
      token,
      user: userResponse(user)
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/auth/login
// @desc    Login user with email OR phone + password
// @access  Public
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { email, phone, password } = req.body;

    if (!email && !phone) {
      return res.status(400).json({ message: 'Email or phone number is required' });
    }
    if (!password) {
      return res.status(400).json({ message: 'Password is required' });
    }

    // Find user by email or phone
    let user;
    if (email) {
      user = await User.findOne({ email: email.toLowerCase().trim() });
    } else {
      const normalizedPhone = normalizePhone(phone);
      if (!normalizedPhone) {
        return res.status(400).json({ message: 'Invalid phone number' });
      }
      user = await User.findOne({ phone: normalizedPhone });
    }

    if (!user) {
      // Constant-time login (audit P2-3): burn one bcrypt compare against
      // the dummy hash so unknown accounts take as long as wrong passwords.
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    // Second-device email verification (audit P2-3, item c) is NOT
    // implemented, deliberately: the codebase has no "email verified"
    // state to gate on (the email field's presence is not verification,
    // and emailVerification* on the user doc only serves the pendingEmail
    // flow in routes/users.js for phone-created accounts), and there is
    // no device registry to tell a second device from the first
    // (pushToken / watchPushToken are single overwritten slots and
    // lastActive is one timestamp). Gating sign-in on those signals
    // would risk locking this family out of a load-bearing account, so
    // it waits on a real emailVerified flag + device list. Items (a)
    // neutral registration and (b) constant-time login above are done.

    // Create JWT token
    const token = signUserToken(user);

    res.json({
      message: 'Login successful',
      token,
      user: userResponse(user)
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/auth/forgot-password
// @desc    Generate a 6-digit reset code (returned in response — in production, email it)
// @access  Public
router.post('/forgot-password', resetLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ message: 'Email address is required' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });

    if (!user) {
      // Don't reveal if account exists — always return success
      console.log('[PasswordReset] Request completed without a matching email account');
      return res.json({ message: 'If an account exists, a reset code has been sent.' });
    }

    // Generate 6-digit code
    const resetCode = crypto.randomInt(100000, 1000000).toString();
    user.resetToken = hashOneTimeCode('password-reset', resetCode);
    user.resetTokenExpiry = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
    user.resetAttempts = 0;
    await user.save();

    let delivered = false;
    try {
      delivered = await deliverPasswordResetCode(user, resetCode);
    } catch (deliveryErr) {
      console.error('[Auth] Password reset delivery failed:', deliveryErr.message);
    }
    if (!delivered) {
      user.resetToken = null;
      user.resetTokenExpiry = null;
      await user.save();
      console.error('[Auth] Password reset email delivery is not configured');
    }

    res.json({
      message: 'If an account exists, a reset code has been sent.',
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/auth/reset-password
// @desc    Reset password using the 6-digit code
// @access  Public
router.post('/reset-password', resetLimiter, async (req, res) => {
  try {
    const { email, resetCode, newPassword } = req.body;
    if (!resetCode || !newPassword) {
      return res.status(400).json({ message: 'Reset code and new password are required' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 128) {
      return res.status(400).json({ message: 'Password must be between 10 and 128 characters' });
    }

    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ message: 'Email address is required' });
    }
    const user = await User.findOne({ email: email.toLowerCase().trim() });

    if (!user || !user.resetToken || user.resetToken !== hashOneTimeCode('password-reset', String(resetCode))) {
      if (user?.resetToken) {
        user.resetAttempts = (user.resetAttempts || 0) + 1;
        if (user.resetAttempts >= 5) {
          user.resetToken = null;
          user.resetTokenExpiry = null;
        }
        await user.save();
      }
      return res.status(400).json({ message: 'Invalid or expired reset code' });
    }

    if (!user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
      return res.status(400).json({ message: 'Reset code has expired. Please request a new one.' });
    }

    user.password = newPassword; // will be hashed by pre-save hook
    user.resetToken = null;
    user.resetTokenExpiry = null;
    user.resetAttempts = 0;
    user.authTokenVersion = (user.authTokenVersion || 0) + 1;
    await user.save();

    // Auto-login with the new version. Every older phone/watch token is revoked.
    const token = signUserToken(user);

    res.json({
      message: 'Password reset successfully',
      token,
      user: userResponse(user),
    });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── Apple Watch Pairing ───────────────────────────────────────────

const auth = require('../middleware/auth');

// @route   POST /api/auth/logout-all
// @desc    Sign out everywhere: bump authTokenVersion so every existing
//          token (account, watch-scoped — all carry tokenVersion and are
//          checked against it in middleware/auth.js) is revoked, this
//          device's included. The client must sign in again afterwards.
//          (audit P2-4, server half; the 30-day account JWT lifetime is
//          intentionally unchanged — there is no refresh-token mechanism,
//          so shortening it would visibly log the family out mid-use.)
// @access  Private
router.post('/logout-all', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    user.authTokenVersion = (user.authTokenVersion || 0) + 1;
    await user.save();
    res.json({ success: true, message: 'Signed out of all devices' });
  } catch (err) {
    console.error('Logout-all error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});


// @route   POST /api/auth/watch-pair
// @desc    Generate a 6-digit code the Watch can use to authenticate
// @access  Private (iPhone sends its JWT)
router.post('/watch-pair', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });

    // Generate a 6-digit numeric code
    const code = crypto.randomInt(100000, 1000000).toString();
    user.watchPairCode = hashOneTimeCode('watch-pair', code);
    user.watchPairExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    user.watchPairAttempts = 0;
    await user.save();

    res.json({ code, expiresIn: 600 });
  } catch (err) {
    console.error('Watch pair error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/auth/watch-claim
// @desc    Watch sends a 6-digit code and receives a JWT
// @access  Public (no auth needed — the code IS the auth)
router.post('/watch-claim', watchClaimLimiter, async (req, res) => {
  try {
    const { code } = req.body;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ message: 'Invalid code' });
    }

    const user = await User.findOneAndUpdate(
      {
        watchPairCode: hashOneTimeCode('watch-pair', code),
        watchPairExpiry: { $gt: new Date() }
      },
      { $set: { watchPairCode: null, watchPairExpiry: null, watchPairAttempts: 0 } },
      { new: true }
    );

    if (!user) {
      return res.status(401).json({ message: 'Invalid or expired code' });
    }

    // Issue a WATCH-SCOPED token for the Watch (W-follow-up; audit P0-2):
    // the same mint as POST /api/watch/exchange-token — scope 'watch',
    // bound to one patientId, 24-hour lifetime, tokenVersion-bound so a
    // password reset or logout-all revokes it. This claim used to mint a
    // FULL 30-day account token. The response field stays `token` (the
    // watch client reads it); expiresAt/patientId are additive.
    const { watchToken: token, expiresAt, patientId } = mintWatchToken(user);

    res.json({
      token,
      expiresAt,
      patientId,
      user: {
        id: user._id,
        name: user.name,
        role: user.role,
        linkedOwnerId: user.linkedOwnerId || null,
        activeViewingId: user.activeViewingId || null,
        lowThreshold: user.settings?.lowThreshold || 70,
        highThreshold: user.settings?.highThreshold || 180,
      }
    });
  } catch (err) {
    console.error('Watch claim error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
