import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import GlassCard from './GlassCard';
import { displayGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { useAuth } from '../context/AuthContext';
import { useViewing } from '../context/ViewingContext';
import { glimmerAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
/**
 * GlimmerDigestCard — Glimmer phase 1: the overnight digest on Home.
 *
 * Fetches the latest stored digest for the currently viewed warrior
 * (ViewingContext, the same way HomeScreen resolves its target: the
 * viewed warrior when viewing another, otherwise the account's own
 * data — a pure member's own id is never a warrior id, so for them
 * the linked owner is the fallback).
 *
 * Renders nothing when Glimmer is disabled for the warrior, when no
 * digest exists yet, or when the fetch fails (e.g. demo mode).
 * If the viewer has never explicitly opted in or out of the morning
 * push, a one-line opt-in row is shown; answering writes only their
 * own memberOptIns choice.
 */
export default function GlimmerDigestCard() {
  const { user } = useAuth();
  const { viewingId } = useViewing();
  const warriorId = viewingId
    || (user?.role === 'member' ? user?.linkedOwnerId : user?.id)
    || user?.linkedOwnerId
    || null;

  const [digest, setDigest] = useState(null);
  const [settings, setSettings] = useState(null);
  const [savingChoice, setSavingChoice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!warriorId) return undefined;
    (async () => {
      try {
        const [digestRes, settingsRes] = await Promise.all([
          glimmerAPI.getDigest(warriorId),
          glimmerAPI.getSettings(warriorId),
        ]);
        if (cancelled) return;
        setDigest(digestRes?.digest || null);
        setSettings(settingsRes?.settings || null);
      } catch {
        if (!cancelled) {
          setDigest(null);
          setSettings(null);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [warriorId]);

  if (!digest || !settings || settings.enabledByOwner !== true) return null;

  const stats = digest.stats || {};
  const unit = glucoseUnitFor(user);
  const friendlyDate = (() => {
    const parts = String(digest.localDate || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return digest.localDate || '';
    return new Date(parts[0], parts[1] - 1, parts[2])
      .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  })();

  const hasExplicitChoice = settings.myOptIn === true || settings.myOptIn === false;

  const chooseOptIn = async (choice) => {
    if (savingChoice) return;
    setSavingChoice(true);
    try {
      const res = await glimmerAPI.updateSettings(warriorId, { memberOptIn: choice });
      if (res?.settings) setSettings(res.settings);
      else setSettings(prev => (prev ? { ...prev, myOptIn: choice } : prev));
    } catch {
      // Leave the row visible so the choice can be retried.
    } finally {
      setSavingChoice(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <GlassCard accent={T("#5EA8E8", 'text')}>
        <View style={styles.headerRow}>
          <Text style={styles.label}>✨ GLIMMER</Text>
          <Text style={styles.dateText}>{friendlyDate ? `Night ending ${friendlyDate}` : 'Overnight'}</Text>
        </View>
        <Text style={styles.title}>Overnight digest</Text>
        <Text style={styles.body}>{digest.text}</Text>

        <View style={styles.statsRow}>
          {stats.timeInRangePct != null && (
            <View style={styles.chip}>
              <Text style={styles.chipText}>{Math.round(stats.timeInRangePct)}% in range</Text>
            </View>
          )}
          {stats.avgGlucose != null && (
            <View style={styles.chip}>
              <Text style={styles.chipText}>
                Avg {displayGlucose(stats.avgGlucose, unit)} {UNIT_LABELS[unit]}
              </Text>
            </View>
          )}
          {stats.lowCount != null && (
            <View style={styles.chip}>
              <Text style={styles.chipText}>
                {stats.lowCount} low reading{stats.lowCount === 1 ? '' : 's'}
              </Text>
            </View>
          )}
        </View>

        {!hasExplicitChoice && (
          <View style={styles.optInRow}>
            <Text style={styles.optInText}>Get this as a morning push?</Text>
            <TouchableOpacity
              onPress={() => chooseOptIn(true)}
              disabled={savingChoice}
              accessibilityRole="button"
              accessibilityLabel="Yes, send me the overnight digest as a morning push"
              style={styles.optInBtn}
            >
              <Text style={styles.optInBtnText}>Yes</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => chooseOptIn(false)}
              disabled={savingChoice}
              accessibilityRole="button"
              accessibilityLabel="Not now, do not send me the overnight digest push"
              style={styles.optInBtnMuted}
            >
              <Text style={styles.optInBtnMutedText}>Not now</Text>
            </TouchableOpacity>
          </View>
        )}
      </GlassCard>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  wrap: { paddingHorizontal: 18 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  label: { color: '#5EA8E8', fontSize: 11, fontWeight: '800', letterSpacing: 1.6 },
  dateText: { color: 'rgba(235,244,241,0.55)', fontSize: 11, fontWeight: '600' },
  title: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  body: { color: 'rgba(255,255,255,0.88)', fontSize: 14, lineHeight: 20 },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(94,168,232,0.4)',
    backgroundColor: 'rgba(94,168,232,0.12)',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  chipText: { color: '#E3EBF2', fontSize: 12, fontWeight: '700' },
  optInRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  optInText: { flex: 1, color: 'rgba(255,255,255,0.75)', fontSize: 13, fontWeight: '600' },
  optInBtn: { backgroundColor: '#5EA8E8', borderRadius: 999, paddingVertical: 5, paddingHorizontal: 12 },
  optInBtnText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  optInBtnMuted: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: 999,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  optInBtnMutedText: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '700' },
}));
