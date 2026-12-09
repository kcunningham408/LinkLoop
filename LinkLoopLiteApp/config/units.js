// Glucose unit helpers — mg/dL (US default) vs mmol/L (most of the world).
// Values are ALWAYS stored/transferred in mg/dL; conversion is display-only.

export const MGDL_PER_MMOL = 18.0182;

export const mgdlToMmol = (mgdl) => Math.round((mgdl / MGDL_PER_MMOL) * 10) / 10;
export const mmolToMgdl = (mmol) => Math.round(mmol * MGDL_PER_MMOL);

export const UNIT_LABELS = {
  mgdl: 'mg/dL',
  mmol: 'mmol/L',
};

/** Returns the numeric display value for a stored mg/dL value. */
export function displayGlucose(mgdlValue, unit = 'mgdl') {
  if (mgdlValue == null || Number.isNaN(Number(mgdlValue))) return '--';
  return unit === 'mmol' ? mgdlToMmol(mgdlValue).toFixed(1) : String(Math.round(mgdlValue));
}

/** "142 mg/dL" or "7.9 mmol/L" */
export function formatGlucose(mgdlValue, unit = 'mgdl') {
  return `${displayGlucose(mgdlValue, unit)} ${UNIT_LABELS[unit] || UNIT_LABELS.mgdl}`;
}

/** Resolve the preferred unit from a user object (defaults to mg/dL). */
export function glucoseUnitFor(user) {
  return user?.settings?.glucoseUnit === 'mmol' ? 'mmol' : 'mgdl';
}
