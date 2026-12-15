import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeTextField,
} from './NativeDialog';
import type { MessageProps } from '../types';

export interface MessageOverlaysProps {
  msgId: string;
  feedbackPending: boolean;
  onFeedback?: MessageProps['onFeedback'];
  selectedImage: { src: string; alt: string } | null;
  onCloseImage: () => void;
  feedbackDialogOpen: boolean;
  onCloseFeedbackDialog: () => void;
  feedbackReason: string;
  onChangeFeedbackReason: (value: string) => void;
}

const OpenInNewIcon = () => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z" />
  </svg>
);

const DownloadIcon = () => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
  </svg>
);

export function MessageOverlays({
  msgId,
  feedbackPending,
  onFeedback,
  selectedImage,
  onCloseImage,
  feedbackDialogOpen,
  onCloseFeedbackDialog,
  feedbackReason,
  onChangeFeedbackReason,
}: MessageOverlaysProps) {
  return (
    <>
      <NativeDialog
        open={Boolean(selectedImage)}
        onClose={onCloseImage}
        aria-label="Answer image preview"
        maxWidth="lg"
      >
        <NativeDialogContent style={{ padding: 8, background: 'var(--wf-bg)' }}>
          {selectedImage && <img className="wf-image-preview" src={selectedImage.src} alt={selectedImage.alt} />}
        </NativeDialogContent>
        <NativeDialogActions>
          {selectedImage && (
            <a className="wf-btn wf-btn-sm" href={selectedImage.src} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
              <OpenInNewIcon />Open original
            </a>
          )}
          {selectedImage && (
            <a className="wf-btn wf-btn-sm" href={selectedImage.src} download style={{ textDecoration: 'none' }}>
              <DownloadIcon />Download
            </a>
          )}
          <button type="button" className="wf-btn wf-btn-sm" onClick={onCloseImage}>Close</button>
        </NativeDialogActions>
      </NativeDialog>

      <NativeDialog
        open={feedbackDialogOpen}
        onClose={onCloseFeedbackDialog}
        aria-labelledby={`wf-feedback-title-${msgId}`}
        fullWidth
        maxWidth="xs"
      >
        <NativeDialogTitle id={`wf-feedback-title-${msgId}`}>What could be better?</NativeDialogTitle>
        <NativeDialogContent>
          <p style={{ margin: '0 0 12px', color: 'var(--wf-muted)', fontSize: 13 }}>
            A short reason is optional. Do not include private information.
          </p>
          <NativeTextField
            autoFocus
            multiline
            minRows={3}
            label="Reason (optional)"
            value={feedbackReason}
            onChange={(event) => onChangeFeedbackReason(event.target.value.slice(0, 500))}
            maxLength={500}
            helperText={`${feedbackReason.length} / 500`}
          />
        </NativeDialogContent>
        <NativeDialogActions>
          <button type="button" className="wf-btn" onClick={onCloseFeedbackDialog}>Cancel</button>
          <button
            type="button"
            className="wf-btn wf-btn-contained"
            disabled={feedbackPending}
            onClick={() => {
              onCloseFeedbackDialog();
              void onFeedback?.(msgId, 'down', feedbackReason.trim() || undefined);
            }}
          >
            Send feedback
          </button>
        </NativeDialogActions>
      </NativeDialog>
    </>
  );
}
