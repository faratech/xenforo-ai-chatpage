import { useCallback, useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert, ExpandMoreIcon, Spinner, useCompactLayout } from './StartupPrimitives';
import { Icon } from './icons';
import {
  NativeCheckbox,
  NativeChip,
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeSelect,
  NativeTextField,
} from './NativeDialog';
import { APIError, ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import type {
  PCProfile,
  SupportCase,
  SupportCaseDraft,
  SupportCaseStatus,
} from '../services/api';
import {
  buildSupportCaseBBCode,
  PC_PROFILE_FIELDS,
  SUPPORT_STATUS_LABELS,
} from './supportCaseFormat';

const CASE_PAGE_SIZE = 40;
const MAX_LINKED_ITEMS = 20;

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'archived', label: 'Archived' },
] as const;

type PCProfileForm = Partial<Record<keyof PCProfile, string>>;

interface CaseEditor {
  id?: string;
  title: string;
  description: string;
  status: SupportCaseStatus;
  profile: PCProfileForm;
  conversationIds: string[];
  attachmentIds: string[];
  revision: number;
  createdAt?: number;
}

type DiscardIntent =
  | { kind: 'close' }
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'case'; supportCase: SupportCase };

export interface SupportCasesDialogProps {
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  currentConversationId?: string;
  attachmentIds: readonly string[];
  onCasesChange?: (cases: readonly SupportCase[]) => void;
  onForumHandoffCopied?: (supportCase: SupportCase, bbcode: string) => void;
}

const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)].slice(0, MAX_LINKED_ITEMS);

const emptyEditor = (
  currentConversationId: string | undefined,
  attachmentIds: readonly string[],
): CaseEditor => ({
  title: '',
  description: '',
  status: 'open',
  profile: {},
  conversationIds: currentConversationId ? [currentConversationId] : [],
  attachmentIds: uniqueIds(attachmentIds),
  revision: 0,
});

const editorFromCase = (supportCase: SupportCase): CaseEditor => {
  const profile = Object.fromEntries(
    Object.entries(supportCase.pc_profile ?? {}).map(([key, value]) => [key, String(value)]),
  ) as PCProfileForm;
  return {
    id: supportCase.id,
    title: supportCase.title,
    description: supportCase.description,
    status: supportCase.status,
    profile,
    conversationIds: [...supportCase.conversation_ids],
    attachmentIds: [...supportCase.attachment_ids],
    revision: supportCase.revision,
    createdAt: supportCase.created_at,
  };
};

const editorPayload = (editor: CaseEditor, statusOverride?: SupportCaseStatus): SupportCaseDraft => {
  const profile: PCProfile = {};
  for (const { key, numeric } of PC_PROFILE_FIELDS) {
    const raw = editor.profile[key]?.trim();
    if (!raw) continue;
    if (numeric) profile.memory_gb = Number(raw);
    else Object.assign(profile, { [key]: raw });
  }
  return {
    ...(editor.id ? { id: editor.id } : {}),
    title: editor.title.trim(),
    description: editor.description.trim(),
    status: statusOverride ?? editor.status,
    pc_profile: profile,
    conversation_ids: uniqueIds(editor.conversationIds),
    attachment_ids: uniqueIds(editor.attachmentIds),
    ...(editor.createdAt ? { created_at: editor.createdAt } : {}),
  };
};

const validateEditor = (editor: CaseEditor): string | null => {
  if (!editor.title.trim()) return 'Add a short title before saving this case.';
  if (!editor.description.trim()) return 'Describe the problem before saving this case.';
  const rawMemory = editor.profile.memory_gb?.trim();
  if (rawMemory) {
    const memory = Number(rawMemory);
    if (!Number.isFinite(memory) || memory < 0 || memory > 16_384) {
      return 'Memory must be a number between 0 and 16,384 GB.';
    }
  }
  return null;
};

const errorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof APIError || error instanceof Error) return error.message;
  return fallback;
};

const mergeCasePages = (current: readonly SupportCase[], incoming: readonly SupportCase[]): SupportCase[] => {
  const byId = new Map(current.map(supportCase => [supportCase.id, supportCase]));
  for (const supportCase of incoming) byId.set(supportCase.id, supportCase);
  return [...byId.values()].sort((left, right) => right.updated_at - left.updated_at);
};

const statusRailColor = (status: SupportCaseStatus): string => {
  if (status === 'resolved') return '#2e7d32';
  if (status === 'archived') return 'var(--wf-border)';
  return 'var(--wf-primary)';
};

const UPDATED_THIS_YEAR_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});
const UPDATED_OTHER_YEAR_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const formatUpdatedAt = (timestamp: number): string => (
  new Date(timestamp).getFullYear() === new Date().getFullYear()
    ? UPDATED_THIS_YEAR_FORMATTER.format(timestamp)
    : UPDATED_OTHER_YEAR_FORMATTER.format(timestamp)
);

const writeClipboard = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand?.('copy') ?? false;
  textarea.remove();
  if (!copied) throw new Error('Clipboard access is unavailable. Select the BBCode and copy it manually.');
};

const svg = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0 } };
const SupportIcon = ({ size = 20, color = 'var(--wf-primary)' }: { size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" style={{ flexShrink: 0, color }}>
    <path d="M21 12.22C21 6.73 16.74 3 12 3c-4.69 0-9 3.65-9 9.28-.6.34-1 .98-1 1.72v2c0 1.1.9 2 2 2h1v-6.1c0-3.87 3.13-7 7-7s7 3.13 7 7V19h-8v2h8c1.1 0 2-.9 2-2v-1.22c.59-.31 1-.92 1-1.64v-2.3c0-.7-.41-1.31-1-1.62z" />
    <circle cx="9" cy="13" r="1" />
    <circle cx="15" cy="13" r="1" />
  </svg>
);
const CloseIcon = () => <svg {...svg}><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>;
const BackIcon = () => <svg {...svg}><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" /></svg>;
const RefreshIcon = () => <svg {...svg}><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" /></svg>;
const ComputerIcon = () => <svg {...svg}><path d="M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z" /></svg>;
const CopyIcon = () => <svg {...svg}><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" /></svg>;
const DeleteIcon = () => <svg {...svg}><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" /></svg>;
const ArchiveIcon = () => <svg {...svg}><path d="m20.54 5.23-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27M6.24 5h11.52l.81.97H5.44zM5 19V8h14v11zm8.45-9h-2.9v3H8l4 4 4-4h-2.55z" /></svg>;
const SaveIcon = () => <svg {...svg}><path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z" /></svg>;

export const SupportCasesDialog = ({
  open,
  onClose,
  signedIn,
  currentConversationId,
  attachmentIds,
  onCasesChange,
  onForumHandoffCopied,
}: SupportCasesDialogProps) => {
  const mobile = useCompactLayout();
  const mobileRef = useRef(mobile);
  const listControllerRef = useRef<AbortController | null>(null);
  const mutationControllerRef = useRef<AbortController | null>(null);
  const casesRef = useRef<SupportCase[]>([]);
  const [cases, setCases] = useState<SupportCase[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<CaseEditor | null>(null);
  const [savedCase, setSavedCase] = useState<SupportCase | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [discardIntent, setDiscardIntent] = useState<DiscardIntent | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [profileOpen, setProfileOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);

  useEffect(() => { mobileRef.current = mobile; }, [mobile]);

  const publishCases = useCallback((next: SupportCase[]) => {
    casesRef.current = next;
    setCases(next);
    onCasesChange?.(next);
  }, [onCasesChange]);

  const chooseCase = useCallback((supportCase: SupportCase) => {
    setSavedCase(supportCase);
    setEditor(editorFromCase(supportCase));
    setDirty(false);
    setError(null);
    setConflict(false);
    setCopyState('idle');
  }, []);

  const loadFirstPage = useCallback(async () => {
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    setListLoading(true);
    setError(null);
    try {
      const response = await ChatAPI.listSupportCases({
        limit: CASE_PAGE_SIZE,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      publishCases(response.cases);
      setNextCursor(response.next_cursor);
      if (!mobileRef.current && response.cases[0]) chooseCase(response.cases[0]);
      else {
        setSavedCase(null);
        setEditor(null);
        setDirty(false);
      }
    } catch (loadError) {
      if (!controller.signal.aborted) {
        setError(errorMessage(loadError, 'Support cases could not be loaded.'));
      }
    } finally {
      if (!controller.signal.aborted) setListLoading(false);
    }
  }, [chooseCase, publishCases]);

  useEffect(() => {
    if (!open || !signedIn) return undefined;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!mutationControllerRef.current) setBusy(false);
      void loadFirstPage();
    });
    return () => {
      cancelled = true;
      listControllerRef.current?.abort();
    };
  }, [loadFirstPage, open, signedIn]);

  useEffect(() => () => mutationControllerRef.current?.abort(), []);

  useEffect(() => {
    if (!open) {
      mutationControllerRef.current?.abort();
      mutationControllerRef.current = null;
    }
  }, [open]);

  const loadMore = async () => {
    if (!nextCursor || listLoading) return;
    const controller = new AbortController();
    listControllerRef.current = controller;
    setListLoading(true);
    try {
      const response = await ChatAPI.listSupportCases({
        limit: CASE_PAGE_SIZE,
        cursor: nextCursor,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      publishCases(mergeCasePages(casesRef.current, response.cases));
      setNextCursor(response.next_cursor);
    } catch (loadError) {
      if (!controller.signal.aborted) setError(errorMessage(loadError, 'More cases could not be loaded.'));
    } finally {
      if (!controller.signal.aborted) setListLoading(false);
    }
  };

  const startNewCase = () => {
    setSavedCase(null);
    setEditor(emptyEditor(currentConversationId, attachmentIds));
    setDirty(false);
    setError(null);
    setConflict(false);
    setCopyState('idle');
  };

  const applyDiscardIntent = (intent: DiscardIntent) => {
    setDiscardIntent(null);
    if (intent.kind === 'close') {
      onClose();
      return;
    }
    if (intent.kind === 'list') {
      setSavedCase(null);
      setEditor(null);
      setDirty(false);
      setError(null);
      return;
    }
    if (intent.kind === 'new') {
      startNewCase();
      return;
    }
    chooseCase(intent.supportCase);
  };

  const requestIntent = (intent: DiscardIntent) => {
    if (dirty) setDiscardIntent(intent);
    else applyDiscardIntent(intent);
  };

  const changeEditor = (patch: Partial<CaseEditor>) => {
    setEditor(current => current ? { ...current, ...patch } : current);
    setDirty(true);
    setError(null);
    setConflict(false);
    setCopyState('idle');
  };

  const changeProfileField = (key: keyof PCProfile, value: string) => {
    if (!editor) return;
    changeEditor({ profile: { ...editor.profile, [key]: value } });
  };

  const persistCase = async (statusOverride?: SupportCaseStatus) => {
    if (!editor || busy) return;
    const validationError = validateEditor(editor);
    if (validationError) {
      setError(validationError);
      return;
    }
    const creating = !editor.id;
    const controller = new AbortController();
    mutationControllerRef.current = controller;
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const response = await ChatAPI.upsertSupportCase(
        editorPayload(editor, statusOverride),
        editor.revision,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const next = mergeCasePages(
        casesRef.current.filter(supportCase => supportCase.id !== response.case.id),
        [response.case],
      );
      publishCases(next);
      chooseCase(response.case);
      if (creating) {
        reportClientEvent('support_case_created', {
          outcome: response.case.status,
          value: response.case.attachment_ids.length,
        });
      }
    } catch (saveError) {
      if (controller.signal.aborted) return;
      if (saveError instanceof APIError && saveError.code === 'revision_conflict') {
        setConflict(true);
        setError('This case changed in another tab or device. Reload the latest version before editing again.');
      } else {
        setError(errorMessage(saveError, 'The support case could not be saved.'));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const reloadLatest = async () => {
    if (!editor?.id || busy) return;
    const controller = new AbortController();
    mutationControllerRef.current = controller;
    setBusy(true);
    setError(null);
    try {
      const response = await ChatAPI.getSupportCase(editor.id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      publishCases(mergeCasePages(
        casesRef.current.filter(supportCase => supportCase.id !== response.case.id),
        [response.case],
      ));
      chooseCase(response.case);
    } catch (reloadError) {
      if (!controller.signal.aborted) setError(errorMessage(reloadError, 'The latest case could not be loaded.'));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const deleteCase = async () => {
    if (!editor?.id || editor.revision < 1 || busy) return;
    setDeleteConfirmOpen(false);
    const controller = new AbortController();
    mutationControllerRef.current = controller;
    setBusy(true);
    setError(null);
    try {
      await ChatAPI.deleteSupportCase(editor.id, editor.revision, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const next = casesRef.current.filter(supportCase => supportCase.id !== editor.id);
      publishCases(next);
      if (!mobile && next[0]) chooseCase(next[0]);
      else {
        setEditor(null);
        setSavedCase(null);
        setDirty(false);
      }
    } catch (deleteErr) {
      if (controller.signal.aborted) return;
      if (deleteErr instanceof APIError && deleteErr.code === 'revision_conflict') {
        setConflict(true);
        setError('This case changed before it could be deleted. Reload the latest version, then review it again.');
      } else {
        setError(errorMessage(deleteErr, 'The support case could not be deleted.'));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const copyForumHandoff = async () => {
    if (!savedCase || dirty) return;
    const bbcode = buildSupportCaseBBCode(savedCase);
    try {
      await writeClipboard(bbcode);
      setCopyState('copied');
      onForumHandoffCopied?.(savedCase, bbcode);
    } catch {
      setCopyState('failed');
    }
  };

  const toggleCurrentConversation = (checked: boolean) => {
    if (!editor || !currentConversationId) return;
    const next = checked
      ? uniqueIds([...editor.conversationIds, currentConversationId])
      : editor.conversationIds.filter(id => id !== currentConversationId);
    changeEditor({ conversationIds: next });
  };

  const availableAttachmentIds = uniqueIds(attachmentIds);
  const availableLinkedCount = editor
    ? availableAttachmentIds.filter(id => editor.attachmentIds.includes(id)).length
    : 0;
  const allAvailableAttachmentsLinked = availableAttachmentIds.length > 0
    && availableLinkedCount === availableAttachmentIds.length;

  const toggleAvailableAttachments = (checked: boolean) => {
    if (!editor) return;
    const available = new Set(availableAttachmentIds);
    const next = checked
      ? uniqueIds([...editor.attachmentIds, ...availableAttachmentIds])
      : editor.attachmentIds.filter(id => !available.has(id));
    changeEditor({ attachmentIds: next });
  };

  const bbcodePreview = savedCase ? buildSupportCaseBBCode(savedCase) : '';
  const showListPane = !mobile || editor === null;
  const showEditorPane = !mobile || editor !== null;

  return (
    <>
      <NativeDialog
        open={open}
        onClose={() => requestIntent({ kind: 'close' })}
        fullWidth
        maxWidth="lg"
        fullScreen={mobile}
        aria-labelledby="support-cases-title"
        className="wf-support-cases-dialog"
      >
        <NativeDialogTitle id="support-cases-title" style={{ position: 'relative', paddingRight: 52, borderBottom: '1px solid var(--wf-border)' }}>
          <div className="wf-row" style={{ alignItems: 'center', gap: 10 }}>
            <SupportIcon />
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>Support cases</div>
              <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--wf-muted)' }}>
                Keep diagnostics, AI chats, and files together before asking the forum.
              </div>
            </div>
          </div>
          <Tooltip title="Close support cases">
            <button
              type="button"
              className="wf-icon-btn"
              aria-label="Close support cases"
              onClick={() => requestIntent({ kind: 'close' })}
              style={{ position: 'absolute', right: 12, top: 12 }}
            >
              <CloseIcon />
            </button>
          </Tooltip>
        </NativeDialogTitle>

        {!signedIn ? (
          <NativeDialogContent style={{ display: 'grid', placeItems: 'center', padding: 24 }}>
            <div style={{ maxWidth: 520 }}>
              <BannerAlert severity="info" variant="outlined">
                Sign in to create private support cases and link your saved AI conversations.
              </BannerAlert>
            </div>
          </NativeDialogContent>
        ) : (
          <NativeDialogContent style={{ padding: 0, minHeight: 0, display: 'flex' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: mobile ? 'minmax(0, 1fr)' : '280px minmax(0, 1fr)',
                flex: 1,
                minWidth: 0,
                minHeight: 0,
              }}
            >
              {showListPane && (
                <nav
                  aria-label="Support case list"
                  style={{
                    minWidth: 0,
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    borderRight: mobile ? 'none' : '1px solid var(--wf-border)',
                    background: 'var(--wf-bg)',
                  }}
                >
                  <div style={{ padding: 12, borderBottom: '1px solid var(--wf-border)' }}>
                    <button
                      type="button"
                      className="wf-btn wf-btn-contained"
                      style={{ width: '100%' }}
                      onClick={() => requestIntent({ kind: 'new' })}
                    >
                      <Icon name="plus" size={18} />
                      New support case
                    </button>
                  </div>

                  {error && !editor && (
                    <div style={{ margin: 8 }}>
                      <BannerAlert
                        severity="error"
                        action={(
                          <button type="button" className="wf-icon-btn" aria-label="Retry loading support cases" onClick={() => void loadFirstPage()}>
                            <RefreshIcon />
                          </button>
                        )}
                      >
                        {error}
                      </BannerAlert>
                    </div>
                  )}

                  {listLoading && cases.length === 0 ? (
                    <div style={{ display: 'grid', placeItems: 'center', flex: 1, padding: 24 }}>
                      <Spinner size={28} aria-label="Loading support cases" />
                    </div>
                  ) : cases.length === 0 ? (
                    <div style={{ padding: 20 }}>
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>No support cases yet</div>
                      <div style={{ fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                        Create one when a problem needs more than a single chat.
                      </div>
                    </div>
                  ) : (
                    <ul style={{ margin: 0, padding: 0, listStyle: 'none', overflowY: 'auto', flex: 1 }}>
                      {cases.map(supportCase => {
                        const selected = editor?.id === supportCase.id;
                        return (
                          <li key={supportCase.id} style={{ borderBottom: '1px solid var(--wf-border)' }}>
                            <button
                              type="button"
                              onClick={() => requestIntent({ kind: 'case', supportCase })}
                              style={{
                                width: '100%',
                                display: 'block',
                                textAlign: 'left',
                                border: 'none',
                                borderLeft: `4px solid ${statusRailColor(supportCase.status)}`,
                                padding: '10px 12px',
                                background: selected ? 'var(--wf-hover)' : 'transparent',
                                color: 'var(--wf-text)',
                                cursor: 'pointer',
                                font: 'inherit',
                              }}
                            >
                              <span style={{ display: 'block', fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {supportCase.title}
                              </span>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                                <NativeChip label={SUPPORT_STATUS_LABELS[supportCase.status]} />
                                <span style={{ fontSize: 11.5, color: 'var(--wf-muted)' }}>
                                  {formatUpdatedAt(supportCase.updated_at)}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {nextCursor && (
                    <div style={{ padding: 8, borderTop: '1px solid var(--wf-border)' }}>
                      <button
                        type="button"
                        className="wf-btn wf-btn-sm"
                        style={{ width: '100%' }}
                        onClick={() => void loadMore()}
                        disabled={listLoading}
                      >
                        {listLoading ? 'Loading…' : 'Load older cases'}
                      </button>
                    </div>
                  )}
                </nav>
              )}

              {showEditorPane && (
                <div style={{ minWidth: 0, minHeight: 0, overflowY: 'auto', padding: mobile ? 14 : 20 }}>
                  {!editor ? (
                    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
                      <div>
                        <SupportIcon size={44} color="var(--wf-muted)" />
                        <div style={{ fontWeight: 800, marginTop: 8 }}>Choose a case to review</div>
                        <p style={{ margin: '4px 0 16px', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                          Or start a new case for a problem you want to track.
                        </p>
                        <button type="button" className="wf-btn wf-btn-outlined" onClick={() => startNewCase()}>
                          <Icon name="plus" size={18} />
                          New support case
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={(event) => { event.preventDefault(); void persistCase(); }}>
                      <div className="wf-stack" style={{ gap: 16 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {mobile && (
                            <button
                              type="button"
                              className="wf-icon-btn"
                              aria-label="Back to support case list"
                              onClick={() => requestIntent({ kind: 'list' })}
                            >
                              <BackIcon />
                            </button>
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="wf-row">
                              <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800 }}>
                                {editor.id ? 'Case details' : 'New support case'}
                              </h2>
                              {dirty && <NativeChip label="Unsaved" tone="warning" />}
                            </div>
                            {editor.id && (
                              <div style={{ fontSize: 12, color: 'var(--wf-muted)' }}>
                                Revision {editor.revision} · {editor.id}
                              </div>
                            )}
                          </div>
                        </div>

                        {error && (
                          <BannerAlert
                            severity={conflict ? 'warning' : 'error'}
                            role="alert"
                            action={conflict ? (
                              <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => void reloadLatest()}>
                                <RefreshIcon />
                                Reload latest
                              </button>
                            ) : undefined}
                          >
                            {error}
                          </BannerAlert>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: mobile ? '1fr' : 'minmax(0, 1fr) 160px', gap: 12 }}>
                          <NativeTextField
                            label="Case title"
                            aria-label="Case title"
                            value={editor.title}
                            onChange={event => changeEditor({ title: event.target.value })}
                            required
                            autoFocus={!editor.id}
                            maxLength={255}
                          />
                          <NativeSelect
                            label="Status"
                            value={editor.status}
                            options={STATUS_OPTIONS}
                            onChange={value => changeEditor({ status: value as SupportCaseStatus })}
                          />
                        </div>

                        <NativeTextField
                          label="Problem description"
                          aria-label="Problem description"
                          value={editor.description}
                          onChange={event => changeEditor({ description: event.target.value })}
                          required
                          multiline
                          minRows={5}
                          maxLength={8000}
                          helperText={`${editor.description.length.toLocaleString()} / 8,000 characters`}
                        />

                        <div className="wf-card" style={{ padding: 0, overflow: 'hidden' }}>
                          <button
                            type="button"
                            id="pc-profile-header"
                            aria-expanded={profileOpen}
                            aria-controls="pc-profile-content"
                            onClick={() => setProfileOpen(current => !current)}
                            style={{
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '10px 14px',
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--wf-text)',
                              font: 'inherit',
                              cursor: 'pointer',
                            }}
                          >
                            <span className="wf-row">
                              <ComputerIcon />
                              <strong>PC profile</strong>
                              <span style={{ fontSize: 12, color: 'var(--wf-muted)' }}>Optional</span>
                            </span>
                            <span style={{ display: 'inline-flex', transform: profileOpen ? 'rotate(180deg)' : undefined, transition: 'transform 150ms ease' }}>
                              <ExpandMoreIcon size={18} />
                            </span>
                          </button>
                          {profileOpen && (
                            <div
                              id="pc-profile-content"
                              style={{
                                padding: 14,
                                borderTop: '1px solid var(--wf-border)',
                                display: 'grid',
                                gridTemplateColumns: mobile ? '1fr' : 'repeat(2, minmax(0, 1fr))',
                                gap: 10,
                              }}
                            >
                              {PC_PROFILE_FIELDS.map(field => (
                                <NativeTextField
                                  key={field.key}
                                  label={field.label}
                                  placeholder={field.placeholder}
                                  value={editor.profile[field.key] ?? ''}
                                  onChange={event => changeProfileField(field.key, event.target.value)}
                                  type={field.numeric ? 'number' : 'text'}
                                  min={field.numeric ? 0 : undefined}
                                  max={field.numeric ? 16384 : undefined}
                                  step={field.numeric ? 0.25 : undefined}
                                  maxLength={field.numeric ? undefined : 255}
                                />
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="wf-card">
                          <div style={{ fontWeight: 700, marginBottom: 4 }}>Case links</div>
                          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--wf-muted)' }}>
                            Links stay private inside this case. File handles expire unless a saved case retains them.
                          </p>
                          <div className="wf-stack-sm">
                            {currentConversationId ? (
                              <NativeCheckbox
                                checked={editor.conversationIds.includes(currentConversationId)}
                                onChange={event => toggleCurrentConversation(event.target.checked)}
                                label="Link the current AI conversation"
                              />
                            ) : (
                              <div style={{ fontSize: '0.875rem', color: 'var(--wf-muted)' }}>No current conversation is available to link.</div>
                            )}
                            {availableAttachmentIds.length > 0 ? (
                              <NativeCheckbox
                                checked={allAvailableAttachmentsLinked}
                                indeterminate={availableLinkedCount > 0 && !allAvailableAttachmentsLinked}
                                onChange={event => toggleAvailableAttachments(event.target.checked)}
                                label={`Link ${availableAttachmentIds.length} current ${availableAttachmentIds.length === 1 ? 'attachment' : 'attachments'}`}
                              />
                            ) : (
                              <div style={{ fontSize: '0.875rem', color: 'var(--wf-muted)' }}>No uploaded files are available to link.</div>
                            )}
                          </div>
                          {editor.attachmentIds.length > 0 && (
                            <div className="wf-row" style={{ marginTop: 8 }} aria-label="Linked attachment handles">
                              {editor.attachmentIds.map(id => <NativeChip key={id} label={id} />)}
                            </div>
                          )}
                        </div>

                        {savedCase && (
                          <div className="wf-card" style={{ padding: 0, overflow: 'hidden' }}>
                            <button
                              type="button"
                              id="forum-handoff-header"
                              aria-expanded={handoffOpen}
                              aria-controls="forum-handoff-content"
                              onClick={() => setHandoffOpen(current => !current)}
                              style={{
                                width: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                padding: '10px 14px',
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--wf-text)',
                                font: 'inherit',
                                cursor: 'pointer',
                              }}
                            >
                              <span className="wf-row">
                                <CopyIcon />
                                <strong>Review forum handoff</strong>
                              </span>
                              <span style={{ display: 'inline-flex', transform: handoffOpen ? 'rotate(180deg)' : undefined, transition: 'transform 150ms ease' }}>
                                <ExpandMoreIcon size={18} />
                              </span>
                            </button>
                            {handoffOpen && (
                              <div id="forum-handoff-content" className="wf-stack-sm" style={{ padding: 14, borderTop: '1px solid var(--wf-border)' }}>
                                <BannerAlert severity="info" variant="outlined">
                                  This only copies a BBCode draft. Review it here, then paste and post it to the forum yourself.
                                </BannerAlert>
                                {dirty && (
                                  <BannerAlert severity="warning">
                                    Save your changes before copying so the handoff matches this case.
                                  </BannerAlert>
                                )}
                                <NativeTextField
                                  aria-label="Forum BBCode preview"
                                  value={bbcodePreview}
                                  onChange={() => {}}
                                  multiline
                                  minRows={7}
                                  readOnly
                                  monospace
                                />
                                <div className="wf-row">
                                  <button
                                    type="button"
                                    className="wf-btn wf-btn-outlined wf-btn-sm"
                                    disabled={dirty}
                                    onClick={() => void copyForumHandoff()}
                                  >
                                    <CopyIcon />
                                    Copy reviewed BBCode
                                  </button>
                                  <span style={{ fontSize: 12, color: copyState === 'failed' ? 'var(--wf-error)' : 'var(--wf-muted)' }} aria-live="polite">
                                    {copyState === 'copied' && 'Copied. Nothing was posted automatically.'}
                                    {copyState === 'failed' && 'Clipboard access failed. Select the preview and copy it manually.'}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        <hr style={{ margin: 0, border: 'none', borderTop: '1px solid var(--wf-border)' }} />
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            {editor.id && (
                              <button
                                type="button"
                                className="wf-btn wf-btn-error"
                                onClick={() => setDeleteConfirmOpen(true)}
                                disabled={busy || conflict}
                              >
                                <DeleteIcon />
                                Delete case
                              </button>
                            )}
                          </div>
                          <div className="wf-row">
                            {editor.id && editor.status !== 'archived' && (
                              <button
                                type="button"
                                className="wf-btn wf-btn-outlined"
                                onClick={() => void persistCase('archived')}
                                disabled={busy || conflict}
                              >
                                <ArchiveIcon />
                                Archive case
                              </button>
                            )}
                            <button
                              type="submit"
                              className="wf-btn wf-btn-contained"
                              aria-busy={busy}
                              disabled={busy || conflict || !editor.title.trim() || !editor.description.trim()}
                            >
                              {busy ? <Spinner size={16} aria-hidden /> : <SaveIcon />}
                              {editor.id ? 'Save changes' : 'Create case'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </NativeDialogContent>
        )}
      </NativeDialog>

      <NativeDialog
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        aria-labelledby="delete-support-case-title"
      >
        <NativeDialogTitle id="delete-support-case-title">Delete this support case?</NativeDialogTitle>
        <NativeDialogContent>
          <p style={{ margin: 0 }}>
            This removes the case record and its links. It does not delete the original AI conversation.
          </p>
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={() => setDeleteConfirmOpen(false)}>Keep case</button>
          <button type="button" className="wf-btn wf-btn-error" onClick={() => void deleteCase()}>Delete case</button>
        </NativeDialogActions>
      </NativeDialog>

      <NativeDialog
        open={discardIntent !== null}
        onClose={() => setDiscardIntent(null)}
        aria-labelledby="discard-support-changes-title"
      >
        <NativeDialogTitle id="discard-support-changes-title">Discard unsaved changes?</NativeDialogTitle>
        <NativeDialogContent>
          <p style={{ margin: 0 }}>Your latest edits to this case have not been saved.</p>
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={() => setDiscardIntent(null)}>Keep editing</button>
          <button type="button" className="wf-btn wf-btn-contained" onClick={() => discardIntent && applyDiscardIntent(discardIntent)}>
            Discard changes
          </button>
        </NativeDialogActions>
      </NativeDialog>
    </>
  );
};
