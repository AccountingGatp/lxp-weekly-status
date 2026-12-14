import { readState, baseUrl, currentUser, isAdmin } from '../../lib/auth.js';
import { exchangeCode } from '../../lib/qbo.js';
import { page, esc } from '../../lib/page.js';
import { audit } from '../../lib/store.js';

export default async function handler(req, res) {
  const { code, realmId, state, error } = req.query;
  if (error) return page(res, 400, 'QuickBooks connection cancelled', `<p>${esc(error)}</p>`);
  const user = currentUser(req);
  if (!user || !isAdmin(user)) return page(res, 403, 'Admins only', '<p>Sign in as an admin and try again.</p>');
  if (!readState(state, 'qb')) return page(res, 400, 'Link expired', '<p>Start again from the app page.</p>');
  try {
    const { tokens, saved } = await exchangeCode(code, `${baseUrl(req)}/api/qb/callback`, realmId);
    await audit(user, 'quickbooks_connected', { realmId });
    const body = saved
      ? `<p>Connected. The token is saved and will refresh itself.</p>`
      : `<p><b>No KV store is set up</b>, so the token couldn't be saved. Add Upstash Redis in Vercel (recommended), or copy this into the <code>QB_REFRESH_TOKEN</code> environment variable. QuickBooks replaces it regularly, so this only works for a short time without the store.</p><pre>${esc(tokens.refresh_token)}</pre>`;
    page(
      res,
      200,
      'QuickBooks connected',
      `${body}<p>Company id (realmId): <code>${esc(realmId)}</code>. Set it as <code>QB_REALM_ID_LXP</code> (or the variable named for this client in config/clients.js), then redeploy.</p><p><a href="/">Back to the app</a></p>`,
    );
  } catch (err) {
    page(res, 500, 'QuickBooks connection failed', `<p>${esc(err.message)}</p>`);
  }
}
