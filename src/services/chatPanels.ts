import { startTransition, useEffect, useState } from 'react';
import { loadLazyModule } from './lazyImport';

export type ChatPanels = typeof import('../components/chatPanels');
export type MessageView = typeof import('../components/Message').Message;

// Cache only code. A verified session owns all account-specific state.
// Prefetch controls first. Message formatting starts independently on mount.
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

function useModule<T>(source: ReturnType<typeof deferredModule<T>>) {
  const [code, setCode] = useState(source.current);
  const [failure, setFailure] = useState<Error>();
  useEffect(() => {
    if (code) return;
    let active = true;
    void source.load().then(module => {
      // Keep this render interruptible by a keystroke or incoming text.
      if (active) startTransition(() => setCode(() => module));
    }, error => {
      if (active) setFailure(error);
    });
    return () => { active = false; };
  }, [code, source]);
  if (failure) throw failure;
  return code;
}

const controls = deferredModule(() => import('../components/chatPanels'), import.meta.env.PROD);
const messages = deferredModule(() => import('../components/Message'));

export const useChatPanels = () => useModule(controls);
export const useMessageView = () => useModule(messages)?.Message;
