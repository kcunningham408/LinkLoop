import NetInfo from '@react-native-community/netinfo';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { themed } from '../config/themeMap';
/**
 * Slim banner shown when the device loses internet connectivity.
 * Data on screen may be stale while this is visible.
 */
export default function OfflineBanner() {
  const insets = useSafeAreaInsets();
  const [offline, setOffline] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      // isInternetReachable can be null while probing — only trust `false`
      const isOffline = state.isConnected === false || state.isInternetReachable === false;
      setOffline(isOffline);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: offline ? 1 : 0,
      duration: 250,
      useNativeDriver: true,
    }).start();
  }, [offline, opacity]);

  if (!offline) return null;

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { top: insets.top, opacity }]}
    >
      <Text style={styles.text}>No internet connection — showing last known data</Text>
    </Animated.View>
  );
}

const styles = themed(StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: 'rgba(204,34,34,0.95)',
    paddingVertical: 5,
    alignItems: 'center',
    zIndex: 9998,
    elevation: 11,
  },
  text: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
}));
