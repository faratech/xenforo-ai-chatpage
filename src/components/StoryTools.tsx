import { useEffect, useRef, useState } from 'react';
import { ChatAPI } from '../services/api';
import type { BriefingSettings, ForumPreferences } from '../services/memberForum';
import { NativeTextField } from './NativeDialog';
import { accessLost } from './briefingSelection';
import { forumNotice } from './forumCommon';

type Removal = { bucket: 'saved' | 'tracked'; key: string } | { bucket: 'all' };
const terms = (value: string) => value.split(',').map(t => t.trim()).filter(Boolean);
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Preferences({ options, onClose }: { options: BriefingSettings; onClose: () => void }) {
  const [prefs, setPrefs] = useState<ForumPreferences>(options.preferences);
  const [topics, setTopics] = useState(prefs.topics.join(', '));
  const [muted, setMuted] = useState(prefs.muted.join(', '));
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
        const data = await ChatAPI.memberForum('clearBriefingData', { version: 3, ...removal }, ctl.signal);
        if (ctl.signal.aborted) return;
        setLibrary(data.library);
        setSuggestions(data.suggestions);
        setMessage(removal.bucket === 'all' ? 'Briefing data cleared. Topic settings kept.' : 'Removed.');
        setConfirm(false);
      } else {
        await ChatAPI.memberForum('saveForumPreferences', {
          version: 2, revision: prefs.revision, news: prefs.news, tutorials: prefs.tutorials, alerts: prefs.alerts,
          automatic: prefs.automatic, topics: terms(topics), muted: terms(muted),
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
  return <form className="wf-forum-settings" onSubmit={e => { e.preventDefault(); void update(); }}>
    <fieldset>
      <legend>Topics</legend>
      <p>Separate up to 12 topics with commas. Use a name like Windows Update, Audio or a specific KB number.</p>
      <NativeTextField label="Topics to follow" placeholder="Windows 11, Wi-Fi" value={topics} maxLength={600}
        disabled={busy} onChange={e => setTopics(e.target.value)} />
      <NativeTextField label="Muted topics" placeholder="Leave these out" value={muted} maxLength={600}
        disabled={busy} onChange={e => setMuted(e.target.value)} />
      <label><input type="checkbox" disabled={busy} checked={prefs.automatic}
        onChange={e => setPrefs({ ...prefs, automatic: e.target.checked })}/>Suggest topics from public forum activity</label>
      <p>WindowsForum can use saved links, watches, recent posts and reading to select topics locally. The AI receives public articles and any follow-up you type.</p>
      {prefs.automatic && suggestions.map(t => <div key={t} className="wf-interest-row">
        <strong>{t}</strong>
        <button type="button" className="wf-btn wf-btn-sm" disabled={busy || terms(topics).includes(t)}
          aria-label={'Follow ' + t} onClick={() => {
            setTopics([...terms(topics),t].join(', '));
            setMuted(terms(muted).filter(s => s !== t).join(', '));
          }}>Follow</button>
        <button type="button" className="wf-btn wf-btn-sm" disabled={busy || terms(muted).includes(t)}
          aria-label={'Mute ' + t} onClick={() => {
            setMuted([...terms(muted),t].join(', '));
            setTopics(terms(topics).filter(s => s !== t).join(', '));
          }}>Mute</button>
      </div>)}
    </fieldset>
    <fieldset>
      <legend>Sources</legend>
      {prefs.legacyOff && <p>Your previous article setting is off. Choose the sources you want to include.</p>}
      {([['news','Windows News'],['tutorials','Tutorials'],['alerts','Security alerts']] as const).map(([field,label]) =>
        <label key={field}><input type="checkbox" checked={prefs[field]} disabled={busy}
          onChange={e => setPrefs({ ...prefs, [field]:e.target.checked })}/>{label}</label>)}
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
      const data = await ChatAPI.memberForum('getBriefingSettings', { version:3 }, ctl.signal);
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
