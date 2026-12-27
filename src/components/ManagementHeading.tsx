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
    <NativeDialogTitle id={id} style={{ position: 'relative', paddingRight: 52 }}>
      {title}
      <div className="wf-detail" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 400 }}>
        {subtitle}
      </div>
      <Tooltip title="Close">
        <button type="button" className="wf-icon-btn" aria-label={closeLabel} onClick={onClose}
          disabled={disabled} style={{ position: 'absolute', right: 12, top: 12 }}>
          <Icon name="close" />
        </button>
      </Tooltip>
    </NativeDialogTitle>
  );
}
