/**
 * TimeInRangeCard — Time in Range summary for the past 24 hours.
 *
 * Shows the percent of readings inside the standard 70–180 mg/dL target
 * range (config/targetRange.js; alert thresholds are deliberately not
 * used here), the range itself, and a below / in range / above
 * breakdown bar. Prefers the below/above percents from the stats the
 * screens already load; when those are missing it computes the
 * breakdown from the readings array.
 */

import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import GlassCard from './GlassCard';
import TYPE from '../config/typography';
import { computeTimeInRange } from '../config/timeInRange';
import { TARGET_RANGE } from '../config/targetRange';
import { displayGlucose, UNIT_LABELS } from '../config/units';

import { themed } from '../config/themeMap';
const COLOR_BELOW = '#FF6B6B';
const COLOR_IN = '#9AA3AD';
const COLOR_ABOVE = '#FF9F43';

export default function TimeInRangeCard({
  stats = null,
  readings = [],
  unit = 'mgdl',
  accent = '#5EA8E8',
}) {
  const breakdown = useMemo(() => {
    const hasStatsBreakdown =
      stats &&
      typeof stats.timeBelow === 'number' &&
      typeof stats.timeAbove === 'number' &&
      typeof stats.timeInRange === 'number';
    if (hasStatsBreakdown) {
      // Server percents are not guaranteed integers; round here so a
      // float can never render verbatim (the computed path rounds too).
      return {
        pctBelow: Math.round(stats.timeBelow),
        pctInRange: Math.round(stats.timeInRange),
        pctAbove: Math.round(stats.timeAbove),
        count: stats.count || 0,
      };
    }
    const computed = computeTimeInRange(readings, TARGET_RANGE.low, TARGET_RANGE.high, 24);
    if (computed.count > 0) return computed;
    if (stats && typeof stats.timeInRange === 'number') {
      return { pctBelow: 0, pctInRange: Math.round(stats.timeInRange), pctAbove: 0, count: stats.count || 0 };
    }
    return null;
  }, [stats, readings]);

  if (!breakdown) return null;

  const rangeLabel = `${displayGlucose(TARGET_RANGE.low, unit)} to ${displayGlucose(TARGET_RANGE.high, unit)} ${UNIT_LABELS[unit] || UNIT_LABELS.mgdl} target`;
  const showBar = breakdown.pctBelow + breakdown.pctInRange + breakdown.pctAbove > 0;

  return (
    <GlassCard accent={accent}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Time in Range</Text>
          <Text style={styles.subtitle}>Past 24 hr</Text>
        </View>
        <View style={styles.pctWrap}>
          <Text style={[styles.pct, { color: COLOR_IN }]}>{breakdown.pctInRange}%</Text>
          <Text style={styles.pctLabel}>in range</Text>
        </View>
      </View>

      <Text style={styles.rangeLabel}>Target range {rangeLabel}</Text>

      {showBar && (
        <>
          <View style={styles.bar}>
            {breakdown.pctBelow > 0 && (
              <View style={[styles.barSeg, { backgroundColor: COLOR_BELOW, flex: breakdown.pctBelow }]} />
            )}
            {breakdown.pctInRange > 0 && (
              <View style={[styles.barSeg, { backgroundColor: COLOR_IN, flex: breakdown.pctInRange }]} />
            )}
            {breakdown.pctAbove > 0 && (
              <View style={[styles.barSeg, { backgroundColor: COLOR_ABOVE, flex: breakdown.pctAbove }]} />
            )}
          </View>
          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: COLOR_BELOW }]} />
              <Text style={styles.legendText}>Below {breakdown.pctBelow}%</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: COLOR_IN }]} />
              <Text style={styles.legendText}>In range {breakdown.pctInRange}%</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: COLOR_ABOVE }]} />
              <Text style={styles.legendText}>Above {breakdown.pctAbove}%</Text>
            </View>
          </View>
        </>
      )}

      {breakdown.count > 0 && (
        <Text style={styles.countLabel}>Based on {breakdown.count} readings</Text>
      )}
    </GlassCard>
  );
}

const styles = themed(StyleSheet.create({
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  title: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  subtitle: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', marginTop: 2 },
  pctWrap: { alignItems: 'flex-end' },
  pct: { fontSize: TYPE.h1, fontWeight: TYPE.extrabold, lineHeight: 36 },
  pctLabel: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', textTransform: 'uppercase', letterSpacing: 1 },
  rangeLabel: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.70)', marginTop: 10 },
  bar: { flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', marginTop: 14, backgroundColor: 'rgba(255,255,255,0.10)' },
  barSeg: { height: 12 },
  legendRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, flexWrap: 'wrap', gap: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.70)' },
  countLabel: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 10 },
}));
