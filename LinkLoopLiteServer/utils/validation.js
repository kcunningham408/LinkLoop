function boundedInteger(value, fallback, { min, max } = {}) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  let result = parsed;
  if (Number.isFinite(min)) result = Math.max(result, min);
  if (Number.isFinite(max)) result = Math.min(result, max);
  return result;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function pickBooleanFields(value, allowed) {
  if (!isPlainObject(value) || !Array.isArray(allowed)) return {};
  return Object.fromEntries(
    allowed.filter(key => typeof value[key] === 'boolean').map(key => [key, value[key]])
  );
}

module.exports = { boundedInteger, isPlainObject, pickBooleanFields };
