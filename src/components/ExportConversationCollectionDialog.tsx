import { useState, type ReactNode } from 'react';
import { BannerAlert } from './StartupPrimitives';
import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
} from './NativeDialog';
import type { Conversation } from '../types';
import {
  createConversationCollectionExport,
  downloadConversationExport,
  type ConversationExportFormat,
} from '../services/conversationExport';

export interface ExportConversationCollectionDialogProps {
  open: boolean;
  conversations: readonly Conversation[];
  onClose: () => void;
  onCompleted?: (outcome: ConversationCollectionExportOutcome) => void;
}

export interface ConversationCollectionExportOutcome {
  format: ConversationExportFormat;
  conversationCount: number;
}

const iconProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0, marginTop: 2 } };
const DownloadIcon = () => <svg {...iconProps} style={{ flexShrink: 0, color: 'var(--wf-primary)' }}><path d="M18 15v3H6v-3H4v3c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-3h-2zm-1-4-1.41-1.41L13 12.17V4h-2v8.17L8.41 9.59 7 11l5 5 5-5z" /></svg>;
const ArticleIcon = () => <svg {...iconProps}><path d="M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z" /></svg>;
const JsonIcon = () => <svg {...iconProps}><path d="M4 7.25C4 6.56 4.56 6 5.25 6H7V4H5.25C3.46 4 2 5.46 2 7.25v2.5c0 .69-.56 1.25-1.25 1.25H0v2h.75c.69 0 1.25.56 1.25 1.25v2.5C2 18.54 3.46 20 5.25 20H7v-2H5.25C4.56 18 4 17.44 4 16.75v-2.5c0-1.01-.46-1.91-1.19-2.5.73-.59 1.19-1.49 1.19-2.5v-2.5zm19.25 3.75c-.69 0-1.25-.56-1.25-1.25v-2.5C22 5.46 20.54 4 18.75 4H17v2h1.75c.69 0 1.25.56 1.25 1.25v2.5c0 1.01.46 1.91 1.19 2.5-.73.59-1.19 1.49-1.19 2.5v2.5c0 .69-.56 1.25-1.25 1.25H17v2h1.75c1.79 0 3.25-1.46 3.25-3.25v-2.5c0-.69.56-1.25 1.25-1.25H24v-2h-.75z" /></svg>;

interface CollectionExportChoiceProps {
  title: string;
  description: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}

const CollectionExportChoice = ({
  title,
  description,
  icon,
  disabled,
  onClick,
}: CollectionExportChoiceProps) => (
  <button
    type="button"
    className="wf-btn wf-btn-outlined"
    disabled={disabled}
    onClick={onClick}
    style={{
      width: '100%',
      justifyContent: 'flex-start',
      alignItems: 'flex-start',
      gap: 10,
      padding: '10px 12px',
      textAlign: 'left',
    }}
  >
    {icon}
    <span style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>{title}</span>
      <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.4, fontWeight: 400, color: 'var(--wf-muted)' }}>
        {description}
      </span>
    </span>
  </button>
);

type OpenCollectionDialogProps = Omit<ExportConversationCollectionDialogProps, 'open'>;

const OpenCollectionDialog = ({
  conversations,
  onClose,
  onCompleted,
}: OpenCollectionDialogProps) => {
  const [error, setError] = useState<string | null>(null);
  const hasConversations = conversations.length > 0;

  const download = (format: ConversationExportFormat) => {
    if (!hasConversations) return;
    setError(null);
    try {
      downloadConversationExport(createConversationCollectionExport(conversations, format));
      try {
        onCompleted?.({ format, conversationCount: conversations.length });
      } catch {
        // Optional host telemetry must never reverse a completed download.
      }
      onClose();
    } catch {
      setError('The selected chats could not be exported. Try again.');
    }
  };

  return (
    <NativeDialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      aria-labelledby="wf-export-selected-title"
      aria-describedby="wf-export-selected-description"
    >
      <NativeDialogTitle id="wf-export-selected-title">
        <span className="wf-row">
          <DownloadIcon />
          <span>Export selected chats</span>
        </span>
      </NativeDialogTitle>
      <NativeDialogContent dividers>
        <div className="wf-stack">
          <p id="wf-export-selected-description" style={{ margin: 0, fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
            Download {conversations.length} selected chat{conversations.length === 1 ? '' : 's'} in one private file. Nothing is uploaded.
          </p>
          {!hasConversations && (
            <BannerAlert severity="info" role="status">Select at least one chat to export.</BannerAlert>
          )}
          {error && <BannerAlert severity="error" role="alert">{error}</BannerAlert>}
          <CollectionExportChoice
            title="Download Markdown"
            description="A readable document with every selected transcript and its normalized sources."
            icon={<ArticleIcon />}
            disabled={!hasConversations}
            onClick={() => download('markdown')}
          />
          <CollectionExportChoice
            title="Download JSON"
            description="A structured backup that preserves every selected conversation in one file."
            icon={<JsonIcon />}
            disabled={!hasConversations}
            onClick={() => download('json')}
          />
        </div>
      </NativeDialogContent>
      <NativeDialogActions>
        <button type="button" className="wf-btn" onClick={onClose}>Cancel</button>
      </NativeDialogActions>
    </NativeDialog>
  );
};

export const ExportConversationCollectionDialog = ({
  open,
  ...props
}: ExportConversationCollectionDialogProps) => (
  open ? <OpenCollectionDialog {...props} /> : null
);
