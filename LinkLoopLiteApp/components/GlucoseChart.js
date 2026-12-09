/**
 * GlucoseChart — Real SVG line chart for glucose readings.
 *
 * Features:
 *  - Smooth curved line (cubic bezier)
 *  - Gradient fill under the line
 *  - Threshold bands (low, in-range, high)
 *  - Dot at most recent reading
 *  - Time labels on X-axis
 *  - Responsive to container width
 */

import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { displayGlucose, UNIT_LABELS } from '../config/units';
import Svg, { Circle, Defs, Path, Rect, Stop, LinearGradient as SVGGradient, Line as SvgLine, Text as SvgText } from 'react-native-svg';

import { T, themed } from '../config/themeMap';
const PADDING = { top: 20, right: 16, bottom: 32, left: 42 };

export default function GlucoseChart({
  readings = [],
  width = 340,
  height = 200,
  lowThreshold = 70,
  highThreshold = 180,
  unit = 'mgdl',
  accentColor = '#5EA8E8',
  windowStart = null,
  windowEnd = null,
  hideAxis = false,
}) {
  const chartW = width - PADDING.left - PADDING.right;
  const chartH = height - PADDING.top - PADDING.bottom;

  const [selectedIdx, setSelectedIdx] = useState(null);

  // Sort readings by timestamp ascending
  const sorted = useMemo(() => {
    return [...readings]
      .filter(r => r.value && r.timestamp)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }, [readings]);

  // Y-axis range: 40 – 300 mg/dL
  const Y_MIN = 40;
  const Y_MAX = 300;

  const yScale = (val) => {
    const clamped = Math.max(Y_MIN, Math.min(Y_MAX, val));
    return PADDING.top + chartH - ((clamped - Y_MIN) / (Y_MAX - Y_MIN)) * chartH;
  };

  // X is CLOCK TIME over the chart window, never index spacing, so
  // this chart can sit directly over a DeliveryStrip on the same
  // window and the two read as one chart (Kc, 2026-11-29). Callers
  // pass windowStart/windowEnd when they own the window (Home's
  // combined card); otherwise the window is the readings' own span.
  const winStartMs = windowStart ? new Date(windowStart).getTime() : (sorted.length ? new Date(sorted[0].timestamp).getTime() : 0);
  const winEndMs = windowEnd ? new Date(windowEnd).getTime() : (sorted.length ? new Date(sorted[sorted.length - 1].timestamp).getTime() : 1);
  const xScale = (ms) => {
    const span = winEndMs - winStartMs;
    if (!(span > 0)) return PADDING.left + chartW / 2;
    const f = Math.max(0, Math.min(1, (ms - winStartMs) / span));
    return PADDING.left + f * chartW;
  };

  // Build smooth bezier path
  const points = useMemo(() => sorted.map((r) => ({
    x: xScale(new Date(r.timestamp).getTime()),
    y: yScale(r.value),
    value: r.value,
    time: new Date(r.timestamp),
  })), [sorted]);

  // Catmull-Rom to cubic bezier for smooth curves
  const buildCurvePath = (pts) => {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

    let d = `M ${pts[0].x} ${pts[0].y}`;

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(i + 2, pts.length - 1)];

      const tension = 0.3;
      const cp1x = p1.x + (p2.x - p0.x) * tension;
      const cp1y = p1.y + (p2.y - p0.y) * tension;
      const cp2x = p2.x - (p3.x - p1.x) * tension;
      const cp2y = p2.y - (p3.y - p1.y) * tension;

      d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
    }
    return d;
  };

  const linePath = useMemo(() => buildCurvePath(points), [points]);

  // Fill path (close to bottom of chart)
  const fillPath = useMemo(() => {
    if (points.length === 0) return '';
    const bottomY = PADDING.top + chartH;
    return linePath + ` L ${points[points.length - 1].x},${bottomY} L ${points[0].x},${bottomY} Z`;
  }, [linePath, points]);

  // Time labels — five evenly spaced clock ticks across the window,
  // edge labels anchored start/end so they never clip. Hidden in the
  // combined Home card, where the DeliveryStrip prints the one axis.
  const timeLabels = useMemo(() => {
    if (hideAxis || sorted.length < 2) return [];
    const spanMs = winEndMs - winStartMs;
    const hourOnly = spanMs > 6 * 3600000;
    const fmt = (ms) =>
      hourOnly
        ? new Date(ms).toLocaleTimeString([], { hour: 'numeric' })
        : new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      x: PADDING.left + f * chartW,
      label: fmt(winStartMs + f * spanMs),
      anchor: f === 0 ? 'start' : f === 1 ? 'end' : 'middle',
    }));
  }, [sorted, winStartMs, winEndMs, hideAxis]);

  // Color for a glucose value
  const dotColor = (val) => {
    if (val < lowThreshold) return T('#E5484D', 'text');
    if (val > highThreshold) return T('#E8890C', 'text');
    return accentColor;
  };

  if (sorted.length === 0) {
    return (
      <View style={[styles.empty, { width, height }]}>
        <Text style={styles.emptyEmoji}>📊</Text>
        <Text style={styles.emptyText}>No readings to chart</Text>
      </View>
    );
  }

  const lowY = yScale(lowThreshold);
  const highY = yScale(highThreshold);
  const lastPt = points[points.length - 1];

  // Tap-to-inspect: the overlay sits exactly over the plot area, so
  // locationX maps straight onto the trace. A tap (not a drag) keeps
  // the parent ScrollView scrolling normally.
  const selectedPt = selectedIdx != null && points[selectedIdx] ? points[selectedIdx] : null;
  const handleTap = (e) => {
    if (points.length === 0) return;
    // locationX is plot-relative; convert to clock time over the
    // window and pick the nearest reading to that moment.
    const lx = e.nativeEvent.locationX;
    const span = winEndMs - winStartMs;
    const target = span > 0 ? winStartMs + (lx / chartW) * span : 0;
    let idx = 0;
    let best = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(p.time.getTime() - target);
      if (d < best) { best = d; idx = i; }
    });
    setSelectedIdx((prev) => (prev === idx ? null : idx));
  };
  // Value badge sits ON the tapped point, like the t:connect bubble.
  const badgeLeft = selectedPt ? Math.max(0, Math.min(width - 40, selectedPt.x - 20)) : 0;
  const badgeTop = selectedPt ? Math.max(0, selectedPt.y - 20) : 0;

  return (
    <View style={{ width, height: hideAxis ? height : height + 28 }}>
      <Svg width={width} height={height}>
        <Defs>
          {/* Line gradient */}
          <SVGGradient id="lineGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={accentColor} stopOpacity="1" />
            <Stop offset="1" stopColor={accentColor} stopOpacity="0.6" />
          </SVGGradient>
          {/* Fill gradient */}
          <SVGGradient id="fillGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={accentColor} stopOpacity="0.18" />
            <Stop offset="1" stopColor={accentColor} stopOpacity="0.02" />
          </SVGGradient>
        </Defs>

        {/* In-range band */}
        <Rect
          x={PADDING.left}
          y={highY}
          width={chartW}
          height={lowY - highY}
          fill={accentColor}
          opacity={0.12}
        />

        {/* Threshold lines */}
        <SvgLine x1={PADDING.left} y1={highY} x2={PADDING.left + chartW} y2={highY}
          stroke={T("#E8890C", 'border')} strokeWidth={1} strokeDasharray="6,4" opacity={0.9} />
        <SvgLine x1={PADDING.left} y1={lowY} x2={PADDING.left + chartW} y2={lowY}
          stroke={T("#E5484D", 'border')} strokeWidth={1} strokeDasharray="6,4" opacity={0.9} />

        {/* Y-axis labels */}
        <SvgText x={PADDING.left - 6} y={highY + 4} fontSize={10} fill={T("#E8890C", 'text')} textAnchor="end" opacity={0.85}>
          {displayGlucose(highThreshold, unit)}
        </SvgText>
        <SvgText x={PADDING.left - 6} y={lowY + 4} fontSize={10} fill={T("#E5484D", 'text')} textAnchor="end" opacity={0.85}>
          {displayGlucose(lowThreshold, unit)}
        </SvgText>

        {/* Gradient fill under curve */}
        {fillPath ? <Path d={fillPath} fill="url(#fillGrad)" /> : null}

        {/* Main curve line */}
        <Path d={linePath} fill="none" stroke="url(#lineGrad)" strokeWidth={2.5} strokeLinecap="round" />

        {/* Data dots — every reading, colored by zone: the dotted
            trace from Kc's t:connect reference, over the line */}
        {points.map((pt, i) => {
          const isLast = i === points.length - 1;
          return (
            <Circle
              key={i}
              cx={pt.x}
              cy={pt.y}
              r={isLast ? 5 : 2}
              fill={dotColor(pt.value)}
              stroke={isLast ? T('#fff', 'border') : 'none'}
              strokeWidth={isLast ? 2 : 0}
            />
          );
        })}

        {/* Selected point marker (tap-to-inspect) */}
        {selectedPt && (
          <SvgLine x1={selectedPt.x} y1={PADDING.top} x2={selectedPt.x} y2={PADDING.top + chartH}
            stroke={T("#FFFFFF", 'border')} strokeWidth={1} opacity={0.55} />
        )}
        {selectedPt && (
          <Circle cx={selectedPt.x} cy={selectedPt.y} r={6.5}
            fill={dotColor(selectedPt.value)} stroke={T("#fff", 'border')} strokeWidth={2} />
        )}

        {/* Time labels */}
        {timeLabels.map((t, i) => (
          <SvgText
            key={i}
            x={t.x}
            y={height - 6}
            fontSize={9}
            fill={T("#999", 'text')}
            textAnchor={t.anchor}
          >
            {t.label}
          </SvgText>
        ))}
      </Svg>
      {/* Touch layer over the plot area only */}
      <Pressable
        style={{ position: 'absolute', left: PADDING.left, top: PADDING.top, width: chartW, height: chartH }}
        onPress={handleTap}
      />
      {selectedPt && (
        <View style={[styles.badgeWrap, { left: badgeLeft, top: badgeTop }]} pointerEvents="none">
          <View style={[styles.badge, { backgroundColor: dotColor(selectedPt.value) }]}>
            <Text style={[styles.badgeValue, { color: selectedPt.value < lowThreshold ? T('#FFFFFF', 'text') : T('#101214', 'text') }]}>
              {displayGlucose(selectedPt.value, unit)}
            </Text>
          </View>
          <Text style={styles.badgeTime}>
            {selectedPt.time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </Text>
        </View>
      )}
      <View style={[styles.legend, hideAxis && { display: 'none' }]}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: accentColor }]} />
          <Text style={styles.legendLabel}>In Range</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: T('#E5484D', 'background') }]} />
          <Text style={styles.legendLabel}>Low</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: T('#E8890C', 'background') }]} />
          <Text style={styles.legendLabel}>High</Text>
        </View>
      </View>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  empty: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#1A1D20' },
  emptyEmoji: { fontSize: 36, marginBottom: 8 },
  emptyText: { fontSize: 14, color: '#B0B0B0' },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendLabel: { fontSize: 10, color: 'rgba(255,255,255,0.50)' },
  badgeWrap: { position: 'absolute', width: 40, alignItems: 'center', zIndex: 5 },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)' },
  badgeValue: { fontSize: 14, fontWeight: '800' },
  badgeTime: { fontSize: 10, color: 'rgba(255,255,255,0.88)', marginTop: 3, backgroundColor: 'rgba(10,17,21,0.85)', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, overflow: 'hidden' },
}));
