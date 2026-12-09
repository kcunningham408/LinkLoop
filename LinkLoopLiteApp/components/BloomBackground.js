/**
 * BloomBackground — scrim overlay only.
 * The background photo lives at the App.js root level.
 * This adds a per-screen dark scrim for text readability.
 *
 * Usage:
 *   <BloomBackground>
 *     <YourContent />
 *   </BloomBackground>
 *
 *   <BloomBackground variant="hero" />   ← overlay-only (no children)
 */

import { StyleSheet, View } from 'react-native';

import { getActivePalette, themed } from '../config/themeMap';
export default function BloomBackground({
  children,
  variant = 'default',    // 'default' | 'hero' | 'login' | 'subtle'
  style,
  contentStyle,
  // Accept but ignore legacy props so callers don't break
  accent,
  secondary,
  tertiary,
}) {
  const scrimOpacity = {
    hero: 0.10,
    login: 0.55,
    default: 0.15,
    subtle: 0.30,
  }[variant] ?? 0.15;

  const isOverlay = !children;
  // The scrim exists to darken a photo; on the ivory canvas it only muddies it.
  const ivory = getActivePalette()?.mode === 'ivory';

  return (
    <View
      pointerEvents={isOverlay ? 'none' : 'auto'}
      style={[isOverlay ? StyleSheet.absoluteFill : styles.container, style]}
    >
      {/* ── Dark scrim for text readability ── */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: ivory ? 'transparent' : `rgba(10,14,11,${scrimOpacity})` }]}
      />

      {children && <View style={[styles.content, contentStyle]}>{children}</View>}
    </View>
  );
}

const styles = themed(StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    position: 'relative',
    zIndex: 1,
  },
}));
