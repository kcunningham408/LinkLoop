import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator, Alert, KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet, Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { moodAPI, notesAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
const MOOD_OPTIONS = [
  { emoji: '😊', label: 'great', display: 'Great' },
  { emoji: '🙂', label: 'good', display: 'Good' },
  { emoji: '😐', label: 'okay', display: 'Okay' },
  { emoji: '😴', label: 'tired', display: 'Tired' },
  { emoji: '😫', label: 'stressed', display: 'Stressed' },
  { emoji: '🤢', label: 'sick', display: 'Sick' },
  { emoji: '😩', label: 'low_energy', display: 'Low Energy' },
  { emoji: '😰', label: 'anxious', display: 'Anxious' },
];

export default function MoodScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);

  const [selectedMood, setSelectedMood] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [quickSaving, setQuickSaving] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [entries, setEntries] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [editEntry, setEditEntry] = useState(null);
  const [editMood, setEditMood] = useState(null);
  const [editNote, setEditNote] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [entriesData, statsData] = await Promise.allSettled([
        moodAPI.getEntries(168),
        moodAPI.getStats(168),
      ]);
      if (entriesData.status === 'fulfilled') setEntries(entriesData.value);
      if (statsData.status === 'fulfilled') setStats(statsData.value);
    } catch (err) {
      // mood load failed — UI shows empty state
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadData(); };

  const handleQuickLog = async (mood) => {
    haptic.medium();
    setQuickSaving(true);
    try {
      await moodAPI.log(mood.emoji, mood.label, '');
      haptic.success();
      setSelectedMood(null);
      loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save mood entry');
    } finally {
      setQuickSaving(false);
    }
  };

  const handleLogMood = async () => {
    const cleanNote = note.trim();
    if (!selectedMood && !cleanNote) {
      Alert.alert('Add a Mood or Note', 'Choose how you feel or write a note to save.');
      return;
    }
    haptic.medium();

    setSaving(true);
    try {
      if (selectedMood) {
        await moodAPI.log(selectedMood.emoji, selectedMood.label, cleanNote);
      } else {
        await notesAPI.add(cleanNote);
      }
      haptic.success();
      setSelectedMood(null);
      setNote('');
      if (!selectedMood) {
        Alert.alert('Note Saved', 'Your note was added to the glucose timeline.');
      }
      loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save mood entry');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (id) => {
    haptic.warning();
    Alert.alert('Delete Entry', 'Remove this mood entry?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try {
            await moodAPI.remove(id);
            loadData();
          } catch (err) {
            Alert.alert('Error', 'Could not delete entry');
          }
        }
      }
    ]);
  };

  const openEdit = (entry) => {
    const mood = MOOD_OPTIONS.find(m => m.label === entry.label) || { emoji: entry.emoji, label: entry.label, display: entry.label };
    setEditEntry(entry);
    setEditMood(mood);
    setEditNote(entry.note || '');
  };

  const handleSaveEdit = async () => {
    if (!editEntry || !editMood) return;
    setEditSaving(true);
    try {
      await moodAPI.update(editEntry._id, {
        emoji: editMood.emoji,
        label: editMood.label,
        note: editNote.trim(),
      });
      setEditEntry(null);
      loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not update entry');
    } finally {
      setEditSaving(false);
    }
  };

  const timeAgo = (timestamp) => {
    const diff = Date.now() - new Date(timestamp).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingBottom: 40 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[accent]} />}
      >
        {/* Header */}
        <ScreenHeader
          title="Mood & Notes"
          subtitle="Log how you feel or save a note without adding a glucose reading"
        />

        <View style={styles.content}>
          {/* Mood Picker */}
          <FadeIn delay={stagger(0, 100)}>
          <View style={styles.moodGrid}>
            {MOOD_OPTIONS.map((mood) => (
              <TouchableOpacity
                key={mood.label}
                style={[
                  styles.moodOption,
                  selectedMood?.label === mood.label && [styles.moodOptionSelected, { borderColor: accent, shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } }],
                ]}
                onPress={() => { haptic.selection(); setSelectedMood(mood); }}
                onLongPress={() => handleQuickLog(mood)}
              >
                <Text style={styles.moodEmoji}>{mood.emoji}</Text>
                <Text style={[
                  styles.moodLabel,
                  selectedMood?.label === mood.label && [styles.moodLabelSelected, { color: accent }],
                ]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{mood.display}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.quickLogHint}>Long press to quick-log without a note</Text>
          </FadeIn>

          <FadeIn delay={stagger(1, 100)}>
          {/* Notes are always available; no mood or manual glucose entry is required. */}
          <View style={styles.noteContainer}>
            <Text style={styles.noteLabel}>📝 Note {selectedMood ? '(optional)' : '(save on its own)'}</Text>
            <TextInput
              style={[styles.noteInput, !note && { minHeight: 40 }]}
              placeholder="What's going on? Pizza night, stressful day..."
              placeholderTextColor={T("#888", 'text')}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={500}
              returnKeyType="done"
              blurOnSubmit
            />
            {note.length > 0 && <Text style={styles.noteCount}>{note.length}/500</Text>}
          </View>

          {/* Log Button */}
          <TouchableOpacity
            style={[styles.logButton, !selectedMood && !note.trim() && styles.logButtonDisabled]}
            onPress={handleLogMood}
            disabled={(!selectedMood && !note.trim()) || saving}
          >
            <LinearGradient
              colors={(selectedMood || note.trim()) ? [accent, accent + 'CC'] : [T('rgba(42,58,80,0.5)', 'text'), T('rgba(42,58,80,0.3)', 'text')]}
              start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
              style={styles.logButtonGradient}
            >
            {saving ? (
              <Text style={styles.logButtonText}>Saving</Text>
            ) : (
              <Text style={styles.logButtonText}>
                {selectedMood ? `Save ${selectedMood.emoji} ${selectedMood.display}` : note.trim() ? 'Save note only' : 'Choose a mood or write a note'}
              </Text>
            )}
            </LinearGradient>
          </TouchableOpacity>


          {/* Mood Stats */}
          {stats && stats.totalEntries > 0 && (
            <GlassCard accent={accent}>
              <Text style={styles.statsTitle}>📊 This Week's Mood</Text>
              <View style={styles.statsRow}>
                <View style={styles.statBox}>
                  <Text style={[styles.statValue, { color: accent }]}>{stats.totalEntries}</Text>
                  <Text style={styles.statLabel}>Entries</Text>
                </View>
                {stats.topMood && (
                  <View style={styles.statBox}>
                    <Text style={styles.statValue}>{stats.topMood.emoji}</Text>
                    <Text style={styles.statLabel}>Most Common</Text>
                  </View>
                )}
                {stats.currentStreak && stats.currentStreak.count > 1 && (
                  <View style={styles.statBox}>
                    <Text style={styles.statValue}>{stats.currentStreak.count}x</Text>
                    <Text style={styles.statLabel}>{stats.currentStreak.emoji} Streak</Text>
                  </View>
                )}
              </View>

              {/* Mood frequency bars */}
              {stats.frequency && stats.frequency.length > 0 && (
                <View style={styles.frequencySection}>
                  {stats.frequency.map((item) => {
                    const pct = Math.round((item.count / stats.totalEntries) * 100);
                    return (
                      <View key={item.label} style={styles.freqRow}>
                        <Text style={styles.freqEmoji}>{item.emoji}</Text>
                        <View style={styles.freqBarBg}>
                          <View style={[styles.freqBarFill, { width: `${Math.max(pct, 5)}%`, backgroundColor: accent }]} />
                        </View>
                        <Text style={styles.freqCount}>{item.count}</Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </GlassCard>
          )}

          {/* Recent Entries */}
          <Text style={styles.sectionTitle}>Recent Entries</Text>
          {loading ? (
            <Text style={styles.loadingText}>Loading entries</Text>
          ) : entries.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyEmoji}>📝</Text>
              <Text style={styles.emptyTitle}>No mood entries yet</Text>
              <Text style={styles.emptyText}>Tap a mood above to log how you feel. Entries appear here and give Ask Loop helpful context.</Text>
              <View style={styles.emptyNudge}>
                <Text style={styles.emptyNudgeText}>Mood entries give Ask Loop more context.</Text>
              </View>
            </View>
          ) : (
            entries.map((entry) => (
              <TouchableOpacity
                key={entry._id}
                onPress={() => openEdit(entry)}
                onLongPress={() => handleDelete(entry._id)}
                style={{ marginBottom: 10 }}
              >
                <GlassCard accent={accent}>
                <View style={styles.entryHeader}>
                  <Text style={styles.entryEmoji}>{entry.emoji}</Text>
                  <View style={styles.entryInfo}>
                    <Text style={styles.entryLabel} numberOfLines={1}>
                      {MOOD_OPTIONS.find(m => m.label === entry.label)?.display || entry.label}
                    </Text>
                    <Text style={styles.entryTime} numberOfLines={1}>{timeAgo(entry.timestamp)}</Text>
                    {entry.authorName && entry.authorId && (user?._id || user?.id) && entry.authorId !== (user?._id || user?.id) ? (
                      <Text style={styles.entryAuthor} numberOfLines={1}>by {entry.authorName}</Text>
                    ) : null}
                  </View>
                </View>
                {entry.note ? (
                  <Text style={styles.entryNote}>{entry.note}</Text>
                ) : null}
                </GlassCard>
              </TouchableOpacity>
            ))
          )}

          {entries.length > 0 && (
            <Text style={styles.longPressHint}>Tap to edit · Long press to delete</Text>
          )}
          </FadeIn>
        </View>
      </ScrollView>

      {/* Edit Mood Modal */}
      <Modal visible={!!editEntry} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>✏️ Edit Mood Entry</Text>

            <View style={styles.editMoodGrid}>
              {MOOD_OPTIONS.map((mood) => (
                <TouchableOpacity
                  key={mood.label}
                  style={[
                    styles.moodOption,
                    editMood?.label === mood.label && [styles.moodOptionSelected, { borderColor: accent, shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } }],
                    { width: '23%', marginBottom: 8 },
                  ]}
                  onPress={() => setEditMood(mood)}
                >
                  <Text style={styles.moodEmoji}>{mood.emoji}</Text>
                  <Text style={[
                    styles.moodLabel,
                    editMood?.label === mood.label && [styles.moodLabelSelected, { color: accent }],
                  ]}>{mood.display}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.editNoteLabel}>📝 Note</Text>
            <TextInput
              style={styles.editNoteInput}
              placeholder="Optional note..."
              placeholderTextColor={T("#888", 'text')}
              value={editNote}
              onChangeText={setEditNote}
              multiline
              maxLength={500}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setEditEntry(null)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.saveButton, { backgroundColor: accent }]} onPress={handleSaveEdit} disabled={editSaving}>
                {editSaving ? <Text style={styles.saveButtonText}>Saving</Text> : <Text style={styles.saveButtonText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },

  content: { padding: 20 },

  // Mood Grid
  moodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  moodOption: {
    width: '23%',
    backgroundColor: '#1A1D20',
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    marginBottom: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  moodOptionSelected: {
    // borderColor set via inline style with accent
    borderWidth: 2,
  },
  moodEmoji: { fontSize: TYPE.h1, marginBottom: 4 },
  moodLabel: { fontSize: 11, color: 'rgba(255,255,255,0.55)', textAlign: 'center' },
  moodLabelSelected: { fontWeight: TYPE.bold },
  quickLogHint: { fontSize: 11, color: 'rgba(255,255,255,0.35)', textAlign: 'center', marginTop: -10, marginBottom: 16 },

  // Note Input
  noteContainer: { marginBottom: 20 },
  noteLabel: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.70)', marginBottom: 8 },
  noteInput: {
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 12,
    padding: 15,
    color: '#fff',
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  noteCount: { fontSize: 11, color: 'rgba(255,255,255,0.40)', textAlign: 'right', marginTop: 4 },

  // Log Button
  logButton: {
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: 20,
  },
  logButtonGradient: {
    paddingVertical: 16,
    alignItems: 'center',
    borderRadius: 20,
  },
  logButtonDisabled: { opacity: 0.6 },
  logButtonText: { color: '#fff', fontSize: TYPE.lg, fontWeight: TYPE.bold },

  // AI Info Card
  aiInfoCard: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 25,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  aiInfoIcon: { fontSize: 20, marginRight: 12, marginTop: 2 },
  aiInfoText: { flex: 1, fontSize: 13, color: 'rgba(255,255,255,0.55)', lineHeight: 19 },

  // Stats Card
  statsCard: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 18,
    marginBottom: 25,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  statsTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', marginBottom: 15 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 15 },
  statBox: { alignItems: 'center' },
  statValue: { fontSize: TYPE.h3, fontWeight: TYPE.bold, color: '#fff' },
  statLabel: { fontSize: 11, color: 'rgba(255,255,255,0.55)', marginTop: 4 },

  // Frequency bars
  frequencySection: { marginTop: 5 },
  freqRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  freqEmoji: { fontSize: TYPE.xl, width: 30 },
  freqBarBg: {
    flex: 1,
    height: 8,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 4,
    marginHorizontal: 8,
    overflow: 'hidden',
  },
  freqBarFill: { height: 8, borderRadius: 4 },
  freqCount: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', width: 25, textAlign: 'right' },

  // Section
  sectionTitle: { fontSize: TYPE.xs, fontWeight: TYPE.bold, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: 2.5, marginBottom: 15 },
  loadingText: { fontSize: 13, color: 'rgba(255,255,255,0.45)', textAlign: 'center', paddingVertical: 30 },

  // Empty state
  emptyState: {
    alignItems: 'center',
    paddingVertical: 40,
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  emptyEmoji: { fontSize: 40, marginBottom: 10 },
  emptyTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  emptyText: { fontSize: 13, color: 'rgba(255,255,255,0.55)' },
  emptyNudge: { marginTop: 14, backgroundColor: 'rgba(94,168,232,0.10)', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10, marginHorizontal: 16, borderWidth: 1, borderColor: 'rgba(94,168,232,0.20)' },
  emptyNudgeText: { fontSize: 13, color: '#7BB3E0', textAlign: 'center', lineHeight: 19 },

  // Entry Cards
  entryCard: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 15,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  entryHeader: { flexDirection: 'row', alignItems: 'center' },
  entryEmoji: { fontSize: TYPE.h2, marginRight: 12 },
  entryInfo: { flex: 1 },
  entryLabel: { fontSize: 15, fontWeight: TYPE.bold, color: '#fff' },
  entryTime: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.45)', marginTop: 2 },
  entryAuthor: { fontSize: 11, color: 'rgba(255,255,255,0.40)', marginTop: 1 },
  entryNote: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.55)',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
    lineHeight: 19,
  },

  longPressHint: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.35)',
    textAlign: 'center',
    marginTop: 5,
    marginBottom: 30,
  },

  // Edit Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: 'rgba(16,18,20,0.96)', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 25, paddingBottom: 40, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  modalTitle: { fontSize: 20, fontWeight: TYPE.bold, color: '#fff', marginBottom: 20, textAlign: 'center' },
  editMoodGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 15 },
  editNoteLabel: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.70)', marginBottom: 8 },
  editNoteInput: { backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 12, padding: 15, color: '#fff', fontSize: 15, minHeight: 70, textAlignVertical: 'top', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', marginBottom: 20 },
  modalButtons: { flexDirection: 'row', gap: 12 },
  cancelButton: { flex: 1, paddingVertical: 14, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.10)', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  cancelButtonText: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.70)', fontWeight: TYPE.semibold },
  saveButton: { flex: 1, paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  saveButtonText: { fontSize: TYPE.lg, color: '#fff', fontWeight: TYPE.bold },
}));
