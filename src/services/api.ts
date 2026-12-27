/**
 * API Service Layer
 * Centralizes all API calls with type safety and error handling.
 */

import { ENV } from '../config/env';
import type {
  UserData,
  UsageData,
  StreamingResponse,
  Annotation,
  ChatMessageHistoryItem,
  SSEEvent,
  ErrorResponse,
  StreamActivity,
  StreamDiagnostics,
} from '../types';
import { generateTurnId } from '../utils/ids';
import type { TTSVoice } from './speech';
import type { EditRequest, ProjectChat, WorkspaceEdit, WorkspaceItem, WorkspaceSummary } from './workspace';
import {
  normalizeAnnotation, normalizeCapabilities, normalizeEvidence, normalizeTurnContext,
  type ChatCapabilities, type ChatResponseDetails, type ThreadPreview, type TurnOptions,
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
export const TTS_REQUEST_TIMEOUT_MS = 40_000;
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

interface SendMessagePayload extends TurnOptions {
  action?: 'temporaryChat' | 'chatWithOptions' | 'reviseChatCopy';
  _xfToken?: string;
  instruction?: string;
  copy_version?: 1;
  format?: EditRequest['format'];
  temporary_version?: 1;
  options_version?: 1 | 2;
  message?: string;
  text?: string;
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

/** One deadline for headers and the entire JSON or audio body. */
async function post<T>(
  endpoint: string,
  payload: object,
  signal?: AbortSignal,
  keepalive = false,
): Promise<T> {
  const audio = endpoint === ENV.ENDPOINTS.TTS;
  const multipart = typeof FormData !== 'undefined' && payload instanceof FormData;
  const deadline = withDeadline(audio ? TTS_REQUEST_TIMEOUT_MS
    : multipart ? UPLOAD_REQUEST_TIMEOUT_MS : JSON_REQUEST_TIMEOUT_MS, signal);
  try {
    let response: Response;
    try {
      response = await fetch(apiBase + endpoint, {
        method: 'POST',
        credentials: 'include',
        signal: deadline.signal,
        headers: new Headers(multipart ? undefined : { 'Content-Type': 'application/json' }),
        body: multipart ? payload : JSON.stringify(payload),
        keepalive,
      });
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw error;
      throw new APIError(audio ? 'TTS network request failed' : 'Network request failed', {
        code: audio ? 'tts_network_error' : 'network_error', retryable: true,
      });
    }
    if (!response.ok) {
      const data = await readErrorResponse(response);
      const code = errorCode(data) ?? (audio ? 'tts_request_failed' : undefined);
      if (isIdentityLockResponse(response.status, code)) notifyIdentityChanged();
      throw new APIError(errorMessage(data, audio ? 'TTS request failed' : `HTTP ${response.status}: ${response.statusText}`), {
        status: response.status, code, retryable: isRetryableStatus(response.status),
        retryAfterMs: retryAfterMs(response, data),
      });
    }
    if (!audio) return await response.json() as T;
    if (!response.headers.get('content-type')?.toLowerCase().startsWith('audio/')) {
      throw new APIError('TTS service returned a non-audio response', {
        status: response.status, code: 'invalid_tts_content_type', retryable: true,
      });
    }
    return await response.blob() as T;
  } catch (error) {
    // readErrorResponse tolerates an unreadable body, so timeout wins even over HTTP errors.
    if (deadline.timedOut()) {
      throw new APIError(audio ? 'TTS request timed out' : 'The server did not respond in time', {
        code: audio ? 'tts_timeout' : 'timeout', retryable: true,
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
  static #expectedIdentityId = '';
  static #csrfToken = '';
  /** A recovered turn must replay with the same history fingerprint after a lost response. */
  static #historyPromotedTurns = new Map<string, number>();

  static setExpectedIdentityId(identityId: string): void {
    if (identityId !== ChatAPI.#expectedIdentityId) ChatAPI.#historyPromotedTurns.clear();
    ChatAPI.#expectedIdentityId = identityId;
  }

  /** Allows the XenForo host shell to pass its current CSRF token explicitly. */
  static setCsrfToken(token: string): void {
    ChatAPI.#csrfToken = token.trim();
  }

  static #resolveCsrfToken(): string {
    if (ChatAPI.#csrfToken) return ChatAPI.#csrfToken;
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

  static #requireCsrfToken(): string {
    const token = ChatAPI.#resolveCsrfToken();
    if (!token) {
      throw new APIError('The secure page token is unavailable. Reload the page and try again.', {
        code: 'csrf_unavailable',
      });
    }
    return token;
  }

  static #postProtected<T>(payload: { action: string; [key: string]: unknown }, signal?: AbortSignal): Promise<T> {
    return post(ENV.ENDPOINTS.CHAT, {
      ...payload, expected_identity_id: ChatAPI.#expectedIdentityId, _xfToken: ChatAPI.#requireCsrfToken(),
    }, signal);
  }

  static async getUserData(): Promise<UserData> {
    const data = await post<UserData>(ENV.ENDPOINTS.USER_DATA, { action: 'getUserData' });
    if (typeof data.csrf_token === 'string' && data.csrf_token.trim()) {
      this.setCsrfToken(data.csrf_token);
    }
    return data;
  }

  static async getUsage(signal?: AbortSignal): Promise<UsageData> {
    return post(ENV.ENDPOINTS.USER_DATA, { action: 'getUsage' }, signal);
  }

  static async getChatCapabilities(signal?: AbortSignal): Promise<ChatCapabilities> {
    const result = await post<unknown>(ENV.ENDPOINTS.CHAT, { action: 'getChatCapabilities' }, signal);
    return normalizeCapabilities(result);
  }

  static async forkConversation(options: {
    sourceConversationId: string; expectedRevision: number; forkMessageId: string;
    kind: 'branch' | 'edit' | 'regenerate'; attachmentIds?: string[];
    signal?: AbortSignal;
  }): Promise<SavedConversationResponse & { attachments?: Array<{ source_id: string; attachment: import('./apiContracts').ChatAttachment }> }> {
    return ChatAPI.#postProtected({
      action: 'forkConversation', source_conversation_id: options.sourceConversationId,
      expected_revision: options.expectedRevision, fork_message_id: options.forkMessageId,
      kind: options.kind, attachment_ids: options.attachmentIds ?? [],
    }, options.signal);
  }

  static async verifyCaptcha(token: string): Promise<{ success: boolean }> {
    return post(ENV.ENDPOINTS.TURNSTILE_VERIFY, {
      action: 'verifyCaptcha', token, expected_identity_id: ChatAPI.#expectedIdentityId,
    });
  }

  static async previewThread(threadId: number, signal: AbortSignal): Promise<ThreadPreview> {
    const { thread } = await post<{ thread: ThreadPreview }>(ENV.ENDPOINTS.CHAT, {
      action: 'previewChatThread', thread_id: threadId, expected_identity_id: ChatAPI.#expectedIdentityId,
    }, signal);
    if (thread?.id !== threadId || !/^[a-f0-9]{64}$/.test(thread.revision)
      || typeof thread.title !== 'string' || !thread.title || new URL(thread.url).origin !== ENV.getCurrentDomain()
      || !Number.isInteger(thread.count) || thread.count < 1 || thread.count > 4) throw new Error();
    return thread;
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
      /** The server has answered the request, with a stream or an error. */
      onResponse?: () => void;
      onChunk?: (partialText: string, annotations: Annotation[]) => void;
      onActivity?: (activities: StreamActivity[]) => void;
      onDetails?: (details: ChatResponseDetails) => void;
      supportContractVersion?: 1;
      request?: TurnOptions;
      temporary?: boolean;
      revision?: EditRequest;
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
    for (const [key, expires] of ChatAPI.#historyPromotedTurns) {
      if (expires <= startedAt) ChatAPI.#historyPromotedTurns.delete(key);
    }
    const historyKey = `${ChatAPI.#expectedIdentityId}:${conversationId ?? ''}:${turnId}`;
    const includeHistory = options.includeHistory || !!options.request?.user_context || ChatAPI.#historyPromotedTurns.has(historyKey);
    const privateText = options.temporary || !!options.revision;

    const payload: SendMessagePayload = options.revision
      ? { action: 'reviseChatCopy', copy_version: 1, text: options.revision.text, format: options.revision.format, instruction: message }
      : options.temporary
      ? { action: 'temporaryChat', temporary_version: 1, text: message, history }
      : options.request
        ? { ...options.request, message, action: 'chatWithOptions', options_version: options.request.generation ? 2 : 1 }
        : { message };
    if (options.revision || options.request?.generation) payload._xfToken = ChatAPI.#requireCsrfToken();
    if (ChatAPI.#expectedIdentityId) payload.expected_identity_id = ChatAPI.#expectedIdentityId;
    if (captchaToken) payload.captcha_token = captchaToken;
    if (!privateText) {
      if (options.supportContractVersion === 1) payload.support_contract_version = 1;
      if (conversationId) payload.client_conversation_id = conversationId;
      if (options.clearRevision) payload.clear_revision = options.clearRevision;
      // A turn that brings history starts over on every attempt.
      const startsOver = resetConversation || includeHistory;
      if (startsOver) payload.reset_conversation = true;
      if (history?.length) {
        if (startsOver) payload.history = history;
        else payload.has_local_history = true;
      }
      if (attachmentIds?.length) {
        payload.attachment_ids = [...new Set(
          attachmentIds.filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim()),
        )];
      }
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
        ...(privateText ? { cache: 'no-store', redirect: 'error', referrerPolicy: 'origin' } as const : {}),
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

    options.onResponse?.();
    if (!response.ok) {
      const errorData = await readErrorResponse(response);
      firstByte.clear();
      if (firstByte.timedOut()) {
        throw new APIError('The AI service did not start responding in time', { code: 'timeout', retryable: true });
      }
      if (signal?.aborted) throw new StreamCancelledError();
      if (errorData.captcha_required) throw new CaptchaRequiredError();
      const code = errorCode(errorData);
      if (isIdentityLockResponse(response.status, code)) notifyIdentityChanged();
      if (!privateText && code === 'history_required' && history?.length && !includeHistory) {
        if (ChatAPI.#historyPromotedTurns.size >= 128) {
          ChatAPI.#historyPromotedTurns.delete(ChatAPI.#historyPromotedTurns.keys().next().value ?? '');
        }
        ChatAPI.#historyPromotedTurns.set(historyKey, Date.now() + 15 * 60 * 1000);
        return this.sendMessage(message, { ...options, turnId, includeHistory: true });
      }

      throw new APIError(
        errorMessage(errorData, `Server error: ${response.status} ${response.statusText}`),
        {
          status: response.status,
          code,
          // The chat's previous turn is still being closed: wait, then resend.
          retryable: isRetryableStatus(response.status) || code === 'conversation_busy',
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

    return ChatAPI.#processStreamingResponse(
      response.body,
      firstByte,
      onChunk,
      signal,
      turnId,
      startedAt,
      onActivity,
      options.onDetails,
      privateText,
    );
  }

  static async #processStreamingResponse(
    body: ReadableStream<Uint8Array>,
    firstByte: DeadlineHandle,
    onChunk?: (partialText: string, annotations: Annotation[]) => void,
    signal?: AbortSignal,
    turnId = 'unknown',
    startedAt = Date.now(),
    onActivity?: (activities: StreamActivity[]) => void,
    onDetails?: (details: ChatResponseDetails) => void,
    temporary = false,
  ): Promise<StreamingResponse> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let partialText = '';
    const annotations: Annotation[] = [];
    const seenAnnotations = new Set<string>();
    let responseId: string | undefined;
    let terminalReceived = false;
    let firstByteReceived = false;
    let bytesReceived = 0;
    const eventTypes = new Set<string>();
    let details: ChatResponseDetails = {};
    let context: StreamingResponse['context'];

    const diagnostics = (): StreamDiagnostics => ({
      turnId,
      bytesReceived,
      eventTypes: [...eventTypes],
      elapsedMs: Date.now() - startedAt,
    });

    // Keep insertion order across provider rounds. Publish immutable snapshots
    // so a later step cannot change a row that React already rendered.
    const activities = new Map<string, StreamActivity>();
    const setActivity = (activity: StreamActivity) => {
      activities.set(activity.id, activity);
      onActivity?.([...activities.values()]);
    };
    const upsertActivity = (id: string, label: string, state: StreamActivity['state']) => {
      const previous = activities.get(id);
      if (previous?.label !== label || previous.state !== state) {
        setActivity({ ...previous, id, label, state });
      }
    };
    const appendActivityDetail = (id: string, text: string) => {
      if (!text) return;
      const previous = activities.get(id);
      setActivity({
        id, label: ACTIVITY_LABELS.reasoning, state: 'active', ...previous,
        detail: (previous?.detail ?? '') + text,
      });
    };
    const completeActivity = (id: string) => {
      const previous = activities.get(id);
      if (previous?.state === 'active') setActivity({ ...previous, state: 'done' });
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
      if (!temporary && json === '[DONE]') {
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
          if (!temporary && localStorage.getItem('debug_sse') === 'true') {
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
        case 'chat.context':
          context = normalizeTurnContext(parsedData.context) ?? context;
          break;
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
        case 'response.refusal.delta':
        case 'response.output_text.delta':
          partialText += parsedData.delta || '';
          notifyChunk();
          break;

        case 'response.output_text.done':
          if (!partialText && typeof parsedData.text === 'string') partialText = parsedData.text;
          notifyChunk();
          break;

        case 'response.refusal.done':
          if (!partialText && typeof parsedData.refusal === 'string') {
            partialText = parsedData.refusal;
          }
          notifyChunk();
          break;

        case 'response.output_text.annotation.added':
        case 'response.content_part.done': {
          const items = eventType === 'response.content_part.done' ? parsedData.part?.annotations : [parsedData.annotation];
          if (!Array.isArray(items)) break;
          const before = annotations.length;
          for (const item of items) {
            const annotation = normalizeAnnotation(item, true);
            if (!annotation) continue;
            const key = annotationKey(annotation);
            if (seenAnnotations.has(key)) continue;
            seenAnnotations.add(key);
            annotations.push(annotation);
          }
          if (annotations.length !== before) notifyChunk();
          break;
        }

        // An upstream Responses API completion is not the application terminal
        // event. The PHP proxy may continue a tool chain after this event.
        case 'response.completed':
          break;

        case 'chat.stream.completed':
          for (const id of activities.keys()) completeActivity(id);
          terminalReceived = true;
          break;

        // Progress events: a new output item is the assistant starting a step.
        case 'response.output_item.added': {
          const item = parsedData.item;
          const label = activityLabel(item?.name) ?? activityLabel(item?.type);
          if (label) {
            const id = item?.id
              ?? `item_${typeof parsedData.output_index === 'number' ? parsedData.output_index : activities.size}`;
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
        ...(context ? { context } : {}),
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

      throw new IncompleteStreamError(
        error instanceof Error ? error.message : 'Streaming response failed',
        partialText,
        annotations,
        responseId,
        partialText ? 'stream_truncated' : 'stream_no_terminal',
        diagnostics()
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
  static async #assertConversationCleared(
    action: 'clearConversation' | 'deleteConversation',
    conversationId: string
  ): Promise<{ success: boolean }> {
    const result = await post<{ success?: boolean }>(ENV.ENDPOINTS.CHAT, {
      action,
      ...(action === 'deleteConversation' ? { delete_intent: 'user_confirmed_v1', _xfToken: ChatAPI.#resolveCsrfToken() || undefined } : {}),
      client_conversation_id: conversationId,
      expected_identity_id: ChatAPI.#expectedIdentityId,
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
    return ChatAPI.#assertConversationCleared('clearConversation', conversationId);
  }

  static async deleteConversation(conversationId: string): Promise<{ success: boolean }> {
    return ChatAPI.#assertConversationCleared('deleteConversation', conversationId);
  }

  static async listSavedConversations(
    options: CursorPageOptions & { includeArchived?: boolean } = {},
  ): Promise<SavedConversationListResponse> {
    return ChatAPI.#postProtected({
      action: 'listSavedConversations',
      limit: options.limit,
      cursor: options.cursor || undefined,
      include_archived: options.includeArchived,
    }, options.signal);
  }

  static async getSavedConversation(
    conversationId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedConversationResponse> {
    return ChatAPI.#postProtected({
      action: 'getSavedConversation',
      client_conversation_id: conversationId,
    }, options.signal);
  }

  static async clearSavedConversation(
    request: {
      id: string; title: string; expectedRevision: number; operationId: string; resumeOnly?: boolean;
      initialPinned?: boolean; initialArchived?: boolean;
    },
    signal: AbortSignal,
  ): Promise<SavedConversationResponse> {
    const result = await ChatAPI.#postProtected<SavedConversationResponse>({
      action: 'clearSavedConversation', client_conversation_id: request.id,
      title: request.title, expected_revision: request.expectedRevision,
      operation_id: request.operationId, resume_only: !!request.resumeOnly, clear_intent: 'user_confirmed_v1',
      ...(request.expectedRevision === 0 && !request.resumeOnly ? {
        initial_pinned: !!request.initialPinned, initial_archived: !!request.initialArchived,
      } : {}),
    }, signal);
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
    return ChatAPI.#postProtected({
      action: 'upsertSavedConversation',
      conversation,
      expected_revision: expectedRevision,
    }, options.signal);
  }

  static async deleteSavedConversation(
    conversationId: string,
    expectedRevision: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ success: true }> {
    return ChatAPI.#postProtected({
      action: 'deleteSavedConversation',
      delete_intent: 'user_confirmed_v1',
      client_conversation_id: conversationId,
      expected_revision: expectedRevision,
    }, options.signal);
  }

  static async setSavedConversationState(
    conversationId: string,
    expectedMetadataRevision: number,
    changes: { pinned?: boolean | null; archived?: boolean | null },
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedConversationStateResponse> {
    return ChatAPI.#postProtected({
      action: 'setSavedConversationState',
      client_conversation_id: conversationId,
      expected_metadata_revision: expectedMetadataRevision,
      pinned: changes.pinned,
      archived: changes.archived,
    }, options.signal);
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
    const csrfToken = ChatAPI.#resolveCsrfToken();
    return post(ENV.ENDPOINTS.CHAT, {
      action: 'submitChatFeedback',
      response_id: feedback.responseId,
      turn_id: feedback.turnId,
      client_conversation_id: feedback.conversationId || undefined,
      rating: feedback.rating,
      reason: feedback.reason?.trim() || undefined,
      expected_identity_id: ChatAPI.#expectedIdentityId || undefined,
      _xfToken: csrfToken || undefined,
    }, options.signal);
  }

  static async listChatItems(signal?: AbortSignal) {
    return ChatAPI.#postProtected<{ items: WorkspaceSummary[] }>({ action: 'listChatItems' }, signal);
  }

  static async getChatItem(id: string, signal?: AbortSignal) {
    return ChatAPI.#postProtected<{ item: WorkspaceItem }>({ action: 'getChatItem', id }, signal);
  }

  static async saveChatItem(entry: WorkspaceEdit, generation: string, signal?: AbortSignal) {
    const { id, revision, kind, title, body } = entry;
    return ChatAPI.#postProtected<{ item: WorkspaceItem }>({
      action: 'saveChatItem', id, kind, title, body, expected_revision: revision ?? 0, generation,
      chats: entry.kind === 'project' ? entry.chats : undefined,
    }, signal);
  }

  static async deleteChatItem(item: WorkspaceSummary, generation: string, signal?: AbortSignal) {
    return ChatAPI.#postProtected<{ success: true }>({
      action: 'deleteChatItem', id: item.id, expected_revision: item.revision, generation, intent: 'delete_item_v1',
    }, signal);
  }

  static async listProjectChats(project_id?: string, query?: string, signal?: AbortSignal) {
    return ChatAPI.#postProtected<{ chats: ProjectChat[] }>({ action: 'listProjectChats', project_id, query }, signal);
  }

  static async validateChatStaging(chat: string, ids: string[], generation: string, signal?: AbortSignal) {
    return ChatAPI.#postProtected<{ attachments: import('./apiContracts').ChatAttachment[]; unavailable: number }>({
      action: 'validateChatStaging', client_conversation_id: chat, attachment_ids: ids, generation, inventory: true,
    }, signal);
  }

  static async extractChatPdf(file: File, signal: AbortSignal): Promise<{ pages: string[] }> {
    const body = ChatAPI.#fileRequest('extractChatPdf', file);
    return post(ENV.ENDPOINTS.CHAT, body, signal);
  }

  static #fileRequest(action: string, file: File) {
    const body = new FormData();
    body.set('action', action);
    body.set('file', file, file.name);
    body.set('expected_identity_id', ChatAPI.#expectedIdentityId);
    body.set('_xfToken', ChatAPI.#requireCsrfToken());
    return body;
  }

  static async uploadChatAttachment(
    file: File,
    options: { conversationId?: string; signal?: AbortSignal; generation?: string } = {},
  ): Promise<ChatAttachmentResponse> {
    const body = ChatAPI.#fileRequest(options.generation ? 'stageChatAttachment' : 'uploadChatAttachment', file);
    if (options.generation) {
      body.set('stage_version', '1');
      body.set('generation', options.generation);
    }
    if (options.conversationId) body.set('client_conversation_id', options.conversationId);

    return post(ENV.ENDPOINTS.CHAT, body, options.signal);
  }

  static async deleteChatAttachment(
    attachmentId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ChatAttachmentDeleteResponse> {
    return ChatAPI.#postProtected({
      action: 'deleteChatAttachment',
      attachment_id: attachmentId,
    }, options.signal);
  }

  static async listConversationShares(
    options: ConversationShareListOptions = {},
  ): Promise<ConversationShareListResponse> {
    return ChatAPI.#postProtected({
      action: 'listConversationShares',
      limit: options.limit,
      cursor: options.cursor || undefined,
      client_conversation_id: options.conversationId,
    }, options.signal);
  }

  static async createConversationShare(
    conversationId: string,
    expectedRevision: number,
    options: { expiresIn?: number; signal?: AbortSignal } = {},
  ): Promise<ConversationShareCreateResponse> {
    return ChatAPI.#postProtected({
      action: 'createConversationShare',
      client_conversation_id: conversationId,
      expected_revision: expectedRevision,
      expires_in: options.expiresIn,
    }, options.signal);
  }

  static async getConversationShare(
    token: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ConversationShareResponse> {
    return post(ENV.ENDPOINTS.CHAT, { action: 'getConversationShare', token }, options.signal);
  }

  static async revokeConversationShare(
    shareId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ success: true }> {
    return ChatAPI.#postProtected({
      action: 'revokeConversationShare',
      share_id: shareId,
    }, options.signal);
  }

  static async exportSavedChatData(
    options: { signal?: AbortSignal } = {},
  ): Promise<SavedChatDataExportResponse> {
    return ChatAPI.#postProtected({
      action: 'exportSavedChatData',
    }, options.signal);
  }

  static async deleteAllSavedChatData(
    options: { signal?: AbortSignal } = {},
  ): Promise<DeleteAllSavedChatDataResponse> {
    return ChatAPI.#postProtected({
      action: 'deleteAllSavedChatData',
    }, options.signal);
  }

  /** The only telemetry transport; callers cannot add content-bearing fields. */
  static async submitClientTelemetry(payload: ClientTelemetryPayload): Promise<void> {
    await post<{ success: boolean }>(ENV.ENDPOINTS.CHAT, { action: 'clientTelemetry', ...payload }, undefined, true);
  }

  static async requestTTS(
    text: string,
    options: TTSRequestOptions = {}
  ): Promise<Blob> {
    return post(ENV.ENDPOINTS.TTS, {
      text, expected_identity_id: ChatAPI.#expectedIdentityId,
      voice: options.voice || undefined,
    }, options.signal);
  }
}
