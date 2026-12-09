import { useNavigation } from '@react-navigation/native';
import * as ExpoClipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Dimensions, Image, Linking, Modal, Platform, RefreshControl, ScrollView, Share, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeartBlueIcon, HeartShieldIcon, KeyIcon, LinkChainIcon, PeopleGroupIcon } from '../components/ScreenIcons';
import CircleHubFeed from '../components/CircleHubFeed';
import { FadeIn, stagger } from '../config/animations';
import BRAND from '../config/brand';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { formatGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useDesign, useTheme } from '../context/ThemeContext';
import { useViewing } from '../context/ViewingContext';
import { alertsAPI, circleAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
const SCREEN_W = Dimensions.get('window').width;

// Platform-specific download URLs
const APP_DOWNLOAD_URL = Platform.OS === 'android'
  ? 'https://play.google.com/store/apps/details?id=com.vibecmd.linkloop'
  : 'https://apps.apple.com/app/linkloop/id6746382498';

const RELATIONSHIPS = [
  { value: 'parent', label: 'Parent', emoji: '👨‍👩‍👧' },
  { value: 'sibling', label: 'Sibling', emoji: '🧑‍🤝‍🧑' },
  { value: 'friend', label: 'Friend', emoji: '🤝' },
  { value: 'school_nurse', label: 'School Nurse', emoji: '🩺' },
  { value: 'coach', label: 'Coach', emoji: '🏃' },
  { value: 't1d_buddy', label: 'T1D Buddy', emoji: '🩸' },
  { value: 'other', label: 'Other', emoji: '👤' },
];

// Avatar palette — rotates per member name for consistent, branded avatar colors
const AVATAR_COLORS = [
  BRAND.ACCENT.loopBlue,
  BRAND.GLUCOSE.inRange,
  T('#FFD166', 'text'),
  BRAND.GLUCOSE.high,
  T('#FF6B9D', 'text'),
  BRAND.ACCENT.softSky,
  T('#5CC8FF', 'text'),
];

function getMemberAvatarColor(name = '') {
  let hash = 0;
  for (let i = 0; i < name.length; i++) { hash = name.charCodeAt(i) + ((hash << 5) - hash); }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function MemberAvatar({ name, isActive = true, size = 52, avatarUri = null }) {
  const color = getMemberAvatarColor(name);
  const initial = (name || '?')[0].toUpperCase();
  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      <View style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: color + '22', borderWidth: 2, borderColor: color + '60',
        alignItems: 'center', justifyContent: 'center',
        shadowColor: color, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
        elevation: 6, overflow: 'hidden',
      }}>
        {avatarUri ? (
          <Image source={{ uri: avatarUri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
        ) : (
          <Text style={{ fontSize: size * 0.38, fontWeight: '800', color }}>
            {initial}
          </Text>
        )}
      </View>
      {/* Status dot */}
      <View style={{
        position: 'absolute', bottom: 1, right: 1,
        width: 12, height: 12, borderRadius: 6,
        backgroundColor: isActive ? BRAND.GLUCOSE.inRange : BRAND.ACCENT.loopBlue,
        borderWidth: 2, borderColor: T('#101214', 'border'),
        shadowColor: isActive ? BRAND.GLUCOSE.inRange : BRAND.ACCENT.loopBlue,
        shadowOpacity: 0.8, shadowRadius: 4,
      }} />
    </View>
  );
}

export default function CareCircleScreen() {
  const insets = useSafeAreaInsets();
  const { p: d } = useDesign();
  const { user, updateUser, checkAuth } = useAuth();
  const { getAccent, getGradient } = useTheme();
  const { isViewingOther, viewingId } = useViewing();
  const isMember = isViewingOther || user?.role === 'member';
  const isLinked = !!(viewingId || user?.linkedOwnerId || user?.activeViewingId);
  const accent = getAccent(isMember);
  const gradient = getGradient(isMember);
  const navigation = useNavigation();
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newRelationship, setNewRelationship] = useState('parent');
  const [saving, setSaving] = useState(false);
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [roster, setRoster] = useState([]);
  const [activeOpen, setActiveOpen] = useState(true);
  const [pendingOpen, setPendingOpen] = useState(true);
  const [expandedMemberId, setExpandedMemberId] = useState(null);
  const [circleView, setCircleView] = useState('hub');

  const SectionToggle = ({ title, count, open, onPress }) => (
    <TouchableOpacity style={styles.sectionToggle} onPress={onPress} activeOpacity={0.75}>
      <View>
        <Text style={styles.sectionToggleTitle}>{title}</Text>
        <Text style={styles.sectionToggleSubtitle}>{count} {title.toLowerCase()}</Text>
      </View>
      <Text style={[styles.sectionToggleChevron, open && styles.sectionToggleChevronOpen]}>›</Text>
    </TouchableOpacity>
  );

  // Real sharing settings — seeded from the server-stored user settings
  const [shareGlucose, setShareGlucose] = useState(user?.settings?.shareRealTimeGlucose ?? true);
  const [shareLowAlerts, setShareLowAlerts] = useState(user?.settings?.lowAlerts ?? true);
  const [shareHighAlerts, setShareHighAlerts] = useState(user?.settings?.highAlerts ?? true);

  const handleToggleSetting = async (key, currentVal, setter) => {
    const newVal = !currentVal;
    setter(newVal); // optimistic update
    try {
      await updateUser({ settings: { [key]: newVal } });
    } catch (err) {
      setter(currentVal); // revert on failure
      Alert.alert('Error', 'Could not save setting. Please try again.');
    }
  };

  const loadMembers = useCallback(async () => {
    try {
      if (isMember) {
        // Members see the roster instead
        const rosterData = await circleAPI.getRoster();
        setRoster(rosterData);
      } else {
        const data = await circleAPI.getMembers();
        setMembers(data);
      }
    } catch (err) {
      // circle load failed — UI shows empty state
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isMember]);

  const loadBadges = useCallback(async () => {
    try {
      const active = await alertsAPI.getActiveAlerts().catch(() => ({ activeCount: 0 }));
      setActiveAlertCount(active.activeCount || 0);
    } catch (err) {
      // badge count load failed — stays at 0
    }
  }, []);

  useEffect(() => { loadMembers(); loadBadges(); }, [loadMembers, loadBadges]);
  const onRefresh = () => { haptic.light(); setRefreshing(true); loadMembers(); loadBadges(); };

  const handleCreateInvite = async () => {
    if (!newName.trim()) { Alert.alert('Error', 'Please enter a name'); return; }
    setSaving(true);
    try {
      const rel = RELATIONSHIPS.find(r => r.value === newRelationship);
      const data = await circleAPI.createInvite(newName.trim(), rel?.emoji || '👤', newRelationship, { viewGlucose: true, receiveLowAlerts: true, receiveHighAlerts: false });
      setInviteCode(data.inviteCode);
      setShowInviteModal(false);
      setShowCodeModal(true);
      setNewName('');
      loadMembers();
    } catch (err) { Alert.alert('Error', err.message || 'Could not create invite'); }
    finally { setSaving(false); }
  };

  const handleJoinCircle = async () => {
    if (!joinCode.trim()) { Alert.alert('Error', 'Please enter an invite code'); return; }
    setSaving(true);
    try {
      const data = await circleAPI.joinCircle(joinCode.trim());
      // Refresh user profile so role + linkedOwnerId update immediately in the app
      await checkAuth();
      Alert.alert('Success!', 'Joined ' + data.owner.name + "'s Care Circle");
      setShowJoinModal(false);
      setJoinCode('');
      loadMembers();
    } catch (err) { Alert.alert('Error', err.message || 'Invalid invite code'); }
    finally { setSaving(false); }
  };

  const getInviteMessage = () => {
    const userName = user?.name || 'Someone';
    return `Hey! ${userName} invited you to join their Care Circle on LinkLoop — a T1D wellness app that keeps your support team in the loop.\n\n` +
      `📲 Download LinkLoop:\n${APP_DOWNLOAD_URL}\n\n` +
      `🔑 Your invite code: ${inviteCode}\n\n` +
      `Open the app → Care Circle → "Join a Circle" → enter the code above.`;
  };

  const handleShareCode = async () => {
    haptic.medium();
    try {
      await Share.share({
        message: getInviteMessage(),
      });
    } catch (err) {}
  };

  const handleTextInvite = async () => {
    const message = getInviteMessage();
    const encoded = encodeURIComponent(message);
    // iOS uses &body=, Android uses ?body=
    const separator = Platform.OS === 'ios' ? '&' : '?';
    const smsUrl = `sms:${separator}body=${encoded}`;
    try {
      const supported = await Linking.canOpenURL(smsUrl);
      if (supported) {
        await Linking.openURL(smsUrl);
      } else {
        // Fallback to Share sheet if SMS isn't available
        handleShareCode();
      }
    } catch (err) {
      // Fallback to Share sheet
      handleShareCode();
    }
  };

  const handleTogglePermission = async (memberId, permKey, currentVal) => {
    try { await circleAPI.updateMember(memberId, { permissions: { [permKey]: !currentVal } }); loadMembers(); }
    catch (err) { Alert.alert('Error', 'Could not update permissions'); }
  };

  // Primary responders are notified first when an urgent alert goes
  // unacknowledged; everyone else is the second escalation tier.
  const handleToggleResponderTier = async (memberId, currentTier) => {
    haptic.selection();
    const next = currentTier === 'primary' ? 'standard' : 'primary';
    try { await circleAPI.updateMember(memberId, { responderTier: next }); loadMembers(); }
    catch (err) { Alert.alert('Error', 'Could not update responder tier'); }
  };

  const handleRemoveMember = (memberId, name) => {
    haptic.warning();
    Alert.alert(
      'Remove from Circle',
      `Are you sure you want to remove ${name} from your Care Circle?\n\nThey will lose access to your glucose data, alerts, and group chat.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove ' + name,
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Confirm Removal',
              `This will immediately remove ${name}. They can only rejoin with a new invite code.`,
              [
                { text: 'Keep in Circle', style: 'cancel' },
                {
                  text: 'Yes, Remove',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await circleAPI.removeMember(memberId);
                      loadMembers();
                      Alert.alert('Done', `${name} has been removed from your Care Circle.`);
                    } catch (err) {
                      Alert.alert('Error', 'Could not remove member. Please try again.');
                    }
                  },
                },
              ]
            );
          },
        },
      ]
    );
  };

  const activeMembers = members.filter(m => m.status === 'active');
  const pendingMembers = members.filter(m => m.status === 'pending');

  // (old AvatarCircle / SectionLabel helpers removed – premium JSX uses inline styles)

  const txtShadow = { textShadowColor: 'rgba(0,0,0,0.9)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 };

  // Glow pulse for the hero ring
  const ringPulse = useSharedValue(0.4);
  useEffect(() => {
    ringPulse.value = withRepeat(
      withTiming(1, { duration: 2800, easing: Easing.inOut(Easing.ease) }),
      -1, true,
    );
  }, []);
  const ringGlowStyle = useAnimatedStyle(() => ({
    opacity: 0.15 + ringPulse.value * 0.2,
    transform: [{ scale: 1 + ringPulse.value * 0.03 }],
  }));

  // ── Glass card helper ──
  const GlassCard = ({ children, style }) => (
    <View style={[styles.glassCard, style]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
      {children}
    </View>
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 124 + insets.bottom, paddingTop: insets.top + 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={accent} colors={[accent]} />}
    >
      {/* ── Header: editorial, like Today ── */}
      <View style={styles.careHeader}>
        <Text style={[styles.careEyebrow, { color: d.inkFaint }]}>CARE</Text>
        <Text style={[styles.careTitle, { color: d.ink }]}>{isMember ? 'Care Circle' : 'Your Care Circle'}</Text>
        <Text style={[styles.careSub, { color: d.inkSoft }]}>
          {isMember
            ? isLinked ? 'Supporting a T1D warrior' : "Join a warrior's circle"
            : `${activeMembers.length} member${activeMembers.length !== 1 ? 's' : ''} connected`}
        </Text>
        {!isMember && (
          <View style={styles.careStats}>
            {[['Active', activeMembers.length], ['Pending', pendingMembers.length], ['Alerts', activeAlertCount]].map(([label, n]) => (
              <View key={label} style={styles.careStat}>
                <Text style={[styles.careStatValue, { color: d.ink }]}>{n}</Text>
                <Text style={[styles.careStatLabel, { color: d.inkSoft }]}>{label}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={styles.content}>

        <View style={styles.careActionRow}>
          <TouchableOpacity style={styles.careAction} accessibilityRole="button" onPress={() => navigation.navigate('Alerts')}>
            <Text style={styles.careActionLabel}>Alerts</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.careAction} accessibilityRole="button" onPress={() => navigation.navigate('Messages')}>
            <Text style={styles.careActionLabel}>Messages</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.circleSwitcher}>
          {[
            ['hub', 'Hub'],
            ['people', isMember ? 'People' : 'People & access'],
          ].map(([key, label]) => (
            <TouchableOpacity key={key} style={[styles.circleSwitcherTab, circleView === key && { backgroundColor: accent + '22', borderColor: accent + '55' }]} onPress={() => { haptic.selection(); setCircleView(key); }}>
              <Text style={[styles.circleSwitcherText, circleView === key && { color: T('#fff', 'text') }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {circleView === 'hub' && <CircleHubFeed accent={accent} isLinked={isLinked || !isMember} onJoin={() => setShowJoinModal(true)} />}

        {circleView === 'people' && <>

        {/* ═══ WARRIOR VIEW ═══ */}
        {!isMember && (
          <>
            {/* ── Circle Members ── */}
            <FadeIn delay={stagger(1, 80)}>
              {loading ? (
                <ActivityIndicator size="large" color={accent} style={{ paddingVertical: 40 }} />
              ) : activeMembers.length === 0 && pendingMembers.length === 0 ? (
                <GlassCard>
                  <View style={styles.cardHeader}>
                    <Text style={styles.cardHeaderTitle}>CIRCLE MEMBERS</Text>
                    <TouchableOpacity
                      style={[styles.inviteBtnSmall, { backgroundColor: accent }]}
                      onPress={() => setShowInviteModal(true)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.inviteBtnSmallText}>+ Invite</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.rowDivider} />
                  <View style={{ alignItems: 'center', paddingVertical: 28 }}>
                    <View style={[styles.emptyIconRing, { borderColor: accent + '30' }]}>
                      <PeopleGroupIcon size={36} tint={accent} />
                    </View>
                    <Text style={styles.emptyTitle}>No circle members yet</Text>
                    <Text style={styles.emptyText}>Invite family, friends, or caregivers to stay connected.</Text>
                  </View>
                </GlassCard>
              ) : (
                <GlassCard>
                  <View style={styles.cardHeader}>
                    <Text style={styles.cardHeaderTitle}>CIRCLE MEMBERS</Text>
                    <TouchableOpacity
                      style={[styles.inviteBtnSmall, { backgroundColor: accent }]}
                      onPress={() => setShowInviteModal(true)}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.inviteBtnSmallText}>+ Invite</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.rowDivider} />
                  <SectionToggle
                    title="Active Members"
                    count={activeMembers.length}
                    open={activeOpen}
                    onPress={() => setActiveOpen(open => !open)}
                  />
                  {activeOpen && activeMembers.map((member, idx) => {
                    const isExpanded = expandedMemberId === member._id;
                    return (
                      <View key={member._id}>
                        {/* ── Collapsed row ── */}
                        <TouchableOpacity
                          style={styles.memberRow}
                          onPress={() => {
                            haptic.light();
                            setExpandedMemberId(isExpanded ? null : member._id);
                          }}
                          activeOpacity={0.7}
                        >
                          <MemberAvatar name={member.memberName} isActive={true} avatarUri={member.memberId?.avatar || null} />
                          <View style={styles.memberRowInfo}>
                            <Text style={styles.memberRowName} numberOfLines={1}>{member.memberName}</Text>
                            <Text style={styles.memberRowRelation}>
                              {RELATIONSHIPS.find(r => r.value === member.relationship)?.label || 'Circle Member'}
                            </Text>
                          </View>
                          <Text style={[styles.expandChevron, isExpanded && styles.expandChevronOpen]}>›</Text>
                        </TouchableOpacity>

                        {/* ── Expanded panel ── */}
                        {isExpanded && (
                          <View style={styles.memberExpandPanel}>
                            {/* Permission toggles */}
                            <View style={styles.permToggles}>
                              {[
                                { key: 'viewGlucose', icon: '👁️', label: 'Glucose', color: T('#9AA3AD', 'text') },
                                { key: 'receiveLowAlerts', icon: '🔔', label: 'Alerts', color: T('#CC2222', 'text') },
                              ].map(perm => {
                                const isOn = member.permissions?.[perm.key] ?? true;
                                return (
                                  <TouchableOpacity
                                    key={perm.key}
                                    style={[styles.permCapsule, isOn && { borderColor: perm.color + '35', backgroundColor: perm.color + '08' }]}
                                    onPress={() => handleTogglePermission(member._id, perm.key, member.permissions?.[perm.key])}
                                    activeOpacity={0.7}
                                  >
                                    <View style={[styles.permDot, isOn ? { backgroundColor: perm.color, shadowColor: perm.color, shadowOpacity: 0.6, shadowRadius: 4 } : {}]} />
                                    <Text style={[styles.permCapsuleLabel, isOn && { color: perm.color }]}>{perm.label}</Text>
                                    <Text style={[styles.permState, isOn ? { color: perm.color } : {}]}>{isOn ? 'ON' : 'OFF'}</Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                            {/* Responder tier — escalation ladder */}
                            {(() => {
                              const isPrimary = member.responderTier === 'primary';
                              return (
                                <TouchableOpacity
                                  style={[styles.permCapsule, { marginTop: 8 }, isPrimary && { borderColor: T('#5EA8E855', 'border'), backgroundColor: T('#5EA8E810', 'background') }]}
                                  onPress={() => handleToggleResponderTier(member._id, member.responderTier)}
                                  activeOpacity={0.7}
                                >
                                  <View style={[styles.permDot, isPrimary ? { backgroundColor: T('#5EA8E8', 'background'), shadowColor: '#5EA8E8', shadowOpacity: 0.6, shadowRadius: 4 } : {}]} />
                                  <Text style={[styles.permCapsuleLabel, isPrimary && { color: T('#D6E6F2', 'text') }]}>Primary responder</Text>
                                  <Text style={[styles.permState, isPrimary ? { color: T('#5EA8E8', 'text') } : {}]}>{isPrimary ? 'ON' : 'OFF'}</Text>
                                </TouchableOpacity>
                              );
                            })()}
                            <Text style={styles.tierHint}>
                              Primary responders are alerted first during urgent events. Others are notified if no one responds within 10 minutes.
                            </Text>
                            {/* Actions */}
                            <View style={styles.memberExpandActions}>
                              <TouchableOpacity
                                style={[styles.expandActionBtn, { backgroundColor: accent + '20', borderColor: accent + '35' }]}
                                onPress={() => {
                                  setExpandedMemberId(null);
                                  navigation.navigate('Chat', {
                                    circleId: member._id,
                                    memberName: member.memberName,
                                    memberEmoji: member.memberEmoji || '👤',
                                    memberAvatar: member.memberId?.avatar || null,
                                    relationship: member.relationship,
                                  });
                                }}
                              >
                                <Text style={{ fontSize: 14 }}>💬</Text>
                                <Text style={[styles.expandActionLabel, { color: accent }]}>Message</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.expandActionBtn, { backgroundColor: T('rgba(255,60,60,0.10)', 'background'), borderColor: T('rgba(255,60,60,0.22)', 'border') }]}
                                onPress={() => {
                                  setExpandedMemberId(null);
                                  handleRemoveMember(member._id, member.memberName);
                                }}
                              >
                                <Text style={{ fontSize: 14 }}>🗑</Text>
                                <Text style={[styles.expandActionLabel, { color: T('#FF6B6B', 'text') }]}>Remove</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        )}

                        {idx < activeMembers.length - 1 && <View style={styles.rowDivider} />}
                      </View>
                    );
                  })}

                  {/* Pending members inline */}
                  {pendingMembers.length > 0 && (
                    <>
                      <View style={styles.rowDivider} />
                      <SectionToggle
                        title="Pending"
                        count={pendingMembers.length}
                        open={pendingOpen}
                        onPress={() => setPendingOpen(open => !open)}
                      />
                      {pendingOpen && pendingMembers.map((member, idx) => (
                        <View key={member._id}>
                          <View style={styles.memberRow}>
                            <View style={styles.memberRowLeft}>
                              <MemberAvatar name={member.memberName} isActive={false} avatarUri={member.memberId?.avatar || null} />
                              <View style={styles.memberRowInfo}>
                                <Text style={styles.memberRowName} numberOfLines={1}>{member.memberName}</Text>
                                <Text style={[styles.memberRowRelation, { color: BRAND.GLUCOSE.high }]}>⏳ Waiting to join…</Text>
                              </View>
                            </View>
                            <View style={styles.memberRowActions}>
                              {member.inviteCode && (
                                <TouchableOpacity
                                  style={[styles.codeChip, { borderColor: accent + '40' }]}
                                  onPress={() => { ExpoClipboard.setStringAsync(member.inviteCode); Alert.alert('Copied!', `Code ${member.inviteCode} copied.`); }}
                                >
                                  <Text style={[styles.codeChipText, { color: accent }]}>📋 {member.inviteCode}</Text>
                                </TouchableOpacity>
                              )}
                              <TouchableOpacity
                                style={styles.removeBtn}
                                hitSlop={12}
                                onPress={() => handleRemoveMember(member._id, member.memberName)}
                              >
                                <Text style={{ fontSize: 11, color: T('rgba(255,255,255,0.35)', 'text') }}>✕</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                          {idx < pendingMembers.length - 1 && <View style={styles.rowDivider} />}
                        </View>
                      ))}
                    </>
                  )}
                </GlassCard>
              )}
            </FadeIn>

            {/* ── Sharing Settings ── */}
            <FadeIn delay={stagger(2, 80)}>
              <GlassCard>
                <Text style={styles.cardHeaderTitle}>SHARING SETTINGS</Text>
                <View style={[styles.rowDivider, { marginTop: 8 }]} />
                {[
                  { key: 'shareRealTimeGlucose', title: 'Real-Time Glucose', desc: 'Circle sees your current reading', icon: '📡', value: shareGlucose, setter: setShareGlucose, color: accent },
                  { key: 'lowAlerts', title: 'Low Glucose Alerts', desc: `Notify below ${formatGlucose(user?.settings?.lowThreshold ?? 70, glucoseUnitFor(user))} ${UNIT_LABELS[glucoseUnitFor(user)]}`, icon: '⬇️', value: shareLowAlerts, setter: setShareLowAlerts, color: T('#CC2222', 'text') },
                  { key: 'highAlerts', title: 'High Glucose Alerts', desc: `Notify above ${formatGlucose(user?.settings?.highThreshold ?? 180, glucoseUnitFor(user))} ${UNIT_LABELS[glucoseUnitFor(user)]}`, icon: '⬆️', value: shareHighAlerts, setter: setShareHighAlerts, color: T('#CC2222', 'text') },
                ].map((setting, idx) => (
                  <View key={setting.key}>
                    <View style={styles.settingRow}>
                      <View style={[styles.settingIcon, { backgroundColor: setting.color + '18' }]}>
                        <Text style={{ fontSize: 18 }}>{setting.icon}</Text>
                      </View>
                      <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.settingTitle}>{setting.title}</Text>
                        <Text style={styles.settingDesc}>{setting.desc}</Text>
                      </View>
                      <Switch
                        value={setting.value}
                        onValueChange={() => handleToggleSetting(setting.key, setting.value, setting.setter)}
                        trackColor={{ false: T('rgba(255,255,255,0.12)', 'text'), true: setting.color }}
                        thumbColor={T("#fff", 'background')}
                        style={{ transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] }}
                      />
                    </View>
                    {idx < 2 && <View style={styles.rowDivider} />}
                  </View>
                ))}
              </GlassCard>
            </FadeIn>
          </>
        )}

        {/* ═══ MEMBER VIEW: Unlinked ═══ */}
        {isMember && !isLinked && (
          <FadeIn delay={stagger(1, 80)}>
            <GlassCard>
              <View style={{ alignItems: 'center', paddingVertical: 28 }}>
                <View style={[styles.emptyIconRing, { borderColor: accent + '30' }]}>
                  <LinkChainIcon size={36} tint={accent} />
                </View>
                <Text style={styles.emptyTitle}>Join a Care Circle</Text>
                <Text style={styles.emptyText}>Enter an invite code from a T1D warrior to join their circle.</Text>
                <TouchableOpacity
                  style={[styles.heroActionBtn, { backgroundColor: accent }]}
                  onPress={() => setShowJoinModal(true)}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}><KeyIcon size={14} tint={T("#fff", 'text')} /><Text style={[styles.heroActionBtnText, { marginLeft: 5 }]}>Enter Invite Code</Text></View>
                </TouchableOpacity>
              </View>
            </GlassCard>
          </FadeIn>
        )}

        {/* ═══ MEMBER VIEW: Linked ═══ */}
        {isMember && isLinked && (
          <>
            {/* Warrior card */}
            {(() => {
              const warrior = roster.find(m => m.isWarrior);
              return warrior ? (
                <FadeIn delay={stagger(1, 80)}>
                  <GlassCard style={{ borderLeftWidth: 4, borderLeftColor: accent }}>
                    <View style={styles.warriorCardContent}>
                      <MemberAvatar name={warrior.name} isActive={true} size={56} avatarUri={warrior.avatar || null} />
                      <View style={{ flex: 1, marginLeft: 14 }}>
                        <Text style={styles.warriorName} numberOfLines={1}>{warrior.name}'s Circle</Text>
                        <Text style={styles.warriorSub} numberOfLines={1}>You're supporting {warrior.name}</Text>
                        <View style={[styles.warriorBadge, { backgroundColor: accent + '18' }]}>
                          <Text style={[styles.warriorBadgeText, { color: accent }]}>💪 T1D Warrior</Text>
                        </View>
                      </View>
                    </View>
                    <TouchableOpacity
                      style={[styles.messageBtn, { backgroundColor: accent + '18' }]}
                      onPress={() => {
                        haptic.light();
                        navigation.navigate('Chat', {
                          circleId: warrior.userId,
                          memberName: warrior.name,
                          memberEmoji: warrior.emoji || '💪',
                          memberAvatar: warrior.avatar || null,
                          relationship: 'warrior',
                        });
                      }}
                    >
                      <Text style={{ fontSize: 16 }}>💬</Text>
                      <Text style={[styles.messageBtnText, { color: accent }]}>Message {warrior.name}</Text>
                    </TouchableOpacity>
                  </GlassCard>
                </FadeIn>
              ) : null;
            })()}

            {/* Circle Team */}
            <FadeIn delay={stagger(2, 80)}>
              <Text style={[styles.sectionTitle, txtShadow]}>CIRCLE TEAM</Text>
              {loading ? (
                <ActivityIndicator size="large" color={accent} style={{ paddingVertical: 40 }} />
              ) : roster.filter(m => !m.isWarrior).length === 0 ? (
                <GlassCard>
                  <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                    <View style={[styles.emptyIconRing, { borderColor: accent + '20', width: 56, height: 56, borderRadius: 28 }]}>
                      <Text style={{ fontSize: 28 }}>👥</Text>
                    </View>
                    <Text style={styles.emptyTitle}>Just you for now</Text>
                    <Text style={styles.emptyText}>You're the only member. Others can join with an invite code.</Text>
                  </View>
                </GlassCard>
              ) : (
                <GlassCard>
                  {roster.filter(m => !m.isWarrior).map((member, idx, arr) => (
                    <View key={idx}>
                      <View style={styles.memberRow}>
                        <View style={styles.memberRowLeft}>
                          <MemberAvatar name={member.name} isActive={member.isYou} size={44} avatarUri={member.avatar || null} />
                          <View style={styles.memberRowInfo}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <Text style={styles.memberRowName} numberOfLines={1}>{member.name}</Text>
                              {member.isYou && (
                                <View style={[styles.youBadge, { backgroundColor: accent + '20' }]}>
                                  <Text style={[styles.youBadgeText, { color: accent }]}>You</Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.memberRowRelation}>
                              {RELATIONSHIPS.find(r => r.value === member.relationship)?.label || 'Circle Member'}
                            </Text>
                          </View>
                        </View>
                      </View>
                      {idx < arr.length - 1 && <View style={styles.rowDivider} />}
                    </View>
                  ))}
                </GlassCard>
              )}
            </FadeIn>

            {/* Group Chat */}
            <FadeIn delay={stagger(3, 80)}>
              <TouchableOpacity
                style={styles.groupChatBtn}
                onPress={() => navigation.navigate('GroupChat')}
                activeOpacity={0.7}
              >
                <View style={[StyleSheet.absoluteFill, { backgroundColor: T('rgba(26,29,32,0.94)', 'background') }]} />
                <View style={[styles.groupChatIcon, { backgroundColor: accent + '20' }]}>
                  <Text style={{ fontSize: 20 }}>💬</Text>
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.groupChatTitle}>Circle Group Chat</Text>
                  <Text style={styles.groupChatSub}>Message everyone</Text>
                </View>
                <View style={[styles.groupChatArrow, { backgroundColor: accent + '15' }]}>
                  <Text style={{ fontSize: 16, color: accent }}>›</Text>
                </View>
              </TouchableOpacity>
            </FadeIn>
          </>
        )}
        </>}
      </View>

      {/* ═══ MODALS ═══ */}

      {/* Create Invite Modal */}
      <Modal visible={showInviteModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>Invite to Circle</Text>
            <Text style={styles.modalSubtitle}>Add someone to your Care Circle</Text>

            <Text style={styles.inputLabel}>Their Name</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Mom, Dr. Smith"
              placeholderTextColor={T("rgba(255,255,255,0.25)", 'text')}
              value={newName}
              onChangeText={setNewName}
            />

            <Text style={styles.inputLabel}>Relationship</Text>
            <View style={styles.relGrid}>
              {RELATIONSHIPS.map(r => (
                <TouchableOpacity
                  key={r.value}
                  style={[
                    styles.relChip,
                    newRelationship === r.value && { backgroundColor: accent, borderColor: accent },
                  ]}
                  onPress={() => setNewRelationship(r.value)}
                >
                  <Text style={styles.relEmoji}>{r.emoji}</Text>
                  <Text style={[styles.relLabel, newRelationship === r.value && styles.relLabelActive]}>{r.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowInviteModal(false)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: accent }]}
                onPress={handleCreateInvite}
                disabled={saving}
              >
                {saving ? <ActivityIndicator color={T("#fff", 'text')} /> : <Text style={styles.primaryButtonText}>Create Invite</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Invite Code Display Modal */}
      <Modal visible={showCodeModal} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            
            <View style={styles.modalHandle} />
            <Text style={{ fontSize: 44, textAlign: 'center', marginBottom: 8 }}>🎉</Text>
            <Text style={styles.modalTitle}>Invite Created!</Text>
            <Text style={styles.modalSubtitle}>Share this code with your circle member</Text>

            <View style={[styles.codeBox, { borderColor: accent + '50' }]}>
              <Text style={[styles.codeText, { color: accent }]}>{inviteCode}</Text>
              <TouchableOpacity
                style={[styles.codeCopyBtn, { backgroundColor: accent + '20' }]}
                onPress={() => { ExpoClipboard.setStringAsync(inviteCode); haptic.light(); Alert.alert('Copied!', 'Code copied to clipboard'); }}
              >
                <Text style={[styles.codeCopyText, { color: accent }]}>📋 Copy</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.textInviteButton, { backgroundColor: accent }]}
              onPress={handleTextInvite}
            >
              <Text style={{ fontSize: 22, marginRight: 12 }}>📱</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.textInviteTitle}>Text Invite</Text>
                <Text style={styles.textInviteSubtitle}>Send download link + code via text</Text>
              </View>
              <Text style={styles.textInviteArrow}>›</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.secondaryBtn} onPress={handleShareCode}>
              <Text style={styles.secondaryBtnText}>📤 Share Another Way</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.doneButton} onPress={() => setShowCodeModal(false)}>
              <Text style={styles.doneButtonText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Join Circle Modal */}
      <Modal visible={showJoinModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>Join a Care Circle</Text>
            <Text style={styles.modalSubtitle}>Enter the code you received</Text>

            <TextInput
              style={[styles.input, styles.codeInput]}
              placeholder="A1B2C3D4"
              placeholderTextColor={T("rgba(255,255,255,0.20)", 'text')}
              value={joinCode}
              onChangeText={setJoinCode}
              autoCapitalize="characters"
              maxLength={8}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowJoinModal(false)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: accent }]}
                onPress={handleJoinCircle}
                disabled={saving}
              >
                {saving ? <ActivityIndicator color={T("#fff", 'text')} /> : <Text style={styles.primaryButtonText}>Join Circle</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  careHeader: { paddingHorizontal: 20, paddingBottom: 16 },
  careEyebrow: { fontSize: 12, fontWeight: '600', letterSpacing: 1.4, marginBottom: 2 },
  careTitle: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -1 },
  careSub: { fontSize: 16, marginTop: 2 },
  careStats: { flexDirection: 'row', gap: 28, marginTop: 16 },
  careStat: {},
  careStatValue: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  careStatLabel: { fontSize: 13, marginTop: 1 },
  careActionRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  careAction: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#252D36' },
  careActionLabel: { color: '#E9EEF4', fontSize: 15, fontWeight: TYPE.bold },
  content: { padding: 16 },
  circleSwitcher: { flexDirection: 'row', gap: 7, padding: 4, marginBottom: 13, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.045)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(190,214,235,0.16)' },
  circleSwitcherTab: { flex: 1, minHeight: 39, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: 'transparent' },
  circleSwitcherText: { color: 'rgba(228,236,244,0.50)', fontSize: 12, fontWeight: TYPE.bold },

  /* ── Premium Hero ── */
  heroSection: { alignItems: 'center', paddingTop: 6, paddingBottom: 4, paddingHorizontal: 20 },
  heroRingWrap: { alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  heroRingGlow: { position: 'absolute', width: 62, height: 62, borderRadius: 31, borderWidth: 2 },
  heroRing: { width: 54, height: 54, borderRadius: 27, borderWidth: 1.5, backgroundColor: 'rgba(26,29,32,0.6)', alignItems: 'center', justifyContent: 'center' },
  heroEmoji: { transform: [{ scale: 0.72 }] },
  heroTitle: { fontSize: 24, fontWeight: TYPE.bold, color: '#fff', marginBottom: 2, textAlign: 'center' },
  heroSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.52)', textAlign: 'center', marginBottom: 8 },
  heroStatsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0, marginTop: 2, marginBottom: 3 },
  heroStat: { alignItems: 'center', paddingHorizontal: 18 },
  heroStatValue: { fontSize: 22, fontWeight: TYPE.black },
  heroStatLabel: { fontSize: 10, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.35)', letterSpacing: 1.5, marginTop: 2 },
  heroStatDivider: { width: 1, height: 24 },
  heroActionBtn: { marginTop: 18, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 28, alignItems: 'center' },
  heroActionBtnText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },

  /* ── Glass Card ── */
  glassCard: { borderRadius: 20, overflow: 'hidden', padding: 18, marginBottom: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(33,37,41,0.24)', shadowColor: '#000', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.18, shadowRadius: 22, elevation: 8 },

  /* Section titles */
  sectionTitle: { fontSize: 11, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.52)', marginBottom: 10, marginTop: 16, textTransform: 'uppercase', letterSpacing: 2.5 },

  /* Card header (inside card) */
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  cardHeaderTitle: { fontSize: TYPE.xs, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: 2.5 },
  inviteBtnSmall: { borderRadius: 12, paddingVertical: 8, paddingHorizontal: 16, alignItems: 'center' },
  inviteBtnSmallText: { fontSize: 13, fontWeight: TYPE.bold, color: '#fff' },

  /* Empty state icon ring */
  emptyIconRing: { width: 68, height: 68, borderRadius: 34, borderWidth: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.03)', marginBottom: 14 },

  /* Collapsible section toggle */
  sectionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  sectionToggleTitle: {
    fontSize: 15,
    fontWeight: TYPE.semibold,
    color: '#fff',
  },
  sectionToggleSubtitle: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.55)',
    marginTop: 2,
  },
  sectionToggleChevron: {
    fontSize: 22,
    color: 'rgba(255,255,255,0.35)',
    transform: [{ rotate: '0deg' }],
  },
  sectionToggleChevronOpen: {
    transform: [{ rotate: '90deg' }],
  },

  /* Member rows */
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  memberRowLeft: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  memberRowInfo: { flex: 1, marginLeft: 12 },
  memberRowName: { fontSize: 15, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.90)', marginBottom: 2 },
  memberRowRelation: { fontSize: 13, color: 'rgba(255,255,255,0.45)' },
  memberRowActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  rowDivider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 2 },

  /* Expand chevron */
  expandChevron: {
    fontSize: 20,
    color: 'rgba(255,255,255,0.28)',
    fontWeight: '300',
    paddingLeft: 8,
  },
  expandChevronOpen: {
    color: 'rgba(255,255,255,0.55)',
    transform: [{ rotate: '90deg' }],
  },

  /* Expanded inline panel */
  memberExpandPanel: {
    paddingLeft: 60,
    paddingBottom: 14,
    paddingTop: 2,
  },
  memberExpandActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  expandActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  expandActionLabel: {
    fontSize: 13,
    fontWeight: TYPE.semibold,
  },

  /* Avatar with status dot */
  avatarCircle: { width: 46, height: 46, borderRadius: 23, borderWidth: 2, backgroundColor: 'rgba(0,0,0,0.25)', alignItems: 'center', justifyContent: 'center', position: 'relative' },
  avatarInner: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center', justifyContent: 'center' },
  avatarStatusDot: { position: 'absolute', bottom: -1, right: -1, width: 12, height: 12, borderRadius: 6, overflow: 'visible' },

  /* Icon buttons */
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  removeBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.10)' },

  /* Permission pill toggles */
  permToggles: { flexDirection: 'row', gap: 10, paddingLeft: 58, paddingBottom: 4, marginTop: -2 },
  permCapsule: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.03)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' },
  permDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: 'rgba(255,255,255,0.15)' },
  permCapsuleLabel: { fontSize: 11, color: 'rgba(255,255,255,0.3)', fontWeight: TYPE.semibold },
  permState: { fontSize: 9, fontWeight: TYPE.black, color: 'rgba(255,255,255,0.2)', letterSpacing: 1, marginLeft: 2 },
  tierHint: { fontSize: 11, color: 'rgba(255,255,255,0.40)', lineHeight: 16, marginTop: 6, marginBottom: 2 },

  /* Pending */
  pendingHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 10, paddingBottom: 6 },
  pendingDot: { width: 6, height: 6, borderRadius: 3 },
  pendingSectionLabel: { fontSize: 11, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.4)', letterSpacing: 1.5, textTransform: 'uppercase' },
  codeChip: { backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1 },
  codeChipText: { fontSize: 12, fontWeight: TYPE.semibold, letterSpacing: 1 },

  /* Sharing settings */
  settingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  settingIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  settingTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  settingDesc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)' },

  /* Empty states */
  emptyTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6, textAlign: 'center' },
  emptyText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.45)', textAlign: 'center', lineHeight: 20, paddingHorizontal: 10 },

  /* Warrior card (member view) */
  warriorCardContent: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  warriorName: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 2 },
  warriorSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.50)', marginBottom: 6 },
  warriorBadge: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 4, alignSelf: 'flex-start' },
  warriorBadgeText: { fontSize: TYPE.sm, fontWeight: TYPE.semibold },
  messageBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14 },
  messageBtnText: { fontSize: TYPE.md, fontWeight: TYPE.semibold },

  /* You badge */
  youBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  youBadgeText: { fontSize: 11, fontWeight: TYPE.bold },

  /* Group chat */
  groupChatBtn: { borderRadius: 20, overflow: 'hidden', padding: 18, marginBottom: 16, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(33,37,41,0.24)', shadowColor: '#5EA8E8', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.16, shadowRadius: 22, elevation: 8 },
  groupChatIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  groupChatTitle: { fontSize: 16, fontWeight: TYPE.semibold, color: '#fff' },
  groupChatSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.58)', marginTop: 2 },
  groupChatArrow: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },

  /* ═══ MODALS ═══ */
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: Platform.OS === 'ios' ? 'rgba(20,20,32,0.75)' : 'rgba(20,20,32,0.97)',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 24,
    paddingBottom: 40,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  modalHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', alignSelf: 'center', marginBottom: 20 },
  modalTitle: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 4, textAlign: 'center' },
  modalSubtitle: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', textAlign: 'center', marginBottom: 20 },
  inputLabel: { fontSize: TYPE.md, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.6)', marginBottom: 8, marginTop: 10 },
  input: { backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 14, padding: 14, fontSize: TYPE.lg, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', color: '#fff' },
  codeInput: { fontSize: TYPE.h3, textAlign: 'center', letterSpacing: 6, fontWeight: TYPE.bold, marginTop: 8 },

  /* Relationship chips */
  relGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  relChip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.10)', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  relEmoji: { fontSize: TYPE.lg, marginRight: 6 },
  relLabel: { fontSize: 13, color: 'rgba(255,255,255,0.55)' },
  relLabelActive: { color: '#fff', fontWeight: TYPE.semibold },

  /* Modal buttons */
  modalButtons: { flexDirection: 'row', marginTop: 25, gap: 12 },
  cancelButton: { flex: 1, paddingVertical: 14, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center' },
  cancelButtonText: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.5)', fontWeight: TYPE.semibold },
  primaryButton: { flex: 1, paddingVertical: 14, borderRadius: 14, alignItems: 'center' },
  primaryButtonText: { fontSize: TYPE.lg, color: '#fff', fontWeight: TYPE.bold },

  /* Code display modal */
  codeBox: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 16, padding: 22, alignItems: 'center', marginBottom: 20, borderWidth: 2 },
  codeText: { fontSize: TYPE.h1, fontWeight: TYPE.black, letterSpacing: 6 },
  codeCopyBtn: { marginTop: 10, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 14 },
  codeCopyText: { fontSize: TYPE.sm, fontWeight: TYPE.semibold },
  textInviteButton: { borderRadius: 16, padding: 16, flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  textInviteTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  textInviteSubtitle: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.80)', marginTop: 2 },
  textInviteArrow: { fontSize: TYPE.h2, color: 'rgba(255,255,255,0.8)', fontWeight: '300' },
  secondaryBtn: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, padding: 14, alignItems: 'center', marginBottom: 12 },
  secondaryBtnText: { color: 'rgba(255,255,255,0.55)', fontSize: TYPE.lg, fontWeight: TYPE.semibold },
  doneButton: { paddingVertical: 14, alignItems: 'center' },
  doneButtonText: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.4)' },
}));
