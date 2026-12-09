const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const axios = require('axios');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters');
}

const { startDexcomSyncJob } = require('./jobs/dexcomSync');
const { startNightscoutSyncJob } = require('./jobs/nightscoutSync');
const { startTandemSyncJob } = require('./jobs/tandemSync');
const { startDailyJobs } = require('./jobs/dailyJobs');
const { startAlertJobs } = require('./jobs/alertChecker');
const { startGlimmerDigestJob } = require('./jobs/glimmerDigestJob');

const app = express();

// Middleware
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',').map(origin => origin.trim()).filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed'));
  },
}));
app.use(express.json({ limit: '600kb', strict: true }));
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: req => req.path === '/health',
  message: { message: 'Too many requests. Please try again shortly.' },
}));
app.use((req, res, next) => {
  res.setTimeout(35_000, () => res.status(503).json({ message: 'Request timed out' }));
  next();
});

// Static pages (privacy policy, terms, support)
app.use(express.static(path.join(__dirname, 'public')));
app.get('/privacy', (req, res) => res.sendFile(path.join(__dirname, 'public', 'privacy.html')));
app.get('/terms', (req, res) => res.sendFile(path.join(__dirname, 'public', 'terms.html')));
app.get('/support', (req, res) => res.sendFile(path.join(__dirname, 'public', 'support.html')));

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/linkloop')
  .then(async () => {
    console.log('✅ Connected to MongoDB');
    // Drop the old bad unique index on CareCircle that blocked multiple pending invites
    try {
      await mongoose.connection.collection('carecircles').dropIndex('ownerId_1_memberId_1');
      console.log('✅ Dropped old CareCircle unique index');
    } catch (e) {
      // Index may not exist or already dropped — that's fine
    }
    // Thresholds saved before the 300 mg/dL cap (2026-12-08) painted 302
    // green on the Home hero; bring them inside the valid range once.
    try {
      const User = require('./models/User');
      const r = await User.updateMany({ 'settings.highThreshold': { $gt: 300 } }, { $set: { 'settings.highThreshold': 300 } });
      if (r.modifiedCount) console.log(`Clamped ${r.modifiedCount} high threshold(s) to 300 mg/dL`);
    } catch (e) {
      console.error('Threshold clamp skipped:', e.message);
    }
    startDexcomSyncJob();
    startNightscoutSyncJob();
    startTandemSyncJob();
    startDailyJobs();
    // Escalation ladder + no-data watchdog (jobs/alertChecker.js). This call
    // was missing, so urgent-alert escalation and no-data alerts never ran.
    startAlertJobs();
    startGlimmerDigestJob();
  })
  .catch(err => console.error('❌ MongoDB connection error:', err));

// Routes
// Watch scope guard (audit P0-2): rejects watch-scoped tokens on every /api
// endpoint except the glucose reads + alert acknowledge the watch uses.
// Full account tokens pass straight through to the per-route auth checks.
app.use('/api', require('./routes/watch').watchScopeGuard);
app.use('/api/watch', require('./routes/watch'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/glucose', require('./routes/glucose'));
app.use('/api/circle', require('./routes/circle'));
app.use('/api/insights', require('./routes/insights'));
app.use('/api/glimmer', require('./routes/glimmer'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/alerts', require('./routes/alerts'));
app.use('/api/supplies', require('./routes/supplies'));
app.use('/api/dexcom', require('./routes/dexcom'));
app.use('/api/nightscout', require('./routes/nightscout'));
app.use('/api/mood', require('./routes/mood'));
app.use('/api/achievements', require('./routes/achievements'));
app.use('/api/notes', require('./routes/notes'));
app.use('/api/challenges', require('./routes/challenges'));
app.use('/api/push', require('./routes/push'));
app.use('/api/events', require('./routes/events'));
app.use('/api/pump', require('./routes/pump'));

// Health check endpoint
app.get('/api/health', (req, res) => {
  const dbState = mongoose.connection.readyState;
  const states = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const groqConfigured = !!(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'PASTE_YOUR_KEY_HERE');
  res.json({
    status: dbState === 1 ? 'ok' : 'degraded',
    message: 'LinkLoop Server is running! ⚡',
    database: states[dbState] || 'unknown',
    ai: groqConfigured ? 'configured' : 'not configured',
  });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large') return res.status(413).json({ message: 'Request body is too large' });
  if (err instanceof SyntaxError) return res.status(400).json({ message: 'Invalid JSON request body' });
  if (err?.message === 'Origin not allowed') return res.status(403).json({ message: 'Origin not allowed' });
  console.error('[Server] Unhandled request error:', err?.message || err);
  return res.status(500).json({ message: 'Server error' });
});

// Start server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`⚡ LinkLoop Server running on port ${PORT}`);
});

// ── Keep-alive ping — prevents Render free tier from sleeping ─────
// Pings our own health endpoint every 4 minutes (must be < 5 min to keep cron alive)
const SERVER_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
setInterval(async () => {
  try {
    await axios.get(`${SERVER_URL}/api/health`);
    console.log('[KeepAlive] Pinged successfully');
  } catch (err) {
    console.log('[KeepAlive] Ping failed:', err.message);
  }
}, 4 * 60 * 1000); // every 4 minutes — keeps server awake so Dexcom cron never misses
