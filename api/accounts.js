// GET /api/accounts?client=lxp -> the client's QuickBooks balance-sheet accounts,
// for the account pickers on the page.
import { requireUser } from '../lib/auth.js';
import { clientKeys, getClient } from '../lib/build-config.js';
import { realmFor } from '../lib/connections.js';
import { getAccessToken, qboClient } from '../lib/qbo.js';

const PROFIT_AND_LOSS = new Set(['Income', 'Expense', 'Cost of Goods Sold', 'Other Income', 'Other Expense']);
const ORDER = ['Bank', 'Other Current Asset', 'Accounts Receivable', 'Credit Card', 'Other Current Liability', 'Accounts Payable'];

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireUser(req, res)) return;
  try {
    const client = req.query.client || clientKeys()[0];
    getClient(client);
    const realmId = await realmFor(client);
    const qb = qboClient(realmId, await getAccessToken(realmId));
    const list = (await qb.query('select * from Account maxresults 1000')).QueryResponse?.Account ?? [];
    const rank = (t) => (ORDER.includes(t) ? ORDER.indexOf(t) : ORDER.length);
    const accounts = list
      .filter((a) => a.Active !== false && !PROFIT_AND_LOSS.has(a.AccountType))
      .map((a) => ({ name: a.FullyQualifiedName || a.Name, short: a.Name, type: a.AccountType, balance: Number(a.CurrentBalance || 0) }))
      .sort((a, b) => rank(a.type) - rank(b.type) || a.name.localeCompare(b.name));
    res.status(200).json({ accounts });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}
