/**
 * pumpStorage.js — Central storage for everything pump-related.
 *
 * This is the ONLY module that touches pump storage keys, so the
 * disconnect wipe is auditable in one place (and unit tested against
 * pumpKeys.js).
 *
 * Credentials: the Tandem session token lives in expo-secure-store
 * with keychainService 'linkloop', exactly like the LinkLoop auth
 * token in services/api.js. The Tandem password is stored only when the
 * user keeps "Stay connected" on, in the same Keychain but THIS DEVICE
 * ONLY, so the app can sign in again when the token expires (Tandem has
 * no refresh token).
 *
 * Non-credential data (chosen pump model, cached snapshot) lives in
 * AsyncStorage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  PUMP_SECURE_KEYS,
  PUMP_SELECTION_KEY,
  PUMP_SESSION_EXPIRED_KEY,
  PUMP_SNAPSHOT_CACHE_KEY,
} from './pumpKeys';

const SECURE_OPTS = {
  keychainService: 'linkloop',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

// Not synced to other devices or iCloud backups; readable in the
// background after the first unlock so a silent sign-in can run.
const PASSWORD_OPTS = {
  keychainService: 'linkloop',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const SESSION_EXPIRED_KEY = PUMP_SESSION_EXPIRED_KEY;

export const TOKEN_KEY = 'pumpTandemToken';
export const EMAIL_KEY = 'pumpTandemEmail';
export const CONNECTED_AT_KEY = 'pumpConnectedAt';
export const PUMPER_ID_KEY = 'pumpTandemPumperId';
export const CREDENTIAL_KEY = 'pumpTandemPassword';

// Bumped by every disconnect wipe. A fetch or renewal that started before
// the wipe compares it before writing, so a disconnect that lands mid-flight
// is not undone by the late result (token, password or snapshot coming back).
let wipeGeneration = 0;
export function getWipeGeneration() {
  return wipeGeneration;
}

export async function markSessionExpired() {
  try {
    await AsyncStorage.setItem(SESSION_EXPIRED_KEY, '1');
  } catch {
    // Display hint only.
  }
}

export async function getSessionExpired() {
  try {
    return (await AsyncStorage.getItem(SESSION_EXPIRED_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function saveTandemSession({ token, email, pumperId, password, keepConnectedAt = false }) {
  try {
    await AsyncStorage.removeItem(SESSION_EXPIRED_KEY);
  } catch {
    // Ignore; the flag is a display hint only.
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token, SECURE_OPTS);
  if (email) await SecureStore.setItemAsync(EMAIL_KEY, email, SECURE_OPTS);
  if (pumperId) await SecureStore.setItemAsync(PUMPER_ID_KEY, pumperId, SECURE_OPTS);
  if (!keepConnectedAt) {
    await SecureStore.setItemAsync(CONNECTED_AT_KEY, new Date().toISOString(), SECURE_OPTS);
  }
  // Passing `password` opts in to silent re-sign-in; omitting it clears
  // any earlier opt-in so "Stay connected" off really means off.
  if (password) {
    await SecureStore.setItemAsync(CREDENTIAL_KEY, password, PASSWORD_OPTS);
  } else {
    await SecureStore.deleteItemAsync(CREDENTIAL_KEY, SECURE_OPTS).catch(() => {});
  }
}

/** Stored sign-in for silent renewal, or null when the user did not opt in. */
export async function getStoredCredentials() {
  try {
    const [email, password] = await Promise.all([
      SecureStore.getItemAsync(EMAIL_KEY, SECURE_OPTS),
      SecureStore.getItemAsync(CREDENTIAL_KEY, PASSWORD_OPTS),
    ]);
    return email && password ? { email, password } : null;
  } catch {
    return null;
  }
}

/** Forget the stored password (it was rejected, or the user turned it off). */
export async function clearStoredPassword() {
  await SecureStore.deleteItemAsync(CREDENTIAL_KEY, SECURE_OPTS).catch(() => {});
}

/**
 * The session token is dead and could not be renewed. Drop only the
 * token (the email and cached snapshot stay for the reconnect prompt)
 * and raise the display flag.
 */
export async function expireTandemSession() {
  await SecureStore.deleteItemAsync(TOKEN_KEY, SECURE_OPTS).catch(() => {});
  await markSessionExpired();
}

export async function getTandemToken() {
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY, SECURE_OPTS);
  } catch {
    return null;
  }
}

export async function getTandemPumperId() {
  try {
    return await SecureStore.getItemAsync(PUMPER_ID_KEY, SECURE_OPTS);
  } catch {
    return null;
  }
}

export async function getConnectionInfo() {
  try {
    const [email, connectedAt, token, password] = await Promise.all([
      SecureStore.getItemAsync(EMAIL_KEY, SECURE_OPTS),
      SecureStore.getItemAsync(CONNECTED_AT_KEY, SECURE_OPTS),
      SecureStore.getItemAsync(TOKEN_KEY, SECURE_OPTS),
      SecureStore.getItemAsync(CREDENTIAL_KEY, PASSWORD_OPTS),
    ]);
    // A stored password counts as connected: the token can be re-issued.
    return {
      connected: !!token || (!!password && !!email),
      email: email || null,
      connectedAt: connectedAt || null,
      staysConnected: !!password,
    };
  } catch {
    return { connected: false, email: null, connectedAt: null, staysConnected: false };
  }
}

export async function savePumpSelection(key) {
  await AsyncStorage.setItem(PUMP_SELECTION_KEY, key || 'none');
}

export async function getPumpSelection() {
  try {
    return (await AsyncStorage.getItem(PUMP_SELECTION_KEY)) || 'none';
  } catch {
    return 'none';
  }
}

export async function cacheSnapshot(snapshot) {
  try {
    await AsyncStorage.setItem(PUMP_SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Cache is best effort only.
  }
}

export async function getCachedSnapshot() {
  try {
    const raw = await AsyncStorage.getItem(PUMP_SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // The cache is unvalidated JSON written by a prior session or app
    // version: only a plain object is a snapshot, and its timeline
    // arrays must be arrays of objects — PumpScreen and DeliveryStrip
    // dereference their fields (.some / .sort / .start) and would
    // crash on anything else.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const objectArray = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') : []);
    parsed.basalSegments = objectArray(parsed.basalSegments);
    parsed.bolusEvents = objectArray(parsed.bolusEvents);
    parsed.dailyTotals = objectArray(parsed.dailyTotals);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Disconnect wipe: deletes EVERY SecureStore pump key and clears the
 * cached snapshot. The pump model preference is not a credential and
 * is kept. Covered by tests/pumpStorage.test.js against PUMP_WIPE_KEYS.
 */
export async function wipePumpData() {
  wipeGeneration += 1;
  for (const key of PUMP_SECURE_KEYS) {
    try {
      await SecureStore.deleteItemAsync(key, SECURE_OPTS);
    } catch {
      // Keep wiping the rest even if one delete fails.
    }
  }
  try {
    await AsyncStorage.removeItem(PUMP_SNAPSHOT_CACHE_KEY);
  } catch {
    // Nothing else to do; the token is already gone.
  }
  try {
    await AsyncStorage.removeItem(SESSION_EXPIRED_KEY);
  } catch {
    // Display hint only; keep wiping regardless.
  }
}
