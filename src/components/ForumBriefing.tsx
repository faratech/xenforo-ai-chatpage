import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { APIError, ChatAPI } from '../services/api';
import { redactPost } from '../services/forumDraft';
import { forumIntent, nativeForum, type Briefing, type BriefingWrite, type WrittenBriefing,
  type ForumFeatures, type ForumIntent } from '../services/memberForum';
import { accessLost, checkedAnswer, checkedBriefing } from './briefingSelection';
import { EditionReader, References } from './EditionReader';
import { forumId } from './forumCommon';
import { ForumPostVerification } from './ForumPostVerification';
import { Icon } from './icons';

const Settings = lazy(() => import('./StoryTools'));
const explains = /^(?:what (?:exactly )?(?:are you showing me|am i (?:looking at|seeing)|is this(?: briefing)?)|why (?:these (?:articles|posts|topics)|am i seeing this|this briefing)|how (?:did you (?:choose|pick) (?:these|this)|was this (?:chosen|picked)))(?: exactly)?[.?!]*$/i;

interface Props {
  initial: ForumIntent;
  features: ForumFeatures;
  attempts: Set<string>;
  onGenerated: () => void;
  onClose: () => void;
  onOpenNavigation?: () => void;
}

export function ForumBriefing({ initial, features, attempts, onGenerated, onClose, onOpenNavigation }: Props) {
  const [settings, setSettings] = useState(!!initial.explain);
  const [page, setPage] = useState<Briefing>();
  const [busy, setBusy] = useState<'reading' | 'writing' | 'answering' | undefined>('reading');
  const [challenge, setChallenge] = useState<BriefingWrite>();
  const [notice, setNotice] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ question: string; text: WrittenBriefing }>();
  const [link, setLink] = useState<ReturnType<typeof nativeForum>>();
  const [why, setWhy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const first = useRef(!!initial.briefing && !initial.manual && !initial.explain);
  const region = useRef<HTMLElement>(null);
  const response = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const enabled = features.assist;
  const reset = useCallback((message: string) => {
    setPage(undefined);
    setAnswer(undefined);
    setNotice(message);
    setChallenge(undefined);
    setLink(undefined);
    setWhy(false);
  }, []);
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(undefined);
    setChallenge(undefined);
  }, []);
  const write = useCallback(async (job: BriefingWrite) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(job.question ? 'answering' : 'writing');
    setNotice('');
    setChallenge(undefined);
    try {
      const result = await ChatAPI.memberForum('writeBriefing', job, ctl.signal);
      if (ctl.signal.aborted) return;
      const text = checkedAnswer(result, job.revision);
      if (job.question) {
        setAnswer({ question: job.question, text });
        setQuestion('');
      } else setPage(text);
      onGenerated();
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (e instanceof APIError && e.code === 'captcha_required' && !job.captcha_token) setChallenge(job);
      else if (accessLost(e)) reset('Your access or sources changed. Check for a new briefing.');
      else if (e instanceof APIError && (e.status === 429 || e.code === 'rate_limited')) setNotice('Your AI limit has been reached. Try again later.');
      else setNotice(job.question ? 'The follow-up couldn’t be answered. Your question is still here.'
        : 'The AI couldn’t prepare this briefing. You can try again when you’re ready.');
    } finally {
      if (active.current === ctl) { active.current = null; setBusy(undefined); }
    }
  }, [onGenerated, reset]);

  const read = useCallback(async (explicit = false) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy('reading');
    setNotice('');
    setPage(undefined);
    try {
      const result = await ChatAPI.memberForum('getBriefing', { version: 3, rank: explicit && enabled }, ctl.signal);
      if (ctl.signal.aborted) return;
      const current = checkedBriefing(result);
      setPage(current);
      setAnswer(old => current.state === 'ready' && old?.text.revision === current.revision ? old : undefined);
      // Only the deliberate open may spend a turn. Failed or interrupted
      // requests are never replayed by navigation, visibility or a timer.
      if (explicit && enabled && current.state === 'available' && !attempts.has(current.revision)) {
        if (attempts.size >= 16) attempts.delete(attempts.values().next().value!);
        attempts.add(current.revision);
        active.current = null;
        void write({ version: 3, revision: current.revision, request_id: forumId() });
      }
    } catch (e) {
      if (!ctl.signal.aborted) reset(accessLost(e) ? 'This briefing is no longer available for this account.'
        : 'I couldn’t check for updates just now. Please try again later.');
    } finally {
      if (active.current === ctl) { active.current = null; setBusy(undefined); }
    }
  }, [attempts, enabled, reset, write]);

  useEffect(() => {
    const old = document.title;
    document.title = 'Briefing | WindowsForum AI';
    region.current?.focus({ preventScroll: true });
    return () => { document.title = old; active.current?.abort(); active.current = null; };
  }, []);
  useEffect(() => {
    if (settings) return;
    let alive = true;
    void Promise.resolve().then(() => {
      if (!alive) return;
      const deliberate = first.current;
      first.current = false;
      void read(deliberate);
    });
    return () => { alive = false; };
  }, [read, settings]);
  useEffect(() => {
    if (settings || challenge) return;
    const verify = () => { if (!document.hidden) void read(); };
    const show = (e: PageTransitionEvent) => { if (e.persisted) verify(); };
    document.addEventListener('visibilitychange', verify);
    window.addEventListener('pageshow', show);
    return () => {
      document.removeEventListener('visibilitychange', verify);
      window.removeEventListener('pageshow', show);
    };
  }, [challenge, read, settings]);
  useEffect(() => {
    if (answer) response.current?.scrollIntoView?.({ block: 'nearest' });
  }, [answer]);
  const verify = useCallback((token: string) => {
    if (challenge && token) void write({ ...challenge, captcha_token: token });
  }, [challenge, write]);
  const changeSettings = (open: boolean) => {
    stop();
    reset('');
    setSettings(open);
    if (!open) setBusy('reading');
    if (scroll.current) scroll.current.scrollTop = 0;
    region.current?.focus({ preventScroll: true });
  };
  const ask = () => {
    const q = question.trim();
    if (!q || busy || challenge || page?.state !== 'ready') return;
    setNotice('');
    setAnswer(undefined);
    const intent = forumIntent(q);
    const shortcut = nativeForum(intent?.view);
    setLink(shortcut);
    const explain = !!intent?.explain || explains.test(q);
    setWhy(explain);
    if (shortcut || explain) return;
    if (redactPost(q) !== q || /[\r\n<>@[\]]|https?:\/\/|www\./i.test(q)) {
      setNotice('Remove private details and links before asking.');
      return;
    }
    void write({ version: 3, revision: page.revision, request_id: forumId(), question: q });
  };
  const working = !!challenge || !!busy;
  const ready = page?.state === 'ready';
  return <section className="wf-member wf-brief-page" aria-label="Forum briefing" tabIndex={-1} ref={region}>
    <header className="wf-chat-header wf-brief-nav">
      <button type="button" className="wf-icon-btn wf-header-menu-btn" aria-label="Open chat history" aria-haspopup="dialog" onClick={onOpenNavigation}>
        <Icon name="sidebar" />
      </button>
      <button type="button" className="wf-btn wf-brief-back" onClick={settings ? () => changeSettings(false) : onClose}>
        <Icon name={settings ? 'briefing' : 'chat'} />{settings ? 'Back to briefing' : 'Back to chat'}
      </button>
      {!settings && <button type="button" className="wf-btn" disabled={working} onClick={() => changeSettings(true)}>
        <Icon name="sliders" size={17}/>Settings</button>}
    </header>
    <div className="wf-brief-scroll" ref={scroll}>
      <div className="wf-brief-column">
        {settings ? <Suspense fallback={<p role="status">Opening settings…</p>}>
          <Settings onClose={() => changeSettings(false)}/>
        </Suspense> : <>
          {ready && <EditionReader key={page.revision} edition={page} onStale={() => void read()} />}
          {!ready && <div className="wf-edition-intro">
            <h1>{busy === 'writing' ? 'Writing your briefing…' : page?.state === 'off' ? 'Choose your sources'
              : page?.state === 'quiet' || page?.state === 'caught_up' ? 'You’re caught up' : 'Your briefing'}</h1>
            {busy === 'reading' && <p role="status">Checking for updates…</p>}
            {busy === 'writing' && <p role="status">Connecting the latest guidance to your interests.</p>}
            {!working && page?.state === 'off' && <p>Your article sources are off. Open Settings to choose what to include.</p>}
            {page?.state === 'quiet' && <p>No recent articles matched your current selection.</p>}
            {page?.state === 'caught_up' && <p>No changes to the guidance since your last briefing.</p>}
            {!working && page?.state === 'available' && !enabled && <p>AI writing is unavailable for this account.</p>}
          </div>}
          {ready && answer && <div ref={response} className="wf-edition-answer" aria-live="polite">
            <h2>{answer.question}</h2>
            {answer.text.paragraphs.map((p,i) => <p key={i}>{p.text}</p>)}
            <References sources={answer.text.sources}/>
          </div>}
          {ready && link && <p role="status"><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label} <Icon name="external" size={14}/></a></p>}
          {ready && why && <p role="status">{page.community ? 'This is a selection of recent WindowsForum articles.'
            : 'Your topic settings and permitted interests help select public WindowsForum articles.'} Use Settings to change your selection.</p>}
          {notice && <p role="status">{notice}</p>}
          {challenge && <ForumPostVerification onToken={verify} />}
          {!page && !working && notice && <button type="button" className="wf-btn wf-btn-outlined" onClick={() => void read()}>Check again</button>}
          {!working && page?.state === 'available' && enabled && <div className="wf-edition-write">
            <p>Write a short update from the latest public articles. This uses one AI request.</p>
            <button type="button" className="wf-btn wf-btn-contained" onClick={() =>
              void write({ version: 3, revision:page.revision, request_id:forumId() })}>Create briefing</button>
          </div>}
          {ready && enabled && <form className="wf-edition-ask" onSubmit={e => { e.preventDefault(); ask(); }}>
            <div className="wf-composer-shell">
              <input type="text" aria-label="Ask about this briefing" placeholder="Ask about this briefing…" maxLength={300}
                value={question} disabled={working} onChange={e => setQuestion(e.target.value)}/>
              <button type="submit" className="wf-send-btn" aria-label="Ask AI" disabled={working || !question.trim()}><Icon name="arrowUp" size={18}/></button>
            </div>
            <small>{busy === 'answering' ? 'Checking the sources…' : 'Each follow-up uses one AI request.'}</small>
          </form>}
          {(challenge || (busy && busy !== 'reading')) && <button type="button" className="wf-btn wf-btn-outlined" onClick={stop}>
            <Icon name="stop" size={14} />Stop</button>}
        </>}
      </div>
    </div>
  </section>;
}
