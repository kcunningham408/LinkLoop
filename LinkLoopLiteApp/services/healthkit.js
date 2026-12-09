/**
 * HealthKit Service — read/write glucose data via Apple Health.
 *
 * Uses react-native-health under the hood. Provides a clean API:
 *   - requestPermissions()
 *   - isAvailable()
 *   - readGlucoseSamples(startDate, endDate)
 *   - writeGlucoseSample(value, date)
 *   - syncFromHealthKit(sinceDate)  ← fetch new HK readings → save to LinkLoop backend
 *   - syncToHealthKit(readings)     ← push LinkLoop readings → Apple Health
 */
import { Platform } from 'react-native';
import AppleHealthKit from 'react-native-health';

const HK_PERMISSIONS = {
  permissions: {
    read: [
      AppleHealthKit.Constants.Permissions.BloodGlucose,
    ],
    write: [
      AppleHealthKit.Constants.Permissions.BloodGlucose,
    ],
  },
};

// ── Availability ────────────────────────────────────────────────────

/**
 * Returns true if HealthKit is available on this device (iOS only).
 */
export function isHealthKitAvailable() {
  return checkAvailability();
}

/**
 * Promise wrapper for isAvailable.
 */
export function checkAvailability() {
  return new Promise((resolve) => {
    if (Platform.OS !== 'ios') return resolve(false);
    try {
      AppleHealthKit.isAvailable((err, available) => {
        resolve(!err && available);
      });
    } catch (e) {
      // Native module may not be linked in dev builds
      resolve(false);
    }
  });
}

// ── Permissions ─────────────────────────────────────────────────────

/**
 * Request read/write permissions for blood glucose.
 * Returns { success: boolean }.
 */
export function requestPermissions() {
  return new Promise((resolve, reject) => {
    if (Platform.OS !== 'ios') {
      return resolve({ success: false, reason: 'not-ios' });
    }
    AppleHealthKit.initHealthKit(HK_PERMISSIONS, (err) => {
      if (err) {
        console.log('[HealthKit] Permission error:', err);
        return resolve({ success: false, reason: err.message || 'denied' });
      }
      resolve({ success: true });
    });
  });
}

// ── Read Glucose ────────────────────────────────────────────────────

/**
 * Read blood glucose samples from Apple Health.
 * @param {Date} startDate
 * @param {Date} endDate
 * @param {number} limit — max samples (default 500)
 * @returns {Promise<Array<{ value: number, startDate: string, endDate: string, sourceName: string }>>}
 */
export function readGlucoseSamples(startDate, endDate, limit = 500) {
  return new Promise((resolve, reject) => {
    if (Platform.OS !== 'ios') return resolve([]);

    const options = {
      startDate: startDate.toISOString(),
      endDate: (endDate || new Date()).toISOString(),
      limit,
      ascending: false,
    };

    AppleHealthKit.getBloodGlucoseSamples(options, (err, results) => {
      if (err) {
        console.log('[HealthKit] Read glucose error:', err);
        return resolve([]);
      }
      // Convert mg/dL (react-native-health returns mg/dL by default)
      const samples = (results || []).map(s => ({
        value: Math.round(s.value),
        timestamp: s.startDate,
        endDate: s.endDate,
        source: s.sourceName || 'Apple Health',
        sourceId: s.sourceBundleId || '',
      }));
      resolve(samples);
    });
  });
}

// ── Write Glucose ───────────────────────────────────────────────────

/**
 * Write a single blood glucose sample to Apple Health.
 * @param {number} value — mg/dL
 * @param {Date} date
 * @returns {Promise<boolean>}
 */
export function writeGlucoseSample(value, date) {
  return new Promise((resolve) => {
    if (Platform.OS !== 'ios') return resolve(false);

    const options = {
      value,
      startDate: (date || new Date()).toISOString(),
      unit: AppleHealthKit.Constants.Units.mgPerdL,
    };

    AppleHealthKit.saveBloodGlucoseSample(options, (err) => {
      if (err) {
        console.log('[HealthKit] Write glucose error:', err);
        return resolve(false);
      }
      resolve(true);
    });
  });
}

// ── Sync: HealthKit → LinkLoop ──────────────────────────────────────

/**
 * Fetch new glucose samples from Apple Health since `sinceDate`,
 * filtering out samples written by LinkLoop itself.
 *
 * @param {Date} sinceDate
 * @returns {Promise<Array<{ value: number, timestamp: string, source: string }>>}
 */
export async function getNewSamplesFromHealthKit(sinceDate) {
  const samples = await readGlucoseSamples(sinceDate, new Date(), 200);

  // Filter out samples that LinkLoop itself wrote (avoid loops)
  return samples.filter(s =>
    !s.sourceId.includes('com.vibecmd.linkloop')
  );
}

// ── Convenience: recent readings ────────────────────────────────────

/**
 * Get the last N hours of glucose from Apple Health.
 * @param {number} hours — default 3
 */
export async function getRecentGlucose(hours = 3) {
  const start = new Date(Date.now() - hours * 60 * 60 * 1000);
  return readGlucoseSamples(start, new Date(), 100);
}

/**
 * Get the latest single glucose reading from Apple Health.
 * @returns {Promise<{ value: number, timestamp: string, source: string } | null>}
 */
export async function getLatestGlucose() {
  const start = new Date(Date.now() - 60 * 60 * 1000); // last hour
  const samples = await readGlucoseSamples(start, new Date(), 1);
  return samples.length > 0 ? samples[0] : null;
}

// ── Default export ──────────────────────────────────────────────────

export default {
  checkAvailability,
  requestPermissions,
  readGlucoseSamples,
  writeGlucoseSample,
  getNewSamplesFromHealthKit,
  getRecentGlucose,
  getLatestGlucose,
};
