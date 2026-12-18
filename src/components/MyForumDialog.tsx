import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import { findingLabels } from '../services/memberForum';
import { redactPost } from '../services/forumDraft';
import type { ForumFeatures, ForumIntent, ForumItem, ForumPage, ForumPeriod, ForumPreferences, ForumView } from '../services/memberForum';
import { NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeTextField } from './NativeDialog';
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
}

const priority = { quote: 0, mention: 0, own: 1, waiting: 1, joined: 2, thread: 2, forum: 3, following: 3, topic: 4, search: 4, news: 5, community: 6 };
const openPost = () => reportClientEvent('source_opened', { outcome: 'my_forum_post' });
const openCitation = () => reportClientEvent('source_opened', { outcome: 'my_forum_citation' });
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
  const rank = (a: ForumItem, b: ForumItem) =>
    priority[a.kind] - priority[b.kind] || Number(b.unread) - Number(a.unread) || b.time - a.time || b.id - a.id;
  return [...groups.values()].map(group => group.sort(rank)).sort(([a], [b]) => rank(a, b));
}

function TopicEditor({ value, busy, onSave, onCancel }: {
  value: ForumPreferences; busy: boolean;
  onSave: (value: ForumPreferences) => void; onCancel: () => void;
}) {
  const [topics, setTopics] = useState(value.topics.join(', '));
  const [muted, setMuted] = useState(value.muted.join(', '));
  const [news, setNews] = useState(value.news);
  const terms = (text: string) => text.split(',').map(t => t.trim()).filter(Boolean);
  return (
    <div className="wf-forum-settings">
      <h3>Your interests</h3>
      <p>Separate up to 12 topics with commas. We also use your forum watches.</p>
      <NativeTextField label="Topics to follow" placeholder="Windows 11, Wi-Fi, KB5034441" value={topics}
        maxLength={600} disabled={busy} onChange={e => setTopics(e.target.value)} />
      <NativeTextField label="Muted topics" placeholder="Topics to leave out" value={muted}
        maxLength={600} disabled={busy} onChange={e => setMuted(e.target.value)} />
      <label><input type="checkbox" checked={news} disabled={busy} onChange={e => setNews(e.target.checked)} /> Include news and tutorials</label>
      <div className="wf-forum-links">
        <button type="button" className="wf-btn wf-btn-contained" disabled={busy}
          onClick={() => onSave({ ...value, topics: terms(topics), muted: terms(muted), news })}>Save interests</button>
        <button type="button" className="wf-btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="wf-btn" disabled={busy} onClick={() => {
          setTopics(''); setMuted(''); setNews(false);
        }}>Reset topics</button>
      </div>
    </div>
  );
}

const fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const prompts = {
  catchup: 'What changed, where do reports differ, and what needs my answer?',
  replies: 'What are people asking me, and what should I include in a reply?',
  waiting: 'Which details are missing from my unanswered questions?',
};

export function MyForumDialog({ features, userName, initial, cache, onClose, onGenerated }: Props) {
  const opened = useRef(!!initial.briefing);
  const [view, setView] = useState<ForumView>(initial.view === 'write' ? 'replies' : initial.view);
  const [period, setPeriod] = useState<ForumPeriod>(initial.period ?? 'week');
  const [unread, setUnread] = useState(false);
  const [query, setQuery] = useState(initial.query ?? '');
  const [page, setPage] = useState<ForumPage>();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);
  const [pickThread, setPickThread] = useState(!!initial.pickThread);
  const [reply, setReply] = useState<{ item: ForumItem; assisted: boolean; body: string; ids: number[] }>();
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const active = useRef<AbortController | null>(null);
  const evidence = useRef('');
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
      const next = await ChatAPI.memberForum('getForumActivity', { scope: view, period,
        unread: view !== 'waiting' && unread, query, briefing: initial.briefing, ...(cursor && { cursor }) }, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!Array.isArray(next.items) || !next.preferences || next.items.some(item =>
        !Number.isSafeInteger(item.id) || !Number.isSafeInteger(item.thread) || !forumLink(item.url)
        || typeof item.author !== 'string' || !Number.isFinite(item.time) || item.time < 1 || item.time > 4294967295
        || !Object.prototype.hasOwnProperty.call(priority, item.kind))) {
        throw new Error('Invalid forum page');
      }
      // Following a citation can change read flags without changing the evidence.
      // Never issue a second model request on focus or after inspecting a reply.
      const stamp = next.items.map(p => p.revision).join();
      if (cursor || stamp !== evidence.current) stop();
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
  }, [initial.briefing, period, query, stop, unread, view]);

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
      const prefs = changes ? { revision, topics: changes.topics, muted: changes.muted, news: changes.news }
        : { revision, catchUp: true as const, caughtUp: page.snapshot };
      const result = await ChatAPI.memberForum('saveForumPreferences', prefs, ctl.signal);
      if (ctl.signal.aborted) return;
      setPage({ ...page, preferences: result.preferences });
      if (!changes) setPeriod('since');
      setSettings(false);
    } catch (error) {
      if (!ctl.signal.aborted) setNotice(forumNotice(error));
    } finally {
      if (active.current === ctl) { active.current = null; setSaving(false); }
    }
  };

  const groups = groupForumItems(page?.items ?? []);
  const eligible = (item: ForumItem) => item.public && !!item.excerpt;
  const all = groups.flat().filter(eligible);
  const byThread = groups.flatMap(group => group.filter(eligible).slice(0, 1));
  const sources = [...new Set([...byThread, ...all])].slice(0, 6);
  const findings = summary.result && 'findings' in summary.result ? summary.result.findings : [];
  const { start } = summary;
  useEffect(() => {
    if (!page || !opened.current) return;
    opened.current = false;
    if (!features.assist || !sources.length || view !== 'catchup' || period !== 'week' || query) return;
    const key = sources.map(s => s.id + ':' + s.revision).sort().join();
    const prompt = page.community ? 'What stands out in recent public discussions?' : prompts.catchup;
    start({ mode: 'summary', ids: sources.map(s => s.id), question: prompt }, cache && { cache, key });
  }, [cache, features.assist, page, period, query, sources, start, view]);
  const ask = (items: ForumItem[]) => {
    const prompt = question.trim() || prompts[view];
    if (redactPost(prompt) !== prompt) {
      setNotice('Remove private details from your question first.');
      return;
    }
    setAsked(prompt);
    setNotice('');
    summary.start({ mode: 'summary', ids: items.map(item => item.id), question: prompt });
  };
  const startReply = (item: ForumItem, assisted: boolean) => {
    if (!findings.length) stop();
    const ids = [item.id, ...all.filter(p => p.thread === item.thread && p.id !== item.id).slice(0, 3).map(p => p.id)];
    setReply({ item, assisted, body: replyDrafts.current.get(item.id) ?? '', ids });
  };
  const changeView = (mode: ForumView) => {
    stop();
    setSettings(false);
    setPickThread(false);
    setQuestion('');
    setQuery('');
    setUnread(false);
    setView(mode);
  };

  if (reply && features.replies) {
    return <ForumPublisher initial={{ title: reply.item.title, body: reply.body }} reply={reply.item}
      assisted={reply.assisted} contextIds={reply.ids} mayAssist={features.assist && !!reply.item.excerpt}
      onBack={draft => { replyDrafts.current.set(reply.item.id, draft.body); setReply(undefined); }}
      onClose={onClose} onGenerated={onGenerated} />;
  }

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

  const working = summary.busy || !!summary.challenge;
  const topic = query ? ' about “' + query + '”' : '';
  return (
    <NativeDialog open fullWidth className="wf-member" aria-labelledby="wf-member-heading" onClose={onClose}>
      <NativeDialogTitle id="wf-member-heading">Forum briefing<span className="wf-member-name">Private to {userName}</span></NativeDialogTitle>
      <NativeDialogContent className="wf-forum-page" dividers>
        {settings && page ? <TopicEditor value={page.preferences} busy={saving} onSave={prefs => void save(prefs)}
          onCancel={() => setSettings(false)} /> : <>
          {page?.community && !!groups.length && <p className="wf-forum-secondary">No personal updates. Recent community discussions</p>}
          {page && features.assist && sources.length > 0 && <>
            {findings.length ? (
              <section className="wf-forum-brief" aria-label="AI briefing" aria-live="polite">
                {asked && <p className="wf-brief-question">{asked}</p>}
                {findings.map((finding, i) => {
                  const refs = finding.ids.map(id => all.find(p => p.id === id)).filter((p): p is ForumItem => !!p);
                  if (refs.length !== finding.ids.length) return null;
                  const target = refs[0];
                  return <div key={i} className="wf-finding" data-kind={finding.kind}>
                    <h3>{findingLabels[finding.kind]}</h3>
                    <p>{finding.text}</p>
                    <div className="wf-forum-links">
                      {refs.map((source, n) => <a key={source.id} href={forumLink(source.url)} onClick={openCitation}
                        target="_blank" rel="noopener noreferrer">{n + 1}. {source.author} <span className="wf-sr-only">· {source.title}</span>↗</a>)}
                    </div>
                    {finding.kind === 'follow_up' && target.canReply && features.replies &&
                      <button type="button" className="wf-btn wf-btn-outlined"
                        onClick={() => startReply(target, true)}>Draft a reply to {target.author} with AI</button>}
                  </div>;
                })}
              </section>
            ) : <>
              {initial.briefing && <div className="wf-forum-brief" role="status">
                {working && <strong>Preparing your briefing…</strong>}
                {byThread.slice(0, 3).map(s => <div key={s.id}><a href={forumLink(s.url)} target="_blank" rel="noopener noreferrer">{s.title}</a>
                  <p>{s.author} {why(s)}</p></div>)}
              </div>}
              {!working && <div className="wf-ask-forum">
                <NativeTextField label="Ask about these discussions" value={question} placeholder={prompts[view]}
                  onChange={e => { setQuestion(e.target.value); setNotice(''); }} multiline minRows={2} maxLength={240} />
                <div className="wf-forum-links">
                  {!pickThread && <button type="button" className="wf-btn wf-btn-contained" disabled={loading || saving}
                    onClick={() => ask(sources)}>{question.trim() ? 'Ask AI' : 'Create briefing'}</button>}
                  <button type="button" className="wf-btn wf-btn-sm" onClick={() => setPickThread(!pickThread)}>
                    {pickThread ? 'All discussions' : 'Focus on one thread'}</button>
                  <span className="wf-forum-secondary">Uses AI · Up to 6 public posts</span>
                </div>
                {pickThread && (
                  <div className="wf-forum-settings"><strong>Which discussion should AI summarize?</strong>
                    {byThread.map(item => <button key={item.thread} className="wf-btn wf-btn-outlined" type="button"
                      onClick={() => ask(all.filter(p => p.thread === item.thread).slice(0, 6))}>{item.title}</button>)}
                  </div>)}
              </div>}
            </>}
            {summary.challenge && <ForumPostVerification onToken={summary.verify} />}
            {summary.error && <p role="status">{summary.error}</p>}
            {(working || !!findings.length) && <button type="button" className="wf-btn" onClick={stop}>
              {working ? 'Stop AI' : 'Ask another question'}</button>}
          </>}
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
            open={(!features.assist || view !== 'catchup' || !groups.length) && !findings.length}>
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
        {notice && <p role="status">{notice}</p>}
      </NativeDialogContent>
      <NativeDialogActions>
        {!settings && <>
          <button type="button" className="wf-btn" disabled={!page || loading || saving || working}
            onClick={() => { stop(); setSettings(true); }}>Interests</button>
          <button type="button" className="wf-btn" disabled={working || saving || loading} onClick={() => void refresh()}>Refresh</button>
        </>}
        <button type="button" className="wf-btn" onClick={onClose}>Close</button>
      </NativeDialogActions>
    </NativeDialog>
  );
}
