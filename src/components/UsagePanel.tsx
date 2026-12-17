import type { UsageData } from '../types';

export type UsageResult = 'loading' | UsageData | null;

function UsageSummary({ value }: { value: UsageResult }) {
  if (value === 'loading') return <>Checking usage…</>;
  if (!value || value.unavailable) return <>Usage information is not available right now. Please try again later.</>;
  if (!value.logged_in) return (
    <>You are chatting as a guest, so no per-account quota is tracked. <a href="/register">Register</a> or <a href="/login">log in</a> for saved history.</>
  );
  const reset = value.reset_at ? new Date(value.reset_at) : null;
  return (
    <>
      <strong>{value.tier === 'premium' ? 'Premium Supporter' : value.tier === 'unlimited' ? 'Staff' : 'Free'}</strong>
      <span><strong>Messages today</strong> {value.used ?? 0} {value.unlimited ? '(no limit)' : 'of ' + (value.limit ?? 0)}</span>
      {!value.unlimited && typeof value.remaining === 'number' && <span>{value.remaining} remaining</span>}
      {typeof value.tokens_today === 'number' && <span>{value.tokens_today.toLocaleString()} tokens today</span>}
      {reset && !Number.isNaN(reset.getTime()) && <span>Resets {reset.toLocaleString()}</span>}
    </>
  );
}

export function UsagePanel({ value, onDismiss }: { value: UsageResult; onDismiss: () => void }) {
  return (
    <aside className="wf-usage-panel" aria-label="Usage">
      <div role="status"><UsageSummary value={value} /></div>
      <button type="button" className="wf-btn wf-btn-sm" onClick={onDismiss} aria-label="Dismiss usage">Dismiss</button>
    </aside>
  );
}
