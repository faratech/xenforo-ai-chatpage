/** Private forum state never enters a ChatMessage. */
export const BRIEFING_PATH = '/ai/briefing/';
export interface ForumFeatures {
  activity: boolean;
  threads: boolean;
  replies: boolean;
  assist: boolean;
}

export type ForumView = 'replies' | 'catchup' | 'waiting';
export type ForumPeriod = 'day' | 'week' | 'since';
export interface ForumIntent { view: ForumView | 'write'; query?: string; period?: ForumPeriod; manual?: boolean; pickThread?: boolean; briefing?: boolean; explain?: boolean; fromChat?: boolean }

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
  if (/^summari[sz]e (?:this|that|my) (?:discussion|thread)$/i.test(line)) return { view: 'catchup', pickThread: true };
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
export type ForumInterest = { topic: string; basis: 'read' | 'post' | 'watch' | 'saved' };
export interface ForumItem {
  type?: 'news' | 'tutorials' | 'alerts' | null;
  linkedTo?: number | null;
  why?: string | null;
  passage?: string | null;
  heading?: string;
  codes?: string[];
  assistant?: boolean;
  reference?: boolean;
  correction?: boolean;
  change?: 'answer' | 'correction' | 'edited' | 'reply' | 'question' | 'seen' | 'coverage' | null;
  related?: { title: string; url: string }[];
  issue?: string | null;
  reduced?: boolean;
  tracked?: boolean;
  category?: string | null;
  revision: string;
  id: number;
  thread: number;
  time: number;
  kind: 'quote' | 'mention' | 'own' | 'joined' | 'waiting' | 'thread' | 'forum' | 'following' | 'news' | 'topic' | 'search' | 'community';
  title: string;
  forum: string;
  author: string;
  excerpt: string;
  url: string;
  latest?: string;
  original?: string | null;
  topic?: string | null;
  match?: ForumInterest | null;
  article?: boolean;
  useful?: boolean;
  quality?: number;
  unread: boolean;
  accepted: boolean;
  public: boolean;
  canReply: boolean;
  canQuote: boolean;
}
export interface ForumPage {
  edition?: ForumEdition | null;
  inferred?: ForumInterest[];
  articles?: boolean;
  community?: boolean;
  needsVerification?: boolean;
  items: ForumItem[];
  preferences: ForumPreferences;
  partial: boolean;
  cursor: string | null;
  snapshot: number;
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
export type Evidence = { id: number; revision: string; passage?: string | null; anchor?: number };
export type ForumAssist = { mode: 'summary' | 'reply' | 'research'; ids: number[]; evidence?: Evidence[]; notes?: string; question?: string; request_id: string; captcha_token?: string };
export type LibraryTab = 'saved' | 'tracked';
export type LibraryState = { saved: number[]; tracked: number[]; dismissed: number[]; less: string[]; issues: string[] };
export type LibraryAction = { operation: 'clear' } | { operation: 'save' | 'track' | 'seen' | 'dismiss' | 'less'; items: Evidence[]; issue?: string }
  | { operation: 'remove'; bucket: LibraryTab | 'dismissed' | 'less'; target: number | string };
export interface ForumEdition {
  version: number;
  features: Record<'presentation' | 'library' | 'research' | 'audio' | 'builds' | 'ranking' | 'extraction', boolean>;
  library: LibraryState;
}
export type BuildInfo = { status: 'match' | 'line' | 'different' | 'unknown'; kb: string; builds: string[]; family?: string;
  version?: string; release?: string; url?: string; source?: string; preview?: boolean };
export const findingLabels = {
  follow_up: 'Your next reply', change: 'What changed', agreement: 'Where reports agree',
  conflict: 'Where reports differ', open: 'Still unclear', accepted: 'Accepted answer',
};
export type ForumFinding = { kind: keyof typeof findingLabels; ids: number[]; text: string; headline?: string; why?: string; next?: 'read' | 'compare' | 'build' | 'setting' | 'reply' };
export type ForumSuggestion = { body: string } | { findings: ForumFinding[] };
type Changes = Pick<ForumPreferences, 'revision'> & (
  Pick<ForumPreferences, 'topics' | 'muted' | 'news' | 'automatic' | 'tutorials' | 'alerts' | 'version'> | { catchUp: true; caughtUp: number }
);
type Submission = { request_id: string; draft: Publication };
export interface ForumOperations {
  verifyBriefing: [{ items: Evidence[] }, { valid: boolean }];
  getForumActivity: [{ scope: ForumView; period: ForumPeriod; unread: boolean; query: string; cursor?: string; briefing?: boolean; rank?: boolean; articles?: boolean; edition?: number }, ForumPage];
  getBriefingLibrary: [{ bucket: LibraryTab }, { items: ForumItem[]; library: LibraryState }];
  updateBriefing: [LibraryAction, { library: LibraryState }];
  checkBriefingBuild: [Evidence & { kb: string; value: string }, BuildInfo];
  saveForumPreferences: [Changes, { preferences: ForumPreferences }];
  getForumDestinations: [Record<string, never>, { forums: Destination[]; needsVerification?: boolean }];
  previewForumPost: [Submission, ForumReview];
  publishForumPost: [Submission & { confirmation: string; confirmed: true; captcha_token?: string }, WriteResult];
  getForumPostStatus: [{ request_id: string }, WriteResult];
  assistForumPosts: [ForumAssist, ForumSuggestion];
}
