import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Alert, NativeModules, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { BellSmallIcon, BoltIcon, ChartLineIcon, WatchIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { authAPI, watchAPI } from '../services/api';

import { themed } from '../config/themeMap';
export default function WatchSyncScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { palette } = useTheme();
  const isMember = user?.role === 'member';
  const accent = isMember ? palette.member : palette.warrior;

  const [watchCode, setWatchCode] = useState(null);
  const [watchCodeLoading, setWatchCodeLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);

  const handleOneTapPair = async () => {
    if (Platform.OS !== 'ios') {
      Alert.alert('Apple Watch requires iPhone', 'Apple Watch pairing is available from LinkLoop on iPhone.');
      return;
    }
    const bridge = NativeModules.LinkLoopWidgetBridge;
    if (!bridge?.connectPairedWatch) {
      Alert.alert('Update required', 'Install the newest LinkLoop iPhone build to use no-code Watch pairing.');
      return;
    }
    try {
      setConnecting(true);
      // Best-effort: exercise the scoped watch-token exchange before the
      // native context push (which exchanges again itself and sends only
      // the scoped token to the Watch). A failure here must not block
      // pairing — the Watch keeps its Keychain token and cached data.
      await watchAPI.exchangeToken().catch(() => null);
      const result = await bridge.connectPairedWatch();
      setConnected(true);
      haptic.success();
      Alert.alert('Watch approved', result?.message || 'LinkLoop is now syncing with your Apple Watch.');
    } catch (err) {
      Alert.alert('Could not connect', err?.message || 'Open the Watch app, install LinkLoop, and try again.');
    } finally {
      setConnecting(false);
    }
  };

  const handleWatchPair = async () => {
    try {
      setWatchCodeLoading(true);
      const data = await authAPI.generateWatchPairCode();
      setWatchCode(data.code);
      haptic.success();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not generate code');
    } finally {
      setWatchCodeLoading(false);
    }
  };

  /* Animated code box glow */
  const codeGlow = useSharedValue(0.3);
  useEffect(() => {
    codeGlow.value = withRepeat(withTiming(1, { duration: 1800 }), -1, true);
  }, []);
  const codeGlowStyle = useAnimatedStyle(() => ({
    shadowOpacity: codeGlow.value * 0.5,
    shadowRadius: 10 + codeGlow.value * 8,
  }));

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 60 + insets.bottom }}>
      <ScreenHeader title="Apple Watch" subtitle="Pair your watch and set up glucose complications." />

      <View style={styles.content}>

        {/* ── Pairing Card ── */}
        <FadeIn delay={stagger(0, 100)}>
          <GlassCard accent={accent} glow>
            <View style={styles.pairHeader}>
              <WatchIcon size={36} tint={accent} />
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={styles.pairTitle}>{connected ? 'Watch Connected' : 'Approve Your Watch'}</Text>
                <Text style={styles.pairDesc}>
                  {connected
                    ? `${isMember ? 'Care Circle' : 'Warrior'} access was sent to your watch`
                    : 'No code needed — approve the Watch paired to this iPhone'}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.pairButton}
              onPress={handleOneTapPair}
              disabled={connecting}
              accessibilityRole="button"
              accessibilityLabel={connecting ? 'Checking your Watch' : connected ? 'Sync Again' : 'Approve and Sync This Watch'}
              accessibilityState={{ disabled: connecting, busy: connecting }}
            >
              <LinearGradient
                colors={[accent, accent + 'CC']}
                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                style={styles.pairButtonGradient}
              >
                <Text style={styles.pairButtonText}>
                  {connecting ? 'Checking Your Watch…' : connected ? 'Sync Again' : 'Approve & Sync This Watch'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity onPress={() => setShowRecovery(!showRecovery)} style={styles.recoveryToggle} accessibilityRole="button" accessibilityLabel={showRecovery ? 'Hide recovery pairing' : 'Having trouble? Use a pairing code'} accessibilityState={{ expanded: showRecovery }}>
              <Text style={styles.recoveryToggleText}>{showRecovery ? 'Hide recovery pairing' : 'Having trouble? Use a pairing code'}</Text>
            </TouchableOpacity>

            {showRecovery && (watchCode ? (
              <View style={styles.codeContainer}>
                <Animated.View style={[styles.codeBox, { borderColor: accent + '40', shadowColor: accent }, codeGlowStyle]}>
                  <Text style={[styles.codeText, { color: accent }]} accessibilityLabel={`Pairing code ${String(watchCode).split('').join(' ')}`}>{watchCode}</Text>
                </Animated.View>
                <Text style={styles.codeHint}>
                  Enter this on your Watch. Expires in 10 min.
                </Text>
                <TouchableOpacity onPress={handleWatchPair} style={styles.regenerateBtn} accessibilityRole="button" accessibilityLabel="Generate New Code">
                  <Text style={[styles.regenerateText, { color: accent }]}>Generate New Code</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.recoveryButton}
                onPress={handleWatchPair}
                disabled={watchCodeLoading}
                accessibilityRole="button"
                accessibilityLabel={watchCodeLoading ? 'Generating pairing code' : 'Generate Recovery Code'}
                accessibilityState={{ disabled: watchCodeLoading, busy: watchCodeLoading }}
              >
                <LinearGradient
                  colors={[accent, accent + 'CC']}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                  style={styles.pairButtonGradient}
                >
                  <Text style={styles.pairButtonText}>
                    {watchCodeLoading ? 'Generating…' : 'Generate Recovery Code'}
                  </Text>
                </LinearGradient>
              </TouchableOpacity>
            ))}
          </GlassCard>
        </FadeIn>

        {/* ── Features ── */}
        <FadeIn delay={stagger(1, 100)}>
          <GlassCard accent={accent}>
            <Text style={styles.cardHeaderTitle}>FEATURES</Text>
            <View style={styles.rowDivider} />

            {[
              { icon: <WatchIcon size={18} tint={accent} />, title: 'Watch Face Complications', desc: 'Glucose number on your watch face — circular, rectangular, and inline' },
              { icon: <BoltIcon size={18} tint={accent} />, title: 'Live Push from iPhone', desc: 'New readings reach the watch within minutes; the face redraws about every 10, immediately for lows, highs and fast changes' },
              { icon: <ChartLineIcon size={18} tint={accent} />, title: 'Trend Graph', desc: '3-hour glucose trend on your wrist' },
              { icon: <BellSmallIcon size={18} tint={accent} />, title: 'Haptic Alerts', desc: 'Tap on the wrist for high or low glucose' },
            ].map((f, idx, arr) => (
              <View key={idx}>
                <View style={styles.featureRow}>
                  <View style={[styles.featureIconCircle, { backgroundColor: accent + '15' }]}>
                    {f.icon}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.featureTitle}>{f.title}</Text>
                    <Text style={styles.featureDesc}>{f.desc}</Text>
                  </View>
                </View>
                {idx < arr.length - 1 && <View style={styles.rowDivider} />}
              </View>
            ))}
          </GlassCard>
        </FadeIn>

        {/* ── Setup Steps ── */}
        <FadeIn delay={stagger(2, 100)}>
          <GlassCard accent={accent}>
            <Text style={styles.cardHeaderTitle}>HOW TO SET UP</Text>
            <View style={styles.rowDivider} />

            {[
              { title: 'Install LinkLoop on your Watch', desc: 'Open the Watch app on your iPhone and install' },
              { title: 'Approve from LinkLoop', desc: 'Tap Approve & Sync This Watch above' },
              { title: 'Confirm it is syncing', desc: `The Watch receives your ${isMember ? 'Care Circle' : 'Warrior'} access automatically` },
              { title: 'Add complications', desc: 'Long-press watch face → Edit → add LinkLoop' },
            ].map((step, idx, arr) => (
              <View key={idx}>
                <View style={styles.stepRow}>
                  <View style={[styles.stepBadge, { backgroundColor: accent }]}>
                    <Text style={styles.stepNumber}>{idx + 1}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.stepTitle}>{step.title}</Text>
                    <Text style={styles.stepDesc}>{step.desc}</Text>
                  </View>
                </View>
                {idx < arr.length - 1 && <View style={styles.rowDivider} />}
              </View>
            ))}
          </GlassCard>
        </FadeIn>
      </View>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16 },

  /* Pair card — now in GlassCard */
  pairHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  pairTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 4 },
  pairDesc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.5)', lineHeight: 18 },

  codeContainer: { alignItems: 'center', marginTop: 4 },
  codeBox: {
    borderWidth: 2,
    borderRadius: 14,
    paddingHorizontal: 24,
    paddingVertical: 16,
    backgroundColor: 'rgba(0,0,0,0.25)',
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  codeText: { fontSize: 32, fontWeight: '800', letterSpacing: 8 },
  codeHint: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.4)', textAlign: 'center', marginTop: 10, lineHeight: 18 },
  regenerateBtn: { marginTop: 12, paddingVertical: 6 },
  regenerateText: { fontWeight: TYPE.semibold, fontSize: TYPE.md },

  pairButton: { borderRadius: 12, overflow: 'hidden', marginTop: 4 },
  pairButtonGradient: { paddingVertical: 14, alignItems: 'center', borderRadius: 12 },
  pairButtonText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  recoveryToggle: { alignItems: 'center', paddingVertical: 13 },
  recoveryToggleText: { color: 'rgba(255,255,255,0.55)', fontSize: TYPE.sm, fontWeight: TYPE.semibold },
  recoveryButton: { borderRadius: 12, overflow: 'hidden', marginTop: 8, opacity: 0.85 },

  /* Section headers */
  cardHeaderTitle: { fontSize: 13, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.55)', textTransform: 'uppercase', letterSpacing: 1.5, marginBottom: 8 },
  rowDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.10)', marginVertical: 2 },

  /* Feature rows */
  featureRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  featureIconCircle: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  featureTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  featureDesc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.4)', lineHeight: 16 },

  /* Step rows */
  stepRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  stepBadge: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  stepNumber: { fontSize: 14, fontWeight: TYPE.bold, color: '#fff' },
  stepTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  stepDesc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.4)', lineHeight: 16 },
}));
