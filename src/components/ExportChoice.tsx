import type { ReactNode } from 'react';

interface ExportChoiceProps {
  title: string;
  description: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}

export const ExportChoice = ({ title, description, icon, disabled, onClick }: ExportChoiceProps) => (
  <button
    type="button"
    className="wf-btn wf-btn-outlined"
    disabled={disabled}
    onClick={onClick}
    style={{
      width: '100%',
      justifyContent: 'flex-start',
      alignItems: 'flex-start',
      gap: 10,
      padding: '10px 12px',
      textAlign: 'left',
    }}
  >
    {icon}
    <span style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>{title}</span>
      <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.4, fontWeight: 400, color: 'var(--wf-muted)' }}>
        {description}
      </span>
    </span>
  </button>
);
