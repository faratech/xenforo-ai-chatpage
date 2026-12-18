import { useCallback, useEffect, useRef, useState } from 'react';
import { ENV } from '../config/env';
import { ChatAPI } from '../services/api';
import { reportClientEvent } from '../services/telemetry';
import type { WrittenBriefing } from '../services/memberForum';
import { checkedBriefing } from './briefingSelection';
import { forumLink } from './forumCommon';
import { Icon } from './icons';

const publicationDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const sections = { news: 'Windows News', tutorials: 'Tutorial', alerts: 'Security alert' };
const spoken = (edition: WrittenBriefing) => [edition.headline, ...edition.paragraphs.map(p => p.text)].join('\n\n');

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
        ChatAPI.memberForum('getBriefing', { version: 3, rank: false }, signal)]);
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
    <button type="button" className="wf-btn wf-btn-sm" aria-pressed={playing} onClick={() => void play()}
      title="Uses your speech allowance"><Icon name={playing ? 'stop' : 'volume'} size={16} />{playing ? 'Stop audio' : 'Listen'}</button>
    {error && <span role="status">Audio unavailable</span>}
  </>;
}

export function References({ sources }: Pick<WrittenBriefing,'sources'>) {
  return <details className="wf-edition-sources">
    <summary>Sources ({sources.length}) <Icon name="chevronDown" size={14} /></summary>
    <ol>{sources.map(s => <li key={s.index}>
      <span>{sections[s.type]} <time dateTime={s.date}>{publicationDate.format(new Date(s.date))}</time></span>
      <a href={forumLink(s.url)} target="_blank" rel="noopener noreferrer" onClick={() =>
        reportClientEvent('source_opened', { outcome:'briefing_article' })}>
        {s.title} <Icon name="external" size={13} />
      </a>
    </li>)}</ol>
  </details>;
}

export function EditionReader({ edition, onStale }: { edition: WrittenBriefing; onStale: () => void }) {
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
        void ChatAPI.memberForum('markBriefingViewed', { version: 3, revision: edition.revision }, ctl.signal).catch(() => {});
      }, 900);
    }, { threshold: [.5] });
    observer.observe(target);
    return () => { window.clearTimeout(timer); observer.disconnect(); ctl.abort(); };
  }, [edition.revision]);
  const day = new Date(edition.asOf * 1000);
  return <article className="wf-edition-article" aria-labelledby="wf-edition-title">
    <div className="wf-edition-date">
      <time dateTime={day.toISOString()}>{day.toLocaleDateString(undefined, { weekday:'long', month:'long', day:'numeric' })}</time>
      {ENV.ENABLE_VOICE && edition.audio && <Listen edition={edition} onStale={onStale}/>}
    </div>
    {edition.community && <span className="wf-edition-public">Around WindowsForum</span>}
    <h1 id="wf-edition-title" ref={headline}>{edition.headline}</h1>
    {edition.paragraphs.map((paragraph,i) => <p key={i}>{paragraph.text}</p>)}
    <References sources={edition.sources} />
  </article>;
}
