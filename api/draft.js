// POST /api/draft  { client, asOf, tasks, balances, to, cc, subject, preview? }
// Re-renders the email from the (possibly edited) values. With preview: true it
// only returns the email; otherwise it saves a Gmail draft. It never sends.
import { requireUser } from '../lib/auth.js';
import { getClient, cleanEdited } from '../lib/build.js';
import { renderEmail } from '../lib/email.js';
import { clientForEmail } from '../lib/settings.js';
import { createDraft } from '../lib/gmail.js';
import { audit } from '../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  const user = requireUser(req, res);
  if (!user) return;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    getClient(body.client);
    const client = await clientForEmail(body.client);
    const { data, overrides } = cleanEdited(body, client);
    const email = renderEmail(client, data, overrides);
    if (body.preview) return res.status(200).json({ email });
    const draft = await createDraft(email);
    await audit(user, 'draft_created', { client: body.client, to: email.to, cc: email.cc, subject: email.subject });
    res.status(200).json({ email, draft });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message });
  }
}
