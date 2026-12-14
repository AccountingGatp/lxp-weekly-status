import { requireUser, makeState, baseUrl } from '../../lib/auth.js';
import { QB_AUTH_URL, QB_SCOPE } from '../../lib/qbo.js';
import { getClient, clientKeys } from '../../lib/build-config.js';
import { backToApp } from '../../lib/redirect.js';

// GET /api/qb/connect?client=lxp -> Intuit sign-in; comes back to /api/qb/callback.
export default function handler(req, res) {
  if (!requireUser(req, res, { admin: true })) return;
  const client = req.query.client || clientKeys()[0];
  try {
    getClient(client);
  } catch (err) {
    return backToApp(res, { connect_error: err.message });
  }
  const u = new URL(QB_AUTH_URL);
  u.searchParams.set('client_id', process.env.QB_CLIENT_ID || '');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', QB_SCOPE);
  u.searchParams.set('redirect_uri', `${baseUrl(req)}/api/qb/callback`);
  u.searchParams.set('state', makeState('qb', { client }));
  res.writeHead(302, { Location: u.toString() }).end();
}
