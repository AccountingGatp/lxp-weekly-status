// Google sends the admin back here after "Connect Gmail". Saves the login and
// which Gmail account it is, then returns to the app.
import { readState, baseUrl, currentUser, isAdmin } from '../../lib/auth.js';
import { exchangeGoogleCode, idTokenClaims, saveGmailConnection } from '../../lib/gmail.js';
import { audit } from '../../lib/store.js';
import { backToApp } from '../../lib/redirect.js';
import { page, esc } from '../../lib/page.js';

export default async function handler(req, res) {
  const { code, state, error } = req.query;
  if (error) {
    return backToApp(res, {
      connect_error: error === 'access_denied' ? 'Gmail connection was cancelled.' : `Gmail: ${error}`,
    });
  }
  const user = currentUser(req);
  if (!user || !isAdmin(user)) return backToApp(res, { connect_error: 'Only an admin can connect Gmail.' });
  if (!readState(state, 'google')) return backToApp(res, { connect_error: 'The connection link expired. Please click Connect again.' });

  try {
    const t = await exchangeGoogleCode(code, `${baseUrl(req)}/api/google/callback`);
    if (!t.refresh_token) {
      return backToApp(res, {
        connect_error:
          'Google did not give a lasting connection. Remove "Weekly Work Status" at myaccount.google.com → Security → Third-party access, then connect again.',
      });
    }
    let email = null;
    try {
      const c = idTokenClaims(t.id_token);
      if (c.aud === process.env.GOOGLE_CLIENT_ID) email = String(c.email || '').toLowerCase() || null;
    } catch {
      /* email is only for display */
    }
    const saved = await saveGmailConnection({ refresh_token: t.refresh_token, email, connectedBy: user, at: new Date().toISOString() });
    if (!saved) {
      return page(
        res,
        200,
        'Gmail connected, but not saved',
        `<p><b>No database is connected</b>, so this connection can't be remembered. Connect Neon in Vercel → Storage (recommended), then connect again.</p>
         <p>Or set this environment variable and redeploy:</p><pre>GOOGLE_REFRESH_TOKEN=${esc(t.refresh_token)}</pre><p><a href="/">Back to the app</a></p>`,
      );
    }
    await audit(user, 'gmail_connected', { account: email });
    backToApp(res, { connected: 'gmail' });
  } catch (err) {
    console.error(err);
    backToApp(res, { connect_error: `Gmail: ${err.message}` });
  }
}
