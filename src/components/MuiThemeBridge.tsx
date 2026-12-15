import { useMemo, type ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { useColorMode, type ColorMode } from './ColorModeContext';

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

const themeCache: Partial<Record<ColorMode, ReturnType<typeof makeTheme>>> = {};
const getCachedTheme = (mode: ColorMode) => (themeCache[mode] ??= makeTheme(mode));

export function MuiThemeBridge({ children }: { children: ReactNode }) {
  const mode = useColorMode();
  const theme = useMemo(() => getCachedTheme(mode), [mode]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
