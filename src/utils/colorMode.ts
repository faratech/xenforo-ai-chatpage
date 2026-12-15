import type { ColorMode } from '../components/ColorModeContext';

interface ForumThemeApi {
  config?: { style?: Partial<Record<ColorMode, string | null>> };
  StyleVariation?: { updateVariation?: (variation: string | null) => unknown };
}

const STORAGE_KEY = 'wf_chat_color_mode';
const isMode = (value: unknown): value is ColorMode => value === 'light' || value === 'dark';

const forumTheme = (): ForumThemeApi | undefined => (window as Window & { XF?: ForumThemeApi }).XF;

/**
 * The forum owns light/dark wherever the chat is embedded: it stamps
 * data-color-scheme on <html> for an explicit choice and leaves it off to
 * follow the system. The stored value is only for the standalone page.
 */
export const resolveColorMode = (): ColorMode => {
  const forumMode = document.documentElement.getAttribute('data-color-scheme');
  if (isMode(forumMode)) return forumMode;
  if (!forumTheme()?.StyleVariation) {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (isMode(stored)) return stored;
    } catch { /* storage is optional */ }
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

/**
 * Switch theme through the forum's own style-variation API when it is there, so
 * the header above the chat changes too and the choice follows the visitor.
 */
export const setColorMode = (mode: ColorMode): void => {
  const forum = forumTheme();
  const variation = forum?.config?.style?.[mode];
  if (variation && forum?.StyleVariation?.updateVariation) {
    forum.StyleVariation.updateVariation(variation);
    return;
  }
  try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* storage is optional */ }
  document.documentElement.setAttribute('data-color-scheme', mode);
};
