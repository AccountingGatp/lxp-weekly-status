// Client settings from config/clients.js, with email settings overridable by env vars.
import clients from '../config/clients.js';

export const EMAIL_RE = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

// Email settings can be overridden per client with environment variables named
// <envPrefix>_EMAIL_TO, _CC, _SUBJECT, _GREETING, _INTRO, _CLOSING, _SIGNATURE
// (e.g. LXP_EMAIL_TO="a@x.com, b@y.com"). Environment variables win over config.
// Set a variable to "none" to leave it out (no CC, no greeting line, ...).
const EMAIL_ENV = {
  TO: 'to',
  CC: 'cc',
  SUBJECT: 'subject',
  GREETING: 'greeting',
  INTRO: 'intro',
  CLOSING: 'closing',
  SIGNATURE: 'signature',
};

function emailFromEnv(client) {
  const prefix = client.envPrefix;
  const email = { ...client.email };
  if (!prefix) return email;
  for (const [suffix, field] of Object.entries(EMAIL_ENV)) {
    const name = `${prefix}_EMAIL_${suffix}`;
    const raw = process.env[name];
    if (raw == null || raw.trim() === '') continue;
    if (field === 'to' || field === 'cc') {
      const list = raw.trim().toLowerCase() === 'none' ? [] : raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      const bad = list.find((s) => !EMAIL_RE.test(s));
      if (bad) throw new Error(`${name} has an invalid email address: ${bad}`);
      email[field] = list;
    } else {
      // "none" leaves the line out (e.g. LXP_EMAIL_GREETING=none starts the email with the table)
      email[field] = raw.trim().toLowerCase() === 'none' ? '' : raw.replace(/\\n/g, '\n').trim();
    }
  }
  if (!email.to?.length) throw new Error(`No recipient set. Add ${prefix || 'the client'}_EMAIL_TO.`);
  return email;
}

export function getClient(key) {
  const client = clients[key];
  if (!client) throw new Error(`Unknown client "${key}". Configured: ${Object.keys(clients).join(', ')}`);
  return { ...client, email: emailFromEnv(client) };
}

export const clientKeys = () => Object.keys(clients);
