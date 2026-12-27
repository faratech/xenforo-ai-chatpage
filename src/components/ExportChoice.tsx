import type { ReactNode } from 'react';

interface ExportChoiceProps {
  title: string;
  description: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}

export const ExportChoice = ({ title, description, icon, disabled, onClick }: ExportChoiceProps) => (
  <button type="button" className="wf-btn wf-btn-outlined wf-export" disabled={disabled} onClick={onClick}>
    {icon}
    <span>
      <strong>{title}</strong>
      <span className="wf-detail">{description}</span>
    </span>
  </button>
);
