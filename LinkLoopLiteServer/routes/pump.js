const express = require('express');
const auth = require('../middleware/auth');
const PumpStatus = require('../models/PumpStatus');
const User = require('../models/User');
const { resolveViewingContext } = require('../middleware/viewingContext');
const { savePumpStatus, toClient } = require('../services/pumpStatusStore');
const { encryptCredential } = require('../services/credentialVault');
// Watch-scoped tokens may never publish pump status (same guard glucose
// writes use); they may read the status of the patient they are bound to.
const { denyWatchScope } = require('./watch');

const router = express.Router();

const PUMP_MODEL_KEYS = new Set(['tandem-mobi', 'tandem-tslim']);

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
    const { doc, stale } = await savePumpStatus(ctx.targetUserId, body, req.user.userId);
    res.json(stale ? { status: toClient(doc), stale: true } : { status: toClient(doc) });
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

// ── Server-side Tandem sync (2026-12-08) ─────────────────────────────
// The warrior (or a circle member managing her pump) hands the server the
// Tandem Source sign-in so jobs/tandemSync.js can keep PumpStatus current
// every few minutes with the phone closed. The password is encrypted at
// rest (credentialVault) and only ever sent to Tandem's login endpoint.
// GET never returns it.

function tandemView(user) {
  const t = (user && user.tandem) || {};
  return {
    connected: !!t.connected,
    email: t.email || null,
    pumpModelKey: t.pumpModelKey || null,
    connectedAt: t.connectedAt || null,
    lastSync: t.lastSync || null,
    lastError: t.lastError || null,
    nextRetryAt: t.nextRetryAt || null,
  };
}

// @route   PUT /api/pump/tandem
// @desc    Store Tandem credentials for server-side sync. Body: { email,
//          password, pumpModelKey, viewAs? }. Verifies the sign-in with
//          Tandem first so a typo never gets stored.
router.put('/tandem', auth, denyWatchScope, async (req, res) => {
  try {
    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 200) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const pumpModelKey = PUMP_MODEL_KEYS.has(body.pumpModelKey) ? body.pumpModelKey : null;
    if (!email || !password) {
      return res.status(400).json({ message: 'Tandem email and password are required' });
    }
    const ctx = await resolveViewingContext(req.user.userId, body.viewAs);

    // Verify before storing; the job's client throws typed errors.
    const tandem = require('../services/tandem/tandemClient');
    let session;
    try {
      session = await tandem.login(email, password);
    } catch (err) {
      if (err instanceof tandem.InvalidCredentialsError) {
        return res.status(err.definitive ? 401 : 503).json({
          message: err.definitive
            ? 'Tandem did not accept that email or password.'
            : 'Tandem is blocking sign-in right now. Try again in a few minutes.',
        });
      }
      return res.status(502).json({ message: 'Could not reach Tandem. Try again shortly.' });
    }

    const user = await User.findByIdAndUpdate(
      ctx.targetUserId,
      {
        $set: {
          'tandem.email': email,
          'tandem.passwordEncrypted': encryptCredential(password),
          'tandem.pumpModelKey': pumpModelKey,
          'tandem.connected': true,
          'tandem.connectedAt': new Date(),
          'tandem.lastError': null,
          'tandem.failureCount': 0,
          'tandem.nextRetryAt': null,
        },
      },
      { new: true }
    ).select('tandem');
    if (!user) return res.status(404).json({ message: 'User not found' });

    // First sync right away so the Circle sees data within seconds.
    const { syncUserNow } = require('../jobs/tandemSync');
    syncUserNow(ctx.targetUserId, { session, pumpModelKey }).catch(err =>
      console.error('[TandemSync] Initial sync failed:', err.message));

    res.json({ tandem: tandemView(user) });
  } catch (err) {
    console.error('Store Tandem credentials error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   DELETE /api/pump/tandem
// @desc    Stop server-side sync and erase the stored credentials.
router.delete('/tandem', auth, denyWatchScope, async (req, res) => {
  try {
    const ctx = await resolveViewingContext(req.user.userId, req.query.viewAs);
    const user = await User.findByIdAndUpdate(
      ctx.targetUserId,
      {
        $set: {
          'tandem.email': null,
          'tandem.passwordEncrypted': null,
          'tandem.pumpModelKey': null,
          'tandem.connected': false,
          'tandem.connectedAt': null,
          'tandem.lastSync': null,
          'tandem.lastError': null,
          'tandem.failureCount': 0,
          'tandem.nextRetryAt': null,
        },
      },
      { new: true }
    ).select('tandem');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ tandem: tandemView(user) });
  } catch (err) {
    console.error('Clear Tandem credentials error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/pump/tandem
// @desc    Sync state (never the password) for the warrior the caller owns
//          or is viewing.
router.get('/tandem', auth, denyWatchScope, async (req, res) => {
  try {
    const ctx = await resolveViewingContext(req.user.userId, req.query.viewAs);
    const user = await User.findById(ctx.targetUserId).select('tandem');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ tandem: tandemView(user) });
  } catch (err) {
    console.error('Get Tandem state error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
