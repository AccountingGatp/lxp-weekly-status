import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { accounts, balanceSheet, generalLedger } from './fixtures.js';
import { buildStatus, getClient, cleanEdited } from '../lib/build.js';
import { renderEmail, formatMoney } from '../lib/email.js';
import { buildMime } from '../lib/gmail.js';
import { monthEnd, todayISO } from '../lib/dates.js';

const realFetch = globalThis.fetch;
const calls = [];

before(() => {
  Object.assign(process.env, {
    QB_CLIENT_ID: 'id',
    QB_CLIENT_SECRET: 'secret',
    QB_REFRESH_TOKEN: 'rt',
    QB_REALM_ID_LXP: '9130',
  });
  delete process.env.KV_REST_API_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push(url);
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.hostname === 'oauth.platform.intuit.com') {
      assert.match(init.headers.Authorization, /^Basic /);
      return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    }
    assert.equal(url.hostname, 'quickbooks.api.intuit.com');
    assert.equal(init.headers.Authorization, 'Bearer at');
    if (url.pathname.endsWith('/query')) return json({ QueryResponse: { Account: accounts } });
    if (url.pathname.endsWith('/reports/BalanceSheet')) return json(balanceSheet);
    if (url.pathname.endsWith('/reports/GeneralLedger')) return json(generalLedger[url.searchParams.get('account')]);
    throw new Error(`unexpected ${url}`);
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

test('builds the LXP status from QuickBooks data', async () => {
  const data = await buildStatus('lxp', { today: '2026-12-11' });
  const byLabel = Object.fromEntries(data.tasks.map((t) => [t.label, t.date]));
  assert.equal(byLabel['First Citizen Clearing'], '2026-12-10'); // matches the screenshot / transcript
  // last POSITIVE Sezzle entry is 12/10 (345.42); the 12/11 payout (-4,270.80) is ignored
  assert.equal(byLabel['Sezzle Payment Clearing'], '2026-12-10');
  assert.equal(byLabel['Bank Updation'], '2026-12-10'); // latest transaction in First Citizen 8740 only
  assert.equal(byLabel['Bank Reconciliation'], '2026-10-31'); // last reconciled txn in Oct -> statement end
  assert.equal(byLabel['Onyx Clearing Account'], '2026-12-09'); // last positive Onyx entry
  assert.deepEqual(
    data.tasks.map((t) => [t.no, t.label]),
    [
      [1, 'Sezzle Payment Clearing'],
      [2, 'Bank Updation'],
      [3, 'Bank Reconciliation'],
      [4, 'First Citizen Clearing'],
      [5, 'Onyx Clearing Account'],
    ],
  );
  assert.deepEqual(
    data.balances.map((b) => [b.label, b.amount]),
    [
      ['First Citizen Clearing', 0],
      ['Sezzle', 2220.16],
      ['Onyx', -105632.37],
      ['Undeposited fund', 45682.41],
    ],
  );
  assert.deepEqual(data.warnings, []);
  assert.ok(calls.some((u) => u.pathname.includes('/v3/company/9130/')));
  const gl = calls.find((u) => u.pathname.endsWith('GeneralLedger'));
  assert.equal(gl.searchParams.get('end_date'), '2026-12-11');
  assert.equal(gl.searchParams.get('accounting_method'), 'Accrual');

  const email = renderEmail(getClient('lxp'), data);
  assert.equal(email.subject, 'LXP- Weekly Work status _12.11.2026');
  assert.deepEqual(email.to, ['admin@clubhousedrops.com']);
  for (const s of ['Hi Cody,', '12/10/2026', '10/31/2026', 'Balance as of 12/11/2026', '$2,220.16', '$45,682.41', '$0<', 'Thank you,<br>GATP Solutions']) {
    assert.ok(email.html.includes(s), `missing ${s}`);
  }
});

test('edited values are validated and re-rendered', () => {
  const client = getClient('lxp');
  const { data, overrides } = cleanEdited(
    {
      asOf: '2026-12-11',
      tasks: [{ no: 1, label: 'Sezzle Payment Clearing', date: '2026-12-10' }],
      balances: [{ label: 'Sezzle', amount: '2220.16' }],
      to: 'a@b.com, c@d.com',
      cc: '',
      subject: 'Hello\r\nBcc: x@y.com',
    },
    client,
  );
  assert.deepEqual(overrides.to, ['a@b.com', 'c@d.com']);
  assert.equal(overrides.subject, 'Hello Bcc: x@y.com'); // no header injection
  const email = renderEmail(client, data, overrides);
  assert.ok(email.html.includes('12/10/2026'));
  assert.throws(() => cleanEdited({ asOf: '2026-12-11', to: 'not-an-email' }, client), /Bad email/);
  assert.throws(() => cleanEdited({ asOf: 'x' }, client), /asOf/);
});

test('helpers', () => {
  assert.equal(formatMoney(0), '$0');
  assert.equal(formatMoney(5583.48), '$5,583.48');
  assert.equal(formatMoney(-105632.37), '-$105,632.37');
  assert.equal(monthEnd('2026-02-10'), '2026-02-28');
  assert.equal(monthEnd('2026-10-29'), '2026-10-31');
  assert.equal(todayISO('Asia/Kolkata', new Date('2026-12-11T20:00:00Z')), '2026-12-12');
  const mime = buildMime({ to: ['a@b.com'], cc: [], subject: 'S', html: '<b>x</b>', text: 'x' });
  assert.match(mime, /To: a@b.com\r\n/);
  assert.match(mime, /multipart\/alternative/);
});

test('email settings come from environment variables when set', () => {
  const keys = ['LXP_EMAIL_TO', 'LXP_EMAIL_CC', 'LXP_EMAIL_SUBJECT', 'LXP_EMAIL_SIGNATURE'];
  Object.assign(process.env, {
    LXP_EMAIL_TO: 'cody@example.com; owner@example.com',
    LXP_EMAIL_CC: 'team@firm.com',
    LXP_EMAIL_SUBJECT: 'LXP Status {MM}/{DD}',
    LXP_EMAIL_SIGNATURE: 'Pooja Kasera\\nGATP Accounting',
  });
  try {
    const client = getClient('lxp');
    assert.deepEqual(client.email.to, ['cody@example.com', 'owner@example.com']);
    assert.deepEqual(client.email.cc, ['team@firm.com']);
    const email = renderEmail(client, { asOf: '2026-12-11', tasks: [], balances: [] });
    assert.equal(email.subject, 'LXP Status 12/11');
    assert.deepEqual(email.to, ['cody@example.com', 'owner@example.com']);
    assert.ok(email.html.includes('Pooja Kasera<br>GATP Accounting'));
    process.env.LXP_EMAIL_CC = 'none';
    assert.deepEqual(getClient('lxp').email.cc, []);
    process.env.LXP_EMAIL_TO = 'not-an-email';
    assert.throws(() => getClient('lxp'), /LXP_EMAIL_TO has an invalid email/);
  } finally {
    for (const k of keys) delete process.env[k];
  }
  assert.deepEqual(getClient('lxp').email.to, ['admin@clubhousedrops.com']); // falls back to config
});

test('positiveOnly ignores payouts; without it the latest entry counts', async () => {
  const { accountDate } = await import('../lib/reports.js');
  const txns = [
    { date: '2026-12-10', amount: 345.42 },
    { date: '2026-12-10', amount: -873.19 },
    { date: '2026-12-11', amount: -4270.8 },
  ];
  assert.equal(accountDate({ type: 'lastTxnDate', positiveOnly: true }, txns, '2026-12-15'), '2026-12-10');
  assert.equal(accountDate({ type: 'lastTxnDate' }, txns, '2026-12-15'), '2026-12-11');
  assert.equal(accountDate({ type: 'lastTxnDate', positiveOnly: true }, [{ date: '2026-12-11', amount: -5 }], '2026-12-15'), null);
});

test('negative balances get a NOTE; none when nothing is negative', async () => {
  const { buildNote } = await import('../lib/email.js');
  const client = getClient('lxp');
  const FC = 'Payment Processor Clearing Accounts:First Citizen Clearing Account';
  const ONYX = 'Payment Processor Clearing Accounts:Onyx Clearing Account';
  // figures from the 12/18/2026 email
  const data = {
    asOf: '2026-12-18',
    tasks: [
      { no: 4, label: 'First Citizen Clearing', date: '2026-12-12', accounts: [FC] },
      { no: 5, label: 'Onyx Clearing Account', date: '2026-12-03', accounts: [ONYX] },
    ],
    balances: [
      { label: 'First Citizen Clearing', amount: -37047.2, account: FC },
      { label: 'Sezzle', amount: 3378.04, account: 'x:Sezzle Clearing Account' },
      { label: 'Onyx', amount: -139572.61, account: ONYX },
      { label: 'Undeposited fund', amount: 223014.64, account: 'Undeposited Funds' },
    ],
  };
  assert.equal(
    buildNote(data),
    '1) Please note that the negative balance in the First Citizen Clearing account is due to deposits not being recorded after December 12, 2026. And similarly, the Onyx clearing account is negative due to deposits not being recorded after December 3, 2026.',
  );
  const email = renderEmail(client, data);
  assert.ok(email.html.includes('NOTE-<br>1) Please note'));
  assert.ok(email.html.indexOf('NOTE-') > email.html.indexOf('</table>'));
  assert.ok(email.html.indexOf('NOTE-') < email.html.indexOf('Thank you,'));
  assert.ok(email.text.includes('NOTE-'));

  // nothing negative -> no note at all
  const positive = { ...data, balances: data.balances.map((b) => ({ ...b, amount: Math.abs(b.amount) })) };
  assert.equal(buildNote(positive), '');
  assert.ok(!renderEmail(client, positive).html.includes('NOTE'));

  // a hand-written note replaces the automatic one; '' removes it
  assert.ok(renderEmail(client, data, { note: '1) Custom note.' }).html.includes('1) Custom note.'));
  assert.ok(!renderEmail(client, data, { note: '' }).html.includes('NOTE'));
});

test('greeting and intro can be switched off with "none"', () => {
  process.env.LXP_EMAIL_GREETING = 'none';
  process.env.LXP_EMAIL_INTRO = 'none';
  try {
    const html = renderEmail(getClient('lxp'), { asOf: '2026-12-18', tasks: [], balances: [] }).html;
    assert.ok(!html.includes('Hi Cody'));
    assert.ok(!html.includes('Please review'));
    assert.ok(!html.includes('<p></p>'));
  } finally {
    delete process.env.LXP_EMAIL_GREETING;
    delete process.env.LXP_EMAIL_INTRO;
  }
});
