// Shared staleness language (overhaul B5 / audit P2-17).
// ONE definition of how old a glucose reading is, used by every phone
// surface; the watch app, widgets, and complication use the same bands
// and words in Swift. Bands (age of the reading):
//   Live    < 6 min
//   Delayed 6-15 min
//   Stale   > 15 min (up to 45)
//   No Data > 45 min (aligned with the server no-data watchdog),
//           or when there is no reading at all.
// A timestamp more than one band in the FUTURE is a bad timestamp
// (clock skew or a parse error), not a live reading: it also reports
// No Data. Small negative ages (phone/watch clocks minutes apart)
// still count as Live.

export const LIVE_MAX_MS = 6 * 60 * 1000;
export const DELAYED_MAX_MS = 15 * 60 * 1000;
export const STALE_MAX_MS = 45 * 60 * 1000;

/**
 * Status for a reading age in milliseconds.
 * @param {number|null|undefined} ageMs - Date.now() - reading timestamp
 * @returns {{ key: string, label: string }}
 */
export function statusForAge(ageMs) {
  if (ageMs == null || Number.isNaN(Number(ageMs))) {
    return { key: 'nodata', label: 'No Data' };
  }
  if (ageMs < -LIVE_MAX_MS) return { key: 'nodata', label: 'No Data' };
  if (ageMs < LIVE_MAX_MS) return { key: 'live', label: 'Live' };
  if (ageMs <= DELAYED_MAX_MS) return { key: 'delayed', label: 'Delayed' };
  if (ageMs <= STALE_MAX_MS) return { key: 'stale', label: 'Stale' };
  return { key: 'nodata', label: 'No Data' };
}

export default { LIVE_MAX_MS, DELAYED_MAX_MS, STALE_MAX_MS, statusForAge };
