import { clearSession, currentUser } from '../../lib/auth.js';
import { audit } from '../../lib/store.js';

export default async function handler(req, res) {
  const email = currentUser(req);
  clearSession(res);
  if (email) await audit(email, 'logout');
  res.writeHead(302, { Location: '/' }).end();
}
