/**
 * alertDisplay — decides whether an alert may still be presented as
 * current (the Today banner). An alert is NOT current when it has
 * expired, or when the newest glucose reading is newer than the
 * reading that fired the alert and no longer meets the alert's
 * condition: a low alert with the latest value back at or above the
 * low threshold, a high alert with the latest value back at or below
 * the high threshold. Predicted, rapid-change and no-data alerts
 * describe a trend or an event, not a state, so only expiry retires
 * them here. Mirrors the server rule in
 * LinkLoopLiteServer/jobs/alertLogic.js (alertConditionCleared):
 * the server retires these alerts at the source, and this applies
 * the same rule on the glass so a stale banner can never contradict
 * the number next to it.
 */
export function alertStillCurrent(alert, latest, low, high, nowMs) {
  if (!alert) return false;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (alert.expiresAt && new Date(alert.expiresAt).getTime() <= now) return false;
  const value = latest ? Number(latest.value) : NaN;
  if (!Number.isFinite(value)) return true;
  const firedAt = new Date(alert.readingTimestamp || alert.createdAt || 0).getTime();
  const latestAt = new Date(latest.timestamp || 0).getTime();
  if (!(latestAt > firedAt)) return true;
  if (alert.type === 'low' || alert.type === 'urgent_low') return value < low;
  if (alert.type === 'high' || alert.type === 'urgent_high') return value > high;
  return true;
}

/**
 * The Today list after a successful Clear (resolve): the resolved alert
 * leaves the banner list at once, without waiting for the next refresh
 * to notice its new status. Pure — returns a new array, never mutates
 * the input, and an unknown id (or a non-array) changes nothing.
 */
export function removeResolvedAlert(alerts, alertId) {
  if (!Array.isArray(alerts)) return [];
  if (alertId == null) return alerts.slice();
  return alerts.filter(a => a && a._id !== alertId);
}
