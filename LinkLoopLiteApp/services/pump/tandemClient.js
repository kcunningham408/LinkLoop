/**
 * tandemClient.js — Tandem Source sign-in and pump data (READ-ONLY).
 *
 * Rebuilt 2026-11-28 (build 224) after the first live sign-in failed:
 * the original client posted credentials to sso.tandemdiabetes.com/login,
 * which is the SSO web app and refuses POSTs (405). The flow below is
 * the real Tandem Source flow, matched step for step to the community
 * client (tconnectsync) that tracks Tandem's undocumented API:
 *
 *   1. Warm a cookie session on https://sso.tandemdiabetes.com/.
 *   2. POST {username, password} as JSON to the accounts login API
 *      (tdcservices.tandemdiabetes.com/accounts/api/login); Tandem
 *      answers {"status":"SUCCESS"} and sets session cookies.
 *   3. OIDC authorization-code + PKCE (S256) against the accounts
 *      authorize endpoint, following redirects to the SSO callback,
 *      whose URL carries the code.
 *   4. Exchange the code at the token endpoint for access + id tokens.
 *      The id token's claims carry pumperId, which keys the data API.
 *   5. Data: GET /api/reports/bff/pumper/{pumperId} for the pump list
 *      (pumps[].assignmentId), then GET /api/reports/bff/pump-logs/
 *      {assignmentId} for pre-decoded pump events. The BFF sits behind
 *      a WAF that requires same-origin Origin/Referer headers.
 *
 * SESSION RENEWAL (2026-12-03): there is no refresh token in this flow
 * and the access token is short-lived, so the pump used to drop out
 * every time it expired. When the user keeps "Stay connected" on, the
 * password is stored in this device's Keychain (pumpStorage) and used
 * to sign in again: before the token expires, or once after a 401. The
 * password is sent only to Tandem's login endpoint, never logged.
 * Without it, an expired token means the user signs in again.
 *
 * SERVER SYNC (2026-12-08): with "Stay connected" on, PumpConnectScreen
 * also hands the sign-in to the LinkLoop server (PUT /api/pump/tandem,
 * encrypted at rest) so jobs/tandemSync.js keeps the shared snapshot
 * current for the Circle and the watch while this app is closed. This
 * client remains the phone's own fast path when a screen is open.
 *
 * LIVE GATE: every network function throws LiveDisabledError while
 * TANDEM_LIVE_ENABLED is false.
 */
import { TANDEM_LIVE_ENABLED } from './featureFlag';
import { parseTandemEvents } from './tandemEvents';
import { generateCodeVerifier, codeChallengeS256 } from './pkce';
import { decodeJwtExpiry, decodeJwtPayload, tokenNeedsRenewal } from './tandemToken';
import {
  clearStoredPassword,
  expireTandemSession,
  getStoredCredentials,
  getTandemPumperId,
  getTandemToken,
  getWipeGeneration,
  saveTandemSession,
  wipePumpData,
} from './pumpStorage';

const SSO_BASE = 'https://sso.tandemdiabetes.com';
const LOGIN_PAGE_URL = 'https://sso.tandemdiabetes.com/';
const ACCOUNTS_BASE = 'https://tdcservices.tandemdiabetes.com/accounts/api';
const LOGIN_API_URL = `${ACCOUNTS_BASE}/login`;
const AUTHORIZE_URL = `${ACCOUNTS_BASE}/connect/authorize`;
const TOKEN_URL = `${ACCOUNTS_BASE}/connect/token`;
const OIDC_CLIENT_ID = '0oa4wnbvtladeyVZX4h7';
const REDIRECT_URI = 'https://sso.tandemdiabetes.com/auth/callback';
const SOURCE_BASE = 'https://source.tandemdiabetes.com';

// Tandem's WAF and SSO behave for browser-shaped requests; React
// Native's default user agent has been refused by Tandem before.
const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// The event set the Tandem Source web app itself requests, PLUS 81
// (LID_DAILY_BASAL). 81 is the only event that carries battery percent
// (abc), and it also carries IOB and lastBasalRate. It was missing
// until 2026-11-29, which is why battery always showed a dash on the
// home card even though the data exists: the parser read a field from
// an event the client never asked for. Do not remove it.
const DEFAULT_EVENT_IDS = [
  229, 5, 28, 4, 26, 562, 563, 566, 99, 279, 3, 16, 59, 21, 55, 20, 81, 280, 64, 65, 66, 61, 33, 371,
  171, 369, 460, 172, 370, 461, 372, 480, 399, 256, 213, 406, 477, 394, 212, 404, 214, 405, 486,
  447, 313, 60, 14, 69, 57, 6, 90, 230, 140, 12, 11, 53, 559, 558, 565, 564, 13, 63, 203, 307, 191,
];

export class TandemError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TandemError';
    this.code = code;
  }
}
export class LiveDisabledError extends TandemError {
  constructor() {
    super('live_disabled', 'Tandem connection is not switched on yet.');
    this.name = 'LiveDisabledError';
  }
}
export class InvalidCredentialsError extends TandemError {
  // definitive: Tandem itself said the login failed (401 or a non-SUCCESS
  // body). A bare 403 can be the WAF, so it is not definitive and must
  // never make us forget a stored password.
  constructor(definitive = true) {
    super('invalid_credentials', 'That email or password was not accepted by Tandem. Check both and try again.');
    this.name = 'InvalidCredentialsError';
    this.definitive = definitive;
  }
}
export class SessionExpiredError extends TandemError {
  constructor() {
    super('session_expired', 'Your Tandem session has expired. Sign in again to reconnect.');
    this.name = 'SessionExpiredError';
  }
}
export class NetworkError extends TandemError {
  constructor(detail) {
    super('network', 'Could not reach Tandem. Check your connection and try again.');
    this.name = 'NetworkError';
    if (detail) this.detail = detail;
  }
}
export class NoPumpDataError extends TandemError {
  constructor() {
    super('no_pump_data', 'This Tandem account has no pump data yet. Once the pump app uploads, data will appear here.');
    this.name = 'NoPumpDataError';
  }
}

function assertLive() {
  if (!TANDEM_LIVE_ENABLED) throw new LiveDisabledError();
}

async function fetchOrNetwork(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    throw new NetworkError();
  }
}

/**
 * Minimal cookie jar for the sign-in flow. The SSO session is carried
 * by cookies set on the login and authorize responses; React Native's
 * fetch does not reliably persist them across hosts on Android, so the
 * jar captures Set-Cookie values and replays them explicitly.
 */
class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  absorb(res) {
    try {
      let raw = [];
      if (res.headers && typeof res.headers.getSetCookie === 'function') {
        raw = res.headers.getSetCookie() || [];
      } else if (res.headers && typeof res.headers.get === 'function') {
        const combined = res.headers.get('set-cookie');
        if (combined) raw = combined.split(/,(?=[^;,=]+?=)/);
      }
      for (const line of raw) {
        const pair = String(line).split(';')[0];
        const eq = pair.indexOf('=');
        if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    } catch {
      // A jar failure must not fail sign-in; native stacks may still
      // carry the session on their own.
    }
  }
  header() {
    if (this.cookies.size === 0) return null;
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

function formEncode(fields) {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

/**
 * One full Tandem sign-in (US region): the password goes to Tandem's
 * login endpoint, then the OIDC + PKCE exchange yields the access token
 * and pumperId. Stores nothing and never logs credentials or tokens.
 */
async function loginWithCredentials(email, password) {
  assertLive();
  const jar = new CookieJar();
  const baseHeaders = { 'User-Agent': BROWSER_UA };

  // 1. Warm the SSO session.
  try {
    const warm = await fetch(LOGIN_PAGE_URL, { headers: baseHeaders });
    jar.absorb(warm);
  } catch {
    // The login POST can still succeed without the warm-up.
  }

  // 2. Credentials to the accounts login API.
  const loginHeaders = {
    ...baseHeaders,
    'Content-Type': 'application/json',
    Referer: LOGIN_PAGE_URL,
  };
  const jarHeader = jar.header();
  if (jarHeader) loginHeaders.Cookie = jarHeader;
  const loginRes = await fetchOrNetwork(LOGIN_API_URL, {
    method: 'POST',
    headers: loginHeaders,
    body: JSON.stringify({ username: email, password }),
  });
  jar.absorb(loginRes);
  if (loginRes.status === 401) throw new InvalidCredentialsError(true);
  if (loginRes.status === 403) throw new InvalidCredentialsError(false);
  if (!loginRes.ok) throw new NetworkError(`login_http_${loginRes.status}`);
  const loginBody = await loginRes.json().catch(() => null);
  if (!loginBody || loginBody.status !== 'SUCCESS') throw new InvalidCredentialsError(true);

  // 3. OIDC authorize (authorization code + PKCE), following redirects
  // to the SSO callback; the final URL carries ?code=.
  const verifier = generateCodeVerifier();
  const challenge = codeChallengeS256(verifier);
  const authorizeQuery = formEncode({
    client_id: OIDC_CLIENT_ID,
    response_type: 'code',
    scope: 'openid profile email',
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const authHeaders = { ...baseHeaders, Referer: LOGIN_PAGE_URL };
  const jarHeader2 = jar.header();
  if (jarHeader2) authHeaders.Cookie = jarHeader2;
  const authRes = await fetchOrNetwork(`${AUTHORIZE_URL}?${authorizeQuery}`, { headers: authHeaders });
  jar.absorb(authRes);
  const finalUrl = authRes.url || '';
  const codeMatch = /[?&]code=([^&#]+)/.exec(finalUrl);
  if (!codeMatch) throw new NetworkError('authorize_no_code');
  const code = decodeURIComponent(codeMatch[1]);

  // 4. Exchange the code for tokens.
  const tokenHeaders = {
    ...baseHeaders,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  const jarHeader3 = jar.header();
  if (jarHeader3) tokenHeaders.Cookie = jarHeader3;
  const tokenRes = await fetchOrNetwork(TOKEN_URL, {
    method: 'POST',
    headers: tokenHeaders,
    body: formEncode({
      grant_type: 'authorization_code',
      client_id: OIDC_CLIENT_ID,
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  });
  if (!tokenRes.ok) throw new NetworkError(`token_http_${tokenRes.status}`);
  const tokens = await tokenRes.json().catch(() => null);
  if (!tokens || !tokens.access_token || !tokens.id_token) {
    throw new NetworkError('token_missing_fields');
  }

  const claims = decodeJwtPayload(tokens.id_token);
  const pumperId = claims && typeof claims.pumperId === 'string' ? claims.pumperId : null;
  if (!pumperId) throw new NetworkError('token_no_pumper_id');

  const expiresAt =
    decodeJwtExpiry(tokens.access_token) ||
    (typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : null);
  return { token: tokens.access_token, pumperId, expiresAt };
}

/**
 * Sign in from the connect screen. `remember` (the "Stay connected"
 * choice) also stores the password in this device's Keychain so the session
 * can renew itself; without it only the token and pumperId are kept.
 */
export async function signIn(email, password, { remember = false } = {}) {
  const session = await loginWithCredentials(email, password);
  await saveTandemSession({
    token: session.token,
    email,
    pumperId: session.pumperId,
    password: remember ? password : null,
  });
  return { email, expiresAt: session.expiresAt };
}

// One renewal at a time: Home, the pump card and the Pump screen all
// load together, and parallel sign-ins can trip Tandem's rate limits.
let renewal = null;

/**
 * Silent sign-in with the stored password. Resolves to a fresh
 * {token, pumperId}. A rejected password is forgotten and the session
 * marked expired; any other failure leaves everything stored so the
 * next attempt can try again.
 */
function renewSession() {
  if (renewal) return renewal;
  renewal = (async () => {
    const creds = await getStoredCredentials();
    if (!creds) {
      await expireTandemSession();
      throw new SessionExpiredError();
    }
    const generation = getWipeGeneration();
    let session;
    try {
      session = await loginWithCredentials(creds.email, creds.password);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        if (err.definitive) {
          await clearStoredPassword();
          await expireTandemSession();
          throw new SessionExpiredError();
        }
        throw new NetworkError('renew_blocked');
      }
      throw err;
    }
    // Disconnected while the sign-in was in flight: save nothing.
    if (getWipeGeneration() !== generation) throw new SessionExpiredError();
    await saveTandemSession({
      token: session.token,
      email: creds.email,
      pumperId: session.pumperId,
      password: creds.password,
      keepConnectedAt: true,
    });
    return { token: session.token, pumperId: session.pumperId };
  })().finally(() => {
    renewal = null;
  });
  return renewal;
}

/**
 * The token and pumperId to use right now, renewing first when the
 * token is gone or about to expire and a stored password allows it.
 */
async function currentSession() {
  const token = await getTandemToken();
  const pumperId = await getTandemPumperId();
  if (token && pumperId && !tokenNeedsRenewal(token)) return { token, pumperId };

  const creds = await getStoredCredentials();
  if (creds) return renewSession();

  // No stored password: a token inside the renew margin still works.
  if (token && pumperId && !tokenNeedsRenewal(token, Date.now(), 0)) return { token, pumperId };
  await expireTandemSession();
  throw new SessionExpiredError();
}

/**
 * Pull the pump event stream and parse it into snapshot fields.
 * Renews an expiring token first and, on a 401, renews once and retries
 * (both need the stored "Stay connected" password). Throws
 * SessionExpiredError when the session is dead and cannot be renewed,
 * NoPumpDataError when the account returns no events at all.
 */
export async function fetchPumpSnapshotFields(pumpModel) {
  assertLive();
  const session = await currentSession();
  try {
    return await fetchWithSession(session, pumpModel);
  } catch (err) {
    if (!(err instanceof TokenRejectedError)) throw err;
    const creds = await getStoredCredentials();
    if (!creds) {
      await expireTandemSession();
      throw new SessionExpiredError();
    }
    try {
      return await fetchWithSession(await renewSession(), pumpModel);
    } catch (retryErr) {
      if (!(retryErr instanceof TokenRejectedError)) throw retryErr;
      await expireTandemSession();
      throw new SessionExpiredError();
    }
  }
}

// Internal: Tandem answered 401 for the token in use.
class TokenRejectedError extends TandemError {
  constructor() {
    super('token_rejected', 'Tandem rejected the session token.');
    this.name = 'TokenRejectedError';
  }
}

async function fetchWithSession({ token, pumperId }, pumpModel) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Origin: SOURCE_BASE,
    Referer: `${SOURCE_BASE}/`,
    'User-Agent': BROWSER_UA,
  };

  const checkResponse = (res) => {
    if (res.status === 401) throw new TokenRejectedError();
    if (!res.ok) throw new NetworkError(`bff_http_${res.status}`);
  };

  const pumperRes = await fetchOrNetwork(
    `${SOURCE_BASE}/api/reports/bff/pumper/${encodeURIComponent(pumperId)}`,
    { headers }
  );
  checkResponse(pumperRes);
  const pumper = await pumperRes.json().catch(() => null);
  const pumpList = pumper && Array.isArray(pumper.pumps) ? pumper.pumps : [];
  if (pumpList.length === 0) throw new NoPumpDataError();
  const pump = pickPump(pumpList, pumpModel);
  const assignmentId = pump && (pump.assignmentId || pump.deviceAssignmentId || pump.id);
  if (!assignmentId) throw new NoPumpDataError();

  // Three days of events: enough for the 24h delivery strip, the
  // latest status events, and yesterday's totals, in one request.
  // Three days (not two) so the daily event 81 (battery, IOB, basal
  // rate) is guaranteed to appear at least twice even with upload lag.
  const now = new Date();
  const end = ymd(now);
  const start = ymd(new Date(now.getTime() - 3 * 24 * 3600 * 1000));
  const query = formEncode({
    pumperId,
    startDate: `${start}T00:00:00Z`,
    endDate: `${end}T23:59:59Z`,
    eventCodes: DEFAULT_EVENT_IDS.join(','),
  });
  const logsRes = await fetchOrNetwork(
    `${SOURCE_BASE}/api/reports/bff/pump-logs/${encodeURIComponent(assignmentId)}?${query}`,
    { headers }
  );
  checkResponse(logsRes);
  const payload = await logsRes.json().catch(() => null);
  const events = payload && Array.isArray(payload.events) ? payload.events : [];
  if (events.length === 0) throw new NoPumpDataError();

  return parseTandemEvents(events, { windowEndMs: Date.now() });
}

function pickPump(pumpList, pumpModel) {
  if (pumpList.length === 1) return pumpList[0];
  const wanted =
    pumpModel && pumpModel.key === 'tandem-mobi'
      ? 'mobi'
      : pumpModel && pumpModel.key === 'tandem-tslim'
        ? 'slim'
        : null;
  if (wanted) {
    const match = pumpList.find((p) => JSON.stringify(p).toLowerCase().includes(wanted));
    if (match) return match;
  }
  return pumpList[0];
}

function ymd(d) {
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

export async function disconnect() {
  await wipePumpData();
}
