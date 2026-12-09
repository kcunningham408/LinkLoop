/**
 * TodayParts — the building blocks of the Today screen, in the
 * ivory/night design language (config/design.js).
 *
 * Rules these enforce: an active alert is the only thing above the
 * status card; glucose and pump sit together, each with its own
 * timestamp; zone color appears only where glucose state is the
 * meaning; stale data is dimmed with its age shown; time in range is
 * the hero metric.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { ZONE_WORD, windowMean, zoneColor, zoneFor } from '../../config/design';
import { displayGlucose, UNIT_LABELS } from '../../config/units';

/**
 * Floating surface: an ambient shadow (optionally tinted by `glow`) over a
 * tight contact shadow, a light top sheen and a hairline edge. Two nested
 * shadow layers are what make it read as lifted off the canvas.
 */
export function Float({ p, radius = 28, depth = 1, glow, colors, style, innerStyle, children }) {
  const night = p.mode === 'night';
  const ink = night ? '#000' : '#2A2112';
  const bg = colors ? colors[colors.length - 1] : p.surface;
  const sheen = colors || night
    ? ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0)']
    : ['rgba(255,255,255,0.95)', 'rgba(255,255,255,0)'];
  return (
    <View
      style={[{
        borderRadius: radius,
        backgroundColor: bg,
        shadowColor: glow || ink,
        shadowOpacity: glow ? 0.32 : night ? 0.55 : 0.17,
        shadowRadius: 26 * depth,
        shadowOffset: { width: 0, height: 16 * depth },
      }, style]}
    >
      <View
        style={{
          borderRadius: radius,
          backgroundColor: bg,
          shadowColor: ink,
          shadowOpacity: night ? 0.6 : 0.14,
          shadowRadius: 5 * depth,
          shadowOffset: { width: 0, height: 2 * depth },
        }}
      >
        <View
          style={[{
            borderRadius: radius,
            overflow: 'hidden',
            backgroundColor: bg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors ? 'rgba(255,255,255,0.10)' : p.line,
          }, innerStyle]}
        >
          {colors ? (
            <LinearGradient colors={colors} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
          ) : null}
          <LinearGradient colors={sheen} style={styles.sheen} pointerEvents="none" />
          {children}
        </View>
      </View>
    </View>
  );
}

/** Surface kept as the default floating card. */
export function Surface({ p, style, children }) {
  return <Float p={p} style={style}>{children}</Float>;
}

/** Springy press feedback: the element sinks toward the canvas. */
export function PressScale({ onPress, onLongPress, style, children, ...rest }) {
  const v = useRef(new Animated.Value(1)).current;
  const to = (n) => Animated.spring(v, { toValue: n, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} onPressIn={() => to(0.97)} onPressOut={() => to(1)} {...rest}>
      <Animated.View style={[{ transform: [{ scale: v }] }, style]}>{children}</Animated.View>
    </Pressable>
  );
}

/** The glucose half of the status card. */
export function GlucoseBlock({
  p, value, display, unitLabel, zone, arrow, trendLabel, deltaText,
  ageText, dim, ageStale, extraLine, onPress, onLongPress, a11y, loading, emptyText,
}) {
  const color = zoneColor(p, zone);
  // A new reading eases in instead of snapping (skipped for Reduce Motion).
  const pop = useRef(new Animated.Value(1)).current;
  const lastShown = useRef(display);
  useEffect(() => {
    if (lastShown.current === display) return undefined;
    lastShown.current = display;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled || reduce) return;
      pop.setValue(0);
      Animated.spring(pop, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 7 }).start();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [display, pop]);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityHint="Opens glucose details. Long press to share"
      style={styles.glucose}
    >
      <View style={styles.rowBetween}>
        <Text style={[styles.label, { color: p.ink }]}>Glucose</Text>
        {value != null && (
          <Text style={[styles.meta, { color: ageStale ? p.high : p.inkSoft }]}>{ageText}</Text>
        )}
      </View>
      {value != null ? (
        <>
          <Animated.View style={[styles.numberRow, dim && { opacity: 0.5 }, { opacity: dim ? 0.5 : pop.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }), transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }]}>
            <Text style={[styles.number, { color: p.ink }]} maxFontSizeMultiplier={1} accessibilityElementsHidden>{display}</Text>
            <Text style={[styles.arrow, { color }]} accessibilityElementsHidden>{arrow}</Text>
            <Text style={[styles.unit, { color: p.inkSoft }]}>{unitLabel}</Text>
          </Animated.View>
          <Text style={[styles.zoneLine, { color: p.inkSoft }]} numberOfLines={2}>
            <Text style={{ color, fontWeight: '700' }}>{ZONE_WORD[zone] || ''}</Text>
            {trendLabel ? `  ·  ${trendLabel}` : ''}
            {deltaText ? `  ·  ${deltaText}` : ''}
          </Text>
          {extraLine ? <Text style={[styles.extra, { color: p.inkSoft }]}>{extraLine}</Text> : null}
        </>
      ) : (
        <Text style={[styles.empty, { color: p.inkSoft }]}>{loading ? 'Loading your latest reading…' : emptyText}</Text>
      )}
    </Pressable>
  );
}

/**
 * Averages: three raised tiles (3h, 12h, 24h) and a track showing where the
 * 24h average sits against the user's own low/high. Only real readings feed it.
 */
export function AveragesCard({ p, stats, low, high, fmt, unitLabel }) {
  const day = stats.find((x) => x.hours === 24)?.data || null;
  if (!stats.some((x) => x.data)) return null;
  const lo = Math.min(low - 30, day ? day.min : low);
  const hi = Math.max(high + 40, day ? day.max : high);
  const pos = (v) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  const lowF = pos(low);
  const highF = pos(high);
  const avgF = day ? pos(day.mean) : null;
  const TRACK_W = 100; // percent
  return (
    <Float p={p} style={styles.tir} innerStyle={{ padding: 22 }}>
      <View style={styles.rowBetween}>
        <Text style={[styles.label, { color: p.ink }]}>Average</Text>
        <Text style={[styles.meta, { color: p.inkSoft }]}>{unitLabel}</Text>
      </View>
      <View style={styles.tiles}>
        {stats.map((x) => {
          const z = x.data ? zoneFor(x.data.mean, low, high) : null;
          return (
            <Float key={x.hours} p={p} radius={20} depth={0.55} style={{ flex: 1 }} innerStyle={styles.tile}>
              <Text style={[styles.tileValue, { color: x.data ? zoneColor(p, z) : p.inkFaint }]} numberOfLines={1} adjustsFontSizeToFit>
                {x.data ? fmt(x.data.mean) : '—'}
              </Text>
              <Text style={[styles.tileLabel, { color: p.inkSoft }]}>{x.hours}h</Text>
            </Float>
          );
        })}
      </View>
      {day ? (
        <View style={styles.trackWrap} accessible accessibilityLabel={`24 hour average ${fmt(day.mean)}, range ${fmt(day.min)} to ${fmt(day.max)}`}>
          <View style={[styles.trackShadow, { shadowColor: p.mode === 'night' ? '#000' : '#2A2112' }]}>
            <LinearGradient
              colors={[p.low, p.low, p.inRange, p.inRange, p.high, p.high]}
              locations={[0, Math.max(0, lowF - 0.001), lowF, Math.max(lowF, highF - 0.001), highF, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.track}
            />
            <View style={[styles.trackVeil, { backgroundColor: p.surface, opacity: 0.55 }]} />
          </View>
          <View
            pointerEvents="none"
            style={[
              styles.marker,
              { left: `${avgF * TRACK_W}%`, backgroundColor: p.mode === 'night' ? '#F5F0E6' : '#FFFFFF', borderColor: zoneColor(p, zoneFor(day.mean, low, high)), shadowColor: p.mode === 'night' ? '#000' : '#2A2112' },
            ]}
          />
          <View style={styles.trackLabels}>
            <Text style={[styles.tileLabel, styles.labelAt, { left: `${lowF * 100}%`, marginLeft: -12, color: p.inkFaint }]}>{fmt(low)}</Text>
            <Text style={[styles.tileLabel, { alignSelf: 'center', color: p.inkSoft }]}>{`${fmt(day.min)} – ${fmt(day.max)}`}</Text>
            <Text style={[styles.tileLabel, styles.labelAt, { right: `${(1 - highF) * 100}%`, marginRight: -14, color: p.inkFaint }]}>{fmt(high)}</Text>
          </View>
        </View>
      ) : null}
    </Float>
  );
}

/** Averages straight from a readings array (3h / 12h / 24h back from the newest reading). */
export function AveragesPanel({ p, readings, low, high, unit }) {
  const stamps = (readings || []).map((r) => new Date(r.timestamp).getTime()).filter(Number.isFinite);
  const anchor = stamps.length ? Math.max(...stamps) : Date.now();
  const stats = [3, 12, 24].map((hours) => ({ hours, data: windowMean(readings, anchor, hours) }));
  return (
    <AveragesCard
      p={p}
      stats={stats}
      low={low}
      high={high}
      fmt={(v) => displayGlucose(v, unit)}
      unitLabel={UNIT_LABELS[unit] || UNIT_LABELS.mgdl}
    />
  );
}

/** The only thing allowed above the status card. */
export function AlertBanner({ p, title, message, severity, ackedBy, ackedMore, canClaim, claimBusy, onClaim, onOpen, onClear, clearBusy }) {
  const edge = severity === 'critical' ? p.low : severity === 'urgent' ? p.high : p.ink;
  return (
    <Float p={p} radius={22} depth={0.8} innerStyle={styles.alert}>
      <View style={[styles.alertEdge, { backgroundColor: edge }]} />
      <View style={{ flex: 1, paddingLeft: 14 }}>
        <Text style={[styles.alertTitle, { color: p.ink }]} numberOfLines={2}>{title}</Text>
        {message ? <Text style={[styles.alertMsg, { color: p.inkSoft }]} numberOfLines={3}>{message}</Text> : null}
        {ackedBy ? (
          <View style={styles.ackRow}>
            <Ionicons name="checkmark-circle" size={18} color={p.inRange} />
            <Text style={[styles.ackText, { color: p.ink }]}>{ackedBy} has it{ackedMore ? ` (+${ackedMore})` : ''}</Text>
          </View>
        ) : canClaim ? (
          <Pressable
            onPress={onClaim}
            disabled={claimBusy}
            accessibilityRole="button"
            accessibilityLabel="I've got this. Lets the circle know you're handling it"
            style={[styles.claim, { backgroundColor: p.ink, opacity: claimBusy ? 0.6 : 1 }]}
          >
            <Text style={[styles.claimText, { color: p.inkOnInk }]}>{claimBusy ? 'Sending…' : "I've got this"}</Text>
          </Pressable>
        ) : null}
        <View style={styles.alertActions}>
          <Pressable onPress={onOpen} hitSlop={8} accessibilityRole="button">
            <Text style={[styles.alertLink, { color: p.ink }]}>View alerts</Text>
          </Pressable>
          {onClear ? (
            <Pressable
              onPress={onClear}
              disabled={clearBusy}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear this alert. Marks it resolved and removes it from this screen"
              style={[styles.clearBtn, { borderColor: p.line, opacity: clearBusy ? 0.6 : 1 }]}
            >
              <Text style={[styles.clearText, { color: p.ink }]}>{clearBusy ? 'Clearing…' : 'Clear'}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Float>
  );
}

/** Floating rows (Care hub, Mood & notes ...), each its own raised card. */
export function RowList({ p, rows }) {
  return (
    <View style={{ gap: 12 }}>
      {rows.map((r) => (
        <PressScale key={r.key} onPress={r.onPress} accessibilityRole="button" accessibilityLabel={r.a11y || r.title}>
          <Float p={p} radius={24} depth={0.7} innerStyle={styles.row}>
            <LinearGradient
              colors={p.mode === 'night' ? ['#3A362B', '#26231B'] : ['#FFFFFF', '#EFE9DA']}
              style={[styles.rowIcon, { shadowColor: p.mode === 'night' ? '#000' : '#2A2112' }]}
            >
              <Ionicons name={r.icon} size={21} color={p.ink} />
            </LinearGradient>
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={[styles.rowTitle, { color: p.ink }]}>{r.title}</Text>
              {r.sub ? <Text style={[styles.rowSub, { color: p.inkSoft }]}>{r.sub}</Text> : null}
            </View>
            <Ionicons name="chevron-forward" size={18} color={p.inkFaint} />
          </Float>
        </PressScale>
      ))}
    </View>
  );
}

/** Quick-log buttons: quiet, ink on surface. */
export function LogRow({ p, items }) {
  return (
    <View style={styles.logRow}>
      {items.map((it) => (
        <PressScale key={it.key} onPress={it.onPress} accessibilityRole="button" accessibilityLabel={`Log ${it.label}`} style={{ flex: 1 }}>
          <Float p={p} radius={22} depth={0.6} innerStyle={styles.logBtn}>
            <Ionicons name={it.icon} size={22} color={p.ink} />
            <Text style={[styles.logLabel, { color: p.ink }]}>{it.label}</Text>
          </Float>
        </PressScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  glucose: { paddingHorizontal: 22, paddingTop: 22, paddingBottom: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 16, fontWeight: '600', letterSpacing: -0.1 },
  meta: { fontSize: 14, fontWeight: '500', flexShrink: 1, textAlign: 'right' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 4 },
  number: { fontSize: 88, lineHeight: 94, fontWeight: '600', letterSpacing: -4.5 },
  arrow: { fontSize: 44, fontWeight: '600', marginLeft: 10 },
  unit: { fontSize: 17, fontWeight: '500', marginLeft: 10 },
  zoneLine: { fontSize: 18, marginTop: 0 },
  extra: { fontSize: 15, marginTop: 4 },
  empty: { fontSize: 17, marginTop: 14, marginBottom: 6 },

  sheen: { position: 'absolute', top: 0, left: 0, right: 0, height: '45%' },
  tir: {},
  tiles: { flexDirection: 'row', gap: 12, marginTop: 16 },
  tile: { paddingVertical: 14, alignItems: 'center' },
  tileValue: { fontSize: 30, fontWeight: '700', letterSpacing: -1, maxWidth: '100%' },
  tileLabel: { fontSize: 13, fontWeight: '600', marginTop: 2 },
  trackWrap: { marginTop: 22, justifyContent: 'center' },
  trackShadow: { height: 14, borderRadius: 7, shadowOpacity: 0.16, shadowRadius: 6, shadowOffset: { width: 0, height: 4 } },
  track: { height: 14, borderRadius: 7, opacity: 0.9 },
  trackVeil: { ...StyleSheet.absoluteFillObject, borderRadius: 7 },
  marker: { position: 'absolute', top: -5, width: 24, height: 24, borderRadius: 12, marginLeft: -12, borderWidth: 4, shadowOpacity: 0.35, shadowRadius: 7, shadowOffset: { width: 0, height: 5 } },
  trackLabels: { height: 18, marginTop: 14, justifyContent: 'center' },
  labelAt: { position: 'absolute', top: 0, marginTop: 0 },

  alert: { flexDirection: 'row', paddingVertical: 16, paddingRight: 16, paddingLeft: 0 },
  alertEdge: { width: 5, alignSelf: 'stretch' },
  alertTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.2 },
  alertMsg: { fontSize: 15, lineHeight: 21, marginTop: 4 },
  ackRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  ackText: { fontSize: 16, fontWeight: '600' },
  claim: { alignSelf: 'flex-start', marginTop: 12, paddingHorizontal: 20, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  claimText: { fontSize: 16, fontWeight: '700' },
  alertLink: { fontSize: 15, fontWeight: '600', marginTop: 12, textDecorationLine: 'underline' },
  alertActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  clearBtn: { marginTop: 12, paddingHorizontal: 16, minHeight: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  clearText: { fontSize: 14, fontWeight: '700' },

  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: 68 },
  rowIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 4 } },
  rowTitle: { fontSize: 17, fontWeight: '600', letterSpacing: -0.1 },
  rowSub: { fontSize: 14, marginTop: 1 },

  logRow: { flexDirection: 'row', gap: 12 },
  logBtn: { minHeight: 74, alignItems: 'center', justifyContent: 'center', gap: 6 },
  logLabel: { fontSize: 15, fontWeight: '600' },
});
