// Small persistent store for: the QuickBooks/Gmail tokens (QuickBooks rotates
// its refresh token, so the newest one must survive between serverless runs),
// once-a-day markers for the scheduled run, and the activity log.
//
// Backends, in order of preference:
//   1. Neon Postgres  - DATABASE_URL (or POSTGRES_URL), set by Vercel's Neon integration
//   2. Upstash Redis  - KV_REST_API_URL + KV_REST_API_TOKEN
//   3. none           - tokens come only from env vars; nothing is saved
import { neon } from '@neondatabase/serverless';

const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL;
const redis = () => ({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

let testSql = null;
// Tests pass an in-memory Postgres here: fn(text, params) -> rows.
export function _useSqlForTests(fn) {
  testSql = fn;
  schemaReady = null;
}

export function storeKind() {
  if (testSql || dbUrl()) return 'neon';
  const r = redis();
  return r.url && r.token ? 'redis' : 'none';
}
export const hasStore = () => storeKind() !== 'none';

// ---- Neon -------------------------------------------------------------------

let client = null;
let clientUrl = null;
function sql(text, params = []) {
  if (testSql) return testSql(text, params);
  if (!client || clientUrl !== dbUrl()) {
    client = neon(dbUrl());
    clientUrl = dbUrl();
  }
  return client.query(text, params);
}

let schemaReady = null;
function ensureSchema() {
  schemaReady ??= (async () => {
    await sql(`CREATE TABLE IF NOT EXISTS app_kv (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await sql(`CREATE TABLE IF NOT EXISTS audit_log (
      id bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      email text,
      action text NOT NULL,
      detail jsonb NOT NULL DEFAULT '{}'::jsonb
    )`);
    await sql('CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at DESC)');
  })().catch((err) => {
    schemaReady = null; // retry on the next call
    throw err;
  });
  return schemaReady;
}

const neonStore = {
  async get(key) {
    await ensureSchema();
    const rows = await sql('SELECT value, expires_at FROM app_kv WHERE key = $1', [key]);
    const row = rows[0];
    if (!row) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
    // Values are stored wrapped as {"v": ...} so plain strings round-trip safely.
    const stored = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
    return stored?.v ?? null;
  },
  async set(key, value, ttlSeconds) {
    await ensureSchema();
    const expires = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000).toISOString() : null;
    await sql(
      `INSERT INTO app_kv (key, value, expires_at, updated_at) VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at, updated_at = now()`,
      [key, JSON.stringify({ v: value }), expires],
    );
  },
  async del(key) {
    await ensureSchema();
    await sql('DELETE FROM app_kv WHERE key = $1', [key]);
  },
  async audit(entry) {
    await ensureSchema();
    const { at, email, action, ...detail } = entry;
    await sql('INSERT INTO audit_log (at, email, action, detail) VALUES ($1, $2, $3, $4::jsonb)', [
      at,
      email,
      action,
      JSON.stringify(detail),
    ]);
  },
  async auditList(n) {
    await ensureSchema();
    const rows = await sql('SELECT at, email, action, detail FROM audit_log ORDER BY id DESC LIMIT $1', [n]);
    return rows.map((r) => ({
      at: new Date(r.at).toISOString(),
      email: r.email,
      action: r.action,
      ...(typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail || {}),
    }));
  },
};

// ---- Upstash Redis ------------------------------------------------------------

async function redisCommand(args) {
  const { url, token } = redis();
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Redis error: ${j.error || r.status}`);
  return j.result;
}

const redisStore = {
  async get(key) {
    const v = await redisCommand(['GET', key]);
    return v == null ? null : JSON.parse(v);
  },
  async set(key, value, ttlSeconds) {
    const args = ['SET', key, JSON.stringify(value)];
    if (ttlSeconds) args.push('EX', String(ttlSeconds));
    await redisCommand(args);
  },
  async del(key) {
    await redisCommand(['DEL', key]);
  },
  async audit(entry) {
    await redisCommand(['LPUSH', 'audit', JSON.stringify(entry)]);
    await redisCommand(['LTRIM', 'audit', '0', '199']);
  },
  async auditList(n) {
    const rows = await redisCommand(['LRANGE', 'audit', '0', String(n - 1)]);
    return (rows || []).map((r) => JSON.parse(r));
  },
};

const backend = () => ({ neon: neonStore, redis: redisStore })[storeKind()] || null;

// ---- public API ------------------------------------------------------------------

export async function kvGet(key) {
  const b = backend();
  return b ? b.get(key) : null;
}

export async function kvSet(key, value, ttlSeconds) {
  const b = backend();
  if (!b) return false;
  await b.set(key, value, ttlSeconds);
  return true;
}

export async function kvDel(key) {
  const b = backend();
  if (b) await b.del(key);
}

// Activity log. Always also written to the Vercel logs. A failed write never
// blocks the action being logged.
export async function audit(email, action, detail = {}) {
  const entry = { at: new Date().toISOString(), email, action, ...detail };
  console.log('[audit]', JSON.stringify(entry));
  const b = backend();
  if (!b) return;
  try {
    await b.audit(entry);
  } catch (err) {
    console.error('audit write failed', err.message);
  }
}

export async function auditList(n = 50) {
  const b = backend();
  return b ? b.auditList(n) : [];
}
