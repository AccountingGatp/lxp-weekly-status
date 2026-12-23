// What goes in each client's email: the "Completed till" task rows and the
// clearing-account balance rows. Defaults come from config/clients.js; once
// someone saves changes on the page they are kept in the database and used for
// every email (including the scheduled Friday draft) until changed again.
import { getClient } from './build-config.js';
import { kvGet, kvSet, kvDel, hasStore } from './store.js';

// How a task row's date is worked out.
export const RULES = {
  positive: { type: 'lastTxnDate', positiveOnly: true, help: 'Last positive entry (clearing accounts: ignores payouts to the bank)' },
  last: { type: 'lastTxnDate', help: 'Last entry of any kind' },
  reconciled: { type: 'lastReconciled', reconRule: 'monthEnd', help: 'Last reconciled (statement month-end)' },
};

const LIMITS = { rows: 25, label: 80, account: 200, accountsPerTask: 6 };
const key = (clientKey) => `settings:${clientKey}`;

function ruleOf(t) {
  if (t.rule && RULES[t.rule]) return t.rule;
  if (t.type === 'lastReconciled') return 'reconciled';
  return t.positiveOnly ? 'positive' : 'last';
}

// Sign-off as set by config/env (used until someone saves one on the page).
const baseSignoff = (c) => ({ closing: c.email.closing || '', signature: c.email.signature || '' });

export function defaultSettings(clientKey) {
  const c = getClient(clientKey);
  return {
    signoff: baseSignoff(c),
    tasks: c.tasks.map((t) => ({ label: t.label, accounts: [...t.accounts], rule: ruleOf(t), enabled: t.enabled !== false })),
    balances: c.balances.map((b) => ({ label: b.label, account: b.account, enabled: b.enabled !== false })),
  };
}

export async function getSettings(clientKey) {
  const saved = await kvGet(key(clientKey));
  if (saved?.tasks && saved?.balances) {
    return { ...saved, signoff: saved.signoff || baseSignoff(getClient(clientKey)), source: 'saved' };
  }
  return { ...defaultSettings(clientKey), source: 'default' };
}

const text = (v, what, max) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw new Error(`${what} can't be empty`);
  if (s.length > max) throw new Error(`${what} is too long (max ${max} characters)`);
  return s;
};

export function validateSettings(body) {
  const tasks = Array.isArray(body?.tasks) ? body.tasks : [];
  const balances = Array.isArray(body?.balances) ? body.balances : [];
  if (tasks.length > LIMITS.rows || balances.length > LIMITS.rows) throw new Error(`At most ${LIMITS.rows} rows in each section`);
  const cleanTasks = tasks.map((t, i) => {
    const label = text(t.label, `Task row ${i + 1} name`, LIMITS.label);
    const accounts = (Array.isArray(t.accounts) ? t.accounts : [])
      .map((a) => text(a, `Account in "${label}"`, LIMITS.account))
      .filter((a, j, all) => all.indexOf(a) === j);
    if (!accounts.length) throw new Error(`"${label}" needs at least one QuickBooks account`);
    if (accounts.length > LIMITS.accountsPerTask) throw new Error(`"${label}" has too many accounts`);
    if (!RULES[t.rule]) throw new Error(`"${label}" has an unknown date rule`);
    return { label, accounts, rule: t.rule, enabled: t.enabled !== false };
  });
  const cleanBalances = balances.map((b, i) => {
    const label = text(b.label, `Balance row ${i + 1} name`, LIMITS.label);
    return { label, account: text(b.account, `Account for "${label}"`, LIMITS.account), enabled: b.enabled !== false };
  });
  if (!cleanTasks.some((t) => t.enabled) && !cleanBalances.some((b) => b.enabled)) {
    throw new Error('Turn on at least one row, or the email would be empty');
  }
  let signoff;
  if (body?.signoff) {
    const closing = String(body.signoff.closing ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.label);
    // keep line breaks in the name block (max 4 lines)
    const signature = String(body.signoff.signature ?? '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 4)
      .join('\n')
      .slice(0, 300);
    if (!closing && !signature) throw new Error('Sign-off can\'t be completely empty');
    signoff = { closing, signature };
  }
  return { tasks: cleanTasks, balances: cleanBalances, ...(signoff ? { signoff } : {}) };
}

// Client settings for building an email: sign-off saved on the page wins over env/config.
export async function clientForEmail(clientKey) {
  const c = getClient(clientKey);
  const s = await getSettings(clientKey);
  return { ...c, email: { ...c.email, ...(s.signoff || {}) } };
}

export async function saveSettings(clientKey, body, user) {
  if (!hasStore()) throw new Error('No database is connected, so settings can\'t be saved. Connect Neon in Vercel → Storage.');
  const clean = validateSettings(body);
  await kvSet(key(clientKey), { ...clean, updatedBy: user, updatedAt: new Date().toISOString() });
  return getSettings(clientKey);
}

export async function resetSettings(clientKey) {
  await kvDel(key(clientKey));
  return getSettings(clientKey);
}

// Turn a saved row into what the date logic needs.
export const taskDef = (row) => ({ ...RULES[row.rule], label: row.label, accounts: row.accounts });
