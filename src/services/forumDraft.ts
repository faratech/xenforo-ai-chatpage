import type { Conversation } from '../types';
import { suggestDiagnosticRedactions } from './diagnosticFiles';

// Only short, user-authored prose is eligible. Never pull content out of
// diagnostic files, tool calls, quoted replies or a raw log for publication.
const usable = (text: string) => text.length <= 650
  && text.split(/\r?\n/).length <= 4
  && !/(?:^\s*(?:>|[{[]|<|\d{4}[-/]\d\d[-/]\d\d|(?:info|warn|debug)\s*[:\]])|```|(?:https?|file):\/\/|www\.)/im.test(text)
  && !(/^error\s*:/im.test(text) && /[\r\n]/.test(text));

export function redactPost(text: string): string {
  return suggestDiagnosticRedactions(text).text
    .replace(/\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){4}\b/gi, '[REDACTED KEY]')
    .replace(/\b(?:\d{6}-){7}\d{6}\b/g, '[REDACTED KEY]')
    .replace(/\b(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|(?:\d{1,3}\.){3}\d{1,3})\b/gi, '[REDACTED ID]')
    .replace(/\b(serial(?: number)?|device id|product id|computer name|host name)\s*[:=]\s*(?!\[REDACTED\b)\S+/gi, '$1: [REDACTED]');
}

export interface ForumPost { title: string; body: string }

// Match the server's bounded list. Leave the original text in the composer.
const byteCount = (value: string) => new TextEncoder().encode(value).length;
const meaningful = (text: string) => /[\p{L}\p{N}]/u.test(text.replace(/\[REDACTED[^\]]*\]/g, ''));
// Keep symptom fragments, single error codes and genuine questions eligible.
// "Test 1 2 3" and greetings by themselves give the writer no facts.
export function needsForumTopic(text: string): boolean {
  const words = text.toLowerCase().replace(/[\s.,!?…_-]+/g, ' ').trim();
  return /^(?:test(?:ing)?(?: (?:test(?:ing)?|[0-9]{1,3}|one|two|three))*|(?:hi|hello|hey)(?: there| world| everyone)?|(?:please )?(?:write|draft|create)(?: me)? a(?: support| forum)? post(?: please)?)$/.test(words);
}
const problemHint = '[Describe the problem and any error code]';
const versionHint = '[Windows version and build]';
const deviceHint = '[Device or app]';
const attemptsHint = '[Add attempts and results]';
const headings = new Set(['Problem', 'System', 'What I tried and what happened']);

/** A manual rewrite uses only the visible editor, never hidden chat state. */
export function editedPostNotes(post: ForumPost): string[] {
  // Remove our own formatting before checking the author's edited lines.
  // Leaving a placeholder untouched must not turn the preview into a raw log.
  const body = post.body.split(/\r?\n/).map(line => line.trim()
    .replace(problemHint, '').replace(versionHint, '').replace(deviceHint, '').replace(attemptsHint, '')
    .trim().replace(/^[-·]\s+|·$/g, '').trim())
    .filter(line => line && !headings.has(line) && !needsForumTopic(line));
  const notes = [post.title.trim(), ...body].filter(line => line && !needsForumTopic(line));
  if (!meaningful(body.join(' ')) || notes.length > 8 || notes.some(line => !usable(line) || redactPost(line) !== line)
      || byteCount(notes.join('')) > 12_000) return [];
  return notes;
}

export function buildForumDraft(conversation: Conversation, draft: string) {
  const inputs = conversation.messages
    .filter(m => m.role === 'user' && m.status !== 'failed' && !m.attachments?.length)
    .map(m => m.rawContent.trim());
  if (draft.trim()) inputs.push(draft.trim());
  const candidates = inputs.filter(text => text && usable(text)).map(redactPost).filter(meaningful);
  const unique = [...new Set(candidates.filter(text => !needsForumTopic(text)))];
  // Keep the opening symptom and most recent corrections. Select before
  // the request so the UI can disclose exactly which notes were included.
  const notes = unique.length ? [unique[0]] : [];
  for (let i = unique.length - 1; i > 0 && notes.length < 8; --i) {
    if (byteCount(notes.join('') + unique[i]) <= 12_000) notes.splice(1, 0, unique[i]);
  }
  if (!notes.length) return { title: '', body: '', notes, omitted: inputs.length > candidates.length, needsTopic: candidates.length > 0 };
  const [first = '', ...later] = unique;
  // Move only explicit first-person attempts. A period inside a build
  // number belongs to the number, and the wording stays the user's own.
  const attempt = first.search(/(?<=[.!?\n])\s+(?=I(?:'ve|’ve)? (?:already|tried|tested|restarted|rebooted|ran|checked)\b)/i);
  const problem = attempt < 0 ? first : first.slice(0, attempt);
  const recent = later.slice(-3);
  if (attempt >= 0) recent.unshift(first.slice(attempt).trim());
  const system = [problem, ...recent].join(' ').match(/\bWindows (?:10|11|Server(?: 20\d\d)?)(?:\s+(?:version )?\d{2}H[12])?(?:\s+build \d+(?:\.\d+)?)?/i);
  const title = problem.split(/(?:[.!?](?=\s|$)|\n)/)[0].trim().slice(0, 100);
  const body = [
    'Problem\n' + (problem || problemHint),
    'System\n' + (system?.[0] ?? versionHint) + ' · ' + deviceHint,
    'What I tried and what happened\n' + (recent.length ? recent.map(line => '- ' + line).join('\n') : attemptsHint),
  ].join('\n\n');
  return { title, body, notes, omitted: inputs.length > notes.length, needsTopic: false };
}
