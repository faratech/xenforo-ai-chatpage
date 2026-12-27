import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { prepareHistory, serializeConversationHistory } from '../services/historyContext';

const row = (rawContent: string, role: Message['role'] = 'user', status?: Message['status']): Message => ({
  id: rawContent, timestamp: 0, rawContent, role, status,
});

describe('turn context for reset and same-turn history recovery', () => {
  it('skips the greeting and display-only rows before selecting the last 20 in chronological order', () => {
    const older = row('old turn');
    Object.defineProperty(older, 'rawContent', { get() { throw new Error('read past the context window'); } });
    const rows = Array.from({ length: 19 }, (_, index) => row('  ' + index + '  '));
    const input = [
      older, row('Partial\n\n_Response interrupted._', 'ai', 'interrupted'), ...rows,
      row('Unsent', 'user', 'sending'), row('Lost', 'user', 'failed'),
      row('_Generation stopped._', 'ai', 'stopped'), row('    ', 'ai'),
    ];
    expect(serializeConversationHistory(Object.freeze(input))).toEqual([
      { role: 'assistant', content: 'Partial' },
      ...rows.map((_, index) => ({ role: 'user', content: String(index) })),
    ]);
    expect(serializeConversationHistory([row('Welcome to WindowsForum.com!', 'ai'), row('Hello')]))
      .toEqual([{ role: 'user', content: 'Hello' }]);
    expect(serializeConversationHistory([row('Assistant only', 'ai')])).toEqual([]);
  });

  it('names the files of every message, also of those before the last 20', () => {
    const file = (id: string) => ({ id, name: `${id}.log`, mime: 'text/plain', size: 1 });
    const failed = { ...row('Lost', 'user', 'failed'), attachments: [file('lost')] };
    const history = serializeConversationHistory([
      { ...row('What does this log say?'), attachments: [file('old')] }, row('An answer', 'ai'), failed,
      ...Array.from({ length: 19 }, (_, index) => row(String(index))), { ...row('And this one?'), attachments: [file('new')] },
    ]);
    expect(history).toHaveLength(21);
    expect(history.filter(item => item.attachments).map(item => [item.content, item.attachments])).toEqual([
      ['What does this log say?', [file('old')]], ['And this one?', [file('new')]],
    ]);
  });

  it('keeps exactly 4,000 bytes and only truncates on complete Unicode code points', () => {
    const limit = '🌍'.repeat(1_000);
    const prefix = 'x'.repeat(3_986);
    const history = serializeConversationHistory([
      row(limit), row(prefix + '🌍'.repeat(4), 'ai'), row('漢'.repeat(4_000)), row('Final question'),
    ]);
    expect(history.map(item => item.content)).toEqual([
      limit, prefix + '\n[truncated]', '漢'.repeat(1_329) + '\n[truncated]', 'Final question',
    ]);
    expect(history.every(item => new TextEncoder().encode(item.content).length <= 4_000)).toBe(true);
  });
});

it('flags only omitted or shortened seed text and keeps the sent history format', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => row(String(i)));
  expect(prepareHistory([row('Welcome to WindowsForum.com!', 'ai'), ...twenty]).limited).toBe(false);
  expect(prepareHistory([row('failed', 'user', 'failed'), ...twenty]).limited).toBe(false);
  expect(prepareHistory([row('another message'), ...twenty])).toEqual({
    limited: true, history: serializeConversationHistory(twenty),
  });
  expect(prepareHistory([row('🪟'.repeat(1000))]).limited).toBe(false);
  expect(prepareHistory([row('🪟'.repeat(1001))]).limited).toBe(true);
});
