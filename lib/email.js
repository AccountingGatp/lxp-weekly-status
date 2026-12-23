import { toUS, fillDateTemplate } from './dates.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Escape, keeping line breaks from multi-line settings (e.g. a two-line signature).
const escBr = (s) => esc(s).replace(/\r?\n/g, '<br>');

export function formatMoney(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) < 0.005) return '$0';
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? '-' : ''}$${s}`;
}

const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

// NOTE for negative balances, worded like the team's own emails. Each negative
// account is matched to the task row that reads the same QuickBooks account, and
// that row's "completed till" date says from when deposits are missing.
// No negative balance -> no note.
export function buildNote(data) {
  const negative = (data.balances || []).filter((b) => Number(b.amount) <= -0.005);
  if (!negative.length) return '';
  const parts = negative.map((b, i) => {
    const task = (data.tasks || []).find((t) => b.account && (t.accounts || []).includes(b.account));
    const name = /clearing/i.test(b.label) ? b.label : `${b.label} clearing`;
    const why = task?.date ? `deposits not being recorded after ${longDate(task.date)}` : 'deposits not yet being recorded';
    return i === 0
      ? `Please note that the negative balance in the ${name} account is due to ${why}.`
      : `And similarly, the ${name} account is negative due to ${why}.`;
  });
  return `1) ${parts.join(' ')}`;
}

// data: { asOf, tasks: [{no, label, date, accounts}], balances: [{label, amount, account}] }
// overrides.note: text to use instead of the automatic note ('' = no note).
export function renderEmail(client, data, overrides = {}) {
  const e = client.email;
  const note = overrides.note !== undefined ? String(overrides.note).trim() : buildNote(data);
  const subject = overrides.subject || fillDateTemplate(e.subject, data.asOf);
  const td = 'border:1px solid #000;padding:2px 6px;';
  const th = `${td}font-weight:bold;`;
  const c = 'text-align:center;';

  const taskRows = data.tasks
    .map(
      (t) =>
        `<tr><td style="${td}${c}">${esc(t.no)}</td><td style="${td}">${esc(t.label)}</td><td style="${td}${c}">${esc(
          toUS(t.date) || 'N/A',
        )}</td></tr>`,
    )
    .join('');
  const balanceRows = data.balances
    .map(
      (b) =>
        `<tr><td style="${td}"></td><td style="${td}">${esc(b.label)}</td><td style="${td}${c}">${esc(
          formatMoney(b.amount),
        )}</td></tr>`,
    )
    .join('');

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#000">
${e.greeting ? `<p>${escBr(e.greeting)}</p>` : ''}
${e.intro ? `<p>${escBr(e.intro)}</p>` : ''}
<table style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:13px;min-width:560px">
<tr><td style="${th}">Sr. No.</td><td style="${th}">Task</td><td style="${th}${c}">Categorized/Completed Till</td></tr>
${taskRows}
<tr><td style="${td}">&nbsp;</td><td style="${td}"></td><td style="${td}"></td></tr>
<tr><td style="${th}" colspan="2">Clearing Accounts</td><td style="${th}${c}">Balance as of ${esc(toUS(data.asOf))}</td></tr>
${balanceRows}
</table>
${note ? `<p>NOTE-<br>${escBr(note)}</p>` : ''}
<p>${escBr(e.closing)}<br>${escBr(e.signature)}</p>
</div>`;

  const text = [
    ...(e.greeting ? [e.greeting, ''] : []),
    ...(e.intro ? [e.intro, ''] : []),
    'Sr. No. | Task | Categorized/Completed Till',
    ...data.tasks.map((t) => `${t.no} | ${t.label} | ${toUS(t.date) || 'N/A'}`),
    '',
    `Clearing Accounts | Balance as of ${toUS(data.asOf)}`,
    ...data.balances.map((b) => `${b.label} | ${formatMoney(b.amount)}`),
    '',
    ...(note ? ['NOTE-', note, ''] : []),
    e.closing,
    e.signature,
  ].join('\n');

  return {
    to: overrides.to || e.to,
    cc: overrides.cc || e.cc || [],
    subject,
    note,
    html,
    text,
  };
}
