import { readState, baseUrl, currentUser, isAdmin } from '../../lib/auth.js';
import { exchangeGoogleCode } from '../../lib/gmail.js';
import { kvSet, audit } from '../../lib/store.js';
import { page, esc } from '../../lib/page.js';

export default async function handler(req, res) {
  const { code, state, error } = req.query;
  if (error) return page(res, 400, 'Gmail connection cancelled', `<p>${esc(error)}</p>`);
  const user = currentUser(req);
  if (!user || !isAdmin(user)) return page(res, 403, 'Admins only', '<p>Sign in as an admin and try again.</p>');
  if (!readState(state, 'google')) return page(res, 400, 'Link expired', '<p>Start again from the app page.</p>');
  try {
    const t = await exchangeGoogleCode(code, `${baseUrl(req)}/api/google/callback`);
    if (!t.refresh_token) {
      return page(res, 400, 'No refresh token', '<p>Google did not return a refresh token. Remove the app from your Google account permissions and connect again.</p>');
    }
    const saved = await kvSet('google:refresh_token', t.refresh_token);
    await audit(user, 'gmail_connected');
    page(
      res,
      200,
      'Gmail connected',
      saved
        ? '<p>Connected. Drafts will be created in this Gmail account.</p><p><a href="/">Back to the app</a></p>'
        : `<p><b>No database is connected.</b> Copy this into the <code>GOOGLE_REFRESH_TOKEN</code> environment variable and redeploy:</p><pre>${esc(t.refresh_token)}</pre><p><a href="/">Back to the app</a></p>`,
    );
  } catch (err) {
    page(res, 500, 'Gmail connection failed', `<p>${esc(err.message)}</p>`);
  }
}
