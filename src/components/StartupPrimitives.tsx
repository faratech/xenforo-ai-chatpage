import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

export function useMediaQuery(query: string, fallback = false): boolean {
  const [matches, setMatches] = useState(() => globalThis.matchMedia?.(query).matches ?? fallback);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export const useCompactLayout = () => useMediaQuery('(max-width: 899.95px)');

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
