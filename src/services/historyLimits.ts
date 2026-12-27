import type { Annotation, Conversation, Message, StreamActivity } from '../types';
import type { SavedConversation, SavedConversationDraft } from './apiContracts';
import { normalizeResponseDetails } from './supportContracts';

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
const decoder = new TextDecoder();

/** The account refuses a message with a control character, and with it every later save of the chat. */
export const storableText = (text: string): string => text.replace(/[\v\f]/g, '\n').replace(/[^\P{Cc}\t\n\r]/gu, '');

/** wfChatProductCleanText: no controls, trimmed, cut to a UTF-8 byte limit. */
function accountText(value: string, maxBytes: number, multiline = false): string {
  const text = (multiline ? storableText(value) : value.replace(/\p{Cc}+/gu, ' ')).trim();
  const bytes = encoder.encode(text);
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  while ((bytes[end] & 0xc0) === 0x80) end -= 1;
  // The server trims again, so a cut must not end in a space.
  return decoder.decode(bytes.subarray(0, end)).trimEnd();
}

const OPAQUE_ID = /^[A-Za-z0-9_.:-]{1,255}$/;
const LABEL = '[a-z\\d](?:[a-z\\d-]{0,61}[a-z\\d])?';
const ACCOUNT_HOST = new RegExp(`^(?:\\[[\\da-f:.]+\\]|(?:${LABEL}\\.)*${LABEL}\\.?)$`);

function accountAnnotation(item: Annotation): Annotation | null {
  if (item.type === 'url_citation') {
    let url: URL;
    try { url = new URL(item.url); } catch { return null; }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:')
      || url.href.length > 2048 || !ACCOUNT_HOST.test(url.hostname)) return null;
    const title = accountText(item.title ?? '', 500);
    return { type: item.type, url: url.href, ...(title ? { title } : {}) };
  }
  const fileId = OPAQUE_ID.test(item.fileId ?? '') ? item.fileId : undefined;
  const containerId = item.type === 'container_file_citation' && OPAQUE_ID.test(item.containerId ?? '')
    ? item.containerId : undefined;
  const filename = accountText(item.filename ?? '', 255);
  if (!fileId && !containerId && !filename) return null;
  return {
    type: item.type,
    ...(fileId ? { fileId } : {}),
    ...(containerId ? { containerId } : {}),
    ...(filename ? { filename } : {}),
  };
}

function accountActivity(item: StreamActivity): StreamActivity | null {
  const label = accountText(item.label, 160);
  if (!label || item.id.length > 160 || !OPAQUE_ID.test(item.id)) return null;
  const detail = accountText(item.detail ?? '', 2000, true);
  return { id: item.id, label, state: item.state, ...(detail ? { detail } : {}) };
}

/**
 * Citations and work steps come from the provider. The account refuses a
 * message over a malformed one, on every retry, and rewrites an overlong one so
 * that the save cannot be confirmed. Send them in the form it stores. Message
 * text only loses control characters. The local copy stays as it is.
 */
export const accountMessages = (messages: readonly Message[]): Message[] => messages.map(message => ({
  ...message,
  // Keep response evidence on the original answer when saving before a fork.
  // Keep submitted comparison terms and versioned references for private retries.
  details: message.role === 'user' && (message.details?.request?.generation || message.details?.request?.source_scope === 'compare')
    ? normalizeResponseDetails(message.details)
    : message.details?.evidence ? { evidence: message.details.evidence } : undefined,
  rawContent: storableText(message.rawContent),
  annotations: message.annotations?.map(accountAnnotation).filter(item => item !== null).slice(0, 20),
  activities: message.activities?.map(accountActivity).filter(item => item !== null).slice(0, 20),
}));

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
    (key === 'details' && !value?.request?.generation && value?.request?.source_scope !== 'compare')
      || (key && Array.isArray(value) && !value.length) ? undefined : value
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

function sameRequest(a: Message, b: Message): boolean {
  if (!a.details?.request?.generation && !b.details?.request?.generation
    && a.details?.request?.source_scope !== 'compare' && b.details?.request?.source_scope !== 'compare') return true;
  return JSON.stringify(normalizeResponseDetails(a.details)?.request) === JSON.stringify(normalizeResponseDetails(b.details)?.request);
}

export function sameTranscript(a: SavedConversationDraft, b: SavedConversationDraft): boolean {
  if (a === b) return true;
  return a.id === b.id && a.title === b.title && Array.isArray(b.messages)
    && a.messages.length === b.messages.length
    && a.messages.every((msg, i) => {
      const other = b.messages[i];
      return msg === other || (msg.id === other?.id && msg.role === other.role && msg.rawContent === other.rawContent
        && msg.timestamp === other.timestamp && msg.status === other.status && msg.turnId === other.turnId
        && msg.responseId === other.responseId && sameRequest(msg, other) && sameItems(msg.annotations, other.annotations)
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
