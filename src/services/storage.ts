/**
 * Per-user conversation persistence.
 *
 * Storage layout (v5): one JSON envelope per user containing the
 * conversation map plus timestamped deletion tombstones and the queue of
 * server-side deletions that have not been confirmed yet. Tombstones make
 * deletions win across tabs: a conversation id with a tombstone is dead
 * everywhere, regardless of which tab wrote last. V5 keeps the unsent draft
 * alongside each conversation so switching chats or reloading does not throw
 * away work in the composer.
 */

import type {
  Annotation,
  ChatStoreV3,
  ChatStoreV5,
  Conversation,
  ConversationMap,
  Message,
  MessageAttachment,
  StreamActivity,
} from '../types';
import { ENV } from '../config/env';
import { isTranscriptMessage, latestAnswer } from './localMessages';
import { isSaveIssue, sameTranscript, saveWarning } from './historyLimits';
import { normalizeLineage, normalizeResponseDetails } from './supportContracts';

const UNSCOPED_LEGACY_CONVERSATIONS_KEY = 'chat_conversations';
const UNSCOPED_LEGACY_CURRENT_KEY = 'current_conversation_id';

export interface StorageKeys {
  store: string;
  current: string;
  /** Quarantine for an envelope that failed to parse; overwritten per incident. */
  corrupt: string;
  legacyStoreV4: string;
  legacyCurrentV4: string;
  legacyStoreV3: string;
  legacyCurrentV3: string;
  legacyConversations: string;
  legacyCurrent: string;
}

export const storageKeys = (userId: string): StorageKeys => {
  const principal = encodeURIComponent(userId);
  return {
    store: `chat_store:v5:${principal}`,
    current: `current_conversation_id:v5:${principal}`,
    corrupt: `chat_store_corrupt:v1:${principal}`,
    legacyStoreV4: `chat_store:v4:${principal}`,
    legacyCurrentV4: `current_conversation_id:v4:${principal}`,
    legacyStoreV3: `chat_store:v3:${principal}`,
    legacyCurrentV3: `current_conversation_id:v3:${principal}`,
    legacyConversations: `chat_conversations:v2:${principal}`,
    legacyCurrent: `current_conversation_id:v2:${principal}`,
  };
};

export const maxConversations = (): number => {
  return Number.isFinite(ENV.MAX_CONVERSATIONS) && ENV.MAX_CONVERSATIONS > 0
    ? Math.floor(ENV.MAX_CONVERSATIONS)
    : 50;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_MESSAGE_ACTIVITIES = 20;
/** Must match the backend's per-message attachment handle cap. */
const MAX_MESSAGE_ATTACHMENTS = 8;

/**
 * Accepts current discriminated annotations and migrates the legacy
 * file-only shape ({ index, filename, fileId }) to a file citation.
 * Returns null for anything unusable.
 */
const normalizeAnnotation = (value: unknown): Annotation | null => {
  if (!isRecord(value)) return null;

  switch (value.type) {
    case 'url_citation':
      if (typeof value.url !== 'string') return null;
      return {
        type: 'url_citation',
        url: value.url,
        ...(typeof value.title === 'string' ? { title: value.title } : {}),
      };
    case 'file_citation':
      return {
        type: 'file_citation',
        ...(typeof value.filename === 'string' ? { filename: value.filename } : {}),
        ...(typeof value.fileId === 'string' ? { fileId: value.fileId } : {}),
      };
    case 'container_file_citation':
      return {
        type: 'container_file_citation',
        ...(typeof value.containerId === 'string' ? { containerId: value.containerId } : {}),
        ...(typeof value.fileId === 'string' ? { fileId: value.fileId } : {}),
        ...(typeof value.filename === 'string' ? { filename: value.filename } : {}),
      };
    case 'file_path':
      return {
        type: 'file_path',
        ...(typeof value.fileId === 'string' ? { fileId: value.fileId } : {}),
        ...(typeof value.filename === 'string' ? { filename: value.filename } : {}),
      };
    default:
      break;
  }

  // Legacy v2 annotation: file-only model without a discriminant.
  if (typeof value.filename === 'string' || typeof value.fileId === 'string') {
    return {
      type: 'file_citation',
      ...(typeof value.filename === 'string' ? { filename: value.filename } : {}),
      ...(typeof value.fileId === 'string' ? { fileId: value.fileId } : {}),
    };
  }
  return null;
};

const normalizeActivity = (value: unknown): StreamActivity | null => {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string'
    || typeof value.label !== 'string'
    || (value.state !== 'active' && value.state !== 'done' && value.state !== 'failed' && value.state !== 'cancelled')
  ) return null;
  return {
    id: value.id,
    label: value.label,
    state: value.state,
    ...(typeof value.detail === 'string' ? { detail: value.detail } : {}),
  };
};

const normalizeAttachment = (value: unknown): MessageAttachment | null => {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string'
    || typeof value.name !== 'string'
    || typeof value.mime !== 'string'
    || typeof value.size !== 'number'
    || !Number.isFinite(value.size)
    || value.size < 0
  ) return null;
  return { id: value.id, name: value.name, mime: value.mime, size: value.size };
};

const normalizeMessage = (value: unknown): Message | null => {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string'
    || (value.role !== 'user' && value.role !== 'ai')
    || typeof value.rawContent !== 'string'
    || typeof value.timestamp !== 'number'
  ) return null;

  const message: Message = {
    id: value.id,
    role: value.role,
    rawContent: value.rawContent,
    timestamp: value.timestamp,
  };
  if (
    value.status === 'complete' || value.status === 'sending' || value.status === 'stopped'
    || value.status === 'interrupted' || value.status === 'failed'
  ) {
    message.status = value.status;
  }
  if (Array.isArray(value.annotations)) {
    const annotations = value.annotations
      .map(normalizeAnnotation)
      .filter((annotation): annotation is Annotation => annotation !== null);
    if (annotations.length) message.annotations = annotations;
  }
  if (typeof value.responseId === 'string') message.responseId = value.responseId;
  if (typeof value.turnId === 'string') message.turnId = value.turnId;
  if (Array.isArray(value.activities)) {
    const activities = value.activities
      .slice(0, MAX_MESSAGE_ACTIVITIES)
      .map(normalizeActivity)
      .filter((activity): activity is StreamActivity => activity !== null);
    if (activities.length) message.activities = activities;
  }
  if (Array.isArray(value.attachments)) {
    const attachments = value.attachments
      .slice(0, MAX_MESSAGE_ATTACHMENTS)
      .map(normalizeAttachment)
      .filter((attachment): attachment is MessageAttachment => attachment !== null);
    if (attachments.length) message.attachments = attachments;
  }
  const details = normalizeResponseDetails(value.details);
  if (details) message.details = details;
  return message;
};

const normalizeConversation = (id: string, value: unknown): Conversation | null => {
  if (!isRecord(value)) return null;
  if (
    value.id !== id
    || typeof value.title !== 'string'
    || !Array.isArray(value.messages)
    || typeof value.createdAt !== 'number'
    || typeof value.updatedAt !== 'number'
  ) return null;

  const messages = value.messages
    .map(normalizeMessage)
    .filter((message): message is Message => message !== null);
  // Salvage, never discard: one unreadable message (e.g. written by a newer
  // build) must not erase the whole thread — dropping the conversation here
  // made the loss permanent on the next save.
  if (messages.length !== value.messages.length) {
    console.warn(
      `Recovered conversation ${id}: dropped ${value.messages.length - messages.length} unreadable message(s).`,
    );
  }

  const conversation: Conversation = {
    id,
    title: value.title,
    messages: messages.filter(isTranscriptMessage),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
  if (typeof value.draft === 'string') conversation.draft = value.draft;
  const answer = latestAnswer(conversation.messages);
  const outcome = value.localOutcome;
  if (answer?.role === 'ai' && isRecord(outcome) && outcome.messageId === answer.id
    && (outcome.result === 'resolved' || outcome.result === 'unresolved')) {
    conversation.localOutcome = { messageId: answer.id, result: outcome.result };
  }
  if (isRecord(value.saveIssue) && isSaveIssue(value.saveIssue.code) && value.saveIssue.updatedAt === value.updatedAt) {
    conversation.saveIssue = { code: value.saveIssue.code, updatedAt: value.updatedAt };
  }
  if (typeof value.draftUpdatedAt === 'number' && Number.isFinite(value.draftUpdatedAt)) {
    conversation.draftUpdatedAt = value.draftUpdatedAt;
  }
  if (typeof value.cloudRevision === 'number' && Number.isSafeInteger(value.cloudRevision) && value.cloudRevision > 0) {
    conversation.cloudRevision = value.cloudRevision;
  }
  if (typeof value.clearRevision === 'number' && Number.isSafeInteger(value.clearRevision)
    && value.clearRevision > 0 && value.clearRevision <= (conversation.cloudRevision ?? 0)) {
    conversation.clearRevision = value.clearRevision;
    conversation.clearPending = value.clearPending === true;
  }
  if (typeof value.cloudUpdatedAt === 'number' && Number.isFinite(value.cloudUpdatedAt)) {
    conversation.cloudUpdatedAt = value.cloudUpdatedAt;
  }
  if (typeof value.cloudTitle === 'string') conversation.cloudTitle = value.cloudTitle;
  if (typeof value.cloudReadAt === 'number' && Number.isSafeInteger(value.cloudReadAt)) {
    conversation.cloudReadAt = value.cloudReadAt;
  }
  if (typeof value.cloudSyncedLocalUpdatedAt === 'number' && Number.isFinite(value.cloudSyncedLocalUpdatedAt)) {
    conversation.cloudSyncedLocalUpdatedAt = value.cloudSyncedLocalUpdatedAt;
  }
  if (typeof value.pinnedAt === 'number' && Number.isFinite(value.pinnedAt) && value.pinnedAt > 0) {
    conversation.pinnedAt = value.pinnedAt;
  }
  if (typeof value.archivedAt === 'number' && Number.isFinite(value.archivedAt) && value.archivedAt > 0) {
    conversation.archivedAt = value.archivedAt;
  }
  if (
    typeof value.metadataRevision === 'number'
    && Number.isSafeInteger(value.metadataRevision)
    && value.metadataRevision >= 0
  ) {
    conversation.metadataRevision = value.metadataRevision;
  }
  if (typeof value.metadataUpdatedAt === 'number' && Number.isFinite(value.metadataUpdatedAt)) {
    conversation.metadataUpdatedAt = value.metadataUpdatedAt;
  }
  const lineage = normalizeLineage(value.lineage);
  if (lineage) conversation.lineage = lineage;
  if (value.needsServerResync === true) conversation.needsServerResync = true;
  return conversation;
};

export const parseConversationMap = (raw: string | null): ConversationMap => {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const result: ConversationMap = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (DANGEROUS_KEYS.has(id)) continue;
      const conversation = normalizeConversation(id, value);
      if (conversation) result[id] = conversation;
    }
    return result;
  } catch {
    return {};
  }
};

const parseTimestampMap = (value: unknown): Record<string, number> => {
  if (!isRecord(value)) return {};
  const result: Record<string, number> = {};
  for (const [id, timestamp] of Object.entries(value)) {
    if (DANGEROUS_KEYS.has(id)) continue;
    if (typeof timestamp === 'number' && Number.isFinite(timestamp)) result[id] = timestamp;
  }
  return result;
};

// Older clients used the same tombstone for quota eviction and user deletion.
// Keep ambiguous markers local and let authoritative cloud inventory restore
// surviving copies. Only the current client records explicit deletion intent.
const readDeletionState = (parsed: Record<string, unknown>) => {
  const tombstones = parseTimestampMap(parsed.tombstones);
  const pending = parseTimestampMap(parsed.pendingServerDeletions);
  const trimmed = parseTimestampMap(parsed.trimmed);
  const explicitDeletions = parseTimestampMap(parsed.explicitDeletions);
  if (!isRecord(parsed.explicitDeletions)) {
    for (const [id, time] of [...Object.entries(tombstones), ...Object.entries(pending)]) {
      trimmed[id] = Math.max(trimmed[id] ?? 0, time);
    }
    return { tombstones: {}, pendingServerDeletions: {}, explicitDeletions, trimmed };
  }
  for (const id of Object.keys(pending)) {
    if (explicitDeletions[id] === undefined) delete pending[id];
  }
  return { tombstones, pendingServerDeletions: pending, explicitDeletions, trimmed };
};

export const parseStore = (raw: string | null): ChatStoreV5 | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || (parsed.version !== 5 && parsed.version !== 4)) return null;
    const conversations: ConversationMap = {};
    if (isRecord(parsed.conversations)) {
      for (const [id, value] of Object.entries(parsed.conversations)) {
        if (DANGEROUS_KEYS.has(id)) continue;
        const conversation = normalizeConversation(id, value);
        if (conversation) conversations[id] = conversation;
      }
    }
    return {
      version: 5,
      conversations,
      ...readDeletionState(parsed),
    };
  } catch {
    return null;
  }
};

/** Parses the previous envelope without weakening the current v5 parser. */
const parseV3Store = (raw: string | null): ChatStoreV3 | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 3) return null;
    const conversations: ConversationMap = {};
    if (isRecord(parsed.conversations)) {
      for (const [id, value] of Object.entries(parsed.conversations)) {
        if (DANGEROUS_KEYS.has(id)) continue;
        const conversation = normalizeConversation(id, value);
        if (conversation) conversations[id] = conversation;
      }
    }
    return {
      version: 3,
      conversations,
      tombstones: parseTimestampMap(parsed.tombstones),
      pendingServerDeletions: parseTimestampMap(parsed.pendingServerDeletions),
    };
  } catch {
    return null;
  }
};

const upgradeV3Store = (store: ChatStoreV3): ChatStoreV5 => ({
  version: 5,
  conversations: store.conversations,
  ...readDeletionState({ ...store }),
});

export const emptyStore = (): ChatStoreV5 => ({
  version: 5,
  conversations: {},
  tombstones: {},
  pendingServerDeletions: {},
  trimmed: {},
});

// A fresh server detail can supersede a device-only trim. A stale tab's
// edits cannot, even if they have a newer updatedAt or draftUpdatedAt.
export const isLocallyTrimmed = (chat: Conversation | undefined, at: number | undefined): boolean =>
  at !== undefined && (!chat?.cloudRevision || !chat.cloudReadAt || chat.cloudReadAt <= at);

export const applyTombstones = (store: ChatStoreV5): ChatStoreV5 => {
  const conversations: ConversationMap = {};
  const trimmed = { ...store.trimmed };
  for (const [id, conversation] of Object.entries(store.conversations)) {
    if (id in store.tombstones || isLocallyTrimmed(conversation, trimmed[id])) continue;
    delete trimmed[id];
    conversations[id] = conversation;
  }
  return { ...store, conversations, trimmed };
};

// Unsent work has no cloud copy. Protect it first, then pinned history.
// Use the same order for cap and quota pressure.
const retentionOrder = (a: Conversation, b: Conversation): number =>
  Number(Boolean(saveWarning(b))) - Number(Boolean(saveWarning(a)))
  || Number(Boolean(b.draft)) - Number(Boolean(a.draft))
  || Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt))
  || b.updatedAt - a.updatedAt
  || a.id.localeCompare(b.id);

export const enforceConversationCap = (
  conversations: ConversationMap,
  keepConversationId: string,
): ConversationMap => {
  // An unlisted composer must not crowd out an archived chat at the cap.
  const max = maxConversations() + Number(Boolean(conversations[keepConversationId]?.composerOnly));
  const entries = Object.entries(conversations).sort(([idA, a], [idB, b]) => {
    const currentDifference = Number(idB === keepConversationId) - Number(idA === keepConversationId);
    if (currentDifference !== 0) return currentDifference;
    return retentionOrder(a, b);
  });
  return Object.fromEntries(entries.slice(0, max));
};

const selectMetadataWinner = (local: Conversation, remote: Conversation): Conversation => {
  const revisionDifference = (remote.metadataRevision ?? 0) - (local.metadataRevision ?? 0);
  if (revisionDifference !== 0) return revisionDifference > 0 ? remote : local;
  return (remote.metadataUpdatedAt ?? 0) > (local.metadataUpdatedAt ?? 0) ? remote : local;
};

/** Content, draft, cloud, and library metadata clocks merge independently per conversation. */
export const mergeStores = (local: ChatStoreV5, remote: ChatStoreV5): ChatStoreV5 => {
  const conversations: ConversationMap = { ...local.conversations };
  for (const [id, conversation] of Object.entries(remote.conversations)) {
    const existing = conversations[id];
    if (!existing) {
      conversations[id] = conversation;
      continue;
    }
    // A stale tab's wall clock can run ahead of the server. Once a clear
    // advances, never merge a pre-clear transcript back into the new one.
    const generation = (conversation.clearRevision ?? 0) - (existing.clearRevision ?? 0);
    const contentWinner = generation !== 0
      ? (generation > 0 ? conversation : existing)
      : conversation.updatedAt > existing.updatedAt ? conversation : existing;
    const draftWinner = (conversation.draftUpdatedAt ?? 0) > (existing.draftUpdatedAt ?? 0)
      ? conversation
      : existing;
    const cloudWinner = generation !== 0 ? contentWinner : (conversation.cloudRevision ?? 0) > (existing.cloudRevision ?? 0)
      ? conversation
      : existing;
    const metadataWinner = selectMetadataWinner(existing, conversation);
    const otherContent = contentWinner === existing ? conversation : existing;
    const answer = latestAnswer(contentWinner.messages);
    const result = contentWinner.localOutcome ?? (!generation && latestAnswer(otherContent.messages)?.rawContent === answer?.rawContent
      ? otherContent.localOutcome : undefined);
    const priorMessages = new Map((generation ? [] : otherContent.messages).map(message => [message.id, message]));
    conversations[id] = {
      ...contentWinner,
      localOutcome: answer?.role === 'ai' && result?.messageId === answer.id ? result : undefined,
      lineage: contentWinner.lineage ?? otherContent.lineage,
      messages: contentWinner.messages.map(message => {
        const prior = priorMessages.get(message.id);
        return !message.details && prior?.details && prior.rawContent === message.rawContent ? { ...message, details: prior.details } : message;
      }),
      draft: draftWinner.draft,
      draftUpdatedAt: draftWinner.draftUpdatedAt,
      cloudRevision: cloudWinner.cloudRevision,
      clearPending: generation ? contentWinner.clearPending : existing.clearPending && conversation.clearPending,
      cloudUpdatedAt: cloudWinner.cloudUpdatedAt,
      cloudTitle: cloudWinner.cloudTitle,
      cloudReadAt: Math.max(existing.cloudReadAt ?? 0, conversation.cloudReadAt ?? 0) || undefined,
      cloudSyncedLocalUpdatedAt: cloudWinner.cloudSyncedLocalUpdatedAt === contentWinner.updatedAt
        && contentWinner !== cloudWinner && !sameTranscript(contentWinner, cloudWinner)
        ? undefined : cloudWinner.cloudSyncedLocalUpdatedAt,
      pinnedAt: metadataWinner.pinnedAt,
      archivedAt: metadataWinner.archivedAt,
      metadataRevision: metadataWinner.metadataRevision,
      metadataUpdatedAt: metadataWinner.metadataUpdatedAt,
    };
  }
  const tombstones: Record<string, number> = { ...local.tombstones };
  for (const [id, timestamp] of Object.entries(remote.tombstones)) {
    tombstones[id] = Math.max(tombstones[id] ?? 0, timestamp);
  }
  const explicitDeletions = { ...local.explicitDeletions };
  for (const [id, timestamp] of Object.entries(remote.explicitDeletions ?? {})) {
    explicitDeletions[id] = Math.max(explicitDeletions[id] ?? 0, timestamp);
  }
  const pendingServerDeletions: Record<string, number> = { ...local.pendingServerDeletions };
  for (const [id, timestamp] of Object.entries(remote.pendingServerDeletions)) {
    pendingServerDeletions[id] = Math.max(pendingServerDeletions[id] ?? 0, timestamp);
  }
  const trimmed: Record<string, number> = { ...local.trimmed };
  for (const [id, timestamp] of Object.entries(remote.trimmed)) {
    trimmed[id] = Math.max(trimmed[id] ?? 0, timestamp);
  }
  // Confirmation advances the tombstone beyond the queued-at timestamp. That
  // lets an acknowledgement clear an old pending marker without allowing a
  // stale tab to re-add it during the union above. Equal timestamps still mean
  // the deletion has not yet been confirmed.
  for (const [id, timestamp] of Object.entries(pendingServerDeletions)) {
    if ((tombstones[id] ?? 0) > timestamp) delete pendingServerDeletions[id];
  }
  return applyTombstones({ version: 5, conversations, tombstones, pendingServerDeletions, explicitDeletions, trimmed });
};

const sortedByKey = <T>(map: Record<string, T>): Record<string, T> => {
  const result: Record<string, T> = {};
  for (const key of Object.keys(map).sort()) result[key] = map[key];
  return result;
};

/**
 * Serializes the store with every map keyed in a canonical (sorted) order.
 * Two tabs holding identical content therefore produce byte-identical JSON
 * regardless of which conversation each has selected — without this, the
 * current-conversation-first ordering made cross-tab writes ping-pong
 * forever between tabs on different conversations.
 */
export const serializeStore = (store: ChatStoreV5): string => JSON.stringify({
  version: 5,
  conversations: sortedByKey(store.conversations),
  tombstones: sortedByKey(store.tombstones),
  pendingServerDeletions: sortedByKey(store.pendingServerDeletions),
  trimmed: sortedByKey(store.trimmed),
  explicitDeletions: sortedByKey(store.explicitDeletions ?? {}),
});

// DOMException does not extend Error in every runtime; match on shape.
const isQuotaError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const { name, code } = error as { name?: string; code?: number };
  return name === 'QuotaExceededError'
    || name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || code === 22
    || code === 1014;
};

export interface LoadResult {
  store: ChatStoreV5;
  currentId: string | null;
  /** localStorage was unusable; nothing persists this session. */
  unavailable: boolean;
}

/**
 * Loads the per-user store, migrating v3 (and older v2 maps) into a v5
 * envelope once, and dropping the unscoped pre-v2 keys that cannot be assigned
 * to a user safely on a shared browser.
 *
 * Ordering matters: the v5 write is attempted (with one cap-reduced retry)
 * BEFORE any legacy blob is removed. Deleting the legacy sources first meant
 * a quota failure mid-migration destroyed every conversation with no way to
 * retry. A corrupt v5 envelope is quarantined before recovery so it is never
 * silently overwritten.
 */
export const loadStore = (userId: string): LoadResult => {
  const keys = storageKeys(userId);
  try {
    const rawStore = localStorage.getItem(keys.store);
    let store = parseStore(rawStore);
    const rawPrevious = localStorage.getItem(keys.legacyStoreV4);
    const previous = parseStore(rawPrevious);
    // An older open tab may still hold an unsent draft. Import by the existing
    // merge clocks. The source goes only once this store holds its content.
    if (store && previous) store = mergeStores(store, previous);
    if (!store && rawStore) {
      // The envelope exists but is unreadable (e.g. a truncated write).
      // Quarantine it — best effort; quota pressure must not turn a recovery
      // path into a crash — then fall through to migration/first-run.
      try {
        localStorage.setItem(keys.corrupt, rawStore);
        console.warn('Chat history envelope was unreadable; quarantined it for inspection.');
      } catch { /* best effort */ }
    }
    let currentId = localStorage.getItem(keys.current) ?? localStorage.getItem(keys.legacyCurrentV4);
    // A poisoned current id (e.g. "__proto__") must never reach an object
    // key or enforceConversationCap; the JSON paths already filter these.
    if (currentId && DANGEROUS_KEYS.has(currentId)) currentId = null;

    /** Superseded keys may only be dropped once their data lives in v5 on disk. */
    const removeSupersededKeys = () => {
      localStorage.removeItem(UNSCOPED_LEGACY_CONVERSATIONS_KEY);
      localStorage.removeItem(UNSCOPED_LEGACY_CURRENT_KEY);
      localStorage.removeItem(keys.legacyStoreV4);
      localStorage.removeItem(keys.legacyCurrentV4);
      localStorage.removeItem(keys.legacyStoreV3);
      localStorage.removeItem(keys.legacyCurrentV3);
      localStorage.removeItem(keys.legacyConversations);
      localStorage.removeItem(keys.legacyCurrent);
    };

    if (store) {
      let imported = true;
      if (rawPrevious !== null) {
        try {
          localStorage.setItem(keys.store, serializeStore(store));
          if (currentId) localStorage.setItem(keys.current, currentId);
        } catch { imported = false; /* full: try again on the next load */ }
      }
      if (imported) removeSupersededKeys();
    } else {
      // One-time v3 → v5 migration. Preserve deletion state as well as the
      // transcript; otherwise a deleted chat could reappear from another tab.
      store = previous;
      const v3 = parseV3Store(localStorage.getItem(keys.legacyStoreV3));
      if (!store && v3) store = upgradeV3Store(v3);
      const v3Current = localStorage.getItem(keys.legacyCurrentV3);
      if (v3Current && !DANGEROUS_KEYS.has(v3Current) && !currentId) currentId = v3Current;

      if (!store) {
        // Older one-time v2 → v5 migration.
        store = emptyStore();
        store.conversations = parseConversationMap(localStorage.getItem(keys.legacyConversations));
        const legacyCurrent = localStorage.getItem(keys.legacyCurrent);
        if (legacyCurrent && !DANGEROUS_KEYS.has(legacyCurrent) && !currentId) currentId = legacyCurrent;
      }

      let persisted = false;
      try {
        localStorage.setItem(keys.store, serializeStore(store));
        persisted = true;
      } catch { /* retried below with a cap-reduced store */ }
      if (!persisted && currentId && !DANGEROUS_KEYS.has(currentId)) {
        try {
          const reduced = emptyStore();
          reduced.conversations = enforceConversationCap(store.conversations, currentId);
          reduced.tombstones = store.tombstones;
          reduced.pendingServerDeletions = store.pendingServerDeletions;
          reduced.trimmed = store.trimmed;
          reduced.explicitDeletions = store.explicitDeletions;
          localStorage.setItem(keys.store, serializeStore(reduced));
          store = reduced;
          persisted = true;
        } catch { /* legacy blobs stay intact for the next attempt */ }
      }
      if (persisted) {
        try {
          if (currentId) localStorage.setItem(keys.current, currentId);
        } catch { /* non-fatal: saveStore rewrites it */ }
        removeSupersededKeys();
      } else {
        console.warn('Local chat storage is full; legacy chat history kept in place for a later migration retry.');
      }
    }

    return { store: applyTombstones(store), currentId, unavailable: false };
  } catch (error) {
    console.warn('Local chat storage is unavailable; continuing without persistence.', error);
    return { store: emptyStore(), currentId: null, unavailable: true };
  }
};

export interface SaveResult {
  persisted: boolean;
  /** Conversation ids evicted under quota pressure, oldest first. */
  evictedIds: string[];
  /**
   * Conversation ids dropped by cap enforcement (not quota eviction). Their
   * `trimmed` markers are folded into the written envelope itself — these are
   * resurrection guards, never deletion intent, so callers must not mirror
   * them into the tombstone map.
   */
  trimmedIds: string[];
  /** The store as actually persisted (post cap, GC, and eviction). */
  store: ChatStoreV5;
}

interface DiskSnapshotCache {
  rawStore: string | null;
  rawLegacyV4: string | null;
  parsed: ChatStoreV5 | null;
}

// Caches the last parsed on-disk envelope per storage key so repeated saves in
// the same tab skip JSON.parse + 50-conversation normalization whenever no
// other tab modified localStorage. Cross-tab merges still run in full because
// `parsed` is fed to `mergeStores` (and invalidated the moment raw strings differ).
const diskSnapshotCache = new Map<string, DiskSnapshotCache>();

const readOnDiskStore = (keys: StorageKeys): {
  rawStore: string | null;
  rawLegacyV4: string | null;
  parsed: ChatStoreV5 | null;
} => {
  const rawStore = localStorage.getItem(keys.store);
  const rawLegacyV4 = localStorage.getItem(keys.legacyStoreV4);
  const cached = diskSnapshotCache.get(keys.store);
  if (cached && cached.rawStore === rawStore && cached.rawLegacyV4 === rawLegacyV4) {
    return { rawStore, rawLegacyV4, parsed: cached.parsed };
  }
  let parsed = parseStore(rawStore);
  const previous = parseStore(rawLegacyV4);
  if (previous) parsed = parsed ? mergeStores(parsed, previous) : previous;
  diskSnapshotCache.set(keys.store, { rawStore, rawLegacyV4, parsed });
  return { rawStore, rawLegacyV4, parsed };
};

/** Updates only the active conversation pointer without rewriting the full store. */
export const saveCurrentConversationId = (userId: string, currentId: string): boolean => {
  const keys = storageKeys(userId);
  try {
    if (localStorage.getItem(keys.current) !== currentId) {
      localStorage.setItem(keys.current, currentId);
    }
    return true;
  } catch (error) {
    console.warn('Failed to persist active conversation id:', error);
    return false;
  }
};

/**
 * Persists the store: merges the latest on-disk envelope before every write,
 * enforces the cap and marks local trims. Quota pressure uses the same
 * priority order. An offline tab can return long after a fixed TTL, so
 * deletion markers must still defeat its stale transcript.
 */
export const saveStore = (
  userId: string,
  store: ChatStoreV5,
  currentId: string,
): SaveResult => {
  const keys = storageKeys(userId);
  let onDisk: ChatStoreV5 | null;
  let currentRawStore: string | null;
  let currentRawLegacyV4: string | null;
  try {
    const snapshot = readOnDiskStore(keys);
    onDisk = snapshot.parsed;
    currentRawStore = snapshot.rawStore;
    currentRawLegacyV4 = snapshot.rawLegacyV4;
  } catch (error) {
    console.warn('Failed to read chat history before saving:', error);
    return { persisted: false, evictedIds: [], trimmedIds: [], store: applyTombstones(store) };
  }
  let prepared: ChatStoreV5 = onDisk ? mergeStores(store, onDisk) : applyTombstones(store);

  /**
   * Folds cap-trim markers into the envelope about to be written. The excess
   * can come from the on-disk merge or from this tab's own stale map, so no
   * later in-memory save is guaranteed to persist them — leaving them merely
   * absent let trimmed conversations resurrect on reload. Markers live in the
   * `trimmed` map, never in `tombstones`: a trimmed conversation still exists
   * in the account, and only a tombstone may read as deletion intent.
   */
  const markTrimmed = (target: ChatStoreV5, ids: string[]): ChatStoreV5 => {
    if (!ids.length) return target;
    const trimmedAt = Date.now();
    const trimmed = { ...target.trimmed };
    const conversations = { ...target.conversations };
    for (const id of ids) {
      // A clock correction must not make the old disk copy win on every
      // quota retry. Only a later authoritative read can retire this trim.
      trimmed[id] = Math.max(trimmedAt, conversations[id]?.cloudReadAt ?? 0);
      delete conversations[id];
    }
    return { ...target, trimmed, conversations };
  };
  const trimmedIds: string[] = [];
  const evictedIds: string[] = [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      // The initial pass already merged the disk snapshot. A quota retry
      // must still pick up newer tombstones or pending deletions from peers.
      if (attempt > 0) {
        const latestSnapshot = readOnDiskStore(keys);
        currentRawStore = latestSnapshot.rawStore;
        currentRawLegacyV4 = latestSnapshot.rawLegacyV4;
        if (latestSnapshot.parsed) prepared = mergeStores(prepared, latestSnapshot.parsed);
      }
      const ids = Object.keys(prepared.conversations);
      if (ids.length > maxConversations()) {
        const conversations = enforceConversationCap(prepared.conversations, currentId);
        const removed = ids.filter(id => !(id in conversations));
        trimmedIds.push(...removed);
        prepared = markTrimmed(prepared, removed);
      }
      const serialized = serializeStore(prepared);
      // No-op guard: skip the write (and the storage event it would fire in
      // other tabs) when the on-disk store is already byte-identical. With
      // canonical serialization this converges cross-tab writes to a fixpoint.
      if (currentRawStore !== serialized) {
        localStorage.setItem(keys.store, serialized);
        currentRawStore = serialized;
      }
      diskSnapshotCache.set(keys.store, {
        rawStore: currentRawStore,
        rawLegacyV4: currentRawLegacyV4,
        parsed: prepared,
      });
      // An idle tab must neither publish its temporary composer nor clear a
      // valid selection that another tab has just saved.
      const selected = localStorage.getItem(keys.current);
      if (prepared.conversations[currentId]) {
        if (selected !== currentId) localStorage.setItem(keys.current, currentId);
      } else if (selected && !prepared.conversations[selected]) {
        localStorage.removeItem(keys.current);
      }
      return { persisted: true, evictedIds, trimmedIds, store: prepared };
    } catch (error) {
      if (!isQuotaError(error)) {
        console.warn('Failed to persist chat history:', error);
        return { persisted: false, evictedIds, trimmedIds, store: prepared };
      }
      const evictable = Object.values(prepared.conversations)
        .filter(conversation => conversation.id !== currentId && !saveWarning(conversation))
        .sort((a, b) => retentionOrder(b, a));
      if (!evictable.length) {
        return { persisted: false, evictedIds, trimmedIds, store: prepared };
      }
      const oldest = evictable[0];
      evictedIds.push(oldest.id);
      // Fold the eviction into the envelope's `trimmed` markers (as cap
      // trims do) so no caller can forget: without a marker, absence is not
      // deletion in this store's merge model, and another tab still holding
      // the evicted conversation would merge it straight back.
      prepared = markTrimmed(prepared, [oldest.id]);
    }
  }
};
