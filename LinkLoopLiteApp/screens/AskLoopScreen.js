import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator, Alert, FlatList, KeyboardAvoidingView,
    Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ScreenHeader from '../components/ScreenHeader';
import { LoopIcon, RobotIcon, TrashIcon } from '../components/ScreenIcons';
import { FadeIn } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { displayGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { insightsAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
const SUGGESTED_QUESTIONS = [
  { text: 'How are my mornings?', label: 'MORNING PATTERN', emoji: '🌅' },
  { text: 'Why did I spike today?', label: 'TODAY’S CHANGES', emoji: '↗' },
  { text: 'How stable has my CGM been?', label: 'STABILITY', emoji: '〰' },
  { text: 'How were my nights?', label: 'OVERNIGHT', emoji: '☾' },
  { text: 'This week vs last?', label: 'WEEKLY COMPARE', emoji: '◫' },
  { text: 'Any patterns in my lows?', label: 'LOW PATTERNS', emoji: '↘' },
  { text: 'When am I most steady?', label: 'STEADIEST TIME', emoji: '◎' },
  { text: 'What changed after meals?', label: 'AFTER MEALS', emoji: '◌' },
  { text: 'Summarize my last 24 hours', label: 'DAILY SUMMARY', emoji: '✦' },
  { text: 'What should I ask my care team?', label: 'CARE TEAM', emoji: '♡' },
];

const MEMBER_SUGGESTED_QUESTIONS = [
  { text: 'How are they doing today?', label: 'TODAY AT A GLANCE', emoji: '◎' },
  { text: 'Any lows or highs recently?', label: 'RANGE EVENTS', emoji: '↕' },
  { text: "What's their glucose trend?", label: 'CURRENT DIRECTION', emoji: '〰' },
  { text: 'How were their nights?', label: 'OVERNIGHT', emoji: '☾' },
  { text: 'Are they in range?', label: 'TIME IN RANGE', emoji: '◉' },
  { text: 'How is this week vs last?', label: 'WEEKLY COMPARE', emoji: '◫' },
  { text: 'When are they most steady?', label: 'STEADIEST TIME', emoji: '◎' },
  { text: 'Summarize their last 24 hours', label: 'DAILY SUMMARY', emoji: '✦' },
  { text: 'Were there any overnight alerts?', label: 'NIGHT ALERTS', emoji: '☁' },
  { text: 'What could I ask their care team?', label: 'CARE TEAM', emoji: '♡' },
];

function usefulOfflineAnswer(question, isMember) {
  const subject = isMember ? 'their' : 'your';
  const q = question.toLowerCase();
  if (q.includes('mood') || q.includes('note') || q.includes('journal')) return `Open Mood & Notes from Home or CGM. You can log a mood or save a note by itself, with no manual glucose reading required, even when a CGM is connected.`;
  if (q.includes('low') || q.includes('high') || q.includes('range')) return `I can help look for ${subject} range patterns, timing, and repeated changes. Open CGM for the latest curve while I reconnect to the live history.`;
  if (q.includes('night') || q.includes('overnight')) return `Overnight patterns are easiest to understand by comparing several nights for repeated rises, drops, and alerts. The CGM page has the latest overnight curve.`;
  if (q.includes('meal') || q.includes('spike')) return `For meal patterns, compare the glucose direction before the meal with the following two to three hours and look for changes that repeat across similar meals.`;
  if (q.includes('care team')) return `A useful care-team question is: “Which repeated glucose patterns should we focus on first, and what context would help you interpret them?”`;
  return `I can help explain ${subject} glucose direction, time in range, recurring times of day, and recent changes. Try asking about today, overnight, meals, or the weekly pattern.`;
}

export default function AskLoopScreen({ route }) {
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const insets = useSafeAreaInsets();
  const accent = getAccent(user?.role === 'member');
  const isMember = user?.role === 'member';

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const flatListRef = useRef(null);

  useEffect(() => {
    if (route?.params?.initialQuestion) {
      setInput(route.params.initialQuestion);
    }
  }, [route?.params?.initialQuestion]);

  const sendMessage = useCallback(async (text) => {
    const question = (text || input).trim();
    if (!question || loading) return;

    haptic.medium();
    setInput('');

    const userMsg = { id: Date.now().toString(), role: 'user', content: question };
    setMessages(prev => [...prev, userMsg]);
    setLoading(true);

    // Scroll to bottom
    setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);

    try {
      const data = await insightsAPI.askLoop(question);
      const assistantMsg = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: data.answer || usefulOfflineAnswer(question, isMember),
        context: data.context,
      };
      setMessages(prev => [...prev, assistantMsg]);
    } catch (err) {
      const errorMsg = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: usefulOfflineAnswer(question, isMember),
        error: false,
        fallback: true,
        question,
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      setLoading(false);
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 200);
    }
  }, [input, loading, isMember]);

  const clearHistory = () => {
    Alert.alert('Clear Chat', 'Start a fresh conversation?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          haptic.medium();
          setMessages([]);
          try { await insightsAPI.clearAskHistory(); } catch {}
        }
      }
    ]);
  };

  const renderMessage = ({ item }) => {
    const isUser = item.role === 'user';
    return (
      <View style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowAssistant]}>
        {!isUser && <Text style={[styles.loopAvatar, { color: accent }]}>∞</Text>}
        <View style={[
          styles.msgBubble,
          isUser
            ? [styles.msgBubbleUser, { backgroundColor: accent }]
            : styles.msgBubbleAssistant
        ]}>
          <Text style={[styles.msgText, isUser && styles.msgTextUser]}>{item.content}</Text>
          {item.context && (
            <View style={styles.contextRow}>
              <Text style={styles.contextText}>
                📊 {item.context.readingCount} readings · {Math.round(item.context.tir)}% TIR · avg {displayGlucose(item.context.avg, glucoseUnitFor(user))} {UNIT_LABELS[glucoseUnitFor(user)]}
              </Text>
            </View>
          )}
          {item.error && (
            <TouchableOpacity style={[styles.retryInline, { borderColor: accent + '55' }]} onPress={() => sendMessage(item.question)}>
              <Text style={[styles.retryInlineText, { color: accent }]}>Retry question</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  const showSuggestions = messages.length === 0;
  const questions = isMember ? MEMBER_SUGGESTED_QUESTIONS : SUGGESTED_QUESTIONS;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {/* Header */}
      <ScreenHeader
        title="Ask Loop"
        icon={<RobotIcon size={26} tint={accent} />}
        eyebrow="GLUCOSE, MADE CLEAR"
      />

      <View style={styles.trustStrip}>
        <View style={styles.trustDot} />
        <Text style={styles.trustText}>Using the latest 72 hours</Text>
        <Text style={styles.trustMeta}>Insights only</Text>
      </View>

      {/* Messages */}
      <FlatList
        ref={flatListRef}
        data={messages}
        renderItem={renderMessage}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.messagesList}
        ListHeaderComponent={
          showSuggestions ? (
            <FadeIn delay={0}>
              <View style={styles.welcomeSection}>
                <View style={[styles.askHero, { borderColor: accent + '35' }]}> 
                  <View style={[styles.askHeroGlow, { backgroundColor: accent }]} />
                  <View style={[styles.loopOrb, { borderColor: accent + '55', backgroundColor: accent + '16' }]}><LoopIcon size={30} tint={accent} /></View>
                  <View style={styles.welcomeCopy}>
                    <Text style={styles.welcomeTitle}>What do you want to know?</Text>
                    <Text style={styles.welcomeText}>Choose a prompt or ask your own question.</Text>
                  </View>
                </View>

                <View style={styles.suggestionsHeading}>
                  <Text style={styles.suggestionsTitle}>QUICK QUESTIONS</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionsGrid}>
                  {questions.map((q, i) => (
                    <TouchableOpacity
                      key={i}
                      onPress={() => sendMessage(q.text)}
                      activeOpacity={0.7}
                      style={styles.suggestionTouch}
                    >
                      <View style={styles.suggestionChipInner}>
                        <View style={[styles.suggestionIcon, { backgroundColor: accent + '14' }]}><Text style={[styles.suggestionEmoji, { color: accent }]}>{q.emoji}</Text></View>
                        <Text style={styles.suggestionText} numberOfLines={2}>{q.text}</Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            </FadeIn>
          ) : null
        }
        ListFooterComponent={
          loading ? (
            <View style={[styles.msgRow, styles.msgRowAssistant]}>
              <Text style={[styles.loopAvatar, { color: accent }]}>∞</Text>
              <View style={[styles.msgBubble, styles.msgBubbleAssistant]}>
                <View style={styles.typingRow}>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: accent }}>···</Text>
                  <Text style={styles.typingText}>Reading recent patterns…</Text>
                </View>
              </View>
            </View>
          ) : null
        }
      />

      {/* Input bar */}
      {Platform.OS === 'ios' ? (
        <View style={[styles.inputBar, { paddingBottom: 30 }]}>
          {messages.length > 0 && (
            <TouchableOpacity onPress={clearHistory} style={styles.clearBtn}>
              <TrashIcon size={18} tint={T("#CC2222", 'text')} />
            </TouchableOpacity>
          )}
          <View style={[styles.inputWrap, { borderColor: accent + '40' }]}>
            <TextInput
              style={styles.textInput}
              placeholder={isMember ? "Ask about their glucose…" : "Ask about your glucose…"}
              placeholderTextColor={T("#888", 'text')}
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => sendMessage()}
              returnKeyType="send"
              editable={!loading}
              maxLength={300}
              multiline={false}
            />
            <TouchableOpacity
              style={styles.sendBtnWrap}
              onPress={() => sendMessage()}
              disabled={!input.trim() || loading}
            >
              <LinearGradient
                colors={input.trim() ? [accent, accent + 'CC'] : [T('#333', 'text'), T('#333', 'text')]}
                style={styles.sendBtn}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
              >
                <Text style={styles.sendBtnText}>↑</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <View style={[styles.inputBar, { paddingBottom: 10 + insets.bottom }]}>
          {messages.length > 0 && (
            <TouchableOpacity onPress={clearHistory} style={styles.clearBtn}>
              <TrashIcon size={18} tint={T("#CC2222", 'text')} />
            </TouchableOpacity>
          )}
          <View style={[styles.inputWrap, { borderColor: accent + '40' }]}>
            <TextInput
              style={styles.textInput}
              placeholder={isMember ? "Ask about their glucose…" : "Ask about your glucose…"}
              placeholderTextColor={T("#888", 'text')}
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => sendMessage()}
              returnKeyType="send"
              editable={!loading}
              maxLength={300}
              multiline={false}
            />
            <TouchableOpacity
              style={[styles.sendBtn, { backgroundColor: input.trim() ? accent : T('#333', 'text') }]}
              onPress={() => sendMessage()}
              disabled={!input.trim() || loading}
            >
              <Text style={styles.sendBtnText}>↑</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  trustStrip: { minHeight: 36, flexDirection: 'row', alignItems: 'center', marginHorizontal: 20, marginBottom: 6, paddingHorizontal: 13, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.13)' },
  trustDot: { width: 6, height: 6, borderRadius: 3, marginRight: 7, backgroundColor: '#4CD964', shadowColor: '#4CD964', shadowOpacity: 0.7, shadowRadius: 5 },
  trustText: { flex: 1, color: 'rgba(255,255,255,0.68)', fontSize: 11, fontWeight: TYPE.semibold },
  trustMeta: { color: 'rgba(255,255,255,0.38)', fontSize: 10, fontWeight: TYPE.medium },
  lockedContainer: { flex: 1, justifyContent: 'center', padding: 24 },
  lockedEmoji: { fontSize: 48, textAlign: 'center', marginBottom: 12 },
  lockedTitle: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', textAlign: 'center', marginBottom: 8 },
  lockedText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center', lineHeight: 22 },
  messagesList: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 20 },

  // Welcome
  welcomeSection: { marginBottom: 20 },
  askHero: { position: 'relative', overflow: 'hidden', flexDirection: 'row', alignItems: 'center', borderRadius: 25, padding: 18, backgroundColor: 'rgba(26,29,32,0.94)', borderWidth: StyleSheet.hairlineWidth },
  askHeroGlow: { position: 'absolute', width: 150, height: 150, borderRadius: 75, right: -55, top: -80, opacity: 0.12 },
  loopOrb: { width: 54, height: 54, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 1, marginRight: 14 },
  welcomeCopy: { flex: 1 },
  welcomeTitle: { fontSize: 20, lineHeight: 25, letterSpacing: -0.45, fontWeight: TYPE.black, color: '#fff', marginBottom: 4 },
  welcomeText: { fontSize: 12, color: 'rgba(255,255,255,0.58)', lineHeight: 17 },

  suggestionsHeading: { marginTop: 20, marginBottom: 10, paddingHorizontal: 3 },
  suggestionsTitle: { fontSize: 9, fontWeight: TYPE.bold, color: '#9AA3AD', letterSpacing: 1.9 },
  suggestionsGrid: { flexDirection: 'row', gap: 10, paddingRight: 18 },
  suggestionTouch: { width: 154 },
  suggestionChipInner: {
    minHeight: 104, paddingHorizontal: 13, paddingVertical: 13,
    borderRadius: 20, backgroundColor: 'rgba(26,29,32,0.88)',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.13)',
  },
  suggestionIcon: { width: 38, height: 38, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  suggestionEmoji: { fontSize: TYPE.xl, fontWeight: TYPE.bold },
  suggestionText: { fontSize: 13, color: 'rgba(244,249,247,0.88)', fontWeight: TYPE.semibold, lineHeight: 18 },

  // Messages
  msgRow: { flexDirection: 'row', marginBottom: 14, alignItems: 'flex-end' },
  msgRowUser: { justifyContent: 'flex-end' },
  msgRowAssistant: { justifyContent: 'flex-start' },
  loopAvatar: { fontSize: 20, color: '#5EA8E8', fontWeight: '900', marginRight: 8, marginBottom: 4 },
  msgBubble: { maxWidth: '80%', borderRadius: 18, padding: 14 },
  msgBubbleUser: { backgroundColor: '#5EA8E8', borderBottomRightRadius: 4 },
  msgBubbleAssistant: { backgroundColor: '#1A1D20', borderBottomLeftRadius: 4, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  msgText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.70)', lineHeight: 22 },
  msgTextUser: { color: '#fff' },

  contextRow: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)' },
  contextText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.45)' },
  retryInline: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.04)' },
  retryInlineText: { fontSize: 11, fontWeight: TYPE.bold },

  // Typing indicator
  typingRow: { flexDirection: 'row', alignItems: 'center' },
  typingText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', marginLeft: 8 },

  // Input bar
  inputBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#17191C',
    paddingHorizontal: 12, paddingVertical: 10,
    marginBottom: 82,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(190,214,235,0.18)',
    overflow: 'hidden',
  },
  clearBtn: { padding: 8, marginRight: 6 },
  clearBtnText: { fontSize: TYPE.xl },
  inputWrap: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(26,29,32,0.96)', borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
    paddingLeft: 16, paddingRight: 4, paddingVertical: Platform.OS === 'ios' ? 4 : 0,
  },
  textInput: { flex: 1, color: '#fff', fontSize: TYPE.md, paddingVertical: 10 },
  sendBtnWrap: { marginLeft: 6 },
  sendBtn: { width: 34, height: 34, borderRadius: 17, justifyContent: 'center', alignItems: 'center' },
  sendBtnText: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff' },
}));
