import { useEffect, useState, type ReactNode } from 'react';
import { BannerAlert } from './StartupPrimitives';
import { Icon } from './icons';
import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
} from './NativeDialog';
import type { Conversation } from '../types';
import {
  createConversationExport,
  conversationToPlainText,
  downloadConversationExport,
  shareConversationPrivately,
  type ConversationShareMethod,
} from '../services/conversationExport';
import { writeClipboardText } from './managementDialogHelpers';

export type ConversationExportAction =
  | 'download-markdown'
  | 'download-json'
  | 'copy-text'
  | 'native-share';

export interface ConversationExportOutcome {
  action: ConversationExportAction;
  format: 'markdown' | 'json' | 'text';
  delivery: 'download' | 'clipboard' | ConversationShareMethod;
  messageCount: number;
}

export interface ExportConversationDialogProps {
  open: boolean;
  onClose: () => void;
  conversation: Conversation;
  onCompleted?: (outcome: ConversationExportOutcome) => void;
}

const actionError = (action: ConversationExportAction, error: unknown): string => {
  if (action === 'copy-text') {
    return 'The conversation could not be copied. Check clipboard permission and try again.';
  }
  const detail = error instanceof Error && error.message.trim()
    ? ` ${error.message.trim()}`
    : '';
  return `The conversation could not be exported.${detail}`;
};


interface ExportChoiceProps {
  title: string;
  description: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}

const ExportChoice = ({ title, description, icon, disabled, onClick }: ExportChoiceProps) => (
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

export const ExportConversationDialog = ({
  open,
  onClose,
  conversation,
  onCompleted,
}: ExportConversationDialogProps) => {
  const [operation, setOperation] = useState<ConversationExportAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nativeShareAvailable = typeof navigator.share === 'function';

  const notifyCompleted = (outcome: ConversationExportOutcome) => {
    try {
      onCompleted?.(outcome);
    } catch {
      // Optional host telemetry must never reverse a completed user action.
    }
  };

  useEffect(() => {
    if (open) return undefined;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setOperation(null);
      setNotice(null);
      setError(null);
    });
    return () => { cancelled = true; };
  }, [open]);

  const runAction = async (action: ConversationExportAction) => {
    if (operation) return;
    setOperation(action);
    setNotice(null);
    setError(null);

    try {
      if (action === 'download-markdown' || action === 'download-json') {
        const format = action === 'download-markdown' ? 'markdown' : 'json';
        downloadConversationExport(createConversationExport(conversation, format));
        setNotice(`${format === 'markdown' ? 'Markdown' : 'JSON'} download started.`);
        notifyCompleted({
          action,
          format,
          delivery: 'download',
          messageCount: conversation.messages.length,
        });
        return;
      }

      if (action === 'copy-text') {
        await writeClipboardText(conversationToPlainText(conversation));
        setNotice('Conversation copied as plain text.');
        notifyCompleted({
          action,
          format: 'text',
          delivery: 'clipboard',
          messageCount: conversation.messages.length,
        });
        return;
      }

      const delivery = await shareConversationPrivately(conversation, { format: 'markdown' });
      if (delivery === 'cancelled') {
        setNotice('Sharing cancelled.');
      } else if (delivery === 'download') {
        setNotice('Sharing was unavailable, so a Markdown file was downloaded.');
      } else {
        setNotice('Your device share sheet opened.');
      }
      notifyCompleted({
        action,
        format: 'markdown',
        delivery,
        messageCount: conversation.messages.length,
      });
    } catch (exportError) {
      setError(actionError(action, exportError));
    } finally {
      setOperation(null);
    }
  };

  const closeDialog = () => {
    if (!operation) onClose();
  };

  return (
    <NativeDialog
      open={open}
      onClose={closeDialog}
      fullWidth
      maxWidth="xs"
      aria-labelledby="wf-export-conversation-title"
      aria-describedby="wf-export-conversation-description"
    >
      <NativeDialogTitle id="wf-export-conversation-title">
        Export conversation
      </NativeDialogTitle>
      <NativeDialogContent dividers>
        <div className="wf-stack">
          <p id="wf-export-conversation-description" style={{ margin: 0, fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
            Choose how to take a private copy of “{conversation.title}”. Nothing is uploaded unless you choose where to share it.
          </p>

          {error && <BannerAlert severity="error" role="alert">{error}</BannerAlert>}
          {notice && <BannerAlert severity="success" role="status">{notice}</BannerAlert>}

          <div className="wf-stack-sm" aria-busy={operation !== null}>
            <ExportChoice
              title="Download Markdown"
              description="A readable file for notes, documentation, or another editor."
              icon={<Icon name="file" />}
              disabled={operation !== null}
              onClick={() => { void runAction('download-markdown'); }}
            />
            <ExportChoice
              title="Download JSON"
              description="A structured backup that preserves conversation details."
              icon={<Icon name="code" />}
              disabled={operation !== null}
              onClick={() => { void runAction('download-json'); }}
            />
            <ExportChoice
              title="Copy plain text"
              description="Put the transcript on your clipboard for quick pasting."
              icon={<Icon name="copy" />}
              disabled={operation !== null}
              onClick={() => { void runAction('copy-text'); }}
            />
            {nativeShareAvailable && (
              <ExportChoice
                title="Share privately"
                description="Open your device’s share sheet with a local Markdown copy."
                icon={<Icon name="share" />}
                disabled={operation !== null}
                onClick={() => { void runAction('native-share'); }}
              />
            )}
          </div>
        </div>
      </NativeDialogContent>
      <NativeDialogActions>
        <button type="button" className="wf-btn" onClick={closeDialog} disabled={operation !== null}>Done</button>
      </NativeDialogActions>
    </NativeDialog>
  );
};
