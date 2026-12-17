import type { Conversation } from '../types';
import { suggestDiagnosticRedactions } from './diagnosticFiles';

// Only short, user-authored prose is eligible. Never pull content out of
// diagnostic files, tool calls, quoted replies or a raw log for publication.
const usable = (text: string) => text.length <= 650
  && text.split(/\r?\n/).length <= 4
  && !/(?:^\s*(?:>|[{[]|<|\d{4}[-/]\d\d[-/]\d\d|(?:error|info|warn|debug)\s*[:\]])|```|(?:https?|file):\/\/)/im.test(text);

export function redactPost(text: string): string {
  return suggestDiagnosticRedactions(text).text
    .replace(/\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){4}\b/gi, '[REDACTED KEY]')
    .replace(/\b(?:\d{6}-){7}\d{6}\b/g, '[REDACTED KEY]')
    .replace(/\b(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|(?:\d{1,3}\.){3}\d{1,3})\b/gi, '[REDACTED ID]')
    .replace(/\b(serial(?: number)?|device id|product id|computer name|host name)\s*[:=]\s*(?!\[REDACTED\b)\S+/gi, '$1: [REDACTED]');
}

export function buildForumDraft(conversation: Conversation, draft: string) {
  const inputs = conversation.messages
    .filter(m => m.role === 'user' && m.status !== 'failed' && !m.attachments?.length)
    .map(m => m.rawContent.trim());
  if (draft.trim()) inputs.push(draft.trim());
  const unique = [...new Set(inputs.filter(text => text && usable(text)).map(redactPost))];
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
    'Problem\n' + (problem || '[Describe the problem and any error code]'),
    'System\n' + (system?.[0] ?? '[Windows version and build]') + ' · [Device or app]',
    'What I tried and what happened\n' + (recent.length ? recent.map(line => '- ' + line).join('\n') : '[Add attempts and results]'),
  ].join('\n\n');
  return { title, body, omitted: inputs.length > unique.length || later.length > 3 };
}
