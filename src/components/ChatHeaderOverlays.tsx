import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BannerAlert } from './StartupPrimitives';
import { Icon } from './icons';

function useAnchoredOverlay(
  anchorEl: HTMLElement | null,
  onClose: () => void,
  overlayRef: React.RefObject<HTMLElement | null>,
  widthEstimate: number,
  alignRight: boolean,
) {
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 56, left: 12 });

  useLayoutEffect(() => {
    if (!anchorEl) return;
    const update = () => {
      const rect = anchorEl.getBoundingClientRect();
      const panelWidth = overlayRef.current?.offsetWidth || widthEstimate;
      const panelHeight = overlayRef.current?.offsetHeight || 220;
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 700;
      const rawLeft = alignRight ? rect.right - panelWidth : rect.left;
      const left = Math.max(12, Math.min(rawLeft, vw - panelWidth - 12));
      const belowTop = rect.bottom + 4;
      const top = belowTop + panelHeight <= vh - 12
        ? belowTop
        : Math.max(12, Math.min(rect.top - panelHeight - 4, vh - panelHeight - 12));
      setPos({ top, left });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [alignRight, anchorEl, overlayRef, widthEstimate]);

  useEffect(() => {
    if (!anchorEl) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && (overlayRef.current?.contains(target) || anchorEl.contains(target))) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
      anchorEl.focus?.();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [anchorEl, onClose, overlayRef]);

  return pos;
}

export interface SyncStatusPopoverProps {
  anchorEl: HTMLElement | null;
  onClose: () => void;
  cloudStatusTooltip: string;
  isGuest: boolean;
  cloudLastSuccessfulAt: number | null;
  formatSyncTime: (timestamp: number) => string;
  pendingCloudChanges: number;
  storageUnavailable: boolean;
  cloudErrorAction: 'reload' | 'retry' | null;
  isOnline: boolean;
  visibleCloudStatus: string;
  cloudSyncPaused: boolean;
  onRetryCloudHistory: () => void;
}

export const SyncStatusPopover: React.FC<SyncStatusPopoverProps> = ({
  anchorEl,
  onClose,
  cloudStatusTooltip,
  isGuest,
  cloudLastSuccessfulAt,
  formatSyncTime,
  pendingCloudChanges,
  storageUnavailable,
  cloudErrorAction,
  isOnline,
  visibleCloudStatus,
  cloudSyncPaused,
  onRetryCloudHistory,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const pos = useAnchoredOverlay(anchorEl, onClose, popoverRef, 300, true);

  useEffect(() => {
    if (anchorEl) popoverRef.current?.focus();
  }, [anchorEl]);

  if (!anchorEl) return null;
  const container = document.getElementById('wf-chat-window') ?? document.body;

  return createPortal(
    <div
      ref={popoverRef}
      id="wf-sync-status-popover"
      className="wf-floating-popover"
      role="dialog"
      aria-labelledby="wf-sync-status-title"
      tabIndex={-1}
      style={{ top: pos.top, left: pos.left }}
    >
      <h2 id="wf-sync-status-title" style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700 }}>Chat history</h2>
      <p style={{ margin: '4px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
        {cloudStatusTooltip}
      </p>
      <div style={{ marginTop: 12, display: 'grid', gap: 4 }}>
        <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
          {isGuest
            ? 'Guest chats are stored only in this browser.'
            : cloudLastSuccessfulAt
              ? `Last successful sync: ${formatSyncTime(cloudLastSuccessfulAt)}`
              : 'No successful account sync in this session yet.'}
        </span>
        {!isGuest && (
          <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
            {pendingCloudChanges === 0 ? 'No unsaved chat edits on this device.' : `${pendingCloudChanges} chat edit${pendingCloudChanges === 1 ? '' : 's'} waiting to sync.`}
          </span>
        )}
        {storageUnavailable && (
          <BannerAlert severity="warning">
            Browser storage is unavailable. Keep this tab open until your work is saved elsewhere.
          </BannerAlert>
        )}
      </div>
      {!isGuest && cloudErrorAction === 'reload' ? (
        <button
          type="button"
          className="wf-btn wf-btn-outlined wf-btn-sm"
          style={{ marginTop: 12 }}
          onClick={() => window.location.reload()}
        >
          Reload chat
        </button>
      ) : !isGuest && (
        <button
          type="button"
          className="wf-btn wf-btn-outlined wf-btn-sm"
          style={{ marginTop: 12 }}
          disabled={!isOnline || visibleCloudStatus === 'loading' || visibleCloudStatus === 'saving' || cloudSyncPaused}
          onClick={onRetryCloudHistory}
        >
          Retry sync now
        </button>
      )}
    </div>,
    container,
  );
};

export interface ChatActionsMenuProps {
  anchorEl: HTMLElement | null;
  onClose: () => void;
  isGuest: boolean;
  isLoading: boolean;
  isOnline: boolean;
  attachmentBusy: boolean;
  canBranch: boolean;
  hasCloudRevision: boolean;
  guidedSupportEnabled: boolean;
  isMuted: boolean;
  voiceEnabled: boolean;
  onToggleMute: () => void;
  onSupportPost: () => void;
  onRename: () => void;
  onBranch: () => void;
  onShareLinks: () => void;
  onTroubleshoot: () => void;
  onSupportCases: () => void;
  onExport: () => void;
  onPrint: () => void;
  onUsage: () => void;
  onPreferences: () => void;
  onAccountData: () => void;
  onClear: () => void;
  onDelete: () => void;
}

export const ChatActionsMenu: React.FC<ChatActionsMenuProps> = ({
  anchorEl,
  onClose,
  isGuest,
  isLoading,
  isOnline,
  attachmentBusy,
  canBranch,
  hasCloudRevision,
  guidedSupportEnabled,
  isMuted,
  voiceEnabled,
  onToggleMute,
  onSupportPost,
  onRename,
  onBranch,
  onShareLinks,
  onTroubleshoot,
  onSupportCases,
  onExport,
  onPrint,
  onUsage,
  onPreferences,
  onAccountData,
  onClear,
  onDelete,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pos = useAnchoredOverlay(anchorEl, onClose, menuRef, 224, true);

  useEffect(() => {
    if (!anchorEl) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)');
    first?.focus();
  }, [anchorEl]);

  if (!anchorEl) return null;
  const container = document.getElementById('wf-chat-window') ?? document.body;

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)') ?? []);
    if (!items.length) return;
    event.preventDefault();
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Home') items[0].focus();
    else if (event.key === 'End') items[items.length - 1].focus();
    else if (event.key === 'ArrowDown') items[(activeIndex + 1 + items.length) % items.length].focus();
    else items[(activeIndex - 1 + items.length) % items.length].focus();
  };

  return createPortal(
    <div
      ref={menuRef}
      id="wf-chat-actions-menu"
      className="wf-floating-menu"
      role="menu"
      aria-label="Chat actions"
      tabIndex={-1}
      style={{ top: pos.top, left: pos.left, minWidth: 216 }}
      onKeyDown={handleMenuKeyDown}
    >
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading} onClick={onRename}>
        <Icon name="edit" />Rename
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !canBranch} onClick={onBranch}>
        <Icon name="branch" />Branch to new chat
      </button>
      {!isGuest && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={!hasCloudRevision} onClick={onShareLinks}>
          <Icon name="link" />Share links
        </button>
      )}
      <div className="wf-menu-divider" role="separator" />
      {!isGuest && guidedSupportEnabled && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onTroubleshoot}>
          <Icon name="troubleshoot" />Troubleshoot Windows
        </button>
      )}
      {!isGuest && guidedSupportEnabled && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onSupportCases}>
          <Icon name="lifebuoy" />Support cases
        </button>
      )}
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onExport}>
        <Icon name="download" />Export conversation
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onPrint}>
        <Icon name="print" />Print
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading} onClick={onSupportPost}>
        <Icon name="chat" />Write a support post
      </button>
      <div className="wf-menu-divider" role="separator" />
      {voiceEnabled && (
        <button type="button" role="menuitemcheckbox" aria-checked={!isMuted} className="wf-msg-menu-item" onClick={onToggleMute}>
          <Icon name="volume" />Read answers aloud
          {!isMuted && <Icon name="check" size={16} style={{ marginLeft: 'auto' }} />}
        </button>
      )}
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !isOnline} onClick={onUsage}>
        <Icon name="usage" />Usage
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onPreferences}>
        <Icon name="sliders" />Chat settings
      </button>
      {!isGuest && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || attachmentBusy} onClick={onAccountData}>
          <Icon name="user" />Account data
        </button>
      )}
      <div className="wf-menu-divider" role="separator" />
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !isOnline} onClick={onClear}>
        <Icon name="erase" />Clear messages
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item is-danger" disabled={isLoading} onClick={onDelete}>
        <Icon name="trash" />Delete chat
      </button>
    </div>,
    container,
  );
};
