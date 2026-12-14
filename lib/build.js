import clients from '../config/clients.js';
import { todayISO, addDays, isISODate } from './dates.js';
import { getAccessToken, qboClient } from './qbo.js';
import { balancesById, glTransactions, accountDate, combineDates, resolveAccount } from './reports.js';

const EMAIL_RE = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

// Email settings can be overridden per client with environment variables named
// <envPrefix>_EMAIL_TO, _CC, _SUBJECT, _GREETING, _INTRO, _CLOSING, _SIGNATURE
// (e.g. LXP_EMAIL_TO="a@x.com, b@y.com"). Environment variables win over config.
// Set a list variable to "none" to make it empty.
const EMAIL_ENV = {
  TO: 'to',
  CC: 'cc',
  SUBJECT: 'subject',
  GREETING: 'greeting',
  INTRO: 'intro',
  CLOSING: 'closing',
  SIGNATURE: 'signature',
};

function emailFromEnv(client) {
  const prefix = client.envPrefix;
  const email = { ...client.email };
  if (!prefix) return email;
  for (const [suffix, field] of Object.entries(EMAIL_ENV)) {
    const name = `${prefix}_EMAIL_${suffix}`;
    const raw = process.env[name];
    if (raw == null || raw.trim() === '') continue;
    if (field === 'to' || field === 'cc') {
      const list = raw.trim().toLowerCase() === 'none' ? [] : raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      const bad = list.find((s) => !EMAIL_RE.test(s));
      if (bad) throw new Error(`${name} has an invalid email address: ${bad}`);
      email[field] = list;
    } else {
      email[field] = raw.replace(/\\n/g, '\n').trim();
    }
  }
  if (!email.to?.length) throw new Error(`No recipient set. Add ${prefix || 'the client'}_EMAIL_TO.`);
  return email;
}

export function getClient(key) {
  const client = clients[key];
  if (!client) throw new Error(`Unknown client "${key}". Configured: ${Object.keys(clients).join(', ')}`);
  return { ...client, email: emailFromEnv(client) };
}

export const clientKeys = () => Object.keys(clients);

// Pulls everything the email needs from QuickBooks for one client.
export async function buildStatus(clientKey, { today = todayISO() } = {}) {
  const client = getClient(clientKey);
  const realmId = process.env[client.realmIdEnv];
  if (!realmId) throw new Error(`Missing environment variable ${client.realmIdEnv} (QuickBooks company id)`);

  const warnings = [];
  const qb = qboClient(realmId, await getAccessToken(realmId, warnings));
  const method = client.accountingMethod || 'Accrual';

  const accountList = (await qb.query('select * from Account maxresults 1000')).QueryResponse?.Account ?? [];
  const account = (name) => resolveAccount(accountList, name);

  // Clearing-account balances, as of today, from the Balance Sheet.
  const bs = await qb.report('BalanceSheet', { start_date: today, end_date: today, accounting_method: method });
  const bsAmounts = balancesById(bs);
  const balances = client.balances.map((b) => {
    const a = account(b.account);
    let amount = bsAmounts.get(String(a.Id));
    if (amount === undefined) {
      amount = Number(a.CurrentBalance || 0);
      warnings.push(`"${a.Name}" is not on the Balance Sheet; used its current balance instead.`);
    }
    return { label: b.label, account: a.FullyQualifiedName || a.Name, amount };
  });

  // "Completed till" dates from each account's General Ledger.
  const glCache = new Map();
  async function txns(a, days) {
    const key = `${a.Id}:${days}`;
    if (!glCache.has(key)) {
      const report = await qb.report('GeneralLedger', {
        account: a.Id,
        start_date: addDays(today, -days),
        end_date: today,
        accounting_method: method,
        columns: 'tx_date,txn_type,doc_num,name,memo,subt_nat_amount,is_cleared',
      });
      glCache.set(key, glTransactions(report));
    }
    return glCache.get(key);
  }

  const tasks = [];
  for (const task of client.tasks) {
    const days = task.type === 'lastReconciled' ? client.reconLookbackDays || 240 : client.lookbackDays || 90;
    const perAccount = [];
    for (const name of task.accounts) {
      const a = account(name);
      const date = accountDate(task, await txns(a, days), today);
      perAccount.push({ account: a.FullyQualifiedName || a.Name, date });
      if (!date) {
        warnings.push(
          `${task.label}: no ${task.type === 'lastReconciled' ? 'reconciled ' : ''}transactions in "${a.Name}" in the last ${days} days.`,
        );
      }
    }
    tasks.push({
      no: task.no,
      label: task.label,
      date: combineDates(
        perAccount.map((p) => p.date),
        task.combine,
      ),
      detail: perAccount,
    });
  }

  return { client: clientKey, clientName: client.name, asOf: today, tasks, balances, warnings };
}

// Validates edited values coming back from the review page.
export function cleanEdited(body, client) {
  if (!isISODate(body.asOf)) throw new Error('asOf must be a date (YYYY-MM-DD)');
  const tasks = (body.tasks || []).map((t) => {
    if (t.date && !isISODate(t.date)) throw new Error(`Bad date for ${t.label}`);
    return { no: String(t.no ?? '').slice(0, 5), label: String(t.label || '').slice(0, 120), date: t.date || null };
  });
  const balances = (body.balances || []).map((b) => {
    const amount = Number(b.amount);
    if (!Number.isFinite(amount)) throw new Error(`Bad amount for ${b.label}`);
    return { label: String(b.label || '').slice(0, 120), amount };
  });
  const emails = (list) =>
    (Array.isArray(list) ? list : String(list || '').split(','))
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        if (!EMAIL_RE.test(s)) throw new Error(`Bad email address: ${s}`);
        return s;
      });
  const to = body.to != null ? emails(body.to) : client.email.to;
  if (!to.length) throw new Error('At least one recipient is needed');
  return {
    data: { asOf: body.asOf, tasks, balances },
    overrides: {
      to,
      cc: body.cc != null ? emails(body.cc) : client.email.cc,
      subject: body.subject ? String(body.subject).replace(/[\r\n]+/g, ' ').slice(0, 200) : undefined,
    },
  };
}
