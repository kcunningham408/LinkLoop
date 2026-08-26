import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import API_URL from '../config/api';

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

export const clearToken = async () => {
  authToken = null;
  await SecureStore.deleteItemAsync('authToken', SECURE_OPTS).catch(() => {});
  await AsyncStorage.multiRemove(['authToken', 'cachedUser']);
};

// Cached user — avoids a network round-trip on every cold start
export const setCachedUser = async (user) => {
  await AsyncStorage.setItem('cachedUser', JSON.stringify(user));
};

export const getCachedUser = async () => {
  try {
    const raw = await AsyncStorage.getItem('cachedUser');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// Wake-up ping — call this as early as possible (e.g. when LoginScreen mounts)
// so the Render dyno is already warm by the time the user taps "Sign In".
export const pingServer = async () => {
  try {
    await fetch(`${API_URL}/health`, { method: 'GET' });
  } catch {
    // Silently ignore — this is a best-effort warm-up
  }
};

// Callback set by AuthContext so apiRequest can trigger logout on expired JWT
let _onAuthExpired = null;
export const setOnAuthExpired = (callback) => { _onAuthExpired = callback; };

// API request helper
const apiRequest = async (endpoint, options = {}) => {
  const token = await getToken();

  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await response.json();

  if (!response.ok) {
    // JWT expired or invalid — clear local auth and force re-login
    if (response.status === 401 && !endpoint.startsWith('/auth/')) {
      await clearToken();
      if (_onAuthExpired) _onAuthExpired();
    }
    throw new Error(data.message || 'API request failed');
  }

  return data;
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
    await clearToken();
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
  getAISummary: async (hours = 72) => {
    return apiRequest(`/insights/ai-summary?hours=${hours}`);
  },
  getAITrends: async (hours = 72) => {
    return apiRequest(`/insights/ai-trends?hours=${hours}`);
  },
  getDailyMotivation: async () => {
    return apiRequest('/insights/daily-motivation');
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

  sendGroupMessage: async (text) => {
    return apiRequest('/chat/group/messages', {
      method: 'POST',
      body: JSON.stringify({ text }),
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

  connect: async (url, apiSecret = null) => {
    return apiRequest('/nightscout/connect', {
      method: 'POST',
      body: JSON.stringify({ url, apiSecret }),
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
  updateProfile: async (data) => {
    return apiRequest('/users/me', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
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
