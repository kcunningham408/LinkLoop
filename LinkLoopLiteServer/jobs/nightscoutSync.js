/**
 * nightscoutSync.js
 * Background cron job — runs every 3 minutes, syncs all connected
 * Nightscout users (audit P2-10, overhaul B8). Mirrors jobs/dexcomSync.js:
 * same cadence, same per-user isolation, same alert trigger after insert.
 * All fetch / validation / dedupe / storage logic lives in
 * jobs/nightscoutClient.js, shared with routes/nightscout.js.
 *
 * Overhaul C1: the per-user sync call goes through the CGM provider
 * registry (jobs/providers) — the 'nightscout' adapter delegates to
 * nightscoutClient.syncNightscoutForUser, so behavior is unchanged.
 */

const cron = require('node-cron');
const User = require('../models/User');
const { checkGlucoseAlert } = require('./alertChecker');
const { sendComplicationUpdate } = require('../services/complicationPush');
const { getProvider } = require('./providers');
const { track, EVENTS } = require('../services/analytics');

// ── Sync one user ──────────────────────────────────────────────────
async function syncUser(user) {
  try {
    const result = await getProvider('nightscout').syncUser(user);
    track(EVENTS.SYNC_SUCCESS, { provider: 'nightscout' });
    if (result.synced > 0) {
      console.log(`[NightscoutSync] Synced ${result.synced} new reading(s) for user ${user._id}`);
      // Auto-check alerts for the most recent synced reading — the same
      // call the Dexcom paths make after inserting readings
      const latest = result.latest;
      checkGlucoseAlert(user._id, latest.value).catch(err =>
        console.error(`[NightscoutSync] Alert check failed for user ${user._id}:`, err.message));
      // Push fresh value to watch complications (budget-aware), as the
      // Dexcom paths do; Nightscout users' faces relied on polling alone.
      sendComplicationUpdate(user._id).catch(err =>
        console.error(`[NightscoutSync] Complication push failed for user ${user._id}:`, err.message));
    }
  } catch (err) {
    track(EVENTS.SYNC_FAILURE, { provider: 'nightscout' });
    // Never log the Nightscout URL or API secret — user id + status only
    const status = err.response?.status;
    console.error(`[NightscoutSync] Sync failed for user ${user._id}:`,
      status ? `HTTP ${status}` : err.message);
  }
}

// ── Main cron job — every 3 minutes ───────────────────────────────
function startNightscoutSyncJob() {
  cron.schedule('*/3 * * * *', async () => {
    console.log('[NightscoutSync] Running scheduled sync...');
    try {
      // Find all users with a Nightscout connection active
      const users = await User.find({
        'nightscout.connected': true,
        'nightscout.url': { $ne: null },
      });
      if (users.length === 0) {
        console.log('[NightscoutSync] No connected users, skipping.');
        return;
      }
      console.log(`[NightscoutSync] Syncing ${users.length} user(s)...`);
      await Promise.allSettled(users.map(syncUser));
      console.log('[NightscoutSync] Scheduled sync complete.');
    } catch (err) {
      console.error('[NightscoutSync] Cron job error:', err.message);
    }
  });

  console.log('⏱  Nightscout auto-sync cron job started (every 3 minutes)');
}

module.exports = { startNightscoutSyncJob };