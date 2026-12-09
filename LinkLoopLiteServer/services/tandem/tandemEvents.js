/**
 * SERVER COPY of LinkLoopLiteApp/services/pump/tandemEvents.js (source of
 * truth). tests/tandemParserParity.test.js fails if the two drift. Pure
 * module: no requires.
 */
/**
 * tandemEvents.js — Pure parsing of the Tandem Source pump-log stream.
 *
 * Input: the events array from GET /api/reports/bff/pump-logs/{id} on
 * source.tandemdiabetes.com. Each event is a pre-decoded JSON object:
 *   { deviceAssignmentId, eventCode, sequenceGroup, sequenceNumber,
 *     pumpDateTime: "2026-04-30T00:00:06"      (pump wall clock, no zone)
 *     estimatedDateTime: "2026-04-30T00:00:06Z" (UTC estimate; preferred)
 *     eventProperties: { ...camelCase fields per event type... } }
 *
 * Event codes LinkLoop reads (LID = pump log event id):
 *   279 LID_BASAL_DELIVERY   every ~5 min: commandedRate is the rate the
 *                            pump is delivering, in milliunits/hour.
 *   20  LID_BOLUS_COMPLETED  insulinDelivered (units), iob (units).
 *   21  LID_BOLEX_COMPLETED  extended bolus completion, same fields.
 *   81  LID_DAILY_BASAL      abc is battery percent, iob (units),
 *                            lastBasalRate (units/hour, NOT milliunits),
 *                            dailyTotalBasal (the pump's own basal total
 *                            for its day; not surfaced — the app totals
 *                            days from segments, and this event's day
 *                            boundary is the pump's local day, so mixing
 *                            the two would double-count).
 *   313 LID_AA_DAILY_STATUS  pumpControlState (3 = closed loop, i.e.
 *                            Control-IQ active), usermode (0 Normal,
 *                            1 Sleep, 2 Exercise).
 * Reservoir remaining is not carried by any pump-log event, so
 * reservoirUnits stays null and the UI no longer renders a reservoir
 * slot at all (a permanent dash read as broken); the pump's own app
 * remains the place to check the cartridge. The slot now shows the
 * current basal rate, which the stream does carry.
 *
 * Output shape (consumed by PumpScreen, PumpStatusCard, pumpCache):
 *   { lastUploadAt, batteryPercent, reservoirUnits,
 *     iob: {units, timestamp} | null,
 *     basalRate: {unitsPerHour, timestamp} | null,
 *     controlIQ: {enabled, mode, timestamp} | null,
 *     basalSegments: [{start, end, rate}],   rate in units/hour
 *     bolusEvents: [{timestamp, units, type}],
 *     dailyTotals: [{date, basalUnits, bolusUnits, totalUnits}] }
 *
 * This module must stay PURE (no imports) so it can be unit tested by
 * direct evaluation; tests/pumpEvents.test.js enforces that.
 */

function toMs(ts) {
  if (ts == null) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

function num(v) {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** eventProperties with lowercased keys (payload casing has varied). */
function propsOf(e) {
  const out = {};
  const props = e && typeof e === 'object' ? e.eventProperties : null;
  if (props && typeof props === 'object') {
    for (const k of Object.keys(props)) out[k.toLowerCase()] = props[k];
  }
  return out;
}

function eventMs(e) {
  // estimatedDateTime carries a zone; pumpDateTime is wall clock.
  return toMs(e.estimatedDateTime) ?? toMs(e.pumpDateTime);
}

const USER_MODES = { 0: 'Normal', 1: 'Sleep', 2: 'Exercise' };

function parseTandemEvents(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const seen = new Set();
  const basalRaw = [];
  const bolusEvents = [];
  let lastUploadMs = null;
  let battery = null; // { value, ms }
  let iob = null; // { units, ms }
  let basalRateEvent = null; // { rate, ms } from event 81's lastBasalRate
  let controlIQ = null; // { enabled, mode, ms }

  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    // The same event can appear in overlapping date windows; drop dupes.
    if (e.sequenceGroup != null && e.sequenceNumber != null) {
      const key = `${e.sequenceGroup}:${e.sequenceNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const ms = eventMs(e);
    if (ms == null) continue;
    if (lastUploadMs == null || ms > lastUploadMs) lastUploadMs = ms;
    const code = num(e.eventCode);
    const props = propsOf(e);

    if (code === 279) {
      const milli = num(props.commandedrate);
      if (milli != null && milli >= 0) basalRaw.push({ startMs: ms, rate: milli / 1000 });
    } else if (code === 20 || code === 21) {
      const delivered = num(props.insulindelivered);
      if (delivered != null && delivered > 0) {
        bolusEvents.push({
          timestamp: new Date(ms).toISOString(),
          units: delivered,
          type: code === 21 ? 'extended' : null,
          ...(e.sequenceGroup != null && e.sequenceNumber != null
            ? { eventId: `${e.sequenceGroup}:${e.sequenceNumber}` }
            : {}),
        });
      }
      const io = num(props.iob);
      if (io != null && (!iob || ms >= iob.ms)) iob = { units: io, ms };
    } else if (code === 81) {
      const b = num(props.abc);
      if (b != null && b >= 0 && b <= 100 && (!battery || ms >= battery.ms)) {
        battery = { value: Math.round(b), ms };
      }
      const io = num(props.iob);
      if (io != null && (!iob || ms >= iob.ms)) iob = { units: io, ms };
      const lbr = num(props.lastbasalrate);
      if (lbr != null && lbr >= 0 && (!basalRateEvent || ms >= basalRateEvent.ms)) {
        basalRateEvent = { rate: lbr, ms };
      }
    } else if (code === 313) {
      const state = num(props.pumpcontrolstate);
      if (state != null && (!controlIQ || ms >= controlIQ.ms)) {
        const modeRaw = num(props.usermode);
        controlIQ = {
          enabled: state === 3,
          mode: modeRaw != null ? USER_MODES[modeRaw] || null : null,
          ms,
        };
      }
    }
  }

  basalRaw.sort((a, b) => a.startMs - b.startMs);
  bolusEvents.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  // Current basal rate: the most recent basal delivery segment is the
  // freshest statement of what the pump is delivering (segments land
  // every few minutes; event 81's lastBasalRate is only daily, so it
  // is the fallback when a window has no segments at all).
  let basalRate = null;
  if (basalRaw.length > 0) {
    const last = basalRaw[basalRaw.length - 1];
    basalRate = { unitsPerHour: last.rate, timestamp: new Date(last.startMs).toISOString() };
  } else if (basalRateEvent) {
    basalRate = {
      unitsPerHour: basalRateEvent.rate,
      timestamp: new Date(basalRateEvent.ms).toISOString(),
    };
  }

  const endMs = typeof opts.windowEndMs === 'number' ? opts.windowEndMs : lastUploadMs;
  const basalSegments = basalRaw.map((seg, i) => {
    const next = basalRaw[i + 1];
    const segEnd = next ? next.startMs : endMs;
    return {
      start: new Date(seg.startMs).toISOString(),
      end: segEnd != null && segEnd > seg.startMs ? new Date(segEnd).toISOString() : new Date(seg.startMs).toISOString(),
      rate: seg.rate,
    };
  });

  return {
    lastUploadAt: lastUploadMs != null ? new Date(lastUploadMs).toISOString() : null,
    batteryPercent: battery ? battery.value : null,
    reservoirUnits: null,
    basalRate,
    iob: iob ? { units: iob.units, timestamp: new Date(iob.ms).toISOString() } : null,
    controlIQ: controlIQ
      ? { enabled: controlIQ.enabled, mode: controlIQ.mode, timestamp: new Date(controlIQ.ms).toISOString() }
      : null,
    basalSegments,
    bolusEvents,
    dailyTotals: aggregateDailyTotals(basalSegments, bolusEvents),
  };
}

function dayKey(ms) {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Per-day insulin totals from basal segments and bolus events.
 * Basal units are prorated across midnight boundaries by overlap.
 * @returns {Array<{date:string, basalUnits:number, bolusUnits:number, totalUnits:number}>}
 * sorted newest day first.
 */
function aggregateDailyTotals(basalSegments, bolusEvents) {
  const days = new Map();
  const bucket = (key) => {
    if (!days.has(key)) days.set(key, { date: key, basalUnits: 0, bolusUnits: 0 });
    return days.get(key);
  };

  for (const seg of Array.isArray(basalSegments) ? basalSegments : []) {
    let start = toMs(seg && seg.start);
    const end = toMs(seg && seg.end);
    const rate = num(seg && seg.rate);
    if (start == null || end == null || rate == null || end <= start) continue;
    while (start < end) {
      const d = new Date(start);
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const chunkEnd = Math.min(end, midnight);
      bucket(dayKey(start)).basalUnits += rate * ((chunkEnd - start) / 3600000);
      start = chunkEnd;
    }
  }

  for (const b of Array.isArray(bolusEvents) ? bolusEvents : []) {
    const ms = toMs(b && b.timestamp);
    const units = num(b && b.units);
    if (ms == null || units == null) continue;
    bucket(dayKey(ms)).bolusUnits += units;
  }

  return [...days.values()]
    .map((d) => ({
      date: d.date,
      basalUnits: round2(d.basalUnits),
      bolusUnits: round2(d.bolusUnits),
      totalUnits: round2(d.basalUnits + d.bolusUnits),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

module.exports = { parseTandemEvents, aggregateDailyTotals };
