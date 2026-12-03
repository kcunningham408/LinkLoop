const mongoose = require('mongoose');

/**
 * PumpStatus — the latest pump status snapshot a warrior's app has shared
 * with their Care Circle (2026-11-28, Kc: every circle member should see
 * the pump, not just the warrior's own page).
 *
 * One document per warrior, upserted on every publish. Only display status
 * lives here: battery, basal rate, insulin on board, Control-IQ state and
 * the pump's last upload time. No credentials, no session tokens, nothing
 * that can control the pump. Publishing is read-only status sharing, the
 * same trust boundary as glucose readings.
 *
 * reservoirUnits is legacy: no Tandem pump-log event carries reservoir
 * remaining, the app stopped publishing it on 2026-11-29, and the field
 * stays only so old documents keep their shape. basalRate is what the
 * UI shows in its place.
 */
const pumpStatusSchema = new mongoose.Schema(
  {
    warriorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    pumpModel: { type: String, maxlength: 80, default: null },
    source: { type: String, maxlength: 40, default: null },
    batteryPercent: { type: Number, min: 0, max: 100, default: null },
    reservoirUnits: { type: Number, min: 0, default: null },
    basalRate: { type: Number, min: 0, default: null },
    basalRateAt: { type: Date, default: null },
    iobUnits: { type: Number, min: 0, default: null },
    iobAt: { type: Date, default: null },
    controlIQEnabled: { type: Boolean, default: null },
    controlIQAt: { type: Date, default: null },
    lastUploadAt: { type: Date, default: null },
    notifiedBolusKeys: { type: [String], default: [], select: false },
    publishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PumpStatus', pumpStatusSchema);
