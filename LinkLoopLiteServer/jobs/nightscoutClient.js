/**
 * nightscoutClient.js
 * Shared Nightscout fetch / validate / dedupe / store logic (audit P2-11,
 * overhaul B8). Used by BOTH routes/nightscout.js (manual connect / status /
 * sync) and jobs/nightscoutSync.js (background sync) so there is exactly one
 * implementation of the SSRF guard, the 20-600 mg/dL value validation, the
 * timestamp validation, and the batch timestamp dedupe.
 *
 * This module never triggers alerts and never logs credentials: callers
 * trigger checkGlucoseAlert themselves (the same call the Dexcom paths make),
 * and the Nightscout API secret is only ever placed in the api-secret header.
 */

const axios = require('axios');
const GlucoseReading = require('../models/GlucoseReading');
const { encryptCredential, decryptCredential, isCurrentCredential } = require('../services/credentialVault');

// ── Nightscout direction → LinkLoop trend mapping ────────────────────────────
const DIRECTION_MAP = {
  DoubleUp:       { trend: 'rising_fast',  arrow: '↑↑' },
  SingleUp:       { trend: 'rising',       arrow: '↑'  },
  FortyFiveUp:    { trend: 'rising',       arrow: '↗'  },
  Flat:           { trend: 'stable',       arrow: '→'  },
  FortyFiveDown:  { trend: 'falling',      arrow: '↘'  },
  SingleDown:     { trend: 'falling',      arrow: '↓'  },
  DoubleDown:     { trend: 'falling_fast', arrow: '↓↓' },
  'NOT COMPUTABLE': { trend: 'stable',     arrow: '→'  },
  'RATE OUT OF RANGE': { trend: 'stable',  arrow: '→'  },
};

function mapDirection(direction) {
  return DIRECTION_MAP[direction] || { trend: 'stable', arrow: '→' };
}

// ── SSRF guard ───────────────────────────────────────────────────────────────
// True when a dotted-quad IPv4 literal is in a loopback / private /
// link-local / unspecified range: 127/8, 10/8, 172.16/12, 192.168/16,
// 169.254/16 (includes the 169.254.169.254 cloud-metadata address), 0/8.
function isBlockedIpv4(hostname) {
  if (typeof hostname !== 'string') return false;
  const parts = hostname.split('.');
  if (parts.length !== 4 || !parts.every(p => /^\d+$/.test(p))) return false;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    a === 0
  );
}

// True when a hostname (from a parsed URL — WHATWG parsing has already
// lowercased it and normalised decimal / hex IPv4 forms to a dotted quad)
// is a blocked name or IP literal.
function isBlockedHostname(rawHostname) {
  // URL.hostname keeps the brackets on IPv6 literals ('[::1]')
  const hostname = String(rawHostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) return true;

  // Names that never legitimately point at a public Nightscout site
  if (hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')) {
    return true;
  }

  if (isBlockedIpv4(hostname)) return true;

  if (hostname.includes(':')) {
    // IPv6 literal: loopback, unspecified, link-local (fe80::/10),
    // unique-local (fc00::/7)
    if (hostname === '::1' || hostname === '::') return true;
    if (/^fe[89ab][0-9a-f]*:/.test(hostname)) return true;
    if (/^f[cd][0-9a-f]*:/.test(hostname)) return true;
    // IPv4-mapped IPv6 — the URL parser renders e.g. [::ffff:127.0.0.1]
    // as '[::ffff:7f00:1]', so check both the dotted and hex forms
    const mappedDotted = hostname.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedDotted && isBlockedIpv4(mappedDotted[1])) return true;
    const mappedHex = hostname.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
      if (isBlockedIpv4(ipv4)) return true;
    }
  }

  return false;
}

// Normalise the user-provided URL (strip trailing slash, ensure https).
// Returns null for anything unsafe or unparseable.
// HTTPS is required by default (audit P2-11): a plain http URL is accepted
// ONLY when options.allowInsecureHttp is true — the explicit per-user opt-in
// stored on the user's Nightscout config (nightscout.allowInsecureHttp).
// NOTE: this guard works on the literal host in the URL only. It cannot see
// where a public hostname actually resolves (DNS rebinding / a public name
// pointing at a private address) and it does not re-check redirect targets —
// no DNS resolution is performed here.
function normalizeNightscoutUrl(url, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  if (typeof url !== 'string') return null;
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    if (parsed.protocol === 'http:' && !opts.allowInsecureHttp) return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isBlockedHostname(parsed.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

// ── Fetch helpers ────────────────────────────────────────────────────────────
function nightscoutHeaders(apiSecret) {
  const headers = {};
  if (apiSecret) headers['api-secret'] = apiSecret;
  return headers;
}

// GET /api/v1/status.json — used by the connect route to verify a site.
// Throws the axios error on failure, exactly like the route's inline call.
async function fetchNightscoutStatus(nsUrl, apiSecret) {
  const { data } = await axios.get(`${nsUrl}/api/v1/status.json`, {
    headers: nightscoutHeaders(apiSecret),
    timeout: 10000,
  });
  return data;
}

// GET /api/v1/entries/sgv.json — the 36 most recent SGV entries
// (~3 hours of 5-minute readings), exactly what the manual sync fetched.
async function fetchNightscoutEntries(nsUrl, apiSecret) {
  const { data } = await axios.get(`${nsUrl}/api/v1/entries/sgv.json`, {
    headers: nightscoutHeaders(apiSecret),
    params: { count: 36 },
    timeout: 15000,
  });
  return data;
}

// ── Parse / validate ─────────────────────────────────────────────────────────
// Same validation the Dexcom paths apply (audit P2-11): value must be a
// finite number in 20-600 mg/dL (out-of-range values are dropped, not
// stored) and the timestamp must parse to a valid Date. Nightscout entries
// carry dateString (ISO) and/or date (ms epoch) — dateString wins, as before.
function parseNightscoutEntries(entries) {
  const readings = [];
  if (!Array.isArray(entries)) return readings;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    const value = Number(entry.sgv);
    if (!Number.isFinite(value) || value < 20 || value > 600) continue;

    const timestamp = entry.dateString ? new Date(entry.dateString) : new Date(entry.date);
    if (Number.isNaN(timestamp.getTime())) continue;

    const { trend, arrow } = mapDirection(entry.direction);
    readings.push({
      value: Math.round(value),
      unit: 'mg/dL',
      trend,
      trendArrow: arrow,
      source: 'nightscout',
      notes: '',
      timestamp,
    });
  }
  return readings;
}

// ── Sync one user ────────────────────────────────────────────────────────────
// Shared by the manual route sync and the background job. `user` is a
// Mongoose user document carrying the nightscout subdocument.
// Returns { entriesCount, synced, latest, latestValue } where `latest` is
// the newest newly-inserted reading (or null). Alert checks are the caller's
// job so each caller keeps its own log prefix. Throws on fetch failure
// (including a 401 from the Nightscout site) and on an unsafe stored URL
// (err.code === 'INVALID_NIGHTSCOUT_URL').
// Side effects, mirroring the old manual sync: a legacy plaintext API secret
// is re-encrypted and saved, and nightscout.lastSync is updated whenever the
// site returned at least one entry (the status endpoint surfaces that field,
// so background syncs show up there with no new API).
async function syncNightscoutForUser(user) {
  const nsUrl = normalizeNightscoutUrl(user.nightscout.url, {
    allowInsecureHttp: user.nightscout.allowInsecureHttp === true,
  });
  if (!nsUrl) {
    const err = new Error('Invalid Nightscout URL');
    err.code = 'INVALID_NIGHTSCOUT_URL';
    throw err;
  }

  let apiSecret = null;
  if (user.nightscout.apiSecret) {
    apiSecret = isCurrentCredential(user.nightscout.apiSecret)
      ? decryptCredential(user.nightscout.apiSecret)
      : user.nightscout.apiSecret;
    if (!isCurrentCredential(user.nightscout.apiSecret)) {
      user.nightscout.apiSecret = encryptCredential(apiSecret);
      await user.save();
    }
  }

  const entries = await fetchNightscoutEntries(nsUrl, apiSecret);

  if (!Array.isArray(entries) || entries.length === 0) {
    return { entriesCount: 0, synced: 0, latest: null, latestValue: null };
  }

  const candidates = parseNightscoutEntries(entries);

  // Dedupe against stored readings by timestamp, batch-checked over the
  // fetched window — NOT a single high-water mark (audit P2-11): a reading
  // at/below the newest stored timestamp that was never stored (backfill,
  // out-of-order delivery, other gaps) is still inserted, and a duplicate
  // timestamp inside one response is inserted only once. Same pattern as
  // jobs/dexcomSync.js (find in window → Set of ISO timestamps).
  const newReadings = [];
  if (candidates.length > 0) {
    const times = candidates.map(r => r.timestamp.getTime());
    const existingReadings = await GlucoseReading.find({
      userId: user._id,
      source: 'nightscout',
      timestamp: { $gte: new Date(Math.min(...times)), $lte: new Date(Math.max(...times)) },
    }).select('timestamp');
    const existingTimestamps = new Set(existingReadings.map(r => r.timestamp.toISOString()));

    const seenInBatch = new Set();
    for (const candidate of candidates) {
      const key = candidate.timestamp.toISOString();
      if (existingTimestamps.has(key) || seenInBatch.has(key)) continue;
      seenInBatch.add(key);
      newReadings.push({ userId: user._id, ...candidate });
    }
  }

  if (newReadings.length > 0) {
    await GlucoseReading.insertMany(newReadings);
  }

  // Update lastSync timestamp — the same field the manual sync maintained
  user.nightscout.lastSync = new Date();
  await user.save();

  const latest = newReadings.length > 0
    ? newReadings.reduce((a, b) => (new Date(a.timestamp) > new Date(b.timestamp) ? a : b))
    : null;

  return {
    entriesCount: entries.length,
    synced: newReadings.length,
    latest,
    latestValue: latest ? latest.value : null,
  };
}

module.exports = {
  DIRECTION_MAP,
  mapDirection,
  isBlockedHostname,
  isBlockedIpv4,
  normalizeNightscoutUrl,
  nightscoutHeaders,
  fetchNightscoutStatus,
  fetchNightscoutEntries,
  parseNightscoutEntries,
  syncNightscoutForUser,
};
