/**
 * pumpService.js — Provider interface for pump data.
 *
 * getPumpSnapshot() is the one entry point the Pump screen uses. A
 * provider is chosen by context:
 *   - demo provider: only when the app is in demo mode; serves the
 *     clearly labeled sample data from demoPumpData.js.
 *   - Tandem provider: backed by tandemClient; requires a stored
 *     session token and TANDEM_LIVE_ENABLED. Later makers slot in as
 *     additional providers behind this same interface.
 *
 * Snapshot shape:
 *   { source, pumpModel, lastUploadAt, batteryPercent, reservoirUnits,
 *     basalRate: {unitsPerHour, timestamp}|null,
 *     iob: {units, timestamp}|null,
 *     controlIQ: {enabled, mode, timestamp}|null,
 *     basalSegments: [{start, end, rate}],
 *     bolusEvents: [{timestamp, units, type}],
 *     dailyTotals: [{date, basalUnits, bolusUnits, totalUnits}],
 *     fetchedAt }
 *
 * getPumpSnapshot() resolves to null when no provider can serve data
 * (no pump selected, not connected, live connection off). Tandem
 * errors (SessionExpiredError, NoPumpDataError) propagate so the UI
 * can show the exact state.
 */
import { isDemoMode, pumpAPI } from '../api';
import { TANDEM_LIVE_ENABLED } from './featureFlag';
import { pumpModelByKey } from './pumpKeys';
import {
  cacheSnapshot,
  getCachedSnapshot,
  getPumpSelection,
  savePumpSelection,
  getConnectionInfo,
  getSessionExpired,
  getWipeGeneration,
  wipePumpData,
} from './pumpStorage';
import { buildDemoPumpSnapshot } from './demoPumpData';
import * as tandemClient from './tandemClient';
import { clearPumpOnWatch, pushPumpToWidget } from '../widgetBridge';

export { getPumpSelection, savePumpSelection, getConnectionInfo, getSessionExpired };

const demoProvider = {
  key: 'demo',
  async getSnapshot(selection) {
    const model = pumpModelByKey(selection);
    const label = model.maker === 'tandem' ? model.label : 'Tandem Mobi';
    return buildDemoPumpSnapshot(label);
  },
};

/**
 * Share a real Tandem snapshot with the warrior's Care Circle so members
 * see the pump on her page too (Kc, 2026-11-28). Fire-and-forget: a
 * failed publish never blocks the pump UI. Only status values leave the
 * device (the server whitelists them again); credentials and session
 * tokens stay in SecureStore. Demo snapshots never reach this helper:
 * it is only called from the Tandem provider paths.
 */
function publishQuietly(snapshot) {
  if (!snapshot || snapshot.source !== 'tandem') return;
  pumpAPI.publishStatus(snapshot).catch(() => {});
}

const tandemProvider = {
  key: 'tandem',
  async getSnapshot(selection) {
    const generation = getWipeGeneration();
    const fields = await tandemClient.fetchPumpSnapshotFields(selection);
    const snapshot = {
      source: 'tandem',
      pumpModel: pumpModelByKey(selection).label,
      ...fields,
      fetchedAt: new Date().toISOString(),
    };
    // Disconnected while this fetch was in flight: do not cache, publish or
    // push anything from it.
    if (getWipeGeneration() !== generation) throw new tandemClient.SessionExpiredError();
    await cacheSnapshot(snapshot);
    publishQuietly(snapshot);
    pushPumpToWidget(snapshot);
    return snapshot;
  },
};

// Home, the pump card and the Pump screen all ask for the snapshot at
// once, and Tandem uploads only about hourly. Share one in-flight fetch
// and reuse a fresh result for a few minutes instead of hitting Tandem
// (three days of events plus a possible sign-in) once per caller.
const REUSE_MS = 4 * 60 * 1000;
let inflight = null;
let lastLive = null; // { at, snapshot }

/** Forget the shared snapshot (after connect or disconnect). */
export function invalidatePumpSnapshot() {
  inflight = null;
  lastLive = null;
}

/**
 * @param {{force?: boolean}} [opts] force skips the short reuse window
 *   (pull-to-refresh); it still joins a fetch already in flight.
 */
export async function getPumpSnapshot({ force = false } = {}) {
  if (isDemoMode()) return demoProvider.getSnapshot(await getPumpSelection());

  const selection = await getPumpSelection();
  const model = pumpModelByKey(selection);
  if (!model.maker || model.maker !== 'tandem') return null;
  if (!TANDEM_LIVE_ENABLED) return null;

  const info = await getConnectionInfo();
  if (!info.connected) return null;

  if (!force && lastLive && Date.now() - lastLive.at < REUSE_MS) return lastLive.snapshot;
  if (inflight) return inflight;
  const run = loadLive(selection);
  inflight = run;
  try {
    return await run;
  } finally {
    if (inflight === run) inflight = null;
  }
}

/**
 * The shared server snapshot (kept current by the server's own Tandem
 * sync) in the local snapshot shape, or null. Used when this phone has
 * nothing newer: a network error, or a token that cannot be renewed.
 */
async function serverSnapshot() {
  try {
    const res = await pumpAPI.getStatus();
    const s = res && res.status;
    if (!s || s.source !== 'tandem' || !s.lastUploadAt) return null;
    return { ...s, basalSegments: [], bolusEvents: [], dailyTotals: [], fetchedAt: s.updatedAt || new Date().toISOString(), fromServer: true };
  } catch {
    return null;
  }
}

function newer(a, b) {
  const t = (s) => (s && s.lastUploadAt ? new Date(s.lastUploadAt).getTime() : 0);
  return t(b) > t(a) ? b : a;
}

async function loadLive(selection) {
  try {
    const snapshot = await tandemProvider.getSnapshot(selection);
    lastLive = { at: Date.now(), snapshot };
    return snapshot;
  } catch (err) {
    lastLive = null;
    // Server sync may hold a newer upload than this phone's last fetch:
    // never show older numbers than the Circle already sees.
    if (err && (err.code === 'network' || err.code === 'session_expired')) {
      const cached = await getCachedSnapshot();
      const best = newer(cached, await serverSnapshot());
      if (best) {
        if (best === cached) publishQuietly(cached);
        if (err.code === 'network') return best;
        // Phone session dead but the server sync is clearly alive: keep
        // showing data. A stale server copy means the server lost the
        // sign-in too, so the user must see the sign-in prompt.
        const ageMs = Date.now() - new Date(best.lastUploadAt).getTime();
        if (best.fromServer && ageMs < 3 * 60 * 60 * 1000) return best;
      }
    }
    throw err;
  }
}

export async function disconnectPump() {
  invalidatePumpSnapshot();
  await wipePumpData();
  clearPumpOnWatch();
  // Stop the server's sync and erase the stored credentials there too.
  pumpAPI.clearTandemCredentials().catch(() => {});
}

export { TANDEM_LIVE_ENABLED };
