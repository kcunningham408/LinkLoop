/**
 * BadgeContext — global polling for tab bar badge counts.
 * Polls every 30 seconds and on foreground resume.
 * Provides:
 *   alertCount   — active (unresolved, unsnooze) alerts
 *   unreadCount  — total unread messages across all conversations
 *   refresh()    — manual trigger (call after acknowledging an alert, etc.)
 */

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useState,
} from 'react';
import { AppState } from 'react-native';

import { alertsAPI, chatAPI } from '../services/api';
import { useAuth } from './AuthContext';

const BadgeContext = createContext({
  alertCount: 0,
  unreadCount: 0,
  refresh: () => {},
});

const POLL_MS = 30_000;

export function BadgeProvider({ children }) {
  const { isAuthenticated } = useAuth();
  const [alertCount, setAlertCount] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const [alertRes, convosRes] = await Promise.allSettled([
        alertsAPI.getActiveAlerts(),
        chatAPI.getConversations(),
      ]);

      if (alertRes.status === 'fulfilled') {
        setAlertCount(alertRes.value?.activeCount || 0);
      }

      if (convosRes.status === 'fulfilled' && Array.isArray(convosRes.value)) {
        const total = convosRes.value.reduce(
          (sum, c) => sum + (c.unreadCount || 0),
          0
        );
        setUnreadCount(total);
      }
    } catch {
      // silent — badge counts are best-effort
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setAlertCount(0);
      setUnreadCount(0);
      return;
    }

    refresh();
    const timer = setInterval(refresh, POLL_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });

    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [isAuthenticated, refresh]);

  return (
    <BadgeContext.Provider value={{ alertCount, unreadCount, refresh }}>
      {children}
    </BadgeContext.Provider>
  );
}

export const useBadges = () => useContext(BadgeContext);
