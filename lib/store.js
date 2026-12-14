// Tiny key-value store on Upstash Redis (Vercel Marketplace "Upstash for Redis").
// QuickBooks rotates its refresh token, so it has to be saved somewhere that
// survives between serverless runs. Without a store, env tokens are used as-is.

const creds = () => ({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

export const hasStore = () => Boolean(creds().url && creds().token);

async function command(args) {
  const { url, token } = creds();
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`KV store error: ${j.error || r.status}`);
  return j.result;
}

export async function kvGet(key) {
  if (!hasStore()) return null;
  const v = await command(['GET', key]);
  return v == null ? null : JSON.parse(v);
}

export async function kvSet(key, value, ttlSeconds) {
  if (!hasStore()) return false;
  const args = ['SET', key, JSON.stringify(value)];
  if (ttlSeconds) args.push('EX', String(ttlSeconds));
  await command(args);
  return true;
}

// Activity log: newest first, last 200 entries. Also written to Vercel logs.
export async function audit(email, action, detail = {}) {
  const entry = { at: new Date().toISOString(), email, action, ...detail };
  console.log('[audit]', JSON.stringify(entry));
  if (!hasStore()) return;
  try {
    await command(['LPUSH', 'audit', JSON.stringify(entry)]);
    await command(['LTRIM', 'audit', '0', '199']);
  } catch (err) {
    console.error('audit write failed', err.message);
  }
}

export async function auditList(n = 50) {
  if (!hasStore()) return [];
  const rows = await command(['LRANGE', 'audit', '0', String(n - 1)]);
  return (rows || []).map((r) => JSON.parse(r));
}
