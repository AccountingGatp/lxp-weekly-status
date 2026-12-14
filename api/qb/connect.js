import { requireUser, makeState, baseUrl } from '../../lib/auth.js';
import { QB_AUTH_URL, QB_SCOPE } from '../../lib/qbo.js';

export default function handler(req, res) {
  if (!requireUser(req, res, { admin: true })) return;
  const u = new URL(QB_AUTH_URL);
  u.searchParams.set('client_id', process.env.QB_CLIENT_ID || '');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', QB_SCOPE);
  u.searchParams.set('redirect_uri', `${baseUrl(req)}/api/qb/callback`);
  u.searchParams.set('state', makeState('qb'));
  res.writeHead(302, { Location: u.toString() }).end();
}
