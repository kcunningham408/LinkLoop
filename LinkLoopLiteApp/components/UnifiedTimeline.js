/**
 * UnifiedTimeline — the Home hero feature (Kc, 2026-11-29): ONE
 * unified diabetes timeline answering "why did my glucose do that?"
 *
 * A single elevated card on one shared clock timeline:
 *  - event markers at their real times (pump boluses from the Tandem
 *    snapshot; carb and exercise entries the user logged in the app),
 *    each with a dashed connector to the curve, tappable for detail;
 *  - the glucose curve (GlucoseChart, time-true over the window);
 *  - basal delivery as calm aggregated bars directly underneath,
 *    aligned to the same axis (bars under a bolus take the bolus
 *    color, so cause and effect read at a glance);
 *  - the current glucose as a pill at the curve's endpoint;
 *  - a legend naming only the data classes that exist.
 *
 * Honesty rules: the Tandem feed does not distinguish manual boluses
 * from Control-IQ auto-corrections (parser type is 'extended'|null),
 * so boluses render as ONE class — never split, never invented.
 * Carb/exercise markers appear only when real log entries exist.
 */
import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Line as SvgLine, Path, Rect, Text as SvgText } from 'react-native-svg';
import GlucoseChart from './GlucoseChart';
import TYPE from '../config/typography';
import { displayGlucose } from '../config/units';
import { fmtRate, fmtUnits } from '../services/pump/pumpFormat';

import { T, themed } from '../config/themeMap';
const PAD_L = 42;   // matches GlucoseChart's internal padding so the
const PAD_R = 16;   // markers, bars and axis share the curve's plot box
const MARKERS_H = 48;
const BARS_H = 36;
const BOLUS_COLOR = '#A78BFA';
const BASAL_COLOR = '#5B7A99';
const CARB_COLOR = '#FF9F43';
const EXERCISE_COLOR = '#34C759';

function fmtHourTick(ms) {
  const d = new Date(ms);
  let h = d.getHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h} ${ap}`;
}
function fmtClock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function dropPath(cx, cy, s) {
  const tip = cy - s * 1.2;
  return `M ${cx} ${tip} C ${cx + s * 0.48} ${tip + s * 0.68}, ${cx + s * 0.4} ${cy + s * 0.28}, ${cx} ${cy + s * 0.5} C ${cx - s * 0.4} ${cy + s * 0.28}, ${cx - s * 0.48} ${tip + s * 0.68}, ${cx} ${tip} Z`;
}

export default function UnifiedTimeline({
  readings = [],
  basalSegments = [],
  bolusEvents = [],
  logEvents = [],
  windowStart,
  windowEnd,
  width = 340,
  lowThreshold = 70,
  highThreshold = 180,
  unit = 'mgdl',
  rangeHrs = 24,
  onRangeChange,
  chartHeight = 250,
}) {
  const startMs = windowStart ? new Date(windowStart).getTime() : null;
  const endMs = windowEnd ? new Date(windowEnd).getTime() : null;
  const [selected, setSelected] = useState(null);

  const model = useMemo(() => {
    if (startMs == null || endMs == null || endMs <= startMs) return null;
    const span = endMs - startMs;
    const plotW = width - PAD_L - PAD_R;
    const x = (ms) => PAD_L + ((ms - startMs) / span) * plotW;

    const inWin = (ms) => ms >= startMs && ms <= endMs;
    const markers = [];
    for (const b of bolusEvents || []) {
      const ms = new Date(b.timestamp).getTime();
      if (Number.isFinite(ms) && inWin(ms)) markers.push({ id: `b${ms}-${b.units}`, kind: 'bolus', ms, x: x(ms), value: b.units, extended: b.type === 'extended' });
    }
    for (const e of logEvents || []) {
      if (!inWin(e.ms)) continue;
      if (e.kind === 'carbs') markers.push({ id: `c${e.ms}`, kind: 'carbs', ms: e.ms, x: x(e.ms), value: e.value, note: e.note });
      if (e.kind === 'exercise') markers.push({ id: `x${e.ms}`, kind: 'exercise', ms: e.ms, x: x(e.ms), value: e.value, note: e.note });
    }
    markers.sort((a, b) => a.ms - b.ms);
    // De-collide marker labels: keep at least 44pt between printed markers.
    let lastX = -Infinity;
    for (const m of markers) { m.print = m.x - lastX >= 44; if (m.print) lastX = m.x; }

    // Curve y at a moment, replicating GlucoseChart's scale
    // (Y 40–300, padding top 20, bottom 32 within chartHeight).
    const plotH = chartHeight - 52;
    const yOf = (v) => 20 + plotH - ((Math.max(40, Math.min(300, v)) - 40) / 260) * plotH;
    const sortedR = [...readings].filter((r) => r.value && r.timestamp).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const valueAt = (ms) => {
      if (!sortedR.length) return null;
      let best = null; let bd = Infinity;
      for (const r of sortedR) { const d = Math.abs(new Date(r.timestamp).getTime() - ms); if (d < bd) { bd = d; best = r; } }
      return best ? best.value : null;
    };
    for (const m of markers) { const v = valueAt(m.ms); m.curveY = v != null ? MARKERS_H + yOf(v) : null; }

    // Basal bars: 30-minute buckets, time-weighted average rate.
    const segs = (basalSegments || [])
      .map((s) => ({ start: new Date(s.start).getTime(), end: new Date(s.end).getTime(), rate: s.rate }))
      .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > startMs && s.start < endMs);
    const bucketMs = 30 * 60000;
    const n = Math.max(1, Math.ceil(span / bucketMs));
    const bars = [];
    let minRate = Infinity; let maxRate = 0;
    for (let i = 0; i < n; i++) {
      const b0 = startMs + i * bucketMs;
      const b1 = Math.min(endMs, b0 + bucketMs);
      let weighted = 0; let covered = 0;
      for (const s of segs) {
        const o0 = Math.max(s.start, b0); const o1 = Math.min(s.end, b1);
        if (o1 > o0) { weighted += s.rate * (o1 - o0); covered += o1 - o0; }
      }
      const avg = covered > 0 ? weighted / covered : null;
      if (avg != null) { minRate = Math.min(minRate, avg); maxRate = Math.max(maxRate, avg); }
      const hasBolus = markers.some((m) => m.kind === 'bolus' && m.ms >= b0 && m.ms < b1);
      bars.push({ x: x(b0), w: Math.max(1.5, x(b1) - x(b0) - 1), avg, hasBolus });
    }
    const barScale = Math.max(maxRate, 0.3);

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      x: PAD_L + f * plotW,
      anchor: f === 0 ? 'start' : f === 1 ? 'end' : 'middle',
      text: fmtHourTick(startMs + f * span),
    }));

    const last = sortedR.length ? sortedR[sortedR.length - 1] : null;
    return {
      markers, bars, barScale, ticks,
      minRate: minRate === Infinity ? null : minRate,
      maxRate: maxRate || null,
      lastValue: last ? last.value : null,
      lastY: last ? yOf(last.value) : null,
      hasCarbs: markers.some((m) => m.kind === 'carbs'),
      hasExercise: markers.some((m) => m.kind === 'exercise'),
      hasBolus: markers.some((m) => m.kind === 'bolus'),
    };
  }, [readings, basalSegments, bolusEvents, logEvents, startMs, endMs, width, chartHeight]);

  if (!model) return null;

  const selDetail = selected
    ? selected.kind === 'bolus'
      ? `Bolus · ${fmtUnits(selected.value)}u · ${fmtClock(selected.ms)}${selected.extended ? ' · Extended bolus' : ''}`
      : selected.kind === 'carbs'
        ? `Carb entry · ${Math.round(selected.value)}g · ${fmtClock(selected.ms)}${selected.note ? ` · ${selected.note}` : ''}`
        : `Exercise · ${Math.round(selected.value)} min · ${fmtClock(selected.ms)}${selected.note ? ` · ${selected.note}` : ''}`
    : null;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>{rangeHrs} Hour Glucose & Insulin</Text>
        <View style={styles.toggle}>
          {[3, 12, 24].map((h) => (
            <TouchableOpacity
              key={h}
              onPress={() => onRangeChange && onRangeChange(h)}
              style={[styles.toggleBtn, rangeHrs === h && styles.toggleBtnActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: rangeHrs === h }}
              accessibilityLabel={`${h} hour range`}
            >
              <Text style={[styles.toggleText, rangeHrs === h && styles.toggleTextActive]}>{h}H</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={{ width, marginLeft: -16 }}>
        {/* Event markers */}
        <View style={{ width, height: MARKERS_H }}>
          {model.markers.filter((m) => m.print).map((m) => (
            <Pressable
              key={m.id}
              onPress={() => setSelected((prev) => (prev && prev.id === m.id ? null : m))}
              style={[styles.marker, { left: Math.max(0, Math.min(width - 52, m.x - 8)) }]}
              accessibilityRole="button"
              accessibilityLabel={m.kind === 'bolus' ? `Bolus ${fmtUnits(m.value)} units at ${fmtClock(m.ms)}` : m.kind === 'carbs' ? `Carb entry ${Math.round(m.value)} grams at ${fmtClock(m.ms)}` : `Exercise ${Math.round(m.value)} minutes at ${fmtClock(m.ms)}`}
            >
              {m.kind === 'bolus' ? (
                <Svg width={16} height={20}><Path d={dropPath(8, 8, 13)} fill={BOLUS_COLOR} /></Svg>
              ) : m.kind === 'carbs' ? (
                <Ionicons name="restaurant" size={15} color={CARB_COLOR} />
              ) : (
                <Ionicons name="fitness" size={15} color={EXERCISE_COLOR} />
              )}
              <View>
                <Text style={styles.markerValue}>{m.kind === 'bolus' ? `${fmtUnits(m.value)}u` : m.kind === 'carbs' ? `${Math.round(m.value)}g` : `${Math.round(m.value)}m`}</Text>
                <Text style={styles.markerKind}>{m.kind === 'bolus' ? 'Bolus' : m.kind === 'carbs' ? 'Meal' : 'Exercise'}</Text>
              </View>
            </Pressable>
          ))}
        </View>

        {/* Dashed connectors from markers to the curve */}
        <Svg style={{ position: 'absolute', top: 0, left: 0 }} width={width} height={MARKERS_H + chartHeight} pointerEvents="none">
          {model.markers.filter((m) => m.print && m.curveY != null).map((m) => (
            <SvgLine key={`c${m.id}`} x1={m.x} y1={30} x2={m.x} y2={m.curveY} stroke={m.kind === 'bolus' ? BOLUS_COLOR : m.kind === 'carbs' ? CARB_COLOR : EXERCISE_COLOR} strokeWidth={1} strokeDasharray="3,4" opacity={0.55} />
          ))}
        </Svg>

        <GlucoseChart
          readings={readings}
          width={width}
          height={chartHeight}
          lowThreshold={lowThreshold}
          highThreshold={highThreshold}
          unit={unit}
          accentColor={T("#4CD964", 'text')}
          windowStart={windowStart}
          windowEnd={windowEnd}
          hideAxis
        />

        {/* Current-value pill at the curve endpoint */}
        {model.lastValue != null && (
          <View style={[styles.endpointPill, { left: width - PAD_R - 40, top: MARKERS_H + model.lastY - 11, backgroundColor: model.lastValue < lowThreshold || model.lastValue > highThreshold ? T('#E8890C', 'background') : T('#34C759', 'text') }]}>
            <Text style={styles.endpointText}>{displayGlucose(model.lastValue, unit)}</Text>
          </View>
        )}

        {/* Basal bars + the one time axis */}
        <Svg width={width} height={BARS_H + 14}>
          {model.bars.map((b, i) => b.avg == null ? null : (
            <Rect key={i} x={b.x} y={BARS_H - Math.max(2, (b.avg / model.barScale) * (BARS_H - 4))} width={b.w} height={Math.max(2, (b.avg / model.barScale) * (BARS_H - 4))} fill={b.hasBolus ? BOLUS_COLOR : BASAL_COLOR} opacity={b.hasBolus ? 0.95 : 0.75} rx={1} />
          ))}
          {model.ticks.map((t, i) => (
            <SvgText key={`t${i}`} x={t.x} y={BARS_H + 11} fontSize={9} fill={T("rgba(255,255,255,0.42)", 'text')} textAnchor={t.anchor}>
              {t.text}
            </SvgText>
          ))}
        </Svg>
      </View>

      {/* Legend — only the classes that exist in this window */}
      <View style={styles.legend}>
        {model.minRate != null && (
          <View style={styles.legendItem}>
            <View style={[styles.legendBar, { backgroundColor: BASAL_COLOR }]} />
            <Text style={styles.legendText}>Basal ({fmtRate(model.minRate)}–{fmtRate(model.maxRate)} u/hr)</Text>
          </View>
        )}
        {model.hasBolus && (
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: BOLUS_COLOR }]} />
            <Text style={styles.legendText}>Bolus</Text>
          </View>
        )}
        {model.hasCarbs && (
          <View style={styles.legendItem}>
            <Ionicons name="restaurant" size={11} color={CARB_COLOR} />
            <Text style={styles.legendText}>Meal</Text>
          </View>
        )}
        {model.hasExercise && (
          <View style={styles.legendItem}>
            <Ionicons name="fitness" size={11} color={EXERCISE_COLOR} />
            <Text style={styles.legendText}>Exercise</Text>
          </View>
        )}
      </View>

      {selDetail && (
        <View style={styles.detailBar}>
          <Text style={styles.detailText}>{selDetail}</Text>
          <TouchableOpacity onPress={() => setSelected(null)} accessibilityRole="button" accessibilityLabel="Close event detail">
            <Ionicons name="close" size={15} color={T("rgba(255,255,255,0.6)", 'text')} />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = themed(StyleSheet.create({
  card: {
    backgroundColor: '#1E2126',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 18,
    elevation: 10,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 },
  title: { fontSize: 15.5, fontWeight: TYPE.bold, color: '#fff', flexShrink: 1 },
  toggle: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 999, padding: 2 },
  toggleBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  toggleBtnActive: { backgroundColor: 'rgba(255,255,255,0.16)' },
  toggleText: { fontSize: 11.5, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.55)' },
  toggleTextActive: { color: '#fff' },
  marker: { position: 'absolute', top: 2, flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 2, paddingRight: 4 },
  markerValue: { fontSize: 10.5, fontWeight: TYPE.bold, color: '#fff', lineHeight: 12 },
  markerKind: { fontSize: 8, color: 'rgba(255,255,255,0.50)', lineHeight: 10 },
  endpointPill: { position: 'absolute', minWidth: 34, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  endpointText: { fontSize: 12, fontWeight: TYPE.black, color: '#101214' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendBar: { width: 7, height: 11, borderRadius: 1.5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 10.5, color: 'rgba(255,255,255,0.60)', fontWeight: TYPE.medium },
  detailBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginTop: 10 },
  detailText: { fontSize: 12.5, color: '#fff', fontWeight: TYPE.medium, flexShrink: 1 },
}));
