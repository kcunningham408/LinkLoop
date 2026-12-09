import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import API_URL from '../config/api';
import { resolveDemoRequest } from './demoData';

// ── Demo mode (B2) ────────────────────────────────────────────────
// When on, apiRequest serves canned sample data for Alex (demoData.js)
// and blocks every write. AuthContext owns the flag; DemoBanner
// registers the toast shown when a write is blocked.
let _demoMode = false;
let _demoWriteHandler = null;
export const setDemoMode = (on) => { _demoMode = !!on; };
export const isDemoMode = () => _demoMode;
export const setDemoWriteHandler = (fn) => { _demoWriteHandler = fn; };
export const DEMO_WRITE_MESSAGE = 'Demo mode — connect your account to save changes';

// Token management — stored in SecureStore (iOS Keychain / Android Keystore).
// AsyncStorage is plaintext on disk, so the auth token no longer lives there.
// keychainService 'linkloop' + AFTER_FIRST_UNLOCK lets the native Watch bridge
// (WatchSessionManager.swift) read the token, including from background tasks.
const SECURE_OPTS = {
  keychainService: 'linkloop',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};
let authToken = null;

export const setToken = async (token) => {
  authToken = token;
  await SecureStore.setItemAsync('authToken', token, SECURE_OPTS);
};

export const getToken = async () => {
  if (!authToken) {
    authToken = await SecureStore.getItemAsync('authToken', SECURE_OPTS);
    // Upgrade migration: releases before the named `linkloop` service used
    // Expo SecureStore's default Keychain/Keystore service. Read that value
    // once and copy it forward so installing an app update never looks like
    // a logout.
    if (!authToken) {
      const previousSecureToken = await SecureStore.getItemAsync('authToken').catch(() => null);
      if (previousSecureToken) {
        authToken = previousSecureToken;
        await SecureStore.setItemAsync('authToken', previousSecureToken, SECURE_OPTS);
      }
    }
    // One-time migration: older versions kept the token in AsyncStorage
    if (!authToken) {
      const legacy = await AsyncStorage.getItem('authToken');
      if (legacy) {
        authToken = legacy;
        await SecureStore.setItemAsync('authToken', legacy, SECURE_OPTS);
        await AsyncStorage.removeItem('authToken');
      }
    }
  }
  return authToken;
};

export const clearToken = async (propagateToWatch = false) => {
  authToken = null;
  // Watch sign-out propagation fires ONLY on a genuine user-initiated
  // sign-out (authAPI.logout, account deletion). A 401 somewhere in the
  // app must never reach the Watch: upstream services answer 401 for
  // their own dead sessions (e.g. POST /dexcom/sync returns 401 'Dexcom
  // session expired. Please reconnect.'), and treating those as account
  // sign-outs wiped the Watch's token almost daily, stranding it on the
  // pairing screen (2026-12-05 watch-persistence fix).
  if (propagateToWatch) {
    try {
      NativeModules.LinkLoopWidgetBridge?.clearWatch?.()?.catch?.(() => {});
    } catch {
      // Non-critical.
    }
  }
  await SecureStore.deleteItemAsync('authToken', SECURE_OPTS).catch(() => {});
  await AsyncStorage.multiRemove(['authToken', 'cachedUser']);
};

// Cached user — avoids a network round-trip on every cold start.
// B13 (profile cache diet): the avatar is a base64 data URI and can be
// hundreds of KB — never persist it in AsyncStorage. A remote http(s)
// avatar URL is cheap and is kept. Readers tolerate a missing avatar:
// ProfileScreen falls back to the initial-letter avatar, and the fresh
// profile fetched by AuthContext's background verify restores the photo
// seconds after launch.
export const setCachedUser = async (user) => {
  if (!user) {
    await AsyncStorage.removeItem('cachedUser');
    return;
  }
  const light = { ...user };
  if (typeof light.avatar === 'string' && !/^https?:\/\//i.test(light.avatar)) {
    delete light.avatar;
  }
  await AsyncStorage.setItem('cachedUser', JSON.stringify(light));
};

export const getCachedUser = async () => {
  try {
    const raw = await AsyncStorage.getItem('cachedUser');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Strip a legacy inline avatar left by older builds, just in case.
    if (parsed && typeof parsed.avatar === 'string' && parsed.avatar.startsWith('data:')) {
      delete parsed.avatar;
    }
    return parsed;
  } catch {
    return null;
  }
};

// Wake-up ping — call this as early as possible (e.g. when LoginScreen mounts)
// so the Render dyno is already warm by the time the user taps "Sign In".
// Returns true when the server answered at all (reachable), false when the
// request itself failed — HomeScreen uses that to tell "stale but reachable"
// apart from "server unreachable" (B4). Best-effort: never throws.
export const pingServer = async () => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    await fetch(`${API_URL}/health`, { method: 'GET', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
};

// Callback set by AuthContext so apiRequest can trigger logout on expired JWT
let _onAuthExpired = null;
export const setOnAuthExpired = (callback) => { _onAuthExpired = callback; };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// API request helper.
// B6 resilience: 30s AbortController timeout per attempt (generous for
// Render cold starts), plus ONE automatic retry with a short backoff on
// network-level failures only — GET requests only, never on HTTP error
// statuses. Callers that pass their own AbortSignal (Ask Loop's 25s
// timeout) keep full control: their signal is used as-is and their
// requests are not retried here.
const apiRequest = async (endpoint, options = {}) => {
  // ── Demo mode (B2): canned reads, blocked writes, no network ──
  if (_demoMode) {
    const demo = resolveDemoRequest(endpoint, options);
    if (demo.handled) {
      if (demo.blocked) {
        // Push-token sync is background noise — block it silently so
        // entering demo doesn't pop a toast.
        if (!endpoint.startsWith('/users/push-token') && _demoWriteHandler) {
          _demoWriteHandler();
        }
        throw new Error(DEMO_WRITE_MESSAGE);
      }
      return demo.data;
    }
    // Unfaked GET: never fall through to the real network (there is no
    // demo account — a real call would 401 and log the session out).
    // A benign miss lets the screen render its normal empty state.
    const miss = new Error('This screen is not part of the demo yet');
    miss.isDemoMiss = true;
    throw miss;
  }

  const method = (options.method || 'GET').toUpperCase();
  const callerSignal = options.signal || null;
  const maxAttempts = method === 'GET' && !callerSignal ? 2 : 1;

  const token = await getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let lastNetworkError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = callerSignal ? null : new AbortController();
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), 30000)
      : null;
    let response;
    try {
      response = await fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers,
        signal: callerSignal || controller.signal,
      });
    } catch (networkError) {
      // Network-level failure (offline, DNS, or our own timeout abort).
      if (timeoutId) clearTimeout(timeoutId);
      const timedOut = controller && controller.signal.aborted;
      lastNetworkError = timedOut
        ? new Error('Request timed out — the server may be waking up. Please try again.')
        : networkError;
      if (attempt < maxAttempts) {
        await sleep(900);
        continue;
      }
      throw lastNetworkError;
    }
    if (timeoutId) clearTimeout(timeoutId);

    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }

    if (!response.ok) {
      // Only the account-auth middleware's own verdicts mean OUR token is
      // dead (middleware/auth.js: 'Token is not valid', 'No token,
      // authorization denied', 'Invalid token format'). Any other 401 is
      // an upstream session talking (Dexcom, Nightscout) — surface it to
      // the caller, never log the user out over it, and never let it
      // propagate to the Watch.
      const ACCOUNT_AUTH_MESSAGES = [
        'Token is not valid',
        'No token, authorization denied',
        'Invalid token format',
      ];
      if (
        response.status === 401 &&
        !endpoint.startsWith('/auth/') &&
        ACCOUNT_AUTH_MESSAGES.includes(data.message)
      ) {
        await clearToken();
        if (_onAuthExpired) _onAuthExpired();
      }
      throw new Error(data.message || 'API request failed');
    }

    return data;
  }

  // Unreachable in practice (the loop returns or throws), kept for clarity.
  throw lastNetworkError || new Error('API request failed');
};

// ============ AUTH API ============

export const authAPI = {
  register: async (identifier, password, name, role = 'warrior') => {
    // identifier can be email or phone — detect which one
    const isPhone = /^\+?\d[\d\s\-()]{8,}$/.test(identifier.replace(/\s/g, ''));
    const body = { password, name, role };
    if (isPhone) {
      body.phone = identifier;
    } else {
      body.email = identifier;
    }

    const data = await apiRequest('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (data.token) {
      await setToken(data.token);
    }
    if (data.user) {
      await setCachedUser(data.user);
    }
    return data;
  },

  login: async (identifier, password) => {
    const isPhone = /^\+?\d[\d\s\-()]{8,}$/.test(identifier.replace(/\s/g, ''));
    const body = { password };
    if (isPhone) {
      body.phone = identifier;
    } else {
      body.email = identifier;
    }

    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (data.token) {
      await setToken(data.token);
    }
    if (data.user) {
      await setCachedUser(data.user);
    }
    return data;
  },

  logout: async () => {
    // The one genuine user-initiated sign-out: the Watch signs out too.
    await clearToken(true);
  },

  // Sign out everywhere: the server bumps authTokenVersion, revoking ALL
  // tokens (every phone/tablet, plus watch tokens). The caller still runs
  // the local logout afterwards — this device's token is revoked too.
  // Demo mode: no server account exists and apiRequest blocks every
  // write, so this is a no-op success that never hits the network (and
  // never pops the demo write-blocked toast).
  logoutAll: async () => {
    if (_demoMode) {
      return { success: true };
    }
    return apiRequest('/auth/logout-all', {
      method: 'POST',
    });
  },

  forgotPassword: async (identifier) => {
    return apiRequest('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: identifier.trim().toLowerCase() }),
    });
  },

  resetPassword: async (identifier, resetCode, newPassword) => {
    const data = await apiRequest('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email: identifier.trim().toLowerCase(), resetCode, newPassword }),
    });
    if (data.token) {
      await setToken(data.token);
    }
    if (data.user) {
      await setCachedUser(data.user);
    }
    return data;
  },

  // Generate a 6-digit code for Watch pairing
  generateWatchPairCode: async () => {
    return apiRequest('/auth/watch-pair', { method: 'POST' });
  },
};

// ============ WATCH API ============

export const watchAPI = {
  // Exchange the account JWT for a short-lived, scoped watch token
  // (24h, glucose-read + alert-ack only, bound to the viewed patient).
  // The native WatchSessionManager performs the same exchange when it
  // pushes context to the Watch and sends ONLY the scoped token; this
  // JS entry point warms/validates that path from the pairing screen.
  exchangeToken: async () => {
    return apiRequest('/watch/exchange-token', { method: 'POST' });
  },
};

// ============ USER API ============

export const userAPI = {
  getProfile: async () => {
    return apiRequest('/users/me');
  },

  updateProfile: async (updates) => {
    const data = await apiRequest('/users/me', {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
    // Keep the local cache in sync so the next cold start reflects any name/emoji changes
    if (data.user) {
      await setCachedUser(data.user);
    }
    return data;
  },

  requestEmailVerification: async (email) => apiRequest('/users/me/email/request', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  }),

  confirmEmailVerification: async (code) => apiRequest('/users/me/email/confirm', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() }),
  }),

  deleteAccount: async () => {
    return apiRequest('/users/me', {
      method: 'DELETE',
    });
  },
};

// ============ NOTES API ============

export const notesAPI = {
  add: async (text, noteTime = null) => {
    return apiRequest('/notes', {
      method: 'POST',
      body: JSON.stringify({ text, noteTime }),
    });
  },

  getAll: async (hours = 24) => {
    return apiRequest(`/notes?hours=${hours}`);
  },

  remove: async (id) => {
    return apiRequest(`/notes/${id}`, {
      method: 'DELETE',
    });
  },
};

// ============ GLUCOSE API ============

export const glucoseAPI = {
  getReadings: async (hours = 24) => {
    return apiRequest(`/glucose?hours=${hours}`);
  },

  getLatest: async () => {
    return apiRequest('/glucose/latest');
  },

  getStats: async (hours = 24) => {
    return apiRequest(`/glucose/stats?hours=${hours}`);
  },

  addReading: async (value, trend = 'stable', source = 'manual', notes = '') => {
    return apiRequest('/glucose', {
      method: 'POST',
      body: JSON.stringify({ value, trend, source, notes }),
    });
  },

  // Loop Member: fetch the linked warrior's glucose data (readings + stats + latest)
  getMemberView: async (ownerId, hours = 24) => {
    return apiRequest(`/glucose/member-view/${ownerId}?hours=${hours}`);
  },

  // Export glucose data as CSV
  exportCSV: async (days = 30) => {
    return apiRequest(`/glucose/export?days=${days}`);
  },
};

// ============ PUMP API ============
// Shared pump status (Kc, 2026-11-28): the warrior's app publishes its
// latest pump snapshot so every Care Circle member sees the pump on the
// warrior's page, not just the warrior herself. Status values only —
// battery, reservoir, IOB, Control-IQ, last upload. Never credentials.

export const pumpAPI = {
  // Read the shared snapshot for the warrior being viewed (or oneself).
  getStatus: async (viewAs) => {
    return apiRequest(
      `/pump/status${viewAs ? `?viewAs=${encodeURIComponent(viewAs)}` : ''}`
    );
  },

  // Publish a snapshot in the same shape pumpService produces locally.
  publishStatus: async (snapshot) => {
    return apiRequest('/pump/status', {
      method: 'PUT',
      body: JSON.stringify({
        pumpModel: snapshot.pumpModel || null,
        source: snapshot.source || null,
        batteryPercent: snapshot.batteryPercent ?? null,
        reservoirUnits: snapshot.reservoirUnits ?? null,
        basalRate: snapshot.basalRate || null,
        iob: snapshot.iob || null,
        controlIQ: snapshot.controlIQ || null,
        lastUploadAt: snapshot.lastUploadAt || null,
        bolusEvents: (snapshot.bolusEvents || []).slice(-512).map(({ timestamp, units, type, eventId }) => ({ timestamp, units, type, eventId })),
      }),
    });
  },

  // Server-side Tandem sync (2026-12-08): the server keeps the shared
  // snapshot current every few minutes with the phone closed. The
  // password is encrypted at rest on the server and sent only to Tandem.
  saveTandemCredentials: async (email, password, pumpModelKey) => {
    return apiRequest('/pump/tandem', {
      method: 'PUT',
      body: JSON.stringify({ email, password, pumpModelKey }),
    });
  },
  clearTandemCredentials: async () => {
    return apiRequest('/pump/tandem', { method: 'DELETE' });
  },
  getTandemState: async () => {
    return apiRequest('/pump/tandem');
  },
};

// ============ CARE CIRCLE API ============

export const circleAPI = {
  getMembers: async () => {
    return apiRequest('/circle');
  },

  createInvite: async (memberName, memberEmoji, relationship, permissions) => {
    return apiRequest('/circle/invite', {
      method: 'POST',
      body: JSON.stringify({ memberName, memberEmoji, relationship, permissions }),
    });
  },

  joinCircle: async (inviteCode) => {
    return apiRequest('/circle/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    });
  },

  updateMember: async (memberId, updates) => {
    return apiRequest(`/circle/${memberId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  removeMember: async (memberId) => {
    return apiRequest(`/circle/${memberId}`, {
      method: 'DELETE',
    });
  },

  getMyMembership: async () => {
    return apiRequest('/circle/my-membership');
  },

  pauseMyAlerts: async (paused) => {
    return apiRequest('/circle/my-status', {
      method: 'PUT',
      body: JSON.stringify({ paused }),
    });
  },

  getRoster: async () => {
    return apiRequest('/circle/roster');
  },

  getMyCircles: async () => {
    return apiRequest('/circle/my-circles');
  },

  switchContext: async (targetId) => {
    return apiRequest('/circle/switch-context', {
      method: 'POST',
      body: JSON.stringify({ targetId: targetId || null }),
    });
  },
};

// ============ INSIGHTS API ============

export const insightsAPI = {
  getInsights: async (hours = 72) => {
    return apiRequest(`/insights?hours=${hours}`);
  },
  askLoop: async (question) => {
    // AI calls can take longer — use a 25s timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);
    try {
      const result = await apiRequest('/insights/ask', {
        method: 'POST',
        body: JSON.stringify({ question }),
        signal: controller.signal,
      });
      return result;
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error('timeout');
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  },
  clearAskHistory: async () => {
    return apiRequest('/insights/ask/history', { method: 'DELETE' });
  },
  getWeeklyReport: async () => {
    return apiRequest('/insights/weekly-report');
  },
  getLoopScore: async () => {
    return apiRequest('/insights/loop-score');
  },
  getGlucoseStory: async () => {
    return apiRequest('/insights/glucose-story');
  },
};

// ============ TREATMENT EVENTS API ============

export const eventsAPI = {
  // type: 'carbs' | 'insulin' | 'exercise' | 'note'
  log: async (type, value, note = '') => {
    return apiRequest('/events', {
      method: 'POST',
      body: JSON.stringify({ type, value, note }),
    });
  },
  getRecent: async (hours = 24, ownerId) => {
    const q = ownerId ? `&ownerId=${ownerId}` : '';
    return apiRequest(`/events?hours=${hours}${q}`);
  },
  remove: async (eventId) => {
    return apiRequest(`/events/${eventId}`, { method: 'DELETE' });
  },
};

// ============ CHAT API ============

export const chatAPI = {
  getConversations: async () => {
    return apiRequest('/chat/conversations');
  },

  getMessages: async (circleId, before = null) => {
    const query = before ? `?before=${before}` : '';
    return apiRequest(`/chat/${circleId}/messages${query}`);
  },

  sendMessage: async (circleId, text) => {
    return apiRequest(`/chat/${circleId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  // Group chat — whole Care Circle together
  getGroupMessages: async (before = null) => {
    const query = before ? `?before=${before}` : '';
    return apiRequest(`/chat/group/messages${query}`);
  },

  sendGroupMessage: async (text, hubType = 'update') => {
    return apiRequest('/chat/group/messages', {
      method: 'POST',
      body: JSON.stringify({ text, hubType }),
    });
  },

  reactToGroupMessage: async (messageId, emoji) => {
    return apiRequest(`/chat/group/messages/${messageId}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },

  getGroupInfo: async () => {
    return apiRequest('/chat/group/info');
  },

  markRead: async (circleId) => {
    return apiRequest(`/chat/${circleId}/read`, { method: 'POST' });
  },
};

// ============ ALERTS API ============

export const alertsAPI = {
  triggerCheck: async (glucoseValue) => {
    return apiRequest('/alerts/check', {
      method: 'POST',
      body: JSON.stringify({ glucoseValue }),
    });
  },

  acknowledge: async (alertId, message = '') => {
    return apiRequest(`/alerts/${alertId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
  },

  getAlerts: async (status = '') => {
    const query = status ? `?status=${status}` : '';
    return apiRequest(`/alerts${query}`);
  },

  getAlert: async (alertId) => {
    return apiRequest(`/alerts/${alertId}`);
  },

  getActiveAlerts: async () => {
    return apiRequest('/alerts/active');
  },

  resolve: async (alertId) => {
    return apiRequest(`/alerts/${alertId}/resolve`, {
      method: 'POST',
    });
  },

  snooze: async (alertId, minutes = 30) => {
    return apiRequest(`/alerts/${alertId}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    });
  },
};

// ============ SUPPLIES API ============

export const suppliesAPI = {
  getAll: async () => {
    return apiRequest('/supplies');
  },

  add: async (supply) => {
    return apiRequest('/supplies', {
      method: 'POST',
      body: JSON.stringify(supply),
    });
  },

  update: async (id, updates) => {
    return apiRequest(`/supplies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  remove: async (id) => {
    return apiRequest(`/supplies/${id}`, {
      method: 'DELETE',
    });
  },
};

// ============ DEXCOM API ============

export const dexcomAPI = {
  // ── Individual Access API (OAuth) ──────────────────────────────
  getAuthUrl: async () => {
    return apiRequest('/dexcom/auth');
  },

  getStatus: async () => {
    return apiRequest('/dexcom/status');
  },

  sync: async () => {
    return apiRequest('/dexcom/sync', {
      method: 'POST',
    });
  },

  disconnect: async () => {
    return apiRequest('/dexcom/disconnect', {
      method: 'POST',
    });
  },

  // ── Dexcom Share API (real-time, username + password) ──────────
  getShareStatus: async () => {
    return apiRequest('/dexcom/share-status');
  },

  connectShare: async (username, password, region = 'us') => {
    return apiRequest('/dexcom/share-connect', {
      method: 'POST',
      body: JSON.stringify({ username, password, region }),
    });
  },

  disconnectShare: async () => {
    return apiRequest('/dexcom/share-disconnect', {
      method: 'DELETE',
    });
  },

  syncShare: async () => {
    return apiRequest('/dexcom/share-sync', {
      method: 'POST',
    });
  },
};

// ============ NIGHTSCOUT API ============

export const nightscoutAPI = {
  getStatus: async () => {
    return apiRequest('/nightscout/status');
  },

  connect: async (url, apiSecret = null, allowInsecureHttp = false) => {
    return apiRequest('/nightscout/connect', {
      method: 'POST',
      body: JSON.stringify({ url, apiSecret, allowInsecureHttp }),
    });
  },

  sync: async () => {
    return apiRequest('/nightscout/sync', {
      method: 'POST',
    });
  },

  disconnect: async () => {
    return apiRequest('/nightscout/disconnect', {
      method: 'DELETE',
    });
  },
};

// ============ MOOD API ============

export const moodAPI = {
  log: async (emoji, label, note = '') => {
    return apiRequest('/mood', {
      method: 'POST',
      body: JSON.stringify({ emoji, label, note }),
    });
  },

  getEntries: async (hours = 168) => {
    return apiRequest(`/mood?hours=${hours}`);
  },

  getStats: async (hours = 168) => {
    return apiRequest(`/mood/stats?hours=${hours}`);
  },

  remove: async (id) => {
    return apiRequest(`/mood/${id}`, {
      method: 'DELETE',
    });
  },

  update: async (id, updates) => {
    return apiRequest(`/mood/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },
};

// ============ USERS API ============

export const usersAPI = {
  savePushToken: async (token, timezone) => {
    return apiRequest('/users/push-token', {
      method: 'PUT',
      body: JSON.stringify({ pushToken: token, timezone }),
    });
  },
  // NOTE (B11 cleanup): usersAPI.updateProfile was a dead duplicate of
  // userAPI.updateProfile (zero callers) and has been removed. Use
  // userAPI.updateProfile — it also keeps the cached user in sync.
  savePushPreferences: async (prefs) => {
    return apiRequest('/users/me', {
      method: 'PUT',
      body: JSON.stringify({ pushPreferences: prefs }),
    });
  },
  // Partial settings merge (server merges into user.settings)
  updateSettings: async (settings) => {
    return apiRequest('/users/me', {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    });
  },
  // Temporary sensor status (warmup, charging…) — suppresses no-data alerts
  // and shows circle members why readings have stopped. minutes=0 clears it.
  setSensorStatus: async (reason, minutes) => {
    return apiRequest('/users/me/sensor-status', {
      method: 'PUT',
      body: JSON.stringify({ reason, minutes }),
    });
  },
};

// ============ ACHIEVEMENTS API ============

export const achievementsAPI = {
  getAll: async () => {
    return apiRequest('/achievements');
  },
  check: async () => {
    return apiRequest('/achievements/check', { method: 'POST' });
  },
};

// ============ CHALLENGES API ============

export const challengesAPI = {
  getAll: async () => {
    return apiRequest('/challenges');
  },
  getTemplates: async () => {
    return apiRequest('/challenges/templates');
  },
  create: async (challenge) => {
    return apiRequest('/challenges', {
      method: 'POST',
      body: JSON.stringify(challenge),
    });
  },
  check: async (id) => {
    return apiRequest(`/challenges/${id}/check`, { method: 'POST' });
  },
  cheer: async (id, emoji, message = '') => {
    return apiRequest(`/challenges/${id}/cheer`, {
      method: 'POST',
      body: JSON.stringify({ emoji, message }),
    });
  },
  cancel: async (id) => {
    return apiRequest(`/challenges/${id}`, { method: 'DELETE' });
  },
};

// ============ GLIMMER API ============

export const glimmerAPI = {
  getDigest: async (warriorId) => {
    return apiRequest(`/glimmer/digest?warriorId=${encodeURIComponent(warriorId)}`);
  },
  getSettings: async (warriorId) => {
    return apiRequest(`/glimmer/settings?warriorId=${encodeURIComponent(warriorId)}`);
  },
  updateSettings: async (warriorId, updates) => {
    return apiRequest('/glimmer/settings', {
      method: 'PUT',
      body: JSON.stringify({ warriorId, ...updates }),
    });
  },
};
