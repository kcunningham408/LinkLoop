const mongoose = require('mongoose');

const moodEntrySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  emoji: {
    type: String,
    required: true,
    default: '😊'
  },
  label: {
    type: String,
    required: true,
    enum: ['great', 'good', 'okay', 'tired', 'stressed', 'sick', 'low_energy', 'anxious'],
    default: 'good'
  },
  note: {
    type: String,
    trim: true,
    maxlength: 500
  },
  // Circle authorship (2026-11-06): when a care circle member logs a mood
  // for the warrior they follow, userId stays the warrior (data owner, same
  // convention as CircleNote.ownerId) and the author is recorded here so
  // the entry can be attributed in the timeline. Absent on legacy entries
  // and on entries the warrior logs for themselves.
  authorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  authorName: {
    type: String,
    trim: true
  },
  authorEmoji: {
    type: String,
    trim: true
  },
  timestamp: {
    type: Date,
    default: Date.now
  }
});

moodEntrySchema.index({ userId: 1, timestamp: -1 });

module.exports = mongoose.model('MoodEntry', moodEntrySchema);
