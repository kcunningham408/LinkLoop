const express = require('express');
const auth = require('../middleware/auth');
const TreatmentEvent = require('../models/TreatmentEvent');
const CareCircle = require('../models/CareCircle');

const router = express.Router();

const TYPE_META = {
  carbs: { emoji: '🍞', unit: 'g' },
  insulin: { emoji: '💉', unit: 'u' },
  exercise: { emoji: '🏃', unit: 'min' },
  note: { emoji: '📝', unit: '' },
};

// @route   POST /api/events
// @desc    Quick-log a treatment event (carbs, insulin, exercise, note)
// @access  Private
router.post('/', auth, async (req, res) => {
  try {
    const { type, value, note, timestamp } = req.body;
    if (!TYPE_META[type]) {
      return res.status(400).json({ message: 'Invalid event type' });
    }
    if (type !== 'note' && (value == null || isNaN(value) || value <= 0)) {
      return res.status(400).json({ message: 'A positive value is required' });
    }

    const event = new TreatmentEvent({
      userId: req.user.userId,
      type,
      value: type === 'note' ? null : Number(value),
      note: (note || '').slice(0, 300),
      timestamp: timestamp ? new Date(timestamp) : new Date(),
    });
    await event.save();
    res.status(201).json(event);
  } catch (err) {
    console.error('Create event error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/events?hours=24  (or ?ownerId=... for circle members)
// @desc    Get recent treatment events
// @access  Private
router.get('/', auth, async (req, res) => {
  try {
    const { hours = 24, ownerId } = req.query;
    let targetId = req.user.userId;

    if (ownerId && ownerId !== req.user.userId) {
      const membership = await CareCircle.findOne({
        ownerId,
        memberId: req.user.userId,
        status: 'active',
      });
      if (!membership) {
        return res.status(403).json({ message: 'Not a member of this loop' });
      }
      targetId = ownerId;
    }

    const since = new Date();
    since.setHours(since.getHours() - Math.min(parseInt(hours) || 24, 24 * 14));

    const events = await TreatmentEvent.find({
      userId: targetId,
      timestamp: { $gte: since },
    }).sort({ timestamp: -1 }).limit(200);

    res.json(events);
  } catch (err) {
    console.error('Get events error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   DELETE /api/events/:id
// @desc    Delete own event
// @access  Private
router.delete('/:id', auth, async (req, res) => {
  try {
    const event = await TreatmentEvent.findOneAndDelete({
      _id: req.params.id,
      userId: req.user.userId,
    });
    if (!event) {
      return res.status(404).json({ message: 'Event not found' });
    }
    res.json({ message: 'Event deleted' });
  } catch (err) {
    console.error('Delete event error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
