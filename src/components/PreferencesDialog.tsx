import { useEffect, useState } from 'react';
import { BannerAlert } from './StartupPrimitives';
import {
  NativeDialog,
  NativeDialogActions,
  NativeDialogContent,
  NativeDialogTitle,
  NativeSelect,
} from './NativeDialog';
import {
  AudioService,
  TTS_VOICES,
  saveStoredTTSPreferences,
  type TTSPreferences,
  type TTSVoice,
} from '../services/speech';
import { pwaInstallPrompt, type InstallPromptOutcome } from '../services/pwa';
import {
  completionNotificationsSupported,
  getCompletionNotificationPreference,
  requestCompletionNotifications,
  setCompletionNotificationPreference,
} from '../services/completionNotifications';

export interface PreferencesDialogProps {
  open: boolean;
  onClose: () => void;
  voiceEnabled: boolean;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;
const voiceLabel = (voice: string): string => voice.charAt(0).toUpperCase() + voice.slice(1);
const VOICE_SELECT_OPTIONS = TTS_VOICES.map(voice => ({ value: voice, label: voiceLabel(voice) }));
const SPEED_SELECT_OPTIONS = SPEED_OPTIONS.map(speed => ({ value: String(speed), label: `${speed}×` }));

const SHORTCUTS = [
  { label: 'Send message', keys: ['Enter'] },
  { label: 'Add a new line', keys: ['Shift', 'Enter'] },
  { label: 'Search chat history', keys: ['Ctrl/⌘', 'K'] },
  { label: 'Save a message edit', keys: ['Ctrl/⌘', 'Enter'] },
  { label: 'Cancel a message edit', keys: ['Esc'] },
] as const;

const iconProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true as const, focusable: 'false' as const, style: { flexShrink: 0, color: 'var(--wf-primary)' } };
const SettingsIcon = () => <svg {...iconProps}><path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.09-.16-.26-.25-.44-.25-.06 0-.12.01-.17.03l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.06-.02-.12-.03-.18-.03-.17 0-.34.09-.43.25l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.09.16.26.25.44.25.06 0 .12-.01.17-.03l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.06.02.12.03.18.03.17 0 .34-.09.43-.25l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z" /></svg>;
const InstallIcon = () => <svg {...iconProps}><path d="M20 17H4V5h8V3H4c-1.11 0-2 .89-2 2v12a2 2 0 0 0 2 2h4v2h8v-2h4c1.1 0 2-.9 2-2v-3h-2v3zm-3-3 5-5-1.41-1.41L18 10.17V3h-2v7.17l-2.59-2.58L12 9l5 5z" /></svg>;
const NotificationsIcon = () => <svg {...iconProps}><path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2zm-2 1H8v-6c0-2.48 1.51-4.5 4-4.5s4 2.02 4 4.5v6z" /></svg>;
const VoiceIcon = () => <svg {...iconProps}><path d="M9 13c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0-6c1.1 0 2 .9 2 2s-.9 2-2 2-2-.9-2-2 .9-2 2-2zm0 8c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4zm-6 4c.22-.72 3.31-2 6-2 2.7 0 5.8 1.29 6 2H3zM15.08 7.05c.84 1.18.84 2.71 0 3.89l1.68 1.69c2.02-2.02 2.02-5.07 0-7.27l-1.68 1.69zM20.07 2l-1.63 1.63c2.77 3.02 2.77 7.56 0 10.74L20.07 16c3.9-3.89 3.91-9.95 0-14z" /></svg>;
const KeyboardIcon = () => <svg {...iconProps}><path d="M20 7v10H4V7h16m0-2H4c-1.1 0-1.99.9-1.99 2L2 17c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm-9 3h2v2h-2zm0 3h2v2h-2zM8 8h2v2H8zm0 3h2v2H8zm-3 0h2v2H5zm0-3h2v2H5zm3 6h8v2H8zm6-3h2v2h-2zm0-3h2v2h-2zm3 3h2v2h-2zm0-3h2v2h-2z" /></svg>;

const KeyboardShortcut = ({ label, keys }: (typeof SHORTCUTS)[number]) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '4px 0' }}>
    <dt style={{ fontSize: '0.875rem' }}>{label}</dt>
    <dd aria-label={`${label}: ${keys.join(' plus ')}`} style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      {keys.map((key, index) => (
        <span key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {index > 0 && <span aria-hidden style={{ fontSize: 11, color: 'var(--wf-muted)' }}>+</span>}
          <kbd
            aria-hidden
            style={{
              minWidth: 28,
              padding: '2px 6px',
              border: '1px solid var(--wf-border)',
              borderBottomWidth: 2,
              borderRadius: 5,
              background: 'var(--wf-hover)',
              color: 'var(--wf-muted)',
              fontFamily: 'inherit',
              fontSize: 11,
              fontWeight: 700,
              lineHeight: 1.35,
              textAlign: 'center',
            }}
          >
            {key}
          </kbd>
        </span>
      ))}
    </dd>
  </div>
);

const installOutcomeText = (outcome: InstallPromptOutcome): string => {
  if (outcome === 'accepted') return 'WindowsForum AI was added to this device.';
  if (outcome === 'dismissed') return 'Installation was cancelled.';
  return 'Installation is not currently offered by this browser.';
};

export const PreferencesDialog = ({ open, onClose, voiceEnabled }: PreferencesDialogProps) => {
  const [preferences, setPreferences] = useState<TTSPreferences>(() => AudioService.getPreferences());
  const [installAvailable, setInstallAvailable] = useState(pwaInstallPrompt.available);
  const [installing, setInstalling] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    () => getCompletionNotificationPreference() === 'enabled'
  );
  const [requestingNotifications, setRequestingNotifications] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeIsError, setNoticeIsError] = useState(false);

  useEffect(() => {
    pwaInstallPrompt.start();
    return pwaInstallPrompt.subscribe(setInstallAvailable);
  }, []);

  const updatePreferences = (patch: Partial<TTSPreferences>) => {
    const next = saveStoredTTSPreferences({ ...preferences, ...patch });
    AudioService.configure(next);
    setPreferences(next);
    setNoticeIsError(false);
    setNotice('Voice preferences saved on this device.');
  };

  const installApp = async () => {
    if (installing) return;
    setInstalling(true);
    setNotice(null);
    setNoticeIsError(false);
    try {
      setNotice(installOutcomeText(await pwaInstallPrompt.prompt()));
    } catch {
      setNoticeIsError(true);
      setNotice('The install prompt could not be opened. Try again or use your browser’s install menu.');
    } finally {
      setInstalling(false);
    }
  };

  const toggleCompletionNotifications = async () => {
    if (requestingNotifications) return;
    setRequestingNotifications(true);
    setNotice(null);
    setNoticeIsError(false);
    try {
      if (notificationsEnabled) {
        setCompletionNotificationPreference('disabled');
        setNotificationsEnabled(false);
        setNotice('Completion notifications are off on this device.');
        return;
      }
      const permission = await requestCompletionNotifications();
      if (permission === 'granted') {
        setNotificationsEnabled(true);
        setNotice('Completion notifications are on for this device.');
      } else if (permission === 'denied') {
        setNotice('Notifications are blocked by your browser. Allow them in site settings to turn this on.');
      } else {
        setNotice('Completion notifications are not supported by this browser.');
      }
    } catch {
      setNoticeIsError(true);
      setNotice('Notification permission could not be requested. Check your browser settings and try again.');
    } finally {
      setRequestingNotifications(false);
    }
  };

  const closeDialog = () => {
    if (installing || requestingNotifications) return;
    setNotice(null);
    setNoticeIsError(false);
    onClose();
  };

  return (
    <NativeDialog
      open={open}
      onClose={closeDialog}
      fullWidth
      maxWidth="xs"
      aria-labelledby="wf-chat-settings-title"
    >
      <NativeDialogTitle id="wf-chat-settings-title">
        <span className="wf-row">
          <SettingsIcon />
          <span>Chat settings</span>
        </span>
      </NativeDialogTitle>
      <NativeDialogContent dividers>
        <div className="wf-stack" style={{ gap: 18 }}>
          {notice && <BannerAlert severity={noticeIsError ? 'error' : 'info'} role={noticeIsError ? 'alert' : 'status'}>{notice}</BannerAlert>}

          <section aria-labelledby="wf-install-heading">
            <div className="wf-row" style={{ marginBottom: 6 }}>
              <InstallIcon />
              <h3 id="wf-install-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>Install app</h3>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
              Open WindowsForum AI in its own window and keep a launcher on this device.
            </p>
            <button
              type="button"
              className="wf-btn wf-btn-outlined wf-btn-sm"
              disabled={!installAvailable || installing}
              onClick={() => { void installApp(); }}
            >
              <InstallIcon />
              {installing ? 'Opening installer…' : 'Install WindowsForum AI'}
            </button>
            {!installAvailable && (
              <div style={{ marginTop: 6, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                If your browser supports installation, use its app or “Add to home screen” menu.
              </div>
            )}
          </section>

          <hr style={{ margin: 0, border: 'none', borderTop: '1px solid var(--wf-border)' }} />

          <section aria-labelledby="wf-notifications-heading">
            <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
              <NotificationsIcon />
              <div>
                <h3 id="wf-notifications-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>Completion notifications</h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                  Notify you when a response finishes while this tab is in the background.
                </p>
              </div>
            </div>
            <button
              type="button"
              className="wf-btn wf-btn-outlined wf-btn-sm"
              disabled={!completionNotificationsSupported() || requestingNotifications}
              onClick={() => { void toggleCompletionNotifications(); }}
            >
              <NotificationsIcon />
              {requestingNotifications
                ? 'Checking permission…'
                : notificationsEnabled ? 'Turn off notifications' : 'Turn on notifications'}
            </button>
            {!completionNotificationsSupported() && (
              <div style={{ marginTop: 6, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                This browser does not support desktop notifications.
              </div>
            )}
          </section>

          {voiceEnabled && (
            <>
              <hr style={{ margin: 0, border: 'none', borderTop: '1px solid var(--wf-border)' }} />
              <section aria-labelledby="wf-voice-heading">
                <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
                  <VoiceIcon />
                  <div>
                    <h3 id="wf-voice-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>Read aloud</h3>
                    <p style={{ margin: '2px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                      Used when you play an assistant answer.
                    </p>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
                  <NativeSelect
                    label="Voice"
                    value={preferences.voice}
                    options={VOICE_SELECT_OPTIONS}
                    onChange={value => updatePreferences({ voice: value as TTSVoice })}
                  />
                  <NativeSelect
                    label="Speed"
                    value={String(preferences.speed)}
                    options={SPEED_SELECT_OPTIONS}
                    onChange={value => updatePreferences({ speed: Number(value) })}
                  />
                </div>
              </section>
            </>
          )}

          <hr style={{ margin: 0, border: 'none', borderTop: '1px solid var(--wf-border)' }} />

          <section aria-labelledby="wf-shortcuts-heading">
            <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
              <KeyboardIcon />
              <div>
                <h3 id="wf-shortcuts-heading" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>Keyboard shortcuts</h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.875rem', color: 'var(--wf-muted)' }}>
                  Move through chat without leaving the keyboard.
                </p>
              </div>
            </div>
            <dl style={{ margin: 0 }}>
              {SHORTCUTS.map(shortcut => <KeyboardShortcut key={shortcut.label} {...shortcut} />)}
            </dl>
          </section>
        </div>
      </NativeDialogContent>
      <NativeDialogActions>
        <button type="button" className="wf-btn" onClick={closeDialog} disabled={installing || requestingNotifications}>Done</button>
      </NativeDialogActions>
    </NativeDialog>
  );
};
