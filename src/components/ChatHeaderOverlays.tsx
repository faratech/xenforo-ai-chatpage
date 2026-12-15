import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BannerAlert, TroubleshootOutlinedIcon } from './StartupPrimitives';

const svgProps = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'currentColor',
  'aria-hidden': true as const,
  focusable: 'false' as const,
  style: { flexShrink: 0 },
};

const EditIcon = () => (
  <svg {...svgProps}><path d="M14.06 9.02l.92.92L5.92 19H5v-.92l9.06-9.06M17.66 3c-.25 0-.51.1-.7.29l-1.83 1.83 3.75 3.75 1.83-1.83c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.2-.2-.45-.29-.71-.29zm-3.6 3.19L3 17.25V21h3.75L17.81 9.94l-3.75-3.75z" /></svg>
);
const BranchIcon = () => (
  <svg {...svgProps}><path d="M22 11V3h-7v3H9V3H2v8h7V8h2v10h4v3h7v-8h-7v3h-2V8h2v3h7zM7 9H4V5h3v4zm10 6h3v4h-3v-4zm0-10h3v4h-3V5z" /></svg>
);
const LinkIcon = () => (
  <svg {...svgProps}><path d="M17 7h-4v2h4c1.65 0 3 1.35 3 3s-1.35 3-3 3h-4v2h4c2.76 0 5-2.24 5-5s-2.24-5-5-5zm-6 8H7c-1.65 0-3-1.35-3-3s1.35-3 3-3h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-2zm-3-4h8v2H8z" /></svg>
);
const SupportIcon = () => (
  <svg {...svgProps}><path d="M21 12.22C21 6.73 16.74 3 12 3c-4.69 0-9 3.65-9 9.28-.6.34-1 .98-1 1.72v2c0 1.1.9 2 2 2h1v-6.1c0-3.87 3.13-7 7-7s7 3.13 7 7V19h-8v2h8c1.1 0 2-.9 2-2v-1.22c.59-.31 1-.92 1-1.64v-2.3c0-.7-.41-1.31-1-1.62z" /><circle cx="9" cy="13" r="1" /><circle cx="15" cy="13" r="1" /><path d="M18 11.03C17.52 8.18 15.04 6 12.05 6c-3.03 0-6.29 2.51-6.03 6.45 2.47-1.01 4.33-3.21 4.86-5.89 1.31 2.63 4 4.44 7.12 4.47z" /></svg>
);
const DownloadIcon = () => (
  <svg {...svgProps}><path d="M19 9h-4V3H9v6H5l7 7 7-7zm-8 2V5h2v6h1.17L12 13.17 9.83 11H11zm-6 7h14v2H5z" /></svg>
);
const PrintIcon = () => (
  <svg {...svgProps}><path d="M19 8h-1V3H6v5H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zM8 5h8v3H8V5zm8 12v2H8v-4h8v2zm2-2v-2H6v2H4v-4c0-.55.45-1 1-1h14c.55 0 1 .45 1 1v4h-2z" /><circle cx="18" cy="11.5" r="1" /></svg>
);
const UsageIcon = () => (
  <svg {...svgProps}><path d="M13 2.05v3.03c3.39.49 6 3.39 6 6.92 0 .9-.18 1.75-.48 2.54l2.6 1.53c.56-1.24.88-2.62.88-4.07 0-5.18-3.95-9.45-9-9.95zM12 19c-3.87 0-7-3.13-7-7 0-3.53 2.61-6.43 6-6.92V2.05c-5.06.5-9 4.76-9 9.95 0 5.52 4.47 10 9.99 10 3.31 0 6.24-1.61 8.06-4.09l-2.6-1.53C16.17 17.98 14.21 19 12 19z" /></svg>
);
const SettingsIcon = () => (
  <svg {...svgProps}><path d="M19.43 12.98c.04-.32.07-.64.07-.98 0-.34-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.09-.16-.26-.25-.44-.25-.06 0-.12.01-.17.03l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.06-.02-.12-.03-.18-.03-.17 0-.34.09-.43.25l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98 0 .33.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.09.16.26.25.44.25.06 0 .12-.01.17-.03l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.06.02.12.03.18.03.17 0 .34-.09.43-.25l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zm-1.98-1.71c.04.31.05.52.05.73 0 .21-.02.43-.05.73l-.14 1.13.89.7 1.08.84-.7 1.21-1.27-.51-1.04-.42-.9.68c-.43.32-.84.56-1.25.73l-1.06.43-.16 1.13-.2 1.35h-1.4l-.19-1.35-.16-1.13-1.06-.43c-.43-.18-.83-.41-1.23-.71l-.91-.7-1.06.43-1.27.51-.7-1.21 1.08-.84.89-.7-.14-1.13c-.03-.31-.05-.54-.05-.74s.02-.43.05-.73l.14-1.13-.89-.7-1.08-.84.7-1.21 1.27.51 1.04.42.9-.68c.43-.32.84-.56 1.25-.73l1.06-.43.16-1.13.2-1.35h1.39l.19 1.35.16 1.13 1.06.43c.43.18.83.41 1.23.71l.91.7 1.06-.43 1.27-.51.7 1.21-1.07.85-.89.7.14 1.13zM12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 6c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z" /></svg>
);
const AccountIcon = () => (
  <svg {...svgProps}><path d="M10 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0-6c1.1 0 2 .9 2 2s-.9 2-2 2-2-.9-2-2 .9-2 2-2zm-6 12v-.99c.02-.22.63-1.51 4.24-1.87.37-.04.74-.06 1.12-.07-.12-.33-.19-.68-.21-1.05C5.21 14.12 2 15.65 2 17v3h8.34c-.16-.31-.28-.64-.35-1H4zm16.75-2.69l1.06-.82c.1-.08.13-.21.06-.32l-1-1.73c-.06-.11-.19-.15-.31-.11l-1.24.5c-.26-.2-.54-.37-.85-.49l-.19-1.32c-.02-.12-.12-.21-.25-.21h-2c-.12 0-.23.09-.25.21l-.19 1.32c-.3.13-.59.29-.85.49l-1.24-.5c-.11-.04-.24 0-.31.11l-1 1.73c-.06.11-.04.24.06.32l1.06.82c-.02.16-.03.33-.03.5 0 .17.01.34.03.5l-1.06.82c-.1.08-.13.21-.06.32l1 1.73c.06.11.19.15.31.11l1.24-.5c.26.2.54.37.85.49l.19 1.32c.02.12.12.21.25.21h2c.12 0 .23-.09.25-.21l.19-1.32c.3-.13.59-.29.85-.49l1.24.5c.11.04.24 0 .31-.11l1-1.73c.06-.11.04-.24-.06-.32l-1.06-.82c.02-.16.03-.33.03-.5s-.01-.34-.03-.5zM18 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" /></svg>
);
const ClearIcon = () => (
  <svg {...svgProps}><path d="M12 5V2L8 6l4 4V7c3.31 0 6 2.69 6 6 0 2.97-2.17 5.43-5 5.91v2.02c3.95-.49 7-3.85 7-7.93 0-4.42-3.58-8-8-8zm-6 8c0-1.65.67-3.15 1.76-4.24L6.34 7.34C4.9 8.79 4 10.79 4 13c0 4.08 3.05 7.44 7 7.93v-2.02c-2.83-.48-5-2.94-5-5.91z" /></svg>
);
const DeleteIcon = () => (
  <svg {...svgProps}><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4h-3.5z" /></svg>
);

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
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)');
    first?.focus();
  }, [anchorEl]);

  if (!anchorEl) return null;
  const container = document.getElementById('wf-chat-window') ?? document.body;

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ?? []);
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
      <div className="wf-menu-subheader">Conversation</div>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading} onClick={onRename}>
        <EditIcon />Rename
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !canBranch} onClick={onBranch}>
        <BranchIcon />Branch to new chat
      </button>
      {!isGuest && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={!hasCloudRevision} onClick={onShareLinks}>
          <LinkIcon />Share links
        </button>
      )}
      <div className="wf-menu-divider" role="separator" />
      <div className="wf-menu-subheader">Tools</div>
      {!isGuest && guidedSupportEnabled && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onTroubleshoot}>
          <TroubleshootOutlinedIcon size={18} />Troubleshoot Windows
        </button>
      )}
      {!isGuest && guidedSupportEnabled && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onSupportCases}>
          <SupportIcon />Support cases
        </button>
      )}
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onExport}>
        <DownloadIcon />Export conversation
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onPrint}>
        <PrintIcon />Print
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !isOnline} onClick={onUsage}>
        <UsageIcon />Usage
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item" onClick={onPreferences}>
        <SettingsIcon />Chat settings
      </button>
      {!isGuest && (
        <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || attachmentBusy} onClick={onAccountData}>
          <AccountIcon />Account data
        </button>
      )}
      <div className="wf-menu-divider" role="separator" />
      <div className="wf-menu-subheader">Manage</div>
      <button type="button" role="menuitem" className="wf-msg-menu-item" disabled={isLoading || !isOnline} onClick={onClear}>
        <ClearIcon />Clear messages
      </button>
      <button type="button" role="menuitem" className="wf-msg-menu-item wf-danger" disabled={isLoading} onClick={onDelete}>
        <DeleteIcon />Delete chat
      </button>
    </div>,
    container,
  );
};
