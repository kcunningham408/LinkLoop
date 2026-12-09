import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * Polls `callback` every `intervalMs` without ever recreating the interval,
 * even if `callback` changes identity between renders (fixes "interval
 * thrashing" caused by useCallback deps). Always invokes the LATEST callback,
 * so there are no stale closures inside the poller.
 *
 * Options:
 *  - refreshOnForeground (default true): also fire when the app returns to foreground
 *  - pauseInBackground  (default true): skip ticks while the app is backgrounded
 */
export default function usePolling(callback, intervalMs, options = {}) {
  const { refreshOnForeground = true, pauseInBackground = true } = options;
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!intervalMs) return undefined;

    const tick = () => {
      if (pauseInBackground && AppState.currentState !== 'active') return;
      cbRef.current();
    };

    const interval = setInterval(tick, intervalMs);
    let subscription = null;
    if (refreshOnForeground) {
      subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') cbRef.current();
      });
    }
    return () => {
      clearInterval(interval);
      subscription?.remove();
    };
  }, [intervalMs, refreshOnForeground, pauseInBackground]);
}
