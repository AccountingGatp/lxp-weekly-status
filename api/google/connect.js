import { requireUser, makeState, baseUrl } from '../../lib/auth.js';
import { GOOGLE_AUTH_URL, GMAIL_SCOPE } from '../../lib/gmail.js';

export default function handler(req, res) {
  if (!requireUser(req, res, { admin: true })) return;
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID || '');
  u.searchParams.set('redirect_uri', `${baseUrl(req)}/api/google/callback`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', GMAIL_SCOPE);
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', makeState('google'));
  res.writeHead(302, { Location: u.toString() }).end();
}
