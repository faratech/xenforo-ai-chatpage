import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { APIError, ChatAPI } from '../services/api';
import { redactPost } from '../services/forumDraft';
import { forumIntent, nativeForum, type Briefing, type BriefingWrite, type WrittenBriefing,
  type ForumFeatures, type ForumIntent } from '../services/memberForum';
import { accessLost, checkedAnswer, checkedBriefing } from './briefingSelection';
import { EditionReader, Prose, SourceRail, Sources } from './EditionReader';
import { forumId, forumLink } from './forumCommon';
import { ForumPostVerification } from './ForumPostVerification';
import { Icon, type IconName } from './icons';

const Settings = lazy(() => import('./StoryTools'));
const explains = /^(?:what (?:exactly )?(?:are you showing me|am i (?:looking at|seeing)|is this(?: briefing)?)|why (?:these (?:articles|posts|topics)|am i seeing this|this briefing)|how (?:did you (?:choose|pick) (?:these|this)|was this (?:chosen|picked)))(?: exactly)?[.?!]*$/i;

// Each prompt is answerable from the cited articles alone and costs one request.
const prompts = ['What should I check first?', 'Who does this affect?', 'What is still uncertain?'];
type Answer = { question: string; text: WrittenBriefing };

function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return <div className="wf-edition-intro">
    <span className="wf-edition-mark"><Icon name={icon} size={22} /></span>
    <h1>{title}</h1>
    {children}
  </div>;
}

const Browse = () => <p className="wf-forum-links">
  <a href={forumLink('/news/')} target="_blank" rel="noopener noreferrer">Browse Windows News <Icon name="external" size={13} /></a>
  <a href={forumLink('/tutorials/')} target="_blank" rel="noopener noreferrer">Browse Tutorials <Icon name="external" size={13} /></a>
</p>;

const Skeleton = () => <div className="wf-edition-skeleton" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>;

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
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [pending, setPending] = useState('');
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
    setAnswers([]);
    setNotice(message);
    setChallenge(undefined);
    setLink(undefined);
    setWhy(false);
  }, []);
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(undefined);
    setPending('');
    setChallenge(undefined);
  }, []);
  const write = useCallback(async (job: BriefingWrite) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(job.question ? 'answering' : 'writing');
    setPending(job.question ?? '');
    setNotice('');
    setChallenge(undefined);
    try {
      const result = await ChatAPI.memberForum('writeBriefing', job, ctl.signal);
      if (ctl.signal.aborted) return;
      const text = checkedAnswer(result, job.revision);
      if (job.question) {
        const question = job.question;
        setAnswers(old => [...old.slice(-4), { question, text }]);
        setQuestion(old => old.trim() === question ? '' : old);
      } else setPage(text);
      onGenerated();
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (e instanceof APIError && e.code === 'captcha_required' && !job.captcha_token) setChallenge(job);
      else if (accessLost(e)) reset('Your access or sources changed. Check for a new briefing.');
      else if (e instanceof APIError && (e.status === 429 || e.code === 'rate_limited')) setNotice('Your AI limit has been reached. Try again later.');
      else {
        if (job.question) setQuestion(old => old.trim() ? old : job.question!);
        setNotice(job.question ? 'The follow-up couldn’t be answered. Your question is still here.'
          : 'The AI couldn’t prepare this briefing. You can try again when you’re ready.');
      }
    } finally {
      if (active.current === ctl) { active.current = null; setBusy(undefined); setPending(''); }
    }
  }, [onGenerated, reset]);

  const read = useCallback(async (explicit = false, latest = false) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy('reading');
    setNotice('');
    // A recheck keeps the verified page in place. Only a failed or changed
    // result replaces it, so returning to the tab never loses the reader's place.
    try {
      const result = await ChatAPI.memberForum('getBriefing', { version: 3, rank: explicit && enabled }, ctl.signal);
      if (ctl.signal.aborted) return;
      const current = checkedBriefing(result);
      setPage(current);
      setAnswers(old => current.state === 'ready' ? old.filter(a => a.text.revision === current.revision) : []);
      if (latest && current.state === 'ready') setNotice('This is the latest briefing.');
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
    if (answers.length || pending) response.current?.scrollIntoView?.({ block: 'nearest' });
  }, [answers, pending]);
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
  const ask = (text = question) => {
    const q = text.trim();
    if (!q || busy || challenge || page?.state !== 'ready') return;
    setNotice('');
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
  const generating = !!challenge || busy === 'writing' || busy === 'answering';
  const create = () => { if (page) void write({ version: 3, revision: page.revision, request_id: forumId() }); };
  const openSettings = <button type="button" className="wf-btn wf-btn-outlined" disabled={working} onClick={() => changeSettings(true)}>
    <Icon name="sliders" size={16}/>Adjust topics and sources</button>;
  return <section className="wf-member wf-brief-page" aria-label="Forum briefing" tabIndex={-1} ref={region}>
    <header className="wf-chat-header wf-brief-nav">
      <button type="button" className="wf-icon-btn wf-header-menu-btn" aria-label="Open chat history" aria-haspopup="dialog" onClick={onOpenNavigation}>
        <Icon name="sidebar" />
      </button>
      <button type="button" className="wf-btn wf-brief-back" onClick={settings ? () => changeSettings(false) : onClose}>
        <Icon name={settings ? 'briefing' : 'chat'} />{settings ? 'Back to briefing' : 'Back to chat'}
      </button>
      {!settings && <button type="button" className="wf-btn" disabled={generating} onClick={() => changeSettings(true)}>
        <Icon name="sliders" size={17}/>Settings</button>}
    </header>
    <div className="wf-brief-scroll" ref={scroll}>
      <div className={ready && !settings ? 'wf-brief-column has-rail' : 'wf-brief-column'}>
        {settings ? <Suspense fallback={<p role="status">Opening settings…</p>}>
          <Settings onClose={() => changeSettings(false)}/>
        </Suspense> : <>
          {ready && <EditionReader key={page.revision} edition={page} onStale={() => void read()} />}
          {ready && <SourceRail sources={page.sources} />}
          <div className="wf-brief-rest">
            {!ready && busy === 'writing' && <Empty icon="briefing" title="Writing your briefing…">
              <p role="status">Connecting the latest guidance to your interests.</p>
              <Skeleton />
            </Empty>}
            {!ready && busy === 'reading' && <Empty icon="briefing" title="Your briefing">
              <p role="status">Checking for updates…</p>
              <Skeleton />
            </Empty>}
            {!ready && !busy && (page?.state === 'off' ? <Empty icon="sliders" title="Choose your sources">
              <p>Your article sources are off. Choose what to include and your next briefing will draw on it.</p>
              <button type="button" className="wf-btn wf-btn-contained" disabled={working} onClick={() => changeSettings(true)}>Choose sources</button>
            </Empty> : page?.state === 'quiet' || page?.state === 'caught_up' ? <Empty icon="check" title="You’re caught up">
              <p>{page.state === 'quiet' ? 'No recent articles matched your current selection.'
                : 'No changes to the guidance since your last briefing.'} A new briefing becomes available when a matching article is published or updated.</p>
              {openSettings}
              <Browse />
            </Empty> : page?.state === 'available' ? <Empty icon="briefing" title="Your briefing">
              {enabled ? <>
                <p>A short, cited update on what changed, why it matters and what to check next, written from the latest articles that match your topics.</p>
                {!challenge && <div className="wf-forum-links">
                  <button type="button" className="wf-btn wf-btn-contained" onClick={create}>Create briefing</button>
                  {openSettings}
                </div>}
                <small>Creating a briefing uses one AI request.</small>
              </> : <><p>AI writing is unavailable for this account.</p><Browse /></>}
            </Empty> : <Empty icon="briefing" title="Your briefing">
              {!notice && <p>The briefing isn’t available right now.</p>}
            </Empty>)}
            {ready && (answers.length > 0 || pending) && <div className="wf-edition-thread" aria-live="polite">
              {answers.map((answer,i) => <div key={i} className="wf-edition-answer" ref={!pending && i === answers.length - 1 ? response : undefined}>
                <h2>{answer.question}</h2>
                {answer.text.paragraphs.map((p,j) => <p key={j}><Prose text={p.text} /></p>)}
                <Sources compact sources={answer.text.sources}/>
              </div>)}
              {pending && busy === 'answering' && <div className="wf-edition-answer" ref={response}>
                <h2>{pending}</h2>
                <p role="status" className="wf-edition-wait"><span className="wf-typing"><span /><span /><span /></span>Checking the sources…</p>
              </div>}
            </div>}
            {ready && link && <p role="status" className="wf-brief-notice"><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label} <Icon name="external" size={14}/></a></p>}
            {ready && why && <p role="status" className="wf-brief-notice">{page.community ? 'This is a selection of recent WindowsForum articles.'
              : 'Your topic settings and permitted interests help select public WindowsForum articles.'} Use Settings to change your selection.</p>}
            {notice && <p role="status" className="wf-brief-notice">{notice}</p>}
            {challenge && <ForumPostVerification onToken={verify} />}
            {!page && !working && notice && <button type="button" className="wf-btn wf-btn-outlined" onClick={() => void read()}>
              <Icon name="refresh" size={15} />Check again</button>}
            {ready && enabled && <form className="wf-edition-ask" onSubmit={e => { e.preventDefault(); ask(); }}>
              <h2 id="wf-edition-ask">Ask a follow-up</h2>
              {prompts.some(p => !answers.some(a => a.question === p)) && <div className="wf-edition-prompts" role="group" aria-labelledby="wf-edition-ask">
                {prompts.filter(p => !answers.some(a => a.question === p)).map(p =>
                  <button key={p} type="button" disabled={working} onClick={() => ask(p)}>{p}</button>)}
              </div>}
              <div className="wf-composer-shell">
                <input type="text" aria-label="Ask about this briefing" placeholder="Ask about this briefing…" maxLength={300}
                  value={question} disabled={generating} onChange={e => setQuestion(e.target.value)}/>
                <button type="submit" className="wf-send-btn" aria-label="Ask AI" disabled={working || !question.trim()}><Icon name="arrowUp" size={18}/></button>
              </div>
              <small>Each follow-up uses one AI request. Answers come only from the cited articles.</small>
            </form>}
            {generating && <button type="button" className="wf-btn wf-btn-outlined" onClick={stop}>
              <Icon name="stop" size={14} />Stop</button>}
            {ready && !generating && <p className="wf-brief-foot">
              <button type="button" disabled={working} onClick={() => void read(false, true)}><Icon name="refresh" size={14} />Check for a newer briefing</button>
            </p>}
          </div>
        </>}
      </div>
    </div>
  </section>;
}
