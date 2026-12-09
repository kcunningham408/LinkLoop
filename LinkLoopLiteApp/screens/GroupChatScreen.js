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
import { useViewing } from '../context/ViewingContext';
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

export default function GroupChatScreen({ navigation }) {
  const { user } = useAuth();
  const { viewingId } = useViewing();
  const groupKey = viewingId || user?.id;
  const { getAccent, getGradient } = useTheme();
  const accent = getAccent(user?.role === 'member');
  const gradient = getGradient(user?.role === 'member');

  const [messages, setMessages] = useState([]);
  const [groupInfo, setGroupInfo] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const flatListRef = useRef(null);
  const loadedOnceRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const activeGroupRef = useRef(groupKey);
  const previousGroupRef = useRef(groupKey);
  activeGroupRef.current = groupKey;

  const loadMessages = useCallback(async (beforeDate = null, append = false) => {
    try {
      const msgs = await chatAPI.getGroupMessages(beforeDate);
      if (activeGroupRef.current !== groupKey) return;
      const msgArray = Array.isArray(msgs) ? msgs : (msgs.messages || []);
      setMessages(prev => mergeChatMessages(prev, msgArray).reverse());
      if (append || !loadedOnceRef.current) {
        setHasMore(msgArray.length >= 50);
      }
      loadedOnceRef.current = true;
      setLoadError(false);
    } catch (err) {
      if (activeGroupRef.current === groupKey) setLoadError(true);
    } finally {
      if (activeGroupRef.current === groupKey) {
        setLoading(false);
        if (append) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    }
  }, [groupKey]);

  const loadGroupInfo = useCallback(async () => {
    try {
      const info = await chatAPI.getGroupInfo();
      if (activeGroupRef.current === groupKey) setGroupInfo(info);
    } catch (err) {
      console.warn('[GroupChat] Could not load group details:', err);
    }
  }, [groupKey]);

  useEffect(() => {
    if (previousGroupRef.current !== groupKey) {
      setText('');
      setSending(false);
      previousGroupRef.current = groupKey;
    }
    setMessages([]);
    setGroupInfo(null);
    setLoading(true);
    setHasMore(true);
    setLoadingMore(false);
    setLoadError(false);
    loadedOnceRef.current = false;
    loadingMoreRef.current = false;
    loadMessages();
    loadGroupInfo();
  }, [groupKey, loadMessages, loadGroupInfo]);

  // Poll for new group messages every 5 seconds — paused while backgrounded
  usePolling(() => loadMessages(null, false), 5000);

  useEffect(() => {
    const memberCount = groupInfo?.memberCount || '';
    navigation.setOptions({
      title: '\uD83D\uDC65 Care Circle Group',
      headerStyle: { backgroundColor: T('rgba(26,29,32,1)', 'background') },
      headerTintColor: T('#fff', 'text'),
      headerTitleStyle: { fontWeight: TYPE.bold, color: T('#fff', 'text') },
      headerRight: () => <HeaderHomeButton />,
    });
  }, [navigation, groupInfo]);

  const handleSend = async () => {
    if (!text.trim() || sending) return;
    haptic.medium();
    const msgText = text.trim();
    setText('');
    setSending(true);

    const tempMsg = {
      _id: 'temp_' + Date.now(),
      text: msgText,
      type: 'text',
      senderId: user?.id,
      senderName: user?.name || 'You',
      senderEmoji: user?.profileEmoji || '\uD83D\uDE0A',
      createdAt: new Date().toISOString(),
      _temp: true,
    };
    setMessages(prev => [tempMsg, ...prev]);

    try {
      const sent = await chatAPI.sendGroupMessage(msgText);
      if (!sent?._id) throw new Error('Message response missing ID');
      if (activeGroupRef.current !== groupKey) return;
      setMessages(prev => mergeChatMessages(prev.filter(m => m._id !== tempMsg._id), [sent]).reverse());
    } catch (err) {
      if (activeGroupRef.current !== groupKey) return;
      setMessages(prev => prev.map(m => m._id === tempMsg._id ? { ...m, _failed: true, _temp: false } : m));
    } finally {
      if (activeGroupRef.current === groupKey) setSending(false);
    }
  };

  const loadOlderMessages = () => {
    if (!hasMore || loadingMoreRef.current || messages.length === 0) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const oldestMsg = messages[messages.length - 1];
    if (oldestMsg) {
      loadMessages(oldestMsg.createdAt, true);
    }
  };

  const handleRetry = async (msg) => {
    setMessages(prev => prev.map(m => m._id === msg._id ? { ...m, _failed: false, _temp: true } : m));
    try {
      const sent = await chatAPI.sendGroupMessage(msg.text);
      if (!sent?._id) throw new Error('Message response missing ID');
      if (activeGroupRef.current !== groupKey) return;
      setMessages(prev => mergeChatMessages(prev.filter(m => m._id !== msg._id), [sent]).reverse());
    } catch (err) {
      if (activeGroupRef.current !== groupKey) return;
      setMessages(prev => prev.map(m => m._id === msg._id ? { ...m, _failed: true, _temp: false } : m));
    }
  };

  // Build a senderId → avatar map from groupInfo so group chat shows photos
  const avatarMap = groupInfo?.members?.reduce((acc, m) => {
    if (m.id && m.avatar) acc[m.id.toString()] = m.avatar;
    return acc;
  }, {}) || {};

  const isMe = (msg) => {
    const senderId = msg.senderId?._id || msg.senderId;
    return senderId === user?.id;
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

  const renderMessage = ({ item: msg }) => {
    const mine = isMe(msg);
    const isSystem = msg.type === 'system';
    const isAlert = msg.type === 'alert';
    const isAck = msg.type === 'acknowledgment';

    if (isSystem) {
      return (
        <View style={styles.systemMsgContainer}>
          <Text style={styles.systemMsgText}>ℹ️ {msg.text}</Text>
        </View>
      );
    }

    if (isAlert) {
      return (
        <View style={styles.alertMsgContainer}>
          <Text style={styles.alertMsgIcon}>🔔</Text>
          <View style={styles.alertMsgContent}>
            <Text style={styles.alertMsgLabel}>GLUCOSE ALERT</Text>
            <Text style={styles.alertMsgText}>{msg.text}</Text>
            <Text style={styles.alertMsgTime}>{formatTime(msg.createdAt)}</Text>
          </View>
        </View>
      );
    }

    if (isAck) {
      return (
        <View style={styles.ackMsgContainer}>
          <Text style={styles.ackMsgIcon}>✅</Text>
          <View style={styles.ackMsgContent}>
            <Text style={styles.ackMsgLabel} numberOfLines={1}>{msg.senderName || 'Someone'} acknowledged</Text>
            <Text style={styles.ackMsgText}>{msg.text}</Text>
            <Text style={styles.ackMsgTime}>{formatTime(msg.createdAt)}</Text>
          </View>
        </View>
      );
    }

    const bubbleInner = (
      <>
        {!mine && (
          <Text style={[styles.senderName, { color: accent }]}>{msg.senderName || 'Unknown'}</Text>
        )}
        <Text style={[styles.msgText, mine ? styles.msgTextMe : styles.msgTextOther]}>
          {msg.text}
        </Text>
        <Text style={[styles.timeText, mine ? styles.timeTextMe : styles.timeTextOther]}>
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
      <View style={[styles.msgLane, mine ? styles.msgLaneRight : styles.msgLaneLeft]}>
        <View style={[styles.laneGlow, mine ? styles.laneGlowMe : styles.laneGlowOther]} />
      <View style={[styles.msgRow, mine ? styles.msgRowRight : styles.msgRowLeft]}>
        {!mine && (
          <ChatAvatar name={msg.senderName || 'Member'} size={32} avatarUri={avatarMap[msg.senderId?._id || msg.senderId] || null} />
        )}
        {!mine && <View style={styles.orbitDot} />}
        {mine ? (
          <LinearGradient
            colors={gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.bubble, styles.bubbleMe, msg._temp && styles.bubbleSending]}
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
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={accent} />
          <Text style={styles.loadingText}>Loading group chat...</Text>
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
        {/* Group Banner */}
        <View style={styles.chatBanner}>
          <View style={[styles.bannerAvatar, { borderColor: T('#9AA3AD40', 'border') }]}>
            <Text style={styles.chatBannerEmoji}>👥</Text>
          </View>
          <View style={styles.bannerTextWrap}>
            <Text style={styles.chatBannerName}>Care Circle Group</Text>
            {Array.isArray(groupInfo?.members) && (
              <View style={styles.memberPills}>
                {groupInfo.members.map((m, i) => (
                  <View key={i} style={styles.memberPill}>
                    <Text style={styles.memberPillText}>{m.name?.split(' ')[0]}</Text>
                  </View>
                ))}
              </View>
            )}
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
          inverted
          contentContainerStyle={styles.messagesList}
          onEndReached={loadOlderMessages}
          onEndReachedThreshold={0.3}
          removeClippedSubviews={true}
          maxToRenderPerBatch={10}
          windowSize={10}
          ListFooterComponent={loadingMore ? (
            <ActivityIndicator size="small" color={accent} style={{ padding: 10 }} />
          ) : null}
          ListEmptyComponent={!loadError ? (
            <View style={styles.emptyChat}>
              <Text style={styles.emptyChatEmoji}>{'\uD83D\uDC65'}</Text>
              <Text style={styles.emptyChatTitle}>Group chat is empty</Text>
              <Text style={styles.emptyChatText}>
                Send a message to your whole Care Circle!
              </Text>
            </View>
          ) : null}
        />

        {/* Input Bar */}
        {Platform.OS === 'ios' ? (
          <View style={styles.inputBar}>
            <View style={styles.inputWrap}>
              <TextInput style={styles.textInput} accessibilityLabel="Message the group" placeholder="Message the group..." placeholderTextColor={T("#888", 'text')} value={text} onChangeText={setText} multiline maxLength={1000} returnKeyType="default" />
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
        ) : (
          <View style={styles.inputBar}>
            <View style={styles.inputWrap}>
              <TextInput style={styles.textInput} accessibilityLabel="Message the group" placeholder="Message the group..." placeholderTextColor={T("#888", 'text')} value={text} onChangeText={setText} multiline maxLength={1000} returnKeyType="default" />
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
  loadError: { padding: 10, alignItems: 'center' },
  loadErrorText: { color: '#FF8B8B', fontSize: TYPE.sm },
  failedText: { fontSize: 10, color: '#CC2222', marginTop: 2, textAlign: 'right' },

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
    backgroundColor: 'rgba(154,163,173,0.22)',
    marginRight: 12,
  },
  chatBannerEmoji: { fontSize: TYPE.xxl },
  bannerTextWrap: { flex: 1 },
  chatBannerName: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  memberPills: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4, gap: 4 },
  memberPill: {
    backgroundColor: 'rgba(94,168,232,0.22)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(94,168,232,0.35)',
  },
  memberPillText: { fontSize: TYPE.xs, color: '#5EA8E8', fontWeight: TYPE.medium },

  messagesList: { paddingHorizontal: 12, paddingVertical: 14 },

  msgLane: { position: 'relative', marginVertical: 7 },
  msgLaneLeft: { paddingRight: 40 },
  msgLaneRight: { paddingLeft: 40 },
  laneGlow: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    borderRadius: 22,
  },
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

  avatarCircle: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: 'rgba(94,168,232,0.25)', borderWidth: 1.5, justifyContent: 'center', alignItems: 'center', marginRight: 6,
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
  avatarText: { fontSize: TYPE.md },

  bubble: { maxWidth: '80%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.20, shadowRadius: 14, elevation: 3 },
  bubbleMe: { borderBottomRightRadius: 6 },
  bubbleOther: { backgroundColor: 'rgba(33,37,41,0.78)', borderBottomLeftRadius: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  bubbleSending: { opacity: 0.6 },

  senderName: { fontSize: TYPE.xs, fontWeight: TYPE.bold, marginBottom: 2, textTransform: 'uppercase', letterSpacing: 0.3 },

  msgText: { fontSize: TYPE.md, lineHeight: 20 },
  msgTextMe: { color: '#fff' },
  msgTextOther: { color: '#fff' },

  timeText: { fontSize: TYPE.xs, marginTop: 4 },
  timeTextMe: { color: 'rgba(255,255,255,0.85)', textAlign: 'right' },
  timeTextOther: { color: 'rgba(255,255,255,0.45)' },

  systemMsgContainer: {
    alignSelf: 'center', backgroundColor: 'rgba(33,37,41,0.60)', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 6, marginVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)',
  },
  systemMsgText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.55)', textAlign: 'center' },

  alertMsgContainer: {
    flexDirection: 'row', backgroundColor: 'rgba(40,10,10,0.80)', borderRadius: 16,
    padding: 14, marginVertical: 6, borderLeftWidth: 4, borderLeftColor: '#CC2222', alignSelf: 'stretch',
    borderWidth: 1, borderColor: 'rgba(204,34,34,0.30)',
  },
  alertMsgIcon: { fontSize: TYPE.h3, marginRight: 10 },
  alertMsgContent: { flex: 1 },
  alertMsgLabel: { fontSize: TYPE.xs, fontWeight: TYPE.extrabold, color: '#CC2222', marginBottom: 4, letterSpacing: 0.8, textTransform: 'uppercase' },
  alertMsgText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.90)', lineHeight: 20 },
  alertMsgTime: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 4 },

  ackMsgContainer: {
    flexDirection: 'row', backgroundColor: 'rgba(0,30,25,0.80)', borderRadius: 16,
    padding: 14, marginVertical: 6, borderLeftWidth: 4, borderLeftColor: '#9AA3AD', alignSelf: 'stretch',
    borderWidth: 1, borderColor: 'rgba(154,163,173,0.30)',
  },
  ackMsgIcon: { fontSize: TYPE.h3, marginRight: 10 },
  ackMsgContent: { flex: 1 },
  ackMsgLabel: { fontSize: TYPE.xs, fontWeight: TYPE.extrabold, color: '#9AA3AD', marginBottom: 4, letterSpacing: 0.5, textTransform: 'uppercase' },
  ackMsgText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.90)', lineHeight: 20 },
  ackMsgTime: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 4 },

  emptyChat: {
    alignItems: 'center', paddingVertical: 60, paddingHorizontal: 24,
    backgroundColor: 'rgba(33,37,41,0.58)', borderRadius: 28,
    marginHorizontal: 10, marginTop: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
    transform: [{ scaleY: -1 }],
  },
  emptyChatEmoji: { fontSize: 50, marginBottom: 12 },
  emptyChatTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  emptyChatText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center' },

  inputBar: {
    flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 10,
    paddingVertical: 8, backgroundColor: 'rgba(26,29,32,0.96)', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)',
  },
  inputWrap: { flex: 1, marginRight: 8 },
  textInput: {
    minHeight: 40, maxHeight: 100, backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, fontSize: TYPE.md, color: '#fff',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  sendButton: {
    width: 42, height: 42, borderRadius: 21, overflow: 'hidden',
  },
  sendGradient: {
    width: 42, height: 42, borderRadius: 21, justifyContent: 'center', alignItems: 'center',
  },
  sendDisabledInner: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center',
  },
  sendButtonDisabled: {},
  sendButtonText: { fontSize: TYPE.xl, color: '#fff', fontWeight: TYPE.bold },
}));
