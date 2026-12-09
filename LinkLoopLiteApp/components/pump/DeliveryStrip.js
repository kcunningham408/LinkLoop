/**
 * DeliveryStrip — Insulin delivery timeline aligned to the glucose
 * chart window above it.
 *
 * Basal renders as a stepped band: one block per delivered segment,
 * height scaled to the highest rate in the window. Bolus events render
 * as droplet markers (a circle with a pointed top) labeled with units
 * underneath.
 *
 * Label discipline (Kc, 2026-11-29: the bottom labels were garbled
 * overlapping raw floats): every number goes through pumpFormat, rate
 * and bolus labels are de-collided greedily so two labels never print
 * on top of each other, and the bottom row is a real time axis with
 * five evenly spaced clock labels for the window.
 *
 * Honesty rule (Phase 0 matrix, element 5): when a window has no
 * segment-level data, this component renders nothing and the Pump
 * screen shows daily totals text instead. It never invents a timeline
 * from aggregates.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect, Text as SvgText } from 'react-native-svg';
import TYPE from '../../config/typography';
import { deliverySummaryText } from '../../config/deliverySummary';
import { fmtRate, fmtUnits } from '../../services/pump/pumpFormat';

import { T, themed } from '../../config/themeMap';
const STRIP_H = 82;
const BAND_TOP = 6;
const BAND_MAX_H = 30;
const RATE_LABEL_Y = BAND_TOP + BAND_MAX_H + 13;
const BOLUS_LABEL_Y = RATE_LABEL_Y + 14;
const AXIS_LABEL_Y = STRIP_H - 3;
// Minimum horizontal distance between two printed labels in a row.
const RATE_LABEL_GAP = 52;
const BOLUS_LABEL_GAP = 32;

function fmtHourTick(ms) {
  const d = new Date(ms);
  let h = d.getHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h} ${ap}`;
}

export default function DeliveryStrip({
  basalSegments = [],
  bolusEvents = [],
  windowStart,
  windowEnd,
  width = 340,
  accent = '#BFE28E',
  insetLeft = 0,
  insetRight = 0,
  hideCaption = false,
  windowLabel = 'this window',
}) {
  const startMs = windowStart ? new Date(windowStart).getTime() : null;
  const endMs = windowEnd ? new Date(windowEnd).getTime() : null;

  const model = useMemo(() => {
    if (startMs == null || endMs == null || endMs <= startMs) return null;
    const span = endMs - startMs;
    // Optional insets align the strip's plot range with a chart
    // rendered above it (Home's combined card passes GlucoseChart's
    // padding), so both share one clock timeline edge to edge.
    const plotW = Math.max(10, width - insetLeft - insetRight);
    const x = (ms) => insetLeft + ((ms - startMs) / span) * plotW;

    const segs = (basalSegments || [])
      .map((s) => ({
        start: new Date(s.start).getTime(),
        end: new Date(s.end).getTime(),
        rate: s.rate,
      }))
      .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > startMs && s.start < endMs);
    if (segs.length === 0) return null;

    const maxRate = Math.max(...segs.map((s) => s.rate), 0.1);
    const blocks = segs.map((s) => {
      const x0 = Math.max(insetLeft, x(Math.max(s.start, startMs)));
      const x1 = Math.min(insetLeft + plotW, x(Math.min(s.end, endMs)));
      const h = Math.max(3, (s.rate / maxRate) * BAND_MAX_H);
      return { x: x0, w: Math.max(2, x1 - x0), h, rate: s.rate, mid: (x0 + x1) / 2, wide: x1 - x0 > 44 };
    });

    const boluses = (bolusEvents || [])
      .map((b) => ({ ms: new Date(b.timestamp).getTime(), units: b.units }))
      .filter((b) => Number.isFinite(b.ms) && b.ms >= startMs && b.ms <= endMs)
      .map((b) => ({ x: Math.max(insetLeft + 8, Math.min(insetLeft + plotW - 8, x(b.ms))), units: b.units }));

    // De-collide labels greedily, left to right: a label prints only
    // when it clears the previous printed label by the row's gap, so
    // labels can never overlap no matter how dense the data is. The
    // markers/blocks themselves always render; only text is thinned.
    // Basal labels: Control-IQ changes rate every few minutes, so
    // per-segment labels almost never qualify on width. Merge
    // consecutive segments of equal rate into runs and label the
    // runs instead — t:connect prints the prevailing rate across
    // the day the same way. Labels are edge-clamped so they never
    // clip, then de-collided greedily so they never overlap.
    const runs = [];
    for (const b of blocks) {
      const key = fmtRate(b.rate);
      const last = runs[runs.length - 1];
      if (last && last.key === key) {
        last.endX = b.x + b.w;
      } else {
        runs.push({ key, rate: b.rate, startX: b.x, endX: b.x + b.w });
      }
    }
    let lastRateX = -Infinity;
    const rateLabels = runs
      .map((r) => {
        const text = `${fmtRate(r.rate)} u/hr`;
        const halfW = text.length * 2.7;
        const mid = Math.max(insetLeft + halfW, Math.min(insetLeft + plotW - halfW, (r.startX + r.endX) / 2));
        if (mid - lastRateX < RATE_LABEL_GAP) return null;
        lastRateX = mid;
        return { x: mid, text };
      })
      .filter(Boolean);

    let lastBolusX = -Infinity;
    const bolusLabels = boluses
      .map((b) => {
        const text = `${fmtUnits(b.units)}u`;
        const halfW = text.length * 2.7;
        const lx = Math.max(insetLeft + halfW, Math.min(insetLeft + plotW - halfW, b.x));
        if (lx - lastBolusX < BOLUS_LABEL_GAP) return null;
        lastBolusX = lx;
        return { x: lx, text };
      })
      .filter(Boolean);

    // Five evenly spaced clock ticks across the window.
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      x: insetLeft + f * plotW,
      anchor: f === 0 ? 'start' : f === 1 ? 'end' : 'middle',
      text: fmtHourTick(startMs + f * span),
    }));

    return { blocks, boluses, rateLabels, bolusLabels, ticks };
  }, [basalSegments, bolusEvents, startMs, endMs, width, insetLeft, insetRight]);

  if (!model) return null;

  const a11yText = deliverySummaryText(basalSegments, bolusEvents, windowStart, windowEnd, windowLabel);

  return (
    <View
      style={styles.wrap}
      accessible={!!a11yText}
      accessibilityRole={a11yText ? 'summary' : undefined}
      accessibilityLabel={a11yText || undefined}
    >
      {hideCaption ? null : <Text style={styles.caption}>Insulin delivery</Text>}
      <Svg width={width} height={STRIP_H}>
        {model.blocks.map((b, i) => (
          <Rect
            key={`basal-${i}`}
            x={b.x}
            y={BAND_TOP + (BAND_MAX_H - b.h)}
            width={b.w}
            height={b.h}
            fill={accent}
            opacity={0.45}
            rx={1}
          />
        ))}
        {model.rateLabels.map((l, i) => (
          <SvgText
            key={`rate-${i}`}
            x={l.x}
            y={RATE_LABEL_Y}
            fontSize={9}
            fill={T("rgba(255,255,255,0.75)", 'text')}
            textAnchor="middle"
          >
            {l.text}
          </SvgText>
        ))}
        {model.boluses.map((b, i) => (
          <Path
            key={`drop-${i}`}
            d={`M ${b.x} ${BAND_TOP + 2} C ${b.x + 5} ${BAND_TOP + 10}, ${b.x + 4} ${BAND_TOP + 16}, ${b.x} ${BAND_TOP + 16} C ${b.x - 4} ${BAND_TOP + 16}, ${b.x - 5} ${BAND_TOP + 10}, ${b.x} ${BAND_TOP + 2} Z`}
            fill={T("#A8D97C", 'text')}
          />
        ))}
        {model.bolusLabels.map((l, i) => (
          <SvgText
            key={`units-${i}`}
            x={l.x}
            y={BOLUS_LABEL_Y}
            fontSize={9}
            fill={T("#FFFFFF", 'text')}
            textAnchor="middle"
          >
            {l.text}
          </SvgText>
        ))}
        {model.ticks.map((t, i) => (
          <SvgText
            key={`tick-${i}`}
            x={t.x}
            y={AXIS_LABEL_Y}
            fontSize={8.5}
            fill={T("rgba(255,255,255,0.45)", 'text')}
            textAnchor={t.anchor}
          >
            {t.text}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  wrap: { marginTop: 4 },
  caption: {
    fontSize: TYPE.xs,
    fontWeight: TYPE.semibold,
    color: 'rgba(255,255,255,0.48)',
    textTransform: 'uppercase',
    letterSpacing: 2,
    marginBottom: 2,
  },
}));
