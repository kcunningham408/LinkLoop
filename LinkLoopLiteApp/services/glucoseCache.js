/**
 * glucoseCache — the last successful glucose load from any screen.
 *
 * Home already fetches the full 24h series for its graph. Pump fetches the
 * same series independently, so a transient empty response there used to
 * make Pump claim "no glucose readings in the last 24 hours" while Home
 * showed a live value in the same minute. Screens now publish a successful
 * load here and fall back to it when their own fetch comes back empty.
 *
 * In-memory only. No persistence, no credentials — values and thresholds
 * that are already on screen.
 */

const EMPTY = { latest: null, readings: [], stats: null, updatedAt: 0 };

let state = EMPTY;

/**
 * Merge a successful load into the cache. Fields left undefined keep their
 * previous value, so a failed stats/readings call never blanks good data.
 * An empty readings array is treated the same as a failed load: screens
 * should not be able to publish "no readings" over a good series.
 */
/** Milliseconds for a reading's timestamp, or NaN when unusable. */
function readingMs(reading) {
  return reading ? new Date(reading.timestamp).getTime() : NaN;
}

export function setGlucoseCache(next = {}) {
  // A slow in-flight load must not regress the cache: an incoming latest
  // (or readings series) that is OLDER than what is already cached loses
  // to the cached data. When either side has no usable timestamp the
  // incoming value wins, exactly as before.
  let latest = state.latest;
  if (next.latest !== undefined) {
    const incomingMs = readingMs(next.latest);
    const cachedMs = readingMs(state.latest);
    latest = Number.isNaN(incomingMs) || Number.isNaN(cachedMs) || incomingMs >= cachedMs
      ? next.latest
      : state.latest;
  }
  let readings = state.readings;
  if (Array.isArray(next.readings) && next.readings.length) {
    const incomingNewest = latestFromReadings(next.readings);
    const cachedNewest = latestFromReadings(state.readings);
    const incomingMs = readingMs(incomingNewest);
    const cachedMs = readingMs(cachedNewest);
    readings = Number.isNaN(incomingMs) || Number.isNaN(cachedMs) || incomingMs >= cachedMs
      ? next.readings
      : state.readings;
  }
  state = {
    latest,
    readings,
    stats: next.stats !== undefined ? next.stats : state.stats,
    updatedAt: Date.now(),
  };
  return state;
}

export function getGlucoseCache() {
  return state;
}

/** Newest reading by timestamp, or null for an empty/invalid list. */
export function latestFromReadings(readings) {
  if (!Array.isArray(readings) || readings.length === 0) return null;
  let newest = null;
  let newestMs = -Infinity;
  for (const reading of readings) {
    const ms = new Date(reading?.timestamp).getTime();
    if (Number.isNaN(ms) || ms <= newestMs) continue;
    newest = reading;
    newestMs = ms;
  }
  return newest;
}

/** Test/reset helper. */
export function clearGlucoseCache() {
  state = EMPTY;
}
