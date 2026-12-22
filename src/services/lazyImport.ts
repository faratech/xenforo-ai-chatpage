const LAZY_IMPORT_RELOAD_KEY = 'wf_chat_lazy_reload:v1';

/**
 * Keep a failed release asset from putting a long-lived tab into a reload loop.
 * A later deployment may legitimately need one more recovery attempt, so the
 * marker expires within the same browser session instead of lasting forever.
 */
export const LAZY_IMPORT_RELOAD_COOLDOWN_MS = 5 * 60 * 1000;

export const mayReloadChat = () => window.dispatchEvent(new Event('wf-chat-save-before-update', { cancelable: true }));

// A blocked import stays pending in React.lazy until the document is replaced.
// Keep its recovery notice through account changes or a switch to a share.
export let reloadDeferred = false;

const deferReload = () => {
  reloadDeferred = true;
  window.dispatchEvent(new Event('wf-chat-reload-deferred'));
};

const prepareRecovery = (leaving: boolean) => {
  if (reloadDeferred) return false;
  if (!leaving && mayReloadChat()) return true;
  deferReload();
  return false;
};

interface LazyImportRecoveryRuntime {
  online: boolean;
  now: () => number;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  prepare?: (leaving: boolean) => boolean;
  reload: () => void;
}

export const shouldRecoverLazyImport = (
  online: boolean,
  lastAttemptAt: number | null,
  now: number,
): boolean => (
  online
  && (lastAttemptAt === null || now - lastAttemptAt >= LAZY_IMPORT_RELOAD_COOLDOWN_MS)
);

const isChunkLoadError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const { name: rawName, message: rawMessage } = error as { name?: unknown; message?: unknown };
  const name = typeof rawName === 'string' ? rawName : '';
  const message = typeof rawMessage === 'string' ? rawMessage : '';
  return name === 'ChunkLoadError'
    || /failed to fetch dynamically imported module/i.test(message)
    || /error loading dynamically imported module/i.test(message)
    || /importing a module script failed/i.test(message)
    || /loading chunk .+ failed/i.test(message)
    || /chunkloaderror/i.test(message);
};

const browserRuntime = (): LazyImportRecoveryRuntime | null => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;

  return {
    online: navigator.onLine,
    now: Date.now,
    // Read sessionStorage only inside claimRecoveryReload's try/catch, after
    // protecting active work even in locked-down browsing contexts.
    get storage() { return window.sessionStorage; },
    prepare: prepareRecovery,
    reload: () => window.location.reload(),
  };
};

const claimRecoveryReload = (runtime: LazyImportRecoveryRuntime): boolean => {
  const now = runtime.now();

  try {
    const raw = runtime.storage.getItem(LAZY_IMPORT_RELOAD_KEY);
    const parsed = raw === null ? null : Number(raw);
    const lastAttemptAt = parsed !== null && Number.isFinite(parsed) ? parsed : null;
    if (!shouldRecoverLazyImport(runtime.online, lastAttemptAt, now)) return false;
    runtime.storage.setItem(LAZY_IMPORT_RELOAD_KEY, String(now));
    return true;
  } catch {
    // Without a durable per-session marker, reloading could loop indefinitely.
    return false;
  }
};

/**
 * Load a React.lazy module and recover once from a stale hashed release graph.
 *
 * Atomic releases intentionally remove prior hashed chunks. If a tab that was
 * already open asks for one of those chunks, a single online reload moves it
 * onto the current graph. The promise remains pending while navigation starts
 * so React does not flash the global error boundary first.
 */
export const loadLazyModule = async <T>(
  loader: () => Promise<T>,
  runtime: LazyImportRecoveryRuntime | null = browserRuntime(),
): Promise<T> => {
  // Firefox reports an import cancelled by a user reload just like a stale
  // chunk. Listen only during the import so recovery cannot race navigation.
  let navigation: Event | undefined;
  const leaving = (event: Event) => { navigation = event; };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('beforeunload', leaving);
  try {
    return await loader();
  } catch (error) {
    if (!isChunkLoadError(error) || !runtime) throw error;
    // Do not unmount the chat or consume the recovery attempt if a turn,
    // unsaved draft, upload or editor vetoed navigation.
    if (runtime.prepare && !runtime.prepare(!!navigation && !navigation.defaultPrevented)) {
      return new Promise<T>(() => undefined);
    }
    if (!claimRecoveryReload(runtime)) throw error;

    try {
      runtime.reload();
    } catch {
      throw error;
    }

    return new Promise<T>(() => undefined);
  } finally {
    target?.removeEventListener('beforeunload', leaving);
  }
};

/**
 * Load a surface the chat works without, such as a dialog. When it cannot be
 * recovered (offline, or the one reload is spent), leave it pending and show
 * the reload notice. Rejecting would replace the whole chat with the error page.
 */
export const loadOptionalModule = <T>(
  loader: () => Promise<T>,
  runtime?: LazyImportRecoveryRuntime | null,
): Promise<T> => loadLazyModule(loader, runtime).catch((error: unknown) => {
  console.error('Optional chat module failed to load:', error);
  deferReload();
  return new Promise<T>(() => undefined);
});
