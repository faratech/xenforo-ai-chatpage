import { useState } from 'react';
import { BannerAlert, ExpandMoreIcon } from './StartupPrimitives';
import { NativeDialog, NativeDialogContent, NativeSelect, NativeTextField } from './NativeDialog';
import { normalizeResponseDetails, type ChatResponseDetails, type SupportCard, type SupportOutcome } from '../services/supportContracts';

export const SUPPORT_OUTCOMES: Record<SupportOutcome, string> = {
  not_attempted: 'Not attempted', helped: 'Helped', no_change: 'No change', worse: 'Worse',
};

const OUTCOME_OPTIONS = Object.entries(SUPPORT_OUTCOMES).map(([value, label]) => ({ value, label }));

function SupportCheck({ card, onOutcome, disabled }: {
  card: SupportCard;
  onOutcome?: (card: SupportCard, outcome: SupportOutcome, observed: string) => Promise<void>;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [outcome, setOutcome] = useState<SupportOutcome>('not_attempted');
  const [observed, setObserved] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  return (
    <div className="wf-card" style={{ margin: '8px 0', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(current => !current)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 14px',
          border: 'none',
          background: 'transparent',
          color: 'var(--wf-text)',
          font: 'inherit',
          fontWeight: 600,
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <span>{card.check}</span>
        <span style={{ display: 'inline-flex', transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform 150ms ease' }}>
          <ExpandMoreIcon size={18} />
        </span>
      </button>
      {expanded && (
        <div className="wf-stack-sm" style={{ padding: '0 14px 14px', borderTop: '1px solid var(--wf-border)', paddingTop: 12 }}>
          <p style={{ margin: 0, fontSize: '0.875rem' }}>{card.explanation}</p>
          <p style={{ margin: 0, fontSize: '0.875rem' }}><strong>Expected result: </strong>{card.expected_result}</p>
          {card.command && <pre className="wf-pre-box">{card.command}</pre>}
          {card.evidence_ids.length > 0 && <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Evidence: {card.evidence_ids.join(', ')}</span>}
          {onOutcome && (
            <>
              <NativeSelect
                label="Result of this check"
                value={outcome}
                options={OUTCOME_OPTIONS}
                onChange={value => setOutcome(value as SupportOutcome)}
                disabled={saving || disabled}
              />
              <NativeTextField
                label="What happened?"
                multiline
                minRows={2}
                value={observed}
                onChange={event => setObserved(event.target.value)}
                maxLength={2000}
                disabled={saving || disabled}
              />
              <div>
                <button
                  type="button"
                  className="wf-btn wf-btn-outlined wf-btn-sm"
                  disabled={saving || disabled}
                  onClick={() => {
                    setSaving(true);
                    setMessage('');
                    void onOutcome(card, outcome, observed)
                      .then(() => setMessage('Result saved to your support case.'))
                      .catch(error => setMessage(error instanceof Error ? error.message : 'Could not save the result.'))
                      .finally(() => setSaving(false));
                  }}
                >
                  Save result to case
                </button>
              </div>
            </>
          )}
          {message && <p role="status" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--wf-muted)' }}>{message}</p>}
        </div>
      )}
    </div>
  );
}

export function SupportResponseDetails({ details: rawDetails, onOutcome, disabled }: {
  details: ChatResponseDetails;
  onOutcome?: (card: SupportCard, outcome: SupportOutcome, observed: string) => Promise<void>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const details = normalizeResponseDetails(rawDetails);
  if (!details) return null;
  return (
    <div style={{ margin: '8px 0' }}>
      {details.cards?.map(card => <SupportCheck key={card.id} card={card} onOutcome={onOutcome} disabled={disabled} />)}
      <button type="button" className="wf-btn wf-btn-sm" onClick={() => setOpen(true)} aria-haspopup="dialog">
        View evidence and context
      </button>
      <NativeDialog
        open={open}
        onClose={() => setOpen(false)}
        aria-label="Evidence and context"
        fullWidth
        maxWidth="sm"
      >
        <NativeDialogContent style={{ padding: 20 }}>
          <div className="wf-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>Evidence and context</h2>
              <button type="button" className="wf-btn wf-btn-sm" onClick={() => setOpen(false)}>Close</button>
            </div>
            {details.context && (
              <div className="wf-stack-sm">
                <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600 }}>Context used</h3>
                <p style={{ margin: 0, fontSize: '0.875rem' }}>{details.context.mode === 'troubleshoot' ? 'Guided Windows troubleshooting' : 'Chat'}</p>
                {details.context.case_id && <p style={{ margin: 0, fontSize: '0.875rem' }}>Support case revision {details.context.case_revision ?? 'unavailable'}</p>}
                <p style={{ margin: 0, fontSize: '0.875rem' }}>Selected attachments: {details.context.included_attachment_ids.length}</p>
                <p style={{ margin: 0, fontSize: '0.875rem' }}>{details.context.recovery_used ? 'Recovery included' : 'Recovery window'}: {details.context.history_items} recent messages, up to {details.context.history_item_bytes.toLocaleString()} bytes each.</p>
                {details.context.history_truncated && <BannerAlert severity="info">Older or longer messages were omitted from recovery. Reviewed case facts are supplied separately.</BannerAlert>}
              </div>
            )}
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600 }}>Sources and diagnostic evidence</h3>
            {!details.evidence?.length && (
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                No detailed source records were supplied for this response. Links in the answer remain available.
              </p>
            )}
            {details.evidence?.map(evidence => (
              <div key={evidence.id} id={`evidence-${evidence.id}`} style={{ borderTop: '1px solid var(--wf-border)', paddingTop: 12 }}>
                <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--wf-muted)' }}>
                  {evidence.kind === 'microsoft' ? 'Microsoft documentation' : evidence.kind === 'forum' ? 'WindowsForum' : evidence.kind === 'diagnostic' ? 'Your diagnostic' : 'Web source'} · {evidence.id}
                </div>
                {evidence.url ? (
                  <a href={evidence.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', color: 'var(--wf-primary)', fontWeight: 600, marginTop: 2 }}>
                    {evidence.title}
                  </a>
                ) : (
                  <div style={{ fontWeight: 600, marginTop: 2 }}>{evidence.title}</div>
                )}
                {evidence.excerpt && (
                  <blockquote style={{ margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                    {evidence.excerpt}
                  </blockquote>
                )}
                {evidence.line_start && <div style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Submitted text, lines {evidence.line_start}–{evidence.line_end ?? evidence.line_start}</div>}
                {evidence.published_at && <div style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Published: {evidence.published_at}</div>}
                {evidence.retrieved_at && <div style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>Retrieved: {evidence.retrieved_at}</div>}
              </div>
            ))}
          </div>
        </NativeDialogContent>
      </NativeDialog>
    </div>
  );
}
