import { useCallback, useEffect, useRef, useState } from 'react';
import { APIError, ChatAPI } from '../services/api';
import { findingLabels, type ForumAssist, type ForumSuggestion } from '../services/memberForum';

export const forumId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  n => n.toString(16).padStart(2, '0')).join('');

export function forumLink(path: string): string | undefined {
  if (typeof path !== 'string' || !/^\/(?![/\\])/.test(path) || /[\p{Cc}\\]/u.test(path)) return;
  try {
    const target = new URL(path, window.location.origin);
    if (target.origin === window.location.origin) return target.href;
  } catch { /* A stale or malformed reference stays inert. */ }
}

export function forumNotice(error: unknown): string {
  if (error instanceof APIError) {
    if (error.code === 'rate_limited') return 'Please wait before trying again.';
    if (error.code === 'captcha_required') return 'Retry the security check.';
    if (error.code?.startsWith('draft_')) return 'AI writing is unavailable. See Sources.';
    if (error.code?.startsWith('csrf') || error.code?.startsWith('identity')) {
      return 'Your session changed. Copy edits before signing in again.';
    }
    // The member endpoint returns fixed explanations for its own validation
    // errors. Do not echo unstructured transport errors or upstream failures.
    if (error.code && error.status && error.status < 500 && !error.message.startsWith('HTTP ')) return error.message;
  }
  return 'Check your connection and try again.';
}

type Job = Pick<ForumAssist, 'mode' | 'ids' | 'notes' | 'question' | 'evidence'>;
export type BriefingCache = Map<string, ForumSuggestion | undefined>;

/** Dispatch only for an explicit gesture. A Turnstile continuation keeps the original id. */
export function useForumAssistant(onGenerated: () => void) {
  const active = useRef<AbortController | null>(null);
  const automatic = useRef<{ cache: BriefingCache; key: string } | null>(null);
  const [challenge, setChallenge] = useState<ForumAssist>();
  const [result, setResult] = useState<ForumSuggestion>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setChallenge(undefined);
    setError('');
    setResult(undefined);
  }, []);
  useEffect(() => () => active.current?.abort(), []);
  const run = useCallback(async (job: ForumAssist) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    setChallenge(undefined);
    setError('');
    setResult(undefined);
    try {
      const value = await ChatAPI.memberForum('assistForumPosts', job, ctl.signal);
      if (ctl.signal.aborted) return;
      if (job.mode === 'reply' ? !('body' in value && typeof value.body === 'string' && value.body.trim())
        : !('findings' in value && Array.isArray(value.findings) && value.findings.length && value.findings.length <= 4
          && value.findings.every(f => Object.prototype.hasOwnProperty.call(findingLabels, f.kind)
            && (f.headline === undefined || (typeof f.headline === 'string' && f.headline.length <= 180))
            && Array.isArray(f.ids) && f.ids.length && f.ids.every((id: number) => job.ids.includes(id))
            && typeof f.text === 'string' && f.text.trim()))) {
        throw new APIError('Incomplete suggestion', { code: 'draft_incomplete' });
      }
      const memo = automatic.current;
      if (memo?.cache.has(memo.key)) memo.cache.set(memo.key, value);
      setResult(value);
      onGenerated();
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (e instanceof APIError && e.code === 'captcha_required' && !job.captcha_token) setChallenge(job);
      else setError(forumNotice(e));
    } finally {
      if (active.current === ctl) {
        active.current = null;
        setBusy(false);
      }
    }
  }, [onGenerated]);
  const start = useCallback((job: Job, memo?: { cache: BriefingCache; key: string }) => {
    if (active.current) return;
    automatic.current = memo ?? null;
    if (memo) {
      // A repeated open checks current permissions first. Never resubmit an
      // interrupted or failed generation without another deliberate request.
      if (memo.cache.has(memo.key)) { setResult(memo.cache.get(memo.key)); return; }
      // Keep the last few evidence sets in this member session. Returning
      // from a temporary filter must not charge for the previous edition.
      if (memo.cache.size >= 8) memo.cache.delete(memo.cache.keys().next().value!);
      memo.cache.set(memo.key, undefined);
    }
    void run({ ...job, request_id: forumId() });
  }, [run]);
  const verify = useCallback((token: string) => {
    if (challenge && token) void run({ ...challenge, captcha_token: token });
  }, [challenge, run]);
  return { start, stop, busy, challenge, verify, result, error };
}
