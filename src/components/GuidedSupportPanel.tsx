import { useEffect, useRef, useState } from 'react';
import { BannerAlert, ExpandMoreIcon } from './StartupPrimitives';
import { NativeSelect, NativeTextField } from './NativeDialog';
import { ChatAPI, type SupportCase } from '../services/api';
import { SUPPORT_OUTCOMES } from './SupportResponseDetails';

export function GuidedSupportPanel({ activeCase, onSelect, onUpdated, disabled, onManage }: {
  activeCase?: SupportCase;
  onSelect: (supportCase: SupportCase | null) => void;
  onUpdated: (supportCase: SupportCase) => void;
  disabled: boolean;
  onManage: () => void;
}) {
  const [expanded, setExpanded] = useState(!activeCase);
  const [cases, setCases] = useState<SupportCase[]>([]);
  const [description, setDescription] = useState('');
  const [version, setVersion] = useState('');
  const [build, setBuild] = useState('');
  const [changes, setChanges] = useState('');
  const [facts, setFacts] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const factsEdit = useRef<{ caseId?: string; dirty: boolean }>({ dirty: false });

  useEffect(() => {
    const controller = new AbortController();
    const loadCases = async () => {
      const first = await ChatAPI.listSupportCases({ signal: controller.signal, limit: 50 });
      const second = first.next_cursor ? await ChatAPI.listSupportCases({ signal: controller.signal, limit: 50, cursor: first.next_cursor }) : undefined;
      return [...first.cases, ...(second?.cases ?? [])];
    };
    void loadCases().then(result => { if (!controller.signal.aborted) setCases(result); })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load support cases. You can continue chatting.'); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (factsEdit.current.caseId === activeCase?.id && factsEdit.current.dirty) return;
    factsEdit.current = { caseId: activeCase?.id, dirty: false };
    setFacts(activeCase?.progress?.confirmed_facts.join('\n') ?? '');
    setChanges(activeCase?.progress?.recent_changes ?? '');
  }, [activeCase?.id, activeCase?.revision, activeCase?.progress]);

  const saveFacts = async () => {
    if (!activeCase) return;
    const confirmed = facts.split('\n').map(line => line.trim()).filter(Boolean);
    const encoder = new TextEncoder();
    if (confirmed.length > 30 || confirmed.some(line => encoder.encode(line).byteLength > 500) || encoder.encode(changes).byteLength > 4000) {
      setError('Use at most 30 facts of 500 UTF-8 bytes each, and 4,000 bytes for recent changes.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await ChatAPI.updateSupportCaseProgress(activeCase.id, activeCase.revision, {
        confirmed_facts: confirmed,
        recent_changes: changes,
        attempts: activeCase.progress?.attempts ?? [],
      });
      factsEdit.current.dirty = false;
      onUpdated(result.case);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save case facts.');
    } finally {
      setBusy(false);
    }
  };

  const caseOptions = [
    { value: '', label: 'Choose a case' },
    ...[...new Map([...(activeCase ? [activeCase] : []), ...cases].map(item => [item.id, item])).values()]
      .map(item => ({ value: item.id, label: item.title })),
  ];

  return (
    <div className="wf-card" style={{ margin: '8px 12px 0', padding: 0, flexShrink: 0, overflow: 'hidden' }}>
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
        <span>{activeCase ? `Troubleshooting: ${activeCase.title}` : 'Troubleshoot Windows'}</span>
        <span style={{ display: 'inline-flex', transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform 150ms ease' }}>
          <ExpandMoreIcon size={18} />
        </span>
      </button>
      {expanded && (
        <div className="wf-stack" style={{ padding: '12px 14px 14px', borderTop: '1px solid var(--wf-border)', maxHeight: '45dvh', overflowY: 'auto' }}>
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
            Choose a case to include its reviewed PC details and previous results in your answers.
          </p>
          <NativeSelect
            label="Support case"
            value={activeCase?.id ?? ''}
            options={caseOptions}
            disabled={disabled || busy}
            onChange={value => {
              const selected = cases.find(item => item.id === value);
              if (selected) void ChatAPI.getSupportCase(selected.id).then(result => onSelect(result.case)).catch(cause => setError(String(cause)));
            }}
          />
          {activeCase && (
            <>
              <p style={{ margin: 0, fontSize: '0.875rem' }}>{activeCase.description}</p>
              <span style={{ fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                {Object.values(activeCase.pc_profile ?? {}).join(' · ') || 'PC details not supplied'} · Revision {activeCase.revision}
              </span>
              <NativeTextField
                multiline
                minRows={2}
                label="Confirmed facts (one per line)"
                value={facts}
                onChange={event => { factsEdit.current.dirty = true; setFacts(event.target.value); }}
                disabled={disabled || busy}
                maxLength={12000}
              />
              <NativeTextField
                multiline
                minRows={2}
                label="Recent changes"
                value={changes}
                onChange={event => { factsEdit.current.dirty = true; setChanges(event.target.value); }}
                disabled={disabled || busy}
                maxLength={4000}
              />
              <div className="wf-row">
                <button type="button" className="wf-btn wf-btn-outlined wf-btn-sm" disabled={disabled || busy} onClick={() => void saveFacts()}>
                  Save reviewed facts
                </button>
                <button
                  type="button"
                  className="wf-btn wf-btn-sm"
                  disabled={disabled || busy}
                  onClick={() => {
                    setBusy(true);
                    setError('');
                    void ChatAPI.getSupportCase(activeCase.id)
                      .then(result => { factsEdit.current.dirty = false; onUpdated(result.case); })
                      .catch(cause => setError(cause instanceof Error ? cause.message : 'Could not reload the saved case.'))
                      .finally(() => setBusy(false));
                  }}
                >
                  Reload saved case
                </button>
              </div>
              {activeCase.progress?.attempts.map(attempt => (
                <div key={attempt.id} style={{ fontSize: '0.875rem' }}>
                  <div><strong>{attempt.check}</strong> · {SUPPORT_OUTCOMES[attempt.outcome]}</div>
                  {attempt.observed_result && <div style={{ color: 'var(--wf-muted)' }}>{attempt.observed_result}</div>}
                </div>
              ))}
            </>
          )}
          {!creating ? (
            <div className="wf-row">
              <button type="button" className="wf-btn wf-btn-outlined wf-btn-sm" disabled={disabled || busy} onClick={() => setCreating(true)}>New guided case</button>
              <button type="button" className="wf-btn wf-btn-sm" onClick={onManage}>Manage cases and forum draft</button>
              {activeCase && <button type="button" className="wf-btn wf-btn-sm" disabled={disabled || busy} onClick={() => onSelect(null)}>Return to ordinary chat</button>}
            </div>
          ) : (
            <div className="wf-stack-sm">
              <NativeTextField multiline minRows={2} label="What is going wrong?" value={description} onChange={event => setDescription(event.target.value)} maxLength={4000} />
              <NativeTextField label="Windows version" placeholder="Windows 11 24H2" value={version} onChange={event => setVersion(event.target.value)} maxLength={100} />
              <NativeTextField label="OS build (optional)" value={build} onChange={event => setBuild(event.target.value)} maxLength={100} />
              <div className="wf-row">
                <button
                  type="button"
                  className="wf-btn wf-btn-contained wf-btn-sm"
                  disabled={disabled || busy || !description.trim()}
                  onClick={() => {
                    setBusy(true);
                    setError('');
                    void ChatAPI.upsertSupportCase({ title: description.trim().slice(0, 100), description: description.trim(), pc_profile: { os_name: 'Windows', os_version: version, build } }, 0)
                      .then(result => { setCases(previous => [result.case, ...previous]); onSelect(result.case); setCreating(false); setDescription(''); })
                      .catch(cause => setError(cause instanceof Error ? cause.message : 'Could not create the case.'))
                      .finally(() => setBusy(false));
                  }}
                >
                  Create and use case
                </button>
                <button type="button" className="wf-btn wf-btn-sm" disabled={busy} onClick={() => setCreating(false)}>Cancel</button>
              </div>
            </div>
          )}
          {error && <BannerAlert severity="warning">{error}</BannerAlert>}
        </div>
      )}
    </div>
  );
}
