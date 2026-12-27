/**
 * Publishes the available space between the forum header and its sticky notices.
 *
 * On the XenForo page node the chat is a viewport-pinned shell (`#root` is
 * `position: fixed`, see `_page_node.313`) because the document is not a
 * reliable container: Google's Auto Ads rewrites `.p-pageWrapper`'s height
 * inline with `!important` and injects in-flow slots straight into `<body>`,
 * so anything that measures through document flow can be taken apart
 * underneath it.
 *
 * The value is the forum header's **bottom edge in viewport coordinates**, not
 * its height. Those differ the moment anything sits above the header — a staff
 * bar or a notice, which logged-in members get and guests do not — and using
 * the height put the chat 44px over the logo. The page cannot scroll, so the
 * bottom edge is stable once measured.
 *
 * Watched rather than measured once: the header grows when its logo or avatar
 * finishes loading, and notices can be inserted above it well after first
 * paint.
 */
const HEADER_SELECTOR = '.p-header';
const CSS_VAR = '--wf-shell-top';

export const trackHostShellOffset = (): (() => void) => {
  const header = document.querySelector<HTMLElement>(HEADER_SELECTOR);
  // Standalone route: no forum chrome, and the rule that reads this variable
  // is not present either, so there is nothing to publish.
  if (!header) return () => {};

  let last = -1;
  let lastInset = 0;
  const root = document.getElementById('root');
  let notices = document.querySelector<HTMLElement>('.u-bottomFixer');
  const publish = () => {
    const bottom = Math.max(0, Math.round(header.getBoundingClientRect().bottom));
    // Some phone styles have already reserved room for navigation below
    // #root. Only reserve the overlap with a visible bottom notice.
    const rect = notices?.getBoundingClientRect();
    const edge = rect?.height && root ? root.getBoundingClientRect().bottom : 0;
    const inset = rect?.height && rect.bottom >= edge - 1 ? Math.max(0, Math.ceil(edge - rect.top)) : 0;
    if (bottom !== last) {
      last = bottom;
      document.documentElement.style.setProperty(CSS_VAR, `${bottom}px`);
    }
    if (lastInset !== inset) {
      lastInset = inset;
      root?.style.setProperty('--wf-shell-notice', `${inset}px`);
    }
  };

  publish();

  const cleanups: Array<() => void> = [];
  window.addEventListener('resize', publish);
  cleanups.push(() => window.removeEventListener('resize', publish));

  const wrapper = header.parentElement;

  if (typeof ResizeObserver !== 'undefined') {
    const resize = new ResizeObserver(publish);
    cleanups.push(() => resize.disconnect());

    // Everything that can move the header's bottom edge: the header itself,
    // the wrapper, and each of the wrapper's children. The children matter on
    // their own — a notice above the header growing (a late image, say) resizes
    // neither the header nor necessarily the wrapper, so observing only those
    // two left the shell stale and 52px of the header covered. Measured.
    const bind = () => {
      resize.disconnect();
      resize.observe(header);
      notices = document.querySelector<HTMLElement>('.u-bottomFixer');
      if (notices) {
        resize.observe(notices);
        if (root) resize.observe(root);
      }
      if (wrapper) {
        resize.observe(wrapper);
        for (const child of wrapper.children) resize.observe(child);
      }
      publish();
    };
    bind();

    if (typeof MutationObserver !== 'undefined' && wrapper) {
      // Insertion changes no element's size at all, only the header's
      // position, so no resize observer would ever fire for it. Re-bind so
      // newly added siblings are watched too.
      const mutation = new MutationObserver(bind);
      mutation.observe(wrapper, { childList: true });
      // XenForo may append the bottom fixer after the asynchronous chat entry.
      if (wrapper !== document.body) mutation.observe(document.body, { childList: true });
      cleanups.push(() => mutation.disconnect());
    }
  }

  return () => cleanups.forEach(fn => fn());
};
