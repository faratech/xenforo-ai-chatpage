import { describe, expect, it } from 'vitest';
import { buildForumDraft, editedPostNotes, redactPost } from '../services/forumDraft';
import type { Conversation, Message } from '../types';

const chat = (rows: Array<Partial<Message> & { rawContent: string }>): Conversation => ({
  id: 'conv_local', title: 'Private chat title', updatedAt: 1, createdAt: 1,
  messages: rows.map((m, index) => ({ id: String(index), role: 'user', timestamp: 1, ...m })),
});

describe('local forum drafts', () => {
  it('skips greeting and test-only notes without losing short real topics', () => {
    const chatWithTests = chat([{ rawContent: 'Test 1 2 3' }, { rawContent: 'Test' }]);
    const blank = buildForumDraft(chatWithTests, 'Hello!');
    expect(blank).toMatchObject({ title: '', body: '', notes: [], needsTopic: true });
    expect(editedPostNotes({ title: '', body: 'Test 1 2 3\nTest' })).toEqual([]);
    expect(buildForumDraft(chatWithTests, '0x80070005').notes).toEqual(['0x80070005']);
    expect(buildForumDraft(chatWithTests, 'Test printing fails').notes).toEqual(['Test printing fails']);
    expect(buildForumDraft(chatWithTests, 'Write a welcome post for new members').notes).toHaveLength(1);
    expect(buildForumDraft(chat([]), 'Hello\nMy Bluetooth is missing.').notes).toHaveLength(1);
  });

  it('keeps the initial symptom and latest corrections within the request budget', () => {
    const source = chat(Array.from({ length: 17 }, (_, i) => ({ rawContent: 'Observation ' + i })));
    const result = buildForumDraft(source, 'A different cable worked.');
    expect(result.notes).toEqual(['Observation 0', ...Array.from({ length: 6 }, (_, i) => 'Observation ' + (11 + i)),
      'A different cable worked.']);
    expect(result.omitted).toBe(true);
    const multibyte = chat(Array.from({ length: 8 }, (_, i) => ({ rawContent: '版'.repeat(640) + i })));
    expect(new TextEncoder().encode(buildForumDraft(multibyte, '').notes.join('')).length).toBeLessThanOrEqual(12000);
  });

  it('does not request an empty or secret-only draft, and accepts a short standalone error', () => {
    expect(buildForumDraft(chat([]), '').notes).toEqual([]);
    expect(buildForumDraft(chat([]), 'name@example.com').notes).toEqual([]);
    expect(buildForumDraft(chat([]), 'Error: 0x80070005').notes).toEqual(['Error: 0x80070005']);
    expect(editedPostNotes({ title: 'Monitor', body: 'name@example.com' })).toEqual([]);
    expect(editedPostNotes({ title: 'Monitor', body: 'Line one\n\nLine two' })).toEqual(['Monitor', 'Line one', 'Line two']);
  });

  it('separates an explicitly stated attempt and keeps a build number intact', () => {
    const post = buildForumDraft(chat([]),
      'Windows 11 24H2 build 26100.1 stops at 25% with 0x80070005. I already restarted twice.');
    expect(post.title).toBe('Windows 11 24H2 build 26100.1 stops at 25% with 0x80070005');
    expect(post.body).toContain('System\nWindows 11 24H2 build 26100.1');
    expect(post.body).toContain('What I tried and what happened\n- I already restarted twice.');
    expect(post.body.match(/already restarted/g)).toHaveLength(1);
  });

  it('can rewrite an edited local preview without sending the template or restoring removed notes', () => {
    const local = buildForumDraft(chat([{ rawContent: 'Camera missing.' }]), 'I reset the app.');
    const updated = { title: 'Camera missing in Teams', body: local.body.replace('I reset the app.', 'I restarted Teams.') };
    expect(editedPostNotes(updated)).toEqual(['Camera missing in Teams', 'Camera missing.', 'I restarted Teams.']);
    const partial = buildForumDraft(chat([]), 'My Bluetooth headset disappears on Windows 11.');
    expect(editedPostNotes({ title: 'Bluetooth question', body: partial.body }))
      .toEqual(['Bluetooth question', 'My Bluetooth headset disappears on Windows 11.', 'Windows 11']);
    expect(editedPostNotes({ title: 'Bluetooth question', body: partial.body + '\nhttps://example.com/private' })).toEqual([]);
    expect(editedPostNotes({ title: 'Title', body: '[Add attempts and results]' })).toEqual([]);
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
