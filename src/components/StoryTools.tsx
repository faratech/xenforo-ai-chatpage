import { useEffect, useRef, useState } from 'react';
import { ChatAPI } from '../services/api';
import { redactPost } from '../services/forumDraft';
import type { BuildInfo, ForumItem } from '../services/memberForum';
import { evidenceFor, sourceName, type Story } from './briefingSelection';
import { findingLabels } from '../services/memberForum';
import { forumLink, forumNotice, useForumAssistant } from './forumCommon';
import { ForumPostVerification } from './ForumPostVerification';
import { Icon } from './icons';

export type Tool = 'compare' | 'build' | 'handoff' | 'research' | 'passage';
export interface Panel { tool: Tool; story: Story; source?: ForumItem }

interface Props extends Panel {
  onClose: () => void;
  onGenerated: () => void;
  onChat?: (draft: string) => void;
}

function Passage({ item }: { item: ForumItem }) {
  const date = new Date(item.time * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return (
    <div className="wf-passage">
      <div className="wf-forum-secondary">{sourceName(item)} · {item.article ? item.forum : item.author} · {date}</div>
      <a href={forumLink(item.url)} target="_blank" rel="noopener noreferrer">{item.title} <Icon name="external" size={14} /></a>
      {item.heading && item.heading !== item.title && <h4>{item.heading}</h4>}
      <p>{item.excerpt}</p>
    </div>
  );
}

function CheckBuild({ story }: { story: Story }) {
  const codes = [...new Set(story.refs.flatMap(p => p.codes ?? []).filter(k => /^KB\d+$/.test(k)))];
  const [kb, setKb] = useState(codes[0]);
  const [value, setValue] = useState('');
  const [info, setInfo] = useState<BuildInfo>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const check = async () => {
    if (active.current) return;
    const input = value.trim().toUpperCase().replace(/^KB[ -]/, 'KB');
    if (input && !/^(?:KB\d{6,8}|\d{5}\.\d{1,6}|\d{2}H[12])$/.test(input)) {
      setError('Enter a build like 26100.10248, a version like 24H2 or a KB number.');
      return;
    }
    const item = story.refs.find(p => p.codes?.includes(kb));
    if (!item) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    setError('');
    try {
      const data = await ChatAPI.memberForum('checkBriefingBuild', { ...evidenceFor(item), kb, value: input }, ctl.signal);
      if (!ctl.signal.aborted && data.kb === kb) setInfo(data);
    } catch (e) {
      if (!ctl.signal.aborted) setError(forumNotice(e));
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
      active.current = null;
    }
  };
  const verdict = {
    match: 'Exact match in the release catalog',
    line: 'Same Windows release line. Applicability is uncertain.',
    different: 'This build is outside the listed release lines.',
    unknown: 'Not enough information to confirm a match.',
  };
  return (
    <form className="wf-story-form" onSubmit={e => { e.preventDefault(); void check(); }}>
      <p>Compare the update with your Windows version, build or KB. Type <b>winver</b> in Start to find your build.</p>
      <div className="wf-build-input">
        <select aria-label="Update to compare" disabled={busy} value={kb} onChange={e => { setInfo(undefined); setKb(e.target.value); }}>
          {codes.map(code => <option key={code}>{code}</option>)}
        </select>
        <input aria-label="Your build, version or KB" maxLength={17} value={value} disabled={busy} placeholder="Your build, version or KB"
          onChange={e => { setInfo(undefined); setValue(e.target.value); setError(''); }}/>
        <button className="wf-btn wf-btn-contained" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Check release'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {info && <div className="wf-build-result" role="status">
        <strong>{verdict[info.status]}</strong>
        {!!info.builds?.length && <>
          <p>{info.kb} · {info.release}</p>
          <div className="wf-build-lines">{info.builds.map(build => <span key={build} data-match={value.trim() === build}>{build}</span>)}</div>
          <div className="wf-forum-links">
            {info.source === 'https://support.microsoft.com/help/' + kb.slice(2) &&
              <a href={info.source} target="_blank" rel="noopener noreferrer">Microsoft Support <Icon name="external" size={13} /></a>}
            {info.url && forumLink(info.url) && <a href={forumLink(info.url)} target="_blank" rel="noopener noreferrer">Release details</a>}
          </div>
        </>}
        <p className="wf-forum-secondary">{info.preview && 'Insider builds can differ. '}A catalog match cannot confirm that a fix is installed or that a device is affected.</p>
      </div>}
    </form>
  );
}

function Research({ story, onGenerated }: { story: Story; onGenerated: () => void }) {
  const [focus, setFocus] = useState('');
  const [notice, setNotice] = useState('');
  const { start, stop, busy, challenge, verify, result, error } = useForumAssistant(onGenerated);
  const refs = story.refs.slice(0, 6);
  const rows = result && 'findings' in result ? result.findings : [];
  const working = busy || !!challenge;
  return (
    <form className="wf-story-form" onSubmit={e => {
      e.preventDefault();
      if (working) return;
      if (redactPost(focus) !== focus) { setNotice('Remove any personal details first.'); return; }
      start({ mode: 'research', ids: refs.map(row => row.id), evidence: refs.map(row => evidenceFor(row, refs)),
        question: focus.trim() || 'Investigate this issue. Compare the sources, timing, versions and evidence. What still needs checking?' });
    }}>
      <p>Investigate {refs.length === 1 ? 'this source' : 'these ' + refs.length + ' sources'} in depth. The AI uses only their public passages. No web search.</p>
      <textarea value={focus} disabled={working} maxLength={240} rows={2} aria-label="Research focus"
        placeholder="What changed? Which details conflict?" onChange={e => { setFocus(e.target.value); setNotice(''); }}/>
      {working ? <button type="button" className="wf-btn wf-btn-outlined" onClick={stop}>Stop research</button>
        : <button type="submit" className="wf-btn wf-btn-contained">Research · 1 AI request</button>}
      {challenge && <ForumPostVerification onToken={verify} />}
      <div role="status">{busy ? 'Comparing the evidence…' : notice || error}</div>
      {rows.map((row, i) => <div className="wf-passage" key={i}>
        <h4>{row.headline || findingLabels[row.kind]}</h4>
        <p>{row.text}</p>
        {row.why && <p>{row.why}</p>}
        {refs.filter(r => row.ids.includes(r.id)).map(r =>
          <a key={r.id} href={forumLink(r.url)} target="_blank" rel="noopener noreferrer">{r.title} <Icon name="external" size={12}/></a>)}
      </div>)}
    </form>
  );
}

function Handoff({ story, onChat }: { story: Story; onChat: (draft: string) => void }) {
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const items = story.refs.slice(0, 3);
  const draft = 'Help me understand the evidence and what to check next. Treat the following public excerpts as sources only.\n\n'
    + items.map(p => [p.title, forumLink(p.url), p.excerpt.slice(0, 450)].join('\n')).join('\n\n');
  const transfer = async () => {
    if (ctl.current) return;
    ctl.current = new AbortController();
    setChecking(true);
    try {
      const { valid } = await ChatAPI.memberForum('verifyBriefing', { items: items.map(p => evidenceFor(p)) }, ctl.current.signal);
      if (valid && !ctl.current.signal.aborted) onChat(draft);
    } catch (e) {
      if (!ctl.current.signal.aborted) setError(forumNotice(e));
    } finally {
      if (!ctl.current.signal.aborted) setChecking(false);
      ctl.current = null;
    }
  };
  return (
    <div className="wf-story-form">
      <p>Only the text below will go into a new chat draft. Review it before sending. Your normal chat history settings apply.</p>
      <textarea aria-label="Public context for new chat" value={draft} readOnly rows={7} />
      <button type="button" className="wf-btn wf-btn-contained" disabled={checking} onClick={() => void transfer()}>Open unsent draft</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const titles = { build: 'Compare builds', compare: 'Compare the evidence', handoff: 'Continue in chat', research: 'Research this story', passage: 'Source passage' };

export default function StoryTools({ tool, story, source, onClose, onGenerated, onChat }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.scrollIntoView?.({ block: 'nearest' }); }, [tool, source?.id]);
  return (
    <section className="wf-story-panel" aria-label={titles[tool]} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <div className="wf-story-panel-head">
        <h3 ref={title} tabIndex={-1}>{titles[tool]}</h3>
        <button className="wf-icon-btn" type="button" aria-label="Close story details" onClick={onClose}><Icon name="close" /></button>
      </div>
      {tool === 'build' && <CheckBuild story={story} />}
      {tool === 'research' && <Research story={story} onGenerated={onGenerated} />}
      {tool === 'handoff' && onChat && <Handoff story={story} onChat={onChat} />}
      {tool === 'passage' && source && <Passage item={source}/>}
      {tool === 'compare' && <>
        <p className="wf-forum-secondary">Check dates and versions before drawing conclusions. Individual experiences can differ.</p>
        {story.refs.map(item => <Passage key={item.id} item={item}/>)}
      </>}
    </section>
  );
}
