import type { UserData } from '../types';

const BOOTSTRAP_TIMEOUT_MS = 15_000;

const bootstrapPost = <T>(action: string, label: string): Promise<T> => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), BOOTSTRAP_TIMEOUT_MS);
  const configuredBase = import.meta.env.VITE_API_BASE?.trim() ?? '';
  const endpoint = `${configuredBase.replace(/\/$/, '')}/chat.php`;

  return fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
    signal: controller.signal,
  }).then(async response => {
    if (!response.ok) {
      throw new Error(`${label} failed with HTTP ${response.status}.`);
    }
    return await response.json() as T;
  }).finally(() => window.clearTimeout(timeout));
};

/**
 * Starts the one blocking identity request before the hashed React application
 * graph downloads. This service intentionally has no runtime imports from the
 * application graph: bootstrap.ts passes the promise through the mount
 * boundary, so content-hashed chunks never need to import stable main.js.
 */
export const startIdentityBootstrap = (): Promise<UserData> =>
  bootstrapPost<UserData>('getUserData', 'Identity bootstrap');

/**
 * Starts the capabilities check in parallel with identity so ChatWindow does
 * not wait a second serial RTT after mounting before enabling attachments,
 * branching, and guided support controls.
 */
export const startCapabilitiesBootstrap = (): Promise<unknown> =>
  bootstrapPost<unknown>('getChatCapabilities', 'Capabilities bootstrap');
