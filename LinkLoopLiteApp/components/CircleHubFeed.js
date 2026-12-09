/**
 * CircleHubFeed — the Care timeline.
 *
 * One chronological list for the whole circle: alerts, check-ins and
 * circle messages together, newest first, with a filter row. An alert's
 * response state ("Needs a response", "<name> has it", "Resolved") is
 * visible to every member; members can answer with "I've got this".
 *
 * Data: group messages (chatAPI) + alerts (alertsAPI). Nothing is
 * invented: an empty source simply contributes nothing.
 */
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { haptic } from '../config/haptics';
import { useAuth } from '../context/AuthContext';
import { useDesign } from '../context/ThemeContext';
import { alertsAPI, chatAPI } from '../services/api';

const POST_TYPES = [
  { key: 'update', label: 'Update', icon: 'megaphone-outline' },
  { key: 'checkin', label: 'Check-in', icon: 'heart-outline' },
  { key: 'available', label: 'Available', icon: 'hand-left-outline' },
  { key: 'celebration', label: 'Celebrate', icon: 'sparkles-outline' },
];
const REACTIONS = { heart: ['heart', 'Care'], support: ['shield-checkmark', 'Support'], thanks: ['sparkles', 'Thanks'] };
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'circle', label: 'Circle' },
];

const timeAgo = (value) => {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `${hrs}h` : `${Math.floor(hrs / 24)}d`;
};

export default function CircleHubFeed({ isLinked, onJoin }) {
  const { p } = useDesign();
  const navigation = useNavigation();
  const { user } = useAuth();
  const [posts, setPosts] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [groupInfo, setGroupInfo] = useState(null);
  const [postType, setPostType] = useState('update');
  const [reactingId, setReactingId] = useState(null);
  const [claimingId, setClaimingId] = useState(null);
  const [filter, setFilter] = useState('all');
  const isMember = user?.role === 'member';

  const load = useCallback(async () => {
    if (!isLinked && isMember) { setLoading(false); return; }
    try {
      const [messages, info, alertList] = await Promise.all([
        chatAPI.getGroupMessages().catch(() => []),
        chatAPI.getGroupInfo().catch(() => null),
        alertsAPI.getAlerts().catch(() => []),
      ]);
      const list = Array.isArray(messages) ? messages : messages?.messages || [];
      setPosts(list.slice(-30).reverse());
      setGroupInfo(info);
      setAlerts((Array.isArray(alertList) ? alertList : []).slice(0, 20));
    } finally { setLoading(false); }
  }, [isLinked, isMember]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const publish = async () => {
    const text = draft.trim();
    if (!text || posting) return;
    haptic.medium(); setPosting(true);
    try {
      const post = await chatAPI.sendGroupMessage(text, postType);
      setPosts((prev) => [post, ...prev]);
      setDraft(''); setPostType('update'); haptic.success();
    } finally { setPosting(false); }
  };

  const react = async (post, emoji) => {
    if (reactingId) return;
    haptic.light(); setReactingId(post._id);
    try {
      const result = await chatAPI.reactToGroupMessage(post._id, emoji);
      setPosts((prev) => prev.map((item) => (item._id === post._id ? { ...item, reactions: result.reactions } : item)));
    } finally { setReactingId(null); }
  };

  const claim = async (alert) => {
    if (claimingId) return;
    haptic.medium(); setClaimingId(alert._id);
    try {
      await alertsAPI.acknowledge(alert._id, "I've got this — checking in now");
      haptic.success();
      await load();
    } catch (e) {
      // The list refreshes on the next load; nothing to roll back.
    } finally { setClaimingId(null); }
  };

  const items = useMemo(() => {
    const merged = [
      ...posts.map((post) => ({ kind: 'post', id: `p${post._id}`, at: new Date(post.createdAt).getTime(), post })),
      ...alerts.map((alert) => ({ kind: 'alert', id: `a${alert._id}`, at: new Date(alert.createdAt || alert.timestamp).getTime(), alert })),
    ].filter((i) => Number.isFinite(i.at));
    return merged
      .filter((i) => filter === 'all' || (filter === 'alerts' ? i.kind === 'alert' : i.kind === 'post'))
      .sort((a, b) => b.at - a.at);
  }, [posts, alerts, filter]);

  if (!isLinked && isMember) {
    return (
      <View style={[s.card, { backgroundColor: p.surface, borderColor: p.line, alignItems: 'center', padding: 28 }]}>
        <Ionicons name="people-circle-outline" size={44} color={p.ink} />
        <Text style={[s.emptyTitle, { color: p.ink }]}>Your Care Circle starts here</Text>
        <Text style={[s.emptyText, { color: p.inkSoft }]}>Join a warrior’s Care Circle to see shared updates and respond to alerts.</Text>
        <Pressable onPress={onJoin} style={[s.primary, { backgroundColor: p.ink }]} accessibilityRole="button">
          <Text style={[s.primaryText, { color: p.inkOnInk }]}>Join a Circle</Text>
        </Pressable>
      </View>
    );
  }

  const sevColor = (a) => (a.severity === 'critical' ? p.low : a.severity === 'urgent' ? p.high : p.inkFaint);

  return (
    <View style={{ gap: 14 }}>
      <View style={[s.card, { backgroundColor: p.surface, borderColor: p.line, padding: 18 }]}>
        <View style={s.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={[s.kicker, { color: p.inkFaint }]}>CARE CIRCLE</Text>
            <Text style={[s.title, { color: p.ink }]}>{groupInfo?.ownerName ? `${groupInfo.ownerName}’s people` : 'Your shared space'}</Text>
          </View>
          <View style={[s.count, { backgroundColor: p.surfaceSunk }]}>
            <Ionicons name="people" size={15} color={p.ink} />
            <Text style={[s.countText, { color: p.ink }]}>{groupInfo?.memberCount || '—'}</Text>
          </View>
        </View>

        <View style={s.typeGrid}>
          {[POST_TYPES.slice(0, 2), POST_TYPES.slice(2)].map((row, ri) => (
            <View key={ri} style={s.typeRow}>
              {row.map((t) => {
                const on = postType === t.key;
                return (
                  <Pressable key={t.key} onPress={() => { haptic.selection(); setPostType(t.key); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                    style={[s.type, { backgroundColor: on ? p.ink : p.surfaceSunk }]}>
                    <Ionicons name={t.icon} size={15} color={on ? p.inkOnInk : p.inkSoft} />
                    <Text style={[s.typeText, { color: on ? p.inkOnInk : p.inkSoft }]}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <View style={[s.composer, { backgroundColor: p.surfaceSunk }]}>
          <TextInput
            style={[s.input, { color: p.ink }]}
            value={draft}
            onChangeText={setDraft}
            placeholder={postType === 'available' ? 'Tell the circle when you’re available…' : postType === 'checkin' ? 'How is everyone doing?' : postType === 'celebration' ? 'Share a win with the circle…' : 'Share an update with the circle…'}
            placeholderTextColor={p.inkFaint}
            multiline
            maxLength={1000}
          />
          <Pressable onPress={publish} disabled={!draft.trim() || posting} accessibilityRole="button" accessibilityLabel="Post"
            style={[s.send, { backgroundColor: draft.trim() ? p.ink : p.line }]}>
            {posting ? <ActivityIndicator size="small" color={p.inkOnInk} /> : <Ionicons name="arrow-up" size={18} color={draft.trim() ? p.inkOnInk : p.inkFaint} />}
          </Pressable>
        </View>
      </View>

      <View style={s.filterRow}>
        {FILTERS.map((f) => {
          const on = filter === f.key;
          return (
            <Pressable key={f.key} onPress={() => { haptic.selection(); setFilter(f.key); }} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={[s.filter, { backgroundColor: on ? p.ink : 'transparent', borderColor: on ? p.ink : p.line }]}>
              <Text style={[s.filterText, { color: on ? p.inkOnInk : p.inkSoft }]}>{f.label}</Text>
            </Pressable>
          );
        })}
        <Pressable onPress={() => navigation.navigate('GroupChat')} style={{ marginLeft: 'auto' }} hitSlop={8} accessibilityRole="button">
          <Text style={[s.link, { color: p.ink }]}>Open conversation</Text>
        </Pressable>
      </View>

      {loading ? (
        <ActivityIndicator color={p.ink} style={{ padding: 36 }} />
      ) : items.length === 0 ? (
        <View style={[s.card, { backgroundColor: p.surface, borderColor: p.line, alignItems: 'center', padding: 28 }]}>
          <Ionicons name="sparkles-outline" size={28} color={p.ink} />
          <Text style={[s.emptyTitle, { color: p.ink }]}>{filter === 'alerts' ? 'No alerts' : 'Start the circle'}</Text>
          <Text style={[s.emptyText, { color: p.inkSoft }]}>{filter === 'alerts' ? 'Alerts and who responded to them will appear here.' : 'Share an update or let everyone know you’re available.'}</Text>
        </View>
      ) : (
        items.map((item) => {
          if (item.kind === 'alert') {
            const a = item.alert;
            const acks = Array.isArray(a.acknowledgments) ? a.acknowledgments : [];
            const resolved = a.status === 'resolved';
            return (
              <View key={item.id} style={[s.card, s.alertCard, { backgroundColor: p.surface, borderColor: p.line }]}>
                <View style={[s.edge, { backgroundColor: sevColor(a) }]} />
                <View style={{ flex: 1, padding: 16 }}>
                  <View style={s.rowBetween}>
                    <Text style={[s.kicker, { color: p.inkFaint }]}>ALERT</Text>
                    <Text style={[s.time, { color: p.inkFaint }]}>{timeAgo(item.at)}</Text>
                  </View>
                  <Text style={[s.postName, { color: p.ink, marginTop: 4 }]}>{a.title}</Text>
                  {a.message ? <Text style={[s.postText, { color: p.inkSoft }]} numberOfLines={3}>{a.message}</Text> : null}
                  {resolved ? (
                    <Text style={[s.state, { color: p.inkSoft, marginTop: 12 }]}>Resolved</Text>
                  ) : acks.length > 0 ? (
                    <View style={s.stateRow}>
                      <Ionicons name="checkmark-circle" size={18} color={p.inRange} />
                      <Text style={[s.state, { color: p.ink }]}>{acks[acks.length - 1].userName} has it{acks.length > 1 ? ` (+${acks.length - 1})` : ''}</Text>
                    </View>
                  ) : (
                    <View style={s.stateRow}>
                      <Text style={[s.state, { color: p.high }]}>Needs a response</Text>
                      {isMember && (
                        <Pressable onPress={() => claim(a)} disabled={claimingId === a._id} accessibilityRole="button"
                          accessibilityLabel="I've got this. Lets the circle know you're handling it"
                          style={[s.claim, { backgroundColor: p.ink, opacity: claimingId === a._id ? 0.6 : 1 }]}>
                          <Text style={[s.claimText, { color: p.inkOnInk }]}>{claimingId === a._id ? 'Sending…' : "I've got this"}</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              </View>
            );
          }
          const post = item.post;
          const mine = String(post.senderId) === String(user?.id);
          const type = POST_TYPES.find((t) => t.key === post.hubType);
          return (
            <View key={item.id} style={[s.card, { backgroundColor: p.surface, borderColor: p.line, flexDirection: 'row', gap: 12, padding: 16 }]}>
              <View style={[s.avatar, { backgroundColor: mine ? p.ink : p.surfaceSunk }]}>
                <Text style={[s.avatarText, { color: mine ? p.inkOnInk : p.ink }]}>{(post.senderName || '?')[0].toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={s.rowBetween}>
                  <View style={s.nameRow}>
                    <Text style={[s.postName, { color: p.ink }]} numberOfLines={1}>{post.senderName || 'Circle member'}</Text>
                    {type && <Text style={[s.typeTag, { color: p.inkSoft }]}>{type.label}</Text>}
                  </View>
                  <Text style={[s.time, { color: p.inkFaint }]}>{timeAgo(post.createdAt)}</Text>
                </View>
                <Text style={[s.postText, { color: p.ink }]}>{post.text}</Text>
                <View style={s.reactionRow}>
                  {Object.entries(REACTIONS).map(([key, [icon, label]]) => {
                    const list = post.reactions?.filter((r) => r.emoji === key) || [];
                    const on = list.some((r) => String(r.userId) === String(user?.id));
                    return (
                      <Pressable key={key} onPress={() => react(post, key)} disabled={reactingId === post._id} accessibilityRole="button"
                        style={[s.reaction, { borderColor: on ? p.ink : p.line, backgroundColor: on ? p.ink : 'transparent' }]}>
                        <Ionicons name={on ? icon : `${icon}-outline`} size={14} color={on ? p.inkOnInk : p.inkSoft} />
                        <Text style={[s.reactionText, { color: on ? p.inkOnInk : p.inkSoft }]}>{list.length || label}</Text>
                      </Pressable>
                    );
                  })}
                  <Pressable onPress={() => navigation.navigate('GroupChat')} style={s.reply} accessibilityRole="button">
                    <Ionicons name="chatbubble-outline" size={14} color={p.inkSoft} />
                    <Text style={[s.reactionText, { color: p.inkSoft }]}>Reply</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 26, borderWidth: StyleSheet.hairlineWidth },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kicker: { fontSize: 12, fontWeight: '600', letterSpacing: 1.4 },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.6, marginTop: 2 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 13, borderRadius: 18 },
  countText: { fontSize: 15, fontWeight: '700' },
  typeGrid: { gap: 8, marginTop: 16 },
  typeRow: { flexDirection: 'row', gap: 8 },
  type: { flex: 1, paddingHorizontal: 12, minHeight: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  typeText: { fontSize: 13, fontWeight: '600' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, borderRadius: 22, paddingLeft: 16, paddingRight: 8, paddingVertical: 6 },
  input: { flex: 1, minHeight: 44, maxHeight: 96, fontSize: 16, lineHeight: 21, paddingVertical: 10 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  filter: { minHeight: 38, paddingHorizontal: 13, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  filterText: { fontSize: 14, fontWeight: '600' },
  link: { fontSize: 14, fontWeight: '600', textDecorationLine: 'underline' },
  alertCard: { flexDirection: 'row', overflow: 'hidden' },
  edge: { width: 5 },
  postName: { fontSize: 17, fontWeight: '700', flexShrink: 1 },
  postText: { fontSize: 16, lineHeight: 22, marginTop: 4 },
  time: { fontSize: 13 },
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' },
  state: { fontSize: 15, fontWeight: '600' },
  claim: { minHeight: 40, paddingHorizontal: 18, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  claimText: { fontSize: 15, fontWeight: '700' },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 17, fontWeight: '700' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  typeTag: { fontSize: 13, fontWeight: '500' },
  reactionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  reaction: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1 },
  reactionText: { fontSize: 13, fontWeight: '600' },
  reply: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4, minHeight: 34 },
  emptyTitle: { fontSize: 18, fontWeight: '700', marginTop: 10 },
  emptyText: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 6 },
  primary: { marginTop: 18, minHeight: 48, borderRadius: 24, paddingHorizontal: 26, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 16, fontWeight: '700' },
});
