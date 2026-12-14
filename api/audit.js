// Recent activity (sign-ins, fetches, drafts, connections). Admins only.
import { requireUser } from '../lib/auth.js';
import { auditList, hasStore } from '../lib/store.js';

export default async function handler(req, res) {
  if (!requireUser(req, res, { admin: true })) return;
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ entries: await auditList(50), stored: hasStore() });
}
