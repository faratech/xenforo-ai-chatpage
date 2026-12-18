/** Private forum state never enters a ChatMessage. */
export const BRIEFING_PATH = '/ai/briefing/';
export interface ForumFeatures {
  activity: boolean;
  threads: boolean;
  replies: boolean;
  assist: boolean;
}

export type ForumView = 'replies' | 'catchup' | 'waiting' | 'watched';
export type ForumPeriod = 'day' | 'week' | 'since';
export interface ForumIntent { view: ForumView | 'write'; query?: string; period?: ForumPeriod; manual?: boolean; briefing?: boolean; explain?: boolean; }

export function forumFeatures(input: unknown): ForumFeatures | undefined {
  const f = input as Partial<ForumFeatures> | null;
  if (!f || (f.activity !== true && f.threads !== true)) return;
  return {
    activity: f.activity === true,
    threads: f.threads === true,
    replies: f.activity === true && f.replies === true,
    assist: f.activity === true && f.assist === true,
  };
}

// Match explicit requests only. A conversational “yes” is never approval to publish.
export function forumIntent(text: string): ForumIntent | undefined {
  if (text.length > 260) return;
  const line = text.trim().replace(/[.?!]+$/, '').replace(/^(?:please\s+|(?:can|could|would) you\s+){1,2}/i, '')
    .replace(/^who['’]s /i, 'who has ');
  if (/^(?:post|publish|submit|share) (?:this|it|that|my (?:draft|post))(?: (?:on|to) (?:the )?(?:forum|windowsforum))?(?: for me)?$/i.test(line)) {
    return { view: 'write', manual: true };
  }
  if (/^(?:write|draft|prepare) (?:me )?a (?:support|forum) post$/i.test(line)) return { view: 'write' };
  const period = /\b(?:today|yesterday|24 hours)\b/i.test(line) ? 'day'
    : /\bsince (?:my )?last (?:visit|catch[- ]?up)\b/i.test(line) ? 'since' : 'week';
  if (/^(?:what are my (?:forum )?interests|what (?:do you think )?am i interested in|what do you think i['’]m interested in|show (?:me )?my (?:forum )?interests|why (?:these posts|this briefing)|how (?:did you|do you) (?:choose|pick) (?:my |these )?(?:forum )?(?:posts|topics|discussions))$/i.test(line)) {
    return { view: 'catchup', manual: true, briefing: true, explain: true };
  }
  if (/^(?:(?:show|list|check|read|summari[sz]e|open)(?: me)? )?(?:(?:my |the )?(?:watched|followed) (?:threads?|discussions?|forums?)|(?:threads?|discussions?) i(?:['’]m| am)? (?:follow|watch)|(?:this|that|my) (?:discussion|thread)$)/i.test(line)) return { view: 'watched' };
  if (/^(?:show (?:me )?)?(?:(?:the |my )?(?:latest |recent |new )?(?:replies|mentions|alerts|notifications)(?: to me)?)\b/i.test(line)) return { view: 'replies' };
  if (/^(?:give me |show me )?(?:a |my )?(?:run ?down|recap|forum digest|forum briefing)\b/i.test(line)) return { view: 'catchup', period };
  const topic = line.match(/\b(?:about|regarding|related to|on the topic of)\s+(.+)/i)?.[1]
    ?.replace(/^my\s+/i, '').replace(/\s+(?:post|question|thread|today|this week)$/i, '').slice(0, 80).trim();
  if (/^(?:which|what|show|list|any|do i have).*\b(?:my|i started|i wrote)\b.*\b(?:unanswered|no replies|need (?:a )?(?:reply|response)|waiting for|haven't been answered)\b/i.test(line)
    || /^(?:my|show my|any) unanswered (?:threads|posts|questions)/i.test(line)) {
    return { view: 'waiting', query: topic, period };
  }
  if (/^(?:who (?:has )?(?:replied|responded|answered|quoted|mentioned)|(?:did|has) (?:anyone|someone|anybody) (?:reply|respond|answer|quote|mention)|(?:show|list|check|read|any|do i have) (?:me )?(?:my )?(?:new |recent )?(?:replies|mentions|responses|forum activity)|my (?:forum|replies|mentions)\b)/i.test(line)) {
    return { view: 'replies', query: topic, period };
  }
  if (/^(?:catch me up(?:$| (?:on the forum|on windowsforum|about |since ))|my (?:forum )?(?:briefing|digest)|what (?:did i miss|have i missed)(?:$| (?:today|this week|since |on windowsforum|in the forum))|what happened (?:on|in) (?:the )?(?:forum|windowsforum)|(?:what['’]s|what is|anything) new (?:on windowsforum|in the forum|about )|(?:show|summari[sz]e|check) (?:me )?(?:my |the )?(?:watched |followed |forum |this )(?:threads?|discussions?|topics?|updates?)|summari[sz]e discussions i(?:['’]m| am)? (?:follow|watch))/i.test(line)) {
    return { view: 'catchup', query: topic, period };
  }
}

export function nativeForum(view?: ForumIntent['view']) {
  if (view === 'replies') return { url: '/account/alerts', label: 'View replies in XenForo Alerts' };
  if (view === 'watched') return { url: '/watched/threads/', label: 'View watched discussions' };
  if (view === 'waiting') return { url: '/find-threads/started', label: 'View threads you started' };
}

export interface ForumPreferences {
  version?: number;
  tutorials?: boolean;
  alerts?: boolean;
  legacyOff?: boolean;
  revision: number;
  topics: string[];
  muted: string[];
  news: boolean;
  automatic?: boolean;
  caughtUp: number;
}
/** A publication target is never a source for the reader. */
export interface ForumItem {
  id: number;
  thread: number;
  revision: string;
  url: string;
  latest?: string;
  author: string;
  title: string;
  forum: string;
  excerpt: string;
  canQuote: boolean;
}
export type ArticleLink = { index: number; type: 'news' | 'tutorials' | 'alerts'; date: string; title: string; url: string };
export type ArticleHead = Omit<ArticleLink, 'index'>;
export type BriefingFact = {
  kind: 'product' | 'version' | 'kb' | 'build' | 'cve' | 'error'; value: string;
  release?: string; url?: string; source?: string;
};
export type BriefingTune = 'more' | 'less' | 'mute' | 'follow';
/** why, topic and issue are absent on a follow-up answer. */
export type BriefingStory = {
  title: string; paragraphs: { text: string; sources: number[] }[]; facts: BriefingFact[];
  why?: { basis: 'issue' | 'topic' | 'suggested' | 'general'; label?: string };
  topic?: { key: string; label: string }; issue?: string;
};
export type BriefingInfo = {
  version: 4; asOf: number; revision: string; community: boolean; audio: boolean; more: ArticleHead[];
};
export type WrittenBriefing = BriefingInfo & {
  state: 'ready'; headline: string; stories: BriefingStory[]; sources: ArticleLink[];
};
export type Briefing = WrittenBriefing | BriefingInfo & { state: 'quiet' | 'caught_up' | 'off' | 'available' };
export type BriefingWrite = {
  version: 4; revision: string; request_id: string; question?: string; captcha_token?: string;
};
export interface BriefingSettings {
  preferences: ForumPreferences;
  suggestions: string[];
  library: Record<'saved' | 'tracked', { key: string; at: number }[]>;
}
export interface Destination {
  id: number;
  title: string;
  url: string;
  required: boolean;
  prefixes: { id: number; title: string }[];
}
export type Publication = { body: string; watch: boolean } & (
  | { kind: 'thread'; forum: number; prefix: number; title: string }
  | { kind: 'reply'; source: number; revision: string; quote: boolean }
);
export interface ForumReview {
  request_id: string;
  confirmation: string;
  validFor: number;
  siteKey: string | null;
  review: {
    kind: Publication['kind'];
    title: string; body: string; author: string; forum: string; url: string;
    prefix: string; watch: boolean;
    quoted?: { author: string; text: string; url: string } | null;
  };
}
export type WriteResult = { state: 'pending' | 'moderated' | 'unavailable' } | { state: 'posted'; id: number; url: string };
export type ForumAssist = { mode: 'reply'; ids: number[]; notes?: string; request_id: string; captcha_token?: string };
export type ForumSuggestion = { body: string };
type Changes = Pick<ForumPreferences, 'revision'> & (
  Pick<ForumPreferences, 'topics' | 'muted' | 'news' | 'automatic' | 'tutorials' | 'alerts' | 'version'> | { catchUp: true; caughtUp: number }
);
type Submission = { request_id: string; draft: Publication };
export interface ForumOperations {
  getBriefing: [{ version: 4; rank: boolean }, Briefing];
  tuneBriefing: [{ version: 4 } & ({ operation: BriefingTune; revision: string; story: number }
    | { operation: 'undo'; of: BriefingTune; target: string }), { applied: string; target?: string; changed: boolean }];
  writeBriefing: [BriefingWrite, WrittenBriefing];
  markBriefingViewed: [{ version: 4; revision: string }, { viewed: boolean }];
  getBriefingSettings: [{ version: 4 }, BriefingSettings];
  clearBriefingData: [{ version: 4; bucket: 'all' | 'saved' | 'tracked'; key?: string }, BriefingSettings];
  saveForumPreferences: [Changes, { preferences: ForumPreferences }];
  getForumDestinations: [Record<string, never>, { forums: Destination[]; needsVerification?: boolean }];
  previewForumPost: [Submission, ForumReview];
  publishForumPost: [Submission & { confirmation: string; confirmed: true; captcha_token?: string }, WriteResult];
  getForumPostStatus: [{ request_id: string }, WriteResult];
  assistForumPosts: [ForumAssist, ForumSuggestion];
}
