import { kvGet, kvSet, kvDel } from './store.js';

const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
export const QB_AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2';
export const QB_SCOPE = 'com.intuit.quickbooks.accounting';
const MINOR_VERSION = '75';

const need = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
};

const apiBase = () =>
  (process.env.QB_ENVIRONMENT || 'production') === 'sandbox'
    ? 'https://sandbox-quickbooks.api.intuit.com'
    : 'https://quickbooks.api.intuit.com';

async function tokenRequest(form) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${need('QB_CLIENT_ID')}:${need('QB_CLIENT_SECRET')}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(form),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`QuickBooks token request failed (${r.status}): ${j.error_description || j.error || 'unknown'}`);
  return j;
}

export const tokenKey = (realmId) => `qb:tokens:${realmId}`;
const REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';

// Is there a usable QuickBooks login for this company (saved, or the env fallback)?
export async function hasQbTokens(realmId) {
  const saved = await kvGet(tokenKey(realmId));
  return Boolean(saved?.refresh_token || process.env.QB_REFRESH_TOKEN);
}

// Disconnect: revoke at Intuit (best effort) and forget the saved tokens.
export async function revokeQb(realmId) {
  const saved = await kvGet(tokenKey(realmId));
  if (saved?.refresh_token) {
    await fetch(REVOKE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${need('QB_CLIENT_ID')}:${need('QB_CLIENT_SECRET')}`).toString('base64')}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ token: saved.refresh_token }),
    }).catch(() => {});
  }
  await kvDel(tokenKey(realmId));
}

async function saveTokens(realmId, t) {
  return kvSet(tokenKey(realmId), {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + Number(t.expires_in || 3600) * 1000,
  });
}

export async function exchangeCode(code, redirectUri, realmId) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  const saved = await saveTokens(realmId, t);
  return { tokens: t, saved };
}

export async function getAccessToken(realmId, warnings = []) {
  const cached = await kvGet(tokenKey(realmId));
  if (cached?.access_token && cached.expires_at > Date.now() + 60_000) return cached.access_token;
  const refreshToken = cached?.refresh_token || process.env.QB_REFRESH_TOKEN;
  if (!refreshToken) {
    throw new Error('QuickBooks is not connected. Use "Connect QuickBooks" on the page, or set QB_REFRESH_TOKEN.');
  }
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
  const saved = await saveTokens(realmId, t);
  if (!saved && t.refresh_token && t.refresh_token !== refreshToken) {
    warnings.push(
      'QuickBooks issued a new refresh token and there is no database to save it, so the connection will stop working soon. Connect Neon in Vercel (Storage tab).',
    );
  }
  return t.access_token;
}

export function qboClient(realmId, accessToken) {
  async function get(path, params = {}) {
    const u = new URL(`${apiBase()}/v3/company/${realmId}/${path}`);
    for (const [k, v] of Object.entries({ ...params, minorversion: MINOR_VERSION })) {
      if (v != null && v !== '') u.searchParams.set(k, String(v));
    }
    const r = await fetch(u, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } });
    const text = await r.text();
    if (!r.ok) throw new Error(`QuickBooks ${path} failed (${r.status}): ${text.slice(0, 300)}`);
    return JSON.parse(text);
  }
  return {
    companyInfo: () => get(`companyinfo/${realmId}`),
    query: (q) => get('query', { query: q }),
    report: (name, params) => get(`reports/${name}`, params),
  };
}
