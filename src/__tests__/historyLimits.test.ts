import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { accountMessages, historyLimit, saveMatches, storableText, transcriptTitle } from '../services/historyLimits';

const row = (rawContent: string, id = 'a'): Message => ({ id, role: 'ai', timestamp: 1234567890000, rawContent });

describe('saved transcript limits', () => {
  it('preserves answer evidence during a fork without syncing private retry options', () => {
    const request = { source_scope: 'forum' as const, public_thread: { id: 101, revision: 'a'.repeat(64) } };
    const evidence = [{ id: 'found', kind: 'forum' as const, title: 'Windows Update', status: 'found' as const }];
    const question: Message = { ...row('Question', 'q'), role: 'user', details: { request } };
    const answer = { ...row('Reply'), details: { evidence } };
    const saved = accountMessages([question, answer]);
    expect(saved[0].details).toBeUndefined();
    expect(saved[1].details).toEqual(answer.details);
    expect(question.details?.request).toEqual(request);
  });
  it('generates single-line titles without splitting code points at the limit', () => {
    expect(transcriptTitle('First\nSecond\r\nThird', 50)).toBe('First Second Third');
    expect(transcriptTitle('a'.repeat(49) + '🌍b', 50)).toBe('a'.repeat(49) + '…');
    expect(transcriptTitle('a'.repeat(48) + '🌍', 50)).toBe('a'.repeat(48) + '🌍');
    expect(transcriptTitle('a'.repeat(79) + '🌍')).toBe('a'.repeat(79));
  });
  it.each([249, 250, 251])('counts %i messages', n => {
    expect(historyLimit(Array.from({ length: n }, (_, i) => row('text', String(i)))))
      .toBe(n > 250 ? 'invalid_message_count' : undefined);
  });
  it.each([32767, 32768, 32769])('counts %i UTF-8 bytes without cutting a code point', n => {
    expect(historyLimit([row('a'.repeat(n - 4) + '🌍')])).toBe(n > 32768 ? 'message_too_large' : undefined);
  });
  it.each([219999, 220000, 220001])('counts %i serialized bytes', n => {
    const fixed = Array.from({ length: 7 }, (_, i) => row('ä'.repeat(15000), String(i)));
    const overhead = new TextEncoder().encode(JSON.stringify([...fixed, row('')])).length;
    expect(historyLimit([...fixed, row('x'.repeat(n - overhead))])).toBe(n > 220000 ? 'messages_too_large' : undefined);
  });
  it('requires the same owner-scoped chat, clear generation, revision and unshortened message bytes', () => {
    const draft = { id: 'chat', title: 'Title', messages: [row(' answer\n')], clear_revision: 2 };
    const ack = { ...draft, revision: 5, metadata_revision: 1, message_count: 1,
      created_at: 100, updated_at: 200, pinned_at: null, archived_at: null };
    expect(saveMatches(draft, 4, ack)).toBe(true);
    for (const change of [{ id: 'other' }, { revision: 4 }, { clear_revision: 3 }, { title: 'Changed' },
      { messages: [row('answer')] }, { message_count: 2 }, { messages: [row(' answer\n', 'b')] }]) {
      expect(saveMatches(draft, 4, { ...ack, ...change })).toBe(false);
    }
  });
  it('detects a missing citation, attachment or changed turn status independently of message text', () => {
    const message: Message = { ...row('Answer'), status: 'stopped', turnId: 'turn_1',
      annotations: [{ type: 'url_citation', url: 'https://example.test/a' }],
      attachments: [{ id: 'att_a', name: 'Log.txt', mime: 'text/plain', size: 10 }] };
    const draft = { id: 'c', title: 'Title', messages: [message] };
    const ack = { ...draft, revision: 3, metadata_revision: 1, message_count: 1,
      created_at: 100, updated_at: 200, pinned_at: null, archived_at: null };
    expect(saveMatches(draft, 2, ack)).toBe(true);
    for (const edit of [{ annotations: [] }, { attachments: [] }, { turnId: 'turn_2' }, { status: 'complete' as const }]) {
      expect(saveMatches(draft, 2, { ...ack, messages: [{ ...message, ...edit }] })).toBe(false);
    }
  });
});

it('keeps line breaks and tabs, and drops what the account refuses', () => {
  expect(storableText('one\vtwo\fthree\r\nfour\tfive')).toBe('one\ntwo\nthree\r\nfour\tfive');
  expect(storableText('\u001b[31mERROR\u001b[0m\u0000\u007f 漢 🌍')).toBe('[31mERROR[0m 漢 🌍');
});

describe('citations and work steps as the account stores them', () => {
  const annotations = (...list: NonNullable<Message['annotations']>) => (
    accountMessages([{ ...row('Answer'), annotations: list }])[0].annotations
  );

  it('cleans control characters out of older and unfinished messages, and changes nothing else', () => {
    const plain = row(' answer\n');
    expect(accountMessages([plain])[0]).toEqual(plain);
    const stuck = { ...row('\u001b[31mred\vnext'), status: 'stopped' as const };
    expect(accountMessages([stuck])[0].rawContent).toBe('[31mred\nnext');
    expect(stuck.rawContent).toBe('\u001b[31mred\vnext');
    expect(accountMessages([{ ...plain, annotations: [{ type: 'url_citation', url: 'https://example.com' }] }])[0].rawContent)
      .toBe(' answer\n');
  });

  it('encodes addresses and drops the ones the account can never accept', () => {
    expect(annotations(
      { type: 'url_citation', url: 'https://example.com/a b?q=ü' },
      { type: 'url_citation', url: 'https://bücher.example/x' },
      { type: 'url_citation', url: 'javascript:alert(1)' },
      { type: 'url_citation', url: 'not a url' },
      { type: 'url_citation', url: 'https://bad_host.example/' },
      { type: 'url_citation', url: 'https://example.com/' + 'a'.repeat(2048) },
    )).toEqual([
      { type: 'url_citation', url: 'https://example.com/a%20b?q=%C3%BC' },
      { type: 'url_citation', url: 'https://xn--bcher-kva.example/x' },
    ]);
  });

  it('shortens titles and file names by bytes without splitting a character', () => {
    const [url, file] = annotations(
      { type: 'url_citation', url: 'https://example.com/', title: 'ü'.repeat(249) + 'x🌍' },
      { type: 'file_citation', fileId: 'file_1', filename: 'a'.repeat(254) + ' b.txt' },
    )!;
    expect(url).toEqual({ type: 'url_citation', url: 'https://example.com/', title: 'ü'.repeat(249) + 'x' });
    expect(file).toEqual({ type: 'file_citation', fileId: 'file_1', filename: 'a'.repeat(254) });
  });

  it('drops file references the account cannot identify', () => {
    expect(annotations(
      { type: 'file_citation', fileId: 'has space', filename: 'kept.txt' },
      { type: 'file_path', fileId: 'has space' },
      { type: 'container_file_citation', containerId: 'cont_1', fileId: 'file_2' },
    )).toEqual([
      { type: 'file_citation', filename: 'kept.txt' },
      { type: 'container_file_citation', containerId: 'cont_1', fileId: 'file_2' },
    ]);
  });

  it('bounds work steps the same way', () => {
    const activities = Array.from({ length: 22 }, (_, i) => ({
      id: 'step_' + i, label: ' Searching\n ', state: 'done' as const, detail: 'a\nb' + 'c'.repeat(3000),
    }));
    const saved = accountMessages([{ ...row('Answer'), activities }])[0].activities!;
    expect(saved).toHaveLength(20);
    expect(saved[0]).toEqual({ id: 'step_0', label: 'Searching', state: 'done', detail: 'a\nb' + 'c'.repeat(1997) });
  });
});
