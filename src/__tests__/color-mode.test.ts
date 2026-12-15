import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveColorMode, setColorMode } from '../utils/colorMode';

const host = window as Window & { XF?: unknown };

afterEach(() => {
  delete host.XF;
  localStorage.clear();
  document.documentElement.removeAttribute('data-color-scheme');
  vi.unstubAllGlobals();
});

describe('color mode', () => {
  it('changes the forum style variation when the chat is embedded', () => {
    const updateVariation = vi.fn();
    host.XF = { config: { style: { light: 'default', dark: 'alternate' } }, StyleVariation: { updateVariation } };
    setColorMode('dark');
    expect(updateVariation).toHaveBeenCalledExactlyOnceWith('alternate');
    expect(localStorage.length).toBe(0);
    expect(document.documentElement).not.toHaveProperty('dataset.colorScheme');
  });

  it('remembers the choice itself on the standalone page', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    setColorMode('dark');
    expect(document.documentElement.getAttribute('data-color-scheme')).toBe('dark');
    document.documentElement.removeAttribute('data-color-scheme');
    expect(resolveColorMode()).toBe('dark');
  });

  it('lets an explicit forum theme win over a remembered one', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    localStorage.setItem('wf_chat_color_mode', 'dark');
    document.documentElement.setAttribute('data-color-scheme', 'light');
    expect(resolveColorMode()).toBe('light');
  });
});
