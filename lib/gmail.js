import { kvGet, kvSet, kvDel } from './store.js';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
// openid + email tell us which Gmail account was connected; gmail.compose only allows drafts.
export const GMAIL_SCOPE = 'openid email https://www.googleapis.com/auth/gmail.compose';
const GMAIL_KEY = 'google:refresh_token';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
};

async function tokenRequest(form) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: need('GOOGLE_CLIENT_ID'), client_secret: need('GOOGLE_CLIENT_SECRET'), ...form }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google token request failed (${r.status}): ${j.error_description || j.error || 'unknown'}`);
  return j;
}

export const exchangeGoogleCode = (code, redirectUri) =>
  tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });

// Claims from an ID token received directly from Google's token endpoint over TLS
// (authenticated with our client secret), so they can be read without re-verifying.
export function idTokenClaims(idToken) {
  const part = String(idToken || '').split('.')[1];
  if (!part) throw new Error('Google returned no ID token');
  return JSON.parse(Buffer.from(part, 'base64url').toString());
}

// Saved Gmail connection: { refresh_token, email, connectedBy, at }.
// Older versions saved just the token string; that still works.
export async function gmailConnection() {
  const saved = await kvGet(GMAIL_KEY);
  if (saved && typeof saved === 'object') return { ...saved, source: 'app' };
  if (typeof saved === 'string') return { refresh_token: saved, email: null, source: 'app' };
  if (process.env.GOOGLE_REFRESH_TOKEN) return { refresh_token: process.env.GOOGLE_REFRESH_TOKEN, email: null, source: 'env' };
  return null;
}

export async function saveGmailConnection(conn) {
  return kvSet(GMAIL_KEY, conn);
}

export async function revokeGmail() {
  const conn = await gmailConnection();
  if (conn?.source === 'app' && conn.refresh_token) {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: conn.refresh_token }),
    }).catch(() => {});
  }
  await kvDel(GMAIL_KEY);
}

async function accessToken() {
  const refreshToken = (await gmailConnection())?.refresh_token;
  if (!refreshToken) throw new Error('Gmail is not connected yet. An admin needs to click "Connect" next to Gmail.');
  return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken })).access_token;
}

const b64Lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export function buildMime({ from, to, cc, subject, html, text }) {
  const boundary = `b_${Math.random().toString(36).slice(2)}`;
  const headers = [
    from && `From: ${from}`,
    `To: ${to.join(', ')}`,
    cc?.length && `Cc: ${cc.join(', ')}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].filter(Boolean);
  return [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

export async function createDraft(message) {
  const mime = buildMime({ from: process.env.GMAIL_FROM, ...message });
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { raw: Buffer.from(mime).toString('base64url') } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail draft failed (${r.status}): ${j.error?.message || 'unknown'}`);
  return { draftId: j.id, messageId: j.message?.id };
}
