import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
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
  const theme = useTheme();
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
    // replaceState is synchronous, so even a legacy query bearer is gone
    // before the same-origin API request can emit a Referer.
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
    <Box
      component="main"
      id="wf-chat-window"
      className="wf-chat-window"
      sx={{ display: 'flex', flexDirection: 'column', bgcolor: theme.palette.background.paper }}
    >
      <Box className="wf-chat-header" sx={{ minHeight: 62, px: { xs: 1.5, sm: 3 }, py: 1, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1.25 }}>
        <Avatar src={BOT_AVATAR} alt={ASSISTANT_NAME} sx={{ width: 36, height: 36, bgcolor: '#0a2c4d' }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h1" variant="h6" noWrap>{conversation?.title ?? 'Shared AI chat'}</Typography>
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
            Read-only snapshot{expiresAt ? ` · expires ${new Date(expiresAt).toLocaleDateString()}` : ''}
          </Typography>
        </Box>
        <Button component="a" href="/pages/ai/" size="small" variant="outlined">Open AI chat</Button>
      </Box>
      <Box className="chat-messages-container" role="region" aria-label="Shared chat messages" sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {!conversation && !error && (
          <Box role="status" sx={{ minHeight: 220, display: 'grid', placeItems: 'center' }}>
            <Box sx={{ textAlign: 'center' }}><CircularProgress size={24} aria-hidden /><Typography sx={{ mt: 1, color: 'text.secondary' }}>Loading shared chat…</Typography></Box>
          </Box>
        )}
        {error && (
          <Alert severity="warning" sx={{ m: 2 }} action={<Button color="inherit" size="small" onClick={() => window.location.reload()}>Retry</Button>}>
            {error}
          </Alert>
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
      </Box>
    </Box>
  );
};
