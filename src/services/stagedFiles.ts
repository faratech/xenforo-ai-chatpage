import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { APIError, ChatAPI, type ChatAttachment } from './api';

const prefix = (user: string) => `chat_pending_files:v1:${encodeURIComponent(user)}:`;
export const stageKey = (user: string, chat: string) => prefix(user) + encodeURIComponent(chat);
const handle = /^att_[a-f0-9]{32}$/;

export const readStage = (key: string): string[] | null => {
  try {
    const value = localStorage.getItem(key);
    if (value === null) return [];
    if (value.length > 256) return null;
    const ids: unknown = JSON.parse(value);
    return Array.isArray(ids) && ids.length <= 4 && new Set(ids).size === ids.length
      && ids.every(id => typeof id === 'string' && handle.test(id)) ? ids : null;
  } catch { return null; }
};

export function writeStage(key: string, ids: string[]): boolean {
  try {
    if (!ids.length) localStorage.removeItem(key);
    else if (ids.length <= 4 && new Set(ids).size === ids.length && ids.every(id => handle.test(id))) localStorage.setItem(key, JSON.stringify(ids));
    else return false;
    return true;
  } catch { return false; }
}

export function clearAccountStages(user: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix(user))) localStorage.removeItem(key);
  }
}

type Check = 'checking' | 'failed' | 'reset' | 'missing' | 'storage' | 'ready';
type Options = {
  user: string; chat: string; generation?: string; online: boolean; busy: boolean; fresh?: boolean;
  files: readonly ChatAttachment[];
  apply: (chat: string, items: ChatAttachment[]) => void;
};

/** IDs are hints only. A server inventory also recovers uploads that committed
 * before a tab crashed or when localStorage was full. Never merge old chips
 * into the server response, even if the old tab has a newer draft timestamp. */
export function useStagedFiles({ user, chat, generation, online, busy, fresh, files, apply }: Options) {
  const key = stageKey(user, chat);
  const [epoch, bump] = useState(0);
  const last = useRef('');
  const [result, setResult] = useState<{ key: string; epoch: number; state: Check }>();
  const refresh = useCallback(() => bump(n => n + 1), []);
  const latestFiles = useEffectEvent(() => files);
  // Promoting an empty composer to a real chat on the first keystroke
  // does not change its ID, the account or its staged files.
  const isNew = useEffectEvent(() => fresh);
  const scope = key + ':' + generation;
  const state = !generation ? 'ready' : result?.key === scope && result.epoch === epoch ? result.state : 'checking';
  const acknowledge = () => setResult({ key: scope, epoch, state: 'ready' });

  useEffect(() => {
    if (!generation) return;
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === key) refresh();
    };
    const focused = () => {
      if (latestFiles().length || readStage(key)?.length !== 0) refresh();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('focus', focused);
    window.addEventListener('online', refresh);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', focused);
      window.removeEventListener('online', refresh);
    };
  }, [key, generation, refresh]);

  useEffect(() => {
    if (!generation || busy || !files.length || !online) return;
    const expires = Math.min(...files.map(file => file.expires_at));
    const timer = window.setTimeout(refresh, Math.max(1000, Math.min(2_147_483_647, expires - Date.now() + 50)));
    return () => clearTimeout(timer);
  }, [generation, files, online, busy, refresh]);

  useEffect(() => {
    if (!generation || busy || !online) return;
    const controller = new AbortController();
    const finish = (state: Check) => setResult(previous =>
      previous?.key === scope && previous.epoch === epoch && previous.state === state
        ? previous : { key: scope, epoch, state });
    const check = async () => {
      const cached = readStage(key);
      const previous = latestFiles();
      const ids = cached ?? [];
      const checkId = scope + ':' + epoch;
      if ((isNew() || last.current === checkId) && cached && !ids.length && !previous.length) {
        last.current = checkId;
        finish('ready');
        return;
      }
      finish('checking');
      try {
        const result = await ChatAPI.validateChatStaging(chat, ids, generation, controller.signal);
        if (controller.signal.aborted) return;
        // A tab may have removed or consumed a file while this request was in
        // flight. Do not write an older snapshot over its newer inventory.
        if (JSON.stringify(readStage(key)) !== JSON.stringify(cached)) { refresh(); return; }
        const inventory = result.attachments;
        if (!Number.isInteger(result.unavailable) || result.unavailable < 0 || result.unavailable > ids.length
          || !Array.isArray(inventory) || inventory.length > 4 || new Set(inventory.map(f => f.id)).size !== inventory.length
          || !inventory.every(f => typeof f.id === 'string' && handle.test(f.id) && typeof f.name === 'string' && f.name.length
            && typeof f.mime === 'string' && Number.isSafeInteger(f.size) && f.size > 0
            && Number.isSafeInteger(f.expires_at))) throw new Error();
        const now = Date.now();
        const rows = inventory.filter(f => f.expires_at > now);
        const valid = rows.map(row => row.id);
        const missing = result.unavailable > 0 || rows.length !== inventory.length || ids.some(id => !valid.includes(id))
          || previous.some(file => !valid.includes(file.id));
        if (rows.length || previous.length) apply(chat, rows);
        const written = writeStage(key, valid);
        last.current = checkId;
        finish(missing || cached === null ? 'missing' : !written ? 'storage' : 'ready');
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof APIError && error.code === 'workspace_reset') {
          writeStage(key, []);
          if (previous.length) apply(chat, []);
          finish('reset');
        } else finish('failed');
      }
    };
    void Promise.resolve().then(() => { if (!controller.signal.aborted) void check(); });
    return () => controller.abort();
  }, [chat, generation, key, scope, online, busy, epoch, apply, refresh]);

  return { state, refresh, acknowledge, blocked: state !== 'ready' && state !== 'storage' };
}
