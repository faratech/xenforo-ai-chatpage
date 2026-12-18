import { useCallback, useEffect, useRef, useState } from 'react';
import { ENV } from '../config/env';
import { ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import type { ArticleHead, BriefingFact, BriefingStory, BriefingTune, WrittenBriefing } from '../services/memberForum';
import { checkedBriefing } from './briefingSelection';
import { forumLink } from './forumCommon';
import { Icon } from './icons';

const publicationDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const sections = { news: 'Windows News', tutorials: 'Tutorial', alerts: 'Security alert' };
const written = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const codes = /\b(KB\d{6,8}|0x[0-9a-f]{8}|CVE-\d{4}-\d{4,8})\b/i;
const opened = () => reportClientEvent('source_opened', { outcome:'briefing_article' });

/** Error codes and update numbers are what a reader scans for. Text stays text. */
export function Prose({ text }: { text: string }) {
  return <>{text.split(codes).map((part,i) => i % 2 ? <code key={i}>{part}</code> : part)}</>;
}
const spoken = (edition: WrittenBriefing) => [edition.headline, ...edition.stories.flatMap(story =>
  [...(edition.stories.length > 1 ? [story.title] : []), ...story.paragraphs.map(p => p.text)])].join('\n\n');
const shown = (issue: string) => issue.replace(/^0X/, '0x');
const kinds = { product: 'Applies to', version: 'Version', kb: 'Update', build: 'Build', cve: 'Security ID', error: 'Error code' };
const reason = ({ why }: BriefingStory) => !why ? '' : why.basis === 'issue' ? 'You follow ' + shown(why.label!)
  : why.basis === 'topic' ? 'You follow “' + why.label + '”' : why.basis === 'suggested' ? 'Suggested for you: ' + why.label
  : 'A general pick from this week’s articles';

function Listen({ edition, onStale }: { edition: WrittenBriefing; onStale: () => void }) {
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const job = useRef<{ controller: AbortController; stop?: () => void } | null>(null);
  const stop = useCallback(() => {
    job.current?.controller.abort();
    job.current?.stop?.();
    job.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, [stop]);
  const play = async () => {
    if (job.current) return stop();
    const pending: { controller: AbortController; stop?: () => void } = { controller: new AbortController() };
    job.current = pending;
    setPlaying(true);
    setError(false);
    try {
      const signal = pending.controller.signal;
      const [{ AudioService }, latest] = await Promise.all([import('../services/speech'),
        ChatAPI.memberForum('getBriefing', { version: 4, rank: false }, signal)]);
      if (signal.aborted) return;
      const verified = checkedBriefing(latest);
      if (verified.state !== 'ready' || verified.revision !== edition.revision || spoken(verified) !== spoken(edition)) {
        onStale();
        return;
      }
      pending.stop = () => AudioService.stop();
      await AudioService.playTTS(spoken(verified), undefined, true);
    } catch {
      if (job.current === pending) setError(true);
    } finally {
      if (job.current === pending) { job.current = null; setPlaying(false); }
    }
  };
  return <>
    <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined wf-edition-listen" aria-pressed={playing} onClick={() => void play()}
      title="Uses your speech allowance"><Icon name={playing ? 'stop' : 'volume'} size={16} />{playing ? 'Stop audio' : 'Listen'}</button>
    {error && <span role="status">Audio unavailable</span>}
  </>;
}

/** Every cited article, numbered to match the markers in the text. */
export function Sources({ sources, compact }: Pick<WrittenBriefing,'sources'> & { compact?: boolean }) {
  return <ol className={compact ? 'wf-edition-refs' : 'wf-edition-cards'}>{sources.map((s,i) => <li key={s.index} data-kind={s.type}>
    <span className="wf-edition-num" aria-hidden="true">{i + 1}</span>
    {!compact && <span className="wf-edition-kind">{sections[s.type]} · <time dateTime={s.date}>{publicationDate.format(new Date(s.date))}</time></span>}
    <a href={forumLink(s.url)} target="_blank" rel="noopener noreferrer" onClick={opened}>
      {s.title} <Icon name="external" size={13} />
    </a>
  </li>)}</ol>;
}

export function SourceRail({ sources }: Pick<WrittenBriefing,'sources'>) {
  return <aside className="wf-edition-rail" aria-labelledby="wf-edition-sources">
    <h2 id="wf-edition-sources">{sources.length === 1 ? 'Source' : 'Sources'}</h2>
    <Sources sources={sources} />
    <p>Written by AI from {sources.length === 1 ? 'this public article' : 'these public articles'}. Open a source before you act on it.</p>
  </aside>;
}

/** Other recent articles from the same selection. Titles and links only. */
export function Headlines({ items }: { items: ArticleHead[] }) {
  if (!items.length) return null;
  return <section className="wf-edition-more" aria-labelledby="wf-edition-more">
    <h2 id="wf-edition-more">Also this week</h2>
    <ul className="wf-edition-cards">{items.map(s => <li key={s.url} data-kind={s.type}>
      <span className="wf-edition-kind">{sections[s.type]} · <time dateTime={s.date}>{publicationDate.format(new Date(s.date))}</time></span>
      <a href={forumLink(s.url)} target="_blank" rel="noopener noreferrer" onClick={opened}>
        {s.title} <Icon name="external" size={13} />
      </a>
    </li>)}</ul>
  </section>;
}

/** Identifiers copied from the cited articles, grouped by what they are. */
function Facts({ facts }: { facts: BriefingFact[] }) {
  if (!facts.length) return null;
  return <dl className="wf-edition-facts" aria-label="Key facts">
    {[...new Set(facts.map(f => f.kind))].map(kind => <div key={kind}>
      <dt>{kinds[kind]}</dt>
      <dd>{facts.filter(f => f.kind === kind).map(f => <span key={f.value}>
        {kind === 'product' ? f.value : <code>{f.value}</code>}
        {f.release && <span>released <time dateTime={f.release}>{publicationDate.format(new Date(f.release))}</time></span>}
        {f.url && <a href={forumLink(f.url)} target="_blank" rel="noopener noreferrer" aria-label={'Build details for ' + f.value}>Build details</a>}
        {f.source && <a href={f.source} target="_blank" rel="noopener noreferrer" aria-label={'Microsoft article for ' + f.value}>
          Microsoft <Icon name="external" size={12} /></a>}
      </span>)}</dd>
    </div>)}
  </dl>;
}

type OnTune = (story: number, operation: BriefingTune) => void;

/** Why this story was chosen, and the choices that change the next briefing. */
function Tuning({ story, index, onTune }: { story: BriefingStory; index: number; onTune?: OnTune }) {
  if (!story.why) return null;
  const topic = story.topic?.label;
  if (!onTune || (!topic && !story.issue)) return <p className="wf-edition-why">{reason(story)}</p>;
  return <details className="wf-edition-tune">
    <summary><span>{reason(story)}</span><span><Icon name="sliders" size={13} />Tune</span></summary>
    <div role="group" aria-label={'Tune ' + (topic ?? shown(story.issue!))}>
      {topic && <>
        <button type="button" onClick={() => onTune(index, 'more')}>More about {topic}</button>
        <button type="button" onClick={() => onTune(index, 'less')}>Less about {topic}</button>
        <button type="button" onClick={() => onTune(index, 'mute')}>Mute {topic}</button>
      </>}
      {story.issue && <button type="button" onClick={() => onTune(index, 'follow')}>Follow {shown(story.issue)}</button>}
      <small>Applies from your next briefing.</small>
    </div>
  </details>;
}

interface ReaderProps {
  edition: WrittenBriefing;
  onStale: () => void;
  /** Absent while the page is busy or the edition is no longer current. */
  onTune?: OnTune;
  frozen?: boolean;
}

export function EditionReader({ edition, onStale, onTune, frozen }: ReaderProps) {
  const headline = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const target = headline.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    let timer: number | undefined;
    let shown = false;
    const ctl = new AbortController();
    const observer = new IntersectionObserver(entries => {
      window.clearTimeout(timer);
      if (shown || document.hidden || entries[0].intersectionRatio < .5) return;
      timer = window.setTimeout(() => {
        if (document.hidden || !target.isConnected) return;
        shown = true;
        void ChatAPI.memberForum('markBriefingViewed', { version: 4, revision: edition.revision }, ctl.signal).catch(() => {});
      }, 900);
    }, { threshold: [.5] });
    observer.observe(target);
    return () => { window.clearTimeout(timer); observer.disconnect(); ctl.abort(); };
  }, [edition.revision]);
  const day = new Date(edition.asOf * 1000);
  const minutes = Math.max(1, Math.round(spoken(edition).split(/\s+/).length / 220));
  const count = edition.sources.length;
  const many = edition.stories.length > 1;
  const jump = (i: number) => {
    const target = document.getElementById('wf-edition-story-' + i);
    target?.scrollIntoView?.({ block: 'start' });
    target?.focus({ preventScroll: true });
  };
  const body = (story: BriefingStory, n: number) => <>
    {story.paragraphs.map((paragraph,i) => <p key={i}>
      <Prose text={paragraph.text} />
      {count > 1 && paragraph.sources.map(index => {
        const at = edition.sources.findIndex(s => s.index === index);
        const source = edition.sources[at];
        return <sup key={index}><a href={forumLink(source.url)} target="_blank" rel="noopener noreferrer"
          aria-label={'Source ' + (at + 1) + ', ' + source.title} title={source.title} onClick={opened}>{at + 1}</a></sup>;
      })}
    </p>)}
    <Facts facts={story.facts} />
    <Tuning story={story} index={n} onTune={onTune} />
  </>;
  return <article className="wf-edition-article" aria-labelledby="wf-edition-title">
    <div className="wf-edition-kicker">
      <span className="wf-edition-public">{edition.community ? 'Around WindowsForum' : 'Your briefing'}</span>
      <time dateTime={day.toISOString()}>{day.toLocaleDateString(undefined, { weekday:'long', month:'long', day:'numeric' })}</time>
    </div>
    <h1 id="wf-edition-title" ref={headline}>{edition.headline}</h1>
    <div className="wf-edition-date">
      {many && <span>{edition.stories.length} stories</span>}
      <span>{minutes} min read</span>
      <span>{count} {count === 1 ? 'source' : 'sources'}</span>
      <span className="wf-edition-written">Written {written.format(day)}</span>
      {ENV.ENABLE_VOICE && edition.audio && !frozen && <Listen edition={edition} onStale={onStale}/>}
    </div>
    {many && <nav className="wf-edition-jump" aria-label="In this briefing">
      <ol>{edition.stories.map((story,i) => <li key={i}><button type="button" onClick={() => jump(i)}>{story.title}</button></li>)}</ol>
    </nav>}
    {many ? edition.stories.map((story,i) => <section key={i} className="wf-edition-story" aria-labelledby={'wf-edition-story-' + i}>
      <h2 id={'wf-edition-story-' + i} tabIndex={-1}>{story.title}</h2>
      {body(story, i)}
    </section>) : body(edition.stories[0], 0)}
  </article>;
}
