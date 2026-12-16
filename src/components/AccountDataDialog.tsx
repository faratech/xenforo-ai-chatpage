import { useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert, Spinner, useCompactLayout } from './StartupPrimitives';
import { Icon } from './icons';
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
          <div>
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
                <Icon name="close" />
              </button>
            </span>
          </Tooltip>
        </NativeDialogTitle>

        <NativeDialogContent dividers>
          {!signedIn ? (
            <BannerAlert severity="info">Sign in to export or delete your saved AI chat data.</BannerAlert>
          ) : (
            <div className="wf-stack" style={{ gap: 24 }}>
              {error && <BannerAlert severity="error" role="alert">{error}</BannerAlert>}
              {success && <BannerAlert severity="success" role="status">{success}</BannerAlert>}
              {deleteError && !deleteConfirmOpen && (
                <BannerAlert severity={serverDeletionComplete ? 'warning' : 'error'} role="alert">{deleteError}</BannerAlert>
              )}

              <section aria-labelledby="account-export-heading">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ maxWidth: 420, flex: '1 1 240px' }}>
                    <h3 id="account-export-heading" className="wf-section-title">Download a copy</h3>
                    <p style={{ margin: '8px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                      Download JSON containing saved conversations, feedback, attachment metadata, and share records.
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
                    {operation === 'export' ? <Spinner size={16} aria-hidden /> : <Icon name="download" />}
                    Download JSON
                  </button>
                </div>
              </section>

              <section aria-labelledby="account-delete-heading" className="wf-section-divided">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ maxWidth: 420, flex: '1 1 240px' }}>
                    <h3 id="account-delete-heading" className="wf-section-title" style={{ color: 'var(--wf-error)' }}>Delete all saved chat data</h3>
                    <p style={{ margin: '8px 0 0', fontSize: '0.875rem' }}>
                      Permanently remove saved conversations, feedback, uploads, share snapshots, and chat-app telemetry from WindowsForum.
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                      Provider conversation mappings are not deleted by this action. They follow a separate 30-day cleanup process.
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
                    <Icon name="trash" />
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
              This cannot be undone. Active share links will stop working, and saved chats will be removed.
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
            {operation === 'delete' ? <Spinner size={16} aria-hidden /> : <Icon name="trash" />}
            Delete saved data
          </button>
        </NativeDialogActions>
      </NativeDialog>
    </>
  );
};
