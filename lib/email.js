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

// data: { asOf, tasks: [{no, label, date}], balances: [{label, amount}] }
export function renderEmail(client, data, overrides = {}) {
  const e = client.email;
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
<p>${escBr(e.greeting)}</p>
<p>${escBr(e.intro)}</p>
<table style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:13px;min-width:560px">
<tr><td style="${th}">Sr. No.</td><td style="${th}">Task</td><td style="${th}${c}">Categorized/Completed Till</td></tr>
${taskRows}
<tr><td style="${td}">&nbsp;</td><td style="${td}"></td><td style="${td}"></td></tr>
<tr><td style="${th}" colspan="2">Clearing Accounts</td><td style="${th}${c}">Balance as of ${esc(toUS(data.asOf))}</td></tr>
${balanceRows}
</table>
<p>${escBr(e.closing)}<br>${escBr(e.signature)}</p>
</div>`;

  const text = [
    e.greeting,
    '',
    e.intro,
    '',
    'Sr. No. | Task | Categorized/Completed Till',
    ...data.tasks.map((t) => `${t.no} | ${t.label} | ${toUS(t.date) || 'N/A'}`),
    '',
    `Clearing Accounts | Balance as of ${toUS(data.asOf)}`,
    ...data.balances.map((b) => `${b.label} | ${formatMoney(b.amount)}`),
    '',
    e.closing,
    e.signature,
  ].join('\n');

  return {
    to: overrides.to || e.to,
    cc: overrides.cc || e.cc || [],
    subject,
    html,
    text,
  };
}
