import { useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert, Spinner, useCompactLayout } from './StartupPrimitives';
import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeTextField,
} from './NativeDialog';
import { APIError, ChatAPI } from '../services/api';
import type { DeleteAllSavedChatDataResponse } from '../services/api';
import {
  createAccountDataArtifact,
  downloadJSONArtifact,
} from './managementDialogHelpers';
import { reportConversationExport } from '../services/telemetry';

export const ACCOUNT_DELETE_CONFIRMATION_PHRASE = 'DELETE SAVED CHAT DATA';

export interface AccountDataDialogProps {
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  onDeleteAllStarting?: () => void | Promise<void>;
  onDeleteAllSucceeded: (
    result: DeleteAllSavedChatDataResponse,
  ) => void | Promise<void>;
  onDeleteAllFinished?: (
    result: { serverDeleted: boolean; localResetSucceeded: boolean },
  ) => void | Promise<void>;
  onExportDownloaded?: (generatedAt: number) => void;
}

const errorText = (error: unknown, fallback: string): string => {
  if (error instanceof APIError || error instanceof Error) return error.message;
  return fallback;
};

const svg = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0 } };
const AccountIcon = () => <svg {...svg} style={{ flexShrink: 0, color: 'var(--wf-primary)' }}><path d="M10 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0-6c1.1 0 2 .9 2 2s-.9 2-2 2-2-.9-2-2 .9-2 2-2zm-6 12v-.99c.02-.22.63-1.51 4.24-1.87.37-.04.74-.06 1.12-.07-.12-.33-.19-.68-.21-1.05C5.21 14.12 2 15.65 2 17v3h8.34c-.16-.31-.28-.64-.35-1H4z" /></svg>;
const DownloadIcon = () => <svg {...svg}><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" /></svg>;
const DeleteSweepIcon = () => <svg {...svg}><path d="M15 16h4v2h-4zm0-8h7v2h-7zm0 4h6v2h-6zM3 18c0 1.1.9 2 2 2h6c1.1 0 2-.9 2-2V8H3v10zM14 5h-3l-1-1H6L5 5H2v2h12z" /></svg>;
const CloseIcon = () => <svg {...svg}><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>;

export const AccountDataDialog = ({
  open,
  onClose,
  signedIn,
  onDeleteAllStarting,
  onDeleteAllSucceeded,
  onDeleteAllFinished,
  onExportDownloaded,
}: AccountDataDialogProps) => {
  const mobile = useCompactLayout();
  const operationControllerRef = useRef<AbortController | null>(null);
  const [operation, setOperation] = useState<'export' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [serverDeletionComplete, setServerDeletionComplete] = useState(false);
  const confirmationMatches = confirmation === ACCOUNT_DELETE_CONFIRMATION_PHRASE;

  useEffect(() => {
    if (open) return undefined;
    operationControllerRef.current?.abort();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setOperation(null);
      setError(null);
      setDeleteError(null);
      setSuccess(null);
      setDeleteConfirmOpen(false);
      setConfirmation('');
      setServerDeletionComplete(false);
    });
    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => () => operationControllerRef.current?.abort(), []);

  const exportData = async () => {
    if (!signedIn || operation) return;
    const controller = new AbortController();
    operationControllerRef.current = controller;
    setOperation('export');
    setError(null);
    setDeleteError(null);
    setSuccess(null);
    try {
      const response = await ChatAPI.exportSavedChatData({ signal: controller.signal });
      if (controller.signal.aborted) return;
      const artifact = createAccountDataArtifact(response.export, response.export.generated_at);
      downloadJSONArtifact(artifact);
      reportConversationExport(
        'json',
        'download',
        response.export.conversations.reduce((count, conversation) => count + conversation.messages.length, 0),
      );
      onExportDownloaded?.(response.export.generated_at);
      setSuccess('Your saved chat data export was downloaded.');
    } catch (exportError) {
      if (!controller.signal.aborted) {
        setError(errorText(exportError, 'Your saved chat data could not be exported.'));
      }
    } finally {
      if (operationControllerRef.current === controller) operationControllerRef.current = null;
      if (!controller.signal.aborted) setOperation(null);
    }
  };

  const deleteAllData = async () => {
    if (!signedIn || operation || !confirmationMatches) return;
    const controller = new AbortController();
    operationControllerRef.current = controller;
    setOperation('delete');
    setError(null);
    setDeleteError(null);
    setSuccess(null);
    setServerDeletionComplete(false);
    let serverDeleted = false;
    let localResetSucceeded = false;
    try {
      await onDeleteAllStarting?.();
      if (controller.signal.aborted) return;
      const response = await ChatAPI.deleteAllSavedChatData({ signal: controller.signal });
      if (controller.signal.aborted) return;
      serverDeleted = true;

      setServerDeletionComplete(true);
      try {
        await onDeleteAllSucceeded(response);
        localResetSucceeded = true;
      } catch (cleanupError) {
        if (!controller.signal.aborted) {
          setDeleteError(`Saved server data was deleted, but this browser could not clear its local chat data: ${errorText(cleanupError, 'local cleanup failed')}`);
        }
        return;
      }
      if (controller.signal.aborted) return;

      setDeleteConfirmOpen(false);
      setConfirmation('');
      setSuccess(response.attachment_files_deferred > 0
        ? `Saved chat data was deleted. ${response.attachment_files_deferred} attachment ${response.attachment_files_deferred === 1 ? 'file is' : 'files are'} queued for secure cleanup.`
        : 'Saved chat data was deleted from the server and this browser.');
    } catch (deleteErr) {
      if (!controller.signal.aborted) {
        setDeleteError(errorText(deleteErr, 'Saved chat data could not be deleted. Nothing was cleared from this browser.'));
      }
    } finally {
      try {
        await onDeleteAllFinished?.({ serverDeleted, localResetSucceeded });
      } catch (resumeError) {
        if (!controller.signal.aborted) {
          const resumeText = errorText(resumeError, 'Cloud history could not resume automatically. Reload this page to resume syncing.');
          setDeleteError(current => (current ? `${current} ${resumeText}` : resumeText));
        }
      }
      if (operationControllerRef.current === controller) operationControllerRef.current = null;
      if (!controller.signal.aborted) setOperation(null);
    }
  };

  const closeConfirmation = () => {
    if (operation) return;
    setDeleteConfirmOpen(false);
    setConfirmation('');
    if (!serverDeletionComplete) {
      setDeleteError(null);
      setServerDeletionComplete(false);
    }
  };

  const requestClose = () => {
    if (operation) return;
    onClose();
  };

  return (
    <>
      <NativeDialog
        open={open}
        onClose={requestClose}
        fullScreen={mobile}
        fullWidth
        maxWidth="sm"
        aria-labelledby="account-data-title"
      >
        <NativeDialogTitle id="account-data-title" style={{ position: 'relative', paddingRight: 52 }}>
          <div className="wf-row" style={{ alignItems: 'center', gap: 10 }}>
            <AccountIcon />
            <div>
              <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>Your AI chat data</div>
              <div style={{ fontSize: '0.82rem', fontWeight: 400, color: 'var(--wf-muted)' }}>
                Export or remove saved product data
              </div>
            </div>
          </div>
          <Tooltip title="Close">
            <span>
              <button
                type="button"
                className="wf-icon-btn"
                aria-label="Close account data"
                onClick={requestClose}
                disabled={operation !== null}
                style={{ position: 'absolute', right: 12, top: 12 }}
              >
                <CloseIcon />
              </button>
            </span>
          </Tooltip>
        </NativeDialogTitle>

        <NativeDialogContent dividers>
          {!signedIn ? (
            <BannerAlert severity="info">Sign in to export or delete your saved AI chat data.</BannerAlert>
          ) : (
            <div className="wf-stack" style={{ gap: 16 }}>
              {error && <BannerAlert severity="error" role="alert">{error}</BannerAlert>}
              {success && <BannerAlert severity="success" role="status">{success}</BannerAlert>}
              {deleteError && !deleteConfirmOpen && (
                <BannerAlert severity={serverDeletionComplete ? 'warning' : 'error'} role="alert">{deleteError}</BannerAlert>
              )}

              <section aria-labelledby="account-export-heading" className="wf-card">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ maxWidth: 420, flex: '1 1 240px' }}>
                    <div className="wf-row" style={{ color: 'var(--wf-primary)' }}>
                      <DownloadIcon />
                      <h3 id="account-export-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: 'var(--wf-text)' }}>
                        Download a copy
                      </h3>
                    </div>
                    <p style={{ margin: '8px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                      Download JSON containing saved conversations, feedback, attachment metadata, share records, and support cases.
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                      Uploaded file contents and provider conversation mappings are not embedded in this export.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="wf-btn wf-btn-outlined"
                    aria-busy={operation === 'export'}
                    onClick={() => { void exportData(); }}
                    disabled={operation !== null}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {operation === 'export' ? <Spinner size={16} aria-hidden /> : <DownloadIcon />}
                    Download JSON
                  </button>
                </div>
              </section>

              <BannerAlert severity="warning">
                <div style={{ fontWeight: 700, marginBottom: 2 }}>Provider mappings have a separate lifecycle</div>
                <div>Provider conversation mappings are not deleted by this action. They follow a separate 30-day cleanup process.</div>
              </BannerAlert>

              <section
                aria-labelledby="account-delete-heading"
                className="wf-card"
                style={{ borderColor: 'var(--wf-error)', borderLeftWidth: 4 }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ maxWidth: 420, flex: '1 1 240px' }}>
                    <div className="wf-row" style={{ color: 'var(--wf-error)' }}>
                      <DeleteSweepIcon />
                      <h3 id="account-delete-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: 'var(--wf-text)' }}>
                        Delete all saved chat data
                      </h3>
                    </div>
                    <p style={{ margin: '8px 0 0', fontSize: '0.875rem' }}>
                      Permanently remove saved conversations, feedback, uploads, share snapshots, support cases, and chat-app telemetry from WindowsForum.
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                      After the server confirms deletion, this app will ask the parent chat surface to clear this browser’s account-scoped chat data.
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                      To stop stale devices restoring deleted chats, WindowsForum retains only owner-scoped, one-way conversation ID hashes for up to 365 days. They contain no raw conversation ID, title, or message text.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="wf-btn wf-btn-error"
                    onClick={() => {
                      setError(null);
                      setSuccess(null);
                      setConfirmation('');
                      setDeleteError(null);
                      setServerDeletionComplete(false);
                      setDeleteConfirmOpen(true);
                    }}
                    disabled={operation !== null}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    <DeleteSweepIcon />
                    Delete all data
                  </button>
                </div>
              </section>
            </div>
          )}
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={requestClose} disabled={operation !== null}>Done</button>
        </NativeDialogActions>
      </NativeDialog>

      <NativeDialog
        open={deleteConfirmOpen}
        onClose={closeConfirmation}
        fullWidth
        maxWidth="xs"
        aria-labelledby="confirm-account-delete-title"
      >
        <NativeDialogTitle id="confirm-account-delete-title">Permanently delete saved chat data?</NativeDialogTitle>
        <NativeDialogContent>
          <div className="wf-stack" style={{ gap: 14 }}>
            <BannerAlert severity="error">
              This cannot be undone. Active share links will stop working, and saved chats and support cases will be removed.
            </BannerAlert>
            {deleteError && <BannerAlert severity="error" role="alert">{deleteError}</BannerAlert>}
            <p style={{ margin: 0, fontSize: '0.875rem' }}>
              Type <strong style={{ fontFamily: 'monospace' }}>{ACCOUNT_DELETE_CONFIRMATION_PHRASE}</strong> to confirm.
            </p>
            <NativeTextField
              autoFocus
              label="Confirmation phrase"
              value={confirmation}
              onChange={event => setConfirmation(event.target.value)}
              disabled={operation !== null || serverDeletionComplete}
              error={confirmation.length > 0 && !confirmationMatches}
              helperText={confirmation.length > 0 && !confirmationMatches
                ? 'The phrase must match exactly.'
                : 'This check is case-sensitive.'}
            />
            <hr style={{ margin: 0, border: 'none', borderTop: '1px solid var(--wf-border)' }} />
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
              Provider conversation mappings are not part of this deletion and remain subject to their separate 30-day cleanup process.
            </p>
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
              A one-way, owner-scoped deletion guard may remain for up to 365 days solely to prevent stale-device restoration; it contains no transcript content.
            </p>
          </div>
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={closeConfirmation} disabled={operation !== null}>Cancel</button>
          <button
            type="button"
            className="wf-btn wf-btn-error"
            aria-busy={operation === 'delete'}
            onClick={() => { void deleteAllData(); }}
            disabled={!confirmationMatches || operation !== null || serverDeletionComplete}
          >
            {operation === 'delete' ? <Spinner size={16} aria-hidden /> : <DeleteSweepIcon />}
            Delete saved data
          </button>
        </NativeDialogActions>
      </NativeDialog>
    </>
  );
};
