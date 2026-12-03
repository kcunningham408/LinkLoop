const express = require('express');
const auth = require('../middleware/auth');
const MoodEntry = require('../models/MoodEntry');
const CareCircle = require('../models/CareCircle');
const User = require('../models/User');
const { resolveViewingContext } = require('../middleware/viewingContext');

const router = express.Router();

// ============================================================
// MOOD / QUICK NOTES — Personal wellness journal entries
// Non-medical. Just how you're feeling + optional notes.
//
// Circle-aware (2026-11-06), mirroring routes/notes.js: entries are
// stored against the warrior (data owner). A care circle member who
// is viewing a warrior logs moods onto that warrior's timeline, with
// their own id/name kept as the author for display. Before this,
// mood keyed strictly to the caller, so member entries were orphaned
// on the member's own account and invisible to the warrior.
// ============================================================

// Resolve the data owner for this request. When the caller is viewing
// another warrior, writes additionally require an ACTIVE circle
// membership (paused members are read-only, same rule as notes).
async function resolveMoodContext(req, { forWrite = false } = {}) {
  const viewAs = req.body?.viewAs || req.query?.viewAs || null;
  const ctx = await resolveViewingContext(req.user.userId, viewAs);

  if (ctx.isViewingOther && forWrite) {
    const membership = await CareCircle.findOne({
      ownerId: ctx.targetUserId,
      memberId: req.user.userId,
      status: 'active'
    });
    if (!membership) {
      const err = new Error('Not an active circle member');
      err.status = 403;
      throw err;
    }
  }

  return ctx;
}

// @route   POST /api/mood
// @desc    Log a mood entry (for yourself, or for the warrior you follow)
// @access  Private
router.post('/', auth, async (req, res) => {
  try {
    const { emoji, label, note } = req.body;

    if (!emoji || !label) {
      return res.status(400).json({ message: 'Emoji and label are required' });
    }

    const ctx = await resolveMoodContext(req, { forWrite: true });
    const ownerId = ctx.targetUserId;

    const entry = new MoodEntry({
      userId: ownerId,
      emoji,
      label,
      note: note?.trim() || undefined,
    });

    // Record authorship when someone other than the warrior is logging
    if (ctx.isViewingOther) {
      const author = await User.findById(req.user.userId).select('name profileEmoji');
      entry.authorId = req.user.userId;
      entry.authorName = author?.name || undefined;
      entry.authorEmoji = author?.profileEmoji || undefined;
    }

    await entry.save();
    res.status(201).json(entry);
  } catch (err) {
    if (err.status === 403) {
      return res.status(403).json({ message: err.message });
    }
    console.error('Log mood error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/mood
// @desc    Get mood entries with time filter (warrior's timeline)
// @access  Private
router.get('/', auth, async (req, res) => {
  try {
    const { hours = 168, limit = 50 } = req.query; // default: 7 days

    const ctx = await resolveMoodContext(req);

    const since = new Date();
    since.setHours(since.getHours() - parseInt(hours));

    const entries = await MoodEntry.find({
      userId: ctx.targetUserId,
      timestamp: { $gte: since }
    })
      .sort({ timestamp: -1 })
      .limit(parseInt(limit));

    res.json(entries);
  } catch (err) {
    console.error('Get mood entries error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/mood/stats
// @desc    Get mood frequency stats for the last N hours (warrior's timeline)
// @access  Private
router.get('/stats', auth, async (req, res) => {
  try {
    const { hours = 168 } = req.query;

    const ctx = await resolveMoodContext(req);

    const since = new Date();
    since.setHours(since.getHours() - parseInt(hours));

    const entries = await MoodEntry.find({
      userId: ctx.targetUserId,
      timestamp: { $gte: since }
    }).sort({ timestamp: -1 });

    // Frequency counts
    const frequency = {};
    entries.forEach(e => {
      const key = e.label;
      if (!frequency[key]) {
        frequency[key] = { label: key, emoji: e.emoji, count: 0 };
      }
      frequency[key].count++;
    });

    // Most common mood
    const sorted = Object.values(frequency).sort((a, b) => b.count - a.count);
    const topMood = sorted[0] || null;

    // Streak: consecutive same mood
    let currentStreak = 1;
    if (entries.length >= 2) {
      for (let i = 1; i < entries.length; i++) {
        if (entries[i].label === entries[0].label) currentStreak++;
        else break;
      }
    }

    // Recent notes (last 10 entries with notes)
    const recentNotes = entries
      .filter(e => e.note)
      .slice(0, 10)
      .map(e => ({
        note: e.note,
        emoji: e.emoji,
        label: e.label,
        timestamp: e.timestamp
      }));

    res.json({
      totalEntries: entries.length,
      frequency: sorted,
      topMood,
      currentStreak: entries.length > 0 ? { label: entries[0].label, emoji: entries[0].emoji, count: currentStreak } : null,
      recentNotes,
    });
  } catch (err) {
    console.error('Mood stats error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/mood/:id
// @desc    Update a mood entry (author or the warrior it belongs to)
// @access  Private
router.put('/:id', auth, async (req, res) => {
  try {
    const { emoji, label, note } = req.body;

    const existing = await MoodEntry.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Entry not found' });
    }

    const isOwner = existing.userId.toString() === req.user.userId;
    const isAuthor = existing.authorId?.toString() === req.user.userId;
    if (!isOwner && !isAuthor) {
      return res.status(403).json({ message: 'Not authorized to update this entry' });
    }

    const update = {};
    if (emoji) update.emoji = emoji;
    if (label) update.label = label;
    if (note !== undefined) update.note = note?.trim() || undefined;

    const entry = await MoodEntry.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true }
    );

    res.json(entry);
  } catch (err) {
    console.error('Update mood error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   DELETE /api/mood/:id
// @desc    Delete a mood entry (author or the warrior it belongs to)
// @access  Private
router.delete('/:id', auth, async (req, res) => {
  try {
    const existing = await MoodEntry.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Entry not found' });
    }

    const isOwner = existing.userId.toString() === req.user.userId;
    const isAuthor = existing.authorId?.toString() === req.user.userId;
    if (!isOwner && !isAuthor) {
      return res.status(403).json({ message: 'Not authorized to delete this entry' });
    }

    await MoodEntry.findByIdAndDelete(req.params.id);

    res.json({ message: 'Entry deleted' });
  } catch (err) {
    console.error('Delete mood error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
