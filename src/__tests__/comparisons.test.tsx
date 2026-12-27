import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { lineChanges } from '../services/lineChanges';
import { CompareReplies } from '../components/CompareReplies';
import { WorkspaceDialog } from '../components/WorkspaceDialog';
import { ChatAPI } from '../services/api';
import type { Conversation } from '../types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('reconstructs both versions exactly, including repeated lines, spaces, CRLF and missing final newline', () => {
  const pieces = ['', 'a', '\n', 'a\n\n', 'a\nb\n', '\tb\r\na\n', 'b\ra\r', 'x\nx\ny\nx', '🪟\n b  \n'];
  for (const before of pieces) for (const after of pieces) {
    const rows = lineChanges(before, after)!;
    expect(rows.filter(row => row.kind !== 'Added').map(row => row.text).join('')).toBe(before);
    expect(rows.filter(row => row.kind !== 'Removed').map(row => row.text).join('')).toBe(after);
  }
  expect(lineChanges('a\nb\nc', 'a\nc')).toEqual([
    { kind: 'Same', text: 'a\n', number: 1 },
    { kind: 'Removed', text: 'b\n', number: 2 },
    { kind: 'Same', text: 'c', number: 2 },
  ]);
  expect(lineChanges('\n'.repeat(2000), '')).toBeUndefined();
  expect(lineChanges('a\n'.repeat(600), 'b\n'.repeat(600))).toBeUndefined();
  expect(lineChanges('x'.repeat(132000), 'y')).toBeUndefined();
});

it('makes the original and edited line endings visible without executing markup', async () => {
  const send = vi.spyOn(ChatAPI, 'sendMessage');
  render(<WorkspaceDialog initial={{ answer: 'Write-Output 1\r\n' }} currentChat="conv_1"
    selection={{}} onSelection={vi.fn()} onOpenChat={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Your copy'), { target: { value: '<script>unsafe()</script>' } });
  fireEvent.click(screen.getByText('Changes from original'));
  const view = await screen.findByRole('region', { name: 'Line changes' });
  expect(view).toHaveTextContent('Removed line');
  expect(view).toHaveTextContent('Added line');
  expect(view).toHaveTextContent('CRLF');
  expect(view).toHaveTextContent('no newline');
  expect(view.querySelector('script')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

const chat = (id: string): Conversation => ({
  id, title: 'Repeated title', createdAt: 1, updatedAt: 2, messages: [
    { id: 'first_welcome', role: 'ai', status: 'complete', timestamp: 1, rawContent: 'welcome' },
    { id: 'msg_1', role: 'ai', status: 'complete', timestamp: 2, rawContent: 'first ' + id },
    { id: 'msg_2', role: 'ai', status: 'complete', timestamp: 3, rawContent: 'second ' + id },
    { id: 'msg_3', role: 'ai', status: 'interrupted', timestamp: 4, rawContent: 'partial' },
    { id: 'msg_4', role: 'user', status: 'complete', timestamp: 5, rawContent: 'question' },
  ],
});

it('compares only completed replies, swaps chat-qualified IDs and reacts to deletion', () => {
  const send = vi.spyOn(ChatAPI, 'sendMessage');
  const list = ['a', 'b', 'c'].map(chat);
  const ui = (family: Conversation[]) => <CompareReplies family={family} current="b" onClose={vi.fn()} />;
  const { rerender } = render(ui(list));
  expect(screen.getByLabelText('First reply text').textContent).toBe('second b');
  expect(screen.getByLabelText('Second reply text').textContent).toBe('second a');
  for (const text of ['welcome', 'partial', 'question']) expect(document.body).not.toHaveTextContent(text);
  fireEvent.change(screen.getByLabelText('First reply'), { target: { value: 'msg_1' } });
  fireEvent.click(screen.getByText('Swap replies'));
  expect(screen.getByLabelText('Second reply text').textContent).toBe('first b');
  fireEvent.change(screen.getByLabelText('First approach'), { target: { value: 'c' } });
  expect(screen.getByLabelText('First reply text').textContent).toBe('second c');
  rerender(ui(list.slice(0, 2)));
  expect(screen.queryByLabelText('First reply text')).toBeNull();
  expect(document.body).not.toHaveTextContent('second c');
  expect(send).not.toHaveBeenCalled();
});
