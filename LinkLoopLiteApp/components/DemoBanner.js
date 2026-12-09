import { useEffect } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { DEMO_WRITE_MESSAGE, setDemoWriteHandler } from '../services/api';

import { themed } from '../config/themeMap';
/**
 * DemoBanner — persistent demo-mode strip (B2), styled after OfflineBanner
 * but in calm demo blue, with an Exit action.
 *
 * Visible on every screen while demo mode is on ("Demo — sample data for
 * Alex"). Also registers the API layer's blocked-write handler so any save
 * attempted in demo surfaces the friendly DEMO_WRITE_MESSAGE toast.
 * Rendered once in App.js next to OfflineBanner; renders null otherwise.
 */
export default function DemoBanner() {
  const insets = useSafeAreaInsets();
  const { isDemo, exitDemo } = useAuth();
  const { showToast } = useToast();

  useEffect(() => {
    if (!isDemo) return undefined;
    setDemoWriteHandler(() => showToast(DEMO_WRITE_MESSAGE, 'info', 3000));
    return () => setDemoWriteHandler(null);
  }, [isDemo, showToast]);

  if (!isDemo) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + 26 }]}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.banner}>
        <Text style={styles.text} numberOfLines={1}>Demo — sample data for Alex</Text>
        <TouchableOpacity
          onPress={exitDemo}
          accessibilityRole="button"
          accessibilityLabel="Exit demo mode"
          style={styles.exitBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.exitText}>Exit</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9997,
    elevation: 10,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(26,29,32,0.96)',
    borderWidth: 1,
    borderColor: 'rgba(126,162,255,0.55)',
    borderRadius: 999,
    paddingVertical: 5,
    paddingLeft: 14,
    paddingRight: 6,
  },
  text: {
    color: '#E3EBF2',
    fontSize: 12,
    fontWeight: '700',
  },
  exitBtn: {
    backgroundColor: '#5EA8E8',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 12,
  },
  exitText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '800',
  },
}));
