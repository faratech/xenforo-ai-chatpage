import React, { memo, useCallback, useLayoutEffect, useRef } from 'react';
import { Tooltip } from './Tooltip';
import type { InputAreaProps } from '../types';
import { ASSISTANT_NAME } from '../config/brand';

// Let layout size the field in a single pass when available. A lightweight
// scrollHeight effect remains the fallback for browsers without field-sizing.
const nativeSizing = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content') && CSS.supports('height', '1lh');

const Icon = ({ path, testId }: { path: string; testId: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" data-testid={testId}>
    <path d={path} />
  </svg>
);

const MIC_PATH = 'M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3m5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72z';
const MIC_NONE_PATH = 'M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3m-1.2-9.1c0-.66.54-1.2 1.2-1.2s1.2.54 1.2 1.2l-.01 6.2c0 .66-.53 1.2-1.19 1.2s-1.2-.54-1.2-1.2zm6.5 6.1c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72z';
const VOLUME_OFF_PATH = 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63m2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71M4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9zM12 4 9.91 6.09 12 8.18z';
const VOLUME_UP_PATH = 'M3 9v6h4l5 5V4L7 9zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77';
const SEND_PATH = 'M2.01 21 23 12 2.01 3 2 10l15 2-15 2z';
const STOP_PATH = 'M6 6h12v12H6z';

/**
 * InputArea Component — WindowsForum "Ask the AI" composer.
 *
 * Pure native HTML + scoped CSS so keystrokes never trigger Emotion/MUI style
 * computation or import InputBase/TextareaAutosize onto the startup path.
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
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isOverLimit = inputBytes > maxMessageBytes;
  const isNearLimit = inputBytes >= Math.floor(maxMessageBytes * 0.8);
  const canSend = !!input.trim() && !isLoading && !isOverLimit && !isOffline;

  useLayoutEffect(() => {
    if (nativeSizing) return;
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    if (element.scrollHeight > 0) {
      const lineHeight = Number.parseFloat(window.getComputedStyle(element).lineHeight) || 23;
      const maxHeight = Math.round(lineHeight * 6);
      element.style.height = `${Math.min(element.scrollHeight, maxHeight)}px`;
    }
  }, [input]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      // The composer stays editable while a response streams, so Enter must be
      // gated here rather than by disabling the field.
      if (canSend) onSend();
    }
  }, [canSend, onSend]);

  return (
    <div className="wf-input-area">
      <div className="wf-composer-inner">
        <div className="wf-composer-shell">
          <div className="wf-composer-row">
            {attachmentControls}
            {voiceEnabled && isSpeechRecognitionSupported && (
              <Tooltip title={isListening ? 'Stop recording' : 'Voice input'}>
                <button
                  type="button"
                  className={isListening ? 'wf-icon-btn is-recording' : 'wf-icon-btn'}
                  onClick={isListening ? onStopListening : onStartListening}
                  aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                >
                  {isListening
                    ? <Icon path={MIC_PATH} testId="MicIcon" />
                    : <Icon path={MIC_NONE_PATH} testId="MicNoneIcon" />}
                </button>
              </Tooltip>
            )}

            {/* Keep the real composer mounted while secondary controls load
                and while a turn streams. Only submission is gated. */}
            <div ref={textFieldRef} className="wf-composer-field">
              <textarea
                ref={textareaRef}
                className={nativeSizing ? 'wf-composer-textarea is-native-sizing' : 'wf-composer-textarea'}
                rows={1}
                value={input}
                onChange={event => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about Windows, drivers, updates, or an authorized managed task…"
                aria-label="Type your message"
                aria-describedby="wf-composer-help wf-composer-count"
                aria-invalid={isOverLimit || undefined}
              />
            </div>

            {voiceEnabled && (
              <Tooltip title={isMuted ? 'Enable read-aloud' : 'Mute read-aloud'}>
                <button
                  type="button"
                  className="wf-icon-btn"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Enable read-aloud' : 'Mute read-aloud'}
                  aria-pressed={!isMuted}
                >
                  {isMuted
                    ? <Icon path={VOLUME_OFF_PATH} testId="VolumeOffIcon" />
                    : <Icon path={VOLUME_UP_PATH} testId="VolumeUpIcon" />}
                </button>
              </Tooltip>
            )}

            {isLoading ? (
              <Tooltip title="Stop generation">
                <button
                  type="button"
                  className="wf-stop-btn"
                  onClick={onStop}
                  aria-label="Stop generation"
                >
                  <Icon path={STOP_PATH} testId="StopIcon" />
                </button>
              </Tooltip>
            ) : (
              <Tooltip title={isOffline ? 'Reconnect to send' : 'Send message'}>
                <span>
                  <button
                    type="button"
                    className="wf-send-btn"
                    onClick={onSend}
                    disabled={!canSend}
                    aria-label="Send message"
                  >
                    <Icon path={SEND_PATH} testId="SendIcon" />
                  </button>
                </span>
              </Tooltip>
            )}
          </div>
        </div>

        <div className="wf-composer-footer">
          <span id="wf-composer-help" className="wf-composer-caption wf-composer-help">
            {isOffline
              ? 'Offline · your draft is saved on this device'
              : isListening ? 'Listening… speak now' : 'Press Enter to send · Shift+Enter for new line'}
          </span>
          <span className="wf-composer-caption wf-composer-disclaimer">
            {ASSISTANT_NAME} can make mistakes
          </span>
          <span
            id="wf-composer-count"
            aria-live={isOverLimit ? 'polite' : 'off'}
            className={`wf-composer-caption wf-composer-count${isOverLimit ? ' is-over-limit' : isNearLimit ? ' is-near-limit' : ''}`}
          >
            {isOverLimit
              ? `Message is ${inputBytes - maxMessageBytes} bytes too long`
              : isNearLimit
                ? `${maxMessageBytes - inputBytes} bytes remaining`
                : `${inputBytes} / ${maxMessageBytes} bytes`}
          </span>
        </div>
      </div>
    </div>
  );
});

InputArea.displayName = 'InputArea';
