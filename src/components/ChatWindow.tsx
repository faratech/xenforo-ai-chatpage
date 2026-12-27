import React, { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Tooltip } from './Tooltip';
import {
  BannerAlert,
  Spinner,
  useMediaQuery,
} from './StartupPrimitives';
import { Icon } from './icons';
import { useColorMode } from './ColorModeContext';
import { SOURCE_PANEL_ID, SourcePanelContext } from './sourcePanel';

import type {
  Annotation,
  AnswerContext,
  ChatWindowProps,
  Conversation,
  ConversationMap,
  Message,
  MessageAttachment,
  StreamActivity,
  StreamingResponse,
  UsageData,
} from '../types';
import { prepareHistory } from '../services/historyContext';
import { useChatDialogs, useChatPanels, useMessageModule, type ChatPanels, type MessageModule, type MessageView } from '../services/chatPanels';
import { registerAfterStartupImports } from '../services/pwa';
import { PendingMessage } from './PendingMessage';
import { TurnInProgress } from './turnState';
import { InputArea } from './InputArea';
import { UsagePanel, type UsageResult } from './UsagePanel';
import { isTranscriptMessage, latestAnswer } from '../services/localMessages';
import { accountMessages, historyLimit, isSaveIssue, sameTranscript, saveMatches, saveWarning, storableText, transcriptTitle } from '../services/historyLimits';
import type { ConversationExportOutcome } from './ExportConversationDialog';
import { generateConversationId, generateTurnId } from '../utils/ids';
import {
  APIError,
  CaptchaRequiredError,
  ChatAPI,
  IncompleteStreamError,
  StreamCancelledError,
  StreamProtocolError,
  type FeedbackRating,
  type ChatAttachment,
  type SavedConversation,
  type SavedConversationSummary,
} from '../services/api';
import { chatErrorText } from '../services/chatErrorPresentation';
import {
  enforceConversationCap,
  isLocallyTrimmed,
  loadStore,
  maxConversations,
  mergeStores,
  parseStore,
  saveCurrentConversationId,
  saveStore,
  storageKeys,
} from '../services/storage';
import { useSecurityCheck } from '../services/turnstile';
import { ENV } from '../config/env';
import { GUEST_WELCOME, MEMBER_WELCOME } from '../config/brand';
import { setColorMode } from '../utils/colorMode';
import {
  reportChatLifecycle,
  reportClientEvent,
  reportConversationExport,
} from '../services/telemetry';
import { loadLazyModule, loadOptionalModule, mayReloadChat, reloadDeferred } from '../services/lazyImport';
import type { AttachmentTrayProps } from './AttachmentTray';
import { announceCompletedConversation } from '../services/completionNotifications';
import { writeClipboardText } from './managementDialogHelpers';
import { DEFAULT_CHAT_CAPABILITIES, normalizeCapabilities, normalizeResponseDetails, type ChatCapabilities, type ChatResponseDetails } from '../services/supportContracts';
import { coverage, validSearch, type ThreadPreview, type TurnOptions } from '../services/supportContracts';
import type { Selection } from '../services/workspace';
import { clearAccountStages, readStage, stageKey, useStagedFiles, writeStage } from '../services/stagedFiles';

function lazyComponent<P extends object>(load: () => Promise<React.ComponentType<P>>, loadModule = loadLazyModule) {
  return React.lazy(() => loadModule(async () => ({ default: await load() })));
}
function lazyDialog<P extends object>(load: () => Promise<React.ComponentType<P>>) {
  return lazyComponent(load, loadOptionalModule);
}

// Management surfaces are not part of the core chat path. Load each only
// after its menu action so new product capabilities do not tax every session's
// initial ChatWindow chunk.
const ShareLinksDialog = lazyDialog(async () => (await import('./ShareLinksDialog')).ShareLinksDialog);
const AccountDataDialog = lazyDialog(async () => (await import('./AccountDataDialog')).AccountDataDialog);
const PreferencesDialog = lazyDialog(async () => (await import('./PreferencesDialog')).PreferencesDialog);
const WorkspaceDialog = lazyDialog(async () => (await import('./WorkspaceDialog')).WorkspaceDialog);
const CompareReplies = lazyDialog(async () => (await import('./CompareReplies')).CompareReplies);
const ExportConversationDialog = lazyDialog(async () => (await import('./ExportConversationDialog')).ExportConversationDialog);
const ExportConversationCollectionDialog = lazyDialog(async () => (await import('./ExportConversationCollectionDialog')).ExportConversationCollectionDialog);
// A failed optional import must leave the composer, drafts and active stream
// mounted. Reuse the save-before-reload veto for explicit file recovery.
function UnavailableAttachments({ disabled }: AttachmentTrayProps) {
  return (
    <Tooltip title="File attachments are unavailable. Reload chat to try again.">
      <button type="button" className="wf-icon-btn" disabled={disabled}
        aria-label="Reload chat to restore file attachments"
        onClick={() => { if (mayReloadChat()) window.location.reload(); }}>
        <Icon name="refresh" size={18} />
      </button>
    </Tooltip>
  );
}
const AttachmentTray = lazyComponent<AttachmentTrayProps>(async () => {
  try {
    return (await import('./AttachmentTray')).ComposerAttachmentTray;
  } catch {
    reportClientEvent('app_error', { errorCode: 'attachment_module' });
    return UnavailableAttachments;
  }
});
// Content blockers can refuse this file. That must not cost the guest the chat.
const AdSlot = lazyComponent<{ isGuest: boolean }>(async () => {
  try { return (await import('./AdSlot')).AdSlot; } catch { return () => null; }
});
const SharedChatView = lazyComponent(async () => (await import('./SharedChatView')).SharedChatView);

type SpeechModule = typeof import('../services/speech');
let speechModuleCache: SpeechModule | null = null;
/** Once per page load. An account change mounts a second chat much later. */
let surfaceReadyReported = false;
const loadSpeechModule = async (): Promise<SpeechModule> => {
  if (speechModuleCache) return speechModuleCache;
  speechModuleCache = await loadLazyModule(() => import('../services/speech'));
  return speechModuleCache;
};
/** Counts starts and stops, so that a stop also ends a reading that still waits for the speech code. */
let reading = 0;
const stopAudioIfLoaded = (): void => {
  reading += 1;
  speechModuleCache?.AudioService.stop();
};
const syncAudioMutedIfLoaded = (muted: boolean): void => { speechModuleCache?.AudioService.setMuted(muted); };
let voiceElement: HTMLAudioElement | undefined;
/** Call during a tap or key press. Safari only lets an element play later if it was loaded in one. */
const unlockVoice = (): void => {
  if (voiceElement) return;
  voiceElement = new Audio();
  voiceElement.load();
};
/** Guests need a recent security check for these too, but only a question can bring it up. */
const actionError = (error: unknown, fallback: string): string =>
  error instanceof APIError && error.code === 'captcha_required'
    ? 'Send a message to complete the security check, then try again.' : fallback;

const MAX_MESSAGE_BYTES = 4096;
const PENDING_DELETION_RETRY_MS = 60_000;
/** How long a network failure waits to be reported, in case the page is closing. */
const UNLOAD_SETTLE_MS = 2_000;
/** One retry for transient failures that consumed no output. */
const RETRY_BACKOFF_MS = 400;
const RETRY_JITTER_MS = 400;
/** How long one turn may keep waiting for a busy chat or a restarting service. */
const RETRY_WINDOW_MS = 30_000;
/** Fallback for the `scrollend` event, and the floor for how long a guard lasts. */
const SMOOTH_SCROLL_SETTLE_MS = 700;
/** How close to the end of the transcript still counts as "following the tail". */
const TAIL_FOLLOW_SLACK_PX = 80;
/** How long a restored position is kept while rows are measured; see holdPosition. */
const POSITION_SETTLE_MS = 2_200;
/**
 * How long a turn has to run before the wait starts showing its own clock. Short
 * turns stay clean; a long one has to look measured rather than hung.
 */
const ELAPSED_HINT_AFTER_MS = 8_000;
/** Trailing debounce for draft-only persistence; see flushPersistTimer. */
const PERSIST_DEBOUNCE_MS = 300;
/** How often the elapsed hint re-renders while a turn is in flight. */
const ELAPSED_TICK_MS = 1_000;
const CLOUD_SYNC_DEBOUNCE_MS = 1_200;
const MAX_CLOUD_CONVERSATIONS = 50;
const CLOUD_FETCH_CONCURRENCY = 5;
/**
 * Rows painted synchronously when opening a long conversation. Mounting all of
 * them can take seconds on a slow device, so it opens with the rows around the
 * message asked for or read last, or else with the latest ones.
 */
const OPENING_MESSAGES = 12;
const STARTER_ACTIONS = [
  {
    id: 'troubleshoot',
    title: 'Troubleshoot a problem',
    hint: 'Include your Windows version, what changed and what you’ve tried.',
  },
  {
    id: 'analyze_file',
    title: 'Diagnose an error',
    hint: 'Include the exact error and where it appeared. Leave out personal details.',
  },
  {
    id: 'find_guidance',
    title: 'Find guidance',
    hint: 'Name the feature and the Windows version you need guidance for.',
  },
] as const;

/**
 * Read-aloud preference, scoped per account like every other stored key. It
 * used to be a bare `chat_mute`, so on a shared browser one account's setting
 * carried over to the next.
 */
const muteStorageKey = (userId: string): string => `chat_mute:v1:${encodeURIComponent(userId)}`;
const railStorageKey = (userId: string): string => `chat_rail_collapsed:v1:${encodeURIComponent(userId)}`;
const cloudBootstrapStorageKey = (userId: string): string => `chat_cloud_bootstrap:v1:${encodeURIComponent(userId)}`;
const scrollStorageKey = (userId: string): string => `chat_scroll_positions:v1:${encodeURIComponent(userId)}`;
const utf8Encoder = new TextEncoder();
const byteLength = (value: string): number => utf8Encoder.encode(value).length;

const safeConversationQuery = (): string | null => {
  const value = new URL(window.location.href).searchParams.get('conversation');
  return value && /^conv_[A-Za-z0-9_-]{1,123}$/.test(value) ? value : null;
};

const safeMessageQuery = (): string | null => {
  const value = new URL(window.location.href).searchParams.get('message');
  return value && /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : null;
};

/** #ask=… holds what a visitor had typed into the forum's search box before choosing Ask WindowsForum. */
const askTextFromUrl = (): string =>
  (new URLSearchParams(window.location.hash.replace(/^#/, '')).get('ask') ?? '').trim().slice(0, 500);

const safeShareToken = (): string | null => {
  const url = new URL(window.location.href);
  const stateToken = history.state && typeof history.state === 'object'
    ? (history.state as { wfShareToken?: unknown }).wfShareToken
    : null;
  const hashToken = new URLSearchParams(url.hash.replace(/^#/, '')).get('share');
  // An explicit navigation always wins over the token retained on the current
  // history entry; otherwise A -> #share=B could continue rendering A.
  const value = hashToken ?? url.searchParams.get('share') ?? (typeof stateToken === 'string' ? stateToken : null);
  return value && /^[A-Za-z0-9_-]{20,128}$/.test(value) ? value : null;
};

const retainShareTokenInHistory = (token: string): void => {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  if (!url.searchParams.has('share') && !hashParams.has('share')) return;
  url.searchParams.delete('share');
  hashParams.delete('share');
  url.hash = hashParams.toString();
  const state = history.state && typeof history.state === 'object' ? history.state : {};
  history.replaceState({ ...state, wfShareToken: token }, '', url);
};

const writeConversationUrl = (conversationId: string | null, mode: 'push' | 'replace'): void => {
  const url = new URL(window.location.href);
  url.searchParams.delete('share');
  url.searchParams.delete('message');
  url.hash = '';
  if (conversationId) url.searchParams.set('conversation', conversationId);
  else url.searchParams.delete('conversation');
  const previousState = history.state && typeof history.state === 'object' ? history.state as Record<string, unknown> : {};
  const { wfShareToken: _shareToken, ...rest } = previousState;
  const state = { ...rest, conversationId };
  if (mode === 'push') history.pushState(state, '', url);
  else history.replaceState(state, '', url);
};

/**
 * Where a chat was being read: the first message on screen and its distance
 * from the top of the pane. Unmeasured rows only have an estimated height, so
 * a pixel position points at a different message after a reload; older entries
 * are pixels and are dropped. A chat left at its end has no entry.
 */
type ReadingPlace = readonly [messageId: string, offset: number];

const MESSAGE_ROW_ID = 'wf-message-';

const readingPlace = (pane: HTMLElement): ReadingPlace | undefined => {
  const edge = pane.getBoundingClientRect().top;
  const rows = pane.getElementsByTagName('article');
  // Rows are in document order. This runs on every scroll event.
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom <= edge + 1) low = middle + 1;
    else high = middle;
  }
  const row = rows[low];
  return row?.id.startsWith(MESSAGE_ROW_ID)
    ? [row.id.slice(MESSAGE_ROW_ID.length), Math.round(row.getBoundingClientRect().top - edge)]
    : undefined;
};

const parseReadingPlace = (value: unknown): ReadingPlace | null => {
  const [messageId, offset] = Array.isArray(value) ? value as unknown[] : [];
  return typeof messageId === 'string' && typeof offset === 'number' && Number.isFinite(offset) ? [messageId, offset] : null;
};

const parseScrollPositions = (value: string | null): Record<string, ReadingPlace> => {
  try {
    const parsed: unknown = JSON.parse(value ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([id, value]) => {
      const place = parseReadingPlace(value);
      return place && /^conv_[A-Za-z0-9_-]{1,123}$/.test(id) ? [[id, place]] : [];
    }).slice(-MAX_CLOUD_CONVERSATIONS));
  } catch {
    return {};
  }
};

const loadScrollPositions = (userId: string): Record<string, ReadingPlace> => {
  try {
    return parseScrollPositions(localStorage.getItem(scrollStorageKey(userId)));
  } catch {
    return {};
  }
};

const cloudSyncable = (conversation: Conversation): boolean => (
  conversation.messages.some(message => message.role === 'user')
);

const missingSavedChat = (error: unknown): error is APIError =>
  error instanceof APIError && (error.code === 'not_found' || error.code === 'conversation_deleted');

// A revision can survive a partial local recovery or an optimistic pin.
// Check the inventory as well as the independent content and metadata clocks.
// Reuse leaves needsServerResync intact, including interrupted turns and forks.
const matchesSavedSummary = (local: Conversation | undefined, saved: SavedConversationSummary): boolean =>
  !!local
  && !local.clearPending && !saved.clear_pending
  && (local.clearRevision ?? 0) === (saved.clear_revision ?? 0)
  && local.cloudRevision === saved.revision
  && local.cloudUpdatedAt === saved.updated_at
  && local.cloudSyncedLocalUpdatedAt === local.updatedAt
  && (local.messages.length === saved.message_count
    || (saved.message_count === 0 && !!saved.clear_revision && local.messages.length === 1 && local.messages[0].id.endsWith('_welcome')))
  && local.title === saved.title
  && (local.metadataRevision ?? 0) === (saved.metadata_revision ?? 0)
  && (local.pinnedAt ?? null) === saved.pinned_at
  && (local.archivedAt ?? null) === saved.archived_at
  && local.lineage?.family_id === saved.lineage?.family_id
  && local.lineage?.parent_conversation_id === saved.lineage?.parent_conversation_id
  && local.lineage?.fork_message_id === saved.lineage?.fork_message_id;

const localLibraryState = (local: Conversation) => ({
  metadataRevision: local.metadataRevision,
  metadataUpdatedAt: local.metadataUpdatedAt,
  pinnedAt: local.pinnedAt,
  archivedAt: local.archivedAt,
});

// The device that got the last answer left the server's conversation in step with
// this transcript, so the chat goes on there with all its messages and files.
const lacksLastAnswer = (last?: Message) => !!last && (last.role !== 'ai' || (last.status ?? 'complete') !== 'complete');

const savedConversationToLocal = (
  saved: SavedConversation,
  local?: Conversation,
  preserveLocalMetadata = false,
): Conversation => ({
  id: saved.id,
  title: saved.title,
  messages: !saved.messages.length && saved.clear_revision ? [createWelcomeMessage(MEMBER_WELCOME)] : saved.messages.filter(isTranscriptMessage),
  createdAt: saved.created_at,
  updatedAt: saved.updated_at,
  ...(local?.draft !== undefined ? { draft: local.draft } : {}),
  ...(local?.draftUpdatedAt !== undefined ? { draftUpdatedAt: local.draftUpdatedAt } : {}),
  ...(local?.localOutcome && (local.clearRevision ?? 0) === (saved.clear_revision ?? 0)
    && local.localOutcome.messageId === latestAnswer(saved.messages)?.id
    && latestAnswer(local.messages)?.rawContent === latestAnswer(saved.messages)?.rawContent
    ? { localOutcome: local.localOutcome } : {}),
  cloudRevision: saved.revision,
  clearRevision: saved.clear_revision || undefined,
  clearPending: !!saved.clear_pending,
  cloudUpdatedAt: saved.updated_at,
  cloudTitle: saved.title,
  cloudSyncedLocalUpdatedAt: saved.updated_at,
  ...(preserveLocalMetadata && local ? localLibraryState(local) : savedMetadata(saved)),
  needsServerResync: lacksLastAnswer(saved.messages.slice(-1)[0]),
  ...(saved.lineage ? { lineage: saved.lineage } : local?.lineage ? { lineage: local.lineage } : {}),
});

const savedMetadata = (saved: SavedConversationSummary): Pick<Conversation,
  'metadataRevision' | 'metadataUpdatedAt' | 'pinnedAt' | 'archivedAt'
> => ({
  metadataRevision: saved.metadata_revision ?? 0,
  metadataUpdatedAt: Date.now(),
  pinnedAt: saved.pinned_at ?? undefined,
  archivedAt: saved.archived_at ?? undefined,
});

/**
 * This device and another one both added to a chat. Keep every message: the
 * account's transcript first, then independent turns identified by message ID.
 */
const combineTranscripts = (local: Conversation, saved: SavedConversation): Message[] | undefined => {
  const mine = new Map(local.messages.map(message => [message.id, message]));
  const theirs = new Set(saved.messages.map(message => message.id));
  if (!saved.messages.some(message => mine.has(message.id))) return undefined;
  // A failed message is dropped only when this device has sent its text again. Its
  // time says nothing: a phone that was offline may add an older one later.
  const kept = saved.messages.filter(message => isTranscriptMessage(message) && (mine.has(message.id)
    || message.status !== 'failed' || !local.messages.some(other => other.status !== 'failed'
      && other.rawContent === message.rawContent && other.timestamp > message.timestamp)));
  return kept.map(message => mine.get(message.id) ?? message).concat(
    // One that failed here and was resent from another device is in the account under a new id.
    local.messages.filter(message => !theirs.has(message.id) && isTranscriptMessage(message)
      && (message.status !== 'failed'
        || !kept.some(other => !mine.has(other.id) && other.rawContent === message.rawContent && other.timestamp > message.timestamp))),
  );
};

const HISTORY_RETRY = 'Retry cloud sync. Changes stay on this device.';

const mergeSavedRecord = (
  saved: SavedConversation,
  local: Conversation | undefined,
  pendingMetadata: boolean,
  readAt?: number,
): Conversation => {
  if (local && (local.cloudRevision ?? 0) > saved.revision) return local;
  const preserve = pendingMetadata || (local?.metadataRevision ?? 0) > saved.metadata_revision;
  if (local && (local.clearRevision ?? 0) > (saved.clear_revision ?? 0)) return local;
  // Changes made here that the account does not have yet. Compare revisions,
  // not times: updatedAt is this device's clock and updated_at the server's.
  if (local && (local.cloudSyncedLocalUpdatedAt !== local.updatedAt || saveWarning(local))
    && (local.clearRevision ?? 0) === (saved.clear_revision ?? 0)
    && !local.clearPending && !saved.clear_pending) {
    const cloud = {
      cloudRevision: saved.revision,
      cloudUpdatedAt: saved.updated_at,
      cloudTitle: saved.title,
      ...(!preserve ? savedMetadata(saved) : {}),
    };
    if (local.cloudRevision === saved.revision) return { ...local, ...cloud };
    const newer = local.updatedAt > saved.updated_at;
    const messages = combineTranscripts(local, saved);
    if (messages) {
      const renamedHere = local.cloudTitle === undefined ? newer : local.title !== local.cloudTitle;
      const title = renamedHere ? local.title : saved.title;
      const known = new Set(saved.messages.map(message => message.id));
      if (title !== saved.title || messages.some(message => isTranscriptMessage(message) && !known.has(message.id))) {
        return {
          ...local,
          ...cloud,
          title,
          messages,
          updatedAt: Math.max(local.updatedAt, saved.updated_at) + 1,
          needsServerResync: true,
        };
      }
    } else if (saved.messages.length && cloudSyncable(local)) {
      return { ...local, saveIssue: { code: 'save_mismatch', updatedAt: local.updatedAt } };
    } else if (newer) return { ...local, ...cloud };
  }
  // The copy on disk is merged by updatedAt, so the account's copy must be newer.
  const updatedAt = local ? Math.max(saved.updated_at, local.updatedAt + 1) : saved.updated_at;
  const merged = { ...savedConversationToLocal(saved, local, preserve), updatedAt, cloudSyncedLocalUpdatedAt: updatedAt };
  return readAt === undefined ? merged : { ...merged, cloudReadAt: readAt };
};

// Keep the result indices aligned with the input. A slow request consumes
// only its own slot, so other requests can advance without a batch barrier.
const settleLimited = async <T,>(
  tasks: Array<() => Promise<T>>,
  signal?: AbortSignal,
): Promise<PromiseSettledResult<T>[]> => {
  const results: PromiseSettledResult<T>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < tasks.length && !signal?.aborted) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await tasks[index]() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CLOUD_FETCH_CONCURRENCY, tasks.length) }, worker));
  return results;
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Safe to send again: the error is transient and no part of an answer was
 * delivered, so retrying cannot duplicate output or splice two answers
 * together. A cancelled turn is the user's decision and is never retried.
 */
const isSafelyRetryable = (error: unknown): boolean => {
  if (error instanceof StreamCancelledError || error instanceof CaptchaRequiredError) return false;
  if (error instanceof APIError) return error.retryable && !error.partialText;
  if (error instanceof IncompleteStreamError || error instanceof StreamProtocolError) {
    // A truncated stream already showed the user text; replaying it would
    // duplicate content. Only a turn that produced nothing may be retried.
    return !error.partialText;
  }
  return false;
};

/**
 * Rate limits and lease contention must use the server's retry window. Without
 * one, leave the turn failed for an explicit user retry rather than hammering
 * it again after the generic 400–800 ms transport backoff.
 */
const automaticRetryDelayMs = (error: unknown): number | null => {
  if (!isSafelyRetryable(error)) return null;
  if (error instanceof APIError && (error.status === 429 || error.code === 'conversation_busy'
    || error.code === 'upstream_unavailable')) {
    return error.retryAfterMs ?? null;
  }
  return RETRY_BACKOFF_MS + Math.random() * RETRY_JITTER_MS;
};

const messageId = (suffix = ''): string => {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `msg_${random}${suffix}`;
};

const createWelcomeMessage = (welcomeMessage: string): Message => ({
  id: messageId('_welcome'),
  role: 'ai',
  rawContent: welcomeMessage,
  timestamp: Date.now(),
  status: 'complete',
});

const createNewConversation = (id: string, welcomeMessage: string): Conversation => {
  const now = Date.now();
  return {
    id,
    title: 'New Chat',
    messages: [createWelcomeMessage(welcomeMessage)],
    createdAt: now,
    updatedAt: now,
    draft: '',
  };
};

// Reserve an ID for the next turn without creating a row in history. An explicit
// New chat, a draft, a staged attachment or a message starts a real conversation.
const emptyComposer = (id: string, welcome: string): Conversation => ({
  ...createNewConversation(id, welcome), composerOnly: true,
});

const withoutComposer = (chats: ConversationMap, id: string): ConversationMap => {
  if (!chats[id]?.composerOnly) return chats;
  const next = { ...chats };
  delete next[id];
  return next;
};

function newestActive(chats: ConversationMap, exclude?: (id: string) => boolean) {
  let newest: Conversation | undefined;
  for (const chat of Object.values(chats)) {
    if (chat.archivedAt || chat.composerOnly || exclude?.(chat.id)) continue;
    if (!newest || chat.updatedAt > newest.updatedAt) newest = chat;
  }
  return newest;
}

const assistantCompletionAnnouncement = (content: string): string => {
  const normalized = content.replace(/\s+/g, ' ').trim();
  const bounded = normalized.length > 600 ? `${normalized.slice(0, 599).trimEnd()}…` : normalized;
  return bounded ? `Assistant response: ${bounded}` : 'Assistant response complete.';
};

const telemetryErrorCode = (error: unknown): string => {
  if (error instanceof APIError) return error.code ?? (error.status ? `http_${error.status}` : 'api_error');
  if (error instanceof IncompleteStreamError) return error.code ?? 'incomplete_stream';
  if (error instanceof StreamProtocolError) return 'stream_protocol';
  if (error instanceof StreamCancelledError) return 'stream_cancelled';
  return error instanceof Error ? error.name : 'unknown_error';
};

function retryRequest(message: Message) {
  const request = message.details?.request;
  if (!request?.file_intent) return request;
  if (!message.attachments?.length) {
    const rest = { ...request };
    delete rest.file_intent;
    if (!rest.user_context) delete rest.generation;
    return Object.keys(rest).length ? rest : undefined;
  }
  return request.file_intent === 'staged' && message.turnId ? { ...request, file_intent: message.turnId } : request;
}

const noopEdit = (_id: string, _content: string) => false;
const noopRetry = (_id: string) => {};
const noopRegenerate = () => {};

const formatDuration = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))}s`;
const SYNC_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});
const formatSyncTime = (timestamp: number): string => SYNC_TIME_FORMATTER.format(timestamp);

/**
 * One step row. Shared by the pre-answer panel and the expanded trail so the two
 * cannot drift apart.
 */
const ActivityRow: React.FC<{ label: string; detail?: string; done: boolean }> = ({
  label,
  detail,
  done,
}) => (
  <div className="wf-activity-row">
    {done ? (
      <Icon name="check" size={16} className="wf-activity-check" />
    ) : (
      <Spinner size={14} aria-hidden />
    )}
    <div style={{ minWidth: 0 }}>
      <div className={done ? 'wf-activity-label is-done' : 'wf-activity-label'}>
        {label}
      </div>
      {detail && (
        <div className="wf-activity-detail">
          {detail}
        </div>
      )}
    </div>
  </div>
);

const ActivitySteps: React.FC<{ activities: StreamActivity[] }> = ({ activities }) => (
  <>
    {activities.map(activity => (
      <ActivityRow
        key={activity.id}
        label={activity.label}
        detail={activity.state === 'failed' ? 'Failed' : activity.state === 'cancelled' ? 'Cancelled' : activity.detail}
        done={activity.state !== 'active'}
      />
    ))}
  </>
);

// The finished answer mounts a new list. It stays as the reader left it.
const openTrails = new Set<string>();

/**
 * What the assistant did, once it has started answering. Collapsed by default:
 * the steps mattered while the user was waiting on them, and are context
 * afterwards. Before this existed the whole strip vanished on the first text
 * delta, taking the record of what was searched with it.
 */
const ActivityTrail: React.FC<{ id: string; activities: StreamActivity[]; durationMs?: number }> = ({
  id,
  activities,
  durationMs,
}) => {
  const [expanded, setExpanded] = useState(() => openTrails.has(id));
  if (!activities.length) return null;

  return (
    <div className="wf-activity-trail">
      <div className="wf-activity-trail-inner">
        <button
          type="button"
          className="wf-activity-toggle"
          onClick={() => {
            if (!openTrails.delete(id)) openTrails.add(id);
            setExpanded(!expanded);
          }}
          aria-expanded={expanded}
        >
          <Icon
            name="chevronDown"
            size={16}
            className={expanded ? 'wf-activity-chevron is-open' : 'wf-activity-chevron'}
          />
          {`${durationMs ? `Worked for ${formatDuration(durationMs)}` : 'Work details'} · ${activities.length} ${activities.length === 1 ? 'step' : 'steps'}`}
        </button>
        {expanded && (
          <div className="wf-activity-expanded">
            <ActivitySteps activities={activities} />
          </div>
        )}
      </div>
    </div>
  );
};

type ConversationUpdate = Partial<Conversation> | ((conversation: Conversation) => Partial<Conversation>);

type TurnKind = 'send' | 'edit' | 'regenerate' | 'retry';

interface AnswerQuote {
  chat: string;
  id: string;
  source: string;
  prefix: string;
}

interface TurnParams {
  request?: TurnOptions;
  /** Kept in memory only, for the captured CAPTCHA turn. */
  quotedDraft?: { quote: AnswerQuote; input: string };
  conversationId: string;
  /** A challenge resumes the original logical turn. */
  turnId?: string;
  content: string;
  kind: TurnKind;
  /** A challenged send can only consume the draft revision it submitted. */
  draftRevision?: number;
  /** Messages the new user message appends to. Defaults to the live list. */
  baseMessages?: Message[];
  /** Full original message list restored if a branch operation fails. */
  rollbackMessages?: Message[];
  rollbackTitle?: string;
  captchaToken?: string;
  /** Branch operations rewrite server history unconditionally. */
  forceReset?: boolean;
  /** Server-issued handles and display metadata bound to this user turn. */
  attachments?: MessageAttachment[];
}

interface ActiveTurn {
  comparing?: boolean;
  requestId: string;
  turnId: string;
  conversationId: string;
  controller: AbortController;
  userMessageId: string;
  partialText: string;
  annotations: Annotation[];
  /** What the assistant is doing before/while it answers, for the wait UI. */
  activities: StreamActivity[];
  details?: ChatResponseDetails;
  /** Drives the elapsed-time hint, and the duration shown on the finished trail. */
  startedAt: number;
  /** Wall-clock timestamp for the streaming row (stable across frames). */
  startedWallTime: number;
  /** Lifecycle telemetry records the first non-empty text chunk exactly once. */
  firstTokenReported: boolean;
  /** First frame with a committed, visible streaming row. */
  firstFrameMs?: number;
  /**
   * For branch operations (edit/regenerate/retry), the pre-turn messages
   * and title, so an abort before any output restores the original branch
   * instead of leaving it truncated.
   */
  rollbackMessages?: Message[];
  rollbackTitle?: string;
}

interface PendingCaptchaTurn {
  params: TurnParams;
  userMessageId: string;
}

type FrameClock = Pick<ActiveTurn, 'turnId' | 'startedAt' | 'firstFrameMs'>;

// The row keeps its id when the answer is stored, and with it the reader's
// place and the open list of steps.
const answerRowId = (turn: ActiveTurn): string => turn.requestId + '_stream';

/** What stays of an answer that did not reach its end. */
const unfinishedAnswer = (turn: ActiveTurn, status: 'stopped' | 'interrupted' = 'stopped'): Message => ({
  id: answerRowId(turn),
  role: 'ai',
  rawContent: `${turn.partialText.trimEnd()}\n\n_${status === 'stopped' ? 'Generation stopped' : 'Response interrupted'}._`,
  timestamp: Date.now(),
  status,
  annotations: turn.annotations,
  turnId: turn.turnId,
  activities: turn.activities,
  details: turn.details,
});

/** Takes back this turn alone: another tab may have gone on with the chat. */
const undoTurn = (chat: Conversation, { rollbackMessages = [], rollbackTitle, userMessageId }: ActiveTurn): Partial<Conversation> => ({
  needsServerResync: true,
  messages: [...rollbackMessages, ...chat.messages.filter(message => message.id !== userMessageId
    && !rollbackMessages.some(({ id }) => id === message.id))],
  title: rollbackTitle ?? chat.title,
});

// A fast reply can finish before the streaming row is committed. Both row
// types use the same one-shot check, without putting answer text in telemetry.
function measureCommittedAnswer(clock: FrameClock, id: string) {
  if (clock.firstFrameMs !== undefined || document.visibilityState !== 'visible') return;
  const frame = requestAnimationFrame(() => {
    if (document.visibilityState !== 'visible' || clock.firstFrameMs !== undefined) return;
    const element = document.getElementById('wf-message-' + id)?.querySelector('.message-content');
    if (!element?.textContent?.trim() || element.closest('[aria-hidden=true]')) return;
    const rect = element.getBoundingClientRect();
    if (!rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight || getComputedStyle(element).visibility !== 'visible') return;
    clock.firstFrameMs = performance.now() - clock.startedAt;
    reportChatLifecycle('chat_first_frame', { eventId: clock.turnId, durationMs: clock.firstFrameMs });
  });
  return () => cancelAnimationFrame(frame);
}

function useInitialChat(userId: string, welcomeMessage: string) {
  return useMemo(() => {
    const loaded = loadStore(userId);
    const askText = askTextFromUrl();
    const thread = new URLSearchParams(window.location.hash.slice(1)).get('thread');
    const requestedId = askText || thread ? null : safeConversationQuery();
    const id = requestedId && loaded.store.conversations[requestedId]
      ? requestedId
      : !thread && !askText && loaded.currentId && loaded.store.conversations[loaded.currentId]
        ? loaded.currentId
      : generateConversationId();
    const conversations = loaded.store.conversations[id]
      ? loaded.store.conversations
      : { ...loaded.store.conversations, [id]: emptyComposer(id, welcomeMessage) };
    return {
      conversations,
      currentId: id,
      createdFallback: !loaded.store.conversations[id],
      tombstones: loaded.store.tombstones,
      explicitDeletions: loaded.store.explicitDeletions ?? {},
      pendingServerDeletions: loaded.store.pendingServerDeletions,
      unavailable: loaded.unavailable,
      requestedId,
      scrollPositions: loadScrollPositions(userId),
      messageTarget: safeMessageQuery(),
      askText,
      thread,
    };
  }, [userId, welcomeMessage]);
}

interface StreamingTurnSnapshot {
  streamingState: { conversationId: string; message: Message } | null;
  activities: StreamActivity[];
  turnElapsedMs: number;
}

const INITIAL_STREAMING_SNAPSHOT: StreamingTurnSnapshot = {
  streamingState: null,
  activities: [],
  turnElapsedMs: 0,
};

interface ExternalStore<T> {
  getSnapshot: () => T;
  subscribe: (listener: () => void) => () => void;
  set: (value: T) => void;
}

function createExternalStore<T>(initialValue: T): ExternalStore<T> {
  let current = initialValue;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set: (value) => {
      if (Object.is(current, value)) return;
      current = value;
      for (const listener of listeners) listener();
    },
  };
}

interface StreamingTurnViewProps {
  store: ExternalStore<StreamingTurnSnapshot>;
  currentConversationId: string;
  isLoading: boolean;
  userAvatar: string;
  userName: string;
  MessageComponent: typeof PendingMessage | MessageView;
  activeTurnRef: React.RefObject<ActiveTurn | null>;
  autoFollow: boolean;
  messagesContainerRef: React.RefObject<HTMLDivElement | null>;
  skipNextAutoFollowRef: React.RefObject<boolean>;
  armProgrammaticScrollGuard: (pane: HTMLElement) => void;
  keepPlace: () => void;
}

/**
 * Isolated subscriber for per-frame streaming tokens, activity deltas, and the
 * 1-second elapsed timer so ChatSession (5k LOC + message list + dialogs) never
 * re-renders while an answer streams.
 */
const StreamingTurnView = memo<StreamingTurnViewProps>(({
  store,
  currentConversationId,
  isLoading,
  userAvatar,
  userName,
  MessageComponent,
  activeTurnRef,
  autoFollow,
  messagesContainerRef,
  skipNextAutoFollowRef,
  armProgrammaticScrollGuard,
  keepPlace,
}) => {
  const { streamingState, activities, turnElapsedMs } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  );
  const visibleStreamingMessage = streamingState?.conversationId === currentConversationId
    ? streamingState.message
    : null;
  const hasActiveStep = activities.some(activity => activity.state === 'active');
  const showElapsed = turnElapsedMs >= ELAPSED_HINT_AFTER_MS;

  // The steps fold into one line when the answer starts.
  const answering = !!visibleStreamingMessage;
  useLayoutEffect(keepPlace, [answering, keepPlace]);

  useLayoutEffect(() => {
    const turn = activeTurnRef.current;
    if (!turn?.firstTokenReported || turn.firstFrameMs !== undefined
      || streamingState?.conversationId !== currentConversationId
      || document.visibilityState !== 'visible') return;
    return measureCommittedAnswer(turn, streamingState.message.id);
  }, [activeTurnRef, currentConversationId, streamingState]);

  useEffect(() => {
    if (!autoFollow || !streamingState) return;
    if (skipNextAutoFollowRef.current) {
      skipNextAutoFollowRef.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const element = messagesContainerRef.current;
      if (!element) return;
      const before = element.scrollTop;
      element.scrollTop = element.scrollHeight;
      if (element.scrollTop !== before) armProgrammaticScrollGuard(element);
    });
    return () => cancelAnimationFrame(frame);
  }, [armProgrammaticScrollGuard, autoFollow, messagesContainerRef, skipNextAutoFollowRef, streamingState]);

  if (visibleStreamingMessage) {
    return (
      <div aria-live="off">
        <ActivityTrail id={visibleStreamingMessage.id} activities={activities} durationMs={turnElapsedMs} />
        <MessageComponent
          msg={visibleStreamingMessage}
          userAvatar={userAvatar}
          userName={userName}
          onEdit={noopEdit}
          onRegenerate={noopRegenerate}
          onRetry={noopRetry}
          isLastMessage
          isStreaming
          isBusy
        />
      </div>
    );
  }

  if (!isLoading) return null;

  return (
    <div
      role="status"
      aria-label="Waiting for assistant response"
      className="wf-waiting-panel"
    >
      <div className="wf-waiting-inner">
        <ActivitySteps activities={activities} />
        {/* Every step flips to a green check the moment it finishes, so
            between steps the panel would be a motionless list of ticks:
            after reasoning closes and before the message item opens, and
            while a tool runs between the two upstream calls. A turn in
            flight always has exactly one live row. */}
        {!hasActiveStep ? (
          <div className="wf-activity-row">
            <Spinner size={activities.length ? 14 : 16} aria-hidden />
            <span className="wf-activity-label is-done">
              {activities.length ? 'Preparing the answer…' : 'Thinking…'}
            </span>
            {showElapsed && (
              <span className="wf-waiting-elapsed">
                {`· ${formatDuration(turnElapsedMs)}`}
              </span>
            )}
          </div>
        ) : showElapsed && (
          <div className="wf-waiting-elapsed" style={{ paddingLeft: 28, paddingTop: 2 }}>
            {formatDuration(turnElapsedMs)}
          </div>
        )}
      </div>
    </div>
  );
});

interface ComposerSectionProps {
  sourceControl?: React.ReactNode;
  inputStore: ExternalStore<string>;
  quote?: string;
  onRemoveQuote: () => void;
  selectionAction?: React.ReactNode;
  setInput: (value: string) => void;
  isLoading: boolean;
  busyAction?: string;
  isListening: boolean;
  isSpeechRecognitionSupported: boolean;
  isMuted: boolean;
  voiceEnabled: boolean;
  isOffline: boolean;
  maxMessageBytes: number;
  onSend: () => void;
  onStop: () => void;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggleMute: () => void;
  placeholder: string;
  starterHint?: string;
  onDismissStarter: () => void;
  textFieldRef: React.RefObject<HTMLDivElement | null>;
  attachmentControls?: React.ReactNode;
}

/**
 * Isolated composer subscriber so keystrokes only re-render InputArea instead
 * of the 5,000-line ChatSession tree.
 */
const ComposerSection = memo<ComposerSectionProps>(({
  inputStore,
  ...rest
}) => {
  const input = useSyncExternalStore(inputStore.subscribe, inputStore.getSnapshot);
  const inputBytes = byteLength((rest.quote ?? '') + input);
  return <InputArea {...rest} input={input} inputBytes={inputBytes} />;
});

type WindowProps = ChatWindowProps & {
  onTemporary: () => void;
  panels?: ChatPanels;
  messageModule?: MessageModule;
  requestFormatting: () => void;
};

// Only inspect this verified identity. A real transcript needs measured
// rows for scroll restoration. A saved greeting can open immediately.
function needsHistoryRenderer(userId: string): boolean {
  if (safeMessageQuery()) return true;
  const keys = storageKeys(userId);
  try {
    if (!(keys.store in localStorage)) {
      return [keys.legacyStoreV4, keys.legacyStoreV3, keys.legacyConversations].some(key => key in localStorage);
    }
    // A recent first visit can have stored just the built-in greeting and
    // an unsent draft while Markdown is still downloading. It needs no rich
    // row measurements. Keep real transcripts and permalink recovery gated.
    const raw = localStorage.getItem(keys.store);
    if (!raw || raw.length > 8192) return true;
    const stored = parseStore(raw);
    if (!stored) return true;
    const rows = Object.values(stored.conversations);
    if (!rows.length) return false;
    const [only] = rows;
    const greeting = only?.messages[0];
    return rows.length !== 1 || only.messages.length !== 1 || !!only.lineage || !!only.cloudRevision
      || greeting?.role !== 'ai' || !greeting.id.endsWith('_welcome')
      || greeting.rawContent !== (userId.startsWith('guest_') ? GUEST_WELCOME : MEMBER_WELCOME);
  } catch {
    return true;
  }
}

const ChatSession = ({
  onTemporary,
  panels,
  messageModule,
  requestFormatting,
  userAvatar,
  userName,
  userId,
  identityVerificationGeneration = 0,
  initialCapabilities,
}: WindowProps) => {
  const MessageComponent = messageModule?.Message ?? PendingMessage;
  const isGuest = userId.startsWith('guest_');
  const welcomeMessage = isGuest ? GUEST_WELCOME : MEMBER_WELCOME;
  const initialChatState = useInitialChat(userId, welcomeMessage);
  const [conversations, setConversations] = useState(initialChatState.conversations);
  const [currentConversationId, setCurrentConversationId] = useState(initialChatState.currentId);
  const [hydratedConversationId, setHydratedConversationId] = useState<string | null>(null);
  const [openingMessageId, setOpeningMessageId] = useState(
    initialChatState.messageTarget ?? initialChatState.scrollPositions[initialChatState.currentId]?.[0],
  );
  const [streamingStore] = useState(() => createExternalStore<StreamingTurnSnapshot>(INITIAL_STREAMING_SNAPSHOT));
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string>();
  const isClearing = !!busyAction;
  const initialDraft = initialChatState.conversations[initialChatState.currentId]?.draft ?? '';
  const [inputStore] = useState(() => createExternalStore<string>(initialDraft));
  const setActivities = useCallback((next: StreamActivity[]) => {
    const current = streamingStore.getSnapshot();
    if (current.activities === next) return;
    streamingStore.set({ ...current, activities: next });
  }, [streamingStore]);
  const setTurnElapsedMs = useCallback((next: number) => {
    const current = streamingStore.getSnapshot();
    if (current.turnElapsedMs === next) return;
    streamingStore.set({ ...current, turnElapsedMs: next });
  }, [streamingStore]);
  const setInput = useCallback((value: string) => {
    inputStore.set(value);
  }, [inputStore]);
  const [isListening, setIsListening] = useState(false);
  const [isSpeechRecognitionSupported] = useState(
    () => ENV.ENABLE_VOICE && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  );
  const speechRecognitionRef = useRef<SpeechRecognition | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [isMuted, setIsMuted] = useState<boolean>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(muteStorageKey(userId)) ?? 'true');
      return typeof stored === 'boolean' ? stored : true;
    } catch {
      return true;
    }
  });
  // Streaming activities & elapsed time live in streamingStore so updates
  // re-render only StreamingTurnView instead of ChatSession.
  /** Timing and recovery for the latest answer. Never stored in the transcript. */
  const [lastAnswer, setLastAnswer] = useState<{
    chat: string; messageId: string; durationMs: number; context?: AnswerContext;
  }>();
  const [captchaAttempt, setCaptchaAttempt] = useState<PendingCaptchaTurn>();
  const [captchaNotice, setCaptchaNotice] = useState('');
  const captchaMessageId = captchaAttempt?.userMessageId;
  const showCaptcha = Boolean(captchaMessageId);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopRailCollapsed, setDesktopRailCollapsed] = useState(() => {
    try { return localStorage.getItem(railStorageKey(userId)) === 'true'; } catch { return false; }
  });
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [chatMenuAnchor, setChatMenuAnchor] = useState<HTMLElement | null>(null);
  const [renameConversationId, setRenameConversationId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [deleteConversationId, setDeleteConversationId] = useState<string | null>(null);
  const [bulkDeleteConversationIds, setBulkDeleteConversationIds] = useState<readonly string[]>([]);
  const [clearDialog, setClearDialog] = useState<{ id: string; typed: boolean }>();
  const clearConversationId = clearDialog?.id;
  const activeClear = useRef<{ id: string; operationId: string; controller: AbortController } | null>(null);
  useEffect(() => () => {
    activeClear.current?.controller.abort();
    activeClear.current = null;
  }, []);
  const [cloudReady, setCloudReady] = useState(isGuest);
  const [cloudStatus, setCloudStatus] = useState<'device' | 'loading' | 'saving' | 'synced' | 'offline' | 'error'>(
    isGuest ? 'device' : 'loading'
  );
  const [cloudError, setCloudError] = useState('');
  const [cloudErrorAction, setCloudErrorAction] = useState<'retry' | 'reload' | null>(null);
  const [cloudSyncGeneration, setCloudSyncGeneration] = useState(0);
  const [cloudRefreshGeneration, setCloudRefreshGeneration] = useState(0);
  const [cloudSyncPaused, setCloudSyncPaused] = useState(false);
  const [cloudLastSuccessfulAt, setCloudLastSuccessfulAt] = useState<number | null>(null);
  const [syncStatusAnchor, setSyncStatusAnchor] = useState<HTMLElement | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(initialChatState.unavailable);
  const [composerAttachments, setComposerAttachments] = useState<Record<string, ChatAttachment[]>>({});
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  // Until the server answers, a disabled feature is ambiguous. Falling back
  // to legacy actions could upload text without review or edit in place.
  const [checkedCapabilities, setCapabilities] = useState<ChatCapabilities | null | undefined>(() => {
    if (initialCapabilities === undefined) return undefined;
    const normalized = normalizeCapabilities(initialCapabilities);
    return normalized === DEFAULT_CHAT_CAPABILITIES ? undefined : normalized;
  });
  const capabilities = checkedCapabilities ?? DEFAULT_CHAT_CAPABILITIES;
  const optionsReady = !!checkedCapabilities;
  const workspaceGeneration = !isGuest && capabilities.features.workspace ? capabilities.workspace_generation : undefined;
  const stageGeneration = !isGuest && capabilities.features.staged_files ? capabilities.workspace_generation : undefined;
  const [workspace, openWorkspace] = useState<{ answer?: string; id?: string }>();
  const [comparing, compare] = useState(false);
  const [selection, setSelection] = useState<Selection>({});
  const editCopy = useCallback((answer: string) => openWorkspace({ answer }), []);
  const [scope, setScope] = useState<TurnOptions['source_scope']>();
  const [terms, setTerms] = useState('');
  const [thread, setThread] = useState<{ id: number; preview?: ThreadPreview; failed?: boolean } | undefined>(() =>
    initialChatState.thread ? { id: /^\d{1,10}$/.test(initialChatState.thread) ? Number(initialChatState.thread) : 0 } : undefined);
  const [optionChat, setOptionChat] = useState(initialChatState.currentId);
  if (optionChat !== currentConversationId) {
    setOptionChat(currentConversationId);
    compare(false);
    setTerms('');
    setScope(undefined);
    setThread(undefined);
    setSelection({});
    openWorkspace(undefined);
  }
  const threadDenied = checkedCapabilities !== undefined && !capabilities.features.public_threads;
  useEffect(() => {
    if (!thread || thread.failed || thread.preview || !capabilities.features.public_threads) return;
    const controller = new AbortController();
    void ChatAPI.previewThread(thread.id, controller.signal).then(
      preview => { if (!controller.signal.aborted) setThread({ id: thread.id, preview }); },
      () => { if (!controller.signal.aborted) setThread({ id: thread.id, failed: true }); }
    );
    return () => controller.abort();
  }, [thread, capabilities.features.public_threads]);
  const forkInProgressRef = useRef(false);
  const [pendingFork, setPendingFork] = useState<{ conversationId: string; messageId: string; kind: 'branch' | 'edit' | 'regenerate'; content?: string; attachments: MessageAttachment[] }>();
  const [selectedForkAttachments, setSelectedForkAttachments] = useState<string[]>([]);
  const forkControllerRef = useRef<AbortController | null>(null);
  const [shareLinksOpen, setShareLinksOpen] = useState(false);
  const [accountDataOpen, setAccountDataOpen] = useState(false);
  const needsDialogs = showCaptcha
    || Boolean(renameConversationId)
    || Boolean(deleteConversationId)
    || Boolean(clearConversationId)
    || bulkDeleteConversationIds.length > 0
    || Boolean(pendingFork);
  const dialogs = useChatDialogs(needsDialogs);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [exportConversationOpen, setExportConversationOpen] = useState(false);
  const [starter, setStarter] = useState<{ conversationId: string; hint: string }>();
  const dismissStarter = useCallback(() => setStarter(undefined), []);
  const [exportCollectionIds, setExportCollectionIds] = useState<readonly string[]>([]);
  const [feedbackByMessage, setFeedbackByMessage] = useState<Record<string, FeedbackRating>>({});
  const [feedbackPending, setFeedbackPending] = useState<Record<string, boolean>>({});
  const [showExamples, setShowExamples] = useState(true);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [usageRefresh, setUsageRefresh] = useState(0);
  const showUsageMeter = useMediaQuery('(min-width:600px)', true) && !isGuest;
  const [autoFollow, setAutoFollow] = useState(true);
  const [unseenContent, setUnseenContent] = useState(false);
  const [searchTarget, setSearchTarget] = useState<{
    conversationId: string; ids: string[]; index: number;
  }>();
  const clearSearchTarget = useCallback(() => setSearchTarget(undefined), []);
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [announcement, setAnnouncement] = useState('');
  const isStandalone = window.top === window.self;

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const transcriptContentRef = useRef<HTMLDivElement>(null);
  const turnAnchorRef = useRef<HTMLDivElement>(null);
  const tailSpacerRef = useRef<HTMLDivElement>(null);
  const reserveAnswerSpaceRef = useRef(false);
  /** The user message the transcript is already anchored to; one anchor per turn. */
  const lastAnchoredMessageIdRef = useRef<string | null>(null);
  const anchoredConversationRef = useRef<string | null>(null);
  const turnWasLoadingRef = useRef(false);
  const skipNextAutoFollowRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const scrollPersistTimerRef = useRef<number | null>(null);
  const scrollPositionsRef = useRef(initialChatState.scrollPositions);
  const pendingMessageTargetRef = useRef(initialChatState.messageTarget);
  const pendingApproachFocusRef = useRef<string | null>(null);
  const spacerFrameRef = useRef<number | null>(null);
  const textFieldRef = useRef<HTMLDivElement>(null);
  const conversationsRef = useRef(conversations);
  const currentConversationIdRef = useRef(currentConversationId);
  const explicitDeletionsRef = useRef(initialChatState.explicitDeletions);
  const tombstonesRef = useRef(initialChatState.tombstones);
  const pendingDeletionsRef = useRef(initialChatState.pendingServerDeletions);
  const pendingDeletionRetryAtRef = useRef<Record<string, number>>({});
  const metadataRequestGenerationRef = useRef<Record<string, number>>({});
  const metadataDesiredStateRef = useRef<Record<string, {
    generation: number;
    changes: { pinned?: boolean; archived?: boolean };
    pinned: boolean;
    archived: boolean;
  }>>({});
  const metadataSyncInFlightRef = useRef<Record<string, boolean>>({});
  const metadataConfirmedStateRef = useRef<Record<string, {
    pinnedAt?: number;
    archivedAt?: number;
    metadataRevision: number;
  }>>({});
  const storageUnavailableRef = useRef(initialChatState.unavailable);
  /**
   * Load-time unavailability (localStorage unusable at startup) latches
   * persistence off for the session. A mid-session save failure must not:
   * it only marks the current state unavailable until a later save succeeds.
   */
  const storageLoadUnavailableRef = useRef(initialChatState.unavailable);
  const activeTurnRef = useRef<ActiveTurn | null>(null);
  const lastAnswerFrame = useRef<(FrameClock & {
    conversation: string; message: string; visibleAtEnd: boolean;
  }) | null>(null);
  const [quote, setQuote] = useState<AnswerQuote>();
  const pendingCaptchaRef = useRef<PendingCaptchaTurn | null>(null);
  const draftRevisionRef = useRef(0);
  const streamingFrameRef = useRef<number | null>(null);
  const inputRef = useRef(initialDraft);
  const mutedRef = useRef(isMuted);
  const isClearingRef = useRef(false);
  const usageRequest = useRef<AbortController | null>(null);
  const meterRequest = useRef<AbortController | null>(null);
  const [usagePanel, setUsagePanel] = useState<UsageResult>();
  const dismissUsage = useCallback(() => {
    usageRequest.current?.abort();
    usageRequest.current = null;
    setUsagePanel(undefined);
  }, []);
  useLayoutEffect(() => dismissUsage, [currentConversationId, dismissUsage, identityVerificationGeneration, userId]);
  const isOnlineRef = useRef(isOnline);
  const requestedConversationIdRef = useRef(initialChatState.requestedId);
  const cloudInitialSelectionResolvedRef = useRef(Boolean(initialChatState.thread));
  const lastIdentityVerificationGenerationRef = useRef(identityVerificationGeneration);
  const cloudBootstrapAbortRef = useRef<AbortController | null>(null);
  const cloudSyncAbortRef = useRef<AbortController | null>(null);
  /** Aborts per-conversation metadata writes; quiesced alongside cloud sync. */
  const metadataAbortRef = useRef<AbortController | null>(null);
  const cloudSyncTimerRef = useRef<number | null>(null);
  const cloudSyncLoopRef = useRef(false);
  const cloudSyncPausedRef = useRef(false);
  const cloudFailureStartedAtRef = useRef<number | null>(null);
  const cloudTelemetryStateRef = useRef<'healthy' | 'failed'>('healthy');
  const cloudFailureReportRef = useRef<{ send: () => void; timer: number } | null>(null);
  const composerAttachmentsRef = useRef(composerAttachments);
  const attachmentBusyRef = useRef(attachmentBusy);
  const keepListeningRef = useRef(false);
  const dictationPrefixRef = useRef('');
  /** Results in this recognition session: heard so far, and already in the prefix. */
  const dictationHeardRef = useRef(0);
  const dictationUsedRef = useRef(0);
  /** The chat that dictation may write to. Null discards whatever still arrives. */
  const dictationChatRef = useRef<string | null>(null);
  const runTurnRef = useRef<(params: TurnParams) => Promise<void>>(async () => {});

  const isLoading = activeRequestId !== null || isClearing;

  useEffect(() => { currentConversationIdRef.current = currentConversationId; }, [currentConversationId]);
  useEffect(() => { isClearingRef.current = isClearing; }, [isClearing]);
  useEffect(() => { isOnlineRef.current = isOnline; }, [isOnline]);
  useEffect(() => { composerAttachmentsRef.current = composerAttachments; }, [composerAttachments]);
  useEffect(() => { attachmentBusyRef.current = attachmentBusy; }, [attachmentBusy]);
  useEffect(() => {
    mutedRef.current = isMuted;
    syncAudioMutedIfLoaded(isMuted || !ENV.ENABLE_VOICE);
  }, [isMuted]);

  const persistScrollPositions = useCallback(() => {
    if (scrollPersistTimerRef.current !== null) {
      window.clearTimeout(scrollPersistTimerRef.current);
      scrollPersistTimerRef.current = null;
    }
    try {
      if (Object.keys(scrollPositionsRef.current).length === 0) localStorage.removeItem(scrollStorageKey(userId));
      else localStorage.setItem(scrollStorageKey(userId), JSON.stringify(scrollPositionsRef.current));
    } catch { /* Scroll restoration is optional. */ }
  }, [userId]);

  useEffect(() => {
    if (surfaceReadyReported) return;
    surfaceReadyReported = true;
    const elapsed = performance.now();
    // Past two minutes the chat was opened late (after a failed sign-in check,
    // say), so the age of the page is not a load time.
    reportClientEvent('surface_ready', {
      outcome: isGuest ? 'guest' : 'member',
      durationMs: elapsed < 120_000 ? elapsed : undefined,
    });
  }, [isGuest]);

  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      setErrorMessage(previous => previous.startsWith('You are offline.') ? '' : previous);
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    if (identityVerificationGeneration === lastIdentityVerificationGenerationRef.current) return;
    lastIdentityVerificationGenerationRef.current = identityVerificationGeneration;
    if (isGuest || !isOnlineRef.current || cloudSyncPausedRef.current) return;
    setCloudRefreshGeneration(value => value + 1);
  }, [identityVerificationGeneration, isGuest]);

  // The interval exists only while a turn is running, so an idle page never
  // re-renders on a timer.
  useEffect(() => {
    if (!isLoading) return;
    const tick = () => {
      const startedAt = activeTurnRef.current?.startedAt;
      setTurnElapsedMs(startedAt === undefined ? 0 : performance.now() - startedAt);
    };
    tick();
    const timer = window.setInterval(tick, ELAPSED_TICK_MS);
    return () => window.clearInterval(timer);
  }, [isLoading, setTurnElapsedMs]);

  const defaultConversation = useMemo<Conversation>(() => ({
    id: currentConversationId,
    title: 'New Chat',
    messages: [],
    createdAt: 0,
    updatedAt: 0,
  }), [currentConversationId]);
  const selectedConversation = conversations[currentConversationId] || defaultConversation;
  // A pending submission is retryable on disk but shouldn't show Retry or
  // change the previous answer's controls behind the verification dialog.
  const currentConversation = useMemo(() => captchaMessageId
    ? { ...selectedConversation, messages: selectedConversation.messages.filter(m => m.id !== captchaMessageId) }
    : selectedConversation, [selectedConversation, captchaMessageId]);

  // A fork can retain message IDs. A quote belongs to the exact answer in
  // this chat and goes away on replacement, clear or navigation.
  const currentQuote = quote?.chat === currentConversationId && currentConversation.messages.some(
    item => item.id === quote.id && item.role === 'ai' && item.rawContent === quote.source && item.status === 'complete'
  ) ? quote : undefined;
  if (quote && !currentQuote) setQuote(undefined);
  const starterHint = starter?.conversationId === currentConversationId ? starter.hint : undefined;

  useLayoutEffect(() => {
    const pending = lastAnswerFrame.current;
    if (!pending?.visibleAtEnd || pending.conversation !== currentConversationId || pending.firstFrameMs !== undefined) return;
    return measureCommittedAnswer(pending, pending.message);
  }, [currentConversation.messages, currentConversationId]);

  useEffect(() => {
    if (checkedCapabilities !== undefined) return;
    const controller = new AbortController();
    void ChatAPI.getChatCapabilities(controller.signal).then(result => {
      // The normalizer returns the shared default for an invalid response.
      if (!controller.signal.aborted) setCapabilities(result === DEFAULT_CHAT_CAPABILITIES ? null : result);
    }).catch(() => {
      if (!controller.signal.aborted) setCapabilities(null);
    });
    return () => controller.abort();
  }, [checkedCapabilities, userId]);

  const lastPersistedConversationsRef = useRef<ConversationMap | null>(null);
  const pendingDraftsRef = useRef<Record<string, { draft: string; draftUpdatedAt: number }>>({});

  const foldPendingDrafts = useCallback((base: ConversationMap): ConversationMap => {
    const pending = pendingDraftsRef.current;
    const ids = Object.keys(pending);
    if (!ids.length) return base;
    let next: ConversationMap | null = null;
    for (const id of ids) {
      const entry = pending[id];
      const existing = base[id];
      if (!existing) continue;
      if ((existing.draftUpdatedAt ?? 0) > entry.draftUpdatedAt
        || (existing.draft === entry.draft && existing.draftUpdatedAt === entry.draftUpdatedAt)) continue;
      if (!next) next = { ...base };
      next[id] = { ...existing, draft: entry.draft, draftUpdatedAt: entry.draftUpdatedAt };
    }
    return next ?? base;
  }, []);

  /** Persists the composed v5 store and reflects quota evictions in memory. */
  const persistStore = useCallback(() => {
    if (storageLoadUnavailableRef.current) return;
    const merged = foldPendingDrafts(conversationsRef.current);
    conversationsRef.current = merged;
    lastPersistedConversationsRef.current = merged;
    const result = saveStore(userId, {
      version: 5,
      conversations: withoutComposer(merged, currentConversationIdRef.current),
      tombstones: tombstonesRef.current,
      explicitDeletions: explicitDeletionsRef.current,
      pendingServerDeletions: pendingDeletionsRef.current,
      trimmed: {},
    }, currentConversationIdRef.current);

    if (!result.persisted) {
      storageUnavailableRef.current = true;
      queueMicrotask(() => setStorageUnavailable(true));
    } else if (storageUnavailableRef.current) {
      storageUnavailableRef.current = false;
      queueMicrotask(() => setStorageUnavailable(false));
    }

    // Cap trims are local-only: saveStore has already folded `trimmed`
    // markers into the written envelope, so another tab cannot merge the
    // excess straight back, and no server deletion is queued — hitting the
    // history limit is not the user asking to delete their account's copy.
    if (result.persisted && result.evictedIds.length) {
      queueMicrotask(() => {
        setConversations(previous => {
          const next = { ...previous };
          for (const id of result.evictedIds) delete next[id];
          return next;
        });
        setErrorMessage('Browser storage is full. The oldest conversations were removed from this browser to keep saving history.');
      });
    } else if (!result.persisted) {
      queueMicrotask(() => setErrorMessage('Browser storage is full. New chat history will not persist after reload.'));
    }
  }, [foldPendingDrafts, userId]);

  /**
   * Draft keystrokes rebuild the conversations map on every character; a full
   * saveStore per keystroke (parse the whole envelope, merge, serialize,
   * write — all on the main thread the streaming renderer shares) made typing
   * the most expensive thing in the app. Draft-only edits persist through a
   * short trailing debounce with explicit flushes at the moments correctness
   * depends on (hide/page hide/unmount); every other change persists
   * synchronously exactly as before.
   */
  const draftEditPendingRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);
  const recoveryRef = useRef<{ conversation: Conversation; deferred: boolean } | null>(null);

  const flushPendingDraftsToState = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingDraftsRef.current;
    if (Object.keys(pending).length === 0) return;
    pendingDraftsRef.current = {};
    setConversations(previous => {
      let next: ConversationMap | null = null;
      for (const [id, entry] of Object.entries(pending)) {
        const existing = previous[id];
        if (!existing) continue;
        if ((existing.draftUpdatedAt ?? 0) > entry.draftUpdatedAt
          || (existing.draft === entry.draft && existing.draftUpdatedAt === entry.draftUpdatedAt)) continue;
        if (!next) next = { ...previous };
        next[id] = { ...existing, draft: entry.draft, draftUpdatedAt: entry.draftUpdatedAt };
      }
      if (!next) return previous;
      conversationsRef.current = next;
      return next;
    });
  }, []);

  const flushPersistTimer = useCallback(() => {
    const hasPendingDrafts = Object.keys(pendingDraftsRef.current).length > 0;
    if (persistTimerRef.current === null && !hasPendingDrafts && !recoveryRef.current?.deferred) return;
    if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    recoveryRef.current = null;
    persistStore();
    // The page may come back. Switching chats reads drafts from this state.
    flushPendingDraftsToState();
  }, [flushPendingDraftsToState, persistStore]);

  useEffect(() => {
    conversationsRef.current = conversations;
    // If two tabs cannot both fit, automatically saving each replacement
    // would cause an endless eviction loop. A second recovery waits for
    // a local edit, navigation or the explicit page-hide/unmount flush.
    const recovery = recoveryRef.current;
    if (recovery?.deferred && recovery.conversation === conversations[currentConversationId]) return;
    if (recovery && recovery.conversation !== conversations[currentConversationId]) recoveryRef.current = null;
    const hadPendingPersist = persistTimerRef.current !== null;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (draftEditPendingRef.current) {
      draftEditPendingRef.current = false;
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        persistStore();
      }, PERSIST_DEBOUNCE_MS);
    } else if (!hadPendingPersist && lastPersistedConversationsRef.current === conversations) {
      // Switching conversations without mutating the store only needs the
      // active conversation pointer updated, skipping a full 50-chat write.
      if (!storageLoadUnavailableRef.current && !conversations[currentConversationId]?.composerOnly) {
        saveCurrentConversationId(userId, currentConversationId);
      }
    } else {
      persistStore();
    }
  }, [conversations, currentConversationId, persistStore, userId]);

  useEffect(() => {
    const flushOnHide = () => {
      if (document.visibilityState === 'hidden') flushPersistTimer();
    };
    document.addEventListener('visibilitychange', flushOnHide);
    window.addEventListener('pagehide', flushPersistTimer);
    return () => {
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('pagehide', flushPersistTimer);
      // Unmount (e.g. identity-change remount) must flush the pending draft
      // save, not just drop the timer, or the last 300 ms of typing is lost.
      flushPersistTimer();
    };
  }, [flushPersistTimer]);

  const prepareToLeave = useCallback((temporary = false) => {
    if (currentQuote && !pendingCaptchaRef.current) {
      return 'Send your question or remove the quote before updating.';
    }
    const hasStagedAttachments = Object.values(composerAttachmentsRef.current)
      .some(attachments => attachments.length > 0);
    const hasOpenDialog = Boolean(document.querySelector(
      '#wf-chat-window .MuiModal-root:not([aria-hidden="true"]):not(.MuiModal-hidden) [role="dialog"]',
    ));
    const hasOpenMessageEditor = Boolean(document.querySelector(
      '#wf-chat-window [data-wf-message-editing="true"]',
    ));
    const hasPendingMetadata = Object.keys(metadataDesiredStateRef.current).length > 0
      || Object.values(metadataSyncInFlightRef.current).some(Boolean);
    if (
      activeTurnRef.current
      // A failed dialog download can never finish verification. Allow a
      // manual recovery after the original, retryable row has been saved.
      || (pendingCaptchaRef.current && (dialogs || !reloadDeferred))
      || isClearingRef.current
      || attachmentBusyRef.current
      || hasStagedAttachments
      || hasOpenDialog
      || hasOpenMessageEditor
      || hasPendingMetadata
    ) {
      return 'Finish the current chat action or remove staged attachments before reloading the update.';
    }
    // An empty conversation has no local text to lose if storage is blocked.
    if (temporary && conversationsRef.current[currentConversationIdRef.current]?.composerOnly) return;
    if (storageLoadUnavailableRef.current) {
      return 'This browser cannot safely save the current chat before an update reload.';
    }
    // Retry even after a transient failure: it may succeed now (e.g. after
    // deletions shrank the map) and clear the unavailable state. Only a
    // retry that still fails vetoes the reload.
    const wasUnavailable = storageUnavailableRef.current;
    persistStore();
    if (storageUnavailableRef.current) {
      return wasUnavailable
        ? 'This browser cannot safely save the current chat before an update reload.'
        : 'The current chat could not be saved, so the update reload was cancelled.';
    }
    persistScrollPositions();
  }, [currentQuote, dialogs, persistScrollPositions, persistStore]);

  useEffect(() => {
    const saveBeforeUpdate = (event: Event) => {
      const reason = prepareToLeave();
      if (!reason) return;
      event.preventDefault();
      setAnnouncement(reason);
    };
    window.addEventListener('wf-chat-save-before-update', saveBeforeUpdate);
    return () => window.removeEventListener('wf-chat-save-before-update', saveBeforeUpdate);
  }, [prepareToLeave]);

  const enforceCapWithLocalTrim = useCallback((
    next: ConversationMap,
    keepId: string,
  ): ConversationMap => {
    // Cap eviction is purely local. The trimmed ids stay in the account and
    // carry no tombstone — only an explicit user delete may delete server
    // data, and queueing irreversible cleanup from a passive overflow (new
    // chat, a merge, an optimistic insert) deleted account data no one asked
    // to delete. Cross-tab resurrection is prevented by the `trimmed`
    // markers saveStore persists in the envelope itself.
    const capped = enforceConversationCap(next, keepId);
    const evicted = Object.keys(next).filter(id => !capped[id]);
    if (evicted.length) {
      queueMicrotask(() => setErrorMessage(
        'Your oldest conversation was removed from this browser to stay within the history limit.',
      ));
    }
    return capped;
  }, []);

  const updateConversationById = useCallback((conversationId: string, update: ConversationUpdate) => {
    setConversations(previous => {
      const existing = previous[conversationId];
      if (!existing) return previous;
      const changes = typeof update === 'function' ? update(existing) : update;
      return enforceCapWithLocalTrim({
        ...previous,
        [conversationId]: { ...existing, ...changes, updatedAt: Math.max(Date.now(), existing.updatedAt + 1) },
      }, conversationId);
    });
  }, [enforceCapWithLocalTrim]);

  const startComposer = useCallback((id: string) => {
    if (!conversationsRef.current[id]?.composerOnly || currentConversationIdRef.current !== id) return;
    cloudInitialSelectionResolvedRef.current = true;
    setConversations(previous => {
      if (!previous[id]?.composerOnly) return previous;
      const next = enforceCapWithLocalTrim({ ...previous, [id]: { ...previous[id], composerOnly: undefined } }, id);
      conversationsRef.current = next;
      return next;
    });
    writeConversationUrl(id, 'replace');
  }, [enforceCapWithLocalTrim]);

  /** Draft edits persist without changing updatedAt, so typing does not reorder history. */
  const setConversationDraft = useCallback((conversationId: string, value: string) => {
    delete pendingDraftsRef.current[conversationId];
    setConversations(previous => {
      const conversation = previous[conversationId];
      if (!conversation || conversation.draft === value) return previous;
      // Marks the [conversations] effect to debounce this write; a no-op edit
      // leaves the flag alone so unrelated persists stay synchronous.
      draftEditPendingRef.current = true;
      const next = {
        ...previous,
        [conversationId]: {
          ...conversation,
          draft: value,
          draftUpdatedAt: Date.now(),
        },
      };
      conversationsRef.current = next;
      return next;
    });
  }, []);

  const setCurrentDraft = useCallback((value: string) => {
    if (value && !messageModule) requestFormatting();
    cloudInitialSelectionResolvedRef.current = true;
    draftRevisionRef.current++;
    inputRef.current = value;
    setInput(value);
    const conversationId = currentConversationIdRef.current;
    const existing = conversationsRef.current[conversationId];
    if (!existing) return;
    if (value) startComposer(conversationId);
    const currentDraft = pendingDraftsRef.current[conversationId]?.draft ?? existing.draft;
    if (currentDraft === value) return;
    pendingDraftsRef.current[conversationId] = {
      draft: value,
      draftUpdatedAt: Math.max(Date.now(), (pendingDraftsRef.current[conversationId]?.draftUpdatedAt ?? existing.draftUpdatedAt ?? 0) + 1),
    };
    if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      flushPendingDraftsToState();
    }, PERSIST_DEBOUNCE_MS);
  }, [flushPendingDraftsToState, messageModule, requestFormatting, setInput, startComposer]);

  // Text from the forum's search box becomes the draft of a new chat. The visitor sends it.
  const askTextRef = useRef(initialChatState.askText);
  useEffect(() => {
    const text = askTextRef.current;
    if (!text) return;
    askTextRef.current = '';
    setCurrentDraft(text);
  }, [setCurrentDraft]);

  const setComposerAttachmentsForConversation = useCallback((
    conversationId: string,
    attachments: ChatAttachment[],
  ) => {
    // A response can settle after a deletion but before its old tray unmounts.
    // The synchronous tombstone prevents that response restoring deleted state.
    if (tombstonesRef.current[conversationId] !== undefined) return;
    cloudInitialSelectionResolvedRef.current = true;
    if (attachments.length) startComposer(conversationId);
    setComposerAttachments(previous => {
      if (tombstonesRef.current[conversationId] !== undefined) return previous;
      const next = { ...previous };
      if (attachments.length) next[conversationId] = attachments;
      else delete next[conversationId];
      composerAttachmentsRef.current = next;
      return next;
    });
  }, [startComposer]);

  const currentComposerAttachments = useMemo(
    () => composerAttachments[currentConversationId] ?? [],
    [composerAttachments, currentConversationId],
  );
  const staging = useStagedFiles({
    user: userId, chat: currentConversationId, generation: stageGeneration, online: isOnline,
    fresh: currentConversation.composerOnly, busy: attachmentBusy || isLoading || showCaptcha || cloudSyncPaused,
    files: currentComposerAttachments, apply: setComposerAttachmentsForConversation,
  });

  /** Removes only the handles sent by this turn; later additions must survive. */
  const clearSentAttachments = useCallback((conversationId: string, sent: readonly MessageAttachment[]) => {
    if (!sent.length) return;
    const sentIds = new Set(sent.map(attachment => attachment.id));
    if (stageGeneration) {
      const key = stageKey(userId, conversationId);
      const ids = readStage(key);
      if (ids) writeStage(key, ids.filter(id => !sentIds.has(id)));
    }
    setComposerAttachments(previous => {
      const remaining = (previous[conversationId] ?? []).filter(attachment => !sentIds.has(attachment.id));
      const next = { ...previous };
      if (remaining.length) next[conversationId] = remaining;
      else delete next[conversationId];
      composerAttachmentsRef.current = next;
      return next;
    });
  }, [stageGeneration, userId]);

  const deleteComposerAttachment = useCallback(async (
    conversationId: string,
    attachment: ChatAttachment,
  ) => {
    try {
      await ChatAPI.deleteChatAttachment(attachment.id);
    } catch (error) {
      // A second tab may have removed the same unlinked upload already.
      if (!(error instanceof APIError) || error.code !== 'not_found') throw error;
    }
    // The tray unmounts when another chat opens, so it cannot drop its own chip.
    clearSentAttachments(conversationId, [attachment]);
    // A cancelled CAPTCHA or failed send may already have written the pending
    // user row. Remove the now-invalid handle so its Retry action cannot send a
    // file the server has deliberately deleted. Avoid touching updatedAt when
    // there is no failed row to repair; removing an unsent chip is not a chat
    // edit and must not trigger a cloud-history revision.
    const failedRowUsesAttachment = conversationsRef.current[conversationId]?.messages.some(message => (
      message.role === 'user'
      && message.status === 'failed'
      && message.attachments?.some(item => item.id === attachment.id)
    ));
    if (failedRowUsesAttachment) {
      updateConversationById(conversationId, conversation => ({
        messages: conversation.messages.map(message => (
          message.role === 'user' && message.status === 'failed' && message.attachments?.some(item => item.id === attachment.id)
            ? { ...message, attachments: message.attachments.filter(item => item.id !== attachment.id) }
            : message
        )),
      }));
    }
  }, [clearSentAttachments, updateConversationById]);

  const reportCloudFailure = useCallback((errorCode: string) => {
    if (cloudTelemetryStateRef.current === 'failed') return;
    cloudTelemetryStateRef.current = 'failed';
    cloudFailureStartedAtRef.current = Date.now();
    const send = () => {
      cloudFailureReportRef.current = null;
      reportClientEvent('sync_failed', {
        errorCode,
        outcome: storageUnavailableRef.current ? 'memory_only' : 'local_copy_safe',
      });
    };
    if (errorCode !== 'network_error') {
      send();
      return;
    }
    // A reload aborts this request before the page is hidden, and looks the
    // same as a lost connection. Report it only if the page is still here.
    cloudFailureReportRef.current = { send, timer: window.setTimeout(send, UNLOAD_SETTLE_MS) };
  }, []);

  useEffect(() => {
    const discard = () => {
      if (!cloudFailureReportRef.current) return;
      window.clearTimeout(cloudFailureReportRef.current.timer);
      cloudFailureReportRef.current = null;
      cloudTelemetryStateRef.current = 'healthy';
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) discard(); };
    window.addEventListener('pagehide', discard);
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('pagehide', discard);
      window.removeEventListener('pageshow', restored);
      discard();
    };
  }, []);

  const reportCloudRecovery = useCallback(() => {
    setCloudLastSuccessfulAt(Date.now());
    setCloudError('');
    setCloudErrorAction(null);
    if (cloudTelemetryStateRef.current !== 'failed') return;
    if (cloudFailureReportRef.current) {
      window.clearTimeout(cloudFailureReportRef.current.timer);
      cloudFailureReportRef.current.send();
    }
    const startedAt = cloudFailureStartedAtRef.current;
    cloudTelemetryStateRef.current = 'healthy';
    cloudFailureStartedAtRef.current = null;
    reportClientEvent('sync_recovered', {
      outcome: 'synced',
      ...(startedAt ? { durationMs: Date.now() - startedAt } : {}),
    });
  }, []);

  const externalTranscriptVersion = useRef<Record<string, number>>({});
  const recordCloudSave = useCallback((saved: SavedConversation, submitted: Conversation, submittedVersion: number) => {
    setCloudLastSuccessfulAt(Date.now());
    const applySave = (current: Conversation): Conversation => {
      const matches = sameTranscript(submitted, current);
      if (current.clearPending || (current.clearRevision ?? 0) !== (submitted.clearRevision ?? 0)
        || (current.cloudRevision ?? 0) > saved.revision
        // A newer copy from another tab has replaced the one that was sent. It was built on
        // an older account copy and can lack messages, so the next save combines the two.
        || (current.cloudRevision ?? 0) < (submitted.cloudRevision ?? 0)
        // Local edits and retries can intentionally replace a turn. A storage
        // event may instead have adopted an independent copy at this revision.
        || (!matches && externalTranscriptVersion.current[saved.id] !== submittedVersion)) return current;
      const unchanged = current.updatedAt === submitted.updatedAt && matches;
      return {
        ...current,
        cloudRevision: saved.revision,
        cloudUpdatedAt: saved.updated_at,
        cloudTitle: saved.title,
        cloudSyncedLocalUpdatedAt: unchanged ? submitted.updatedAt : undefined,
        ...(unchanged ? { saveIssue: undefined } : {}),
        ...(!metadataDesiredStateRef.current[saved.id]
          && saved.metadata_revision >= (current.metadataRevision ?? 0) ? savedMetadata(saved) : {}),
      };
    };
    const apply = (chats: ConversationMap): ConversationMap => {
      const current = chats[saved.id];
      return current ? { ...chats, [saved.id]: applySave(current) } : chats;
    };
    conversationsRef.current = apply(conversationsRef.current);
    setConversations(previous => {
      conversationsRef.current = apply(previous);
      return conversationsRef.current;
    });
  }, []);

  const applyCloudWinner = useCallback((saved: SavedConversation) => {
    setConversations(previous => {
      if (tombstonesRef.current[saved.id] !== undefined) return previous;
      const winner = mergeSavedRecord(saved, previous[saved.id], !!metadataDesiredStateRef.current[saved.id]);
      const next = enforceCapWithLocalTrim({ ...previous, [saved.id]: winner }, currentConversationIdRef.current);
      conversationsRef.current = next;
      return next;
    });
  }, [enforceCapWithLocalTrim]);

  const syncMetadataAfterSave = useCallback(async (
    local: Conversation,
    saved: SavedConversation,
    signal: AbortSignal,
  ): Promise<SavedConversation> => {
    if (metadataDesiredStateRef.current[local.id]) return saved;
    // A newer server metadata revision wins. Only project local state onto a
    // just-created/equally-versioned row; explicit sidebar actions have their
    // own conflict-aware path below.
    if ((local.metadataRevision ?? 0) !== saved.metadata_revision) return saved;
    const changes: { pinned?: boolean; archived?: boolean } = {};
    if (Boolean(local.pinnedAt) !== Boolean(saved.pinned_at)) changes.pinned = Boolean(local.pinnedAt);
    if (Boolean(local.archivedAt) !== Boolean(saved.archived_at)) changes.archived = Boolean(local.archivedAt);
    if (!('pinned' in changes) && !('archived' in changes)) return saved;
    const result = await ChatAPI.setSavedConversationState(saved.id, saved.metadata_revision, changes, { signal });
    return { ...saved, ...result.conversation };
  }, []);

  const cancelPendingCaptcha = useCallback(() => {
    pendingCaptchaRef.current = null;
    setCaptchaAttempt(undefined);
    setCaptchaNotice('');
  }, []);

  const retrySecurityCheck = () => {
    const pending = pendingCaptchaRef.current;
    if (!pending || pending !== captchaAttempt) return;
    // Invalidate callbacks synchronously, even if remove() delivers an event.
    // Keep the original turn ID, draft revision and files. Only the widget changes.
    const next = { ...pending };
    pendingCaptchaRef.current = next;
    setCaptchaNotice('');
    setCaptchaAttempt(next);
  };

  /**
   * A record that once had a cloud revision but is absent from a complete
   * account snapshot was deleted elsewhere. Tombstone it locally so another
   * tab cannot merge the stale copy back. Conversations that have never had a
   * cloud revision are intentionally left alone: they are genuinely local and
   * still need their first upload.
   */
  const removeRemotelyDeletedConversation = useCallback((
    conversationId: string,
    announce = true,
    authoritative = false,
  ): boolean => {
    const deleted = conversationsRef.current[conversationId];
    if (!deleted || (!authoritative && deleted.cloudRevision === undefined)) return false;
    if (pendingCaptchaRef.current?.params.conversationId === conversationId) {
      cancelPendingCaptcha();
      setErrorMessage('');
    }

    // Stop a turn still streaming into this conversation. Left running, its
    // completion would be silently dropped by updateConversationById (the
    // conversation no longer exists) while TTS still read the invisible
    // answer aloud. Inline rather than via abortActiveTurn: persistence and
    // branch-restore semantics make no sense for a conversation being deleted.
    const activeTurn = activeTurnRef.current;
    if (activeTurn?.conversationId === conversationId) {
      activeTurnRef.current = null;
      activeTurn.controller.abort();
      if (streamingFrameRef.current !== null) {
        cancelAnimationFrame(streamingFrameRef.current);
        streamingFrameRef.current = null;
      }
      streamingStore.set(INITIAL_STREAMING_SNAPSHOT);
      setActiveRequestId(null);
      stopAudioIfLoaded();
      setSpeakingMessageId(null);
    }

    const deletedAt = Math.max(
      Date.now(),
      (pendingDeletionsRef.current[conversationId] ?? 0) + 1,
    );
    tombstonesRef.current = { ...tombstonesRef.current, [conversationId]: deletedAt };
    const pending = { ...pendingDeletionsRef.current };
    delete pending[conversationId];
    pendingDeletionsRef.current = pending;
    delete pendingDeletionRetryAtRef.current[conversationId];

    const next: ConversationMap = { ...conversationsRef.current };
    delete next[conversationId];
    let selectedId = currentConversationIdRef.current;
    if (!next[selectedId]) {
      selectedId = newestActive(next)?.id ?? generateConversationId();
      if (!next[selectedId]) next[selectedId] = emptyComposer(selectedId, welcomeMessage);
      currentConversationIdRef.current = selectedId;
      requestedConversationIdRef.current = selectedId;
      const selectedDraft = pendingDraftsRef.current[selectedId]?.draft ?? next[selectedId]?.draft ?? '';
      inputRef.current = selectedDraft;
      setCurrentConversationId(selectedId);
      setInput(selectedDraft);
      setShowExamples((next[selectedId]?.messages.length ?? 0) <= 1);
      writeConversationUrl(next[selectedId].composerOnly ? null : selectedId, 'replace');
    }

    conversationsRef.current = next;
    setConversations(next);
    setComposerAttachments(previous => {
      if (!previous[conversationId]) return previous;
      const remaining = { ...previous };
      delete remaining[conversationId];
      composerAttachmentsRef.current = remaining;
      return remaining;
    });
    if (announce) setAnnouncement('A chat deleted from your account on another device was removed here too.');
    return true;
  }, [cancelPendingCaptcha, setInput, streamingStore, welcomeMessage]);

  const syncConversationToCloud = useCallback(async (
    conversationId: string,
    signal: AbortSignal,
  ): Promise<boolean> => {
    const snapshot = conversationsRef.current[conversationId];
    if (!snapshot || !cloudSyncable(snapshot) || isGuest) return true;
    if (snapshot.clearPending || activeClear.current?.id === conversationId || saveWarning(snapshot)) return false;
    if (cloudSyncPausedRef.current || signal.aborted) return false;
    setCloudStatus('saving');
    setCloudError('');
    setCloudErrorAction(null);

    let submitted = snapshot;
    let submittedVersion = 0;
    const upsert = async (conversation: Conversation, revision: number) => {
      submitted = conversation;
      submittedVersion = externalTranscriptVersion.current[conversationId] ??= 0;
      const draft = {
        id: conversation.id,
        ...(conversation.clearRevision ? { clear_revision: conversation.clearRevision } : {}),
        title: conversation.title,
        messages: accountMessages(conversation.messages.filter(isTranscriptMessage)),
        created_at: conversation.createdAt,
      };
      const code = historyLimit(draft.messages);
      if (code) throw new APIError('Account history limit exceeded', { code, retryable: false });
      const result = await ChatAPI.upsertSavedConversation(draft, revision, { signal });
      if (!result.success || !saveMatches(draft, revision, result.conversation)) {
        throw new APIError('Saved transcript differs from the submission', { code: 'save_mismatch', retryable: false });
      }
      return result;
    };

    try {
      const result = await upsert(snapshot, snapshot.cloudRevision ?? 0);
      if (cloudSyncPausedRef.current || signal.aborted) return false;
      const saved = await syncMetadataAfterSave(snapshot, result.conversation, signal);
      if (cloudSyncPausedRef.current || signal.aborted) return false;
      recordCloudSave(saved, snapshot, submittedVersion);
      return true;
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) return false;
      if (error instanceof APIError && error.code === 'conversation_deleted') {
        // The server's owner-scoped deletion guard is authoritative even for a
        // stale device copy that lost its last known cloud revision metadata.
        removeRemotelyDeletedConversation(conversationId, true, true);
        return true;
      }
      let failure = error;
      if (error instanceof APIError && (error.code === 'revision_conflict'
        || error.code === 'conversation_cleared' || error.code === 'clear_pending')) {
        try {
          const { conversation: remote } = await ChatAPI.getSavedConversation(conversationId, { signal });
          if (cloudSyncPausedRef.current || signal.aborted) return false;
          const latestLocal = conversationsRef.current[conversationId];
          const combined = latestLocal && mergeSavedRecord(remote, latestLocal, !!metadataDesiredStateRef.current[conversationId]);
          applyCloudWinner(remote);
          if (combined && saveWarning(combined)) return false;
          if (!combined || combined.cloudSyncedLocalUpdatedAt === combined.updatedAt || remote.clear_pending) {
            if (remote.clear_pending) setCloudRefreshGeneration(value => value + 1);
            return !remote.clear_pending;
          }
          const retried = await upsert(combined, remote.revision);
          if (cloudSyncPausedRef.current || signal.aborted) return false;
          const saved = await syncMetadataAfterSave(latestLocal, retried.conversation, signal);
          if (cloudSyncPausedRef.current || signal.aborted) return false;
          recordCloudSave(saved, combined, submittedVersion);
          return true;
        } catch (conflictError) {
          failure = conflictError;
          if (missingSavedChat(conflictError)) {
            // The conflict proved a cloud record existed; a following 404 is a
            // concurrent deletion, not permission to recreate that record.
            if (removeRemotelyDeletedConversation(conversationId, true, true)) return true;
          }
        }
      }
      if (signal.aborted || cloudSyncPausedRef.current) return false;
      const code = failure instanceof APIError ? failure.code : undefined;
      if (isSaveIssue(code)) {
        setConversations(previous => {
          const current = previous[conversationId];
          if (!current || current.updatedAt !== submitted.updatedAt || !sameTranscript(submitted, current)) return previous;
          const next = { ...previous, [conversationId]: { ...current, saveIssue: { code, updatedAt: submitted.updatedAt } } };
          conversationsRef.current = next;
          return next;
        });
        setCloudStatus('error');
        reportCloudFailure(code);
        return false;
      }
      setCloudStatus('error');
      setCloudError(HISTORY_RETRY);
      setCloudErrorAction('retry');
      reportCloudFailure(telemetryErrorCode(failure));
      return false;
    }
  }, [applyCloudWinner, isGuest, recordCloudSave, removeRemotelyDeletedConversation, reportCloudFailure, syncMetadataAfterSave]);

  const deleteCloudConversation = useCallback(async (conversation: Conversation) => {
    if (isGuest || !conversation.cloudRevision) return;
    const controller = cloudSyncAbortRef.current?.signal.aborted === false
      ? cloudSyncAbortRef.current
      : new AbortController();
    cloudSyncAbortRef.current = controller;
    try {
      await ChatAPI.deleteSavedConversation(conversation.id, conversation.cloudRevision, { signal: controller.signal });
    } catch (error) {
      if (missingSavedChat(error)) return;
      if (error instanceof APIError && error.code === 'revision_conflict') {
        try {
          const { conversation: remote } = await ChatAPI.getSavedConversation(conversation.id, { signal: controller.signal });
          await ChatAPI.deleteSavedConversation(conversation.id, remote.revision, { signal: controller.signal });
          return;
        } catch { /* retry from the tombstone during the next bootstrap */ }
      }
      setCloudStatus('error');
      setCloudError('Cloud deletion will retry when history reloads.');
      setCloudErrorAction('retry');
    }
  }, [isGuest]);

  const updateMessage = useCallback((conversationId: string, id: string, update: Partial<Message>) => {
    updateConversationById(conversationId, conversation => ({
      messages: conversation.messages.map(message => message.id === id ? { ...message, ...update } : message),
    }));
  }, [updateConversationById]);

  const cancelStreamingFrame = useCallback(() => {
    if (streamingFrameRef.current !== null) {
      cancelAnimationFrame(streamingFrameRef.current);
      streamingFrameRef.current = null;
    }
  }, []);

  const clearActiveTurn = useCallback((requestId: string) => {
    if (activeTurnRef.current?.requestId !== requestId) return false;
    activeTurnRef.current = null;
    cancelStreamingFrame();
    setActiveRequestId(null);
    streamingStore.set(INITIAL_STREAMING_SNAPSHOT);
    return true;
  }, [cancelStreamingFrame, streamingStore]);

  const abortActiveTurn = useCallback((persistPartial: boolean) => {
    const turn = activeTurnRef.current;
    if (!turn) return;
    if (turn.comparing) reportClientEvent('comparison', { eventId: turn.turnId, outcome: 'sources_cancelled' });
    reportChatLifecycle('chat_stopped', {
      eventId: turn.turnId,
      durationMs: performance.now() - turn.startedAt,
      outcome: persistPartial ? 'user' : 'discarded',
    });
    activeTurnRef.current = null;
    turn.controller.abort();
    cancelStreamingFrame();
    if (conversationsRef.current[turn.conversationId]) {
      // The server may have consumed this turn; resync it next time.
      if (persistPartial && (turn.partialText.trim() || !turn.rollbackMessages)) {
        updateConversationById(turn.conversationId, conversation => ({
          needsServerResync: true,
          messages: [...conversation.messages, unfinishedAnswer(turn)],
        }));
      } else if (turn.rollbackMessages) {
        // A branch operation aborted before any output: restore the original
        // branch rather than leaving it truncated (the contract for
        // edit/regenerate/retry).
        updateConversationById(turn.conversationId, conversation => undoTurn(conversation, turn));
      } else {
        updateConversationById(turn.conversationId, () => ({ needsServerResync: true }));
      }
    }
    setActiveRequestId(null);
    streamingStore.set(INITIAL_STREAMING_SNAPSHOT);
    if (persistPartial && turn.activities.some(activity => activity.label === 'Working in managed Windows')) {
      setErrorMessage('The response stream stopped. The Windows task may still be running. Ask for its status or cancellation before starting it again.');
    }
    stopAudioIfLoaded();
    setSpeakingMessageId(null);
  }, [cancelStreamingFrame, streamingStore, updateConversationById]);

  /** The Stop button: the browser still delivers the last words it heard. */
  const finishListening = useCallback(() => {
    keepListeningRef.current = false;
    try { speechRecognitionRef.current?.stop(); } catch { /* browser already stopped */ }
    setIsListening(false);
  }, []);

  /** Sending or leaving the chat: nothing heard after this may be written. */
  const stopListening = useCallback(() => {
    keepListeningRef.current = false;
    if (dictationChatRef.current !== null) {
      dictationChatRef.current = null;
      try { speechRecognitionRef.current?.abort(); } catch { /* browser already stopped */ }
    }
    setIsListening(false);
  }, []);

  const createAndSelectConversation = useCallback((options: { recoveredDraft?: string; empty?: boolean } = {}) => {
    const { recoveredDraft, empty } = options;
    cloudInitialSelectionResolvedRef.current = true;
    const previousId = currentConversationIdRef.current;
    const replace = empty || recoveredDraft !== undefined || conversationsRef.current[previousId]?.composerOnly;
    const id = generateConversationId();
    const conversation = empty ? emptyComposer(id, welcomeMessage) : createNewConversation(id, welcomeMessage);
    if (recoveredDraft) {
      conversation.draft = recoveredDraft;
      conversation.draftUpdatedAt = Date.now();
      const deferred = recoveryRef.current?.conversation.id === currentConversationIdRef.current;
      recoveryRef.current = { conversation, deferred };
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
      draftEditPendingRef.current = false;
    }
    setConversations(previous => {
      const cap = recoveredDraft === undefined ? enforceCapWithLocalTrim : enforceConversationCap;
      const next = cap({ ...withoutComposer(previous, previousId), [id]: conversation }, id);
      conversationsRef.current = next;
      return next;
    });
    currentConversationIdRef.current = id;
    setCurrentConversationId(id);
    inputRef.current = recoveredDraft ?? '';
    setInput(inputRef.current);
    setErrorMessage(recoveredDraft === undefined ? ''
      : 'Another tab removed this chat from device history. A new chat is open. Check your draft and reattach any files before sending.');
    stopAudioIfLoaded();
    setSpeakingMessageId(null);
    setShowExamples(true);
    setAutoFollow(true);
    writeConversationUrl(empty ? null : id, replace ? 'replace' : 'push');
  }, [enforceCapWithLocalTrim, setInput, welcomeMessage]);

  const handleNewConversation = useCallback(() => {
    stopListening();
    abortActiveTurn(true);
    cancelPendingCaptcha();
    createAndSelectConversation();
    reportClientEvent('conversation_created', { outcome: 'new' });
  }, [abortActiveTurn, cancelPendingCaptcha, createAndSelectConversation, stopListening]);

  const handleSelectConversation = useCallback((conversationId: string, updateUrl = true, incoming?: Conversation) => {
    cloudInitialSelectionResolvedRef.current = true;
    setSearchTarget(undefined);
    if (conversationId === currentConversationIdRef.current) {
      setDrawerOpen(false);
      if (updateUrl) writeConversationUrl(conversationId, 'replace');
      return;
    }
    stopListening();
    abortActiveTurn(true);
    cancelPendingCaptcha();
    flushPendingDraftsToState();
    stopAudioIfLoaded();
    setSpeakingMessageId(null);
    const previousId = currentConversationIdRef.current;
    if (conversationsRef.current[previousId]?.composerOnly) {
      setConversations(previous => withoutComposer(previous, previousId));
    }
    currentConversationIdRef.current = conversationId;
    const selected = conversationsRef.current[conversationId] ?? incoming;
    setHydratedConversationId(null);
    setOpeningMessageId(pendingMessageTargetRef.current ?? scrollPositionsRef.current[conversationId]?.[0]);
    setCurrentConversationId(conversationId);
    setAnnouncement(`${selected?.title ?? 'Conversation'} selected. ${selected?.messages.length ?? 0} messages.`);
    const selectedDraft = pendingDraftsRef.current[conversationId]?.draft ?? selected?.draft ?? '';
    inputRef.current = selectedDraft;
    setInput(selectedDraft);
    setErrorMessage('');
    setDrawerOpen(false);
    setShowExamples(false);
    setAutoFollow(true);
    if (updateUrl) writeConversationUrl(conversationId, 'push');
    reportClientEvent('conversation_opened', {
      outcome: updateUrl ? 'history' : 'navigation',
      value: selected?.messages.length,
    });
  }, [abortActiveTurn, cancelPendingCaptcha, flushPendingDraftsToState, setInput, stopListening]);

  const selectAfterDeletion = useCallback((survivor?: Conversation) => {
    pendingMessageTargetRef.current = null;
    if (survivor) {
      handleSelectConversation(survivor.id, false, survivor);
      writeConversationUrl(survivor.id, 'replace');
    } else {
      stopListening();
      stopAudioIfLoaded();
      setSearchTarget(undefined);
      setDrawerOpen(false);
      createAndSelectConversation({ empty: true });
    }
  }, [createAndSelectConversation, handleSelectConversation, stopListening]);

  const openSearchMatches = useCallback((conversationId: string, ids: string[], index = 0) => {
    const messageId = ids[index];
    const chat = conversationsRef.current[conversationId];
    if (!chat?.messages.some(message => message.id === messageId)) {
      setSearchTarget(undefined);
      setAnnouncement('That search result is no longer available.');
      return;
    }
    pendingMessageTargetRef.current = messageId;
    // The match can be outside the rows that a chat still being opened has.
    if (conversationId === currentConversationIdRef.current) setHydratedConversationId(conversationId);
    handleSelectConversation(conversationId);
    setSearchTarget({ conversationId, ids, index });
    setAnnouncement(`Matching message ${index + 1} of ${ids.length}`);
  }, [handleSelectConversation]);

  /** Open only an approach that is still in the current, identity-scoped history. */
  const openRelatedApproach = useCallback((conversationId: string, messageId?: string) => {
    const destination = conversationsRef.current[conversationId];
    if (!destination) {
      setErrorMessage('That approach is no longer available in this history.');
      return;
    }
    // An edited or regenerated fork may omit the fork-point message. Only
    // request an anchor when the destination really contains it; otherwise a
    // stale target could unexpectedly focus a later conversation.
    pendingMessageTargetRef.current = messageId && destination.messages.some(message => message.id === messageId)
      ? messageId
      : null;
    pendingApproachFocusRef.current = conversationId !== currentConversationIdRef.current ? conversationId : null;
    handleSelectConversation(conversationId);
  }, [handleSelectConversation]);

  const applyConversationMetadata = useCallback((
    conversationId: string,
    changes: { pinned?: boolean; archived?: boolean },
    serverState?: SavedConversationSummary,
  ) => {
    setConversations(previous => {
      const conversation = previous[conversationId];
      if (!conversation) return previous;
      const nextConversation: Conversation = {
        ...conversation,
        metadataUpdatedAt: Date.now(),
        ...(serverState ? savedMetadata(serverState) : {}),
        ...('pinned' in changes ? {
          pinnedAt: changes.pinned ? (serverState?.pinned_at ?? conversation.pinnedAt ?? Date.now()) : undefined,
        } : {}),
        ...('archived' in changes ? {
          archivedAt: changes.archived ? (serverState?.archived_at ?? conversation.archivedAt ?? Date.now()) : undefined,
        } : {}),
      };
      const next = { ...previous, [conversationId]: nextConversation };
      conversationsRef.current = next;
      return next;
    });
  }, []);

  const updateConversationLibraryState = useCallback(async (
    conversationId: string,
    changes: { pinned?: boolean; archived?: boolean },
    batch?: ReadonlySet<string>,
  ) => {
    const before = conversationsRef.current[conversationId];
    if (!before) return;
    if (!before.cloudRevision && activeClear.current?.id === conversationId) {
      setAnnouncement('Wait for messages to finish clearing before organizing this chat.');
      return;
    }
    if (activeTurnRef.current?.conversationId === conversationId) {
      setAnnouncement('Stop the current response before moving this chat.');
      return;
    }

    const generation = (metadataRequestGenerationRef.current[conversationId] ?? 0) + 1;
    metadataRequestGenerationRef.current[conversationId] = generation;
    const pending = metadataDesiredStateRef.current[conversationId];
    metadataDesiredStateRef.current[conversationId] = {
      generation,
      changes: { ...(pending?.changes ?? {}), ...changes },
      pinned: changes.pinned ?? pending?.pinned ?? Boolean(before.pinnedAt),
      archived: changes.archived ?? pending?.archived ?? Boolean(before.archivedAt),
    };
    applyConversationMetadata(conversationId, changes);

    if (changes.archived && conversationId === currentConversationIdRef.current) {
      const nextActive = newestActive(conversationsRef.current, id => id === conversationId || Boolean(batch?.has(id)));
      if (nextActive) handleSelectConversation(nextActive.id);
      else createAndSelectConversation({ empty: true });
    }

    if (isGuest || before.cloudRevision === undefined) {
      delete metadataDesiredStateRef.current[conversationId];
      setAnnouncement(changes.archived === true ? 'Chat archived on this device.'
        : changes.archived === false ? 'Chat restored.'
          : changes.pinned ? 'Chat pinned.' : 'Chat unpinned.');
      return;
    }

    if (!metadataConfirmedStateRef.current[conversationId]) {
      metadataConfirmedStateRef.current[conversationId] = {
        pinnedAt: before.pinnedAt,
        archivedAt: before.archivedAt,
        metadataRevision: before.metadataRevision ?? 0,
      };
    }
    // One worker owns a conversation's metadata revision. Later pin/archive
    // clicks only update the aggregate desired state; the worker loops until
    // the server reflects that complete state, so cross-field actions cannot
    // race each other at the same revision.
    if (metadataSyncInFlightRef.current[conversationId]) return;
    metadataSyncInFlightRef.current[conversationId] = true;

    if (!metadataAbortRef.current || metadataAbortRef.current.signal.aborted) {
      metadataAbortRef.current = new AbortController();
    }
    const signal = metadataAbortRef.current.signal;

    try {
      while (metadataDesiredStateRef.current[conversationId] && !signal.aborted) {
        const target = metadataDesiredStateRef.current[conversationId]!;
        const current = conversationsRef.current[conversationId];
        if (!current || current.cloudRevision === undefined) {
          delete metadataDesiredStateRef.current[conversationId];
          break;
        }

        let result;
        try {
          result = await ChatAPI.setSavedConversationState(
            conversationId,
            current.metadataRevision ?? 0,
            target.changes,
            { signal },
          );
        } catch (error) {
          if (!(error instanceof APIError) || error.code !== 'metadata_revision_conflict') throw error;
          const latest = await ChatAPI.getSavedConversation(conversationId, { signal });
          metadataConfirmedStateRef.current[conversationId] = {
            pinnedAt: latest.conversation.pinned_at ?? undefined,
            archivedAt: latest.conversation.archived_at ?? undefined,
            metadataRevision: latest.conversation.metadata_revision,
          };
          const latestDesired = metadataDesiredStateRef.current[conversationId];
          applyConversationMetadata(
            conversationId,
            latestDesired?.changes ?? {},
            latest.conversation,
          );
          // A newer click that arrived during conflict hydration owns the
          // next write. Do not commit the stale target before looping to it.
          if (!latestDesired || latestDesired.generation !== target.generation) continue;
          result = await ChatAPI.setSavedConversationState(
            conversationId,
            latest.conversation.metadata_revision,
            target.changes,
            { signal },
          );
        }

        metadataConfirmedStateRef.current[conversationId] = {
          pinnedAt: result.conversation.pinned_at ?? undefined,
          archivedAt: result.conversation.archived_at ?? undefined,
          metadataRevision: result.conversation.metadata_revision,
        };
        const latestDesired = metadataDesiredStateRef.current[conversationId];
        applyConversationMetadata(
          conversationId,
          latestDesired?.changes ?? {},
          result.conversation,
        );

        if (!latestDesired || latestDesired.generation !== target.generation) continue;
        delete metadataDesiredStateRef.current[conversationId];
        delete metadataConfirmedStateRef.current[conversationId];
        setAnnouncement('archived' in target.changes
          ? target.archived ? 'Chat archived and synced.' : 'Chat restored and synced.'
          : target.pinned ? 'Chat pinned and synced.' : 'Chat unpinned and synced.');
      }
    } catch (error) {
      // A quiesce (delete-all, sign-out, offline pivot) aborts this worker on
      // purpose: drop all bookkeeping silently. Restoring "confirmed" state
      // or surfacing an error here would fight the very wipe that aborted us.
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return;
      }
      const confirmed = metadataConfirmedStateRef.current[conversationId];
      delete metadataDesiredStateRef.current[conversationId];
      delete metadataConfirmedStateRef.current[conversationId];
      setConversations(previous => {
        const current = previous[conversationId];
        if (!current || !confirmed) return previous;
        const restored = {
          ...current,
          pinnedAt: confirmed.pinnedAt,
          archivedAt: confirmed.archivedAt,
          metadataRevision: confirmed.metadataRevision,
          metadataUpdatedAt: Date.now(),
        };
        const next = { ...previous, [conversationId]: restored };
        conversationsRef.current = next;
        return next;
      });
      setErrorMessage(error instanceof APIError && error.code === 'not_found'
        ? 'That saved chat no longer exists on your account. Refresh history to reconcile this device.'
        : 'The history change could not be synced. Check your connection and try again.');
    } finally {
      metadataSyncInFlightRef.current[conversationId] = false;
    }
  }, [applyConversationMetadata, createAndSelectConversation, handleSelectConversation, isGuest]);

  const handlePinConversation = useCallback((conversationId: string, pinned: boolean) => {
    void updateConversationLibraryState(conversationId, { pinned });
  }, [updateConversationLibraryState]);

  const handleArchiveConversation = useCallback((conversationId: string, archived: boolean) => {
    void updateConversationLibraryState(conversationId, { archived });
  }, [updateConversationLibraryState]);

  const handleBulkArchive = useCallback((conversationIds: readonly string[]) => {
    // Archive the open chat first and skip the rest of the batch when choosing
    // what to show next, so the view moves once and without waiting.
    const batch = new Set(conversationIds);
    const current = currentConversationIdRef.current;
    const ordered = batch.has(current) ? [current, ...conversationIds.filter(id => id !== current)] : conversationIds;
    void settleLimited(ordered.map(id => () => updateConversationLibraryState(id, { archived: true }, batch)));
  }, [updateConversationLibraryState]);

  const handleBulkRestore = useCallback((conversationIds: readonly string[]) => {
    void settleLimited(conversationIds.map(id => () => updateConversationLibraryState(id, { archived: false })));
  }, [updateConversationLibraryState]);

  const requestBulkDelete = useCallback((conversationIds: readonly string[]) => {
    setBulkDeleteConversationIds([...conversationIds]);
  }, []);

  const requestBulkExport = useCallback((conversationIds: readonly string[]) => {
    setExportCollectionIds([...conversationIds]);
  }, []);

  const retryPendingDeletions = useCallback(() => {
    for (const conversationId of Object.keys(pendingDeletionsRef.current)) {
      if (explicitDeletionsRef.current[conversationId] === undefined) continue;
      if ((pendingDeletionRetryAtRef.current[conversationId] ?? 0) > Date.now()) continue;
      void ChatAPI.deleteConversation(conversationId).then(() => {
        tombstonesRef.current = {
          ...tombstonesRef.current,
          [conversationId]: Math.max(
            Date.now(),
            (pendingDeletionsRef.current[conversationId] ?? 0) + 1,
          ),
        };
        const next = { ...pendingDeletionsRef.current };
        delete next[conversationId];
        pendingDeletionsRef.current = next;
        delete pendingDeletionRetryAtRef.current[conversationId];
        persistStore();
      }).catch((error: unknown) => {
        if (error instanceof APIError && error.retryAfterMs !== undefined) {
          pendingDeletionRetryAtRef.current[conversationId] = Date.now() + error.retryAfterMs;
        }
        // Still pending; the next retry pass picks it up.
      });
    }
  }, [persistStore]);

  useEffect(() => {
    retryPendingDeletions();
    const interval = setInterval(retryPendingDeletions, PENDING_DELETION_RETRY_MS);
    return () => clearInterval(interval);
  }, [retryPendingDeletions]);

  const handleDeleteConversation = useCallback((conversationId: string) => {
    writeStage(stageKey(userId, conversationId), []);
    const deletedConversation = conversationsRef.current[conversationId];
    if (deletedConversation) void deleteCloudConversation(deletedConversation);
    const pendingAttachments = composerAttachmentsRef.current[conversationId] ?? [];
    if (pendingAttachments.length) {
      setComposerAttachments(previous => {
        const next = { ...previous };
        delete next[conversationId];
        composerAttachmentsRef.current = next;
        return next;
      });
      for (const attachment of pendingAttachments) {
        void ChatAPI.deleteChatAttachment(attachment.id).catch(() => {
          // Support-linked handles remain owned by their case; every other
          // failed cleanup is still covered by server expiry/pruning.
        });
      }
    }
    if (activeTurnRef.current?.conversationId === conversationId) abortActiveTurn(false);
    if (pendingCaptchaRef.current?.params.conversationId === conversationId) cancelPendingCaptcha();

    // Tombstone first: the deletion must win across tabs even if another
    // tab writes this conversation again before seeing our update.
    const deletedAt = Date.now();
    explicitDeletionsRef.current = { ...explicitDeletionsRef.current, [conversationId]: deletedAt };
    tombstonesRef.current = { ...tombstonesRef.current, [conversationId]: deletedAt };
    pendingDeletionsRef.current = { ...pendingDeletionsRef.current, [conversationId]: deletedAt };
    if (scrollPositionsRef.current[conversationId] !== undefined) {
      const nextScrollPositions = { ...scrollPositionsRef.current };
      delete nextScrollPositions[conversationId];
      scrollPositionsRef.current = nextScrollPositions;
      persistScrollPositions();
    }
    setConversations(previous => {
      const next = { ...previous };
      delete next[conversationId];
      return next;
    });
    void ChatAPI.deleteConversation(conversationId).then(() => {
      tombstonesRef.current = {
        ...tombstonesRef.current,
        [conversationId]: Math.max(
          Date.now(),
          (pendingDeletionsRef.current[conversationId] ?? 0) + 1,
        ),
      };
      const next = { ...pendingDeletionsRef.current };
      delete next[conversationId];
      pendingDeletionsRef.current = next;
      delete pendingDeletionRetryAtRef.current[conversationId];
      persistStore();
    }).catch(error => {
      if (error instanceof APIError && error.retryAfterMs !== undefined) {
        pendingDeletionRetryAtRef.current[conversationId] = Date.now() + error.retryAfterMs;
      }
      if (import.meta.env.DEV) console.error('Failed to delete server conversation; will retry:', error);
    });
  }, [abortActiveTurn, cancelPendingCaptcha, deleteCloudConversation, persistScrollPositions, persistStore, userId]);

  const deleteConversations = useCallback((ids: readonly string[]) => {
    // Pick once for the whole batch. React may defer the row removals until
    // after the handler returns, so exclude every confirmed ID explicitly.
    const removed = new Set(ids);
    const active = removed.has(currentConversationIdRef.current);
    const survivor = active ? newestActive(conversationsRef.current, id => removed.has(id)) : undefined;
    for (const id of removed) {
      delete pendingDraftsRef.current[id];
      handleDeleteConversation(id);
    }
    if (active) selectAfterDeletion(survivor);
  }, [handleDeleteConversation, selectAfterDeletion]);

  const requestRenameConversation = useCallback((conversationId: string) => {
    const conversation = conversationsRef.current[conversationId];
    if (!conversation) return;
    setRenameConversationId(conversationId);
    setRenameTitle(conversation.title);
  }, []);

  const confirmRenameConversation = useCallback(() => {
    if (!renameConversationId) return;
    const title = transcriptTitle(renameTitle);
    if (!title) return;
    setConversations(previous => {
      const conversation = previous[renameConversationId];
      if (!conversation || conversation.title === title) return previous;
      const next = {
        ...previous,
        [renameConversationId]: { ...conversation, title, updatedAt: Math.max(Date.now(), conversation.updatedAt + 1) },
      };
      conversationsRef.current = next;
      return next;
    });
    setAnnouncement(`Conversation renamed to ${title}.`);
    setRenameConversationId(null);
    reportClientEvent('conversation_renamed', { outcome: 'manual' });
  }, [renameConversationId, renameTitle]);

  const requestDeleteConversation = useCallback((conversationId: string) => {
    if (conversationsRef.current[conversationId]) setDeleteConversationId(conversationId);
  }, []);

  const confirmDeleteConversation = useCallback(() => {
    if (!deleteConversationId) return;
    setDeleteConversationId(null);
    if (!conversationsRef.current[deleteConversationId]) return;
    deleteConversations([deleteConversationId]);
    setAnnouncement('Conversation deleted.');
    reportClientEvent('conversation_deleted', { outcome: 'single' });
  }, [deleteConversationId, deleteConversations]);

  const confirmBulkDelete = useCallback(() => {
    const ids = bulkDeleteConversationIds.filter(id => conversationsRef.current[id]);
    deleteConversations(ids);
    setBulkDeleteConversationIds([]);
    if (ids.length) {
      setAnnouncement(`${ids.length} ${ids.length === 1 ? 'conversation' : 'conversations'} deleted.`);
      reportClientEvent('conversation_deleted', { outcome: 'bulk', value: ids.length });
    }
  }, [bulkDeleteConversationIds, deleteConversations]);

  const quiesceCloudSync = useCallback(() => {
    forkControllerRef.current?.abort();
    cloudSyncPausedRef.current = true;
    setCloudSyncPaused(true);
    setCloudReady(false);
    cloudBootstrapAbortRef.current?.abort();
    cloudBootstrapAbortRef.current = null;
    cloudSyncAbortRef.current?.abort();
    cloudSyncAbortRef.current = null;
    // The metadata worker's requests carry their own controller: an in-flight
    // pin/archive write that landed after a server-side wipe used to
    // resurrect metadata for deleted conversations (or 404 into spurious
    // sync-failure noise). Drop its desired/confirmed state with it.
    metadataAbortRef.current?.abort();
    metadataAbortRef.current = null;
    metadataDesiredStateRef.current = {};
    metadataConfirmedStateRef.current = {};
    metadataRequestGenerationRef.current = {};
    metadataSyncInFlightRef.current = {};
    cloudSyncLoopRef.current = false;
    if (cloudSyncTimerRef.current !== null) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }
  }, []);

  const resumeCloudSync = useCallback(() => {
    cloudSyncPausedRef.current = false;
    setCloudReady(false);
    setCloudStatus(isOnlineRef.current ? 'loading' : 'offline');
    setCloudSyncPaused(false);
  }, []);

  /**
   * The account-data dialog invokes this only after the server has atomically
   * deleted the member-owned chat product records. Empty the browser history
   * and tombstone every prior id so another open tab cannot merge deleted
   * history back into this one.
   */
  const handleDeleteAllSavedDataSucceeded = useCallback(async (response: { workspace_generation?: string }) => {
    if (response?.workspace_generation) {
      setCapabilities(old => old && { ...old, workspace_generation: response.workspace_generation });
    }
    stopListening();
    abortActiveTurn(false);
    cancelPendingCaptcha();
    stopAudioIfLoaded();

    // Defense in depth: the dialog already quiesces before the server request,
    // but keep the guard asserted throughout the irreversible local reset.
    quiesceCloudSync();

    const keys = storageKeys(userId);
    const diskStores: Array<ReturnType<typeof parseStore>> = [];
    try {
      // An older tab, or a full disk, can leave the v4 history in place.
      for (const key of [keys.store, keys.legacyStoreV4]) diskStores.push(parseStore(localStorage.getItem(key)));
      // Saving merges the v4 history into what it writes. Remove it first.
      localStorage.removeItem(keys.legacyStoreV4);
      localStorage.removeItem(keys.legacyCurrentV4);
      clearAccountStages(userId);
    } catch {
      throw new Error('Browser storage could not be cleared.');
    }
    const deletedAt = Date.now();
    const tombstones = { ...tombstonesRef.current };
    const knownConversationIds = new Set([
      ...Object.keys(conversationsRef.current),
      ...Object.keys(pendingDeletionsRef.current),
      ...diskStores.flatMap(store => store
        ? [...Object.keys(store.conversations), ...Object.keys(store.pendingServerDeletions)]
        : []),
    ]);
    for (const conversationId of knownConversationIds) {
      const pendingAt = Math.max(
        pendingDeletionsRef.current[conversationId] ?? 0,
        ...diskStores.map(store => store?.pendingServerDeletions[conversationId] ?? 0),
      );
      tombstones[conversationId] = Math.max(
        deletedAt,
        pendingAt + 1,
      );
    }

    const conversationId = generateConversationId();
    const freshConversation = emptyComposer(conversationId, welcomeMessage);
    const nextConversations: ConversationMap = { [conversationId]: freshConversation };

    tombstonesRef.current = tombstones;
    // Product deletion is confirmed. Do not turn it into hidden immediate
    // provider deletion calls: provider mappings retain their documented,
    // separate 30-day cleanup lifecycle.
    pendingDeletionsRef.current = {};
    pendingDeletionRetryAtRef.current = {};
    conversationsRef.current = nextConversations;
    currentConversationIdRef.current = conversationId;
    requestedConversationIdRef.current = conversationId;
    inputRef.current = '';
    composerAttachmentsRef.current = {};
    attachmentBusyRef.current = false;
    scrollPositionsRef.current = {};

    setConversations(nextConversations);
    setCurrentConversationId(conversationId);
    setInput('');
    setComposerAttachments({});
    setAttachmentBusy(false);
    setFeedbackByMessage({});
    setFeedbackPending({});
    streamingStore.set(INITIAL_STREAMING_SNAPSHOT);
    setActiveRequestId(null);
    setSpeakingMessageId(null);
    setRenameConversationId(null);
    setDeleteConversationId(null);
    setShareLinksOpen(false);
    setPreferencesOpen(false);
    setDrawerOpen(false);
    setChatMenuAnchor(null);
    setErrorMessage('');
    setShowExamples(true);
    setAutoFollow(true);
    setCloudError('');
    setCloudErrorAction(null);
    writeConversationUrl(null, 'replace');

    // Persist the deletion markers synchronously. This both clears
    // the current browser and broadcasts the deletion to other open tabs.
    const result = saveStore(userId, {
      version: 5,
      conversations: {},
      tombstones,
      explicitDeletions: explicitDeletionsRef.current,
      pendingServerDeletions: {},
      trimmed: {},
    }, conversationId);
    try {
      // The quarantine holds a raw copy of an earlier unreadable envelope
      // (plaintext history); "deleted from this browser" must include it (#8).
      localStorage.removeItem(keys.corrupt);
      localStorage.removeItem(keys.legacyStoreV3);
      localStorage.removeItem(keys.legacyCurrentV3);
      localStorage.removeItem(keys.legacyConversations);
      localStorage.removeItem(keys.legacyCurrent);
      localStorage.removeItem(cloudBootstrapStorageKey(userId));
      localStorage.removeItem(scrollStorageKey(userId));
    } catch {
      throw new Error('Browser storage could not be cleared.');
    }
    if (!result.persisted) {
      throw new Error('Browser storage could not be cleared.');
    }

    setAnnouncement('Saved AI chat data was deleted. History is empty.');
  }, [abortActiveTurn, cancelPendingCaptcha, quiesceCloudSync, setInput, stopListening, streamingStore, userId, welcomeMessage]);

  /**
   * Member bootstrap: hydrate the newest cloud records, resolve each local/cloud
   * pair by its content clock, and upload pre-existing local history once.
   */
  useEffect(() => {
    if (isGuest || cloudSyncPaused) return;
    const initialHydration = !cloudInitialSelectionResolvedRef.current;
    const controller = new AbortController();
    cloudBootstrapAbortRef.current?.abort();
    cloudBootstrapAbortRef.current = controller;
    if (!initialHydration) {
      if (cloudSyncTimerRef.current !== null) {
        window.clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
      cloudSyncAbortRef.current?.abort();
      cloudSyncAbortRef.current = null;
      cloudSyncLoopRef.current = false;
    }
    let active = true;

    void (async () => {
      setCloudReady(false);
      setCloudStatus(isOnlineRef.current ? 'loading' : 'offline');
      if (!isOnlineRef.current) {
        setCloudReady(true);
        return;
      }
      try {
        const summaries: Awaited<ReturnType<typeof ChatAPI.listSavedConversations>>['conversations'] = [];
        let cursor: string | undefined;
        do {
          const page = await ChatAPI.listSavedConversations({
            limit: Math.min(50, MAX_CLOUD_CONVERSATIONS - summaries.length),
            ...(cursor ? { cursor } : {}),
            includeArchived: true,
            signal: controller.signal,
          });
          if (!active || controller.signal.aborted) return;
          if (page.next_cursor && (!page.conversations.length || page.next_cursor === cursor)) {
            throw new Error('Cloud history pagination did not advance');
          }
          summaries.push(...page.conversations);
          cursor = page.next_cursor ?? undefined;
        } while (cursor && summaries.length < MAX_CLOUD_CONVERSATIONS);

        // Only infer remote deletion from a complete inventory. A local chat
        // with no cloud revision is an unsynced device record and must survive.
        if (!cursor) {
          const serverIds = new Set(summaries.map(summary => summary.id));
          for (const local of Object.values(conversationsRef.current)) {
            if (local.cloudRevision !== undefined && !serverIds.has(local.id)) {
              removeRemotelyDeletedConversation(local.id, false);
            }
          }
        }

        const tombstoned = summaries.filter(summary => explicitDeletionsRef.current[summary.id] !== undefined);
        const tombstoneResults = await settleLimited(tombstoned.map(summary => async () => {
          try {
            await ChatAPI.deleteSavedConversation(summary.id, summary.revision, { signal: controller.signal });
          } catch (error) {
            if (missingSavedChat(error)) return;
            if (!(error instanceof APIError) || error.code !== 'revision_conflict') throw error;
            try {
              const latest = await ChatAPI.getSavedConversation(summary.id, { signal: controller.signal });
              await ChatAPI.deleteSavedConversation(summary.id, latest.conversation.revision, { signal: controller.signal });
            } catch (conflictError) {
              if (missingSavedChat(conflictError)) return;
              throw conflictError;
            }
          }
        }), controller.signal);
        const tombstoneDeleteFailed = tombstoneResults.some(result => result.status === 'rejected');

        if (!active || controller.signal.aborted) return;
        const resolving = initialHydration && !cloudInitialSelectionResolvedRef.current;
        const requestedId = resolving ? requestedConversationIdRef.current : null;
        const newest = resolving && initialChatState.createdFallback
          ? summaries.filter(row => !row.archived_at && tombstonesRef.current[row.id] === undefined)
            .sort((a, b) => b.updated_at - a.updated_at)[0]
          : undefined;
        const priorityId = requestedId ?? newest?.id ?? currentConversationIdRef.current;
        const cached: SavedConversationSummary[] = [];
        const detailIds: string[] = [];
        for (const summary of summaries) {
          const id = summary.id;
          if (tombstonesRef.current[id] !== undefined) continue;
          if (!metadataDesiredStateRef.current[id] && matchesSavedSummary(conversationsRef.current[id], summary)) {
            cached.push(summary);
          } else if (id === priorityId) detailIds.unshift(id);
          else detailIds.push(id);
        }
        if (requestedId && tombstonesRef.current[requestedId] === undefined
          && !summaries.some(summary => summary.id === requestedId)) {
          detailIds.unshift(requestedId);
        }
        const readAt = Date.now();
        const inFlight = (id: string) => activeTurnRef.current?.conversationId === id || activeClear.current?.id === id
          || pendingCaptchaRef.current?.params.conversationId === id;
        const applyDetails = (records: SavedConversation[]) => {
          // Read the current state both times. Typing, switching, attachments
          // and deletion in another tab all take precedence over a late read.
          const applyInitialSelection = initialHydration && !cloudInitialSelectionResolvedRef.current;
          let merged = { ...conversationsRef.current };
          for (const remote of records) {
            if (tombstonesRef.current[remote.id] !== undefined || inFlight(remote.id)) continue;
            merged[remote.id] = mergeSavedRecord(
              remote, merged[remote.id], !!metadataDesiredStateRef.current[remote.id], readAt,
            );
          }

          const newestCloudId = [...cached, ...records]
            .filter(({ id }) => merged[id] && !merged[id].archivedAt)
            .sort((left, right) => right.updated_at - left.updated_at)[0]?.id;
          const fallback = merged[initialChatState.currentId];
          if (applyInitialSelection && initialChatState.createdFallback && newestCloudId && fallback
            && !cloudSyncable(fallback) && !fallback.draft) {
            delete merged[initialChatState.currentId];
          }
          const selectedBeforeRefresh = currentConversationIdRef.current;
          const selectedId = applyInitialSelection
            ? requestedId && merged[requestedId]
              ? requestedId
              : initialChatState.createdFallback && newestCloudId
                ? newestCloudId
                : merged[selectedBeforeRefresh]
                  ? selectedBeforeRefresh
                  : Object.keys(merged)[0]
            : merged[selectedBeforeRefresh]
              ? selectedBeforeRefresh
              : Object.keys(merged)[0];
          if (!selectedId) throw new Error('Cloud history returned no selectable conversation');
          if (selectedId !== selectedBeforeRefresh) merged = withoutComposer(merged, selectedBeforeRefresh);
          merged = enforceCapWithLocalTrim(merged, selectedId);
          conversationsRef.current = merged;
          setConversations(merged);
          if (applyInitialSelection || selectedId !== selectedBeforeRefresh) {
            currentConversationIdRef.current = selectedId;
            setCurrentConversationId(selectedId);
            const selectedDraft = merged[selectedId]?.draft ?? '';
            inputRef.current = selectedDraft;
            setInput(selectedDraft);
            setShowExamples((merged[selectedId]?.messages.length ?? 0) <= 1);
            writeConversationUrl(merged[selectedId]?.composerOnly ? null : selectedId, 'replace');
          }
          if (applyInitialSelection) cloudInitialSelectionResolvedRef.current = true;
          return merged;
        };

        // Publish only the requested record early. The background merge
        // excludes it so a send, draft or metadata edit cannot be replayed.
        const settled = await settleLimited(detailIds.map(id => async () => {
          let { conversation } = await ChatAPI.getSavedConversation(id, { signal: controller.signal });
          if (conversation.id !== id) throw new Error('Unexpected cloud conversation');
          if (conversation.clear_pending && active && !controller.signal.aborted && !inFlight(id)) {
            try {
              ({ conversation } = await ChatAPI.clearSavedConversation({
                id, title: conversation.title, operationId: messageId('_resume'),
                expectedRevision: conversation.revision, resumeOnly: true,
              }, controller.signal));
            } catch {
              // Retain the empty authoritative copy and expose Retry even
              // when the cleanup cannot be completed on this connection.
            }
          }
          if (id === priorityId && detailIds.length > 1 && active && !controller.signal.aborted
            && tombstonesRef.current[id] === undefined && !inFlight(id)
            && (initialHydration && !cloudInitialSelectionResolvedRef.current
              ? !!requestedId || !conversation.archived_at
              : currentConversationIdRef.current === id)) {
            applyDetails([conversation]);
            return null;
          }
          return conversation;
        }), controller.signal);
        if (!active || controller.signal.aborted) return;
        let detailReadFailed = false;
        const remaining: SavedConversation[] = [];
        settled.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            if (result.value) remaining.push(result.value);
          } else if (missingSavedChat(result.reason)) {
            removeRemotelyDeletedConversation(detailIds[index], false, result.reason.code === 'conversation_deleted');
          } else detailReadFailed = true;
        });
        const merged = applyDetails(remaining);

        const cleanupPending = Object.values(merged).some(row => row.clearPending);
        let bootstrapSucceeded = !tombstoneDeleteFailed && !detailReadFailed && !cleanupPending;
        if (cleanupPending) setCloudError('Messages cleared. Provider cleanup is pending. Retry sync before sending in that chat.');
        let alreadyUploaded = false;
        try { alreadyUploaded = localStorage.getItem(cloudBootstrapStorageKey(userId)) === 'complete'; } catch { /* optional */ }
        const uploadIds = Object.values(merged)
          .filter(conversation => !inFlight(conversation.id) && cloudSyncable(conversation) && !saveWarning(conversation)
            && conversation.cloudSyncedLocalUpdatedAt !== conversation.updatedAt)
          .map(conversation => conversation.id);
        for (const conversationId of uploadIds) {
          if (!active || controller.signal.aborted) return;
          if (!inFlight(conversationId) && !await syncConversationToCloud(conversationId, controller.signal)) bootstrapSucceeded = false;
        }
        // A turn started during the restore belongs to the debounced writer.
        // Its unfinished message must never be uploaded or reported as a
        // failed deletion while the user is still waiting for an answer.
        if (!active || controller.signal.aborted) return;
        const dirtyWritesRemain = Object.values(conversationsRef.current).some(conversation => (
          cloudSyncable(conversation) && conversation.cloudSyncedLocalUpdatedAt !== conversation.updatedAt
        ));
        if (!alreadyUploaded && uploadIds.length > 0 && bootstrapSucceeded && !dirtyWritesRemain) {
          try { localStorage.setItem(cloudBootstrapStorageKey(userId), 'complete'); } catch { /* optional */ }
        }
        setCloudReady(true);
        setCloudStatus(bootstrapSucceeded ? 'synced' : 'error');
        if (bootstrapSucceeded) {
          if (!dirtyWritesRemain) reportCloudRecovery();
        } else {
          if (detailReadFailed || tombstoneDeleteFailed) {
            reportCloudFailure(detailReadFailed ? 'history_detail' : 'pending_deletion');
          }
          setCloudErrorAction('retry');
          setCloudError(previous => previous || (detailReadFailed
            ? 'Some account chats could not load. Reload to retry.'
            : tombstoneDeleteFailed
              ? 'Cloud deletion will retry when history reloads.'
              : HISTORY_RETRY));
        }
      } catch (error) {
        if (!active || controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return;
        setCloudReady(true);
        setCloudStatus('error');
        reportCloudFailure(telemetryErrorCode(error));
        const needsReload = error instanceof APIError && error.code === 'csrf_unavailable';
        setCloudErrorAction(needsReload ? 'reload' : 'retry');
        setCloudError(needsReload
          ? 'Reload to renew the secure token and resume cloud sync.'
          : HISTORY_RETRY);
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (cloudBootstrapAbortRef.current === controller) cloudBootstrapAbortRef.current = null;
    };
  }, [cloudRefreshGeneration, cloudSyncPaused, enforceCapWithLocalTrim, initialChatState.createdFallback, initialChatState.currentId, isGuest, removeRemotelyDeletedConversation, reportCloudFailure, reportCloudRecovery, setInput, syncConversationToCloud, userId]);

  const cloudDirtySignature = useMemo(() => Object.values(conversations)
    .filter(conversation => !isGuest
      && cloudSyncable(conversation) && !saveWarning(conversation)
      && conversation.cloudSyncedLocalUpdatedAt !== conversation.updatedAt)
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(conversation => `${conversation.id}:${conversation.updatedAt}:${conversation.cloudRevision ?? 0}`)
    .join('|'), [conversations, isGuest]);

  useEffect(() => {
    if (isGuest || cloudSyncPausedRef.current || !cloudReady || !isOnline || isLoading || showCaptcha || !cloudDirtySignature || cloudSyncLoopRef.current) return;
    if (cloudSyncTimerRef.current !== null) window.clearTimeout(cloudSyncTimerRef.current);
    cloudSyncTimerRef.current = window.setTimeout(() => {
      cloudSyncTimerRef.current = null;
      if (cloudSyncPausedRef.current || cloudSyncLoopRef.current) return;
      cloudSyncLoopRef.current = true;
      const controller = cloudSyncAbortRef.current?.signal.aborted === false
        ? cloudSyncAbortRef.current
        : new AbortController();
      cloudSyncAbortRef.current = controller;
      const dirtyIds = Object.values(conversationsRef.current)
        .filter(conversation => cloudSyncable(conversation) && !saveWarning(conversation)
          && conversation.cloudSyncedLocalUpdatedAt !== conversation.updatedAt)
        .map(conversation => conversation.id);
      void (async () => {
        let success = true;
        for (const conversationId of dirtyIds) {
          if (!await syncConversationToCloud(conversationId, controller.signal)) success = false;
        }
        cloudSyncLoopRef.current = false;
        if (!controller.signal.aborted) {
          setCloudStatus(success ? 'synced' : 'error');
          if (success) {
            reportCloudRecovery();
            setCloudSyncGeneration(value => value + 1);
          }
        }
      })();
    }, CLOUD_SYNC_DEBOUNCE_MS);
    return () => {
      if (cloudSyncTimerRef.current !== null) {
        window.clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
    };
  }, [cloudDirtySignature, cloudReady, cloudSyncGeneration, cloudSyncPaused, isGuest, isLoading, isOnline, reportCloudRecovery, showCaptcha, syncConversationToCloud]);

  useEffect(() => () => {
    if (cloudSyncTimerRef.current !== null) window.clearTimeout(cloudSyncTimerRef.current);
    cloudBootstrapAbortRef.current?.abort();
    cloudSyncAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    const current = currentConversationIdRef.current;
    if (isGuest || initialChatState.thread) writeConversationUrl(conversationsRef.current[current]?.composerOnly ? null : current, 'replace');
    const handlePopState = () => {
      const conversationId = safeConversationQuery();
      pendingMessageTargetRef.current = safeMessageQuery();
      if (!conversationId) return;
      if (conversationId === currentConversationIdRef.current) {
        const targetMessageId = pendingMessageTargetRef.current;
        const pane = messagesContainerRef.current;
        const target = targetMessageId ? document.getElementById(`wf-message-${targetMessageId}`) : null;
        if (pane && target) {
          pendingMessageTargetRef.current = null;
          pane.scrollTop = Math.max(0, pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16);
          target.focus({ preventScroll: true });
        }
        return;
      }
      if (conversationsRef.current[conversationId]) {
        handleSelectConversation(conversationId, false);
      } else {
        setErrorMessage('That chat is not available in this history.');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [handleSelectConversation, isGuest, initialChatState.thread]);

  // Cross-tab merge: deletions (tombstones) always win; conversations take
  // the most recently updated copy.
  useEffect(() => {
    const keys = storageKeys(userId);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === scrollStorageKey(userId)) {
        // A delete-all in another tab must also erase this tab's in-memory
        // positions, or its next scroll/unmount could resurrect old chat ids.
        scrollPositionsRef.current = parseScrollPositions(event.newValue);
        return;
      }
      if ((event.key !== keys.store && event.key !== keys.legacyStoreV4) || !event.newValue) return;
      const remote = parseStore(event.newValue);
      if (!remote) return;
      const current = currentConversationIdRef.current;
      // Another tab can advance the independent draft clock without changing
      // this textarea. A delayed verification must not clear that edit.
      if ((remote.conversations[current]?.draftUpdatedAt ?? 0)
        > (conversationsRef.current[current]?.draftUpdatedAt ?? 0)) {
        draftRevisionRef.current++;
      }
      const deleted = (id: string) => remote.tombstones[id] !== undefined
        || tombstonesRef.current[id] !== undefined;
      const trimmed = (id: string) => isLocallyTrimmed(conversationsRef.current[id], remote.trimmed[id]);
      // Merge against the LATEST state, not the passive ref, so a just-enqueued
      // in-flight update (e.g. a completed AI reply) is not clobbered. The
      // canonical no-op write guard lets this merged state be persisted safely.
      // The stored copy goes first, so it wins when neither is newer. If each
      // tab kept its own, any difference made two tabs rewrite it forever.
      setConversations(previous => {
        const merged = mergeStores(remote, {
          version: 5,
          conversations: previous,
          tombstones: tombstonesRef.current,
          explicitDeletions: explicitDeletionsRef.current,
          pendingServerDeletions: pendingDeletionsRef.current,
          trimmed: {},
        });
        const versions = externalTranscriptVersion.current;
        for (const id of Object.keys(versions)) {
          const after = merged.conversations[id];
          if (previous[id] && after && !sameTranscript(previous[id], after)) versions[id]++;
        }
        explicitDeletionsRef.current = merged.explicitDeletions ?? {};
        tombstonesRef.current = merged.tombstones;
        pendingDeletionsRef.current = merged.pendingServerDeletions;
        return enforceCapWithLocalTrim(merged.conversations, currentConversationIdRef.current);
      });
      const parked = pendingCaptchaRef.current?.params.conversationId;
      if (parked && (deleted(parked) || trimmed(parked))) {
        cancelPendingCaptcha();
      }
      if (deleted(current) || trimmed(current)) {
        stopListening();
        abortActiveTurn(false);
        // Never bring back an evicted record or let stale callbacks send its
        // attachments under another ID. Only a local trim can rescue text.
        if (composerAttachmentsRef.current[current]) {
          const next = { ...composerAttachmentsRef.current };
          delete next[current];
          composerAttachmentsRef.current = next;
          setComposerAttachments(next);
        }
        if (deleted(current)) {
          delete pendingDraftsRef.current[current];
          const available = { ...conversationsRef.current, ...remote.conversations };
          selectAfterDeletion(newestActive(available, id => deleted(id) || trimmed(id)));
          return;
        }
        // At capacity a replacement can evict the other tab's selection,
        // causing the two tabs to create new chats indefinitely. With no
        // unsaved text, select an existing surviving chat instead.
        const survivor = !inputRef.current && Object.values(remote.conversations)
          .filter(chat => !deleted(chat.id) && !trimmed(chat.id))
          .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt))
            || b.updatedAt - a.updatedAt)[0];
        if (survivor) {
          handleSelectConversation(survivor.id, false, survivor);
          writeConversationUrl(survivor.id, 'replace');
          setErrorMessage('Another tab removed the previous chat from device history. The most recent chat is open.');
        } else {
          createAndSelectConversation({ recoveredDraft: inputRef.current });
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [abortActiveTurn, cancelPendingCaptcha, createAndSelectConversation, enforceCapWithLocalTrim, handleSelectConversation, selectAfterDeletion, stopListening, userId]);

  useEffect(() => {
    // Only the optional header read follows the breakpoint. Explicit /usage
    // requests and server-side quota enforcement are independent.
    if (!showUsageMeter || usageRequest.current) return;
    const controller = new AbortController();
    meterRequest.current = controller;
    ChatAPI.getUsage(controller.signal)
      .then(value => { if (!controller.signal.aborted) setUsage(value); })
      .catch(() => { if (!controller.signal.aborted) setUsage(null); });
    return () => controller.abort();
  }, [showUsageMeter, usageRefresh, userId]);

  // Both entry points share a transient read. The result never becomes a
  // message and cannot block a send or arrive in a different conversation.
  const handleUsageCommand = useCallback(async (
    conversationId: string,
    options: { clearComposer?: boolean } = {},
  ) => {
    if (conversationId !== currentConversationIdRef.current) return;
    if (options.clearComposer) {
      inputRef.current = '';
      setInput('');
      setConversationDraft(conversationId, '');
    }
    if (usageRequest.current) return;
    if (isGuest) {
      setUsagePanel({ logged_in: false });
      return;
    }
    meterRequest.current?.abort();
    const controller = new AbortController();
    usageRequest.current = controller;
    setUsagePanel('loading');
    try {
      const value = await ChatAPI.getUsage(controller.signal);
      if (controller.signal.aborted) return;
      setUsage(value);
      setUsagePanel(value);
    } catch {
      if (!controller.signal.aborted) setUsagePanel(null);
    } finally {
      if (usageRequest.current === controller) usageRequest.current = null;
    }
  }, [isGuest, setConversationDraft, setInput]);

  /** Transactionally resets the current conversation after the server confirms. */
  const handleClearCommand = useCallback(async (conversationId: string, typed: boolean) => {
    if (activeClear.current || isClearingRef.current || activeTurnRef.current) return;
    const snapshot = foldPendingDrafts(conversationsRef.current)[conversationId];
    if (!snapshot || tombstonesRef.current[conversationId] !== undefined) return;
    const operation = { id: conversationId, operationId: messageId('_clear'), controller: new AbortController() };
    dismissUsage();
    activeClear.current = operation;
    const revision = draftRevisionRef.current;
    const command = typed && snapshot.draft?.trim().toLowerCase() === '/clear';
    isClearingRef.current = true;
    setBusyAction('Clearing messages…');
    setErrorMessage('');
    try {
      let account: SavedConversation | undefined;
      if (isGuest) await ChatAPI.clearConversation(conversationId);
      else {
        const response = await ChatAPI.clearSavedConversation({
          id: conversationId, expectedRevision: snapshot.cloudRevision ?? 0,
          title: snapshot.title, operationId: operation.operationId, resumeOnly: !!snapshot.clearPending,
          ...(!snapshot.cloudRevision ? { initialPinned: !!snapshot.pinnedAt, initialArchived: !!snapshot.archivedAt } : {}),
        }, operation.controller.signal);
        account = response.conversation;
      }
      if (operation !== activeClear.current || tombstonesRef.current[conversationId] !== undefined) return;
      // The debounce timer, pagehide and storage events can each advance the
      // draft independently of React's last render while the request runs.
      const latest = foldPendingDrafts(conversationsRef.current)[conversationId];
      if (!latest) return;
      const consume = command && revision === draftRevisionRef.current
        && latest.draft === snapshot.draft && latest.draftUpdatedAt === snapshot.draftUpdatedAt;
      const nextDraft = consume ? '' : latest.draft ?? '';
      const draftAt = consume ? Math.max(Date.now(), (latest.draftUpdatedAt ?? 0) + 1) : latest.draftUpdatedAt;
      delete pendingDraftsRef.current[conversationId];
      const cleared = account ? savedConversationToLocal(account, latest) : {
        ...latest, messages: [createWelcomeMessage(welcomeMessage)], localOutcome: undefined,
        updatedAt: Date.now(), needsServerResync: false,
      };
      setConversations(previous => {
        const current = previous[conversationId];
        if (!current || (current.cloudRevision ?? 0) > (cleared.cloudRevision ?? 0)) return previous;
        const keepLibrary = !account || !!metadataDesiredStateRef.current[conversationId]
          || (current.metadataRevision ?? 0) > account.metadata_revision;
        const newer = (current.draftUpdatedAt ?? 0) > (draftAt ?? 0);
        const next = { ...previous, [conversationId]: { ...cleared,
          ...(keepLibrary ? localLibraryState(current) : {}),
          draft: newer ? current.draft : nextDraft, draftUpdatedAt: newer ? current.draftUpdatedAt : draftAt,
        } };
        conversationsRef.current = next;
        return next;
      });
      if (account?.clear_pending) {
        setCloudStatus('error');
        setCloudErrorAction('retry');
        setCloudError('Messages cleared. Provider cleanup is pending. Retry sync before sending in that chat.');
      }
      if (currentConversationIdRef.current === conversationId) {
        inputRef.current = nextDraft;
        setInput(nextDraft);
        setShowExamples(true);
        setAutoFollow(true);
      }
      setAnnouncement('Chat messages cleared. The chat remains in history.');
    } catch (error) {
      if (activeClear.current !== operation) return;
      if (import.meta.env.DEV) console.error('Failed to clear conversation:', error);
      if (currentConversationIdRef.current === conversationId) {
        setErrorMessage(isGuest
          ? 'The server could not clear this conversation, so nothing was reset. Please retry.'
          : 'The server could not clear this conversation or confirm its status. Refresh history before retrying.');
      }
      if (!isGuest) setCloudRefreshGeneration(value => value + 1);
    } finally {
      if (activeClear.current === operation) {
        activeClear.current = null;
        isClearingRef.current = false;
        setBusyAction(undefined);
      }
    }
  }, [dismissUsage, foldPendingDrafts, isGuest, setInput, welcomeMessage]);

  const requestClearConversation = useCallback((conversationId: string, typed = false) => {
    if (conversationsRef.current[conversationId] && !activeClear.current) setClearDialog({ id: conversationId, typed });
  }, []);

  const confirmClearConversation = useCallback(() => {
    if (!clearDialog) return;
    setClearDialog(undefined);
    void handleClearCommand(clearDialog.id, clearDialog.typed);
  }, [clearDialog, handleClearCommand]);

  const speak = useCallback(async (id: string, content: string, automatic = false) => {
    setSpeakingMessageId(id);
    reading += 1;
    const mine = reading;
    try {
      const { AudioService } = await loadSpeechModule();
      if (mine !== reading) return;
      // Asking for one answer leaves the "read answers aloud" setting as it is.
      AudioService.setMuted(automatic && mutedRef.current);
      await AudioService.playTTS(content, voiceElement);
    } catch (error) {
      if (import.meta.env.DEV) console.error('TTS playback failed:', error);
      setErrorMessage(actionError(error, 'This message could not be read aloud. Please try again.'));
    } finally {
      setSpeakingMessageId(current => current === id ? null : current);
    }
  }, []);

  /**
   * Runs one chat turn transactionally: nothing is mutated until validation
   * passes, and branch operations (edit/regenerate/retry) restore the
   * original messages when the turn fails without a usable result.
   */
  const runTurn = useCallback(async (params: TurnParams) => {
    const startedAt = performance.now();
    const content = storableText(params.content).trim();
    if (!content || activeTurnRef.current || isClearingRef.current) return;
    const combined = params.request?.source_scope === 'compare';
    if (combined && (!capabilities.features.source_compare || !validSearch(params.request?.search_terms))) {
      setErrorMessage(params.kind === 'send' && capabilities.features.source_compare
        ? 'Review the search terms. Enter a short topic or error code for both searches.'
        : 'Choose Compare and review the search terms before sending again.');
      document.getElementById('wf-comparison-terms')?.focus();
      return;
    }
    if (!isOnlineRef.current) {
      setErrorMessage('You are offline. Your draft is saved and can be sent after you reconnect.');
      return;
    }
    if (pendingCaptchaRef.current && !params.captchaToken) {
      setErrorMessage('Complete the security check before sending another message.');
      return;
    }
    const contentBytes = byteLength(content);
    if (contentBytes > MAX_MESSAGE_BYTES) {
      setErrorMessage(`Messages are limited to ${MAX_MESSAGE_BYTES} UTF-8 bytes (${contentBytes} currently).`);
      return;
    }

    const conversationId = params.conversationId;
    // Never submit against a missing transcript after a trim, delete or switch.
    const existingConversation = conversationsRef.current[conversationId];
    if (!existingConversation || conversationId !== currentConversationIdRef.current
      || tombstonesRef.current[conversationId] !== undefined) return;
    if (existingConversation.clearPending) {
      setErrorMessage('Retry history sync to finish clearing this chat before sending.');
      return;
    }
    const draftRevision = params.draftRevision ?? draftRevisionRef.current;
    const consumeDraft = params.kind === 'send' && draftRevision === draftRevisionRef.current;
    // The same question sent again replaces the copy that was "Not sent".
    const lastMessage = existingConversation.messages.slice(-1)[0];
    const baseMessages = params.baseMessages ?? (lastMessage?.status === 'failed' && lastMessage.rawContent === content
      ? existingConversation.messages.slice(0, -1) : existingConversation.messages);
    const turnAttachments = params.attachments ?? [];
    const resetConversation = Boolean(params.forceReset || existingConversation.needsServerResync);
    // ChatAPI sends only the availability flag on resume. Keep the same
    // bounded snapshot for resets and a history_required retry of this turn.
    const { history, limited } = prepareHistory(baseMessages);

    stopListening();
    stopAudioIfLoaded();
    setErrorMessage('');
    setShowExamples(false);
    setStarter(undefined);
    setAutoFollow(true);

    if (params.kind === 'send' && content.toLowerCase() === '/clear') {
      requestClearConversation(conversationId, true);
      return;
    }

    if (params.kind === 'send' && content.toLowerCase() === '/usage') {
      void handleUsageCommand(conversationId, { clearComposer: true });
      return;
    }
    dismissUsage();

    // A turn can take the chat past OPENING_MESSAGES. It is open already.
    setHydratedConversationId(conversationId);
    startComposer(conversationId);
    const logicalTurn = params.turnId ?? generateTurnId();
    const userMessage: Message = {
      id: messageId('_user'),
      role: 'user',
      rawContent: content,
      timestamp: Date.now(),
      status: 'complete',
      ...(params.request ? { details: { request: params.request } } : {}),
      ...(params.request?.file_intent ? { turnId: logicalTurn } : {}),
      ...(turnAttachments.length ? {
        attachments: turnAttachments.map(({ id, name, mime, size }) => ({ id, name, mime, size })),
      } : {}),
    };
    const isFirstQuestion = !baseMessages.some(message => message.role === 'user');
    setConversations(previous => {
      const conversation = previous[conversationId] || existingConversation;
      return enforceCapWithLocalTrim({
        ...previous,
        [conversationId]: {
          ...conversation,
          // A name the reader gave stays, also on a retry. An edited question names its branch.
          title: isFirstQuestion && (conversation.title === 'New Chat' || (params.baseMessages && params.kind !== 'retry' && (!params.captchaToken || params.rollbackMessages)))
            ? transcriptTitle(content, 50)
            : conversation.title,
          messages: [...baseMessages, userMessage],
          localOutcome: undefined,
          // Only a send consumes the composer; edit/regenerate/retry must
          // keep whatever draft is still sitting in the input box.
          ...(consumeDraft ? { draft: '', draftUpdatedAt: Date.now() } : {}),
          updatedAt: Math.max(Date.now(), conversation.updatedAt + 1),
        },
      }, conversationId);
    });
    if (consumeDraft) {
      setQuote(undefined);
      inputRef.current = '';
      setInput('');
    }

    const requestId = messageId('_request');
    const controller = new AbortController();
    const turn: ActiveTurn = {
      comparing: combined,
      requestId,
      turnId: logicalTurn,
      conversationId,
      controller,
      userMessageId: userMessage.id,
      partialText: '',
      annotations: [],
      activities: [],
      startedAt,
      startedWallTime: Date.now(),
      firstTokenReported: false,
      rollbackMessages: params.rollbackMessages,
      rollbackTitle: params.rollbackTitle,
    };
    activeTurnRef.current = turn;
    setActiveRequestId(requestId);

    const scheduleStreamingUpdate = (immediate: boolean) => {
      if (streamingFrameRef.current !== null) {
        if (!immediate) return;
        cancelAnimationFrame(streamingFrameRef.current);
      }
      const publish = () => {
        streamingFrameRef.current = null;
        const active = activeTurnRef.current;
        if (!active || active.requestId !== requestId) return;
        const current = streamingStore.getSnapshot();
        const nextStreamingState = active.partialText || active.annotations.length
          ? {
            conversationId,
            message: {
              id: answerRowId(turn),
              role: 'ai' as const,
              rawContent: active.partialText,
              timestamp: active.startedWallTime,
              status: 'sending' as const,
              annotations: active.annotations,
            },
          }
          : current.streamingState;
        streamingStore.set({
          ...current,
          streamingState: nextStreamingState,
          activities: active.activities,
        });
      };
      if (immediate) publish();
      else streamingFrameRef.current = requestAnimationFrame(publish);
    };

    let dispatchedMs: number | undefined;
    let sendReported = false;
    const reportSend = () => {
      if (sendReported || dispatchedMs === undefined) return;
      sendReported = true;
      if (combined) reportClientEvent('comparison', { eventId: 'start_' + turn.turnId, outcome: 'sources_started' });
      reportChatLifecycle('chat_send_started', {
        eventId: turn.turnId,
        durationMs: dispatchedMs,
        outcome: params.quotedDraft ? 'quoted_send' : params.kind,
        value: turnAttachments.length,
      });
    };

    try {
      const send = (turnId: string) => ChatAPI.sendMessage(content, {
        request: params.request,
        signal: controller.signal,
        onResponse: reportSend,
        captchaToken: params.captchaToken,
        conversationId,
        clearRevision: existingConversation.clearRevision,
        resetConversation: resetConversation || undefined,
        history,
        attachmentIds: turnAttachments.map(attachment => attachment.id),
        ...(Object.values(capabilities.features).some(Boolean) ? { supportContractVersion: 1 as const } : {}),
        turnId,
        onDetails: (details) => {
          const active = activeTurnRef.current;
          if (!active || active.requestId !== requestId) return;
          active.details = details;
        },
        onActivity: (next) => {
          const active = activeTurnRef.current;
          if (!active || active.requestId !== requestId) return;
          active.activities = next;
          setActivities(next);
        },
        onChunk: (partialText, annotations) => {
          const active = activeTurnRef.current;
          if (!active || active.requestId !== requestId) return;
          const firstText = !active.firstTokenReported && !!partialText.trim();
          if (firstText) {
            active.firstTokenReported = true;
            reportChatLifecycle('chat_first_token', {
              eventId: active.turnId,
              durationMs: performance.now() - active.startedAt,
              outcome: params.kind,
            });
          }
          active.partialText = partialText;
          active.annotations = annotations;
          // Let React include the first meaningful text in the next paint.
          // Continue batching the rest of the stream to one update per frame.
          scheduleStreamingUpdate(firstText);
        },
      });

      let result: StreamingResponse;
      for (let attempt = 0; ; attempt += 1) {
        try {
          const response = send(turn.turnId);
          if (attempt === 0) {
            // Start the actual request before telemetry can compete for a
            // connection. Count one dispatch per turn, including retries.
            dispatchedMs = performance.now() - startedAt;
            // The server drops events from a guest until the request that
            // carries their security check has been answered.
            if (!isGuest) reportSend();
          }
          result = await response.finally(reportSend);
          break;
        } catch (error) {
          // No answer text does not imply that server work never started.
          // Reuse this turn id so the backend can replay its completed answer
          // or reject a retry while the original still holds the conversation.
          const requestedDelayMs = automaticRetryDelayMs(error);
          if (requestedDelayMs === null || controller.signal.aborted) throw error;
          // Resend once after a failure. Only a server that says how long to
          // wait is asked again, since the wait can outlast its first estimate.
          const waitNamed = error instanceof APIError && error.retryAfterMs !== undefined;
          // Wait longer each time, so a server that names no wait at all
          // cannot be asked in a tight loop.
          const retryDelayMs = Math.max(requestedDelayMs, attempt * RETRY_BACKOFF_MS);
          // Say so at once when the wait is longer than anyone would watch a spinner.
          if (retryDelayMs > RETRY_WINDOW_MS
            || (attempt > 0 && (!waitNamed || performance.now() - startedAt + retryDelayMs > RETRY_WINDOW_MS))) throw error;
          if (activeTurnRef.current?.requestId !== requestId) throw error;
          await sleep(retryDelayMs);
          if (activeTurnRef.current?.requestId !== requestId || controller.signal.aborted) throw error;
        }
      }

      if (activeTurnRef.current?.requestId !== requestId) return;
      if (!result.text.trim()) {
        // The stream completed cleanly and the backend still produced nothing.
        // Distinct from a truncated transport, and it means we very likely
        // paid for an answer the user never saw — keep the diagnostics.
        throw new IncompleteStreamError(
          'The completed stream contained no response text.',
          '',
          [],
          result.responseId,
          'completed_empty',
          result.diagnostics
        );
      }
      if (!turn.firstTokenReported) {
        turn.firstTokenReported = true;
        reportChatLifecycle('chat_first_token', {
          eventId: turn.turnId,
          durationMs: performance.now() - turn.startedAt,
          outcome: params.kind,
        });
      }
      const answerId = answerRowId(turn);
      if (combined) {
        const evidence = (result.details ?? turn.details)?.evidence ?? [];
        reportClientEvent('comparison', { eventId: turn.turnId,
          outcome: `ms_${coverage(evidence, 'microsoft')}_forum_${coverage(evidence, 'forum')}` });
      }
      const completedMs = performance.now() - turn.startedAt;
      lastAnswerFrame.current = {
        conversation: conversationId, message: answerId, turnId: turn.turnId,
        startedAt: turn.startedAt, firstFrameMs: turn.firstFrameMs,
        visibleAtEnd: document.visibilityState === 'visible',
      };
      updateConversationById(conversationId, conversation => ({
        messages: [...conversation.messages, {
          id: answerId,
          role: 'ai' as const,
          rawContent: result.text,
          timestamp: Date.now(),
          status: 'complete' as const,
          annotations: result.annotations,
          responseId: result.responseId,
          turnId: turn.turnId,
          activities: turn.activities,
          details: normalizeResponseDetails(result.details ?? turn.details),
        }],
        needsServerResync: combined && !result.responseId,
      }));
      setAnnouncement(assistantCompletionAnnouncement(result.text));
      if (params.request && params.kind === 'send') {
        setScope(undefined);
        setTerms('');
        setThread(undefined);
        setSelection({});
      } else if (combined && scope === 'compare' && params.request?.search_terms === terms.trim()) {
        setScope(undefined);
        setTerms('');
      }
      announceCompletedConversation();
      clearSentAttachments(conversationId, turnAttachments);
      // A supplied file is not necessarily a citation. Only the server can
      // confirm which earlier files made it through expiry and size checks.
      const { context } = result;
      setLastAnswer({
        chat: conversationId, messageId: answerId, durationMs: completedMs,
        context: context && {
          recovery: context.recovered ? (limited || context.truncated ? 'limited' : 'restored') : undefined,
          supplied: context.included.length
            ? [...turnAttachments, ...history.flatMap(item => item.attachments ?? [])]
              .filter(file => context.included.includes(file.id))
            : [],
        },
      });
      reportChatLifecycle('chat_completed', {
        eventId: turn.turnId,
        durationMs: completedMs,
        // Reuse the existing bounded metric column (seconds). A turn that
        // finishes before a streaming frame has no such measurement.
        value: turn.firstFrameMs === undefined ? undefined : turn.firstFrameMs / 1000,
        outcome: params.kind,
      });
      clearActiveTurn(requestId);
      setUsageRefresh(value => value + 1);
      if (ENV.ENABLE_VOICE && !mutedRef.current) void speak(answerId, result.text, true);
    } catch (error) {
      const active = activeTurnRef.current;
      if (!active || active.requestId !== requestId) return;

      if (combined && !(error instanceof CaptchaRequiredError)) {
        reportClientEvent('comparison', { eventId: turn.turnId, outcome: 'sources_failed' });
      }
      const restoreDraft = () => {
        if (!consumeDraft || draftRevision !== draftRevisionRef.current) return;
        const draft = params.quotedDraft?.input ?? content;
        inputRef.current = draft;
        setInput(draft);
        setConversationDraft(conversationId, draft);
      };
      if (error instanceof APIError && params.request
          && ['thread_changed', 'feature_unavailable', 'unknown_action', 'workspace_changed', 'workspace_reset',
            'staged_files_changed', 'attachment_unavailable', 'attachment_scope_mismatch'].includes(error.code ?? '')) {
        clearActiveTurn(requestId);
        updateConversationById(conversationId, () => ({
          messages: params.rollbackMessages ?? baseMessages, title: existingConversation.title,
        }));
        restoreDraft();
        if (consumeDraft && draftRevision === draftRevisionRef.current) setQuote(params.quotedDraft?.quote);
        if (error.code === 'thread_changed' && params.request.public_thread) {
          setThread({ id: params.request.public_thread.id, failed: true });
        }
        setErrorMessage(error.message);
        return;
      }

      if (error instanceof APIError && (error.code === 'conversation_cleared' || error.code === 'clear_pending')) {
        clearActiveTurn(requestId);
        restoreDraft();
        setErrorMessage('This chat was cleared elsewhere. Refreshing its history before you send again.');
        setCloudRefreshGeneration(value => value + 1);
        return;
      }
      if (error instanceof CaptchaRequiredError) {
        // Keep a retryable row through cancel, navigation and reload, even
        // when the composer is already holding a different question.
        if (params.rollbackMessages) {
          updateConversationById(conversationId, conversation => undoTurn(conversation, turn));
        } else {
          updateMessage(conversationId, userMessage.id, { status: 'failed' });
        }
        pendingCaptchaRef.current = { params: { ...params, draftRevision, turnId: turn.turnId }, userMessageId: userMessage.id };
        clearActiveTurn(requestId);
        restoreDraft();
        if (params.quotedDraft && consumeDraft && draftRevision === draftRevisionRef.current) {
          setQuote(params.quotedDraft.quote);
        }
        setCaptchaNotice('');
        setCaptchaAttempt(pendingCaptchaRef.current);
        setErrorMessage('');
        return;
      }

      const isStreamStateError = error instanceof StreamCancelledError
        || error instanceof IncompleteStreamError
        || error instanceof StreamProtocolError
        || error instanceof APIError;
      const partialText = isStreamStateError ? error.partialText : active.partialText;
      const annotations = isStreamStateError ? error.annotations : active.annotations;

      if (error instanceof StreamCancelledError) {
        // Reached only when the abort did not come from abortActiveTurn
        // (e.g. signal aborted while this turn is still registered).
        if (partialText.trim() && conversationsRef.current[conversationId]) {
          updateConversationById(conversationId, conversation => ({
            needsServerResync: true,
            messages: [...conversation.messages, unfinishedAnswer({ ...active, partialText, annotations })],
          }));
        }
        reportChatLifecycle('chat_stopped', {
          eventId: turn.turnId,
          durationMs: performance.now() - turn.startedAt,
          outcome: 'transport',
        });
        clearActiveTurn(requestId);
        return;
      }

      if (params.rollbackMessages) {
        // Branch operation failed: the original branch is restored intact.
        // The server may have consumed the turn, so flag a resync.
        updateConversationById(conversationId, conversation => undoTurn(conversation, turn));
      } else if (partialText.trim()) {
        updateConversationById(conversationId, conversation => ({
          needsServerResync: true,
          messages: [...conversation.messages, unfinishedAnswer({ ...active, partialText, annotations }, 'interrupted')],
        }));
      } else {
        updateMessage(conversationId, userMessage.id, { status: 'failed', turnId: turn.turnId });
        updateConversationById(conversationId, () => ({ needsServerResync: true }));
      }
      reportChatLifecycle('chat_failed', {
        eventId: turn.turnId,
        durationMs: performance.now() - turn.startedAt,
        errorCode: telemetryErrorCode(error),
        outcome: params.kind,
      });
      clearActiveTurn(requestId);
      setErrorMessage(params.request?.source_scope && !partialText.trim() && error instanceof APIError && error.code?.startsWith('upstream_')
        ? 'Could not verify with this source. Retry or choose Automatic.'
        : chatErrorText(error, !params.rollbackMessages && Boolean(partialText.trim())));
      setUsageRefresh(value => value + 1);
    }
  }, [
    capabilities.features,
    scope,
    terms,
    clearActiveTurn,
    clearSentAttachments,
    enforceCapWithLocalTrim,
    dismissUsage,
    handleUsageCommand,
    isGuest,
    requestClearConversation,
    setActivities,
    setConversationDraft,
    setInput,
    speak,
    startComposer,
    stopListening,
    streamingStore,
    updateConversationById,
    updateMessage,
  ]);

  useEffect(() => { runTurnRef.current = runTurn; }, [runTurn]);

  const handleSendMessage = useCallback(async () => {
    if (!mutedRef.current) unlockVoice();
    if (attachmentBusyRef.current) {
      setErrorMessage('Wait for the current file upload to finish before sending.');
      return;
    }
    const input = inputRef.current;
    if (thread && !thread.preview) return;
    if (staging.blocked && !/^\/(clear|usage)$/i.test(input.trim())) {
      setErrorMessage('Review staged files before sending.');
      return;
    }
    const request: TurnOptions = {};
    if (scope && !/^\/(clear|usage)$/i.test(input.trim())) {
      request.source_scope = scope;
      if (scope === 'compare') request.search_terms = terms.trim();
    }
    if (thread?.preview) request.public_thread = { id: thread.id, revision: thread.preview.revision };
    const quote = /^\/(clear|usage)$/i.test(input.trim()) ? undefined : currentQuote;
    const content = (quote?.prefix ?? '') + input;
    const conversationId = currentConversationIdRef.current;
    const attachments = composerAttachmentsRef.current[conversationId] ?? [];
    if (attachments.some(file => file.expires_at <= Date.now()) && stageGeneration) {
      staging.refresh();
      return;
    }
    if (workspaceGeneration && (selection.device || selection.project)) {
      request.generation = workspaceGeneration;
      request.user_context = {};
      for (const kind of ['device', 'project'] as const) {
        const item = selection[kind];
        if (item) request.user_context[kind] = { id: item.id, revision: item.revision };
      }
    }
    if (stageGeneration && attachments.length) {
      request.generation = stageGeneration;
      request.file_intent = 'staged';
    }
    await runTurn({
      conversationId,
      content,
      kind: 'send',
      request: Object.keys(request).length ? request : undefined,
      quotedDraft: quote ? { quote, input } : undefined,
      attachments: attachments.map(
        ({ id, name, mime, size }) => ({ id, name, mime, size }),
      ),
    });
  }, [currentQuote, runTurn, scope, terms, thread, stageGeneration, workspaceGeneration, selection, staging]);

  useSecurityCheck(dialogs ? captchaAttempt : undefined, (pending, token) => {
    if (pendingCaptchaRef.current !== pending || currentConversationIdRef.current !== pending.params.conversationId) return;
    cancelPendingCaptcha();
    const { params, userMessageId } = pending;
    let baseMessages = params.baseMessages;
    if (!params.rollbackMessages) {
      const messages = conversationsRef.current[params.conversationId]?.messages;
      if (!messages || messages[messages.length - 1]?.id !== userMessageId) {
        setErrorMessage('This chat changed during verification. Review it before retrying.');
        return;
      }
      baseMessages = messages.slice(0, -1);
    }
    setErrorMessage('');
    void runTurnRef.current({ ...params, baseMessages, captchaToken: token });
  }, setCaptchaNotice);

  const branchGuard = useCallback((): Conversation | null => {
    if (!mutedRef.current) unlockVoice();
    if (!optionsReady || activeTurnRef.current || isClearingRef.current || forkInProgressRef.current) return null;
    if (attachmentBusyRef.current) {
      setErrorMessage('Wait for the current file upload to finish before changing this branch.');
      return null;
    }
    if (pendingCaptchaRef.current) {
      setErrorMessage('Complete the security check before sending another message.');
      return null;
    }
    return conversationsRef.current[currentConversationIdRef.current] ?? null;
  }, [optionsReady]);

  useEffect(() => () => { forkControllerRef.current?.abort(); }, []);

  const createPreservedFork = useCallback(async (
    request: { conversationId: string; messageId: string; kind: 'branch' | 'edit' | 'regenerate'; content?: string },
    attachmentIds: string[] = [],
  ) => {
    let source = conversationsRef.current[request.conversationId];
    if (!source || !branchGuard()) return;
    if (Object.keys(conversationsRef.current).length >= maxConversations()) {
      setErrorMessage('History is at its limit. Manage saved chats before creating another branch. Your original chat is unchanged.');
      return;
    }
    if (!isOnlineRef.current) { setErrorMessage('Reconnect before creating a branch.'); return; }
    forkInProgressRef.current = true;
    const controller = new AbortController();
    forkControllerRef.current = controller;
    isClearingRef.current = true;
    setBusyAction('Creating approach…');
    try {
      let fork: Conversation;
      let clonedAttachments: MessageAttachment[] = [];
      if (isGuest) {
        const index = source.messages.findIndex(message => message.id === request.messageId);
        if (index < 0) throw new Error('The fork point is no longer available.');
        const now = Date.now();
        fork = {
          id: generateConversationId(), title: transcriptTitle(`Branch of ${source.title}`),
          messages: source.messages.slice(0, index + (request.kind === 'branch' ? 1 : 0)).map(message => ({
            ...message, attachments: undefined, details: undefined, responseId: undefined, turnId: undefined,
            annotations: message.annotations?.filter(annotation => annotation.type === 'url_citation'),
          })),
          createdAt: now, updatedAt: now, draft: '', needsServerResync: true,
          lineage: { parent_conversation_id: source.id, fork_message_id: request.messageId, family_id: source.lineage?.family_id ?? source.id },
        };
      } else {
        if (!source.cloudRevision || source.cloudSyncedLocalUpdatedAt !== source.updatedAt) {
          if (!await syncConversationToCloud(source.id, controller.signal)) throw new Error('Save this chat successfully before branching.');
          source = conversationsRef.current[request.conversationId];
        }
        if (controller.signal.aborted) return;
        if (!source?.cloudRevision) throw new Error('This chat has not finished saving yet.');
        const result = await ChatAPI.forkConversation({
          sourceConversationId: source.id, expectedRevision: source.cloudRevision,
          forkMessageId: request.messageId, kind: request.kind, attachmentIds,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        fork = { ...savedConversationToLocal(result.conversation), needsServerResync: true };
        clonedAttachments = result.attachments?.map(item => item.attachment) ?? [];
      }
      const next = { ...conversationsRef.current, [fork.id]: fork };
      conversationsRef.current = next;
      setConversations(next);
      if (currentConversationIdRef.current !== request.conversationId) {
        if (request.content) setConversationDraft(fork.id, request.content);
        setPendingFork(undefined);
        setAnnouncement('The alternate approach was saved in history. Your selected chat is unchanged.');
        return;
      }
      handleSelectConversation(fork.id);
      setPendingFork(undefined);
      setAnnouncement('Created an alternate approach. The original chat is preserved.');
      isClearingRef.current = false;
      setBusyAction(undefined);
      forkInProgressRef.current = false;
      if (request.kind !== 'branch') {
        let base = fork.messages;
        let content = request.content ?? '';
        if (request.kind === 'regenerate') {
          const lastUser = base.map(message => message.role).lastIndexOf('user');
          if (lastUser < 0) throw new Error('There is no user message at this fork point.');
          content = base[lastUser].rawContent;
          base = base.slice(0, lastUser);
        }
        await runTurn({ conversationId: fork.id, content, kind: 'send', baseMessages: base, forceReset: true, attachments: clonedAttachments });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setErrorMessage(cause instanceof Error ? cause.message : 'Could not create the branch.');
    } finally {
      forkInProgressRef.current = false;
      isClearingRef.current = false;
      setBusyAction(undefined);
      forkControllerRef.current = null;
    }
  }, [branchGuard, handleSelectConversation, isGuest, runTurn, setConversationDraft, syncConversationToCloud]);

  const requestPreservedFork = useCallback((messageId: string, kind: 'branch' | 'edit' | 'regenerate', content?: string) => {
    const source = branchGuard();
    if (!source) return;
    const index = source.messages.findIndex(message => message.id === messageId);
    if (index < 0) return;
    const attachments = [...new Map(source.messages.slice(0, index + 1).flatMap(message => message.attachments ?? []).map(item => [item.id, item])).values()];
    const request = { conversationId: source.id, messageId, kind, content, attachments };
    if (attachments.length && !isGuest) {
      setPendingFork(request);
      setSelectedForkAttachments([]);
    } else void createPreservedFork(request);
  }, [branchGuard, createPreservedFork, isGuest]);

  const handleBranchConversation = useCallback(() => {
    const source = branchGuard();
    if (!source) return;
    if (capabilities.features.branches) {
      const last = source.messages[source.messages.length - 1];
      if (last) requestPreservedFork(last.id, 'branch');
      return;
    }
    const id = generateConversationId();
    const now = Date.now();
    const branched: Conversation = {
      ...source,
      id,
      title: transcriptTitle(`Branch of ${source.title}`),
      messages: source.messages.map(message => {
        const copy = {
          ...message,
          ...(message.annotations ? { annotations: message.annotations.map(annotation => ({ ...annotation })) } : {}),
        };
        // Attachment handles are conversation-bound server capabilities. A
        // branched transcript keeps the visible text but cannot inherit those
        // handles as if they belonged to the new conversation.
        delete copy.attachments;
        if (copy.details?.request) delete copy.details;
        return copy;
      }),
      createdAt: now,
      updatedAt: now,
      draft: '',
      draftUpdatedAt: now,
      cloudRevision: undefined,
      cloudUpdatedAt: undefined,
      cloudSyncedLocalUpdatedAt: undefined,
      needsServerResync: true,
    };
    setConversations(previous => {
      const next = enforceCapWithLocalTrim({ ...previous, [id]: branched }, id);
      conversationsRef.current = next;
      return next;
    });
    stopAudioIfLoaded();
    setSpeakingMessageId(null);
    currentConversationIdRef.current = id;
    setCurrentConversationId(id);
    inputRef.current = '';
    setInput('');
    setErrorMessage('');
    setShowExamples(false);
    setAutoFollow(true);
    writeConversationUrl(id, 'push');
    setAnnouncement(`Created ${branched.title}. The original chat is unchanged.`);
    reportClientEvent('conversation_created', {
      outcome: 'branch',
      value: branched.messages.length,
    });
  }, [branchGuard, capabilities.features.branches, enforceCapWithLocalTrim, requestPreservedFork, setInput]);

  const handleEditMessage = useCallback((id: string, newContent: string) => {
    if (!isOnlineRef.current) {
      setErrorMessage('You are offline. Reconnect before saving this edit.');
      return false;
    }
    // A second click on Save.
    if (forkInProgressRef.current) return null;
    const conversation = branchGuard();
    if (!conversation) return false;
    if (capabilities.features.branches) {
      requestPreservedFork(id, 'edit', newContent);
      return null;
    }
    const index = conversation.messages.findIndex(message => message.id === id);
    if (index < 0) return false;
    const sourceMessage = conversation.messages[index];
    void runTurn({
      conversationId: conversation.id,
      content: newContent,
      kind: 'edit',
      request: retryRequest(sourceMessage),
      baseMessages: conversation.messages.slice(0, index),
      rollbackMessages: conversation.messages,
      rollbackTitle: conversation.title,
      forceReset: true,
      attachments: sourceMessage.attachments?.map(attachment => ({ ...attachment })),
    });
    // Editing replaces the source row with a newly keyed message. The row's
    // local action button cannot receive restored focus after it unmounts, so
    // move focus to the stable transcript host after React commits the edit.
    requestAnimationFrame(() => messagesContainerRef.current?.focus());
    return true;
  }, [branchGuard, capabilities.features.branches, requestPreservedFork, runTurn]);

  const handleRegenerateMessage = useCallback((messageId: string) => {
    const conversation = branchGuard();
    if (!conversation) return;
    if (capabilities.features.branches) {
      requestPreservedFork(messageId, 'regenerate');
      return;
    }
    const lastUserIndex = conversation.messages.map(message => message.role).lastIndexOf('user');
    if (lastUserIndex < 0) return;
    const sourceMessage = conversation.messages[lastUserIndex];
    void runTurn({
      conversationId: conversation.id,
      content: sourceMessage.rawContent,
      kind: 'regenerate',
      request: retryRequest(sourceMessage),
      baseMessages: conversation.messages.slice(0, lastUserIndex),
      rollbackMessages: conversation.messages,
      rollbackTitle: conversation.title,
      forceReset: true,
      attachments: sourceMessage.attachments?.map(attachment => ({ ...attachment })),
    });
  }, [branchGuard, capabilities.features.branches, requestPreservedFork, runTurn]);

  const handleRetryMessage = useCallback((id: string) => {
    const conversation = branchGuard();
    if (!conversation) return;
    const index = conversation.messages.findIndex(message => message.id === id && message.role === 'user');
    if (index < 0) return;
    const sourceMessage = conversation.messages[index];
    if (sourceMessage.attachments?.length && staging.blocked) {
      setErrorMessage('Review staged files before retrying.');
      return;
    }
    void runTurn({
      conversationId: conversation.id,
      content: sourceMessage.rawContent,
      kind: 'retry',
      request: retryRequest(sourceMessage),
      // Ask again at the end: later questions and answers stay in the chat.
      baseMessages: conversation.messages.filter((_, at) => at !== index),
      rollbackMessages: conversation.messages,
      rollbackTitle: conversation.title,
      forceReset: true,
      attachments: sourceMessage.attachments?.map(attachment => ({ ...attachment })),
    });
  }, [branchGuard, runTurn, staging.blocked]);

  useEffect(() => () => {
    keepListeningRef.current = false;
    const recognition = speechRecognitionRef.current;
    speechRecognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.stop(); } catch { /* already stopped */ }
    }
  }, []);

  const handleStartListening = useCallback(() => {
    if (!ENV.ENABLE_VOICE || activeTurnRef.current) return;
    const Constructor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Constructor) return;
    dictationPrefixRef.current = inputRef.current.trim();
    dictationHeardRef.current = dictationUsedRef.current = 0;
    dictationChatRef.current = currentConversationIdRef.current;
    keepListeningRef.current = true;
    setIsListening(true);
    const startWith = (recognition: SpeechRecognition) => {
      if (!keepListeningRef.current || activeTurnRef.current) {
        setIsListening(false);
        return;
      }
      try {
        recognition.start();
      } catch (error) {
        if (import.meta.env.DEV) console.error('Speech recognition failed to start:', error);
        keepListeningRef.current = false;
        setIsListening(false);
      }
    };
    if (speechRecognitionRef.current) {
      startWith(speechRecognitionRef.current);
      return;
    }
    void loadSpeechModule().then(({ configureSpeechRecognition }) => {
      const recognition = configureSpeechRecognition(new Constructor());
      recognition.onresult = event => {
        if (dictationChatRef.current !== currentConversationIdRef.current) return;
        const results = Array.from(event.results);
        // Chrome can split an unfinished phrase into several results and replace them with one later.
        // Count them as one, and add nothing until a phrase that was typed over is finished.
        const heard = dictationHeardRef.current = Math.min(results.length, results.filter(result => result.isFinal).length + 1);
        const used = dictationUsedRef.current;
        if (heard <= used) return;
        const transcript = results.slice(used).map(result => result[0].transcript).join('').trimStart();
        const prefix = dictationPrefixRef.current;
        setCurrentDraft(`${prefix}${prefix && transcript ? ' ' : ''}${transcript}`);
      };
      recognition.onerror = event => {
        if (dictationChatRef.current === null) return;
        keepListeningRef.current = false;
        setIsListening(false);
        setErrorMessage(`Voice input stopped: ${event.error}.`);
      };
      recognition.onend = () => {
        if (keepListeningRef.current && !activeTurnRef.current) {
          // A new session reports only its own words; keep the earlier ones.
          dictationPrefixRef.current = inputRef.current.trim();
          dictationHeardRef.current = dictationUsedRef.current = 0;
          try { recognition.start(); return; } catch { keepListeningRef.current = false; }
        }
        dictationChatRef.current = null;
        setIsListening(false);
      };
      speechRecognitionRef.current = recognition;
      startWith(recognition);
    }).catch(error => {
      if (import.meta.env.DEV) console.error('Speech recognition module failed to load:', error);
      keepListeningRef.current = false;
      setIsListening(false);
    });
  }, [setCurrentDraft]);

  /** Text typed during dictation is kept. Words heard later are added after it. */
  const handleComposerInput = useCallback((value: string) => {
    if (dictationChatRef.current !== null) {
      dictationPrefixRef.current = value.trim();
      dictationUsedRef.current = dictationHeardRef.current;
    }
    setCurrentDraft(value);
  }, [setCurrentDraft]);

  const toggleMute = useCallback(() => {
    unlockVoice();
    setIsMuted(previous => {
      const next = !previous;
      try { localStorage.setItem(muteStorageKey(userId), JSON.stringify(next)); } catch { /* optional */ }
      syncAudioMutedIfLoaded(next || !ENV.ENABLE_VOICE);
      if (next) setSpeakingMessageId(null);
      return next;
    });
  }, [userId]);

  const handleSpeakMessage = useCallback((id: string, content: string) => {
    unlockVoice();
    void speak(id, content);
  }, [speak]);

  const handleStopSpeaking = useCallback(() => {
    stopAudioIfLoaded();
    setSpeakingMessageId(null);
  }, []);

  const toggleDesktopRail = useCallback(() => {
    setDesktopRailCollapsed(previous => {
      const next = !previous;
      try { localStorage.setItem(railStorageKey(userId), String(next)); } catch { /* optional */ }
      return next;
    });
  }, [userId]);

  const handleExportConversation = useCallback(() => setExportConversationOpen(true), []);

  const handleConversationExportCompleted = useCallback((outcome: ConversationExportOutcome) => {
    reportConversationExport(outcome.format, outcome.delivery, outcome.messageCount);
  }, []);

  const handleCollectionExportCompleted = useCallback((outcome: {
    format: 'markdown' | 'json';
    conversationCount: number;
  }) => {
    const messageCount = exportCollectionIds.reduce((total, id) => (
      total + (conversationsRef.current[id]?.messages.length ?? 0)
    ), 0);
    reportConversationExport(outcome.format, 'download', messageCount);
    setAnnouncement(`${outcome.conversationCount} ${outcome.conversationCount === 1 ? 'chat' : 'chats'} exported.`);
  }, [exportCollectionIds]);

  const handleCopyMessagePermalink = useCallback(async (targetMessageId: string) => {
    const url = new URL('/pages/ai/', window.location.origin);
    url.searchParams.set('conversation', currentConversationIdRef.current);
    url.searchParams.set('message', targetMessageId);
    await writeClipboardText(url.href);
  }, []);

  const handlePrintConversation = useCallback(() => {
    requestAnimationFrame(() => window.print());
  }, []);

  const handleSubmitFeedback = useCallback(async (
    messageId: string,
    rating: FeedbackRating,
  ) => {
    const conversation = conversationsRef.current[currentConversationIdRef.current];
    const message = conversation?.messages.find(candidate => candidate.id === messageId);
    if (!conversation || !message?.responseId || !message.turnId) return;
    setFeedbackPending(previous => ({ ...previous, [messageId]: true }));
    try {
      await ChatAPI.submitChatFeedback({
        responseId: message.responseId,
        turnId: message.turnId,
        conversationId: conversation.id,
        rating,
      });
      setFeedbackByMessage(previous => ({ ...previous, [messageId]: rating }));
      setAnnouncement('Feedback saved.');
      reportClientEvent('message_feedback', {
        eventId: message.turnId,
        outcome: rating,
      });
    } catch (error) {
      setErrorMessage(actionError(error, 'Feedback could not be saved. Check your connection and try again.'));
    } finally {
      setFeedbackPending(previous => {
        const next = { ...previous };
        delete next[messageId];
        return next;
      });
    }
  }, []);

  const removeQuote = useCallback(() => {
    draftRevisionRef.current++;
    setQuote(undefined);
    textFieldRef.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, []);
  const askAbout = useCallback((id: string, selection: string) => {
    const chat = conversationsRef.current[currentConversationIdRef.current];
    const source = chat?.messages.find(message => message.id === id);
    if (!source || source.role !== 'ai' || source.status !== 'complete' || pendingCaptchaRef.current) return false;
    // Preserve indentation in selected commands and code.
    const text = storableText(selection).replace(/^\n+|\n+$/g, '');
    const prefix = '> ' + text.replace(/\n/g, '\n> ') + '\n\n';
    if (!text.trim() || byteLength(text) > 1024 || byteLength(prefix + inputRef.current) > MAX_MESSAGE_BYTES) {
      setErrorMessage('Select up to 1,024 bytes and leave room for your question.');
      return false;
    }
    setErrorMessage('');
    draftRevisionRef.current++;
    setQuote({ chat: chat.id, id, source: source.rawContent, prefix });
    // Clearing a document selection after focus would also reset Chrome's
    // textarea caret. Leave the unsent draft's own selection intact.
    window.getSelection()?.removeAllRanges();
    textFieldRef.current?.querySelector('textarea')?.focus({ preventScroll: true });
    return true;
  }, []);

  const handleMenuUsage = useCallback(() => {
    void handleUsageCommand(currentConversationIdRef.current, { clearComposer: false });
  }, [handleUsageCommand]);

  const handleMenuClear = useCallback(() => {
    requestClearConversation(currentConversationIdRef.current);
  }, [requestClearConversation]);

  // Stable identities: InputArea and ConversationSidebar are memoized, and a
  // fresh arrow here would defeat that on every streaming frame.
  const handleSend = useCallback(() => { void handleSendMessage(); }, [handleSendMessage]);
  const handleStop = useCallback(() => abortActiveTurn(true), [abortActiveTurn]);
  const handleAttachmentBusyChange = useCallback((busy: boolean) => {
    if (busy) cloudInitialSelectionResolvedRef.current = true;
    attachmentBusyRef.current = busy;
    setAttachmentBusy(busy);
  }, []);
  const handleComposerAttachmentsChange = useCallback((attachments: ChatAttachment[]) => {
    // Bind the tray to its rendered conversation. A response may arrive after
    // selection changed synchronously but before React cleans up the old tray.
    setComposerAttachmentsForConversation(currentConversationId, attachments);
    if (stageGeneration && tombstonesRef.current[currentConversationId] === undefined) {
      writeStage(stageKey(userId, currentConversationId), attachments.map(item => item.id));
    }
  }, [currentConversationId, setComposerAttachmentsForConversation, stageGeneration, userId]);
  const handleRemoveComposerAttachment = useCallback((attachment: ChatAttachment) => (
    deleteComposerAttachment(currentConversationId, attachment)
  ), [currentConversationId, deleteComposerAttachment]);
  const handleRetryCloudHistory = useCallback(() => {
    if (isGuest || !isOnlineRef.current || cloudSyncPausedRef.current) return;
    setCloudStatus('loading');
    setCloudRefreshGeneration(value => value + 1);
  }, [isGuest]);
  const handleHistorySearchUsed = useCallback((resultCount: number) => {
    reportClientEvent('history_search', {
      outcome: resultCount > 0 ? 'results' : 'no_results',
      value: resultCount,
    });
  }, []);
  const handleHistoryResultOpened = useCallback(() => {
    reportClientEvent('history_result_opened', { outcome: 'conversation' });
  }, []);
  // A request made before the controls arrive must still be dismissible.
  // Otherwise a late modal can steal focus from an already edited draft.
  const waitingForPanel = !panels && Boolean(drawerOpen || chatMenuAnchor || syncStatusAnchor);
  useEffect(() => {
    if (!waitingForPanel) return;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const dismiss = () => {
      setDrawerOpen(false);
      setChatMenuAnchor(null);
      setSyncStatusAnchor(null);
    };
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') dismiss();
    }, options);
    window.addEventListener('pointerdown', dismiss, options);
    window.addEventListener('focusin', event => {
      if (event.target instanceof HTMLTextAreaElement) dismiss();
    }, options);
    return () => controller.abort();
  }, [waitingForPanel]);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const lastUserMessageId = useMemo(() => {
    for (let index = currentConversation.messages.length - 1; index >= 0; index -= 1) {
      if (currentConversation.messages[index].role === 'user') return currentConversation.messages[index].id;
    }
    return undefined;
  }, [currentConversation.messages]);

  const messageCount = currentConversation.messages.length;
  const openingIndex = openingMessageId
    ? currentConversation.messages.findIndex(message => message.id === openingMessageId)
    : -1;
  // A new turn needs the end of the chat, which rows around a message may lack.
  const opening = messageCount > OPENING_MESSAGES && hydratedConversationId !== currentConversationId
    && (openingIndex < 0 || !isLoading);
  const visibleStartIndex = !opening ? 0
    : Math.max(0, Math.min(openingIndex < 0 ? messageCount : openingIndex - 2, messageCount - OPENING_MESSAGES));
  const visibleMessages = useMemo(
    () => (opening
      ? currentConversation.messages.slice(visibleStartIndex, visibleStartIndex + OPENING_MESSAGES)
      : currentConversation.messages),
    [currentConversation.messages, opening, visibleStartIndex],
  );

  /** Rows after the ones on screen are not mounted yet: this is not the end. */
  const rowsBelowRef = useRef(false);
  useLayoutEffect(() => {
    rowsBelowRef.current = opening && visibleStartIndex + OPENING_MESSAGES < messageCount;
  }, [messageCount, opening, visibleStartIndex]);

  // ===== Scrolling =====
  // All of it belongs to the transcript, and nothing below ever moves the
  // window. On the XenForo page node the document is roughly 770px taller than
  // the chat — a 280px AdSense reservation and the page title above it, share
  // buttons, a breadcrumb and the forum footer below — so the old
  // `window.scrollTo(0, document.documentElement.scrollHeight)` did not scroll
  // to the end of the conversation at all. It scrolled into the footer, once
  // per streamed frame, carrying the reader away from the answer being written.

  const distanceFromEnd = (element: HTMLElement): number => (rowsBelowRef.current ? Infinity
    : element.scrollHeight - element.scrollTop - element.clientHeight
    - (tailSpacerRef.current?.offsetHeight ?? 0)
  );

  /** Following the tail is purely a question of how near the end we are. */
  const syncAutoFollow = useCallback((element: HTMLElement, leaving = false) => {
    const remaining = distanceFromEnd(element);
    setAutoFollow(!leaving && remaining < TAIL_FOLLOW_SLACK_PX);
    if (typeof IntersectionObserver === 'undefined') setUnseenContent(remaining > 1);
  }, []);

  const heldPosition = useRef<{ align: () => void; cancel: () => void; end: boolean; height: number } | null>(null);

  /**
   * The reader's last movement during this turn was down. While the end is being
   * followed their scrolling and ours interleave, so a single event cannot tell.
   */
  const headingDownRef = useRef(false);

  const rememberPlace = useCallback((element: HTMLElement) => {
    const { [currentConversationIdRef.current]: _previous, ...places } = scrollPositionsRef.current;
    // Rows are still being measured while a position is held, so distance from
    // the end says nothing yet. The hold knows where it is going.
    const atEnd = heldPosition.current?.end ?? distanceFromEnd(element) < TAIL_FOLLOW_SLACK_PX;
    const place = atEnd ? undefined : readingPlace(element);
    scrollPositionsRef.current = place ? { ...places, [currentConversationIdRef.current]: place } : places;
    if (scrollPersistTimerRef.current === null) {
      scrollPersistTimerRef.current = window.setTimeout(persistScrollPositions, 250);
    }
  }, [persistScrollPositions]);

  const handleScroll = useCallback(() => {
    const element = messagesContainerRef.current;
    if (!element) return;
    const top = element.scrollTop;
    // Following an answer or holding the end only ever moves down, and shrinking
    // content leaves the pane at its end. Any other upward movement then is the
    // reader, even while a write of ours is still settling.
    // While the end is held, the buttons of a finished answer can appear in
    // the same frame as its text shrinks, which looks the same. The height has
    // changed then, and the pane is about to be aligned again.
    const held = heldPosition.current;
    const leaving = (activeTurnRef.current !== null || (held?.end && held.height === element.scrollHeight))
      && top < lastScrollTopRef.current
      && element.scrollHeight - top - element.clientHeight > 1;
    // A new question sits at the top of the pane with its answer still short,
    // which measures the same as following the end. The browser also moves the
    // pane itself when text shrinks. Only a reader at the end of a longer answer
    // asks to follow it.
    if (top > lastScrollTopRef.current && !programmaticScrollRef.current && !held) headingDownRef.current = true;
    const undecided = activeTurnRef.current !== null
      && (!!tailSpacerRef.current?.offsetHeight || !headingDownRef.current);
    lastScrollTopRef.current = top;
    // A smooth programmatic scroll emits scroll events from far above the
    // bottom. Reading those as "the user scrolled away" turned auto-follow
    // back off mid-animation, which made the jump-to-latest button reappear
    // and flicker on every use.
    if (programmaticScrollRef.current && !leaving) return;
    if (leaving) {
      headingDownRef.current = false;
      heldPosition.current?.cancel();
    }
    // Commit before the next frame: a follow already queued for it would write
    // over the reader's position.
    if (leaving) flushSync(() => syncAutoFollow(element, true));
    else if (!heldPosition.current && !undecided) syncAutoFollow(element);
    rememberPlace(element);
  }, [rememberPlace, syncAutoFollow]);

  /** The wheel or key arrives before the scroll it causes, and a frame may fall between. */
  const handleScrollUp = useCallback((event: React.WheelEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => {
    const up = 'deltaY' in event ? event.deltaY < 0 : /Up$|Home/.test(event.key) || (event.shiftKey && event.key === ' ');
    if (!up || event.ctrlKey || !activeTurnRef.current || event.currentTarget.scrollTop <= 0) return;
    headingDownRef.current = false;
    flushSync(() => setAutoFollow(false));
  }, []);

  /** Ends the programmatic-scroll guard, preferring `scrollend` to the timer. */
  const armProgrammaticScrollGuard = useCallback((element: HTMLElement, onSettled?: () => void) => {
    programmaticScrollRef.current = true;
    lastScrollTopRef.current = element.scrollTop;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
      programmaticScrollTimerRef.current = null;
    }
    const release = () => {
      programmaticScrollRef.current = false;
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
      element.removeEventListener('scrollend', release);
      onSettled?.();
      // The scroll events in between were ignored, but this is where it ended.
      if (element.isConnected) rememberPlace(element);
    };
    if ('onscrollend' in window) {
      element.addEventListener('scrollend', release, { once: true });
    }
    // Kept as the fallback even when `scrollend` is available: a smooth scroll
    // that lands on the position it started from never fires the event at all.
    programmaticScrollTimerRef.current = window.setTimeout(release, SMOOTH_SCROLL_SETTLE_MS);
  }, [rememberPlace]);

  /**
   * Reserves enough room after the newest question that it can actually reach
   * the top of the pane. Without it a short exchange has nothing to scroll
   * into and the anchor below silently clamps to the bottom.
   *
   * It shrinks to nothing on its own once the answer outgrows a screenful, so
   * a long response leaves no trailing gap. Written straight to `style` rather
   * than through state: this is measured against a DOM the stream is mutating
   * ~60 times a second, and a re-render per frame is exactly what commit
   * 25a2280 removed.
   */
  const measureTailSpacer = useCallback(() => {
    const pane = messagesContainerRef.current;
    const spacer = tailSpacerRef.current;
    if (!pane || !spacer) return;
    const anchor = reserveAnswerSpaceRef.current && turnAnchorRef.current;
    if (!anchor) {
      spacer.style.height = '0px';
      return;
    }
    const current = spacer.offsetHeight;
    const contentHeight = pane.scrollHeight - current;
    const anchorTop = pane.scrollTop + (anchor.getBoundingClientRect().top - pane.getBoundingClientRect().top);
    const belowAnchor = contentHeight - anchorTop;
    const next = Math.max(0, Math.round(pane.clientHeight - belowAnchor));
    if (next !== current) spacer.style.height = `${next}px`;
  }, []);

  /** A transcript that gets shorter moves the pane up before there is new space below. */
  const keepPlace = useCallback(() => {
    const top = lastScrollTopRef.current;
    measureTailSpacer();
    const pane = messagesContainerRef.current;
    if (pane && reserveAnswerSpaceRef.current && pane.scrollTop < top) pane.scrollTop = top;
  }, [measureTailSpacer]);

  /**
   * Rows take their real height as they come near the viewport, which moves
   * whatever was just scrolled to. Repeat the alignment on each of those resizes,
   * until the layout has had time to settle or the reader does anything.
   */
  const holdPosition = useCallback((pane: HTMLElement, align: () => void, end: boolean, onCancel?: () => void) => {
    heldPosition.current?.cancel();
    const controller = new AbortController();
    const cancel = () => {
      controller.abort();
      window.clearTimeout(timer);
      heldPosition.current = null;
      onCancel?.();
    };
    const timer = window.setTimeout(cancel, POSITION_SETTLE_MS);
    const held = { align: () => { align(); held.height = pane.scrollHeight; }, cancel, end, height: 0 };
    heldPosition.current = held;
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      pane.addEventListener(type, cancel, { signal: controller.signal, passive: true });
    }
    held.align();
    return cancel;
  }, []);

  const holdRow = useCallback((pane: HTMLElement, row: HTMLElement, offset: number, onCancel?: () => void) => {
    // At its estimated height a long row can end above the pane, and Firefox
    // then never measures it.
    row.style.contentVisibility = 'visible';
    return holdPosition(pane, () => {
      if (!pane.contains(row)) return;
      const delta = row.getBoundingClientRect().top - pane.getBoundingClientRect().top - offset;
      if (Math.abs(delta) > 1) pane.scrollTop = Math.max(0, pane.scrollTop + delta);
    }, false, () => {
      row.style.contentVisibility = '';
      onCancel?.();
    });
  }, [holdPosition]);

  const holdEnd = useCallback((pane: HTMLElement) => {
    holdPosition(pane, () => { pane.scrollTop = pane.scrollHeight; }, true);
  }, [holdPosition]);

  const scrollToLatest = useCallback(() => {
    setAutoFollow(true);
    const element = messagesContainerRef.current;
    if (!element) return;
    // The jump button is about to disappear. Move focus now so a later
    // scroll completion cannot steal it from the composer or Sources.
    element.focus({ preventScroll: true });
    if (reduceMotion) {
      holdEnd(element);
      return;
    }
    skipNextAutoFollowRef.current = true;
    // Rows on the way down are measured as they pass, so a long animation chases
    // an end that keeps moving. Animate the last screens only, then stay with
    // the real end unless the reader stepped in.
    const near = element.scrollHeight - element.clientHeight * 3;
    if (element.scrollTop < near) element.scrollTop = near;
    holdPosition(element, () => undefined, false);
    const animation = heldPosition.current;
    armProgrammaticScrollGuard(element, () => {
      if (animation && heldPosition.current === animation) holdEnd(element);
    });
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
  }, [armProgrammaticScrollGuard, holdEnd, holdPosition, reduceMotion]);

  const scheduleTailSpacerMeasure = useCallback(() => {
    // Before paint, so the reader never sees the rows move.
    heldPosition.current?.align();
    if (spacerFrameRef.current !== null) return;
    spacerFrameRef.current = requestAnimationFrame(() => {
      spacerFrameRef.current = null;
      measureTailSpacer();
      heldPosition.current?.align();
    });
  }, [measureTailSpacer]);

  // Driven by ResizeObserver rather than by an effect keyed on streamingState:
  // that state is a fresh object every animation frame, so an effect would run
  // ~60 times a second and force a layout read each time.
  useEffect(() => {
    const pane = messagesContainerRef.current;
    const content = transcriptContentRef.current;
    if (!pane || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scheduleTailSpacerMeasure);
    observer.observe(pane);
    observer.observe(content);
    return () => {
      observer.disconnect();
      if (spacerFrameRef.current !== null) {
        cancelAnimationFrame(spacerFrameRef.current);
        spacerFrameRef.current = null;
      }
    };
  }, [scheduleTailSpacerMeasure]);

  // Follow preference and visibility are separate. The bottom of the actual
  // transcript can still be in view while a new answer is anchored. Observe
  // the start of the spacer so its reserved height never counts as content.
  useEffect(() => {
    const pane = messagesContainerRef.current;
    const end = tailSpacerRef.current;
    if (!pane || !end || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setUnseenContent(!entry.isIntersecting);
    }, { root: pane, rootMargin: '0px 0px 1px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, []);

  const focusTranscriptTarget = useCallback((pane: HTMLElement) => {
    const id = pendingMessageTargetRef.current;
    const target = id && document.getElementById(MESSAGE_ROW_ID + id);
    if (!target || !pane.contains(target)) return false;
    pendingMessageTargetRef.current = null;
    // Focus first: taking it from a previous target ends that one's hold.
    target.focus({ preventScroll: true });
    const cancel = holdRow(pane, target, 16, () => {
      target.classList.remove('wf-message-permalink-target');
      target.removeEventListener('blur', cancel);
    });
    target.addEventListener('blur', cancel);
    target.classList.add('wf-message-permalink-target');
    skipNextAutoFollowRef.current = true;
    setAutoFollow(false);
    return true;
  }, [holdRow]);

  /**
   * One scroll per turn: the question the user just asked moves to the top of
   * the pane and the answer is written into the stationary space below it.
   * Chasing the end of the text instead — which is what this replaces — slides
   * every line upward under the reader while they are trying to read it.
   *
   * Opening the app or switching conversations is handled here too, and first,
   * so that loading a finished exchange lands at its end rather than anchoring
   * a question that was answered days ago.
   */
  useLayoutEffect(() => {
    const pane = messagesContainerRef.current;
    if (!pane) return;

    if (anchoredConversationRef.current !== currentConversationId) {
      heldPosition.current?.cancel();
      anchoredConversationRef.current = currentConversationId;
      lastAnchoredMessageIdRef.current = lastUserMessageId ?? null;
      // A branch made by Edit or Regenerate opens with its question already asked.
      const turn = activeTurnRef.current;
      const asking = turn?.conversationId === currentConversationId;
      // A resize after restoring a finished transcript must not reserve
      // another viewport for the answer that is already on screen.
      reserveAnswerSpaceRef.current = asking;
      measureTailSpacer();
      const focusApproach = pendingApproachFocusRef.current === currentConversationId;
      pendingApproachFocusRef.current = null;
      if (focusTranscriptTarget(pane)) return;
      const place = asking ? [turn.userMessageId, 0] as const : scrollPositionsRef.current[currentConversationId];
      const row = place && document.getElementById(MESSAGE_ROW_ID + place[0]);
      if (row && pane.contains(row)) {
        holdRow(pane, row, place[1]);
        skipNextAutoFollowRef.current = true;
        setAutoFollow(false);
      } else {
        holdEnd(pane);
        setAutoFollow(true);
      }
      lastScrollTopRef.current = pane.scrollTop;
      if (focusApproach) {
        // Edit/regenerate forks can omit the original message entirely. The
        // triggering button unmounted with the previous conversation, so give
        // keyboard and screen-reader users a stable place in this transcript.
        pendingMessageTargetRef.current = null;
        pane.focus({ preventScroll: true });
      }
      return;
    }

    if (focusTranscriptTarget(pane)) return;

    if (!lastUserMessageId || showCaptcha) return;
    if (lastAnchoredMessageIdRef.current === lastUserMessageId) return;
    lastAnchoredMessageIdRef.current = lastUserMessageId;
    headingDownRef.current = false;
    const anchor = turnAnchorRef.current;
    if (!anchor) return;
    heldPosition.current?.cancel();
    // The spacer has to be in place before the scroll, or there is nothing to
    // scroll into and the browser clamps the target back to the bottom.
    reserveAnswerSpaceRef.current = true;
    measureTailSpacer();
    const top = pane.scrollTop + (anchor.getBoundingClientRect().top - pane.getBoundingClientRect().top);
    // Tail-follow has to stand down for the anchor to survive: it re-runs on
    // every streamed frame, so leaving it on pinned the pane to the end of the
    // text and the question never reached the top at all. It cannot be decided
    // from geometry here either — mid-turn, "the answer fits on screen" and
    // "the answer has not arrived yet" measure identically. "Jump to latest"
    // is how the reader opts back into following.
    setAutoFollow(false);
    if (reduceMotion) {
      // Rows above are still taking their real height, as they do for a chat that opens.
      holdRow(pane, anchor, 0);
      return;
    }
    armProgrammaticScrollGuard(pane);
    pane.scrollTo({ top, behavior: 'smooth' });
  }, [
    armProgrammaticScrollGuard,
    currentConversationId,
    currentConversation.messages.length,
    focusTranscriptTarget,
    holdEnd,
    holdRow,
    lastUserMessageId,
    measureTailSpacer,
    reduceMotion,
    searchTarget,
    showCaptcha,
  ]);

  const autoFollowRef = useRef(autoFollow);
  useEffect(() => { autoFollowRef.current = autoFollow; }, [autoFollow]);

  /**
   * Once a turn ends the ambiguity is gone, so the offer to follow can be
   * settled honestly: an answer that fit on screen leaves nothing below the
   * fold and should not keep showing "Jump to latest".
   */
  useEffect(() => {
    if (isLoading) {
      turnWasLoadingRef.current = true;
      return;
    }
    if (!turnWasLoadingRef.current) return;
    turnWasLoadingRef.current = false;
    const following = autoFollowRef.current;
    const frame = requestAnimationFrame(() => {
      const pane = messagesContainerRef.current;
      if (!pane) return;
      measureTailSpacer();
      syncAutoFollow(pane);
      // The answer's buttons and sources arrive a moment after its text.
      // Leaving for another chat ends the turn too, and that chat may be opening at a saved place.
      if (following && heldPosition.current?.end !== false) holdEnd(pane);
      // The finished answer has another id than the row that was being read.
      rememberPlace(pane);
    });
    return () => cancelAnimationFrame(frame);
  }, [holdEnd, isLoading, measureTailSpacer, rememberPlace, syncAutoFollow]);

  /**
   * Tail-follow, opt-in. After a turn is anchored the reader sits at the top
   * of their own question rather than at the bottom, so this does not fire
   * until they scroll down or press "Jump to latest" — at which point an
   * answer still being written keeps up.
   */
  useEffect(() => {
    if (!autoFollow) return;
    if (skipNextAutoFollowRef.current) {
      skipNextAutoFollowRef.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const element = messagesContainerRef.current;
      if (!element) return;
      const before = element.scrollTop;
      element.scrollTop = element.scrollHeight;
      // The write emits a scroll event of its own every streamed frame; the
      // guard keeps the scroll handler from reading it as the reader moving
      // away and re-persisting the position each time. Only a write that
      // actually moved the pane emits one, though — arming on a no-op guards
      // nothing of ours and would suppress the reader's own scrolling for the
      // settle window, which is precisely the mis-arm the guard warns about.
      if (element.scrollTop !== before) armProgrammaticScrollGuard(element);
    });
    return () => cancelAnimationFrame(frame);
  }, [armProgrammaticScrollGuard, autoFollow, currentConversation.messages]);

  const persistInterruptedTurn = useCallback((active: ActiveTurn | null) => {
    if (active && conversationsRef.current[active.conversationId] && !storageLoadUnavailableRef.current) {
      // Unmount (navigation/account switch) interrupted a turn; persist the
      // result directly since no further renders will run. This mirrors what
      // the Stop button produces: partial output becomes an interrupted
      // answer row instead of vanishing, and a branch operation interrupted
      // before any output restores its original messages rather than leaving
      // the prior answer truncated on disk.
      const conversation = conversationsRef.current[active.conversationId];
      const restored = {
        ...conversation,
        needsServerResync: true,
        ...(!active.partialText.trim() && active.rollbackMessages ? undoTurn(conversation, active)
          : { messages: [...conversation.messages, unfinishedAnswer(active)] }),
        updatedAt: Math.max(Date.now(), conversation.updatedAt + 1),
      };
      saveStore(userId, {
        version: 5,
        conversations: {
          ...conversationsRef.current,
          [active.conversationId]: restored,
        },
        tombstones: tombstonesRef.current,
        explicitDeletions: explicitDeletionsRef.current,
        pendingServerDeletions: pendingDeletionsRef.current,
        trimmed: {},
      }, currentConversationIdRef.current);
    }
  }, [userId]);

  // Closing the tab never unmounts React. If the page comes back from the
  // back/forward cache, the turn goes on and its newer copy replaces this one.
  useEffect(() => {
    const save = () => persistInterruptedTurn(activeTurnRef.current);
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, [persistInterruptedTurn]);

  useEffect(() => () => {
    const active = activeTurnRef.current;
    activeTurnRef.current = null;
    active?.controller.abort();
    if (streamingFrameRef.current !== null) cancelAnimationFrame(streamingFrameRef.current);
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    heldPosition.current?.cancel();
    persistScrollPositions();
    persistInterruptedTurn(active);
    stopAudioIfLoaded();
  }, [persistInterruptedTurn, persistScrollPositions]);

  const sortedConversations = useMemo(
    () => Object.values(conversations).filter(chat => !chat.composerOnly).sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations]
  );
  const relatedApproachesByMessage = useMemo(() => {
    const related = new Map<string, Conversation[]>();
    for (const conversation of sortedConversations) {
      const lineage = conversation.lineage;
      if (!lineage || lineage.parent_conversation_id !== currentConversationId) continue;
      const approaches = related.get(lineage.fork_message_id) ?? [];
      approaches.push(conversation);
      related.set(lineage.fork_message_id, approaches);
    }
    return related;
  }, [currentConversationId, sortedConversations]);
  /** The first row while a chat is being opened, and where it was. */
  const openingEdgeRef = useRef<{ row: HTMLElement; top: number } | null>(null);

  useEffect(() => {
    if (!opening) return;
    const measure = () => {
      const row = messagesContainerRef.current?.querySelector('article');
      openingEdgeRef.current = row ? { row, top: row.offsetTop } : null;
    };
    measure();
    const frame = requestAnimationFrame(() => {
      measure();
      startTransition(() => setHydratedConversationId(currentConversationId));
    });
    return () => cancelAnimationFrame(frame);
  }, [currentConversationId, opening]);

  useLayoutEffect(() => {
    const pane = messagesContainerRef.current;
    if (!pane) return;
    // Firefox moves the reader for rows added above as soon as anything reads
    // the layout, which would count them twice.
    if (opening) {
      pane.style.overflowAnchor = 'none';
      return;
    }
    const edge = openingEdgeRef.current;
    openingEdgeRef.current = null;
    if (edge && pane.contains(edge.row)) {
      const before = pane.scrollTop;
      if (autoFollow) {
        pane.scrollTop = pane.scrollHeight;
      } else {
        pane.scrollTop = before + edge.row.offsetTop - edge.top;
        heldPosition.current?.align();
      }
      if (pane.scrollTop !== before) armProgrammaticScrollGuard(pane);
    }
    pane.style.overflowAnchor = '';
  }, [armProgrammaticScrollGuard, autoFollow, opening]);

  const familyApproaches = useMemo(() => {
    const familyId = currentConversation.lineage?.family_id ?? currentConversation.id;
    return sortedConversations.filter(item => (item.lineage?.family_id ?? item.id) === familyId);
  }, [currentConversation.id, currentConversation.lineage?.family_id, sortedConversations]);

  const usageVisible = showUsageMeter && !!usage?.logged_in && !usage.unavailable;
  const usageTierLabel = usage?.tier === 'premium'
    ? 'Premium Supporter'
    : usage?.tier === 'unlimited' ? 'Staff' : 'Free';
  const usageText = usage?.unlimited
    ? `${usage.used ?? 0} today`
    : `${usage?.used ?? 0} / ${usage?.limit ?? 0} today`;
  const usageTooltip = `AI messages today · ${usageTierLabel}`;
  const currentCloudSynced = !isGuest
    && !saveWarning(currentConversation) && !currentConversation.clearPending
    && Boolean(currentConversation.cloudRevision)
    && currentConversation.cloudSyncedLocalUpdatedAt === currentConversation.updatedAt;
  const attachmentControls = useMemo(() => isGuest ? undefined : (
    <React.Suspense fallback={(
      // Reserve the compact button footprint. A text placeholder here can
      // force the mobile composer to six lines until the tray is ready.
      <div role="status" aria-label="Loading attachment tools" className="wf-attach-fallback">
        <Spinner size={16} aria-hidden />
      </div>
    )}>
      <AttachmentTray
        key={currentConversationId}
        signedIn
        conversationId={currentConversationId}
        attachments={currentComposerAttachments}
        generation={stageGeneration}
        pdfReview={capabilities.features.pdf_review}
        onChange={handleComposerAttachmentsChange}
        onBusyChange={handleAttachmentBusyChange}
        onRemoveAttachment={handleRemoveComposerAttachment}
        maxMessageBytes={MAX_MESSAGE_BYTES - (currentQuote ? byteLength(currentQuote.prefix) : 0)}
        disabled={!optionsReady || isLoading || showCaptcha || !isOnline || (staging.blocked && staging.state !== 'missing')}
        diagnosticCapability={{
          enabled: capabilities.features.diagnostics,
          maxAttachments: capabilities.limits.max_attachments,
          maxImageBytes: capabilities.limits.max_image_bytes,
          maxTextFileBytes: capabilities.limits.max_text_file_bytes,
          maxTotalTextBytes: capabilities.limits.max_total_text_bytes,
          maxTotalImageBytes: capabilities.limits.max_total_image_bytes,
        }}
      />
    </React.Suspense>
  ), [
    currentComposerAttachments,
    currentConversationId,
    currentQuote,
    handleAttachmentBusyChange,
    handleComposerAttachmentsChange,
    handleRemoveComposerAttachment,
    isGuest,
    isLoading,
    isOnline,
    optionsReady,
    showCaptcha,
    capabilities,
    stageGeneration,
    staging.state,
    staging.blocked,
  ]);
  const localOnlyReason = !isGuest && saveWarning(currentConversation);
  const pausedElsewhere = !isGuest && !localOnlyReason && Object.values(conversations).some(saveWarning);
  const pendingCloudChanges = isGuest ? 0 : Object.values(conversations).filter(conversation => (
    cloudSyncable(conversation) && conversation.cloudSyncedLocalUpdatedAt !== conversation.updatedAt
  )).length;
  const visibleCloudStatus = isGuest ? 'device' : !isOnline ? 'offline'
    : currentConversation.clearPending || localOnlyReason || pausedElsewhere ? 'error'
    : cloudStatus === 'synced' && pendingCloudChanges > 0 ? 'saving' : cloudStatus;
  const cloudStatusLabel = visibleCloudStatus === 'device' ? 'On this device'
    : visibleCloudStatus === 'loading' ? 'Loading history…'
      : visibleCloudStatus === 'saving' ? 'Saving…'
        : visibleCloudStatus === 'synced' ? 'Synced'
          : visibleCloudStatus === 'offline' ? 'Offline · saved here'
            : 'Sync paused';
  const cloudStatusTooltip = localOnlyReason || cloudError || (pausedElsewhere
    ? 'Another chat needs a local export. Open it from history to keep a copy.'
    : isGuest
    ? 'Guest chats stay in this browser.'
    : visibleCloudStatus === 'synced' ? 'This chat is saved to your account.'
      : 'Changes remain available on this device.');
  const deleteConversation = deleteConversationId ? conversations[deleteConversationId] : undefined;
  const clearConversation = clearConversationId ? conversations[clearConversationId] : undefined;
  const exportCollectionConversations = useMemo(() => exportCollectionIds.flatMap(id => (
    conversations[id] ? [conversations[id]] : []
  )), [conversations, exportCollectionIds]);
  const retryableFailedMessage = useMemo(() => {
    // The banner reports any problem. It can only offer to resend the newest message.
    const last = currentConversation.messages[currentConversation.messages.length - 1];
    return last?.role === 'user' && last.status === 'failed' ? last : undefined;
  }, [currentConversation.messages]);

  const colorMode = useColorMode();
  const matches = searchTarget?.conversationId === currentConversationId
    && currentConversation.messages.some(m => m.id === searchTarget.ids[searchTarget.index])
    ? searchTarget : undefined;
  // A fresh chat holds only its greeting: show the start screen, not a transcript.
  const isNewChat = currentConversation.messages.length === 1
    && currentConversation.messages[0].role === 'ai'
    && currentConversation.messages[0].id.endsWith('_welcome')
    && !isLoading && !currentConversation.lineage;
  useEffect(() => {
    // Synced history and browser navigation can introduce messages without
    // the user ever typing in this tab.
    if (!isNewChat && !messageModule) requestFormatting();
  }, [isNewChat, messageModule, requestFormatting]);
  const openPreferences = useCallback(() => setPreferencesOpen(true), []);
  const moveToMatch = (direction: number) => {
    if (!matches) return;
    openSearchMatches(matches.conversationId, matches.ids,
      (matches.index + direction + matches.ids.length) % matches.ids.length);
  };

  const ShellTag = isStandalone ? 'main' : 'div';
  const HeadingTag = isStandalone ? 'h1' : 'h2';

  return (
    <SourcePanelContext value>
    <ShellTag
      id="wf-chat-window"
      className="wf-chat-window"
    >
      {!panels ? (
        <div
          aria-hidden
          className="wf-rail-placeholder"
          style={{ width: desktopRailCollapsed ? 56 : 256 }}
        />
      ) : (
        <panels.ConversationSidebar
          open={drawerOpen}
          onOpen={openDrawer}
          onClose={closeDrawer}
          conversations={sortedConversations}
          historyLoading={!isGuest && !cloudReady && isOnline && !cloudSyncPaused}
          currentConversationId={currentConversationId}
          onSelectConversation={handleSelectConversation}
          onDeleteConversation={requestDeleteConversation}
          onNewConversation={handleNewConversation}
          onRenameConversation={requestRenameConversation}
          onPinConversation={handlePinConversation}
          onArchiveConversation={handleArchiveConversation}
          onBulkArchive={handleBulkArchive}
          onBulkRestore={handleBulkRestore}
          onBulkDelete={requestBulkDelete}
          onBulkExport={requestBulkExport}
          onSearchUsed={handleHistorySearchUsed}
          onSearchResultOpened={handleHistoryResultOpened}
          onOpenMatches={openSearchMatches}
          onSearchChanged={clearSearchTarget}
          accountName={isGuest ? undefined : userName}
          onOpenPreferences={openPreferences}
          desktopCollapsed={desktopRailCollapsed}
          onToggleDesktopCollapsed={toggleDesktopRail}
        />
      )}

      <div className={isNewChat ? 'wf-chat-main is-new' : 'wf-chat-main'}>
        {/* Just the first row of a fixed-height column — no stickiness needed.
            It was sticky only while the document was the scroller. */}
        <div className="wf-chat-header">
          <button
            type="button"
            className="wf-icon-btn wf-header-menu-btn"
            onClick={openDrawer}
            aria-label="Open chat history"
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            aria-busy={waitingForPanel && drawerOpen}
          >
            {waitingForPanel && drawerOpen ? <Spinner size={18} aria-hidden /> : <Icon name="sidebar" />}
          </button>
          <div className="wf-header-title-wrap">
            <HeadingTag className="wf-header-title">
              {currentConversation.composerOnly ? 'WindowsForum AI' : currentConversation.title}
            </HeadingTag>
          </div>
          {usageVisible && (
            <Tooltip title={usageTooltip}>
              <div className="wf-usage-pill">{usageText}</div>
            </Tooltip>
          )}
          <Tooltip title={cloudStatusTooltip}>
            <button
              type="button"
              className={visibleCloudStatus === 'synced' || visibleCloudStatus === 'device' ? 'wf-sync-status' : 'wf-sync-status is-noteworthy'}
              aria-label={`History status: ${cloudStatusLabel}`}
              aria-haspopup="dialog"
              aria-controls={panels && syncStatusAnchor ? 'wf-sync-status-popover' : undefined}
              aria-expanded={Boolean(syncStatusAnchor)}
              aria-busy={waitingForPanel && Boolean(syncStatusAnchor)}
              onClick={(event) => setSyncStatusAnchor(event.currentTarget)}
            >
              {visibleCloudStatus === 'loading' || visibleCloudStatus === 'saving' || (waitingForPanel && syncStatusAnchor)
                ? <Spinner size={12} aria-hidden />
                : visibleCloudStatus === 'synced'
                  ? <Icon name="cloudCheck" size={18} />
                  : <Icon name="cloudOff" size={18} />}
              <span className="wf-sync-label">{cloudStatusLabel}</span>
            </button>
          </Tooltip>
          <Tooltip title="New chat">
            <button
              type="button"
              className="wf-icon-btn wf-new-chat-mobile"
              onClick={handleNewConversation}
              aria-label="New chat"
            >
              <Icon name="compose" />
            </button>
          </Tooltip>
          <Tooltip title={colorMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
            <button
              type="button"
              className="wf-icon-btn"
              aria-label={colorMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => setColorMode(colorMode === 'dark' ? 'light' : 'dark')}
            >
              <Icon name={colorMode === 'dark' ? 'sun' : 'moon'} />
            </button>
          </Tooltip>
          <Tooltip title="Chat actions">
            <button
              type="button"
              className="wf-icon-btn"
              aria-label="Chat actions"
              aria-busy={waitingForPanel && Boolean(chatMenuAnchor)}
              aria-controls={panels && chatMenuAnchor ? 'wf-chat-actions-menu' : undefined}
              aria-haspopup="menu"
              aria-expanded={chatMenuAnchor ? 'true' : undefined}
              onClick={(event) => setChatMenuAnchor(event.currentTarget)}
            >
              {waitingForPanel && chatMenuAnchor ? <Spinner size={18} aria-hidden /> : <Icon name="more" />}
            </button>
          </Tooltip>
        </div>

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-label="Chat history status updates"
          className="wf-sr-only"
        >
          Chat history: {cloudStatusLabel}
        </div>

        {panels && (
          <>
            <panels.SyncStatusPopover
              anchorEl={syncStatusAnchor}
              onClose={() => setSyncStatusAnchor(null)}
              cloudStatusTooltip={cloudStatusTooltip}
              isGuest={isGuest}
              cloudLastSuccessfulAt={cloudLastSuccessfulAt}
              formatSyncTime={formatSyncTime}
              pendingCloudChanges={pendingCloudChanges}
              storageUnavailable={storageUnavailable}
              cloudErrorAction={localOnlyReason || (pausedElsewhere && !cloudError) ? 'export' : cloudErrorAction}
              isOnline={isOnline}
              visibleCloudStatus={visibleCloudStatus}
              cloudSyncPaused={cloudSyncPaused}
              onRetryCloudHistory={handleRetryCloudHistory}
            />
            <panels.ChatActionsMenu
              anchorEl={chatMenuAnchor}
              onClose={() => setChatMenuAnchor(null)}
              isGuest={isGuest}
              isLoading={isLoading}
              isOnline={isOnline}
              attachmentBusy={attachmentBusy}
              canBranch={!(capabilities.features.branches && !lastUserMessageId)}
              hasCloudRevision={Boolean(currentConversation.cloudRevision)}
              hasTranscript={!isNewChat}
              onRename={() => requestRenameConversation(currentConversationIdRef.current)}
              onBranch={handleBranchConversation}
              onShareLinks={() => setShareLinksOpen(true)}
              onExport={handleExportConversation}
              onPrint={handlePrintConversation}
              onUsage={handleMenuUsage}
              onTemporary={capabilities.features.temporary && !showCaptcha ? () => {
                // A screen change unmounts the normal session. Apply the same
                // draft, attachment, editor and pending-write guards as a reload.
                if (thread || prepareToLeave(true)) {
                  setErrorMessage('Finish or save the current chat first.');
                  return;
                }
                stopListening();
                onTemporary();
              } : undefined}
              onPreferences={() => setPreferencesOpen(true)}
              onWorkspace={workspaceGeneration && !showCaptcha ? () => openWorkspace({}) : undefined}
              onAccountData={() => setAccountDataOpen(true)}
              onClear={handleMenuClear}
              onDelete={() => requestDeleteConversation(currentConversationIdRef.current)}
            />
          </>
        )}

        <div
          ref={messagesContainerRef}
          className="chat-messages-container"
          aria-label="Chat messages"
          role="region"
          tabIndex={isNewChat ? -1 : 0}
          onScroll={handleScroll}
          onWheel={handleScrollUp}
          onKeyDown={handleScrollUp}
        >
          <div ref={transcriptContentRef}>
            {currentConversation.lineage && (
              <div className="wf-related-wrap" style={{ paddingTop: 8 }}>
                {conversations[currentConversation.lineage.parent_conversation_id] ? (
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    disabled={isLoading}
                    onClick={() => openRelatedApproach(currentConversation.lineage!.parent_conversation_id, currentConversation.lineage!.fork_message_id)}
                  >
                    {`View original approach: ${conversations[currentConversation.lineage.parent_conversation_id].title}${conversations[currentConversation.lineage.parent_conversation_id].archivedAt ? ' (archived)' : ''}`}
                  </button>
                ) : (
                  <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Original approach is not available in this history.</span>
                )}
              </div>
            )}
            <div role="log" aria-live="off" inert={isNewChat} aria-hidden={isNewChat || undefined}>
                <TurnInProgress value={isLoading}>
                  {visibleMessages.map((message, offset) => {
                    const index = visibleStartIndex + offset;
                    const isLast = index === currentConversation.messages.length - 1
                      && Boolean(lastUserMessageId);
                    const isLastUser = message.id === lastUserMessageId;
                    const recent = lastAnswer?.chat === currentConversationId && lastAnswer.messageId === message.id
                      ? lastAnswer : undefined;
                    const relatedApproaches = relatedApproachesByMessage.get(message.id) ?? [];
                    return (
                      <React.Fragment key={message.id}>
                        {/* Where a new turn is scrolled to. Zero-height, so it costs
                            the transcript nothing when no turn is in flight. */}
                        {isLastUser && <div ref={turnAnchorRef} aria-hidden data-wf-turn-anchor style={{ height: 0 }} />}
                        <ActivityTrail
                          id={message.id}
                          activities={message.activities ?? []}
                          durationMs={recent?.durationMs}
                        />
                        <MessageComponent
                          msg={message}
                          userAvatar={userAvatar}
                          userName={userName}
                          onEdit={handleEditMessage}
                          onRegenerate={handleRegenerateMessage}
                          canBranch={capabilities.features.branches && index > 0}
                          onRetry={handleRetryMessage}
                          isLastMessage={isLast}
                          isLastUserMessage={isLastUser}
                          isStreaming={false}
                          isBusy={!optionsReady}
                          isSpeaking={speakingMessageId === message.id}
                          onSpeak={ENV.ENABLE_VOICE ? handleSpeakMessage : undefined}
                          onStopSpeaking={handleStopSpeaking}
                          feedback={feedbackByMessage[message.id]}
                          feedbackPending={Boolean(feedbackPending[message.id])}
                          onFeedback={handleSubmitFeedback}
                          answerContext={recent?.context}
                          onQuote={index > 0 ? askAbout : undefined}
                          onEditCopy={index > 0 && capabilities.features.answer_editor && !isLoading && !showCaptcha ? editCopy : undefined}
                          onCopyPermalink={handleCopyMessagePermalink}
                        />
                        {relatedApproaches.length > 0 && (
                          <div className="wf-related-wrap">
                            <details className="wf-related-approaches">
                              <summary>
                                {`${relatedApproaches.length} alternate ${relatedApproaches.length === 1 ? 'approach' : 'approaches'}`}
                              </summary>
                              <ul>
                                {relatedApproaches.map(approach => (
                                  <li key={approach.id}>
                                    <button
                                      type="button"
                                      className="wf-btn wf-btn-sm"
                                      disabled={isLoading}
                                      onClick={() => openRelatedApproach(approach.id, message.id)}
                                      style={{ textAlign: 'left' }}
                                    >
                                      {`Open ${approach.title}${approach.archivedAt ? ' (archived)' : ''}`}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </TurnInProgress>
              </div>

              <StreamingTurnView
                store={streamingStore}
                currentConversationId={currentConversationId}
                isLoading={isLoading}
                userAvatar={userAvatar}
                userName={userName}
                MessageComponent={MessageComponent}
                activeTurnRef={activeTurnRef}
                autoFollow={autoFollow}
                messagesContainerRef={messagesContainerRef}
                skipNextAutoFollowRef={skipNextAutoFollowRef}
                keepPlace={keepPlace}
                armProgrammaticScrollGuard={armProgrammaticScrollGuard}
              />

            {isNewChat && (
              <div className="wf-greeting">
                <p>{thread ? 'Ask about this thread' : 'What’s going on with your PC?'}</p>
                {isGuest && (
                  <span>
                    {storageUnavailable ? 'Browser history unavailable.' : 'Guest history stays on this device.'}
                    {' '}<a href="/register">Register</a> or <a href="/login">log in</a>.
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Height is set imperatively by measureTailSpacer. */}
          <div ref={tailSpacerRef} aria-hidden data-wf-tail-spacer style={{ flexShrink: 0 }} />
        </div>

        {(matches || (!autoFollow && unseenContent)) && (
          <div className="wf-transcript-tools" role="group" aria-label="Transcript navigation">
            {matches && (
              <>
                <span>{matches.index + 1} / {matches.ids.length}</span>
                {matches.ids.length > 1 && <>
                  <button type="button" className="wf-btn wf-btn-sm" aria-label="Previous matching message"
                    onClick={() => moveToMatch(-1)}>Previous</button>
                  <button type="button" className="wf-btn wf-btn-sm" aria-label="Next matching message"
                    onClick={() => moveToMatch(1)}>Next</button>
                </>}
                <button type="button" className="wf-icon-btn" aria-label="Close search matches"
                  onClick={() => {
                    clearSearchTarget();
                    messagesContainerRef.current?.focus({ preventScroll: true });
                  }}><Icon name="close" size={16} /></button>
              </>
            )}
            {!autoFollow && unseenContent && (
              <button type="button" className="wf-btn wf-btn-contained wf-btn-sm jump-to-latest" onClick={scrollToLatest}>
                Jump to latest
              </button>
            )}
          </div>
        )}

        {isNewChat && !thread && showExamples && (
          <div className="wf-starters" role="group" aria-label="Suggestions">
            {STARTER_ACTIONS.map(starter => (
              <button
                key={starter.id}
                type="button"
                aria-pressed={starterHint === starter.hint}
                onClick={() => {
                  setStarter(starterHint === starter.hint ? undefined : { conversationId: currentConversationId, hint: starter.hint });
                  textFieldRef.current?.querySelector('textarea')?.focus({ preventScroll: true });
                  reportClientEvent('starter_selected', { outcome: starter.id });
                }}
              >
                {starter.title}
              </button>
            ))}
          </div>
        )}

        <div
          role="status"
          aria-live="polite"
          className="wf-sr-only"
        >
          {announcement}
        </div>

        {isOnline && checkedCapabilities === null && (
          <BannerAlert severity="warning" className="wf-banner-inline" action={
            <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => setCapabilities(undefined)}>Retry options</button>
          }>
            Some chat options could not load. You can still send text.
          </BannerAlert>
        )}
        {(!isOnline || errorMessage) && (
          <BannerAlert
            severity={isOnline ? 'error' : 'warning'}
            variant="outlined"
            role="alert"
            className="wf-banner-inline"
            action={isOnline ? (
              <>
                {retryableFailedMessage && !isLoading && (
                  <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => handleRetryMessage(retryableFailedMessage.id)}>
                    Retry
                  </button>
                )}
                <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => setErrorMessage('')}>
                  Dismiss
                </button>
              </>
            ) : undefined}
          >
            {isOnline ? errorMessage : 'You are offline. Drafts stay saved on this device; reconnect to send.'}
          </BannerAlert>
        )}

        {capabilities.features.branches && familyApproaches.length > 1 && (
          <div className="wf-branches-bar">
            <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined" disabled={isLoading || showCaptcha || attachmentBusy}
              onClick={() => { compare(true); reportClientEvent('comparison', { outcome: 'view_replies' }); }}>Compare replies</button>
            <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Alternate approach</span>
            {currentConversation.lineage && conversations[currentConversation.lineage.parent_conversation_id] && (
              <button type="button" className="wf-btn wf-btn-sm" disabled={isLoading} onClick={() => handleSelectConversation(currentConversation.lineage!.parent_conversation_id)}>Original approach</button>
            )}
            {familyApproaches.map((item, index) => (
              <button key={item.id} type="button" className="wf-btn wf-btn-sm" disabled={isLoading || item.id === currentConversationId} onClick={() => handleSelectConversation(item.id)} aria-label={`Open approach ${index + 1}: ${item.title}`}>{index + 1}</button>
            ))}
          </div>
        )}
        {localOnlyReason && (
          <div className="wf-usage-panel" role="alert">
            <div>{localOnlyReason} Export the full local copy before starting a new chat. New chats start without this history.</div>
            <button type="button" className="wf-btn wf-btn-sm" onClick={handleExportConversation}>Export local copy</button>
          </div>
        )}
        {usagePanel !== undefined && <UsagePanel value={usagePanel} onDismiss={dismissUsage} />}
        <ComposerSection
          inputStore={inputStore}
          quote={currentQuote?.prefix}
          onRemoveQuote={removeQuote}
          selectionAction={<>
            {scope === 'compare' && <label className="wf-field" style={{ margin: '0 8px 6px', width: 'auto' }}>
              <span className="wf-field-label">Public search terms</span>
              <input id="wf-comparison-terms" type="text" className="wf-field-control" aria-label="Public search terms"
                placeholder="Windows 11 24H2 update error" autoComplete="off" value={terms}
                aria-describedby="wf-search-help" disabled={isLoading || showCaptcha}
                onChange={e => setTerms(e.target.value)} />
              <span id="wf-search-help" className="wf-field-helper">
                {terms.trim() && !validSearch(terms.trim()) ? 'Use up to 160 characters and 320 bytes.'
                  : 'Only these terms go to Microsoft and WindowsForum. Leave out private details. This check may take longer.'}
              </span>
            </label>}
            {(['device', 'project'] as const).map(kind => {
              const chosen = selection[kind];
              return chosen && <div key={kind} className="wf-composer-hint">
                <button className="wf-btn wf-btn-sm" type="button" disabled={isLoading || showCaptcha}
                  onClick={() => openWorkspace({ id: chosen.id })}>
                  <Icon name={kind === 'device' ? 'install' : 'pin'} size={16} />
                  {chosen.title} · This question
                </button>
                <button className="wf-icon-btn" aria-label={`Remove ${kind} context`} type="button" disabled={isLoading || showCaptcha}
                  onClick={() => setSelection(current => ({ ...current, [kind]: undefined }))}><Icon name="close" size={16} /></button>
              </div>;
            })}
            {stageGeneration && !isLoading && !attachmentBusy && !showCaptcha && staging.state !== 'ready' && staging.state !== 'checking' && (
              <div className="wf-composer-hint" role="status">
                {staging.state === 'reset' ? <>
                  Your saved chat data changed. Reload to sync your workspace.
                  <button type="button" className="wf-btn wf-btn-sm" onClick={() => { if (mayReloadChat()) window.location.reload(); }}>Reload chat</button>
                </> : staging.state === 'failed' ? <>
                  Could not verify files. Your draft is safe.
                  <button type="button" className="wf-btn wf-btn-sm" onClick={staging.refresh}>Retry file check</button>
                </> : <>
                  {staging.state === 'storage' ? 'Files verified. Browser storage is full.' : 'A file was removed, used or expired. Attach it again or continue without it.'}
                  <button type="button" className="wf-btn wf-btn-sm" onClick={staging.acknowledge}>
                    {staging.state === 'storage' ? 'Dismiss' : 'Continue without missing files'}
                  </button>
                </>}
              </div>
            )}
            {thread && (
              <div className="wf-composer-hint">
                <span>
                  {thread.preview ? <>
                    <a href={thread.preview.url} target="_blank" rel="noopener noreferrer">{thread.preview.title}</a>
                    {' · '}{thread.preview.count} public post{thread.preview.count === 1 ? '' : 's'} (excerpts)
                  </> : threadDenied ? 'Thread previews are unavailable.' : thread.failed ? <>Thread unavailable or changed.
                    <button type="button" className="wf-btn wf-btn-sm" onClick={() => setThread({ id: thread.id })}>Preview again</button>
                  </> : 'Checking public thread…'}
                </span>
                <button type="button" className="wf-icon-btn" aria-label="Remove thread" disabled={isLoading || showCaptcha}
                  onClick={() => setThread(undefined)}><Icon name="close" size={16} /></button>
              </div>
            )}
            {messageModule && !isNewChat && !showCaptcha && !currentQuote
              && <messageModule.QuoteSelection key={currentConversationId} pane={messagesContainerRef} onQuote={askAbout} />}
          </>}
          sourceControl={<>
            {workspaceGeneration && !showCaptcha && (
              <Tooltip title="Use a device or project">
                <button type="button" className="wf-icon-btn wf-work-open" aria-label="Use a device or project"
                  disabled={isLoading || attachmentBusy} onClick={() => openWorkspace({})}>
                  <Icon name="pin" size={17} />
                </button>
              </Tooltip>
            )}
            {capabilities.features.source_check && (
            <label className="wf-btn wf-btn-sm wf-scope">
              <Icon name="search" size={16} />
              <span>{scope === 'microsoft' ? 'Microsoft' : scope === 'forum' ? 'Forum' : scope === 'compare' ? 'Compare' : 'Automatic'}</span>
              <Icon name="chevronDown" size={14} />
              <select aria-label="Source for this question" value={scope ?? ''} disabled={isLoading || showCaptcha}
                onChange={e => { setTerms(''); setScope(e.target.value as TurnOptions['source_scope'] || undefined); }}>
                <option value="">Automatic</option>
                <option value="microsoft">Check Microsoft</option>
                <option value="forum">Find similar forum threads</option>
                {capabilities.features.source_compare && <option value="compare">Compare Microsoft and WindowsForum</option>}
              </select>
            </label>
            )}
          </>}
          setInput={handleComposerInput}
          isLoading={isLoading}
          busyAction={thread && !thread.preview ? 'Review thread' : busyAction || (!isLoading && staging.blocked
            ? staging.state === 'checking' ? 'Checking files…' : 'Review files' : undefined)}
          isListening={isListening}
          isSpeechRecognitionSupported={isSpeechRecognitionSupported}
          isMuted={isMuted}
          onToggleMute={toggleMute}
          voiceEnabled={ENV.ENABLE_VOICE}
          isOffline={!isOnline}
          maxMessageBytes={MAX_MESSAGE_BYTES}
          onSend={handleSend}
          onStop={handleStop}
          onStartListening={handleStartListening}
          onStopListening={finishListening}
          placeholder={thread ? 'Ask about this thread' : isNewChat ? 'Describe the problem or paste an error' : 'Reply'}
          starterHint={isNewChat && showExamples ? starterHint : undefined}
          onDismissStarter={dismissStarter}
          textFieldRef={textFieldRef}
          attachmentControls={attachmentControls}
        />

        {/* The forum's breadcrumb ad, relocated here from above the chat so it
            cannot take 280px (390px on a phone) out of a viewport that no
            longer scrolls. Renders nothing for members or off the embed. */}
        {isGuest && (
          <React.Suspense fallback={window.__wfAdGate?.load === 'none' && <div className="wf-chat-ad" />}>
            <AdSlot isGuest />
          </React.Suspense>
        )}
      </div>
      <div id={SOURCE_PANEL_ID} className="wf-source-panel-host" />

      {/* A fixed overlay cannot move document flow. Inline in the transcript
          this widget shifted the layout four times per challenge — the user's
          message was pulled out of the transcript, the composer refilled, an
          error line appeared, and then the iframe arrived asynchronously and
          grew ~65px — and every one of those shifts moved the reader.
          `keepMounted` so #turnstile-container exists for api.render(). */}
      {dialogs && (
        <>
          <dialogs.Dialog
            open={showCaptcha}
            onClose={cancelPendingCaptcha}
            keepMounted
            aria-labelledby="wf-captcha-title"
            aria-describedby="wf-captcha-notice"
            className="wf-captcha-dialog"
          >
            <dialogs.DialogTitle id="wf-captcha-title" style={{ fontSize: 16 }}>Quick security check</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <div id="wf-captcha-notice" role="status">
                {showCaptcha && (captchaNotice || 'Loading security check…')}
              </div>
              <div id="turnstile-container" role="group" aria-label="Security check" tabIndex={0} />
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" onClick={cancelPendingCaptcha}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-outlined" onClick={retrySecurityCheck} disabled={!captchaNotice}>
                Retry check
              </button>
            </dialogs.DialogActions>
          </dialogs.Dialog>

          <dialogs.Dialog
            open={Boolean(renameConversationId)}
            onClose={() => setRenameConversationId(null)}
            aria-labelledby="wf-rename-chat-title"
            fullWidth
            maxWidth="xs"
          >
            <dialogs.DialogTitle id="wf-rename-chat-title">Rename chat</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <dialogs.TextField
                autoFocus
                label="Chat name"
                value={renameTitle}
                onChange={(event) => setRenameTitle(event.target.value.slice(0, 80))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.keyCode !== 229 && renameTitle.trim()) confirmRenameConversation();
                }}
                maxLength={80}
                helperText={`${renameTitle.length} / 80`}
                style={{ marginTop: 4 }}
              />
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" onClick={() => setRenameConversationId(null)}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-contained" disabled={!renameTitle.trim()} onClick={confirmRenameConversation}>Save</button>
            </dialogs.DialogActions>
          </dialogs.Dialog>

          <dialogs.Dialog
            open={Boolean(deleteConversationId)}
            onClose={() => setDeleteConversationId(null)}
            aria-labelledby="wf-delete-chat-title"
          >
            <dialogs.DialogTitle id="wf-delete-chat-title">Delete chat?</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <p style={{ margin: 0 }}>
                “{deleteConversation?.title ?? 'This chat'}” will be removed from this device and queued for secure server deletion. This cannot be undone.
              </p>
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" onClick={() => setDeleteConversationId(null)}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-error" onClick={confirmDeleteConversation}>Delete</button>
            </dialogs.DialogActions>
          </dialogs.Dialog>

          <dialogs.Dialog
            open={Boolean(clearConversationId)}
            onClose={() => setClearDialog(undefined)}
            aria-labelledby="wf-clear-chat-title"
          >
            <dialogs.DialogTitle id="wf-clear-chat-title">Clear messages?</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <p style={{ margin: 0 }}>
                All messages in “{clearConversation?.title ?? 'this chat'}” will be removed. The chat and its title will remain in history. This cannot be undone.
              </p>
              {!isGuest && <p>This clears saved messages and reply details across devices and revokes this chat’s share links. Uploaded files keep their existing expiration dates. Your unsent draft stays here.</p>}
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" onClick={() => setClearDialog(undefined)}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-error" onClick={confirmClearConversation}>Clear messages</button>
            </dialogs.DialogActions>
          </dialogs.Dialog>

          <dialogs.Dialog
            open={bulkDeleteConversationIds.length > 0}
            onClose={() => setBulkDeleteConversationIds([])}
            aria-labelledby="wf-bulk-delete-chat-title"
          >
            <dialogs.DialogTitle id="wf-bulk-delete-chat-title">Delete selected chats?</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <p style={{ margin: 0 }}>
                {bulkDeleteConversationIds.length} selected {bulkDeleteConversationIds.length === 1 ? 'chat' : 'chats'} will be removed from this device and queued for secure server deletion. This cannot be undone.
              </p>
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" onClick={() => setBulkDeleteConversationIds([])}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-error" onClick={confirmBulkDelete}>Delete selected</button>
            </dialogs.DialogActions>
          </dialogs.Dialog>

          <dialogs.Dialog open={Boolean(pendingFork)} onClose={() => { if (!isClearing) setPendingFork(undefined); }} aria-labelledby="wf-fork-files-title" fullWidth maxWidth="sm">
            <dialogs.DialogTitle id="wf-fork-files-title">Choose evidence for the alternate approach</dialogs.DialogTitle>
            <dialogs.DialogContent>
              <p style={{ margin: '0 0 8px', fontSize: '0.875rem' }}>The original chat stays saved. Only the files you select will be copied to the new branch.</p>
              <div className="wf-stack-sm">
                {pendingFork?.attachments.map(attachment => (
                  <dialogs.Checkbox
                    key={attachment.id}
                    checked={selectedForkAttachments.includes(attachment.id)}
                    disabled={isClearing}
                    onChange={event => setSelectedForkAttachments(previous => event.target.checked ? [...previous, attachment.id] : previous.filter(id => id !== attachment.id))}
                    label={`${attachment.name} (${attachment.size.toLocaleString()} bytes)`}
                  />
                ))}
              </div>
              {selectedForkAttachments.length > capabilities.limits.max_attachments && <BannerAlert severity="warning">Choose at most {capabilities.limits.max_attachments} files.</BannerAlert>}
            </dialogs.DialogContent>
            <dialogs.DialogActions>
              <button type="button" className="wf-btn" disabled={isClearing} onClick={() => setPendingFork(undefined)}>Cancel</button>
              <button type="button" className="wf-btn wf-btn-contained" disabled={isClearing || selectedForkAttachments.length > capabilities.limits.max_attachments} onClick={() => { if (pendingFork) void createPreservedFork(pendingFork, selectedForkAttachments); }}>Create alternate approach</button>
            </dialogs.DialogActions>
          </dialogs.Dialog>
        </>
      )}

      {!isGuest && shareLinksOpen && (
        <React.Suspense fallback={null}>
          <ShareLinksDialog
            open
            onClose={() => setShareLinksOpen(false)}
            signedIn
            conversationId={currentConversation.cloudRevision ? currentConversation.id : undefined}
            conversationTitle={currentConversation.title}
            conversationRevision={currentCloudSynced ? currentConversation.cloudRevision : undefined}
            onShareCreated={() => setAnnouncement('A new share link was created. Its token is shown only in the share-links dialog.')}
          />
        </React.Suspense>
      )}

      {comparing && <React.Suspense fallback={<div role="status">Opening comparison…</div>}>
        <CompareReplies current={currentConversationId} family={familyApproaches} onClose={() => compare(false)} />
      </React.Suspense>}

      {workspace && (
        <React.Suspense fallback={<div role="status">Opening workspace…</div>}>
          <WorkspaceDialog initial={workspace} generation={workspaceGeneration} selection={selection} onSelection={setSelection}
            onClose={() => openWorkspace(undefined)}
            currentChat={currentConversationId}
            onOpenChat={async (id, signal) => {
              const saved = conversationsRef.current[id] ? undefined : (await ChatAPI.getSavedConversation(id, { signal })).conversation;
              if (signal.aborted) return;
              if (tombstonesRef.current[id] !== undefined || (saved && saved.id !== id)) throw new Error('This chat is unavailable.');
              const chat = conversationsRef.current[id] ?? (saved && savedConversationToLocal(saved));
              if (!chat) throw new Error('Refresh your chat history and try again.');
              if (!conversationsRef.current[id]) {
                setConversations(previous => enforceCapWithLocalTrim({ ...previous, [id]: chat }, id));
              }
              openWorkspace(undefined);
              handleSelectConversation(id, true, chat);
            }} />
        </React.Suspense>
      )}

      {!isGuest && accountDataOpen && (
        <React.Suspense fallback={null}>
          <AccountDataDialog
            open
            onClose={() => setAccountDataOpen(false)}
            signedIn
            onDeleteAllStarting={quiesceCloudSync}
            onDeleteAllSucceeded={handleDeleteAllSavedDataSucceeded}
            onDeleteAllFinished={({ serverDeleted, localResetSucceeded }) => {
              // If the irreversible server deletion succeeded but the local
              // reset failed, keep syncing paused. Resuming here could upload
              // an unsynced in-memory conversation and recreate account data.
              if (!serverDeleted || localResetSucceeded) resumeCloudSync();
            }}
            onExportDownloaded={() => setAnnouncement('Your saved AI chat data export was downloaded.')}
          />
        </React.Suspense>
      )}

      {preferencesOpen && (
        <React.Suspense fallback={null}>
          <PreferencesDialog
            open
            onClose={() => setPreferencesOpen(false)}
            voiceEnabled={ENV.ENABLE_VOICE}
          />
        </React.Suspense>
      )}

      {exportConversationOpen && (
        <React.Suspense fallback={null}>
          <ExportConversationDialog
            open
            onClose={() => setExportConversationOpen(false)}
            conversation={currentConversation}
            onCompleted={handleConversationExportCompleted}
          />
        </React.Suspense>
      )}

      {exportCollectionIds.length > 0 && (
        <React.Suspense fallback={null}>
          <ExportConversationCollectionDialog
            open
            onClose={() => setExportCollectionIds([])}
            conversations={exportCollectionConversations}
            onCompleted={handleCollectionExportCompleted}
          />
        </React.Suspense>
      )}
    </ShellTag>
    </SourcePanelContext>
  );
};

export const ChatWindow: React.FC<ChatWindowProps> = (props) => {
  const panels = useChatPanels();
  const [temporary, setTemporary] = useState(false);
  const endTemporary = useCallback(() => setTemporary(false), []);
  const [shareToken, setShareToken] = useState(safeShareToken);
  const [restoring] = useState(() => !!shareToken || needsHistoryRenderer(props.userId));
  const [formatRequested, setFormatRequested] = useState(!import.meta.env.PROD);
  const requestFormatting = useCallback(() => setFormatRequested(true), []);
  const immediate = restoring || Boolean(shareToken);
  const needsFormatting = formatRequested || immediate;
  const messageModule = useMessageModule(needsFormatting, immediate);
  useEffect(() => {
    if (panels && (!needsFormatting || messageModule)) registerAfterStartupImports();
  }, [panels, needsFormatting, messageModule]);
  useEffect(() => {
    const handleNavigation = () => {
      setTemporary(false);
      const token = safeShareToken();
      if (token) retainShareTokenInHistory(token);
      setShareToken(token);
    };
    window.addEventListener('popstate', handleNavigation);
    window.addEventListener('hashchange', handleNavigation);
    return () => {
      window.removeEventListener('popstate', handleNavigation);
      window.removeEventListener('hashchange', handleNavigation);
    };
  }, []);
  if (temporary && panels) return <panels.TemporaryChat onEnd={endTemporary} />;
  if (restoring && !shareToken && !messageModule) {
    return <div role="status" className="wf-app-center">Loading chat history…</div>;
  }
  return shareToken ? (
    <React.Suspense fallback={<div role="status" className="wf-app-center">Loading shared chat…</div>}>
      <SharedChatView key={shareToken} token={shareToken} messageView={messageModule?.Message} retainShareTokenInHistory={retainShareTokenInHistory} />
    </React.Suspense>
  ) : <ChatSession {...props} panels={panels} messageModule={messageModule} requestFormatting={requestFormatting} onTemporary={() => setTemporary(true)} />;
};
