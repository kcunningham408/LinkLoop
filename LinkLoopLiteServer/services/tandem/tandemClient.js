/**
 * tandemClient.js — server-side Tandem Source sign-in and pump data
 * (READ-ONLY). A Node port of the app's services/pump/tandemClient.js,
 * matched step for step so both sides speak the same undocumented flow:
 *
 *   1. Warm a cookie session on sso.tandemdiabetes.com.
 *   2. POST {username, password} to the accounts login API.
 *   3. OIDC authorization-code + PKCE; the callback URL carries ?code=.
 *   4. Exchange the code for tokens; the id token carries pumperId.
 *   5. GET pumper → pump list, GET pump-logs → pre-decoded events,
 *      parsed by services/tandem/tandemEvents.js.
 *
 * Stateless: callers hold {token, pumperId, expiresAt}. The password is
 * sent only to Tandem's login endpoint and never logged. Node's fetch
 * (undici) does not keep cookies across requests, so a small jar replays
 * them, and it follows redirects by default so `res.url` is the final
 * SSO callback URL.
 */
const crypto = require('crypto');
const { parseTandemEvents } = require('./tandemEvents');

const SSO_BASE = 'https://sso.tandemdiabetes.com';
const LOGIN_PAGE_URL = `${SSO_BASE}/`;
const ACCOUNTS_BASE = 'https://tdcservices.tandemdiabetes.com/accounts/api';
const LOGIN_API_URL = `${ACCOUNTS_BASE}/login`;
const AUTHORIZE_URL = `${ACCOUNTS_BASE}/connect/authorize`;
const TOKEN_URL = `${ACCOUNTS_BASE}/connect/token`;
const OIDC_CLIENT_ID = '0oa4wnbvtladeyVZX4h7';
const REDIRECT_URI = `${SSO_BASE}/auth/callback`;
const SOURCE_BASE = 'https://source.tandemdiabetes.com';
const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const REQUEST_TIMEOUT_MS = 20000;

// Same event set the app requests; 81 carries battery, IOB, basal rate.
const DEFAULT_EVENT_IDS = [
  229, 5, 28, 4, 26, 562, 563, 566, 99, 279, 3, 16, 59, 21, 55, 20, 81, 280, 64, 65, 66, 61, 33, 371,
  171, 369, 460, 172, 370, 461, 372, 480, 399, 256, 213, 406, 477, 394, 212, 404, 214, 405, 486,
  447, 313, 60, 14, 69, 57, 6, 90, 230, 140, 12, 11, 53, 559, 558, 565, 564, 13, 63, 203, 307, 191,
];

class TandemError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TandemError';
    this.code = code;
  }
}
class InvalidCredentialsError extends TandemError {
  // definitive: Tandem itself rejected the login. A bare 403 can be the
  // WAF, so it is not definitive and must never forget a stored password.
  constructor(definitive = true) {
    super('invalid_credentials', 'Tandem did not accept the email or password.');
    this.name = 'InvalidCredentialsError';
    this.definitive = definitive;
  }
}
class TokenRejectedError extends TandemError {
  constructor() {
    super('token_rejected', 'Tandem rejected the session token.');
    this.name = 'TokenRejectedError';
  }
}
class NetworkError extends TandemError {
  constructor(detail) {
    super('network', 'Could not reach Tandem.');
    this.name = 'NetworkError';
    if (detail) this.detail = detail;
  }
}
class NoPumpDataError extends TandemError {
  constructor() {
    super('no_pump_data', 'This Tandem account has no pump data yet.');
    this.name = 'NoPumpDataError';
  }
}

// Injectable for tests; defaults to global fetch.
let fetchImpl = (...args) => globalThis.fetch(...args);
function setFetch(fn) { fetchImpl = fn || ((...args) => globalThis.fetch(...args)); }

async function fetchOrNetwork(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (err) {
    throw new NetworkError(err && err.name === 'AbortError' ? 'timeout' : 'fetch_failed');
  } finally {
    clearTimeout(timer);
  }
}

class CookieJar {
  constructor() { this.cookies = new Map(); }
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
      // A jar failure must not fail sign-in.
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

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeJwtPayload(token) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return null;
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * One full Tandem sign-in. Resolves {token, pumperId, expiresAt(ms)}.
 * Stores nothing and never logs credentials or tokens.
 */
async function login(email, password) {
  const jar = new CookieJar();
  const baseHeaders = { 'User-Agent': BROWSER_UA };

  try {
    jar.absorb(await fetchOrNetwork(LOGIN_PAGE_URL, { headers: baseHeaders }));
  } catch {
    // The login POST can still succeed without the warm-up.
  }

  const loginHeaders = { ...baseHeaders, 'Content-Type': 'application/json', Referer: LOGIN_PAGE_URL };
  if (jar.header()) loginHeaders.Cookie = jar.header();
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

  const verifier = base64Url(crypto.randomBytes(48));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  const authorizeQuery = formEncode({
    client_id: OIDC_CLIENT_ID,
    response_type: 'code',
    scope: 'openid profile email',
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const authHeaders = { ...baseHeaders, Referer: LOGIN_PAGE_URL };
  if (jar.header()) authHeaders.Cookie = jar.header();
  const authRes = await fetchOrNetwork(`${AUTHORIZE_URL}?${authorizeQuery}`, { headers: authHeaders, redirect: 'follow' });
  jar.absorb(authRes);
  const codeMatch = /[?&]code=([^&#]+)/.exec(authRes.url || '');
  if (!codeMatch) throw new NetworkError('authorize_no_code');
  const code = decodeURIComponent(codeMatch[1]);

  const tokenHeaders = { ...baseHeaders, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (jar.header()) tokenHeaders.Cookie = jar.header();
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
  if (!tokens || !tokens.access_token || !tokens.id_token) throw new NetworkError('token_missing_fields');

  const claims = decodeJwtPayload(tokens.id_token);
  const pumperId = claims && typeof claims.pumperId === 'string' ? claims.pumperId : null;
  if (!pumperId) throw new NetworkError('token_no_pumper_id');

  const access = decodeJwtPayload(tokens.access_token);
  const expiresAt = access && typeof access.exp === 'number'
    ? access.exp * 1000
    : (typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : null);
  return { token: tokens.access_token, pumperId, expiresAt };
}

function pickPump(pumpList, pumpModelKey) {
  if (pumpList.length === 1) return pumpList[0];
  const wanted = pumpModelKey === 'tandem-mobi' ? 'mobi' : pumpModelKey === 'tandem-tslim' ? 'slim' : null;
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

/**
 * Pull three days of pump events for the session and parse them into
 * the snapshot fields the app and PumpStatus share. Throws
 * TokenRejectedError on 401 (caller renews), NoPumpDataError when the
 * account has no pump or no events.
 */
async function fetchPumpFields({ token, pumperId }, pumpModelKey, now = new Date()) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Origin: SOURCE_BASE,
    Referer: `${SOURCE_BASE}/`,
    'User-Agent': BROWSER_UA,
  };
  const check = (res) => {
    if (res.status === 401) throw new TokenRejectedError();
    if (!res.ok) throw new NetworkError(`bff_http_${res.status}`);
  };

  const pumperRes = await fetchOrNetwork(`${SOURCE_BASE}/api/reports/bff/pumper/${encodeURIComponent(pumperId)}`, { headers });
  check(pumperRes);
  const pumper = await pumperRes.json().catch(() => null);
  const pumpList = pumper && Array.isArray(pumper.pumps) ? pumper.pumps : [];
  if (pumpList.length === 0) throw new NoPumpDataError();
  const pump = pickPump(pumpList, pumpModelKey);
  const assignmentId = pump && (pump.assignmentId || pump.deviceAssignmentId || pump.id);
  if (!assignmentId) throw new NoPumpDataError();

  const query = formEncode({
    pumperId,
    startDate: `${ymd(new Date(now.getTime() - 3 * 24 * 3600 * 1000))}T00:00:00Z`,
    endDate: `${ymd(now)}T23:59:59Z`,
    eventCodes: DEFAULT_EVENT_IDS.join(','),
  });
  const logsRes = await fetchOrNetwork(`${SOURCE_BASE}/api/reports/bff/pump-logs/${encodeURIComponent(assignmentId)}?${query}`, { headers });
  check(logsRes);
  const payload = await logsRes.json().catch(() => null);
  const events = payload && Array.isArray(payload.events) ? payload.events : [];
  if (events.length === 0) throw new NoPumpDataError();

  return parseTandemEvents(events, { windowEndMs: now.getTime() });
}

module.exports = {
  login,
  fetchPumpFields,
  setFetch,
  TandemError,
  InvalidCredentialsError,
  TokenRejectedError,
  NetworkError,
  NoPumpDataError,
};
