const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const auth = require('../middleware/auth');
const User = require('../models/User');
const { resolveViewingContext } = require('../middleware/viewingContext');

const router = express.Router();

// ─── Watch scoped tokens (audit P0-2 / overhaul A1) ─────────────────────────
// The watch and its complication used to hold the full 30-day account JWT in
// plaintext UserDefaults + the shared App Group. They now hold a short-lived
// scoped token instead:
//   claims: userId + sub = account user id, scope/purpose = 'watch',
//           patientId = the one warrior this token may read,
//           tokenVersion = the account's authTokenVersion at mint time,
//           authAt = when the phone last minted it from the account token,
//           iat/exp added by jwt.sign with a 7-day lifetime.
// Revocation: middleware/auth.js checks tokenVersion against the account's
// current authTokenVersion on every request, so a password reset or a
// sign-out-everywhere (which bumps authTokenVersion) revokes watch tokens
// exactly like account tokens. Signing matches routes/auth.js (same
// JWT_SECRET, jsonwebtoken defaults).
//
// Sync reliability: a 24-hour token expired whenever the phone app was not
// opened for a day, leaving the watch signed out. The token now lasts 7 days
// and a watch token can renew itself (POST /api/watch/refresh) on a rolling
// basis with NO absolute age cap: renewal only ends when the token is
// revoked, which happens exactly when authTokenVersion moves (password
// reset or sign-out-everywhere, checked in the refresh auth below and in
// middleware/auth.js for every other route). The refresh endpoint also
// accepts an EXPIRED watch token (signature still verified), so a watch
// that slept past its 7 days recovers on its own instead of demanding a
// phone re-pairing; revocation via tokenVersion is what keeps that safe.
const WATCH_TOKEN_LIFETIME = '7d';
const WATCH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// The ONLY endpoints a watch-scoped token may call — the exact set the watch
// app uses with its token (from the Swift sources): glucose reads for the
// bound patient, the active-alert list, and one-tap alert acknowledge.
// Everything else (profile, chat, circle, insights, push registration,
// glucose writes/stats/export, and the exchange endpoint itself) is 403.
function isWatchAllowedRequest(method, path) {
  if (method === 'GET') {
    return (
      path === '/glucose' ||
      path === '/glucose/' ||
      path === '/glucose/latest' ||
      path === '/glucose/latest/' ||
      /^\/glucose\/member-view\/[^/]+\/?$/.test(path) ||
      path === '/alerts' ||
      path === '/alerts/' ||
      path === '/pump/status' ||
      path === '/pump/status/'
    );
  }
  if (method === 'POST') {
    // W-follow-up: a watch-scoped token may register the caller's OWN
    // watch PushKit tokens (complication pushes 403'd without this). It
    // writes only the token owner's own watchPushToken /
    // watchComplicationToken fields in routes/push.js.
    if (path === '/push/register-watch' || path === '/push/register-watch/') return true;
    if (path === '/watch/refresh' || path === '/watch/refresh/') return true;
    return /^\/alerts\/[^/]+\/acknowledge\/?$/.test(path);
  }
  return false;
}

// Global scope guard, registered in server.js for /api BEFORE the routers.
// It only inspects tokens that verify AND carry the watch scope; anything
// else passes through untouched so the per-route auth middleware keeps
// full control of full-account tokens, invalid tokens, and public routes.
function watchScopeGuard(req, res, next) {
  const authHeader = req.header('Authorization');
  if (!authHeader) return next();
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') return next();
  let decoded;
  try {
    decoded = jwt.verify(parts[1], process.env.JWT_SECRET);
  } catch (err) {
    return next();
  }
  if (decoded.scope !== 'watch' && decoded.purpose !== 'watch') return next();
  if (isWatchAllowedRequest(req.method, req.path)) return next();
  return res.status(403).json({ message: 'Watch token is not permitted for this endpoint' });
}

// Route-level guards for routes/glucose.js — these run AFTER the auth
// middleware, so req.tokenScope / req.watchPatientId are already set.
// Full account tokens pass through unaffected.
function denyWatchScope(req, res, next) {
  if (req.tokenScope === 'watch') {
    return res.status(403).json({ message: 'Watch token is not permitted for this endpoint' });
  }
  return next();
}

// Own-data glucose reads (/ and /latest): a watch token may use them only
// when the token's patient IS the account itself (warrior account).
function requireWatchPatientSelf(req, res, next) {
  if (req.tokenScope !== 'watch') return next();
  if (!req.watchPatientId || req.watchPatientId !== String(req.user.userId)) {
    return res.status(403).json({ message: 'Watch token is not permitted for this patient' });
  }
  return next();
}

// Member-view reads: the :ownerId param must be the token's bound patient.
function requireWatchPatientMatch(req, res, next) {
  if (req.tokenScope !== 'watch') return next();
  if (!req.watchPatientId || req.watchPatientId !== String(req.params.ownerId)) {
    return res.status(403).json({ message: 'Watch token is not permitted for this patient' });
  }
  return next();
}

// Exchange is a sensitive minting operation — rate-limit it the same way the
// other sensitive routes are limited (cf. watchClaimLimiter in routes/auth.js).
// 60 per 10 minutes leaves ample room for foreground/context pushes, which
// happen on app activation, reachability changes, and the 5-minute timer.
const exchangeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  message: { message: 'Too many watch token requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Mint a watch-scoped token for a user document (audit P0-2 / A1).
 * Shared by the exchange endpoint below and by POST /api/auth/watch-claim
 * (routes/auth.js), which previously minted a FULL 30-day account token.
 * The user doc must carry authTokenVersion, activeViewingId and
 * linkedOwnerId (a full document or that select) for the binding to work.
 */
function mintWatchToken(user, { authAt } = {}) {
  // The one warrior this token may read: the account being viewed for a
  // caregiver (activeViewingId, falling back to the legacy linkedOwnerId),
  // or the account itself for a warrior.
  const patientId = (user.activeViewingId || user.linkedOwnerId || user._id).toString();
  const watchToken = jwt.sign(
    {
      userId: user._id.toString(),
      sub: user._id.toString(),
      scope: 'watch',
      purpose: 'watch',
      patientId,
      tokenVersion: user.authTokenVersion ?? 0,
      authAt: authAt || Math.floor(Date.now() / 1000),
    },
    process.env.JWT_SECRET,
    { expiresIn: WATCH_TOKEN_LIFETIME }
  );
  return {
    watchToken,
    expiresAt: new Date(Date.now() + WATCH_TOKEN_TTL_MS).toISOString(),
    patientId,
  };
}

// @route   POST /api/watch/exchange-token
// @desc    Exchange a full account JWT for a short-lived watch-scoped token
// @access  Private (full account token only — a watch token cannot mint)
router.post('/exchange-token', exchangeLimiter, auth, async (req, res) => {
  try {
    if (req.tokenScope === 'watch') {
      return res.status(403).json({ message: 'Watch tokens cannot be exchanged' });
    }
    const user = await User.findById(req.user.userId)
      .select('authTokenVersion activeViewingId linkedOwnerId');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const { watchToken, expiresAt, patientId } = mintWatchToken(user);

    res.json({
      watchToken,
      expiresAt,
      patientId,
    });
  } catch (err) {
    console.error('Watch token exchange error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Auth for POST /refresh ONLY. Differs from middleware/auth.js in one way:
// an expired watch token is accepted (signature and tokenVersion still
// verified against the account's current authTokenVersion), because the
// whole point of the endpoint is to recover a lapsed watch without the
// phone. Non-watch tokens are rejected here; every other route keeps using
// the standard middleware, where expiry still means 401.
async function refreshAuth(req, res, next) {
  const authHeader = req.header('Authorization');
  if (!authHeader) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ message: 'Invalid token format' });
  }
  let decoded;
  try {
    decoded = jwt.verify(parts[1], process.env.JWT_SECRET, { ignoreExpiration: true });
  } catch (err) {
    return res.status(401).json({ message: 'Token is not valid' });
  }
  if (decoded.scope !== 'watch' && decoded.purpose !== 'watch') {
    return res.status(401).json({ message: 'Token is not valid' });
  }
  try {
    const user = await User.findById(decoded.userId).select('authTokenVersion');
    if (!user || (decoded.tokenVersion ?? 0) !== (user.authTokenVersion ?? 0)) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
  } catch (err) {
    console.error('Watch refresh authentication error:', err);
    return res.status(503).json({ message: 'Watch authentication temporarily unavailable' });
  }
  req.user = decoded;
  req.tokenScope = 'watch';
  req.watchPatientId = decoded.patientId ? String(decoded.patientId) : null;
  return next();
}

// @route   POST /api/watch/refresh
// @desc    Renew a watch token without the phone. Rolling renewal with no
//          absolute age cap: keeps the original patient binding and the
//          original authAt (when the phone last exchanged), and ends only
//          when the token is revoked via authTokenVersion (password reset
//          / sign-out-everywhere) or the patient binding stops resolving.
// @access  Private (watch-scoped token only; an expired one is accepted —
//          see refreshAuth)
router.post('/refresh', exchangeLimiter, refreshAuth, async (req, res) => {
  try {
    if (req.tokenScope !== 'watch' || !req.watchPatientId) {
      return res.status(403).json({ message: 'Only watch tokens can be refreshed' });
    }
    const authAtSec = Number(req.user.authAt) || Number(req.user.iat) || Math.floor(Date.now() / 1000);
    const user = await User.findById(req.user.userId)
      .select('authTokenVersion activeViewingId linkedOwnerId');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if ((req.user.tokenVersion ?? 0) !== (user.authTokenVersion ?? 0)) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
    // The bound patient must still be reachable: the account itself, or a
    // circle the account is still an active member of.
    if (req.watchPatientId !== String(user._id)) {
      const ctx = await resolveViewingContext(String(user._id), req.watchPatientId);
      if (String(ctx.targetUserId) !== req.watchPatientId) {
        return res.status(403).json({ message: 'Watch token is no longer valid for this patient' });
      }
    }
    const minted = mintWatchToken(
      { _id: user._id, authTokenVersion: user.authTokenVersion, activeViewingId: req.watchPatientId },
      { authAt: authAtSec }
    );
    res.json({ watchToken: minted.watchToken, expiresAt: minted.expiresAt, patientId: minted.patientId });
  } catch (err) {
    console.error('Watch token refresh error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

router.watchScopeGuard = watchScopeGuard;
router.refreshAuth = refreshAuth;
router.mintWatchToken = mintWatchToken;
router.denyWatchScope = denyWatchScope;
router.requireWatchPatientSelf = requireWatchPatientSelf;
router.requireWatchPatientMatch = requireWatchPatientMatch;

module.exports = router;
