import { getClient, clientKeys, EMAIL_RE } from './build-config.js';
import { realmFor } from './connections.js';
import { getSettings, taskDef } from './settings.js';

export { getClient, clientKeys };
import { todayISO, addDays, isISODate } from './dates.js';
import { getAccessToken, qboClient } from './qbo.js';
import { balancesById, glTransactions, accountDate, combineDates, resolveAccount } from './reports.js';

// Pulls everything the email needs from QuickBooks for one client.
export async function buildStatus(clientKey, { today = todayISO() } = {}) {
  const client = getClient(clientKey);
  const realmId = await realmFor(clientKey);
  const settings = await getSettings(clientKey);

  const warnings = [];
  const qb = qboClient(realmId, await getAccessToken(realmId, warnings));
  const method = client.accountingMethod || 'Accrual';

  const accountList = (await qb.query('select * from Account maxresults 1000')).QueryResponse?.Account ?? [];
  const account = (name) => resolveAccount(accountList, name);

  // Clearing-account balances, as of today, from the Balance Sheet.
  const bs = await qb.report('BalanceSheet', { start_date: today, end_date: today, accounting_method: method });
  const bsAmounts = balancesById(bs);
  const balances = settings.balances.filter((b) => b.enabled).map((b) => {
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
  const rows = settings.tasks.filter((t) => t.enabled);
  for (const [i, row] of rows.entries()) {
    const task = { ...taskDef(row), no: i + 1 };
    const days = task.type === 'lastReconciled' ? client.reconLookbackDays || 240 : client.lookbackDays || 90;
    const perAccount = [];
    for (const name of task.accounts) {
      const a = account(name);
      const date = accountDate(task, await txns(a, days), today);
      perAccount.push({ account: a.FullyQualifiedName || a.Name, date });
      if (!date) {
        warnings.push(
          `${task.label}: no ${task.type === 'lastReconciled' ? 'reconciled ' : task.positiveOnly ? 'positive ' : ''}entries in "${a.Name}" in the last ${days} days.`,
        );
      }
    }
    tasks.push({
      no: tasks.length + 1, // always 1, 2, 3... in config order
      label: task.label,
      accounts: perAccount.map((p) => p.account),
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
const names = (v) => (Array.isArray(v) ? v : []).slice(0, 6).map((x) => String(x).slice(0, 200));

export function cleanEdited(body, client) {
  if (!isISODate(body.asOf)) throw new Error('asOf must be a date (YYYY-MM-DD)');
  const tasks = (body.tasks || []).map((t, i) => {
    if (t.date && !isISODate(t.date)) throw new Error(`Bad date for ${t.label}`);
    return { no: i + 1, label: String(t.label || '').slice(0, 120), date: t.date || null, accounts: names(t.accounts) };
  });
  const balances = (body.balances || []).map((b) => {
    const amount = Number(b.amount);
    if (!Number.isFinite(amount)) throw new Error(`Bad amount for ${b.label}`);
    return { label: String(b.label || '').slice(0, 120), amount, account: b.account ? String(b.account).slice(0, 200) : undefined };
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
      // null/absent = automatic note; a string (even '') = use exactly that
      note: body.note == null ? undefined : String(body.note).slice(0, 3000),
    },
  };
}
