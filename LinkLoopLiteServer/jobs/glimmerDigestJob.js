/**
 * glimmerDigestJob.js — Glimmer overnight digest scheduler (phase 1).
 *
 * Hourly cron. On each tick, for every warrior whose account holder
 * has enabled Glimmer, check whether it is currently that warrior's
 * configured local digest hour; if so, and no digest exists yet for
 * today's local date, generate the overnight digest (the service is
 * idempotent, so a double tick or a race is harmless).
 */

const cron = require('node-cron');
const User = require('../models/User');
const Digest = require('../models/Digest');
const GlimmerSetting = require('../models/GlimmerSetting');
const {
  generateAndStoreDigest,
  localDateString,
  localHour,
} = require('../services/glimmerDigest');

async function runGlimmerDigestTick(now = new Date()) {
  try {
    const settings = await GlimmerSetting.find({ enabledByOwner: true }).lean();
    if (settings.length === 0) return;

    const results = await Promise.allSettled(settings.map(async (setting) => {
      const warrior = await User.findById(setting.warriorId).select('_id name settings timezone');
      if (!warrior) return;

      const tz = warrior.timezone || 'America/New_York';
      const digestHour = Number.isInteger(setting.digestHourLocal) ? setting.digestHourLocal : 7;
      if (localHour(now, tz) !== digestHour) return;

      const localDate = localDateString(now, tz);
      const existing = await Digest.findOne({ warriorId: warrior._id, localDate }).select('_id');
      if (existing) return;

      const result = await generateAndStoreDigest(warrior, now);
      if (result && result.created) {
        console.log('[Glimmer] Overnight digest generated', { warriorId: warrior._id.toString(), localDate });
      }
    }));

    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length > 0) {
      console.error(`[Glimmer] Digest tick: ${failed.length}/${results.length} warrior(s) failed`);
    }
  } catch (err) {
    console.error('[Glimmer] Digest tick error:', err.message);
  }
}

function startGlimmerDigestJob() {
  cron.schedule('0 * * * *', () => { runGlimmerDigestTick(); });
  console.log('⏱  Glimmer digest cron started (hourly, per-warrior local digest hour)');
}

module.exports = { startGlimmerDigestJob, runGlimmerDigestTick };
