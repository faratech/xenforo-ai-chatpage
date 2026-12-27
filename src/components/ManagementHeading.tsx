import { Icon } from './icons';
import { NativeDialogTitle } from './NativeDialog';
import { Tooltip } from './Tooltip';

interface HeadingProps {
  id: string;
  title: string;
  subtitle: string;
  closeLabel: string;
  disabled: boolean;
  onClose: () => void;
}

export function ManagementHeading({ id, title, subtitle, closeLabel, disabled, onClose }: HeadingProps) {
  return (
    <NativeDialogTitle id={id} className="wf-management-title">
      {title}
      <div className="wf-detail">
        {subtitle}
      </div>
      <Tooltip title="Close">
        <button type="button" className="wf-icon-btn" aria-label={closeLabel} onClick={onClose}
          disabled={disabled}>
          <Icon name="close" />
        </button>
      </Tooltip>
    </NativeDialogTitle>
  );
}
