// Runs the Neon (Postgres) store against an in-memory Postgres, so the SQL is
// checked for real: table creation, upsert, expiry, and the activity log.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { _useSqlForTests, storeKind, kvGet, kvSet, audit, auditList } from '../lib/store.js';

let pool;

before(async () => {
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  pool = new Pool();
  _useSqlForTests(async (text, params) => (await pool.query(text, params)).rows);
});
after(async () => {
  _useSqlForTests(null);
  await pool.end();
});

test('Neon store is chosen and creates its tables on first use', async () => {
  assert.equal(storeKind(), 'neon');
  assert.equal(await kvGet('missing'), null);
});

test('values are saved, replaced (token rotation) and read back', async () => {
  await kvSet('qb:tokens:9130', { refresh_token: 'first', access_token: 'a', expires_at: 1 });
  assert.equal((await kvGet('qb:tokens:9130')).refresh_token, 'first');
  await kvSet('qb:tokens:9130', { refresh_token: 'rotated', access_token: 'b', expires_at: 2 });
  assert.deepEqual(await kvGet('qb:tokens:9130'), { refresh_token: 'rotated', access_token: 'b', expires_at: 2 });
  await kvSet('google:refresh_token', 'g-token');
  assert.equal(await kvGet('google:refresh_token'), 'g-token');
});

test('expiring values disappear after their time', async () => {
  await kvSet('cron:draft:lxp:2026-12-18', { draftId: 'r1' }, 60);
  assert.deepEqual(await kvGet('cron:draft:lxp:2026-12-18'), { draftId: 'r1' });
  const realNow = Date.now;
  Date.now = () => realNow() + 61 * 1000;
  try {
    assert.equal(await kvGet('cron:draft:lxp:2026-12-18'), null);
  } finally {
    Date.now = realNow;
  }
});

test('activity log keeps details, newest first', async () => {
  await audit('admin@firm.com', 'login');
  await audit('admin@firm.com', 'draft_created', { client: 'lxp', to: ['admin@clubhousedrops.com'], subject: 'S' });
  const rows = await auditList(10);
  assert.equal(rows[0].action, 'draft_created');
  assert.deepEqual(rows[0].to, ['admin@clubhousedrops.com']);
  assert.equal(rows[0].client, 'lxp');
  assert.equal(rows[1].action, 'login');
  assert.match(rows[0].at, /^\d{4}-\d{2}-\d{2}T/);
});
