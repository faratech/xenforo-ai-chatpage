import { useEffect, useId, useRef, useState } from 'react';
import { ChatAPI } from '../services/api';
import type { BriefingSettings, ForumPreferences } from '../services/memberForum';
import { accessLost } from './briefingSelection';
import { forumNotice } from './forumCommon';
import { Icon } from './icons';

type Removal = { bucket: 'saved' | 'tracked'; key: string } | { bucket: 'all' };
const terms = (value: string) => value.split(',').map(t => t.trim()).filter(Boolean);
const allowed = /^[\p{L}\p{N}][\p{L}\p{N} .+#_-]{0,47}$/u;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const kinds = [
  ['news', 'Windows News', 'Releases, updates and announcements.'],
  ['tutorials', 'Tutorials', 'Dated how-to guides that explain a change.'],
  ['alerts', 'Security alerts', 'Vulnerabilities and urgent patches.'],
] as const;

/** Topics as removable chips. Typing a comma, Enter or leaving the field adds one. */
function Topics({ label, hint, value, onChange, disabled }: {
  label: string; hint: string; value: string[]; onChange: (next: string[]) => void; disabled: boolean;
}) {
  const [draft, setDraft] = useState('');
  const id = useId();
  const full = value.length >= 12;
  // The same shape the server accepts, so a save never fails on one chip.
  const bad = terms(draft).some(t => !allowed.test(t));
  const add = (text: string) => {
    const all = terms(text);
    const fresh = all.filter((t,i) => allowed.test(t) && !value.some(v => same(v,t)) && all.findIndex(o => same(o,t)) === i);
    if (fresh.length) onChange([...value, ...fresh].slice(0, 12));
    setDraft(all.filter(t => !allowed.test(t)).join(', '));
  };
  return <div className="wf-topic-field">
    <label className="wf-field-label" htmlFor={id}>{label}</label>
    <label className="wf-topic-box" htmlFor={id}>
      {value.map(t => <span key={t} className="wf-topic">{t}
        <button type="button" disabled={disabled} aria-label={'Remove ' + t}
          onClick={() => onChange(value.filter(v => v !== t))}><Icon name="close" size={12} /></button>
      </span>)}
      <input id={id} type="text" value={draft} maxLength={600} aria-invalid={bad || undefined} disabled={disabled || full} enterKeyHint="done"
        placeholder={full ? 'Limit reached' : value.length ? 'Add another' : hint}
        onChange={e => e.target.value.includes(',') ? add(e.target.value) : setDraft(e.target.value)}
        onBlur={() => add(draft)}
        onKeyDown={e => {
          if (e.key === 'Enter' && draft.trim()) { e.preventDefault(); add(draft); }
          else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
        }}/>
    </label>
    {bad && <small role="alert">Use up to 48 letters, numbers, spaces and . + # _ - only.</small>}
  </div>;
}
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Preferences({ options, onClose }: { options: BriefingSettings; onClose: () => void }) {
  const [prefs, setPrefs] = useState<ForumPreferences>(options.preferences);
  const [topics, setTopics] = useState(prefs.topics);
  const [muted, setMuted] = useState(prefs.muted);
  const [library, setLibrary] = useState(options.library);
  const [suggestions, setSuggestions] = useState(options.suggestions);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [lost, setLost] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const update = async (removal?: Removal) => {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (removal) {
        const data = await ChatAPI.memberForum('clearBriefingData', { version: 4, ...removal }, ctl.signal);
        if (ctl.signal.aborted) return;
        setLibrary(data.library);
        setSuggestions(data.suggestions);
        setMessage(removal.bucket === 'all' ? 'Briefing data cleared. Topic settings kept.' : 'Removed.');
        setConfirm(false);
      } else {
        await ChatAPI.memberForum('saveForumPreferences', {
          version: 2, revision: prefs.revision, news: prefs.news, tutorials: prefs.tutorials, alerts: prefs.alerts,
          automatic: prefs.automatic, topics, muted,
        }, ctl.signal);
        if (!ctl.signal.aborted) onClose();
      }
    } catch (e) {
      if (!ctl.signal.aborted) {
        if (accessLost(e)) setLost(true);
        else setError(forumNotice(e));
      }
    } finally {
      active.current = null;
      if (!ctl.signal.aborted) setBusy(false);
    }
  };
  if (lost) return <p role="alert">Reopen Briefing to check your account.</p>;
  const open = suggestions.filter(t => !topics.some(v => same(v,t)) && !muted.some(v => same(v,t)));
  return <form className="wf-forum-settings" onSubmit={e => { e.preventDefault(); void update(); }}>
    <fieldset>
      <legend className="wf-sr-only">Topics</legend>
      <b aria-hidden="true">Topics</b>
      <p>Follow up to 12 topics. Use a name like Windows Update, Audio or a specific KB number.</p>
      <Topics label="Topics to follow" hint="Windows 11, Wi-Fi" value={topics} disabled={busy} onChange={setTopics} />
      <Topics label="Muted topics" hint="Leave these out" value={muted} disabled={busy} onChange={setMuted} />
    </fieldset>
    <fieldset>
      <legend className="wf-sr-only">Suggestions</legend>
      <b aria-hidden="true">Suggestions</b>
      <label><input type="checkbox" disabled={busy} checked={prefs.automatic}
        onChange={e => setPrefs({ ...prefs, automatic: e.target.checked })}/>Suggest topics from public forum activity</label>
      <p>WindowsForum can use saved links, watches, recent posts and reading to select topics locally. The AI receives public articles and any follow-up you type.</p>
      {prefs.automatic && open.map(t => <div key={t} className="wf-interest-row">
        <strong>{t}</strong>
        <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined" disabled={busy || topics.length >= 12}
          aria-label={'Follow ' + t} onClick={() => setTopics([...topics, t])}><Icon name="plus" size={14} />Follow</button>
        <button type="button" className="wf-btn wf-btn-sm" disabled={busy || muted.length >= 12}
          aria-label={'Mute ' + t} onClick={() => setMuted([...muted, t])}><Icon name="ban" size={14} />Mute</button>
      </div>)}
    </fieldset>
    <fieldset>
      <legend className="wf-sr-only">Sources</legend>
      <b aria-hidden="true">Sources</b>
      {prefs.legacyOff && <p>Your previous article setting is off. Choose the sources you want to include.</p>}
      {kinds.map(([field,label,about]) => <div key={field} className="wf-source-choice">
        <label><input type="checkbox" checked={!!prefs[field]} disabled={busy} aria-describedby={'wf-about-' + field}
          onChange={e => setPrefs({ ...prefs, [field]:e.target.checked })}/>{label}</label>
        <small id={'wf-about-' + field}>{about}</small>
      </div>)}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="wf-forum-links">
      <button type="submit" className="wf-btn wf-btn-contained" disabled={busy}>Save settings</button>
      <button type="button" className="wf-btn" disabled={busy} onClick={onClose}>Cancel</button>
    </div>
    <details className="wf-edition-sources">
      <summary>Manage briefing data</summary>
      <p>Your earlier saves and follows are kept for up to a year. You can remove them here without changing forum watches.</p>
      {(['saved','tracked'] as const).map(bucket => library[bucket].map(row =>
        <div key={row.key} className="wf-interest-row">
          <span>{bucket === 'saved' ? 'Saved' : 'Followed'} {date.format(row.at * 1000)}</span>
          <button className="wf-btn" type="button" disabled={busy} onClick={() => void update({ bucket, key:row.key })}>Remove</button>
        </div>))}
      {confirm ? <div>
        <p>Remove saved items, follows, feedback, visit history and the current briefing? Your topic settings will stay.</p>
        <button type="button" className="wf-btn" disabled={busy} onClick={() => void update({ bucket:'all' })}>Clear all</button>
        <button type="button" className="wf-btn" disabled={busy} onClick={() => setConfirm(false)}>Keep data</button>
      </div> : <button type="button" className="wf-btn wf-btn-outlined" disabled={busy} onClick={() => setConfirm(true)}>Clear briefing data</button>}
      {message && <p role="status">{message}</p>}
    </details>
  </form>;
}

export default function Settings({ onClose }: { onClose: () => void }) {
  const [options, setOptions] = useState<BriefingSettings>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(async () => {
      if (ctl.signal.aborted) return;
      const data = await ChatAPI.memberForum('getBriefingSettings', { version:4 }, ctl.signal);
      if (!ctl.signal.aborted) setOptions(data);
    }).catch(() => { if (!ctl.signal.aborted) setError(true); });
    return () => ctl.abort();
  }, []);
  return <>
    <h1>Briefing settings</h1>
    {options ? <Preferences options={options} onClose={onClose}/>
      : <p role="status">{error ? 'Settings couldn’t be loaded. Please try again later.' : 'Checking your selection…'}</p>}
  </>;
}
