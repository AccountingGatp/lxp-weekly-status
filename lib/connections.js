// Which QuickBooks company each client is connected to, and the status shown
// in the Connections panel. Connecting from the app saves the company here, so
// no QB_REALM_ID_* environment variable is needed (it still works as a fallback).
import { kvGet, kvSet, kvDel } from './store.js';
import { hasQbTokens, revokeQb } from './qbo.js';
import { gmailConnection, revokeGmail } from './gmail.js';
import { getClient } from './build-config.js';

const qbKey = (clientKey) => `qb:conn:${clientKey}`;

export async function qbConnection(clientKey) {
  const client = getClient(clientKey);
  const saved = await kvGet(qbKey(clientKey));
  if (saved?.realmId) return { ...saved, source: 'app' };
  const envRealm = client.realmIdEnv && process.env[client.realmIdEnv];
  if (envRealm) return { realmId: envRealm, companyName: null, source: 'env' };
  return null;
}

export const saveQbConnection = (clientKey, conn) => kvSet(qbKey(clientKey), conn);

export async function realmFor(clientKey) {
  const conn = await qbConnection(clientKey);
  if (!conn) {
    throw new Error(
      `QuickBooks isn't connected for ${getClient(clientKey).name} yet. An admin needs to click "Connect" next to QuickBooks.`,
    );
  }
  return conn.realmId;
}

// Loose match so "LXP Enterprises LLC" and "LXP Enterprises, LLC" agree.
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function companyMismatch(clientName, companyName) {
  if (!companyName) return false;
  const a = norm(clientName);
  const b = norm(companyName);
  return !(a.includes(b) || b.includes(a));
}

export async function connectionStatus(clientKey) {
  const client = getClient(clientKey);
  const qb = await qbConnection(clientKey);
  const qbOk = Boolean(qb && (await hasQbTokens(qb.realmId)));
  const gm = await gmailConnection();
  return {
    client: clientKey,
    quickbooks: {
      connected: qbOk,
      realmId: qb?.realmId || null,
      companyName: qb?.companyName || null,
      connectedBy: qb?.connectedBy || null,
      at: qb?.at || null,
      source: qb?.source || null,
      mismatch: qbOk && companyMismatch(client.name, qb?.companyName),
      expectedName: client.name,
    },
    gmail: {
      connected: Boolean(gm?.refresh_token),
      email: gm?.email || null,
      connectedBy: gm?.connectedBy || null,
      at: gm?.at || null,
      source: gm?.source || null,
    },
  };
}

export async function disconnect(service, clientKey) {
  if (service === 'quickbooks') {
    const qb = await qbConnection(clientKey);
    if (qb?.realmId) await revokeQb(qb.realmId);
    await kvDel(qbKey(clientKey));
    return;
  }
  if (service === 'gmail') return revokeGmail();
  throw new Error(`Unknown service "${service}"`);
}
