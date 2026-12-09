/**
 * pumpAging.js — Data-age helpers for pump displays.
 *
 * Pure module (no imports) so the node test suite can load it directly.
 *
 * Pump web data is delayed by design (Phase 0 matrix, section 1.4:
 * Tandem Source uploads run roughly hourly, so pump data is typically
 * 5 to 65+ minutes old). Every pump "current status" element is shown
 * as a "last upload" value with its age. Thresholds:
 *   IOB greys out past 30 minutes (Phase 0 element 2 reframe).
 *   The status strip takes its stale style past 60 minutes.
 */
export const IOB_STALE_MS = 30 * 60 * 1000;
export const UPLOAD_STALE_MS = 60 * 60 * 1000;

/** Age in ms of an ISO/epoch timestamp relative to `now` (ms). Null when unknown. */
export function ageMs(timestamp, now) {
  if (timestamp == null) return null;
  const t = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
  if (Number.isNaN(t)) return null;
  const ref = typeof now === 'number' ? now : Date.now();
  return Math.max(0, ref - t);
}

/** True when an IOB value is old enough to grey out (past 30 min, or unknown). */
export function isIobStale(iob, now) {
  if (!iob || iob.timestamp == null) return true;
  const age = ageMs(iob.timestamp, now);
  return age == null || age > IOB_STALE_MS;
}

/** True when the last upload is old enough for the stale strip style (past 60 min). */
export function isUploadStale(lastUploadAt, now) {
  const age = ageMs(lastUploadAt, now);
  return age == null || age > UPLOAD_STALE_MS;
}

/** Plain age words: "just now", "12 min ago", "2 hr ago", "1 day ago". */
export function formatAge(timestamp, now) {
  const age = ageMs(timestamp, now);
  if (age == null) return 'unknown age';
  const minutes = Math.floor(age / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** "3:42 PM" style time for a timestamp, or an empty string when unknown. */
export function formatTime(timestamp) {
  if (timestamp == null) return '';
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * "Nov 30, 11:59 PM" style date + time, or an empty string when unknown.
 *
 * Control-IQ's daily status is dated by the pump even though its clock
 * time alone reads as "today". Showing the date makes an old status
 * obviously old. The year is added only when it is not the current year.
 */
export function formatDateTime(timestamp, now) {
  if (timestamp == null) return '';
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const ref = now == null ? new Date() : new Date(now);
  const sameYear = !Number.isNaN(ref.getTime()) && ref.getFullYear() === d.getFullYear();
  const options = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (!sameYear) options.year = 'numeric';
  return d.toLocaleString([], options);
}
