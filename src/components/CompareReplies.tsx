import { useMemo, useState } from 'react';
import { isTranscriptMessage } from '../services/localMessages';
import { reportClientEvent } from '../services/telemetry';
import type { Conversation } from '../types';
import { NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeSelect } from './NativeDialog';
import { useCompactLayout } from './StartupPrimitives';

/** Resolve selections against the current account state on every update.
 * A fork can keep the same message IDs as its parent. */
export function CompareReplies({ family, current, onClose }: {
  family: Conversation[]; current: string; onClose: () => void;
}) {
  const groups = useMemo(() => family.map((chat, index) => ({
    value: chat.id,
    label: `${index + 1}. ${chat.title}${chat.id === current ? ' (current)' : ''}`,
    replies: chat.messages.filter(m => m.role === 'ai' && (m.status ?? 'complete') === 'complete'
      && !m.id.endsWith('_welcome') && isTranscriptMessage(m) && m.rawContent.trim()),
  })).filter(group => group.replies.length), [family, current]);
  const [picked, pick] = useState(() => {
    const left = groups.find(g => g.value === current) ?? groups[0];
    return [left, groups.find(g => g !== left)].map(g => [g?.value, g?.replies.slice(-1)[0]?.id]);
  });
  const compact = useCompactLayout();
  const selected = picked.map(([id, msg]) => {
    const chat = groups.find(g => g.value === id);
    return { chat, answer: chat?.replies.find(m => m.id === msg) };
  });
  const same = selected[0].answer && selected[0].answer.rawContent === selected[1].answer?.rawContent;
  return (
    <NativeDialog open onClose={onClose} fullWidth fullScreen={compact} maxWidth="lg" aria-labelledby="wf-compare">
      <NativeDialogTitle id="wf-compare">Compare replies</NativeDialogTitle>
      <NativeDialogContent dividers>
        {groups.length < 2 ? <p role="status">Complete a reply in another approach to compare them here.</p> :
          <div className="wf-stack">
            {same && <span role="status" className="wf-note">These replies have identical text. Pick a different reply to compare.</span>}
            <div className={compact ? 'wf-stack' : 'wf-work-grid'}>
              {selected.map(({ chat, answer }, i) => {
                const update = (id: string, msg?: string) => pick(picked.map((pair, n) => n === i ? [id, msg] : pair));
                const label = i ? 'Second' : 'First';
                return <section key={i} className="wf-stack-sm" style={{ minWidth: 0 }}>
                  <NativeSelect label={label + ' approach'} value={chat?.value ?? ''}
                    options={[...(!chat ? [{ value: '', label: 'Choose an approach' }] : []), ...groups]}
                    onChange={value => {
                      const next = groups.find(g => g.value === value);
                      if (next && next === selected[1-i].chat) pick([picked[1], picked[0]]);
                      else if (next) update(value, next.replies.slice(-1)[0]?.id);
                    }} />
                  {chat && <NativeSelect label={label + ' reply'} value={answer?.id ?? ''}
                    options={[...(!answer ? [{ value: '', label: 'Choose a reply' }] : []), ...chat.replies.map((m, j) => ({
                      value: m.id, label: `${j + 1}. ${m.rawContent.slice(0, 65)}`,
                    }))]} onChange={value => update(chat.value, value)} />}
                  {answer ? <pre className="wf-pre-box" role="region" style={{ maxHeight: '46dvh' }} tabIndex={0} dir="auto"
                    aria-label={label + ' reply text'}>{answer.rawContent}</pre>
                    : <p role="status">This reply is no longer available.</p>}
                </section>;
              })}
            </div>
          </div>}
      </NativeDialogContent>
      <NativeDialogActions>
        {groups.length > 1 && <button className="wf-btn" type="button" onClick={() => {
          pick([picked[1], picked[0]]);
          reportClientEvent('comparison', { outcome: 'swap_replies' });
        }}>Swap replies</button>}
        <button className="wf-btn wf-btn-contained" type="button" onClick={onClose}>Done</button>
      </NativeDialogActions>
    </NativeDialog>
  );
}
