// Intuit sends the admin back here. Saves the login and which company was
// picked for this client, then returns to the app.
import { readState, baseUrl, currentUser, isAdmin } from '../../lib/auth.js';
import { exchangeCode, qboClient } from '../../lib/qbo.js';
import { saveQbConnection } from '../../lib/connections.js';
import { getClient } from '../../lib/build-config.js';
import { audit } from '../../lib/store.js';
import { backToApp } from '../../lib/redirect.js';
import { page, esc } from '../../lib/page.js';

export default async function handler(req, res) {
  const { code, realmId, state, error } = req.query;
  if (error) {
    return backToApp(res, {
      connect_error: error === 'access_denied' ? 'QuickBooks connection was cancelled.' : `QuickBooks: ${error}`,
    });
  }
  const user = currentUser(req);
  if (!user || !isAdmin(user)) return backToApp(res, { connect_error: 'Only an admin can connect QuickBooks.' });
  const st = readState(state, 'qb');
  if (!st) return backToApp(res, { connect_error: 'The connection link expired. Please click Connect again.' });
  if (!code || !realmId) return backToApp(res, { connect_error: 'QuickBooks did not return a company. Please try again.' });

  const clientKey = st.client;
  try {
    getClient(clientKey);
    const { tokens, saved } = await exchangeCode(code, `${baseUrl(req)}/api/qb/callback`, realmId);

    if (!saved) {
      // No database: the only option is to copy values into Vercel by hand.
      return page(
        res,
        200,
        'QuickBooks connected, but not saved',
        `<p><b>No database is connected</b>, so this connection can't be remembered. Connect Neon in Vercel → Storage (recommended), then connect again.</p>
         <p>Or set these environment variables and redeploy (the token expires quickly):</p>
         <pre>${esc(getClient(clientKey).realmIdEnv)}=${esc(realmId)}\nQB_REFRESH_TOKEN=${esc(tokens.refresh_token)}</pre>
         <p><a href="/">Back to the app</a></p>`,
      );
    }

    let companyName = null;
    try {
      companyName = (await qboClient(realmId, tokens.access_token).companyInfo()).CompanyInfo?.CompanyName || null;
    } catch (err) {
      console.error('companyinfo lookup failed', err.message);
    }
    await saveQbConnection(clientKey, { realmId, companyName, connectedBy: user, at: new Date().toISOString() });
    await audit(user, 'quickbooks_connected', { client: clientKey, realmId, company: companyName });
    backToApp(res, { connected: 'quickbooks', client: clientKey });
  } catch (err) {
    console.error(err);
    backToApp(res, { connect_error: `QuickBooks: ${err.message}` });
  }
}
