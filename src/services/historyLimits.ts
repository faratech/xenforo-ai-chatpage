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

/** PHP strips controls from titles. Keep the full message unchanged and do
 * not split a UTF-16 pair in the generated single-line label. */
export function transcriptTitle(text: string, limit: 50 | 80 = 80): string {
  const line = text.replace(/\p{Cc}+/gu, ' ').trim();
  if (line.length <= limit) return line;
  const end = line.charCodeAt(limit - 1);
  return line.slice(0, end >= 0xd800 && end <= 0xdbff ? limit - 1 : limit).trimEnd()
    + (limit === 50 ? '…' : '');
}

export function historyLimit(messages: readonly Message[]): SaveIssue | undefined {
  if (messages.length > 250) return 'invalid_message_count';
  for (const { rawContent } of messages) {
    if (rawContent.length * 3 > 32768 && encoder.encode(rawContent).length > 32768) return 'message_too_large';
  }
  // Presentation details live in a separate table. PHP is authoritative
  // for encoding and any extra provider-specific metadata.
  const json = JSON.stringify(messages, (key, value) => (
    key === 'details' || (key && Array.isArray(value) && !value.length) ? undefined : value
  )).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  if (json.length * 3 > 220000 && encoder.encode(json).length > 220000) return 'messages_too_large';
}

// The saved schema has flat records for citations, file handles and activity
// trails. Missing and empty lists are equivalent. Key order is insignificant.
function sameItems(a: object[] = [], b: object[] = []): boolean {
  return Array.isArray(b) && a.length === b.length && a.every((item, i) => {
    const other = b[i];
    if (item === other) return true;
    if (!other || typeof other !== 'object') return false;
    const fields = Object.entries(item).filter(([, value]) => value !== undefined);
    return fields.length === Object.values(other).filter(value => value !== undefined).length
      && fields.every(([key, value]) => Object.prototype.hasOwnProperty.call(other, key) && Reflect.get(other, key) === value);
  });
}

export function sameTranscript(a: SavedConversationDraft, b: SavedConversationDraft): boolean {
  if (a === b) return true;
  return a.id === b.id && a.title === b.title && Array.isArray(b.messages)
    && a.messages.length === b.messages.length
    && a.messages.every((msg, i) => {
      const other = b.messages[i];
      return msg === other || (msg.id === other?.id && msg.role === other.role && msg.rawContent === other.rawContent
        && msg.timestamp === other.timestamp && msg.status === other.status && msg.turnId === other.turnId
        && msg.responseId === other.responseId && sameItems(msg.annotations, other.annotations)
        && sameItems(msg.attachments, other.attachments) && sameItems(msg.activities, other.activities));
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
