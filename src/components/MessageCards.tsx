import type { ReactNode } from 'react';
import type { MessageProps } from '../types';
import { ASSISTANT_NAME, BOT_AVATAR } from '../config/brand';

const MESSAGE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

interface AssistantCardProps {
  timestamp: number;
  editor?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}

/** Keep the first greeting and the fully formatted transcript at the same size. */
export function AssistantCard({ timestamp, editor, actions, children }: AssistantCardProps) {
  const time = timestamp ? MESSAGE_TIME_FORMATTER.format(timestamp) : '';
  return (
    <div className="wf-assistant-row">
      <img
        className="wf-assistant-avatar"
        src={BOT_AVATAR}
        alt={ASSISTANT_NAME}
        width={36}
        height={36}
      />
      <div className="wf-assistant-body">
        <div className="wf-assistant-meta">
          <span className="wf-assistant-name">{ASSISTANT_NAME}</span>
          <span className="wf-ai-badge">AI</span>
          {time && (
            <time className="wf-msg-time" dateTime={new Date(timestamp).toISOString()}>
              {time}
            </time>
          )}
        </div>

        {editor ? (
          editor
        ) : (
          <div className="wf-assistant-bubble">
            {children}
          </div>
        )}
        {actions}
      </div>
    </div>
  );
}

export function TypingIndicator() {
  return (
    <span className="wf-typing" aria-label="Assistant is typing">
      <span />
      <span />
      <span />
    </span>
  );
}

const formatAttachmentSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

type UserCardProps = Pick<MessageProps, 'msg' | 'userName' | 'userAvatar'> & Omit<AssistantCardProps, 'timestamp'>;

export function UserCard({ msg, userName, userAvatar, editor, actions, children }: UserCardProps) {
  const time = msg.timestamp ? MESSAGE_TIME_FORMATTER.format(msg.timestamp) : '';
  return (
    <div className="wf-user-row">
      <div className={editor ? 'wf-user-col is-editing' : 'wf-user-col'}>
        {editor ? (
          <div className="wf-user-editor-wrap">{editor}</div>
        ) : (
          <div className="wf-user-bubble">
            {children}
            {!!msg.attachments?.length && (
              <ul className="wf-user-attachments" aria-label="Files attached to this message">
                {msg.attachments.map(attachment => (
                  <li className="wf-user-attachment-item" key={attachment.id}>
                    <span className="wf-user-attachment-name">{attachment.name}</span>
                    <span
                      className="wf-user-attachment-size"
                      aria-label={`${attachment.size} bytes`}
                    >
                      {formatAttachmentSize(attachment.size)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {msg.status === 'failed' && (
              <span className="wf-user-failed">Not sent — edit or retry</span>
            )}
          </div>
        )}
        <div className="wf-user-meta">
          {time && (
            <time className="wf-msg-time" dateTime={new Date(msg.timestamp).toISOString()}>
              {time}
            </time>
          )}
          {actions}
        </div>
      </div>
      <img
        className="wf-user-avatar"
        src={userAvatar || undefined}
        alt={userName}
        width={32}
        height={32}
      />
    </div>
  );
}
