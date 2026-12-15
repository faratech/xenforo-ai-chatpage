import type { ReactNode } from 'react';
import type { MessageProps } from '../types';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import { ASSISTANT_NAME, BOT_AVATAR } from '../config/brand';

interface AssistantCardProps {
  timestamp: number;
  editor?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}

/** Keep the first greeting and the fully formatted transcript at the same size. */
export function AssistantCard({ timestamp, editor, actions, children }: AssistantCardProps) {
  const theme = useTheme();
  const time = timestamp
    ? new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
      <Avatar
        src={BOT_AVATAR}
        alt={ASSISTANT_NAME}
        sx={{
          width: 36,
          height: 36,
          mt: 0.25,
          bgcolor: '#0a2c4d',
          boxShadow: `0 0 0 2px ${theme.palette.background.paper}`,
        }}
      />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
          <Typography component="span" variant="subtitle2" sx={{ fontWeight: 700, color: 'text.primary' }}>
            {ASSISTANT_NAME}
          </Typography>
          <Box
            component="span"
            sx={{
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              bgcolor: 'secondary.main',
              color: '#fff',
              px: 0.75,
              py: '1px',
              borderRadius: 999,
              lineHeight: 1.6,
            }}
          >
            AI
          </Box>
          {time && (
            <Typography component="time" dateTime={new Date(timestamp).toISOString()} variant="caption" sx={{ color: 'text.secondary', fontSize: 11 }}>
              {time}
            </Typography>
          )}
        </Stack>

        {editor ? (
          editor
        ) : (
          <Box
            className="wf-assistant-bubble"
            sx={{
              display: 'inline-block',
              maxWidth: '100%',
              bgcolor: theme.palette.mode === 'light' ? '#f8fafb' : '#1f2d46',
              border: `1px solid ${theme.palette.mode === 'light' ? theme.palette.divider : '#34445f'}`,
              borderLeft: `4px solid ${theme.palette.primary.main}`,
              borderRadius: '4px 16px 16px 16px',
              px: 2,
              py: 1.5,
              color: theme.palette.mode === 'light' ? 'inherit' : '#e8edf4',
              boxShadow: theme.palette.mode === 'light'
                ? '0 1px 2px rgba(0,0,0,0.08)'
                : '0 1px 2px rgba(255,255,255,0.06), 0 8px 20px rgba(0,0,0,0.4)',
            }}
          >
            {children}
          </Box>
        )}
        {actions}
      </Box>
    </Stack>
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
  const time = msg.timestamp
    ? new Date(msg.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  return (
    <Stack direction="row" spacing={1.5} sx={{ justifyContent: 'flex-end', alignItems: 'flex-start' }}>
      <Stack spacing={0.4} sx={{ alignItems: 'flex-end', minWidth: 0, flex: editor ? 1 : 'initial' }}>
        {editor ? (
          <Box sx={{ width: '100%' }}>{editor}</Box>
        ) : (
          <Box
            className="wf-user-bubble"
            sx={{
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              borderRadius: '16px 4px 16px 16px',
              px: 2,
              py: 1.25,
              boxShadow: '0 1px 2px rgba(7,66,111,0.25)',
              fontSize: 15,
              lineHeight: 1.6,
            }}
          >
            {children}
            {!!msg.attachments?.length && (
              <Box
                component="ul"
                aria-label="Files attached to this message"
                sx={{ listStyle: 'none', m: 0, mt: 1, p: 0, display: 'grid', gap: 0.5 }}
              >
                {msg.attachments.map(attachment => (
                  <Box
                    component="li"
                    key={attachment.id}
                    sx={{
                      display: 'flex',
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                      gap: 1.5,
                      minWidth: 0,
                      px: 1,
                      py: 0.5,
                      borderRadius: 1,
                      bgcolor: 'rgba(255,255,255,0.14)',
                      border: '1px solid rgba(255,255,255,0.24)',
                    }}
                  >
                    <Typography component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 12.5 }}>
                      {attachment.name}
                    </Typography>
                    <Typography
                      component="span"
                      aria-label={`${attachment.size} bytes`}
                      sx={{ flexShrink: 0, fontSize: 11, opacity: 0.86 }}
                    >
                      {formatAttachmentSize(attachment.size)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            )}
            {msg.status === 'failed' && (
              <Typography component="span" sx={{ display: 'block', mt: 0.75, fontSize: 12, color: 'primary.contrastText' }}>
                Not sent — edit or retry
              </Typography>
            )}
          </Box>
        )}
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {time && (
            <Typography component="time" dateTime={new Date(msg.timestamp).toISOString()} variant="caption" sx={{ color: 'text.secondary', fontSize: 11 }}>
              {time}
            </Typography>
          )}
          {actions}
        </Stack>
      </Stack>
      <Avatar src={userAvatar} alt={userName} sx={{ width: 32, height: 32, mt: 0.25 }} />
    </Stack>
  );
}
