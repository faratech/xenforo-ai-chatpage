import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { serializeConversationHistory } from '../services/historyContext';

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
