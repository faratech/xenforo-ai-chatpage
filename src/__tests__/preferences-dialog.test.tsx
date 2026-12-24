import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  configure: vi.fn(),
  getPreferences: vi.fn(() => ({ voice: 'alloy', speed: 1 })),
  save: vi.fn((preferences: { voice: string; speed: number }) => preferences),
  start: vi.fn(),
  subscribe: vi.fn((listener: (available: boolean) => void) => {
    listener(true);
    return vi.fn();
  }),
  prompt: vi.fn().mockResolvedValue('accepted'),
  notificationPreference: vi.fn(() => 'disabled'),
  notificationSupported: vi.fn(() => true),
  requestNotifications: vi.fn().mockResolvedValue('granted'),
  setNotificationPreference: vi.fn(),
}));

vi.mock('../services/speech', () => ({
  AudioService: {
    configure: mocks.configure,
    getPreferences: mocks.getPreferences,
  },
  TTS_VOICES: ['alloy', 'cedar'],
  saveStoredTTSPreferences: mocks.save,
}));

vi.mock('../services/pwa', () => ({
  pwaInstallPrompt: {
    available: true,
    start: mocks.start,
    subscribe: mocks.subscribe,
    prompt: mocks.prompt,
  },
}));

vi.mock('../services/completionNotifications', () => ({
  completionNotificationsSupported: mocks.notificationSupported,
  getCompletionNotificationPreference: mocks.notificationPreference,
  requestCompletionNotifications: mocks.requestNotifications,
  setCompletionNotificationPreference: mocks.setNotificationPreference,
}));

import { PreferencesDialog } from '../components/PreferencesDialog';


afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('chat preferences dialog', () => {
  it('offers explicit installation and persists read-aloud choices', async () => {
    render(
      <>
        <PreferencesDialog open onClose={vi.fn()} voiceEnabled />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Install WindowsForum AI' }));
    await waitFor(() => expect(mocks.prompt).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('WindowsForum AI was added to this device.')).toBeInTheDocument();

    const voice = screen.getByRole('combobox', { name: 'Voice' });
    // Only the browser's own control handles the keyboard and Escape by itself.
    expect(voice.tagName).toBe('SELECT');
    fireEvent.change(voice, { target: { value: 'cedar' } });
    expect(mocks.save).toHaveBeenCalledWith({ voice: 'cedar', speed: 1 });
    expect(mocks.configure).toHaveBeenCalledWith({ voice: 'cedar', speed: 1 });
  });

  it('lists the keyboard commands implemented by the chat surface', () => {
    render(
      <>
        <PreferencesDialog open onClose={vi.fn()} voiceEnabled={false} />
      </>,
    );

    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    expect(screen.getByText('Send message')).toBeInTheDocument();
    expect(screen.getByText('Add a new line')).toBeInTheDocument();
    expect(screen.getByText('Search chat history')).toBeInTheDocument();
    expect(screen.getByText('Save a message edit')).toBeInTheDocument();
    expect(screen.getByText('Cancel a message edit')).toBeInTheDocument();
    expect([...document.querySelectorAll('kbd')].map(key => key.textContent)).toEqual([
      'Enter',
      'Shift', 'Enter',
      'Ctrl/⌘', 'K',
      'Ctrl/⌘', 'Enter',
      'Esc',
    ]);
  });

  it('shows an error notice when the install prompt rejects', async () => {
    mocks.prompt.mockRejectedValueOnce(new Error('prompt already showing'));
    render(
      <>
        <PreferencesDialog open onClose={vi.fn()} voiceEnabled />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Install WindowsForum AI' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/install prompt could not be opened/i);
    expect(screen.getByRole('button', { name: 'Install WindowsForum AI' })).toBeEnabled();
  });

  it('says how to turn notifications on after the browser prompt is dismissed', async () => {
    mocks.requestNotifications.mockResolvedValueOnce('default');
    render(<PreferencesDialog open onClose={vi.fn()} voiceEnabled />);
    fireEvent.click(screen.getByRole('button', { name: /Turn on notifications/ }));
    expect(await screen.findByText('Notifications are still off. Choose Allow when your browser asks.')).toBeInTheDocument();
    expect(screen.queryByText(/not supported/)).toBeNull();
  });

  it('keeps Tab inside after a click on the dialog itself', () => {
    render(<><button type="button">Behind</button><PreferencesDialog open onClose={vi.fn()} voiceEnabled /></>);
    const dialog = screen.getByRole('dialog', { name: 'Chat settings' });
    // jsdom has no layout, which is how the dialog tells hidden controls apart.
    const offsetParent = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), select')];
    dialog.focus();
    expect(fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(buttons[0]);
    screen.getByRole('button', { name: 'Behind', hidden: true }).focus();
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab' })).toBe(false);
    expect(dialog.contains(document.activeElement)).toBe(true);
    offsetParent.mockRestore();
  });

  it('shows an error notice when notification permission request rejects', async () => {
    mocks.requestNotifications.mockRejectedValueOnce(new Error('permission failed'));
    render(
      <>
        <PreferencesDialog open onClose={vi.fn()} voiceEnabled={false} />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Notification permission could not be requested/i);
  });

  it('requests notification permission only from the explicit settings action', async () => {
    render(
      <>
        <PreferencesDialog open onClose={vi.fn()} voiceEnabled={false} />
      </>,
    );

    expect(mocks.requestNotifications).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' }));
    await waitFor(() => expect(mocks.requestNotifications).toHaveBeenCalledOnce());
    expect(await screen.findByText('Completion notifications are on for this device.')).toBeInTheDocument();
  });
});
