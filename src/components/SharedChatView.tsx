import React, { useEffect, useState } from 'react';
import { BannerAlert, Spinner } from './StartupPrimitives';
import type { Conversation } from '../types';
import type { MessageView } from '../services/chatPanels';
import { APIError, ChatAPI } from '../services/api';
import { ASSISTANT_NAME, BOT_AVATAR } from '../config/brand';
import { PendingMessage } from './PendingMessage';

const noopEdit = () => false;
const noopRetry = () => {};
const noopRegenerate = () => {};

interface SharedChatViewProps {
  token: string;
  messageView?: MessageView;
  retainShareTokenInHistory: (token: string) => void;
}

export const SharedChatView: React.FC<SharedChatViewProps> = ({
  token,
  messageView,
  retainShareTokenInHistory,
}) => {
  const MessageComponent = messageView ?? PendingMessage;
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const created = !robots;
    const previousContent = robots?.getAttribute('content') ?? null;
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex,nofollow,noarchive';

    return () => {
      if (created) {
        robots.remove();
      } else if (previousContent === null) {
        robots.removeAttribute('content');
      } else {
        robots.content = previousContent;
      }
    };
  }, []);

  useEffect(() => {
    retainShareTokenInHistory(token);
    const controller = new AbortController();
    void ChatAPI.getConversationShare(token, { signal: controller.signal })
      .then(({ share }) => {
        setConversation({
          id: share.id,
          title: share.title || 'Shared AI chat',
          messages: share.messages.map((message, messageIndex) => ({
            id: `shared_message_${messageIndex}`,
            role: message.role === 'user' ? 'user' : 'ai',
            rawContent: message.content,
            timestamp: message.createdAt,
            status: 'complete',
            ...(message.annotations?.length ? {
              annotations: message.annotations.map(annotation => ({ ...annotation })),
            } : {}),
            ...(message.attachments?.length ? {
              attachments: message.attachments.map((attachment, attachmentIndex) => ({
                id: `shared_attachment_${messageIndex}_${attachmentIndex}`,
                name: attachment.name,
                mime: attachment.mime,
                size: attachment.size,
              })),
            } : {}),
          })),
          createdAt: share.created_at,
          updatedAt: share.created_at,
        });
        setExpiresAt(share.expires_at);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === 'AbortError') return;
        setError(reason instanceof APIError && reason.code === 'not_found'
          ? 'This shared chat is unavailable or has expired.'
          : 'The shared chat could not be loaded. Check your connection and try again.');
      });
    return () => controller.abort();
  }, [retainShareTokenInHistory, token]);

  return (
    <main
      id="wf-chat-window"
      className="wf-chat-window"
      style={{ display: 'flex', flexDirection: 'column', background: 'var(--wf-surface)' }}
    >
      <div className="wf-chat-header">
        <img
          className="wf-header-avatar"
          src={BOT_AVATAR}
          alt={ASSISTANT_NAME}
          width={36}
          height={36}
        />
        <div className="wf-header-title-wrap">
          <h1 className="wf-header-title">{conversation?.title ?? 'Shared AI chat'}</h1>
          <div className="wf-header-subtitle">
            Read-only snapshot{expiresAt ? ` · expires ${new Date(expiresAt).toLocaleDateString()}` : ''}
          </div>
        </div>
        <a className="wf-btn wf-btn-outlined wf-btn-sm" href="/pages/ai/" style={{ textDecoration: 'none' }}>
          Open AI chat
        </a>
      </div>
      <div className="chat-messages-container" role="region" aria-label="Shared chat messages" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {!conversation && !error && (
          <div role="status" style={{ minHeight: 220, display: 'grid', placeItems: 'center' }}>
            <div style={{ textAlign: 'center', color: 'var(--wf-muted)' }}>
              <Spinner size={24} aria-hidden />
              <p style={{ margin: '8px 0 0' }}>Loading shared chat…</p>
            </div>
          </div>
        )}
        {error && (
          <div style={{ margin: 16 }}>
            <BannerAlert
              severity="warning"
              action={<button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => window.location.reload()}>Retry</button>}
            >
              {error}
            </BannerAlert>
          </div>
        )}
        {conversation?.messages.map(message => (
          <React.Fragment key={message.id}>
            <MessageComponent
              msg={message}
              userAvatar=""
              userName="Shared participant"
              onEdit={noopEdit}
              onRegenerate={noopRegenerate}
              onRetry={noopRetry}
              isLastMessage={false}
              isStreaming={false}
              isBusy
            />
          </React.Fragment>
        ))}
      </div>
    </main>
  );
};
