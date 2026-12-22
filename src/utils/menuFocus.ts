const ITEMS = '[role="menuitem"]:not(:disabled)';

export const focusFirstMenuItem = (menu: HTMLElement | null): void => {
  menu?.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
};

/** Arrow keys, Home and End for a role="menu" container. */
export const moveMenuFocus = (event: React.KeyboardEvent<HTMLElement>): void => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(ITEMS));
  if (!items.length) return;
  event.preventDefault();
  const active = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? active + 1
        : active <= 0 ? items.length - 1 : active - 1;
  items[next % items.length].focus();
};
