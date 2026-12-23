// GET /api/status?client=lxp -> numbers from QuickBooks + rendered email preview.
import { requireUser } from '../lib/auth.js';
import { buildStatus, getClient, clientKeys } from '../lib/build.js';
import { renderEmail } from '../lib/email.js';
import { clientForEmail } from '../lib/settings.js';
import { audit } from '../lib/store.js';

export default async function handler(req, res) {
  const email = requireUser(req, res);
  if (!email) return;
  res.setHeader('Cache-Control', 'no-store');
  const key = req.query.client || clientKeys()[0];
  try {
    const data = await buildStatus(key);
    await audit(email, 'fetch', { client: key });
    res.status(200).json({ ...data, email: renderEmail(await clientForEmail(key), data) });
  } catch (err) {
    console.error(err);
    await audit(email, 'fetch_failed', { client: key, error: err.message });
    res.status(500).json({ error: err.message });
  }
}
