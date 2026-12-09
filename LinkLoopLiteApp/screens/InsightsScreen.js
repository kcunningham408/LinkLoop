import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNavigation } from '@react-navigation/native';
import GlassCard from '../components/GlassCard';
import { AveragesPanel } from '../components/today/TodayParts';
import { useDesign } from '../context/ThemeContext';
import ScreenHeader from '../components/ScreenHeader';
import { SparkleStarsIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { glucoseUnitFor } from '../config/units';
import { glucoseAPI, insightsAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
const TIME_RANGES = [
  { label: '24h', hours: 24 },
  { label: '7 Days', hours: 168 },
];

const TYPE_COLORS = {
  success: { bg: T('#1E3422', 'text'), border: T('#9AA3AD', 'text'), badge: T('#9AA3AD', 'text') },
  warning: { bg: T('#2E1E34', 'text'), border: T('#CC2222', 'text'), badge: T('#CC2222', 'text') },
  alert:   { bg: T('#341E1E', 'text'), border: T('#CC2222', 'text'), badge: T('#CC2222', 'text') },
  info:    { bg: T('#1A1D20', 'text'), border: T('#B0B0B0', 'text'), badge: T('#B0B0B0', 'text') },
  streak:  { bg: T('#2E1E34', 'text'), border: T('#CC2222', 'text'), badge: T('#CC2222', 'text') },
};

const TYPE_LABELS = {
  success: '✅ Great',
  warning: '⚠️ Watch',
  alert: '🚨 Notable',
  info: 'ℹ️ Info',
  streak: '🔥 Streak',
};


function loopScoreColor(label) {
  if (label === 'Excellent' || label === 'Strong') return T('#9AA3AD', 'text');
  if (label === 'Steady') return T('#FFD166', 'text');
  return T('#FF8FA3', 'text');
}

function loopScoreA11y(data) {
  const b = data.breakdown || {};
  return `Loop Score ${data.score} out of 100, ${data.label || ''}. Time in range ${b.timeInRange?.value ?? 'unknown'} percent, steadiness CV ${b.steadiness?.value ?? 'unknown'} percent, ${b.lowsAvoided?.value ?? 'unknown'} low readings, ${b.logging?.value ?? 'unknown'} readings logged in the last 24 hours.`;
}

// Loop Score breakdown values arrive from the server unrounded (CV is
// naturally decimal); every pill renders an integer or an honest dash.
function fmtScorePct(v) {
  return v == null || !Number.isFinite(Number(v)) ? '—' : `${Math.round(Number(v))}%`;
}
function fmtScoreNum(v) {
  return v == null || !Number.isFinite(Number(v)) ? '—' : `${Math.round(Number(v))}`;
}

// Deterministic one-paragraph pattern from the weekly report — best and
// toughest days plus the TIR move vs last week. No AI text: this card
// must render instantly and offline of the AI budget.
function weeklyPatternText(report) {
  if (!report?.bestDay || !report?.toughestDay) return null;
  const { bestDay, toughestDay, trends } = report;
  if (bestDay.dayName === toughestDay.dayName) {
    return `${bestDay.dayName} is the only day with readings this week, at ${Math.round(bestDay.tir)}% in range. More days of data will sharpen this pattern.`;
  }
  let text = `${bestDay.dayName} was the strongest day at ${Math.round(bestDay.tir)}% in range; ${toughestDay.dayName} was the toughest at ${Math.round(toughestDay.tir)}%.`;
  if (trends && typeof trends.tirChange === 'number' && trends.tirChange !== 0) {
    text += ` Time in range is ${trends.tirChange > 0 ? 'up' : 'down'} ${Math.abs(Math.round(trends.tirChange))} points from last week.`;
  }
  return text;
}

export default function InsightsScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { p: designP } = useDesign();
  const { getAccent } = useTheme();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);
  const navigation = useNavigation();

  const [insights, setInsights] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedRange, setSelectedRange] = useState(24);
  const [expandedId, setExpandedId] = useState(null);
  const [tirStats, setTirStats] = useState(null);
  const [loopScore, setLoopScore] = useState(null);
  const [weeklyReport, setWeeklyReport] = useState(null);
  const [tirReadings, setTirReadings] = useState([]);

  const lowThreshold = user?.settings?.lowThreshold ?? 70;
  const highThreshold = user?.settings?.highThreshold ?? 180;
  const glucoseUnit = glucoseUnitFor(user);

  const loadInsights = useCallback(async () => {
    try {
      const data = await insightsAPI.getInsights(selectedRange);
      setInsights(data.insights || []);
      setSummary(data.summary || null);
      setLoadError(null);
    } catch (err) {
      setLoadError(err.message || 'Could not load insights');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedRange]);

  const loadLoopScore = useCallback(async () => {
    try {
      const data = await insightsAPI.getLoopScore();
      setLoopScore(data?.score != null ? data : null);
    } catch (err) {
      setLoopScore(null);
    }
  }, []);

  const loadWeeklyPattern = useCallback(async () => {
    try {
      const data = await insightsAPI.getWeeklyReport();
      setWeeklyReport(data?.report || null);
    } catch (err) {
      setWeeklyReport(null);
    }
  }, []);

  const loadTIR = useCallback(async () => {
    try {
      const [statsData, readingsData] = await Promise.allSettled([
        glucoseAPI.getStats(24),
        glucoseAPI.getReadings(24),
      ]);
      if (statsData.status === 'fulfilled') setTirStats(statsData.value);
      if (readingsData.status === 'fulfilled') setTirReadings(readingsData.value || []);
    } catch (err) {
      // Time in Range card simply stays hidden if glucose data is unavailable
    }
  }, []);

  useEffect(() => {
    loadTIR();
    loadLoopScore();
    loadWeeklyPattern();
  }, []);

  useEffect(() => {
    setLoading(true);
    loadInsights();
  }, [loadInsights]);

  const onRefresh = () => {
    haptic.light();
    setRefreshing(true);
    loadInsights();
    loadTIR();
    loadLoopScore();
    loadWeeklyPattern();
  };

  const alertCount = insights.filter(i => i.type === 'alert').length;
  const warningCount = insights.filter(i => i.type === 'warning').length;
  const successCount = insights.filter(i => i.type === 'success').length;

  return (
    <ScrollView
      style={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[accent]} />}
    >
      {/* Header */}
      <ScreenHeader
        title="Insights"
        icon={<SparkleStarsIcon size={26} tint={accent} />}
        subtitle="Patterns in your readings"
      />

      <View style={[styles.content, { paddingBottom: 90 + insets.bottom }]}>
        {/* Time Range Selector */}
        <FadeIn delay={80}>
        <View style={styles.rangeRow}>
          {TIME_RANGES.map(range => (
            <TouchableOpacity
              key={range.hours}
              style={[styles.rangeTab, selectedRange === range.hours && styles.rangeTabActive]}
              onPress={() => { haptic.selection(); setSelectedRange(range.hours); }}
            >
              <Text style={[styles.rangeTabText, selectedRange === range.hours && styles.rangeTabTextActive]}>
                {range.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        </FadeIn>

        {/* Averages */}
        {tirStats && tirStats.count > 0 && (
          <FadeIn delay={90}>
            <AveragesPanel p={designP} readings={tirReadings} low={lowThreshold} high={highThreshold} unit={glucoseUnit} />
          </FadeIn>
        )}

        {/* Loop Score (resurfaced from Home, Reinvention Cycle 1) */}
        {loopScore && (
          <FadeIn delay={95}>
            <GlassCard accent={accent} style={styles.loopScoreCard}>
              <View
                style={styles.loopScoreRow}
                accessible
                accessibilityRole="summary"
                accessibilityLabel={loopScoreA11y(loopScore)}
              >
                <View style={styles.loopScoreLeft}>
                  <Text style={[styles.loopScoreValue, { color: loopScoreColor(loopScore.label) }]}>
                    {Math.round(loopScore.score)}
                  </Text>
                  <Text style={styles.loopScoreMax}>/100</Text>
                </View>
                <View style={styles.loopScoreRight}>
                  <Text style={styles.loopScoreTitle}>LOOP SCORE · {(loopScore.label || '').toUpperCase()}</Text>
                  <Text style={styles.loopScoreWindow}>Last 24 hours</Text>
                  <View style={styles.loopScoreBreakdown}>
                    <View style={styles.loopScorePill}>
                      <Text style={styles.loopScorePillLabel}>TIR</Text>
                      <Text style={styles.loopScorePillValue}>{fmtScorePct(loopScore.breakdown?.timeInRange?.value ?? tirStats?.timeInRange)}</Text>
                    </View>
                    <View style={styles.loopScorePill}>
                      <Text style={styles.loopScorePillLabel}>STEADY · CV</Text>
                      <Text style={styles.loopScorePillValue}>{fmtScorePct(loopScore.breakdown?.steadiness?.value)}</Text>
                    </View>
                    <View style={styles.loopScorePill}>
                      <Text style={styles.loopScorePillLabel}>LOWS</Text>
                      <Text style={styles.loopScorePillValue}>{fmtScoreNum(loopScore.breakdown?.lowsAvoided?.value)}</Text>
                    </View>
                    <View style={styles.loopScorePill}>
                      <Text style={styles.loopScorePillLabel}>READINGS</Text>
                      <Text style={styles.loopScorePillValue}>{fmtScoreNum(loopScore.breakdown?.logging?.value)}</Text>
                    </View>
                  </View>
                </View>
              </View>
            </GlassCard>
          </FadeIn>
        )}

        {/* Weekly Pattern (resurfaced from Home, Reinvention Cycle 1) */}
        {weeklyPatternText(weeklyReport) && (
          <FadeIn delay={100}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => { haptic.light(); navigation.navigate('WeeklyReport'); }}
              accessibilityRole="button"
              accessibilityLabel={`Weekly pattern. ${weeklyPatternText(weeklyReport)} Tap for the full weekly report.`}
            >
              <GlassCard accent={accent} style={styles.patternCard}>
                <Text style={styles.patternLabel}>WEEKLY PATTERN</Text>
                <Text style={styles.patternText}>{weeklyPatternText(weeklyReport)}</Text>
                <Text style={styles.patternHint}>Tap for the full weekly report</Text>
              </GlassCard>
            </TouchableOpacity>
          </FadeIn>
        )}

        <FadeIn delay={stagger(2, 100)}>
        {/* Insights */}
        {(
          <>
            {/* Status Badges */}
            {insights.length > 0 && (
              <View style={styles.statusRow}>
                {alertCount > 0 && (
                  <View style={[styles.statusBadge, { backgroundColor: T('#2A1010', 'background') }]}>
                    <Text style={[styles.statusBadgeText, { color: T('#EF5350', 'text') }]}>🚨 {alertCount} Notable</Text>
                  </View>
                )}
                {warningCount > 0 && (
                  <View style={[styles.statusBadge, { backgroundColor: T('#2A1E10', 'background') }]}>
                    <Text style={[styles.statusBadgeText, { color: T('#FF8FA3', 'text') }]}>⚠️ {warningCount} Watch</Text>
                  </View>
                )}
                {successCount > 0 && (
                  <View style={[styles.statusBadge, { backgroundColor: T('#102A14', 'background') }]}>
                    <Text style={[styles.statusBadgeText, { color: T('#66BB6A', 'text') }]}>✅ {successCount} Great</Text>
                  </View>
                )}
              </View>
            )}

            {/* Insights List */}
            {loading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color={accent} />
                <Text style={styles.loadingText}>Analyzing your patterns...</Text>
              </View>
            ) : loadError ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyEmoji}>⚠️</Text>
                <Text style={styles.emptyTitle}>Could not load insights</Text>
                <Text style={styles.emptyText}>Check your connection and try again.</Text>
                <TouchableOpacity style={[styles.retryBtn, { backgroundColor: accent }]} onPress={() => { haptic.light(); loadInsights(); }}>
                  <Text style={styles.retryBtnText}>Try Again</Text>
                </TouchableOpacity>
              </View>
            ) : insights.length === 0 ? (
              <View style={styles.emptyState}>
                <SparkleStarsIcon size={50} tint={accent} />
                <Text style={styles.emptyTitle}>No insights yet</Text>
                <Text style={styles.emptyText}>Log glucose readings to see patterns.</Text>
              </View>
            ) : (
              insights.map((insight) => {
                const colors = TYPE_COLORS[insight.type] || TYPE_COLORS.info;
                const isExpanded = expandedId === insight.id;

                return (
                  <TouchableOpacity
                    key={insight.id}
                    onPress={() => { haptic.light(); setExpandedId(isExpanded ? null : insight.id); }}
                    activeOpacity={0.7}
                    style={{ marginBottom: 12 }}
                  >
                    <GlassCard accent={colors.border}>
                      <View style={styles.insightTop}>
                        <Text style={styles.insightIcon}>{insight.icon}</Text>
                        <View style={styles.insightBody}>
                          <View style={styles.insightTitleRow}>
                            <Text style={styles.insightTitle} numberOfLines={1}>{insight.title}</Text>
                            <View style={[styles.typeBadge, { backgroundColor: colors.badge + '20' }]}>
                              <Text style={[styles.typeBadgeText, { color: colors.badge }]} numberOfLines={1}>
                                {TYPE_LABELS[insight.type] || 'Info'}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.insightSummary}>{insight.summary}</Text>
                        </View>
                      </View>

                      {isExpanded && insight.detail && (
                        <View style={styles.insightDetail}>
                          <Text style={styles.insightDetailText}>{insight.detail}</Text>
                        </View>
                      )}

                      {insight.detail && (
                        <Text style={styles.expandHint}>{isExpanded ? 'Tap to collapse ▲' : 'Tap for details ▼'}</Text>
                      )}
                    </GlassCard>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}

        {/* Disclaimer */}
        <GlassCard style={{ marginTop: 10, marginBottom: 30 }}>
          <Text style={styles.disclaimerText}>
            💚  Insights are observations based on your data — not medical advice. Always work with your care team for health decisions.
          </Text>
        </GlassCard>
        </FadeIn>
      </View>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20 },


  // ── Feature Buttons ───────────────────────
  featureRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  featureBtn: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    paddingVertical: 16,
    paddingHorizontal: 6,
    borderWidth: 1,
  },
  featureBtnEmoji: { fontSize: 26, marginBottom: 6 },
  featureBtnLabel: { fontSize: TYPE.sm, fontWeight: TYPE.bold, marginBottom: 2 },
  featureBtnSub: { fontSize: 10, color: 'rgba(255,255,255,0.55)' },

  // ── Time Range ────────────────────────────
  rangeRow: { flexDirection: 'row', backgroundColor: 'rgba(26,29,32,0.75)', borderRadius: 20, padding: 4, marginBottom: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  rangeTab: { flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: 'center' },
  rangeTabActive: { backgroundColor: '#5EA8E8' },
  rangeTabText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.60)', fontWeight: TYPE.semibold },
  rangeTabTextActive: { color: '#101214' },

  // ── Tab Switcher ──────────────────────────
  tabRow: { flexDirection: 'row', backgroundColor: 'rgba(26,29,32,0.75)', borderRadius: 20, padding: 4, marginBottom: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  tab: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  tabActive: { backgroundColor: '#5EA8E8' },
  tabText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.60)', fontWeight: TYPE.bold },
  tabTextActive: { color: '#101214' },

  // ── Status Badges ─────────────────────────
  statusRow: { flexDirection: 'row', gap: 8, marginBottom: 18, flexWrap: 'wrap' },
  statusBadge: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20 },
  statusBadgeText: { fontSize: TYPE.sm, fontWeight: TYPE.bold },

  // ── Loading / Empty ───────────────────────
  loadingBox: { alignItems: 'center', paddingVertical: 30 },
  loadingText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.45)', marginTop: 15 },
  emptyState: { alignItems: 'center', paddingVertical: 50 },
  emptyEmoji: { fontSize: 60, marginBottom: 15 },
  emptyTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8 },
  emptyText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center', lineHeight: 22 },
  retryBtn: { marginTop: 20, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 24 },
  retryBtnText: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff' },
  retryBtn: { marginTop: 20, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 24 },
  retryBtnText: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff' },

  // ── Insight Cards ────────────────────────
  insightCard: { borderRadius: 20, padding: 18, marginBottom: 12, borderLeftWidth: 4 },
  insightTop: { flexDirection: 'row', alignItems: 'flex-start' },
  insightIcon: { fontSize: TYPE.h3, marginRight: 14 },
  insightBody: { flex: 1 },
  insightTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  insightTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', flex: 1, marginRight: 8 },
  typeBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12 },
  typeBadgeText: { fontSize: 11, fontWeight: TYPE.bold },
  insightSummary: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.60)', lineHeight: 21 },
  insightDetail: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)' },
  insightDetailText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', lineHeight: 20, fontStyle: 'italic' },
  expandHint: { fontSize: 11, color: 'rgba(255,255,255,0.35)', textAlign: 'center', marginTop: 10 },

  // ── AI Card ──────────────────────────────
  aiCard: { borderRadius: 16, padding: 18, marginBottom: 20 },
  aiCardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  aiCardIcon: { fontSize: TYPE.h3, marginRight: 8 },
  aiCardTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', flex: 1 },
  aiCardBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, fontSize: 11, fontWeight: TYPE.bold, color: '#5EA8E8', backgroundColor: '#23272C', overflow: 'hidden' },
  aiCardText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.60)', lineHeight: 22 },
  aiLoadingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  aiLoadingText: { fontSize: TYPE.sm, marginLeft: 10 },
  refreshButton: { alignSelf: 'center', marginTop: 14, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.10)', borderWidth: 1 },
  refreshButtonText: { fontSize: TYPE.md, fontWeight: TYPE.bold },
  updatedTimestamp: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.35)', textAlign: 'center', marginTop: 6, marginBottom: 4 },

  // ── Trends Tab ────────────────────────────
  trendsHeader: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, padding: 16, marginBottom: 16 },
  trendsHeaderIcon: { fontSize: 28, marginRight: 12 },
  trendsHeaderTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  trendsHeaderSub: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.45)', marginTop: 2 },
  trendsRefreshBtn: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.16)' },
  trendsRefreshText: { fontSize: TYPE.lg },

  // ── Trend Cards ───────────────────────────
  trendCard: { borderRadius: 20, padding: 18, marginBottom: 12, borderLeftWidth: 4 },
  trendTop: { flexDirection: 'row', alignItems: 'flex-start' },
  trendIcon: { fontSize: TYPE.h3, marginRight: 12 },
  trendBody: { flex: 1 },
  trendTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  trendTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', flex: 1, marginRight: 8 },
  categoryBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12 },
  categoryBadgeText: { fontSize: TYPE.xs, fontWeight: TYPE.bold, textTransform: 'capitalize' },
  trendMessage: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', lineHeight: 21 },

  // ── Loop Score ──────────────────────────
  loopScoreCard: { marginBottom: 20 },
  loopScoreRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  loopScoreLeft: { flexDirection: 'row', alignItems: 'baseline' },
  loopScoreValue: { fontSize: 40, fontWeight: TYPE.heavy ?? '800' },
  loopScoreMax: { color: 'rgba(255,255,255,0.4)', fontSize: 14, fontWeight: TYPE.semibold },
  loopScoreRight: { flex: 1 },
  loopScoreTitle: { color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: TYPE.bold, letterSpacing: 1, marginBottom: 2 },
  loopScoreWindow: { color: 'rgba(255,255,255,0.45)', fontSize: 11, marginBottom: 8 },
  loopScoreBreakdown: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  loopScorePill: { alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.08)' },
  loopScorePillLabel: { color: 'rgba(255,255,255,0.5)', fontSize: 9, fontWeight: TYPE.semibold },
  loopScorePillValue: { color: '#fff', fontSize: 11, fontWeight: TYPE.bold },

  // ── Weekly Pattern ──────────────────────
  patternCard: { marginBottom: 20 },
  patternLabel: { fontSize: TYPE.xs, fontWeight: TYPE.semibold, color: '#D6E6F2', letterSpacing: 2.4, marginBottom: 8 },
  patternText: { fontSize: TYPE.md, color: '#fff', fontWeight: TYPE.semibold, lineHeight: 21 },
  patternHint: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.45)', marginTop: 8, lineHeight: 16 },

  // ── Disclaimer ────────────────────────────
  disclaimerBox: { borderRadius: 20, paddingVertical: 14, paddingHorizontal: 16, marginTop: 10, marginBottom: 30, backgroundColor: 'rgba(26,29,32,0.75)' },
  disclaimerText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', lineHeight: 18, textAlign: 'center' },
}));
