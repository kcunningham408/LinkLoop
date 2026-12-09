import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Dimensions, Modal, Platform, RefreshControl, ScrollView, Share, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import GlucoseChart from '../components/GlucoseChart';
import { AveragesPanel } from '../components/today/TodayParts';
import { BloodDropIcon, BoltIcon, EmptyChartIcon, GlobeIcon, NotepadIcon, PhoneIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { statusForAge } from '../config/staleness';
import { displayGlucose, formatGlucose, glucoseUnitFor, mmolToMgdl, UNIT_LABELS } from '../config/units';
import { gmiFromMean, meanOf, rangeEvents, timeOfDayPattern, variability } from '../config/glucoseInsights';
import { buildCsvWithNotes, buildSummaryText, createNote, formatForDisplay, NOTE_CATEGORIES, readingGaps, sensorSession, sortNotesNewest } from '../config/glucoseRound2';
import { addNote as storeAddNote, clearSensorStart, deleteNote as storeDeleteNote, loadDisplayUnit, loadNotes, loadSensorStart, saveDisplayUnit, saveSensorStart } from '../services/glucoseJournal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useViewing } from '../context/ViewingContext';
import usePolling from '../hooks/usePolling';
import { alertsAPI, dexcomAPI, glucoseAPI, nightscoutAPI, usersAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
import TodayGraph from '../components/today/TodayGraph';
import { GlucoseBlock } from '../components/today/TodayParts';
import { ageInfo, GLUCOSE_DIM_AFTER_MS, heroPalette, zoneFor } from '../config/design';
import { useDesign } from '../context/ThemeContext';
const AUTO_REFRESH_MS = 5 * 60 * 1000;

const { width: SCREEN_W } = Dimensions.get('window');

const TREND_OPTIONS = [
  { value: 'rising_fast', arrow: '↑↑', label: 'Rising Fast' },
  { value: 'rising', arrow: '↑', label: 'Rising' },
  { value: 'stable', arrow: '→', label: 'Stable' },
  { value: 'falling', arrow: '↓', label: 'Falling' },
  { value: 'falling_fast', arrow: '↓↓', label: 'Falling Fast' },
];

export default function CGMScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const { isViewingOther, viewingId } = useViewing();
  const isMember = isViewingOther || user?.role === 'member';
  const accent = getAccent(isMember);

  // Use the warrior's personal thresholds if set, otherwise standard defaults
  const lowThreshold = user?.settings?.lowThreshold ?? 70;
  const highThreshold = user?.settings?.highThreshold ?? 180;
  const accountUnit = glucoseUnitFor(user);
  // Round 2 state: on-device notes log, sensor session start, and a
  // display-unit override for this screen, all persisted locally via
  // services/glucoseJournal (AsyncStorage). The override falls back
  // to the account unit when it has never been set here.
  const [unitOverride, setUnitOverride] = useState(null);
  const glucoseUnit = unitOverride || accountUnit;
  const [journalNotes, setJournalNotes] = useState([]);
  const [sensorStartIso, setSensorStartIso] = useState(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteCategory, setNoteCategory] = useState('note');

  useEffect(() => {
    loadNotes().then(setJournalNotes).catch(() => {});
    loadSensorStart().then(setSensorStartIso).catch(() => {});
    loadDisplayUnit().then(setUnitOverride).catch(() => {});
  }, []);

  const [currentGlucose, setCurrentGlucose] = useState(null);
  const [readings, setReadings] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  // Client-side insights over the loaded 24h of readings: GMI estimate,
  // variability, time-of-day pattern, range events, CSV export.
  const insights = useMemo(() => {
    if (!readings || readings.length < 2) return null;
    const mean = stats?.average ?? meanOf(readings);
    return {
      gmi: gmiFromMean(mean),
      variability: variability(readings),
      pattern: timeOfDayPattern(readings),
      events: rangeEvents(readings, lowThreshold, highThreshold),
    };
  }, [readings, stats, lowThreshold, highThreshold]);

  const handleExportCsv = useCallback(() => {
    if (!readings || !readings.length) return;
    Share.share({ title: 'LinkLoop glucose readings (24h)', message: buildCsvWithNotes(readings, journalNotes) }).catch(() => {});
  }, [readings, journalNotes]);

  // Round 2 derived views: sensor session countdown, reading gaps in
  // the loaded period, and the newest-first notes list.
  const session = useMemo(() => sensorSession(sensorStartIso), [sensorStartIso]);
  const gaps = useMemo(() => readingGaps(readings || []), [readings]);
  const sortedNotes = useMemo(() => sortNotesNewest(journalNotes), [journalNotes]);

  const handleShareSummary = useCallback(() => {
    if (!insights) return;
    const mean = stats?.average ?? meanOf(readings);
    const sensorLine = session ? (session.ended ? 'Sensor: session ended (started ' + new Date(session.startISO).toLocaleDateString() + ')' : 'Sensor: day ' + session.dayOfSession + ' of ' + session.sessionDays + ' · ' + session.daysRemaining + ' days left in the session') : null;
    const gapsLine = gaps && gaps.count ? 'Gaps over 15 min: ' + gaps.count + ' (longest ' + gaps.longestMinutes + ' min)' : 'Gaps over 15 min: none in the loaded readings';
    const text = buildSummaryText({
      periodLabel: 'Last 24 hours',
      readingCount: readings ? readings.length : null,
      meanText: mean != null ? formatForDisplay(mean, glucoseUnit) : null,
      gmi: insights.gmi,
      cv: insights.variability ? insights.variability.cv : null,
      lows: insights.events.lows,
      highs: insights.events.highs,
      longestStreak: insights.events.longestInRangeStreak,
      patternLines: insights.pattern.filter(p => p.average != null).map(p => p.label + ': ' + formatForDisplay(p.average, glucoseUnit) + ' ' + UNIT_LABELS[glucoseUnit]),
      sensorLine: sensorLine,
      gapsLine: gapsLine,
      noteCount: sortedNotes.length,
      unitLabel: UNIT_LABELS[glucoseUnit],
    });
    Share.share({ title: 'LinkLoop summary', message: text }).catch(() => {});
  }, [insights, readings, stats, session, gaps, sortedNotes, glucoseUnit]);

  const handleAddJournalNote = useCallback(() => {
    const note = createNote(noteDraft, noteCategory);
    if (!note) return;
    setNoteDraft('');
    storeAddNote(note).then(setJournalNotes).catch(() => {});
  }, [noteDraft, noteCategory]);

  const handleSetUnit = useCallback((unit) => {
    setUnitOverride(unit);
    saveDisplayUnit(unit).catch(() => {});
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newValue, setNewValue] = useState('');
  const [newTrend, setNewTrend] = useState('stable');
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [shareStatus, setShareStatus] = useState({ connected: false, username: null, lastSync: null, region: 'us' });
  const [shareSyncing, setShareSyncing] = useState(false);
  const [warriorName, setWarriorName] = useState('');
  const [loadError, setLoadError] = useState(null);

  // Nightscout
  const [nsStatus, setNsStatus] = useState({ connected: false, url: null, lastSync: null });
  const [nsSyncing, setNsSyncing] = useState(false);
  const [showNsConnect, setShowNsConnect] = useState(false);
  const [nsUrl, setNsUrl] = useState('');
  const [nsSecret, setNsSecret] = useState('');
  const [nsAllowHttp, setNsAllowHttp] = useState(false);
  const [nsConnecting, setNsConnecting] = useState(false);

  // Sensor break status — suppresses no-data alerts, visible to the circle
  const [sensorStatus, setSensorStatus] = useState(user?.sensorStatus || null);

  // Animated hero glow
  const heroGlow = useSharedValue(0.12);
  useEffect(() => {
    heroGlow.value = withRepeat(withTiming(0.25, { duration: 2400 }), -1, true);
  }, []);
  const heroGlowStyle = useAnimatedStyle(() => ({
    opacity: heroGlow.value,
  }));

  const loadData = useCallback(async () => {
    try {
      // Cross-Circle: use viewingId (from ViewingContext) to determine which warrior to fetch
      const targetId = viewingId || user?.linkedOwnerId;
      if (isMember && targetId) {
        // Loop Member: fetch the linked warrior's data in one call
        const data = await glucoseAPI.getMemberView(targetId, 24);
        setReadings(data.readings || []);
        setCurrentGlucose(data.latest || null);
        setStats(data.stats || null);
        if (data.ownerName) setWarriorName(data.ownerName);
      } else {
        // T1D Warrior: fetch own data
        const [readingsData, statsData, shareStatusData, nsStatusData] = await Promise.allSettled([
          glucoseAPI.getReadings(24),
          glucoseAPI.getStats(24),
          dexcomAPI.getShareStatus(),
          nightscoutAPI.getStatus(),
        ]);
        if (readingsData.status === 'fulfilled') {
          const r = readingsData.value;
          setReadings(r);
          if (r.length > 0) setCurrentGlucose(r[0]);
        }
        if (statsData.status === 'fulfilled') setStats(statsData.value);
        if (shareStatusData.status === 'fulfilled') setShareStatus(shareStatusData.value);
        if (nsStatusData.status === 'fulfilled') setNsStatus(nsStatusData.value);
      }
      setLoadError(null);
    } catch (err) {
      setLoadError('Could not load glucose data. Pull down to refresh.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // `user` included (not just user?.linkedOwnerId) to avoid stale closures
  }, [isMember, viewingId, user]);

  useEffect(() => { loadData(); }, [loadData]);

  // Open add-reading modal when deep-linked from Google Assistant ("Hey Google, log glucose in LinkLoop")
  useEffect(() => {
    if (route?.params?.openAddModal && !isMember) {
      setShowAddModal(true);
    }
  }, [route?.params?.openAddModal]);

  // Auto-refresh every 5 min while screen is open — matches Dexcom G7 update
  // interval. usePolling keeps a single stable interval (no thrashing when
  // loadData identity changes) and refreshes when the app returns to foreground.
  usePolling(loadData, AUTO_REFRESH_MS);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadData(); };

  const handleAddReading = async () => {
    // Input is in the user's preferred unit; storage is always mg/dL
    const raw = parseFloat(newValue);
    const val = glucoseUnit === 'mmol' ? mmolToMgdl(raw) : Math.round(raw);
    if (!val || val < 20 || val > 600) {
      Alert.alert('Invalid', glucoseUnit === 'mmol'
        ? 'Enter a glucose value between 1.1–33.3 mmol/L'
        : 'Enter a glucose value between 20-600 mg/dL');
      return;
    }
    setSaving(true);
    try {
      await glucoseAPI.addReading(val, newTrend, 'manual', newNotes);
      // Auto-trigger alert check for this reading
      alertsAPI.triggerCheck(val).catch(() => {});
      setShowAddModal(false);
      setNewValue('');
      setNewNotes('');
      setNewTrend('stable');
      loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save reading');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncShare = async () => {
    setShareSyncing(true);
    try {
      const result = await dexcomAPI.syncShare();
      Alert.alert('Sync Complete', result.message || `Synced ${result.synced} readings`);
      // Trigger alert check for the latest reading after sync
      if (result.latestValue) alertsAPI.triggerCheck(result.latestValue).catch(() => {});
      loadData();
    } catch (err) {
      Alert.alert('Sync Failed', err.message || 'Could not sync via Dexcom Share');
    } finally {
      setShareSyncing(false);
    }
  };

  const handleDisconnectShare = () => {
    Alert.alert(
      'Disconnect Dexcom Share',
      'This will remove your Dexcom Share credentials. Your existing readings will be kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            try {
              await dexcomAPI.disconnectShare();
              setShareStatus({ connected: false, username: null, lastSync: null, region: 'us' });
              Alert.alert('Disconnected', 'Dexcom Share has been disconnected.');
            } catch (err) {
              Alert.alert('Error', err.message || 'Could not disconnect');
            }
          },
        },
      ]
    );
  };

  // ── Nightscout handlers ────────────────────────────────────────────────────
  const handleNsConnect = async () => {
    if (!nsUrl.trim()) {
      Alert.alert('Required', 'Enter your Nightscout site URL');
      return;
    }
    setNsConnecting(true);
    try {
      const result = await nightscoutAPI.connect(nsUrl.trim(), nsSecret.trim() || null, nsAllowHttp);
      setNsStatus({ connected: true, url: result.url, lastSync: null });
      setShowNsConnect(false);
      setNsUrl('');
      setNsSecret('');
      setNsAllowHttp(false);
      Alert.alert('Connected!', 'Nightscout is connected. Tap Sync Now to pull your latest readings.');
    } catch (err) {
      Alert.alert('Connection Failed', err.message || 'Could not connect to Nightscout');
    } finally {
      setNsConnecting(false);
    }
  };

  const handleNsSync = async () => {
    setNsSyncing(true);
    try {
      const result = await nightscoutAPI.sync();
      Alert.alert('Sync Complete', result.message || `Synced ${result.synced} readings`);
      // Trigger alert check for the latest reading after sync
      if (result.latestValue) alertsAPI.triggerCheck(result.latestValue).catch(() => {});
      loadData();
    } catch (err) {
      Alert.alert('Sync Failed', err.message || 'Could not sync from Nightscout');
    } finally {
      setNsSyncing(false);
    }
  };

  const handleNsDisconnect = () => {
    Alert.alert(
      'Disconnect Nightscout',
      'This will remove your Nightscout URL. Your existing readings will be kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            try {
              await nightscoutAPI.disconnect();
              setNsStatus({ connected: false, url: null, lastSync: null });
              Alert.alert('Disconnected', 'Nightscout has been disconnected.');
            } catch (err) {
              Alert.alert('Error', err.message || 'Could not disconnect');
            }
          },
        },
      ]
    );
  };

  const handleSensorBreak = () => {
    haptic.light();
    if (sensorStatus?.until && new Date(sensorStatus.until) > new Date()) {
      Alert.alert(
        'Sensor Break Active',
        `"${sensorStatus.reason}" until ${new Date(sensorStatus.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. No-data alerts are paused and your circle can see why.`,
        [
          { text: 'Keep', style: 'cancel' },
          {
            text: 'End Break',
            style: 'destructive',
            onPress: async () => {
              try {
                await usersAPI.setSensorStatus(null, 0);
                setSensorStatus(null);
              } catch (err) {
                Alert.alert('Error', err.message || 'Could not clear sensor status');
              }
            },
          },
        ]
      );
      return;
    }
    Alert.alert(
      'Start Sensor Break',
      'Pauses no-data alerts and shows your circle why readings have stopped.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Warmup · 2h', onPress: () => doSetSensorStatus('Sensor warming up', 120) },
        { text: 'Charging · 1h', onPress: () => doSetSensorStatus('Device charging', 60) },
        { text: 'Sensor change · 30m', onPress: () => doSetSensorStatus('Changing sensor', 30) },
      ]
    );
  };

  const doSetSensorStatus = async (reason, minutes) => {
    try {
      const result = await usersAPI.setSensorStatus(reason, minutes);
      setSensorStatus(result.sensorStatus);
      haptic.success();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not set sensor status');
    }
  };

  const getGlucoseColor = (value) => {
    if (!value) return accent;
    if (value < lowThreshold) return T('#CC2222', 'text');
    if (value > highThreshold) return T('#CC2222', 'text');
    return accent;
  };

  const getGlucoseStatus = (value) => {
    if (!value) return '';
    if (value < lowThreshold) return 'LOW';
    if (value > highThreshold) return 'HIGH';
    return 'IN RANGE';
  };

  const getTrendArrow = () => {
    if (!currentGlucose) return '→';
    const t = TREND_OPTIONS.find(o => o.value === currentGlucose.trend);
    return t ? t.arrow : (currentGlucose.trendArrow || '→');
  };

  // Returns minutes since last reading, or null if no reading
  const minutesSinceReading = () => {
    if (!currentGlucose?.timestamp) return null;
    return Math.floor((Date.now() - new Date(currentGlucose.timestamp).getTime()) / 60000);
  };
  const [cgmRange, setCgmRange] = useState(24);
  const minsOld = minutesSinceReading();
  // Shared staleness language (config/staleness.js, B5): Live < 6 min,
  // Delayed 6-15, Stale > 15, No Data > 45 or no reading.
  const staleStatus = statusForAge(minsOld == null ? null : minsOld * 60000);
  const isStale = staleStatus.key === 'stale' || staleStatus.key === 'nodata';

  const glucoseValue = currentGlucose ? currentGlucose.value : '--';
  const glucoseColor = getGlucoseColor(currentGlucose?.value);

  const { p: dp } = useDesign();
  const hp = heroPalette(dp);
  const heroAge = currentGlucose ? ageInfo(currentGlucose.timestamp, Date.now(), GLUCOSE_DIM_AFTER_MS) : null;
  const txtShadow = { textShadowColor: 'rgba(0,0,0,0.9)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 124 + insets.bottom, paddingTop: insets.top + 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={accent} colors={[accent]} />}
    >
      <View style={styles.timelineHeader}>
        <View>
          <Text style={styles.timelineEyebrow}>{isMember ? 'CARE CIRCLE DATA' : 'MY SENSOR DATA'}</Text>
          <Text style={styles.timelineTitle}>Glucose timeline</Text>
        </View>
        <View style={styles.timelineActions}>
          {!isMember && (
            <TouchableOpacity
              style={styles.logReadingBtn}
              onPress={() => { haptic.light(); setShowAddModal(true); }}
              accessibilityRole="button"
              accessibilityLabel="Log a glucose reading manually"
            >
              <Text style={styles.logReadingBtnText}>+ Log</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Mood & Notes is for every role (2026-11-06): warriors log their own
          mood, care circle members log for the warrior they follow. The
          server stores entries on the warrior's timeline either way. */}
      <TouchableOpacity
        style={styles.moodNotesShortcut}
        onPress={() => { haptic.light(); navigation.navigate('Mood'); }}
        accessibilityRole="button"
        accessibilityLabel="Mood and Notes. Log a mood or save a note without adding a glucose reading"
      >
        <View style={styles.moodNotesShortcutIcon}><NotepadIcon size={19} tint={T('#FFFFFF', 'text')} /></View>
        <View style={styles.moodNotesShortcutCopy}>
          <Text style={styles.moodNotesShortcutTitle}>Mood & Notes</Text>
          <Text style={styles.moodNotesShortcutSub}>Add context anytime · CGM stays connected</Text>
        </View>
        <Text style={styles.moodNotesShortcutArrow}>›</Text>
      </TouchableOpacity>

      {/* ─── Banners ─── */}
      <View style={styles.bannersSection}>
        {isMember && (
          <View style={styles.memberPill}>
            <Text style={[styles.memberPillText, txtShadow]} numberOfLines={1}>Watching {warriorName || 'your warrior'}'s loop</Text>
          </View>
        )}
        {isMember && (
          <View style={styles.memberNote}>
            <Text style={styles.memberNoteText}>
              Readings are added by {warriorName || 'your warrior'} and their connected devices. You can add moods and notes anytime with Mood & Notes above.
            </Text>
          </View>
        )}
        {isStale && (
          <View style={styles.staleBanner}>
            <Text style={styles.staleBannerText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>
              ⚠️ Data is {minsOld} min old — {isMember ? 'warrior may be offline' : 'app may be in background'}
            </Text>
          </View>
        )}
      </View>

      {/* ─── Hero: the same dark instrument panel as Today ─── */}
      <View style={styles.cgmHeroWrap}>
        <View style={[styles.cgmHero, { backgroundColor: hp.surface }]}>
          <GlucoseBlock
            p={hp}
            value={currentGlucose ? currentGlucose.value : null}
            display={currentGlucose ? displayGlucose(currentGlucose.value, glucoseUnit) : ''}
            unitLabel={UNIT_LABELS[glucoseUnit]}
            zone={currentGlucose ? zoneFor(currentGlucose.value, lowThreshold, highThreshold) : null}
            arrow={getTrendArrow()}
            trendLabel={currentGlucose ? ((TREND_OPTIONS.find(o => o.value === currentGlucose.trend) || {}).label || 'Stable') : ''}
            deltaText=""
            ageText={heroAge ? (heroAge.dim ? `Last reading ${heroAge.text}` : heroAge.text) : ''}
            dim={!!heroAge?.dim}
            ageStale={!!heroAge?.dim}
            loading={loading}
            emptyText={loadError ? loadError : isMember ? 'No readings from your warrior yet' : 'No readings yet'}
            a11y={currentGlucose ? `Glucose ${formatGlucose(currentGlucose.value, glucoseUnit)}${minsOld != null ? `, ${minsOld} minutes ago` : ''}` : 'No glucose reading'}
            onPress={() => {}}
            onLongPress={() => {}}
          />
          {currentGlucose && (
            <Text style={[styles.cgmSource, { color: hp.inkFaint }]}>
              {currentGlucose.source === 'dexcom' ? 'Dexcom' : currentGlucose.source === 'nightscout' ? 'Nightscout' : 'Manual'} · {new Date(currentGlucose.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </Text>
          )}
          {readings.length > 1 && (
            <View style={styles.cgmGraph}>
              <TodayGraph
                p={hp}
                readings={readings.filter((r) => new Date(r.timestamp).getTime() >= Date.now() - cgmRange * 3600000)}
                windowStart={new Date(Date.now() - cgmRange * 3600000).toISOString()}
                windowEnd={new Date().toISOString()}
                width={SCREEN_W - 80}
                low={lowThreshold}
                high={highThreshold}
                unit={glucoseUnit}
                rangeHrs={cgmRange}
                onRangeChange={setCgmRange}
                dimmed={!!heroAge?.dim}
              />
            </View>
          )}
          <Text style={[styles.cgmCount, { color: hp.inkFaint }]}>{readings.length} readings in the last 24 hours</Text>
        </View>
      </View>

      {/* ─── Stats strip ─── */}
      {stats && stats.count > 0 && (
        <View style={styles.glassSection}>
          <FadeIn delay={stagger(1, 100)}>
            <View style={styles.statsStrip}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: accent }]}>{displayGlucose(stats.average, glucoseUnit)}</Text>
                <Text style={styles.statLabel}>Avg</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: stats.timeInRange >= 70 ? T('#9AA3AD', 'text') : T('#CC2222', 'text') }]}>{stats.timeInRange}%</Text>
                <Text style={styles.statLabel}>In Range</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: stats.min < lowThreshold ? T('#CC2222', 'text') : accent }]}>{displayGlucose(stats.min, glucoseUnit)}</Text>
                <Text style={styles.statLabel}>Low</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: stats.max > highThreshold ? T('#CC2222', 'text') : accent }]}>{displayGlucose(stats.max, glucoseUnit)}</Text>
                <Text style={styles.statLabel}>Peak</Text>
              </View>
            </View>
          </FadeIn>
        </View>
      )}

      {/* ─── Averages ─── */}
      {stats && stats.count > 0 && (
        <View style={styles.glassSection}>
          <FadeIn delay={stagger(1, 100)}>
            <AveragesPanel p={dp} readings={readings} low={lowThreshold} high={highThreshold} unit={glucoseUnit} />
          </FadeIn>
        </View>
      )}

      {/* ─── Insights (client-side, from the loaded 24h) ─── */}
      {insights && (
        <View style={styles.glassSection}>
          <FadeIn delay={stagger(2, 100)}>
            <Text style={[styles.sectionLabel, txtShadow]}>INSIGHTS · LAST 24H</Text>
            <View style={styles.glassCard}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
              <View style={styles.statsStrip}>
                {insights.gmi != null && (
                  <View style={styles.statItem}>
                    <Text style={[styles.statValue, { color: accent }]}>{insights.gmi}%</Text>
                    <Text style={styles.statLabel}>GMI est.</Text>
                  </View>
                )}
                {insights.gmi != null && insights.variability && <View style={styles.statDivider} />}
                {insights.variability && (
                  <View style={styles.statItem}>
                    <Text style={[styles.statValue, { color: insights.variability.cv <= 36 ? T('#9AA3AD', 'text') : T('#CC2222', 'text') }]}>{insights.variability.cv}%</Text>
                    <Text style={styles.statLabel}>Variability</Text>
                  </View>
                )}
                {insights.variability && <View style={styles.statDivider} />}
                <View style={styles.statItem}>
                  <Text style={[styles.statValue, { color: accent }]}>{insights.events.longestInRangeStreak}</Text>
                  <Text style={styles.statLabel}>Best In-Range Run</Text>
                </View>
              </View>
              {insights.pattern.map(p => p.average != null ? (
                <View key={p.key} style={styles.readingRow}>
                  <Text style={[styles.readingValue, { color: accent }]}>{displayGlucose(p.average, glucoseUnit)}</Text>
                  <Text style={styles.readingTime}>{p.label} · {p.count} readings</Text>
                </View>
              ) : null)}
              <Text style={styles.readingTime}>
                {insights.events.lows} low{insights.events.lows === 1 ? '' : 's'} · {insights.events.highs} high{insights.events.highs === 1 ? '' : 's'} in the loaded readings. GMI is an estimate from your average, not a lab A1C.
              </Text>
              <TouchableOpacity style={[styles.syncBtn, { backgroundColor: accent, alignSelf: 'flex-start', marginTop: 10 }]} onPress={handleExportCsv} accessibilityRole="button" accessibilityLabel="Export the last 24 hours of readings as CSV">
                <Text style={styles.syncBtnText}>Export CSV</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.syncBtn, { backgroundColor: accent, alignSelf: 'flex-start', marginTop: 10 }]} onPress={handleShareSummary} accessibilityRole="button" accessibilityLabel="Share a text summary of this period">
                <Text style={styles.syncBtnText}>Share Summary</Text>
              </TouchableOpacity>
              {gaps && (
                <Text style={styles.readingTime}>
                  {gaps.count ? gaps.count + ' gap' + (gaps.count === 1 ? '' : 's') + ' over 15 min in the loaded readings · longest ' + gaps.longestMinutes + ' min. Gaps only describe where data is missing.' : 'No gaps over 15 min in the loaded readings.'}
                </Text>
              )}
              {!isMember && (
                <View style={styles.r2Row}>
                  <Text style={styles.readingTime}>Display units</Text>
                  {['mgdl', 'mmol'].map(u => (
                    <TouchableOpacity key={u} style={[styles.r2Chip, glucoseUnit === u && { backgroundColor: accent }]} onPress={() => handleSetUnit(u)} accessibilityRole="button" accessibilityLabel={'Show values in ' + UNIT_LABELS[u]}>
                      <Text style={styles.syncBtnText}>{UNIT_LABELS[u]}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              {!isMember && (
                <View style={styles.r2Row}>
                  <Text style={styles.readingTime}>
                    {session ? (session.ended ? 'Sensor session ended · started ' + new Date(session.startISO).toLocaleDateString() : 'Sensor day ' + session.dayOfSession + ' of ' + session.sessionDays + ' · ' + session.daysRemaining + ' days left') : 'No sensor start recorded'}
                  </Text>
                  {session ? (
                    <TouchableOpacity style={styles.r2Chip} onPress={() => { clearSensorStart().catch(() => {}); setSensorStartIso(null); }} accessibilityRole="button" accessibilityLabel="Clear the recorded sensor start">
                      <Text style={styles.syncBtnText}>Clear</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity style={[styles.r2Chip, { backgroundColor: accent }]} onPress={() => { const iso = new Date().toISOString(); saveSensorStart(iso).catch(() => {}); setSensorStartIso(iso); }} accessibilityRole="button" accessibilityLabel="Record today as the sensor start">
                      <Text style={styles.syncBtnText}>Sensor started today</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              {!isMember && (
                <View style={{ marginTop: 12 }}>
                  <Text style={styles.readingTime}>Notes on this device (included in the CSV export)</Text>
                  <View style={styles.r2Row}>
                    {NOTE_CATEGORIES.map(c => (
                      <TouchableOpacity key={c.key} style={[styles.r2Chip, noteCategory === c.key && { backgroundColor: accent }]} onPress={() => setNoteCategory(c.key)} accessibilityRole="button" accessibilityLabel={'Note category ' + c.label}>
                        <Text style={styles.syncBtnText}>{c.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput style={[styles.input, { marginTop: 8 }]} placeholder="Add a note (food, activity, mood...)" placeholderTextColor={T("#888", 'text')} value={noteDraft} onChangeText={setNoteDraft} maxLength={280} />
                  <TouchableOpacity style={[styles.syncBtn, { backgroundColor: accent, alignSelf: 'flex-start', marginTop: 8 }]} onPress={handleAddJournalNote} accessibilityRole="button" accessibilityLabel="Save this note on this device">
                    <Text style={styles.syncBtnText}>Add Note</Text>
                  </TouchableOpacity>
                  {sortedNotes.slice(0, 5).map(n => (
                    <View key={n.id} style={styles.readingRow}>
                      <Text style={styles.readingTime}>{new Date(n.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {n.category}</Text>
                      <Text style={[styles.readingValue, { color: accent, flex: 1 }]} numberOfLines={2}>{n.text}</Text>
                      <TouchableOpacity onPress={() => { storeDeleteNote(n.id).then(setJournalNotes).catch(() => {}); }} accessibilityRole="button" accessibilityLabel="Delete this note">
                        <Text style={styles.syncBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </FadeIn>
        </View>
      )}

      {/* ─── Recent Readings ─── */}
      <View style={styles.glassSection}>
        <FadeIn delay={stagger(2, 100)}>
          <Text style={[styles.sectionLabel, txtShadow]}>RECENT</Text>
          <View style={styles.glassCard}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
            {loading ? (
              <View style={{ alignItems: 'center', paddingVertical: 30 }}>
                <Text style={styles.noDataText}>Loading readings</Text>
              </View>
            ) : readings.length > 1 ? (
              readings.slice(1, 7).map((r, i) => (
                <View key={r._id || i} style={[styles.readingRow, i < Math.min(readings.length - 1, 6) - 1 && styles.readingDivider]}>
                  <View style={[styles.readingDot, { backgroundColor: getGlucoseColor(r.value) }]} />
                  <Text style={[styles.readingValue, { color: getGlucoseColor(r.value) }]}>{displayGlucose(r.value, glucoseUnit)}</Text>
                  <Text style={styles.readingTrend}>{(() => { const t = TREND_OPTIONS.find(o => o.value === r.trend); return t ? t.arrow : '→'; })()}</Text>
                  <Text style={styles.readingTime}>
                    {new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </View>
              ))
            ) : (
              <View style={{ alignItems: 'center', paddingVertical: 24, zIndex: 1 }}>
                <View style={{ marginBottom: 8 }}><EmptyChartIcon size={36} tint={accent} /></View>
                <Text style={styles.noDataText}>No additional readings in the last 24h</Text>
              </View>
            )}
          </View>
        </FadeIn>
      </View>

      {/* ─── Warriors: Connected Devices ─── */}
      {!isMember && (
        <View style={styles.glassSection}>
          <FadeIn delay={stagger(3, 100)}>
            <Text style={[styles.sectionLabel, txtShadow]}>CONNECTIONS</Text>
            <GlassCard accent={accent}>

              {/* Sensor break — pause no-data alerts with a reason */}
              <TouchableOpacity style={styles.deviceItem} onPress={handleSensorBreak} activeOpacity={0.7}>
                <View style={styles.deviceIconWrap}><BoltIcon size={24} tint={sensorStatus?.until && new Date(sensorStatus.until) > new Date() ? T('#FFB648', 'text') : accent} /></View>
                <View style={styles.deviceInfo}>
                  <Text style={styles.deviceName}>Sensor Break</Text>
                  <Text style={[styles.deviceStatus, { color: sensorStatus?.until && new Date(sensorStatus.until) > new Date() ? T('#FFB648', 'text') : T('rgba(255,255,255,0.45)', 'text') }]} numberOfLines={1}>
                    {sensorStatus?.until && new Date(sensorStatus.until) > new Date()
                      ? `${sensorStatus.reason} · until ${new Date(sensorStatus.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                      : 'Pause no-data alerts during warmup or charging'}
                  </Text>
                </View>
                <View style={[styles.statusDot, { backgroundColor: sensorStatus?.until && new Date(sensorStatus.until) > new Date() ? T('#FFB648', 'background') : T('#444', 'text') }]} />
              </TouchableOpacity>
              <View style={styles.deviceDivider} />

              {/* Manual Entry: opens the Add Reading modal (warriors).
                  Manual entry works alongside a connected CGM; readings
                  are stored with source "manual". */}
              <TouchableOpacity
                style={styles.deviceItem}
                onPress={() => { haptic.light(); setShowAddModal(true); }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Manual Entry. Log a glucose reading"
              >
                <View style={styles.deviceIconWrap}><PhoneIcon size={24} tint={accent} /></View>
                <View style={styles.deviceInfo}>
                  <Text style={styles.deviceName}>Manual Entry</Text>
                  <Text style={[styles.deviceStatus, { color: accent }]} numberOfLines={1}>
                    Tap to log a reading · works with your CGM
                  </Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>

              {/* Dexcom Share */}
              <View style={styles.deviceDivider} />
              {shareStatus.connected ? (
                <>
                  <View style={styles.deviceItem}>
                    <View style={styles.deviceIconWrap}><BloodDropIcon size={24} tint={T("#9AA3AD", 'text')} /></View>
                    <View style={styles.deviceInfo}>
                      <Text style={styles.deviceName}>Dexcom CGM</Text>
                      <Text style={[styles.deviceStatus, { color: T('#9AA3AD', 'text') }]} numberOfLines={1}>
                        {shareStatus.lastSync
                          ? 'Synced ' + new Date(shareStatus.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : `Connected · ${shareStatus.username}`}
                      </Text>
                    </View>
                    <View style={[styles.statusDot, { backgroundColor: T('#9AA3AD', 'background') }]} />
                  </View>
                  <View style={styles.deviceActions}>
                    <TouchableOpacity style={[styles.syncBtn, { backgroundColor: T('#9AA3AD', 'background') }]} onPress={handleSyncShare} disabled={shareSyncing}>
                      {shareSyncing ? <Text style={styles.syncBtnText}>Syncing</Text> : (
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}><BoltIcon size={12} tint={T("#fff", 'text')} /><Text style={[styles.syncBtnText, { marginLeft: 3 }]}>Sync</Text></View>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.disconnectBtn} onPress={handleDisconnectShare}>
                      <Text style={styles.disconnectBtnText}>Disconnect</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <TouchableOpacity style={styles.connectRow} onPress={() => navigation.navigate('DexcomConnect')}>
                  <View style={styles.deviceIconWrap}><BloodDropIcon size={24} tint={accent} /></View>
                  <View style={styles.deviceInfo}>
                    <Text style={styles.deviceName}>Connect Dexcom</Text>
                    <Text style={styles.deviceSub}>Real-time · Same feed as Follow app</Text>
                  </View>
                  <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>
              )}

              {/* Nightscout */}
              <View style={styles.deviceDivider} />
              {nsStatus.connected ? (
                <>
                  <View style={styles.deviceItem}>
                    <View style={styles.deviceIconWrap}><GlobeIcon size={24} tint={T("#5EA8E8", 'text')} /></View>
                    <View style={styles.deviceInfo}>
                      <Text style={styles.deviceName}>Nightscout</Text>
                      <Text style={[styles.deviceStatus, { color: T('#5EA8E8', 'text') }]} numberOfLines={1}>
                        {nsStatus.lastSync
                          ? 'Synced ' + new Date(nsStatus.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'Connected'}
                      </Text>
                    </View>
                    <View style={[styles.statusDot, { backgroundColor: T('#5EA8E8', 'background') }]} />
                  </View>
                  <View style={styles.deviceActions}>
                    <TouchableOpacity style={[styles.syncBtn, { backgroundColor: T('#5EA8E8', 'background') }]} onPress={handleNsSync} disabled={nsSyncing}>
                      {nsSyncing ? <Text style={styles.syncBtnText}>Syncing</Text> : (
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}><BoltIcon size={12} tint={T("#fff", 'text')} /><Text style={[styles.syncBtnText, { marginLeft: 3 }]}>Sync</Text></View>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.disconnectBtn} onPress={handleNsDisconnect}>
                      <Text style={styles.disconnectBtnText}>Disconnect</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <TouchableOpacity style={styles.connectRow} onPress={() => setShowNsConnect(true)}>
                  <View style={styles.deviceIconWrap}><GlobeIcon size={24} tint={accent} /></View>
                  <View style={styles.deviceInfo}>
                    <Text style={styles.deviceName}>Connect Nightscout</Text>
                    <Text style={styles.deviceSub}>Dexcom, Libre, Medtronic & more</Text>
                  </View>
                  <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>
              )}
            </GlassCard>
          </FadeIn>
        </View>
      )}

      {/* ═══ Add Reading Modal ═══ */}
      <Modal visible={showAddModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Log Glucose Reading</Text>
            <Text style={styles.inputLabel}>Glucose Value ({UNIT_LABELS[glucoseUnit]})</Text>
            <TextInput style={styles.input} placeholder={glucoseUnit === 'mmol' ? 'e.g. 6.7' : 'e.g. 120'} placeholderTextColor={T("#888", 'text')} keyboardType={glucoseUnit === 'mmol' ? 'decimal-pad' : 'numeric'} value={newValue} onChangeText={setNewValue} maxLength={glucoseUnit === 'mmol' ? 4 : 3} />
            <Text style={styles.inputLabel}>Trend</Text>
            <View style={styles.trendRow}>
              {TREND_OPTIONS.map(t => (
                <TouchableOpacity key={t.value} style={[styles.trendButton, newTrend === t.value && [styles.trendButtonActive, { backgroundColor: accent, borderColor: accent }]]} onPress={() => setNewTrend(t.value)}>
                  <Text style={[styles.trendButtonText, newTrend === t.value && styles.trendButtonTextActive]}>{t.arrow}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.inputLabel}>Notes (optional)</Text>
            <TextInput style={[styles.input, { height: 60 }]} placeholder="After lunch, before exercise..." placeholderTextColor={T("#888", 'text')} value={newNotes} onChangeText={setNewNotes} multiline />
            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowAddModal(false)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.saveButton, { overflow: 'hidden' }]} onPress={handleAddReading} disabled={saving}>
                <LinearGradient colors={[accent, accent + 'CC']} style={styles.saveButtonGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                  {saving ? <Text style={styles.saveButtonText}>Saving</Text> : <Text style={styles.saveButtonText}>Save</Text>}
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ═══ Nightscout Connect Modal ═══ */}
      <Modal visible={showNsConnect} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Connect Nightscout</Text>
            <Text style={styles.modalHint}>
              Works with Dexcom, Freestyle Libre, Medtronic, and any CGM connected to your Nightscout site.
            </Text>
            <Text style={styles.inputLabel}>Nightscout URL</Text>
            <TextInput style={styles.input} placeholder="https://mysite.herokuapp.com" placeholderTextColor={T("#888", 'text')} value={nsUrl} onChangeText={setNsUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            <Text style={styles.inputLabel}>API Secret (optional)</Text>
            <TextInput style={styles.input} placeholder="Leave blank if not required" placeholderTextColor={T("#888", 'text')} value={nsSecret} onChangeText={setNsSecret} autoCapitalize="none" autoCorrect={false} secureTextEntry />
            <Text style={styles.modalFine}>Your API secret is stored securely and only used to read glucose data.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 }}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: T('#E0E0E0', 'text') }}>Allow http:// (less secure)</Text>
                <Text style={styles.modalFine}>Only turn this on if your Nightscout site doesn't support https.</Text>
              </View>
              <Switch
                value={nsAllowHttp}
                onValueChange={setNsAllowHttp}
                trackColor={{ false: T('#33383E', 'text'), true: T('#5EA8E8', 'text') }}
                thumbColor={T("#fff", 'background')}
                accessibilityLabel="Allow http for Nightscout"
              />
            </View>
            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => { setShowNsConnect(false); setNsUrl(''); setNsSecret(''); setNsAllowHttp(false); }}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.saveButton, { backgroundColor: T('#5EA8E8', 'background') }]} onPress={handleNsConnect} disabled={nsConnecting}>
                {nsConnecting ? <Text style={styles.saveButtonText}>Connecting</Text> : <Text style={styles.saveButtonText}>Connect</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

/* ─── Styles ─── */
const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },

  cgmHeroWrap: { paddingHorizontal: 20, marginBottom: 14 },
  cgmHero: { borderRadius: 34, paddingBottom: 16, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 30, shadowOffset: { width: 0, height: 16 } },
  cgmGraph: { paddingHorizontal: 20, paddingTop: 12 },
  cgmSource: { fontSize: 13, paddingHorizontal: 22, marginTop: 2 },
  cgmCount: { fontSize: 13, paddingHorizontal: 22, marginTop: 4 },
  timelineHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 4 },
  timelineEyebrow: { color: '#7FB2E5', fontSize: 10, fontWeight: TYPE.bold, letterSpacing: 1.8, marginBottom: 5 },
  timelineTitle: { color: '#fff', fontSize: 28, lineHeight: 34, fontWeight: TYPE.black, letterSpacing: -0.9 },
  timelineLive: { flexDirection: 'row', alignItems: 'center', minHeight: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.045)', borderWidth: StyleSheet.hairlineWidth },
  timelineLiveDot: { width: 7, height: 7, borderRadius: 4, marginRight: 7 },
  timelineLiveText: { color: 'rgba(239,244,255,0.78)', fontSize: 11, fontWeight: TYPE.bold },
  timelineActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logReadingBtn: { minHeight: 34, paddingHorizontal: 12, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)' },
  logReadingBtnText: { color: '#fff', fontSize: 12, fontWeight: TYPE.bold },
  moodNotesShortcut: { marginHorizontal: 20, marginTop: 9, minHeight: 54, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  moodNotesShortcutIcon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  moodNotesShortcutEmoji: { fontSize: 18 },
  moodNotesShortcutCopy: { flex: 1, marginLeft: 10 },
  moodNotesShortcutTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: TYPE.bold },
  moodNotesShortcutSub: { color: 'rgba(255,255,255,0.62)', fontSize: 11, lineHeight: 15, marginTop: 1 },
  moodNotesShortcutArrow: { color: 'rgba(255,255,255,0.42)', fontSize: 24, marginLeft: 8 },
  timelineSection: { paddingHorizontal: 16, marginTop: 8 },
  timelineCard: { borderRadius: 24, paddingHorizontal: 12, paddingTop: 16, paddingBottom: 4, backgroundColor: 'rgba(10,21,48,0.92)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(190,214,235,0.20)', overflow: 'hidden' },
  timelineCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', paddingHorizontal: 4, marginBottom: 3 },
  timelineCardEyebrow: { color: '#7FB2E5', fontSize: 8, lineHeight: 12, fontWeight: TYPE.bold, letterSpacing: 1.5 },
  timelineCardTitle: { color: '#fff', fontSize: 16, lineHeight: 21, fontWeight: TYPE.bold },
  timelineCardMeta: { color: 'rgba(220,230,240,0.42)', fontSize: 10, fontWeight: TYPE.semibold },

  /* Banners */
  bannersSection: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 8, paddingBottom: 4 },
  memberPill: { backgroundColor: 'rgba(255,255,255,0.10)', paddingHorizontal: 14, paddingVertical: 5, borderRadius: 20, marginBottom: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  memberPillText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.7)' },
  memberNote: { alignSelf: 'stretch', marginTop: 2, marginBottom: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' },
  memberNoteText: { fontSize: 12, lineHeight: 17, color: 'rgba(255,255,255,0.62)', textAlign: 'center' },
  staleBanner: { backgroundColor: 'rgba(255,123,147,0.12)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 7, marginBottom: 6, borderWidth: 1, borderColor: 'rgba(255,123,147,0.30)' },
  staleBannerText: { fontSize: TYPE.sm, color: '#CC2222', fontWeight: TYPE.semibold, textAlign: 'center' },

  /* ─── Hero ─── */
  heroSection: { alignItems: 'center', paddingTop: 8, paddingBottom: 2, paddingHorizontal: 20 },
  heroContent: { alignItems: 'center', paddingVertical: 8 },
  heroGlow: { position: 'absolute', top: -10, left: -40, right: -40, bottom: 20, borderRadius: 80 },
  heroRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center' },
  heroValue: { fontSize: 78, fontWeight: TYPE.black, letterSpacing: -4, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 3 }, textShadowRadius: 18 },
  heroTrend: { fontSize: 38, fontWeight: TYPE.bold, marginLeft: 10, textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 },
  heroUnit: { fontSize: 11, color: 'rgba(255,255,255,0.42)', fontWeight: TYPE.semibold, letterSpacing: 4, textTransform: 'uppercase', marginTop: 2 },
  heroHint: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.5)', fontWeight: TYPE.medium, paddingVertical: 44, textAlign: 'center' },
  trendLabel: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)', fontWeight: TYPE.semibold, marginTop: 8, letterSpacing: 1 },

  /* Chips */
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, flexWrap: 'wrap', justifyContent: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(255,255,255,0.06)' },
  chipText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.70)', fontWeight: TYPE.semibold, letterSpacing: 0.4 },

  /* Glass sections */
  glassSection: { paddingHorizontal: 20, marginTop: 14 },
  sectionLabel: { fontSize: TYPE.xs, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.45)', letterSpacing: 2.5, marginBottom: 12, marginLeft: 4 },
  r2Row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  r2Chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },

  /* Stats strip */
  statsStrip: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, overflow: 'hidden', paddingVertical: 16, paddingHorizontal: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(33,37,41,0.30)', shadowColor: '#5EA8E8', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.18, shadowRadius: 24, elevation: 8 },
  statItem: { flex: 1, alignItems: 'center', zIndex: 1 },
  statValue: { fontSize: 22, fontWeight: TYPE.bold },
  statLabel: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 3, fontWeight: TYPE.medium },
  statDivider: { width: 1, height: 28, backgroundColor: 'rgba(255,255,255,0.10)', zIndex: 1 },

  /* Glass card */
  glassCard: { borderRadius: 20, overflow: 'hidden', padding: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(33,37,41,0.26)', shadowColor: '#000', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.18, shadowRadius: 22, elevation: 8 },
  noDataText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.5)', textAlign: 'center' },

  /* Reading rows */
  readingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, zIndex: 1 },
  readingDivider: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  readingDot: { width: 8, height: 8, borderRadius: 4, marginRight: 12 },
  readingValue: { fontSize: TYPE.xl, fontWeight: TYPE.bold, width: 50 },
  readingTrend: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.50)', marginRight: 'auto', marginLeft: 4 },
  readingTime: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)' },

  /* Devices */
  deviceItem: { flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  deviceEmoji: { fontSize: 24, marginRight: 12 },
  deviceIconWrap: { width: 24, marginRight: 12, alignItems: 'center' },
  deviceInfo: { flex: 1 },
  deviceName: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 2 },
  deviceStatus: { fontSize: TYPE.sm },
  deviceSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)' },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  deviceDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.05)', marginVertical: 12, zIndex: 1 },
  connectRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, zIndex: 1 },
  chevron: { fontSize: 24, color: 'rgba(255,255,255,0.45)', fontWeight: '300' },
  deviceActions: { flexDirection: 'row', gap: 10, marginTop: 10, zIndex: 1 },
  syncBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 12, paddingVertical: 10 },
  syncBtnText: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff' },
  disconnectBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: 'rgba(255,107,107,0.08)', borderWidth: 1, borderColor: 'rgba(255,107,107,0.20)', justifyContent: 'center' },
  disconnectBtnText: { fontSize: TYPE.sm, color: '#CC2222', fontWeight: TYPE.semibold },

  /* Modals */
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#1A1A20', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 25, paddingBottom: 40 },
  modalTitle: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 16, textAlign: 'center' },
  modalHint: { fontSize: TYPE.sm, color: '#D0D0D0', textAlign: 'center', marginBottom: 16, lineHeight: 19 },
  modalFine: { fontSize: 11, color: '#B0B0B0', marginTop: 6 },
  inputLabel: { fontSize: TYPE.md, fontWeight: TYPE.semibold, color: '#E0E0E0', marginBottom: 8, marginTop: 10 },
  input: { backgroundColor: '#22262B', borderRadius: 12, padding: 14, fontSize: TYPE.lg, borderWidth: 1, borderColor: '#33383E', color: '#fff' },
  trendRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  trendButton: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: '#22262B', alignItems: 'center', borderWidth: 1, borderColor: '#33383E' },
  trendButtonActive: {},
  trendButtonText: { fontSize: 20, color: '#D0D0D0' },
  trendButtonTextActive: { color: '#fff' },
  modalButtons: { flexDirection: 'row', marginTop: 25, gap: 12 },
  cancelButton: { flex: 1, paddingVertical: 14, borderRadius: 12, backgroundColor: '#22262B', alignItems: 'center' },
  cancelButtonText: { fontSize: TYPE.lg, color: '#D0D0D0', fontWeight: TYPE.semibold },
  saveButton: { flex: 1, borderRadius: 12, overflow: 'hidden' },
  saveButtonGradient: { paddingVertical: 14, alignItems: 'center', borderRadius: 12 },
  saveButtonText: { fontSize: TYPE.lg, color: '#fff', fontWeight: TYPE.bold },
}));
