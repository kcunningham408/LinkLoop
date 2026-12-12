const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    unique: true,
    sparse: true,
    lowercase: true,
    trim: true
  },
  phone: {
    type: String,
    unique: true,
    sparse: true,
    trim: true
  },
  pendingEmail: { type: String, lowercase: true, trim: true, default: null },
  emailVerificationToken: { type: String, default: null },
  emailVerificationExpiry: { type: Date, default: null },
  emailVerificationAttempts: { type: Number, default: 0 },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  role: {
    type: String,
    enum: ['warrior', 'member', 'hybrid', 'admin'],
    default: 'warrior'
  },
  // For Loop Members: the T1D Warrior whose data they are linked to
  // DEPRECATED — kept for backward compatibility. Use activeViewingId + CareCircle lookup instead.
  linkedOwnerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  // Cross-Circle: which warrior's data this user is currently viewing
  // null = viewing own data (warrior default) or no active circle (member default)
  activeViewingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  // Optional display name the member uses for their warrior (e.g. "Shayla", "My Daughter")
  warriorDisplayName: {
    type: String,
    default: null
  },
  profileEmoji: {
    type: String,
    default: '😊'
  },
  // Base64 data URI for profile photo (client-resized to ≤200×200 JPEG before upload)
  avatar: {
    type: String,
    default: null
  },
  // Warrior-authored emergency instructions, shown to circle members when an
  // urgent alert escalates (e.g. "Call me first, spare kit in the nightstand").
  responseProtocol: {
    type: String,
    default: null,
    maxlength: 500
  },
  // Temporary sensor status — suppresses no-data alerts and tells members why
  // readings have stopped (warmup, charging, no sensor). Expires at `until`.
  sensorStatus: {
    reason: { type: String, default: null, maxlength: 100 },
    until: { type: Date, default: null }
  },
  // Weekly deterministic pattern insight (e.g. "Lows cluster Tue afternoons")
  patternFlag: {
    text: { type: String, default: null },
    computedAt: { type: Date, default: null }
  },
  settings: {
    lowThreshold: { type: Number, default: 70 },
    highThreshold: { type: Number, default: 180 },
    highAlertDelay: { type: Number, default: 0 },  // minutes glucose must stay above highThreshold before alerting (0 = immediate)
    shareRealTimeGlucose: { type: Boolean, default: true },
    lowAlerts: { type: Boolean, default: true },
    highAlerts: { type: Boolean, default: true },
    // Display unit preference — values are always STORED in mg/dL
    glucoseUnit: { type: String, enum: ['mgdl', 'mmol'], default: 'mgdl' },
    // These were referenced by the app but missing from the schema, so
    // Mongoose strict mode silently dropped them on save (toggles never persisted)
    healthKitSync: { type: Boolean, default: false },
    healthKitWriteBack: { type: Boolean, default: true },
    liveActivity: { type: Boolean, default: false },
    // Member "quiet confidence" mode — only critical/urgent alerts push;
    // routine highs are summarized in the 7 AM overnight report instead
    quietMode: { type: Boolean, default: false },
    // Warrior quiet hours (Wave 3a): while enabled and the local time in
    // the warrior's top-level `timezone` is inside [start, end) ("HH:MM",
    // may wrap past midnight), routine low/high/predicted pushes are
    // suppressed. Urgent-low and no-data pushes always go through.
    quietHours: {
      enabled: { type: Boolean, default: false },
      start: { type: String, default: '22:00' },
      end: { type: String, default: '07:00' }
    }
  },
  // Dexcom Individual Access API (OAuth) — official, ~3h data delay until approved
  dexcom: {
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    tokenExpiry: { type: Date, default: null },
    dexcomUserId: { type: String, default: null },
    connected: { type: Boolean, default: false },
    lastSync: { type: Date, default: null }
  },
  dexcomOAuth: {
    stateHash: { type: String, default: null },
    stateExpiry: { type: Date, default: null }
  },
  // Dexcom Share API — real-time, same feed as Follow app, uses username+password
  dexcomShare: {
    username: { type: String, default: null },
    passwordEncrypted: { type: String, default: null },
    accountId: { type: String, default: null },
    sessionId: { type: String, default: null },
    region: { type: String, enum: ['us', 'ous'], default: 'us' },
    connected: { type: Boolean, default: false },
    lastSync: { type: Date, default: null },
    // Share circuit breaker (audit P1-3): consecutive auth-failure count,
    // the next time a sync attempt is allowed, and when an empty result
    // last triggered a full credential re-login (rate-limited to 1/hour).
    shareFailureCount: { type: Number, default: 0 },
    shareNextRetryAt: { type: Date, default: null },
    shareLastEmptyReauthAt: { type: Date, default: null },
    // True only when Dexcom explicitly rejected the stored credentials
    // (SSO_AuthenticateAccountNotFound). Transient failures never set it,
    // and automatic recovery never retries a user who has it set.
    shareReconnectRequired: { type: Boolean, default: false }
  },
  // Nightscout — universal CGM bridge (Dexcom, Libre, Medtronic, etc.)
  nightscout: {
    url: { type: String, default: null },          // e.g. https://mysite.herokuapp.com
    apiSecret: { type: String, default: null },     // SHA-1 hashed or plain — sent as api-secret header
    connected: { type: Boolean, default: false },
    lastSync: { type: Date, default: null },
    // Explicit opt-in to a plain http:// Nightscout URL (audit P2-11).
    // Default false: https is required unless the user opts in at connect.
    allowInsecureHttp: { type: Boolean, default: false }
  },
  // Tandem Source (t:connect) — server-side pump sync (2026-12-08, Kc:
  // pump data must stay current for the warrior, the Circle and the
  // watch even when the phone app is closed). The password is stored
  // through credentialVault (AES-256-GCM), exactly like dexcomShare, and
  // is sent only to Tandem's login endpoint. Read-only status sync; the
  // server can never command the pump.
  tandem: {
    email: { type: String, default: null },
    passwordEncrypted: { type: String, default: null, select: false },
    pumpModelKey: { type: String, default: null },  // tandem-mobi | tandem-tslim
    connected: { type: Boolean, default: false },
    connectedAt: { type: Date, default: null },
    lastSync: { type: Date, default: null },
    lastError: { type: String, default: null },     // invalid_credentials | no_pump_data | network | null
    failureCount: { type: Number, default: 0 },
    nextRetryAt: { type: Date, default: null }
  },
  // Expo push token for native push notifications
  pushToken: {
    type: String,
    default: null
  },
  // APNs push token for Apple Watch sync
  watchPushToken: {
    type: String,
    default: null
  },
  // PushKit token for Apple Watch COMPLICATION pushes (apns-push-type: complication).
  // Distinct from watchPushToken — registered by the watch app via PKPushRegistry.
  watchComplicationToken: {
    type: String,
    default: null
  },
  // Daily complication push budget tracker — Apple grants ~50/day per device.
  // `lastState` (in|low|high) lives on the WARRIOR doc for crossing detection;
  // `day/count/lastPushAt` track the budget of THIS user's watch.
  complicationPush: {
    day: { type: String, default: null },        // YYYY-MM-DD (UTC)
    count: { type: Number, default: 0 },
    lastPushAt: { type: Date, default: null },
    lastState: { type: String, default: null }
  },
  // IANA timezone string (e.g. "America/Los_Angeles") — sent alongside push token
  timezone: {
    type: String,
    default: 'America/New_York'
  },
  // Per-category push notification preferences (all ON by default)
  pushPreferences: {
    glucoseAlerts:   { type: Boolean, default: true },  // low, high, urgent, rapid change
    acknowledgments: { type: Boolean, default: true },  // someone acknowledged an alert
    alertResolved:   { type: Boolean, default: true },  // warrior resolved an alert
    newMessages:     { type: Boolean, default: true },  // 1-on-1 chat messages
    groupMessages:   { type: Boolean, default: true },  // group Care Circle messages
    pumpBoluses:     { type: Boolean, default: false },
    dailyInsights:   { type: Boolean, default: true },  // 7 PM daily AI insight push
    overnightReports:{ type: Boolean, default: true },  // 7 AM overnight summary push
  },
  // Last time the user opened the app / made an API call
  lastActive: {
    type: Date,
    default: null
  },
  // Password reset
  resetToken: {
    type: String,
    default: null
  },
  resetTokenExpiry: {
    type: Date,
    default: null
  },
  resetAttempts: {
    type: Number,
    default: 0
  },
  authTokenVersion: {
    type: Number,
    default: 0
  },
  // Apple Watch pairing — 6-digit code the Watch enters to get a JWT
  watchPairCode: {
    type: String,
    default: null
  },
  watchPairExpiry: {
    type: Date,
    default: null
  },
  watchPairAttempts: {
    type: Number,
    default: 0
  },
  // Entitlement plan (overhaul C3): 'grandfathered' | 'free' | 'premium'
  // when set explicitly; null = unset, and services/entitlements.js
  // resolves the effective plan (grandfather rule for accounts created
  // before the entitlement system). Nothing gates on this yet.
  plan: {
    type: String,
    default: null
  },
  // Multi-warrior households (overhaul C4): reserves the grouping key
  // that will link the accounts following / caring for multiple
  // warriors in one household. NOT read anywhere yet — per-warrior
  // settings and alerts already key off each warrior's own user
  // document; this field is a schema reservation only.
  householdId: {
    type: String,
    default: null,
    index: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Require at least email or phone
userSchema.pre('validate', function(next) {
  if (!this.email && !this.phone) {
    next(new Error('Either email or phone number is required'));
  } else {
    next();
  }
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
