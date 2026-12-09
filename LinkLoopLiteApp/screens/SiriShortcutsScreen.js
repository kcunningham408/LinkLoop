import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useViewing } from '../context/ViewingContext';
import ScreenHeader from '../components/ScreenHeader';

import { T, themed } from '../config/themeMap';
const WARRIOR_PHRASES = [
  { phrase: "What's my glucose?", icon: '🩸' },
  { phrase: "Check my glucose", icon: '📊' },
  { phrase: "What's my blood sugar?", icon: '💉' },
  { phrase: "How's my glucose?", icon: '📈' },
  { phrase: "What's my number?", icon: '🔢' },
  { phrase: "What's my reading?", icon: '📋' },
  { phrase: "Am I in range?", icon: '🎯' },
  { phrase: "How am I doing?", icon: '💪' },
  { phrase: "How's my sugar?", icon: '🍬' },
  { phrase: "What's my status?", icon: '📱' },
  { phrase: "How are my numbers?", icon: '📉' },
];

const MEMBER_PHRASES = [
  { phrase: "How are they doing?", icon: '👀' },
  { phrase: "What's their glucose?", icon: '🩸' },
  { phrase: "What's their number?", icon: '🔢' },
  { phrase: "How are their numbers?", icon: '📊' },
  { phrase: "Are they in range?", icon: '🎯' },
  { phrase: "How's their sugar?", icon: '🍬' },
  { phrase: "Check their glucose", icon: '📋' },
  { phrase: "How are they?", icon: '❤️' },
];

const GENERAL_PHRASES = [
  { phrase: "Check LinkLoop", icon: '🔍' },
  { phrase: "LinkLoop update", icon: '🔄' },
  { phrase: "Give me a LinkLoop update", icon: '📣' },
  { phrase: "What's the number?", icon: '🔢' },
  { phrase: "What's the reading?", icon: '📋' },
  { phrase: "How's LinkLoop looking?", icon: '👁️' },
  { phrase: "What does LinkLoop say?", icon: '💬' },
  { phrase: "LinkLoop status", icon: '📱' },
  { phrase: "Any updates?", icon: '🔔' },
];

const LOG_PHRASES = [
  { phrase: "Log glucose in LinkLoop", icon: '✏️' },
  { phrase: "Record my blood sugar", icon: '📝' },
  { phrase: "Add a glucose reading", icon: '➕' },
  { phrase: "Log a reading", icon: '📋' },
  { phrase: "Log my number", icon: '🔢' },
  { phrase: "Add glucose", icon: '💊' },
];

const GOOGLE_CHECK_PHRASES = [
  { phrase: "Check glucose in LinkLoop", icon: '🩸' },
  { phrase: "What's my glucose in LinkLoop?", icon: '📊' },
  { phrase: "How's my blood sugar?", icon: '💉' },
];

const GOOGLE_LOG_PHRASES = [
  { phrase: "Log glucose in LinkLoop", icon: '✏️' },
  { phrase: "Record my blood sugar", icon: '📝' },
];

function PhraseCard({ phrase, icon }) {
  return (
    <View style={styles.phraseCard}>
      <Text style={styles.phraseIcon}>{icon}</Text>
      <Text style={styles.phraseText}>"{phrase}"</Text>
    </View>
  );
}

function Section({ title, subtitle, phrases, accent }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: accent }]}>{title}</Text>
        {subtitle && <Text style={styles.sectionSubtitle}>{subtitle}</Text>}
      </View>
      {phrases.map((p, i) => (
        <PhraseCard key={i} phrase={p.phrase} icon={p.icon} />
      ))}
    </View>
  );
}

export default function SiriShortcutsScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const { isViewingOther } = useViewing();
  const isMember = isViewingOther || user?.role === 'member';
  const accent = getAccent(isMember);
  const isIOS = Platform.OS === 'ios';
  const assistantName = isIOS ? 'Siri' : 'Google Assistant';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
    >
      <ScreenHeader title={`${assistantName} Shortcuts`} subtitle="Check or log glucose hands-free" eyebrow="VOICE ACCESS" />
      {/* Hero */}
      <View style={styles.hero}>
        <Text style={styles.heroEmoji}>{isIOS ? '🗣️' : '🎙️'}</Text>
        <Text style={styles.heroTitle}>{assistantName} Shortcuts</Text>
        <Text style={styles.heroSubtitle}>
          {isIOS
            ? `Say "Hey Siri" followed by any of these phrases to quickly check or log glucose without opening the app.`
            : `Say "Hey Google" followed by any phrase below to check or log glucose hands-free.`}
        </Text>
      </View>

      {isIOS ? (
        <>
          {/* Check Glucose */}
          <Section
            title="🩺 Check Glucose"
            subtitle={isMember ? "Phrases for checking your warrior's glucose" : 'Phrases for checking your glucose'}
            phrases={isMember ? MEMBER_PHRASES : WARRIOR_PHRASES}
            accent={accent}
          />

          {/* General */}
          <Section
            title="🌐 General"
            subtitle="Works for everyone"
            phrases={GENERAL_PHRASES}
            accent={accent}
          />

          {/* Log — warriors only */}
          {!isMember && (
            <Section
              title="📝 Log Glucose"
              subtitle="Speak a value to log it hands-free"
              phrases={LOG_PHRASES}
              accent={accent}
            />
          )}
        </>
      ) : (
        <>
          <Section
            title="🩺 Check Glucose"
            subtitle="Ask Google about your latest reading"
            phrases={GOOGLE_CHECK_PHRASES}
            accent={accent}
          />
          <Section
            title="📝 Log Glucose"
            subtitle="Log a reading with your voice"
            phrases={GOOGLE_LOG_PHRASES}
            accent={accent}
          />
        </>
      )}

      {/* Tip */}
      <View style={styles.tipCard}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
        <Text style={styles.tipTitle}>💡 Tip</Text>
        <Text style={styles.tipText}>
          {isIOS
            ? "You don't need to say the exact phrase — Siri understands variations. Just include words like \"glucose\", \"number\", or \"LinkLoop\" and it will figure it out."
            : "Google Assistant responds to natural variations. Just mention \"glucose\" or \"LinkLoop\" in your request."}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1 },
  hero: { alignItems: 'center', paddingTop: 12, paddingBottom: 24, paddingHorizontal: 24 },
  heroEmoji: { fontSize: 48, marginBottom: 8 },
  heroTitle: { fontSize: 26, fontWeight: '800', color: '#fff', marginBottom: 8 },
  heroSubtitle: { fontSize: 14, color: '#aaa', textAlign: 'center', lineHeight: 20 },

  section: { marginHorizontal: 16, marginBottom: 24 },
  sectionHeader: { marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 2 },
  sectionSubtitle: { fontSize: 13, color: '#888' },

  phraseCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(33,37,41,0.42)',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 5,
  },
  phraseIcon: { fontSize: 20, marginRight: 12 },
  phraseText: { fontSize: 15, color: '#ddd', fontStyle: 'italic', flex: 1 },

  tipCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 16,
    padding: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  tipTitle: { fontSize: 15, fontWeight: '700', color: '#fff', marginBottom: 6 },
  tipText: { fontSize: 13, color: '#aaa', lineHeight: 19 },
}));
