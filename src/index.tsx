import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App, { type AppProps } from './App';
import { ColorModeContext, type ColorMode } from './components/ColorModeContext';
import { TooltipLayer } from './components/Tooltip';
import { ErrorBoundary } from './components/ErrorBoundary';
import { trackHostShellOffset } from './utils/hostShell';
import { resolveColorMode } from './utils/colorMode';

const ThemedApp = (props: AppProps) => {
  const [mode, setMode] = useState<ColorMode>(resolveColorMode);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => setMode(resolveColorMode());
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
    media.addEventListener('change', refresh);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', refresh);
    };
  }, []);

  return (
    <ColorModeContext value={mode}>
      {/* All baseline resets, theme tokens, and chat styling live on this
          wrapper — never on <html>/<body> — so the surrounding XenForo
          page is unaffected by the embed. */}
      <div id="react-chat-container" data-wf-theme={mode}>
        <App {...props} />
        <TooltipLayer />
      </div>
    </ColorModeContext>
  );
};

export const mountApp = (props: AppProps = {}): void => {
  const rootElement = document.getElementById('root');
  if (!rootElement) throw new Error('Root element not found');

  // Before render: the shell is pinned below the forum header and needs its
  // height, and doing it here avoids a frame of the chat sitting under it.
  trackHostShellOffset();

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <ThemedApp {...props} />
      </ErrorBoundary>
    </React.StrictMode>
  );
};
