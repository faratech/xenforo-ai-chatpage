import type { Message } from '../types';

// Older clients appended a generated assistant bubble for /usage. Require
// both its generated ID and footer, and never suppress a real model turn.
export const isTranscriptMessage = (message: Message): boolean => !(
  message.role === 'ai' && message.status === 'complete' && !message.turnId && !message.responseId
  && /^msg_[a-zA-Z0-9_-]+_usage$/.test(message.id)
  && message.rawContent.trimEnd().endsWith('_Answered locally — this did not use an AI message._')
);
