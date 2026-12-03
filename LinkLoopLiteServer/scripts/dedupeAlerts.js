'use strict';
/**
 * dedupeAlerts.js — one-time migration for audit P1-5.
 *
 * Finds groups of alerts that share the new uniqueness key
 * (userId + type + readingTimestamp, readingTimestamp must be a date)
 * among alerts that are still 'active' or 'acknowledged', and merges
 * each group into its EARLIEST alert:
 *   - notifiedMembers and acknowledgments are unioned into the keeper
 *     (deduplicated by member/user id)
 *   - the duplicate alerts are deleted
 *
 * Usage:
 *   node scripts/dedupeAlerts.js           # DRY RUN (default): prints only
 *   node scripts/dedupeAlerts.js --apply   # performs the merge + deletes
 *
 * Run the dry run first, review the output, then run with --apply.
 * Do this BEFORE relying on the (userId, type, readingTimestamp) unique
 * index in models/Alert.js: on a database that still contains duplicate
 * keys, MongoDB will refuse to build that index.
 *
 * Reads MONGODB_URI from the environment (via dotenv, like server.js).
 * Alerts without a date readingTimestamp (legacy rows) are not part of
 * the index and are left untouched; their count is reported.
 */

require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');

function memberKey(entry) {
  return entry && entry.userId ? String(entry.userId) : null;
}

function unionByKey(keeperList, extraList) {
  const seen = new Set((keeperList || []).map(memberKey).filter(Boolean));
  const merged = [...(keeperList || [])];
  for (const entry of extraList || []) {
    const key = memberKey(entry);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(entry);
  }
  return merged;
}

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set; aborting.');
    process.exitCode = 1;
    return;
  }
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const Alert = require('../models/Alert');

    const legacyCount = await Alert.countDocuments({
      status: { $in: ['active', 'acknowledged'] },
      readingTimestamp: { $not: { $type: 'date' } },
    });

    const groups = await Alert.aggregate([
      {
        $match: {
          status: { $in: ['active', 'acknowledged'] },
          readingTimestamp: { $type: 'date' },
        },
      },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: { userId: '$userId', type: '$type', readingTimestamp: '$readingTimestamp' },
          ids: { $push: '$_id' },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]);

    console.log(`[dedupeAlerts] Mode: ${APPLY ? 'APPLY' : 'DRY RUN (no writes)'}`);
    console.log(`[dedupeAlerts] Active/acknowledged alerts without a reading date (untouched): ${legacyCount}`);
    console.log(`[dedupeAlerts] Duplicate groups found: ${groups.length}`);

    let mergedAlerts = 0;
    for (const group of groups) {
      const docs = await Alert.find({ _id: { $in: group.ids } }).sort({ createdAt: 1 });
      if (docs.length < 2) continue;
      const [keeper, ...duplicates] = docs;
      console.log(
        `[dedupeAlerts] user=${group._id.userId} type=${group._id.type} ` +
        `reading=${new Date(group._id.readingTimestamp).toISOString()} ` +
        `keep=${keeper._id} merge=${duplicates.map((d) => d._id).join(',')}`
      );
      if (!APPLY) continue;

      for (const dup of duplicates) {
        keeper.notifiedMembers = unionByKey(keeper.notifiedMembers, dup.notifiedMembers);
        keeper.acknowledgments = unionByKey(keeper.acknowledgments, dup.acknowledgments);
      }
      await keeper.save();
      await Alert.deleteMany({ _id: { $in: duplicates.map((d) => d._id) } });
      mergedAlerts += duplicates.length;
    }

    console.log(APPLY
      ? `[dedupeAlerts] Done. Duplicate alerts merged and deleted: ${mergedAlerts}`
      : '[dedupeAlerts] Dry run complete. Re-run with --apply to merge.');
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[dedupeAlerts] Failed:', err.message);
  process.exitCode = 1;
});
