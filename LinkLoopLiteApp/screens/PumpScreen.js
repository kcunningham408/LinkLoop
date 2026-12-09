/**
 * PumpScreen — Pump view (Phase 2, Tandem first).
 *
 * Framing follows the Phase 0 matrix: Tandem Source data is delayed
 * (uploads about once an hour), so nothing here claims to be live.
 * The strip says "Last pump upload" with the age, IOB is labeled
 * "IOB at last upload" with its own time and greys out past 30
 * minutes, and Control-IQ is "last known" with its as-of time.
 * Battery and IOB render an honest dash when the data does not carry
 * them; they are never guessed. There is no reservoir reading: no
 * Tandem pump-log event carries one, so the strip's third cell shows
 * the current basal rate instead (2026-11-29).
 *
 * Connect flow (Kc, 2026-11-29: "too much clicking around"): choosing
 * a pump happens right here, not in Settings. No selection shows the
 * model picker inline; a Tandem model then offers Connect Tandem,
 * which goes straight to the sign-in screen. Settings keeps pump
 * status and disconnect only.
 *
 * In demo mode the snapshot is sample data and the screen says so at
 * the top. Sample pump data exists only in demo mode.
 */
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import { AveragesPanel, Float } from '../components/today/TodayParts';
import { heroPalette } from '../config/design';
import { useDesign } from '../context/ThemeContext';
import GlucoseChart from '../components/GlucoseChart';
import ScreenHeader from '../components/ScreenHeader';
import DeliveryStrip from '../components/pump/DeliveryStrip';
import TYPE from '../config/typography';
import { displayGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useViewing } from '../context/ViewingContext';
import usePolling from '../hooks/usePolling';
import { glucoseAPI, isDemoMode, pumpAPI } from '../services/api';
import { getGlucoseCache, latestFromReadings, setGlucoseCache } from '../services/glucoseCache';
import { TANDEM_LIVE_ENABLED } from '../services/pump/featureFlag';
import { PUMP_MODELS, pumpModelByKey } from '../services/pump/pumpKeys';
import { fmtRate, fmtUnits as fmtUnitsPlain, fmtUnitsU } from '../services/pump/pumpFormat';
import {
  formatAge,
  formatDateTime,
  formatTime,
  isIobStale,
  isUploadStale,
} from '../services/pump/pumpAging';
import {
  getConnectionInfo,
  getPumpSelection,
  getPumpSnapshot,
  getSessionExpired,
  savePumpSelection,
} from '../services/pump/pumpService';

import { T, themed } from '../config/themeMap';
const ACCENT = '#5EA8E8';

// Re-check while the screen stays open. Tandem uploads arrive in batches,
// so a new value can land minutes after the last fetch; without this the
// open Pump screen kept its old data until the user left and came back.
const PUMP_REFRESH_MS = 3 * 60 * 1000;

// The strip and chart share one rolling 24h window. It is recomputed on
// every load (mount, focus return, pull-to-refresh) instead of being
// frozen at first mount, so a screen left open never plots a stale day.
function computeWindow24() {
  const end = Date.now();
  return { start: new Date(end - 24 * 3600000).toISOString(), end: new Date(end).toISOString() };
}
const { width: SCREEN_W } = Dimensions.get('window');
const CHART_W = Math.min(SCREEN_W - 32, 560);

const TREND_ARROWS = {
  rising_fast: '↑↑',
  rising: '↑',
  stable: '→',
  falling: '↓',
  falling_fast: '↓↓',
};

const OMNIPOD_NOTE =
  'Not yet available. Omnipod does not offer a direct web connection for apps; its data only reaches third-party platforms.';
const ILET_NOTE = 'Not yet available. No verified web connection exists for iLet yet.';

// All insulin numbers on this screen format through pumpFormat
// (one decimal, trimmed) so they match the home card exactly.
const fmtUnits = fmtUnitsU;

export default function PumpScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { viewingId } = useViewing();
  const demo = isDemoMode();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selection, setSelection] = useState('none');
  const [connection, setConnection] = useState({ connected: false });
  const [sessionExpired, setSessionExpired] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [snapshotError, setSnapshotError] = useState(null);
  const [readings, setReadings] = useState([]);
  const [stats, setStats] = useState(null);
  const [unit, setUnit] = useState(glucoseUnitFor(user));
  const [window24, setWindow24] = useState(computeWindow24);
  // Server-side Tandem sync state (2026-12-08). null until loaded.
  const [serverSync, setServerSync] = useState(null);

  const load = useCallback(async ({ silent = false, force = false } = {}) => {
    setWindow24(computeWindow24());
    const [sel, conn, expired] = await Promise.all([getPumpSelection(), getConnectionInfo(), getSessionExpired()]);
    setSelection(sel);
    setConnection(conn);
    setSessionExpired(!!expired);
    if (!demo) {
      pumpAPI.getTandemState().then((res) => setServerSync(res?.tandem || null)).catch(() => {});
    }
    try {
      const snap = await getPumpSnapshot({ force });
      // Same rule for an empty result as for a thrown one: a silent poll
      // keeps the last good snapshot instead of flashing the empty card.
      if (snap || !silent) {
        setSnapshot(snap);
        setSnapshotError(null);
      }
    } catch (err) {
      // A background poll must not blank a good snapshot for a transient
      // miss; only an explicit load (focus / pull-to-refresh) surfaces it.
      if (!silent) {
        setSnapshot(null);
        setSnapshotError(err);
      }
    }
    try {
      // A member's glucose context is the warrior she is watching (the
      // member-view feed Home uses), not her own empty reading list; that
      // mismatch used to print "No Dexcom reading" under a live Home value.
      const targetId = user?.role === 'member' ? (viewingId || user?.linkedOwnerId) : viewingId;
      let fetchedReadings = null;
      let fetchedStats = null;
      if (targetId) {
        const view = await glucoseAPI.getMemberView(targetId, 24).catch(() => null);
        fetchedReadings = view && Array.isArray(view.readings) ? view.readings : null;
        fetchedStats = view ? view.stats || null : null;
      } else {
        const [r, s] = await Promise.allSettled([glucoseAPI.getReadings(24), glucoseAPI.getStats(24)]);
        fetchedReadings = r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : null;
        fetchedStats = s.status === 'fulfilled' ? s.value : null;
      }

      // This screen makes its own glucose fetch. When that came back empty
      // it claimed "No glucose readings in the last 24 hours" while Home
      // showed a live value in the same minute. Fall back to the last
      // successful load (Home publishes it) rather than contradicting it.
      let nextReadings = fetchedReadings;
      let nextStats = fetchedStats;
      if (!nextReadings || nextReadings.length === 0) {
        const cached = getGlucoseCache();
        if (cached.readings.length) {
          nextReadings = cached.readings;
        } else if (cached.latest) {
          nextReadings = [cached.latest];
        } else {
          // Nothing shared yet (cold start): ask for the newest reading so
          // the header can still show a live value.
          const latest = targetId ? null : await glucoseAPI.getLatest().catch(() => null);
          if (latest && latest.value != null) nextReadings = [latest];
        }
        if (!nextStats) nextStats = getGlucoseCache().stats;
      }

      if (nextReadings) setReadings(nextReadings);
      if (nextStats) setStats(nextStats);

      // Publish only a real 24h series. The fallback path above must not
      // overwrite the shared cache with a single synthesized point.
      if (fetchedReadings && fetchedReadings.length) {
        setGlucoseCache({
          readings: fetchedReadings,
          latest: latestFromReadings(fetchedReadings),
          stats: fetchedStats || undefined,
        });
      }
    } catch {
      // Glucose header simply shows dashes without readings.
    }
    setLoading(false);
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load({ force: true }).finally(() => setRefreshing(false));
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Poll only while the Pump screen is focused and not in demo mode. The
  // hook also refreshes when the app returns to the foreground.
  const isFocused = useIsFocused();
  usePolling(useCallback(() => load({ silent: true }), [load]), isFocused && !demo ? PUMP_REFRESH_MS : 0);

  const latest = useMemo(() => {
    if (!readings.length) return null;
    return [...readings].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
  }, [readings]);

  const model = pumpModelByKey(selection);
  const now = Date.now();

  const renderStateCard = (title, body, buttonLabel, onPress) => (
    <GlassCard accent={ACCENT}>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      {buttonLabel ? (
        <TouchableOpacity style={[styles.button, { backgroundColor: T(ACCENT, 'background') }]} onPress={onPress}>
          <Text style={styles.buttonText}>{buttonLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </GlassCard>
  );

  const choosePump = async (key) => {
    setSelection(key);
    await savePumpSelection(key);
  };

  let stateCard = null;
  if (!demo) {
    if (selection === 'none') {
      // Inline picker: choosing a pump never routes through Settings.
      // Picking a Tandem model swaps this card for the Connect Tandem
      // card below, which goes straight to the sign-in screen.
      stateCard = (
        <GlassCard accent={ACCENT}>
          <Text style={styles.stateTitle}>Choose your pump</Text>
          <Text style={styles.body}>
            Pick the pump you use. Tandem pumps connect to Tandem Source for a read-only view of
            uploads, battery, basal rate, and insulin on board.
          </Text>
          {PUMP_MODELS.filter((m) => m.key !== 'none').map((m) => (
            <TouchableOpacity
              key={m.key}
              style={styles.pumpRow}
              onPress={() => choosePump(m.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: false }}
              accessibilityLabel={m.label}
            >
              <View style={styles.pumpRadio} />
              <Text style={styles.pumpRowLabel}>{m.label}</Text>
            </TouchableOpacity>
          ))}
        </GlassCard>
      );
    } else if (model.maker === 'omnipod') {
      stateCard = renderStateCard('Omnipod 5', OMNIPOD_NOTE, null, null);
    } else if (model.maker === 'ilet') {
      stateCard = renderStateCard('iLet', ILET_NOTE, null, null);
    } else if (snapshotError && snapshotError.code === 'session_expired') {
      stateCard = renderStateCard(
        'Session expired',
        'Your Tandem session has expired. Sign in again to reconnect.',
        'Sign in again',
        () => navigation.navigate('PumpConnect')
      );
    } else if (sessionExpired && !connection.connected) {
      stateCard = renderStateCard(
        'Session expired',
        'Your Tandem session has expired. Sign in again to reconnect.',
        'Sign in again',
        () => navigation.navigate('PumpConnect')
      );
    } else if (!TANDEM_LIVE_ENABLED && !connection.connected) {
      stateCard = renderStateCard(
        'Tandem connection is not switched on yet',
        'Sign-in stays off until the app owner decides the terms question about automated access to Tandem Source. Nothing about your pump is being read right now.',
        'See the sign-in screen',
        () => navigation.navigate('PumpConnect')
      );
    } else if (!connection.connected) {
      stateCard = renderStateCard(
        'Tandem is not connected',
        'Connect your Tandem Source account to see pump data here.',
        'Connect Tandem',
        () => navigation.navigate('PumpConnect')
      );
    } else if (snapshotError && snapshotError.code === 'no_pump_data') {
      stateCard = renderStateCard(
        'Connected, no uploads yet',
        'Your Tandem account is connected, but no pump uploads have arrived yet. Data appears here after the pump app uploads.',
        null,
        null
      );
    } else if (!snapshot) {
      stateCard = renderStateCard(
        'No pump data yet',
        'Pull down to refresh. Pump data appears after the next Tandem upload.',
        null,
        null
      );
    }
  }

  const showSnapshot = !!snapshot && (demo || model.maker === 'tandem');
  const { p: designP } = useDesign();
  const hp = heroPalette(designP);
  const uploadStale = snapshot && snapshot.lastUploadAt != null ? isUploadStale(snapshot.lastUploadAt, now) : false;
  const iobStale = snapshot ? isIobStale(snapshot.iob, now) : true;
  const recentBoluses = snapshot
    ? [...snapshot.bolusEvents].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 8)
    : [];
  const stripHasSegments = snapshot
    ? snapshot.basalSegments.some((s) => {
        const st = new Date(s.start).getTime();
        const en = new Date(s.end).getTime();
        return en > new Date(window24.start).getTime() && st < new Date(window24.end).getTime();
      })
    : false;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 124 + insets.bottom, paddingTop: insets.top + 12 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={ACCENT}
          colors={[ACCENT]}
        />
      }
    >
      <ScreenHeader title="Pump" subtitle={snapshot ? snapshot.pumpModel : 'Insulin pump data'} />
      <View style={styles.content}>
        {demo ? (
          <View style={styles.sampleBanner}>
            <Text style={styles.sampleText}>Sample pump data</Text>
            <Text style={styles.sampleSub}>Demo mode only. These are not real pump readings.</Text>
          </View>
        ) : null}

        {loading ? (
          <ActivityIndicator color={ACCENT} style={{ marginTop: 32 }} />
        ) : stateCard ? (
          stateCard
        ) : null}

        {!demo && serverSync && model.maker === 'tandem' && (connection.connected || serverSync.connected) ? (
          serverSync.lastError === 'invalid_credentials' ? (
            renderStateCard(
              'Server sync stopped',
              'Tandem rejected the saved password, so pump data stops updating when this app is closed. Sign in again to restore it.',
              'Sign in again',
              () => navigation.navigate('PumpConnect')
            )
          ) : !serverSync.connected && connection.connected ? (
            renderStateCard(
              'Keep pump data flowing',
              'Right now pump data only updates while this app is open. Sign in once more with Stay connected on and the LinkLoop server keeps it current for you, your Circle and your watch.',
              'Turn on server sync',
              () => navigation.navigate('PumpConnect')
            )
          ) : serverSync.connected ? (
            <Text style={styles.syncLine}>
              {serverSync.lastSync
                ? `Server sync on · last ${formatAge(serverSync.lastSync, now)}`
                : 'Server sync on · first sync pending'}
              {serverSync.lastError ? ` · retrying (${serverSync.lastError.replace(/_/g, ' ')})` : ''}
            </Text>
          ) : null
        ) : null}

        {showSnapshot ? (
          <>
            {/* Hero: last upload first, then IOB, then the quiet stats. Everything is "as of last upload". */}
            <Float p={hp} radius={32} depth={1.2} colors={['#2B2820', '#17160F']} innerStyle={{ padding: 22 }} style={{ marginBottom: 20 }}>
              <View style={hs.between}>
                <Text style={[hs.label, { color: hp.ink }]}>Last upload</Text>
                <Text style={[hs.meta, { color: uploadStale ? hp.high : hp.inkSoft }]}>
                  {snapshot.lastUploadAt ? `${formatTime(snapshot.lastUploadAt)} · ${formatAge(snapshot.lastUploadAt, now)}` : 'Time unknown'}
                </Text>
              </View>
              {uploadStale ? <Text style={[hs.stale, { color: hp.high }]}>Over an hour old</Text> : null}
              <View style={[hs.iobRow, iobStale && { opacity: 0.55 }]}>
                <Text style={[hs.iob, { color: hp.ink }]} maxFontSizeMultiplier={1}>{snapshot.iob ? fmtUnitsPlain(snapshot.iob.units) : '—'}</Text>
                <Text style={[hs.iobUnit, { color: hp.inkSoft }]}>u on board</Text>
              </View>
              {snapshot.iob ? (
                <Text style={[hs.meta, { color: iobStale ? hp.high : hp.inkSoft, textAlign: 'left' }]}>
                  At {formatTime(snapshot.iob.timestamp)} · {formatAge(snapshot.iob.timestamp, now)}
                </Text>
              ) : null}
              <View style={hs.tiles}>
                <Float p={hp} radius={20} depth={0.5} colors={['#3A362C', '#25231B']} style={{ flex: 1 }} innerStyle={hs.tile}>
                  <Text style={[hs.tileValue, { color: hp.ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                    {snapshot.batteryPercent != null ? `${snapshot.batteryPercent}%` : '—'}
                  </Text>
                  <Text style={[hs.tileLabel, { color: hp.inkSoft }]}>Battery</Text>
                </Float>
                <Float p={hp} radius={20} depth={0.5} colors={['#3A362C', '#25231B']} style={{ flex: 1 }} innerStyle={hs.tile}>
                  <Text style={[hs.tileValue, { color: hp.ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                    {snapshot.basalRate?.unitsPerHour != null ? fmtRate(snapshot.basalRate.unitsPerHour) : '—'}
                  </Text>
                  <Text style={[hs.tileLabel, { color: hp.inkSoft }]}>Basal u/hr</Text>
                </Float>
                <Float p={hp} radius={20} depth={0.5} colors={['#3A362C', '#25231B']} style={{ flex: 1.2 }} innerStyle={hs.tile}>
                  <Text style={[hs.tileValue, { color: snapshot.controlIQ?.enabled ? hp.inRange : hp.ink }]} numberOfLines={1}>
                    {snapshot.controlIQ ? (snapshot.controlIQ.enabled ? 'On' : 'Off') : '—'}
                  </Text>
                  <Text style={[hs.tileLabel, { color: hp.inkSoft }]} numberOfLines={1}>Control-IQ</Text>
                </Float>
              </View>
              {snapshot.controlIQ?.timestamp ? (
                <Text style={[hs.meta, { color: hp.inkSoft, textAlign: 'left', marginTop: 12 }]}>
                  {`Control-IQ${snapshot.controlIQ.mode ? ` ${snapshot.controlIQ.mode}` : ''} · as of ${formatDateTime(snapshot.controlIQ.timestamp)}`}
                </Text>
              ) : null}
              <Text style={[hs.meta, { color: hp.inkSoft, textAlign: 'left', marginTop: 8 }]}>
                {latest ? `Dexcom ${displayGlucose(latest.value, unit)} ${UNIT_LABELS[unit] || UNIT_LABELS.mgdl}` : 'No Dexcom reading'}
              </Text>
            </Float>

            {/* Chart + delivery strip */}
            <GlassCard accent={ACCENT}>
              {readings.length ? (
                <GlucoseChart readings={readings} width={CHART_W} unit={unit} accentColor={T("#4CD964", 'text')} />
              ) : null}
              {stripHasSegments ? (
                <DeliveryStrip
                  basalSegments={snapshot.basalSegments}
                  bolusEvents={snapshot.bolusEvents}
                  windowStart={window24.start}
                  windowEnd={window24.end}
                  width={CHART_W}
                  accent={ACCENT}
                  windowLabel="the last 24 hours"
                />
              ) : snapshot.dailyTotals.length ? (
                <View style={styles.totalsFallback}>
                  <Text style={styles.stripLabel}>Delivery totals (no timeline for this window)</Text>
                  {snapshot.dailyTotals.slice(0, 3).map((d) => (
                    <Text key={d.date} style={styles.body}>
                      {d.date}: {fmtUnits(d.totalUnits)} total · {fmtUnits(d.basalUnits)} basal ·{' '}
                      {fmtUnits(d.bolusUnits)} bolus
                    </Text>
                  ))}
                </View>
              ) : null}
              <Text style={styles.body}>
                Only completed boluses appear, and only after an upload. A bolus from the last
                hour may not show yet.
              </Text>
              {!readings.length && (
                <Text style={[styles.stripLabel, { marginTop: 8, textTransform: 'none', letterSpacing: 0 }]}>
                  No glucose readings in the last 24 hours.
                </Text>
              )}
            </GlassCard>

            <AveragesPanel p={designP} readings={readings} low={user?.settings?.lowThreshold ?? 70} high={user?.settings?.highThreshold ?? 180} unit={unit} />

            {/* History */}
            <GlassCard accent={ACCENT}>
              <Text style={styles.cardTitle}>Recent boluses</Text>
              {recentBoluses.length ? (
                recentBoluses.map((b, i) => (
                  <View key={`${b.timestamp}-${i}`} style={styles.historyRow}>
                    <Text style={styles.historyMain}>
                      {fmtUnits(b.units)}
                      {b.type ? ` · ${b.type}` : ''}
                    </Text>
                    <Text style={styles.historyTime}>
                      {new Date(b.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}{' '}
                      {formatTime(b.timestamp)}
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={styles.body}>No bolus events in the uploaded data.</Text>
              )}
              <Text style={[styles.cardTitle, { marginTop: 16 }]}>Daily insulin totals</Text>
              {snapshot.dailyTotals.length ? (
                snapshot.dailyTotals.slice(0, 7).map((d) => (
                  <View key={d.date} style={styles.historyRow}>
                    <Text style={styles.historyMain}>{d.date}</Text>
                    <Text style={styles.historyTime}>
                      {fmtUnits(d.totalUnits)} total · {fmtUnits(d.basalUnits)} basal ·{' '}
                      {fmtUnits(d.bolusUnits)} bolus
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={styles.body}>No daily totals yet.</Text>
              )}
              {uploadStale ? (
                <Text style={styles.staleNote}>
                  This data is stale. It reflects the last upload {formatAge(snapshot.lastUploadAt, now)},
                  not the pump right now.
                </Text>
              ) : null}
            </GlassCard>
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

const hs = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 14, fontWeight: '500', textAlign: 'right', flexShrink: 1 },
  stale: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  iobRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 10 },
  iob: { fontSize: 72, lineHeight: 78, fontWeight: '600', letterSpacing: -3 },
  iobUnit: { fontSize: 18, fontWeight: '500', marginLeft: 10 },
  tiles: { flexDirection: 'row', gap: 10, marginTop: 18 },
  tile: { paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center' },
  tileValue: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  tileLabel: { fontSize: 12, fontWeight: '600', marginTop: 2 },
});

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, gap: 14 },
  sampleBanner: {
    borderWidth: 1,
    borderColor: 'rgba(255,209,102,0.55)',
    backgroundColor: 'rgba(255,209,102,0.10)',
    borderRadius: 12,
    padding: 12,
  },
  sampleText: { color: '#FFD166', fontSize: TYPE.md, fontWeight: TYPE.bold },
  sampleSub: { color: 'rgba(255,255,255,0.65)', fontSize: TYPE.sm, marginTop: 2 },
  stateTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  pumpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  pumpRadio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: 'rgba(255,255,255,0.4)' },
  pumpRowLabel: { fontSize: TYPE.md, color: '#fff' },
  cardTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8 },
  body: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.65)', lineHeight: 19 },
  syncLine: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', marginBottom: 12, marginLeft: 4 },
  button: { borderRadius: 999, paddingVertical: 12, alignItems: 'center', marginTop: 14 },
  buttonText: { color: '#fff', fontSize: TYPE.md, fontWeight: TYPE.bold },
  stripRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stripCell: { flex: 1, alignItems: 'center' },
  stripCenter: { flex: 1.6 },
  stripValue: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  stripLabel: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', textAlign: 'center', marginTop: 2 },
  staleText: { color: 'rgba(255,255,255,0.38)' },
  staleNote: { color: '#FFD166', fontSize: TYPE.xs, textAlign: 'center', marginTop: 6 },
  glucoseRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  glucoseValue: { fontSize: 40, fontWeight: TYPE.black, color: '#fff' },
  glucoseArrow: { fontSize: 28, color: '#7FB2E5' },
  iobBox: { alignItems: 'flex-end' },
  iobValue: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff' },
  automationLine: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.8)', marginTop: 14 },
  totalsFallback: { marginTop: 8, gap: 2 },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  historyMain: { fontSize: TYPE.sm, fontWeight: TYPE.semibold, color: '#fff' },
  historyTime: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)' },
}));
