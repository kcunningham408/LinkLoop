/**
 * The glucose target range used for every REPORT in LinkLoop: time in
 * range, Loop Score, insights, weekly report, glucose story and the
 * Care Circle stats. 70–180 mg/dL is the international consensus target
 * (ATTD 2019; >70% of readings is the goal) and is what clinicians,
 * Dexcom Clarity and Tidepool all mean by "in range".
 *
 * A user's ALERT thresholds (settings.lowThreshold / highThreshold) are
 * deliberately separate: they decide when the phone buzzes, not what
 * counts as good control. Before this split (2026-12-08) a warrior with
 * alerts set to 60–350 was told "100% in range, excellent" on a day she
 * hit 302.
 */
const TARGET_RANGE = Object.freeze({ low: 70, high: 180 });

module.exports = { TARGET_RANGE };
