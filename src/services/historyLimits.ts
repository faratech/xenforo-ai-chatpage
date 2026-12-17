import type { Conversation, Message } from '../types';
import type { SavedConversation, SavedConversationDraft } from './apiContracts';

// Correspond to the private saved-copy contract in chat-product-contract.php.
const descriptions = {
  invalid_message_count: 'This chat exceeds the 250-message account limit.',
  message_too_large: 'One message exceeds the 32,768-byte account limit.',
  messages_too_large: 'This chat exceeds the 220,000-byte account limit.',
  save_mismatch: 'The account copy did not match the full transcript.',
  invalid_message: 'A message could not be saved in its original form.',
} as const;
export type SaveIssue = keyof typeof descriptions;
export const isSaveIssue = (code: unknown): code is SaveIssue =>
  typeof code === 'string' && Object.prototype.hasOwnProperty.call(descriptions, code);

const encoder = new TextEncoder();
export function historyLimit(messages: readonly Message[]): SaveIssue | undefined {
  if (messages.length > 250) return 'invalid_message_count';
  for (const { rawContent } of messages) {
    if (rawContent.length * 3 > 32768 && encoder.encode(rawContent).length > 32768) return 'message_too_large';
  }
  // Presentation details live in a separate table. PHP is authoritative
  // for encoding and any extra provider-specific metadata.
  const json = JSON.stringify(messages, (key, value) => key === 'details' ? undefined : value);
  if (json.length * 3 > 220000 && encoder.encode(json).length > 220000) return 'messages_too_large';
}

export function sameTranscript(a: SavedConversationDraft, b: SavedConversationDraft): boolean {
  return a.id === b.id && a.title === b.title && Array.isArray(b.messages)
    && a.messages.length === b.messages.length
    && a.messages.every((msg, i) => {
      const other = b.messages[i];
      return msg.id === other?.id && msg.role === other.role && msg.rawContent === other.rawContent;
    });
}

export function saveMatches(draft: SavedConversationDraft, previousRevision: number, saved: SavedConversation): boolean {
  return saved?.revision === previousRevision + 1 && !saved.clear_pending
    && (draft.clear_revision ?? 0) === (saved.clear_revision ?? 0)
    && (saved.message_count === undefined || draft.messages.length === saved.message_count)
    && sameTranscript(draft, saved);
}

export function saveWarning(chat: Conversation): string | undefined {
  const issue = chat.saveIssue;
  return issue && issue.updatedAt === chat.updatedAt ? descriptions[issue.code] : undefined;
}
