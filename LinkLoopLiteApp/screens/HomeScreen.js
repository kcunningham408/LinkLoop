import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Dimensions, Modal, Platform, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PumpStatusCard from '../components/pump/PumpStatusCard';
import TodayGraph from '../components/today/TodayGraph';
import { AlertBanner, AveragesCard, Float, GlucoseBlock, LogRow, RowList, Surface } from '../components/today/TodayParts';
import { fmtUnits } from '../services/pump/pumpFormat';
import BRAND from '../config/brand';
import { COMPLIANCE_BANNER } from '../config/complianceCopy';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { statusForAge } from '../config/staleness';
import { alertStillCurrent, removeResolvedAlert } from '../config/alertDisplay';
import { displayGlucose, formatGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useDesign, useTheme } from '../context/ThemeContext';
import { ageInfo, bolusLine, GLUCOSE_DIM_AFTER_MS, heroPalette, PUMP_DIM_AFTER_MS, windowMean, zoneColor, zoneFor } from '../config/design';
import { useViewing } from '../context/ViewingContext';
import usePolling from '../hooks/usePolling';
import { alertsAPI, eventsAPI, glucoseAPI, pingServer, pumpAPI, usersAPI } from '../services/api';
import HealthKit from '../services/healthkit';
import { latestFromReadings, setGlucoseCache } from '../services/glucoseCache';
import { endLiveActivity, startLiveActivity, updateLiveActivity } from '../services/liveActivity';
import { getPendingSiriReadings, pushToWidget, pushWidgetDetail } from '../services/widgetBridge';
import { getPumpSnapshot } from '../services/pump/pumpService';

const AUTO_REFRESH_MS = 2 * 60 * 1000; // 2 minutes — matches Dexcom ~5min reading cadence

const { width: SCREEN_W } = Dimensions.get('window');
// Width inside the Home graph card: screen minus the section's
// horizontal padding (20 x2) and GlassCard's padding (20 x2).
const GRAPH_W = Math.min(SCREEN_W - 80, 560);

// The glucose graph and the delivery strip share one rolling 24h
// window, recomputed on every load (the PumpScreen pattern), so a
// Home screen left open never plots a stale day.
function computeWindow24() {
  const end = Date.now();
  return { start: new Date(end - 24 * 3600000).toISOString(), end: new Date(end).toISOString() };
}

export default function HomeScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { p } = useDesign();
  const isFocused = useIsFocused();
  const { user, circleRemoved, clearCircleRemoved, checkAuth } = useAuth();
  const { getAccent, getGradient } = useTheme();
  const { isViewingOther, viewAsParam, viewingId, circles, switchTo } = useViewing();
  const isMember = isViewingOther || user?.role === 'member';
  const accent = getAccent(isMember);
  // A member's screens follow the WARRIOR's range (served by member-view),
  // not the member's own alert thresholds; a warrior uses her own.
  const [ownerThresholds, setOwnerThresholds] = useState(null);
  const lowThreshold = ownerThresholds?.low ?? user?.settings?.lowThreshold ?? 70;
  const highThreshold = ownerThresholds?.high ?? user?.settings?.highThreshold ?? 180;
  const glucoseUnit = glucoseUnitFor(user);

  const [showTodayDetails, setShowTodayDetails] = useState(false);
  const [stats, setStats] = useState(null);
  const [latestGlucose, setLatestGlucose] = useState(null);
  const [warriorName, setWarriorName] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [ackBusy, setAckBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [lastCGMSync, setLastCGMSync] = useState(null);
  const [warriorLastActive, setWarriorLastActive] = useState(null);
  const [recentReadings, setRecentReadings] = useState([]);
  const [chartReadings, setChartReadings] = useState([]);
  const [pumpSnapshot, setPumpSnapshot] = useState(null);
  const [logEvents, setLogEvents] = useState([]);
  const [graphWindow, setGraphWindow] = useState(computeWindow24);
  const [rangeHrs, setRangeHrs] = useState(3);
  const [liveActivityOn, setLiveActivityOn] = useState(user?.settings?.liveActivity ?? false);
  const [liveActivityId, setLiveActivityId] = useState(null);
  const [warriorSensorStatus, setWarriorSensorStatus] = useState(null);
  const [logType, setLogType] = useState(null); // 'carbs' | 'insulin' | 'exercise'
  const [logValue, setLogValue] = useState('');
  const [logSaving, setLogSaving] = useState(false);
  // B4 (home failure honesty): 'ok' | 'stale' (refresh failed, server
  // reachable, showing prior data) | 'unreachable' (server down).
  const [refreshState, setRefreshState] = useState('ok');
  const hasLoadedRef = useRef(false);

  const loadData = useCallback(async () => {
    setGraphWindow(computeWindow24());
    let freshGlucose = null;
    let freshStats = null;
    let freshReadings = null;
    let pumpSnapshotForWidget = null;
    let primaryOk = false;
    try {
      // Cross-Circle: use viewingId (from ViewingContext) to determine which warrior to fetch
      const targetId = viewingId || user?.linkedOwnerId;
      if (isMember && targetId) {
        try {
          const data = await glucoseAPI.getMemberView(targetId, 24);
          freshGlucose = data.latest || null;
          freshStats = data.stats || null;
          setLatestGlucose(freshGlucose);
          setStats(freshStats);
          if (data.readings) {
            // Deduplicate by minute-level timestamp (safety net)
            const seen = new Set();
            const deduped = data.readings.filter(r => {
              const key = new Date(r.timestamp).toISOString().slice(0, 16);
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            });
            setRecentReadings(deduped.slice(0, 8));
            setChartReadings(deduped);
            freshReadings = deduped;
          }
          if (data.ownerName) setWarriorName(user?.warriorDisplayName || data.ownerName);
          if (data.ownerThresholds?.low && data.ownerThresholds?.high) setOwnerThresholds(data.ownerThresholds);
          if (data.lastCGMSync) setLastCGMSync(data.lastCGMSync);
          if (data.lastActive) setWarriorLastActive(data.lastActive);
          setWarriorSensorStatus(data.sensorStatus || null);
          primaryOk = true;
        } catch (memberErr) {
          // If the member-view call fails (e.g. removed from circle), refresh profile
          await checkAuth();
        }
      } else {
        const [statsData, latestData, readingsData] = await Promise.allSettled([
          glucoseAPI.getStats(24),
          glucoseAPI.getLatest(),
          // 24h, not just the recent-list's 3h: the Home graph plots
          // the same full series the Glucose and Pump screens chart
          // (identical getReadings(24) call).
          glucoseAPI.getReadings(24),
        ]);
        if (statsData.status === 'fulfilled' || latestData.status === 'fulfilled' || readingsData.status === 'fulfilled') primaryOk = true;
        if (statsData.status === 'fulfilled') { freshStats = statsData.value; setStats(freshStats); }
        if (latestData.status === 'fulfilled') { freshGlucose = latestData.value; setLatestGlucose(freshGlucose); }
        if (readingsData.status === 'fulfilled' && Array.isArray(readingsData.value)) {
          const seen = new Set();
          const deduped = readingsData.value.filter(r => {
            const key = new Date(r.timestamp).toISOString().slice(0, 16);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          setRecentReadings(deduped.slice(0, 8));
          setChartReadings(deduped);
          freshReadings = deduped;
        }
      }
      // Share this successful load with the other screens that chart
      // glucose (Pump). They make their own fetch; if that comes back
      // empty they fall back to this instead of claiming "no readings"
      // in the same minute Home shows a live value. Members never publish
      // here — this cache is the signed-in user's own data.
      if (!isMember && primaryOk) {
        const latestForCache = freshGlucose || latestFromReadings(freshReadings);
        setGlucoseCache({
          latest: latestForCache || undefined,
          readings: freshReadings || undefined,
          stats: freshStats || undefined,
        });
      }
      // Pump snapshot for the delivery strip under the Home graph.
      // Same sources PumpStatusCard reads: the warrior's shared status
      // when viewing another circle member, this device's own pump
      // snapshot otherwise. A failure only leaves the strip hidden; it
      // must never break Home's glucose load.
      try {
        if (isViewingOther) {
          const res = await pumpAPI.getStatus(viewAsParam);
          pumpSnapshotForWidget = res?.status || null;
          setPumpSnapshot(pumpSnapshotForWidget);
        } else {
          pumpSnapshotForWidget = await getPumpSnapshot().catch(() => null);
          setPumpSnapshot(pumpSnapshotForWidget);
        }
      } catch (e) { setPumpSnapshot(null); }
      // Logged carb/exercise entries for the unified timeline markers.
      // Failure-isolated: no entries simply means no meal/exercise
      // markers; nothing is ever invented to fill the gap.
      try {
        const targetId = viewingId || user?.linkedOwnerId;
        const evRes = await eventsAPI.getRecent(24, targetId).catch(() => null);
        const rawList = Array.isArray(evRes) ? evRes : (evRes?.events || evRes?.data || []);
        const norm = (Array.isArray(rawList) ? rawList : []).map((e) => {
          const ms = new Date(e.timestamp || e.createdAt || e.date).getTime();
          const value = Number(e.value);
          if (!Number.isFinite(ms) || !Number.isFinite(value)) return null;
          if (e.type !== 'carbs' && e.type !== 'exercise') return null;
          return { ms, kind: e.type, value, note: e.note || '' };
        }).filter(Boolean);
        setLogEvents(norm);
      } catch (e) { setLogEvents([]); }
      try {
        if (isMember) {
          // Members get the full alert list for the guardian claim banner
          const alerts = await alertsAPI.getAlerts('active').catch(() => []);
          const list = Array.isArray(alerts) ? alerts : [];
          setActiveAlerts(list);
          setActiveAlertCount(list.filter(a => a.status === 'active').length);
        } else {
          const alertData = await alertsAPI.getActiveAlerts().catch(() => ({ activeCount: 0 }));
          setActiveAlertCount(alertData.activeCount || 0);
        }
      } catch (e) {}

      // Silent HealthKit auto-sync (warriors, iOS only)
      if (Platform.OS === 'ios' && !isMember && user?.settings?.healthKitSync) {
        try {
          const since = new Date(Date.now() - 30 * 60 * 1000); // last 30 min
          const samples = await HealthKit.getNewSamplesFromHealthKit(since);
          for (const s of samples) {
            await glucoseAPI.addReading(s.value, 'stable', `Apple Health (${s.source})`, '').catch(() => {});
          }
        } catch (e) { /* silent */ }
      }

      // Pick up any glucose readings logged via Siri (iOS) or Google Assistant (Android)
      if (!isMember) {
        try {
          const voiceReadings = await getPendingSiriReadings();
          for (const r of voiceReadings) {
            if (r.value > 0) {
              const src = r.source || (Platform.OS === 'ios' ? 'Siri' : 'Google Assistant');
              await glucoseAPI.addReading(r.value, 'stable', src, '').catch(() => {});
            }
          }
        } catch (e) { /* silent */ }
      }

      // Push latest data to widgets + voice assistant shared storage (both platforms)
      if (freshGlucose?.value) {
        try {
          pushToWidget({
            value: freshGlucose.value,
            trend: freshGlucose.trend || 'stable',
            timestamp: freshGlucose.timestamp ? new Date(freshGlucose.timestamp).getTime() / 1000 : NaN,
            avg: freshStats?.average ?? 0,
            source: freshGlucose.source || '',
            viewingName: isMember ? (warriorName || '') : '',
          });
          const since = Date.now() - 3 * 3600000;
          const recent = (freshReadings || chartReadings || [])
            .map((r) => ({ t: Math.round(new Date(r.timestamp).getTime() / 1000), v: r.value }))
            .filter((r) => Number.isFinite(r.t) && r.v > 0 && r.t * 1000 >= since)
            .sort((a, b) => a.t - b.t)
            .slice(-60);
          pushWidgetDetail({ readings: recent, pump: pumpSnapshotForWidget });
        } catch (e) { /* widget push non-critical */ }

        // Update Live Activity if active
        if (user?.settings?.liveActivity) {
          try {
            updateLiveActivity({
              activityId: '',
              glucose: freshGlucose.value,
              trend: freshGlucose.trend || 'stable',
              avg: freshStats?.average ?? 0,
            });
          } catch (e) { /* silent */ }
        }
      }
      // B4: classify the refresh outcome for the honesty banner below.
      // Display-layer only — what loadData fetches and the 2-minute poll
      // cadence are unchanged.
      if (primaryOk) {
        hasLoadedRef.current = true;
        setRefreshState('ok');
      } else {
        const reachable = await pingServer().catch(() => false);
        if (!reachable) setRefreshState('unreachable');
        else if (hasLoadedRef.current) setRefreshState('stale');
        else setRefreshState('ok');
      }
    } catch (err) {
      // B4: an unexpected throw is a failed refresh too — classify it the
      // same way instead of silently showing stale data.
      try {
        const reachable = await pingServer().catch(() => false);
        if (!reachable) setRefreshState('unreachable');
        else if (hasLoadedRef.current) setRefreshState('stale');
      } catch (e) {}
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // `user` is included so settings changes (HealthKit sync, Live Activity,
    // thresholds) are picked up — previously only user?.linkedOwnerId was tracked,
    // leaving a stale `user` closure inside this callback.
  }, [isMember, isViewingOther, viewAsParam, viewingId, user, checkAuth]);

  useFocusEffect(
    useCallback(() => { loadData(); }, [loadData])
  );

  // Show popup if this user was removed from a Care Circle
  useEffect(() => {
    if (circleRemoved) {
      Alert.alert(
        'Removed from Care Circle',
        'You are no longer a member of a Care Circle. You will no longer see their glucose data or receive alerts.\n\nIf this was a mistake, ask the warrior to send you a new invite.',
        [{ text: 'OK', onPress: () => clearCircleRemoved() }]
      );
    }
  }, [circleRemoved]);

  // Auto-refresh + foreground refresh. usePolling never recreates its interval
  // when loadData changes identity, and always calls the latest loadData —
  // this replaces the old effect that tore down the interval on every
  // loadData change (interval thrashing).
  usePolling(loadData, AUTO_REFRESH_MS);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadData(); };

  // ── Guardian: one-tap alert claim ──
  const handleClaimAlert = async (alert) => {
    if (ackBusy) return;
    setAckBusy(true);
    haptic.medium();
    try {
      const res = await alertsAPI.acknowledge(alert._id, "I've got this — checking in now");
      haptic.success();
      if (res?.newAchievements?.length > 0) {
        const a = res.newAchievements[0];
        Alert.alert(`${a.emoji} ${a.title}`, a.description);
      }
      await loadData();
    } catch (e) {
      Alert.alert('Error', 'Could not acknowledge the alert. Please try again.');
    } finally {
      setAckBusy(false);
    }
  };

  // ── Clear the banner alert: resolve it and take it off Today at once ──
  // Same confirm and endpoint as AlertsScreen's "Resolve & Close Loop"
  // (POST /alerts/:id/resolve); until now that was the only place a
  // bannered alert could be cleared from, so an acknowledged alert sat on
  // Today until it expired or the condition recovered on its own.
  const handleClearAlert = (alert) => {
    if (clearBusy) return;
    haptic.warning();
    Alert.alert(
      'Clear Alert',
      'Mark this alert as resolved? This confirms the situation has been handled.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          onPress: async () => {
            setClearBusy(true);
            try {
              await alertsAPI.resolve(alert._id);
              haptic.success();
              setActiveAlerts(prev => removeResolvedAlert(prev, alert._id));
              if (alert.status === 'active') {
                setActiveAlertCount(c => Math.max(0, c - 1));
              }
            } catch (e) {
              Alert.alert('Error', 'Could not resolve the alert. Please try again.');
            } finally {
              setClearBusy(false);
            }
          },
        },
      ]
    );
  };

  // ── Quick-log treatment events ──
  const LOG_META = {
    carbs: { emoji: '🍞', icon: 'restaurant-outline', label: 'Carbs', unit: 'grams', color: '#E8A33A' },
    insulin: { emoji: '💉', icon: 'medkit-outline', label: 'Insulin', unit: 'units', color: '#7FB2E5' },
    exercise: { emoji: '🏃', icon: 'walk-outline', label: 'Exercise', unit: 'minutes', color: '#9AA3AD' },
  };

  const submitLog = async () => {
    const num = parseFloat(logValue);
    if (!logType || isNaN(num) || num <= 0) {
      Alert.alert('Invalid value', `Enter a number of ${LOG_META[logType]?.unit || 'units'}.`);
      return;
    }
    setLogSaving(true);
    try {
      await eventsAPI.log(logType, num);
      haptic.success();
      setLogType(null);
      setLogValue('');
    } catch (e) {
      Alert.alert('Error', 'Could not save. Please try again.');
    } finally {
      setLogSaving(false);
    }
  };

  // ── Toggle Live Activity from home screen ──
  const handleToggleLiveActivity = async () => {
    haptic.selection();
    const newVal = !liveActivityOn;
    setLiveActivityOn(newVal);
    try {
      if (newVal) {
        const id = await startLiveActivity({
          warriorName: user?.name || 'Warrior',
          glucose: latestGlucose?.value || 0,
          trend: latestGlucose?.trend || 'stable',
          avg: stats?.average || 0,
        });
        setLiveActivityId(id);
      } else {
        await endLiveActivity();
        setLiveActivityId(null);
      }
      await usersAPI.updateSettings({ liveActivity: newVal }).catch(() => {});
    } catch (e) {
      setLiveActivityOn(!newVal);
    }
  };

  const shareGlucoseSnapshot = async () => {
    if (!latestGlucose) return;
    haptic.medium();
    const status = getGlucoseStatus(latestGlucose.value);
    const trend = getTrendArrow(latestGlucose.trend);
    const time = new Date(latestGlucose.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const name = isMember ? (warriorName || 'Warrior') : (user?.name || 'My');
    const msg = `∞ LinkLoop · ${name}'s glucose\n${formatGlucose(latestGlucose.value, glucoseUnit)} ${trend} · ${status}\n🕐 ${time}${minsOld != null ? ' (' + minsOld + 'm ago)' : ''}`;
    try {
      await Share.share({ message: msg });
    } catch (e) {}
  };

  const getGlucoseColor = (value) => {
    if (!value) return accent;
    if (value < lowThreshold) return BRAND.GLUCOSE.low;
    if (value > highThreshold) return BRAND.GLUCOSE.high;
    return BRAND.GLUCOSE.inRange;
  };

  const getGlucoseStatus = (value) => {
    if (!value) return '';
    if (value < lowThreshold) return 'LOW';
    if (value > highThreshold) return 'HIGH';
    return 'IN RANGE';
  };

  const getTrendArrow = (trend) => {
    const ctx = BRAND.TREND_CONTEXT[trend] || BRAND.TREND_CONTEXT.stable;
    return ctx.icon;
  };

  // Returns { label, color } for the trend context badge
  const getTrendContext = (trend) => BRAND.TREND_CONTEXT[trend] || BRAND.TREND_CONTEXT.stable;

  const minsOld = latestGlucose?.timestamp
    ? Math.floor((Date.now() - new Date(latestGlucose.timestamp).getTime()) / 60000)
    : null;

  // Shared staleness language (config/staleness.js, B5): Live < 6 min,
  // Delayed 6-15, Stale > 15, No Data > 45 or no reading. Colors unchanged.
  const getDataHealth = () => {
    const status = statusForAge(minsOld == null ? null : minsOld * 60000);
    const color = status.key === 'live'
      ? '#9AA3AD'
      : status.key === 'delayed'
        ? '#5EA8E8'
        : '#CC2222';
    return { label: status.label, color };
  };

  const dataHealth = getDataHealth();

  // ── Predictive trend: linear projection from the last few readings ──
  // If glucose is on track to cross a threshold within ~20 min, warn early.
  const getPrediction = () => {
    if (!latestGlucose?.value || recentReadings.length < 3) return null;
    const pts = recentReadings.slice(0, 4).map(r => ({
      t: new Date(r.timestamp).getTime(),
      v: r.value,
    }));
    const newest = pts[0];
    const oldest = pts[pts.length - 1];
    const dtMin = (newest.t - oldest.t) / 60000;
    if (dtMin < 5 || dtMin > 45) return null; // not enough spread / too sparse
    const slope = (newest.v - oldest.v) / dtMin; // mg/dL per minute
    if (Math.abs(slope) < 0.5) return null; // effectively flat
    const HORIZON = 20;
    const projected = newest.v + slope * HORIZON;
    if (slope < 0 && projected < lowThreshold && newest.v >= lowThreshold) {
      const minsTo = Math.min(HORIZON, Math.max(1, Math.round((newest.v - lowThreshold) / -slope)));
      return { type: 'low', minsTo };
    }
    if (slope > 0 && projected > highThreshold && newest.v <= highThreshold) {
      const minsTo = Math.min(HORIZON, Math.max(1, Math.round((highThreshold - newest.v) / slope)));
      return { type: 'high', minsTo };
    }
    return null;
  };
  const prediction = getPrediction();
  const commandNeedsAttention = !!latestGlucose && (
    latestGlucose.value < lowThreshold ||
    latestGlucose.value > highThreshold ||
    !!prediction
  );
  const commandStatusColor = !latestGlucose ? 'rgba(255,255,255,0.35)' : commandNeedsAttention ? BRAND.GLUCOSE.low : BRAND.GLUCOSE.inRange;
  const currentTrendLabel = latestGlucose ? getTrendContext(latestGlucose.trend).label.toLowerCase() : '';
  const askQuickLabel = currentTrendLabel.includes('fall') ? 'Explain drop' : currentTrendLabel.includes('ris') ? 'Explain rise' : 'Ask Loop';
  const askQuickPrompt = currentTrendLabel.includes('fall')
    ? 'Why is my glucose falling right now? Use my recent readings.'
    : currentTrendLabel.includes('ris')
      ? 'Why is my glucose rising right now? Use my recent readings.'
      : 'What stands out in my recent glucose readings?';
  const hourNow = new Date().getHours();
  const greeting = hourNow < 12 ? 'Good morning' : hourNow < 18 ? 'Good afternoon' : 'Good evening';
  const activeCircle = circles.find(c => c.ownerId?.toString() === (viewingId || user?.linkedOwnerId)?.toString()) || circles[0];
  const openWarriorChat = (draft = '') => {
    if (!activeCircle?.circleId) {
      navigation.navigate('Messages');
      return;
    }
    navigation.navigate('Chat', {
      circleId: activeCircle.circleId,
      memberName: warriorName || activeCircle.warriorName || 'Your warrior',
      memberEmoji: activeCircle.warriorEmoji || '💙',
      relationship: 'T1D Warrior',
      initialMessage: draft,
    });
  };

  // One haptic warning when a predictive alert first appears
  useEffect(() => {
    if (prediction?.type) haptic.warning?.();
  }, [prediction?.type]);

  const heroActionText = latestGlucose
    ? 'Tap the card to view glucose details · Long press to share'
    : 'No readings yet. Pull down or tap refresh to retry';
  const heroPrimaryLabel = latestGlucose
    ? 'View glucose details'
    : 'Refresh readings';
  const heroPrimaryEnabled = true;
  const openCGM = () => {
    navigation.navigate('CGMDetail');
  };
  const heroPrimaryAction = () => {
    haptic.medium();
    if (latestGlucose) {
      openCGM();
    } else {
      onRefresh();
    }
  };
  // ── Glucose card glow ──
  const glowColor = latestGlucose ? getGlucoseColor(latestGlucose.value) : accent;
  const isOutOfRange = latestGlucose && (latestGlucose.value < lowThreshold || latestGlucose.value > highThreshold);

  // The delivery strip joins the graph only when the pump snapshot
  // carries segment-level data overlapping the shared 24h window
  // (the PumpScreen gate; the strip itself also renders nothing
  // without segments, so the graph never shows an invented timeline).
  const graphTs = chartReadings.map((r) => new Date(r.timestamp).getTime()).filter(Number.isFinite);
  const graphEffWindow = graphTs.length > 1
    ? { start: new Date(Math.min(...graphTs)).toISOString(), end: new Date(Math.max(...graphTs)).toISOString() }
    : graphWindow;
  const graphSpanHrs = graphTs.length > 1 ? Math.max(1, Math.round((Math.max(...graphTs) - Math.min(...graphTs)) / 3600000)) : 24;
  const rangeWindow = (() => {
    const endMs = new Date(graphEffWindow.end).getTime();
    const startMs = Math.max(new Date(graphEffWindow.start).getTime(), endMs - rangeHrs * 3600000);
    return { start: new Date(startMs).toISOString(), end: graphEffWindow.end };
  })();
  const rangeReadings = chartReadings.filter((r) => { const t = new Date(r.timestamp).getTime(); return t >= new Date(rangeWindow.start).getTime() && t <= new Date(rangeWindow.end).getTime(); });
  const totalInsulin = (() => {
    if (!pumpSnapshot) return null;
    const w0 = new Date(graphEffWindow.start).getTime(); const w1 = new Date(graphEffWindow.end).getTime();
    let basal = 0;
    for (const s of pumpSnapshot.basalSegments || []) { const a = Math.max(new Date(s.start).getTime(), w0); const b = Math.min(new Date(s.end).getTime(), w1); if (b > a) basal += s.rate * ((b - a) / 3600000); }
    let bolus = 0;
    for (const ev of pumpSnapshot.bolusEvents || []) { const t = new Date(ev.timestamp).getTime(); if (t >= w0 && t <= w1) bolus += ev.units; }
    return { basal, bolus, total: basal + bolus };
  })();
  const recentEvents = (() => {
    const items = [];
    for (const b of (pumpSnapshot?.bolusEvents || [])) { const ms = new Date(b.timestamp).getTime(); if (Number.isFinite(ms)) items.push({ id: `b${ms}-${b.units}`, kind: 'bolus', ms, value: b.units, extended: b.type === 'extended' }); }
    for (const e of logEvents) items.push({ id: `${e.kind}${e.ms}`, kind: e.kind, ms: e.ms, value: e.value, note: e.note });
    const w0 = new Date(graphEffWindow.start).getTime();
    return items.filter((i) => i.ms >= w0).sort((a, b) => b.ms - a.ms).slice(0, 6);
  })();
  const delta15 = (() => {
    if (!latestGlucose || !chartReadings.length) return null;
    const latestTs = new Date(latestGlucose.timestamp).getTime();
    let best = null; let bd = Infinity;
    for (const r of chartReadings) {
      const t = new Date(r.timestamp).getTime();
      if (t <= latestTs) { const d = Math.abs(t - (latestTs - 15 * 60000)); if (d < bd) { bd = d; best = r; } }
    }
    return best && bd <= 12 * 60000 ? Math.round(latestGlucose.value - best.value) : null;
  })();
  const delta15Disp = delta15 == null ? null : (glucoseUnit === 'mgdl' ? delta15 : Math.round((delta15 / 18.016) * 10) / 10);
  const todayAvgInfo = (() => {
    if (!chartReadings.length) return { avg: null, isToday: false };
    const ref = latestGlucose ? new Date(latestGlucose.timestamp) : new Date();
    const todays = chartReadings.filter((r) => { const d = new Date(r.timestamp); return d.getDate() === ref.getDate() && d.getMonth() === ref.getMonth() && d.getFullYear() === ref.getFullYear(); });
    const srcArr = todays.length ? todays : chartReadings;
    return { avg: Math.round(srcArr.reduce((a, r) => a + r.value, 0) / srcArr.length), isToday: !!todays.length };
  })();
  const stripHasSegments = !!(pumpSnapshot && Array.isArray(pumpSnapshot.basalSegments) && pumpSnapshot.basalSegments.some((s) => {
    const st = new Date(s.start).getTime();
    const en = new Date(s.end).getTime();
    return en > new Date(graphWindow.start).getTime() && st < new Date(graphWindow.end).getTime();
  }));

  // ── Today (ivory/night design language) ──
  const h = heroPalette(p);
  const glucoseAge = latestGlucose ? ageInfo(latestGlucose.timestamp, Date.now(), GLUCOSE_DIM_AFTER_MS) : null;
  const glucoseZone = latestGlucose ? zoneFor(latestGlucose.value, lowThreshold, highThreshold) : null;
  const unitLabel = UNIT_LABELS[glucoseUnit];
  const avgAnchor = latestGlucose ? new Date(latestGlucose.timestamp).getTime() : Date.now();
  const avgStats = [3, 12, 24].map((hours) => ({ hours, data: windowMean(chartReadings, avgAnchor, hours) }));
  const lastBolusMs = (pumpSnapshot?.bolusEvents || []).reduce((m, b) => { const t = new Date(b?.timestamp).getTime(); return Number.isFinite(t) && t > m ? t : m; }, -Infinity);
  const pumpUploadMs = pumpSnapshot?.lastUploadAt ? new Date(pumpSnapshot.lastUploadAt).getTime() : null;
  // Never banner an alert the newest reading has already cleared: an
  // old low alert above a 293 reading teaches the family to ignore the
  // banner. The server retires these alerts too; this is the same rule
  // (config/alertDisplay.js) applied on the glass.
  const topAlert = activeAlerts.find(a => alertStillCurrent(a, latestGlucose, lowThreshold, highThreshold, Date.now())) || null;
  const topAcked = topAlert && topAlert.acknowledgments?.length > 0 ? topAlert.acknowledgments : null;
  const showWarriorAlertCount = !isMember && activeAlertCount > 0;
  const dateLine = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const careRows = [
    { key: 'care', icon: 'people-outline', title: 'Care Hub', sub: 'Alerts, check-ins and messages', onPress: () => { haptic.light(); navigation.navigate('Circle'); } },
    ...(isMember ? [{ key: 'messages', icon: 'chatbubbles-outline', title: 'Messages', sub: 'Reach your circle', onPress: () => { haptic.light(); navigation.navigate('Messages'); } }] : []),
    { key: 'mood', icon: 'journal-outline', title: 'Mood & notes', sub: 'Log a feeling or a note', onPress: () => { haptic.light(); navigation.navigate('Mood'); } },
  ];

  return (
    <View style={[styles.container, { backgroundColor: p.bg }]}>
      {isFocused && <StatusBar style={p.statusBar} />}
      <ScrollView
        style={{ flex: 1, paddingTop: insets.top + 4 }}
        contentContainerStyle={{ paddingBottom: 28 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={p.ink} colors={[p.ink]} />}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.date, { color: p.inkFaint }]}>{dateLine.toUpperCase()}</Text>
            <Text style={[styles.title, { color: p.ink }]} numberOfLines={1}>
              {isMember ? (warriorName ? `${greeting}, ${warriorName}` : 'Care at a glance') : `${greeting}, ${user?.name?.split(' ')[0] || 'there'}`}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.profile, { backgroundColor: p.surface, borderColor: p.line }]}
            accessibilityRole="button"
            accessibilityLabel="Open profile and settings"
            onPress={() => navigation.navigate('Profile')}
          >
            <Ionicons name="person-outline" size={22} color={p.ink} />
          </TouchableOpacity>
        </View>

        {refreshState !== 'ok' && (
          <TouchableOpacity
            onPress={onRefresh}
            activeOpacity={0.8}
            style={[styles.banner, { backgroundColor: p.highBg }]}
            accessibilityRole="button"
            accessibilityLabel={refreshState === 'unreachable' ? "Can't reach the server. Showing last known data. Tap to retry" : "Couldn't refresh. Showing last known data. Tap to retry"}
          >
            <Text style={[styles.bannerText, { color: p.high }]}>
              {refreshState === 'unreachable' ? "Can't reach the server. Showing last known data." : "Couldn't refresh. Showing last known data."}
            </Text>
          </TouchableOpacity>
        )}

        <View style={styles.stack}>
          {/* An active alert is the only thing allowed above glucose and pump. */}
          {topAlert ? (
            <AlertBanner
              p={p}
              title={topAlert.title}
              message={topAlert.message}
              severity={topAlert.severity}
              ackedBy={topAcked ? topAcked[topAcked.length - 1].userName : null}
              ackedMore={topAcked && topAcked.length > 1 ? topAcked.length - 1 : 0}
              canClaim={isMember}
              claimBusy={ackBusy}
              onClaim={() => handleClaimAlert(topAlert)}
              onClear={() => handleClearAlert(topAlert)}
              clearBusy={clearBusy}
              onOpen={() => navigation.navigate('Alerts')}
            />
          ) : showWarriorAlertCount ? (
            <AlertBanner
              p={p}
              title={activeAlertCount === 1 ? '1 active alert' : `${activeAlertCount} active alerts`}
              severity="warning"
              onOpen={() => navigation.navigate('Alerts')}
            />
          ) : null}

          {/* Glucose, graph and pump together in one dark instrument panel;
              glucose and pump each carry their own timestamp. */}
          <Float
            p={h}
            radius={34}
            depth={1.25}
            glow={glucoseZone && !glucoseAge?.dim ? zoneColor(h, glucoseZone) : undefined}
            colors={['#2B2820', '#17160F']}
            style={{ zIndex: 1 }}
            innerStyle={{ paddingBottom: 44 }}
          >
            <GlucoseBlock
              p={h}
              value={latestGlucose ? latestGlucose.value : null}
              display={latestGlucose ? displayGlucose(latestGlucose.value, glucoseUnit) : ''}
              unitLabel={unitLabel}
              zone={glucoseZone}
              arrow={latestGlucose ? getTrendArrow(latestGlucose.trend) : ''}
              trendLabel={latestGlucose ? getTrendContext(latestGlucose.trend).label : ''}
              deltaText={delta15Disp != null ? `${delta15Disp > 0 ? '+' : ''}${delta15Disp} in 15 min` : ''}
              ageText={glucoseAge ? (glucoseAge.dim ? `Last reading ${glucoseAge.text}` : glucoseAge.text) : ''}
              dim={!!glucoseAge?.dim}
              ageStale={!!glucoseAge?.dim}
              extraLine={bolusLine({
                lastBolusMs,
                nowMs: Date.now(),
                stale: !!glucoseAge?.dim,
                uploadStale: pumpUploadMs == null || Date.now() - pumpUploadMs > PUMP_DIM_AFTER_MS,
              })}
              loading={loading}
              emptyText={isMember ? 'No readings yet' : 'Tap to sync glucose'}
              a11y={latestGlucose
                ? `Glucose ${formatGlucose(latestGlucose.value, glucoseUnit)}, ${(glucoseZone || '').replace('inRange', 'in range')}${minsOld != null ? `, ${minsOld} minutes ago` : ''}`
                : isMember ? 'No readings yet' : 'Tap to sync glucose data'}
              onPress={() => { haptic.light(); latestGlucose ? openCGM() : onRefresh(); }}
              onLongPress={shareGlucoseSnapshot}
            />
            {chartReadings.length > 1 && (
              <View style={styles.heroGraph}>
                <TodayGraph
                  p={h}
                  readings={rangeReadings}
                  boluses={pumpSnapshot?.bolusEvents || []}
                  basalSegments={pumpSnapshot?.basalSegments || []}
                  logEvents={logEvents}
                  windowStart={rangeWindow.start}
                  windowEnd={rangeWindow.end}
                  width={GRAPH_W}
                  low={lowThreshold}
                  high={highThreshold}
                  unit={glucoseUnit}
                  rangeHrs={rangeHrs}
                  onRangeChange={setRangeHrs}
                  dimmed={!!glucoseAge?.dim}
                />
              </View>
            )}
          </Float>

          {/* The pump card floats over the hero's lower edge. */}
          <Float
            p={h}
            radius={28}
            depth={1}
            colors={['#37332A', '#1F1D16']}
            style={{ zIndex: 2, marginTop: -58, marginHorizontal: 6 }}
            innerStyle={styles.pumpWrap}
          >
            <PumpStatusCard navigation={navigation} p={h} embedded />
          </Float>

          {isMember && warriorSensorStatus?.reason && (
            <Text style={[styles.note, { color: p.inkSoft }]}>{warriorSensorStatus.reason} · readings paused</Text>
          )}

          {isMember && circles.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {circles.map((c) => {
                const active = c.ownerId?.toString() === (viewingId || '').toString();
                return (
                  <TouchableOpacity
                    key={c.ownerId?.toString()}
                    style={[styles.chip, { borderColor: active ? p.ink : p.line, backgroundColor: active ? p.ink : p.surface }]}
                    activeOpacity={0.8}
                    onPress={async () => {
                      if (active) return;
                      haptic.light();
                      try { await switchTo(c.ownerId); } catch (e) {}
                    }}
                  >
                    <Text style={[styles.chipText, { color: active ? p.inkOnInk : p.ink }]} numberOfLines={1}>{c.warriorName}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          <AveragesCard p={p} stats={avgStats} low={lowThreshold} high={highThreshold} fmt={(v) => displayGlucose(v, glucoseUnit)} unitLabel={unitLabel} />

          {!isMember && (
            <LogRow
              p={p}
              items={Object.entries(LOG_META).map(([type, meta]) => ({
                key: type,
                label: meta.label,
                icon: meta.icon,
                onPress: () => { haptic.light(); setLogValue(''); setLogType(type); },
              }))}
            />
          )}

          <RowList p={p} rows={careRows} />

          <TouchableOpacity style={styles.summaryLink} accessibilityRole="button" onPress={() => setShowTodayDetails(true)}>
            <Text style={[styles.summaryText, { color: p.ink }]}>Summary & recent events</Text>
          </TouchableOpacity>

          <Text style={[styles.footer, { color: p.inkFaint }]}>{COMPLIANCE_BANNER}</Text>
        </View>

        {/* ─── Summary & recent events ─── */}
        <Modal visible={showTodayDetails} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowTodayDetails(false)}>
          <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 28, gap: 16 }}>
            <View style={styles.sheetHead}>
              <Text style={[styles.sheetTitle, { color: p.ink }]}>Summary</Text>
              <TouchableOpacity accessibilityRole="button" onPress={() => setShowTodayDetails(false)} hitSlop={10}>
                <Text style={[styles.summaryText, { color: p.ink }]}>Done</Text>
              </TouchableOpacity>
            </View>
            {totalInsulin && (
              <Surface p={p} style={{ padding: 20 }}>
                <Text style={[styles.sheetLabel, { color: p.inkSoft }]}>Insulin · last {graphSpanHrs} hours</Text>
                <Text style={[styles.sheetBig, { color: p.ink }]}>{fmtUnits(totalInsulin.total)}<Text style={[styles.sheetUnit, { color: p.inkSoft }]}> u</Text></Text>
                <View style={styles.insulinBar}>
                  <View style={{ flex: Math.max(totalInsulin.basal, 0.01), backgroundColor: p.basal, borderRadius: 5 }} />
                  <View style={{ flex: Math.max(totalInsulin.bolus, 0.01), backgroundColor: p.insulin, borderRadius: 5 }} />
                </View>
                <Text style={[styles.sheetLabel, { color: p.inkSoft, marginTop: 10 }]}>Basal {fmtUnits(totalInsulin.basal)} u · Bolus {fmtUnits(totalInsulin.bolus)} u</Text>
              </Surface>
            )}
            <Surface p={p} style={{ overflow: 'hidden' }}>
              <Text style={[styles.sheetLabel, { color: p.inkSoft, padding: 18, paddingBottom: 6 }]}>Recent events</Text>
              {recentEvents.length === 0 && <Text style={[styles.rowSubText, { color: p.inkSoft, padding: 18, paddingTop: 6 }]}>No boluses or logged entries in this window.</Text>}
              {recentEvents.map((e, i) => (
                <View key={e.id} style={[styles.eventRow, { borderTopColor: p.line }, i >= 0 && { borderTopWidth: StyleSheet.hairlineWidth }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.eventKind, { color: p.ink }]}>{e.kind === 'bolus' ? (e.extended ? 'Extended bolus' : 'Bolus') : e.kind === 'carbs' ? 'Meal' : 'Exercise'}</Text>
                    <Text style={[styles.rowSubText, { color: p.inkSoft }]}>{new Date(e.ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Text>
                  </View>
                  <Text style={[styles.eventValue, { color: p.ink }]}>{e.kind === 'bolus' ? `${fmtUnits(e.value)} u` : e.kind === 'carbs' ? `${Math.round(e.value)} g` : `${Math.round(e.value)} min`}</Text>
                </View>
              ))}
            </Surface>
          </ScrollView>
        </Modal>

        {/* ─── Quick-log modal ─── */}
        <Modal visible={!!logType} transparent animationType="fade" onRequestClose={() => setLogType(null)}>
          <View style={styles.logBackdrop}>
            <View style={[styles.logCard, { backgroundColor: p.surface, borderColor: p.line }]}>
              <Text style={[styles.sheetTitle, { color: p.ink, fontSize: 22 }]}>{logType ? `Log ${LOG_META[logType].label.toLowerCase()}` : ''}</Text>
              <TextInput
                style={[styles.logInput, { color: p.ink, backgroundColor: p.surfaceSunk, borderColor: p.line }]}
                value={logValue}
                onChangeText={setLogValue}
                keyboardType="decimal-pad"
                placeholder={logType ? LOG_META[logType].unit : ''}
                placeholderTextColor={p.inkFaint}
                autoFocus
                maxLength={5}
              />
              <View style={styles.logBtns}>
                <TouchableOpacity style={[styles.logBtn2, { backgroundColor: p.surfaceSunk }]} onPress={() => setLogType(null)} disabled={logSaving}>
                  <Text style={[styles.logBtnText, { color: p.ink }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.logBtn2, { backgroundColor: p.ink }]} onPress={submitLog} disabled={logSaving}>
                  <Text style={[styles.logBtnText, { color: p.inkOnInk }]}>{logSaving ? 'Saving…' : 'Save'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 10, paddingBottom: 14, gap: 12 },
  title: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -1 },
  date: { fontSize: 12, fontWeight: '600', letterSpacing: 1.4, marginBottom: 2 },
  profile: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  banner: { marginHorizontal: 20, marginBottom: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14 },
  bannerText: { fontSize: 15, fontWeight: '600' },
  stack: { paddingHorizontal: 20, gap: 16 },
  hero: { borderRadius: 34, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 30, shadowOffset: { width: 0, height: 16 } },
  heroGraph: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 2 },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 22 },
  pumpWrap: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20 },
  note: { fontSize: 14, paddingHorizontal: 4 },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { paddingHorizontal: 16, minHeight: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 15, fontWeight: '600' },
  graphCard: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 14 },
  summaryLink: { alignItems: 'center', paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  summaryText: { fontSize: 16, fontWeight: '600', textDecorationLine: 'underline' },
  footer: { fontSize: 12, lineHeight: 17, textAlign: 'center', paddingHorizontal: 8 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  sheetLabel: { fontSize: 14, fontWeight: '500' },
  sheetBig: { fontSize: 52, fontWeight: '700', letterSpacing: -2, marginTop: 4 },
  sheetUnit: { fontSize: 22, fontWeight: '600', letterSpacing: 0 },
  insulinBar: { flexDirection: 'row', gap: 3, height: 10, marginTop: 12 },
  eventRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, minHeight: 60 },
  eventKind: { fontSize: 17, fontWeight: '600' },
  rowSubText: { fontSize: 14, marginTop: 1 },
  eventValue: { fontSize: 20, fontWeight: '700' },
  logBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  logCard: { borderRadius: 24, padding: 22, borderWidth: StyleSheet.hairlineWidth },
  logInput: { marginTop: 16, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 14, fontSize: 22, fontWeight: '600' },
  logBtns: { flexDirection: 'row', gap: 10, marginTop: 18 },
  logBtn2: { flex: 1, minHeight: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  logBtnText: { fontSize: 17, fontWeight: '700' },
});
