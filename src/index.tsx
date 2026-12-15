import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import ScopedCssBaseline from '@mui/material/ScopedCssBaseline';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import './index.css';
import App, { type AppProps } from './App';
import { TooltipLayer } from './components/Tooltip';
import { ErrorBoundary } from './components/ErrorBoundary';
import { trackHostShellOffset } from './utils/hostShell';

type ColorMode = 'light' | 'dark';

const resolveMode = (): ColorMode => {
  const xenforoMode = document.documentElement.getAttribute('data-color-scheme');
  if (xenforoMode === 'light' || xenforoMode === 'dark') return xenforoMode;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

const WF = {
  primary: '#0f6cbd',
  primaryHover: '#0c5aa0',
  accent: '#115ea3',
  pressed: '#07426f',
  light: {
    page: '#eff5f6', paper: '#ffffff', alt: '#f8fafb', border: '#ebebeb', text: '#1a1b1b', muted: '#5f6060', error: '#d9214e',
  },
  dark: {
    page: '#1f2021', paper: '#292929', alt: '#383a3a', border: '#44474a', text: '#ffffff', muted: '#cfcfcf', error: '#ff6b8a',
    primary: '#75b6e7', primaryHover: '#8ac7f0', onPrimary: '#102a43',
  },
};

export const makeTheme = (mode: ColorMode) => {
  const colors = mode === 'dark' ? WF.dark : WF.light;
  const primary = mode === 'dark'
    ? { main: WF.dark.primary, dark: WF.dark.primaryHover, contrastText: WF.dark.onPrimary }
    : { main: WF.primary, dark: WF.primaryHover, contrastText: '#ffffff' };
  return createTheme({
    palette: {
      mode,
      primary,
      secondary: { main: WF.accent, contrastText: '#ffffff' },
      background: { default: colors.page, paper: colors.paper },
      text: { primary: colors.text, secondary: colors.muted },
      divider: colors.border,
      success: { main: '#1f8a5b' },
      error: { main: colors.error },
    },
    shape: { borderRadius: 8 },
    typography: {
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Segoe UI Variable", Roboto, "Helvetica Neue", Arial, "Inter", sans-serif',
      fontSize: 15,
      button: { textTransform: 'none', fontWeight: 600 },
      h6: { fontWeight: 700, fontSize: '1rem' },
      subtitle2: { fontWeight: 700 },
    },
    components: {
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { textTransform: 'none', fontWeight: 600, borderRadius: 8 },
          outlined: { borderColor: colors.border },
        },
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 8 } } },
      // Dialogs must stay inside the scoped styles, delegated tooltips and
      // save-before-update guard, including dialogs loaded after startup.
      MuiDialog: { defaultProps: { container: () => document.getElementById('wf-chat-window') } },
      MuiChip: { styleOverrides: { root: { borderRadius: 999, fontWeight: 500 } } },
      MuiDrawer: { styleOverrides: { paper: { backgroundImage: 'none', borderRight: `1px solid ${colors.border}` } } },
    },
  });
};

const ThemedApp = (props: AppProps) => {
  const [mode, setMode] = useState<ColorMode>(resolveMode);
  const theme = useMemo(() => makeTheme(mode), [mode]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => setMode(resolveMode());
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
    media.addEventListener('change', refresh);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', refresh);
    };
  }, []);

  return (
    <ThemeProvider theme={theme}>
      {/* All baseline resets, theme tokens, and chat styling live on this
          wrapper — never on <html>/<body> — so the surrounding XenForo
          page is unaffected by the embed. */}
      <ScopedCssBaseline
        id="react-chat-container"
        data-wf-theme={mode}
        sx={{
          '--wf-focus-ring': theme.palette.primary.main,
          '--wf-on-primary': theme.palette.primary.contrastText,
          backgroundColor: 'background.default',
          color: 'text.primary',
        }}
      >
        <App {...props} />
        <TooltipLayer />
      </ScopedCssBaseline>
    </ThemeProvider>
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
