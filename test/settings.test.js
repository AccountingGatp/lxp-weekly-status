// Saved "what goes in the email" settings: defaults (incl. Onyx), validation,
// saving to the database, the fetch using them, reset, and the account list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { _useSqlForTests } from '../lib/store.js';
import { setSession } from '../lib/auth.js';
import { validateSettings, defaultSettings } from '../lib/settings.js';
import { accounts, balanceSheet, generalLedger } from './fixtures.js';

const realFetch = globalThis.fetch;
let pool;

function fakeRes() {
  const r = { code: 200, headers: {}, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  r.setHeader = (k, v) => ((r.headers[k.toLowerCase()] = v), r);
  return r;
}
function cookie(email) {
  const r = fakeRes();
  setSession(r, email);
  return r.headers['set-cookie'].split(';')[0];
}
const user = () => cookie('staff@gatpsolutions.com');
const req = (o = {}) => ({ method: 'GET', query: {}, ...o, headers: { host: 'x', ...(o.headers || {}) } });
const post = (body) => req({ method: 'POST', body, headers: { cookie: user(), 'content-type': 'application/json' } });
async function call(path, r) {
  const res = fakeRes();
  await (await import(path)).default(r, res);
  return res;
}

before(() => {
  Object.assign(process.env, {
    SESSION_SECRET: 's'.repeat(40),
    ALLOWED_EMAILS: '@gatpsolutions.com',
    QB_CLIENT_ID: 'id',
    QB_CLIENT_SECRET: 'secret',
    QB_REFRESH_TOKEN: 'rt',
    QB_REALM_ID_LXP: '9130',
  });
  for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'KV_REST_API_URL', 'LXP_EMAIL_TO', 'LXP_EMAIL_CLOSING', 'LXP_EMAIL_SIGNATURE']) delete process.env[k];
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  pool = new Pool();
  _useSqlForTests(async (t, p) => (await pool.query(t, p)).rows);
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const json = (b) => new Response(JSON.stringify(b));
    if (url.hostname === 'oauth.platform.intuit.com') return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    if (url.pathname.endsWith('/query')) {
      return json({ QueryResponse: { Account: [...accounts, { Id: '90', Name: 'Sales', FullyQualifiedName: 'Sales', AccountType: 'Income' }] } });
    }
    if (url.pathname.endsWith('/BalanceSheet')) return json(balanceSheet);
    if (url.pathname.endsWith('/GeneralLedger')) return json(generalLedger[url.searchParams.get('account')]);
    throw new Error(`unexpected ${url}`);
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  _useSqlForTests(null);
  await pool.end();
});

test('defaults include Onyx in both sections', () => {
  const d = defaultSettings('lxp');
  assert.ok(d.tasks.some((t) => t.label === 'Onyx Clearing Account' && t.rule === 'positive'));
  assert.ok(d.balances.some((b) => b.label === 'Onyx' && b.account === 'Onyx Clearing Account'));
});

test('validation rejects bad rows', () => {
  assert.throws(() => validateSettings({ tasks: [{ label: '', accounts: ['A'], rule: 'last' }], balances: [] }), /can't be empty/);
  assert.throws(() => validateSettings({ tasks: [{ label: 'X', accounts: [], rule: 'last' }], balances: [] }), /at least one QuickBooks account/);
  assert.throws(() => validateSettings({ tasks: [{ label: 'X', accounts: ['A'], rule: 'guess' }], balances: [] }), /unknown date rule/);
  assert.throws(() => validateSettings({ tasks: [{ label: 'X', accounts: ['A'], rule: 'last', enabled: false }], balances: [] }), /at least one row/);
});

test('settings need sign-in', async () => {
  assert.equal((await call('../api/settings.js', req())).code, 401);
});

test('default settings are reported as default', async () => {
  const r = await call('../api/settings.js', req({ headers: { cookie: user() } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.source, 'default');
  assert.equal(r.body.rules.length, 3);
});

test('saved choices are kept and used by the fetch, numbered 1, 2, 3...', async () => {
  const d = defaultSettings('lxp');
  const tasks = d.tasks.map((t) => (t.label === 'Bank Reconciliation' ? { ...t, enabled: false } : t));
  tasks.find((t) => t.label === 'Onyx Clearing Account').label = 'Onyx Clearing';
  const balances = d.balances.filter((b) => b.label !== 'Undeposited fund');
  let r = await call('../api/settings.js', post({ client: 'lxp', tasks, balances }));
  assert.equal(r.code, 200, r.body?.error);
  assert.equal(r.body.source, 'saved');
  assert.equal(r.body.updatedBy, 'staff@gatpsolutions.com');

  r = await call('../api/settings.js', req({ headers: { cookie: user() } }));
  assert.equal(r.body.tasks.find((t) => t.label === 'Bank Reconciliation').enabled, false);

  const f = await call('../api/status.js', req({ query: { client: 'lxp' }, headers: { cookie: user() } }));
  assert.equal(f.code, 200, f.body?.error);
  assert.deepEqual(
    f.body.tasks.map((t) => [t.no, t.label]),
    [
      [1, 'Sezzle Payment Clearing'],
      [2, 'Bank Updation'],
      [3, 'First Citizen Clearing'],
      [4, 'Onyx Clearing'],
    ],
  );
  assert.deepEqual(f.body.balances.map((b) => b.label), ['First Citizen Clearing', 'Sezzle', 'Onyx']);
  assert.ok(f.body.email.html.includes('Onyx Clearing'));
  assert.ok(!f.body.email.html.includes('Bank Reconciliation'));
});

test('reset goes back to the defaults', async () => {
  const r = await call('../api/settings.js', post({ client: 'lxp', reset: true }));
  assert.equal(r.body.source, 'default');
  assert.equal(r.body.tasks.length, 5);
});

test('account list: balance-sheet accounts only, banks first', async () => {
  const r = await call('../api/accounts.js', req({ query: { client: 'lxp' }, headers: { cookie: user() } }));
  assert.equal(r.code, 200, r.body?.error);
  const names = r.body.accounts.map((a) => a.short);
  assert.ok(!names.includes('Sales'));
  const full = r.body.accounts.find((a) => a.short === 'Onyx Clearing Account');
  assert.equal(full.name, 'Payment Processor Clearing Accounts:Onyx Clearing Account');
  assert.ok(names.includes('Onyx Clearing Account'));
});

test('sign-off: default is "Thank you, / GATP Solutions", can be changed and is kept', async () => {
  let r = await call('../api/settings.js', req({ headers: { cookie: user() } }));
  assert.deepEqual(r.body.signoff, { closing: 'Thank you,', signature: 'GATP Solutions' });

  let f = await call('../api/status.js', req({ query: { client: 'lxp' }, headers: { cookie: user() } }));
  assert.ok(f.body.email.html.includes('Thank you,<br>GATP Solutions'));

  const d = defaultSettings('lxp');
  r = await call('../api/settings.js', post({ client: 'lxp', ...d, signoff: { closing: 'Regards,', signature: 'Pooja Kasera\n GATP Solutions ' } }));
  assert.equal(r.code, 200, r.body?.error);
  assert.deepEqual(r.body.signoff, { closing: 'Regards,', signature: 'Pooja Kasera\nGATP Solutions' });

  f = await call('../api/status.js', req({ query: { client: 'lxp' }, headers: { cookie: user() } }));
  assert.ok(f.body.email.html.includes('Regards,<br>Pooja Kasera<br>GATP Solutions'));
  assert.ok(f.body.email.text.endsWith('Regards,\nPooja Kasera\nGATP Solutions'));

  // the draft endpoint uses the saved sign-off too
  const dr = await call('../api/draft.js', post({ client: 'lxp', asOf: '2026-12-22', tasks: [], balances: [], preview: true }));
  assert.equal(dr.code, 200, dr.body?.error);
  assert.ok(dr.body.email.html.includes('Regards,<br>Pooja Kasera'));

  assert.throws(() => validateSettings({ ...d, signoff: { closing: ' ', signature: '' } }), /Sign-off/);
  await call('../api/settings.js', post({ client: 'lxp', reset: true }));
});
