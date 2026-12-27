import { useEffect, useMemo, useRef, useState } from 'react';
import { CaptchaRequiredError, ChatAPI } from '../services/api';
import { useSecurityCheck } from '../services/turnstile';
import { lineChanges } from '../services/lineChanges';
import { reportClientEvent } from '../services/telemetry';
import type { WorkspaceBody } from '../services/workspace';
import { downloadFile } from '../utils/downloadFile';
import { generateTurnId } from '../utils/ids';
import { writeClipboardText } from './managementDialogHelpers';
import { NativeSelect, NativeTextField } from './NativeDialog';
import { Icon } from './icons';

type Copy = WorkspaceBody['copy'];
const bytes = (text: string) => new TextEncoder().encode(text).length;
const formats = [
  { value: 'md', label: 'Markdown (.md)' },
  { value: 'conf', label: 'Configuration (.conf)' },
  { value: 'ps1', label: 'PowerShell (.ps1)' },
];

function snippet(source: string) {
  const match = /^```(powershell|pwsh|ps1|ini|config|conf|toml|yaml|yml|xml|json)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/im.exec(source);
  if (!match?.[2]) return;
  return { text: match[2], format: /^(powershell|pwsh|ps1)$/i.test(match[1]) ? 'ps1' as const : 'conf' as const };
}

/** A textarea reports LF even for CRLF input. Retain the document's convention on edits. */
function editedText(source: string, value: string) {
  const endings = source.match(/\r\n?|\n/g);
  if (!endings) return value;
  let index = 0;
  return value.replace(/\n/g, () => endings[index++] ?? endings[0]);
}

/** Some replies mirror the request envelope. Offer only its exact document
 * field for review, keep the raw reply and leave JSON source files alone. */
function proposedDocument(reply: string, source: Copy) {
  if (!reply.trimStart().startsWith('{')) return;
  try { JSON.parse(source.text); return; } catch { /* Ordinary text document. */ }
  try {
    const parsed = JSON.parse(reply) as Record<string, unknown>;
    if (parsed.format === source.format && Object.keys(parsed).length === 2
      && typeof parsed.document === 'string' && parsed.document.trim() && !parsed.document.includes('\0')) {
      return parsed.document;
    }
  } catch { /* Plain text beginning with a brace. */ }
}

function Changes({ before, after, proposed }: { before: string; after: string; proposed: boolean }) {
  const [open, toggle] = useState(proposed);
  const rows = useMemo(() => open ? lineChanges(before, after) : undefined, [open, before, after]);
  const added = rows?.filter(r => r.kind === 'Added').length;
  const removed = rows?.filter(r => r.kind === 'Removed').length;
  return <details className="wf-note" open={open} onToggle={e => {
    const value = e.currentTarget.open;
    if (value && !open) reportClientEvent('comparison', { outcome: 'view_changes' });
    toggle(value);
  }}>
    <summary>{proposed ? 'Changes from your copy' : 'Changes from original'}
      {rows && ` · ${added} added, ${removed} removed`}</summary>
    {open && (rows ? <div className="wf-pre-box" role="region" tabIndex={0} aria-label="Line changes">
      {rows.map(({ text, kind, number }, i) => {
        const sign = kind === 'Removed' ? '−' : kind === 'Added' ? '+' : ' ';
        const color = kind === 'Removed' ? 'var(--wf-error)' : 'var(--wf-primary)';
        return <div key={i} style={{ display: 'flex', color: sign === ' ' ? 'var(--wf-muted)' : color }}>
          <span className="wf-sr-only">{kind} line </span>
          <span style={{ minWidth: '6ch', userSelect: 'none' }}>{sign}{number} </span>
          <span style={{ minWidth: 0 }}>{text.replace(/\r?\n$|\r$/, '')}
            {sign !== ' ' && <small style={{ userSelect: 'none' }}>
              {text.endsWith('\r\n') ? ' ⟨CRLF⟩' : text.endsWith('\n') ? ' ⟨LF⟩' : text.endsWith('\r') ? ' ⟨CR⟩' : ' ⟨no newline⟩'}
            </small>}
          </span>
        </div>;
      })}
    </div> : <p>These texts are too large to highlight. Review both full versions above.</p>)}
  </details>;
}

export function AnswerEditor({ body, title, update, editing, setEditing }: {
  body: Copy; title: string; update: (body: Copy) => void; editing: boolean; setEditing: (busy: boolean) => void;
}) {
  const [undo, setUndo] = useState<Copy[]>([]);
  const [instruction, setInstruction] = useState('');
  const [proposal, setProposal] = useState<string>();
  const [raw, showRaw] = useState(false);
  const [notice, setNotice] = useState('');
  const [challenge, setChallenge] = useState<{ resume: (token: string) => void }>();
  const controller = useRef<AbortController | null>(null);
  const proposalPane = useRef<HTMLDivElement>(null);
  const code = useMemo(() => snippet(body.original), [body.original]);
  const length = bytes(body.text);
  const previewing = proposal !== undefined;
  const documentText = useMemo(() => !editing && proposal ? proposedDocument(proposal, body) : undefined,
    [editing, proposal, body]);
  const displayed = raw ? proposal : documentText ?? proposal;

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (challenge || previewing) proposalPane.current?.scrollIntoView?.({ block: 'nearest' });
  }, [challenge, previewing]);
  useSecurityCheck(challenge, (pending, token) => {
    if (pending !== challenge) return;
    setChallenge(undefined);
    pending.resume(token);
  }, setNotice);

  const change = (value: Partial<Copy>) => {
    if (editing) return;
    setUndo(list => [...list.slice(-29), body]);
    update({ ...body, ...value });
    setNotice('');
    setProposal(undefined);
  };
  const finish = (result?: string, message = '') => {
    controller.current?.abort();
    controller.current = null;
    setEditing(false);
    setChallenge(undefined);
    setNotice(message);
    setProposal(result);
  };
  const ask = () => {
    if (controller.current || !body.text.trim() || !instruction.trim()) return;
    if (!navigator.onLine) { setNotice('Reconnect to request an edit.'); return; }
    const turnId = generateTurnId();
    const abort = controller.current = new AbortController();
    const revision = { format: body.format, text: body.text };
    setEditing(true);
    showRaw(false);
    setProposal('');
    const request = async (captchaToken?: string) => {
      if (abort.signal.aborted) return;
      setNotice('');
      let preview = '';
      let frame = 0;
      const paint = () => {
        frame = 0;
        if (!abort.signal.aborted) setProposal(preview);
      };
      try {
        const result = await ChatAPI.sendMessage(instruction, {
          revision, turnId, captchaToken, signal: abort.signal,
          onChunk(text) {
            const first = !preview;
            preview = text;
            if (first) paint();
            else if (!frame) frame = requestAnimationFrame(paint);
          },
        });
        if (abort.signal.aborted) return;
        if (!result.text.trim() || bytes(result.text) > 65536) finish(undefined, 'No usable edit was returned. Your copy is unchanged.');
        else if (result.text === revision.text) finish(undefined, 'No changes were proposed.');
        else finish(result.text);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (error instanceof CaptchaRequiredError && !captchaToken) setChallenge({ resume: request });
        else finish(undefined, 'The edit could not be completed. Your copy is unchanged. Try again.');
      } finally {
        if (frame) cancelAnimationFrame(frame);
      }
    };
    void request();
  };
  const copy = async () => {
    try { await writeClipboardText(body.text); setNotice('Copy placed on clipboard.'); }
    catch { setNotice('Select the text in your copy and copy it manually.'); }
  };
  const download = () => {
    const name = title.replace(/[^a-z0-9 _.-]/gi, '_').trim().slice(0, 100) || 'answer';
    try { downloadFile({ filename: `${name}.${body.format}`, blob: new Blob([body.text], { type: 'text/plain;charset=utf-8' }) }); }
    catch { setNotice('Download failed. Try copying the text.'); }
  };

  return (
    <>
      <div className="wf-row">
        <NativeSelect label="File format" value={body.format} options={formats} disabled={editing}
          onChange={format => change({ format: format as Copy['format'] })} />
        {code && body.text === body.original && <button className="wf-btn wf-btn-outlined wf-btn-sm" type="button"
          disabled={editing} onClick={() => change(code)}>Use code block</button>}
      </div>
      <details className="wf-note">
        <summary>Original answer</summary>
        <pre className="wf-pre-box" dir="auto">{body.original}</pre>
      </details>
      <div className="wf-work-grid">
        <div className="wf-stack-sm">
          <NativeTextField multiline minRows={10} label="Your copy" value={body.text} readOnly={editing}
            monospace spellCheck={false} onChange={e => change({ text: editedText(body.text, e.target.value) })}
            helperText={`${length.toLocaleString()} bytes · Plain text only. Review code before using it.`} />
          <div className="wf-row">
            <button className="wf-btn wf-btn-sm" type="button" disabled={!undo.length || editing} onClick={() => {
              update(undo[undo.length - 1]); setUndo(list => list.slice(0, -1)); setProposal(undefined); setNotice('');
            }}>Undo</button>
            <button className="wf-btn wf-btn-sm" type="button" disabled={editing || body.text === body.original}
              onClick={() => change({ text: body.original })}>Restore original</button>
            <button className="wf-btn wf-btn-sm" type="button" onClick={() => { void copy(); }}>
              <Icon name="copy" size={16} />Copy text</button>
            <button className="wf-btn wf-btn-sm" type="button" onClick={download}><Icon name="download" size={16} />Download</button>
          </div>
        </div>
        {displayed !== undefined && <div className="wf-stack-sm" ref={proposalPane}>
          <NativeTextField multiline minRows={10} readOnly monospace spellCheck={false} label="Proposed edit" value={displayed}
            onChange={() => {}} helperText={editing ? 'Waiting for a complete revision…' : 'Review the changes before applying.'} />
          {challenge && <div id="turnstile-container" role="group" aria-label="Security check" />}
          {editing ? <div className="wf-row">
            <button className="wf-btn wf-btn-outlined" type="button" onClick={() => {
              finish(undefined, 'Edit stopped. Your copy is unchanged.');
              reportClientEvent('comparison', { outcome: 'edit_cancelled' });
            }}>Stop edit</button>
            {challenge && <button className="wf-btn" type="button" onClick={() => setChallenge({ ...challenge })}>Retry check</button>}
          </div> : <div className="wf-row">
            <button className="wf-btn wf-btn-contained" type="button" onClick={() => {
              change({ text: displayed }); setInstruction(''); reportClientEvent('comparison', { outcome: 'edit_accepted' });
            }}>Apply edit</button>
            <button className="wf-btn" type="button" onClick={() => {
              setProposal(undefined); reportClientEvent('comparison', { outcome: 'edit_discarded' });
            }}>Discard proposal</button>
            {documentText !== undefined && <button className="wf-btn wf-btn-sm" type="button" onClick={() => showRaw(!raw)}>
              {raw ? 'Show document text' : 'Show raw reply'}</button>}
          </div>}
        </div>}
      </div>
      {!editing && (displayed !== undefined || body.original !== body.text) && (
        <Changes key={String(previewing)} before={previewing ? body.text : body.original}
          after={displayed ?? body.text} proposed={previewing} />
      )}
      <div className="wf-stack-sm wf-section-divided">
        <NativeTextField label="Request an AI edit" placeholder="For example, turn this into a checklist"
          value={instruction} onChange={e => setInstruction(e.target.value)} disabled={editing}
          helperText="Only your current text, file format and edit request go to the AI. Asking uses one message." />
        <div className="wf-row">
          <button type="button" className="wf-btn wf-btn-outlined"
            disabled={editing || !instruction.trim() || !body.text.trim() || length > 65536 || bytes(instruction) > 4096}
            onClick={ask}>Propose edit</button>
          <span role="status" className="wf-note">{notice || (length > 65536 ? 'Limit your copy to 64 KiB for AI editing or saving.'
            : bytes(instruction) > 4096 ? 'Shorten the request to 4 KiB.' : '')}</span>
        </div>
      </div>
    </>
  );
}
