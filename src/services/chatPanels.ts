import { startTransition, useEffect, useState } from 'react';
import { loadLazyModule } from './lazyImport';

export type ChatPanels = typeof import('../components/chatPanels');
export type ChatDialogs = typeof import('../components/chatDialogs');
export type MessageView = typeof import('../components/Message').Message;
export interface MessageModule {
  Message: MessageView;
}

// Cache only code. A verified session owns all account-specific state.
function deferredModule<T>(fetchCode: () => Promise<T>, preload = false) {
  let ready: T | undefined;
  let loading: Promise<T> | undefined;
  const started = preload ? fetchCode() : undefined;
  void started?.catch(() => undefined);
  return {
    current: () => ready,
    load: () => loading ??= loadLazyModule(() => started ?? fetchCode()).then(code => {
      ready = code;
      return code;
    }),
  };
}

function useModule<T>(source: ReturnType<typeof deferredModule<T>>, enabled = true) {
  const [code, setCode] = useState(source.current);
  const [failure, setFailure] = useState<Error>();
  useEffect(() => {
    if (!enabled || code) return;
    let active = true;
    void source.load().then(module => {
      // Keep this render interruptible by a keystroke or incoming text.
      if (active) startTransition(() => setCode(() => module));
    }, error => {
      if (active) setFailure(error);
    });
    return () => { active = false; };
  }, [code, enabled, source]);
  if (failure) throw failure;
  return code;
}

const hasSavedHistory = (): boolean => {
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (
        key?.startsWith('chat_store:v5:')
        || key?.startsWith('chat_store:v4:')
        || key?.startsWith('chat_store:v3:')
        || key?.startsWith('chat_conversations:v2:')
      ) {
        return true;
      }
    }
  } catch { /* ignore storage access errors */ }
  return false;
};

// The forum already requested these modules. Standalone starts them here,
// once the critical graph has resolved but before the first React commit.
const controls = deferredModule(() => import('../components/chatPanels'), import.meta.env.PROD);
// Rare modal dialogs only load when one actually opens.
const modalDialogs = deferredModule(() => import('../components/chatDialogs'), false);
// Returning users block on Message before restoring saved scroll positions, so
// start fetching the formatter as soon as ChatWindow evaluates instead of
// waiting for getUserData + React mount. New visitors keep it deferred.
const messages = deferredModule<MessageModule>(() => import('../components/Message'), import.meta.env.PROD && hasSavedHistory());

export const useChatPanels = () => useModule(controls, true);
export const useChatDialogs = (enabled: boolean) => useModule(modalDialogs, enabled);
export const useMessageModule = () => useModule(messages, true);
export const useMessageView = () => useModule(messages, true)?.Message;
