/**
 * dailyJobs.js
 * Scheduled tasks that run once per day:
 *   1. Supply countdown — decrement daysLeft, push when low
 *   2. Daily glucose summary — recap to circle members
 *   3. Daily insights push — AI-powered insight to warriors at 7 PM EST
 */

const cron = require('node-cron');
const Groq = require('groq-sdk');
const { GROQ_MODEL, aiTokens } = require('../config/ai');
const {
  filterAIOutput,
  sanitizeUserTextForPrompt,
  wrapUserNoteForPrompt,
  checkAndConsumeAIBudget,
} = require('../services/aiSafetyFilter');
const User = require('../models/User');
const Supply = require('../models/Supply');
const GlucoseReading = require('../models/GlucoseReading');
const CareCircle = require('../models/CareCircle');
const MoodEntry = require('../models/MoodEntry');
const { sendPushToUsers } = require('./pushNotifications');

// ── Supply countdown — runs daily at 8 AM UTC ─────────────────────
async function checkSupplyLevels() {
  console.log('[DailyJobs] Checking supply levels...');
  try {
    // Find all supplies with daysLeft > 0
    const supplies = await Supply.find({ daysLeft: { $gt: 0 } });

    for (const supply of supplies) {
      supply.daysLeft = Math.max(0, supply.daysLeft - 1);
      await supply.save();

      // Notify at 7 days, 3 days, 1 day, and 0 days
      if ([7, 3, 1, 0].includes(supply.daysLeft)) {
        const label = supply.daysLeft === 0
          ? `${supply.emoji || '📦'} ${supply.name} has run out!`
          : `${supply.emoji || '📦'} ${supply.name} — ${supply.daysLeft} day${supply.daysLeft !== 1 ? 's' : ''} left`;

        sendPushToUsers(
          [supply.userId.toString()],
          '📦 Supply Reminder',
          label,
          { type: 'supply_low', supplyId: supply._id.toString() }
        ).catch(err => console.error('[DailyJobs] Supply push error:', err.message));
      }
    }

    console.log(`[DailyJobs] Updated ${supplies.length} supply items.`);
  } catch (err) {
    console.error('[DailyJobs] Supply check error:', err.message);
  }
}

// ── Daily glucose summary — runs daily at 8 PM UTC ────────────────
async function sendDailySummaries() {
  console.log('[DailyJobs] Sending daily summaries...');
  try {
    // Find all warriors who have at least one active circle member
    const activeCircles = await CareCircle.find({ status: 'active' }).select('ownerId memberId');
    const warriorIds = [...new Set(activeCircles.map(c => c.ownerId.toString()))];

    for (const warriorId of warriorIds) {
      const warrior = await User.findById(warriorId).select('name settings');
      if (!warrior) continue;

      // Get today's readings (last 24h)
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const readings = await GlucoseReading.find({
        userId: warriorId,
        timestamp: { $gte: since },
      });

      if (readings.length === 0) continue; // nothing to report

      const values = readings.map(r => r.value);
      const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
      const low = warrior.settings?.lowThreshold || 70;
      const high = warrior.settings?.highThreshold || 180;
      const inRange = values.filter(v => v >= low && v <= high).length;
      const tir = Math.round((inRange / values.length) * 100);
      const lowCount = values.filter(v => v < low).length;
      const highCount = values.filter(v => v > high).length;

      const summary = `📊 ${warrior.name}'s Daily Recap: ${tir}% in range, avg ${avg} mg/dL` +
        (lowCount > 0 ? `, ${lowCount} low${lowCount > 1 ? 's' : ''}` : '') +
        (highCount > 0 ? `, ${highCount} high${highCount > 1 ? 's' : ''}` : '') +
        ` (${readings.length} readings)`;

      // Get active circle members for this warrior
      const members = activeCircles
        .filter(c => c.ownerId.toString() === warriorId && c.memberId)
        .map(c => c.memberId.toString());

      // Also send to the warrior themselves
      const notifyIds = [...new Set([warriorId, ...members])];

      sendPushToUsers(
        notifyIds,
        `📊 Daily Recap — ${warrior.name}`,
        summary,
        { type: 'daily_summary' }
      ).catch(err => console.error(`[DailyJobs] Summary push error for ${warriorId}:`, err.message));
    }

    console.log(`[DailyJobs] Sent summaries for ${warriorIds.length} warrior(s).`);
  } catch (err) {
    console.error('[DailyJobs] Daily summary error:', err.message);
  }
}

// ── Local-hour helper ────────────────────────────────────────
function localHourFor(timezone, date = new Date()) {
  try {
    return parseInt(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: timezone || 'America/New_York' }).format(date)
    );
  } catch {
    return null; // invalid timezone
  }
}

function localWeekdayFor(timezone, date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: timezone || 'America/New_York' }).format(date);
  } catch {
    return null;
  }
}

// ── Overnight report — delivered at 7 AM local per user ─────────────────
// Summarizes the 11 PM – 7 AM window: time in range, lowest point, alerts.
// Sent to the warrior and their active circle members.
async function sendOvernightReports() {
  const nowUTC = new Date();
  try {
    const Alert = require('../models/Alert');
    const warriors = await User.find({
      role: { $in: ['warrior', 'hybrid'] },
      pushToken: { $ne: null },
      'pushPreferences.overnightReports': { $ne: false },
    }).select('_id name settings timezone');

    const eligible = warriors.filter(w => localHourFor(w.timezone, nowUTC) === 7);
    if (eligible.length === 0) return;

    for (const warrior of eligible) {
      // 11 PM – 7 AM local ≈ the last 8 hours at 7 AM local
      const since = new Date(Date.now() - 8 * 60 * 60 * 1000);
      const readings = await GlucoseReading.find({
        userId: warrior._id,
        timestamp: { $gte: since },
      }).sort({ timestamp: 1 }).lean();

      if (readings.length < 4) continue; // not enough overnight data to report

      const values = readings.map(r => r.value);
      const low  = warrior.settings?.lowThreshold  || 70;
      const high = warrior.settings?.highThreshold || 180;
      const inRange = values.filter(v => v >= low && v <= high).length;
      const tir = Math.round((inRange / values.length) * 100);
      const minValue = Math.min(...values);
      const minReading = readings.find(r => r.value === minValue);
      const minTime = minReading
        ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: warrior.timezone || 'America/New_York' }).format(new Date(minReading.timestamp))
        : '';

      const nightAlerts = await Alert.find({
        userId: warrior._id,
        createdAt: { $gte: since },
      }).select('status acknowledgments').lean();

      let body = `Overnight: ${tir}% in range. Lowest ${minValue} mg/dL${minTime ? ` at ${minTime}` : ''}.`;
      if (nightAlerts.length > 0) {
        const handled = nightAlerts.filter(a =>
          a.status === 'resolved' || (a.acknowledgments && a.acknowledgments.length > 0)).length;
        body += ` ${nightAlerts.length} alert${nightAlerts.length > 1 ? 's' : ''} during the night`;
        body += handled === nightAlerts.length ? ' — all handled.' : handled > 0 ? ` (${handled} handled).` : '.';
      } else {
        body += ' No alerts — a quiet night.';
      }

      const circles = await CareCircle.find({
        ownerId: warrior._id,
        status: 'active',
        memberId: { $ne: null },
      }).select('memberId');
      const notifyIds = [...new Set([warrior._id.toString(), ...circles.map(c => c.memberId.toString())])];

      sendPushToUsers(notifyIds, `Overnight report — ${warrior.name}`, body, {
        type: 'overnight_report',
      }).catch(err => console.error('[Overnight] Push error:', err.message));
    }

    console.log(`[Overnight] Sent reports for ${eligible.length} warrior(s)`);
  } catch (err) {
    console.error('[Overnight] Report error:', err.message);
  }
}

// ── Weekly pattern flag — computed Monday 9 AM local per user ─────────────
// Deterministic aggregation over 21 days of lows: if they cluster in one
// weekday/time-of-day bucket, store a single quiet insight on the profile.
const DAY_BLOCKS = [
  { label: 'overnight',  hours: [23, 0, 1, 2, 3, 4, 5] },
  { label: 'mornings',   hours: [6, 7, 8, 9, 10, 11] },
  { label: 'afternoons', hours: [12, 13, 14, 15, 16, 17] },
  { label: 'evenings',   hours: [18, 19, 20, 21, 22] },
];

async function computeWeeklyPatternFlags() {
  const nowUTC = new Date();
  try {
    const warriors = await User.find({
      role: { $in: ['warrior', 'hybrid'] },
    }).select('_id settings timezone');

    const eligible = warriors.filter(w =>
      localWeekdayFor(w.timezone, nowUTC) === 'Monday' && localHourFor(w.timezone, nowUTC) === 9
    );
    if (eligible.length === 0) return;

    for (const warrior of eligible) {
      const since = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000);
      const low = warrior.settings?.lowThreshold || 70;
      const lows = await GlucoseReading.find({
        userId: warrior._id,
        timestamp: { $gte: since },
        value: { $lt: low },
      }).select('timestamp').lean();

      let flagText = null;
      if (lows.length >= 4) {
        // Bucket lows by (weekday, time-of-day block) in the user's timezone
        const tz = warrior.timezone || 'America/New_York';
        const buckets = new Map();
        for (const r of lows) {
          const d = new Date(r.timestamp);
          const weekday = localWeekdayFor(tz, d);
          const hour = localHourFor(tz, d);
          const block = DAY_BLOCKS.find(b => b.hours.includes(hour));
          if (!weekday || !block) continue;
          const key = `${weekday}|${block.label}`;
          buckets.set(key, (buckets.get(key) || 0) + 1);
        }

        let topKey = null, topCount = 0;
        for (const [key, count] of buckets) {
          if (count > topCount) { topKey = key; topCount = count; }
        }

        // Only flag a genuine cluster: ≥3 events and ≥40% of all lows
        if (topKey && topCount >= 3 && topCount / lows.length >= 0.4) {
          const [weekday, blockLabel] = topKey.split('|');
          flagText = `${topCount} of your ${lows.length} lows in the past 3 weeks happened on ${weekday} ${blockLabel}.`;
        }
      }

      await User.findByIdAndUpdate(warrior._id, {
        patternFlag: { text: flagText, computedAt: new Date() },
      });
    }

    console.log(`[Patterns] Computed flags for ${eligible.length} warrior(s)`);
  } catch (err) {
    console.error('[Patterns] Error:', err.message);
  }
}

// ── Anomaly detection — delivered at 8 PM local per warrior ──────────
// Compares today's avg + TIR against the warrior's own trailing 30-day
// baseline. If today deviates ≥ 2 standard deviations, flag "unusual day"
// to the warrior (observation only — no advice).
async function checkAnomalousDays() {
  const nowUTC = new Date();
  try {
    const warriors = await User.find({
      role: { $in: ['warrior', 'hybrid'] },
      pushToken: { $ne: null },
      'pushPreferences.dailyInsights': { $ne: false },
    }).select('_id name settings timezone');

    const eligible = warriors.filter(w => localHourFor(w.timezone, nowUTC) === 20);
    if (eligible.length === 0) return;

    for (const warrior of eligible) {
      const dayMs = 24 * 60 * 60 * 1000;
      const readings = await GlucoseReading.find({
        userId: warrior._id,
        timestamp: { $gte: new Date(Date.now() - 30 * dayMs) },
      }).select('value timestamp').lean();
      if (readings.length < 200) continue; // need a real baseline

      const low = warrior.settings?.lowThreshold || 70;
      const high = warrior.settings?.highThreshold || 180;

      // Bucket by trailing 24h windows: index 0 = today
      const days = new Map();
      for (const r of readings) {
        const idx = Math.floor((Date.now() - new Date(r.timestamp).getTime()) / dayMs);
        if (!days.has(idx)) days.set(idx, []);
        days.get(idx).push(r.value);
      }
      const today = days.get(0);
      if (!today || today.length < 12) continue;

      const baselineDays = [...days.entries()]
        .filter(([idx, vals]) => idx > 0 && vals.length >= 12)
        .map(([, vals]) => ({
          avg: vals.reduce((a, b) => a + b, 0) / vals.length,
          tir: vals.filter(v => v >= low && v <= high).length / vals.length * 100,
        }));
      if (baselineDays.length < 10) continue;

      const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
      const std = (arr, m) => Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);

      const avgMean = mean(baselineDays.map(d => d.avg));
      const avgStd = Math.max(std(baselineDays.map(d => d.avg), avgMean), 5);
      const tirMean = mean(baselineDays.map(d => d.tir));
      const tirStd = Math.max(std(baselineDays.map(d => d.tir), tirMean), 3);

      const todayAvg = mean(today);
      const todayTir = today.filter(v => v >= low && v <= high).length / today.length * 100;
      const avgZ = (todayAvg - avgMean) / avgStd;
      const tirZ = (todayTir - tirMean) / tirStd;

      let body = null;
      if (tirZ >= 2) {
        body = `Today's ${Math.round(todayTir)}% in range is one of your best in a month — ${Math.round(todayTir - tirMean)}% above your usual. Great day! 🎉`;
      } else if (Math.abs(avgZ) >= 2 || tirZ <= -2) {
        const direction = avgZ > 0 ? 'higher' : 'lower';
        body = `Today ran unusually ${direction} than your 30-day baseline (avg ${Math.round(todayAvg)} vs usual ${Math.round(avgMean)} mg/dL). Might be worth a journal note about what was different.`;
      }
      if (!body) continue;

      sendPushToUsers([warrior._id.toString()], `📈 Unusual day spotted`, body, {
        type: 'anomaly',
      }).catch(err => console.error('[Anomaly] Push error:', err.message));
    }
  } catch (err) {
    console.error('[Anomaly] Error:', err.message);
  }
}

// ── Start cron jobs ────────────────────────────────────────────
function startDailyJobs() {
  // Supply countdown — 8 AM UTC (3 AM EST / 12 AM PST)
  cron.schedule('0 8 * * *', checkSupplyLevels);
  console.log('⏱  Supply countdown cron started (daily 8 AM UTC)');

  // Daily summary — 1 AM UTC (8 PM EST / 5 PM PST)
  cron.schedule('0 1 * * *', sendDailySummaries);
  console.log('⏱  Daily summary cron started (daily 1 AM UTC / 8 PM EST)');

  // Hourly local-time jobs: 7 PM insights, 7 AM overnight reports,
  // Monday 9 AM pattern flags, 8 PM anomaly check — each at THEIR local time
  cron.schedule('0 * * * *', () => {
    sendDailyInsightsPush();
    sendOvernightReports();
    computeWeeklyPatternFlags();
    checkAnomalousDays();
  });
  console.log('⏱  Hourly local-time jobs started (insights 7 PM, overnight 7 AM, patterns Mon 9 AM, anomaly 8 PM)');
}

// ── Daily insights push — AI-powered evening insight for warriors ──
// Runs every hour. For each warrior, checks if their timezone's local hour is 19 (7 PM).
// This way every warrior gets the notification at 7 PM *their* time, not one fixed UTC offset.
async function sendDailyInsightsPush() {
  const nowUTC = new Date();
  console.log(`[DailyInsights] Hourly check at ${nowUTC.toISOString()}`);

  try {
    // Get Groq client
    if (!process.env.GROQ_API_KEY || process.env.GROQ_API_KEY === 'PASTE_YOUR_KEY_HERE') {
      return; // silently skip if not configured
    }
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

    // A7: global daily AI budget gate for the whole run. Per-warrior caps
    // are checked inside the loop before each Groq call.
    if (!checkAndConsumeAIBudget(null).allowed) {
      console.log('[DailyInsights] Global daily AI budget reached, skipping this run.');
      return;
    }

    // Find all warriors with a push token and daily insights enabled
    const warriors = await User.find({
      role: 'warrior',
      pushToken: { $ne: null, $exists: true },
      'pushPreferences.dailyInsights': { $ne: false },
    }).select('_id name settings pushToken timezone');

    if (warriors.length === 0) return;

    // Filter to warriors whose local time is currently 7 PM (hour 19)
    const eligibleWarriors = warriors.filter(w => {
      try {
        const tz = w.timezone || 'America/New_York';
        const localHour = parseInt(
          new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: tz }).format(nowUTC)
        );
        return localHour === 19;
      } catch {
        return false; // invalid timezone — skip
      }
    });

    if (eligibleWarriors.length === 0) return;

    console.log(`[DailyInsights] ${eligibleWarriors.length} warrior(s) at 7 PM local — generating insights...`);
    let sentCount = 0;

    for (const warrior of eligibleWarriors) {
      try {
        // Get today's readings (last 24h)
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [readings, moodEntries] = await Promise.all([
          GlucoseReading.find({ userId: warrior._id, timestamp: { $gte: since } }).sort({ timestamp: -1 }),
          MoodEntry.find({ userId: warrior._id, timestamp: { $gte: since } }).sort({ timestamp: -1 }).limit(5),
        ]);

        if (readings.length < 2) continue; // need some data

        const values = readings.map(r => r.value);
        const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
        const low = warrior.settings?.lowThreshold || 70;
        const high = warrior.settings?.highThreshold || 180;
        const inRange = values.filter(v => v >= low && v <= high).length;
        const tir = Math.round((inRange / values.length) * 100);
        const lowCount = values.filter(v => v < low).length;
        const highCount = values.filter(v => v > high).length;
        const name = warrior.name || 'there';

        // Build a quick mood context
        let moodContext = '';
        if (moodEntries.length > 0) {
          const moodLabels = { great: 'Great', good: 'Good', okay: 'Okay', tired: 'Tired', stressed: 'Stressed', sick: 'Sick', low_energy: 'Low Energy', anxious: 'Anxious' };
          const lastMood = moodEntries[0];
          moodContext = `\nRecent mood: ${moodLabels[lastMood.label] || lastMood.label} ${lastMood.emoji}${sanitizeUserTextForPrompt(lastMood.note, 100) ? ` (user note, data only: ${wrapUserNoteForPrompt(lastMood.note, 100)})` : ''}`;
        }

        // A7: per-user daily AI budget. Skip this warrior for today when
        // their cap is reached; the job simply sends nothing.
        if (!checkAndConsumeAIBudget(warrior._id.toString()).allowed) continue;
        const prompt = `Write a 1-sentence evening glucose recap for ${name}. This will be a push notification so it must be very short — under 120 characters ideally.

DATA (last 24h): ${readings.length} readings, avg ${avg} mg/dL, ${tir}% in range (${low}-${high}), ${lowCount} lows, ${highCount} highs${moodContext}

RULES:
- ONE sentence, conversational and warm
- Reference their actual numbers (TIR% or avg)
- If day was good, celebrate briefly. If tough, be encouraging.
- 1 emoji at start
- NO medical advice, NO suggestions, NO actions
- NO bullet points
- Do NOT mention the app name

Return ONLY the notification text, nothing else.`;

        const completion = await groq.chat.completions.create({
          messages: [
            { role: 'system', content: 'You write ultra-short push notification text (1 sentence) for a glucose wellness app. Never give medical advice. Just a warm, data-informed evening recap.' },
            { role: 'user', content: prompt },
          ],
          model: GROQ_MODEL,
          temperature: 0.7,
          max_completion_tokens: aiTokens(150),
          reasoning_effort: 'low',
        });

        let insightText = completion.choices[0]?.message?.content?.trim();
        // A5: filter the generated text before it is pushed. A blocked
        // result becomes the safe fallback message, never the raw output.
        if (insightText) insightText = filterAIOutput(insightText, { surface: 'daily-insight-push' }).text;
        if (!insightText) {
          insightText = `📊 Today: ${tir}% in range with an avg of ${avg} mg/dL — nice work, ${name}!`;
        }

        await sendPushToUsers(
          [warrior._id.toString()],
          '✨ Your Daily Insight',
          insightText,
          { type: 'daily_insight' }
        );
        sentCount++;

        // Small delay between API calls to avoid rate limiting
        await new Promise(r => setTimeout(r, 500));
      } catch (userErr) {
        console.error(`[DailyInsights] Push error for ${warrior._id}:`, userErr.message);
      }
    }

    console.log(`[DailyInsights] Sent insights to ${sentCount}/${eligibleWarriors.length} warrior(s).`);
  } catch (err) {
    console.error('[DailyInsights] Job error:', err.message);
  }
}

module.exports = { startDailyJobs };
