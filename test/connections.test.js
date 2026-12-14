// Connect flow end to end with an in-memory Postgres: QuickBooks and Gmail
// callbacks save the connection and send the browser back to the app, the
// status endpoint reports it, the data fetch uses the saved company (no env
// var), and disconnect clears it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { _useSqlForTests, kvSet } from '../lib/store.js';
import { setSession, makeState } from '../lib/auth.js';
import { accounts, balanceSheet, generalLedger } from './fixtures.js';

const realFetch = globalThis.fetch;
let pool;
let companyName = 'LXP Enterprises, LLC';
const seen = [];

function fakeRes() {
  const r = { code: 200, headers: {}, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  r.send = (b) => ((r.body = b), r);
  r.setHeader = (k, v) => ((r.headers[k.toLowerCase()] = v), r);
  r.writeHead = (c, h = {}) => {
    r.code = c;
    for (const [k, v] of Object.entries(h)) r.headers[k.toLowerCase()] = v;
    return r;
  };
  r.end = () => r;
  return r;
}
function cookie(email) {
  const r = fakeRes();
  setSession(r, email);
  return r.headers['set-cookie'].split(';')[0];
}
const req = (o = {}) => ({ method: 'GET', query: {}, ...o, headers: { host: 'lxp-weekly-status.vercel.app', ...(o.headers || {}) } });
async function call(path, r) {
  const res = fakeRes();
  await (await import(path)).default(r, res);
  return res;
}
const idToken = (claims) => {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'RS256' })}.${b(claims)}.sig`;
};
const location = (res) => new URL(res.headers.location, 'https://x');

before(() => {
  Object.assign(process.env, {
    SESSION_SECRET: 'z'.repeat(40),
    ALLOWED_EMAILS: 'accounting@gatpsolutions.com, staff@gatpsolutions.com',
    ADMIN_EMAILS: 'accounting@gatpsolutions.com',
    QB_CLIENT_ID: 'qbid',
    QB_CLIENT_SECRET: 'qbsecret',
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsecret',
    BASE_URL: 'https://lxp-weekly-status.vercel.app',
  });
  for (const k of ['QB_REALM_ID_LXP', 'QB_REFRESH_TOKEN', 'GOOGLE_REFRESH_TOKEN', 'DATABASE_URL', 'POSTGRES_URL', 'KV_REST_API_URL']) delete process.env[k];

  const db = newDb();
  const { Pool } = db.adapters.createPg();
  pool = new Pool();
  _useSqlForTests(async (text, params) => (await pool.query(text, params)).rows);

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    seen.push(url);
    const json = (b) => new Response(JSON.stringify(b), { status: 200 });
    if (url.hostname === 'oauth.platform.intuit.com') {
      const form = new URLSearchParams(init.body);
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('redirect_uri'), 'https://lxp-weekly-status.vercel.app/api/qb/callback');
      }
      return json({ access_token: 'qb-at', refresh_token: 'qb-rt', expires_in: 3600 });
    }
    if (url.hostname === 'developer.api.intuit.com') return json({});
    if (url.hostname === 'quickbooks.api.intuit.com') {
      assert.match(url.pathname, /^\/v3\/company\/9341455\//); // the saved company, not an env var
      if (url.pathname.includes('/companyinfo/')) return json({ CompanyInfo: { CompanyName: companyName } });
      if (url.pathname.endsWith('/query')) return json({ QueryResponse: { Account: accounts } });
      if (url.pathname.endsWith('/BalanceSheet')) return json(balanceSheet);
      if (url.pathname.endsWith('/GeneralLedger')) return json(generalLedger[url.searchParams.get('account')]);
    }
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      return json({ access_token: 'g-at', refresh_token: 'g-rt', id_token: idToken({ aud: 'gid', email: 'Accounting@gatpsolutions.com' }) });
    }
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') return json({});
    throw new Error(`unexpected request ${url}`);
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  _useSqlForTests(null);
  await pool.end();
});

const admin = () => cookie('accounting@gatpsolutions.com');

test('before connecting: status says not connected, fetch gives a clear message', async () => {
  const s = await call('../api/connections.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(s.code, 200);
  assert.equal(s.body.quickbooks.connected, false);
  assert.equal(s.body.gmail.connected, false);
  assert.equal(s.body.database, true);
  const f = await call('../api/status.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(f.code, 500);
  assert.match(f.body.error, /QuickBooks isn't connected for LXP Enterprises, LLC yet/);
});

test('Connect QuickBooks link carries the client and goes to Intuit', async () => {
  const r = await call('../api/qb/connect.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(r.code, 302);
  const u = new URL(r.headers.location);
  assert.equal(u.hostname, 'appcenter.intuit.com');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://lxp-weekly-status.vercel.app/api/qb/callback');
});

test('QuickBooks callback saves the company and returns to the app', async () => {
  const r = await call(
    '../api/qb/callback.js',
    req({ query: { code: 'c', realmId: '9341455', state: makeState('qb', { client: 'lxp' }) }, headers: { cookie: admin() } }),
  );
  assert.equal(r.code, 302);
  assert.equal(location(r).pathname, '/');
  assert.equal(location(r).searchParams.get('connected'), 'quickbooks');
  assert.equal(location(r).searchParams.get('client'), 'lxp');

  const s = await call('../api/connections.js', req({ query: { client: 'lxp' }, headers: { cookie: cookie('staff@gatpsolutions.com') } }));
  assert.equal(s.body.quickbooks.connected, true);
  assert.equal(s.body.quickbooks.companyName, 'LXP Enterprises, LLC');
  assert.equal(s.body.quickbooks.realmId, '9341455');
  assert.equal(s.body.quickbooks.connectedBy, 'accounting@gatpsolutions.com');
  assert.equal(s.body.quickbooks.mismatch, false);
  assert.equal(s.body.quickbooks.source, 'app');
});

test('fetch now works with no QB_REALM_ID_LXP environment variable', async () => {
  const f = await call('../api/status.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(f.code, 200, f.body?.error);
  assert.equal(f.body.balances.find((b) => b.label === 'Sezzle').amount, 2220.16);
  assert.equal(f.body.tasks.find((t) => t.label === 'First Citizen Clearing').date, '2026-12-10');
});

test('connecting the wrong company is flagged', async () => {
  companyName = 'Some Other Company Inc';
  await call(
    '../api/qb/callback.js',
    req({ query: { code: 'c', realmId: '9341455', state: makeState('qb', { client: 'lxp' }) }, headers: { cookie: admin() } }),
  );
  const s = await call('../api/connections.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(s.body.quickbooks.mismatch, true);
  companyName = 'LXP Enterprises, LLC';
  await call(
    '../api/qb/callback.js',
    req({ query: { code: 'c', realmId: '9341455', state: makeState('qb', { client: 'lxp' }) }, headers: { cookie: admin() } }),
  );
});

test('Gmail callback saves the account email and returns to the app', async () => {
  const r = await call('../api/google/callback.js', req({ query: { code: 'c', state: makeState('google') }, headers: { cookie: admin() } }));
  assert.equal(r.code, 302);
  assert.equal(location(r).searchParams.get('connected'), 'gmail');
  const s = await call('../api/connections.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(s.body.gmail.connected, true);
  assert.equal(s.body.gmail.email, 'accounting@gatpsolutions.com');
});

test('cancelled, expired or non-admin connections come back with a message', async () => {
  let r = await call('../api/qb/callback.js', req({ query: { error: 'access_denied' }, headers: { cookie: admin() } }));
  assert.equal(location(r).searchParams.get('connect_error'), 'QuickBooks connection was cancelled.');
  r = await call('../api/google/callback.js', req({ query: { code: 'c', state: 'forged' }, headers: { cookie: admin() } }));
  assert.match(location(r).searchParams.get('connect_error'), /expired/);
  r = await call(
    '../api/qb/callback.js',
    req({ query: { code: 'c', realmId: '1', state: makeState('qb', { client: 'lxp' }) }, headers: { cookie: cookie('staff@gatpsolutions.com') } }),
  );
  assert.match(location(r).searchParams.get('connect_error'), /Only an admin/);
});

test('only admins can disconnect; disconnect clears both services', async () => {
  const body = { action: 'disconnect', service: 'gmail', client: 'lxp' };
  const staff = await call(
    '../api/connections.js',
    req({ method: 'POST', body, headers: { cookie: cookie('staff@gatpsolutions.com'), 'content-type': 'application/json' } }),
  );
  assert.equal(staff.code, 403);

  let r = await call('../api/connections.js', req({ method: 'POST', body, headers: { cookie: admin(), 'content-type': 'application/json' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.gmail.connected, false);
  assert.ok(seen.some((u) => u.pathname === '/revoke'));

  r = await call(
    '../api/connections.js',
    req({ method: 'POST', body: { ...body, service: 'quickbooks' }, headers: { cookie: admin(), 'content-type': 'application/json' } }),
  );
  assert.equal(r.body.quickbooks.connected, false);
  assert.ok(seen.some((u) => u.hostname === 'developer.api.intuit.com'));
});

test('a Gmail token saved by the earlier version still counts as connected', async () => {
  await kvSet('google:refresh_token', 'old-style-token');
  const s = await call('../api/connections.js', req({ query: { client: 'lxp' }, headers: { cookie: admin() } }));
  assert.equal(s.body.gmail.connected, true);
  assert.equal(s.body.gmail.email, null);
});
