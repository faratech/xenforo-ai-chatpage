import { startTransition, useEffect, useState } from 'react';
import { loadLazyModule, loadOptionalModule } from './lazyImport';
import { appScopeForPath, PWA_CANONICAL_SCOPE } from './pwa';

export type ChatPanels = typeof import('../components/chatPanels');
export type ChatDialogs = typeof import('../components/chatDialogs');
export type MessageView = typeof import('../components/Message').Message;
export interface MessageModule {
  Message: MessageView;
  QuoteSelection: typeof import('../components/QuoteSelection').QuoteSelection;
}

// Cache only code. A verified session owns all account-specific state.
function deferredModule<T>(
  fetchCode: (immediate: boolean) => Promise<T>,
  { preload = false, optional = false } = {},
) {
  let ready: T | undefined;
  let loading: Promise<T> | undefined;
  const started = preload ? fetchCode(true) : undefined;
  void started?.catch(() => undefined);
  return {
    current: () => ready,
    load: (immediate: boolean) => loading ??= (optional ? loadOptionalModule : loadLazyModule)(
      () => started ?? fetchCode(immediate),
    ).then(code => {
      ready = code;
      return code;
    }),
  };
}

function useModule<T>(source: ReturnType<typeof deferredModule<T>>, enabled = true, immediate = false) {
  const [code, setCode] = useState(source.current);
  const [failure, setFailure] = useState<Error>();
  useEffect(() => {
    if (!enabled || code) return;
    let active = true;
    void source.load(immediate).then(module => {
      // Keep this render interruptible by a keystroke or incoming text.
      if (active) startTransition(() => setCode(() => module));
    }, error => {
      if (active) setFailure(error);
    });
    return () => { active = false; };
  }, [code, enabled, immediate, source]);
  if (failure) throw failure;
  return code;
}

// The forum already requested these modules. Standalone starts them here,
// once the critical graph has resolved but before the first React commit.
const controls = deferredModule(() => import('../components/chatPanels'), { preload: import.meta.env.PROD });
// Rare modal dialogs only load when one actually opens.
const modalDialogs = deferredModule(() => import('../components/chatDialogs'), { optional: true });
// On the busy host page, a new chat can already display plain text. Avoid
// competing with the first stream for bandwidth while the shell finishes.
// A slow third-party asset cannot defer formatting indefinitely.
export function waitForForumLoad(restoring: boolean, pathname: string): Promise<void> | undefined {
  if (restoring || appScopeForPath(pathname) !== PWA_CANONICAL_SCOPE || document.readyState === 'complete') return;
  return new Promise(resolve => {
    const finish = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('load', finish);
      resolve();
    };
    const timeout = window.setTimeout(finish, 500);
    window.addEventListener('load', finish, { once: true });
  });
}

// A saved greeting alone needs no Markdown. The verified chat session
// decides when history or a user action actually requires formatting.
const messages = deferredModule<MessageModule>(async immediate => {
  const pending = import.meta.env.PROD && waitForForumLoad(immediate, window.location.pathname);
  if (pending) await pending;
  return import('../components/Message');
});

export const useChatPanels = () => useModule(controls, true);
export const useChatDialogs = (enabled: boolean) => useModule(modalDialogs, enabled);
export const useMessageModule = (enabled: boolean, immediate: boolean) => useModule(messages, enabled, immediate);
