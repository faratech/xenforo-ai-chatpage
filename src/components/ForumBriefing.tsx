import { useCallback, useEffect, useRef, useState } from 'react';
import { EditionReader } from './EditionReader';
import { citedJob, editionKey, selectEdition, storiesFor, type Story } from './briefingSelection';
import type { LibraryTab } from '../services/memberForum';
import { ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import { findingLabels } from '../services/memberForum';
import { redactPost } from '../services/forumDraft';
import type { ForumFeatures, ForumIntent, ForumInterest, ForumItem, ForumPage, ForumPeriod, ForumPreferences, ForumView } from '../services/memberForum';
import { NativeTextField } from './NativeDialog';
import { Icon } from './icons';
import { ForumPostVerification } from './ForumPostVerification';
import { ForumPublisher } from './ForumPublisher';
import { forumLink, forumNotice, useForumAssistant, type BriefingCache } from './forumCommon';

interface Props {
  cache?: BriefingCache;
  features: ForumFeatures;
  userName: string;
  initial: ForumIntent;
  onGenerated: () => void;
  onClose: () => void;
  onOpenNavigation?: () => void;
  onChat?: (draft: string) => void;
}

const priority = { quote: 0, mention: 0, own: 1, waiting: 1, joined: 2, thread: 2, forum: 3, following: 3, topic: 4, search: 4, news: 5, community: 6 };
const openPost = () => reportClientEvent('source_opened', { outcome: 'my_forum_post' });
const openCitation = () => reportClientEvent('source_opened', { outcome: 'my_forum_citation' });
const basis = { read: 'Recent reading', post: 'Your posts', watch: 'Watched discussions', saved: 'Saved topic' };
const explains = /^(?:what (?:exactly )?(?:are you showing me|am i (?:looking at|seeing)|is this(?: briefing)?)|why (?:these (?:posts|discussions|topics)|am i seeing (?:this|these(?: posts)?)|did you (?:choose|pick|show) these(?: posts)?)|how (?:were these (?:posts )?(?:picked|selected)|did you (?:pick|select|choose) these(?: posts)?)|what are my (?:forum )?interests)(?: exactly)?[.?!]*$/i;
const why = (item: ForumItem) => ({
  quote: 'quoted you', mention: 'mentioned you', own: 'replied in your thread', search: 'matches your topic',
  joined: 'posted in a discussion you joined', waiting: 'started this thread', thread: 'posted in a thread you watch',
  forum: 'posted in a forum you watch', following: 'is someone you follow', topic: 'posted about ' + item.topic, news: 'posted in News', community: 'posted in the community',
})[item.kind];

export function groupForumItems(items: ForumItem[]) {
  const groups = new Map<number, ForumItem[]>();
  for (const item of items) {
    const group = groups.get(item.thread);
    if (group) group.push(item);
    else groups.set(item.thread, [item]);
  }
  const level = (p: ForumItem) => p.match?.basis === 'saved' ? Math.min(2, priority[p.kind]) : priority[p.kind];
  const rank = (a: ForumItem, b: ForumItem) =>
    level(a) - level(b) || Number(b.accepted) - Number(a.accepted) || Number(b.unread) - Number(a.unread)
    || (b.quality ?? 0) - (a.quality ?? 0) || b.time - a.time || b.id - a.id;
  return [...groups.values()].map(group => group.sort(rank)).sort(([a], [b]) => rank(a, b));
}

const eligible = (item: ForumItem) => item.public && item.useful !== false && /[\p{L}\p{N}]/u.test(item.excerpt);

/** Lead with up to three discussions. Give each a second voice before filling spare slots. */
export function briefingSources(groups: ForumItem[][], articles: boolean) {
  const candidates = groups.map(group => group.filter(eligible)).filter(group => group.length);
  const chosen = candidates.filter(([p]) => !p.article).slice(0, 3);
  if (articles) {
    const matches = candidates.filter(([p]) => p.article);
    if (matches.length && chosen.length === 3 && priority[chosen[2][0].kind] > 1) chosen.pop();
    chosen.push(...matches.slice(0, 3 - chosen.length));
  }
  return [...chosen.map(group => group[0]), ...chosen.flatMap(group => group.slice(1, 2)),
    ...chosen.flatMap(group => group.slice(2))].slice(0, 6);
}

function TopicEditor({ value, inferred, busy, onSave, onCancel }: {
  value: ForumPreferences; inferred: ForumInterest[]; busy: boolean;
  onSave: (value: ForumPreferences) => void; onCancel: () => void;
}) {
  const [topics, setTopics] = useState(value.topics.join(', '));
  const [muted, setMuted] = useState(value.muted.join(', '));
  const [news, setNews] = useState(value.news);
  const [tutorials, setTutorials] = useState(value.tutorials ?? value.news);
  const [alerts, setAlerts] = useState(value.alerts ?? value.news);
  const [automatic, setAutomatic] = useState(value.automatic !== false);
  const terms = (text: string) => text.split(',').map(t => t.trim()).filter(Boolean);
  return (
    <div className="wf-forum-settings">
      <label><input type="checkbox" checked={automatic} disabled={busy} onChange={e => setAutomatic(e.target.checked)} /> Suggest interests from my forum activity</label>
      <p className="wf-forum-secondary">Uses watched discussions, posts from the last 60 days and discussions marked read in the last 14 days. Jev classifies public topics. Your history stays on WindowsForum.</p>
      {automatic && inferred.map(({ topic, basis: reason }) => (
        <div key={topic} className="wf-interest-row">
          <span><strong>{topic}</strong><small>{basis[reason]}</small></span>
          <button type="button" className="wf-btn wf-btn-sm" aria-label={'Follow ' + topic}
            disabled={busy || terms(topics).includes(topic)} onClick={() => {
              setTopics([...terms(topics), topic].join(', '));
              setMuted(terms(muted).filter(t => t !== topic).join(', '));
            }}>Follow</button>
          <button type="button" className="wf-btn wf-btn-sm" aria-label={'Mute ' + topic}
            disabled={busy || terms(muted).includes(topic)} onClick={() => {
              setMuted([...terms(muted), topic].join(', '));
              setTopics(terms(topics).filter(t => t !== topic).join(', '));
            }}>Mute</button>
        </div>
      ))}
      <p>Separate up to 12 topics with commas. We also use your forum watches.</p>
      <NativeTextField label="Topics to follow" placeholder="Windows 11, Wi-Fi, KB5034441" value={topics}
        maxLength={600} disabled={busy} onChange={e => setTopics(e.target.value)} />
      <NativeTextField label="Muted topics" placeholder="Topics to leave out" value={muted}
        maxLength={600} disabled={busy} onChange={e => setMuted(e.target.value)} />
      <fieldset className="wf-source-settings">
        <legend>Sources in my briefing</legend>
        <label><input type="checkbox" checked={news} disabled={busy} onChange={e => setNews(e.target.checked)} /> Windows News</label>
        <label><input type="checkbox" checked={tutorials} disabled={busy} onChange={e => setTutorials(e.target.checked)} /> Tutorials</label>
        <label><input type="checkbox" checked={alerts} disabled={busy} onChange={e => setAlerts(e.target.checked)} /> Security alerts</label>
      </fieldset>
      <div className="wf-forum-links">
        <button type="button" className="wf-btn wf-btn-contained" disabled={busy}
          onClick={() => onSave({ ...value, topics: terms(topics), muted: terms(muted), news, tutorials, alerts, automatic })}>Save interests</button>
        <button type="button" className="wf-btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="wf-btn" disabled={busy} onClick={() => {
          setTopics(''); setMuted('');
        }}>Reset topics</button>
      </div>
    </div>
  );
}

const fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const prompts = {
  catchup: 'Catch me up on the most useful changes in these separate discussions. Highlight a question only if I can answer it.',
  community: 'Give me a community roundup. Which discussions are worth my time this week, and why?',
  replies: 'What are people asking me, and what should I include in a reply?',
  waiting: 'Which details are missing from my unanswered questions?',
};

export function ForumBriefing({ features, userName, initial, cache, onClose, onOpenNavigation, onChat, onGenerated }: Props) {
  const opened = useRef(!!initial.briefing);
  const scroll = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const old = document.title;
    document.title = 'Briefing | WindowsForum AI';
    heading.current?.focus({ preventScroll: true });
    return () => { document.title = old; };
  }, []);
  const [view, setView] = useState<ForumView>(initial.view === 'write' ? 'replies' : initial.view);
  const [period, setPeriod] = useState<ForumPeriod>(initial.period ?? 'week');
  const [unread, setUnread] = useState(false);
  const [query, setQuery] = useState(initial.query ?? '');
  const [page, setPage] = useState<ForumPage>();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);
  const [tab, setTab] = useState<LibraryTab | null>(null);
  const [focus, setFocus] = useState<{ ids: number[]; title: string }>();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [explaining, setExplaining] = useState(!!initial.explain);
  const [articles, setArticles] = useState(false);
  const rankNext = useRef(!!initial.briefing && (!initial.manual || !!initial.fromChat) && !initial.explain);
  const [pickThread, setPickThread] = useState(!!initial.pickThread);
  const [reply, setReply] = useState<{ item: ForumItem; assisted: boolean; body: string; ids: number[] }>();
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [answerIds, setAnswerIds] = useState<number[]>([]);
  const active = useRef<AbortController | null>(null);
  const evidence = useRef('');
  const openedHere = useRef(new Map<number, string>());
  const retain = useRef<ForumItem[]>([]);
  const summary = useForumAssistant(onGenerated);
  const stop = summary.stop;
  const [saving, setSaving] = useState(false);
  const replyDrafts = useRef(new Map<number, string>());

  const refresh = useCallback(async (cursor?: string) => {
    active.current?.abort();
    const ctl = new AbortController();
    active.current = ctl;
    if (!cursor) setPage(undefined);
    setLoading(true);
    setNotice('');
    try {
      const rank = rankNext.current;
      rankNext.current = false;
      const cited = retain.current;
      retain.current = [];
      const next = await ChatAPI.memberForum('getForumActivity', { scope: view, period, rank, articles, edition: 2,
        unread: view !== 'waiting' && unread, query, briefing: view === 'catchup', ...(cursor && { cursor }) }, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!Array.isArray(next.items) || !next.preferences || next.items.some(item =>
        !Number.isSafeInteger(item.id) || !Number.isSafeInteger(item.thread) || !forumLink(item.url)
        || typeof item.author !== 'string' || !Number.isFinite(item.time) || item.time < 1 || item.time > 4294967295
        || !Object.prototype.hasOwnProperty.call(priority, item.kind))) {
        throw new Error('Invalid forum page');
      }
      // Revalidating on return from a citation is part of this visit.
      // The next actual visit may collapse the same story.
      if (next.edition) {
        for (const item of next.items) {
          if (item.change === 'seen' && openedHere.current.get(item.id) === item.revision) item.change = null;
          if (item.change !== 'seen') openedHere.current.set(item.id, item.revision);
        }
      }
      // Following a citation can change read flags without changing the evidence.
      // Never issue a second model request on focus or after inspecting a reply.
      const stamp = next.edition ? editionKey(next, next.items) : next.items.map(p => p.id + ':' + p.revision + ':' + eligible(p)).join();
      const sameCitations = cited.length && cited.every(old => old.revision && next.items.some(p =>
        p.id === old.id && p.revision === old.revision && eligible(p)));
      if (cursor || (stamp !== evidence.current && !sameCitations)) { stop(); setFocus(undefined); setAsked(''); setAnswerIds([]); }
      evidence.current = cursor ? '' : stamp;
      setPage(old => {
        if (!cursor || !old) return next;
        const ids = new Set(old.items.map(i => i.id));
        return { ...next, partial: old.partial || next.partial, items: [...old.items, ...next.items.filter(i => !ids.has(i.id))] };
      });
    } catch (error) {
      if (!ctl.signal.aborted) { stop(); setPage(undefined); setNotice(forumNotice(error)); }
    } finally {
      if (active.current === ctl) { active.current = null; setLoading(false); }
    }
  }, [articles, period, query, stop, unread, view]);

  useEffect(() => {
    if (reply || settings) return;
    let timer: number | undefined;
    let alive = true;
    const schedule = () => {
      if (document.hidden || active.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 650);
    };
    const event = (e: Event) => {
      if (['alert_toast', 'thread_watch_reply', 'thread_read', 'counts'].includes((e as CustomEvent).detail?.type)) schedule();
    };
    // Visibility refresh also covers installed and standalone clients without LiveThread.
    document.addEventListener('visibilitychange', schedule);
    document.addEventListener('WF:user-event', event);
    void Promise.resolve().then(() => { if (alive) void refresh(); });
    return () => {
      alive = false;
      active.current?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
      document.removeEventListener('WF:user-event', event);
    };
  }, [refresh, reply, settings]);
  useEffect(() => () => active.current?.abort(), []);

  const save = async (changes?: ForumPreferences) => {
    if (saving || !page) return;
    const ctl = new AbortController();
    active.current = ctl;
    setSaving(true);
    setNotice('');
    try {
      const revision = page.preferences.revision;
      const prefs = changes ? { revision, topics: changes.topics, muted: changes.muted, news: changes.news,
        automatic: changes.automatic, version: 2, tutorials: changes.tutorials, alerts: changes.alerts }
        : { revision, catchUp: true as const, caughtUp: page.snapshot };
      const result = await ChatAPI.memberForum('saveForumPreferences', prefs, ctl.signal);
      if (ctl.signal.aborted) return;
      setPage({ ...page, preferences: result.preferences });
      if (!changes) setPeriod('since');
      else setArticles(false);
      setSettings(false);
      // The inline legacy choice does not close the settings panel or
      // change a filter. Reload the selection without another generation.
      if (changes && !settings && !articles) {
        active.current = null;
        setSaving(false);
        void refresh();
      }
    } catch (error) {
      if (!ctl.signal.aborted) setNotice(forumNotice(error));
    } finally {
      if (active.current === ctl) { active.current = null; setSaving(false); }
    }
  };

  const groups = groupForumItems(page?.items ?? []);
  const all = groups.flat().filter(eligible);
  const byThread = groups.flatMap(group => group.filter(eligible).slice(0, 1));
  const edition = page?.edition;
  const sources = edition ? selectEdition(groups) : briefingSources(groups, view !== 'catchup' || !!page?.articles);
  const findings = summary.result && 'findings' in summary.result ? summary.result.findings : [];
  const citations = [...new Set(findings.flatMap(f => f.ids))];
  const visible = citations.length ? all.filter(item => citations.includes(item.id)) : sources;
  const shown = visible.filter((item, i) => visible.findIndex(p => item.thread === p.thread) === i);
  const additions = byThread.filter(p => p.article && !shown.some(row => row.thread === p.thread)).slice(0, 3);
  const selected = focus ? all.filter(p => focus.ids.includes(p.id)) : sources;
  const answerItems = answerIds.length ? all.filter(p => answerIds.includes(p.id)) : sources;
  const stories = edition ? storiesFor(answerItems, findings, !!asked) : [];
  const { start } = summary;
  useEffect(() => {
    if (!page || !opened.current) return;
    opened.current = false;
    if (!features.assist || !sources.length || view !== 'catchup' || period !== 'week' || query) return;
    const key = page.edition ? editionKey(page, sources) : sources.map(s => s.id + ':' + s.revision).sort().join();
    // Direct URLs and browser history can restore a prior answer, but a
    // reload, link preview or cross-site navigation must never trigger billing.
    const leads = sources.filter(p => !p.linkedTo || !sources.some(a => a.id === p.linkedTo));
    if ((initial.manual || (page.edition && leads.every(p => p.change === 'seen'))) && !cache?.has(key)) return;
    const prompt = page.community ? prompts.community : prompts.catchup;
    start({ mode: 'summary', ...citedJob(sources, page), question: prompt }, cache && { cache, key });
  }, [cache, features.assist, initial.manual, page, period, query, sources, start, view]);
  const showStart = () => {
    const column = scroll.current;
    if (column) column.scrollTop = 0;
    if (column?.parentElement) column.parentElement.scrollTop = 0;
  };
  const focusStory = (story: Story) => {
    setFocus({ ids: story.refs.map(p => p.id), title: story.finding?.headline || story.lead.title });
    composer.current?.focus();
  };
  const ask = (items: ForumItem[]) => {
    showStart();
    if (explains.test(question.trim())) {
      setExplaining(true);
      setQuestion('');
      setPickThread(false);
      return;
    }
    const prompt = question.trim() || prompts[page?.community ? 'community' : view];
    if (redactPost(prompt) !== prompt) {
      setNotice('Remove private details from your question first.');
      return;
    }
    setAsked(question.trim());
    setAnswerIds(items.map(row => row.id));
    setExplaining(false);
    setQuestion('');
    setPickThread(false);
    setNotice('');
    summary.start({ mode: 'summary', ...citedJob(items, page), question: prompt });
  };
  const startReply = (item: ForumItem, assisted: boolean) => {
    if (!findings.length) stop();
    const ids = [item.id, ...all.filter(p => p.thread === item.thread && p.id !== item.id).slice(0, 3).map(p => p.id)];
    setReply({ item, assisted, body: replyDrafts.current.get(item.id) ?? '', ids });
  };
  const changeView = (mode: ForumView) => {
    stop();
    setExplaining(false);
    setSettings(false);
    setAsked('');
    setPickThread(false);
    setQuestion('');
    setQuery('');
    setUnread(false);
    setView(mode);
  };

  const byline = (item: ForumItem) => (
    <div className="wf-brief-byline">
      <span className="wf-forum-avatar" aria-hidden="true">{Array.from(item.author)[0]?.toUpperCase()}</span>
      <span>{item.author} {item.kind === 'community' ? 'in ' + item.forum : why(item)}</span>
      <time dateTime={new Date(item.time * 1000).toISOString()}>{fmt.format(item.time * 1000)}</time>
    </div>
  );

  const row = (item: ForumItem) => (
    <div className="wf-forum-row" key={item.id} data-kind={item.kind}>
      <span className="wf-forum-avatar" aria-hidden="true">{Array.from(item.author)[0]?.toUpperCase()}</span>
      <div>
        <div className="wf-forum-byline"><span><strong>{item.author}</strong> {why(item)}</span>
          <time dateTime={new Date(item.time * 1000).toISOString()}>{fmt.format(item.time * 1000)}</time></div>
        <a className="wf-forum-subject" onClick={openPost} href={forumLink(item.url)} target="_blank" rel="noopener noreferrer">{item.title}</a>
        <p className="wf-forum-secondary">{item.forum}{item.unread && ' · Unread'}{item.accepted && ' · Accepted answer'}</p>
        {item.excerpt && <p>{item.excerpt}</p>}
        <div className="wf-forum-links">
          {!item.public && <a onClick={openPost} href={forumLink(item.url)} target="_blank" rel="noopener noreferrer">Open in forum</a>}
          {item.original && <a href={forumLink(item.original)} target="_blank" rel="noopener noreferrer">Your quoted post</a>}
          {features.replies && item.canReply && item.public && <>
            <button type="button" className="wf-btn wf-btn-sm" onClick={() => startReply(item, false)}>Reply</button>
            {features.assist && !!item.excerpt && <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined"
              aria-description="Uses AI and counts toward your usage." onClick={() => startReply(item, true)}>Draft reply with AI</button>}
          </>}
        </div>
      </div>
    </div>
  );

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 5 ? 'Hi' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const working = summary.busy || !!summary.challenge;
  const topic = query ? ' about “' + query + '”' : '';
  const canAsk = features.assist && sources.length > 0;
  return (
    <section className="wf-member wf-brief-page" aria-label="Forum briefing">
      <header className="wf-chat-header wf-brief-nav">
        <button type="button" className="wf-icon-btn wf-header-menu-btn" aria-label="Open chat history" aria-haspopup="dialog" onClick={onOpenNavigation}>
          <Icon name="sidebar" />
        </button>
        <button type="button" className="wf-btn wf-brief-back" onClick={onClose}><Icon name="chat" /> Back to chat</button>
        <button type="button" className="wf-btn" disabled={!page || loading || saving || working}
          aria-expanded={settings} onClick={() => { showStart(); setSettings(!settings); }}><Icon name="sliders" />Interests</button>
        <button type="button" aria-label="Refresh" className="wf-icon-btn" disabled={settings || working || saving || loading}
          onClick={() => void refresh()}><Icon name="refresh" /></button>
      </header>
      <div className="wf-brief-scroll" ref={scroll}>
        <div className="wf-brief-column">
          <div className="wf-brief-date">
            <span><Icon name={hour >= 18 || hour < 5 ? 'moon' : 'sun'} size={18} />{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
            {edition && !tab && !settings ? <button type="button" className="wf-btn wf-btn-sm wf-why-toggle" aria-expanded={explaining}
              onClick={() => setExplaining(!explaining)}>Why these posts? <Icon name="chevronDown" size={15}/></button>
              : <span><Icon name="lock" size={14} /> Private briefing</span>}
          </div>
          <div className="wf-brief-title">
            <h1 tabIndex={-1} ref={heading}>{settings ? 'Your interests' : <>{greeting}, <bdi>{userName}</bdi></>}</h1>
            {!settings && !tab && (
              <div className="wf-forum-options">
                <select aria-label="Briefing focus" value={view} disabled={working || saving} onChange={e => changeView(e.target.value as ForumView)}>
                  <option value="catchup">My interests</option>
                  <option value="replies">Replies to me</option>
                  <option value="waiting">Unanswered</option>
                </select>
                <select aria-label="Activity period" value={period} disabled={working || saving} onChange={e => setPeriod(e.target.value as ForumPeriod)}>
                  <option value="day">Last 24 hours</option><option value="week">Last 7 days</option>
                  {(page?.preferences.caughtUp || period === 'since') ? <option value="since">Since last catch-up</option> : null}
                </select>
              </div>
            )}
          </div>
          {settings && page ? <TopicEditor value={page.preferences} inferred={page.inferred ?? []} busy={saving} onSave={prefs => void save(prefs)}
            onCancel={() => setSettings(false)} /> : <>
            {notice && <p className="wf-forum-status" role="status">{notice}</p>}
            {page && !tab && <>
              {!edition && <div className="wf-brief-reasons">
                <button type="button" className="wf-btn wf-btn-sm" aria-expanded={explaining}
                  onClick={() => setExplaining(!explaining)}>Why these posts? <Icon name="chevronDown" size={16} /></button>
                {!edition && view === 'catchup' && !query && !unread && !page.preferences.news &&
                  <button type="button" className="wf-btn wf-btn-sm" disabled={working || saving}
                    aria-label={articles ? 'Hide articles' : 'Include matching articles'}
                    aria-pressed={articles} onClick={() => {
                      retain.current = citations.length ? visible : [];
                      rankNext.current = !articles;
                      setArticles(!articles);
                    }}>
                    <Icon name={articles ? 'check' : 'plus'} size={15} />{articles ? 'Hide articles' : <><span>Include </span><span>matching </span><span>articles</span></>}
                  </button>}
              </div>}
              {edition && page.preferences.legacyOff && <div className="wf-reader-notice">
                Your previous article setting is off.
                <button type="button" className="wf-btn wf-btn-sm" disabled={working || saving}
                  onClick={() => void save({ ...page.preferences, news: true, tutorials: true, alerts: false })}>Turn on news and tutorials</button>
                <button type="button" className="wf-btn wf-btn-sm" disabled={working || saving}
                  onClick={() => void save(page.preferences)}>Keep off</button>
              </div>}
              {explaining && <section className="wf-brief-context" aria-label="How your briefing was selected" aria-live="polite">
                <h2>How these posts were picked</h2>
                <p>{page.community ? 'No personal updates matched. These are recent public discussions from the wider forum.'
                  : view === 'replies' ? 'These posts mention you, quote you or come from discussions you took part in.'
                  : view === 'waiting' ? 'These are questions you started that have no replies yet.'
                  : 'Replies to you come first, followed by discussions you watch or topics that match your interests.'}</p>
                {shown.length > 0 && <p>{visible.length} public {visible.length === 1 ? 'post' : 'posts'} from {shown.length === 1 ? 'one discussion.' : shown.length + ' separate discussions. They may cover different issues.'}</p>}
                {shown.map(p => <div key={p.thread}>
                  <a href={forumLink(p.url)} target="_blank" rel="noopener noreferrer">{p.title}</a>
                  <p>{p.match ? <>{priority[p.kind] < 3 && p.author + ' ' + why(p) + '. '}{p.match.topic} · {basis[p.match.basis]}</> : p.author + ' ' + why(p)}</p>
                </div>)}
                {page.inferred?.length ? <p>Suggested interests include {page.inferred.map(i => i.topic).join(', ')}. Open Interests to follow or mute them.</p> : null}
                <p>Short reactions are left out. This explanation doesn’t use your AI allowance.</p>
              </section>}
              {page.community && !!groups.length && !explaining && <p className="wf-forum-secondary">No personal updates this week. Here’s what’s happening around WindowsForum.</p>}
              {!edition && page.articles && !query && !unread && view === 'catchup' && !all.some(p => p.article) &&
                <p className="wf-forum-secondary">No articles matched. Choose a topic in Interests to narrow the search.</p>}
              {!edition && page.articles && view === 'catchup' && !!additions.length && <section className="wf-brief-context wf-matched-news" aria-label="Matching articles">
                <h2>Matching articles</h2>
                {additions.map(p => <div key={p.thread}>
                  <h3><a href={forumLink(p.url)} target="_blank" rel="noopener noreferrer" onClick={openPost}>{p.title}</a></h3>
                  <p>{p.forum}{p.match && ' · ' + p.match.topic}</p>
                </div>)}
              </section>}
            </>}
            {edition && !pickThread && <>
              {asked && !tab && <p className="wf-brief-question">{asked}</p>}
              {summary.busy && <p role="status" className="wf-brief-progress">Preparing your briefing…</p>}
              {summary.challenge && <ForumPostVerification onToken={summary.verify} />}
              {summary.error && <p role="status">{summary.error}</p>}
              <EditionReader edition={edition} stories={stories} tab={tab} explicit={!!answerIds.length} onTab={next => { showStart(); setTab(next); }}
                working={working} features={features} byline={byline} onAsk={focusStory} onReply={p => startReply(p, true)}
                onGenerated={onGenerated} onChat={onChat}/>
            </>}
            {page && canAsk && (!edition || pickThread) && <>
              {summary.challenge && <ForumPostVerification onToken={summary.verify} />}
              {summary.error && <p role="status">{summary.error}</p>}
              {pickThread ? (
                <div className="wf-forum-settings"><strong>Which discussion should AI summarize?</strong>
                  {byThread.map(item => <button key={item.thread} className="wf-btn wf-btn-outlined" type="button"
                    onClick={() => {
                      const thread = all.filter(p => p.thread === item.thread).slice(0, 6);
                      if (edition) setFocus({ ids: thread.map(p => p.id), title: item.title });
                      ask(thread);
                    }}>{item.title}</button>)}
                  <button type="button" className="wf-btn" onClick={() => setPickThread(false)}>Cancel</button>
                </div>
              ) : findings.length ? (
                <section className="wf-forum-brief" aria-label="AI briefing" aria-live="polite">
                  {asked && <p className="wf-brief-question">{asked}</p>}
                  {findings.map((finding, i) => {
                    const refs = finding.ids.map(id => all.find(p => p.id === id)).filter((p): p is ForumItem => !!p);
                    if (refs.length !== finding.ids.length) return null;
                    const target = refs[0];
                    const originalQuestion = !finding.headline && finding.kind === 'follow_up'
                      && target.excerpt.match(/^[^?!.\n]{6,89}\?/u)?.[0];
                    // Keep each person's own words next to their source when comparing
                    // experiences. A custom question still gets a direct answer.
                    const compare = !asked && (finding.kind === 'agreement' || finding.kind === 'conflict');
                    const context = !asked && originalQuestion && refs.length > 1;
                    const voices = compare ? refs.slice(0, 2) : context ? refs.slice(1, 3) : [];
                    const cite = (source: ForumItem) => (
                      <a key={source.id} href={forumLink(source.url)} onClick={openCitation}
                        title={source.title} target="_blank" rel="noopener noreferrer">
                        <span aria-hidden="true">{citations.indexOf(source.id) + 1}</span>
                        {context && source === target ? source.title : <>{source.author} <span className="wf-sr-only">· {source.title}</span></>}
                        <Icon name="external" size={12} />
                      </a>
                    );
                    return <article key={i} className="wf-finding" data-kind={finding.kind}>
                      {byline(target)}
                      <h2>{finding.headline || originalQuestion || findingLabels[finding.kind]}</h2>
                      {context && <div className="wf-forum-links">{cite(target)}</div>}
                      {voices.length ? voices.map(source => (
                        <div key={source.id} className="wf-brief-voice">
                          {cite(source)}<q>{source.excerpt}</q>
                        </div>
                      )) : <p>{finding.text}</p>}
                      <div className="wf-forum-links">
                        {refs.slice(context ? 3 : voices.length).map(cite)}
                        {finding.kind === 'follow_up' && target.canReply && features.replies &&
                          <button type="button" className="wf-btn wf-btn-contained"
                            onClick={() => startReply(target, true)}><Icon name="compose" size={16} />Draft a reply to {target.author} with AI</button>}
                      </div>
                    </article>;
                  })}
                </section>
              ) : view === 'catchup' || working ? (
                <div className="wf-brief-digest" role="status">
                  {summary.busy && <strong>Preparing your briefing…</strong>}
                  {shown.map((s, i) => <article className="wf-finding" key={s.id}>
                    {byline(s)}
                    <h2><a href={forumLink(s.url)} onClick={openPost} target="_blank" rel="noopener noreferrer">{s.title}</a></h2>
                    {i === 0 && <p>{s.excerpt}</p>}
                  </article>)}
                </div>
              ) : null}
            </>}
            {!tab && <>
            {page?.needsVerification && <a href="/account/security" target="_blank" rel="noopener noreferrer">
              Set up two-step verification or a passkey to post</a>}
            <div aria-live="polite" className="wf-forum-status">
              {loading ? 'Checking recent discussions…' : page && !groups.length ? (
                view === 'catchup' ? 'No matching updates. Choose Interests or explore public forums.'
                  : view === 'waiting' ? 'No unanswered questions found for this period.' : 'No matching replies found for this period.'
              ) : null}
            </div>
            {page && !groups.length && <a href="/forums/" target="_blank" rel="noopener noreferrer">Explore public forums</a>}
            <details className="wf-brief-evidence" key={view + query + period}
              open={(!canAsk || view !== 'catchup' || !groups.length) && !findings.length}>
              <summary>{groups.length ? 'Sources · ' + groups.length + (groups.length === 1 ? ' discussion' : ' discussions') : 'Find a topic'}{topic}</summary>
              <form className="wf-forum-search" onSubmit={e => {
                e.preventDefault();
                setQuery(new FormData(e.currentTarget).get('topic')?.toString().trim() ?? '');
              }}>
                <input type="search" name="topic" defaultValue={query} placeholder="Topic or member" aria-label="Filter forum activity" maxLength={80} />
                <button className="wf-btn wf-btn-sm" type="submit" disabled={working}>Filter</button>
                {view !== 'waiting' && <label><input type="checkbox" checked={unread} disabled={working}
                  onChange={e => setUnread(e.target.checked)} /> Unread only</label>}
              </form>
              {groups.map(([first, ...rest]) => (
                <section key={first.thread} className="wf-forum-group" aria-label={first.title}>
                  {row(first)}
                  {rest.length > 0 && <details><summary>{rest.length} more in this discussion · {
                    [...new Set(rest.map(p => p.author))].slice(0, 3).join(', ')
                  }{rest.length > 3 && '…'}</summary>{rest.map(row)}</details>}
                </section>
              ))}
              {page?.partial && <p className="wf-forum-secondary">Some older activity may be missing.</p>}
              {page?.cursor && <button type="button" className="wf-btn" disabled={loading || working} onClick={() => void refresh(page.cursor ?? undefined)}>Load more</button>}
              {page && view === 'catchup' && !page.community && !page.cursor && !page.partial && !unread && !query && !!page.items.length &&
                <button type="button" className="wf-btn" disabled={saving || working} onClick={() => void save()}>Remember this catch-up</button>}
            </details>
            </>}
          </>}
          {settings && notice && <p role="status">{notice}</p>}
        </div>
      </div>
      {canAsk && !settings && !pickThread && !tab && (
        <div className="wf-brief-composer">
          <form className="wf-composer-shell" onSubmit={e => { e.preventDefault(); if (!working && (!findings.length || question.trim())) ask(selected); }}>
            {focus && <div className="wf-story-focus"><span>{focus.title}</span>
              <button type="button" className="wf-icon-btn" aria-label="Ask about the full briefing" onClick={() => setFocus(undefined)}><Icon name="close" size={15}/></button>
            </div>}
            <textarea ref={composer} className="wf-composer-textarea" aria-label="Ask about these discussions" rows={2} maxLength={240} value={question} disabled={working}
              onChange={e => { setQuestion(e.target.value); setNotice(''); }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={working ? 'Reading the discussions…' : findings.length ? 'Ask a follow-up…' : 'Ask about these posts…'} />
            <div>
              {byThread.length > 1 && <button type="button" className="wf-btn wf-btn-sm" disabled={working}
                onClick={() => { showStart(); setPickThread(true); }}>
                <Icon name="filter" size={16} /> Focus on one thread
              </button>}
              {working ? <button type="button" className="wf-btn" onClick={stop}>Stop AI</button>
                : <button type="submit" className="wf-send-btn wf-brief-send" disabled={!!findings.length && !question.trim()}
                    aria-label={question.trim() || findings.length ? 'Ask AI' : 'Create briefing'}>
                    {!question.trim() && !findings.length && 'Create briefing'}<Icon name="arrowUp" size={20} />
                  </button>}
            </div>
          </form>
            <p className="wf-composer-caption">Each AI summary uses up to 6 public posts and counts toward usage.</p>
        </div>
      )}
      {reply && features.replies && (
        <ForumPublisher initial={{ title: reply.item.title, body: reply.body }} reply={reply.item}
          assisted={reply.assisted} contextIds={reply.ids} mayAssist={features.assist && !!reply.item.excerpt}
          onBack={draft => { replyDrafts.current.set(reply.item.id, draft.body); setReply(undefined); }}
          onClose={() => setReply(undefined)} onGenerated={onGenerated} />
      )}
    </section>
  );
}
