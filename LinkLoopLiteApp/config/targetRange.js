/**
 * The glucose target range every REPORT uses: time in range, Loop Score,
 * insights, weekly report. 70–180 mg/dL is the international consensus
 * target (>70% of readings is the goal); the server computes with the
 * same constant (LinkLoopLiteServer/config/targetRange.js).
 *
 * Alert thresholds (user.settings.lowThreshold / highThreshold) are
 * separate on purpose: they decide when the phone buzzes and how the
 * Home hero colors a reading, not what counts as good control.
 *
 * Pure module (no imports) so the node test suite can load it directly.
 */
export const TARGET_RANGE = Object.freeze({ low: 70, high: 180 });
export default TARGET_RANGE;
