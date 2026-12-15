import { useCallback, useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { BannerAlert, Spinner, useCompactLayout } from './StartupPrimitives';
import {
  NativeChip,
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeSelect,
  NativeTextField,
} from './NativeDialog';
import { APIError, ChatAPI } from '../services/api';
import {
  canonicalConversationShareUrl,
  writeClipboardText,
} from './managementDialogHelpers';
import { reportClientEvent } from '../services/telemetry';

const SHARE_PAGE_SIZE = 30;

const SHARE_LIFETIMES = [
  { label: '1 day', seconds: 86_400 },
  { label: '7 days', seconds: 604_800 },
  { label: '30 days', seconds: 2_592_000 },
] as const;

const SHARE_LIFETIME_OPTIONS = SHARE_LIFETIMES.map(item => ({
  value: String(item.seconds),
  label: item.label,
}));

export type ManagedConversationShare = Awaited<
  ReturnType<typeof ChatAPI.listConversationShares>
>['shares'][number];

type ShareStatus = 'active' | 'expired' | 'revoked';

interface NewShareLink {
  shareId: string;
  url: string;
  expiresAt: number;
  copied: boolean;
}

export interface ShareLinksDialogProps {
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  conversationId?: string;
  conversationTitle?: string;
  conversationRevision?: number;
  onSharesChange?: (shares: readonly ManagedConversationShare[]) => void;
  onShareCreated?: (shareId: string) => void;
}

const shareStatus = (share: ManagedConversationShare, now = Date.now()): ShareStatus => {
  if (share.revoked_at !== null) return 'revoked';
  if (share.expires_at <= now) return 'expired';
  return 'active';
};

const statusLabel = (status: ShareStatus): string => (
  status === 'active' ? 'Active' : status === 'expired' ? 'Expired' : 'Revoked'
);

const statusTone = (status: ShareStatus): 'success' | 'warning' | 'default' => {
  if (status === 'active') return 'success';
  if (status === 'expired') return 'warning';
  return 'default';
};

const statusRailColor = (status: ShareStatus): string => {
  if (status === 'active') return '#2e7d32';
  if (status === 'expired') return '#ed6c02';
  return 'var(--wf-border)';
};

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const formatDateTime = (timestamp: number): string => DATE_TIME_FORMATTER.format(timestamp);

const mergeSharePages = (
  current: readonly ManagedConversationShare[],
  incoming: readonly ManagedConversationShare[],
): ManagedConversationShare[] => {
  const byId = new Map(current.map(share => [share.id, share]));
  for (const share of incoming) byId.set(share.id, share);
  return [...byId.values()].sort((left, right) => right.created_at - left.created_at);
};

const errorText = (error: unknown, fallback: string): string => {
  if (error instanceof APIError || error instanceof Error) return error.message;
  return fallback;
};

const svg = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0 } };
const LinkIcon = () => <svg {...svg} style={{ flexShrink: 0, color: 'var(--wf-primary)' }}><path d="M17 7h-4v2h4c1.65 0 3 1.35 3 3s-1.35 3-3 3h-4v2h4c2.76 0 5-2.24 5-5s-2.24-5-5-5zm-6 8H7c-1.65 0-3-1.35-3-3s1.35-3 3-3h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-2zm-3-4h8v2H8z" /></svg>;
const AddLinkIcon = () => <svg {...svg}><path d="M8 11h8v2H8v-2zm12.1 1H22c0-2.76-2.24-5-5-5h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1zM3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM19 12h-2v3h-3v2h3v3h2v-3h3v-2h-3v-3z" /></svg>;
const BlockIcon = () => <svg {...svg}><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 13.85 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z" /></svg>;
const CopyIcon = () => <svg {...svg}><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" /></svg>;
const RefreshIcon = () => <svg {...svg}><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" /></svg>;
const CloseIcon = () => <svg {...svg}><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>;

export const ShareLinksDialog = ({
  open,
  onClose,
  signedIn,
  conversationId,
  conversationTitle,
  conversationRevision,
  onSharesChange,
  onShareCreated,
}: ShareLinksDialogProps) => {
  const mobile = useCompactLayout();
  const listControllerRef = useRef<AbortController | null>(null);
  const mutationControllerRef = useRef<AbortController | null>(null);
  const sharesRef = useRef<ManagedConversationShare[]>([]);
  const [shares, setShares] = useState<ManagedConversationShare[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [mutation, setMutation] = useState<'create' | 'revoke' | null>(null);
  const [expirySeconds, setExpirySeconds] = useState<number>(604_800);
  const [error, setError] = useState<string | null>(null);
  const [errorCanReload, setErrorCanReload] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [newLink, setNewLink] = useState<NewShareLink | null>(null);
  const [revokeCandidate, setRevokeCandidate] = useState<ManagedConversationShare | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const canCreate = Boolean(
    conversationId
    && Number.isInteger(conversationRevision)
    && (conversationRevision ?? 0) > 0,
  );

  const publishShares = useCallback((next: ManagedConversationShare[]) => {
    sharesRef.current = next;
    setNow(Date.now());
    setShares(next);
    onSharesChange?.(next);
  }, [onSharesChange]);

  const loadFirstPage = useCallback(async () => {
    if (!signedIn || !conversationId) return;
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    setListLoading(true);
    setError(null);
    setErrorCanReload(false);
    try {
      const response = await ChatAPI.listConversationShares({
        limit: SHARE_PAGE_SIZE,
        conversationId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      publishShares(response.shares);
      setNextCursor(response.next_cursor);
    } catch (loadError) {
      if (!controller.signal.aborted) {
        setError(errorText(loadError, 'Share links could not be loaded.'));
        setErrorCanReload(true);
      }
    } finally {
      if (listControllerRef.current === controller) listControllerRef.current = null;
      if (!controller.signal.aborted) setListLoading(false);
    }
  }, [conversationId, publishShares, signedIn]);

  useEffect(() => {
    let cancelled = false;
    const resetState = () => queueMicrotask(() => {
      if (cancelled) return;
      setShares([]);
      setNextCursor(null);
      setListLoading(false);
      setMutation(null);
      setNewLink(null);
      setRevokeCandidate(null);
      setError(null);
      setErrorCanReload(false);
      setRevokeError(null);
      setAnnouncement('');
    });
    if (!open) {
      listControllerRef.current?.abort();
      mutationControllerRef.current?.abort();
      sharesRef.current = [];
      resetState();
      return () => { cancelled = true; };
    }
    if (!signedIn || !conversationId) {
      sharesRef.current = [];
      resetState();
      return () => { cancelled = true; };
    }
    queueMicrotask(() => {
      if (!cancelled) void loadFirstPage();
    });
    return () => {
      cancelled = true;
      listControllerRef.current?.abort();
    };
  }, [conversationId, loadFirstPage, open, signedIn]);

  useEffect(() => () => {
    listControllerRef.current?.abort();
    mutationControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const refresh = () => setNow(Date.now());
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [open]);

  const loadMore = async () => {
    if (!conversationId || !nextCursor || listLoading) return;
    const controller = new AbortController();
    listControllerRef.current = controller;
    setListLoading(true);
    setError(null);
    setErrorCanReload(false);
    try {
      const response = await ChatAPI.listConversationShares({
        limit: SHARE_PAGE_SIZE,
        cursor: nextCursor,
        conversationId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      publishShares(mergeSharePages(sharesRef.current, response.shares));
      setNextCursor(response.next_cursor);
    } catch (loadError) {
      if (!controller.signal.aborted) {
        setError(errorText(loadError, 'More share links could not be loaded.'));
        setErrorCanReload(true);
      }
    } finally {
      if (listControllerRef.current === controller) listControllerRef.current = null;
      if (!controller.signal.aborted) setListLoading(false);
    }
  };

  const copyNewLink = async (link: NewShareLink) => {
    try {
      await writeClipboardText(link.url);
      setNewLink(current => current?.shareId === link.shareId ? { ...current, copied: true } : current);
      setAnnouncement('New share link copied.');
    } catch (copyError) {
      setError(errorText(copyError, 'The link was created, but could not be copied.'));
      setErrorCanReload(false);
      setAnnouncement('New share link created. Copy it manually before dismissing it.');
    }
  };

  const createShare = async () => {
    if (!conversationId || !canCreate || conversationRevision === undefined || mutation) return;
    mutationControllerRef.current?.abort();
    const controller = new AbortController();
    mutationControllerRef.current = controller;
    setMutation('create');
    setError(null);
    setErrorCanReload(false);
    setNewLink(null);
    try {
      const response = await ChatAPI.createConversationShare(
        conversationId,
        conversationRevision,
        { expiresIn: expirySeconds, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const serverCreatedAt = (response.share as unknown as { created_at?: unknown }).created_at;
      const created: ManagedConversationShare = {
        id: response.share.id,
        client_conversation_id: conversationId,
        source_revision: conversationRevision,
        created_at: typeof serverCreatedAt === 'number' && Number.isFinite(serverCreatedAt)
          ? serverCreatedAt
          : Date.now(),
        expires_at: response.share.expires_at,
        revoked_at: null,
      };
      publishShares(mergeSharePages(sharesRef.current, [created]));
      const link: NewShareLink = {
        shareId: response.share.id,
        url: canonicalConversationShareUrl(response.share.token),
        expiresAt: response.share.expires_at,
        copied: false,
      };
      setNewLink(link);
      onShareCreated?.(response.share.id);
      reportClientEvent('share_created', {
        outcome: expirySeconds === 86_400 ? 'one_day'
          : expirySeconds === 604_800 ? 'seven_days' : 'thirty_days',
        value: expirySeconds / 86_400,
      });
      await copyNewLink(link);
    } catch (createError) {
      if (!controller.signal.aborted) {
        if (createError instanceof APIError && createError.code === 'revision_conflict') {
          setError('This conversation changed after it was loaded. Close this dialog, let it sync, then create the link again.');
        } else {
          setError(errorText(createError, 'The share link could not be created.'));
        }
      }
    } finally {
      if (mutationControllerRef.current === controller) mutationControllerRef.current = null;
      if (!controller.signal.aborted) setMutation(null);
    }
  };

  const revokeShare = async () => {
    if (!revokeCandidate || mutation) return;
    const target = revokeCandidate;
    const controller = new AbortController();
    mutationControllerRef.current = controller;
    setMutation('revoke');
    setRevokeError(null);
    try {
      await ChatAPI.revokeConversationShare(target.id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const revokedAt = Date.now();
      const next = sharesRef.current.map(share => (
        share.id === target.id ? { ...share, revoked_at: revokedAt } : share
      ));
      publishShares(next);
      if (newLink?.shareId === target.id) setNewLink(null);
      setRevokeCandidate(null);
      setAnnouncement('Share link revoked.');
    } catch (revokeErr) {
      if (!controller.signal.aborted) {
        setRevokeError(errorText(revokeErr, 'The share link could not be revoked.'));
      }
    } finally {
      if (mutationControllerRef.current === controller) mutationControllerRef.current = null;
      if (!controller.signal.aborted) setMutation(null);
    }
  };

  const requestClose = () => {
    if (mutation) return;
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
        aria-labelledby="share-links-title"
      >
        <NativeDialogTitle id="share-links-title" style={{ position: 'relative', paddingRight: 52 }}>
          <div className="wf-row" style={{ alignItems: 'center', gap: 10 }}>
            <LinkIcon />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>Share links</div>
              <div style={{ fontSize: '0.82rem', fontWeight: 400, color: 'var(--wf-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {conversationTitle?.trim() || 'Current conversation'}
              </div>
            </div>
          </div>
          <Tooltip title="Close">
            <span>
              <button
                type="button"
                className="wf-icon-btn"
                aria-label="Close share links"
                onClick={requestClose}
                disabled={mutation !== null}
                style={{ position: 'absolute', right: 12, top: 12 }}
              >
                <CloseIcon />
              </button>
            </span>
          </Tooltip>
        </NativeDialogTitle>

        <NativeDialogContent dividers>
          <div className="wf-stack" style={{ gap: 16 }}>
            {!signedIn ? (
              <BannerAlert severity="info">Sign in to create and manage share links.</BannerAlert>
            ) : !conversationId ? (
              <BannerAlert severity="info">Save this conversation before managing public snapshots.</BannerAlert>
            ) : (
              <>
                <BannerAlert severity="info">
                  Anyone with an active link can read its snapshot. Existing token URLs are never shown again and cannot be recovered; revoke a lost link and create a new one.
                </BannerAlert>

                {canCreate ? (
                  <section aria-labelledby="create-share-heading" className="wf-card">
                    <h3 id="create-share-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>
                      Create a fresh snapshot
                    </h3>
                    <p style={{ margin: '4px 0 12px', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                      The link captures revision {conversationRevision}. Later chat edits do not change it.
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                      <div style={{ flex: '1 1 200px' }}>
                        <NativeSelect
                          label="Link expires after"
                          value={String(expirySeconds)}
                          options={SHARE_LIFETIME_OPTIONS}
                          disabled={mutation !== null}
                          onChange={value => setExpirySeconds(Number(value))}
                        />
                      </div>
                      <button
                        type="button"
                        className="wf-btn wf-btn-contained"
                        aria-busy={mutation === 'create'}
                        onClick={() => { void createShare(); }}
                        disabled={mutation !== null}
                        style={{ whiteSpace: 'nowrap', minHeight: 38 }}
                      >
                        {mutation === 'create' ? <Spinner size={16} aria-hidden /> : <AddLinkIcon />}
                        Create link
                      </button>
                    </div>
                  </section>
                ) : (
                  <BannerAlert severity="info">
                    Existing links remain manageable while this conversation syncs. Create a new link after sync finishes.
                  </BannerAlert>
                )}

                {newLink && (
                  <BannerAlert
                    severity="success"
                    action={(
                      <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => setNewLink(null)}>
                        Dismiss
                      </button>
                    )}
                  >
                    <div style={{ fontWeight: 700 }}>
                      {newLink.copied ? 'New link copied' : 'New link created'}
                    </div>
                    <p style={{ margin: '4px 0 10px', fontSize: '0.85rem' }}>
                      This URL is disclosed only now. Copy it before dismissing this notice. It expires {formatDateTime(newLink.expiresAt)}.
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                      <div style={{ flex: '1 1 200px' }}>
                        <NativeTextField
                          label="New share URL"
                          value={newLink.url}
                          onChange={() => {}}
                          readOnly
                        />
                      </div>
                      <button
                        type="button"
                        className="wf-btn wf-btn-outlined wf-btn-sm"
                        onClick={() => { void copyNewLink(newLink); }}
                        style={{ whiteSpace: 'nowrap', minHeight: 36 }}
                      >
                        <CopyIcon />
                        Copy link
                      </button>
                    </div>
                  </BannerAlert>
                )}

                {error && (
                  <BannerAlert
                    severity="error"
                    role="alert"
                    action={errorCanReload ? (
                      <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => { void loadFirstPage(); }}>
                        Reload
                      </button>
                    ) : undefined}
                  >
                    {error}
                  </BannerAlert>
                )}

                <section aria-labelledby="existing-shares-heading">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <h3 id="existing-shares-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>
                        Snapshot history
                      </h3>
                      <div style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                        Token URLs are intentionally absent from this inventory.
                      </div>
                    </div>
                    <Tooltip title="Reload links">
                      <span>
                        <button
                          type="button"
                          className="wf-icon-btn"
                          aria-label="Reload share links"
                          onClick={() => { void loadFirstPage(); }}
                          disabled={listLoading || mutation !== null}
                        >
                          <RefreshIcon />
                        </button>
                      </span>
                    </Tooltip>
                  </div>

                  <hr style={{ margin: '10px 0', border: 'none', borderTop: '1px solid var(--wf-border)' }} />
                  {listLoading && shares.length === 0 ? (
                    <div className="wf-stack-sm" style={{ padding: '24px 0', alignItems: 'center' }} role="status">
                      <Spinner size={24} aria-hidden />
                      <span style={{ fontSize: '0.875rem', color: 'var(--wf-muted)' }}>Loading share links…</span>
                    </div>
                  ) : shares.length === 0 ? (
                    <div style={{ padding: '20px 0', textAlign: 'center' }}>
                      <div style={{ fontWeight: 650 }}>No share links yet</div>
                      <div style={{ fontSize: '0.875rem', color: 'var(--wf-muted)', marginTop: 4 }}>
                        Create one when you want to show a read-only snapshot.
                      </div>
                    </div>
                  ) : (
                    <ul className="wf-stack-sm" style={{ padding: 0, margin: 0, listStyle: 'none' }}>
                      {shares.map(share => {
                        const status = shareStatus(share, now);
                        return (
                          <li
                            key={share.id}
                            className="wf-card"
                            style={{
                              borderLeftWidth: 4,
                              borderLeftColor: statusRailColor(status),
                              padding: '10px 12px',
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                              <div style={{ minWidth: 0 }}>
                                <div className="wf-row">
                                  <NativeChip label={statusLabel(status)} tone={statusTone(status)} />
                                  <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                                    Revision {share.source_revision}
                                  </span>
                                </div>
                                <div style={{ marginTop: 6, fontSize: '0.875rem' }}>
                                  Created {formatDateTime(share.created_at)}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                                  {status === 'revoked' && share.revoked_at !== null
                                    ? `Revoked ${formatDateTime(share.revoked_at)}`
                                    : `${status === 'expired' ? 'Expired' : 'Expires'} ${formatDateTime(share.expires_at)}`}
                                </div>
                              </div>
                              {status === 'active' && (
                                <button
                                  type="button"
                                  className="wf-btn wf-btn-error wf-btn-sm"
                                  onClick={() => {
                                    setRevokeError(null);
                                    setRevokeCandidate(share);
                                  }}
                                  disabled={mutation !== null}
                                >
                                  <BlockIcon />
                                  Revoke
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {nextCursor && (
                    <button
                      type="button"
                      className="wf-btn wf-btn-sm"
                      style={{ width: '100%', marginTop: 8 }}
                      onClick={() => { void loadMore(); }}
                      disabled={listLoading || mutation !== null}
                    >
                      {listLoading ? 'Loading…' : 'Load older links'}
                    </button>
                  )}
                </section>
              </>
            )}
          </div>
          <div role="status" aria-live="polite" className="wf-sr-only">
            {announcement}
          </div>
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={requestClose} disabled={mutation !== null}>Done</button>
        </NativeDialogActions>
      </NativeDialog>

      <NativeDialog
        open={revokeCandidate !== null}
        onClose={() => {
          if (mutation === null) {
            setRevokeCandidate(null);
            setRevokeError(null);
          }
        }}
        fullWidth
        maxWidth="xs"
        aria-labelledby="revoke-share-title"
      >
        <NativeDialogTitle id="revoke-share-title">Revoke this share link?</NativeDialogTitle>
        <NativeDialogContent>
          <div className="wf-stack">
            <p style={{ margin: 0 }}>
              The snapshot will stop opening immediately. The old token URL cannot be recovered or reactivated.
            </p>
            {revokeError && <BannerAlert severity="error" role="alert">{revokeError}</BannerAlert>}
          </div>
        </NativeDialogContent>
        <NativeDialogActions>
          <button
            type="button"
            className="wf-btn"
            onClick={() => {
              setRevokeCandidate(null);
              setRevokeError(null);
            }}
            disabled={mutation !== null}
          >
            Keep link
          </button>
          <button
            type="button"
            className="wf-btn wf-btn-error"
            onClick={() => { void revokeShare(); }}
            disabled={mutation !== null}
            aria-busy={mutation === 'revoke'}
          >
            {mutation === 'revoke' ? <Spinner size={16} aria-hidden /> : <BlockIcon />}
            Revoke link
          </button>
        </NativeDialogActions>
      </NativeDialog>
    </>
  );
};
