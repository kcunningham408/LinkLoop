import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { createContext, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authAPI, clearToken, getCachedUser, getToken, isDemoMode, setCachedUser, setDemoMode as setApiDemoMode, setOnAuthExpired, userAPI, usersAPI } from '../services/api';
import { DEMO_MODE_KEY, DEMO_USER } from '../services/demoData';

const AuthContext = createContext(null);

// Configure how notifications behave while the app is in the foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// Request permission and register the Expo push token with the server
async function registerPushToken() {
  if (!Device.isDevice) {
    // Push tokens only work on real devices
    return;
  }

  // Create an Android notification channel for alerts
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('alerts', {
      name: 'Glucose Alerts',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF0000',
      sound: 'default',
    });
  }

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;

  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    console.log('[Push] Permission not granted');
    return;
  }

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: 'fe571b30-5832-4068-b4cd-327399d778c6',
    });
    const token = tokenData.data;
    // Never log push tokens — they are bearer credentials for this device.

    // Send timezone alongside push token so the server can schedule
    // time-sensitive notifications (e.g. 7 PM daily insights) in the user's local time
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
    await usersAPI.savePushToken(token, timezone);
  } catch (err) {
    console.error('[Push] Token registration error:', err);
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [circleRemoved, setCircleRemoved] = useState(false);
  const [isDemo, setIsDemo] = useState(false);

  useEffect(() => {
    checkAuth();
    // Register the 401 callback so expired tokens mid-session trigger logout
    setOnAuthExpired(() => {
      setUser(null);
      setIsAuthenticated(false);
    });
  }, []);

  // Listen for incoming push notifications while app is foregrounded
  // If it's a circle_removed notification, immediately refresh auth
  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(notification => {
      const data = notification.request?.content?.data;
      if (data?.type === 'circle_removed') {
        checkAuth();
      }
    });
    return () => subscription.remove();
  }, []);

  const checkAuth = async () => {
    try {
      // Demo mode (B2): a persisted demo flag restores the sample-data
      // session with no token and no network. Checked first so a real
      // account's token is never touched while demo is on.
      const demoFlag = await AsyncStorage.getItem(DEMO_MODE_KEY).catch(() => null);
      if (demoFlag === 'true' || isDemoMode()) {
        setApiDemoMode(true);
        setIsDemo(true);
        setUser(DEMO_USER);
        setIsAuthenticated(true);
        setIsLoading(false);
        return;
      }
      const token = await getToken();
      if (!token) {
        setIsLoading(false);
        return;
      }

      // 1. Restore from cache immediately — zero network latency
      const cached = await getCachedUser();
      if (cached) {
        setUser(cached);
        setIsAuthenticated(true);
        setIsLoading(false); // Show the app now, don't wait for the network
      }

      // 2. Re-verify in the background and refresh if anything changed
      try {
        const profile = await userAPI.getProfile();

        // Detect if this user was removed from a Care Circle:
        // They were a member/hybrid before but the server now says they're a warrior with no circle
        const wasInCircle = (
          (cached?.role === 'member' || cached?.role === 'hybrid') &&
          (cached?.linkedOwnerId || cached?.activeViewingId)
        );
        const noLongerInCircle = (
          profile.role === 'warrior' && !profile.linkedOwnerId && !profile.activeViewingId
        );
        if (wasInCircle && noLongerInCircle) {
          setCircleRemoved(true);
        }

        setUser(profile);
        await setCachedUser(profile);
        if (!cached) {
          // First time (cache was empty) — mark authenticated now
          setIsAuthenticated(true);
        }
        // Register push token in the background after successful auth restore
        registerPushToken().catch(() => {});
      } catch (networkError) {
        const msg = networkError.message || '';
        // JWT expired/invalid — the server returned 401. Force logout.
        if (msg.includes('Token is not valid') || msg.includes('authorization denied')) {
          await clearToken();
          setUser(null);
          setIsAuthenticated(false);
          setIsLoading(false);
          return;
        }
        // Network unavailable but we have a valid cached user — that's fine
        if (!cached) {
          // No cache + network failed = force logout
          await clearToken();
          setIsAuthenticated(false);
        }
      }
    } catch (error) {
      // A failed auth CHECK is not a sign-out: network errors, storage
      // errors, or a malformed profile must not delete the stored token
      // (and must never reach the Watch). Genuine 401 verdicts are
      // handled inside apiRequest / the verify catch above.
      console.log('Auth check failed:', error.message);
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (identifier, password) => {
    const data = await authAPI.login(identifier, password);
    setUser(data.user);
    setIsAuthenticated(true);
    // Register push token after successful login
    registerPushToken().catch(() => {});
    return data;
  };

  const register = async (identifier, password, name, role) => {
    const data = await authAPI.register(identifier, password, name, role);
    setUser(data.user);
    setIsAuthenticated(true);
    // Register push token after successful registration
    registerPushToken().catch(() => {});
    return data;
  };

  // ── Demo mode (B2) ──────────────────────────────────────────────
  // No server account and no credentials: the API layer serves sample
  // data for Alex and blocks writes. The real account's token and
  // cached profile are deliberately left untouched.
  const enterDemo = async () => {
    setApiDemoMode(true);
    setIsDemo(true);
    try { await AsyncStorage.setItem(DEMO_MODE_KEY, 'true'); } catch {}
    setUser(DEMO_USER);
    setIsAuthenticated(true);
    setIsLoading(false);
  };

  const exitDemo = async () => {
    setApiDemoMode(false);
    setIsDemo(false);
    try { await AsyncStorage.removeItem(DEMO_MODE_KEY); } catch {}
    setUser(null);
    setIsAuthenticated(false);
  };

  const logout = async () => {
    // In demo there is nothing to sign out of — and authAPI.logout()
    // would delete the REAL account's stored token. Exit demo instead.
    if (isDemo || isDemoMode()) {
      await exitDemo();
      return;
    }
    await authAPI.logout();
    setUser(null);
    setIsAuthenticated(false);
  };

  const updateUser = async (updates) => {
    const data = await userAPI.updateProfile(updates);
    setUser(data.user);
    return data;
  };

  const deleteAccount = async () => {
    await userAPI.deleteAccount();
    await clearToken(true);
    setUser(null);
    setIsAuthenticated(false);
  };

  const clearCircleRemoved = () => setCircleRemoved(false);

  return (
    <AuthContext.Provider
      value={{ user, isLoading, isAuthenticated, circleRemoved, isDemo, enterDemo, exitDemo, login, register, logout, updateUser, deleteAccount, checkAuth, clearCircleRemoved }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
