import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAPI, IncompleteStreamError } from '../services/api';

const sse = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;
const response = (chunks: string[]) => new Response(new ReadableStream<Uint8Array>({ start(controller) {
  const encoder = new TextEncoder();
  chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk)));
  controller.close();
} }), { headers: { 'content-type': 'text/event-stream' } });
const body = () => {
  const calls = vi.mocked(fetch).mock.calls;
  return JSON.parse(String(calls[calls.length - 1]?.[1]?.body)) as Record<string, unknown>;
};

beforeEach(() => { ChatAPI.setExpectedIdentityId('identity_test'); ChatAPI.setCsrfToken('csrf_test'); });
afterEach(() => { ChatAPI.setExpectedIdentityId(''); ChatAPI.setCsrfToken(''); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('turn details and branches', () => {
  it('never sends browser-supplied provider opt-ins', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([sse({ type: 'chat.stream.completed' })])));
    await ChatAPI.sendMessage('Help with this PC', { supportContractVersion: 1 });
    expect(body()).toMatchObject({ support_contract_version: 1, expected_identity_id: 'identity_test' });
    expect(body()).not.toHaveProperty('chat_ui_support');
    expect(body()).not.toHaveProperty('chat_ui_evidence');
  });

  it('returns bounded details received after provider completion and across chunk boundaries', async () => {
    const onDetails = vi.fn(), onActivity = vi.fn();
    const frames = sse({ type: 'response.output_text.delta', delta: 'The answer' })
      + sse({ type: 'response.completed', response: { id: 'resp_1' } })
      + sse({ type: 'chat.context', context: { mode: 'chat', included_attachment_ids: [], history_items: 2, history_limit: 250, history_item_bytes: 32768 } })
      + sse({ type: 'chat.evidence', evidence: [{ id: 'ev_1', kind: 'microsoft', title: 'Microsoft Docs', url: 'https://learn.microsoft.com/windows' }] })
      + sse({ type: 'chat.activity', activity: { id: 'tool_1', label: 'Checking sources', state: 'failed', detail: 'private raw error' } })
      + sse({ type: 'chat.stream.completed', response_id: 'resp_1' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(Array.from({ length: Math.ceil(frames.length / 13) }, (_, index) => frames.slice(index * 13, index * 13 + 13)))));
    const result = await ChatAPI.sendMessage('Help', { onDetails, onActivity });
    expect(result.text).toBe('The answer');
    expect(result.details).toEqual({ evidence: [expect.objectContaining({ id: 'ev_1' })] });
    expect(onDetails).toHaveBeenCalled();
    expect(onActivity).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'tool_1', state: 'failed' })]));
    expect(JSON.stringify(onActivity.mock.calls)).not.toContain('private raw error');
  });

  it('does not accept provider completion as terminal even when presentation details exist', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      sse({ type: 'response.output_text.delta', delta: 'Partial answer' }), sse({ type: 'chat.evidence', evidence: [{ id: 'ev_1', kind: 'web', title: 'Source' }] }), sse({ type: 'response.completed', response: { id: 'resp_1' } }),
    ])));
    await expect(ChatAPI.sendMessage('Help')).rejects.toBeInstanceOf(IncompleteStreamError);
  });

  it('lets a chat that is still closing its previous turn be asked again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(
      JSON.stringify({ error: 'Busy', code: 'conversation_busy', retry_after: 2 }), { status: 409, headers: { 'content-type': 'application/json' } }))));
    await expect(ChatAPI.sendMessage('Help')).rejects.toMatchObject({ code: 'conversation_busy', retryable: true, retryAfterMs: 2000 });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(
      JSON.stringify({ error: 'Changed', code: 'turn_conflict' }), { status: 409, headers: { 'content-type': 'application/json' } }))));
    await expect(ChatAPI.sendMessage('Help')).rejects.toMatchObject({ code: 'turn_conflict', retryable: false });
  });

  it('replays a completed recovered turn after transport loss with identical history fingerprints', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const history = [{ role: 'user' as const, content: 'The adapter fails after sleep.' }];
    const options = { conversationId: 'conv_recovery', turnId: 'turn_recovery_lost', history };
    let pullCount = 0;
    const lostAfterCompletion = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pullCount++ === 0) controller.enqueue(new TextEncoder().encode(sse({ type: 'response.output_text.delta', delta: 'Completed answer' })));
        else controller.error(new TypeError('Transport lost after server ledger completion'));
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url: unknown, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
      requests.push(payload);
      if (requests.length === 1) return Promise.resolve(new Response(JSON.stringify({ error: 'Restore local history.', code: 'history_required' }), { status: 409, headers: { 'content-type': 'application/json' } }));
      if (requests.length === 2) return Promise.resolve(lostAfterCompletion);
      // Emulate PHP's completed ledger: a different history cannot replay.
      if (JSON.stringify(payload.history) !== JSON.stringify(requests[1]!.history)) return Promise.resolve(new Response(JSON.stringify({ error: 'Turn request changed', code: 'turn_conflict' }), { status: 409, headers: { 'content-type': 'application/json' } }));
      return Promise.resolve(response([sse({ type: 'response.output_text.delta', delta: 'Completed answer' }), sse({ type: 'chat.stream.completed', replayed: true })]));
    }));

    await expect(ChatAPI.sendMessage('What next?', options)).rejects.toThrow();
    await expect(ChatAPI.sendMessage('What next?', options)).resolves.toMatchObject({ text: 'Completed answer' });
    expect(requests).toHaveLength(3);
    expect(requests[0]).not.toHaveProperty('history');
    expect(requests[1]!.history).toEqual(history);
    expect(requests[2]!.history).toEqual(history);
    expect(requests.map(request => request.reset_conversation)).toEqual([undefined, true, true]);
    expect(vi.mocked(fetch).mock.calls.map(call => new Headers(call[1]?.headers).get('X-WF-Turn-Id'))).toEqual(Array(3).fill(options.turnId));
  });

  it('deduplicates repeated presentation events and filters malicious URLs/actions', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      sse({ type: 'chat.support_card', card: { id: 'step_1', execute: 'private action' } }),
      sse({ type: 'chat.evidence', evidence: [{ id: 'ev_1', title: 'Unsafe', kind: 'web', url: 'javascript:alert(1)', raw: 'private raw payload' }] }),
      sse({ type: 'chat.evidence', evidence: [{ id: 'ev_1', title: 'Unsafe', kind: 'web', url: 'javascript:alert(1)' }] }),
      sse({ type: 'chat.stream.completed' }),
    ])));
    const result = await ChatAPI.sendMessage('Help');
    expect(result.details?.evidence).toEqual([{ id: 'ev_1', title: 'Unsafe', kind: 'web' }]);
    expect(JSON.stringify(result.details)).not.toContain('private');
  });

  it('keeps a fork operation tied to its source revision and explicit attachment selection', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, conversation: { id: 'conv_fork', revision: 1 } }), { headers: { 'content-type': 'application/json' } })));
    await ChatAPI.forkConversation({ sourceConversationId: 'conv_source', expectedRevision: 7, forkMessageId: 'user_1', kind: 'regenerate', attachmentIds: ['att_1'] });
    expect(body()).toMatchObject({ action: 'forkConversation', source_conversation_id: 'conv_source', expected_revision: 7, fork_message_id: 'user_1', kind: 'regenerate', attachment_ids: ['att_1'], _xfToken: 'csrf_test' });
  });
});

it('accepts a bounded recovery frame across chunks without putting it in saved details', async () => {
  const handle = 'att_' + '1'.repeat(32);
  const context = {
    mode: 'chat', included_attachment_ids: [handle], history_items: 20, history_limit: 20,
    recovery_used: true, history_truncated: true, history_item_bytes: 4000, raw: 'not-for-users',
  };
  const frames = sse({ type: 'chat.context', context })
    + sse({ type: 'response.completed' })
    + sse({ type: 'chat.context', context: { mode: 'other' } })
    + sse({ type: 'response.output_text.delta', delta: 'Restored reply' })
    + sse({ type: 'chat.stream.completed', replayed: true });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([frames.slice(0, 27), frames.slice(27)])));
  const onDetails = vi.fn();
  const result = await ChatAPI.sendMessage('Continue', { onDetails, turnId: 'restored' });
  expect(result.context).toEqual({ included: [handle], recovered: true, truncated: true });
  expect(result.details).toBeUndefined();
  expect(onDetails).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toContain('not-for-users');
});

describe('explicit chat options', () => {
  it('uses an ordinary unmodified payload unless a source or thread was selected', async () => {
    const get = () => response([sse({ type: 'chat.stream.completed' })]);
    vi.stubGlobal('fetch', vi.fn(get));
    await ChatAPI.sendMessage('What is DNS?', { conversationId: 'conv_example' });
    expect(body()).toEqual({ message: 'What is DNS?', expected_identity_id: 'identity_test', client_conversation_id: 'conv_example' });
  });

  it('retains both selections on history recovery with exactly the same turn', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"code":"history_required"}', { status: 409 }))
      .mockResolvedValueOnce(response([sse({ type: 'chat.stream.completed', replayed: true })]));
    vi.stubGlobal('fetch', fetcher);
    const request = { source_scope: 'microsoft' as const, public_thread: { id: 9, revision: 'd'.repeat(64) } };
    await ChatAPI.sendMessage('Check this', { request, turnId: 'same-turn', conversationId: 'conv_1',
      history: [{ role: 'user', content: 'Previous question' }] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, options] of fetcher.mock.calls) {
      expect(JSON.parse(options.body)).toMatchObject({ ...request, action: 'chatWithOptions', options_version: 1 });
      expect(options.headers['X-WF-Turn-Id']).toBe('same-turn');
    }
    expect(body().reset_conversation).toBe(true);
  });

  it('never retries temporary text as a saved turn or logs malformed private frames', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"code":"history_required"}', { status: 409 }))
      .mockResolvedValueOnce(response(['data: invalid-private-output\n\n']));
    const warn = vi.spyOn(console, 'warn');
    vi.stubGlobal('fetch', fetcher);
    const history = [{ role: 'user' as const, content: 'Private input' }, { role: 'assistant' as const, content: 'A' }];
    await expect(ChatAPI.sendMessage('Temporary question', { temporary: true, history })).rejects.toMatchObject({ status: 409 });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: 'no-store', redirect: 'error' });
    expect(body()).toEqual({ action: 'temporaryChat', temporary_version: 1, text: 'Temporary question', history,
      expected_identity_id: 'identity_test' });
    window.localStorage.setItem('debug_sse', 'true');
    try {
      await expect(ChatAPI.sendMessage('Temporary question', { temporary: true })).rejects.toMatchObject({ name: 'StreamProtocolError' });
      expect(warn).not.toHaveBeenCalled();
    } finally { window.localStorage.removeItem('debug_sse'); }
  });

  it.each(['javascript:alert(1)', 'https://example.com/threads/9/'])('rejects foreign thread previews %s', async url => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      thread: { id: 9, url, count: 1, title: 'Title', revision: 'e'.repeat(64) },
    }))));
    await expect(ChatAPI.previewThread(9, new AbortController().signal)).rejects.toBeInstanceOf(Error);
  });
});
