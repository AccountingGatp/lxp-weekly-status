import { kvGet } from './store.js';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.compose';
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

async function accessToken() {
  const refreshToken = (await kvGet('google:refresh_token')) || process.env.GOOGLE_REFRESH_TOKEN;
  if (!refreshToken) throw new Error('Gmail is not connected. Use "Connect Gmail" on the page, or set GOOGLE_REFRESH_TOKEN.');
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
