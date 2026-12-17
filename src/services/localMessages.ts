import type { Message } from '../types';

/** Outcome labels apply only to an actual completed answer at the tail. */
export function latestAnswer(messages: readonly Message[]): Message | undefined {
  const last = messages[messages.length - 1];
  return last?.role === 'ai' && last.status === 'complete' && !last.id.endsWith('_welcome') ? last : undefined;
}

// Older clients appended a generated assistant bubble for /usage. Require
// both its generated ID and footer, and never suppress a real model turn.
export const isTranscriptMessage = (message: Message): boolean => !(
  message.role === 'ai' && message.status === 'complete' && !message.turnId && !message.responseId
  && /^msg_[a-zA-Z0-9_-]+_usage$/.test(message.id)
  && message.rawContent.trimEnd().endsWith('_Answered locally — this did not use an AI message._')
);
