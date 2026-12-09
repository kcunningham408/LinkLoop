/**
 * pumpKeys.js — The complete list of storage keys the pump feature uses.
 *
 * Pure module (no imports) so the node test suite can load it directly
 * and verify the disconnect wipe covers every key.
 *
 * SecureStore keys (iPhone Keychain, keychainService 'linkloop', the
 * same options services/api.js uses for the LinkLoop auth token):
 *   pumpTandemToken    — Tandem access token (JWT). It expires and Tandem
 *                        issues no refresh token.
 *   pumpTandemPassword — the Tandem password, stored ONLY when the user
 *                        leaves "Stay connected" on at sign-in. It lets
 *                        the app sign in again by itself when the token
 *                        expires, which is why the pump used to drop
 *                        out. THIS DEVICE ONLY (never synced or backed
 *                        up), wiped on disconnect, never logged, sent
 *                        only to Tandem's login endpoint.
 *   pumpTandemEmail    — the email the token belongs to
 *   pumpConnectedAt    — ISO timestamp of the successful sign-in
 *
 * AsyncStorage keys (non-credential data only):
 *   @linkloop_pump_snapshot  — cached pump snapshot JSON
 *   @linkloop_pump_selection — chosen pump model (a preference, NOT
 *                        wiped on disconnect; it is not a credential)
 *   @linkloop_pump_session_expired — display flag set when the Tandem
 *                        session is dead and cannot be renewed
 *                        silently; wiped on disconnect like the rest
 */
export const PUMP_SECURE_KEYS = [
  'pumpTandemToken',
  'pumpTandemPassword',
  'pumpTandemEmail',
  'pumpConnectedAt',
  'pumpTandemPumperId',
];

export const PUMP_SNAPSHOT_CACHE_KEY = '@linkloop_pump_snapshot';
export const PUMP_SELECTION_KEY = '@linkloop_pump_selection';
export const PUMP_SESSION_EXPIRED_KEY = '@linkloop_pump_session_expired';

// Every key disconnect must erase: all SecureStore pump keys plus the
// cached snapshot. The pump selection preference survives on purpose.
export const PUMP_WIPE_KEYS = [...PUMP_SECURE_KEYS, PUMP_SNAPSHOT_CACHE_KEY, PUMP_SESSION_EXPIRED_KEY];

export const PUMP_MODELS = [
  { key: 'none', label: 'None' },
  { key: 'tandem-mobi', label: 'Tandem Mobi', maker: 'tandem' },
  { key: 'tandem-tslim', label: 'Tandem t:slim X2', maker: 'tandem' },
  { key: 'omnipod-5', label: 'Omnipod 5', maker: 'omnipod' },
  { key: 'ilet', label: 'iLet', maker: 'ilet' },
];

export function pumpModelByKey(key) {
  return PUMP_MODELS.find((m) => m.key === key) || PUMP_MODELS[0];
}
