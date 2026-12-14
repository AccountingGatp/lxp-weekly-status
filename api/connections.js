// GET  /api/connections?client=lxp  -> QuickBooks + Gmail status (any signed-in user)
// POST /api/connections { action: "disconnect", service: "quickbooks"|"gmail", client } (admins)
import { requireUser } from '../lib/auth.js';
import { connectionStatus, disconnect } from '../lib/connections.js';
import { clientKeys, getClient } from '../lib/build-config.js';
import { hasStore, audit } from '../lib/store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const isPost = req.method === 'POST';
  const user = requireUser(req, res, { admin: isPost });
  if (!user) return;
  try {
    if (isPost) {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      if (body.action !== 'disconnect') return res.status(400).json({ error: 'Unknown action' });
      const client = body.client || clientKeys()[0];
      getClient(client);
      await disconnect(body.service, client);
      await audit(user, `${body.service}_disconnected`, { client });
      return res.status(200).json({ ...(await connectionStatus(client)), database: hasStore() });
    }
    const client = req.query.client || clientKeys()[0];
    getClient(client);
    res.status(200).json({ ...(await connectionStatus(client)), database: hasStore() });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message });
  }
}
