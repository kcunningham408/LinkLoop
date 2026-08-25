const mongoose = require('mongoose');

/**
 * TreatmentEvent — quick-logged life events that annotate the glucose graph
 * and ground AI analysis (meal response, alert triage context).
 * Wellness journal entries — NOT medical dosing records.
 */
const treatmentEventSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  type: {
    type: String,
    enum: ['carbs', 'insulin', 'exercise', 'note'],
    required: true
  },
  // carbs → grams, insulin → units, exercise → minutes, note → unused
  value: {
    type: Number,
    default: null,
    min: 0,
    max: 1000
  },
  note: {
    type: String,
    default: '',
    maxlength: 300
  },
  timestamp: {
    type: Date,
    default: Date.now
  }
}, { timestamps: true });

treatmentEventSchema.index({ userId: 1, timestamp: -1 });

module.exports = mongoose.model('TreatmentEvent', treatmentEventSchema);
