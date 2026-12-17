import React, { memo, useCallback, useLayoutEffect, useRef } from 'react';
import { Tooltip } from './Tooltip';
import type { InputAreaProps } from '../types';
import { Icon } from './icons';

// Let layout size the field in a single pass when available. A lightweight
// scrollHeight effect remains the fallback for browsers without field-sizing.
const nativeSizing = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content') && CSS.supports('height', '1lh');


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
  busyAction,
  isListening,
  isSpeechRecognitionSupported,
  isMuted,
  voiceEnabled,
  isOffline = false,
  placeholder = 'Reply',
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
                placeholder={placeholder}
                aria-label="Type your message"
                aria-describedby="wf-composer-help wf-composer-count"
                aria-invalid={isOverLimit || undefined}
              />
            </div>

            {attachmentControls}

            <div className="wf-composer-actions">
              {voiceEnabled && (
                <Tooltip title={isMuted ? 'Read answers aloud' : 'Stop reading answers aloud'}>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    onClick={onToggleMute}
                    aria-label={isMuted ? 'Enable read-aloud' : 'Mute read-aloud'}
                    aria-pressed={!isMuted}
                  >
                    <Icon name={isMuted ? 'volumeOff' : 'volume'} />
                  </button>
                </Tooltip>
              )}
              {voiceEnabled && isSpeechRecognitionSupported && (
                <Tooltip title={isListening ? 'Stop recording' : 'Voice input'}>
                  <button
                    type="button"
                    className={isListening ? 'wf-icon-btn is-recording' : 'wf-icon-btn'}
                    onClick={isListening ? onStopListening : onStartListening}
                    aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                  >
                    <Icon name="mic" />
                  </button>
                </Tooltip>
              )}

              {busyAction ? (
                <span role="status" className="wf-composer-caption">{busyAction}</span>
              ) : isLoading ? (
                <Tooltip title="Stop generation">
                  <button
                    type="button"
                    className="wf-stop-btn"
                    onClick={onStop}
                    aria-label="Stop generation"
                  >
                    <Icon name="stop" />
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
                      <Icon name="arrowUp" />
                    </button>
                  </span>
                </Tooltip>
              )}
            </div>
          </div>
        </div>

        <div className="wf-composer-footer">
          <span id="wf-composer-help" className={isOffline || isListening ? 'wf-composer-caption' : 'wf-sr-only'}>
            {isOffline
              ? 'Offline · your draft is saved on this device'
              : isListening ? 'Listening… speak now' : 'Press Enter to send · Shift+Enter for new line'}
          </span>
          {!isOffline && !isListening && !isNearLimit && (
            <span className="wf-composer-caption">
              AI can make mistakes. <span className="wf-caption-long">Check commands before you run them.</span><span className="wf-caption-short">Check commands first.</span>
            </span>
          )}
          <span
            id="wf-composer-count"
            aria-live={isOverLimit ? 'polite' : 'off'}
            className={isNearLimit ? `wf-composer-caption${isOverLimit ? ' is-over-limit' : ''}` : 'wf-sr-only'}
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
