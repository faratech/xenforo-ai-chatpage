import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { APIError, ChatAPI } from '../services/api';
import type { ProjectChat, Selection, WorkspaceBody, WorkspaceEdit, WorkspaceItem, WorkspaceKind, WorkspaceSummary } from '../services/workspace';
import { NativeCheckbox, NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeSelect, NativeTextField } from './NativeDialog';
import { BannerAlert, Spinner, useCompactLayout } from './StartupPrimitives';
import { Icon } from './icons';
import { AnswerEditor } from './AnswerEditor';

interface Props {
  initial: { answer?: string; id?: string };
  generation?: string;
  currentChat: string;
  selection: Selection;
  onSelection: (next: Selection) => void;
  onClose: () => void;
  onOpenChat: (id: string, signal: AbortSignal) => Promise<void>;
}

const categories = {
  device: { label: 'Devices', add: 'New device', title: 'Device and answer style', icon: 'install',
    help: 'Save a Windows version or a preferred answer style. Choose a profile each time you want to use it.' },
  project: { label: 'Projects', add: 'New project', title: 'Private project', icon: 'pin',
    help: 'Group saved chats, pin notes and search within a project. Grouping alone sends nothing to the AI.' },
  copy: { label: 'Copies', title: 'Answer copy', icon: 'compose',
    help: 'Choose “Edit a copy” under a completed answer to work on a Markdown note, configuration or PowerShell snippet.' },
} as const;
const editions = ['Windows 11', 'Windows 10'].flatMap(version =>
  ['Home', 'Pro', 'Enterprise', 'Education'].map(name => `${version} ${name}`))
  .concat('Windows Server 2025', 'Windows Server 2022', 'Windows Server 2019', 'Other Windows');
const options = (values: string[]) => [{ label: 'Omit', value: '' }, ...values.map(value => ({ value, label: value }))];
const newItem = (kind: WorkspaceKind, answer = ''): WorkspaceEdit => {
  if (kind === 'device') return { kind, title: '', body: { edition: '', build: '', device: '', style: '' } };
  if (kind === 'project') return { kind, title: '', body: { instructions: '', notes: [] }, chats: [] };
  return { kind, title: 'Answer copy', body: { format: 'md', original: answer, text: answer } };
};

function DeviceForm({ body, update }: { body: WorkspaceBody['device']; update: (body: WorkspaceBody['device']) => void }) {
  return (
    <>
      <div className="wf-work-grid">
        <NativeSelect label="Windows edition" options={options(editions)} value={body.edition}
          onChange={edition => update({ ...body, edition })} />
        <NativeTextField label="OS build" placeholder="26100.4652" maxLength={13} value={body.build}
          onChange={e => update({ ...body, build: e.target.value })} />
        <NativeSelect label="Device type" value={body.device}
          options={options(['Desktop', 'Laptop', 'Tablet', 'Server', 'Virtual machine', 'Other'])}
          onChange={device => update({ ...body, device })} />
        <NativeSelect label="Answer style" value={body.style} options={options(['Concise', 'Step by step', 'Detailed'])}
          onChange={style => update({ ...body, style })} />
      </div>
      <p className="wf-note">Only the details above are used. Leave out serial numbers and diagnostic data.</p>
    </>
  );
}

type Project = Extract<WorkspaceEdit, { kind: 'project' }>;
function ProjectForm({ item, currentChat, update, open, dirty }: {
  item: Project; currentChat: string; update: (item: Project) => void; open: (id: string) => void; dirty: boolean;
}) {
  const { chats, body } = item;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState(!!item.id);
  const [results, setResults] = useState<ProjectChat[]>();
  const [error, setError] = useState(false);
  const [reload, retry] = useState(0);
  const projectId = group && !dirty ? item.id : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResults(undefined);
      setError(false);
      void ChatAPI.listProjectChats(projectId, query, controller.signal).then(
        response => { if (!controller.signal.aborted) setResults(response.chats); },
        () => { if (!controller.signal.aborted) setError(true); }
      );
    }, query ? 180 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [projectId, query, reload]);
  const visible = results?.filter(row => !group || chats.includes(row.id));
  const notes = (values: string[]) => update({ ...item, body: { ...body, notes: values } });
  return (
    <>
      <NativeTextField label="Project instructions" value={body.instructions} multiline
        placeholder="For example, start with built-in Windows tools."
        onChange={e => update({ ...item, body: { ...body, instructions: e.target.value } })} />
      {body.notes.map((note, i) => (
        <div className="wf-stack-sm" key={i}>
          <NativeTextField label={`Pinned note ${i + 1}`} multiline minRows={2} value={note}
            onChange={e => notes(body.notes.map((n, j) => i === j ? e.target.value : n))} />
          <button type="button" className="wf-btn wf-btn-sm" style={{ alignSelf: 'end' }}
            onClick={() => notes(body.notes.filter((_, j) => i !== j))}>Remove note {i + 1}</button>
        </div>
      ))}
      <div className="wf-row">
        <button type="button" className="wf-btn wf-btn-outlined wf-btn-sm" disabled={body.notes.length >= 10}
          onClick={() => notes([...body.notes, ''])}><Icon name="pin" size={16} />Pin a note</button>
        <span className="wf-detail">Up to 10 notes, 1,200 bytes each</span>
      </div>
      <section className="wf-stack-sm wf-section-divided">
        <div className="wf-row">
          <h3 className="wf-section-title" style={{ marginRight: 'auto' }}>Chats · {chats.length}</h3>
          <button className="wf-btn wf-btn-sm" type="button" aria-pressed={group} onClick={() => setGroup(true)}>In project</button>
          <button className="wf-btn wf-btn-sm" type="button" aria-pressed={!group} onClick={() => setGroup(false)}>All saved chats</button>
        </div>
        <p className="wf-note">Check chats to group them. Removing a chat here keeps its messages and drafts.
          {dirty && ' Save your changes before opening a chat.'}</p>
        <NativeTextField aria-label="Search saved chats" placeholder={group ? 'Search this project' : 'Search saved chats'}
          value={query} onChange={e => setQuery(e.target.value)} />
        {error ? <button className="wf-btn" type="button" onClick={() => retry(v => v + 1)}>Retry chat search</button>
          : !visible ? <span role="status">Looking up chats…</span>
            : !visible.length ? <p role="status" className="wf-note">{group && !chats.length
              ? 'Choose All saved chats to add a conversation.' : 'No matching saved chats.'}</p>
              : <div className="wf-stack-sm" style={{ maxHeight: 290, overflowY: 'auto', padding: 4 }}>
                {visible.map(row => (
                  <div className="wf-row" key={row.id}>
                    <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                      <NativeCheckbox label={row.title + (row.id === currentChat ? ' (current)' : '')}
                        checked={chats.includes(row.id)} onChange={e => update({ ...item,
                          chats: e.target.checked ? [...chats, row.id] : chats.filter(id => id !== row.id) })} />
                    </div>
                    <button type="button" className="wf-btn wf-btn-sm" disabled={dirty}
                      aria-label={`Open ${row.title}`} onClick={() => open(row.id)}>Open</button>
                  </div>
                ))}
              </div>}
      </section>
    </>
  );
}

function matches(entry: WorkspaceEdit, saved: WorkspaceItem) {
  if (entry.kind !== saved.kind || saved.title !== entry.title.trim() || saved.revision !== (entry.revision ?? 0) + 1
    || (entry.id && saved.id !== entry.id) || !/^[a-f0-9]{32}$/.test(saved.id)) return false;
  if (entry.kind === 'project' && saved.kind === 'project') {
    return entry.body.instructions === saved.body.instructions
      && JSON.stringify(entry.body.notes.filter(n => n.trim())) === JSON.stringify(saved.body.notes)
      && JSON.stringify([...entry.chats].sort()) === JSON.stringify([...saved.chats].sort());
  }
  return Object.entries(entry.body).every(([key, value]) => Reflect.get(saved.body, key) === value);
}

export function WorkspaceDialog({ initial, generation, onClose, currentChat, onOpenChat, selection, onSelection }: Props) {
  const [tab, setTab] = useState<WorkspaceKind>(initial.answer !== undefined ? 'copy' : 'device');
  const [items, setItems] = useState<WorkspaceSummary[]>([]);
  const [entry, setEntry] = useState<WorkspaceEdit | undefined>(() =>
    initial.answer === undefined ? undefined : newItem('copy', initial.answer));
  const [original, setOriginal] = useState<WorkspaceEdit | undefined>(entry);
  const [busy, setBusy] = useState(initial.answer === undefined);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [confirmation, confirm] = useState<'close' | 'delete' | 'list'>();
  const [conflict, setConflict] = useState(false);
  const [lookup, setLookup] = useState<{ id?: string } | undefined>(() => initial.answer === undefined ? initial : undefined);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  const compact = useCompactLayout();
  const dirty = entry !== original && JSON.stringify(entry) !== JSON.stringify(original);
  const category = categories[tab];
  const shown = items.filter(item => item.kind === tab);
  const locked = busy || editing;
  const inForm = !!entry;
  const canUse = entry && (entry.kind === 'device'
    || (entry.kind === 'project' && (entry.body.instructions.trim() || entry.body.notes.some(note => note.trim()))));
  const selected = entry && entry.kind !== 'copy' ? selection[entry.kind] : undefined;

  const changeView = (item?: WorkspaceEdit) => {
    if (item) setTab(item.kind);
    setEntry(item);
    setOriginal(item);
    setSaved(false);
    setProblem('');
    setConflict(false);
    confirm(undefined);
  };
  useLayoutEffect(() => {
    if (!busy) heading.current?.focus();
  }, [busy, tab, confirmation, inForm]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    if (!lookup) return;
    const abort = controller.current = new AbortController();
    void (async () => {
      try {
        if (lookup.id) {
          const { item } = await ChatAPI.getChatItem(lookup.id, abort.signal);
          if (item.id !== lookup.id) throw new Error('This item could not be verified.');
          if (!abort.signal.aborted) changeView(item);
        } else {
          const result = await ChatAPI.listChatItems(abort.signal);
          if (!abort.signal.aborted) { setItems(result.items); changeView(); }
        }
      } catch (error) {
        if (!abort.signal.aborted) setProblem(error instanceof Error ? error.message : 'Could not load your workspace.');
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    })();
    return () => abort.abort();
  }, [lookup]);
  useEffect(() => () => controller.current?.abort(), []);

  const load = (id?: string) => {
    setBusy(true);
    setProblem('');
    setLookup({ id });
  };
  const leave = (action: 'close' | 'list', discard = false) => {
    if (editing || (busy && !lookup)) return;
    if (dirty && !discard) { confirm(action); return; }
    if (action === 'close') onClose();
    else { changeView(); load(); }
  };

  const act = async (run: (signal: AbortSignal) => Promise<void>) => {
    if (locked) return;
    const abort = controller.current = new AbortController();
    setLookup(undefined);
    setBusy(true);
    setProblem('');
    setSaved(false);
    confirm(undefined);
    try {
      await run(abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return;
      setProblem(error instanceof Error ? error.message : 'Could not complete the request.');
      if (error instanceof APIError && error.code === 'workspace_changed') setConflict(true);
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  };
  const select = (item: WorkspaceItem) => {
    if (item.kind === 'copy') return;
    const { id, title, revision, kind } = item;
    onSelection({ ...selection, [kind]: { id, title, revision } });
  };
  const save = (use = false) => {
    if (!entry || !generation) return;
    void act(async signal => {
      const { item } = await ChatAPI.saveChatItem(entry, generation, signal);
      if (signal.aborted) return;
      if (!matches(entry, item)) throw new Error('Could not confirm this save. Your working copy is still here.');
      changeView(item);
      setSaved(true);
      if (use || selected?.id === item.id) select(item);
      if (use) onClose();
    });
  };
  const remove = () => {
    if (!entry?.id || !entry.revision || !generation) return;
    const item = entry as WorkspaceItem;
    void act(async signal => {
      const result = await ChatAPI.deleteChatItem(item, generation, signal);
      if (!result?.success) throw new Error('Deletion could not be confirmed.');
      if (signal.aborted) return;
      if (item.kind !== 'copy' && selected?.id === item.id) onSelection({ ...selection, [item.kind]: undefined });
      leave('list', true);
    });
  };
  const update = (edit: WorkspaceEdit) => {
    setSaved(false);
    setProblem('');
    setEntry(edit);
  };
  const disabled = locked || !entry?.title.trim() || conflict;

  return (
    <NativeDialog open fullWidth fullScreen={compact} maxWidth={tab === 'copy' && entry ? 'lg' : 'sm'}
      onClose={() => confirmation ? confirm(undefined) : leave('close')} aria-labelledby="wf-work-title" className="wf-work">
      <NativeDialogTitle>
        <span className="wf-row">
          <Icon name={entry ? category.icon : 'pin'} />
          <span id="wf-work-title" style={{ flex: 1 }}>{entry ? category.title : 'My workspace'}</span>
          <button className="wf-icon-btn" aria-label="Close workspace" type="button" disabled={editing || (busy && !lookup)}
            onClick={() => leave('close')}><Icon name="close" /></button>
        </span>
      </NativeDialogTitle>
      <NativeDialogContent dividers>
        <div className="wf-stack" ref={heading} tabIndex={-1} style={{ outline: 0 }}>
          {confirmation ? (
            <div className="wf-stack" role="alert">
              <strong>{confirmation === 'delete' ? `Delete “${entry?.title}”?` : 'Discard unsaved changes?'}</strong>
              {confirmation === 'delete' && <span>Saved chats, drafts and earlier replies will stay intact.</span>}
              <div className="wf-row">
                <button type="button" className="wf-btn wf-btn-outlined" onClick={() => confirm(undefined)}>Cancel</button>
                <button type="button" className="wf-btn wf-btn-error" onClick={() =>
                  confirmation === 'delete' ? remove() : leave(confirmation, true)}>
                  {confirmation === 'delete' ? 'Confirm delete' : 'Discard changes'}</button>
              </div>
            </div>
          ) : <>
            {busy && <span role="status"><Spinner size={16} /> Working…</span>}
            {problem && <BannerAlert severity="error" role="alert">{problem}</BannerAlert>}
            {conflict && <p className="wf-note">Your edits are still here. Keep a copy before opening the latest version.</p>}
            {saved && <span role="status" className="wf-note">Saved to your workspace.</span>}
            {!entry ? <>
              <div className="wf-row" role="group" aria-label="Workspace sections">
                {(['device','project','copy'] as const).map(kind => (
                  <button type="button" className="wf-btn wf-btn-sm" key={kind} aria-pressed={tab === kind}
                    style={{ flex: 1 }} onClick={() => setTab(kind)}>
                    {!compact && <Icon name={categories[kind].icon} size={16} />}{categories[kind].label}
                  </button>
                ))}
              </div>
              <p className="wf-note">{category.help}</p>
              {!busy && problem && <button type="button" className="wf-btn" onClick={() => load()}>Reload workspace</button>}
              {shown.map(item => (
                <button type="button" className="wf-btn wf-btn-outlined wf-work-item" key={item.id} disabled={busy}
                  onClick={() => load(item.id)}>
                  <span>{item.title}</span>
                  <span className="wf-detail">{tab !== 'copy' && selection[tab]?.id === item.id ? 'Selected' :
                    new Date(item.updated_at).toLocaleDateString()}</span>
                </button>
              ))}
              {!busy && !problem && !shown.length && <span className="wf-detail">No saved {category.label.toLowerCase()} yet.</span>}
              {'add' in category && <button className="wf-btn wf-btn-contained" style={{ alignSelf: 'start' }}
                type="button" disabled={busy} onClick={() => changeView(newItem(tab))}><Icon name="plus" />{category.add}</button>}
              <p className="wf-detail">Private to your account. Items expire one year after the last save.
                Deletion cannot remove text already used in a chat.</p>
            </> : <>
              <NativeTextField label={entry.kind === 'device' ? 'Profile name' : entry.kind === 'project' ? 'Project name' : 'Copy name'}
                value={entry.title} maxLength={160} disabled={locked} onChange={e => update({ ...entry, title: e.target.value })} />
              <div inert={busy} className="wf-stack">
                {entry.kind === 'device' && <DeviceForm body={entry.body} update={body => update({ ...entry, body })} />}
                {entry.kind === 'project' && <ProjectForm item={entry} update={update} currentChat={currentChat}
                  dirty={dirty} open={id => { void act(signal => onOpenChat(id, signal)); }} />}
                {entry.kind === 'copy' && <AnswerEditor body={entry.body} title={entry.title}
                  update={body => update({ ...entry, body })} editing={editing} setEditing={setEditing} />}
              </div>
              {entry.kind !== 'copy' && <p className="wf-note">
                “Use for this question” includes {entry.kind === 'project' ? 'instructions and notes only' : 'your selected details'}.
                Automatic replies use no tools with this context. Choosing Microsoft or Forum allows that lookup.
                Deletion cannot retract earlier replies.
              </p>}
              <div className="wf-row">
                <span className="wf-detail" style={{ flex: 1 }}>
                  {!generation ? 'Sign in to save copies to your workspace.' : entry.expires_at
                    ? `Expires ${new Date(entry.expires_at).toLocaleDateString()} unless saved again.` : 'Private to your account for one year after saving.'}
                </span>
                {entry.id && <button type="button" className="wf-btn wf-btn-sm" style={{ color: 'var(--wf-error)' }}
                  disabled={locked} onClick={() => confirm('delete')}><Icon name="trash" size={16} />Delete</button>}
              </div>
            </>}
          </>}
        </div>
      </NativeDialogContent>
      {!confirmation && <NativeDialogActions>
        {entry && generation && <button className="wf-btn wf-btn-sm" type="button" disabled={locked}
          style={{ marginRight: 'auto' }} onClick={() => leave('list')}>My workspace</button>}
        {entry && generation ? <>
          {(dirty || !entry.id || !canUse) && <button className={canUse ? 'wf-btn wf-btn-outlined' : 'wf-btn wf-btn-contained'}
            type="button" disabled={disabled || (!dirty && !!entry.id)} onClick={() => save()}>Save</button>}
          {!!canUse && <button className="wf-btn wf-btn-contained" type="button" disabled={disabled} onClick={() => {
            if (dirty || !entry.id) save(true);
            else { select(entry as WorkspaceItem); onClose(); }
          }}>{dirty || !entry.id ? 'Save and use' : 'Use for this question'}</button>}
        </> : <button className="wf-btn" type="button" disabled={locked} onClick={() => leave('close')}>Done</button>}
      </NativeDialogActions>}
    </NativeDialog>
  );
}
