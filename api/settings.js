// GET  /api/settings?client=lxp -> rows used in the email (saved or default)
// POST /api/settings { client, tasks, balances }  -> save
// POST /api/settings { client, reset: true }      -> back to defaults
import { requireUser } from '../lib/auth.js';
import { getSettings, saveSettings, resetSettings, RULES } from '../lib/settings.js';
import { clientKeys, getClient } from '../lib/build-config.js';
import { audit } from '../lib/store.js';

const rules = Object.entries(RULES).map(([value, r]) => ({ value, label: r.help }));

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const user = requireUser(req, res);
  if (!user) return;
  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const client = body.client || clientKeys()[0];
      getClient(client);
      const settings = body.reset ? await resetSettings(client) : await saveSettings(client, body, user);
      const on = (rows) => rows.filter((r) => r.enabled).map((r) => r.label);
      await audit(user, body.reset ? 'settings_reset' : 'settings_changed', {
        client,
        rows: [...on(settings.tasks), ...on(settings.balances)].join(', ').slice(0, 300),
      });
      return res.status(200).json({ ...settings, rules });
    }
    const client = req.query.client || clientKeys()[0];
    getClient(client);
    res.status(200).json({ ...(await getSettings(client)), rules });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}
