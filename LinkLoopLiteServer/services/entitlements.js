/**
 * entitlements.js — plan resolution (overhaul C3, groundwork only).
 *
 * Resolution order for a user:
 *   1. The user's `plan` field, when set to a known plan.
 *   2. 'grandfathered' for accounts created before the entitlement
 *      system was introduced (config/entitlements.js).
 *   3. 'free' for everyone else.
 *
 * Every path today returns all current features enabled — the
 * grandfather rule (founding family's feature set is never paywalled;
 * safety features are never premium) is documented in
 * config/entitlements.js. NOTHING gates on this yet: no route checks
 * hasFeature, there is no paywall and no store code. This service
 * exists so a future premium line has exactly one place to land.
 */

const { PLANS, ENTITLEMENTS_INTRODUCED_AT } = require('../config/entitlements');

function resolvePlan(user) {
  if (user && typeof user.plan === 'string' && Object.prototype.hasOwnProperty.call(PLANS, user.plan)) {
    return user.plan;
  }
  const createdAt = user && user.createdAt ? new Date(user.createdAt) : null;
  if (createdAt && !Number.isNaN(createdAt.getTime()) && createdAt < ENTITLEMENTS_INTRODUCED_AT) {
    return 'grandfathered';
  }
  return 'free';
}

/**
 * The entitlements object for a user: their resolved plan plus the
 * feature list it enables. Exposed additively on GET /api/users/me.
 */
function getEntitlements(user) {
  const plan = resolvePlan(user);
  const entry = PLANS[plan] || PLANS.free;
  return {
    plan,
    features: [...entry.features],
    premiumFeatures: [...(entry.premiumFeatures || [])],
  };
}

function hasFeature(user, feature) {
  return getEntitlements(user).features.includes(feature);
}

module.exports = { getEntitlements, hasFeature, resolvePlan };
