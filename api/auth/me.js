import { currentUser, isAdmin } from '../../lib/auth.js';
import { clientKeys, getClient } from '../../lib/build.js';
import { hasStore } from '../../lib/store.js';

// Who is signed in, plus what the page needs to start.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const email = currentUser(req);
  if (!email) return res.status(200).json({ signedIn: false });
  res.status(200).json({
    signedIn: true,
    email,
    admin: isAdmin(email),
    kvStore: hasStore(),
    clients: clientKeys().map((key) => ({ key, name: getClient(key).name })),
  });
}
