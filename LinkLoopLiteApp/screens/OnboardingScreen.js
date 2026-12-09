/**
 * OnboardingScreen — post-registration setup funnel (Wave 2b / B1).
 *
 * Goal: a non-technical parent goes from account creation to a first
 * live reading in minutes, instead of discovering Dexcom connect three
 * taps deep in the CGM tab.
 *
 * Steps:
 *   1. Welcome — health disclaimer. Consent itself is NOT re-implemented
 *      here: the global HealthDisclaimer modal (components/
 *      HealthDisclaimer.js) is the one consent surface and store. This
 *      step simply explains it and stays blocked (and unskippable)
 *      until that acceptance exists.
 *   2. Connect a source — Dexcom Share via the existing
 *      DexcomConnectScreen (navigated to with fromOnboarding), an
 *      inline Nightscout form using the same nightscoutAPI calls the
 *      CGM screen makes, or "manual for now".
 *   3. Thresholds — the same fields, defaults, validation ranges, and
 *      updateUser({ settings }) save that SettingsScreen uses.
 *   4. Invite the first circle member — the same circleAPI.createInvite
 *      call and share message the Care Circle invite modal uses.
 *   Finish → Main tabs, where Home's first reading is the success state.
 *
 * Every step except the disclaimer is skippable ("Skip for now").
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import { COMPLIANCE_COPY } from '../config/complianceCopy';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { circleAPI, dexcomAPI, glucoseAPI, nightscoutAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
// The HealthDisclaimer component owns these keys and the consent UI.
// We only READ them here to know the disclaimer step is satisfied.
const DISCLAIMER_KEY = '@linkloop_disclaimer_accepted';
const AI_CONSENT_KEY = '@linkloop_ai_consent_accepted';

export const ONBOARDING_COMPLETE_PREFIX = '@linkloop_onboarding_complete:';

const onboardingKeyFor = (user) =>
  ONBOARDING_COMPLETE_PREFIX + (user?.id || user?._id || user?.email || 'unknown');

/**
 * Gate check used by AppNavigator (B1): onboarding is needed only when
 * the per-user completion flag is missing AND the server says no glucose
 * source is connected AND no reading exists yet. Any doubt fails OPEN
 * (returns false) so a connected user is never trapped by a reinstall.
 */
export async function checkNeedsOnboarding(user) {
  if (!user || user.role === 'member') return false;
  try {
    const done = await AsyncStorage.getItem(onboardingKeyFor(user));
    if (done === 'true') return false;
    const [share, ns, latest] = await Promise.allSettled([
      dexcomAPI.getShareStatus(),
      nightscoutAPI.getStatus(),
      glucoseAPI.getLatest(),
    ]);
    const connected = [share, ns].some(
      (r) => r.status === 'fulfilled' && !!r.value?.connected
    );
    const hasReading =
      latest.status === 'fulfilled' && !!latest.value && latest.value.value != null;
    return !(connected || hasReading);
  } catch {
    return false;
  }
}

export async function markOnboardingComplete(user) {
  try {
    await AsyncStorage.setItem(onboardingKeyFor(user), 'true');
  } catch {}
}

// Same relationship set + invite defaults as CareCircleScreen's modal.
const RELATIONSHIPS = [
  { value: 'parent', label: 'Parent', emoji: '👨‍👩‍👧' },
  { value: 'sibling', label: 'Sibling', emoji: '🧑‍🤝‍🧑' },
  { value: 'friend', label: 'Friend', emoji: '🤝' },
  { value: 'school_nurse', label: 'School Nurse', emoji: '🩺' },
  { value: 'coach', label: 'Coach', emoji: '🏃' },
  { value: 't1d_buddy', label: 'T1D Buddy', emoji: '🩸' },
  { value: 'other', label: 'Other', emoji: '👤' },
];

const APP_DOWNLOAD_URL = Platform.OS === 'android'
  ? 'https://play.google.com/store/apps/details?id=com.vibecmd.linkloop'
  : 'https://apps.apple.com/app/linkloop/id6746382498';

const TOTAL_STEPS = 4;

export default function OnboardingScreen({ navigation, onComplete }) {
  const insets = useSafeAreaInsets();
  const { user, updateUser } = useAuth();
  const { getAccent } = useTheme();
  const accent = getAccent(false);
  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);

  // ── Step 1: disclaimer (owned by HealthDisclaimer) ──
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);
  useEffect(() => {
    if (step !== 0) return undefined;
    let alive = true;
    const check = async () => {
      try {
        const [a, b] = await Promise.all([
          AsyncStorage.getItem(DISCLAIMER_KEY),
          AsyncStorage.getItem(AI_CONSENT_KEY),
        ]);
        if (alive) setDisclaimerAccepted(a === 'true' && b === 'true');
      } catch {
        if (alive) setDisclaimerAccepted(false);
      }
    };
    check();
    const timer = setInterval(check, 900);
    return () => { alive = false; clearInterval(timer); };
  }, [step]);

  // ── Step 2: connect a source ──
  const [shareConnected, setShareConnected] = useState(false);
  const [nsConnected, setNsConnected] = useState(false);
  const [nsUrl, setNsUrl] = useState('');
  const [nsSecret, setNsSecret] = useState('');
  const [nsAllowHttp, setNsAllowHttp] = useState(false);
  const [nsBusy, setNsBusy] = useState(false);
  const [showNsForm, setShowNsForm] = useState(false);

  const refreshConnection = useCallback(async () => {
    const [share, ns] = await Promise.allSettled([
      dexcomAPI.getShareStatus(),
      nightscoutAPI.getStatus(),
    ]);
    if (share.status === 'fulfilled') setShareConnected(!!share.value?.connected);
    if (ns.status === 'fulfilled') setNsConnected(!!ns.value?.connected);
  }, []);

  useFocusEffect(useCallback(() => { refreshConnection(); }, [refreshConnection]));

  const handleNightscoutConnect = async () => {
    if (!nsUrl.trim()) {
      Alert.alert('Required', 'Please enter your Nightscout site URL.');
      return;
    }
    haptic.medium();
    setNsBusy(true);
    try {
      await nightscoutAPI.connect(nsUrl.trim(), nsSecret.trim() || null, nsAllowHttp);
      setNsConnected(true);
      nightscoutAPI.sync().catch(() => {});
      haptic.success();
      Alert.alert('Connected!', 'Nightscout is connected. Your readings will start syncing right away.');
    } catch (err) {
      haptic.error();
      Alert.alert('Connection Failed', err.message || 'Could not connect to Nightscout. Check the URL and try again.');
    } finally {
      setNsBusy(false);
    }
  };

  // ── Step 3: thresholds (same fields/validation/save as Settings) ──
  const [lowThreshold, setLowThreshold] = useState(String(user?.settings?.lowThreshold ?? 70));
  const [highThreshold, setHighThreshold] = useState(String(user?.settings?.highThreshold ?? 180));
  const [highAlertDelay, setHighAlertDelay] = useState(String(user?.settings?.highAlertDelay ?? 0));
  const [savingThresholds, setSavingThresholds] = useState(false);

  const handleSaveThresholds = async () => {
    const low = parseInt(lowThreshold, 10);
    const high = parseInt(highThreshold, 10);
    const delay = parseInt(highAlertDelay, 10) || 0;
    if (Number.isNaN(low) || Number.isNaN(high)) {
      Alert.alert('Error', 'Please enter valid numbers for both thresholds.');
      return;
    }
    if (low < 40 || low > 120) {
      Alert.alert('Error', 'Low threshold should be between 40 and 120 mg/dL.');
      return;
    }
    if (high < 120 || high > 400) {
      Alert.alert('Error', 'High threshold should be between 120 and 400 mg/dL.');
      return;
    }
    if (low >= high) {
      Alert.alert('Error', 'Low threshold must be less than high threshold.');
      return;
    }
    if (delay < 0 || delay > 120) {
      Alert.alert('Error', 'High alert delay should be between 0 and 120 minutes.');
      return;
    }
    setSavingThresholds(true);
    haptic.medium();
    try {
      await updateUser({ settings: { lowThreshold: low, highThreshold: high, highAlertDelay: delay } });
      haptic.success();
      setStep(3);
    } catch (err) {
      haptic.error();
      Alert.alert('Error', err.message || 'Could not save thresholds');
    } finally {
      setSavingThresholds(false);
    }
  };

  // ── Step 4: first circle invite (same API/message as Care Circle) ──
  const [inviteName, setInviteName] = useState('');
  const [inviteRel, setInviteRel] = useState('parent');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);

  const handleCreateInvite = async () => {
    if (!inviteName.trim()) {
      Alert.alert('Required', "Please enter the person's name.");
      return;
    }
    haptic.medium();
    setInviteBusy(true);
    try {
      const rel = RELATIONSHIPS.find((r) => r.value === inviteRel);
      const data = await circleAPI.createInvite(
        inviteName.trim(),
        rel?.emoji || '👤',
        inviteRel,
        { viewGlucose: true, receiveLowAlerts: true, receiveHighAlerts: false }
      );
      setInviteCode(data.inviteCode);
      haptic.success();
    } catch (err) {
      haptic.error();
      Alert.alert('Error', err.message || 'Could not create the invite. You can do this later from the Hub tab.');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleShareInvite = async () => {
    const userName = user?.name || 'Someone';
    const message =
      `Hey! ${userName} invited you to join their Care Circle on LinkLoop — a T1D wellness app that keeps your support team in the loop.\n\n` +
      `📲 Download LinkLoop:\n${APP_DOWNLOAD_URL}\n\n` +
      `🔑 Your invite code: ${inviteCode}\n\n` +
      `Open the app → Care Circle → "Join a Circle" → enter the code above.`;
    try { await Share.share({ message }); } catch {}
  };

  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    haptic.success();
    try {
      if (onComplete) await onComplete();
    } finally {
      setFinishing(false);
    }
  };

  const sourceConnected = shareConnected || nsConnected;

  const renderPrimary = (label, onPress, disabled = false) => (
    <TouchableOpacity
      style={[styles.primaryBtn, disabled && styles.primaryBtnDisabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
    >
      <LinearGradient colors={[accent, accent + 'CC']} style={styles.primaryGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
        <Text style={styles.primaryText}>{label}</Text>
      </LinearGradient>
    </TouchableOpacity>
  );

  const renderSkip = (label = 'Skip for now') => (
    <TouchableOpacity style={styles.skipBtn} onPress={() => { haptic.light(); setStep((s) => Math.min(s + 1, TOTAL_STEPS - 1)); }} accessibilityRole="button">
      <Text style={styles.skipText}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: 40 + insets.bottom }]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={[styles.mark, { color: accent }]}>∞</Text>
        <Text style={styles.headerTitle}>Let's get you set up</Text>
        <Text style={styles.headerSub}>Step {step + 1} of {TOTAL_STEPS}</Text>
        <View style={styles.dots}>
          {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: i <= step ? accent : T('rgba(255,255,255,0.18)', 'text') }]} />
          ))}
        </View>
      </View>

      {step === 0 && (
        <GlassCard accent={accent}>
          <Text style={styles.stepTitle}>Welcome to LinkLoop 💚</Text>
          <Text style={styles.body}>{COMPLIANCE_COPY.APP_LONG}</Text>
          <Text style={styles.body}>
            {'• LinkLoop helps you follow glucose patterns and share them with your care circle\n• It does not diagnose, treat, or monitor any condition\n• Use your prescribed plan and care team guidance for treatment decisions\n• If symptoms are severe, seek urgent medical care'}
          </Text>
          <Text style={styles.body}>
            When you first opened LinkLoop, a welcome message asked you to review and accept these points. That one acceptance covers the whole app — there's nothing new to sign here.
          </Text>
          {disclaimerAccepted ? (
            <Text style={styles.acceptedNote}>✓ Disclaimer accepted — you're good to go.</Text>
          ) : (
            <Text style={styles.waitingNote}>Please review and accept the welcome disclaimer to continue. It appears on top of the app the first time you open it.</Text>
          )}
          {renderPrimary('Continue', () => { haptic.medium(); setStep(1); }, !disclaimerAccepted)}
        </GlassCard>
      )}

      {step === 1 && (
        <GlassCard accent={accent}>
          <Text style={styles.stepTitle}>Connect a glucose source</Text>
          <Text style={styles.body}>
            LinkLoop comes alive with live readings. Most families use Dexcom Share — the same feed as the Dexcom Follow app.
          </Text>
          {shareConnected ? (
            <View style={styles.connectedPill}><Text style={styles.connectedText}>✓ Dexcom Share connected</Text></View>
          ) : (
            <TouchableOpacity
              style={styles.sourceBtn}
              onPress={() => { haptic.medium(); navigation.navigate('DexcomConnect', { fromOnboarding: true }); }}
              accessibilityRole="button"
            >
              <Text style={styles.sourceBtnTitle}>Connect Dexcom Share →</Text>
              <Text style={styles.sourceBtnSub}>Username + password, readings in seconds</Text>
            </TouchableOpacity>
          )}
          {nsConnected ? (
            <View style={styles.connectedPill}><Text style={styles.connectedText}>✓ Nightscout connected</Text></View>
          ) : showNsForm ? (
            <View style={styles.nsForm}>
              <Text style={styles.label}>Nightscout Site URL</Text>
              <TextInput
                style={styles.input}
                value={nsUrl}
                onChangeText={setNsUrl}
                placeholder="https://your-site.herokuapp.com"
                placeholderTextColor={T("#888", 'text')}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <Text style={styles.label}>API Secret (optional)</Text>
              <TextInput
                style={styles.input}
                value={nsSecret}
                onChangeText={setNsSecret}
                placeholder="Only if your site requires one"
                placeholderTextColor={T("#888", 'text')}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
                <View style={{ flex: 1, marginRight: 12 }}>
                  <Text style={{ color: T('#fff', 'text'), fontSize: TYPE.md, fontWeight: TYPE.semibold }}>Allow http:// (less secure)</Text>
                  <Text style={{ color: T('rgba(255,255,255,0.5)', 'text'), fontSize: TYPE.sm, lineHeight: 17, marginTop: 2 }}>Only turn this on if your Nightscout site doesn't support https.</Text>
                </View>
                <Switch
                  value={nsAllowHttp}
                  onValueChange={setNsAllowHttp}
                  trackColor={{ false: T('#33383E', 'text'), true: accent }}
                  thumbColor={T("#fff", 'background')}
                  accessibilityLabel="Allow http for Nightscout"
                />
              </View>
              <TouchableOpacity style={styles.nsConnectBtn} onPress={handleNightscoutConnect} disabled={nsBusy} accessibilityRole="button">
                {nsBusy ? <ActivityIndicator color={T("#fff", 'text')} size="small" /> : <Text style={styles.nsConnectText}>Connect Nightscout</Text>}
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.sourceBtn} onPress={() => { haptic.light(); setShowNsForm(true); }} accessibilityRole="button">
              <Text style={styles.sourceBtnTitle}>Use Nightscout instead</Text>
              <Text style={styles.sourceBtnSub}>Works with Dexcom, Libre, Medtronic via Nightscout</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.manualBtn} onPress={() => { haptic.light(); setStep(2); }} accessibilityRole="button">
            <Text style={styles.manualText}>I'll log readings manually for now</Text>
          </TouchableOpacity>
          {sourceConnected && renderPrimary('Continue', () => { haptic.medium(); setStep(2); })}
          {renderSkip()}
        </GlassCard>
      )}

      {step === 2 && (
        <GlassCard accent={accent}>
          <Text style={styles.stepTitle}>Set your alert thresholds</Text>
          <Text style={styles.body}>
            You'll get a push when glucose crosses these levels. You can change them any time in Settings.
          </Text>
          {[
            { icon: '⬇️', title: 'Low Alert (mg/dL)', hint: 'Alert when glucose drops below this', value: lowThreshold, setter: setLowThreshold, placeholder: '40–120' },
            { icon: '⬆️', title: 'High Alert (mg/dL)', hint: 'Alert when glucose goes above this', value: highThreshold, setter: setHighThreshold, placeholder: '120–400' },
            { icon: '⏱️', title: 'High Alert Delay (min)', hint: 'Wait this long above the high threshold first. 0 = immediate.', value: highAlertDelay, setter: setHighAlertDelay, placeholder: '0–120' },
          ].map((item) => (
            <View key={item.title} style={styles.thresholdRow}>
              <Text style={styles.thresholdIcon}>{item.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.thresholdTitle}>{item.title}</Text>
                <Text style={styles.thresholdHint}>{item.hint}</Text>
              </View>
              <TextInput
                style={[styles.thresholdInput, { borderColor: accent }]}
                value={item.value}
                onChangeText={item.setter}
                keyboardType="number-pad"
                maxLength={3}
                selectTextOnFocus
                placeholder={item.placeholder}
                placeholderTextColor={T("#888", 'text')}
              />
            </View>
          ))}
          {renderPrimary(savingThresholds ? 'Saving…' : 'Save & Continue', handleSaveThresholds, savingThresholds)}
          {renderSkip()}
        </GlassCard>
      )}

      {step === 3 && (
        <GlassCard accent={accent}>
          <Text style={styles.stepTitle}>Invite your first circle member</Text>
          <Text style={styles.body}>
            A partner, grandparent, or school nurse — they'll see readings and get alerts with you. You can invite more people any time from the Hub tab.
          </Text>
          {!inviteCode ? (
            <>
              <Text style={styles.label}>Their Name</Text>
              <TextInput
                style={styles.input}
                value={inviteName}
                onChangeText={setInviteName}
                placeholder="e.g. Grandma Rose"
                placeholderTextColor={T("#888", 'text')}
                autoCapitalize="words"
              />
              <Text style={styles.label}>Relationship</Text>
              <View style={styles.chipRow}>
                {RELATIONSHIPS.map((r) => (
                  <TouchableOpacity
                    key={r.value}
                    style={[styles.chip, inviteRel === r.value && { borderColor: accent, backgroundColor: accent + '22' }]}
                    onPress={() => { haptic.selection(); setInviteRel(r.value); }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.chipText}>{r.emoji} {r.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity style={styles.nsConnectBtn} onPress={handleCreateInvite} disabled={inviteBusy} accessibilityRole="button">
                {inviteBusy ? <ActivityIndicator color={T("#fff", 'text')} size="small" /> : <Text style={styles.nsConnectText}>Create Invite</Text>}
              </TouchableOpacity>
            </>
          ) : (
            <View style={styles.codeBox}>
              <Text style={styles.codeLabel}>Invite code for {inviteName}</Text>
              <Text style={[styles.codeText, { color: accent }]}>{inviteCode}</Text>
              <TouchableOpacity style={styles.nsConnectBtn} onPress={handleShareInvite} accessibilityRole="button">
                <Text style={styles.nsConnectText}>Share Invite</Text>
              </TouchableOpacity>
            </View>
          )}
          {renderPrimary(finishing ? 'Finishing…' : 'Finish setup', finish, finishing)}
          {!inviteCode && (
            <TouchableOpacity style={styles.skipBtn} onPress={finish} accessibilityRole="button">
              <Text style={styles.skipText}>Skip for now</Text>
            </TouchableOpacity>
          )}
        </GlassCard>
      )}
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { paddingHorizontal: 16 },
  header: { alignItems: 'center', marginBottom: 18 },
  mark: { fontSize: 44, fontWeight: '900', marginBottom: 2 },
  headerTitle: { fontSize: TYPE.h2, fontWeight: TYPE.extrabold, color: '#fff', letterSpacing: -0.5 },
  headerSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.5)', marginTop: 5, fontWeight: TYPE.semibold },
  dots: { flexDirection: 'row', gap: 7, marginTop: 12 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  stepTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 10 },
  body: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.68)', lineHeight: 21, marginBottom: 12 },
  acceptedNote: { fontSize: TYPE.md, color: '#9AA3AD', fontWeight: TYPE.semibold, marginBottom: 14 },
  waitingNote: { fontSize: TYPE.md, color: '#FFB648', lineHeight: 20, marginBottom: 14 },
  primaryBtn: { borderRadius: 14, overflow: 'hidden', marginTop: 8 },
  primaryBtnDisabled: { opacity: 0.45 },
  primaryGradient: { minHeight: 52, justifyContent: 'center', alignItems: 'center', borderRadius: 14 },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: TYPE.bold },
  skipBtn: { alignItems: 'center', paddingVertical: 12, marginTop: 4 },
  skipText: { color: 'rgba(255,255,255,0.5)', fontSize: TYPE.md, fontWeight: TYPE.semibold },
  sourceBtn: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  sourceBtnTitle: { color: '#fff', fontSize: TYPE.lg, fontWeight: TYPE.bold, marginBottom: 3 },
  sourceBtnSub: { color: 'rgba(255,255,255,0.5)', fontSize: TYPE.sm, lineHeight: 18 },
  connectedPill: {
    backgroundColor: 'rgba(154,163,173,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(154,163,173,0.5)',
    borderRadius: 12,
    padding: 13,
    marginBottom: 12,
    alignItems: 'center',
  },
  connectedText: { color: '#9AA3AD', fontWeight: TYPE.bold, fontSize: TYPE.md },
  manualBtn: { alignItems: 'center', paddingVertical: 10, marginBottom: 2 },
  manualText: { color: 'rgba(255,255,255,0.65)', fontSize: TYPE.md, fontWeight: TYPE.semibold, textDecorationLine: 'underline' },
  nsForm: { marginBottom: 6 },
  label: { fontSize: 13, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.55)', marginBottom: 7, marginTop: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    minHeight: 50,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: TYPE.lg,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    color: '#fff',
  },
  nsConnectBtn: {
    backgroundColor: '#3E6B8C',
    borderRadius: 12,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 14,
  },
  nsConnectText: { color: '#fff', fontSize: TYPE.lg, fontWeight: TYPE.bold },
  thresholdRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  thresholdIcon: { fontSize: 17 },
  thresholdTitle: { color: '#fff', fontSize: TYPE.md, fontWeight: TYPE.semibold },
  thresholdHint: { color: 'rgba(255,255,255,0.45)', fontSize: TYPE.sm, marginTop: 2, lineHeight: 17 },
  thresholdInput: {
    width: 74,
    minHeight: 46,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 10,
    borderWidth: 1,
    color: '#fff',
    fontSize: TYPE.lg,
    fontWeight: TYPE.bold,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  chip: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  chipText: { color: '#E6ECFF', fontSize: TYPE.sm, fontWeight: TYPE.semibold },
  codeBox: { alignItems: 'center', paddingVertical: 8 },
  codeLabel: { color: 'rgba(255,255,255,0.55)', fontSize: TYPE.sm, marginBottom: 6 },
  codeText: { fontSize: 30, fontWeight: TYPE.extrabold, letterSpacing: 5, marginBottom: 8 },
}));
