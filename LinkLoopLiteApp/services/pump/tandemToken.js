/**
 * tandemToken.js — Pure helpers for the Tandem access token (a JWT).
 *
 * Pure module (no imports) so the node test suite can load it directly.
 * Tandem issues no refresh token, so the client must know when the
 * access token is about to die and sign in again before using it.
 */

// Renew this long before expiry so a request never starts with a token
// that dies mid-flight.
export const TOKEN_RENEW_MARGIN_MS = 5 * 60 * 1000;

export function decodeJwtPayload(token) {
  try {
    const payload = String(token).split('.')[1];
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(global.atob(padded));
  } catch {
    return null;
  }
}

/** Token expiry as epoch ms, or null when the token carries no exp. */
export function decodeJwtExpiry(token) {
  const payload = token ? decodeJwtPayload(token) : null;
  return payload && typeof payload.exp === 'number' ? payload.exp * 1000 : null;
}

/**
 * True when the token is missing, already expired, or inside the renew
 * margin. A token with no readable expiry is treated as usable: a 401
 * from Tandem is then the signal to sign in again.
 */
export function tokenNeedsRenewal(token, now = Date.now(), marginMs = TOKEN_RENEW_MARGIN_MS) {
  if (!token) return true;
  const exp = decodeJwtExpiry(token);
  if (exp == null) return false;
  return exp - now <= marginMs;
}
