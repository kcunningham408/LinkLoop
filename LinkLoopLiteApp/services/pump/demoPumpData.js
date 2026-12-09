/**
 * demoPumpData.js — Sample pump data for DEMO MODE ONLY.
 *
 * Served by pumpService only when the app is in demo mode
 * (services/api.js isDemoMode()). The Pump screen labels it on screen
 * as "Sample pump data". Nothing here is a real reading and none of it
 * is ever shown outside demo mode.
 *
 * Timestamps are generated relative to now so the demo always shows a
 * recent upload, a fresh IOB, and a few days of history. Totals are
 * computed with the same aggregateDailyTotals the real parser uses.
 */
import { aggregateDailyTotals } from './tandemEvents';

function iso(ms) {
  return new Date(ms).toISOString();
}

export function buildDemoPumpSnapshot(pumpModel = 'Tandem Mobi') {
  const now = Date.now();
  const lastUploadMs = now - 12 * 60 * 1000; // 12 minutes ago

  // Basal segments: 4 rate changes per day for the last 4 days,
  // ending at the last upload.
  const basalSegments = [];
  const rates = [0.55, 0.7, 0.6, 0.8];
  for (let day = 3; day >= 0; day -= 1) {
    for (let seg = 0; seg < 4; seg += 1) {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - day);
      const startMs = start.getTime() + seg * 6 * 3600000;
      const endMs = Math.min(startMs + 6 * 3600000, lastUploadMs);
      if (startMs >= lastUploadMs) continue;
      basalSegments.push({
        start: iso(startMs),
        end: iso(endMs),
        rate: rates[(seg + day) % rates.length],
      });
    }
  }

  // Bolus events: meals plus a correction, most recent first in the UI.
  const bolusEvents = [];
  const bolusPlan = [
    { hoursAgo: 1.2, units: 3.4, type: 'Food' },
    { hoursAgo: 4.6, units: 1.1, type: 'Correction' },
    { hoursAgo: 7.3, units: 4.2, type: 'Food' },
    { hoursAgo: 13.5, units: 2.8, type: 'Food' },
    { hoursAgo: 26.0, units: 3.9, type: 'Food' },
    { hoursAgo: 31.4, units: 1.4, type: 'Correction' },
    { hoursAgo: 50.2, units: 4.5, type: 'Food' },
    { hoursAgo: 74.8, units: 3.1, type: 'Food' },
  ];
  for (const b of bolusPlan) {
    bolusEvents.push({
      timestamp: iso(now - b.hoursAgo * 3600000),
      units: b.units,
      type: b.type,
    });
  }
  bolusEvents.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  const lastSeg = basalSegments[basalSegments.length - 1];
  return {
    source: 'demo',
    pumpModel,
    lastUploadAt: iso(lastUploadMs),
    batteryPercent: 76,
    reservoirUnits: null,
    basalRate: lastSeg
      ? { unitsPerHour: lastSeg.rate, timestamp: lastSeg.start }
      : null,
    iob: { units: 1.8, timestamp: iso(lastUploadMs) },
    controlIQ: { enabled: true, mode: 'Normal', timestamp: iso(lastUploadMs) },
    basalSegments,
    bolusEvents,
    dailyTotals: aggregateDailyTotals(basalSegments, bolusEvents),
    fetchedAt: iso(now),
  };
}

export default { buildDemoPumpSnapshot };
