import type { UserData } from '../types';

const BOOTSTRAP_TIMEOUT_MS = 15_000;

/**
 * The one blocking identity request. The forum page sends it from its head
 * (`__wfChatIdentity`), before its stylesheets hold up the parser; a page
 * without that script sends it here. This service intentionally has no runtime
 * imports from the application graph: bootstrap.ts passes the promise through
 * the mount boundary, so content-hashed chunks never need to import main.js.
 */
export const startIdentityBootstrap = (): Promise<UserData> =>
  (globalThis as { __wfChatIdentity?: Promise<UserData> }).__wfChatIdentity
  ?? fetch(`${(import.meta.env.VITE_API_BASE?.trim() ?? '').replace(/\/$/, '')}/chat.php`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'getUserData' }),
    signal: AbortSignal.timeout(BOOTSTRAP_TIMEOUT_MS),
  }).then(response => {
    if (!response.ok) throw new Error(`Identity bootstrap failed with HTTP ${response.status}.`);
    return response.json() as Promise<UserData>;
  });
