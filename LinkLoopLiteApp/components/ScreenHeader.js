import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import TYPE from '../config/typography';

import { T, themed } from '../config/themeMap';
/** Back + Home buttons row, shared by every custom (non-native) screen header. */
export function NavTopRow() {
  const navigation = useNavigation();
  const canGoBack = navigation.canGoBack();
  const canOpenHome = navigation.getState()?.routeNames?.includes('Main');

  if (!canGoBack && !canOpenHome) return null;
  return (
    <View style={styles.topRow}>
      {canGoBack ? (
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={22} color={T("#FFFFFF", 'text')} />
        </TouchableOpacity>
      ) : <View style={styles.topSpacer} />}
      {canOpenHome && (
        <TouchableOpacity
          style={styles.homeButton}
          onPress={() => navigation.navigate('Main', { screen: 'Home' })}
          accessibilityRole="button"
          accessibilityLabel="Go to Home"
        >
          <Ionicons name="home-outline" size={17} color={T("#F4F7F0", 'text')} />
          <Text style={styles.homeLabel}>Home</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

/** Home shortcut for native stack headers (headerRight). */
export function HeaderHomeButton() {
  const navigation = useNavigation();
  return (
    <TouchableOpacity
      onPress={() => navigation.navigate('Main', { screen: 'Home' })}
      hitSlop={8}
      style={styles.headerHome}
      accessibilityRole="button"
      accessibilityLabel="Go to Home"
    >
      <Ionicons name="home-outline" size={22} color={T("#F4F7F0", 'text')} />
    </TouchableOpacity>
  );
}

/**
 * Clean floating page header — matches the Spotlight Hero design language.
 *
 * Props:
 *   title    – string (required)
 *   subtitle – string (optional)
 *   children – optional extra content rendered below the subtitle
 */
export default function ScreenHeader({ title, subtitle, icon, children, eyebrow }) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.wrapper, { paddingTop: insets.top + 8 }]}>
      <NavTopRow />
      <View style={styles.headingBlock}>
        {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <View style={styles.titleRow}>
          {icon ? <View style={styles.titleIcon}>{icon}</View> : null}
          <Text style={styles.title}>{title}</Text>
        </View>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

const txtShadow = {
  textShadowColor: 'rgba(0,0,0,0.55)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
};

const styles = themed(StyleSheet.create({
  wrapper: {
    paddingHorizontal: 20,
    paddingBottom: 18,
  },
  topRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  topSpacer: { width: 42 },
  homeButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.09)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerHome: { paddingHorizontal: 8, paddingVertical: 4 },
  homeLabel: { color: '#F4F7F0', fontWeight: TYPE.semibold, fontSize: 14 },
  brandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(94,168,232,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(94,168,232,0.22)',
  },
  brandDot: { width: 7, height: 7, borderRadius: 4, marginRight: 7, backgroundColor: '#9AA3AD', shadowColor: '#9AA3AD', shadowOpacity: 0.8, shadowRadius: 7 },
  brandText: { color: '#D6E6F2', fontSize: 9, fontWeight: TYPE.bold, letterSpacing: 1.7 },
  headingBlock: {
    paddingHorizontal: 4,
  },
  title: {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: TYPE.black,
    letterSpacing: -1,
    color: '#fff',
    marginBottom: 5,
    ...txtShadow,
    flexShrink: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleIcon: {
    width: 38,
    height: 38,
    borderRadius: 14,
    marginRight: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(94,168,232,0.12)',
  },
  eyebrow: {
    color: '#9AA3AD',
    fontSize: 10,
    lineHeight: 14,
    fontWeight: TYPE.bold,
    letterSpacing: 1.8,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    color: '#C4CEC2',
    lineHeight: 22,
    letterSpacing: 0.1,
    ...txtShadow,
  },
}));
