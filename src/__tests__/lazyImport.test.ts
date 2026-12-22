import { describe, expect, it, vi } from 'vitest';
import {
  LAZY_IMPORT_RELOAD_COOLDOWN_MS,
  loadLazyModule,
  loadOptionalModule,
  shouldRecoverLazyImport,
} from '../services/lazyImport';

const createRuntime = ({
  online = true,
  now = 10_000,
  stored = null as string | null,
} = {}) => {
  let value = stored;
  const reload = vi.fn();
  return {
    reload,
    runtime: {
      online,
      now: () => now,
      storage: {
        getItem: vi.fn(() => value),
        setItem: vi.fn((_key: string, next: string) => {
          value = next;
        }),
      },
      reload,
    },
    storedValue: () => value,
  };
};

describe('lazy release import recovery', () => {
  it('returns a module without touching recovery state when the import succeeds', async () => {
    const { runtime, reload } = createRuntime();
    const module = { default: 'loaded' };

    await expect(loadLazyModule(async () => module, runtime)).resolves.toBe(module);
    expect(runtime.storage.getItem).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([false, true])('distinguishes an in-flight reload from a cancelled navigation (cancelled=%s)', async cancelled => {
    const { runtime, reload, storedValue } = createRuntime();
    const prepare = vi.fn((leaving: boolean) => !leaving);
    const navigation = new Event('beforeunload', { cancelable: true });
    if (cancelled) navigation.preventDefault();
    void loadLazyModule(async () => {
      window.dispatchEvent(navigation);
      throw new TypeError('error loading dynamically imported module');
    }, { ...runtime, prepare });

    await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith(!cancelled));
    expect(reload).toHaveBeenCalledTimes(cancelled ? 1 : 0);
    expect(storedValue()).toBe(cancelled ? '10000' : null);
  });

  it('does not reload while offline', async () => {
    const { runtime, reload } = createRuntime({ online: false });
    const failure = new TypeError('Failed to fetch dynamically imported module');

    await expect(loadLazyModule(() => Promise.reject(failure), runtime)).rejects.toBe(failure);
    expect(reload).not.toHaveBeenCalled();
  });

  it('claims one online recovery and keeps the lazy promise pending during reload', async () => {
    const { runtime, reload, storedValue } = createRuntime({ now: 42_000 });
    const pending = loadLazyModule(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: stale chunk')),
      runtime,
    );

    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(storedValue()).toBe('42000');
    expect(await Promise.race([
      pending.then(() => 'settled', () => 'settled'),
      Promise.resolve('pending'),
    ])).toBe('pending');
  });

  it('keeps the current session mounted without spending the reload attempt when saving is vetoed', async () => {
    const { runtime, reload, storedValue } = createRuntime();
    const prepare = vi.fn(() => false);
    const pending = loadLazyModule(
      () => Promise.reject(new TypeError('error loading dynamically imported module: stale chunk')),
      { ...runtime, prepare },
    );
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    expect(storedValue()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(await Promise.race([pending.then(() => 'settled', () => 'settled'), Promise.resolve('pending')]))
      .toBe('pending');
  });

  it('preserves the original failure while the session cooldown is active', async () => {
    const now = 80_000;
    const { runtime, reload } = createRuntime({
      now,
      stored: String(now - LAZY_IMPORT_RELOAD_COOLDOWN_MS + 1),
    });
    const failure = new TypeError('Failed to fetch dynamically imported module: still unavailable');

    await expect(loadLazyModule(() => Promise.reject(failure), runtime)).rejects.toBe(failure);
    expect(reload).not.toHaveBeenCalled();
  });

  it('rejects non-chunk module errors without reloading (#17)', async () => {
    const { runtime, reload } = createRuntime();
    const failure = new Error('eval bug in module');

    await expect(loadLazyModule(() => Promise.reject(failure), runtime)).rejects.toBe(failure);
    expect(reload).not.toHaveBeenCalled();
  });

  it('recovers for ChunkLoadError-shaped failures (#17)', async () => {
    const { runtime, reload } = createRuntime();
    const failure = new Error('loading failed');
    failure.name = 'ChunkLoadError';
    const pending = loadLazyModule(() => Promise.reject(failure), runtime);

    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(await Promise.race([
      pending.then(() => 'settled', () => 'settled'),
      Promise.resolve('pending'),
    ])).toBe('pending');
  });

  it('leaves the chat mounted and asks for a reload when an optional surface cannot load', async () => {
    const { runtime, reload } = createRuntime({ online: false });
    const notify = vi.fn();
    window.addEventListener('wf-chat-reload-deferred', notify);
    const pending = loadOptionalModule(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
      runtime,
    );
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
    window.removeEventListener('wf-chat-reload-deferred', notify);
    expect(reload).not.toHaveBeenCalled();
    expect(await Promise.race([pending.then(() => 'settled', () => 'settled'), Promise.resolve('pending')]))
      .toBe('pending');
  });

  it('allows a later release recovery after the bounded cooldown', () => {
    expect(shouldRecoverLazyImport(
      true,
      1_000,
      1_000 + LAZY_IMPORT_RELOAD_COOLDOWN_MS,
    )).toBe(true);
  });
});
