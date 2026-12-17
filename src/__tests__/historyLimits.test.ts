import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { historyLimit, saveMatches, transcriptTitle } from '../services/historyLimits';

const row = (rawContent: string, id = 'a'): Message => ({ id, role: 'ai', timestamp: 1234567890000, rawContent });

describe('saved transcript limits', () => {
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
