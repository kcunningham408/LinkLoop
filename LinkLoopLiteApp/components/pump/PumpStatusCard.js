/**
 * PumpStatusCard — the pump's place on the Home screen (Kc, 2026-11-28:
 * "I want the home, the pump and the Dexcom alert to be on the homepage").
 *
 * One calm card under the glucose hero:
 *   - pump chosen + snapshot: battery, basal rate, IOB, Control-IQ and
 *     the last-upload age (pump data is framed as "last upload", never
 *     live). There is no reservoir slot: no Tandem pump-log event
 *     carries reservoir remaining, and a permanent dash read as broken
 *     (Kc, 2026-11-29). Basal rate is real data the stream carries.
 *   - no pump chosen / not connected / session expired: a single quiet
 *     prompt that routes to the Pump screen or the connect flow.
 * Tapping the card opens the full Pump screen. Read-only, like everything
 * in the pump feature: this card never controls anything.
 *
 * Care Circle members viewing a warrior see the warrior's SHARED pump
 * snapshot from the server in this same card (Kc, 2026-11-28: "any Care
 * circle member to see that pump"), with no connect prompts and no tap
 * through to the local Pump screen, which is the warrior's own.
 */
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import TYPE from '../../config/typography';
import { haptic } from '../../config/haptics';
import { isDemoMode, pumpAPI } from '../../services/api';
import { useViewing } from '../../context/ViewingContext';
import { useDesign } from '../../context/ThemeContext';
import { PUMP_FEATURE_ENABLED } from '../../services/pump/featureFlag';
import { formatAge } from '../../services/pump/pumpAging';
import { PUMP_DIM_AFTER_MS } from '../../config/design';
import { fmtRate, fmtUnits } from '../../services/pump/pumpFormat';
import { pumpModelByKey } from '../../services/pump/pumpKeys';
import {
  getPumpSelection,
  getPumpSnapshot,
  getSessionExpired,
} from '../../services/pump/pumpService';

export default function PumpStatusCard(props) {
  const { viewAsParam, isViewingOther } = useViewing();
  return <PumpStatus key={isViewingOther ? viewAsParam : 'own-pump'} {...props} />;
}


function PumpStatus({ navigation, sharedDetail = false, p: palette, embedded = false }) {
  const { p: designP } = useDesign();
  const p = palette || designP;
  const { isViewingOther, viewAsParam, viewingName } = useViewing();
  const [selection, setSelection] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [expired, setExpired] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [sharedEmpty, setSharedEmpty] = useState(false);
  const [sharedError, setSharedError] = useState(false);

  const load = useCallback(async () => {
    if (isViewingOther) {
      // Member viewing a warrior: show the warrior's shared snapshot
      // from the server, never this device's own pump state.
      try {
        const res = await pumpAPI.getStatus(viewAsParam);
        setSharedError(false);
        if (res?.status) {
          setSnapshot(res.status);
          setSelection('tandem-mobi');
          setSharedEmpty(false);
        } else {
          setSnapshot(null);
          setSelection('none');
          setSharedEmpty(true);
        }
      } catch {
        setSharedError(true);
        setSnapshot(null);
        setSelection('none');
        setSharedEmpty(true);
      }
      setLoaded(true);
      return;
    }
    try {
      const [sel, expiredFlag] = await Promise.all([
        getPumpSelection(),
        getSessionExpired(),
      ]);
      setSelection(sel || 'none');
      setExpired(!!expiredFlag);
      try {
        setSnapshot(await getPumpSnapshot());
      } catch {
        setSnapshot(null);
      }
    } catch {
      setSelection('none');
      setSnapshot(null);
    }
    setLoaded(true);
  }, [isViewingOther, viewAsParam]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (!PUMP_FEATURE_ENABLED || !loaded) return null;

  const model = pumpModelByKey(selection);
  const demo = isDemoMode() && !isViewingOther;
  const now = Date.now();

  let headerRight = null;
  let note = null;
  let noteTone = null;
  let stats = null;
  let onPress = () => navigation.navigate('Pump');
  let a11y = 'Pump. Open pump details';
  let dim = false;

  if (isViewingOther && sharedEmpty) {
    note = sharedError
      ? 'Shared pump status could not be loaded.'
      : `No pump upload has been shared by ${viewingName || 'your warrior'} yet.`;
    a11y = `Pump. ${viewingName || 'Warrior'} has not shared pump status yet`;
  } else if (selection !== 'none' && model.maker !== 'tandem') {
    note = `${model.label} · pump data is not available in LinkLoop yet.`;
    a11y = `${model.label}. Pump data not yet available. Open pump details`;
  } else if (selection === 'none') {
    note = 'Connect your pump to see insulin on board, basal rate and battery next to your glucose.';
    headerRight = 'Connect';
    a11y = 'Connect your pump. Open pump setup';
  } else if (expired) {
    note = 'Tandem session expired. Tap to reconnect.';
    noteTone = 'warn';
    headerRight = 'Reconnect';
    onPress = () => navigation.navigate('PumpConnect');
    a11y = 'Tandem session expired. Tap to reconnect';
  } else if (snapshot) {
    const age = snapshot.lastUploadAt ? now - new Date(snapshot.lastUploadAt).getTime() : null;
    dim = !demo && (age == null || age > PUMP_DIM_AFTER_MS);
    headerRight = demo
      ? 'Sample data'
      : snapshot.lastUploadAt
        ? `Last upload ${formatAge(snapshot.lastUploadAt, now)}`
        : 'Upload time unknown';
    stats = [
      { label: 'On board', value: snapshot.iob?.units != null ? `${fmtUnits(snapshot.iob.units)}` : null, unit: 'u' },
      { label: 'Basal u/hr', value: snapshot.basalRate?.unitsPerHour != null ? fmtRate(snapshot.basalRate.unitsPerHour) : null, unit: '' },
      { label: 'Battery', value: snapshot.batteryPercent != null ? `${snapshot.batteryPercent}` : null, unit: '%' },
      {
        label: snapshot.controlIQ?.mode ? `Control-IQ ${snapshot.controlIQ.mode}` : 'Control-IQ',
        value: snapshot.controlIQ ? (snapshot.controlIQ.enabled ? 'On' : 'Off') : null,
        unit: '',
        tone: snapshot.controlIQ?.enabled ? p.inRange : null,
      },
    ];
    a11y = `Pump, ${model.label}. Last upload ${snapshot.lastUploadAt ? formatAge(snapshot.lastUploadAt, now) : 'time unknown'}. Insulin on board ${snapshot.iob?.units != null ? fmtUnits(snapshot.iob.units) : 'unknown'} units, basal ${snapshot.basalRate?.unitsPerHour ?? 'unknown'} units per hour, battery ${snapshot.batteryPercent ?? 'unknown'} percent. Open pump details`;
  } else {
    note = `${model.label} is selected. Connect Tandem to see the last upload here.`;
    headerRight = 'Connect';
    onPress = () => navigation.navigate('PumpConnect');
    a11y = `${model.label} selected. Connect Tandem. Open the connect flow`;
  }

  // Newest bolus in the uploaded data (the card header frames it as last upload).
  const lastBolus = (snapshot?.bolusEvents || []).reduce((best, b) => {
    const t = new Date(b?.timestamp).getTime();
    return Number.isFinite(t) && b.units != null && (!best || t > new Date(best.timestamp).getTime()) ? b : best;
  }, null);

  const canOpen = !isViewingOther || (!sharedDetail && !!snapshot);
  const Card = canOpen ? TouchableOpacity : View;
  const eyebrowModel = isViewingOther
    ? snapshot?.pumpModel || null
    : selection !== 'none'
      ? model.label
      : null;
  const noteColor = noteTone === 'warn' ? p.high : p.inkSoft;

  return (
    <View style={embedded ? null : styles.section}>
      <Card
        {...(!canOpen ? {} : {
          activeOpacity: 0.8,
          accessibilityRole: 'button',
          onPress: () => {
            haptic.light();
            if (isViewingOther) navigation.navigate('SharedPump');
            else onPress();
          },
          accessibilityLabel: isViewingOther ? `${viewingName || 'Warrior'}’s shared pump status` : a11y,
        })}
        style={embedded ? null : [styles.card, { backgroundColor: p.surface, borderColor: p.line }]}
      >
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: p.ink }]} numberOfLines={1}>
            {eyebrowModel ? `Pump · ${eyebrowModel}` : 'Pump'}
          </Text>
          {headerRight ? (
            <Text
              style={[styles.meta, { color: dim ? p.high : p.inkSoft }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {headerRight}
            </Text>
          ) : null}
        </View>
        {stats ? (
          <View style={[styles.statRow, dim && { opacity: 0.5 }]}>
            {stats.map((st) => (
              <View key={st.label} style={[styles.stat, st.label.startsWith('Control') && { flex: 1.35 }]}>
                <Text
                  style={[styles.statValue, { color: st.value == null ? p.inkFaint : st.tone || p.ink }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {st.value == null ? '—' : st.value}
                  {st.value != null && st.unit ? <Text style={[styles.statUnit, { color: p.inkSoft }]}>{st.unit}</Text> : null}
                </Text>
                <Text style={[styles.statLabel, { color: p.inkSoft }]} numberOfLines={2}>{st.label}</Text>
              </View>
            ))}
          </View>
        ) : (
          <>
            <Text style={[styles.note, { color: noteColor }]}>{note}</Text>
            {expired && selection !== 'none' && !isViewingOther && (
              <TouchableOpacity
                onPress={() => { haptic.light(); navigation.navigate('PumpConnect'); }}
                accessibilityRole="button"
                accessibilityLabel="Reconnect Tandem"
                style={[styles.reconnect, { backgroundColor: p.ink }]}
              >
                <Text style={[styles.reconnectText, { color: p.inkOnInk }]}>Reconnect Tandem</Text>
              </TouchableOpacity>
            )}
          </>
        )}
        {dim && stats && (
          <Text style={[styles.note, { color: p.high, marginTop: 8 }]}>Values are from an older upload.</Text>
        )}
        {embedded && stats && lastBolus && (
          <Text style={[styles.lastBolus, { color: p.inkSoft, borderTopColor: p.line }]} numberOfLines={1}>
            {`Last bolus ${fmtUnits(lastBolus.units)} u · ${new Date(lastBolus.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
          </Text>
        )}
        {isViewingOther && canOpen && <Text style={[styles.sharedLink, { color: p.ink }]}>View shared pump ›</Text>}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  sharedLink: { fontSize: 14, fontWeight: '600', marginTop: 12 },
  section: { paddingHorizontal: 20, marginTop: 12 },
  card: { borderRadius: 22, padding: 16, borderWidth: StyleSheet.hairlineWidth },
  headerRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
  title: { fontSize: 15, fontWeight: '700', flexShrink: 0 },
  meta: { fontSize: 13, fontWeight: '500', flexShrink: 1, flex: 1, textAlign: 'right' },
  note: { fontSize: 15, lineHeight: 21 },
  reconnect: { alignSelf: 'flex-start', marginTop: 12, paddingHorizontal: 20, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  reconnectText: { fontSize: 16, fontWeight: '700' },
  lastBolus: { fontSize: 14, fontWeight: '500', marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  statRow: { flexDirection: 'row' },
  stat: { flex: 1 },
  statValue: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5 },
  statUnit: { fontSize: 14, fontWeight: '600', letterSpacing: 0 },
  statLabel: { fontSize: 12, marginTop: 2, lineHeight: 15 },
});
