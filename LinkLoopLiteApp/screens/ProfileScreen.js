import { useNavigation } from '@react-navigation/native';
import Constants from 'expo-constants';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Alert, Image, Linking, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

import { T, themed } from '../config/themeMap';
const APP_VERSION = Constants.expoConfig?.version || Constants.manifest?.version || '1.1.0';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { user, logout, deleteAccount, updateUser, checkAuth } = useAuth();
  const { palette } = useTheme();
  const isMember = user?.role === 'member';
  const accent = isMember ? palette.member : palette.warrior;
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);
  const [editingWarriorName, setEditingWarriorName] = useState(false);
  const [newWarriorName, setNewWarriorName] = useState(user?.warriorDisplayName || '');
  const [savingWarriorName, setSavingWarriorName] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [accountOpen, setAccountOpen] = useState(true);
  const [quickAccessOpen, setQuickAccessOpen] = useState(true);

  const SectionToggle = ({ title, open, onPress }) => (
    <TouchableOpacity style={styles.sectionHeader} onPress={onPress} activeOpacity={0.75}>
      <Text style={styles.sectionHeaderText}>{title}</Text>
      <Text style={[styles.sectionHeaderChevron, open && styles.sectionHeaderChevronOpen]}>›</Text>
    </TouchableOpacity>
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try { await checkAuth(); } catch (e) {}
    setRefreshing(false);
  };

  const handleLogout = () => {
    haptic.warning();
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: logout },
    ]);
  };

  const handleDeleteAccount = () => {
    haptic.heavy();
    Alert.alert(
      'Delete Account',
      'Are you sure you want to permanently delete your account? This will remove all your data including glucose readings, care circle, and mood entries. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Final Confirmation',
              'This is permanent. All your data will be deleted forever. Are you absolutely sure?',
              [
                { text: 'Keep Account', style: 'cancel' },
                {
                  text: 'Yes, Delete Everything',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await deleteAccount();
                    } catch (err) {
                      Alert.alert('Error', err.message || 'Could not delete account. Please try again.');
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

  const handleSaveName = async () => {
    if (!newName.trim()) { Alert.alert('Error', 'Name cannot be empty'); return; }
    haptic.medium();
    setSavingName(true);
    try {
      await updateUser({ name: newName.trim() });
      haptic.success();
      setEditingName(false);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not update name');
    } finally {
      setSavingName(false);
    }
  };

  const handleEditPhoto = () => {
    haptic.light();
    Alert.alert('Profile Photo', 'Choose an option', [
      {
        text: 'Choose from Library',
        onPress: () => pickImage('library'),
      },
      {
        text: 'Take Photo',
        onPress: () => pickImage('camera'),
      },
      user?.avatar ? {
        text: 'Remove Photo',
        style: 'destructive',
        onPress: handleRemovePhoto,
      } : null,
      { text: 'Cancel', style: 'cancel' },
    ].filter(Boolean));
  };

  const pickImage = async (source) => {
    try {
      // Request permissions
      if (source === 'camera') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission required', 'Camera access is needed to take a photo.');
          return;
        }
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission required', 'Photo library access is needed to choose a photo.');
          return;
        }
      }

      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.7 });

      if (result.canceled) return;

      setUploadingPhoto(true);
      haptic.medium();

      // Resize to 200x200 JPEG
      const manipulated = await ImageManipulator.manipulateAsync(
        result.assets[0].uri,
        [{ resize: { width: 200, height: 200 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      const base64DataUri = `data:image/jpeg;base64,${manipulated.base64}`;

      await updateUser({ avatar: base64DataUri });
      haptic.success();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not update photo. Please try again.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    haptic.medium();
    setUploadingPhoto(true);
    try {
      await updateUser({ avatar: null });
      haptic.success();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not remove photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveWarriorName = async () => {
    haptic.medium();
    setSavingWarriorName(true);
    try {
      await updateUser({ warriorDisplayName: newWarriorName.trim() || null });
      setEditingWarriorName(false);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not update warrior name');
    } finally {
      setSavingWarriorName(false);
    }
  };

  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    : null;

  /* Animated avatar glow ring */
  const ringGlow = useSharedValue(0.4);
  useEffect(() => {
    ringGlow.value = withRepeat(withTiming(1, { duration: 2200 }), -1, true);
  }, []);
  const ringStyle = useAnimatedStyle(() => ({
    shadowOpacity: ringGlow.value * 0.6,
    shadowRadius: 14 + ringGlow.value * 8,
  }));

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 124 + insets.bottom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={accent} colors={[accent]} />}
    >
      <ScreenHeader title="Profile" subtitle={isMember ? 'Loop Member' : 'T1D Warrior'} />

      <View style={styles.content}>

        {/* ── Profile Hero Card ── */}
        <FadeIn delay={stagger(0, 100)}>
          <GlassCard accent={accent} glow>
            <View style={styles.profileRow}>
              <TouchableOpacity onPress={handleEditPhoto} activeOpacity={0.8} disabled={uploadingPhoto}>
                <Animated.View style={[styles.avatarOuter, { shadowColor: accent }, ringStyle]}>
                  <LinearGradient
                    colors={[accent, accent + '60', 'transparent']}
                    style={styles.avatarGradientRing}
                  >
                    <View style={[styles.avatarInner, { overflow: 'hidden' }]}>
                      {user?.avatar ? (
                        <Image source={{ uri: user.avatar }} style={{ width: 62, height: 62, borderRadius: 31 }} />
                      ) : (
                        <Text style={styles.avatarText}>{user?.name?.charAt(0)?.toUpperCase() || '∞'}</Text>
                      )}
                    </View>
                  </LinearGradient>
                </Animated.View>
                {/* Edit photo badge */}
                <View style={[styles.editPhotoBadge, { backgroundColor: accent }]}>
                  <Text style={styles.editPhotoBadgeText}>{uploadingPhoto ? '⋯' : '✏️'}</Text>
                </View>
              </TouchableOpacity>
              <View style={{ flex: 1, marginLeft: 16 }}>
                <Text style={styles.profileName} numberOfLines={1}>{user?.name || 'LinkLoop User'}</Text>
                <Text style={styles.profileEmail} numberOfLines={1}>{user?.email || ''}</Text>
                <View style={[styles.roleBadge, { backgroundColor: accent + '20', borderColor: accent + '40' }]}>
                  <View style={[styles.roleDot, { backgroundColor: accent }]} />
                  <Text style={[styles.roleBadgeText, { color: accent }]}>
                    {isMember ? 'Loop Member' : 'T1D Warrior'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Stats row */}
            <View style={styles.statsRow}>
              {memberSince && (
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>JOINED</Text>
                  <Text style={styles.statValue}>{memberSince}</Text>
                </View>
              )}
              <View style={styles.stat}>
                <Text style={styles.statLabel}>ROLE</Text>
                <Text style={[styles.statValue, { color: accent }]}>{isMember ? 'Member' : 'Warrior'}</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statLabel}>VERSION</Text>
                <Text style={styles.statValue}>{APP_VERSION}</Text>
              </View>
            </View>
          </GlassCard>
        </FadeIn>

        {/* ── Account Settings ── */}
        <FadeIn delay={stagger(1, 100)}>
          <GlassCard accent={accent}>
            <SectionToggle title="Account" open={accountOpen} onPress={() => setAccountOpen(open => !open)} />
            {accountOpen && (
              <>
                <View style={styles.rowDivider} />

                <View style={styles.settingItem}>
                  <View style={[styles.settingIcon, { backgroundColor: accent + '20' }]}>
                    <Text style={{ fontSize: 18 }}>👤</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingTitle}>Display Name</Text>
                    {editingName ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                        <TextInput
                          style={[styles.nameInput, { borderColor: accent }]}
                          value={newName}
                          onChangeText={setNewName}
                          autoFocus
                          returnKeyType="done"
                          onSubmitEditing={handleSaveName}
                        />
                        <TouchableOpacity onPress={handleSaveName} disabled={savingName} style={[styles.nameSaveBtn, { backgroundColor: accent }]}> 
                          <Text style={styles.nameSaveBtnText}>{savingName ? '...' : 'Save'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => { setEditingName(false); setNewName(user?.name || ''); }} style={styles.nameCancelBtn}>
                          <Text style={styles.nameCancelBtnText}>Cancel</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <TouchableOpacity onPress={() => setEditingName(true)}>
                        <Text style={[styles.settingValue, { color: accent }]}>{user?.name || 'Not set'} ✏️</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                <View style={styles.rowDivider} />

                <View style={styles.settingItem}>
                  <View style={[styles.settingIcon, { backgroundColor: T('rgba(255,255,255,0.10)', 'background') }]}>
                    <Text style={{ fontSize: 18 }}>📧</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingTitle}>Email</Text>
                    <Text style={styles.settingValue} numberOfLines={1}>{user?.email || 'Not set'}</Text>
                  </View>
                </View>

                {isMember && (
                  <>
                    <View style={styles.rowDivider} />
                    <View style={styles.settingItem}>
                      <View style={[styles.settingIcon, { backgroundColor: accent + '20' }]}>
                        <Text style={{ fontSize: 18 }}>💙</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.settingTitle}>Warrior Name</Text>
                        <Text style={styles.settingDesc}>Customize how your warrior's name appears</Text>
                        {editingWarriorName ? (
                          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                            <TextInput
                              style={[styles.nameInput, { borderColor: accent }]}
                              value={newWarriorName}
                              onChangeText={setNewWarriorName}
                              placeholder="e.g. Shayla, My Daughter"
                              placeholderTextColor={T("rgba(255,255,255,0.3)", 'text')}
                              autoFocus
                              returnKeyType="done"
                              onSubmitEditing={handleSaveWarriorName}
                            />
                            <TouchableOpacity onPress={handleSaveWarriorName} disabled={savingWarriorName} style={[styles.nameSaveBtn, { backgroundColor: accent }]}> 
                              <Text style={styles.nameSaveBtnText}>{savingWarriorName ? '...' : 'Save'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => { setEditingWarriorName(false); setNewWarriorName(user?.warriorDisplayName || ''); }} style={styles.nameCancelBtn}>
                              <Text style={styles.nameCancelBtnText}>Cancel</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <TouchableOpacity onPress={() => setEditingWarriorName(true)}>
                            <Text style={[styles.settingValue, { color: accent }]}>{user?.warriorDisplayName || 'Use default name'} ✏️</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </>
                )}
              </>
            )}
          </GlassCard>
        </FadeIn>

        {/* ── Quick Access & App Info ── */}
        <FadeIn delay={stagger(2, 100)}>
          <GlassCard accent={accent}>
            <SectionToggle title="Quick Access" open={quickAccessOpen} onPress={() => setQuickAccessOpen(open => !open)} />
            {quickAccessOpen && (
              <>
                <View style={styles.rowDivider} />

                {Platform.OS === 'ios' && (
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => { haptic.light(); navigation.navigate('WatchSync'); }}
                  activeOpacity={0.65}
                >
                  <View style={[styles.navIconCircle, { backgroundColor: accent + '20' }]}>
                    <Text style={{ fontSize: 20 }}>⌚</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navRowTitle}>Apple Watch</Text>
                    <Text style={styles.navRowSub}>Pair · complications · live glucose</Text>
                  </View>
                  <Text style={[styles.chevron, { color: accent }]}>›</Text>
                </TouchableOpacity>
                )}

                <View style={styles.rowDivider} />

                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => { haptic.light(); navigation.navigate('Settings'); }}
                  activeOpacity={0.65}
                >
                  <View style={[styles.navIconCircle, { backgroundColor: accent + '20' }]}>
                    <Text style={{ fontSize: 20 }}>⚙️</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navRowTitle}>Settings</Text>
                    <Text style={styles.navRowSub}>Thresholds · notifications · theme</Text>
                  </View>
                  <Text style={[styles.chevron, { color: accent }]}>›</Text>
                </TouchableOpacity>

                <View style={styles.rowDivider} />

                <TouchableOpacity style={styles.navRow} onPress={() => Linking.openURL('https://kcunningham408.github.io/vibecmd-pages/linkloop/privacy.html')}>
                  <View style={[styles.navIconCircle, { backgroundColor: T('rgba(255,255,255,0.10)', 'background') }]}>
                    <Text style={{ fontSize: 18 }}>🔒</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navRowTitle}>Privacy Policy</Text>
                  </View>
                  <Text style={[styles.chevron, { color: accent }]}>›</Text>
                </TouchableOpacity>

                <View style={styles.rowDivider} />

                <TouchableOpacity style={styles.navRow} onPress={() => Linking.openURL('https://kcunningham408.github.io/vibecmd-pages/linkloop/terms.html')}>
                  <View style={[styles.navIconCircle, { backgroundColor: T('rgba(255,255,255,0.10)', 'background') }]}>
                    <Text style={{ fontSize: 18 }}>📋</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navRowTitle}>Terms of Service</Text>
                  </View>
                  <Text style={[styles.chevron, { color: accent }]}>›</Text>
                </TouchableOpacity>

                <View style={styles.rowDivider} />

                <TouchableOpacity style={styles.navRow} onPress={() => Linking.openURL('https://kcunningham408.github.io/vibecmd-pages/linkloop/support.html')}>
                  <View style={[styles.navIconCircle, { backgroundColor: T('rgba(255,255,255,0.10)', 'background') }]}>
                    <Text style={{ fontSize: 18 }}>🛟</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navRowTitle}>Support</Text>
                  </View>
                  <Text style={[styles.chevron, { color: accent }]}>›</Text>
                </TouchableOpacity>
              </>
            )}
          </GlassCard>
        </FadeIn>

        {/* ── Actions ── */}
        <FadeIn delay={stagger(3, 100)}>
          <GlassCard accent={accent}>
            <TouchableOpacity style={styles.signOutBtn} onPress={handleLogout} activeOpacity={0.7}>
              <LinearGradient
                colors={[T('rgba(255,255,255,0.26)', 'background'), T('rgba(94,168,232,0.16)', 'background')]}
                style={styles.gradientBtnInner}
              >
                <Text style={styles.signOutText}>Sign Out</Text>
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity style={styles.deleteBtn} onPress={handleDeleteAccount} activeOpacity={0.7}>
              <LinearGradient
                colors={[T('rgba(239,68,68,0.26)', 'background'), T('rgba(239,68,68,0.12)', 'background')]}
                style={styles.gradientBtnInner}
              >
                <Text style={styles.deleteText}>Delete Account</Text>
              </LinearGradient>
            </TouchableOpacity>
          </GlassCard>

          {/* Disclaimer */}
          <View style={styles.disclaimerRow}>
            <Text style={styles.disclaimerText}>
              LinkLoop is a personal wellness journal for logging your T1D data. It is not a medical device and does not provide medical advice.
            </Text>
          </View>
        </FadeIn>
      </View>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16 },

  /* Profile hero */
  profileRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  avatarOuter: {
    shadowOffset: { width: 0, height: 0 },
    elevation: 10,
  },
  avatarGradientRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 28, fontWeight: TYPE.bold, color: '#fff' },
  editPhotoBadge: {
    position: 'absolute', bottom: 2, right: 2,
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#101214',
  },
  editPhotoBadgeText: { fontSize: 10 },
  profileName: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 2 },
  profileEmail: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.62)', marginBottom: 6 },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
    borderWidth: 1,
  },
  roleDot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  roleBadgeText: { fontSize: 12, fontWeight: TYPE.bold },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(33,37,41,0.42)',
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 6,
  },
  stat: { alignItems: 'center', flex: 1 },
  statLabel: { fontSize: 10, color: 'rgba(255,255,255,0.55)', fontWeight: TYPE.bold, letterSpacing: 1, marginBottom: 3 },
  statValue: { fontSize: TYPE.md, color: '#fff', fontWeight: TYPE.semibold },

  /* Section headers */
  cardHeaderTitle: { fontSize: TYPE.xs, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: 2.5, marginBottom: 10 },
  rowDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.10)', marginVertical: 2 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 },
  sectionHeaderText: { fontSize: 13, fontWeight: TYPE.bold, letterSpacing: 1, color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase' },
  sectionHeaderChevron: { fontSize: 22, color: 'rgba(255,255,255,0.35)', transform: [{ rotate: '0deg' }] },
  sectionHeaderChevronOpen: { transform: [{ rotate: '90deg' }] },

  /* Setting items */
  settingItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  settingIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  settingTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  settingValue: { fontSize: 13, color: 'rgba(255,255,255,0.5)' },
  settingDesc: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.4)', marginBottom: 4 },

  /* Nav rows */
  navRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  navIconCircle: { width: 38, height: 38, borderRadius: 19, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  navRowTitle: { fontSize: 15, fontWeight: TYPE.semibold, color: '#fff', marginBottom: 2 },
  navRowSub: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.4)' },
  chevron: { fontSize: 22, color: 'rgba(255,255,255,0.3)', fontWeight: '300' },

  /* Action buttons */
  signOutBtn: {
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 12,
  },
  gradientBtnInner: {
    paddingVertical: 16,
    alignItems: 'center',
    borderRadius: 14,
  },
  signOutText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  deleteBtn: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  deleteText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#EF4444' },

  /* Disclaimer */
  disclaimerRow: { paddingVertical: 10, paddingHorizontal: 4, marginBottom: 20 },
  disclaimerText: { fontSize: 11, color: 'rgba(255,255,255,0.25)', lineHeight: 16, textAlign: 'center' },

  /* Name editing */
  nameInput: { flex: 1, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: TYPE.md, color: '#fff', borderWidth: 1 },
  nameSaveBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, marginLeft: 8 },
  nameSaveBtnText: { color: '#fff', fontSize: 13, fontWeight: TYPE.semibold },
  nameCancelBtn: { paddingHorizontal: 10, paddingVertical: 6, marginLeft: 4 },
  nameCancelBtnText: { color: 'rgba(255,255,255,0.4)', fontSize: 13 },
}));
