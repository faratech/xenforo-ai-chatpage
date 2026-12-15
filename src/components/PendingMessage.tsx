import { memo } from 'react';
import Box from '@mui/material/Box';
import type { MessageProps } from '../types';
import { ASSISTANT_NAME, GUEST_WELCOME, MEMBER_WELCOME } from '../config/brand';
import { CHAT_CONTENT_MAX_WIDTH } from '../config/layout';
import { AssistantCard, TypingIndicator, UserCard } from './MessageCards';

const actionSpace = <Box aria-hidden sx={{ height: 38 }} />;

/** Keep typing, stop, and text delivery available before the rich UI resolves. */
export const PendingMessage = memo<MessageProps>(({ msg, userName, userAvatar, isStreaming }) => (
  <Box component="article" id={'wf-message-' + msg.id} tabIndex={-1} aria-busy={isStreaming}
    aria-label={(msg.role === 'user' ? userName : ASSISTANT_NAME) + ' message'}
    sx={{ px: { xs: 1.5, sm: 2.5, md: 4 }, py: 1 }}>
    <Box sx={{ mx: 'auto', maxWidth: CHAT_CONTENT_MAX_WIDTH }}>
      {msg.role === 'ai' ? (
        <AssistantCard timestamp={msg.timestamp} actions={!isStreaming && actionSpace}>
          {isStreaming && !msg.rawContent.trim() ? <TypingIndicator /> : (
            <div className="message-content">
              {isStreaming ? <span className="wf-streaming-plain">{msg.rawContent}<span className="streaming-cursor" aria-hidden /></span>
                : msg.rawContent === GUEST_WELCOME
                  ? <p>{MEMBER_WELCOME} For the best results, <a href="/register">register</a> or <a href="/login">log in</a>.</p>
                  : <p>{msg.rawContent}</p>}
            </div>
          )}
        </AssistantCard>
      ) : (
        <UserCard msg={msg} userName={userName} userAvatar={userAvatar} actions={actionSpace}>
          <div className="message-content" style={{ whiteSpace: 'pre-wrap' }}>{msg.rawContent}</div>
        </UserCard>
      )}
    </Box>
  </Box>
));
