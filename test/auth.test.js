import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setSession, currentUser, requireUser, isAdmin, makeState, readState } from '../lib/auth.js';

const realFetch = globalThis.fetch;

function fakeRes() {
  const r = { code: 200, headers: {}, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  r.send = (b) => ((r.body = b), r);
  r.setHeader = (k, v) => ((r.headers[k.toLowerCase()] = v), r);
  r.writeHead = (c, h = {}) => {
    r.code = c;
    for (const [k, v] of Object.entries(h)) r.headers[k.toLowerCase()] = v;
    return r;
  };
  r.end = () => r;
  return r;
}
const cookieFrom = (res) => res.headers['set-cookie'].split(';')[0];
const req = (o = {}) => ({ method: 'GET', headers: { host: 'app.test' }, query: {}, ...o });

function loginCookie(email) {
  const res = fakeRes();
  setSession(res, email);
  return cookieFrom(res);
}

before(() => {
  Object.assign(process.env, {
    SESSION_SECRET: 'x'.repeat(40),
    ALLOWED_EMAILS: 'pooja@firm.com, Admin@Firm.com, @partner.com',
    ADMIN_EMAILS: 'admin@firm.com',
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'csec',
  });
  delete process.env.KV_REST_API_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
});
after(() => {
  globalThis.fetch = realFetch;
});

test('session cookie is HttpOnly, Secure and recognised', () => {
  const res = fakeRes();
  setSession(res, 'pooja@firm.com');
  assert.match(res.headers['set-cookie'], /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(currentUser(req({ headers: { cookie: cookieFrom(res) } })), 'pooja@firm.com');
});

test('tampered, forged or expired cookies are rejected', () => {
  const good = loginCookie('pooja@firm.com');
  const [name, value] = good.split('=');
  const [payload, sig] = decodeURIComponent(value).split('.');
  const otherPayload = Buffer.from(JSON.stringify({ email: 'admin@firm.com', exp: Date.now() + 1e7 })).toString('base64url');
  assert.equal(currentUser(req({ headers: { cookie: `${name}=${otherPayload}.${sig}` } })), null);
  assert.equal(currentUser(req({ headers: { cookie: `${name}=${payload}.AAAA` } })), null);
  assert.equal(currentUser(req({ headers: { cookie: 'ws_session=garbage' } })), null);
  const realNow = Date.now;
  Date.now = () => realNow() + 13 * 3600 * 1000;
  try {
    assert.equal(currentUser(req({ headers: { cookie: good } })), null);
  } finally {
    Date.now = realNow;
  }
});

test('removing someone from ALLOWED_EMAILS locks them out immediately', () => {
  const cookie = loginCookie('pooja@firm.com');
  const saved = process.env.ALLOWED_EMAILS;
  process.env.ALLOWED_EMAILS = 'admin@firm.com';
  try {
    assert.equal(currentUser(req({ headers: { cookie } })), null);
  } finally {
    process.env.ALLOWED_EMAILS = saved;
  }
});

test('domain entries, case-insensitivity and admin rules', () => {
  assert.equal(currentUser(req({ headers: { cookie: loginCookie('anyone@partner.com') } })), 'anyone@partner.com');
  assert.equal(currentUser(req({ headers: { cookie: loginCookie('x@notpartner.com') } })), null);
  assert.equal(isAdmin('ADMIN@firm.com'), true);
  assert.equal(isAdmin('pooja@firm.com'), false);
});

test('requireUser: 401 signed out, 403 non-admin, 415 non-JSON POST', () => {
  let res = fakeRes();
  assert.equal(requireUser(req(), res), null);
  assert.equal(res.code, 401);
  res = fakeRes();
  assert.equal(requireUser(req({ headers: { cookie: loginCookie('pooja@firm.com') } }), res, { admin: true }), null);
  assert.equal(res.code, 403);
  res = fakeRes();
  const post = req({ method: 'POST', headers: { cookie: loginCookie('pooja@firm.com'), 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(requireUser(post, res), null);
  assert.equal(res.code, 415);
  res = fakeRes();
  post.headers['content-type'] = 'application/json';
  assert.equal(requireUser(post, res), 'pooja@firm.com');
});

test('OAuth state is bound to its purpose', () => {
  const s = makeState('login');
  assert.ok(readState(s, 'login'));
  assert.equal(readState(s, 'qb'), null);
  assert.equal(readState('nonsense', 'login'), null);
  assert.equal(readState(makeState('qb', { client: 'lxp' }), 'qb').client, 'lxp');
});

function idToken(claims) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'RS256' })}.${b(claims)}.sig`;
}

async function signIn(claims) {
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://oauth2.googleapis.com/token');
    return new Response(JSON.stringify({ access_token: 'a', id_token: idToken(claims) }));
  };
  const res = fakeRes();
  await (await import('../api/auth/callback.js')).default(req({ query: { code: 'c', state: makeState('login') } }), res);
  return res;
}

const base = { iss: 'https://accounts.google.com', aud: 'cid', exp: Math.floor(Date.now() / 1000) + 600, email_verified: true };

test('Google sign-in: approved email gets a session, others are refused', async () => {
  let res = await signIn({ ...base, email: 'Pooja@firm.com' });
  assert.equal(res.code, 302);
  assert.equal(currentUser(req({ headers: { cookie: cookieFrom(res) } })), 'pooja@firm.com');

  res = await signIn({ ...base, email: 'stranger@gmail.com' });
  assert.equal(res.code, 403);
  assert.equal(res.headers['set-cookie'], undefined);

  res = await signIn({ ...base, email: 'pooja@firm.com', email_verified: false });
  assert.equal(res.code, 403);

  res = await signIn({ ...base, email: 'pooja@firm.com', aud: 'someone-elses-app' });
  assert.equal(res.code, 500);
  assert.equal(res.headers['set-cookie'], undefined);
});

test('protected endpoints refuse anonymous and non-admin callers', async () => {
  const run = async (path, r) => {
    const res = fakeRes();
    await (await import(path)).default(r, res);
    return res;
  };
  assert.equal((await run('../api/status.js', req())).code, 401);
  assert.equal((await run('../api/draft.js', req({ method: 'POST', headers: { 'content-type': 'application/json' }, body: {} }))).code, 401);
  assert.equal((await run('../api/audit.js', req({ headers: { cookie: loginCookie('pooja@firm.com') } }))).code, 403);
  assert.equal((await run('../api/qb/connect.js', req({ headers: { cookie: loginCookie('pooja@firm.com') } }))).code, 403);
  const admin = await run('../api/qb/connect.js', req({ headers: { host: 'app.test', cookie: loginCookie('admin@firm.com') } }));
  assert.equal(admin.code, 302);
  assert.match(admin.headers.location, /^https:\/\/appcenter\.intuit\.com\//);
  const cb = await run('../api/qb/callback.js', req({ query: { code: 'c', realmId: '1', state: makeState('qb') } }));
  assert.equal(cb.code, 302); // callback also needs a signed-in admin: sent back to the app with a message
  assert.match(new URL(cb.headers.location, 'https://x').searchParams.get('connect_error'), /Only an admin/);
  assert.equal((await run('../api/cron.js', req())).code, 401);
  const me = await run('../api/auth/me.js', req());
  assert.deepEqual(me.body, { signedIn: false });
});
