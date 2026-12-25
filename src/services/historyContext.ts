import type { Message, ChatMessageHistoryItem } from '../types';
import { isTranscriptMessage } from './localMessages';

const HISTORY_CONTEXT_ITEMS = 20;
const HISTORY_CONTEXT_ITEM_BYTES = 4_000;
const HISTORY_TRUNCATION_MARKER = '\n[truncated]';
const encoder = new TextEncoder();
const contentBudget = HISTORY_CONTEXT_ITEM_BYTES - encoder.encode(HISTORY_TRUNCATION_MARKER).length;

// Trailing markers appended to stopped/interrupted responses are UI, not context.
const INTERRUPTION_MARKER = /(?:^|\n\n)_(?:Generation stopped|Response interrupted)\._$/;

export function serializeConversationHistory(messages: readonly Message[]): ChatMessageHistoryItem[] {
  if (!messages.some(message => message.role === 'user')) return [];
  const history: ChatMessageHistoryItem[] = [];
  let buffer: Uint8Array | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    // The server seeds the last 20 messages, but sends the files of all of them again.
    if (history.length >= HISTORY_CONTEXT_ITEMS && !message.attachments) continue;
    if (message.status === 'failed' || message.status === 'sending' || !isTranscriptMessage(message)) continue;
    const text = message.rawContent.trim();
    if (i === 0 && message.role === 'ai' && text.startsWith('Welcome to WindowsForum.com')) continue;
    let content = text.replace(INTERRUPTION_MARKER, '').trim();
    if (!content) continue;

    // Each UTF-16 code unit costs at most three UTF-8 bytes. For longer
    // messages encodeInto returns the last complete code point that fits.
    if (content.length * 3 > HISTORY_CONTEXT_ITEM_BYTES) {
      buffer ??= new Uint8Array(HISTORY_CONTEXT_ITEM_BYTES);
      if (encoder.encodeInto(content, buffer).read < content.length) {
        const { read } = encoder.encodeInto(content, buffer.subarray(0, contentBudget));
        content = content.slice(0, read) + HISTORY_TRUNCATION_MARKER;
      }
    }
    history.push({ role: message.role === 'ai' ? 'assistant' : 'user', content, attachments: message.attachments });
  }
  return history.reverse();
}
