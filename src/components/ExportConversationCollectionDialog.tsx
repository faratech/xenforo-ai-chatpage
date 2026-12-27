import { useState } from 'react';
import { BannerAlert } from './StartupPrimitives';
import { ExportChoice } from './ExportChoice';
import { Icon } from './icons';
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
        Export selected chats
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
          <ExportChoice
            title="Download Markdown"
            description="A readable document with every selected transcript and its normalized sources."
            icon={<Icon name="file" />}
            disabled={!hasConversations}
            onClick={() => download('markdown')}
          />
          <ExportChoice
            title="Download JSON"
            description="A structured backup that preserves every selected conversation in one file."
            icon={<Icon name="code" />}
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
