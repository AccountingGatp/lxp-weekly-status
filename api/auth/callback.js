// Google sign-in callback: checks the verified email against ALLOWED_EMAILS
// and starts a 12-hour session.
import { readState, baseUrl, isAllowed, setSession } from '../../lib/auth.js';
import { exchangeGoogleCode, idTokenClaims } from '../../lib/gmail.js';
import { audit } from '../../lib/store.js';
import { page, esc } from '../../lib/page.js';

export default async function handler(req, res) {
  const { code, state, error } = req.query;
  if (error) return page(res, 400, 'Sign-in cancelled', `<p>${esc(error)}</p><p><a href="/">Back</a></p>`);
  if (!readState(state, 'login')) return page(res, 400, 'Sign-in link expired', '<p><a href="/">Try again</a></p>');
  try {
    const t = await exchangeGoogleCode(code, `${baseUrl(req)}/api/auth/callback`);
    const c = idTokenClaims(t.id_token);
    const validIssuer = c.iss === 'https://accounts.google.com' || c.iss === 'accounts.google.com';
    if (!validIssuer || c.aud !== process.env.GOOGLE_CLIENT_ID || !(c.exp * 1000 > Date.now())) {
      throw new Error('Google sign-in could not be verified');
    }
    const email = String(c.email || '').toLowerCase();
    if (!c.email_verified || !isAllowed(email)) {
      await audit(email || 'unknown', 'login_denied');
      return page(
        res,
        403,
        'Access denied',
        `<p><b>${esc(email)}</b> is not on the list of people allowed to use this app. Ask an admin to add you.</p><p><a href="/api/auth/login">Use another account</a></p>`,
      );
    }
    setSession(res, email);
    await audit(email, 'login');
    res.writeHead(302, { Location: '/' }).end();
  } catch (err) {
    page(res, 500, 'Sign-in failed', `<p>${esc(err.message)}</p><p><a href="/">Back</a></p>`);
  }
}
