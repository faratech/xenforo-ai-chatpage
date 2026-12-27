import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDialog } from '../components/WorkspaceDialog';
import { APIError, ChatAPI } from '../services/api';
import type { WorkspaceItem } from '../services/workspace';
import * as downloads from '../utils/downloadFile';

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const field = (name: string) => screen.getByRole('textbox', { name });
const set = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const common = () => ({ onClose: vi.fn(), currentChat: 'conv_a', selection: {}, onSelection: vi.fn(), onOpenChat: vi.fn() });
const base = { id: 'c'.repeat(32), revision: 5, title: 'Laptop', updated_at: 1, expires_at: Date.now() + 10000000 };
const device: WorkspaceItem = { ...base, kind: 'device', body: { build: '26100', device: 'Laptop', style: '', edition: '' } };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('guest copies render inert text, undo edits and download the original whitespace without saving', () => {
  const original = '  A\r\n<script>unsafe()</script>\r\n';
  const download = vi.spyOn(downloads, 'downloadFile').mockImplementation(() => {});
  const send = vi.spyOn(ChatAPI, 'sendMessage');
  const props = common();
  render(<WorkspaceDialog {...props} initial={{ answer: original }} />);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(document.querySelector('script')).toBeNull();
  set('Your copy', 'new');
  click('Undo');
  expect(field('Your copy')).toHaveValue(original.replace(/\r\n/g, '\n'));
  click('Download');
  const file = download.mock.calls[0][0];
  expect(file.filename).toBe('Answer copy.md');
  expect(file.blob.size).toBe(new TextEncoder().encode(original).length);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('File format'), { target: { value: 'ps1' } });
  click('Download');
  expect(download.mock.calls[1][0].filename).toBe('Answer copy.ps1');
  click('Close workspace');
  expect(props.onClose).not.toHaveBeenCalled();
  click('Discard changes');
  expect(props.onClose).toHaveBeenCalledOnce();
});

it('stopping a proposed edit keeps the accepted text even if the provider resolves later', async () => {
  let finish!: () => void;
  const send = vi.spyOn(ChatAPI, 'sendMessage').mockImplementation((_text, options) => new Promise(resolve => {
    options?.onChunk?.('partial', []);
    finish = () => resolve({ text: 'late', annotations: [] });
  }));
  render(<WorkspaceDialog {...common()} initial={{ answer: 'original' }} generation="0" />);
  set('Your copy', 'manual edit');
  set('Request an AI edit', 'Condense');
  click('Propose edit');
  expect(field('Proposed edit')).toHaveValue('partial');
  expect(screen.queryByRole('button', { name: 'Apply edit' })).toBeNull();
  click('Stop edit');
  expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
  finish();
  await waitFor(() => expect(field('Your copy')).toHaveValue('manual edit'));
  expect(screen.queryByText('late')).toBeNull();
  click('Undo');
  expect(field('Your copy')).toHaveValue('original');
});

it('a complete proposal needs explicit acceptance and can be undone', async () => {
  vi.spyOn(ChatAPI, 'sendMessage').mockResolvedValue({ text: '  revised\n', annotations: [] });
  render(<WorkspaceDialog {...common()} initial={{ answer: 'original' }} generation="0" />);
  set('Request an AI edit', 'Clarify');
  click('Propose edit');
  await screen.findByText('Apply edit');
  expect(field('Your copy')).toHaveValue('original');
  click('Apply edit');
  expect(field('Your copy')).toHaveValue('  revised\n');
  click('Undo');
  expect(field('Your copy')).toHaveValue('original');
});

it('unwraps a mirrored edit envelope only on completion and can show the original reply', async () => {
  const document = '- [ ] Check build\n- [ ] Windows Update\n\n';
  const raw = JSON.stringify({ format: 'md', document });
  vi.spyOn(ChatAPI, 'sendMessage').mockResolvedValue({ text: raw, annotations: [] });
  render(<WorkspaceDialog {...common()} initial={{ answer: 'original' }} generation="0" />);
  set('Request an AI edit', 'Make a checklist');
  click('Propose edit');
  await screen.findByText('Apply edit');
  expect(field('Proposed edit')).toHaveValue(document);
  click('Show raw reply');
  expect(field('Proposed edit')).toHaveValue(raw);
  click('Show document text');
  expect(field('Your copy')).toHaveValue('original');
  click('Apply edit');
  expect(field('Your copy')).toHaveValue(document);
});

it.each([
  ['{"format":"md","document":"old"}', '{"format":"md","document":"new"}'],
  ['text', '{"format":"conf","document":"new"}'],
  ['text', '{"format":"md","document":"new","more":true}'],
  ['text', '{"format":"md","document":'],
])('leaves JSON documents, unrelated formats and literal braces as received (%s)', async (answer, text) => {
  vi.spyOn(ChatAPI, 'sendMessage').mockResolvedValue({ text, annotations: [] });
  render(<WorkspaceDialog {...common()} initial={{ answer }} generation="0" />);
  set('Request an AI edit', 'Revise');
  click('Propose edit');
  await screen.findByText('Apply edit');
  expect(field('Proposed edit')).toHaveValue(text);
  expect(screen.queryByText('Show raw reply')).toBeNull();
});

it('cannot acknowledge a truncated save, change the source or silently leave a dirty form', async () => {
  const props = common();
  vi.spyOn(ChatAPI, 'saveChatItem').mockResolvedValue({ item: { ...base, revision: 1, title: 'Answer copy',
    kind: 'copy', body: { original: 'keep', text: 'truncated', format: 'md' } } });
  render(<WorkspaceDialog {...props} initial={{ answer: 'keep' }} generation="0" />);
  set('Your copy', 'truncated\n\n');
  click('Save');
  await screen.findByText(/could not confirm/i);
  expect(field('Your copy')).toHaveValue('truncated\n\n');
  expect(props.onClose).not.toHaveBeenCalled();
  click('My workspace');
  click('Cancel');
  expect(field('Your copy')).toHaveValue('truncated\n\n');
});

it('requires an explicit selection and rejects stale edits while keeping the working fields', async () => {
  const props = common();
  vi.spyOn(ChatAPI, 'getChatItem').mockResolvedValue({ item: device });
  vi.spyOn(ChatAPI, 'saveChatItem').mockRejectedValue(new APIError('Changed remotely', { code: 'workspace_changed' }));
  render(<WorkspaceDialog {...props} initial={{ id: base.id }} generation="0" />);
  await screen.findByLabelText('OS build');
  set('OS build', '26200');
  expect(props.onSelection).not.toHaveBeenCalled();
  click('Save and use');
  await screen.findByText('Changed remotely');
  expect(field('OS build')).toHaveValue('26200');
  expect(props.onSelection).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});

it('deleting a selected device requires confirmation and leaves other selections intact', async () => {
  const props = common();
  const project = { id: '9'.repeat(32), title: 'Work', revision: 1 };
  vi.spyOn(ChatAPI, 'getChatItem').mockResolvedValue({ item: device });
  vi.spyOn(ChatAPI, 'listChatItems').mockResolvedValue({ items: [] });
  const remove = vi.spyOn(ChatAPI, 'deleteChatItem').mockResolvedValue({ success: true });
  render(<WorkspaceDialog {...props} selection={{ device, project }} initial={{ id: base.id }} generation="0" />);
  await screen.findByLabelText('OS build');
  click('Delete');
  expect(remove).not.toHaveBeenCalled();
  click('Confirm delete');
  await waitFor(() => expect(props.onSelection).toHaveBeenCalledWith({ device: undefined, project }));
  expect(remove).toHaveBeenCalledWith(device, '0', expect.any(AbortSignal));
});
