import { describe, expect, it } from 'vitest';
import { buildForumDraft, redactPost } from '../services/forumDraft';
import type { Conversation, Message } from '../types';

const chat = (rows: Array<Partial<Message> & { rawContent: string }>): Conversation => ({
  id: 'conv_local', title: 'Private chat title', updatedAt: 1, createdAt: 1,
  messages: rows.map((m, index) => ({ id: String(index), role: 'user', timestamp: 1, ...m })),
});

describe('local forum drafts', () => {
  it('separates an explicitly stated attempt and keeps a build number intact', () => {
    const post = buildForumDraft(chat([]),
      'Windows 11 24H2 build 26100.1 stops at 25% with 0x80070005. I already restarted twice.');
    expect(post.title).toBe('Windows 11 24H2 build 26100.1 stops at 25% with 0x80070005');
    expect(post.body).toContain('System\nWindows 11 24H2 build 26100.1');
    expect(post.body).toContain('What I tried and what happened\n- I already restarted twice.');
    expect(post.body.match(/already restarted/g)).toHaveLength(1);
  });

  it('excludes logs, attachments, assistant content and repeated messages', () => {
    const thread = chat([
      { rawContent: 'External screen offline.' },
      { rawContent: 'Read this secret assistant note', role: 'ai' },
      { rawContent: 'secret attachment body', attachments: [{ id: 'private', name: 'secret.txt', size: 200, mime: 'text/plain' }] },
      { rawContent: 'secret\nline\nline\nline\nline' },
      { rawContent: 'https://example.com/?secret=private' },
      { rawContent: '2026-12-17 10:12:00 secret log message' },
      { rawContent: 'Direct connection works.' },
    ]);
    const post = buildForumDraft(thread, 'Direct connection works.');
    expect(post.omitted).toBe(true);
    expect(JSON.stringify(post)).not.toMatch(/secret|private/i);
    expect(post.body.match(/Direct connection/g)).toHaveLength(1);
    expect(thread.messages).toHaveLength(7);
  });

  it('redacts identifiers in a preview and on edits without corrupting error codes', () => {
    const original = 'name@example.org C:\\Users\\Someone\\test API_KEY=privatePass Serial number: SN1234 192.168.1.1 '
      + 'ABCDE-ABCDE-ABCDE-ABCDE-ABCDE 123456-123456-123456-123456-123456-123456-123456-123456 KB5034441 0x80070005';
    const preview = redactPost(original);
    expect(preview).not.toMatch(/Someone|name@example|privatePass|SN1234|192\.168|ABCDE|123456/);
    expect(preview).toContain('KB5034441 0x80070005');
    expect(redactPost(preview)).toBe(preview);
  });
});
