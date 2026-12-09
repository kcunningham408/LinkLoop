import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Modal, Platform, RefreshControl,
    Alert as RNAlert,
    ScrollView,
    StyleSheet, Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { ActiveDotIcon, BellSmallIcon, ClipboardIcon, GearIcon, PartyIcon, SignalIcon, WarningIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { COMPLIANCE_COPY } from '../config/complianceCopy';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { formatGlucose, glucoseUnitFor, UNIT_LABELS } from '../config/units';
import { formatAge, formatTime as formatClockTime } from '../services/pump/pumpAging';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import usePolling from '../hooks/usePolling';
import { alertsAPI, glucoseAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
const SEVERITY_CONFIG = {
  critical: { color: T('#CC2222', 'text'), bg: T('rgba(204,34,34,0.15)', 'text'), icon: '⚡', label: 'HIGH PRIORITY' },
  urgent: { color: T('#FF6D00', 'text'), bg: T('#2E2A1A', 'text'), icon: '🔶', label: 'IMPORTANT' },
  warning: { color: T('#5EA8E8', 'text'), bg: T('#2E2A1A', 'text'), icon: '💛', label: 'NOTICE' },
};

const ALERT_TYPE_LABELS = {
  low: '🩸 Low Glucose',
  high: '⚡ High Glucose',
  urgent_low: '🩸 Severe Low',
  urgent_high: '⚡ Severe High',
  rapid_drop: '⬇️ Dropping Fast',
  rapid_rise: '⬆️ Rising Fast',
  no_data: '📡 No Signal',
  predicted_low: 'Falling — Low Predicted',
  predicted_high: 'Rising — High Predicted',
};

const STATUS_CONFIG = {
  active: { color: T('#CC2222', 'text'), bg: T('rgba(204,34,34,0.15)', 'text'), icon: '🔴', label: 'Triggered' },
  acknowledged: { color: T('#5EA8E8', 'text'), bg: T('#2E2A1A', 'text'), icon: '✅', label: 'Acknowledged' },
  resolved: { color: T('#9AA3AD', 'text'), bg: T('rgba(154,163,173,0.12)', 'text'), icon: '☑️', label: 'Resolved' },
};

export default function AlertsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [filter, setFilter] = useState('active'); // active, past
  const [showAckModal, setShowAckModal] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [ackMessage, setAckMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [detailAlert, setDetailAlert] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadAlerts = useCallback(async () => {
    try {
      const statusParam = filter === 'active' ? 'active' : '';
      const data = await alertsAPI.getAlerts(statusParam);
      let allAlerts = Array.isArray(data) ? data : (data.alerts || []);
      // For 'past' filter, remove active alerts
      if (filter === 'past') {
        allAlerts = allAlerts.filter(a => a.status !== 'active' && a.status !== 'acknowledged');
      }
      setAlerts(allAlerts);
      setLoadError(null);
    } catch (err) {
      setLoadError('Could not load alerts. Pull down to retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  // Poll every 30 seconds for new alerts (B10 cadence cleanup; push is the
  // primary update path). usePolling keeps ONE stable interval
  // — the old effect depended on loadAlerts, so every filter change tore down
  // and recreated the interval (interval thrashing).
  usePolling(loadAlerts, 30000);

  const onRefresh = () => { haptic.light(); setRefreshing(true); loadAlerts(); };

  const handleTriggerCheck = async () => {
    try {
      // Get latest glucose reading first
      const latest = await glucoseAPI.getLatest();
      const reading = latest.reading || latest;
      if (!reading || !reading.value) {
        RNAlert.alert('No Reading Yet', 'Log a glucose reading first and then use Manual Check to evaluate your current level.');
        return;
      }
      const data = await alertsAPI.triggerCheck(reading.value);
      if (data.alert) {
        haptic.warning();
        RNAlert.alert('🔔 Notification Created', data.alert.message || `Reading: ${formatGlucose(reading.value, glucoseUnitFor(user))}`);
        loadAlerts();
      } else {
        RNAlert.alert('✅ All Clear', data.message || 'Glucose is in range');
      }
    } catch (err) {
      RNAlert.alert('Error', err.message || 'Could not check glucose');
    }
  };

  const openAcknowledge = (alert) => {
    setSelectedAlert(alert);
    setAckMessage('');
    setShowAckModal(true);
  };

  const handleAcknowledge = async () => {
    if (!selectedAlert) return;
    haptic.medium();
    setSubmitting(true);
    try {
      await alertsAPI.acknowledge(selectedAlert._id, ackMessage.trim());
      haptic.success();
      setShowAckModal(false);
      setSelectedAlert(null);
      setAckMessage('');
      loadAlerts();
    } catch (err) {
      RNAlert.alert('Error', err.message || 'Could not acknowledge alert');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAck = async (alert) => {
    haptic.medium();
    try {
      await alertsAPI.acknowledge(alert._id, 'Got it, handling it!');
      haptic.success();
      loadAlerts();
    } catch (err) {
      RNAlert.alert('Error', err.message || 'Could not acknowledge alert');
    }
  };

  const handleResolve = (alert) => {
    haptic.warning();
    RNAlert.alert(
      'Resolve Alert',
      'Mark this alert as resolved? This confirms the situation has been handled.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Resolve',
          onPress: async () => {
            try {
              await alertsAPI.resolve(alert._id);
              loadAlerts();
            } catch (err) {
              RNAlert.alert('Error', err.message || 'Could not resolve alert');
            }
          },
        },
      ]
    );
  };

  const handleSnooze = (alert) => {
    haptic.light();
    RNAlert.alert(
      '😴 Snooze Alert',
      'How long would you like to snooze this alert?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: '15 min', onPress: () => doSnooze(alert._id, 15) },
        { text: '30 min', onPress: () => doSnooze(alert._id, 30) },
        { text: '60 min', onPress: () => doSnooze(alert._id, 60) },
      ]
    );
  };

  const doSnooze = async (alertId, minutes) => {
    try {
      await alertsAPI.snooze(alertId, minutes);
      RNAlert.alert('😴 Snoozed', `Alert snoozed for ${minutes} minutes`);
      loadAlerts();
    } catch (err) {
      RNAlert.alert('Error', err.message || 'Could not snooze alert');
    }
  };

  const openDetail = async (alert) => {
    setDetailAlert(alert);
    setShowDetailModal(true);
    setDetailLoading(true);
    try {
      const full = await alertsAPI.getAlert(alert._id);
      setDetailAlert(full.alert || full);
    } catch (err) {
      // detail load failed silently — modal stays showing spinner briefly
    } finally {
      setDetailLoading(false);
    }
  };

  // Age wording delegates to the shared pumpAging helpers so every
  // screen says "5 min ago" / "2 hr ago" the same way; older alerts
  // fall back to date + clock time.
  const formatTime = (dateStr) => {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '';
    if (Date.now() - d.getTime() < 24 * 3600000) {
      const age = formatAge(dateStr, Date.now());
      return age === 'just now' ? 'Just now' : age;
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + formatClockTime(dateStr);
  };

  const hasUserAcknowledged = (alert) => {
    return alert.acknowledgments?.some(
      ack => (ack.userId?._id || ack.userId) === user?.id
    );
  };

  const getPendingAcknowledgers = (alert) => {
    const ackedIds = new Set(
      (alert.acknowledgments || []).map(a => String(a.userId?._id || a.userId)).filter(Boolean)
    );
    return (alert.notifiedMembers || [])
      .filter(m => !ackedIds.has(String(m.userId?._id || m.userId)))
      .map(m => m.userName)
      .filter(Boolean);
  };

  const getWorkflowLabel = (alert) => {
    if (alert.status === 'resolved') return 'Closed';
    if (alert.status === 'acknowledged') return 'In Progress';
    return 'Needs Response';
  };

  const activeAlerts = alerts.filter(a => a.status === 'active' || a.status === 'acknowledged');
  const otherAlerts = alerts.filter(a => a.status !== 'active' && a.status !== 'acknowledged');

  const renderAlertCard = (alert) => {
    const severity = SEVERITY_CONFIG[alert.severity] || SEVERITY_CONFIG.warning;
    const status = STATUS_CONFIG[alert.status] || STATUS_CONFIG.active;
    const alertType = ALERT_TYPE_LABELS[alert.type] || alert.type;
    const isOwner = (alert.userId?._id || alert.userId) === user?.id;
    const userAcked = hasUserAcknowledged(alert);
    const ackCount = alert.acknowledgments?.length || 0;
    const pendingNames = getPendingAcknowledgers(alert);

    return (
      <TouchableOpacity
        key={alert._id}
        activeOpacity={0.7}
        onPress={() => openDetail(alert)}
        style={{ marginBottom: 14 }}
      >
        <GlassCard accent={severity.color} glow={alert.severity === 'critical'}>
        {/* Header */}
        <View style={styles.alertCardHeader}>
          <View style={styles.alertTypeRow}>
            <Text style={styles.alertTypeText} numberOfLines={1}>{alertType}</Text>
            <View style={[styles.severityBadge, { backgroundColor: severity.bg }]}>
              <Text style={[styles.severityText, { color: severity.color }]}>
                {severity.icon} {severity.label}
              </Text>
            </View>
          </View>
          <View style={[styles.statusBadge, { backgroundColor: status.bg }]}>
            <Text style={[styles.statusText, { color: status.color }]}>
              {status.icon} {status.label}
            </Text>
          </View>
        </View>

        {/* Glucose Value */}
        <View style={styles.glucoseRow}>
          {alert.glucoseValue != null ? (
            <>
              <Text style={[styles.glucoseValue, { color: severity.color }]}>
                {formatGlucose(alert.glucoseValue, glucoseUnitFor(user))}
              </Text>
              <Text style={styles.glucoseUnit}>{UNIT_LABELS[glucoseUnitFor(user)]}</Text>
            </>
          ) : (
            <Text style={[styles.glucoseUnit, { fontSize: 16 }]}>No reading</Text>
          )}
          <Text style={styles.alertTime}>{formatTime(alert.createdAt)}</Text>
        </View>

        {/* Message */}
        <Text style={styles.alertMessage}>{alert.message}</Text>

        {/* Acknowledgment Summary */}
        <View style={styles.ackSection}>
          <Text style={styles.ackTitle}>
            {ackCount > 0 ? `✅ ${ackCount} acknowledged` : '⏳ No one has acknowledged yet'}
          </Text>
          {(alert.status === 'active' || alert.status === 'acknowledged') && pendingNames.length > 0 && (
            <Text style={styles.pendingAckText}>
              Waiting on {pendingNames.length} {pendingNames.length === 1 ? 'person' : 'people'}
              {pendingNames.length <= 2 ? `: ${pendingNames.join(', ')}` : ''}
            </Text>
          )}
          <Text style={styles.workflowText}>Workflow: {getWorkflowLabel(alert)}</Text>
        </View>

        {/* Action Buttons */}
        <View style={styles.alertActions}>
          {(alert.status === 'active' || alert.status === 'acknowledged') && !userAcked && (
            <View style={styles.quickAckRow}>
              <TouchableOpacity
                style={[styles.quickAckButton, { backgroundColor: accent }]}
                onPress={(e) => { e.stopPropagation?.(); handleQuickAck(alert); }}
                activeOpacity={0.75}
              >
                <Text style={styles.quickAckButtonText}>{isOwner ? '✓ I Saw This' : '✓ Got It'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.addMessageLink}
                onPress={(e) => { e.stopPropagation?.(); openAcknowledge(alert); }}
                activeOpacity={0.7}
              >
                <Text style={styles.addMessageLinkText}>Add message…</Text>
              </TouchableOpacity>
            </View>
          )}

          {(alert.status === 'active' || alert.status === 'acknowledged') && userAcked && (
            <View style={styles.ackedBadge}>
              <Text style={styles.ackedBadgeText}>{isOwner ? '✅ You acknowledged, close when handled' : '✅ You acknowledged'}</Text>
            </View>
          )}

          {(alert.status === 'active' || alert.status === 'acknowledged') && isOwner && (
            <View style={styles.alertSecondaryRow}>
              <TouchableOpacity
                style={styles.snoozeButton}
                onPress={() => handleSnooze(alert)}
              >
                <Text style={styles.snoozeButtonText}>😴 Snooze</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.resolveButton}
                onPress={() => handleResolve(alert)}
              >
                <Text style={styles.resolveButtonText}>☑️ Resolve & Close Loop</Text>
              </TouchableOpacity>
            </View>
          )}

          {(alert.status === 'active' || alert.status === 'acknowledged') && !isOwner && (
            <TouchableOpacity
              style={styles.snoozeButton}
              onPress={() => handleSnooze(alert)}
            >
              <Text style={styles.snoozeButtonText}>😴 Snooze</Text>
            </TouchableOpacity>
          )}
        </View>
        </GlassCard>
      </TouchableOpacity>
    );
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 124 + insets.bottom }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[accent]} />
      }
    >
      {/* Header */}
      <ScreenHeader
        title="Notifications"
        icon={<BellSmallIcon size={26} tint={accent} />}
        subtitle="Acknowledge notifications to keep your circle in the loop"
      />

      <View style={styles.content}>
        <View style={styles.complianceBanner}>
          <Text style={styles.complianceText}>{COMPLIANCE_COPY.APP_SHORT}</Text>
          <Text style={styles.complianceTextSub}>{COMPLIANCE_COPY.EMERGENCY_SHORT}</Text>
        </View>

        {/* Compact action row */}
        <FadeIn delay={stagger(0, 100)}>
        <GlassCard accent={accent} noPadding>
        <View style={styles.compactActionRow}>
          <TouchableOpacity
            style={styles.compactActionBtn}
            onPress={() => { haptic.light(); navigation.navigate('Settings'); }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Alert Settings"
          >
            <View style={styles.compactActionIcon}><GearIcon size={16} tint={T("#8E8E93", 'text')} /></View>
            <Text style={styles.compactActionText}>Alert Settings</Text>
          </TouchableOpacity>
          <View style={styles.compactActionDivider} />
          <TouchableOpacity style={styles.compactActionBtn} onPress={handleTriggerCheck} accessibilityRole="button" accessibilityLabel="Manual Check">
            <View style={styles.compactActionIcon}><SignalIcon size={16} tint={accent} /></View>
            <Text style={styles.compactActionText}>Manual Check</Text>
          </TouchableOpacity>
        </View>
        </GlassCard>
        </FadeIn>

        <FadeIn delay={stagger(1, 100)}>
        {/* Filter Tabs */}
        <View style={styles.filterRow}>
          {[
            { key: 'active', label: 'Active', icon: <ActiveDotIcon size={12} /> },
            { key: 'past', label: 'Past', icon: <ClipboardIcon size={12} tint={T("#8E8E93", 'text')} /> },
          ].map(f => (
            <TouchableOpacity
              key={f.key}
              style={[styles.filterTab, filter === f.key && styles.filterTabActive]}
              onPress={() => { setFilter(f.key); setLoading(true); }}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === f.key }}
              accessibilityLabel={`${f.label} alerts`}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {f.icon}
                <Text style={[styles.filterTabText, filter === f.key && styles.filterTabTextActive, { marginLeft: 4 }]}>{f.label}</Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <ActivityIndicator size="large" color={accent} style={{ paddingVertical: 40 }} />
        ) : loadError ? (
          <View style={styles.emptyState}>
            <WarningIcon size={50} tint={T("#FF9500", 'text')} />
            <Text style={styles.emptyTitle}>Something went wrong</Text>
            <Text style={styles.emptyText}>{loadError}</Text>
            <TouchableOpacity style={{ marginTop: 16, backgroundColor: accent, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 }} onPress={loadAlerts}>
              <Text style={{ color: T('#fff', 'text'), fontWeight: '700', fontSize: TYPE.md }}>Try Again</Text>
            </TouchableOpacity>
          </View>
        ) : alerts.length === 0 ? (
          <View style={styles.emptyState}>
            <PartyIcon size={50} tint={T("#5EA8E8", 'text')} />
            <Text style={styles.emptyTitle}>{filter === 'active' ? 'No active alerts' : 'No past alerts'}</Text>
            <Text style={styles.emptyText}>
              {filter === 'active'
                ? 'Nothing has crossed your alert thresholds. Check Today for the current reading.'
                : 'Resolved and acknowledged alerts will appear here.'}
            </Text>
          </View>
        ) : (
          <>
            {/* Active alerts first (most important) */}
            {activeAlerts.length > 0 && filter === 'active' && (
              <>
                <View style={styles.sectionHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}><ActiveDotIcon size={10} /><Text style={[styles.sectionTitle, { marginLeft: 5 }]}>Open Alerts — Needs Attention</Text></View>
                  <Text style={styles.sectionCount}>{activeAlerts.length}</Text>
                </View>
                {activeAlerts.map(renderAlertCard)}
              </>
            )}

            {/* Other alerts or all if filtered */}
            {filter === 'active' && otherAlerts.length > 0 && (
              <View style={styles.sectionHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}><ClipboardIcon size={14} tint={T("#8E8E93", 'text')} /><Text style={[styles.sectionTitle, { marginLeft: 5 }]}>Previous Alerts</Text></View>
                <Text style={styles.sectionCount}>{otherAlerts.length}</Text>
              </View>
            )}
            {(filter === 'active' ? otherAlerts : alerts).map(renderAlertCard)}
          </>
        )}

        </FadeIn>
      </View>

      {/* Acknowledge Modal */}
      <Modal visible={showAckModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>✋ Acknowledge Alert</Text>

            {selectedAlert && (
              <View style={styles.ackModalAlert}>
                <Text style={styles.ackModalAlertType}>
                  {ALERT_TYPE_LABELS[selectedAlert.type]}
                </Text>
                <Text style={styles.ackModalAlertValue}>
                  {selectedAlert.glucoseValue != null
                    ? `${formatGlucose(selectedAlert.glucoseValue, glucoseUnitFor(user))} ${UNIT_LABELS[glucoseUnitFor(user)]}`
                    : 'No reading'}
                </Text>
              </View>
            )}

            <Text style={styles.ackModalLabel}>
              Let the circle know you're on it:
            </Text>

            {/* Quick responses */}
            <View style={styles.quickResponses}>
              {[
                'On my way 🏃',
                'Giving juice now 🧃',
                'Checking on them 👀',
                'Took insulin 💉',
                'Already handled 🩺',
              ].map((qr, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={[styles.quickChip, ackMessage === qr && [styles.quickChipActive, { backgroundColor: accent, borderColor: accent }]]}
                  onPress={() => setAckMessage(qr)}
                >
                  <Text style={[styles.quickChipText, ackMessage === qr && styles.quickChipTextActive]}>
                    {qr}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.ackInput}
              placeholder="Or type a custom message..."
              placeholderTextColor={T("#999", 'text')}
              value={ackMessage}
              onChangeText={setAckMessage}
              multiline
              maxLength={200}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => setShowAckModal(false)}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmAckButton, { backgroundColor: accent }]}
                onPress={handleAcknowledge}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color={T("#fff", 'text')} />
                ) : (
                  <Text style={styles.confirmAckButtonText}>✅ Acknowledge</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Alert Detail Modal */}
      <Modal visible={showDetailModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          
          <View style={styles.modalContent}>
            {detailLoading ? (
              <ActivityIndicator size="large" color={accent} style={{ padding: 40 }} />
            ) : detailAlert ? (
              <>
                <Text style={styles.modalTitle}>
                  {ALERT_TYPE_LABELS[detailAlert.type] || 'Alert Details'}
                </Text>

                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Glucose</Text>
                  <Text style={[styles.detailValue, {
                    color: (SEVERITY_CONFIG[detailAlert.severity] || {}).color || T('#333', 'text'),
                    fontSize: TYPE.h2,
                    fontWeight: TYPE.bold,
                  }]}>
                    {detailAlert.glucoseValue != null
                      ? `${formatGlucose(detailAlert.glucoseValue, glucoseUnitFor(user))} ${UNIT_LABELS[glucoseUnitFor(user)]}`
                      : 'No reading'}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Status</Text>
                  <View style={[styles.statusBadge, {
                    backgroundColor: (STATUS_CONFIG[detailAlert.status] || {}).bg || T('#22262B', 'background'),
                  }]}>
                    <Text style={[styles.statusText, {
                      color: (STATUS_CONFIG[detailAlert.status] || {}).color || T('#A0A0A0', 'text'),
                    }]}>
                      {(STATUS_CONFIG[detailAlert.status] || {}).icon} {(STATUS_CONFIG[detailAlert.status] || {}).label || detailAlert.status}
                    </Text>
                  </View>
                </View>

                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Time</Text>
                  <Text style={styles.detailValue}>
                    {formatTime(detailAlert.createdAt)}
                  </Text>
                </View>

                {/* Escalation ladder status */}
                {detailAlert.escalation?.level === 1 && detailAlert.escalation?.nextEscalationAt && (
                  <View style={styles.escalationBox}>
                    <Text style={styles.escalationTitle}>Escalation armed</Text>
                    <Text style={styles.escalationText}>
                      Primary responders have been notified. If no one acknowledges, the full circle will be alerted at {new Date(detailAlert.escalation.nextEscalationAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
                    </Text>
                  </View>
                )}
                {detailAlert.escalation?.history?.some(h => h.level === 2 && h.notifiedCount > 0) && (
                  <View style={[styles.escalationBox, { borderColor: T('rgba(204,34,34,0.5)', 'border') }]}>
                    <Text style={styles.escalationTitle}>Escalated to full circle</Text>
                    <Text style={styles.escalationText}>
                      No response within 10 minutes — all circle members were notified.
                    </Text>
                  </View>
                )}

                {/* Warrior's response protocol — what to do right now */}
                {detailAlert.responseProtocol && (detailAlert.severity === 'critical' || detailAlert.severity === 'urgent') && (
                  <View style={styles.protocolBox}>
                    <Text style={styles.protocolTitle}>
                      {(detailAlert.userId?._id || detailAlert.userId) === user?.id
                        ? 'Your response plan (visible to your circle)'
                        : `Response plan from ${detailAlert.userName}`}
                    </Text>
                    <Text style={styles.protocolText}>{detailAlert.responseProtocol}</Text>
                  </View>
                )}

                <Text style={styles.detailSectionTitle}>
                  ✅ Acknowledgments ({detailAlert.acknowledgments?.length || 0})
                </Text>

                {getPendingAcknowledgers(detailAlert).length > 0 && (
                  <View style={styles.pendingAckBox}>
                    <Text style={styles.pendingAckBoxTitle}>Still waiting on</Text>
                    <Text style={styles.pendingAckBoxText}>{getPendingAcknowledgers(detailAlert).join(', ')}</Text>
                  </View>
                )}

                {detailAlert.acknowledgments?.length > 0 ? (
                  detailAlert.acknowledgments.map((ack, idx) => (
                    <View key={idx} style={styles.detailAckItem}>
                      <View style={styles.detailAckRow}>
                        <Text style={styles.detailAckName}>
                          ✅ {ack.userId?.name || 'Care Circle Member'}
                        </Text>
                        <Text style={styles.detailAckTime}>
                          {formatTime(ack.acknowledgedAt)}
                        </Text>
                      </View>
                      {ack.message ? (
                        <Text style={styles.detailAckMsg}>"{ack.message}"</Text>
                      ) : null}
                    </View>
                  ))
                ) : (
                  <View style={styles.noAckDetailBox}>
                    <Text style={styles.noAckDetailIcon}>⏳</Text>
                    <Text style={styles.noAckDetailText}>
                      No one has acknowledged this alert yet.{'\n'}
                      Tap below to let everyone know it's being handled.
                    </Text>
                  </View>
                )}

                {/* Action buttons in detail */}
                {(detailAlert.status === 'active' || detailAlert.status === 'acknowledged') && !hasUserAcknowledged(detailAlert) && (
                  <TouchableOpacity
                    style={[styles.ackButton, { backgroundColor: accent, marginTop: 16 }]}
                    onPress={() => {
                      setShowDetailModal(false);
                      openAcknowledge(detailAlert);
                    }}
                  >
                    <Text style={styles.ackButtonText}>
                      {(detailAlert.userId?._id || detailAlert.userId) === user?.id ? '✋ I Saw This' : '✋ Acknowledge & Notify'}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            ) : null}

            <TouchableOpacity
              style={styles.closeDetailButton}
              onPress={() => setShowDetailModal(false)}
            >
              <Text style={styles.closeDetailButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },

  content: { padding: 16 },
  complianceBanner: {
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  complianceText: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.62)', lineHeight: 16 },
  complianceTextSub: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.45)', lineHeight: 16, marginTop: 4 },

  // Check Button — subtle/secondary
  checkButton: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  checkButtonIcon: { fontSize: TYPE.xxl, marginRight: 12 },
  checkButtonText: { fontSize: TYPE.md, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.70)' },
  checkButtonSub: { fontSize: 11, color: 'rgba(255,255,255,0.40)', marginTop: 1 },

  // Compact action row
  compactActionRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    marginBottom: 12,
    overflow: 'hidden',
  },
  compactActionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 10, gap: 6 },
  compactActionIcon: { fontSize: 16 },
  compactActionText: { fontSize: TYPE.sm, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.75)' },
  compactActionDivider: { width: 1, backgroundColor: 'rgba(255,255,255,0.16)', marginVertical: 6 },

  // Settings shortcut button (legacy — kept for reference)
  settingsButton: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  settingsButtonIcon: { fontSize: TYPE.xxl, marginRight: 12 },
  settingsButtonText: { fontSize: TYPE.md, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.85)' },
  settingsButtonSub: { fontSize: 11, color: 'rgba(255,255,255,0.40)', marginTop: 1 },
  settingsChevron: { fontSize: 24, color: 'rgba(255,255,255,0.45)', marginLeft: 8 },

  // Filter
  filterRow: { flexDirection: 'row', marginBottom: 16, gap: 6 },
  filterTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(26,29,32,0.75)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  filterTabActive: { backgroundColor: '#5EA8E8', borderColor: '#5EA8E8' },
  filterTabText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', fontWeight: TYPE.semibold },
  filterTabTextActive: { color: '#101214' },

  // Section headers
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 8,
  },
  sectionTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff' },
  sectionCount: {
    backgroundColor: 'rgba(255,255,255,0.10)',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 12,
    fontSize: 13,
    fontWeight: TYPE.semibold,
    color: 'rgba(255,255,255,0.55)',
    overflow: 'hidden',
  },

  // Alert Card — now wrapped in GlassCard, no standalone bg needed
  alertCard: {
    // legacy — kept for inner reference if needed
  },
  alertCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  alertTypeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 },
  alertTypeText: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', flexShrink: 1 },
  severityBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  severityText: { fontSize: TYPE.xs, fontWeight: TYPE.extrabold, letterSpacing: 0.3 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  statusText: { fontSize: TYPE.xs, fontWeight: TYPE.bold },

  // Glucose value
  glucoseRow: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 8 },
  glucoseValue: { fontSize: TYPE.h1, fontWeight: TYPE.extrabold },
  glucoseUnit: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.45)', marginLeft: 4 },
  alertTime: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)', marginLeft: 'auto' },

  alertMessage: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', lineHeight: 20, marginBottom: 14 },

  // Acknowledgment section
  ackSection: {
    backgroundColor: 'rgba(33,37,41,0.40)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  ackHeader: { marginBottom: 8 },
  ackTitle: { fontSize: 13, fontWeight: TYPE.bold, color: '#fff' },
  pendingAckText: { fontSize: 12, color: 'rgba(255,255,255,0.55)', marginTop: 6 },
  workflowText: { fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  ackItem: {
    backgroundColor: 'rgba(52,199,89,0.14)',
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
  },
  ackName: { fontSize: 13, fontWeight: TYPE.bold, color: '#9AA3AD' },
  ackItemMsg: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.55)', fontStyle: 'italic', marginTop: 2 },
  ackItemTime: { fontSize: TYPE.xs, color: 'rgba(255,255,255,0.40)', marginTop: 3 },
  noAckText: { fontSize: 13, color: '#5EA8E8', fontStyle: 'italic', paddingVertical: 4 },

  // Action buttons
  alertActions: { gap: 10 },
  alertSecondaryRow: { flexDirection: 'row', gap: 10 },
  /* Quick-ack row: big "Got it" + small "Add message..." */
  quickAckRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  quickAckButton: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  quickAckButtonText: { color: '#fff', fontSize: TYPE.md, fontWeight: TYPE.bold },
  addMessageLink: { paddingVertical: 12, paddingHorizontal: 4 },
  addMessageLinkText: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.5)', fontWeight: TYPE.semibold },

  ackButton: {
    backgroundColor: '#5EA8E8',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  ackButtonText: { color: '#fff', fontSize: TYPE.lg, fontWeight: TYPE.bold },
  ackedBadge: {
    backgroundColor: 'rgba(52,199,89,0.14)',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  ackedBadgeText: { color: '#9AA3AD', fontSize: TYPE.md, fontWeight: TYPE.semibold },
  resolveButton: {
    flex: 1,
    backgroundColor: 'rgba(16,18,20,0.94)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderColor: '#9AA3AD',
    alignItems: 'center',
  },
  resolveButtonText: { color: '#9AA3AD', fontSize: 13, fontWeight: TYPE.bold },
  snoozeButton: {
    flex: 1,
    backgroundColor: 'rgba(16,18,20,0.94)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#5EA8E8',
    alignItems: 'center',
  },
  snoozeButtonText: { color: '#5EA8E8', fontSize: 13, fontWeight: TYPE.semibold },

  // Empty state
  emptyState: { alignItems: 'center', paddingVertical: 40 },
  emptyEmoji: { fontSize: 50, marginBottom: 10 },
  emptyTitle: { fontSize: TYPE.xl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  emptyText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', textAlign: 'center', lineHeight: 22 },

  // Info box
  infoBox: {
    backgroundColor: 'rgba(26,29,32,0.75)',
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    marginTop: 10,
    marginBottom: 30,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  infoIcon: { fontSize: TYPE.h2, marginRight: 12 },
  infoTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 6 },
  infoText: { fontSize: 13, color: 'rgba(255,255,255,0.55)', lineHeight: 20 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: 'rgba(16,18,20,0.96)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 25,
    paddingBottom: 40,
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  modalTitle: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 16, textAlign: 'center' },

  // Ack modal
  ackModalAlert: {
    backgroundColor: 'rgba(42,26,26,0.5)',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  ackModalAlertType: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#CC2222', marginBottom: 4 },
  ackModalAlertValue: { fontSize: TYPE.h2, fontWeight: TYPE.extrabold, color: '#CC2222' },
  ackModalLabel: { fontSize: TYPE.md, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.85)', marginBottom: 12 },

  quickResponses: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  quickChip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  quickChipActive: { backgroundColor: '#5EA8E8', borderColor: '#5EA8E8' },
  quickChipText: { fontSize: 13, color: 'rgba(255,255,255,0.55)' },
  quickChipTextActive: { color: '#fff', fontWeight: TYPE.semibold },

  ackInput: {
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 12,
    padding: 14,
    fontSize: TYPE.lg,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    minHeight: 50,
    maxHeight: 100,
    textAlignVertical: 'top',
    marginBottom: 6,
    color: '#fff',
  },

  modalButtons: { flexDirection: 'row', marginTop: 16, gap: 12 },
  cancelButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  cancelButtonText: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.70)', fontWeight: TYPE.semibold },
  confirmAckButton: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#5EA8E8',
    alignItems: 'center',
  },
  confirmAckButtonText: { fontSize: TYPE.lg, color: '#fff', fontWeight: TYPE.bold },

  // Detail modal
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.10)',
  },
  detailLabel: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', fontWeight: TYPE.semibold },
  detailValue: { fontSize: TYPE.lg, color: '#fff', fontWeight: TYPE.semibold },

  detailSectionTitle: {
    fontSize: TYPE.lg,
    fontWeight: TYPE.bold,
    color: '#fff',
    marginTop: 18,
    marginBottom: 10,
  },
  detailAckItem: {
    backgroundColor: 'rgba(52,199,89,0.14)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  detailAckRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailAckName: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#9AA3AD', flex: 1, marginRight: 8 },
  detailAckTime: { fontSize: 11, color: 'rgba(255,255,255,0.40)', flexShrink: 0 },
  detailAckMsg: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.55)',
    fontStyle: 'italic',
    marginTop: 4,
    paddingLeft: 4,
  },

  noAckDetailBox: {
    backgroundColor: 'rgba(33,37,41,0.40)',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  noAckDetailIcon: { fontSize: 36, marginBottom: 8 },
  noAckDetailText: { fontSize: 13, color: 'rgba(255,255,255,0.55)', textAlign: 'center', lineHeight: 20 },

  pendingAckBox: {
    backgroundColor: 'rgba(255,165,0,0.12)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,165,0,0.25)',
  },
  pendingAckBoxTitle: { fontSize: 12, color: '#5EA8E8', fontWeight: TYPE.bold, marginBottom: 2 },
  pendingAckBoxText: { fontSize: 13, color: 'rgba(255,255,255,0.75)' },

  escalationBox: {
    backgroundColor: 'rgba(94,168,232,0.10)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(94,168,232,0.35)',
  },
  escalationTitle: { fontSize: 12, color: '#D6E6F2', fontWeight: TYPE.bold, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 },
  escalationText: { fontSize: 13, color: 'rgba(255,255,255,0.80)', lineHeight: 19 },

  protocolBox: {
    backgroundColor: 'rgba(204,34,34,0.10)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(204,34,34,0.40)',
  },
  protocolTitle: { fontSize: 12, color: '#FF8888', fontWeight: TYPE.bold, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 },
  protocolText: { fontSize: 14, color: '#fff', lineHeight: 21, fontWeight: TYPE.medium },

  closeDetailButton: {
    marginTop: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  closeDetailButtonText: { fontSize: TYPE.lg, color: 'rgba(255,255,255,0.70)', fontWeight: TYPE.semibold },
}));
