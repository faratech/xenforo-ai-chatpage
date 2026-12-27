import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatAPI, StreamProtocolError } from '../services/api';
import { coverage, normalizeCapabilities, normalizeResponseDetails, normalizeEvidence, validSearch } from '../services/supportContracts';
import { accountMessages, sameTranscript } from '../services/historyLimits';
import { prepareHistory } from '../services/historyContext';

const id = '1'.repeat(32);
const ref = { id, revision: 3 };
const pending = 'att_' + 'c'.repeat(32);
const message = 'Check Windows Update';
const generation = 'd'.repeat(32);
const user_context = { device: ref };
const request = { generation, user_context, file_intent: 'staged' };
const history = [{ role: 'user' as const, content: 'Earlier' }];

const stream = (end = true) => new Response('data: {"type":"response.output_text.delta","delta":"  New\\\\text\\n\\n"}\n\n'
  + (end ? 'data: {"type":"chat.stream.completed"}\n\n' : 'data: [DONE]\n\n'), {
  headers: { 'content-type': 'text/event-stream' },
});
const body = (n: number) => vi.mocked(fetch).mock.calls[n][1]!.body;
beforeEach(() => {
  ChatAPI.setExpectedIdentityId('verified');
  ChatAPI.setCsrfToken('token');
});
afterEach(() => {
  ChatAPI.setExpectedIdentityId('');
  ChatAPI.setCsrfToken('');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('requires the generation guard for member controls, independent of guest editing', () => {
  const flags = { version: 1, features: { answer_editor: true, diagnostics: true, pdf_review: true, staged_files: true, workspace: true }, limits: {} };
  expect(normalizeCapabilities(flags).features).toEqual({ diagnostics: true, branches: false, answer_editor: true });
  expect(normalizeCapabilities({ ...flags, workspace_generation: '0' }).features).toMatchObject(flags.features);
  expect(normalizeCapabilities({ ...flags, workspace_generation: 0 }).features.workspace).toBeUndefined();
  expect(normalizeCapabilities({ ...flags, workspace_generation: generation, features: { pdf_review: true } }).features.pdf_review).toBeUndefined();
});

it('sends a versioned stateless context with bounded history, excluding labels and saved properties', async () => {
  const details = normalizeResponseDetails({ request: { ...request,
    user_context: { device: { ...ref, title: 'Hidden', build: '26100.120' }, copy: ref }, private: 'text' } });
  expect(details).toEqual({ request });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream()));
  await ChatAPI.sendMessage(message, { conversationId: 'conv_a', request: details?.request, history, attachmentIds: [pending], clearRevision: 4 });
  expect(JSON.parse(String(body(0)))).toEqual({
    message, expected_identity_id: 'verified', _xfToken: 'token', options_version: 2, action: 'chatWithOptions',
    ...request, history, attachment_ids: [pending], reset_conversation: true, client_conversation_id: 'conv_a', clear_revision: 4,
  });
});

it('binds the selected public terms to a private retry and excludes them from ordinary history', async () => {
  const search = { source_scope: 'compare' as const, search_terms: 'Windows 11 build' };
  expect(normalizeCapabilities({ version: 1, features: { source_compare: true }, limits: {} }).features.source_compare).toBeUndefined();
  const messages = accountMessages([{ id: 'question', timestamp: 2, role: 'user', rawContent: 'My question',
    details: { request: search } }]);
  expect(messages[0].details?.request).toEqual(search);
  expect(prepareHistory(messages).history).toEqual([{ role: 'user', content: 'My question' }]);
  const original = { id: 'conv_a', title: 'Windows', messages };
  expect(sameTranscript(original, { ...original, messages: [{ ...messages[0], details: undefined }] })).toBe(false);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream()));
  await ChatAPI.sendMessage('Quoted answer and private question', { conversationId:'conv_a', request: { ...request, ...search }, history });
  expect(JSON.parse(String(body(0)))).toMatchObject({ ...search, options_version: 2, reset_conversation: true, history, user_context });
  expect(validSearch('x'.repeat(160))).toBe(true);
  for (const value of ['', 'trim ', 'a\nb', '🔍'.repeat(81), 'x'.repeat(161), {}, null]) {
    expect(validSearch(value)).toBe(false);
  }
});

it('keeps source coverage independent and rejects mislabeled result domains', () => {
  const items = normalizeEvidence([
    { id:'a',kind:'forum',title:'Post',url:'https://windowsforum.com/threads/1/',status:'found',published_at:'2025-03-02' },
    { id:'b',kind:'forum',title:'No additional results',status:'unavailable' },
    { id:'c',kind:'microsoft',title:'Not Microsoft',url:'https://learn.microsoft.com.example.org/path',status:'found' },
    { id:'d',kind:'microsoft',title:'No results',status:'unverified' },
  ]);
  expect(items.map(r => r.id)).toEqual(['a','b','d']);
  expect(coverage(items, 'forum')).toBe('partial');
  expect(coverage(items, 'microsoft')).toBe('empty');
  expect(coverage([], 'microsoft')).toBe('unavailable');
});

it('verifies account retry references without including the selection in ordinary history or shares', () => {
  const messages = accountMessages([{ id: 'q', rawContent: message, role: 'user', timestamp: 1, details: { request } }]);
  expect(messages[0].details?.request).toEqual(request);
  expect(prepareHistory(messages).history).toEqual([{ role: 'user', content: message }]);
  const chat = { id: 'conv_a', title: 'title', messages };
  expect(sameTranscript(chat, { ...chat, messages: [{ ...messages[0], details: undefined }] })).toBe(false);
  expect(sameTranscript(chat, { ...chat, messages: [{ ...messages[0], details: { request: { ...request,
    user_context: { device: { id, revision: 4 } } } } }] })).toBe(false);
});

it('isolates copy revisions from the saved conversation, files, context and temporary transcript', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream()).mockResolvedValueOnce(stream(false)));
  const revision = { text: '  local\r\n', format: 'ps1' as const };
  const response = await ChatAPI.sendMessage('Shorten this', {
    revision, conversationId: 'conv_test', history, request, supportContractVersion: 1, attachmentIds: [pending], clearRevision: 10,
  });
  expect(response.text).toBe('  New\\text\n\n');
  expect(JSON.parse(String(body(0)))).toEqual({ ...revision, instruction: 'Shorten this', copy_version: 1,
    action: 'reviseChatCopy', expected_identity_id: 'verified', _xfToken: 'token' });
  expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ cache: 'no-store', redirect: 'error' });
  await expect(ChatAPI.sendMessage('Change this', { revision })).rejects.toBeInstanceOf(StreamProtocolError);
});

it('separates PDF extraction from staging and protects every workspace request', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('{"success":true}')));
  const file = new File(['pages'], 'report.pdf');
  const draft = { kind: 'project' as const, title: 'Title', body: { instructions: 'Windows 11', notes: [] }, chats: ['conv_test'] };
  await ChatAPI.extractChatPdf(file, new AbortController().signal);
  await ChatAPI.uploadChatAttachment(new File(['approved'], 'report.pdf.reviewed.txt'), { generation, conversationId: 'conv_test' });
  await ChatAPI.validateChatStaging('conv_test', [pending], generation);
  await ChatAPI.listChatItems();
  await ChatAPI.getChatItem(id);
  await ChatAPI.saveChatItem(draft, generation);
  await ChatAPI.listProjectChats(id, 'Windows');
  await ChatAPI.deleteChatItem({ ...draft, id, revision: 3, updated_at: 2, expires_at: 3 }, generation);
  const sent = Array.from({ length: 8 }, (_, i) => i < 2 ? Object.fromEntries((body(i) as FormData).entries()) : JSON.parse(String(body(i))));
  for (const row of sent) expect(row).toMatchObject({ _xfToken: 'token', expected_identity_id: 'verified' });
  expect(sent[0].action).toBe('extractChatPdf');
  expect(sent[0].stage_version).toBeUndefined();
  expect(sent[1]).toMatchObject({ action: 'stageChatAttachment', stage_version: '1', generation, client_conversation_id: 'conv_test' });
  expect(sent[2]).toMatchObject({ action: 'validateChatStaging', inventory: true, attachment_ids: [pending] });
  expect(sent[5]).toMatchObject({ action: 'saveChatItem', ...draft, expected_revision: 0, generation });
  expect(sent[6]).toMatchObject({ project_id: id, query: 'Windows' });
  expect(sent[7]).toMatchObject({ action: 'deleteChatItem', id, expected_revision: 3, generation, intent: 'delete_item_v1' });
  ChatAPI.setCsrfToken('');
  await expect(ChatAPI.listChatItems()).rejects.toMatchObject({ code: 'csrf_unavailable' });
  await expect(ChatAPI.sendMessage('Edit', { revision: { text: 'test', format: 'md' } })).rejects.toMatchObject({ code: 'csrf_unavailable' });
  expect(fetch).toHaveBeenCalledTimes(8);
});
