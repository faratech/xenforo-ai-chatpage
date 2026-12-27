// Core types for the XenForo AI Chat application
import type { ChatResponseDetails, ConversationLineage, TurnContext } from '../services/supportContracts';

export interface Message {
  id: string;
  role: 'user' | 'ai';
  /** Raw Markdown/plain text. Rendered HTML is derived at the display boundary. */
  rawContent: string;
  timestamp: number;
  status?: 'complete' | 'sending' | 'stopped' | 'interrupted' | 'failed';
  annotations?: Annotation[];
  /** Upstream response and client turn identifiers retained for support diagnostics. */
  responseId?: string;
  turnId?: string;
  /** Final tool/reasoning trail for this message (server contract caps this at 20). */
  activities?: StreamActivity[];
  /** Local metadata for files attached to the turn. */
  attachments?: MessageAttachment[];
  /** Validated presentation metadata; never rendered as HTML. */
  details?: ChatResponseDetails;
}

export interface MessageAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/**
 * Discriminated citation union covering every annotation shape the
 * Responses API emits. URL citations carry a validated link; file-backed
 * citations carry file/container identifiers and a display filename.
 */
export interface UrlCitation {
  type: 'url_citation';
  url: string;
  title?: string;
}

export interface FileCitation {
  type: 'file_citation';
  filename?: string;
  fileId?: string;
}

export interface ContainerFileCitation {
  type: 'container_file_citation';
  containerId?: string;
  fileId?: string;
  filename?: string;
}

export interface FilePathCitation {
  type: 'file_path';
  fileId?: string;
  filename?: string;
}

export type Annotation =
  | UrlCitation
  | FileCitation
  | ContainerFileCitation
  | FilePathCitation;

export interface Conversation {
  id: string;
  /** Empty composer. Never saved or listed until the user starts a chat. */
  composerOnly?: true;
  title: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
  /** Unsent composer text, scoped to this conversation and browser identity. */
  draft?: string;
  /** Merge clock for drafts; does not reorder the conversation history. */
  draftUpdatedAt?: number;
  /** Device-only result for the current final answer. Never part of the transcript. */
  localOutcome?: { messageId: string; result: 'resolved' | 'unresolved' };
  /** Optimistic-lock metadata for authenticated cloud history. */
  cloudRevision?: number;
  clearRevision?: number;
  clearPending?: boolean;
  /** A deterministic failure is retried only after the transcript changes. */
  saveIssue?: { code: import('../services/historyLimits').SaveIssue; updatedAt: number };
  cloudUpdatedAt?: number;
  /** The account's title at cloudRevision. A different local title was typed on this device. */
  cloudTitle?: string;
  /** Local start time of the last authoritative detail read. Never sent upstream. */
  cloudReadAt?: number;
  /** Local content clock represented by cloudRevision. Draft edits do not affect it. */
  cloudSyncedLocalUpdatedAt?: number;
  /** Server-backed library state. Timestamps are absent while the state is off. */
  pinnedAt?: number;
  archivedAt?: number;
  /** Optimistic-lock revision for pin/archive changes, independent of content. */
  metadataRevision?: number;
  /** Local merge clock for library state, including changes not yet acknowledged by the server. */
  metadataUpdatedAt?: number;
  /**
   * Set when a turn was stopped or interrupted, so the server-side
   * conversation state may be missing the tail of the local transcript.
   * The next turn sends reset_conversation + full history to resync,
   * then clears the marker on success.
   */
  needsServerResync?: boolean;
  lineage?: ConversationLineage;
}

export interface ConversationMap {
  [id: string]: Conversation;
}

/** Versioned per-user localStorage envelope. */
export interface ChatStoreV3 {
  version: 3;
  conversations: ConversationMap;
  /** conversationId → deletion timestamp (ms). Wins over any older conversation copy. */
  tombstones: Record<string, number>;
  /** conversationId → latest queued timestamp (ms) for server deletions not yet confirmed. */
  pendingServerDeletions: Record<string, number>;
}

/** Current local persistence envelope. V4 adds per-conversation drafts. */
export interface ChatStoreV4 {
  version: 4;
  conversations: ConversationMap;
  /** conversationId → deletion timestamp (ms). Wins over any older conversation copy. */
  tombstones: Record<string, number>;
  /** conversationId → latest queued timestamp (ms) for server deletions not yet confirmed. */
  pendingServerDeletions: Record<string, number>;
  /**
   * conversationId → cap-trim timestamp (ms). Resurrection guard only: a
   * trimmed conversation still exists in the account, so this map must never
   * be read as deletion intent — no server deletes, no hydration exclusion.
   */
  trimmed: Record<string, number>;
}

/** Current envelope; v4 remains readable for migration and older open tabs. */
export interface ChatStoreV5 extends Omit<ChatStoreV4, 'version'> {
  version: 5;
  /** IDs the member explicitly confirmed for deletion, including offline requests. */
  explicitDeletions?: Record<string, number>;
}

/**
 * One step the assistant is taking before (or while) it answers — a tool call,
 * a search, a reasoning pass. Surfaced so the wait shows what is happening
 * instead of an anonymous spinner.
 */
export interface StreamActivity {
  /** Stable per output item, so repeated status events update rather than append. */
  id: string;
  label: string;
  state: 'active' | 'done' | 'failed' | 'cancelled';
  /**
   * Streamed reasoning summary for this step, when the backend asks for one
   * (`reasoning.summary`). The model reasons either way — this is only whether
   * it also narrates it — so this stays empty until that config is sent.
   */
  detail?: string;
}

/** What the transport actually saw, so a lost answer can be diagnosed after the fact. */
export interface StreamDiagnostics {
  /** Turn id shared with the server log for this request. */
  turnId: string;
  /** Decoded characters received across all chunks. */
  bytesReceived: number;
  /** Distinct SSE event types observed, in first-seen order. */
  eventTypes: string[];
  /** Milliseconds from request start to failure. */
  elapsedMs: number;
}

export interface AnswerContext {
  recovery?: 'restored' | 'limited';
  supplied: MessageAttachment[];
}

export interface StreamingResponse {
  context?: TurnContext;
  text: string;
  annotations: Annotation[];
  responseId?: string;
  diagnostics?: StreamDiagnostics;
  details?: ChatResponseDetails;
}

export interface ChatMessageHistoryItem {
  role: 'user' | 'assistant';
  content: string;
  /** A reset starts a new provider conversation, which needs these files again. */
  attachments?: MessageAttachment[];
}

export interface ErrorResponse {
  error?: string;
  captcha_required?: boolean;
  [key: string]: unknown;
}

export interface SSEAnnotation {
  type?: string;
  url?: string;
  title?: string;
  filename?: string;
  file_id?: string;
  container_id?: string;
  index?: number;
  start_index?: number;
  end_index?: number;
}

export interface SSEEvent {
  type?: string;
  delta?: string;
  text?: string;
  refusal?: string;
  annotation_index?: number;
  annotation?: SSEAnnotation;
  part?: { annotations?: SSEAnnotation[] };
  response_id?: string;
  id?: string;
  response?: { id?: string; error?: { message?: string }; incomplete_details?: { reason?: string } };
  detail?: string;
  error?: string | { message?: string };
  message?: string;
  /** Progress events: the output item a tool/reasoning step belongs to. */
  item?: { id?: string; type?: string; name?: string };
  item_id?: string;
  output_index?: number;
  [key: string]: unknown;
}

export interface UserData {
  avatar?: string;
  name?: string;
  user_id?: string | number;
  identity_id?: string;
  /** Ephemeral XenForo CSRF token returned with identity bootstrap; never persist. */
  csrf_token?: string;
  /** Optional inline chat capabilities payload from getUserData to avoid a second RTT. */
  capabilities?: unknown;
}

export interface UsageData {
  logged_in?: boolean;
  unavailable?: boolean;
  tier?: string;
  used?: number;
  limit?: number | null;
  remaining?: number | null;
  unlimited?: boolean;
  tokens_today?: number;
  reset_at?: string;
  premium_daily_allowance?: number;
}

export type AnswerAction = 'prompt_shown' | 'resolved' | 'unresolved' | 'describe' | 'branch';

export interface MessageProps {
  msg: Message;
  userAvatar: string;
  userName: string;
  /** Returns false when another active operation prevents accepting the edit. */
  /** false: refused. null: going into a new branch, which can still fail, so the editor stays open. */
  onEdit: (messageId: string, newContent: string) => boolean | null;
  onRegenerate: (messageId: string) => void;
  canBranch?: boolean;
  onRetry: (messageId: string) => void;
  isLastMessage: boolean;
  isLastUserMessage?: boolean;
  isStreaming: boolean;
  isBusy?: boolean;
  isSpeaking?: boolean;
  onSpeak?: (messageId: string, content: string) => Promise<void> | void;
  onStopSpeaking?: () => void;
  feedback?: 'up' | 'down';
  feedbackPending?: boolean;
  onFeedback?: (messageId: string, rating: 'up' | 'down', reason?: string) => Promise<void> | void;
  answerContext?: AnswerContext;
  onAnswerAction?: (messageId: string, action: AnswerAction) => void;
  unresolved?: boolean;
  onQuote?: (id: string, text: string) => boolean;
}

export interface ConversationSidebarProps {
  open: boolean;
  /** True while the verified member's account inventory is incomplete. */
  historyLoading?: boolean;
  /** Opens the mobile drawer so the global history-search shortcut can focus it. */
  onOpen?: () => void;
  onClose: () => void;
  /** Reports only the committed result count; the local query never leaves this component. */
  onSearchUsed?: (resultCount: number) => void;
  /** Reports that a filtered result was opened without conversation metadata. */
  onSearchResultOpened?: () => void;
  /** Only message IDs leave the sidebar. Never persist the search string. */
  onOpenMatches?: (conversationId: string, messageIds: string[]) => void;
  onSearchChanged?: () => void;
  conversations: Conversation[];
  currentConversationId: string;
  onSelectConversation: (convId: string) => void;
  onDeleteConversation: (convId: string) => void;
  onNewConversation: () => void;
  onRenameConversation?: (convId: string) => void;
  /** Pins or unpins one conversation in the history library. */
  onPinConversation?: (convId: string, pinned: boolean) => void;
  /** Archives or restores one conversation in the history library. */
  onArchiveConversation?: (convId: string, archived: boolean) => void;
  /** Bulk actions receive only the selected conversations eligible for that action. */
  onBulkArchive?: (convIds: readonly string[]) => void;
  onBulkRestore?: (convIds: readonly string[]) => void;
  onBulkDelete?: (convIds: readonly string[]) => void;
  onBulkExport?: (convIds: readonly string[]) => void;
  /** Signed-in name shown on the settings row at the foot of the rail. */
  accountName?: string;
  onOpenPreferences?: () => void;
  desktopCollapsed?: boolean;
  onToggleDesktopCollapsed?: () => void;
}

export interface InputAreaProps {
  input: string;
  setInput: (value: string) => void;
  isLoading: boolean;
  busyAction?: string;
  isListening: boolean;
  isSpeechRecognitionSupported: boolean;
  isMuted: boolean;
  voiceEnabled: boolean;
  isOffline?: boolean;
  inputBytes: number;
  quote?: string;
  onRemoveQuote?: () => void;
  selectionAction?: React.ReactNode;
  maxMessageBytes: number;
  onSend: () => void;
  onStop: () => void;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggleMute: () => void;
  placeholder?: string;
  starterHint?: string;
  onDismissStarter?: () => void;
  textFieldRef: React.RefObject<HTMLDivElement | null>;
  /** Optional member-only upload controls rendered inside the composer shell. */
  attachmentControls?: React.ReactNode;
}

export interface ChatWindowProps {
  userAvatar: string;
  userName: string;
  userId: string;
  /** Advances only after App has successfully revalidated the same session. */
  identityVerificationGeneration?: number;
  /** Optional inline capabilities payload returned with getUserData. */
  initialCapabilities?: unknown;
}
