const jwt = require('jsonwebtoken');
const User = require('../models/User');

module.exports = async function(req, res, next) {
  const authHeader = req.header('Authorization');

  if (!authHeader) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ message: 'Invalid token format' });
  }

  const token = parts[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.userId).select('authTokenVersion');
    if (!user || (decoded.tokenVersion ?? 0) !== (user.authTokenVersion ?? 0)) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
    req.user = decoded;

    // Scope passthrough (audit P0-2 / overhaul A1): watch-scoped tokens are
    // minted by POST /api/watch/exchange-token and carry scope/purpose =
    // 'watch' plus a bound patientId. Expose both so route guards can confine
    // them; enforcement lives in routes/watch.js (watchScopeGuard, registered
    // in server.js) and routes/glucose.js (patient binding). The tokenVersion
    // check above already binds watch tokens to authTokenVersion, so a
    // password reset revokes them too. Full account tokens are unaffected.
    req.tokenScope = decoded.scope === 'watch' || decoded.purpose === 'watch' ? 'watch' : 'full';
    req.watchPatientId = decoded.patientId ? String(decoded.patientId) : null;

    // Touch lastActive (fire-and-forget, don't block the request)
    User.findByIdAndUpdate(decoded.userId, { lastActive: new Date() }).catch(() => {});

    next();
  } catch (err) {
    res.status(401).json({ message: 'Token is not valid' });
  }
};
