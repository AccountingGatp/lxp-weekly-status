// Weekly run (schedule in vercel.json). Builds each scheduled client's email
// and saves it as a Gmail draft for review. Runs at most once per client per day.
import { isCron } from '../lib/auth.js';
import { buildStatus, getClient, clientKeys } from '../lib/build.js';
import { renderEmail } from '../lib/email.js';
import { clientForEmail } from '../lib/settings.js';
import { createDraft } from '../lib/gmail.js';
import { kvGet, kvSet, audit } from '../lib/store.js';
import { todayISO } from '../lib/dates.js';

export default async function handler(req, res) {
  if (!isCron(req)) return res.status(401).json({ error: 'Unauthorized' });
  const today = todayISO();
  const results = [];
  for (const key of clientKeys()) {
    const client = getClient(key);
    if (!client.schedule?.enabled) continue;
    const doneKey = `cron:draft:${key}:${today}`;
    try {
      if (await kvGet(doneKey)) {
        results.push({ client: key, skipped: 'draft already created today' });
        continue;
      }
      const data = await buildStatus(key, { today });
      const draft = await createDraft(renderEmail(await clientForEmail(key), data));
      await kvSet(doneKey, draft, 3 * 24 * 3600);
      await audit('scheduler', 'draft_created', { client: key });
      results.push({ client: key, draft, warnings: data.warnings });
    } catch (err) {
      console.error(key, err);
      results.push({ client: key, error: err.message });
      await audit('scheduler', 'draft_failed', { client: key, error: err.message });
    }
  }
  const failed = results.some((r) => r.error);
  res.status(failed ? 500 : 200).json({ today, results });
}
