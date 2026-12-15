import { cloneElement, useEffect, useId, useRef, type ReactElement } from 'react';

type TipAttributes = {
  'data-wf-tip'?: string;
  'data-wf-tip-side'?: string;
};

/** Keep the control's own accessible name, event handlers and ref intact. */
export function Tooltip({ title, placement, children }: {
  title: string;
  placement?: 'right';
  children: ReactElement<TipAttributes>;
}) {
  return cloneElement(children, { 'data-wf-tip': title, 'data-wf-tip-side': placement });
}

/** One text-only overlay for all chat controls, including the portal dialogs. */
export function TooltipLayer() {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = ref.current;
    const root = tip?.parentElement;
    if (!tip || !root) return;

    let anchor: HTMLElement | null = null;
    let described: HTMLElement | null = null;
    let timer: number | undefined;
    let touching = false;

    const hide = () => {
      window.clearTimeout(timer);
      watch.disconnect();
      if (described) {
        const remaining = (described.getAttribute('aria-describedby') ?? '')
          .split(/\s+/).filter(item => item && item !== id);
        if (remaining.length) described.setAttribute('aria-describedby', remaining.join(' '));
        else described.removeAttribute('aria-describedby');
      }
      anchor = described = null;
      tip.hidden = true;
      tip.textContent = '';
    };

    const position = () => {
      if (!anchor?.isConnected || !anchor.dataset.wfTip || anchor.closest('[aria-hidden="true"]')) {
        hide();
        return;
      }
      if (tip.textContent !== anchor.dataset.wfTip) tip.textContent = anchor.dataset.wfTip;
      // The wrapper around a disabled or absolutely positioned button can
      // have no box of its own. Place the hint beside the visible control.
      const box = anchor.getBoundingClientRect();
      const rect = box.width && box.height ? box : anchor.firstElementChild?.getBoundingClientRect() ?? box;
      const side = anchor.dataset.wfTipSide === 'right' && rect.right + 16 + tip.offsetWidth < window.innerWidth;
      const x = side ? rect.right + 8 : rect.left + (rect.width - tip.offsetWidth) / 2;
      const y = side ? rect.top + (rect.height - tip.offsetHeight) / 2
        : rect.bottom + tip.offsetHeight + 16 < window.innerHeight ? rect.bottom + 8 : rect.top - 8 - tip.offsetHeight;
      tip.style.left = Math.max(8, Math.min(x, window.innerWidth - tip.offsetWidth - 8)) + 'px';
      tip.style.top = Math.max(8, Math.min(y, window.innerHeight - tip.offsetHeight - 8)) + 'px';
    };

    const watch = new MutationObserver(() => {
      if (!anchor?.isConnected || anchor.closest('[aria-hidden="true"]')) hide();
      else if (anchor.dataset.wfTip !== tip.textContent) position();
    });
    const find = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('[data-wf-tip]') : null;
    const describeFocus = () => {
      const focused = document.activeElement;
      if (described || !(focused instanceof HTMLElement) || !anchor?.contains(focused)) return;
      described = focused;
      const previous = focused.getAttribute('aria-describedby');
      focused.setAttribute('aria-describedby', previous ? previous + ' ' + id : id);
    };
    const show = (target: HTMLElement, delay: number) => {
      window.clearTimeout(timer);
      if (target === anchor && !tip.hidden) {
        describeFocus();
        return;
      }
      hide();
      anchor = target;
      timer = window.setTimeout(() => {
        if (!target.isConnected) return hide();
        tip.hidden = false;
        position();
        if (tip.hidden) return;
        describeFocus();
        watch.observe(root, { childList: true, subtree: true, attributeFilter: ['data-wf-tip', 'aria-hidden'] });
      }, delay);
    };
    const enter = (event: PointerEvent) => {
      if (touching || event.pointerType === 'touch') return;
      if (tip.contains(event.target as Node)) {
        window.clearTimeout(timer);
        return;
      }
      const target = find(event.target);
      if (target) show(target, 100);
    };
    const leave = (event: PointerEvent) => {
      if (touching || event.pointerType === 'touch' || !anchor) return;
      if (event.target instanceof Node && !anchor.contains(event.target) && !tip.contains(event.target)) return;
      if (described?.matches(':focus-visible')) return;
      if (event.relatedTarget instanceof Node && (anchor.contains(event.relatedTarget) || tip.contains(event.relatedTarget))) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, 120);
    };
    const focus = (event: FocusEvent) => {
      const target = find(event.target);
      if (target && event.target instanceof Element && event.target.matches(':focus-visible')) show(target, 0);
    };
    const blur = (event: FocusEvent) => {
      if (!touching && event.target instanceof Node && anchor?.contains(event.target)) hide();
    };
    const down = (event: PointerEvent) => {
      hide();
      touching = event.pointerType === 'touch';
      const target = find(event.target);
      if (touching && target) show(target, 700);
    };
    const up = () => {
      if (!touching) return;
      touching = false;
      window.clearTimeout(timer);
      if (tip.hidden) hide();
      else timer = window.setTimeout(hide, 1500);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };

    const controller = new AbortController();
    const { signal } = controller;
    root.addEventListener('pointerover', enter, { signal });
    root.addEventListener('pointerout', leave, { signal });
    root.addEventListener('focusin', focus, { signal });
    root.addEventListener('focusout', blur, { signal });
    root.addEventListener('pointerdown', down, { signal });
    window.addEventListener('pointerup', up, { signal });
    window.addEventListener('pointercancel', () => { touching = false; hide(); }, { signal });
    window.addEventListener('keydown', dismiss, { capture: true, signal });
    window.addEventListener('scroll', hide, { capture: true, signal });
    window.addEventListener('resize', hide, { signal });
    return () => { controller.abort(); hide(); };
  }, [id]);

  return <div id={id} ref={ref} role="tooltip" hidden className="wf-tip" />;
}
