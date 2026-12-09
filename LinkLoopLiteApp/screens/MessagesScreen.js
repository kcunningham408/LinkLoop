import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Image,
    Modal,
    Platform,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavTopRow } from '../components/ScreenHeader';
import { avatarColorFor } from '../config/avatars';
import BRAND from '../config/brand';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { chatAPI, circleAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now - d;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return days[d.getDay()];
  }
  return (d.getMonth() + 1) + '/' + d.getDate();
}

function getLastMessagePreview(lastMessage) {
  if (!lastMessage) return 'No messages yet';
  const text = lastMessage.text || '';
  return text.length > 50 ? text.slice(0, 50) + '…' : text;
}

// Memoized list row — avoids re-rendering every conversation whenever the
// parent re-renders (compose modal, refresh spinner, etc.)
const ConversationRow = memo(function ConversationRow({ convo, accent, onPress }) {
  const preview = getLastMessagePreview(convo.lastMessage);
  const hasUnread = convo.unreadCount > 0;
  const name = convo.otherPerson.name || 'Care Circle Member';
  const initial = name.charAt(0).toUpperCase();
  const avatarBg = avatarColorFor(name);
  const timeLabel = convo.lastMessage ? formatTime(convo.lastMessage.createdAt) : '';
  const senderPrefix = convo.lastMessage?.senderName ? `${convo.lastMessage.senderName}: ` : '';
  const avatarUri = convo.otherPerson.avatar || null;

  return (
    <TouchableOpacity
      style={styles.row}
      onPress={() => { haptic.light(); onPress(convo); }}
      activeOpacity={0.65}
    >
      {/* Avatar */}
      <View style={[styles.avatar, { backgroundColor: avatarBg + '28', borderColor: avatarBg + '55', overflow: 'hidden' }]}>
        {avatarUri ? (
          <Image source={{ uri: avatarUri }} style={{ width: '100%', height: '100%', borderRadius: 999 }} />
        ) : (
          <Text style={[styles.avatarInitial, { color: avatarBg }]}>{initial}</Text>
        )}
        {hasUnread && <View style={[styles.avatarBadge, { backgroundColor: BRAND.GLUCOSE.inRange }]} />}
      </View>

      {/* Content */}
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={[styles.personName, hasUnread && styles.personNameUnread]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[styles.timestamp, hasUnread && { color: accent }]}>{timeLabel}</Text>
        </View>
        <Text style={[styles.preview, hasUnread && styles.previewUnread]} numberOfLines={1}>
          {senderPrefix}{preview}
        </Text>
        <View style={styles.rowMeta}>
          <Text style={styles.relationshipLabel}>{convo.relationship === 'warrior' ? 'T1D WARRIOR' : (convo.relationship || 'CIRCLE MEMBER').replace('_', ' ').toUpperCase()}</Text>
          {hasUnread ? <View style={[styles.unreadPill, { backgroundColor: accent }]}><Text style={styles.unreadPillText}>{convo.unreadCount}</Text></View> : <Ionicons name="chevron-forward" size={14} color={T("rgba(220,230,240,0.24)", 'text')} />}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export default function MessagesScreen({ route, navigation }) {
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const insets = useSafeAreaInsets();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);
  const [conversations, setConversations] = useState([]);
  const [pendingOpenCircleId, setPendingOpenCircleId] = useState(null);
  const unreadCount = conversations.reduce((sum, convo) => sum + (convo.unreadCount || 0), 0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [groupLastMessage, setGroupLastMessage] = useState(null);
  const [groupPreviewError, setGroupPreviewError] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsError, setContactsError] = useState(null);

  const loadConversations = useCallback(async () => {
    try {
      setError(null);
      const [convoData, groupData] = await Promise.allSettled([
        chatAPI.getConversations(),
        chatAPI.getGroupMessages(),
      ]);
      if (convoData.status === 'fulfilled') {
        setConversations(Array.isArray(convoData.value) ? convoData.value : []);
      } else {
        setError('Could not load messages.');
      }
      if (groupData.status === 'fulfilled') {
        const msgs = Array.isArray(groupData.value) ? groupData.value : (groupData.value?.messages || []);
        setGroupLastMessage(msgs.length > 0 ? msgs[msgs.length - 1] : null);
        setGroupPreviewError(false);
      } else {
        setGroupPreviewError(true);
        console.warn('[Messages] Could not load group preview:', groupData.reason);
      }
    } catch (err) {
      setError(err.message || 'Could not load messages');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Reload each time the screen is focused (so unread counts refresh after leaving a chat)
  useFocusEffect(
    useCallback(() => {
      loadConversations();
    }, [loadConversations])
  );

  const handleOpenChat = useCallback((convo) => {
    navigation.navigate('Chat', {
      circleId: convo.circleId,
      memberName: convo.otherPerson.name || 'Care Circle Member',
      memberEmoji: convo.otherPerson.emoji || '\uD83D\uDC64',      memberAvatar: convo.otherPerson.avatar || null,      relationship: convo.relationship,
    });
  }, [navigation]);

  useEffect(() => {
    if (route?.params?.openCircleId) {
      setPendingOpenCircleId(route.params.openCircleId);
    }
  }, [route?.params?.openCircleId]);

  useEffect(() => {
    if (pendingOpenCircleId && conversations.length > 0) {
      const convo = conversations.find(c => c.circleId === pendingOpenCircleId);
      if (convo) {
        handleOpenChat(convo);
        setPendingOpenCircleId(null);
        navigation.setParams({ openCircleId: undefined });
      }
    }
  }, [pendingOpenCircleId, conversations, handleOpenChat, navigation]);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadConversations(); };

  const openCompose = async () => {
    haptic.light();
    setComposeOpen(true);
    setContactsLoading(true);
    setContactsError(null);
    try {
      if (isMember) {
        // Member: fetch their warrior(s)
        const membership = await circleAPI.getMyMembership();
        const circles = membership.circles || [membership];
        setContacts(circles
          .filter(c => c.warrior)
          .map(c => ({
            circleId: c.id,
            name: c.warrior.name,
            emoji: c.warrior.emoji || '💪',
            avatar: c.warrior.avatar || null,
            relationship: 'warrior',
          }))
        );
      } else {
        // Warrior: fetch active circle members who have joined
        const members = await circleAPI.getMembers();
        setContacts(members
          .filter(m => m.status === 'active' && m.memberId)
          .map(m => ({
            circleId: m._id,
            name: m.memberName || m.memberId?.name || 'Member',
            emoji: m.memberEmoji || '👤',
            avatar: m.memberId?.avatar || null,
            relationship: m.relationship,
          }))
        );
      }
    } catch (err) {
      setContactsError('Could not load your Circle.');
    } finally {
      setContactsLoading(false);
    }
  };

  const handleStartChat = (contact) => {
    haptic.light();
    setComposeOpen(false);
    navigation.navigate('Chat', {
      circleId: contact.circleId,
      memberName: contact.name,
      memberEmoji: contact.emoji,
      memberAvatar: contact.avatar,
      relationship: contact.relationship,
    });
  };

  const renderConversation = useCallback(
    ({ item: convo }) => <ConversationRow convo={convo} accent={accent} onPress={handleOpenChat} />,
    [accent, handleOpenChat]
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* ── Shared communications header ── */}
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20 }}><NavTopRow /></View>
      <View style={[styles.header, { paddingTop: 4 }]}> 
        <View style={styles.headerCopy}>
          <Text style={styles.headerEyebrow}>{isMember ? 'STAY CONNECTED' : 'YOUR SUPPORT NETWORK'}</Text>
          <View style={styles.headerTitleRow}><Text style={styles.headerTitle}>Messages</Text>{unreadCount > 0 && <View style={[styles.headerBadge, { backgroundColor: accent }]}><Text style={styles.headerBadgeText}>{unreadCount}</Text></View>}</View>
          <Text style={styles.headerSubtitle}>{isMember ? 'Private support and whole-circle conversation' : 'Talk privately or bring everyone into the loop'}</Text>
        </View>
        <TouchableOpacity
          style={[styles.composeBtn, { backgroundColor: accent + '22', borderColor: accent + '55' }]}
          onPress={openCompose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="New message"
        >
          <Ionicons name="create-outline" size={21} color={accent} />
        </TouchableOpacity>
      </View>

      {error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={[styles.retryBtn, { backgroundColor: accent }]} onPress={loadConversations}>
            <Text style={styles.retryText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={conversations}
          renderItem={renderConversation}
          keyExtractor={(item) => String(item.circleId)}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={accent} colors={[accent]} />
          }
          ItemSeparatorComponent={() => <View style={{ height: 9 }} />}
          ListHeaderComponent={
            <View>
              {/* Group chat row */}
              <Text style={styles.sectionLabel}>GROUP CHAT</Text>
              <TouchableOpacity
                style={styles.groupCard}
                onPress={() => { haptic.light(); navigation.navigate('GroupChat'); }}
                activeOpacity={0.65}
              >
                <LinearGradient colors={[T('rgba(94,168,232,0.25)', 'background'), T('rgba(33,199,172,0.10)', 'background')]} style={StyleSheet.absoluteFill} />
                <View style={[styles.groupAvatar, { borderColor: accent + '55' }]}> 
                  <Ionicons name="people" size={23} color={accent} />
                </View>
                <View style={styles.rowBody}>
                  <View style={styles.rowTop}>
                    <View><Text style={styles.groupName}>Care Circle</Text><Text style={styles.groupBadge}>EVERYONE</Text></View>
                    {groupLastMessage && (
                      <Text style={styles.timestamp}>{formatTime(groupLastMessage.createdAt)}</Text>
                    )}
                  </View>
                  <Text style={styles.groupPreview} numberOfLines={1}>
                    {groupPreviewError
                      ? 'Preview unavailable'
                      : groupLastMessage
                      ? (groupLastMessage.senderName ? groupLastMessage.senderName + ': ' : '') +
                        (groupLastMessage.text?.length > 50 ? groupLastMessage.text.slice(0, 50) + '…' : groupLastMessage.text || 'Sent a message')
                      : 'Start the conversation'}
                  </Text>
                </View>
                <View style={[styles.groupArrow, { backgroundColor: accent + '18' }]}><Ionicons name="arrow-forward" size={17} color={accent} /></View>
              </TouchableOpacity>

              {conversations.length > 0 && (
                <>
                  <Text style={styles.sectionLabel}>DIRECT MESSAGES</Text>
                </>
              )}
            </View>
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>💬</Text>
              <Text style={styles.emptyTitle}>No conversations yet</Text>
              <Text style={styles.emptyText}>
                Start a private message with someone in your Circle.
              </Text>
              <TouchableOpacity style={[styles.retryBtn, { backgroundColor: accent }]} onPress={openCompose}>
                <Text style={styles.retryText}>New message</Text>
              </TouchableOpacity>
            </View>
          }
          contentContainerStyle={{ paddingBottom: 124 + insets.bottom, paddingTop: 2 }}
        />
      )}

      {/* ── Compose / New Message modal ── */}
      <Modal
        visible={composeOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setComposeOpen(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setComposeOpen(false)}
        >
          <TouchableOpacity activeOpacity={1} style={styles.modalSheet}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.97)', 'background') }]} />
            {/* Handle */}
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}><Text style={styles.modalEyebrow}>START A PRIVATE CONVERSATION</Text><Text style={styles.modalTitle}>New message</Text></View>
              <TouchableOpacity onPress={() => setComposeOpen(false)} hitSlop={10}>
                <View style={styles.modalCloseButton}><Ionicons name="close" size={20} color={T("rgba(234,240,246,0.68)", 'text')} /></View>
              </TouchableOpacity>
            </View>

            {contactsLoading ? (
              <ActivityIndicator size="large" color={accent} style={{ paddingVertical: 40 }} />
            ) : contactsError ? (
              <View style={styles.modalEmpty}>
                <Text style={styles.modalEmptyTitle}>{contactsError}</Text>
                <TouchableOpacity style={[styles.retryBtn, { backgroundColor: accent }]} onPress={openCompose}>
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              </View>
            ) : contacts.length === 0 ? (
              <View style={styles.modalEmpty}>
                <Ionicons name="people-outline" size={38} color={accent} style={{ marginBottom: 12 }} />
                <Text style={styles.modalEmptyTitle}>
                  {isMember ? 'No warrior connected yet' : 'No active members yet'}
                </Text>
                <Text style={styles.modalEmptyText}>
                  {isMember
                    ? 'Join a Care Circle to message your warrior.'
                    : 'Once someone joins your circle, you can message them here.'}
                </Text>
              </View>
            ) : (
              contacts.map((contact, idx) => {
                const color = (() => {
                  const colors = [BRAND.ACCENT.loopBlue, BRAND.GLUCOSE.inRange, T('#FFD166', 'background'), BRAND.GLUCOSE.high, T('#FF6B9D', 'background'), BRAND.ACCENT.softSky];
                  let hash = 0;
                  for (let i = 0; i < contact.name.length; i++) hash = contact.name.charCodeAt(i) + ((hash << 5) - hash);
                  return colors[Math.abs(hash) % colors.length];
                })();
                return (
                  <TouchableOpacity
                    key={idx}
                    style={styles.contactRow}
                    onPress={() => handleStartChat(contact)}
                    activeOpacity={0.7}
                  >
                    <View style={[styles.avatar, { backgroundColor: color + '28', borderColor: color + '55', overflow: 'hidden' }]}>
                      {contact.avatar ? (
                        <Image source={{ uri: contact.avatar }} style={{ width: '100%', height: '100%', borderRadius: 999 }} />
                      ) : (
                        <Text style={[styles.avatarInitial, { color }]}>{contact.name[0].toUpperCase()}</Text>
                      )}
                    </View>
                    <View style={styles.rowBody}>
                      <Text style={styles.personName}>{contact.name}</Text>
                      <Text style={styles.preview}>
                        {contact.relationship === 'warrior' ? 'T1D Warrior' : (contact.relationship || 'Circle Member').replace('_', ' ')}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={T("rgba(255,255,255,0.26)", 'text')} />
                  </TouchableOpacity>
                );
              })
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },

  /* ── Header ── */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  headerCopy: { flex: 1 },
  headerEyebrow: { color: '#5EA8E8', fontSize: 9, fontWeight: TYPE.bold, letterSpacing: 1.7, marginBottom: 3 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerTitle: {
    fontSize: 29,
    lineHeight: 34,
    fontWeight: TYPE.black,
    color: '#fff',
    letterSpacing: -0.8,
  },
  headerSubtitle: { color: 'rgba(234,240,246,0.72)', fontSize: 11, lineHeight: 16, marginTop: 3 },
  headerBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  headerBadgeText: { fontSize: 12, fontWeight: TYPE.bold, color: '#fff' },

  /* ── Section label ── */
  sectionLabel: {
    fontSize: 9,
    fontWeight: TYPE.bold,
    color: 'rgba(205,218,247,0.62)',
    letterSpacing: 2,
    paddingHorizontal: 20,
    paddingTop: 17,
    paddingBottom: 9,
  },

  /* ── Rows ── */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(190,214,235,0.16)',
    backgroundColor: 'rgba(16,18,20,0.88)',
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
    flexShrink: 0,
  },
  avatarInitial: { fontSize: 18, fontWeight: TYPE.bold },
  avatarBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#101214',
  },
  rowBody: { flex: 1 },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 4,
  },
  personName: {
    fontSize: 15,
    fontWeight: TYPE.semibold,
    color: 'rgba(250,252,255,0.94)',
    flex: 1,
    marginRight: 8,
  },
  personNameUnread: { color: '#fff', fontWeight: TYPE.bold },
  timestamp: {
    fontSize: 12,
    color: 'rgba(220,230,240,0.64)',
    flexShrink: 0,
  },
  preview: {
    fontSize: 13,
    color: 'rgba(229,236,252,0.70)',
    lineHeight: 18,
  },
  previewUnread: { color: '#F5F8FF' },
  rowMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 7 },
  relationshipLabel: { color: 'rgba(190,214,235,0.68)', fontSize: 7, fontWeight: TYPE.bold, letterSpacing: 1.05 },
  unreadPill: { minWidth: 21, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  unreadPillText: { color: '#fff', fontSize: 9, fontWeight: TYPE.bold },

  /* Whole-circle conversation */
  groupCard: { minHeight: 96, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', marginHorizontal: 16, paddingHorizontal: 15, paddingVertical: 15, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(126,162,255,0.34)', backgroundColor: 'rgba(16,18,20,0.94)', shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 20, shadowOffset: { width: 0, height: 12 } },
  groupAvatar: { width: 52, height: 52, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginRight: 13, borderWidth: 1, backgroundColor: 'rgba(94,168,232,0.15)' },
  groupName: { color: '#fff', fontSize: 16, fontWeight: TYPE.bold, letterSpacing: -0.2 },
  groupBadge: { color: '#5EA8E8', fontSize: 7, fontWeight: TYPE.bold, letterSpacing: 1.3, marginTop: 2 },
  groupPreview: { color: 'rgba(241,245,255,0.78)', fontSize: 11, lineHeight: 16, marginTop: 7 },
  groupArrow: { width: 35, height: 35, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginLeft: 9 },

  /* ── Divider ── */
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginLeft: 80,
  },

  /* ── Error ── */
  errorText: { fontSize: TYPE.md, color: '#FF4F4F', textAlign: 'center', marginBottom: 16 },
  retryBtn: { paddingHorizontal: 24, paddingVertical: 10, borderRadius: 12 },
  retryText: { color: '#fff', fontSize: TYPE.md, fontWeight: TYPE.semibold },

  /* ── Compose button ── */
  composeBtn: {
    width: 44,
    height: 44,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },

  /* ── Compose modal ── */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
    paddingBottom: 36,
    minHeight: 280,
    borderTopWidth: 1,
    borderColor: 'rgba(190,214,235,0.20)',
  },
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.10)',
  },
  modalEyebrow: { color: '#5EA8E8', fontSize: 8, fontWeight: TYPE.bold, letterSpacing: 1.5, marginBottom: 3 },
  modalTitle: {
    fontSize: 22,
    fontWeight: TYPE.bold,
    color: '#fff',
    letterSpacing: -0.3,
  },
  modalCloseButton: { width: 36, height: 36, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)' },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 14,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(190,214,235,0.15)',
    backgroundColor: 'rgba(255,255,255,0.035)',
  },
  modalEmpty: { alignItems: 'center', padding: 32 },
  modalEmptyIcon: { fontSize: 36, marginBottom: 12 },
  modalEmptyTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6, textAlign: 'center' },
  modalEmptyText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', textAlign: 'center', lineHeight: 20 },

  /* ── Empty ── */
  empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: 40 },
  emptyIcon: { fontSize: 40, marginBottom: 16 },
  emptyTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8, textAlign: 'center' },
  emptyText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.45)', textAlign: 'center', lineHeight: 22 },
}));
