import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

export function useMediaMinWidth(minWidthPx: number): boolean {
  const query = `(min-width:${minWidthPx}px)`;
  const [matches, setMatches] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : true
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export function useCompactLayout(): boolean {
  const [compact, setCompact] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 899.95px)').matches
      : false
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 899.95px)');
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return compact;
}

export function Spinner({
  size = 24,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
}: {
  size?: number;
  'aria-label'?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}) {
  return (
    <span
      className="wf-spinner"
      role={ariaLabel ? 'progressbar' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      style={{ width: size, height: size }}
    />
  );
}

export function BannerAlert({
  severity = 'info',
  variant = 'standard',
  role = 'alert',
  action,
  onClose,
  className = '',
  style,
  children,
}: {
  severity?: 'error' | 'warning' | 'info' | 'success';
  variant?: 'standard' | 'outlined';
  role?: string;
  action?: ReactNode;
  onClose?: () => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      className={`wf-alert wf-alert-${severity} wf-alert-${variant}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <div className="wf-alert-message">{children}</div>
      {(action || onClose) && (
        <div className="wf-alert-action">
          {action}
          {onClose && (
            <button
              type="button"
              className="wf-btn wf-btn-text wf-btn-sm"
              aria-label="Close"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface SvgIconProps {
  size?: number;
  className?: string;
}

const makeIcon = (path: string, testId: string) => function SvgIcon({ size = 20, className }: SvgIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      data-testid={testId}
      className={className}
      style={{ flexShrink: 0 }}
    >
      <path d={path} />
    </svg>
  );
};

export const AddIcon = makeIcon('M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z', 'AddIcon');
export const CheckIcon = makeIcon('M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z', 'CheckIcon');
export const ExpandMoreIcon = makeIcon('M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z', 'ExpandMoreIcon');
export const LightbulbIcon = makeIcon('M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7', 'LightbulbIcon');
export const MenuIcon = makeIcon('M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z', 'MenuIcon');
export const MoreVertIcon = makeIcon('M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2m0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2m0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2', 'MoreVertIcon');
export const CloudDoneOutlinedIcon = makeIcon('M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96M19 18H6c-2.21 0-4-1.79-4-4 0-2.05 1.53-3.76 3.56-3.97l1.07-.11.5-.95C8.08 7.14 9.94 6 12 6c2.62 0 4.88 1.86 5.39 4.43l.3 1.5 1.53.11c1.56.1 2.78 1.41 2.78 2.96 0 1.65-1.35 3-3 3m-9-3.82-2.09-2.09L6.5 13.5 10 17l6.01-6.01-1.41-1.41z', 'CloudDoneOutlinedIcon');
export const CloudOffOutlinedIcon = makeIcon('M24 15c0-2.64-2.05-4.78-4.65-4.96C18.67 6.59 15.64 4 12 4c-1.33 0-2.57.36-3.65.97l1.49 1.49C10.51 6.17 11.23 6 12 6c3.04 0 5.5 2.46 5.5 5.5v.5H19c1.66 0 3 1.34 3 3 0 .99-.48 1.85-1.21 2.4l1.41 1.41c1.09-.92 1.8-2.27 1.8-3.81M4.41 3.86 3 5.27l2.77 2.77h-.42C2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h11.73l2 2 1.41-1.41zM6 18c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73l8 8z', 'CloudOffOutlinedIcon');
export const AttachFileOutlinedIcon = makeIcon('M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6z', 'AttachFileOutlinedIcon');
export const ForumOutlinedIcon = makeIcon('M15 4v7H5.17L4 12.17V4zm1-2H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1V3c0-.55-.45-1-1-1m5 4h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1', 'ForumOutlinedIcon');
export const SearchOutlinedIcon = makeIcon('M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14', 'SearchOutlinedIcon');
export const TroubleshootOutlinedIcon = makeIcon('M22 20.59 18.41 17c.99-1.39 1.59-3.12 1.59-5 0-4.97-4.03-9-9-9s-9 4.03-9 9h2c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C7.01 19.99 8.9 21 11 21c1.88 0 3.61-.6 5-1.59L19.59 23zM11 8v4l3 2 .75-1.23-2.25-1.5V8z', 'TroubleshootOutlinedIcon');
