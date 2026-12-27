import { downloadFile } from '../utils/downloadFile';
import { lexer, walkTokens, type Token } from 'marked';
import { isTranscriptMessage } from './localMessages';
import type { Annotation, Conversation, Message } from '../types';
import { mergeSourceAnnotations, normalizeAssistantMarkup, parseHttpUrl, readerAnnotations } from '../utils/helpers';

export type ConversationExportFormat = 'markdown' | 'json';
export type ConversationShareMethod = 'web-share-file' | 'web-share-text' | 'download' | 'cancelled';

export interface ConversationExportArtifact {
  format: ConversationExportFormat;
  filename: string;
  mimeType: string;
  content: string;
  blob: Blob;
}

export interface ConversationExportOptions {
  exportedAt?: number;
}

export interface PrivateShareOptions extends ConversationExportOptions {
  format?: ConversationExportFormat;
  navigator?: Navigator;
  document?: Document;
}

interface ConversationJSONRecord {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  lineage?: Conversation['lineage'];
  messages: Array<{
    id: string;
    role: Message['role'];
    raw_content: string;
    timestamp: number;
    status?: Message['status'];
    annotations?: Annotation[];
    response_id?: string;
    turn_id?: string;
    activities?: Message['activities'];
    attachments?: Message['attachments'];
    details?: Message['details'];
  }>;
}

const isoDate = (timestamp: number): string => new Date(timestamp).toISOString();

const filenamePart = (title: string): string => {
  const normalized = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return normalized || 'conversation';
};

const markdownLabel = (value: string): string => value
  .replace(/[\r\n]+/g, ' ')
  .replace(/([\\`*_[\]<>])/g, '\\$1')
  .trim();

const annotationLabel = (annotation: Annotation): string => {
  switch (annotation.type) {
    case 'url_citation':
      return annotation.title?.trim() || annotation.url;
    case 'file_citation':
    case 'file_path':
      return annotation.filename?.trim() || 'File source';
    case 'container_file_citation':
      return annotation.filename?.trim() || 'Workspace file';
  }
};

const annotationMarkdown = (annotation: Annotation): string => {
  const label = markdownLabel(annotationLabel(annotation));
  if (annotation.type !== 'url_citation') return label;
  try {
    const url = new URL(annotation.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return label;
    return `[${label}](${url.href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
  } catch {
    return label;
  }
};

const messageHeading = (message: Message): string => message.role === 'user' ? 'You' : 'WindowsForum AI';

const humanReadableMessageContent = (message: Message): string => (
  message.role === 'ai' ? normalizeAssistantMarkup(message.rawContent) : message.rawContent
);

interface FoldedMarkdownSources {
  content: string;
  annotations: Annotation[];
  folded: boolean;
}

const markdownTokenText = (token: Token): string => {
  if ('tokens' in token && Array.isArray(token.tokens)) {
    return token.tokens.map(markdownTokenText).join('');
  }
  return 'text' in token && typeof token.text === 'string' ? token.text : '';
};

const isSourcesLabelToken = (token: Token): boolean => (
  (token.type === 'heading' || token.type === 'paragraph')
  && markdownTokenText(token).trim().replace(/:$/, '').toLocaleLowerCase() === 'sources'
);

const isSourceBodyToken = (token: Token): boolean => {
  if (token.type === 'space') return true;
  if (token.type !== 'list' && token.type !== 'paragraph') return false;

  let containsLink = false;
  void walkTokens([token], nested => {
    if (nested.type === 'link') containsLink = true;
  });
  return containsLink || /(?:https?:\/\/|\[\d+\])/i.test(token.raw);
};

const safeLinkAnnotations = (tokens: Token[]): Annotation[] => {
  const annotations: Annotation[] = [];
  void walkTokens(tokens, token => {
    if (token.type !== 'link') return;
    const url = parseHttpUrl(token.href);
    if (!url) return;
    annotations.push({
      type: 'url_citation',
      url: url.href,
      title: token.text.trim() || url.hostname,
    });
  });
  return annotations;
};

/**
 * Removes only a trailing provider-authored Sources block. Structured
 * annotations are required before folding so an ordinary authored section is
 * never silently rewritten when there is no replacement provenance list.
 */
const foldTrailingMarkdownSources = (content: string): FoldedMarkdownSources => {
  let tokens: Token[];
  try {
    tokens = lexer(content);
  } catch {
    return { content, annotations: [], folded: false };
  }

  for (let sourceIndex = tokens.length - 1; sourceIndex >= 0; sourceIndex -= 1) {
    const label = tokens[sourceIndex];
    if (!label || !isSourcesLabelToken(label)) continue;

    const tail = tokens.slice(sourceIndex + 1);
    if (!tail.every(isSourceBodyToken)) continue;

    let removalIndex = sourceIndex;
    let previousIndex = sourceIndex - 1;
    while (previousIndex >= 0 && tokens[previousIndex]?.type === 'space') previousIndex -= 1;
    if (previousIndex >= 0 && tokens[previousIndex]?.type === 'hr') removalIndex = previousIndex;
    const start = tokens.slice(0, removalIndex).reduce((offset, token) => offset + token.raw.length, 0);

    return {
      content: content.slice(0, start).trimEnd(),
      annotations: safeLinkAnnotations(tail),
      folded: true,
    };
  }

  return { content, annotations: [], folded: false };
};

/** A deterministic speaker-labelled transcript for the clipboard. */
export const conversationToPlainText = (conversation: Conversation): string => {
  const transcript = conversation.messages.filter(isTranscriptMessage).flatMap(message => [
    messageHeading(message),
    humanReadableMessageContent(message).trim(),
  ]);
  return `${[conversation.title.trim() || 'Conversation', ...transcript].join('\n\n').trim()}\n`;
};

export const conversationToMarkdown = (
  conversation: Conversation,
  options: ConversationExportOptions = {},
): string => {
  const exportedAt = options.exportedAt ?? Date.now();
  const lines = [
    `# ${markdownLabel(conversation.title) || 'Conversation'}`,
    '',
    `_Private export created ${isoDate(exportedAt)}._`,
    '',
  ];

  for (const message of conversation.messages) {
    if (!isTranscriptMessage(message)) continue;
    let content = humanReadableMessageContent(message).trim();
    let annotations = mergeSourceAnnotations([], readerAnnotations(message.annotations));
    if (message.role === 'ai' && annotations.length) {
      const folded = foldTrailingMarkdownSources(content);
      if (folded.folded) {
        content = folded.content;
        annotations = mergeSourceAnnotations(folded.annotations, annotations);
      }
    }

    lines.push(`## ${messageHeading(message)}`, '', content, '');
    if (annotations.length) {
      lines.push('### Sources', '');
      annotations.forEach((annotation, index) => {
        lines.push(`${index + 1}. ${annotationMarkdown(annotation)}`);
      });
      lines.push('');
    }
    if (message.attachments?.length) {
      lines.push('### Attachments', '');
      message.attachments.forEach(attachment => {
        lines.push(`- ${markdownLabel(attachment.name)} (${markdownLabel(attachment.mime)}, ${attachment.size} bytes)`);
      });
      lines.push('');
    }
  }

  return `${lines.join('\n').trim()}\n`;
};

/**
 * Shared JSON projection for single and collection exports. Keeping this in
 * one place prevents the two formats from silently retaining different data.
 */
const conversationToJSONRecord = (conversation: Conversation): ConversationJSONRecord => ({
  id: conversation.id,
  title: conversation.title,
  created_at: conversation.createdAt,
  updated_at: conversation.updatedAt,
  ...(conversation.lineage ? { lineage: conversation.lineage } : {}),
  messages: conversation.messages.filter(isTranscriptMessage).map(message => ({
    id: message.id,
    role: message.role,
    raw_content: message.rawContent,
    timestamp: message.timestamp,
    ...(message.status ? { status: message.status } : {}),
    ...(readerAnnotations(message.annotations).length ? { annotations: readerAnnotations(message.annotations) } : {}),
    ...(message.responseId ? { response_id: message.responseId } : {}),
    ...(message.turnId ? { turn_id: message.turnId } : {}),
    ...(message.activities?.length ? { activities: message.activities } : {}),
    ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    ...(message.details ? { details: message.details } : {}),
  })),
});

function needsVersionTwo(conversation: Conversation): boolean {
  return Boolean(conversation.lineage || conversation.messages.some(message => message.details));
}

/** JSON retains only conversation data needed for a future local import. */
export const conversationToJSON = (
  conversation: Conversation,
  options: ConversationExportOptions = {},
): string => JSON.stringify({
  schema: 'windowsforum-ai-conversation',
  version: needsVersionTwo(conversation) ? 2 : 1,
  exported_at: options.exportedAt ?? Date.now(),
  conversation: conversationToJSONRecord(conversation),
}, null, 2) + '\n';

function exportArtifact(
  prefix: string, format: ConversationExportFormat, exportedAt: number, content: string,
): ConversationExportArtifact {
  const markdown = format === 'markdown';
  const mimeType = markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
  return {
    format,
    filename: `${prefix}-${isoDate(exportedAt).slice(0, 10)}.${markdown ? 'md' : 'json'}`,
    mimeType,
    content,
    blob: new Blob([content], { type: mimeType }),
  };
}

export const createConversationExport = (
  conversation: Conversation,
  format: ConversationExportFormat,
  { exportedAt = Date.now() }: ConversationExportOptions = {},
): ConversationExportArtifact => exportArtifact(
  filenamePart(conversation.title), format, exportedAt,
  (format === 'markdown' ? conversationToMarkdown : conversationToJSON)(conversation, { exportedAt }),
);

export const createConversationCollectionExport = (
  conversations: readonly Conversation[],
  format: ConversationExportFormat,
  { exportedAt = Date.now() }: ConversationExportOptions = {},
): ConversationExportArtifact => {
  // A JSON backup never needs to parse Markdown for the entire library.
  const content = format === 'markdown'
    ? conversations.map(chat => conversationToMarkdown(chat, { exportedAt }).trim()).join('\n\n---\n\n')
    : JSON.stringify({
      schema: 'windowsforum-ai-conversation-collection',
      version: conversations.some(needsVersionTwo) ? 2 : 1,
      exported_at: exportedAt,
      conversations: conversations.map(conversationToJSONRecord),
    }, null, 2);
  return exportArtifact('windowsforum-ai-chats', format, exportedAt, content && content + '\n');
};

export { downloadFile as downloadConversationExport };

/**
 * Shares the local export without creating a server-side/public snapshot.
 * File sharing is preferred, text sharing is the Web Share fallback, and a
 * local download is the final fallback. A user cancellation never downloads.
 */
export const shareConversationPrivately = async (
  conversation: Conversation,
  options: PrivateShareOptions = {},
): Promise<ConversationShareMethod> => {
  const format = options.format ?? 'markdown';
  const artifact = createConversationExport(conversation, format, options);
  const targetNavigator = options.navigator ?? navigator;
  const targetDocument = options.document ?? document;

  if (typeof targetNavigator.share === 'function') {
    try {
      if (typeof File !== 'undefined') {
        const file = new File([artifact.blob], artifact.filename, { type: artifact.mimeType });
        if (typeof targetNavigator.canShare === 'function' && targetNavigator.canShare({ files: [file] })) {
          await targetNavigator.share({ title: conversation.title, files: [file] });
          return 'web-share-file';
        }
      }
      await targetNavigator.share({
        title: conversation.title,
        text: artifact.content,
      });
      return 'web-share-text';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
      // Permissions, payload-size, and platform errors fall back to a private file.
    }
  }

  downloadFile(artifact, targetDocument);
  return 'download';
};
