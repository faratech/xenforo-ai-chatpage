import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ENV } from '../config/env';
import { ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import type { ForumEdition, ForumFeatures, ForumItem, LibraryAction, LibraryState, LibraryTab } from '../services/memberForum';
import { evidenceFor, isNew, primaryAction, sourceName, type Story } from './briefingSelection';
import type { Panel, Tool } from './StoryTools';
import { forumLink, forumNotice } from './forumCommon';
import { Icon } from './icons';

const StoryTools = lazy(() => import('./StoryTools'));
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const changes = { answer: 'Answer accepted', correction: 'Advice corrected', edited: 'Updated', reply: 'New reply', question: 'New question', seen: 'Previously seen', coverage: 'New coverage' };

export interface ReaderProps {
  edition: ForumEdition;
  stories: Story[];
  features: ForumFeatures;
  explicit: boolean;
  working: boolean;
  tab: LibraryTab | null;
  onTab: (tab: LibraryTab | null) => void;
  onChat?: (draft: string) => void;
  onAsk: (story: Story) => void;
  onGenerated: () => void;
  onReply: (item: ForumItem) => void;
  byline: (item: ForumItem) => React.ReactNode;
}

function useViewed(ref: React.RefObject<HTMLDivElement | null>, enabled: boolean, stories: Story[]) {
  const stamped = useRef(new Set<string>());
  const signature = stories.map(s => s.lead.revision).join();
  useEffect(() => {
    const root = ref.current;
    if (!enabled || !root || typeof IntersectionObserver === 'undefined') return;
    // Record a checkpoint only once a headline has actually been on screen
    // in the foreground. This endpoint never sets a XenForo read marker.
    const controller = new AbortController();
    const timers = new Map<Element, number>();
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const el = entry.target;
        clearTimeout(timers.get(el));
        if (entry.intersectionRatio < .55 || document.hidden) return;
        const story = stories.find(s => s.lead.id === Number(el.getAttribute('data-visible-post')));
        const item = story?.lead;
        if (!item || stamped.current.has(item.revision) || item.change === 'seen') return;
        timers.set(el, window.setTimeout(() => {
          if (document.hidden || !el.isConnected || stamped.current.has(item.revision)) return;
          stamped.current.add(item.revision);
          const related = story.refs.filter(p => p.linkedTo === item.id).slice(0, 5);
          void ChatAPI.memberForum('updateBriefing', { operation: 'seen', items: [item, ...related].map(p => evidenceFor(p)) }, controller.signal)
            .catch(() => stamped.current.delete(item.revision));
        }, 850));
      });
    }, { threshold: [.55] });
    root.querySelectorAll('[data-visible-post]').forEach(el => observer.observe(el));
    return () => {
      observer.disconnect();
      timers.forEach(timer => window.clearTimeout(timer));
      controller.abort();
    };
  }, [ref, enabled, signature, stories]);
}

function Recap({ stories }: { stories: Story[] }) {
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const current = useRef<{ controller: AbortController; stop?: () => void } | null>(null);
  const cancel = useCallback(() => {
    current.current?.controller.abort();
    current.current?.stop?.();
    current.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);
  const play = async () => {
    if (current.current) { cancel(); setPlaying(false); return; }
    const job: { controller: AbortController; stop?: () => void } = { controller: new AbortController() };
    current.current = job;
    setPlaying(true);
    setError('');
    try {
      const refs = [...new Set(stories.flatMap(s => s.refs))].slice(0, 6);
      const [{ AudioService }, checked] = await Promise.all([import('../services/speech'),
        ChatAPI.memberForum('verifyBriefing', { items: refs.map(p => evidenceFor(p)) }, job.controller.signal)]);
      if (job.controller.signal.aborted || !checked.valid) return;
      const text = stories.slice(0, 3).map(({ lead, finding }) => [
        finding?.headline || lead.title, finding?.text || lead.excerpt.slice(0, 210),
      ].join('. ')).join('\n\n');
      job.stop = () => AudioService.stop();
      await AudioService.playTTS(text.slice(0, 1100), undefined, true);
    } catch {
      if (!job.controller.signal.aborted) setError('Audio is unavailable. Refresh to check the sources.');
    } finally {
      if (current.current === job) { current.current = null; setPlaying(false); }
    }
  };
  return <>
    <button type="button" className="wf-btn wf-btn-sm" aria-pressed={playing} onClick={() => void play()} title="Uses your speech allowance">
      <Icon name={playing ? 'stop' : 'volume'} size={16}/>{playing ? 'Stop audio' : 'Listen'}
    </button>
    {error && <span role="status">{error}</span>}
  </>;
}

type Update = (action: LibraryAction, confirmation?: string, undo?: LibraryAction) => void;
function LibraryView({ tab, state, update, busy }: {
  tab: LibraryTab; state: LibraryState; update: Update; busy: boolean;
}) {
  const [rows, setRows] = useState<ForumItem[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const ctl = new AbortController();
    void ChatAPI.memberForum('getBriefingLibrary', { bucket: tab }, ctl.signal).then(result => {
      if (!ctl.signal.aborted) setRows(result.items.filter(row => row.public && !!forumLink(row.url)));
    }).catch(e => { if (!ctl.signal.aborted) setError(forumNotice(e)); });
    return () => ctl.abort();
  }, [tab]);
  if (!rows) return <p role="status">{error || 'Checking current access…'}</p>;
  const displayed = rows.filter(row => state[tab].includes(row.thread));
  const tracking = tab === 'tracked';
  const absent = state[tab].filter(id => !displayed.some(row => row.thread === id));
  return <section className="wf-reader-library">
    <h2>{tracking ? 'Issues you follow' : 'Saved for later'}</h2>
    <p className="wf-forum-secondary">{tracking ? 'Updates appear on your next visit. Following an issue here does not change forum notifications.' :
      'Saved links reopen the current public post. Private summaries are never saved here.'} Links expire after one year.</p>
    {!displayed.length && !absent.length && <p>{tracking ? 'Choose Follow on a story to track it.' : 'Use the bookmark on a story to save it.'}</p>}
    {displayed.map(p => <article key={p.thread}>
      <div className="wf-forum-secondary">{p.issue || sourceName(p)} · {date.format(p.time * 1000)}{p.change && ' · ' + changes[p.change]}</div>
      <a href={forumLink(p.url)} target="_blank" rel="noopener noreferrer">{p.title}</a>
      <p>{p.excerpt.slice(0, 300)}</p>
      {p.related?.map(ref => <a key={ref.url} href={forumLink(ref.url)} target="_blank" rel="noopener noreferrer">{ref.title}</a>)}
      <button className="wf-btn wf-btn-sm" disabled={busy} onClick={() => update({ operation: 'remove', bucket: tab, target: p.thread },
        tracking ? 'Stopped following' : 'Removed from saved')}>{tracking ? 'Unfollow' : 'Remove'}</button>
    </article>)}
    {absent.map(id => <div key={id}>Source no longer available. <button className="wf-btn" disabled={busy}
      onClick={() => update({ operation: 'remove', bucket: tab, target: id })}>Remove</button></div>)}
  </section>;
}

function StoryCard({ story, features, edition, byline, onChat, onGenerated, onReply, onAsk, working, state, update, busy }: ReaderProps & {
  story: Story; state: LibraryState; update: Update; busy: boolean;
}) {
  const { lead, refs, finding } = story;
  const [panel, setPanel] = useState<Panel>();
  const [more, setMore] = useState(false);
  const [voted, setVoted] = useState(false);
  const previous = useRef<HTMLElement | null>(null);
  const open = (tool: Tool, source?: ForumItem) => {
    previous.current = document.activeElement as HTMLElement;
    reportClientEvent('source_opened', { outcome: 'briefing_' + tool });
    setPanel({ tool, story, source });
  };
  const close = () => { setPanel(undefined); previous.current?.focus({ preventScroll: true }); };
  const flags = edition.features;
  const guide = refs.find(p => p.type === 'tutorials');
  const known = flags.builds && refs.some(p => p.codes?.some(code => /^KB\d+$/.test(code)));
  const reply = features.replies && features.assist;
  const linked = refs.filter(p => p.linkedTo === lead.id);
  const stored = state.saved.includes(lead.thread);
  const following = state.tracked.includes(lead.thread);
  const less = lead.category && state.less.includes(lead.category);
  const mark = [evidenceFor(lead)];
  const follow = (issue?: string) => update({ operation: 'track', items: mark, issue }, issue ? 'Following ' + issue : 'Following this discussion',
    { operation: 'remove', bucket: 'tracked', target: lead.thread });
  const primary = primaryAction(story, reply, flags.builds);
  const headline = finding?.headline || (primary === 'reply' && lead.excerpt.match(/^[^?!.\n]{6,89}\?/u)?.[0]) || lead.title;
  const action = {
    reply: 'Draft a reply to ' + lead.author + ' with AI', build: 'Compare builds',
    setting: guide?.why?.includes('Listen to this device') ? 'Show the monitoring setting' : 'Show the guide',
    compare: 'Compare sources', read: 'Read the source',
  };
  return <article className="wf-finding wf-story" data-kind={finding?.kind}>
    <div className="wf-story-top">
      <button type="button" className="wf-story-origin" title={lead.title} aria-description="Open the source passage" onClick={() => open('passage', lead)}>
      {lead.article ? <div className="wf-brief-byline"><span className="wf-story-type">{sourceName(lead)}</span>
        <time>{date.format(lead.time * 1000)}</time></div> : byline(lead)}
      <Icon name="chevronDown" size={14} /></button>
      {flags.library && <button className="wf-icon-btn" aria-pressed={stored} disabled={busy} title={stored ? 'Remove saved story' : 'Save story'}
        aria-label={stored ? 'Remove saved story' : 'Save story'} onClick={() => stored
          ? update({ operation: 'remove', bucket: 'saved', target: lead.thread }, 'Removed from saved')
          : update({ operation: 'save', items: [lead, ...refs.filter(p => p.id !== lead.id)].slice(0, 6).map(p => evidenceFor(p)) },
            'Saved for later', { operation: 'remove', bucket: 'saved', target: lead.thread })}>
        <Icon name="bookmark" size={19} style={stored ? { fill: 'currentColor' } : undefined} />
      </button>}
    </div>
    {lead.change && <span className="wf-story-change">{changes[lead.change]}</span>}
    <h2 data-visible-post={lead.id}>{headline}</h2>
    <p>{finding?.text ?? lead.excerpt.slice(0, 320)}</p>
    {finding?.why && <p className="wf-story-why">{finding.why}</p>}
    <div className="wf-story-actions">
      <button className="wf-btn wf-btn-contained" type="button" disabled={working} onClick={() => {
        if (primary === 'reply') onReply(lead);
        else if (primary === 'setting') open('passage', guide);
        else if (primary === 'read') open('passage', lead);
        else open(primary);
      }}>{action[primary]}</button>
      {features.assist && <button className="wf-btn wf-btn-sm" type="button" disabled={working} onClick={() => onAsk(story)}>
        <Icon name="chat" size={15}/>Ask about this
      </button>}
      <button type="button" className="wf-icon-btn" aria-label="More story actions" aria-expanded={more} onClick={() => setMore(!more)}>
        <Icon name="more"/>
      </button>
    </div>
    {more && <div className="wf-more-story">
      {voted ? <span role="status">Feedback recorded</span> : <>
        <button className="wf-btn wf-btn-sm" onClick={() => {
          reportClientEvent('message_feedback', { outcome: 'briefing_helpful' }); setVoted(true);
        }}><Icon name="thumbUp" size={15}/>Helpful</button>
        <button className="wf-btn wf-btn-sm" onClick={() => {
          reportClientEvent('message_feedback', { outcome: 'briefing_wrong_match' }); setVoted(true);
        }}><Icon name="thumbDown" size={15}/>Wrong match</button>
      </>}
      {refs.length > 1 && primary !== 'compare' && <button className="wf-btn wf-btn-sm" onClick={() => open('compare')}>Compare evidence</button>}
      {known && primary !== 'build' && <button className="wf-btn wf-btn-sm" onClick={() => open('build')}>Compare builds</button>}
      {flags.research && features.assist && <button className="wf-btn wf-btn-sm" disabled={working} onClick={() => open('research')}>Research in depth</button>}
      {onChat && <button className="wf-btn wf-btn-sm" onClick={() => open('handoff')}>Continue in chat</button>}
      {flags.library && <>
        {following ? <button className="wf-btn wf-btn-sm" disabled={busy} onClick={() => update({ operation: 'remove', bucket: 'tracked', target: lead.thread }, 'Stopped following')}>Unfollow</button>
          : <>
            <button className="wf-btn wf-btn-sm" disabled={busy} onClick={() => follow()}>Follow discussion</button>
            {lead.codes?.filter(code => /^(?:KB|0X|\d{5}\.)/.test(code)).slice(0, 4).map(code =>
              <button key={code} className="wf-btn wf-btn-sm" disabled={busy} onClick={() => follow(code)}>Track {code}</button>)}
          </>}
        {lead.category && <button className="wf-btn wf-btn-sm" disabled={busy} onClick={() => {
          const remove = { operation: 'remove', bucket: 'less', target: lead.category! } as const;
          if (less) update(remove, 'Restored topic');
          else update({ operation: 'less', items: mark }, 'Less like this for 90 days', remove);
        }}>{less ? 'Restore topic' : 'Less like this'}</button>}
        <button className="wf-btn wf-btn-sm" disabled={busy} onClick={() => update({ operation: 'dismiss', items: mark },
          'Dismissed until this story changes', { operation: 'remove', bucket: 'dismissed', target: lead.thread })}>Dismiss</button>
      </>}
    </div>}
    {linked.map(item => <button type="button" key={item.id} className="wf-connection" onClick={() => open('passage', item)}>
      <span>{sourceName(item)} · {date.format(item.time * 1000)}</span>
      <strong>{item.title}</strong>
      <span>{item.why}</span><Icon name="chevronDown" size={18}/>
    </button>)}
    <div className="wf-cited-sources">
      {refs.filter(p => p !== lead && !linked.includes(p)).map(p => <button key={p.id} type="button" title={p.title}
        onClick={() => open('passage', p)}>{p.article ? sourceName(p) : p.author}<Icon name="chevronDown" size={13}/></button>)}
    </div>
    {panel && <Suspense fallback={<p role="status">Opening details…</p>}>
      <StoryTools key={panel.tool + (panel.source?.id || '')} {...panel} onGenerated={onGenerated} onClose={close} onChat={onChat}/>
    </Suspense>}
  </article>;
}

export function EditionReader(props: ReaderProps) {
  const { edition, stories, working, tab, onTab } = props;
  const [state, setState] = useState(edition.library);
  const [removed, setRemoved] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [clear, setClear] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: LibraryAction }>();
  const [changesOnly, setChangesOnly] = useState(false);
  const [showSeen, setShowSeen] = useState(false);
  const active = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const fresh = stories.filter(story => isNew(story.lead)).length;
  const repeated = props.explicit ? 0 : stories.filter(s => s.lead.change === 'seen').length;
  const visible = stories.filter(story => (!changesOnly || isNew(story.lead)) && !removed.includes(story.lead.thread)
    && (showSeen || !repeated || story.lead.change !== 'seen'));
  useViewed(root, !tab && !working && edition.features.library, visible);
  useEffect(() => () => active.current?.abort(), []);
  const update: Update = async (action, confirmation, undo) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    try {
      const next = await ChatAPI.memberForum('updateBriefing', action, ctl.signal);
      if (ctl.signal.aborted) return;
      if (action.operation === 'dismiss') {
        const ids = action.items.map(p => p.id);
        setRemoved(old => [...old, ...stories.filter(s => ids.includes(s.lead.id)).map(s => s.lead.thread)]);
      } else if (action.operation === 'remove' && action.bucket === 'dismissed') {
        setRemoved(old => old.filter(id => id !== action.target));
      } else if (action.operation === 'clear') {
        setRemoved([]);
        setClear(false);
      }
      setState(next.library);
      setNotice({ text: confirmation ?? 'Undone', undo });
    } catch (e) {
      if (!ctl.signal.aborted) setNotice({ text: forumNotice(e) });
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
      active.current = null;
    }
  };
  const recapKey = visible.map(s => s.lead.revision + (s.finding?.text ?? '')).join();
  return <div className="wf-edition" ref={root}>
    <div className="wf-edition-nav">
      {edition.features.library && <div role="group" aria-label="Briefing views">
        {([null, 'saved', 'tracked'] as const).map(key =>
          <button type="button" key={key || 'edition'} className="wf-btn wf-btn-sm" aria-pressed={tab === key} disabled={working}
            onClick={() => { setClear(false); onTab(key); setNotice(undefined); }}>
            {key === 'saved' ? 'Saved' : key === 'tracked' ? 'Following' : 'Briefing'}
          </button>)}
      </div>}
      {!tab && !!visible.length && !working && ENV.ENABLE_VOICE && edition.features.audio &&
        <Recap key={recapKey} stories={visible}/>}
    </div>
    {notice && <div className="wf-reader-notice" role="status">{notice.text}
      {notice.undo && <button type="button" disabled={busy} className="wf-btn wf-btn-sm" onClick={() => update(notice.undo!)}>Undo</button>}
    </div>}
    {tab ? <>
      <LibraryView key={tab} tab={tab} state={state} busy={busy} update={update}/>
      {clear ? <div className="wf-reader-notice">
        Clear saved stories, follows, feedback and visit history? Your topic settings will stay.
        <button type="button" disabled={busy} className="wf-btn" onClick={() => update({ operation: 'clear' }, 'Briefing history cleared')}>Clear all</button>
        <button type="button" className="wf-btn" onClick={() => setClear(false)}>Cancel</button>
      </div> : <button type="button" className="wf-btn wf-btn-sm" onClick={() => setClear(true)}>Clear briefing data</button>}
    </> : <>
      {(fresh > 0 || changesOnly) && <button className="wf-btn wf-btn-sm wf-delta" aria-pressed={changesOnly}
        onClick={() => setChangesOnly(!changesOnly)}>{changesOnly ? 'Show full briefing' : fresh + (fresh === 1 ? ' change' : ' changes') + ' since your last visit'}</button>}
      {!visible.length && !!stories.length && <p>{repeated && !showSeen ? 'You’re caught up. No new changes in these discussions.' : 'No more stories in this view.'}</p>}
      <section className="wf-forum-brief" aria-label="AI briefing" aria-live="polite">
        {visible.map(story => <StoryCard key={story.lead.revision + (story.finding?.headline ?? '')}
          {...props} story={story} state={state} busy={busy} update={update}/>)}
      </section>
      {!!repeated && !changesOnly && <button type="button" className="wf-btn wf-btn-sm" onClick={() => setShowSeen(!showSeen)}>
        {showSeen ? 'Hide previously seen' : 'Review previously seen (' + repeated + ')'}
      </button>}
    </>}
  </div>;
}
