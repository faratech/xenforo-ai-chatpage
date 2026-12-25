import { afterEach, describe, expect, it, vi } from 'vitest';
import { startIdentityBootstrap } from '../services/identityBootstrap';

const page = globalThis as { __wfChatIdentity?: Promise<unknown> };

describe('the first identity request', () => {
  afterEach(() => { delete page.__wfChatIdentity; vi.unstubAllGlobals(); });

  it('uses the one that the forum page already sent', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    page.__wfChatIdentity = Promise.resolve({ user_id: '42' });
    await expect(startIdentityBootstrap()).resolves.toEqual({ user_id: '42' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is sent here on a page without that script, and reports a refusal', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{"user_id":"0"}')).mockResolvedValueOnce(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    await expect(startIdentityBootstrap()).resolves.toEqual({ user_id: '0' });
    expect(fetch).toHaveBeenCalledWith('/chat.php', expect.objectContaining({
      method: 'POST', credentials: 'include', body: '{"action":"getUserData"}', signal: expect.any(AbortSignal),
    }));
    await expect(startIdentityBootstrap()).rejects.toThrow('HTTP 503');
  });
});
