import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from '../config/haptics';

// Lightweight global toast — replaces scattered Alert.alert error popups and
// silent catch blocks. Usage:
//   const { showToast } = useToast();
//   showToast('Could not load alerts', 'error');
const ToastContext = createContext({ showToast: () => {} });

const TOAST_COLORS = {
  info:    { bg: 'rgba(15,31,64,0.97)',  border: 'rgba(74,144,217,0.6)', text: '#FFFFFF' },
  success: { bg: 'rgba(10,40,32,0.97)',  border: 'rgba(0,212,170,0.6)',  text: '#B8F5E8' },
  error:   { bg: 'rgba(46,16,16,0.97)',  border: 'rgba(204,34,34,0.6)',  text: '#FFC9C9' },
};

export function ToastProvider({ children }) {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState(null); // { message, type }
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef(null);

  const showToast = useCallback((message, type = 'info', durationMs = 2600) => {
    if (!message) return;
    if (type === 'error') haptic.warning();
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setToast({ message: String(message), type });
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    hideTimer.current = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true })
        .start(({ finished }) => { if (finished) setToast(null); });
    }, durationMs);
  }, [opacity]);

  const colors = TOAST_COLORS[toast?.type] || TOAST_COLORS.info;

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <Animated.View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[
            styles.toast,
            { top: insets.top + 8, backgroundColor: colors.bg, borderColor: colors.border, opacity },
          ]}
        >
          <Text style={[styles.toastText, { color: colors.text }]} numberOfLines={3}>
            {toast.message}
          </Text>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 20,
    right: 20,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    zIndex: 9999,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    ...Platform.select({ android: { marginTop: 4 } }),
  },
  toastText: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
});
