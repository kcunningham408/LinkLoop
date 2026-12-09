/**
 * demoData.js — Demo mode sample data (Wave 2b / B2).
 *
 * A clearly-labeled, fully fictional dataset for "Alex", a T1D warrior.
 * Used by services/api.js when demo mode is on (see setDemoMode): read
 * endpoints listed in resolveDemoRequest return this canned data instead
 * of hitting the network, and EVERY write is blocked by api.js before it
 * gets here. No server account, no credentials, no real health data.
 *
 * Readings are generated as one internally consistent trailing 24 hours
 * (5-minute cadence, like a real CGM): latest, list, and stats are all
 * derived from the same series, so the numbers agree across screens.
 */

export const DEMO_MODE_KEY = '@linkloop_demo_mode';

export const DEMO_USER = {
  id: 'demo-alex',
  _id: 'demo-alex',
  name: 'Alex (Demo)',
  email: 'demo@linkloop.example',
  phone: null,
  role: 'warrior',
  avatar: null,
  warriorDisplayName: 'Alex',
  linkedOwnerId: null,
  activeViewingId: null,
  responseProtocol: 'Call Mom first. Juice box is in the kitchen drawer.',
  settings: {
    lowThreshold: 70,
    highThreshold: 180,
    highAlertDelay: 0,
    glucoseUnit: 'mgdl',
    liveActivity: false,
    healthKitSync: false,
  },
  createdAt: '2026-01-05T15:00:00.000Z',
};

// ── Reading series ────────────────────────────────────────────────

const FIVE_MIN_MS = 5 * 60 * 1000;
const LOW = 70;
const HIGH = 180;

function trendFor(delta) {
  if (delta >= 9) return 'rising_fast';
  if (delta >= 3) return 'rising';
  if (delta <= -9) return 'falling_fast';
  if (delta <= -3) return 'falling';
  return 'stable';
}

// Deterministic pseudo-random (same story every launch, no Math.random drift)
function makeRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const gauss = (x, center, width) => Math.exp(-((x - center) ** 2) / (2 * width * width));

let _seriesCache = null;

/** Full trailing-24h series, oldest → newest, 5-minute cadence. */
export function buildDemoSeries() {
  if (_seriesCache) return _seriesCache;
  const rand = makeRand(20261018);
  const count = 288; // 24h at 5-minute cadence
  const end = Date.now() - 2 * 60 * 1000; // latest reading ~2 minutes ago
  const start = end - (count - 1) * FIVE_MIN_MS;
  const values = [];
  let prev = 124;
  for (let i = 0; i < count; i++) {
    const t = new Date(start + i * FIVE_MIN_MS);
    const hour = t.getHours() + t.getMinutes() / 60;
    // A believable day: gentle dawn rise, meal bumps, one overnight dip.
    let target = 117
      + 14 * Math.sin(((hour - 6) / 24) * Math.PI * 2)
      + 40 * gauss(hour, 7.6, 0.9)   // breakfast
      + 32 * gauss(hour, 12.6, 1.0)  // lunch
      + 88 * gauss(hour, 18.6, 1.1)  // dinner — peaks just over 200
      - 46 * gauss(hour, 2.7, 0.55); // overnight dip to ~68
    // Settle the last few readings into a calm, in-range "right now".
    if (i >= count - 4) target = 126 + (i - (count - 4)) * 1.5;
    const noisy = target + (rand() - 0.5) * 9;
    let v = Math.round(prev * 0.45 + noisy * 0.55);
    v = Math.max(63, Math.min(215, v));
    values.push(v);
    prev = v;
  }
  const series = values.map((value, i) => {
    const ref = values[Math.max(0, i - 3)]; // 15 minutes earlier
    return {
      _id: `demo-reading-${i}`,
      value,
      trend: trendFor(value - ref),
      timestamp: new Date(start + i * FIVE_MIN_MS).toISOString(),
      source: 'Dexcom Share (Demo)',
      notes: '',
    };
  });
  _seriesCache = series;
  return series;
}

function sliceHours(hours) {
  const series = buildDemoSeries();
  const h = Number.isFinite(hours) && hours > 0 ? hours : 24;
  const cutoff = Date.now() - h * 60 * 60 * 1000;
  return series.filter((r) => new Date(r.timestamp).getTime() >= cutoff);
}

/** Newest-first readings for the requested window (API order). */
export function getDemoReadings(hours = 24) {
  return [...sliceHours(hours)].reverse();
}

export function getDemoLatest() {
  const series = buildDemoSeries();
  return series[series.length - 1];
}

/** Stats computed from the same series, so they always agree with the chart. */
export function getDemoStats(hours = 24) {
  const rows = sliceHours(hours);
  if (rows.length === 0) {
    return { count: 0, average: 0, min: 0, max: 0, timeInRange: 0, timeBelow: 0, timeAbove: 0 };
  }
  const vals = rows.map((r) => r.value);
  const sum = vals.reduce((a, b) => a + b, 0);
  const inRange = vals.filter((v) => v >= LOW && v <= HIGH).length;
  const below = vals.filter((v) => v < LOW).length;
  return {
    count: vals.length,
    average: Math.round(sum / vals.length),
    min: Math.min(...vals),
    max: Math.max(...vals),
    timeInRange: Math.round((inRange / vals.length) * 100),
    timeBelow: Math.round((below / vals.length) * 100),
    timeAbove: Math.round(((vals.length - inRange - below) / vals.length) * 100),
  };
}

// ── Sample alerts / circle / insights ─────────────────────────────

const hoursAgo = (h) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

export const DEMO_ALERTS = [
  {
    _id: 'demo-alert-1',
    type: 'low',
    severity: 'warning',
    status: 'acknowledged',
    glucoseValue: 68,
    message: 'Low glucose: 68 mg/dL',
    createdAt: hoursAgo(6.8),
    acknowledgments: [
      { userId: 'demo-sarah', message: 'Juice box given — watching closely', timestamp: hoursAgo(6.7) },
    ],
    notifiedMembers: [],
  },
  {
    _id: 'demo-alert-2',
    type: 'high',
    severity: 'warning',
    status: 'resolved',
    glucoseValue: 202,
    message: 'High glucose: 202 mg/dL',
    createdAt: hoursAgo(3.1),
    acknowledgments: [],
    notifiedMembers: [],
  },
];

export const DEMO_MEMBERS = [
  {
    _id: 'demo-member-1',
    memberName: 'Sarah',
    memberEmoji: '👩',
    relationship: 'parent',
    status: 'accepted',
    responderTier: 'primary',
    permissions: { viewGlucose: true, receiveLowAlerts: true, receiveHighAlerts: true },
    memberId: { _id: 'demo-sarah', name: 'Sarah', avatar: null },
  },
  {
    _id: 'demo-member-2',
    memberName: 'Mike',
    memberEmoji: '👨',
    relationship: 'parent',
    status: 'accepted',
    responderTier: 'secondary',
    permissions: { viewGlucose: true, receiveLowAlerts: true, receiveHighAlerts: false },
    memberId: { _id: 'demo-mike', name: 'Mike', avatar: null },
  },
];

export const DEMO_ROSTER = [
  { _id: 'demo-roster-alex', name: 'Alex', emoji: '🦸', isYou: true, relationship: 'other', avatar: null },
  { _id: 'demo-roster-sarah', name: 'Sarah', emoji: '👩', isYou: false, relationship: 'parent', avatar: null },
  { _id: 'demo-roster-mike', name: 'Mike', emoji: '👨', isYou: false, relationship: 'parent', avatar: null },
];

export const DEMO_INSIGHTS = {
  insights: [
    {
      id: 'demo-insight-1',
      type: 'success',
      icon: '🎯',
      title: 'Strong time in range',
      summary: 'Alex spent most of the last 24 hours in range (70–180 mg/dL).',
      detail: 'Sample insight for the demo. In a real account, this card is generated from your own readings.',
    },
    {
      id: 'demo-insight-2',
      type: 'alert',
      icon: '🌙',
      title: 'Overnight dip',
      summary: 'One low around 2:40 AM (68 mg/dL) that recovered on its own.',
      detail: 'Sample insight for the demo. Sarah acknowledged the alert and noted a juice box.',
    },
    {
      id: 'demo-insight-3',
      type: 'info',
      icon: '🍽️',
      title: 'Post-dinner rise',
      summary: 'Evenings trend a little higher after dinner in this sample day.',
      detail: 'Sample insight for the demo, based on the fictional readings for Alex.',
    },
  ],
  summary: null,
};

// ── Request resolver (called by services/api.js in demo mode) ─────

function parseHours(endpoint) {
  const q = endpoint.includes('?') ? endpoint.split('?')[1] : '';
  const pair = q.split('&').find((p) => p.startsWith('hours='));
  const n = pair ? parseFloat(pair.split('=')[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 24;
}

const ok = (data) => ({ handled: true, data });

/**
 * Returns { handled: true, data } for a faked GET, { handled: true,
 * blocked: true } for ANY write, or { handled: false } for a GET we do
 * not fake (api.js turns that into a benign demo-miss error instead of
 * a real network call, so unfaked screens land on their empty states).
 */
export function resolveDemoRequest(endpoint, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') return { handled: true, blocked: true };

  const path = endpoint.split('?')[0];
  const hours = parseHours(endpoint);
  const nowIso = new Date().toISOString();

  if (path === '/users/me') return ok(DEMO_USER);
  if (path === '/glucose/latest') return ok(getDemoLatest());
  if (path === '/glucose') return ok(getDemoReadings(hours));
  if (path === '/glucose/stats') return ok(getDemoStats(hours));
  if (path.startsWith('/glucose/member-view/')) {
    return ok({
      latest: getDemoLatest(),
      stats: getDemoStats(hours),
      readings: getDemoReadings(hours),
      ownerName: 'Alex',
      lastCGMSync: nowIso,
      lastActive: nowIso,
      sensorStatus: null,
    });
  }
  if (path === '/alerts') return ok(DEMO_ALERTS);
  if (path === '/alerts/active') return ok({ activeCount: 0, alerts: [] });
  if (path === '/circle') return ok(DEMO_MEMBERS);
  if (path === '/circle/roster') return ok(DEMO_ROSTER);
  if (path === '/circle/my-circles') return ok({ circles: [], self: null });
  if (path === '/circle/my-membership') return ok({ status: 'active' });
  if (path === '/insights') return ok(DEMO_INSIGHTS);
  if (path === '/insights/ai-summary') {
    return ok({ aiSummary: 'Sample summary: a steady demo day for Alex — mostly in range, one overnight dip that recovered, and a gentle rise after dinner.' });
  }
  if (path === '/insights/ai-trends') return ok({ trends: [] });
  if (path === '/insights/daily-motivation') {
    return ok({ motivation: 'Steady days are built one reading at a time. Alex is doing great. 💪' });
  }
  if (path === '/insights/loop-score') return ok({ score: 86, label: 'Strong' });
  if (path === '/dexcom/share-status') {
    return ok({ connected: true, username: 'alex.demo', lastSync: nowIso, region: 'us' });
  }
  if (path === '/dexcom/status') return ok({ connected: true, lastSync: nowIso });
  if (path === '/nightscout/status') return ok({ connected: false, url: null, lastSync: null });
  if (path === '/chat/conversations') return ok([]);
  if (path === '/chat/group/messages') return ok([]);
  if (path === '/chat/group/info') return ok({ memberCount: 3 });
  if (/^\/chat\/[^/]+\/messages$/.test(path)) return ok([]);
  if (path === '/achievements') return ok([]);
  if (path === '/supplies') return ok([]);
  if (path === '/mood' || path === '/mood/stats') return ok(path === '/mood' ? [] : {});
  if (path === '/notes') return ok([]);
  if (path === '/events') return ok([]);
  if (path === '/challenges' || path === '/challenges/templates') return ok([]);

  return { handled: false };
}
