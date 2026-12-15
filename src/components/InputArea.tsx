import React, { memo, useCallback } from 'react';
import Box from '@mui/material/Box';
import InputBase from '@mui/material/InputBase';
import Stack from '@mui/material/Stack';
import IconButton from '@mui/material/IconButton';
import { Tooltip } from './Tooltip';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import MicIcon from '@mui/icons-material/Mic';
import MicNoneIcon from '@mui/icons-material/MicNone';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import SendIcon from '@mui/icons-material/Send';
import StopIcon from '@mui/icons-material/Stop';
import type { InputAreaProps } from '../types';
import { ASSISTANT_NAME } from '../config/brand';
import { CHAT_CONTENT_MAX_WIDTH } from '../config/layout';

// Let layout size the field in a single pass when available. MUI's
// TextareaAutosize remains the fallback for browsers without field-sizing.
const nativeSizing = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content') && CSS.supports('height', '1lh');

/**
 * InputArea Component — WindowsForum "Ask the AI" composer.
 *
 * Memoized deliberately. ChatWindow re-renders once per animation frame for
 * the whole duration of a streaming response. In the fallback path MUI
 * measures the textarea before paint on every render, so callers must pass
 * stable handlers.
 */
export const InputArea = memo<InputAreaProps>(({
  input,
  setInput,
  isLoading,
  isListening,
  isSpeechRecognitionSupported,
  isMuted,
  voiceEnabled,
  isOffline = false,
  inputBytes,
  maxMessageBytes,
  onSend,
  onStop,
  onStartListening,
  onStopListening,
  onToggleMute,
  textFieldRef,
  attachmentControls,
}) => {
  const theme = useTheme();
  const isOverLimit = inputBytes > maxMessageBytes;
  const isNearLimit = inputBytes >= Math.floor(maxMessageBytes * 0.8);
  const canSend = !!input.trim() && !isLoading && !isOverLimit && !isOffline;

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      // The composer stays editable while a response streams, so Enter must be
      // gated here rather than by disabling the field.
      if (canSend) onSend();
    }
  }, [canSend, onSend]);

  return (
    <Box
      className="wf-input-area"
      sx={{
        borderTop: `1px solid ${theme.palette.divider}`,
        p: { xs: 1, sm: 2 },
        backgroundColor: 'background.paper',
        // The last row of a fixed-height column, so it is already pinned to the
        // bottom of the pane. It was sticky only while the document scrolled,
        // which also meant it detached once the reader passed the chat.
        flexShrink: 0,
      }}
    >
      <Box sx={{ maxWidth: CHAT_CONTENT_MAX_WIDTH, mx: 'auto' }}>
        <Box
          className="wf-composer-shell"
          sx={{
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: '14px',
            backgroundColor: 'background.paper',
            overflow: 'hidden',
            transition: 'border-color 0.12s, box-shadow 0.12s',
            '&:focus-within': {
              borderColor: 'primary.main',
              boxShadow: '0 0 0 3px rgba(15,108,189,0.15)',
            },
          }}
        >
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 0.5, p: 0.75, pl: 1 }}>
          {/* flex-basis on the textarea is 0 (grown to fit), never an intrinsic
              measurement: a basis derived from text metrics re-wraps this row
              once webfont/fallback metrics settle during hydration, jumping the
              whole composer by one button row (~42px) after first paint. With
              basis 0 and fixed-width buttons, whether the row fits is pure
              arithmetic and cannot change mid-load. */}
            {attachmentControls}
            {voiceEnabled && isSpeechRecognitionSupported && (
              <Tooltip title={isListening ? 'Stop recording' : 'Voice input'}>
                <IconButton
                  onClick={isListening ? onStopListening : onStartListening}
                  aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                  size="small"
                  sx={{
                    color: isListening ? '#fff' : 'text.secondary',
                    bgcolor: isListening ? 'error.main' : 'transparent',
                    '&:hover': { bgcolor: isListening ? 'error.main' : 'action.hover' },
                  }}
                >
                  {isListening ? <MicIcon fontSize="small" /> : <MicNoneIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
            )}

            {/* Keep the real composer mounted while secondary controls load
                and while a turn streams. Only submission is gated. */}
            <InputBase
              ref={textFieldRef}
              value={input}
              onChange={event => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about Windows, drivers, updates, or an authorized managed task…"
              multiline
              inputComponent={nativeSizing ? 'textarea' : 'input'}
              rows={nativeSizing ? 1 : undefined}
              maxRows={nativeSizing ? undefined : 6}
              fullWidth
              sx={{
                flex: '1 1 0%', minWidth: 64, px: 1, py: 0.75, fontSize: '1rem',
                '& textarea': {
                  resize: 'none', overflowY: 'auto',
                  ...(nativeSizing ? { fieldSizing: 'content', minHeight: '1lh', maxHeight: '6lh' } : {}),
                },
              }}
              slotProps={{
                input: {
                  'aria-label': 'Type your message',
                  'aria-describedby': 'wf-composer-help wf-composer-count',
                  'aria-invalid': isOverLimit || undefined,
                },
              }}
            />

            {voiceEnabled && (
            <Tooltip title={isMuted ? 'Enable read-aloud' : 'Mute read-aloud'}>
              <IconButton
                onClick={onToggleMute}
                aria-label={isMuted ? 'Enable read-aloud' : 'Mute read-aloud'}
                aria-pressed={!isMuted}
                size="small"
                sx={{ color: 'text.secondary', flexShrink: 0 }}
              >
                {isMuted ? <VolumeOffIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
            )}

            {isLoading ? (
            <Tooltip title="Stop generation">
              <IconButton
                onClick={onStop}
                aria-label="Stop generation"
                size="small"
                sx={{ bgcolor: 'action.hover', borderRadius: '10px', width: 38, height: 38, flexShrink: 0 }}
              >
                <StopIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            ) : (
            <Tooltip title={isOffline ? 'Reconnect to send' : 'Send message'}>
              <span>
                <IconButton
                  onClick={onSend}
                  disabled={!canSend}
                  aria-label="Send message"
                  sx={{
                    borderRadius: '10px',
                    width: 38,
                    height: 38,
                    flexShrink: 0,
                    color: '#fff',
                    bgcolor: canSend ? 'primary.main' : 'action.disabledBackground',
                    '&:hover': { bgcolor: 'primary.dark' },
                    '&.Mui-disabled': { color: 'text.disabled' },
                  }}
                >
                  <SendIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            )}
          </Box>
        </Box>

        <Stack
          direction="row"
          sx={{ justifyContent: 'space-between', alignItems: 'center', mt: 0.75, px: 0.5, gap: 1, flexWrap: 'nowrap' }}
        >
          <Typography id="wf-composer-help" variant="caption" noWrap sx={{ minWidth: 0, color: 'text.secondary', fontSize: 11 }}>
            {isOffline
              ? 'Offline · your draft is saved on this device'
              : isListening ? 'Listening… speak now' : 'Press Enter to send · Shift+Enter for new line'}
          </Typography>
          <Typography variant="caption" sx={{ display: { xs: 'none', sm: 'block' }, color: 'text.secondary', fontSize: 11, whiteSpace: 'nowrap' }}>
            {ASSISTANT_NAME} can make mistakes
          </Typography>
          <Typography
            id="wf-composer-count"
            variant="caption"
            // Announce only once the limit is exceeded. A live region here
            // queued an announcement of the byte count on every keystroke.
            aria-live={isOverLimit ? 'polite' : 'off'}
            sx={{ display: { xs: isNearLimit ? 'block' : 'none', sm: 'block' }, color: isOverLimit ? 'error.main' : 'text.secondary', fontSize: 11, whiteSpace: 'nowrap' }}
          >
            {isOverLimit
              ? `Message is ${inputBytes - maxMessageBytes} bytes too long`
              : isNearLimit
                ? `${maxMessageBytes - inputBytes} bytes remaining`
                : `${inputBytes} / ${maxMessageBytes} bytes`}
          </Typography>
        </Stack>
      </Box>
    </Box>
  );
});

InputArea.displayName = 'InputArea';
