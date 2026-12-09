import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Image,
    KeyboardAvoidingView, Platform,
    StyleSheet, Text,
    TextInput, TouchableOpacity,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { avatarColorFor } from '../config/avatars';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { HeaderHomeButton } from '../components/ScreenHeader';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import usePolling from '../hooks/usePolling';
import { chatAPI } from '../services/api';
import { mergeChatMessages } from '../services/chatMessages';

import { T, themed } from '../config/themeMap';
function ChatAvatar({ name, size = 32, avatarUri = null }) {
  const color = avatarColorFor(name);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color + '22', borderWidth: 1.5, borderColor: color + '60', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {avatarUri ? (
        <Image source={{ uri: avatarUri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      ) : (
        <Text style={{ fontSize: size * 0.42, fontWeight: '800', color }}>{(name || '?')[0].toUpperCase()}</Text>
      )}
    </View>
  );
}

export default function ChatScreen({ route, navigation }) {
  const { circleId, memberName, memberEmoji, memberAvatar, relationship } = route.params;
  const { user } = useAuth();
  const { getAccent, getGradient } = useTheme();
  const accent = getAccent(user?.role === 'member');
  const gradient = getGradient(user?.role === 'member');
  const isMember = user?.role === 'member';

  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const flatListRef = useRef(null);
  const initialScrollRef = useRef(true);
  const scrollAfterSendRef = useRef(false);
  const atBottomRef = useRef(true);
  const loadedOnceRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const activeCircleRef = useRef(circleId);
  const previousCircleRef = useRef(circleId);
  activeCircleRef.current = circleId;

  const loadMessages = useCallback(async (beforeDate = null, append = false) => {
    try {
      const msgs = await chatAPI.getMessages(circleId, beforeDate);
      if (activeCircleRef.current !== circleId) return;
      const msgArray = Array.isArray(msgs) ? msgs : (msgs.messages || []);
      setMessages(prev => mergeChatMessages(prev, msgArray));
      if (append || !loadedOnceRef.current) {
        setHasMore(msgArray.length >= 50);
      }
      loadedOnceRef.current = true;
      setLoadError(false);
    } catch (err) {
      if (activeCircleRef.current === circleId) setLoadError(true);
    } finally {
      if (activeCircleRef.current === circleId) {
        setLoading(false);
        if (append) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    }
  }, [circleId]);

  useEffect(() => {
    if (previousCircleRef.current !== circleId) {
      setText('');
      setSending(false);
      previousCircleRef.current = circleId;
    }
    setMessages([]);
    setLoading(true);
    setHasMore(true);
    setLoadingMore(false);
    setLoadError(false);
    loadedOnceRef.current = false;
    loadingMoreRef.current = false;
    initialScrollRef.current = true;
    scrollAfterSendRef.current = false;
    atBottomRef.current = true;
    loadMessages();
    // Mark conversation as read when screen opens
    if (circleId && circleId !== 'group') {
      chatAPI.markRead(circleId).catch(() => {});
    }
  }, [loadMessages, circleId]);

  useEffect(() => {
    if (route.params?.initialMessage) {
      setText(route.params.initialMessage);
      navigation.setParams({ initialMessage: undefined });
    }
  }, [route.params?.initialMessage, navigation]);

  // Poll for new messages every 5 seconds — paused while app is backgrounded,
  // refreshes immediately when the app returns to foreground
  usePolling(() => loadMessages(null, false), 5000);

  useEffect(() => {
    navigation.setOptions({
      title: `${memberEmoji} ${memberName}`,
      headerStyle: { backgroundColor: T('rgba(26,29,32,1)', 'background') },
      headerTintColor: T('#fff', 'text'),
      headerTitleStyle: { fontWeight: TYPE.bold, color: T('#fff', 'text') },
      headerRight: () => <HeaderHomeButton />,
    });
  }, [navigation, memberName, memberEmoji]);

  const handleSend = async () => {
    if (!text.trim() || sending) return;
    haptic.medium();
    const msgText = text.trim();
    setText('');
    setSending(true);

    // Optimistic update
    const tempMsg = {
      _id: 'temp_' + Date.now(),
      text: msgText,
      type: 'text',
      senderId: user?.id,
      senderName: user?.name || 'You',
      senderEmoji: null,
      createdAt: new Date().toISOString(),
      _temp: true,
    };
    setMessages(prev => [...prev, tempMsg]);
    scrollAfterSendRef.current = true;

    try {
      const sent = await chatAPI.sendMessage(circleId, msgText);
      if (!sent?._id) throw new Error('Message response missing ID');
      if (activeCircleRef.current !== circleId) return;
      setMessages(prev => mergeChatMessages(prev.filter(m => m._id !== tempMsg._id), [sent]));
    } catch (err) {
      if (activeCircleRef.current !== circleId) return;
      // Mark optimistic message as failed
      setMessages(prev => prev.map(m => m._id === tempMsg._id ? { ...m, _failed: true, _temp: false } : m));
    } finally {
      if (activeCircleRef.current === circleId) setSending(false);
    }
  };

  const loadOlderMessages = () => {
    if (!hasMore || loadingMoreRef.current || messages.length === 0) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    // Get the oldest message's timestamp (first item in chronological order)
    const oldestMsg = messages[0];
    if (oldestMsg) {
      loadMessages(oldestMsg.createdAt, true);
    }
  };

  const getMessageStyle = (msg) => {
    const senderId = msg.senderId?._id || msg.senderId;
    const isMe = senderId === user?.id;
    return isMe;
  };

  const formatTime = (dateStr) => {
    const d = new Date(dateStr);
    const now = new Date();
    const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));

    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (diffDays === 0) return time;
    if (diffDays === 1) return 'Yesterday ' + time;
    if (diffDays < 7) {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return days[d.getDay()] + ' ' + time;
    }
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + time;
  };

  const getMessageTypeIcon = (type) => {
    switch (type) {
      case 'alert': return '🔔 ';
      case 'acknowledgment': return '✅ ';
      case 'system': return 'ℹ️ ';
      default: return '';
    }
  };

  const formatDateSeparator = (dateStr) => {
    const d = new Date(dateStr);
    const now = new Date();
    const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  };

  const shouldShowDateSeparator = (msg, index) => {
    if (index === 0) return true; // first message in chronological order
    const prev = messages[index - 1];
    const d1 = new Date(msg.createdAt).toDateString();
    const d2 = new Date(prev.createdAt).toDateString();
    return d1 !== d2;
  };

  const handleRetry = async (msg) => {
    setMessages(prev => prev.map(m => m._id === msg._id ? { ...m, _failed: false, _temp: true } : m));
    try {
      const sent = await chatAPI.sendMessage(circleId, msg.text);
      if (!sent?._id) throw new Error('Message response missing ID');
      if (activeCircleRef.current !== circleId) return;
      setMessages(prev => mergeChatMessages(prev.filter(m => m._id !== msg._id), [sent]));
    } catch (err) {
      if (activeCircleRef.current !== circleId) return;
      setMessages(prev => prev.map(m => m._id === msg._id ? { ...m, _failed: true, _temp: false } : m));
    }
  };

  const renderMessage = ({ item: msg, index }) => {
    const isMe = getMessageStyle(msg);
    const isSystem = msg.type === 'system';
    const isAlert = msg.type === 'alert';
    const isAck = msg.type === 'acknowledgment';

    const dateSep = shouldShowDateSeparator(msg, index) ? (
      <View style={styles.dateSeparator}>
        <View style={styles.dateSeparatorLine} />
        <Text style={styles.dateSeparatorText}>{formatDateSeparator(msg.createdAt)}</Text>
        <View style={styles.dateSeparatorLine} />
      </View>
    ) : null;

    if (isSystem) {
      return (
        <View style={styles.messageItem}>
          {dateSep}
          <View style={styles.systemMsgContainer}>
            <Text style={styles.systemMsgText}>ℹ️ {msg.text}</Text>
          </View>
        </View>
      );
    }

    if (isAlert) {
      return (
        <View style={styles.messageItem}>
          {dateSep}
          <View style={styles.alertMsgContainer}>
            <Text style={styles.alertMsgIcon}>🔔</Text>
            <View style={styles.alertMsgContent}>
              <Text style={styles.alertMsgLabel}>GLUCOSE UPDATE</Text>
              <Text style={styles.alertMsgText}>{msg.text}</Text>
              <Text style={styles.alertMsgTime}>{formatTime(msg.createdAt)}</Text>
            </View>
          </View>
        </View>
      );
    }

    if (isAck) {
      return (
        <View style={styles.messageItem}>
          {dateSep}
          <View style={styles.ackMsgContainer}>
            <Text style={styles.ackMsgIcon}>✅</Text>
            <View style={styles.ackMsgContent}>
              <Text style={styles.ackMsgLabel} numberOfLines={1}>
                {msg.senderName || 'Someone'} acknowledged
              </Text>
              <Text style={styles.ackMsgText}>{msg.text}</Text>
              <Text style={styles.ackMsgTime}>{formatTime(msg.createdAt)}</Text>
            </View>
          </View>
        </View>
      );
    }

    const bubbleInner = (
      <>
        {!isMe && (
          <Text style={[styles.senderName, { color: accent }]}>{msg.senderName || memberName}</Text>
        )}
        <Text style={[styles.msgText, isMe ? styles.msgTextMe : styles.msgTextOther]}>
          {getMessageTypeIcon(msg.type)}{msg.text}
        </Text>
        <Text style={[styles.timeText, isMe ? styles.timeTextMe : styles.timeTextOther]}>
          {msg._failed ? '' : msg._temp ? 'Sending…' : formatTime(msg.createdAt)}
        </Text>
        {msg._failed && (
          <TouchableOpacity onPress={() => handleRetry(msg)}>
            <Text style={styles.failedText}>Failed to send · Tap to retry</Text>
          </TouchableOpacity>
        )}
      </>
    );

    return (
      <View style={styles.messageItem}>
        {dateSep}
        <View style={[styles.msgLane, isMe ? styles.msgLaneRight : styles.msgLaneLeft]}>
          <View style={[styles.laneGlow, isMe ? styles.laneGlowMe : styles.laneGlowOther]} />
          <View style={[styles.msgRow, isMe ? styles.msgRowRight : styles.msgRowLeft]}>
            {!isMe && (
              <ChatAvatar name={msg.senderName || memberName} size={32} avatarUri={memberAvatar || null} />
            )}
            {!isMe && <View style={styles.orbitDot} />}
            {isMe ? (
              <LinearGradient
                colors={gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.bubble, styles.bubbleMe, (msg._temp || msg._failed) && styles.bubbleSending]}
              >
                {bubbleInner}
              </LinearGradient>
            ) : (
              <View style={[styles.bubble, styles.bubbleOther, msg._temp && styles.bubbleSending]}>
                {bubbleInner}
              </View>
            )}
          </View>
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={accent} />
          <Text style={styles.loadingText}>Loading messages...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        {/* Chat Info Banner */}
        <View style={styles.chatBanner}>
          <View style={[styles.bannerAvatar, { borderColor: accent + '40' }]}>
            <ChatAvatar name={memberName} size={38} avatarUri={memberAvatar || null} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.chatBannerName} numberOfLines={1}>{memberName}</Text>
          <Text style={[styles.chatBannerRole, { color: accent }]} numberOfLines={1}>{relationship || 'Care Circle Member'}</Text>
          </View>
        </View>

        {loadError && (
          <TouchableOpacity style={styles.loadError} onPress={() => loadMessages()}>
            <Text style={styles.loadErrorText}>Couldn’t load messages · Tap to retry</Text>
          </TouchableOpacity>
        )}

        {/* Messages */}
        <FlatList
          ref={flatListRef}
          data={messages}
          renderItem={renderMessage}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.messagesList}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            atBottomRef.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 80;
            if (!initialScrollRef.current && nativeEvent.contentOffset.y < 60) loadOlderMessages();
          }}
          scrollEventThrottle={200}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          removeClippedSubviews={true}
          maxToRenderPerBatch={10}
          windowSize={10}
          onContentSizeChange={() => {
            if (initialScrollRef.current && messages.length > 0) {
              flatListRef.current?.scrollToEnd({ animated: false });
              initialScrollRef.current = false;
              scrollAfterSendRef.current = false;
            } else if (scrollAfterSendRef.current || (atBottomRef.current && !loadingMoreRef.current)) {
              flatListRef.current?.scrollToEnd({ animated: true });
              scrollAfterSendRef.current = false;
            }
          }}
          ListHeaderComponent={loadingMore ? (
            <ActivityIndicator size="small" color={accent} style={{ padding: 10 }} />
          ) : null}
          ListEmptyComponent={!loadError ? (
            <View style={styles.emptyChat}>
              <Text style={styles.emptyChatEmoji}>💬</Text>
              <Text style={styles.emptyChatTitle}>No messages yet</Text>
              <Text style={styles.emptyChatText}>
                Start the conversation with {memberName}!
              </Text>
            </View>
          ) : null}
        />

        {isMember && !text.trim() && (
          <View style={styles.supportPrompts}>
            <Text style={styles.supportPromptsLabel}>SUPPORT WITHOUT PRESSURE</Text>
            <View style={styles.supportPromptRow}>
              {[
                'How are you feeling?',
                'Need anything from me?',
                'Want me to call?',
              ].map(prompt => (
                <TouchableOpacity key={prompt} style={styles.supportPromptChip} onPress={() => { haptic.light(); setText(prompt); }}>
                  <Text style={styles.supportPromptText}>{prompt}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Input Bar */}
        {Platform.OS === 'ios' ? (
          <View style={styles.inputBar}>
            <View style={styles.inputWrap}>
              <TextInput
                style={styles.textInput}
                accessibilityLabel="Message"
                placeholder="Type a message..."
                placeholderTextColor={T("#888", 'text')}
                value={text}
                onChangeText={setText}
                multiline
              maxLength={1000}
              returnKeyType="default"
            />
          </View>
          <TouchableOpacity
            style={[styles.sendButton, !text.trim() && styles.sendButtonDisabled]}
            onPress={handleSend}
            disabled={!text.trim() || sending}
            accessibilityRole="button"
            accessibilityLabel="Send message"
          >
            {text.trim() ? (
              <LinearGradient colors={gradient} style={styles.sendGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                <Text style={styles.sendButtonText}>{sending ? '…' : '➤'}</Text>
              </LinearGradient>
            ) : (
              <View style={styles.sendDisabledInner}>
                <Text style={[styles.sendButtonText, { color: T('#B0B0B0', 'text') }]}>➤</Text>
              </View>
            )}
          </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.inputBar}>
            <View style={styles.inputWrap}>
              <TextInput style={styles.textInput} accessibilityLabel="Message" placeholder="Type a message..." placeholderTextColor={T("#888", 'text')} value={text} onChangeText={setText} multiline maxLength={1000} returnKeyType="default" />
            </View>
            <TouchableOpacity style={[styles.sendButton, !text.trim() && styles.sendButtonDisabled]} onPress={handleSend} disabled={!text.trim() || sending} accessibilityRole="button" accessibilityLabel="Send message">
              {text.trim() ? (
                <LinearGradient colors={gradient} style={styles.sendGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                  <Text style={styles.sendButtonText}>{sending ? '…' : '➤'}</Text>
                </LinearGradient>
              ) : (
                <View style={styles.sendDisabledInner}>
                  <Text style={[styles.sendButtonText, { color: T('#B0B0B0', 'text') }]}>➤</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  flex: { flex: 1 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 10, color: 'rgba(255,255,255,0.55)', fontSize: TYPE.md },

  // Chat Banner
  chatBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(26,29,32,0.96)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.16)',
  },
  bannerAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(94,168,232,0.25)',
    marginRight: 12,
  },
  chatBannerEmoji: { fontSize: 22 },
  chatBannerName: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  chatBannerRole: { fontSize: TYPE.xs, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: TYPE.semibold, marginTop: 1 },

  supportPrompts: { paddingHorizontal: 12, paddingTop: 9, paddingBottom: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(190,214,235,0.16)', backgroundColor: 'rgba(7,16,34,0.88)' },
  supportPromptsLabel: { color: 'rgba(190,214,235,0.48)', fontSize: 8, fontWeight: TYPE.bold, letterSpacing: 1.45, marginBottom: 7 },
  supportPromptRow: { flexDirection: 'row', gap: 6 },
  supportPromptChip: { flex: 1, minHeight: 38, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(126,162,255,0.28)', backgroundColor: 'rgba(94,168,232,0.09)' },
  supportPromptText: { color: 'rgba(236,242,255,0.76)', fontSize: 9, lineHeight: 12, fontWeight: TYPE.semibold, textAlign: 'center' },

  // Messages List
  messagesList: { paddingHorizontal: 12, paddingVertical: 14 },

  // Message rows
  msgLane: { position: 'relative', marginVertical: 7 },
  msgLaneLeft: { paddingRight: 40 },
  msgLaneRight: { paddingLeft: 40 },
  laneGlow: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    borderRadius: 22,
  },
  laneGlowLeft: {},
  laneGlowRight: {},
  laneGlowOther: {
    left: 16,
    right: 76,
    backgroundColor: 'rgba(94,168,232,0.10)',
  },
  laneGlowMe: {
    left: 76,
    right: 16,
    backgroundColor: 'rgba(154,163,173,0.12)',
  },
  msgRow: { flexDirection: 'row', marginVertical: 0, alignItems: 'flex-end', zIndex: 1 },
  msgRowLeft: { justifyContent: 'flex-start', marginRight: 44 },
  msgRowRight: { justifyContent: 'flex-end', marginLeft: 44 },

  // Avatar
  avatarCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(94,168,232,0.25)',
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 6,
  },
  orbitDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#5EA8E8',
    marginRight: 8,
    marginBottom: 14,
    shadowColor: '#5EA8E8',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 2,
  },
  avatarText: { fontSize: 14 },

  // Bubble
  bubble: {
    maxWidth: '80%',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.20,
    shadowRadius: 14,
    elevation: 3,
  },
  bubbleMe: {
    borderBottomRightRadius: 6,
  },
  bubbleOther: {
    backgroundColor: 'rgba(33,37,41,0.78)',
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  bubbleSending: { opacity: 0.6 },

  senderName: { fontSize: 10, fontWeight: TYPE.bold, marginBottom: 2, textTransform: 'uppercase', letterSpacing: 0.3 },

  msgText: { fontSize: TYPE.md, lineHeight: 20 },
  msgTextMe: { color: '#fff' },
  msgTextOther: { color: '#fff' },

  timeText: { fontSize: 9, marginTop: 4 },
  timeTextMe: { color: 'rgba(255,255,255,0.85)', textAlign: 'right' },
  timeTextOther: { color: 'rgba(255,255,255,0.45)' },

  failedText: { fontSize: 10, color: '#CC2222', marginTop: 2, textAlign: 'right' },
  loadError: { padding: 10, alignItems: 'center' },
  loadErrorText: { color: '#FF8B8B', fontSize: TYPE.sm },

  messageItem: {},

  // Date separator
  dateSeparator: { flexDirection: 'row', alignItems: 'center', marginVertical: 14, paddingHorizontal: 16 },
  dateSeparatorLine: { flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.12)' },
  dateSeparatorText: { fontSize: 11, color: 'rgba(255,255,255,0.55)', marginHorizontal: 10, fontWeight: TYPE.semibold, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(33,37,41,0.70)', overflow: 'hidden' },

  // System message
  systemMsgContainer: {
    alignSelf: 'center',
    backgroundColor: 'rgba(33,37,41,0.60)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  systemMsgText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', textAlign: 'center' },

  // Alert message
  alertMsgContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(40,10,10,0.80)',
    borderRadius: 16,
    padding: 14,
    marginVertical: 6,
    borderLeftWidth: 4,
    borderLeftColor: '#CC2222',
    alignSelf: 'stretch',
    borderWidth: 1,
    borderColor: 'rgba(204,34,34,0.30)',
  },
  alertMsgIcon: { fontSize: TYPE.h3, marginRight: 10 },
  alertMsgContent: { flex: 1 },
  alertMsgLabel: { fontSize: 10, fontWeight: TYPE.extrabold, color: '#CC2222', marginBottom: 4, letterSpacing: 0.8, textTransform: 'uppercase' },
  alertMsgText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.90)', lineHeight: 20 },
  alertMsgTime: { fontSize: 9, color: 'rgba(255,255,255,0.40)', marginTop: 4 },

  // Acknowledgment message
  ackMsgContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0,30,25,0.80)',
    borderRadius: 16,
    padding: 14,
    marginVertical: 6,
    borderLeftWidth: 4,
    borderLeftColor: '#9AA3AD',
    alignSelf: 'stretch',
    borderWidth: 1,
    borderColor: 'rgba(154,163,173,0.30)',
  },
  ackMsgIcon: { fontSize: TYPE.h3, marginRight: 10 },
  ackMsgContent: { flex: 1 },
  ackMsgLabel: { fontSize: 10, fontWeight: TYPE.extrabold, color: '#9AA3AD', marginBottom: 4, letterSpacing: 0.5, textTransform: 'uppercase' },
  ackMsgText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.90)', lineHeight: 20 },
  ackMsgTime: { fontSize: 9, color: 'rgba(255,255,255,0.40)', marginTop: 4 },

  // Empty state
  emptyChat: {
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
    backgroundColor: 'rgba(33,37,41,0.58)',
    borderRadius: 28,
    marginHorizontal: 10,
    marginTop: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  emptyChatEmoji: { fontSize: 50, marginBottom: 12 },
  emptyChatTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  emptyChatText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center' },

  // Input bar
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: 'rgba(26,29,32,0.96)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.16)',
  },
  inputWrap: {
    flex: 1,
    marginRight: 8,
  },
  textInput: {
    minHeight: 40,
    maxHeight: 100,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: TYPE.md,
    color: '#fff',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
  },
  sendGradient: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendDisabledInner: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {},
  sendButtonText: { fontSize: 20, color: '#fff', fontWeight: TYPE.bold },
}));
