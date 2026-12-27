import type { Annotation } from '../types';

/** Public chat metadata vocabulary. Provider payloads never cross this boundary. */
export interface ConversationLineage {
  parent_conversation_id: string;
  fork_message_id: string;
  family_id: string;
}

export interface ChatCapabilities {
  success: true;
  version: 1;
  features: {
    diagnostics: boolean; branches: boolean; source_check?: true; public_threads?: true; temporary?: true;
    workspace?: true; answer_editor?: true; staged_files?: true; pdf_review?: true; source_compare?: true;
  };
  workspace_generation?: string;
  limits: {
    max_attachments: number;
    max_image_bytes: number;
    max_text_file_bytes: number;
    max_total_text_bytes: number;
    max_total_image_bytes: number;
  };
}

export const DEFAULT_CHAT_CAPABILITIES: ChatCapabilities = {
  success: true,
  version: 1,
  features: { diagnostics: false, branches: false },
  limits: {
    max_attachments: 4,
    max_image_bytes: 8 * 1024 * 1024,
    max_text_file_bytes: 1024 * 1024,
    max_total_text_bytes: 128 * 1024,
    max_total_image_bytes: 10 * 1024 * 1024,
  },
};

export interface ChatEvidence {
  id: string;
  kind: 'microsoft' | 'forum' | 'web' | 'diagnostic';
  title: string;
  status?: 'found' | 'unverified' | 'supplied' | 'unavailable';
  url?: string;
  excerpt?: string;
  retrieved_at?: string;
  published_at?: string;
  line_start?: number;
  line_end?: number;
  page_count?: number;
  attachment_id?: string;
}

export interface TurnOptions {
  source_scope?: 'microsoft' | 'forum' | 'compare';
  search_terms?: string;
  public_thread?: { id: number; revision: string };
  generation?: string;
  file_intent?: string;
  user_context?: Partial<Record<'device' | 'project', { id: string; revision: number }>>;
}

export interface ThreadPreview {
  id: number;
  revision: string;
  title: string;
  url: string;
  count: number;
}

export interface ChatResponseDetails {
  evidence?: ChatEvidence[];
  /** Captured options for private retries. Never contains thread text or profile fields. */
  request?: TurnOptions;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
// SSE uses snake_case. Local v2 file-only citations may have no type.
export function normalizeAnnotation(value: unknown, wire = false): Annotation | null {
  if (!record(value)) return null;
  const { type, url, title, filename } = value;
  if (type === 'url_citation') {
    if (typeof url !== 'string' || (wire && !url)) return null;
    return { type, url, ...(typeof title === 'string' && (!wire || title) ? { title } : {}) };
  }
  const fileId = wire ? value.file_id : value.fileId;
  const containerId = wire ? value.container_id : value.containerId;
  const fields = {
    ...(typeof fileId === 'string' ? { fileId } : {}),
    ...(typeof filename === 'string' ? { filename } : {}),
  };
  if (type === 'container_file_citation') {
    if (wire && fields.fileId === undefined && typeof containerId !== 'string') return null;
    return { type, ...fields, ...(typeof containerId === 'string' ? { containerId } : {}) };
  }
  if (type === 'file_path') return wire && fields.fileId === undefined ? null : { type, ...fields };
  if (fields.filename === undefined && fields.fileId === undefined && (wire || type !== 'file_citation')) return null;
  return { type: 'file_citation', ...fields };
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length <= max ? Array.from(value).filter(character => {
    const code = character.charCodeAt(0);
    return code >= 32 || code === 9 || code === 10 || code === 13;
  }).join('') : undefined;
const id = (value: unknown): string | undefined => {
  const result = text(value, 128);
  return result && /^[A-Za-z0-9_.:-]+$/.test(result) ? result : undefined;
};
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export const normalizeLineage = (value: unknown): ConversationLineage | undefined => {
  if (!record(value)) return undefined;
  const parent = id(value.parent_conversation_id), fork = id(value.fork_message_id), family = id(value.family_id);
  return parent && fork && family ? { parent_conversation_id: parent, fork_message_id: fork, family_id: family } : undefined;
};

/** Per-response only. Never put a recovery notice or the server's handle list in a transcript. */
export interface TurnContext {
  recovered: boolean;
  truncated: boolean;
  included: string[];
}

export function normalizeTurnContext(value: unknown): TurnContext | undefined {
  if (!record(value) || value.mode !== 'chat' || !integer(value.history_items, 20)
    || typeof value.recovery_used !== 'boolean'
    || (value.history_truncated !== undefined && typeof value.history_truncated !== 'boolean')) return;
  const included = value.included_attachment_ids;
  if (!Array.isArray(included) || included.length > 4
    || !included.every(key => typeof key === 'string' && /^att_[a-f0-9]{32}$/.test(key))) return;
  return {
    recovered: value.recovery_used && value.history_items > 0,
    truncated: value.history_truncated === true,
    included,
  };
}

export const normalizeEvidence = (value: unknown): ChatEvidence[] => {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap(item => {
    if (!record(item)) return [];
    const evidenceId = id(item.id), title = text(item.title, 500);
    if (!evidenceId || !title || !['microsoft', 'forum', 'web', 'diagnostic'].includes(String(item.kind))) return [];
    const result: ChatEvidence = { id: evidenceId, title, kind: item.kind as ChatEvidence['kind'] };
    if (item.status === 'found' || item.status === 'unverified' || item.status === 'supplied' || item.status === 'unavailable') result.status = item.status;
    const url = text(item.url, 2048);
    if (url) {
      try { const parsed = new URL(url); if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) result.url = parsed.href; } catch { /* Unusable links stay absent. */ }
    }
    if (result.status === 'found' && (result.kind === 'microsoft' || result.kind === 'forum')) {
      const prefix = result.kind === 'forum' ? /^https:\/\/windowsforum\.com\// : /^https:\/\/(?:learn|support)\.microsoft\.com\//;
      if (!result.url || !prefix.test(result.url)) return [];
    }
    for (const key of ['excerpt', 'retrieved_at', 'published_at', 'attachment_id'] as const) {
      const clean = text(item[key], key === 'excerpt' ? 2000 : key === 'attachment_id' ? 128 : 80);
      if (clean) result[key] = clean;
    }
    if (integer(item.line_start, 1_000_000) && item.line_start > 0) result.line_start = item.line_start;
    if (integer(item.line_end, 1_000_000) && item.line_end >= (result.line_start ?? 1)) result.line_end = item.line_end;
    if (integer(item.page_count, 40) && item.page_count > 0) result.page_count = item.page_count;
    return [result];
  });
};

export const validSearch = (text: unknown): text is string => typeof text === 'string' && !!text
  && text.trim() === text && text.length <= 320 && Array.from(text).length <= 160
  && !/\p{Cc}|\p{Cs}/u.test(text) && new TextEncoder().encode(text).length <= 320;

export function coverage(evidence: ChatEvidence[], kind: 'microsoft' | 'forum') {
  const found = evidence.some(r => r.kind === kind && r.status === 'found' && r.url);
  if (evidence.some(r => r.kind === kind && r.status === 'unavailable')) return found ? 'partial' : 'unavailable';
  return found ? 'found' : evidence.some(r => r.kind === kind && r.status === 'unverified') ? 'empty' : 'unavailable';
}

export const normalizeResponseDetails = (value: unknown): ChatResponseDetails | undefined => {
  if (!record(value)) return undefined;
  if (record(value.request)) {
    const { source_scope, public_thread } = value.request;
    const request: TurnOptions = {};
    if (source_scope === 'forum' || source_scope === 'microsoft') request.source_scope = source_scope;
    if (source_scope === 'compare') {
      request.source_scope = 'compare';
      request.search_terms = validSearch(value.request.search_terms) ? value.request.search_terms : '';
    }
    if (record(public_thread) && integer(public_thread.id, 2147483647) && public_thread.id
      && typeof public_thread.revision === 'string' && /^[a-f0-9]{64}$/.test(public_thread.revision)) {
      request.public_thread = { id: public_thread.id, revision: public_thread.revision };
    }
    const { generation, file_intent, user_context } = value.request;
    if (validGeneration(generation)) {
      if (typeof file_intent === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(file_intent)) request.file_intent = file_intent;
      if (record(user_context)) {
        for (const kind of ['device', 'project'] as const) {
          const ref = user_context[kind];
          if (record(ref) && typeof ref.id === 'string' && /^[0-9a-f]{32}$/.test(ref.id)
            && integer(ref.revision, Number.MAX_SAFE_INTEGER) && ref.revision > 0) {
            (request.user_context ??= {})[kind] = { id: ref.id, revision: ref.revision };
          }
        }
      }
      if (request.file_intent || request.user_context) request.generation = generation;
    }
    if (Object.keys(request).length) return { request };
  }
  const evidence = normalizeEvidence(value.evidence);
  return evidence.length ? { evidence } : undefined;
};

const validGeneration = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:0|[a-f0-9]{32})$/.test(value);

export const normalizeCapabilities = (value: unknown): ChatCapabilities => {
  if (!record(value) || value.version !== 1 || !record(value.features) || !record(value.limits)) return DEFAULT_CHAT_CAPABILITIES;
  const flags = value.features, limits = value.limits;
  const result: ChatCapabilities = {
    ...DEFAULT_CHAT_CAPABILITIES,
    features: { diagnostics: flags.diagnostics === true, branches: flags.branches === true },
    limits: { ...DEFAULT_CHAT_CAPABILITIES.limits },
  };
  for (const key of ['source_check', 'public_threads', 'temporary', 'answer_editor'] as const) {
    if (flags[key] === true) result.features[key] = true;
  }
  if (result.features.source_check && flags.source_compare === true) result.features.source_compare = true;
  if (validGeneration(value.workspace_generation)) {
    result.workspace_generation = value.workspace_generation;
    if (flags.workspace === true) result.features.workspace = true;
    if (flags.staged_files === true) {
      result.features.staged_files = true;
      if (flags.pdf_review === true && result.features.diagnostics) result.features.pdf_review = true;
    }
  }
  for (const key of Object.keys(result.limits) as Array<keyof ChatCapabilities['limits']>) {
    if (integer(limits[key], DEFAULT_CHAT_CAPABILITIES.limits[key]) && limits[key] > 0) result.limits[key] = limits[key];
  }
  return result;
};
