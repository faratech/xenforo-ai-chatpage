import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import DownloadIcon from '@mui/icons-material/Download';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { MuiThemeBridge } from './MuiThemeBridge';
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
    <MuiThemeBridge>
      <Dialog
        open={Boolean(selectedImage)}
        onClose={onCloseImage}
        aria-label="Answer image preview"
        maxWidth="lg"
        container={() => document.getElementById('wf-chat-window')}
      >
        <DialogContent sx={{ p: 1, bgcolor: 'background.default' }}>
          {selectedImage && <img className="wf-image-preview" src={selectedImage.src} alt={selectedImage.alt} />}
        </DialogContent>
        <DialogActions>
          {selectedImage && (
            <Button component="a" href={selectedImage.src} target="_blank" rel="noopener noreferrer" startIcon={<OpenInNewIcon />}>
              Open original
            </Button>
          )}
          {selectedImage && (
            <Button component="a" href={selectedImage.src} download startIcon={<DownloadIcon />}>
              Download
            </Button>
          )}
          <Button onClick={onCloseImage}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={feedbackDialogOpen}
        onClose={onCloseFeedbackDialog}
        aria-labelledby={`wf-feedback-title-${msgId}`}
        fullWidth
        maxWidth="xs"
        container={() => document.getElementById('wf-chat-window')}
      >
        <DialogTitle id={`wf-feedback-title-${msgId}`}>What could be better?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: 'text.secondary', fontSize: 13, mb: 1.5 }}>
            A short reason is optional. Do not include private information.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Reason (optional)"
            value={feedbackReason}
            onChange={(event) => onChangeFeedbackReason(event.target.value.slice(0, 500))}
            slotProps={{ htmlInput: { maxLength: 500 } }}
            helperText={`${feedbackReason.length} / 500`}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseFeedbackDialog}>Cancel</Button>
          <Button
            variant="contained"
            disabled={feedbackPending}
            onClick={() => {
              onCloseFeedbackDialog();
              void onFeedback?.(msgId, 'down', feedbackReason.trim() || undefined);
            }}
          >
            Send feedback
          </Button>
        </DialogActions>
      </Dialog>
    </MuiThemeBridge>
  );
}
