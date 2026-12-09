import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator, RefreshControl, ScrollView, Share,
    StyleSheet, Text, TouchableOpacity, View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { BarChartIcon, HeartShieldIcon, RobotIcon, ShareIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { insightsAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
export default function WeeklyReportScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadReport = useCallback(async () => {
    try {
      const data = await insightsAPI.getWeeklyReport();
      setReport(data.report || null);
    } catch (err) {
      setReport(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { loadReport(); }, [loadReport]);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadReport(); };

  const shareReport = async () => {
    if (!report) return;
    haptic.medium();
    const tw = report.thisWeek;
    const trends = report.trends;
    let msg = `∞ LinkLoop — Weekly Report Card\n📅 ${report.userName}'s Week\n\n`;
    msg += `📊 ${tw.readingCount} readings\n`;
    msg += `📈 Avg: ${tw.avg} mg/dL\n`;
    msg += `🔻 ${tw.lowCount} lows · 🔺 ${tw.highCount} highs\n`;
    if (trends && Number.isFinite(trends.avgChange)) {
      msg += `\n${trends.avgChange > 0 ? '⬆️' : trends.avgChange < 0 ? '⬇️' : '➡️'} Avg ${trends.avgChange > 0 ? '+' : ''}${trends.avgChange} mg/dL vs last week\n`;
    }
    try { await Share.share({ message: msg }); } catch {}
  };

  const getTrendIcon = (val) => {
    if (val > 0) return '⬆️';
    if (val < 0) return '⬇️';
    return '➡️';
  };

  const getTrendColor = (val, goodDirection = 'up') => {
    if (val === 0) return T('#C8C8C8', 'text');
    if (goodDirection === 'up') return val > 0 ? T('#9AA3AD', 'text') : T('#CC2222', 'text');
    return val < 0 ? T('#9AA3AD', 'text') : T('#CC2222', 'text');
  };


  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 100 + insets.bottom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[accent]} tintColor={accent} />}
    >
      <ScreenHeader
        title="Weekly Report"
        icon={<BarChartIcon size={26} tint={accent} />}
        subtitle="Your glucose week at a glance"
      />

      <View style={styles.content}>
        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color={accent} />
            <Text style={styles.loadingText}>Generating your report...</Text>
          </View>
        ) : !report ? (
          <FadeIn delay={0}>
            <View style={styles.emptyState}>
              <BarChartIcon size={50} tint={accent} />
              <Text style={styles.emptyTitle}>No Report Yet</Text>
              <Text style={styles.emptyText}>
                Log glucose readings throughout the week to generate your personalized weekly report card!
              </Text>
            </View>
          </FadeIn>
        ) : (
          <>
            {/* Grade + AI Narrative (merged) */}
            <FadeIn delay={stagger(0, 80)}>
              <GlassCard accent={accent} glow>
                <View style={styles.gradeCard}>
                  <Text style={styles.gradeLabel}>{report.thisWeek.avg} mg/dL</Text>
                  <Text style={styles.gradeSub}>
                    Average · {report.thisWeek.readingCount} readings
                  </Text>
                  <Text style={styles.dateRange}>
                    {new Date(report.weekOf).toLocaleDateString([], { month: 'short', day: 'numeric' })} — {new Date(report.endDate).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </Text>
                  {report.aiNarrative && (
                    <View style={styles.narrativeInline}>
                      <View style={styles.narrativeIcon}><RobotIcon size={20} tint={accent} /></View>
                      <Text style={styles.narrativeText}>{report.aiNarrative}</Text>
                    </View>
                  )}
                </View>
              </GlassCard>
            </FadeIn>

            {/* Key Stats + Trends (merged) */}
            <FadeIn delay={stagger(1, 80)}>
              <GlassCard>
                <Text style={styles.sectionTitle}>This Week's Numbers</Text>
                <View style={styles.statsGrid}>
                  <StatBox label="Avg Glucose" value={`${report.thisWeek.avg}`} unit="mg/dL" color={T("#CC2222", 'text')} />
                  <StatBox label="Lows" value={`${report.thisWeek.lowCount}`} color={T("#CC2222", 'text')} />
                  <StatBox label="Highs" value={`${report.thisWeek.highCount}`} color={T("#CC2222", 'text')} />
                  <StatBox label="CV" value={`${report.thisWeek.cv}%`} color={T("#B0B0B0", 'text')} />
                  <StatBox label="Est. GMI" value={`${report.thisWeek.gmi}%`} color={accent} />
                </View>
                {report.trends && (
                  <>
                    <View style={styles.trendsDivider} />
                    <Text style={[styles.sectionTitle, { marginTop: 8 }]}>vs. Last Week</Text>
                    <View style={styles.trendsGrid}>
                      <TrendRow label="Avg Glucose" value={report.trends.avgChange} suffix=" mg/dL" good="down" />
                      <TrendRow label="Variability (CV)" value={report.trends.cvChange} suffix="%" good="down" />
                      <TrendRow label="Readings Logged" value={report.trends.readingsChange} suffix="" good="up" />
                    </View>
                  </>
                )}
              </GlassCard>
            </FadeIn>

            {/* Daily Breakdown */}
            {report.dailyBreakdown && report.dailyBreakdown.length > 0 && (
              <FadeIn delay={stagger(2, 80)}>
                <GlassCard>
                  <Text style={styles.sectionTitle}>Day by Day</Text>
                  {report.dailyBreakdown.map((day, i) => {
                    return (
                      <View key={day.date} style={[styles.dayRow, i < report.dailyBreakdown.length - 1 && styles.dayRowBorder]}>
                        <View style={styles.dayInfo}>
                          <Text style={styles.dayName}>
                            {day.dayName}
                          </Text>
                          <Text style={styles.dayDate}>{day.readingCount} readings</Text>
                        </View>
                        <View style={styles.dayStats}>
                          <Text style={styles.dayTir}>{day.avg}</Text>
                          <Text style={styles.dayAvg}>avg mg/dL</Text>
                        </View>
                      </View>
                    );
                  })}
                </GlassCard>
              </FadeIn>
            )}

            {/* Mood Summary */}
            {report.moodSummary && report.moodSummary.count > 0 && (
              <FadeIn delay={stagger(3, 80)}>
                <GlassCard>
                  <Text style={styles.sectionTitle}>Mood This Week</Text>
                  <View style={styles.moodRow}>
                    <Text style={styles.moodStat}>
                      {report.moodSummary.count} mood entries
                    </Text>
                    <Text style={styles.moodTop}>
                      Most frequent: {report.moodSummary.topMood}
                    </Text>
                  </View>
                </GlassCard>
              </FadeIn>
            )}

            {/* Coach experiments — things to try next week */}
            {report.experiments && report.experiments.length > 0 && (
              <FadeIn delay={stagger(4, 80)}>
                <GlassCard>
                  <Text style={styles.sectionTitle}>Try This Week</Text>
                  {report.experiments.map((exp, i) => (
                    <View key={exp.title} style={[styles.experimentRow, i < report.experiments.length - 1 && styles.experimentRowBorder]}>
                      <Text style={styles.experimentEmoji}>{exp.emoji}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.experimentTitle}>{exp.title}</Text>
                        <Text style={styles.experimentText}>{exp.text}</Text>
                      </View>
                    </View>
                  ))}
                </GlassCard>
              </FadeIn>
            )}

            {/* Share Button */}
            <FadeIn delay={stagger(4, 80)}>
              <TouchableOpacity style={[styles.shareBtn, { backgroundColor: accent }]} onPress={shareReport} activeOpacity={0.8}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}><ShareIcon size={14} tint={T("#fff", 'text')} /><Text style={[styles.shareBtnText, { marginLeft: 5 }]}>Share Report</Text></View>
              </TouchableOpacity>
            </FadeIn>

            {/* Disclaimer */}
            <FadeIn delay={stagger(5, 80)}>
              <GlassCard>
                <View style={styles.disclaimerRow}>
                  <View style={styles.disclaimerIcon}><HeartShieldIcon size={20} tint={T("#9AA3AD", 'text')} /></View>
                  <Text style={styles.disclaimerText}>
                    This report is based on the data you logged in your wellness journal. It's not a medical report — always work with your care team for health decisions.
                  </Text>
                </View>
              </GlassCard>
            </FadeIn>
          </>
        )}
      </View>
    </ScrollView>
  );
}

function StatBox({ label, value, unit, color }) {
  return (
    <View style={styles.statBox}>
      <Text style={[styles.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value}</Text>
      {unit && <Text style={styles.statUnit}>{unit}</Text>}
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function TrendRow({ label, value, suffix, good }) {
  const icon = value > 0 ? '⬆️' : value < 0 ? '⬇️' : '➡️';
  const isGood = good === 'up' ? value > 0 : good === 'down' ? value < 0 : false;
  const isBad = good === 'up' ? value < 0 : good === 'down' ? value > 0 : false;
  const color = value === 0 ? T('#C8C8C8', 'text') : isGood ? T('#9AA3AD', 'text') : isBad ? T('#CC2222', 'text') : T('#B0B0B0', 'text');

  return (
    <View style={styles.trendRow}>
      <Text style={styles.trendLabel}>{label}</Text>
      <Text style={[styles.trendValue, { color }]}>
        {icon} {value > 0 ? '+' : ''}{value}{suffix}
      </Text>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, paddingBottom: 40 },

  // Loading / Empty
  loadingBox: { alignItems: 'center', paddingVertical: 60 },
  loadingText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.45)', marginTop: 15 },
  emptyState: { alignItems: 'center', paddingVertical: 60 },
  emptyEmoji: { fontSize: 60, marginBottom: 15 },
  emptyTitle: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8 },
  emptyText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center', lineHeight: 22, paddingHorizontal: 20 },

  // Grade Card
  gradeCard: { alignItems: 'center', paddingVertical: 10 },
  gradeEmoji: { fontSize: 60, marginBottom: 8 },
  gradeLabel: { fontSize: TYPE.h2, fontWeight: TYPE.bold, color: '#fff', marginBottom: 4 },
  gradeSub: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.40)', marginBottom: 6 },
  dateRange: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)' },

  // AI Narrative (inline in grade card)
  narrativeInline: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)' },
  narrativeCard: { flexDirection: 'row', alignItems: 'flex-start' },
  narrativeIcon: { fontSize: TYPE.lg, marginRight: 8, marginTop: 2 },
  narrativeText: { flex: 1, fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', lineHeight: 20, fontStyle: 'italic' },

  // Trends divider
  trendsDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.16)', marginVertical: 12 },

  // Section
  sectionTitle: { fontSize: TYPE.xs, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: 2.5, marginBottom: 14 },

  // Stats Grid
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 0 },
  statBox: { width: '33.3%', alignItems: 'center', paddingVertical: 10 },
  statValue: { fontSize: TYPE.h2, fontWeight: TYPE.bold },
  statUnit: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 1 },
  statLabel: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.45)', marginTop: 4 },

  // Trends
  trendsGrid: {},
  trendRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.10)' },
  trendLabel: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.40)' },
  trendValue: { fontSize: TYPE.md, fontWeight: TYPE.bold },

  // Daily breakdown
  dayRow: { paddingVertical: 12 },
  dayRowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.10)' },
  dayInfo: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  dayName: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff' },
  dayDate: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)' },
  dayStats: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  dayTir: { fontSize: TYPE.lg, fontWeight: TYPE.bold },
  dayAvg: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)' },
  dayBarBg: { height: 6, backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 3 },
  dayBarFill: { height: 6, borderRadius: 3 },

  // Mood
  moodRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  experimentRow: { flexDirection: 'row', gap: 10, paddingVertical: 10 },
  experimentRowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.1)' },
  experimentEmoji: { fontSize: 18, marginTop: 1 },
  experimentTitle: { color: '#fff', fontSize: 14, fontWeight: TYPE.bold, marginBottom: 2 },
  experimentText: { color: 'rgba(255,255,255,0.65)', fontSize: 12.5, lineHeight: 18 },
  moodStat: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.40)' },
  moodTop: { fontSize: TYPE.md, color: '#fff', fontWeight: TYPE.semibold },

  // Share
  shareBtn: { borderRadius: 20, paddingVertical: 16, alignItems: 'center', marginVertical: 16 },
  shareBtnText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },

  // Disclaimer
  disclaimerRow: { flexDirection: 'row', alignItems: 'flex-start' },
  disclaimerIcon: { fontSize: TYPE.xxl, marginRight: 10, marginTop: 2 },
  disclaimerText: { flex: 1, fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', lineHeight: 18 },
}));
