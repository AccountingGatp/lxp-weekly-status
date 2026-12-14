// Access control: Google sign-in limited to ALLOWED_EMAILS, kept in a signed,
// HttpOnly session cookie. ADMIN_EMAILS (optional) are the only people who can
// connect or reconnect QuickBooks and Gmail.
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';

const COOKIE = 'ws_session';
const SESSION_HOURS = 12;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (at least 32 random characters)');
  return s;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

const sign = (payload) => createHmac('sha256', secret()).update(payload).digest('base64url');

function seal(obj) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function unseal(token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig || !safeEqual(sign(payload), sig)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
}

// ---- allowlist ---------------------------------------------------------------

const list = (v) =>
  String(v || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

// Entries are full addresses ("pooja@firm.com") or a whole domain ("@firm.com").
function matches(email, entries) {
  const e = String(email || '').toLowerCase();
  return entries.some((x) => (x.startsWith('@') ? e.endsWith(x) : e === x));
}

export const isAllowed = (email) => matches(email, list(process.env.ALLOWED_EMAILS));

export function isAdmin(email) {
  const admins = list(process.env.ADMIN_EMAILS);
  return admins.length ? matches(email, admins) : isAllowed(email);
}

// ---- session cookie ---------------------------------------------------------

function cookieValue(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function setSession(res, email) {
  const token = seal({ email, exp: Date.now() + SESSION_HOURS * 3600 * 1000, n: randomBytes(8).toString('hex') });
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}`,
  );
}

export function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

// Returns the signed-in email, or null. Removing someone from ALLOWED_EMAILS
// locks them out on their next request, even with a valid cookie.
export function currentUser(req) {
  const s = unseal(cookieValue(req, COOKIE));
  if (!s?.email || !(s.exp > Date.now())) return null;
  return isAllowed(s.email) ? s.email : null;
}

// For API routes. Sends 401/403 itself and returns null when access is denied.
// POSTs must be JSON, which a cross-site form can't send (blocks CSRF).
export function requireUser(req, res, { admin = false } = {}) {
  const email = currentUser(req);
  if (!email) {
    res.status(401).json({ error: 'Please sign in' });
    return null;
  }
  if (admin && !isAdmin(email)) {
    res.status(403).json({ error: 'Only an admin can do this' });
    return null;
  }
  if (req.method === 'POST' && !String(req.headers['content-type'] || '').includes('application/json')) {
    res.status(415).json({ error: 'Expected JSON' });
    return null;
  }
  return email;
}

// ---- cron + OAuth state -----------------------------------------------------

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>".
export function isCron(req) {
  const s = process.env.CRON_SECRET;
  return Boolean(s) && safeEqual(req.headers.authorization || '', `Bearer ${s}`);
}

// Signed OAuth state, valid 15 minutes, bound to its purpose. `extra` carries
// small values through the round trip (e.g. which client is being connected).
export const makeState = (purpose, extra = {}) =>
  seal({ ...extra, p: purpose, t: Date.now(), n: randomBytes(8).toString('hex') });

// Returns the state's contents, or null if forged, expired or for another purpose.
export function readState(state, purpose) {
  const s = unseal(state);
  return s && s.p === purpose && Date.now() - s.t < 15 * 60 * 1000 ? s : null;
}

export function baseUrl(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
