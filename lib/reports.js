// Pure helpers for reading QuickBooks report JSON. No network here.
import { isISODate, monthEnd } from './dates.js';

export const num = (v) => (v === '' || v == null ? 0 : Number(String(v).replace(/,/g, '')));

// Balance Sheet: account id -> amount in the last (Total) column.
// Accounts that have sub-accounts appear as sections; their total comes from
// the section summary.
export function balancesById(report) {
  const out = new Map();
  const visit = (rowsObj) => {
    for (const row of rowsObj?.Row ?? []) {
      if (row.Rows || row.Header) {
        visit(row.Rows);
        const h = row.Header?.ColData;
        const s = row.Summary?.ColData;
        if (h?.[0]?.id && s && !out.has(String(h[0].id))) out.set(String(h[0].id), num(s[s.length - 1]?.value));
      } else if (row.ColData?.[0]?.id) {
        out.set(String(row.ColData[0].id), num(row.ColData[row.ColData.length - 1]?.value));
      }
    }
  };
  visit(report?.Rows);
  return out;
}

function colIndex(report, key, title) {
  const cols = report?.Columns?.Column ?? [];
  let i = cols.findIndex((c) => (c.MetaData || []).some((m) => m.Name === 'ColKey' && m.Value === key));
  if (i < 0 && title) i = cols.findIndex((c) => (c.ColTitle || '').trim().toLowerCase() === title.toLowerCase());
  return i;
}

// General Ledger rows -> [{date, type, amount, cleared}]. Rows without a real
// date (beginning balance, totals) are skipped.
export function glTransactions(report) {
  const di = colIndex(report, 'tx_date', 'Date');
  if (di < 0) throw new Error('General Ledger report has no date column');
  const ti = colIndex(report, 'txn_type', 'Transaction Type');
  const ai = colIndex(report, 'subt_nat_amount', 'Amount');
  const ci = colIndex(report, 'is_cleared', 'Clr');
  const out = [];
  const visit = (rowsObj) => {
    for (const row of rowsObj?.Row ?? []) {
      if (row.Rows) visit(row.Rows);
      else if (row.ColData) {
        const date = row.ColData[di]?.value;
        if (!isISODate(date)) continue;
        out.push({
          date,
          type: ti >= 0 ? row.ColData[ti]?.value || '' : '',
          amount: ai >= 0 ? num(row.ColData[ai]?.value) : null,
          cleared: ci >= 0 ? row.ColData[ci]?.value || '' : '',
        });
      }
    }
  };
  visit(report?.Rows);
  return out;
}

const maxDate = (dates) => dates.reduce((a, b) => (a === null || b > a ? b : a), null);

// One account's "done till" date for a task.
export function accountDate(task, txns, today) {
  let inRange = txns.filter((t) => t.date <= today);
  // positiveOnly: only entries with a positive amount count (e.g. sales recorded
  // into a clearing account); payouts out to the bank (negative) are ignored.
  if (task.positiveOnly) inRange = inRange.filter((t) => typeof t.amount === 'number' && t.amount > 0);
  if (task.type === 'lastTxnDate') return maxDate(inRange.map((t) => t.date));
  if (task.type === 'lastReconciled') {
    const d = maxDate(inRange.filter((t) => t.cleared === 'R').map((t) => t.date));
    if (!d || task.reconRule !== 'monthEnd') return d;
    const end = monthEnd(d);
    return end <= today ? end : d;
  }
  throw new Error(`Unknown task type "${task.type}"`);
}

// Combine per-account dates into the task date.
export function combineDates(dates, how = 'min') {
  const real = dates.filter(Boolean);
  if (!real.length) return null;
  return how === 'max' ? maxDate(real) : real.reduce((a, b) => (b < a ? b : a));
}

// Find a QuickBooks account by name or full path.
export function resolveAccount(accounts, wanted) {
  const w = wanted.trim().toLowerCase();
  const byFull = accounts.filter((a) => (a.FullyQualifiedName || '').trim().toLowerCase() === w);
  if (byFull.length === 1) return byFull[0];
  const byName = accounts.filter((a) => (a.Name || '').trim().toLowerCase() === w);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(
      `More than one QuickBooks account is named "${wanted}". Use the full path in config: ${byName
        .map((a) => a.FullyQualifiedName)
        .join(' | ')}`,
    );
  }
  const near = accounts
    .filter((a) => w.split(/\s+/).some((word) => word.length > 3 && (a.Name || '').toLowerCase().includes(word)))
    .slice(0, 6)
    .map((a) => a.FullyQualifiedName || a.Name);
  throw new Error(`QuickBooks account "${wanted}" not found.${near.length ? ` Similar: ${near.join(' | ')}` : ''}`);
}
