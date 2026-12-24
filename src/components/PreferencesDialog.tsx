import { useEffect, useState } from 'react';
import { BannerAlert } from './StartupPrimitives';
import { Icon } from './icons';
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
      } else if (permission === 'default') {
        setNotice('Notifications are still off. Choose Allow when your browser asks.');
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
        Chat settings
      </NativeDialogTitle>
      <NativeDialogContent dividers>
        <div className="wf-stack" style={{ gap: 26 }}>
          {notice && <BannerAlert severity={noticeIsError ? 'error' : 'info'} role={noticeIsError ? 'alert' : 'status'}>{notice}</BannerAlert>}

          <section aria-labelledby="wf-install-heading">
            <div className="wf-row" style={{ marginBottom: 6 }}>
              <h3 id="wf-install-heading" className="wf-section-title">Install app</h3>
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
              <Icon name="install" />
              {installing ? 'Opening installer…' : 'Install WindowsForum AI'}
            </button>
            {!installAvailable && (
              <div style={{ marginTop: 6, fontSize: '0.75rem', color: 'var(--wf-muted)' }}>
                If your browser supports installation, use its app or “Add to home screen” menu.
              </div>
            )}
          </section>

          <section aria-labelledby="wf-notifications-heading">
            <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
              <div>
                <h3 id="wf-notifications-heading" className="wf-section-title">Completion notifications</h3>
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
              <Icon name="bell" />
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
              <section aria-labelledby="wf-voice-heading">
                <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
                  <div>
                    <h3 id="wf-voice-heading" className="wf-section-title">Read aloud</h3>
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

          <section aria-labelledby="wf-shortcuts-heading">
            <div className="wf-row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
              <div>
                <h3 id="wf-shortcuts-heading" className="wf-section-title">Keyboard shortcuts</h3>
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
