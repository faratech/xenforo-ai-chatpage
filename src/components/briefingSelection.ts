import { APIError } from '../services/api';
import type { Briefing, WrittenBriefing } from '../services/memberForum';
import { forumLink } from './forumCommon';

const validText = (t: unknown, limit: number) => typeof t === 'string' && !!t.trim()
  && t.length <= limit && !/[\r\n<>@]|\bhttps?:\/\//i.test(t);
const only = (obj: object, keys: string) => Object.keys(obj).every(k => keys.split(' ').includes(k));

/** Accept exactly the editorial contract. A mixed-version server returning
 * a post list, a private link, or a partial answer must never render it. */
export function checkedBriefing(value: Briefing, revision?: string): Briefing {
  const invalid = () => new APIError('Briefing unavailable.', { code: 'forum_response' });
  const meta = 'version revision asOf community audio state';
  if (!value || value.version !== 3 || !/^[0-9a-f]{64}$/.test(value.revision)
    || (revision && (value.revision !== revision || value.state !== 'ready'))
    || typeof value.community !== 'boolean' || typeof value.audio !== 'boolean'
    || !Number.isSafeInteger(value.asOf) || value.asOf < 1 || value.asOf > 4294967295) throw invalid();
  if (value.state !== 'ready') {
    if (!only(value, meta) || !['available','quiet','caught_up','off'].includes(value.state)) throw invalid();
    return value;
  }
  if (!only(value, meta + ' headline paragraphs sources') || !validText(value.headline, 188)
    || !Array.isArray(value.sources) || !value.sources.length || value.sources.length > 3
    || !Array.isArray(value.paragraphs) || !value.paragraphs.length || value.paragraphs.length > 4) throw invalid();
  const ids = new Set<number>();
  for (const source of value.sources) {
    if (!source || !only(source, 'index title url type date') || !Number.isInteger(source.index)
      || source.index < 0 || source.index > 2 || ids.has(source.index)
      || !['news','tutorials','alerts'].includes(source.type) || !validText(source.title, 360)
      || !/^\d{4}-\d\d-\d\d$/.test(source.date) || !Number.isFinite(Date.parse(source.date))
      || !/^\/(?:news|tutorials|security-alerts)\/[^/?#\\\s]+\/$/.test(source.url) || !forumLink(source.url)
      || !/^\/(?:news|tutorials|security-alerts)\//.test(new URL(forumLink(source.url)!).pathname)) throw invalid();
    ids.add(source.index);
  }
  if (!value.paragraphs.every(p => p && only(p, 'text sources') && validText(p.text, 1080)
    && Array.isArray(p.sources) && p.sources.length && p.sources.every(i => ids.has(i)))
    || !value.sources.every(s => value.paragraphs.some(p => p.sources.includes(s.index)))) throw invalid();
  return value;
}

export function checkedAnswer(value: WrittenBriefing, revision: string): WrittenBriefing {
  const checked = checkedBriefing(value, revision);
  if (checked.state !== 'ready') throw new APIError('Briefing unavailable.', { code: 'forum_response' });
  return checked;
}

export const accessLost = (error: unknown) => error instanceof APIError &&
  (error.status === 403 || error.status === 401 || /^(?:identity|csrf|forum_disabled|briefing_changed|destination_unavailable)/.test(error.code ?? ''));
