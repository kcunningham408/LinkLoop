/**
 * TodayGraph — the glucose and insulin graph at the top of Today.
 *
 * Premium and quiet: a soft target band instead of dashed lines, one
 * smooth line that changes color only where glucose crosses a
 * threshold (green in range, amber high, red low), no dot per reading,
 * a single ringed marker on the latest reading, and a thin insulin
 * lane underneath on the same clock. Tap the plot to read a moment;
 * the readout replaces the title while selected.
 *
 * Honesty: the line breaks across data gaps instead of bridging them;
 * the curve is monotone so it never invents a peak; boluses are ONE
 * class (the Tandem feed does not separate manual from automatic);
 * meal/exercise marks appear only for entries the user logged.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { monotonePath, nearestByX, splitOnGaps, timeTicks, yRange } from '../../config/graphMath';
import { zoneColor, zoneFor } from '../../config/design';
import { displayGlucose } from '../../config/units';
import { fmtUnits } from '../../services/pump/pumpFormat';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

const PLOT_TOP = 12;
const AXIS_H = 20;
const LANE_H = 34;
const PAD_L = 8;
const PAD_R = 40; // room for the threshold labels
const GAP_MS = 20 * 60 * 1000;

function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function hourLabel(ms, span) {
  const d = new Date(ms);
  return span > 6 * 3600000
    ? d.toLocaleTimeString([], { hour: 'numeric' })
    : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function TodayGraph({
  p,
  readings = [],
  boluses = [],
  basalSegments = [],
  logEvents = [],
  windowStart,
  windowEnd,
  width,
  height = 150,
  low = 70,
  high = 180,
  unit = 'mgdl',
  rangeHrs = 24,
  onRangeChange,
  dimmed = false,
}) {
  const [sel, setSel] = useState(null);
  // The line draws in left to right when the range changes or data first
  // arrives; skipped entirely when the system asks for reduced motion.
  const reveal = useRef(new Animated.Value(1)).current;
  const hasData = (readings || []).length > 1;
  useEffect(() => {
    if (!hasData) return undefined;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled || reduce) return;
      reveal.setValue(0);
      Animated.timing(reveal, { toValue: 1, duration: 750, useNativeDriver: false }).start();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [rangeHrs, hasData, reveal]);
  const startMs = new Date(windowStart).getTime();
  const endMs = new Date(windowEnd).getTime();
  const plotW = width - PAD_L - PAD_R;
  const plotH = height;

  const model = useMemo(() => {
    if (!(endMs > startMs)) return null;
    const span = endMs - startMs;
    const rs = (readings || [])
      .filter((r) => r && r.value && r.timestamp)
      .map((r) => ({ t: new Date(r.timestamp).getTime(), v: r.value }))
      .filter((r) => Number.isFinite(r.t) && r.t >= startMs && r.t <= endMs)
      .sort((a, b) => a.t - b.t);
    const { min, max } = yRange(rs.map((r) => r.v), low, high);
    const x = (ms) => PAD_L + ((ms - startMs) / span) * plotW;
    const y = (v) => PLOT_TOP + plotH - ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * plotH;
    const pts = rs.map((r) => ({ ...r, x: x(r.t), y: y(r.v) }));
    const baseY = PLOT_TOP + plotH;
    const runs = splitOnGaps(pts, GAP_MS).map((run) => {
      const d = monotonePath(run);
      return { d, fill: run.length > 1 ? `${d} L ${run[run.length - 1].x} ${baseY} L ${run[0].x} ${baseY} Z` : null };
    });

    const marks = [];
    for (const b of boluses || []) {
      const ms = new Date(b.timestamp).getTime();
      if (Number.isFinite(ms) && ms >= startMs && ms <= endMs) marks.push({ id: `b${ms}`, kind: 'bolus', ms, x: x(ms), value: b.units, extended: b.type === 'extended' });
    }
    for (const e of logEvents || []) {
      if (e.ms >= startMs && e.ms <= endMs && (e.kind === 'carbs' || e.kind === 'exercise')) {
        marks.push({ id: `${e.kind}${e.ms}`, kind: e.kind, ms: e.ms, x: x(e.ms), value: e.value, note: e.note });
      }
    }

    // Basal as a quiet step area: 30-minute time-weighted buckets.
    const segs = (basalSegments || [])
      .map((sg) => ({ a: new Date(sg.start).getTime(), b: new Date(sg.end).getTime(), r: sg.rate }))
      .filter((sg) => Number.isFinite(sg.a) && Number.isFinite(sg.b) && sg.b > startMs && sg.a < endMs);
    const bucket = 30 * 60000;
    const bars = [];
    let maxRate = 0;
    for (let t0 = startMs; t0 < endMs; t0 += bucket) {
      const t1 = Math.min(endMs, t0 + bucket);
      let w = 0;
      let c = 0;
      for (const sg of segs) {
        const o0 = Math.max(sg.a, t0);
        const o1 = Math.min(sg.b, t1);
        if (o1 > o0) { w += sg.r * (o1 - o0); c += o1 - o0; }
      }
      if (c > 0) { const avg = w / c; maxRate = Math.max(maxRate, avg); bars.push({ x0: x(t0), x1: x(t1), avg }); }
    }

    return { span, y, pts, runs, marks, bars, maxRate, last: pts.length ? pts[pts.length - 1] : null };
  }, [readings, boluses, basalSegments, logEvents, startMs, endMs, width, height, low, high]);

  if (!model) return null;
  const { span, y, pts, runs, marks, bars, maxRate, last } = model;
  const lowY = y(low);
  const highY = y(high);
  const bandTop = Math.max(PLOT_TOP, Math.min(highY, PLOT_TOP + plotH));
  const bandBottom = Math.min(PLOT_TOP + plotH, Math.max(lowY, PLOT_TOP));
  const laneTop = PLOT_TOP + plotH + 12;
  const totalH = laneTop + LANE_H + AXIS_H;
  const selReading = typeof sel === 'number' ? pts[sel] : null;
  const selMark = typeof sel === 'string' ? marks.find((m) => m.id === sel) : null;
  const ticks = timeTicks(startMs, endMs, rangeHrs <= 3 ? 4 : 5);

  // The line is one gradient with hard stops at the thresholds, so its
  // color is the glucose zone at that height and nothing else.
  const stop = (v) => Math.max(0, Math.min(1, (y(v) - PLOT_TOP) / plotH));
  const hiStop = stop(high);
  const loStop = stop(low);

  const dim = dimmed ? 0.55 : 1;
  const readout = selReading
    ? { value: displayGlucose(selReading.v, unit), time: clock(selReading.t) }
    : null;
  const lastColor = last ? zoneColor(p, zoneFor(last.v, low, high)) : p.ink;

  return (
    <View>
      <View style={s.head}>
        <View style={{ flexShrink: 1 }}>
          {readout ? (
            <Text style={[s.title, { color: p.ink }]}>
              <Text style={{ color: zoneColor(p, zoneFor(selReading.v, low, high)) }}>{readout.value}</Text>
              <Text style={{ color: p.inkSoft }}>{`  ${readout.time}`}</Text>
            </Text>
          ) : selMark ? (
            <Text style={[s.title, { color: p.ink }]} numberOfLines={1}>
              {selMark.kind === 'bolus'
                ? `Bolus ${fmtUnits(selMark.value)} u · ${clock(selMark.ms)}${selMark.extended ? ' · extended' : ''}`
                : selMark.kind === 'carbs'
                  ? `Carbs ${Math.round(selMark.value)} g · ${clock(selMark.ms)}`
                  : `Exercise ${Math.round(selMark.value)} min · ${clock(selMark.ms)}`}
            </Text>
          ) : (
            <Text style={[s.title, { color: p.inkSoft }]}>{`Last ${rangeHrs} hours`}</Text>
          )}
        </View>
        <View style={[s.seg, { backgroundColor: p.surfaceSunk }]}>
          {[3, 12, 24].map((h) => (
            <Pressable
              key={h}
              onPress={() => { setSel(null); onRangeChange && onRangeChange(h); }}
              style={[s.segBtn, rangeHrs === h && s.segOn, rangeHrs === h && { backgroundColor: p.ink }]}
              accessibilityRole="button"
              accessibilityState={{ selected: rangeHrs === h }}
              accessibilityLabel={`${h} hour range`}
            >
              <Text style={[s.segText, { color: rangeHrs === h ? p.inkOnInk : p.inkSoft }]}>{h}h</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={{ width, height: totalH }}>
        <Svg width={width} height={totalH}>
          <Defs>
            <ClipPath id="reveal">
              <AnimatedRect x={0} y={0} height={totalH} width={reveal.interpolate({ inputRange: [0, 1], outputRange: [0, width] })} />
            </ClipPath>
            <LinearGradient id="area" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={p.ink} stopOpacity="0.16" />
              <Stop offset="1" stopColor={p.ink} stopOpacity="0" />
            </LinearGradient>
            <LinearGradient id="zone" gradientUnits="userSpaceOnUse" x1="0" y1={PLOT_TOP} x2="0" y2={PLOT_TOP + plotH}>
              <Stop offset="0" stopColor={p.high} />
              <Stop offset={hiStop} stopColor={p.high} />
              <Stop offset={Math.min(1, hiStop + 0.0001)} stopColor={p.inRange} />
              <Stop offset={loStop} stopColor={p.inRange} />
              <Stop offset={Math.min(1, loStop + 0.0001)} stopColor={p.low} />
              <Stop offset="1" stopColor={p.low} />
            </LinearGradient>
          </Defs>

          <G opacity={dim} clipPath="url(#reveal)">
            {/* Target band */}
            <Rect x={PAD_L} y={bandTop} width={plotW} height={Math.max(0, bandBottom - bandTop)} rx={6} fill={p.inRange} opacity={0.14} />
            <SvgText x={PAD_L + plotW + 8} y={highY + 4} fontSize={11} fill={p.inkFaint}>{displayGlucose(high, unit)}</SvgText>
            <SvgText x={PAD_L + plotW + 8} y={lowY + 4} fontSize={11} fill={p.inkFaint}>{displayGlucose(low, unit)}</SvgText>

            {/* Glucose line: broken across gaps, color by zone */}
            {runs.map((r, i) => r.fill ? <Path key={`f${i}`} d={r.fill} fill="url(#area)" /> : null)}
            {/* Ribbon shadow and glow lift the line off the plot */}
            {runs.map((r, i) => (
              <G key={`s${i}`}>
                <Path d={r.d} fill="none" stroke="#000" strokeOpacity={0.35} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" transform="translate(0 7)" />
                <Path d={r.d} fill="none" stroke="url(#zone)" strokeOpacity={0.10} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" />
                <Path d={r.d} fill="none" stroke="url(#zone)" strokeOpacity={0.22} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
                <Path d={r.d} fill="none" stroke="url(#zone)" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
              </G>
            ))}
            {pts.length === 1 && <Circle cx={pts[0].x} cy={pts[0].y} r={3} fill={lastColor} />}
          </G>

          {/* Insulin lane */}
          <Line x1={PAD_L} y1={laneTop + LANE_H} x2={PAD_L + plotW} y2={laneTop + LANE_H} stroke={p.line} strokeWidth={1} />
          {bars.map((b, i) => {
            const h = Math.max(2, (b.avg / Math.max(maxRate, 0.3)) * (LANE_H - 6));
            return <Rect key={i} x={b.x0} y={laneTop + LANE_H - h} width={Math.max(1.5, b.x1 - b.x0 - 1)} height={h} rx={1.5} fill={p.basal} opacity={0.38} />;
          })}
          {marks.map((m) => m.kind === 'bolus' ? (
            <G key={m.id}>
              <Line x1={m.x} y1={laneTop + 2} x2={m.x} y2={laneTop + LANE_H} stroke={p.insulin} strokeWidth={2.5} strokeLinecap="round" />
              <Circle cx={m.x} cy={laneTop + 2} r={3.4} fill={p.insulin} />
            </G>
          ) : (
            <Circle key={m.id} cx={m.x} cy={laneTop + LANE_H - 4} r={3.6} fill="none" stroke={p.ink} strokeWidth={1.6} />
          ))}

          {/* Time axis */}
          {ticks.map((t, i) => (
            <SvgText key={i} x={PAD_L + t.f * plotW} y={totalH - 4} fontSize={11} fill={p.inkFaint}
              textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}>
              {hourLabel(t.ms, span)}
            </SvgText>
          ))}

          {selReading && (
            <G>
              <Line x1={selReading.x} y1={PLOT_TOP} x2={selReading.x} y2={PLOT_TOP + plotH} stroke={p.inkFaint} strokeWidth={1} strokeDasharray="2,3" />
              <Circle cx={selReading.x} cy={selReading.y} r={6} fill={p.surface} stroke={zoneColor(p, zoneFor(selReading.v, low, high))} strokeWidth={3} />
            </G>
          )}
          {last && !selReading && (
            <G opacity={dim} clipPath="url(#reveal)">
              <Circle cx={last.x} cy={last.y + 7} r={6} fill="#000" opacity={0.3} />
              <Circle cx={last.x} cy={last.y} r={15} fill={lastColor} opacity={0.10} />
              <Circle cx={last.x} cy={last.y} r={10} fill={lastColor} opacity={0.2} />
              <Circle cx={last.x} cy={last.y} r={6} fill="#F5F0E6" stroke={lastColor} strokeWidth={3} />
            </G>
          )}
        </Svg>

        <Pressable
          style={{ position: 'absolute', left: PAD_L, top: PLOT_TOP, width: plotW, height: plotH }}
          onPress={(e) => {
            const i = nearestByX(pts, e.nativeEvent.locationX + PAD_L);
            setSel((prev) => (prev === i ? null : i));
          }}
          accessibilityRole="adjustable"
          accessibilityLabel="Glucose graph. Tap to read a moment"
        />
        {marks.map((m) => (
          <Pressable
            key={`t${m.id}`}
            hitSlop={6}
            onPress={() => setSel((prev) => (prev === m.id ? null : m.id))}
            style={{ position: 'absolute', left: m.x - 9, top: laneTop - 2, width: 18, height: LANE_H + 4 }}
            accessibilityRole="button"
            accessibilityLabel={m.kind === 'bolus' ? `Bolus ${fmtUnits(m.value)} units at ${clock(m.ms)}` : m.kind === 'carbs' ? `Carbs ${Math.round(m.value)} grams at ${clock(m.ms)}` : `Exercise ${Math.round(m.value)} minutes at ${clock(m.ms)}`}
          />
        ))}
      </View>

      <View style={s.legend}>
        {bars.length > 0 && (
          <View style={s.legendItem}><View style={[s.swatch, { backgroundColor: p.basal, opacity: 0.5 }]} /><Text style={[s.legendText, { color: p.inkSoft }]}>Basal</Text></View>
        )}
        {marks.some((m) => m.kind === 'bolus') && (
          <View style={s.legendItem}><View style={[s.swatch, { backgroundColor: p.insulin }]} /><Text style={[s.legendText, { color: p.inkSoft }]}>Bolus</Text></View>
        )}
        {marks.some((m) => m.kind !== 'bolus') && (
          <View style={s.legendItem}><View style={[s.swatch, { borderWidth: 1.5, borderColor: p.ink }]} /><Text style={[s.legendText, { color: p.inkSoft }]}>Logged</Text></View>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, minHeight: 32 },
  title: { fontSize: 15, fontWeight: '600', letterSpacing: 0 },
  seg: { flexDirection: 'row', borderRadius: 999, padding: 3 },
  segBtn: { minWidth: 40, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, alignItems: 'center' },
  segOn: { shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } },
  segText: { fontSize: 13, fontWeight: '700' },
  legend: { flexDirection: 'row', gap: 16, marginTop: 10, marginBottom: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 9, height: 9, borderRadius: 5 },
  legendText: { fontSize: 12, fontWeight: '600' },
});
