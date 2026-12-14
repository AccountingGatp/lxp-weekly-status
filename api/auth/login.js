// Starts Google sign-in (identity only: email address).
import { makeState, baseUrl } from '../../lib/auth.js';
import { GOOGLE_AUTH_URL } from '../../lib/gmail.js';

export default function handler(req, res) {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID || '');
  u.searchParams.set('redirect_uri', `${baseUrl(req)}/api/auth/callback`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email');
  u.searchParams.set('prompt', 'select_account');
  if (process.env.GOOGLE_HOSTED_DOMAIN) u.searchParams.set('hd', process.env.GOOGLE_HOSTED_DOMAIN);
  u.searchParams.set('state', makeState('login'));
  res.writeHead(302, { Location: u.toString() }).end();
}
