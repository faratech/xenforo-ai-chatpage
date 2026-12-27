import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APIError, ChatAPI, type ChatAttachment } from '../services/api';
import { clearAccountStages, readStage, stageKey, useStagedFiles, writeStage } from '../services/stagedFiles';

const id = 'att_' + 'a'.repeat(32);
const key = stageKey('first', 'conv_1');
const other = stageKey('other', 'conv_1');
const file = (): ChatAttachment => ({ id, size: 44, name: 'private.txt', mime: 'text/plain', expires_at: Date.now() + 600000 });
const check = () => vi.spyOn(ChatAPI, 'validateChatStaging');
function pendingCheck() {
  type Result = Awaited<ReturnType<typeof ChatAPI.validateChatStaging>>;
  let resolve!: (value: Result) => void;
  const promise = new Promise<Result>(done => { resolve = done; });
  return { promise, resolve };
}
const props = () => ({
  user: 'first', chat: 'conv_1', generation: '0' as string | undefined, online: true, busy: false,
  files: [] as ChatAttachment[], apply: vi.fn(),
});
const render = (input: ReturnType<typeof props>) => renderHook(useStagedFiles, { initialProps: input });
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('keeps only bounded distinct handles under an escaped principal and chat key', () => {
  expect(stageKey('a:b', 'c')).not.toBe(stageKey('a', 'b:c'));
  expect(writeStage(key, ['private.txt'])).toBe(false);
  expect(writeStage(key, [id,id])).toBe(false);
  expect(writeStage(key, Array.from({ length: 5 }, (_, i) => `att_${String(i).padStart(32, '0')}`))).toBe(false);
  localStorage.setItem(key, JSON.stringify([file()]));
  expect(readStage(key)).toBeNull();
  expect(writeStage(key, [id])).toBe(true);
  writeStage(other, [id]);
  writeStage(stageKey('first', 'conv_2'), [id]);
  clearAccountStages('first');
  expect(localStorage.length).toBe(1);
  expect(readStage(other)).toEqual([id]);
});

it('waits for explicit capabilities, identity and online validation before restoring files', async () => {
  writeStage(key, [id]);
  const api = check().mockResolvedValue({ attachments: [file()], unavailable: 0 });
  const p = props();
  const { result, rerender } = render({ ...p, generation: undefined });
  expect(api).not.toHaveBeenCalled();
  rerender({ ...p, online: false });
  expect(result.current.blocked).toBe(true);
  expect(api).not.toHaveBeenCalled();
  rerender(p);
  await waitFor(() => expect(result.current.state).toBe('ready'));
  expect(api).toHaveBeenCalledWith('conv_1', [id], '0', expect.any(AbortSignal));
  expect(p.apply).toHaveBeenCalledWith('conv_1', [expect.objectContaining({ id })]);
  expect(localStorage.getItem(key)).toBe(JSON.stringify([id]));
});

it('retains recoverable handles on errors, then rechecks on reconnect and surfaces expiry', async () => {
  writeStage(key, [id]);
  const api = check().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ attachments: [], unavailable: 1 });
  const p = props();
  const { result } = render(p);
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(readStage(key)).toEqual([id]);
  expect(p.apply).not.toHaveBeenCalled();
  act(() => window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(result.current.state).toBe('missing'));
  expect(readStage(key)).toEqual([]);
  expect(api).toHaveBeenCalledTimes(2);
  expect(result.current.blocked).toBe(true);
  act(() => result.current.acknowledge());
  expect(result.current.blocked).toBe(false);
});

it('typing in an empty composer does not restart validation or render a second ready state', async () => {
  const api = check().mockResolvedValue({ attachments: [], unavailable: 0 });
  const p = { ...props(), fresh: true };
  const commits = vi.fn();
  const { result, rerender } = renderHook((input: typeof p) => {
    commits();
    return useStagedFiles(input);
  }, { initialProps: p });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  commits.mockClear();
  await act(async () => rerender({ ...p, fresh: false }));
  expect(commits).toHaveBeenCalledTimes(1);
  expect(api).not.toHaveBeenCalled();
  rerender({ ...p, chat: 'conv_2', fresh: false });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  expect(api).toHaveBeenCalledOnce();
});

it('never installs metadata from a delayed validation after chat or identity switches', async () => {
  const gate = pendingCheck();
  const api = check().mockReturnValueOnce(gate.promise).mockResolvedValue({ attachments: [], unavailable: 0 });
  const p = props();
  const { rerender, result } = render(p);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  rerender({ ...p, chat: 'conv_2', user: 'other' });
  await waitFor(() => expect(result.current.state).toBe('ready'));
  await act(async () => gate.resolve({ attachments: [file()], unavailable: 0 }));
  expect(p.apply).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('does not resurrect a concurrent removal even before its storage event is delivered', async () => {
  writeStage(key, [id]);
  const gate = pendingCheck();
  const api = check().mockReturnValueOnce(gate.promise).mockResolvedValue({ attachments: [], unavailable: 0 });
  const p = { ...props(), files: [file()] };
  const { result } = render(p);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  localStorage.removeItem(key);
  await act(async () => gate.resolve({ attachments: [file()], unavailable: 0 }));
  await waitFor(() => expect(result.current.state).toBe('missing'));
  expect(p.apply).toHaveBeenCalledExactlyOnceWith('conv_1', []);
  expect(readStage(key)).toEqual([]);
});

it('recovers the server inventory after a crash and a quota failure without writing any file data', async () => {
  check().mockResolvedValue({ attachments: [file()], unavailable: 0 });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  const p = props();
  const { result } = render(p);
  await waitFor(() => expect(result.current.state).toBe('storage'));
  expect(result.current.blocked).toBe(false);
  expect(p.apply).toHaveBeenCalledOnce();
  expect(localStorage.length).toBe(0);
});

it('drops an invalid local envelope only after the server responds, without sending its values', async () => {
  localStorage.setItem(key, 'broken');
  const api = check().mockResolvedValue({ attachments: [], unavailable: 0 });
  const { result } = render(props());
  await waitFor(() => expect(result.current.state).toBe('missing'));
  expect(api.mock.calls[0][1]).toEqual([]);
  expect(readStage(key)).toEqual([]);
});

it('refuses unverified, malformed or already expired metadata and clears stale data after a wipe', async () => {
  writeStage(key, [id]);
  check().mockResolvedValueOnce({ attachments: [{ ...file(), id: 'not-an-id' }], unavailable: 0 })
    .mockResolvedValueOnce({ attachments: [{ ...file(), expires_at: 1 }], unavailable: 0 })
    .mockRejectedValueOnce(new APIError('Changed', { code: 'workspace_reset' }));
  const p = props();
  const { result } = render(p);
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(readStage(key)).toEqual([id]);
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.state).toBe('missing'));
  expect(p.apply).not.toHaveBeenCalled();
  writeStage(key, [id]);
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.state).toBe('reset'));
  expect(readStage(key)).toEqual([]);
  expect(result.current.blocked).toBe(true);
});
