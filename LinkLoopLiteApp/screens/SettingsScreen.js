import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Animated as RNAnimated, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { mgdlToMmol, mmolToMgdl, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useDesign, useTheme } from '../context/ThemeContext';
import { paletteFor } from '../config/design';
import { authAPI, circleAPI, glucoseAPI, usersAPI } from '../services/api';
import HealthKit from '../services/healthkit';
import { endLiveActivity, startLiveActivity } from '../services/liveActivity';
import ScreenHeader from '../components/ScreenHeader';
import { PUMP_FEATURE_ENABLED, TANDEM_LIVE_ENABLED } from '../services/pump/featureFlag';
import { PUMP_MODELS, pumpModelByKey } from '../services/pump/pumpKeys';
import { disconnectPump, getConnectionInfo, getPumpSelection, getSessionExpired, savePumpSelection } from '../services/pump/pumpService';

import { T, themed } from '../config/themeMap';
export default function SettingsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { user, updateUser, logout } = useAuth();
  const { palette } = useTheme();
  const { p: design, preference: designMode, mode: designActive, setMode: setDesignMode } = useDesign();
  const isMember = user?.role === 'member';
  const accent = isMember ? palette.member : palette.warrior;

  // ── Alert thresholds ──
  // Thresholds are STORED in mg/dL (server/API contract unchanged) but the
  // fields below hold values in the user's display unit (B7a): mmol users
  // see and type mmol/L, converted to mg/dL at save.
  const initialUnit = user?.settings?.glucoseUnit === 'mmol' ? 'mmol' : 'mgdl';
  const toDisplayThreshold = (mgdl) => initialUnit === 'mmol' ? String(mgdlToMmol(mgdl)) : String(mgdl);
  const [lowThreshold, setLowThreshold] = useState(toDisplayThreshold(user?.settings?.lowThreshold ?? 70));
  const [highThreshold, setHighThreshold] = useState(toDisplayThreshold(user?.settings?.highThreshold ?? 180));
  const [highAlertDelay, setHighAlertDelay] = useState(String(user?.settings?.highAlertDelay ?? 0));
  const [savingThresholds, setSavingThresholds] = useState(false);

  // ── Quiet hours ──
  // Server contract: settings.quietHours = { enabled, start: 'HH:MM',
  // end: 'HH:MM' } (24-hour). During quiet hours low/high/predicted
  // pushes are suppressed; urgent-low and no-data always push.
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(user?.settings?.quietHours?.enabled ?? false);
  const [quietHoursStart, setQuietHoursStart] = useState(user?.settings?.quietHours?.start ?? '22:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState(user?.settings?.quietHours?.end ?? '07:00');
  const [savingQuietHours, setSavingQuietHours] = useState(false);

  // ── Sign out all devices ──
  const [signingOutAll, setSigningOutAll] = useState(false);

  // ── Pump ──
  const [pumpSelection, setPumpSelection] = useState('none');
  const [pumpConnection, setPumpConnection] = useState({ connected: false, email: null, connectedAt: null });
  const [pumpSessionExpired, setPumpSessionExpired] = useState(false);
  useEffect(() => {
    if (!PUMP_FEATURE_ENABLED) return;
    (async () => {
      setPumpSelection(await getPumpSelection());
      setPumpConnection(await getConnectionInfo());
      setPumpSessionExpired(await getSessionExpired());
    })();
  }, []);
  const choosePump = async (key) => { setPumpSelection(key); await savePumpSelection(key); };
  const disconnectPumpNow = async () => {
    await disconnectPump();
    setPumpConnection({ connected: false, email: null, connectedAt: null });
    setPumpSessionExpired(false);
  };
  const isTandemSelected = pumpModelByKey(pumpSelection).maker === 'tandem';

  // ── Glucose display unit ──
  const [glucoseUnit, setGlucoseUnit] = useState(initialUnit);

  // ── Response protocol (warriors) ──
  const [protocolText, setProtocolText] = useState(user?.responseProtocol || '');
  const [savingProtocol, setSavingProtocol] = useState(false);

  // ── Push notification prefs ──
  const [pushPrefs, setPushPrefs] = useState({
    glucoseAlerts: true,
    acknowledgments: true,
    alertResolved: true,
    newMessages: true,
    groupMessages: true,
    pumpBoluses: false,
    dailyInsights: true,
  });

  // ── Pause alerts (members) ──
  const [alertsPaused, setAlertsPaused] = useState(false);
  const [pauseLoading, setPauseLoading] = useState(false);

  // ── Quiet mode (members) ──
  const [quietMode, setQuietMode] = useState(user?.settings?.quietMode ?? false);

  // ── Export ──
  const [exporting, setExporting] = useState(false);

  // ── HealthKit ──
  const [hkAvailable, setHkAvailable] = useState(false);
  const [hkEnabled, setHkEnabled] = useState(user?.settings?.healthKitSync ?? false);
  const [hkWriteBack, setHkWriteBack] = useState(user?.settings?.healthKitWriteBack ?? true);
  const [hkSyncing, setHkSyncing] = useState(false);
  const [hkLastSync, setHkLastSync] = useState(null);

  // ── Live Activity ──
  const [liveActivityOn, setLiveActivityOn] = useState(user?.settings?.liveActivity ?? false);
  const [liveActivityId, setLiveActivityId] = useState(null);

  // ── Save toast ──
  const [savedToast, setSavedToast] = useState(false);
  const toastOpacity = useRef(new RNAnimated.Value(0)).current;
  const showSavedToast = () => {
    haptic.success();
    setSavedToast(true);
    RNAnimated.sequence([
      RNAnimated.timing(toastOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      RNAnimated.delay(1200),
      RNAnimated.timing(toastOpacity, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(() => setSavedToast(false));
  };

  useEffect(() => {
    if (user?.pushPreferences) {
      setPushPrefs(prev => ({ ...prev, ...user.pushPreferences }));
    }
    if (isMember) {
      circleAPI.getMyMembership().then(data => {
        if (data?.status === 'paused') setAlertsPaused(true);
      }).catch(() => {});
    }
    // Check HealthKit availability
    if (Platform.OS === 'ios') {
      HealthKit.checkAvailability().then(setHkAvailable);
    }
  }, []);

  const handleToggleHealthKit = async () => {
    if (hkEnabled) {
      // Turning off
      setHkEnabled(false);
      await updateUser({ settings: { healthKitSync: false } });
      showSavedToast();
      return;
    }
    // Turning on — request permissions
    haptic.medium();
    const result = await HealthKit.requestPermissions();
    if (!result.success) {
      Alert.alert('Apple Health', 'LinkLoop needs permission to read glucose data. Please enable it in Settings → Health → LinkLoop.');
      return;
    }
    setHkEnabled(true);
    await updateUser({ settings: { healthKitSync: true } });
    showSavedToast();
    // Do an initial sync
    handleHealthKitSync();
  };

  const handleToggleHkWriteBack = async () => {
    const newVal = !hkWriteBack;
    setHkWriteBack(newVal);
    await updateUser({ settings: { healthKitWriteBack: newVal } });
    showSavedToast();
  };

  const handleHealthKitSync = async () => {
    if (hkSyncing) return;
    haptic.light();
    setHkSyncing(true);
    try {
      const since = new Date(Date.now() - 6 * 60 * 60 * 1000); // last 6 hours
      const samples = await HealthKit.getNewSamplesFromHealthKit(since);
      if (samples.length > 0) {
        // Save each sample to the LinkLoop backend
        let savedCount = 0;
        for (const sample of samples) {
          try {
            await glucoseAPI.addReading(sample.value, 'stable', `Apple Health (${sample.source})`, '');
            savedCount++;
          } catch (e) {
            // duplicate or error — skip
          }
        }
        setHkLastSync(new Date());
        if (savedCount > 0) {
          Alert.alert('Apple Health Sync', `Imported ${savedCount} glucose reading${savedCount > 1 ? 's' : ''} from Apple Health.`);
        } else {
          Alert.alert('Apple Health', 'No new readings to import — you\'re up to date!');
        }
      } else {
        Alert.alert('Apple Health', 'No new glucose readings found in Apple Health.');
      }
    } catch (err) {
      Alert.alert('Sync Error', err.message || 'Could not sync with Apple Health');
    } finally {
      setHkSyncing(false);
    }
  };

  const handleToggleLiveActivity = async (val) => {
    haptic.selection();
    setLiveActivityOn(val);
    try {
      if (val) {
        // Start Live Activity with current data (if available)
        const latest = await glucoseAPI.getLatest().catch(() => null);
        const stats = await glucoseAPI.getStats(24).catch(() => null);
        const id = await startLiveActivity({
          warriorName: user?.name || 'Warrior',
          glucose: latest?.value || 0,
          trend: latest?.trend || 'stable',
          avg: stats?.average || 0,
        });
        setLiveActivityId(id);
      } else {
        await endLiveActivity();
        setLiveActivityId(null);
      }
      await usersAPI.updateSettings({ liveActivity: val }).catch(() => {});
    } catch (err) {
      setLiveActivityOn(!val);
      Alert.alert('Live Activity', 'Could not toggle Live Activity. Make sure Live Activities are enabled in Settings.');
    }
  };

  const handleSetGlucoseUnit = async (unit) => {
    if (unit === glucoseUnit) return;
    haptic.selection();
    const prev = glucoseUnit;
    setGlucoseUnit(unit);
    // Threshold fields hold display-unit values (B7a) — convert them too so
    // switching units never changes what the numbers mean.
    {
      const l = parseFloat(lowThreshold);
      const h = parseFloat(highThreshold);
      if (unit === 'mmol' && prev === 'mgdl') {
        if (!isNaN(l)) setLowThreshold(String(mgdlToMmol(l)));
        if (!isNaN(h)) setHighThreshold(String(mgdlToMmol(h)));
      } else if (unit === 'mgdl' && prev === 'mmol') {
        if (!isNaN(l)) setLowThreshold(String(mmolToMgdl(l)));
        if (!isNaN(h)) setHighThreshold(String(mmolToMgdl(h)));
      }
    }
    try {
      await updateUser({ settings: { glucoseUnit: unit } });
      showSavedToast();
    } catch (err) {
      setGlucoseUnit(prev);
      Alert.alert('Error', err.message || 'Could not save unit preference');
    }
  };

  const handleSaveProtocol = async () => {
    setSavingProtocol(true);
    haptic.medium();
    try {
      await updateUser({ responseProtocol: protocolText.trim() || null });
      showSavedToast();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save response plan');
    } finally {
      setSavingProtocol(false);
    }
  };

  const handleSaveThresholds = async () => {
    // Fields hold display-unit values (B7a); convert to stored mg/dL here.
    // mg/dL mode parses exactly as before, so behavior there is unchanged.
    const enteredLow = parseFloat(lowThreshold);
    const enteredHigh = parseFloat(highThreshold);
    const delay = parseInt(highAlertDelay) || 0;
    if (isNaN(enteredLow) || isNaN(enteredHigh)) {
      Alert.alert('Error', 'Please enter valid numbers for both thresholds.');
      return;
    }
    // Validate in the unit the user typed, then convert for storage.
    if (glucoseUnit === 'mmol') {
      if (enteredLow < 2.2 || enteredLow > 6.7) {
        Alert.alert('Error', 'Low threshold should be between 2.2 and 6.7 mmol/L.');
        return;
      }
      if (enteredHigh < 6.7 || enteredHigh > 16.7) {
        Alert.alert('Error', 'High threshold should be between 6.7 and 16.7 mmol/L.');
        return;
      }
    } else {
      if (enteredLow < 40 || enteredLow > 120) {
        Alert.alert('Error', 'Low threshold should be between 40 and 120 mg/dL.');
        return;
      }
      if (enteredHigh < 120 || enteredHigh > 300) {
        Alert.alert('Error', 'High threshold should be between 120 and 300 mg/dL.');
        return;
      }
    }
    // Convert to stored mg/dL. The clamp absorbs mmol rounding at the
    // range edges (e.g. 6.7 mmol/L -> 121 -> 120) so an unchanged value
    // always round-trips.
    const low = glucoseUnit === 'mmol'
      ? Math.min(120, Math.max(40, mmolToMgdl(enteredLow)))
      : parseInt(lowThreshold);
    const high = glucoseUnit === 'mmol'
      ? Math.min(300, Math.max(120, mmolToMgdl(enteredHigh)))
      : parseInt(highThreshold);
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
      showSavedToast();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save thresholds');
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleSaveQuietHours = async () => {
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    const start = quietHoursStart.trim();
    const end = quietHoursEnd.trim();
    if (!timePattern.test(start) || !timePattern.test(end)) {
      Alert.alert('Error', 'Please enter quiet hours times in HH:MM format (24-hour), like 22:00 and 07:00.');
      return;
    }
    setSavingQuietHours(true);
    haptic.medium();
    try {
      await updateUser({ settings: { quietHours: { enabled: quietHoursEnabled, start, end } } });
      showSavedToast();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save quiet hours');
    } finally {
      setSavingQuietHours(false);
    }
  };

  const handleSignOutAll = () => {
    haptic.warning();
    Alert.alert(
      'Sign Out All Devices',
      'This signs out every phone, tablet, and watch signed in to this account, including this one.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out All',
          style: 'destructive',
          onPress: async () => {
            setSigningOutAll(true);
            try {
              await authAPI.logoutAll();
            } catch (err) {
              // Revocation did NOT happen — say so plainly, then still
              // sign this device out locally when the user taps OK.
              setSigningOutAll(false);
              Alert.alert(
                'Could Not Reach Server',
                "We couldn't reach the server, so your other devices have not been signed out. You'll be signed out on this device only.",
                [{ text: 'OK', onPress: () => { logout(); } }]
              );
              return;
            }
            setSigningOutAll(false);
            // The token is revoked server-side, so the local sign-out
            // (AuthContext logout, the same path ProfileScreen uses)
            // follows now.
            await logout();
          },
        },
      ]
    );
  };

  const handleTogglePauseAlerts = async () => {
    const newVal = !alertsPaused;
    setAlertsPaused(newVal);
    setPauseLoading(true);
    try {
      await circleAPI.pauseMyAlerts(newVal);
    } catch (err) {
      setAlertsPaused(!newVal);
      Alert.alert('Error', 'Could not update pause status');
    } finally {
      setPauseLoading(false);
    }
  };

  const handleExportData = async () => {
    setExporting(true);
    try {
      const data = await glucoseAPI.exportCSV(30);
      const { Share } = require('react-native');
      await Share.share({
        message: data.csv,
        title: `LinkLoop Glucose Export (${data.count} readings)`,
      });
    } catch (err) {
      if (err.message !== 'User did not share') {
        Alert.alert('Error', err.message || 'Could not export data');
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
    {savedToast && (
      <RNAnimated.View style={[styles.savedToast, { opacity: toastOpacity }]}>
        <Text style={styles.savedToastText}>✓ Saved</Text>
      </RNAnimated.View>
    )}
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 60 + insets.bottom }}>
      <ScreenHeader title="Settings" subtitle="Alerts, display, devices, and privacy" eyebrow="YOUR LINKLOOP" />

      <View style={styles.profileHeader}>
        <View style={[styles.profileAvatar, { backgroundColor: accent }]}>
          <Text style={[styles.profileAvatarLetter, { color: design.inkOnInk }]}>
            {(user?.name || 'U')[0].toUpperCase()}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.profileName}>{user?.name || 'Profile'}</Text>
          <Text style={styles.profileRoleText}>{isMember ? 'Care Circle member' : 'Warrior'}</Text>
        </View>
      </View>

      <View style={styles.content}>

        {/* ── Alert Thresholds ── */}
        <FadeIn delay={0}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>ALERT THRESHOLDS</Text>
            <Text style={[styles.desc, { marginBottom: 12 }]}>
              {isMember
                ? 'Set your personal alert levels. Push notifications fire when glucose crosses these. Reports and time in range always use the standard 70–180 mg/dL target.'
                : 'Set your low and high glucose alert levels. Circle members can also set their own thresholds independently.'}
            </Text>

            {[
              { icon: '⬇️', title: `Low Alert (${UNIT_LABELS[glucoseUnit]})`, hint: 'Get alerted when glucose drops below this', value: lowThreshold, setter: setLowThreshold, placeholder: glucoseUnit === 'mmol' ? '2.2–6.7' : '40–120', keyboardType: glucoseUnit === 'mmol' ? 'decimal-pad' : 'number-pad', maxLength: glucoseUnit === 'mmol' ? 4 : 3 },
              { icon: '⬆️', title: `High Alert (${UNIT_LABELS[glucoseUnit]})`, hint: 'Get alerted when glucose goes above this', value: highThreshold, setter: setHighThreshold, placeholder: glucoseUnit === 'mmol' ? '6.7–16.7' : '120–300', keyboardType: glucoseUnit === 'mmol' ? 'decimal-pad' : 'number-pad', maxLength: glucoseUnit === 'mmol' ? 4 : 3 },
              { icon: '⏱️', title: 'High Alert Delay (min)', hint: 'Wait this many minutes above threshold before alerting. 0 = immediate.', value: highAlertDelay, setter: setHighAlertDelay, placeholder: '0–120', keyboardType: 'number-pad', maxLength: 3 },
            ].map((item, idx, arr) => (
              <View key={idx}>
                <View style={styles.settingRow}>
                  <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                    <Text style={{ fontSize: 16 }}>{item.icon}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingTitle}>{item.title}</Text>
                    <Text style={styles.desc}>{item.hint}</Text>
                  </View>
                  <TextInput
                    style={[styles.thresholdInput, { borderColor: accent }]}
                    value={item.value}
                    onChangeText={item.setter}
                    keyboardType={item.keyboardType}
                    maxLength={item.maxLength}
                    accessibilityLabel={item.title}
                    selectTextOnFocus
                    placeholder={item.placeholder}
                    placeholderTextColor={T("#888", 'text')}
                  />
                </View>
                {idx < arr.length - 1 && <View style={styles.rowDivider} />}
              </View>
            ))}

            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: accent }]}
              onPress={handleSaveThresholds}
              disabled={savingThresholds}
            >
              <Text style={styles.saveBtnText}>{savingThresholds ? 'Saving...' : 'Save Alert Settings'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.testAlertBtn, { borderColor: accent + '40' }]}
              onPress={() => {
                haptic.warning();
                Alert.alert('🔔 Test Alert', 'This is what a glucose alert looks like!\n\nLow: ' + lowThreshold + ' ' + UNIT_LABELS[glucoseUnit] + '\nHigh: ' + highThreshold + ' ' + UNIT_LABELS[glucoseUnit]);
              }}
            >
              <Text style={[styles.testAlertBtnText, { color: accent }]}>🔔 Test Alert</Text>
            </TouchableOpacity>
          </View>
        </FadeIn>

        {/* ── Quiet Hours ── */}
        <FadeIn delay={stagger(1, 60)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>QUIET HOURS</Text>
            <Text style={[styles.desc, { marginBottom: 12 }]}>
              Low, high, and predicted alerts won't push during quiet hours. Urgent lows and sensor data gaps always push.
            </Text>

            <View style={styles.settingRow}>
              <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                <Text style={{ fontSize: 16 }}>🌙</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingTitle}>Quiet Hours</Text>
                <Text style={styles.desc}>Silence routine alerts overnight</Text>
              </View>
              <Switch
                value={quietHoursEnabled}
                onValueChange={(val) => { haptic.selection(); setQuietHoursEnabled(val); }}
                trackColor={{ false: T('#33383E', 'text'), true: accent }}
                thumbColor={T("#fff", 'background')}
                style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                accessibilityLabel="Enable quiet hours"
              />
            </View>
            <View style={styles.rowDivider} />

            {[
              { icon: '🕙', title: 'Start Time', hint: 'Quiet hours begin (24-hour HH:MM)', value: quietHoursStart, setter: setQuietHoursStart, placeholder: '22:00' },
              { icon: '🕖', title: 'End Time', hint: 'Quiet hours end (24-hour HH:MM)', value: quietHoursEnd, setter: setQuietHoursEnd, placeholder: '07:00' },
            ].map((item, idx, arr) => (
              <View key={item.title}>
                <View style={styles.settingRow}>
                  <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                    <Text style={{ fontSize: 16 }}>{item.icon}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingTitle}>{item.title}</Text>
                    <Text style={styles.desc}>{item.hint}</Text>
                  </View>
                  <TextInput
                    style={[styles.thresholdInput, { borderColor: accent, width: 88 }]}
                    value={item.value}
                    onChangeText={item.setter}
                    keyboardType="numbers-and-punctuation"
                    maxLength={5}
                    accessibilityLabel={item.title}
                    selectTextOnFocus
                    placeholder={item.placeholder}
                    placeholderTextColor={T("#888", 'text')}
                  />
                </View>
                {idx < arr.length - 1 && <View style={styles.rowDivider} />}
              </View>
            ))}

            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: accent }]}
              onPress={handleSaveQuietHours}
              disabled={savingQuietHours}
            >
              <Text style={styles.saveBtnText}>{savingQuietHours ? 'Saving...' : 'Save Quiet Hours'}</Text>
            </TouchableOpacity>
          </View>
        </FadeIn>

        {/* ── Glucose Display Unit ── */}
        <FadeIn delay={stagger(1, 60)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>GLUCOSE UNIT</Text>
            <Text style={[styles.desc, { marginBottom: 12 }]}>
              How glucose values are displayed throughout the app. Alert thresholds above are entered in this unit and saved in mg/dL.
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {[{ key: 'mgdl', label: 'mg/dL' }, { key: 'mmol', label: 'mmol/L' }].map((opt) => (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.saveBtn, { flex: 1, marginTop: 0, backgroundColor: glucoseUnit === opt.key ? accent : T('rgba(255,255,255,0.08)', 'text') }]}
                  onPress={() => handleSetGlucoseUnit(opt.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: glucoseUnit === opt.key }}
                  accessibilityLabel={`Display glucose in ${opt.label}`}
                >
                  <Text style={styles.saveBtnText}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </FadeIn>

        {/* ── Pump ── */}
        {PUMP_FEATURE_ENABLED && (
        <FadeIn delay={stagger(1, 60)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>PUMP</Text>
            <Text style={[styles.desc, { marginBottom: 12 }]}>
              Pick the pump you use. Tandem pumps can connect to Tandem Source for a read-only view of uploads, battery, basal rate, and insulin on board. You can also pick your pump right on the Pump view.
            </Text>
            {PUMP_MODELS.map((m) => (
              <TouchableOpacity
                key={m.key}
                style={styles.pumpRow}
                onPress={() => choosePump(m.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: pumpSelection === m.key }}
                accessibilityLabel={m.label}
              >
                <View style={[styles.pumpRadio, pumpSelection === m.key && { backgroundColor: accent, borderColor: accent }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>{m.label}</Text>
                  {m.key === 'omnipod-5' && (
                    <Text style={styles.desc}>Not yet available. Omnipod does not offer a direct web connection for apps; its data only reaches third-party platforms.</Text>
                  )}
                  {m.key === 'ilet' && (
                    <Text style={styles.desc}>Not yet available. No verified web connection exists for iLet yet.</Text>
                  )}
                </View>
              </TouchableOpacity>
            ))}
            {isTandemSelected && (
              <>
                <Text style={[styles.desc, { marginTop: 12 }]}>
                  {pumpConnection.connected
                    ? `Connected as of ${new Date(pumpConnection.connectedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}${pumpConnection.email ? ` · ${pumpConnection.email}` : ''}`
                    : pumpSessionExpired
                      ? 'Session expired, sign in again'
                      : 'Not connected'}
                </Text>
                {!TANDEM_LIVE_ENABLED && !pumpConnection.connected && (
                  <Text style={[styles.desc, { marginTop: 4 }]}>Tandem connection is not switched on yet, pending a terms decision by the app owner.</Text>
                )}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {!pumpConnection.connected && (
                    <TouchableOpacity
                      style={[styles.saveBtn, { backgroundColor: accent }]}
                      onPress={() => navigation.navigate('PumpConnect')}
                    >
                      <Text style={styles.saveBtnText}>Connect</Text>
                    </TouchableOpacity>
                  )}
                  {pumpConnection.connected && (
                    <TouchableOpacity
                      style={[styles.saveBtn, { backgroundColor: T('rgba(255,255,255,0.12)', 'background') }]}
                      onPress={disconnectPumpNow}
                    >
                      <Text style={styles.saveBtnText}>Disconnect</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[styles.saveBtn, { backgroundColor: T('rgba(255,255,255,0.12)', 'background') }]}
                    onPress={() => navigation.navigate('Pump')}
                  >
                    <Text style={styles.saveBtnText}>Open Pump view</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </FadeIn>
        )}

        {/* ── Response Plan (warriors) ── */}
        {!isMember && (
          <FadeIn delay={stagger(1, 80)}>
            <View style={[styles.opaqueCard, { borderLeftWidth: 4, borderLeftColor: T('#CC2222', 'text') }]}>
              <Text style={styles.cardHeaderTitle}>EMERGENCY RESPONSE PLAN</Text>
              <Text style={[styles.desc, { marginBottom: 12 }]}>
                Shown to your circle members on urgent alerts — tell them exactly what to do if you don't respond. Example: "Call me first. If no answer, call my roommate. Glucagon is in the nightstand drawer."
              </Text>
              <TextInput
                style={styles.protocolInput}
                value={protocolText}
                onChangeText={setProtocolText}
                placeholder="What should your circle do during an urgent alert?"
                placeholderTextColor={T("rgba(255,255,255,0.35)", 'text')}
                multiline
                maxLength={500}
                textAlignVertical="top"
              />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.protocolCount}>{protocolText.length}/500</Text>
                <TouchableOpacity
                  style={[styles.saveBtn, { backgroundColor: accent }]}
                  onPress={handleSaveProtocol}
                  disabled={savingProtocol}
                >
                  <Text style={styles.saveBtnText}>{savingProtocol ? 'Saving...' : 'Save Plan'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </FadeIn>
        )}

        {/* ── Apple Health (iOS only, warriors only) ── */}
        {Platform.OS === 'ios' && !isMember && (
          <FadeIn delay={stagger(1, 100)}>
            <View style={[styles.opaqueCard, { borderLeftWidth: 4, borderLeftColor: T('#CC2222', 'text') }]}>
              <Text style={styles.cardHeaderTitle}>APPLE HEALTH</Text>
              <Text style={[styles.desc, { marginBottom: 12 }]}>
                Sync glucose readings from Dexcom, Libre, and other apps that write to Apple Health.
              </Text>

              <View style={styles.settingRow}>
                <View style={[styles.iconCircle, { backgroundColor: T('#CC222215', 'background') }]}>
                  <Text style={{ fontSize: 16 }}>❤️</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>HealthKit Sync</Text>
                  <Text style={styles.desc}>Import glucose readings from Apple Health</Text>
                </View>
                <Switch
                  value={hkEnabled}
                  onValueChange={handleToggleHealthKit}
                  trackColor={{ false: T('#33383E', 'text'), true: T('#CC2222', 'text') }}
                  thumbColor={T("#fff", 'background')}
                  style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                />
              </View>

              {hkEnabled && (
                <>
                  <View style={styles.rowDivider} />
                  <View style={styles.settingRow}>
                    <View style={[styles.iconCircle, { backgroundColor: T('#CC222215', 'background') }]}>
                      <Text style={{ fontSize: 16 }}>📤</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.settingTitle}>Write Back</Text>
                      <Text style={styles.desc}>Save manually logged readings to Apple Health</Text>
                    </View>
                    <Switch
                      value={hkWriteBack}
                      onValueChange={handleToggleHkWriteBack}
                      trackColor={{ false: T('#33383E', 'text'), true: T('#CC2222', 'text') }}
                      thumbColor={T("#fff", 'background')}
                      style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                    />
                  </View>

                  <View style={styles.rowDivider} />
                  <TouchableOpacity
                    style={[styles.saveBtn, { backgroundColor: T('#CC2222', 'background'), marginTop: 12 }]}
                    onPress={handleHealthKitSync}
                    disabled={hkSyncing}
                  >
                    <Text style={styles.saveBtnText}>
                      {hkSyncing ? 'Syncing...' : '🔄 Sync Now'}
                    </Text>
                  </TouchableOpacity>
                  {hkLastSync && (
                    <Text style={[styles.desc, { textAlign: 'center', marginTop: 6 }]}>
                      Last sync: {hkLastSync.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </Text>
                  )}
                </>
              )}
            </View>
          </FadeIn>
        )}

        {/* ── Notification Preferences ── */}
        <FadeIn delay={stagger(2, 100)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>NOTIFICATIONS</Text>
            <View style={styles.rowDivider} />

            {[
              { key: 'glucoseAlerts', icon: '🩸', title: 'Glucose Alerts', desc: 'Low, high, urgent & rapid changes' },
              { key: 'pumpBoluses', icon: '💧', title: 'Pump Boluses', desc: 'One alert per bolus reported in a recent pump upload. Uploads can be delayed.' },
              { key: 'acknowledgments', icon: '✅', title: 'Acknowledgments', desc: 'One per person every 15 minutes per Circle' },
              { key: 'alertResolved', icon: '☑️', title: 'Alert Resolved', desc: 'Warrior resolved an active alert' },
              { key: 'newMessages', icon: '💬', title: 'Direct Messages', desc: '1-on-1 chat messages' },
              { key: 'groupMessages', icon: '👥', title: 'Group Messages', desc: 'Care Circle group chat' },
              ...(!isMember ? [{ key: 'dailyInsights', icon: '✨', title: 'Evening Recap', desc: 'AI glucose recap at 7 PM daily' }] : []),
            ].map((item, idx, arr) => (
              <View key={item.key}>
                <View style={styles.settingRow}>
                  <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                    <Text style={{ fontSize: 16 }}>{item.icon}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingTitle}>{item.title}</Text>
                    <Text style={styles.desc}>{item.desc}</Text>
                  </View>
                  <Switch
                    accessibilityLabel={item.title}
                    value={pushPrefs[item.key]}
                    onValueChange={(val) => {
                      setPushPrefs(p => ({ ...p, [item.key]: val }));
                      usersAPI.savePushPreferences({ [item.key]: val }).then(() => showSavedToast()).catch(() => {
                        setPushPrefs(p => ({ ...p, [item.key]: !val }));
                        Alert.alert('Error', 'Could not save preference. Please try again.');
                      });
                    }}
                    trackColor={{ false: T('#33383E', 'text'), true: accent }}
                    thumbColor={T("#fff", 'background')}
                    style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                  />
                </View>
                {idx < arr.length - 1 && <View style={styles.rowDivider} />}
              </View>
            ))}
          </View>
        </FadeIn>

        {/* ── Pause Alerts (Members only) ── */}
        {isMember && (
          <FadeIn delay={stagger(3, 100)}>
            <View style={styles.opaqueCard}>
              <Text style={styles.cardHeaderTitle}>PAUSE ALERTS</Text>
              <View style={styles.rowDivider} />
              <View style={styles.settingRow}>
                <View style={[styles.iconCircle, { backgroundColor: T('#5EA8E815', 'background') }]}>
                  <Text style={{ fontSize: 16 }}>🔇</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Pause My Alerts</Text>
                  <Text style={styles.desc}>
                    {alertsPaused
                      ? 'Your alerts are paused. You won\'t receive glucose notifications.'
                      : 'Temporarily stop receiving glucose alerts from this circle.'}
                  </Text>
                </View>
                <Switch
                  value={alertsPaused}
                  onValueChange={handleTogglePauseAlerts}
                  disabled={pauseLoading}
                  trackColor={{ false: T('#33383E', 'text'), true: T('#5EA8E8', 'text') }}
                  thumbColor={T("#fff", 'background')}
                  style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                />
              </View>

              <View style={styles.rowDivider} />
              <View style={styles.settingRow}>
                <View style={[styles.iconCircle, { backgroundColor: T('#5EA8E815', 'background') }]}>
                  <Text style={{ fontSize: 16 }}>🌙</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Quiet Mode</Text>
                  <Text style={styles.desc}>
                    {quietMode
                      ? 'Only urgent alerts will wake you. Routine highs arrive in your 7 AM overnight report.'
                      : 'Get every alert. Turn on to receive only urgent ones, with a morning recap of the rest.'}
                  </Text>
                </View>
                <Switch
                  value={quietMode}
                  onValueChange={(val) => {
                    setQuietMode(val);
                    usersAPI.updateSettings({ quietMode: val }).then(() => showSavedToast()).catch(() => {
                      setQuietMode(!val);
                      Alert.alert('Error', 'Could not save preference. Please try again.');
                    });
                  }}
                  trackColor={{ false: T('#33383E', 'text'), true: T('#5EA8E8', 'text') }}
                  thumbColor={T("#fff", 'background')}
                  style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                />
              </View>
            </View>
          </FadeIn>
        )}

        {/* ── Export Data (Warriors only) ── */}
        {!isMember && (
          <FadeIn delay={stagger(3, 100)}>
            <View style={styles.opaqueCard}>
              <Text style={styles.cardHeaderTitle}>EXPORT DATA</Text>
              <View style={styles.rowDivider} />
              <TouchableOpacity style={styles.settingRow} onPress={handleExportData} disabled={exporting}>
                <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                  <Text style={{ fontSize: 16 }}>📊</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>{exporting ? 'Exporting...' : 'Export Glucose Data (CSV)'}</Text>
                  <Text style={styles.desc}>Download last 30 days of glucose readings</Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>
            </View>
          </FadeIn>
        )}

        {/* ── Live Activity / Dynamic Island (iOS 16.1+, warriors only) ── */}
        {Platform.OS === 'ios' && !isMember && (
          <FadeIn delay={stagger(4, 100)}>
            <View style={styles.opaqueCard}>
              <Text style={styles.cardHeaderTitle}>LIVE ACTIVITY</Text>
              <Text style={[styles.desc, { marginBottom: 8 }]}>
                Show your glucose on the Dynamic Island and Lock Screen in real time.
              </Text>
              <View style={styles.rowDivider} />
              <View style={styles.settingRow}>
                <View style={[styles.iconCircle, { backgroundColor: T('#5EA8E815', 'background') }]}>
                  <Text style={{ fontSize: 16 }}>🏝️</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Dynamic Island</Text>
                  <Text style={styles.desc}>Show glucose on Lock Screen &amp; Dynamic Island</Text>
                </View>
                <Switch
                  value={liveActivityOn}
                  onValueChange={handleToggleLiveActivity}
                  trackColor={{ false: T('#33383E', 'text'), true: T('#5EA8E8', 'text') }}
                  thumbColor={T("#fff", 'background')}
                  style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                />
              </View>
            </View>
          </FadeIn>
        )}

        {/* ── Appearance ── */}
        <FadeIn delay={stagger(5, 100)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>APPEARANCE</Text>
            <Text style={[styles.desc, { marginBottom: 16 }]}>
              Ivory is the default. Auto follows your iPhone.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {[['ivory', 'Ivory'], ['night', 'Night'], ['auto', 'Auto']].map(([key, label]) => {
                const on = designMode === key;
                const pal = paletteFor(key === 'auto' ? designActive : key);
                return (
                  <TouchableOpacity
                    key={key}
                    onPress={() => { haptic.selection(); setDesignMode(key); }}
                    activeOpacity={0.85}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${label} appearance`}
                    style={{ flex: 1, borderRadius: 20, padding: 10, backgroundColor: pal.bg, borderWidth: on ? 2 : 1, borderColor: on ? design.ink : design.line }}
                  >
                    <View style={{ borderRadius: 12, backgroundColor: pal.surface, padding: 10, borderWidth: 1, borderColor: pal.line }}>
                      <Text style={{ fontSize: 26, fontWeight: '700', color: pal.ink, letterSpacing: -1 }}>Aa</Text>
                      <View style={{ height: 6, borderRadius: 3, backgroundColor: pal.inRange, marginTop: 6, width: '70%' }} />
                    </View>
                    <Text style={{ marginTop: 10, fontSize: 15, fontWeight: '700', color: pal.ink }}>{label}{on ? '  ✓' : ''}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </FadeIn>

        {/* ── Account ── */}
        <FadeIn delay={stagger(6, 100)}>
          <View style={styles.opaqueCard}>
            <Text style={styles.cardHeaderTitle}>ACCOUNT</Text>
            <View style={styles.rowDivider} />
            <TouchableOpacity style={styles.settingRow} onPress={handleSignOutAll} disabled={signingOutAll} accessibilityRole="button" accessibilityLabel="Sign out all devices">
              <View style={[styles.iconCircle, { backgroundColor: accent + '15' }]}>
                <Text style={{ fontSize: 16 }}>🔐</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.settingTitle}>{signingOutAll ? 'Signing Out...' : 'Sign Out All Devices'}</Text>
                <Text style={styles.desc}>Sign out every phone, tablet, and watch on this account</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          </View>
        </FadeIn>

      </View>
    </ScrollView>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16 },

  /* ── Profile Header ── */
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingBottom: 8,
    paddingTop: 4,
  },
  profileAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileAvatarLetter: {
    fontSize: 24,
    fontWeight: TYPE.black,
  },
  profileName: {
    fontSize: TYPE.h3,
    fontWeight: TYPE.bold,
    color: '#fff',
    letterSpacing: -0.5,
  },
  profileRoleText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#9CA3AF',
    marginTop: 2,
  },

  savedToast: {
    position: 'absolute', top: 50, alignSelf: 'center', zIndex: 100,
    backgroundColor: 'rgba(76,175,80,0.92)', paddingHorizontal: 24, paddingVertical: 10,
    borderRadius: 20, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, elevation: 10,
  },
  savedToastText: { color: '#fff', fontSize: 15, fontWeight: '700' },

  /* Opaque card */
  opaqueCard: {
    backgroundColor: 'rgba(13,20,44,0.72)',
    borderRadius: 22,
    padding: 18,
    marginBottom: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 18,
    elevation: 6,
  },
  cardHeaderTitle: { fontSize: TYPE.xs, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.48)', textTransform: 'uppercase', letterSpacing: 2.8, marginBottom: 10 },
  rowDivider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 2 },
  desc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', lineHeight: 16 },

  /* Setting rows */
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  settingTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  chevron: { fontSize: 22, color: 'rgba(255,255,255,0.3)', fontWeight: '300' },

  thresholdInput: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
    fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff',
    textAlign: 'center', width: 64, borderWidth: 1,
  },

  saveBtn: { borderRadius: 999, paddingHorizontal: 22, paddingVertical: 11, alignSelf: 'flex-end', marginTop: 12 },
  protocolInput: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    padding: 12,
    minHeight: 96,
    fontSize: 14,
    color: '#fff',
    lineHeight: 20,
  },
  protocolCount: { fontSize: 11, color: 'rgba(255,255,255,0.35)', marginTop: 12 },
  saveBtnText: { color: '#fff', fontSize: 13, fontWeight: TYPE.semibold },
  pumpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  pumpRadio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: 'rgba(255,255,255,0.4)' },

  testAlertBtn: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 10, alignSelf: 'flex-end', marginTop: 8, borderWidth: 1 },
  testAlertBtnText: { fontSize: 13, fontWeight: TYPE.semibold },

  /* Theme */
  themeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  themeCard: {
    width: '47%',
    height: 100,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'flex-end',
  },
  themeGlassLabel: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  themeCardName: { fontSize: 13, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.7)' },
  themeOrbs: {
    position: 'absolute',
    top: 14,
    left: 12,
    flexDirection: 'row',
  },
  themeOrb: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2.5,
    borderColor: 'rgba(255,255,255,0.35)',
    shadowOpacity: 0.6,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  themeOrbOverlap: { marginLeft: -8 },
  themeCheckCircle: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.6)',
  },
  themeCheckMark: { color: '#fff', fontSize: 13, fontWeight: TYPE.bold, marginTop: -1 },
}));
