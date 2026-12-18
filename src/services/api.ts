/**
 * API Service Layer
 * Centralizes all API calls with type safety and error handling.
 */

import { ENV } from '../config/env';
import type { ForumOperations } from './memberForum';
import type {
  UserData,
  UsageData,
  StreamingResponse,
  Annotation,
  ChatMessageHistoryItem,
  SSEAnnotation,
  SSEEvent,
  ErrorResponse,
  StreamActivity,
  StreamDiagnostics,
} from '../types';
import { generateTurnId } from '../utils/ids';
import type { TTSVoice } from './speech';
import {
  normalizeCapabilities, normalizeChatContext, normalizeEvidence,
  type ChatCapabilities, type ChatResponseDetails,
} from './supportContracts';
export type { ChatCapabilities, ChatResponseDetails } from './supportContracts';
import type {
  ChatAttachmentDeleteResponse,
  ChatAttachmentResponse,
  ChatFeedbackResponse,
  ClientTelemetryPayload,
  ConversationShareCreateResponse,
  ConversationShareListOptions,
  ConversationShareListResponse,
  ConversationShareResponse,
  CursorPageOptions,
  DeleteAllSavedChatDataResponse,
  FeedbackRating,
  SavedChatDataExportResponse,
  SavedConversationDraft,
  SavedConversationListResponse,
  SavedConversationResponse,
  SavedConversationStateResponse,
} from './apiContracts';

export type {
  ChatAttachment,
  ChatAttachmentDeleteResponse,
  ChatAttachmentKind,
  ChatFeedback,
  ClientTelemetryEvent,
  ClientTelemetryPayload,
  ConversationShare,
  ConversationShareListItem,
  ConversationShareListOptions,
  ConversationShareListResponse,
  ConversationShareSummary,
  CursorPageOptions,
  DeleteAllSavedChatDataResponse,
  FeedbackRating,
  SavedConversation,
  SavedConversationDraft,
  SavedConversationSummary,
  SavedChatDataAttachment,
  SavedChatDataExport,
  SavedChatDataExportResponse,
  SavedChatDataFeedback,
} from './apiContracts';

const apiBase = ENV.getApiBase();

/** Bootstrap/JSON endpoints must answer quickly or the UI stalls. */
export const JSON_REQUEST_TIMEOUT_MS = 15_000;
/** The chat backend may queue behind tool calls before the first byte. */
export const CHAT_FIRST_BYTE_TIMEOUT_MS = 180_000;
/** Between-chunk inactivity limit once the stream has started. */
export const READ_INACTIVITY_TIMEOUT_MS = 45_000;
/** TTS is the one call that used to run unbounded; a stalled worker muted every later reply. */
export const TTS_REQUEST_TIMEOUT_MS = 20_000;
/** Uploads have a separate ceiling so a healthy large file is not cut off by JSON bootstrap timing. */
export const UPLOAD_REQUEST_TIMEOUT_MS = 60_000;
/** Hard transport ceiling; keeps a malformed/unbounded SSE response out of memory. */
export const CHAT_STREAM_MAX_BYTES = 2 * 1024 * 1024;

const notifyIdentityChanged = (): void => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('wf-chat-identity-changed'));
  }
};

/**
 * Human labels for the work the assistant does before answering. The backend
 * already streams every Responses API event through the PHP proxy; these were
 * simply being discarded, leaving users watching an anonymous spinner.
 *
 * Keys are the function-tool names the chat surface is actually offered
 * (tool_handler.get_tools) plus the built-in call item types.
 */
const ACTIVITY_LABELS: Record<string, string> = {
  // Built-in tool item types
  file_search_call: 'Searching WindowsForum',
  web_search_call: 'Searching the web',
  code_interpreter_call: 'Running code',
  image_generation_call: 'Creating an image',
  mcp_call: 'Using a tool',
  reasoning: 'Thinking it through',
  // Function tools
  search: 'Searching WindowsForum',
  searchWindowsForum: 'Searching WindowsForum',
  searchThreads: 'Searching threads',
  fetch: 'Reading a page',
  extractWebpageContent: 'Reading a page',
  fetchThreadPosts: 'Reading a thread',
  fetchThreadInfo: 'Looking up a thread',
  fetchPostInfo: 'Looking up a post',
  fetchUserInfo: 'Looking up a member',
  fetchForumUpdates: 'Checking recent activity',
  getTime: 'Checking the time',
  assistant_get_weather: 'Checking the weather',
  analyzeImage: 'Looking at an image',
  generateImage: 'Creating an image',
  processAttachments: 'Reading attachments',
  getYouTubeTranscript: 'Reading a video transcript',
  windows_screenshot: 'Capturing a verified Windows screen',
  windows_computer_task: 'Working in managed Windows',
};

const activityLabel = (key: string | undefined): string | null => {
  if (!key) return null;
  return ACTIVITY_LABELS[key] ?? null;
};

interface SendMessagePayload {
  message: string;
  expected_identity_id?: string;
  captcha_token?: string;
  client_conversation_id?: string;
  clear_revision?: number;
  reset_conversation?: boolean;
  has_local_history?: boolean;
  history?: ChatMessageHistoryItem[];
  attachment_ids?: string[];
  support_contract_version?: 1;
}

export interface TTSRequestOptions {
  signal?: AbortSignal;
  voice?: TTSVoice;
  speed?: number;
}

export interface APIErrorOptions {
  status?: number;
  code?: string;
  retryable?: boolean;
  retryAfterMs?: number;
  partialText?: string;
  annotations?: Annotation[];
  responseId?: string;
}

interface StreamState {
  partialText?: string;
  annotations?: Annotation[];
  responseId?: string;
}

class StreamStateError extends Error {
  readonly partialText: string;
  readonly annotations: Annotation[];
  readonly responseId?: string;

  constructor(message: string, state: StreamState = {}) {
    super(message);
    this.partialText = state.partialText ?? '';
    this.annotations = [...(state.annotations ?? [])];
    this.responseId = state.responseId;
  }
}

export class APIError extends StreamStateError {
  readonly status?: number;
  readonly code?: string;
  readonly retryable: boolean;
  /** Server-directed delay before this operation may be tried again. */
  readonly retryAfterMs?: number;

  constructor(message: string, options: APIErrorOptions = {}) {
    super(message, options);
    this.name = 'APIError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class StreamCancelledError extends StreamStateError {
  constructor(
    message = 'Stream cancelled',
    partialText = '',
    annotations: Annotation[] = [],
    responseId?: string
  ) {
    super(message, { partialText, annotations, responseId });
    this.name = 'StreamCancelledError';
  }
}

/**
 * Why a turn produced no usable answer. `stream_truncated` and
 * `stream_no_terminal` mean the transport lost data we were sent;
 * `completed_empty` means the backend genuinely produced nothing. They
 * looked identical to users and to us until an answer went missing and
 * there was no way to tell which had happened.
 */
export type IncompleteStreamCode =
  | 'stream_truncated'
  | 'stream_no_terminal'
  | 'completed_empty';

export class IncompleteStreamError extends StreamStateError {
  readonly code: IncompleteStreamCode;
  readonly diagnostics?: StreamDiagnostics;

  constructor(
    message = 'Stream ended before completion',
    partialText = '',
    annotations: Annotation[] = [],
    responseId?: string,
    code: IncompleteStreamCode = 'stream_no_terminal',
    diagnostics?: StreamDiagnostics
  ) {
    super(message, { partialText, annotations, responseId });
    this.name = 'IncompleteStreamError';
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

export class StreamProtocolError extends StreamStateError {
  constructor(
    message = 'Invalid streaming response',
    partialText = '',
    annotations: Annotation[] = [],
    responseId?: string
  ) {
    super(message, { partialText, annotations, responseId });
    this.name = 'StreamProtocolError';
  }
}

export class CaptchaRequiredError extends APIError {
  constructor() {
    super('CAPTCHA verification required', {
      status: 403,
      code: 'captcha_required',
      retryable: false,
    });
    this.name = 'CaptchaRequiredError';
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function makeAbortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * Transient failures worth retrying: request/precondition timeouts, rate
 * limiting, and server-side errors other than 501 (unimplemented is
 * permanent by definition).
 */
function isRetryableStatus(status: number): boolean {
  if (status === 408 || status === 425 || status === 429) return true;
  return status >= 500 && status !== 501;
}

function errorMessage(errorData: ErrorResponse, fallback: string): string {
  const candidates = [errorData.message, errorData.error, errorData.detail];
  const message = candidates.find(
    (candidate): candidate is string => typeof candidate === 'string' && candidate.trim() !== ''
  );
  return message ?? fallback;
}

function errorCode(errorData: ErrorResponse): string | undefined {
  return typeof errorData.code === 'string' ? errorData.code : undefined;
}

const RETRY_DELAY_TIMER_MAX_MS = 2_147_483_647;

const retryDelayFromSeconds = (value: unknown): number | undefined => {
  const seconds = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(Math.ceil(seconds * 1_000), RETRY_DELAY_TIMER_MAX_MS);
};

function retryAfterMs(response: Response, errorData: ErrorResponse): number | undefined {
  const structured = retryDelayFromSeconds(errorData.retry_after);
  if (structured !== undefined) return structured;

  const header = response.headers?.get?.('retry-after')?.trim();
  if (!header) return undefined;
  const seconds = retryDelayFromSeconds(header);
  if (seconds !== undefined) return seconds;

  const date = Date.parse(header);
  if (!Number.isFinite(date)) return undefined;
  return Math.min(Math.max(0, date - Date.now()), RETRY_DELAY_TIMER_MAX_MS);
}

const isIdentityLockResponse = (status: number | undefined, code: string | undefined): boolean => (
  status === 428 || code === 'identity_changed' || code === 'identity_required'
);

async function readErrorResponse(response: Response): Promise<ErrorResponse> {
  try {
    const data: unknown = await response.json();
    return data && typeof data === 'object' ? data as ErrorResponse : {};
  } catch {
    return {};
  }
}

/**
 * Converts a wire annotation to the discriminated citation union.
 * Unknown shapes with file metadata degrade to file citations; anything
 * else is dropped.
 */
function annotationFromSSE(annotation: SSEAnnotation | undefined): Annotation | null {
  if (!annotation || typeof annotation !== 'object') return null;

  switch (annotation.type) {
    case 'url_citation':
      if (typeof annotation.url !== 'string' || !annotation.url) return null;
      return {
        type: 'url_citation',
        url: annotation.url,
        ...(typeof annotation.title === 'string' && annotation.title ? { title: annotation.title } : {}),
      };
    case 'file_citation':
      if (typeof annotation.filename !== 'string' && typeof annotation.file_id !== 'string') return null;
      return {
        type: 'file_citation',
        ...(typeof annotation.filename === 'string' ? { filename: annotation.filename } : {}),
        ...(typeof annotation.file_id === 'string' ? { fileId: annotation.file_id } : {}),
      };
    case 'container_file_citation':
      if (typeof annotation.file_id !== 'string' && typeof annotation.container_id !== 'string') return null;
      return {
        type: 'container_file_citation',
        ...(typeof annotation.container_id === 'string' ? { containerId: annotation.container_id } : {}),
        ...(typeof annotation.file_id === 'string' ? { fileId: annotation.file_id } : {}),
        ...(typeof annotation.filename === 'string' ? { filename: annotation.filename } : {}),
      };
    case 'file_path':
      if (typeof annotation.file_id !== 'string') return null;
      return {
        type: 'file_path',
        fileId: annotation.file_id,
        ...(typeof annotation.filename === 'string' ? { filename: annotation.filename } : {}),
      };
    default:
      // Legacy backend events omit the discriminant on file citations.
      if (typeof annotation.filename === 'string' || typeof annotation.file_id === 'string') {
        return {
          type: 'file_citation',
          ...(typeof annotation.filename === 'string' ? { filename: annotation.filename } : {}),
          ...(typeof annotation.file_id === 'string' ? { fileId: annotation.file_id } : {}),
        };
      }
      return null;
  }
}

function annotationKey(annotation: Annotation): string {
  switch (annotation.type) {
    case 'url_citation':
      return `url:${annotation.url}`;
    case 'file_citation':
      return `file:${annotation.fileId ?? ''}:${annotation.filename ?? ''}`;
    case 'container_file_citation':
      return `container:${annotation.containerId ?? ''}:${annotation.fileId ?? ''}`;
    case 'file_path':
      return `path:${annotation.fileId ?? ''}`;
  }
}

/** Appends new annotations, deduplicating across multipart events. */
function mergeAnnotations(existing: Annotation[], incoming: Annotation[]): Annotation[] {
  const seen = new Set(existing.map(annotationKey));
  const merged = [...existing];
  for (const annotation of incoming) {
    const key = annotationKey(annotation);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(annotation);
  }
  return merged;
}

interface DeadlineHandle {
  signal: AbortSignal;
  /** True once the deadline (not a caller abort) fired. */
  timedOut: () => boolean;
  clear: () => void;
}

/**
 * Combines an optional caller signal with a hard deadline. The returned
 * signal aborts on either; `timedOut()` distinguishes the two.
 */
function withDeadline(timeoutMs: number, signal?: AbortSignal): DeadlineHandle {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    clear: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

/**
 * Base fetch wrapper for JSON endpoints with a 15-second deadline.
 */
async function fetchAPI<T>(
  endpoint: string,
  options: RequestInit = {},
  timeoutMs = JSON_REQUEST_TIMEOUT_MS,
): Promise<T> {
  // The deadline must cover the body read, not just time-to-headers: a
  // stalled response body would otherwise hang forever (json() ignores a
  // cleared timer). It is cleared only after the body is fully consumed.
  const deadline = withDeadline(timeoutMs, options.signal ?? undefined);
  try {
    let response: Response;
    try {
      const headers = new Headers(options.headers);
      const isMultipart = typeof FormData !== 'undefined' && options.body instanceof FormData;
      if (!isMultipart && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const { signal: _callerSignal, headers: _callerHeaders, ...requestOptions } = options;
      response = await fetch(`${apiBase}${endpoint}`, {
        ...requestOptions,
        credentials: 'include',
        headers,
        signal: deadline.signal,
      });
    } catch (error) {
      if (deadline.timedOut()) {
        throw new APIError('The server did not respond in time', {
          code: 'timeout',
          retryable: true,
        });
      }
      if (isAbortError(error)) throw error;
      throw new APIError('Network request failed', {
        code: 'network_error',
        retryable: true,
      });
    }

    if (!response.ok) {
      const errorData = await readErrorResponse(response);
      const code = errorCode(errorData);
      if (isIdentityLockResponse(response.status, code)) notifyIdentityChanged();
      throw new APIError(
        errorMessage(errorData, `HTTP ${response.status}: ${response.statusText}`),
        {
          status: response.status,
          code,
          retryable: isRetryableStatus(response.status),
          retryAfterMs: retryAfterMs(response, errorData),
        }
      );
    }

    return await response.json() as T;
  } catch (error) {
    // A deadline abort during the body read surfaces here as an AbortError.
    if (deadline.timedOut()) {
      throw new APIError('The server did not respond in time', {
        code: 'timeout',
        retryable: true,
      });
    }
    throw error;
  } finally {
    deadline.clear();
  }
}

/**
 * Chat API Service.
 */
export class ChatAPI {
  private static expectedIdentityId = '';
  private static csrfToken = '';
  /** A recovered turn must replay with the same history fingerprint after a lost response. */
  private static historyPromotedTurns = new Map<string, number>();

  static setExpectedIdentityId(identityId: string): void {
    if (identityId !== this.expectedIdentityId) this.historyPromotedTurns.clear();
    this.expectedIdentityId = identityId;
  }

  /** Allows the XenForo host shell to pass its current CSRF token explicitly. */
  static setCsrfToken(token: string): void {
    this.csrfToken = token.trim();
  }

  private static resolveCsrfToken(): string {
    if (this.csrfToken) return this.csrfToken;
    if (typeof window === 'undefined' || typeof document === 'undefined') return '';

    const xenForo = (window as unknown as {
      XF?: { config?: { csrf?: unknown } };
    }).XF;
    const candidates = [
      xenForo?.config?.csrf,
      document.querySelector<HTMLInputElement>('input[name="_xfToken"]')?.value,
      document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content,
    ];
    return candidates.find((value): value is string => (
      typeof value === 'string' && value.trim() !== ''
    ))?.trim() ?? '';
  }

  private static protectedPayload<T extends Record<string, unknown>>(
    payload: T,
  ): T & { expected_identity_id: string; _xfToken: string } {
    const csrfToken = this.resolveCsrfToken();
    if (!csrfToken) {
      throw new APIError('The secure page token is unavailable. Reload the page and try again.', {
        code: 'csrf_unavailable',
        retryable: false,
      });
    }
    return {
      ...payload,
      expected_identity_id: this.expectedIdentityId,
      _xfToken: csrfToken,
    };
  }

  static async getUserData(): Promise<UserData> {
    const data = await fetchAPI<UserData>(ENV.ENDPOINTS.USER_DATA, {
      method: 'POST',
      body: JSON.stringify({ action: 'getUserData' }),
    });
    if (typeof data.csrf_token === 'string' && data.csrf_token.trim()) {
      this.setCsrfToken(data.csrf_token);
    }
    return data;
  }

  static async getUsage(signal?: AbortSignal): Promise<UsageData> {
    return fetchAPI<UsageData>(ENV.ENDPOINTS.USER_DATA, {
      method: 'POST',
      signal,
      body: JSON.stringify({ action: 'getUsage' }),
    });
  }

  static async getChatCapabilities(signal?: AbortSignal): Promise<ChatCapabilities> {
    const result = await fetchAPI<unknown>(ENV.ENDPOINTS.CHAT, {
      method: 'POST', signal, body: JSON.stringify({ action: 'getChatCapabilities' }),
    });
    return normalizeCapabilities(result);
  }

  /** One private request per gesture. Publication retries are always status reads. */
  static async memberForum<K extends keyof ForumOperations>(
    action: K, input: ForumOperations[K][0], signal?: AbortSignal,
  ): Promise<ForumOperations[K][1]> {
    const identity = this.expectedIdentityId;
    if (!identity) throw new APIError('Recheck your session.', { code: 'identity_required' });
    const data = await fetchAPI<{ success?: boolean; result?: ForumOperations[K][1] }>(
      ENV.ENDPOINTS.CHAT, {
        method: 'POST', cache: 'no-store', redirect: 'error', signal,
        body: JSON.stringify(this.protectedPayload({ ...input, action })),
      }, action === 'assistForumPosts' || action === 'writeBriefing' ? 48_000 : action === 'publishForumPost' ? 35_000 : JSON_REQUEST_TIMEOUT_MS,
    );
    if (identity !== this.expectedIdentityId) throw new APIError('Session changed.', { code: 'identity_changed' });
    if (!data?.success || !data.result || typeof data.result !== 'object') {
      throw new APIError('Unexpected forum response.', { code: 'forum_response' });
    }
    return data.result;
  }

  /** A standalone, user-initiated edit. Never append to or retry a chat turn. */
  static async draftForumPost(
    notes: readonly string[],
    requestId: string,
    options: { signal?: AbortSignal; captchaToken?: string } = {},
  ): Promise<{ title: string; body: string }> {
    if (!this.expectedIdentityId) throw new APIError('Recheck your session.', { code: 'identity_required' });
    const response = await fetchAPI<{ success: boolean; post?: { title: string; body: string } }>(
      ENV.ENDPOINTS.CHAT,
      {
        method: 'POST', signal: options.signal,
        body: JSON.stringify(this.protectedPayload({
          action: 'draftForumPost', request_id: requestId, notes,
          ...(options.captchaToken ? { captcha_token: options.captchaToken } : {}),
        })),
      },
      48_000,
    );
    const post = response?.post;
    if (response?.success !== true || typeof post?.title !== 'string' || !post.title.trim()
      || /[\r\n]/.test(post.title) || post.title.length > 150 || typeof post.body !== 'string'
      || !post.body.trim() || post.body.length > 6000) {
      throw new APIError('No usable draft was returned.', { code: 'draft_incomplete' });
    }
    return { title: post.title.trim(), body: post.body.trim() };
  }

  static async forkConversation(options: {
    sourceConversationId: string; expectedRevision: number; forkMessageId: string;
    kind: 'branch' | 'edit' | 'regenerate'; attachmentIds?: string[];
    signal?: AbortSignal;
  }): Promise<SavedConversationResponse & { attachments?: Array<{ source_id: string; attachment: import('./apiContracts').ChatAttachment }> }> {
    return fetchAPI(ENV.ENDPOINTS.CHAT, {
      method: 'POST', signal: options.signal, body: JSON.stringify(this.protectedPayload({
        action: 'forkConversation', source_conversation_id: options.sourceConversationId,
        expected_revision: options.expectedRevision, fork_message_id: options.forkMessageId,
        kind: options.kind, attachment_ids: options.attachmentIds ?? [],
      })),
    });
  }

  static async verifyCaptcha(token: string): Promise<{ success: boolean }> {
    return fetchAPI<{ success: boolean }>(ENV.ENDPOINTS.TURNSTILE_VERIFY, {
      method: 'POST',
      body: JSON.stringify({ action: 'verifyCaptcha', token, expected_identity_id: this.expectedIdentityId }),
    });
  }

  static async sendMessage(
    message: string,
    options: {
      signal?: AbortSignal;
      captchaToken?: string;
      conversationId?: string;
      resetConversation?: boolean;
      clearRevision?: number;
      history?: ChatMessageHistoryItem[];
      attachmentIds?: string[];
      turnId?: string;
      includeHistory?: boolean;
      onChunk?: (partialText: string, annotations: Annotation[]) => void;
      onActivity?: (activities: StreamActivity[]) => void;
      onDetails?: (details: ChatResponseDetails) => void;
      supportContractVersion?: 1;
    } = {}
  ): Promise<StreamingResponse> {
    const {
      signal,
      captchaToken,
      conversationId,
      resetConversation,
      history,
      attachmentIds,
      onChunk,
      onActivity,
    } = options;

    // Correlates this turn with the server's log lines for the same request.
    const turnId = options.turnId ?? generateTurnId();
    const startedAt = Date.now();
    for (const [key, expires] of this.historyPromotedTurns) {
      if (expires <= startedAt) this.historyPromotedTurns.delete(key);
    }
    const historyKey = `${this.expectedIdentityId}:${conversationId ?? ''}:${turnId}`;
    const includeHistory = options.includeHistory || this.historyPromotedTurns.has(historyKey);

    const payload: SendMessagePayload = { message };
    if (options.supportContractVersion === 1) payload.support_contract_version = 1;
    if (this.expectedIdentityId) payload.expected_identity_id = this.expectedIdentityId;
    if (captchaToken) payload.captcha_token = captchaToken;
    if (conversationId) payload.client_conversation_id = conversationId;
    if (options.clearRevision) payload.clear_revision = options.clearRevision;
    if (resetConversation) payload.reset_conversation = true;
    if (history?.length) {
      if (resetConversation || includeHistory) payload.history = history;
      else payload.has_local_history = true;
    }
    if (attachmentIds?.length) {
      payload.attachment_ids = [...new Set(
        attachmentIds.filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim()),
      )];
    }

    // One deadline covers connection, headers, and the first body byte.
    const firstByte = withDeadline(CHAT_FIRST_BYTE_TIMEOUT_MS, signal);

    let response: Response;
    try {
      response = await fetch(`${apiBase}${ENV.ENDPOINTS.CHAT}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-WF-Turn-Id': turnId },
        body: JSON.stringify(payload),
        signal: firstByte.signal,
      });
    } catch (error) {
      firstByte.clear();
      if (firstByte.timedOut()) {
        throw new APIError('The AI service did not start responding in time', {
          code: 'timeout',
          retryable: true,
        });
      }
      if (signal?.aborted || isAbortError(error)) {
        throw new StreamCancelledError();
      }
      throw new APIError('Network request failed', {
        code: 'network_error',
        retryable: true,
      });
    }

    if (!response.ok) {
      // Read the error body while the first-byte deadline still governs, so
      // a stalled error body cannot hang here; then clear it. An abort during
      // this read (deadline expiry or the caller's Stop) must surface as a
      // typed error and must always release the deadline listener.
      let errorData;
      try {
        errorData = await readErrorResponse(response);
      } catch (readError) {
        firstByte.clear();
        if (firstByte.timedOut()) {
          throw new APIError('The AI service did not start responding in time', {
            code: 'timeout',
            retryable: true,
          });
        }
        if (signal?.aborted || isAbortError(readError)) throw new StreamCancelledError();
        throw readError;
      }
      firstByte.clear();
      if (errorData.captcha_required) throw new CaptchaRequiredError();
      const code = errorCode(errorData);
      if (isIdentityLockResponse(response.status, code)) notifyIdentityChanged();
      if (code === 'history_required' && history?.length && !includeHistory) {
        if (this.historyPromotedTurns.size >= 128) this.historyPromotedTurns.delete(this.historyPromotedTurns.keys().next().value ?? '');
        this.historyPromotedTurns.set(historyKey, Date.now() + 15 * 60 * 1000);
        return this.sendMessage(message, { ...options, turnId, includeHistory: true });
      }

      throw new APIError(
        errorMessage(errorData, `Server error: ${response.status} ${response.statusText}`),
        {
          status: response.status,
          code,
          retryable: isRetryableStatus(response.status),
          retryAfterMs: retryAfterMs(response, errorData),
        }
      );
    }

    if (!response.body) {
      firstByte.clear();
      throw new StreamProtocolError('ReadableStream not supported');
    }
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.startsWith('text/event-stream')) {
      firstByte.clear();
      throw new StreamProtocolError('The chat service returned a non-streaming response');
    }

    return this.processStreamingResponse(
      response.body,
      firstByte,
      onChunk,
      signal,
      turnId,
      startedAt,
      onActivity,
      options.onDetails
    );
  }

  private static async processStreamingResponse(
    body: ReadableStream<Uint8Array>,
    firstByte: DeadlineHandle,
    onChunk?: (partialText: string, annotations: Annotation[]) => void,
    signal?: AbortSignal,
    turnId = 'unknown',
    startedAt = Date.now(),
    onActivity?: (activities: StreamActivity[]) => void,
    onDetails?: (details: ChatResponseDetails) => void
  ): Promise<StreamingResponse> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let partialText = '';
    let annotations: Annotation[] = [];
    let responseId: string | undefined;
    let terminalReceived = false;
    let firstByteReceived = false;
    let bytesReceived = 0;
    const eventTypes = new Set<string>();
    let details: ChatResponseDetails = {};

    const diagnostics = (): StreamDiagnostics => ({
      turnId,
      bytesReceived,
      eventTypes: [...eventTypes],
      elapsedMs: Date.now() - startedAt,
    });

    let activities: StreamActivity[] = [];
    const notifyActivity = () => onActivity?.(activities);

    /** Adds a step, or re-labels one already in flight. */
    const upsertActivity = (id: string, label: string, activityState: StreamActivity['state']) => {
      const existing = activities.find(activity => activity.id === id);
      if (existing) {
        if (existing.label === label && existing.state === activityState) return;
        activities = activities.map(activity => (
          activity.id === id ? { ...activity, label, state: activityState } : activity
        ));
      } else {
        activities = [...activities, { id, label, state: activityState }];
      }
      notifyActivity();
    };

    /** Appends streamed reasoning-summary text to the step it belongs to. */
    const appendActivityDetail = (id: string, text: string) => {
      if (!text) return;
      const existing = activities.find(activity => activity.id === id);
      if (existing) {
        activities = activities.map(activity => (
          activity.id === id ? { ...activity, detail: (activity.detail ?? '') + text } : activity
        ));
      } else {
        activities = [...activities, {
          id,
          label: ACTIVITY_LABELS.reasoning,
          state: 'active' as const,
          detail: text,
        }];
      }
      notifyActivity();
    };

    const completeActivity = (id: string) => {
      const existing = activities.find(activity => activity.id === id);
      if (!existing || existing.state !== 'active') return;
      activities = activities.map(activity => (
        activity.id === id ? { ...activity, state: 'done' as const } : activity
      ));
      notifyActivity();
    };

    const state = () => ({ partialText, annotations, responseId });
    const notifyChunk = () => onChunk?.(partialText, [...annotations]);

    const protocolError = (message: string) => new StreamProtocolError(
      message,
      partialText,
      annotations,
      responseId
    );

    const handleEvent = (json: string): void => {
      if (!json) return;
      // The PHP proxy never forwards upstream `[DONE]` (it synthesizes its
      // own `chat.stream.completed`), but a non-conforming intermediary may.
      // An OpenAI-style terminator still means the stream is over — treating
      // it as ignorable made an intact answer read back as `stream_no_terminal`.
      if (json === '[DONE]') {
        terminalReceived = true;
        return;
      }

      let parsedData: SSEEvent;
      try {
        const parsed: unknown = JSON.parse(json);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('SSE data must be a JSON object');
        }
        parsedData = parsed as SSEEvent;
      } catch (error) {
        try {
          if (localStorage.getItem('debug_sse') === 'true') {
            console.warn('[API] Malformed SSE data:', json, error);
          }
        } catch {
          // Debug logging must never change stream behavior.
        }
        throw protocolError('Malformed JSON in streaming response');
      }

      const eventResponseId = parsedData.response_id || parsedData.id || parsedData.response?.id;
      if (typeof eventResponseId === 'string' && eventResponseId.startsWith('resp_')) {
        responseId = eventResponseId;
      }

      const eventType = parsedData.type;
      if (typeof eventType === 'string') eventTypes.add(eventType);
      const nestedError = typeof parsedData.error === 'string'
        ? parsedData.error
        : parsedData.error?.message;
      const detail = parsedData.detail || nestedError || parsedData.message;

      if (eventType === 'error' || eventType === 'function_call_error') {
        const status = typeof parsedData.status_code === 'number'
          ? parsedData.status_code
          : undefined;
        const code = typeof parsedData.code === 'string'
          ? parsedData.code
          : eventType;
        const retryable = typeof parsedData.retryable === 'boolean'
          ? parsedData.retryable
          : status === undefined || isRetryableStatus(status);

        if (isIdentityLockResponse(status, code)) notifyIdentityChanged();

        throw new APIError(detail || 'AI service error', {
          status,
          code,
          retryable,
          retryAfterMs: retryDelayFromSeconds(parsedData.retry_after),
          ...state(),
        });
      }

      if (eventType === 'response.failed') {
        const failureDetail = parsedData.response?.error?.message || detail || eventType;
        throw new APIError(failureDetail, {
          code: 'response_failed',
          retryable: true,
          ...state(),
        });
      }

      if (eventType === 'response.incomplete') {
        const incompleteDetail = parsedData.response?.incomplete_details?.reason
          || detail
          || 'The AI response was incomplete';
        throw new IncompleteStreamError(
          incompleteDetail,
          partialText,
          annotations,
          responseId
        );
      }

      switch (eventType) {
        case 'chat.context': {
          const context = normalizeChatContext(parsedData.context);
          if (context) { details = { ...details, context }; onDetails?.(details); }
          break;
        }
        case 'chat.evidence': {
          const incoming = normalizeEvidence(parsedData.evidence);
          const merged = new Map((details.evidence ?? []).map(item => [item.id, item]));
          incoming.forEach(item => merged.set(item.id, item));
          details = { ...details, evidence: [...merged.values()].slice(0, 20) };
          onDetails?.(details);
          break;
        }
        case 'chat.activity': {
          const activity = parsedData.activity;
          if (activity && typeof activity === 'object' && 'id' in activity && 'label' in activity && 'state' in activity
            && typeof activity.id === 'string' && activity.id.length <= 128
            && typeof activity.label === 'string' && activity.label.length <= 200
            && ['active', 'done', 'failed', 'cancelled'].includes(String(activity.state))) {
            upsertActivity(activity.id, activity.label, activity.state as StreamActivity['state']);
          }
          break;
        }
        case 'response.output_text.delta':
          partialText += parsedData.delta || '';
          notifyChunk();
          break;

        case 'response.output_text.done':
          if (!partialText && typeof parsedData.text === 'string') partialText = parsedData.text;
          notifyChunk();
          break;

        case 'response.refusal.delta':
          partialText += parsedData.delta || '';
          notifyChunk();
          break;

        case 'response.refusal.done':
          if (!partialText && typeof parsedData.refusal === 'string') {
            partialText = parsedData.refusal;
          }
          notifyChunk();
          break;

        case 'response.output_text.annotation.added': {
          const annotation = annotationFromSSE(parsedData.annotation);
          if (annotation) {
            annotations = mergeAnnotations(annotations, [annotation]);
            notifyChunk();
          }
          break;
        }

        case 'response.content_part.done':
          if (Array.isArray(parsedData.part?.annotations)) {
            const incoming = parsedData.part.annotations
              .map(annotationFromSSE)
              .filter((annotation): annotation is Annotation => annotation !== null);
            if (incoming.length) {
              annotations = mergeAnnotations(annotations, incoming);
              notifyChunk();
            }
          }
          break;

        // An upstream Responses API completion is not the application terminal
        // event. The PHP proxy may continue a tool chain after this event.
        case 'response.completed':
          break;

        case 'chat.stream.completed':
          activities.forEach(activity => completeActivity(activity.id));
          terminalReceived = true;
          break;

        // Progress events: a new output item is the assistant starting a step.
        case 'response.output_item.added': {
          const item = parsedData.item;
          const label = activityLabel(item?.name) ?? activityLabel(item?.type);
          if (label) {
            const id = item?.id
              ?? `item_${typeof parsedData.output_index === 'number' ? parsedData.output_index : activities.length}`;
            upsertActivity(id, label, 'active');
          }
          break;
        }

        // Dormant unless the backend requests `reasoning.summary`; the model
        // reasons regardless, this is only whether it narrates it.
        case 'response.reasoning_summary_text.delta':
          appendActivityDetail(
            parsedData.item_id ?? 'reasoning',
            typeof parsedData.delta === 'string' ? parsedData.delta : ''
          );
          break;

        case 'response.reasoning_summary_text.done':
          completeActivity(parsedData.item_id ?? 'reasoning');
          break;

        case 'response.output_item.done': {
          // Function arguments are complete here; local execution starts only
          // after this event. Keep the step active until application completion.
          if (parsedData.item?.type === 'function_call') break;
          const id = parsedData.item?.id
            ?? `item_${typeof parsedData.output_index === 'number' ? parsedData.output_index : -1}`;
          completeActivity(id);
          break;
        }

        default:
          // The Responses API emits many per-tool progress events
          // (…_call.in_progress / .searching / .completed). Rather than
          // enumerate every variant, derive the step from the event name so a
          // new tool type shows up without a code change.
          if (typeof eventType === 'string' && eventType.startsWith('response.')) {
            const callMatch = /^response\.([a-z_]+_call)\.(in_progress|searching|completed)$/.exec(eventType);
            if (callMatch) {
              const label = activityLabel(callMatch[1]);
              const id = parsedData.item_id
                ?? `call_${typeof parsedData.output_index === 'number' ? parsedData.output_index : callMatch[1]}`;
              if (label) {
                if (callMatch[2] === 'completed') completeActivity(id);
                else upsertActivity(id, callMatch[1] === 'web_search_call' && callMatch[2] === 'searching'
                  ? 'Searching the web'
                  : label, 'active');
              }
            }
          }
          break;
      }
    };

    // CRLF is one line ending even across reads. Scan only newly decoded
    // characters so a long, fragmented data line never gets rescanned.
    let afterCR = false;
    let pendingLine = '';
    const dataLines: string[] = [];
    const consume = (text: string) => {
      let start = 0;
      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (afterCR) {
          afterCR = false;
          if (char === '\n') {
            start = i + 1;
            continue;
          }
        }
        if (char !== '\r' && char !== '\n') continue;
        afterCR = char === '\r';
        const line = pendingLine + text.slice(start, i);
        pendingLine = '';
        start = i + 1;
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(line[5] === ' ' ? 6 : 5));
        } else if (!line && dataLines.length) {
          handleEvent(dataLines.join('\n').trim());
          dataLines.length = 0;
          if (terminalReceived) return;
        }
      }
      pendingLine += text.slice(start);
    };

    const readChunk = (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      if (signal?.aborted) return Promise.reject(makeAbortError());

      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (callback: () => void) => {
          if (settled) return;
          settled = true;
          if (timeoutId !== undefined) clearTimeout(timeoutId);
          signal?.removeEventListener('abort', handleAbort);
          callback();
        };
        const handleAbort = () => finish(() => reject(makeAbortError()));
        // Before the first byte the 180s request deadline governs; after
        // it, the between-chunk inactivity limit takes over.
        const timeoutId = firstByteReceived
          ? setTimeout(() => {
            const timeoutError = new Error('Stream timed out waiting for data');
            timeoutError.name = 'StreamTimeoutError';
            finish(() => reject(timeoutError));
          }, READ_INACTIVITY_TIMEOUT_MS)
          : undefined;

        signal?.addEventListener('abort', handleAbort, { once: true });
        reader.read().then(
          (result) => finish(() => resolve(result)),
          (error: unknown) => finish(() => reject(error))
        );
      });
    };

    try {
      while (!terminalReceived) {
        const { value, done } = await readChunk();
        if (done) break;
        if (!value) continue;
        if (!firstByteReceived) {
          firstByteReceived = true;
          firstByte.clear();
        }

        bytesReceived += value.byteLength;
        if (bytesReceived > CHAT_STREAM_MAX_BYTES) {
          throw protocolError('The streaming response exceeded the safe size limit');
        }
        consume(decoder.decode(value, { stream: true }));
      }

      if (!terminalReceived) {
        // Accept the proxy's complete final JSON even without a trailing
        // blank line. A cut through the final JSON is transport truncation.
        try {
          consume(decoder.decode() + '\n\n');
        } catch (error) {
          if (!(error instanceof StreamProtocolError)) throw error;
        }
      }

      if (!terminalReceived && signal?.aborted) {
        throw new StreamCancelledError(
          'Stream cancelled',
          partialText,
          annotations,
          responseId
        );
      }

      if (!terminalReceived) {
        // Both mean the transport lost something we were sent, but they
        // point at different layers: truncated after deltas vs nothing at
        // all. Keeping them distinct is what makes a lost answer traceable.
        throw new IncompleteStreamError(
          partialText
            ? 'Stream ended before chat.stream.completed'
            : 'No completed response received from server',
          partialText,
          annotations,
          responseId,
          partialText ? 'stream_truncated' : 'stream_no_terminal',
          diagnostics()
        );
      }

      return {
        text: partialText,
        annotations: [...annotations],
        responseId,
        diagnostics: diagnostics(),
        ...(Object.keys(details).length ? { details } : {}),
      };
    } catch (error) {
      if (
        error instanceof APIError
        || error instanceof StreamCancelledError
        || error instanceof IncompleteStreamError
        || error instanceof StreamProtocolError
      ) {
        throw error;
      }

      if (!firstByteReceived && firstByte.timedOut()) {
        throw new APIError('The AI service did not start responding in time', {
          code: 'timeout',
          retryable: true,
        });
      }

      if (signal?.aborted || isAbortError(error)) {
        throw new StreamCancelledError(
          'Stream cancelled',
          partialText,
          annotations,
          responseId
        );
      }

      if (error instanceof Error && error.name === 'StreamTimeoutError') {
        throw new IncompleteStreamError(
          error.message,
          partialText,
          annotations,
          responseId
        );
      }

      throw new IncompleteStreamError(
        error instanceof Error ? error.message : 'Streaming response failed',
        partialText,
        annotations,
        responseId
      );
    } finally {
      firstByte.clear();
      void reader.cancel().catch(() => undefined);
    }
  }

  /**
   * Server-side conversation deletes. Callers treat a resolved promise as
   * proof the server forgot the conversation, so an unsuccessful body must
   * reject rather than resolve — otherwise the client wipes its transcript
   * while the server keeps answering from the context the user deleted.
   */
  private static async assertConversationCleared(
    action: 'clearConversation' | 'deleteConversation',
    conversationId: string
  ): Promise<{ success: boolean }> {
    const result = await fetchAPI<{ success?: boolean }>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      body: JSON.stringify({
        action,
        ...(action === 'deleteConversation' ? { delete_intent: 'user_confirmed_v1' } : {}),
        client_conversation_id: conversationId,
        expected_identity_id: this.expectedIdentityId,
      }),
    });
    if (result?.success !== true) {
      throw new APIError('The server did not confirm the conversation was cleared', {
        code: 'conversation_clear_unconfirmed',
        retryable: true,
      });
    }
    return { success: true };
  }

  static async clearConversation(conversationId: string): Promise<{ success: boolean }> {
    return this.assertConversationCleared('clearConversation', conversationId);
  }

  static async deleteConversation(conversationId: string): Promise<{ success: boolean }> {
    return this.assertConversationCleared('deleteConversation', conversationId);
  }

  static async listSavedConversations(
    options: CursorPageOptions & { includeArchived?: boolean } = {},
  ): Promise<SavedConversationListResponse> {
    return fetchAPI<SavedConversationListResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'listSavedConversations',
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.cursor ? { cursor: options.cursor } : {}),
        ...(options.includeArchived === undefined ? {} : { include_archived: options.includeArchived }),
      })),
    });
  }

  static async getSavedConversation(
    conversationId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedConversationResponse> {
    return fetchAPI<SavedConversationResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'getSavedConversation',
        client_conversation_id: conversationId,
      })),
    });
  }

  static async clearSavedConversation(
    request: {
      id: string; title: string; expectedRevision: number; operationId: string; resumeOnly?: boolean;
      initialPinned?: boolean; initialArchived?: boolean;
    },
    signal: AbortSignal,
  ): Promise<SavedConversationResponse> {
    const result = await fetchAPI<SavedConversationResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST', signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'clearSavedConversation', client_conversation_id: request.id,
        title: request.title, expected_revision: request.expectedRevision,
        operation_id: request.operationId, resume_only: !!request.resumeOnly, clear_intent: 'user_confirmed_v1',
        ...(request.expectedRevision === 0 && !request.resumeOnly ? {
          initial_pinned: !!request.initialPinned, initial_archived: !!request.initialArchived,
        } : {}),
      })),
    });
    const row = result?.conversation;
    if (result?.success !== true || row?.id !== request.id || !Array.isArray(row.messages)
      || row.messages.length || row.message_count !== 0 || typeof row.clear_pending !== 'boolean'
      || row.clear_revision !== row.revision
      || row.revision !== request.expectedRevision + (request.resumeOnly ? 0 : 1)) {
      throw new APIError('Could not confirm the saved clear', { code: 'conversation_clear_unconfirmed' });
    }
    return result;
  }

  static async upsertSavedConversation(
    conversation: SavedConversationDraft,
    expectedRevision: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedConversationResponse> {
    return fetchAPI<SavedConversationResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'upsertSavedConversation',
        conversation,
        expected_revision: expectedRevision,
      })),
    });
  }

  static async deleteSavedConversation(
    conversationId: string,
    expectedRevision: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ success: true }> {
    return fetchAPI<{ success: true }>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'deleteSavedConversation',
        delete_intent: 'user_confirmed_v1',
        client_conversation_id: conversationId,
        expected_revision: expectedRevision,
      })),
    });
  }

  static async setSavedConversationState(
    conversationId: string,
    expectedMetadataRevision: number,
    changes: { pinned?: boolean | null; archived?: boolean | null },
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedConversationStateResponse> {
    return fetchAPI<SavedConversationStateResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'setSavedConversationState',
        client_conversation_id: conversationId,
        expected_metadata_revision: expectedMetadataRevision,
        ...('pinned' in changes ? { pinned: changes.pinned } : {}),
        ...('archived' in changes ? { archived: changes.archived } : {}),
      })),
    });
  }

  static async submitChatFeedback(
    feedback: {
      responseId: string;
      turnId: string;
      conversationId?: string;
      rating: FeedbackRating;
      reason?: string;
    },
    options: { signal?: AbortSignal } = {},
  ): Promise<ChatFeedbackResponse> {
    const csrfToken = this.resolveCsrfToken();
    return fetchAPI<ChatFeedbackResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify({
        action: 'submitChatFeedback',
        response_id: feedback.responseId,
        turn_id: feedback.turnId,
        ...(feedback.conversationId ? { client_conversation_id: feedback.conversationId } : {}),
        rating: feedback.rating,
        ...(feedback.reason?.trim() ? { reason: feedback.reason.trim() } : {}),
        ...(this.expectedIdentityId ? { expected_identity_id: this.expectedIdentityId } : {}),
        ...(csrfToken ? { _xfToken: csrfToken } : {}),
      }),
    });
  }

  static async uploadChatAttachment(
    file: File,
    options: { conversationId?: string; signal?: AbortSignal } = {},
  ): Promise<ChatAttachmentResponse> {
    const csrfToken = this.resolveCsrfToken();
    if (!csrfToken) {
      throw new APIError('The secure page token is unavailable. Reload the page and try again.', {
        code: 'csrf_unavailable',
        retryable: false,
      });
    }
    const body = new FormData();
    body.set('action', 'uploadChatAttachment');
    body.set('file', file, file.name);
    body.set('expected_identity_id', this.expectedIdentityId);
    body.set('_xfToken', csrfToken);
    if (options.conversationId) body.set('client_conversation_id', options.conversationId);

    return fetchAPI<ChatAttachmentResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body,
    }, UPLOAD_REQUEST_TIMEOUT_MS);
  }

  static async deleteChatAttachment(
    attachmentId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ChatAttachmentDeleteResponse> {
    return fetchAPI<ChatAttachmentDeleteResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'deleteChatAttachment',
        attachment_id: attachmentId,
      })),
    });
  }

  static async listConversationShares(
    options: ConversationShareListOptions = {},
  ): Promise<ConversationShareListResponse> {
    return fetchAPI<ConversationShareListResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'listConversationShares',
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.cursor ? { cursor: options.cursor } : {}),
        ...(options.conversationId === undefined
          ? {}
          : { client_conversation_id: options.conversationId }),
      })),
    });
  }

  static async createConversationShare(
    conversationId: string,
    expectedRevision: number,
    options: { expiresIn?: number; signal?: AbortSignal } = {},
  ): Promise<ConversationShareCreateResponse> {
    return fetchAPI<ConversationShareCreateResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'createConversationShare',
        client_conversation_id: conversationId,
        expected_revision: expectedRevision,
        ...(options.expiresIn === undefined ? {} : { expires_in: options.expiresIn }),
      })),
    });
  }

  static async getConversationShare(
    token: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ConversationShareResponse> {
    return fetchAPI<ConversationShareResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify({ action: 'getConversationShare', token }),
    });
  }

  static async revokeConversationShare(
    shareId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ success: true }> {
    return fetchAPI<{ success: true }>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'revokeConversationShare',
        share_id: shareId,
      })),
    });
  }

  static async exportSavedChatData(
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedChatDataExportResponse> {
    return fetchAPI<SavedChatDataExportResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'exportSavedChatData',
      })),
    });
  }

  static async deleteAllSavedChatData(
    options: { signal?: AbortSignal } = {},
  ): Promise<DeleteAllSavedChatDataResponse> {
    return fetchAPI<DeleteAllSavedChatDataResponse>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify(this.protectedPayload({
        action: 'deleteAllSavedChatData',
      })),
    });
  }

  /** The only telemetry transport; callers cannot add content-bearing fields. */
  static async submitClientTelemetry(payload: ClientTelemetryPayload): Promise<void> {
    await fetchAPI<{ success: boolean }>(ENV.ENDPOINTS.CHAT, {
      method: 'POST',
      keepalive: true,
      body: JSON.stringify({ action: 'clientTelemetry', ...payload }),
    });
  }

  static async requestTTS(
    text: string,
    options: TTSRequestOptions = {}
  ): Promise<Blob> {
    // Deadline covers the body read, not just the headers: a worker that
    // accepts the connection and stalls would otherwise leave the audio
    // queue wedged and silence every later reply.
    const deadline = withDeadline(TTS_REQUEST_TIMEOUT_MS, options.signal);
    try {
      let response: Response;
      try {
        response = await fetch(`${apiBase}${ENV.ENDPOINTS.TTS}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            expected_identity_id: this.expectedIdentityId,
            ...(options.voice ? { voice: options.voice } : {}),
            ...(options.speed === undefined ? {} : { speed: options.speed }),
          }),
          signal: deadline.signal,
        });
      } catch (error) {
        if (deadline.timedOut()) {
          throw new APIError('TTS request timed out', {
            code: 'tts_timeout',
            retryable: true,
          });
        }
        if (options.signal?.aborted || isAbortError(error)) throw error;
        throw new APIError('TTS network request failed', {
          code: 'tts_network_error',
          retryable: true,
        });
      }

      if (!response.ok) {
        // The error-body read still runs under the deadline: a stalled
        // non-2xx response must surface as tts_timeout, not as a bare
        // AbortError callers would mistake for a user cancellation.
        let errorData;
        try {
          errorData = await readErrorResponse(response);
        } catch (readError) {
          if (deadline.timedOut()) {
            throw new APIError('TTS request timed out', {
              code: 'tts_timeout',
              retryable: true,
            });
          }
          if (options.signal?.aborted || isAbortError(readError)) throw readError;
          throw new APIError('TTS network request failed', {
            code: 'tts_network_error',
            retryable: true,
          });
        }
        // readErrorResponse swallows body-read failures (including a deadline
        // abort) into {}; the deadline check must still win over the status.
        if (deadline.timedOut()) {
          throw new APIError('TTS request timed out', {
            code: 'tts_timeout',
            retryable: true,
          });
        }
        const code = errorCode(errorData) ?? 'tts_request_failed';
        if (isIdentityLockResponse(response.status, code)) notifyIdentityChanged();
        throw new APIError(errorMessage(errorData, 'TTS request failed'), {
          status: response.status,
          code,
          retryable: isRetryableStatus(response.status),
          retryAfterMs: retryAfterMs(response, errorData),
        });
      }

      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.startsWith('audio/')) {
        throw new APIError('TTS service returned a non-audio response', {
          status: response.status,
          code: 'invalid_tts_content_type',
          retryable: true,
        });
      }

      try {
        return await response.blob();
      } catch (error) {
        if (deadline.timedOut()) {
          throw new APIError('TTS request timed out', {
            code: 'tts_timeout',
            retryable: true,
          });
        }
        throw error;
      }
    } finally {
      deadline.clear();
    }
  }
}
