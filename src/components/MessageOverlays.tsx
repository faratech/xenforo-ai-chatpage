import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeTextField,
} from './NativeDialog';
import { Icon } from './icons';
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
              <Icon name="external" size={16} />Open original
            </a>
          )}
          {selectedImage && (
            <a className="wf-btn wf-btn-sm" href={selectedImage.src} download style={{ textDecoration: 'none' }}>
              <Icon name="download" size={16} />Download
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
