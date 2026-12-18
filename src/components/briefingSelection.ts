import { APIError } from '../services/api';
import type { Briefing, BriefingFact, WrittenBriefing } from '../services/memberForum';
import { forumLink } from './forumCommon';

const validText = (t: unknown, limit: number) => typeof t === 'string' && !!t.trim()
  && t.length <= limit && !/[\r\n<>@]|\bhttps?:\/\//i.test(t);
const only = (obj: object, keys: string) => Object.keys(obj).every(k => keys.split(' ').includes(k));

const article = (s: { type: string; title: string; date: string; url: string }) =>
  ['news','tutorials','alerts'].includes(s.type) && validText(s.title, 360)
  && /^\d{4}-\d\d-\d\d$/.test(s.date) && Number.isFinite(Date.parse(s.date))
  && /^\/(?:news|tutorials|security-alerts)\/[^/?#\\\s]+\/$/.test(s.url) && !!forumLink(s.url)
  && /^\/(?:news|tutorials|security-alerts)\//.test(new URL(forumLink(s.url)!).pathname);
const values = {
  product: /^Windows (?:1[01]|Server 20\d\d)$/, version: /^\d{2}H[12]$/, kb: /^KB\d{6,8}$/,
  build: /^\d{5}\.\d{1,6}$/, cve: /^CVE-\d{4}-\d{4,8}$/, error: /^0x[0-9A-F]{8}$/,
};
const code = /^(?:KB\d{6,8}|0X[0-9A-F]{4,8}|\d{2}H[12]|\d{4,6}\.\d{1,6})$/;
const fact = (f: BriefingFact) => !!f && only(f, 'kind value release url source')
  && Object.keys(values).includes(f.kind) && typeof f.value === 'string' && values[f.kind].test(f.value)
  // Only a catalog-verified update carries a date and links, and it carries all three.
  && (f.release === undefined ? f.url === undefined && f.source === undefined : f.kind === 'kb'
    && /^\d{4}-\d\d-\d\d$/.test(f.release) && Number.isFinite(Date.parse(f.release))
    && typeof f.url === 'string' && /^\/builds\/(?:windows1[01]|server)\/\d{5}\.\d{1,6}\/$/.test(f.url) && !!forumLink(f.url)
    && f.source === 'https://support.microsoft.com/help/' + f.value.slice(2));

/** Accept exactly the editorial contract. A mixed-version server returning
 * a post list, a private link, or a partial answer must never render it. */
export function checkedBriefing(value: Briefing, revision?: string): Briefing {
  const invalid = () => new APIError('Briefing unavailable.', { code: 'forum_response' });
  const meta = 'version revision asOf community audio state more';
  if (!value || value.version !== 4 || !/^[0-9a-f]{64}$/.test(value.revision)
    || (revision && (value.revision !== revision || value.state !== 'ready'))
    || typeof value.community !== 'boolean' || typeof value.audio !== 'boolean'
    || !Number.isSafeInteger(value.asOf) || value.asOf < 1 || value.asOf > 4294967295
    || !Array.isArray(value.more) || value.more.length > 6
    || !value.more.every(m => m && only(m, 'title url type date') && article(m))) throw invalid();
  if (value.state !== 'ready') {
    if (!only(value, meta) || !['available','quiet','caught_up','off'].includes(value.state)) throw invalid();
    return value;
  }
  if (!only(value, meta + ' headline stories sources') || !validText(value.headline, 188)
    || !Array.isArray(value.sources) || !value.sources.length || value.sources.length > 9
    || !Array.isArray(value.stories) || !value.stories.length || value.stories.length > 3) throw invalid();
  const ids = new Set<number>();
  for (const source of value.sources) {
    if (!source || !only(source, 'index title url type date') || !Number.isInteger(source.index)
      || source.index < 0 || source.index > 8 || ids.has(source.index) || !article(source)) throw invalid();
    ids.add(source.index);
  }
  for (const story of value.stories) {
    if (!story || !only(story, 'title paragraphs facts why topic issue') || !validText(story.title, 188)
      || !Array.isArray(story.paragraphs) || !story.paragraphs.length || story.paragraphs.length > 4
      || !story.paragraphs.every(p => p && only(p, 'text sources') && validText(p.text, 1080)
        && Array.isArray(p.sources) && p.sources.length && p.sources.every(i => ids.has(i)))
      || !Array.isArray(story.facts) || story.facts.length > 8 || !story.facts.every(fact)
      || (story.why !== undefined && (!story.why || !only(story.why, 'basis label')
        || !['issue','topic','suggested','general'].includes(story.why.basis)
        || (story.why.basis === 'general' ? story.why.label !== undefined : !validText(story.why.label, 48))))
      || (story.topic !== undefined && (!story.topic || !only(story.topic, 'key label')
        || !/^[a-z]{2,20}$/.test(story.topic.key) || !validText(story.topic.label, 48)))
      || (story.issue !== undefined && (typeof story.issue !== 'string' || !code.test(story.issue)))) throw invalid();
  }
  if (!value.sources.every(s => value.stories.some(story => story.paragraphs.some(p => p.sources.includes(s.index))))) throw invalid();
  return value;
}

export function checkedAnswer(value: WrittenBriefing, revision: string): WrittenBriefing {
  const checked = checkedBriefing(value, revision);
  if (checked.state !== 'ready') throw new APIError('Briefing unavailable.', { code: 'forum_response' });
  return checked;
}

export const accessLost = (error: unknown) => error instanceof APIError &&
  (error.status === 403 || error.status === 401 || /^(?:identity|csrf|forum_disabled|briefing_changed|destination_unavailable)/.test(error.code ?? ''));
