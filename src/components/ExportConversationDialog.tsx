import { useEffect, useState, type ReactNode } from 'react';
import { BannerAlert } from './StartupPrimitives';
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

const iconProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0, marginTop: 2 } };
const DownloadIcon = () => <svg {...iconProps} style={{ flexShrink: 0, color: 'var(--wf-primary)' }}><path d="M18 15v3H6v-3H4v3c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-3h-2zm-1-4-1.41-1.41L13 12.17V4h-2v8.17L8.41 9.59 7 11l5 5 5-5z" /></svg>;
const ArticleIcon = () => <svg {...iconProps}><path d="M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z" /></svg>;
const JsonIcon = () => <svg {...iconProps}><path d="M4 7.25C4 6.56 4.56 6 5.25 6H7V4H5.25C3.46 4 2 5.46 2 7.25v2.5c0 .69-.56 1.25-1.25 1.25H0v2h.75c.69 0 1.25.56 1.25 1.25v2.5C2 18.54 3.46 20 5.25 20H7v-2H5.25C4.56 18 4 17.44 4 16.75v-2.5c0-1.01-.46-1.91-1.19-2.5.73-.59 1.19-1.49 1.19-2.5v-2.5zm19.25 3.75c-.69 0-1.25-.56-1.25-1.25v-2.5C22 5.46 20.54 4 18.75 4H17v2h1.75c.69 0 1.25.56 1.25 1.25v2.5c0 1.01.46 1.91 1.19 2.5-.73.59-1.19 1.49-1.19 2.5v2.5c0 .69-.56 1.25-1.25 1.25H17v2h1.75c1.79 0 3.25-1.46 3.25-3.25v-2.5c0-.69.56-1.25 1.25-1.25H24v-2h-.75z" /></svg>;
const CopyIcon = () => <svg {...iconProps}><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" /></svg>;
const ShareIcon = () => <svg {...iconProps}><path d="M16 5l-1.42 1.42-1.59-1.59V16h-1.98V4.83L9.42 6.42 8 5l4-4 4 4zm4 5v11c0 1.1-.9 2-2 2H6c-1.11 0-2-.9-2-2V10c0-1.11.89-2 2-2h3v2H6v11h12V10h-3V8h3c1.1 0 2 .89 2 2z" /></svg>;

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
        <span className="wf-row">
          <DownloadIcon />
          <span>Export conversation</span>
        </span>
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
              icon={<ArticleIcon />}
              disabled={operation !== null}
              onClick={() => { void runAction('download-markdown'); }}
            />
            <ExportChoice
              title="Download JSON"
              description="A structured backup that preserves conversation details."
              icon={<JsonIcon />}
              disabled={operation !== null}
              onClick={() => { void runAction('download-json'); }}
            />
            <ExportChoice
              title="Copy plain text"
              description="Put the transcript on your clipboard for quick pasting."
              icon={<CopyIcon />}
              disabled={operation !== null}
              onClick={() => { void runAction('copy-text'); }}
            />
            {nativeShareAvailable && (
              <ExportChoice
                title="Share privately"
                description="Open your device’s share sheet with a local Markdown copy."
                icon={<ShareIcon />}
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
