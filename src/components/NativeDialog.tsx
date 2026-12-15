import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface NativeDialogProps {
  open: boolean;
  onClose?: () => void;
  maxWidth?: 'xs' | 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  fullScreen?: boolean;
  keepMounted?: boolean;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-label'?: string;
  className?: string;
  children: React.ReactNode;
}

export const NativeDialog: React.FC<NativeDialogProps> = ({
  open,
  onClose,
  maxWidth = 'sm',
  fullWidth = false,
  fullScreen = false,
  keepMounted = false,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
  className,
  children,
}) => {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    returnFocusRef.current = prev;

    const surface = surfaceRef.current;
    if (surface) {
      const autoTarget = surface.querySelector<HTMLElement>('[data-autofocus="true"], [autofocus]');
      if (autoTarget) {
        autoTarget.focus();
      } else {
        const firstFocusable = surface.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        (firstFocusable ?? surface).focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!onCloseRef.current) return;
        // Only close the topmost open dialog.
        const openDialogs = document.querySelectorAll('.wf-dialog-surface[data-open="true"]');
        if (openDialogs.length > 0 && openDialogs[openDialogs.length - 1] !== surfaceRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !surfaceRef.current) return;
      const focusables = Array.from(surfaceRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter(el => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      const active = document.activeElement;
      const focusWasInsideOrBody = !active || active === document.body || surface?.contains(active);
      if (target && target.isConnected && focusWasInsideOrBody) {
        target.focus();
      }
    };
  }, [open]);

  if (!open && !keepMounted) return null;

  const container = typeof document !== 'undefined'
    ? (document.getElementById('wf-chat-window') ?? document.getElementById('react-chat-container') ?? document.body)
    : null;

  const node = (
    <div
      className={open ? 'MuiModal-root wf-dialog-backdrop' : 'MuiModal-root MuiModal-hidden wf-dialog-backdrop is-hidden'}
      aria-hidden={!open || undefined}
      style={open ? undefined : { display: 'none' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
        data-open={open ? 'true' : 'false'}
        tabIndex={-1}
        className={`wf-dialog-surface wf-dialog-${maxWidth}${fullWidth ? ' is-full-width' : ''}${fullScreen ? ' is-fullscreen MuiDialog-paperFullScreen' : ''}${className ? ` ${className}` : ''}`}
      >
        {children}
      </div>
    </div>
  );

  return container ? createPortal(node, container) : node;
};

export const NativeDialogTitle: React.FC<{
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ id, className, style, children }) => (
  <h2 id={id} className={`wf-dialog-title${className ? ` ${className}` : ''}`} style={style}>
    {children}
  </h2>
);

export const NativeDialogContent: React.FC<{
  dividers?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ dividers = false, className, style, children }) => (
  <div
    className={`wf-dialog-content${dividers ? ' has-dividers' : ''}${className ? ` ${className}` : ''}`}
    style={style}
  >
    {children}
  </div>
);

export const NativeDialogActions: React.FC<{
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ className, style, children }) => (
  <div className={`wf-dialog-actions${className ? ` ${className}` : ''}`} style={style}>
    {children}
  </div>
);

export interface NativeTextFieldProps {
  id?: string;
  label?: string;
  'aria-label'?: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  placeholder?: string;
  helperText?: React.ReactNode;
  error?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  multiline?: boolean;
  minRows?: number;
  maxRows?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
  type?: string;
  spellCheck?: boolean;
  monospace?: boolean;
  className?: string;
  style?: React.CSSProperties;
  inputRef?: React.Ref<HTMLInputElement & HTMLTextAreaElement>;
}

export const NativeTextField: React.FC<NativeTextFieldProps> = ({
  id: providedId,
  label,
  'aria-label': ariaLabel,
  value,
  onChange,
  onKeyDown,
  placeholder,
  helperText,
  error = false,
  disabled = false,
  readOnly = false,
  required = false,
  autoFocus = false,
  multiline = false,
  minRows = 3,
  maxLength,
  min,
  max,
  step,
  type = 'text',
  spellCheck,
  monospace = false,
  className,
  style,
}) => {
  const autoId = useId();
  const id = providedId ?? autoId;
  const helperId = helperText ? `${id}-helper` : undefined;
  const controlClass = `wf-field-control${error ? ' is-error' : ''}${monospace ? ' is-mono' : ''}`;

  return (
    <div className={`wf-field${className ? ` ${className}` : ''}`} style={style}>
      {label && (
        <label className="wf-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      {multiline ? (
        <textarea
          id={id}
          className={controlClass}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          rows={minRows}
          maxLength={maxLength}
          spellCheck={spellCheck}
          aria-label={ariaLabel}
          aria-invalid={error || undefined}
          aria-describedby={helperId}
          data-autofocus={autoFocus ? 'true' : undefined}
        />
      ) : (
        <input
          id={id}
          type={type}
          className={controlClass}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          maxLength={maxLength}
          min={min}
          max={max}
          step={step}
          spellCheck={spellCheck}
          aria-label={ariaLabel}
          aria-invalid={error || undefined}
          aria-describedby={helperId}
          data-autofocus={autoFocus ? 'true' : undefined}
        />
      )}
      {helperText && (
        <div id={helperId} className={`wf-field-helper${error ? ' is-error' : ''}`}>
          {helperText}
        </div>
      )}
    </div>
  );
};

export interface NativeCheckboxProps {
  id?: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  label: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

export const NativeCheckbox: React.FC<NativeCheckboxProps> = ({
  id: providedId,
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
  className,
}) => {
  const autoId = useId();
  const id = providedId ?? autoId;
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label htmlFor={id} className={`wf-checkbox-label${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}>
      <input
        ref={inputRef}
        id={id}
        type="checkbox"
        className="wf-checkbox-input"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <span>{label}</span>
    </label>
  );
};

export interface NativeSelectOption {
  value: string;
  label: string;
}

export interface NativeSelectProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly NativeSelectOption[];
  disabled?: boolean;
  helperText?: React.ReactNode;
  className?: string;
}

export const NativeSelect: React.FC<NativeSelectProps> = ({
  id: providedId,
  label,
  value,
  onChange,
  options,
  disabled = false,
  helperText,
  className,
}) => {
  const autoId = useId();
  const id = providedId ?? autoId;
  const labelId = `${id}-label`;
  const listboxId = `${id}-listbox`;
  const helperId = helperText ? `${id}-helper` : undefined;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find(opt => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`wf-field wf-select-wrap${className ? ` ${className}` : ''}`} style={{ position: 'relative' }}>
      <label id={labelId} className="wf-field-label" htmlFor={id}>
        {label}
      </label>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-labelledby={labelId}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-describedby={helperId}
        disabled={disabled}
        className="wf-field-control wf-select-trigger"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left', cursor: disabled ? 'not-allowed' : 'pointer' }}
        onMouseDown={(event) => {
          if (disabled) return;
          event.preventDefault();
          setOpen(current => !current);
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selected?.label ?? ''}
        </span>
        <span aria-hidden="true" style={{ fontSize: 11, opacity: 0.7, marginLeft: 8 }}>▾</span>
      </button>
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-labelledby={labelId}
          className="wf-floating-menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            zIndex: 1500,
            margin: 0,
            listStyle: 'none',
            maxHeight: 240,
            overflowY: 'auto',
          }}
        >
          {options.map(option => (
            <li
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`wf-msg-menu-item${option.value === value ? ' is-selected' : ''}`}
              style={{ fontWeight: option.value === value ? 600 : 400 }}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
      {helperText && (
        <div id={helperId} className="wf-field-helper">
          {helperText}
        </div>
      )}
    </div>
  );
};

export interface NativeChipProps {
  label: React.ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'error';
  icon?: React.ReactNode;
  className?: string;
}

export const NativeChip: React.FC<NativeChipProps> = ({
  label,
  onDelete,
  deleteLabel,
  disabled = false,
  tone = 'default',
  icon,
  className,
}) => (
  <span className={`wf-chip wf-chip-${tone}${className ? ` ${className}` : ''}`}>
    {icon && <span className="wf-chip-icon" aria-hidden="true">{icon}</span>}
    <span className="wf-chip-label">{label}</span>
    {onDelete && (
      <button
        type="button"
        className="wf-chip-delete"
        onClick={onDelete}
        onKeyDown={(event) => {
          if (!disabled && (event.key === 'Delete' || event.key === 'Backspace')) {
            event.preventDefault();
            onDelete();
          }
        }}
        disabled={disabled}
        aria-label={deleteLabel ?? `Remove ${typeof label === 'string' ? label : 'item'}`}
      >
        ×
      </button>
    )}
  </span>
);
