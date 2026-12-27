import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, createRef } from 'react';

vi.mock('../services/imageReview', async () => import('./imageReviewFixture'));

const apiMocks = vi.hoisted(() => ({
  getChatCapabilities: vi.fn(),
  forkConversation: vi.fn(),
  sendMessage: vi.fn(),
  getUsage: vi.fn(),
  clearConversation: vi.fn(),
  clearSavedConversation: vi.fn(),
  deleteConversation: vi.fn(),
  playTTS: vi.fn(),
  stopAudio: vi.fn(),
  setMuted: vi.fn(),
  getTTSPreferences: vi.fn(() => ({ voice: 'alloy', speed: 1 })),
  configureTTS: vi.fn(),
  listSavedConversations: vi.fn(),
  getSavedConversation: vi.fn(),
  upsertSavedConversation: vi.fn(),
  setSavedConversationState: vi.fn(),
  deleteSavedConversation: vi.fn(),
  submitChatFeedback: vi.fn(),
  createConversationShare: vi.fn(),
  getConversationShare: vi.fn(),
  listConversationShares: vi.fn(),
  revokeConversationShare: vi.fn(),
  uploadChatAttachment: vi.fn(),
  deleteChatAttachment: vi.fn(),
  exportSavedChatData: vi.fn(),
  deleteAllSavedChatData: vi.fn(),
}));

const telemetryMocks = vi.hoisted(() => ({
  reportChatLifecycle: vi.fn(),
  reportClientEvent: vi.fn(),
  reportConversationExport: vi.fn(),
  reportSourceOpened: vi.fn(),
}));

vi.mock('../services/api', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    ChatAPI: {
      ...actual.ChatAPI,
      getChatCapabilities: apiMocks.getChatCapabilities,
      forkConversation: apiMocks.forkConversation,
      sendMessage: apiMocks.sendMessage,
      getUsage: apiMocks.getUsage,
      clearConversation: apiMocks.clearConversation,
      clearSavedConversation: apiMocks.clearSavedConversation,
      deleteConversation: apiMocks.deleteConversation,
      listSavedConversations: apiMocks.listSavedConversations,
      getSavedConversation: apiMocks.getSavedConversation,
      upsertSavedConversation: apiMocks.upsertSavedConversation,
      setSavedConversationState: apiMocks.setSavedConversationState,
      deleteSavedConversation: apiMocks.deleteSavedConversation,
      submitChatFeedback: apiMocks.submitChatFeedback,
      createConversationShare: apiMocks.createConversationShare,
      getConversationShare: apiMocks.getConversationShare,
      listConversationShares: apiMocks.listConversationShares,
      revokeConversationShare: apiMocks.revokeConversationShare,
      uploadChatAttachment: apiMocks.uploadChatAttachment,
      deleteChatAttachment: apiMocks.deleteChatAttachment,
      exportSavedChatData: apiMocks.exportSavedChatData,
      deleteAllSavedChatData: apiMocks.deleteAllSavedChatData,
    },
  };
});

vi.mock('../services/speech', () => ({
  AudioService: {
    playTTS: apiMocks.playTTS,
    stop: apiMocks.stopAudio,
    setMuted: apiMocks.setMuted,
    getPreferences: apiMocks.getTTSPreferences,
    configure: apiMocks.configureTTS,
  },
  TTS_VOICES: ['alloy', 'cedar'],
  saveStoredTTSPreferences: (preferences: { voice: string; speed: number }) => preferences,
}));

vi.mock('../services/telemetry', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/telemetry')>();
  return { ...actual, ...telemetryMocks };
});

import { APIError, CaptchaRequiredError, StreamCancelledError } from '../services/api';
import { ChatWindow } from '../components/ChatWindow';
import { AdSlot } from '../components/AdSlot';
import { InputArea } from '../components/InputArea';
import { Message } from '../components/Message';

const renderThemed = (node: React.ReactNode) => render(<>{node}</>);
const scrollIntoViewMock = vi.fn();
const elementScrollToMock = vi.fn();
const windowScrollToMock = vi.fn();
let prefersReducedMotion = false;
const clipboardWriteMock = vi.fn();

beforeAll(() => {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && prefersReducedMotion,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoViewMock,
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value: elementScrollToMock,
  });
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    value: windowScrollToMock,
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWriteMock },
  });
});

beforeEach(() => {
  apiMocks.getChatCapabilities.mockReset().mockResolvedValue({ success: true, version: 1, features: { diagnostics: false, branches: false }, limits: { max_attachments: 4, max_image_bytes: 8388608, max_text_file_bytes: 1048576, max_total_text_bytes: 131072, max_total_image_bytes: 10485760 } });
  apiMocks.forkConversation.mockReset();
  prefersReducedMotion = false;
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  scrollIntoViewMock.mockClear();
  elementScrollToMock.mockClear();
  windowScrollToMock.mockClear();
  apiMocks.sendMessage.mockReset();
  apiMocks.getUsage.mockReset().mockResolvedValue({ logged_in: true, used: 1, limit: 10 });
  apiMocks.clearConversation.mockReset().mockResolvedValue({ success: true });
  apiMocks.clearSavedConversation.mockReset();
  apiMocks.deleteConversation.mockReset().mockResolvedValue({ success: true });
  apiMocks.playTTS.mockReset().mockResolvedValue(undefined);
  apiMocks.stopAudio.mockReset();
  apiMocks.setMuted.mockReset();
  apiMocks.listSavedConversations.mockReset().mockResolvedValue({ success: true, conversations: [], next_cursor: null });
  apiMocks.getSavedConversation.mockReset();
  apiMocks.upsertSavedConversation.mockReset().mockImplementation(async (conversation, revision) => ({
    success: true,
    conversation: {
      ...conversation,
      revision: revision + 1,
      metadata_revision: conversation.metadata_revision ?? 0,
      pinned_at: conversation.pinned_at ?? null,
      archived_at: conversation.archived_at ?? null,
      created_at: conversation.created_at ?? Date.now(),
      updated_at: Date.now(),
    },
  }));
  apiMocks.setSavedConversationState.mockReset();
  apiMocks.deleteSavedConversation.mockReset().mockResolvedValue({ success: true });
  apiMocks.submitChatFeedback.mockReset().mockResolvedValue({ success: true, feedback: {} });
  apiMocks.createConversationShare.mockReset().mockResolvedValue({
    success: true,
    share: { id: 'share_1', token: 'share_token_12345678901234567890', expires_at: Date.now() + 86_400_000 },
  });
  apiMocks.getConversationShare.mockReset();
  apiMocks.listConversationShares.mockReset().mockResolvedValue({ success: true, shares: [], next_cursor: null });
  apiMocks.revokeConversationShare.mockReset().mockResolvedValue({ success: true });
  apiMocks.uploadChatAttachment.mockReset();
  apiMocks.deleteChatAttachment.mockReset().mockResolvedValue({ success: true, deferred_cleanup: false });
  apiMocks.exportSavedChatData.mockReset();
  apiMocks.deleteAllSavedChatData.mockReset();
  Object.values(telemetryMocks).forEach(mock => mock.mockReset());
  clipboardWriteMock.mockReset().mockResolvedValue(undefined);
  delete window.turnstile;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ChatWindow state ownership', () => {
  it('vetoes a cancelable update reload while a turn is still pending', async () => {
    apiMocks.sendMessage.mockImplementation((_message: string, options: { signal: AbortSignal }) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new StreamCancelledError('cancelled', ''));
        }, { once: true });
      })
    ));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_update" />);

    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Keep this pending turn safe' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByRole('button', { name: 'Stop generation' });

    const saveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let reloadAccepted = true;
    act(() => { reloadAccepted = window.dispatchEvent(saveEvent); });
    expect(reloadAccepted).toBe(false);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(await screen.findByText('Finish the current chat action or remove staged attachments before reloading the update.'))
      .toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }));
  });

  it('vetoes an update reload while a message edit is still open', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Editor-safe answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_editor_update" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Keep this inline edit' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Editor-safe answer');

    const actions = await waitFor(() => within(screen.getByRole('article', { name: 'Guest message' }))
      .getByRole('button', { name: 'Message actions' }));
    fireEvent.click(actions);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit message' }));
    expect(screen.getByLabelText('Edit message')).toHaveValue('Keep this inline edit');

    const saveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let reloadAccepted = true;
    act(() => { reloadAccepted = window.dispatchEvent(saveEvent); });

    expect(reloadAccepted).toBe(false);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(screen.getByLabelText('Edit message')).toHaveValue('Keep this inline edit');
  });

  it('replaces an edited message key and restores focus to the stable transcript host', async () => {
    apiMocks.sendMessage
      .mockResolvedValueOnce({ text: 'Original edit answer', annotations: [] })
      .mockImplementationOnce((_message: string, options: { signal: AbortSignal }) => (
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            reject(new StreamCancelledError('cancelled', ''));
          }, { once: true });
        })
      ));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_edit_focus" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Original editable question' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Original edit answer');

    const originalArticle = screen.getByRole('article', { name: 'Guest message' });
    const originalMessageId = originalArticle.id;
    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit message' }));
    const editor = screen.getByLabelText('Edit message');
    fireEvent.change(editor, { target: { value: 'Edited question with a new key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const editedArticle = screen.getByRole('article', { name: 'Guest message' });
      expect(within(editedArticle).getByText('Edited question with a new key')).toBeInTheDocument();
      expect(document.getElementById(originalMessageId)).toBeNull();
    });
    const replacementArticle = screen.getByRole('article', { name: 'Guest message' });
    expect(replacementArticle.id).not.toBe(originalMessageId);
    expect(apiMocks.sendMessage).toHaveBeenNthCalledWith(
      2,
      'Edited question with a new key',
      expect.objectContaining({ resetConversation: true }),
    );
    await waitFor(() => expect(screen.getByRole('region', { name: 'Chat messages' })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }));
  });

  it('keeps an edited draft open when Save is rejected after another operation begins', async () => {
    apiMocks.sendMessage
      .mockResolvedValueOnce({ text: 'Original guard answer', annotations: [] })
      .mockImplementationOnce((_message: string, options: { signal: AbortSignal }) => (
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            reject(new StreamCancelledError('cancelled', ''));
          }, { once: true });
        })
      ));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_edit_guard" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Original guarded question' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Original guard answer');

    const originalArticle = screen.getByRole('article', { name: 'Guest message' });
    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit message' }));
    const editor = screen.getByLabelText('Edit message');
    fireEvent.change(editor, { target: { value: 'Preserve this rejected edit' } });

    fireEvent.change(screen.getByLabelText('Type your message'), {
      target: { value: 'Start a different operation' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByRole('button', { name: 'Stop generation' });

    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Save' }));

    expect(screen.getByLabelText('Edit message')).toHaveValue('Preserve this rejected edit');
    expect(await screen.findByText(
      'This edit cannot be sent yet. Reconnect or finish the current chat action, then try again.',
    )).toBeInTheDocument();
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }));
  });

  it('keeps an edited draft offline and lets the same Save succeed after reconnecting', async () => {
    apiMocks.sendMessage
      .mockResolvedValueOnce({ text: 'Original online answer', annotations: [] })
      .mockResolvedValueOnce({ text: 'Updated online answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_offline_edit" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Original online question' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Original online answer');

    const originalArticle = screen.getByRole('article', { name: 'Guest message' });
    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit message' }));
    fireEvent.change(screen.getByLabelText('Edit message'), {
      target: { value: 'Keep this edit through reconnect' },
    });

    act(() => { window.dispatchEvent(new Event('offline')); });
    await screen.findByText('You are offline. Drafts stay saved on this device; reconnect to send.');
    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Save' }));

    expect(screen.getByLabelText('Edit message')).toHaveValue('Keep this edit through reconnect');
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);

    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByText(
      'You are offline. Drafts stay saved on this device; reconnect to send.',
    )).not.toBeInTheDocument());
    fireEvent.click(within(originalArticle).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByLabelText('Edit message')).not.toBeInTheDocument());
    expect(apiMocks.sendMessage).toHaveBeenNthCalledWith(
      2,
      'Keep this edit through reconnect',
      expect.objectContaining({ resetConversation: true }),
    );
    const replacementArticle = screen.getByRole('article', { name: 'Guest message' });
    expect(within(replacementArticle).getByText('Keep this edit through reconnect')).toBeInTheDocument();
    expect(await screen.findByText('Updated online answer')).toBeInTheDocument();
  });

  it('announces the finalized answer once and emits content-free lifecycle telemetry', async () => {
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: {
      onChunk?: (text: string, annotations: []) => void;
    }) => {
      options.onChunk?.('Final accessible answer', []);
      options.onChunk?.('Final accessible answer with detail', []);
      return Promise.resolve({ text: 'Final accessible answer with detail', annotations: [] });
    });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    fireEvent.change(await screen.findByLabelText('Type your message'), { target: { value: 'Private prompt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Final accessible answer with detail')).toBeInTheDocument();
    expect(screen.getByText('Assistant response: Final accessible answer with detail')).toBeInTheDocument();
    expect(telemetryMocks.reportChatLifecycle).toHaveBeenCalledWith('chat_send_started', expect.objectContaining({
      eventId: expect.any(String),
      outcome: 'send',
    }));
    expect(telemetryMocks.reportChatLifecycle).toHaveBeenCalledWith('chat_first_token', expect.objectContaining({
      eventId: expect.any(String),
      outcome: 'send',
    }));
    expect(telemetryMocks.reportChatLifecycle.mock.calls.filter(([event]) => event === 'chat_first_token')).toHaveLength(1);
    expect(telemetryMocks.reportChatLifecycle).toHaveBeenCalledWith('chat_completed', expect.objectContaining({
      eventId: expect.any(String),
      outcome: 'send',
    }));
    expect(JSON.stringify(telemetryMocks.reportChatLifecycle.mock.calls)).not.toContain('Private prompt');
  });

  it('reports a guest send only after the server has answered the request', async () => {
    const sends = () => telemetryMocks.reportChatLifecycle.mock.calls.filter(([event]) => event === 'chat_send_started');
    let answered!: () => void;
    let finish!: () => void;
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: { onResponse: () => void }) => {
      answered = options.onResponse;
      return new Promise(resolve => { finish = () => resolve({ text: 'Guest answer', annotations: [] }); });
    });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_telemetry" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), { target: { value: 'Question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(apiMocks.sendMessage).toHaveBeenCalledOnce());
    // The security check that lets a guest's events in travels on this request.
    expect(sends()).toHaveLength(0);
    act(() => answered());
    expect(sends()).toHaveLength(1);
    await act(async () => { finish(); });
    expect(await screen.findByText('Guest answer')).toBeInTheDocument();
    expect(sends()).toHaveLength(1);
  });

  it('reports a load time once per page, not again when the account changes', async () => {
    const ready = () => telemetryMocks.reportClientEvent.mock.calls.filter(([event]) => event === 'surface_ready');
    vi.resetModules();
    const { ChatWindow: FreshPage } = await import('../components/ChatWindow');
    const first = render(<FreshPage userAvatar="/avatar.webp" userName="Guest" userId="guest_ready" />);
    await waitFor(() => expect(ready()).toEqual([['surface_ready', { outcome: 'guest', durationMs: expect.any(Number) }]]));
    first.unmount();
    render(<FreshPage userAvatar="/avatar.webp" userName="Member" userId="42" />);
    expect(await screen.findByLabelText('Type your message')).toBeInTheDocument();
    expect(ready()).toHaveLength(1);
  });

  it('discards legacy global history and persists under the resolved identity', async () => {
    window.localStorage.setItem('chat_conversations', JSON.stringify({ leaked: { title: 'Account A secret' } }));
    window.localStorage.setItem('current_conversation_id', 'leaked');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText(/Welcome to WindowsForum\.com/)).toBeInTheDocument();
    expect(screen.queryByText('Account A secret')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('chat_conversations')).toBeNull();
    expect(window.localStorage.getItem('current_conversation_id')).toBeNull();
    await waitFor(() => expect(window.localStorage.getItem('chat_store:v5:42')).not.toBeNull());
  });

  it('commits an aborted partial response exactly once and never speaks it', async () => {
    apiMocks.sendMessage.mockImplementation((_message: string, options: {
      signal: AbortSignal;
      onChunk?: (text: string, annotations: []) => void;
    }) => new Promise((_resolve, reject) => {
      options.onChunk?.('Partial answer', []);
      options.signal.addEventListener('abort', () => {
        reject(new StreamCancelledError('cancelled', 'Partial answer'));
      }, { once: true });
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const composer = await screen.findByRole('textbox');
    fireEvent.change(composer, { target: { value: 'How do I fix this?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Stop generation'));

    await waitFor(() => expect(screen.getAllByText(/Generation stopped/)).toHaveLength(1));
    expect(screen.getAllByText(/Partial answer/)).toHaveLength(1);
    expect(apiMocks.playTTS).not.toHaveBeenCalled();
    expect(telemetryMocks.reportChatLifecycle).toHaveBeenCalledWith('chat_stopped', expect.objectContaining({
      eventId: expect.any(String),
      outcome: 'user',
    }));
  });

  it('restores an unsent draft after the chat remounts', async () => {
    const first = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Keep this unfinished question' },
    });
    await waitFor(() => {
      const raw = window.localStorage.getItem('chat_store:v5:42');
      expect(raw).toContain('Keep this unfinished question');
    });
    first.unmount();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    expect(await screen.findByLabelText('Type your message')).toHaveValue('Keep this unfinished question');
  });

  it('opens a new chat with the text typed into the forum search box, without sending it', async () => {
    const user = <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_ask" />;
    const first = renderThemed(user);
    fireEvent.change(await screen.findByLabelText('Type your message'), { target: { value: 'An older draft' } });
    first.unmount();

    window.history.replaceState(null, '', '/pages/ai/#ask=printer%20offline%20%26%20stuck%20100%25');
    renderThemed(user);
    const input = await screen.findByLabelText('Type your message');
    await waitFor(() => expect(input).toHaveValue('printer offline & stuck 100%'));
    expect(window.location.hash).toBe('');
    expect(apiMocks.sendMessage).not.toHaveBeenCalled();
    await waitFor(() => {
      const { conversations } = JSON.parse(localStorage.getItem('chat_store:v5:guest_ask')!);
      expect(Object.values(conversations as Record<string, { draft?: string }>).map(chat => chat.draft).sort())
        .toEqual(['An older draft', 'printer offline & stuck 100%']);
    });
  });

  it('flushes a pending draft save when the chat unmounts within the debounce window', async () => {
    const first = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), {
      target: { value: 'Draft typed just before unmount' },
    });
    // Unmount before the 300 ms trailing debounce fires: the cleanup must
    // flush the pending save instead of only clearing the timer.
    first.unmount();
    expect(window.localStorage.getItem('chat_store:v5:42')).toContain('Draft typed just before unmount');
  });

  it('retries persistence after a transient quota failure so later edits still save', async () => {
    window.localStorage.setItem('chat_store:v5:guest_quota_retry', JSON.stringify({
      version: 5,
      conversations: {
        conv_solo: {
          id: 'conv_solo',
          title: 'Solo chat',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [{ id: 'solo_ai', role: 'ai', rawContent: 'Solo answer', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
      trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_quota_retry', 'conv_solo');
    const realSetItem = window.localStorage.setItem.bind(window.localStorage);
    let failStoreWrites = true;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (failStoreWrites && key === 'chat_store:v5:guest_quota_retry') {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      }
      realSetItem(key, value);
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_quota_retry" />);
    expect(await screen.findByText('Solo answer')).toBeInTheDocument();
    expect(await screen.findByText(/will not persist after reload/)).toBeInTheDocument();

    failStoreWrites = false;
    fireEvent.change(screen.getByLabelText('Type your message'), {
      target: { value: 'Recovered draft after quota' },
    });
    await waitFor(() => {
      expect(window.localStorage.getItem('chat_store:v5:guest_quota_retry'))
        .toContain('Recovered draft after quota');
    });

    // The unavailable state cleared, so an update reload is no longer vetoed.
    const saveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    act(() => { window.dispatchEvent(saveEvent); });
    expect(saveEvent.defaultPrevented).toBe(false);
  });

  describe('draft ownership during a clear', () => {
    const key = 'chat_store:v5:guest_clear_race';
    const saved = () => JSON.parse(localStorage.getItem(key)!).conversations.conv_race;
    const start = async (command = false, reject = false) => {
      localStorage.setItem(key, JSON.stringify({
        version: 5, conversations: { conv_race: {
          id: 'conv_race', title: 'Original title', createdAt: 1000, updatedAt: 2000,
          messages: [{ id: 'answer', role: 'ai', rawContent: 'Old text', timestamp: 2000 }],
          draft: command ? '/clear' : 'Original draft', draftUpdatedAt: 2000,
        } }, tombstones: {}, pendingServerDeletions: {},
      }));
      localStorage.setItem('current_conversation_id:v5:guest_clear_race', 'conv_race');
      let finish!: () => void;
      const gate = new Promise<void>(resolve => { finish = resolve; });
      apiMocks.clearConversation.mockImplementationOnce(async () => {
        await gate;
        if (reject) throw new APIError('Busy', { status: 409, code: 'conversation_busy' });
        return { success: true };
      });
      const view = <ChatWindow userAvatar="" userName="Guest" userId="guest_clear_race" />;
      const { unmount } = renderThemed(view);
      await screen.findByText('Old text');
      const input = screen.getByLabelText('Type your message');
      if (command) fireEvent.keyDown(input, { key: 'Enter' });
      else {
        fireEvent.click(screen.getByLabelText('Chat actions'));
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
      }
      const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
      const confirm = within(dialog).getByRole('button', { name: 'Clear messages' });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      expect(apiMocks.clearConversation).toHaveBeenCalledOnce();
      return { input, finish, view, unmount };
    };

    it.each([0, 299, 301, 850])('retains newer input at %i ms and after reload', async ms => {
      const { input, finish, unmount, view } = await start(true);
      vi.useFakeTimers();
      try {
        fireEvent.change(input, { target: { value: 'Newer draft' } });
        await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
        if (ms === 299) act(() => { window.dispatchEvent(new Event('pagehide')); });
        await act(async () => { finish(); });
        expect(input).toHaveValue('Newer draft');
        act(() => { window.dispatchEvent(new Event('pagehide')); });
        expect(saved().draft).toBe('Newer draft');
        expect(saved().messages).toHaveLength(1);
      } finally { vi.useRealTimers(); }
      unmount();
      renderThemed(view);
      expect(await screen.findByLabelText('Type your message')).toHaveValue('Newer draft');
      expect(apiMocks.sendMessage).not.toHaveBeenCalled();
    });

    it('uses a clearing status and keeps the pre-existing menu draft', async () => {
      const { input, finish } = await start();
      expect(screen.queryByLabelText('Stop generation')).toBeNull();
      expect(screen.getByText('Clearing messages…')).toBeInTheDocument();
      await act(async () => { finish(); });
      expect(input).toHaveValue('Original draft');
      expect(saved().draft).toBe('Original draft');
    });

    it.each([0, 299, 301, 850])('keeps the latest draft after a rejected guest clear at %i ms', async ms => {
      const { input, finish, unmount, view } = await start(true, true);
      vi.useFakeTimers();
      try {
        fireEvent.change(input, { target: { value: 'Keep even after rejection' } });
        await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
        await act(async () => { finish(); });
        expect(input).toHaveValue('Keep even after rejection');
        expect(screen.getByText('Old text')).toBeVisible();
        act(() => { window.dispatchEvent(new Event('pagehide')); });
        expect(saved().draft).toBe('Keep even after rejection');
      } finally { vi.useRealTimers(); }
      unmount();
      renderThemed(view);
      expect(await screen.findByLabelText('Type your message')).toHaveValue('Keep even after rejection');
      expect(apiMocks.sendMessage).not.toHaveBeenCalled();
    });

    it('consumes a confirmed literal command only when it is still current', async () => {
      const { input, finish } = await start(true);
      await act(async () => { finish(); });
      expect(input).toHaveValue('');
      expect(saved().draft).toBe('');
    });

    it('keeps a newer cross-tab draft when a typed clear resolves', async () => {
      const { input, finish } = await start(true);
      const store = JSON.parse(localStorage.getItem(key)!);
      Object.assign(store.conversations.conv_race, { draft: 'Remote edit', draftUpdatedAt: Date.now() });
      const newValue = JSON.stringify(store);
      localStorage.setItem(key, newValue);
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })); });
      await act(async () => { finish(); });
      expect(saved().draft).toBe('Remote edit');
      expect(input).toHaveValue('Remote edit');
    });
  });

  it('keeps chat B and its draft selected when an in-flight clear of chat A completes', async () => {
    window.localStorage.setItem('chat_store:v5:guest_clear_switch', JSON.stringify({
      version: 5,
      conversations: {
        conv_clear_a: {
          id: 'conv_clear_a',
          title: 'Chat A',
          createdAt: 1_000,
          updatedAt: 3_000,
          messages: [{ id: 'a_ai', role: 'ai', rawContent: 'Answer in chat A', timestamp: 3_000 }],
        },
        conv_clear_b: {
          id: 'conv_clear_b',
          title: 'Chat B',
          createdAt: 1_000,
          updatedAt: 2_000,
          draft: 'Draft that belongs to chat B',
          draftUpdatedAt: 2_500,
          messages: [{ id: 'b_ai', role: 'ai', rawContent: 'Answer in chat B', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_clear_switch', 'conv_clear_a');
    let resolveClear: ((value: { success: true }) => void) | undefined;
    apiMocks.clearConversation.mockImplementationOnce(() => (
      new Promise(resolve => { resolveClear = resolve; })
    ));

    renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_clear_switch" />,
    );
    await screen.findByText('Answer in chat A');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const clearDialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(clearDialog).getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(apiMocks.clearConversation).toHaveBeenCalledWith('conv_clear_a'));

    fireEvent.click((await screen.findAllByRole('button', { name: /^Chat B Draft saved$/ }))[0]);
    expect(await screen.findByText('Answer in chat B')).toBeInTheDocument();
    expect(screen.getByLabelText('Type your message')).toHaveValue('Draft that belongs to chat B');

    await act(async () => { resolveClear?.({ success: true }); });

    expect(screen.getByText('Answer in chat B')).toBeInTheDocument();
    expect(screen.getByLabelText('Type your message')).toHaveValue('Draft that belongs to chat B');
    expect(window.localStorage.getItem('current_conversation_id:v5:guest_clear_switch')).toBe('conv_clear_b');
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:guest_clear_switch') ?? '{}') as {
        conversations: Record<string, { draft?: string; messages: Array<{ rawContent: string }> }>;
      };
      expect(stored.conversations.conv_clear_b.draft).toBe('Draft that belongs to chat B');
      expect(stored.conversations.conv_clear_b.messages).toContainEqual(
        expect.objectContaining({ rawContent: 'Answer in chat B' }),
      );
      expect(stored.conversations.conv_clear_a.messages).toHaveLength(1);
    });
  });

  it('archives the sole active chat at the conversation cap without evicting archived history', async () => {
    const archived = Object.fromEntries(Array.from({ length: 49 }, (_, index) => {
      const id = `conv_archived_${index}`;
      return [id, {
        id,
        title: `Archived ${index}`,
        createdAt: 1_000 + index,
        updatedAt: 2_000 + index,
        archivedAt: 3_000 + index,
        messages: [{ id: `archived_ai_${index}`, role: 'ai', rawContent: `Archived answer ${index}`, timestamp: 2_000 + index }],
      }];
    }));
    window.localStorage.setItem('chat_store:v5:guest_cap', JSON.stringify({
      version: 5,
      conversations: {
        ...archived,
        conv_active: {
          id: 'conv_active',
          title: 'Only active chat',
          createdAt: 10_000,
          updatedAt: 20_000,
          messages: [{ id: 'active_ai', role: 'ai', rawContent: 'Only active answer', timestamp: 20_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_cap', 'conv_active');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_cap" />);
    await screen.findByText('Only active answer');
    fireEvent.click((await screen.findAllByLabelText('Actions for Only active chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:guest_cap') ?? '{}') as {
        conversations: Record<string, { archivedAt?: number }>;
        tombstones: Record<string, number>;
        pendingServerDeletions: Record<string, number>;
      };
      expect(Object.keys(stored.conversations)).toHaveLength(50);
      expect(stored.conversations.conv_active.archivedAt).toEqual(expect.any(Number));
      expect(Object.keys(stored.tombstones)).toHaveLength(0);
      expect(Object.keys(stored.pendingServerDeletions)).toHaveLength(0);
      for (const id of Object.keys(archived)) expect(stored.conversations[id]).toBeDefined();
    });
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
  });

  it('keeps cap eviction local when New chat overflows the history limit', async () => {
    const history = Object.fromEntries(Array.from({ length: 50 }, (_, index) => {
      const id = `conv_hist_${String(index).padStart(2, '0')}`;
      return [id, {
        id,
        title: `History ${index}`,
        createdAt: 1_000 + index,
        updatedAt: 2_000 + index,
        messages: [{ id: `hist_ai_${index}`, role: 'ai', rawContent: `History answer ${index}`, timestamp: 2_000 + index }],
      }];
    }));
    window.localStorage.setItem('chat_store:v5:guest_newchat_cap', JSON.stringify({
      version: 5,
      conversations: history,
      tombstones: {},
      pendingServerDeletions: {},
      trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_newchat_cap', 'conv_hist_49');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_newchat_cap" />);
    await screen.findByText('History answer 49');
    fireEvent.click(screen.getAllByRole('button', { name: 'New chat' })[0]);

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:guest_newchat_cap') ?? '{}') as {
        conversations: Record<string, unknown>;
        tombstones: Record<string, number>;
        pendingServerDeletions: Record<string, number>;
        trimmed: Record<string, number>;
      };
      expect(Object.keys(stored.conversations)).toHaveLength(50);
      expect(stored.conversations.conv_hist_00).toBeUndefined();
      // The eviction is guarded by a trimmed marker, never a tombstone: the
      // evicted chat still exists in the account.
      expect(stored.trimmed.conv_hist_00).toEqual(expect.any(Number));
      expect(stored.tombstones).toEqual({});
      expect(stored.pendingServerDeletions).toEqual({});
    });
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
    expect(await screen.findByText(/removed from this browser to stay within the history limit/)).toBeInTheDocument();
  });

  it('keeps the read-aloud toggle in the composer', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_voice" />);
    const toggle = await screen.findByRole('button', { name: 'Enable read-aloud' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(await screen.findByRole('button', { name: 'Mute read-aloud' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the draft and selection when using a starter, including after reload', async () => {
    const text = 'Windows Update stops at 25% with error 0x80070005. I already restarted twice.';
    const user = <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_draft_starters" />;
    const { unmount } = renderThemed(user);
    const input = await screen.findByLabelText<HTMLTextAreaElement>('Type your message');
    fireEvent.change(input, { target: { value: text } });
    input.setSelectionRange(7, 14);
    for (const name of ['Diagnose an error', 'Troubleshoot a problem', 'Find guidance']) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(input).toHaveValue(text);
      expect([input.selectionStart, input.selectionEnd]).toEqual([7, 14]);
    }
    expect(apiMocks.sendMessage).not.toHaveBeenCalled();
    expect(JSON.stringify(telemetryMocks.reportClientEvent.mock.calls)).not.toContain('0x80070005');
    unmount();
    renderThemed(user);
    expect(await screen.findByLabelText('Type your message')).toHaveValue(text);
  });

  it('offers contextual hints without submitting a draft or sharing a Windows identifier', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_local_hints" />);
    const input = await screen.findByLabelText('Type your message');
    for (const code of ['0x80070005', 'KB5034441']) {
      fireEvent.change(input, { target: { value: code } });
      expect(screen.getByText(/Windows version/i)).toBeInTheDocument();
      expect(input).toHaveValue(code);
      expect(JSON.stringify(telemetryMocks.reportClientEvent.mock.calls)).not.toContain(code);
    }
    fireEvent.click(screen.getByLabelText('Dismiss suggestion'));
    expect(screen.queryByText(/Windows version/i)).not.toBeInTheDocument();
    expect(apiMocks.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the empty menu concise and the hidden welcome out of keyboard navigation', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_welcome" />);
    fireEvent.click(await screen.findByLabelText('Chat actions'));
    const menu = within(await screen.findByRole('menu', { name: 'Chat actions' }));
    expect(menu.getByRole('menuitem', { name: 'Usage' })).toBeEnabled();
    expect(menu.getByRole('menuitem', { name: 'Chat settings' })).toBeEnabled();
    expect(menu.queryByRole('menuitem', { name: /Print|Clear|Delete|Export|Branch/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: /register/i })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Copy message content' })).toBeNull();
  });

  it.each([
    ['What is DNS?', 'DNS maps domain names to network addresses.'],
    ['What did I miss this week?', 'Here are the major Windows stories.'],
    ['Write a PowerShell example.', 'Use `Get-Date` for the current time.'],
    ['Troubleshoot Windows Update error 0x80070005.', 'Open Windows Update in Settings.'],
  ])('leaves feedback and follow-ups to the reader after %s', async (question, text) => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text, annotations: [], responseId: 'resp_example' });
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_feedback" />);
    const composer = await screen.findByLabelText('Type your message');
    if (question.startsWith('Troubleshoot')) fireEvent.click(screen.getByText('Troubleshoot a problem'));
    fireEvent.change(composer, { target: { value: question } });
    fireEvent.click(screen.getByLabelText('Send message'));
    const article = (await screen.findByRole('button', { name: 'Helpful' })).closest('article')!;
    expect(within(article).getByRole('button', { name: 'Not helpful' })).toBeVisible();
    expect(screen.queryByText(/Solved my problem|Still unresolved|Tell us what happened|Which step failed|Try another approach/)).toBeNull();
    fireEvent.click(within(article).getByRole('button', { name: 'Message actions' }));
    expect(screen.queryByRole('menuitem', { name: /solved|unresolved/i })).toBeNull();
    expect(within(article).getByRole('menuitem', { name: 'Ask about selection' })).toBeVisible();
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    expect(apiMocks.submitChatFeedback).not.toHaveBeenCalled();
    expect(telemetryMocks.reportClientEvent.mock.calls.filter(([event]) => event === 'message_feedback')).toHaveLength(0);
  });

  const answerAndDraft = async (answer = 'Check **Windows Update**.', draft = 'Does this work on Home?', branches = false) => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: answer, annotations: [], responseId: 'resp_fixture' });
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_quote"
      initialCapabilities={{ version: 1, features: { branches }, limits: {} }} />);
    const composer = await screen.findByLabelText<HTMLTextAreaElement>('Type your message');
    fireEvent.change(composer, { target: { value: 'Troubleshoot this' } });
    fireEvent.click(screen.getByLabelText('Send message'));
    const article = (await screen.findByRole('button', { name: 'Helpful' })).closest('article')!;
    fireEvent.change(composer, { target: { value: draft } });
    return { composer, article, body: article.querySelector<HTMLElement>('.message-content')! };
  };

  it('prevents duplicate feedback while saving and allows a failed rating to be retried', async () => {
    const { composer, article } = await answerAndDraft();
    const up = within(article).getByRole('button', { name: 'Helpful' });
    const down = within(article).getByRole('button', { name: 'Not helpful' });
    let fail!: () => void;
    apiMocks.submitChatFeedback.mockReturnValueOnce(new Promise((_, reject) => {
      fail = () => reject(new Error('offline'));
    }));
    fireEvent.click(down);
    expect(up).toBeDisabled();
    expect(down).toBeDisabled();
    fireEvent.click(up);
    expect(apiMocks.submitChatFeedback).toHaveBeenCalledOnce();
    fail();
    expect(await screen.findByText(/Feedback could not be saved/)).toBeVisible();
    expect(down).toBeEnabled();
    expect(down).toHaveAttribute('aria-pressed', 'false');
    expect(telemetryMocks.reportClientEvent.mock.calls.filter(([event]) => event === 'message_feedback')).toHaveLength(0);
    fireEvent.click(down);
    await waitFor(() => expect(down).toHaveAttribute('aria-pressed', 'true'));
    expect(apiMocks.submitChatFeedback).toHaveBeenCalledTimes(2);
    expect(composer).toHaveValue('Does this work on Home?');
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
  });

  const selectPassage = (node: Node, end = node) => {
    const range = document.createRange();
    range.setStartBefore(node);
    range.setEndAfter(end);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent(document, new Event('selectionchange'));
  };

  it('keeps guest branching available from Chat actions without a rating', async () => {
    await answerAndDraft(undefined, 'keep here', true);
    fireEvent.click(screen.getByRole('button', { name: 'Chat actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Branch to new chat' }));
    expect(await screen.findByRole('button', { name: 'Original approach' })).toBeVisible();
    expect(apiMocks.submitChatFeedback).not.toHaveBeenCalled();
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    expect(apiMocks.forkConversation).not.toHaveBeenCalled();
  });

  it('previews only the chosen passage without overwriting the draft, caret, or underlying answer', async () => {
    const { composer, body } = await answerAndDraft();
    composer.setSelectionRange(2, 6);
    fireEvent(composer, new Event('selectionchange'));
    selectPassage(body.querySelector('strong')!);
    // Blink and WebKit can deliver a queued select after the document
    // selection has already collapsed the textarea range to zero.
    composer.setSelectionRange(0, 0);
    fireEvent(composer, new Event('select'));
    fireEvent(composer, new Event('selectionchange'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    expect(screen.getByRole('region', { name: 'Quoted answer' })).toHaveTextContent('Windows Update');
    expect(composer).toHaveFocus();
    expect(composer).toHaveValue('Does this work on Home?');
    expect([composer.selectionStart, composer.selectionEnd]).toEqual([2, 6]);
    expect(body.querySelector('strong')?.textContent).toBe('Windows Update');
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    const update = () => window.dispatchEvent(new Event('wf-chat-save-before-update', { cancelable: true }));
    act(() => { expect(update()).toBe(false); });
    fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }));
    expect(screen.queryByLabelText('Quoted answer')).toBeNull();
    act(() => { expect(update()).toBe(true); });
    expect(composer).toHaveFocus();
    expect(composer).toHaveValue('Does this work on Home?');
    expect([composer.selectionStart, composer.selectionEnd]).toEqual([2, 6]);
  });

  it('counts UTF-8 quote bytes, blocks overflow and sends plain quoted code without toolbar text', async () => {
    const { body, composer } = await answerAndDraft('```ps1\nGet-Date\n# 🔍\n```');
    selectPassage(body.querySelector('code')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    const prefix = '> Get-Date\n> # 🔍\n\n';
    const limit = 4096 - new TextEncoder().encode(prefix).length;
    fireEvent.change(composer, { target: { value: 'x'.repeat(limit + 1) } });
    expect(screen.getByText('Message is 1 byte too long')).toBeVisible();
    expect(screen.getByLabelText('Send message')).toBeDisabled();
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    fireEvent.change(composer, { target: { value: 'x'.repeat(limit) } });
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Checked', annotations: [] });
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(await screen.findByText('Checked')).toBeVisible();
    expect(apiMocks.sendMessage.mock.calls[1][0]).toBe(prefix + 'x'.repeat(limit));
    expect(screen.queryByLabelText('Quoted answer')).toBeNull();
    expect(JSON.stringify(telemetryMocks.reportClientEvent.mock.calls)).not.toContain('Get-Date');
  });

  it('rejects a selection across messages and a selection too big to fit alongside a draft', async () => {
    const { body, composer } = await answerAndDraft(undefined, 'a'.repeat(4095));
    selectPassage(within(screen.getByRole('log')).getByText('Troubleshoot this'), body.querySelector('strong')!);
    expect(screen.queryByRole('button', { name: 'Ask about selection' })).toBeNull();
    selectPassage(body.querySelector('strong')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    expect(screen.getByText(/leave room for your question/)).toBeVisible();
    expect(screen.queryByLabelText('Quoted answer')).toBeNull();
    expect(composer).toHaveValue('a'.repeat(4095));
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
  });

  it('lets keyboard users quote a passage and drops the preview when changing chats', async () => {
    const { article, composer } = await answerAndDraft();
    fireEvent.click(within(article).getByLabelText('Message actions'));
    fireEvent.click(within(article).getByRole('menuitem', { name: 'Ask about selection' }));
    const picker = within(article).getByLabelText<HTMLTextAreaElement>('Select text from the answer');
    expect(picker.readOnly).toBe(true);
    expect(picker).toHaveFocus();
    expect(picker.value).toBe('Check Windows Update.');
    picker.setSelectionRange(6, 13);
    fireEvent.keyDown(picker, { key: 'Enter', ctrlKey: true });
    expect(screen.getByLabelText('Quoted answer')).toHaveTextContent('Windows');
    expect(composer).toHaveFocus();
    fireEvent.click(screen.getAllByLabelText('New chat')[0]);
    expect(screen.queryByLabelText('Quoted answer')).toBeNull();
    expect(composer).toHaveValue('');
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
  });

  it('keeps an unsent quote out of storage and drops it when the answer is cleared', async () => {
    const { body, composer } = await answerAndDraft();
    selectPassage(body.querySelector('strong')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    const saved = JSON.parse(localStorage.getItem('chat_store:v5:guest_quote')!);
    expect(saved.conversations[apiMocks.sendMessage.mock.calls[0][1].conversationId].draft)
      .toBe('Does this work on Home?');
    expect(JSON.stringify(saved)).not.toContain('> Windows Update');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(screen.queryByLabelText('Quoted answer')).toBeNull());
    expect(composer).toHaveValue('Does this work on Home?');
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
  });

  it('keeps a literal /clear behind confirmation even with a pending quote', async () => {
    const { body, composer } = await answerAndDraft();
    selectPassage(body.querySelector('strong')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    fireEvent.change(composer, { target: { value: '/clear' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    expect(apiMocks.clearConversation).not.toHaveBeenCalled();
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Quoted answer')).toBeVisible();
    expect(composer).toHaveValue('/clear');
  });

  it('replays the same quoted turn through a delayed CAPTCHA and preserves the newer draft', async () => {
    let verify!: (token: string) => void;
    window.turnstile = {
      render: vi.fn((_selector, options) => { verify = options.callback as typeof verify; return 'quote-widget'; }),
      reset: vi.fn(), remove: vi.fn(),
    };
    const { body, composer } = await answerAndDraft();
    selectPassage(body.querySelector('strong')!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about selection' }));
    let challenge!: (error: Error) => void;
    apiMocks.sendMessage.mockReturnValueOnce(new Promise((_resolve, reject) => { challenge = reject; }))
      .mockResolvedValueOnce({ text: 'Verified answer', annotations: [] });
    fireEvent.click(screen.getByLabelText('Send message'));
    fireEvent.change(composer, { target: { value: 'Keep this new draft' } });
    await act(async () => challenge(new CaptchaRequiredError()));
    await waitFor(() => expect(verify).toBeDefined());
    await act(async () => verify('verified'));
    expect(await screen.findByText('Verified answer')).toBeVisible();
    const [, first, retry] = apiMocks.sendMessage.mock.calls;
    expect(first[0]).toBe('> Windows Update\n\nDoes this work on Home?');
    expect(retry[0]).toBe(first[0]);
    expect(retry[1].turnId).toBe(first[1].turnId);
    expect(composer).toHaveValue('Keep this new draft');
    expect(screen.queryByLabelText('Quoted answer')).toBeNull();
  });

  it.each([
    [false, false, false, ''],
    [false, false, true, ''],
    [true, false, false, 'Earlier messages were restored'],
    [true, true, false, 'Only part of the earlier chat was restored'],
    [true, false, true, 'Only part of the earlier chat was restored'],
  ] as const)('explains recovery only when confirmed (restored %s, server limit %s, local limit %s)',
    async (recovered, truncated, localLimit, expected) => {
      const id = 'guest_history_context';
      const key = 'chat_store:v5:' + id;
      const text = localLimit ? '🪟'.repeat(1001) : 'Windows Update';
      const chat = { id: 'conv_history', title: 'Previous', createdAt: 1000, updatedAt: 2000,
        messages: [{ id: 'm1', role: 'user', rawContent: text, timestamp: 1000, status: 'complete' }] };
      localStorage.setItem(key, JSON.stringify({ version: 5, conversations: { conv_history: chat },
        tombstones: {}, pendingServerDeletions: {}, trimmed: {} }));
      localStorage.setItem('current_conversation_id:v5:' + id, chat.id);
      apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Current answer', annotations: [],
        context: { recovered, truncated, included: ['unknown-file'] } });
      const view = <ChatWindow userAvatar="" userName="Guest" userId={id} />;
      const { unmount } = renderThemed(view);
      const field = await screen.findByLabelText('Type your message');
      fireEvent.change(field, { target: { value: 'What next?' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      const article = (await screen.findByText('Current answer')).closest('article')!;
      const notice = within(article).queryByRole('note');
      if (expected) expect(notice).toHaveTextContent(expected);
      else expect(notice).toBeNull();
      expect(within(article).queryByRole('button', { name: /file supplied/ })).toBeNull();
      unmount();
      expect(localStorage.getItem(key)).not.toMatch(/"recovered"|"truncated"|unknown-file/);
      renderThemed(view);
      const restored = (await screen.findByText('Current answer')).closest('article')!;
      expect(within(restored).queryByRole('note')).toBeNull();
      expect(within(restored).queryByText('Still unresolved')).toBeNull();
    });

  it.each(['Who replied to me?', 'Give me a rundown', 'Post this', 'Write a support post'])(
    'keeps the member request "%s" in the current chat', async prompt => {
      apiMocks.sendMessage.mockResolvedValueOnce({ text: 'A regular chat reply', annotations: [] });
      renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
      await screen.findByLabelText('History status: Synced');
      fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: prompt } });
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
      await screen.findByText('A regular chat reply');
      expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
      expect(apiMocks.sendMessage.mock.calls[0][0]).toBe(prompt);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it('uses capability-led starters and records only the selected action id', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_starters" />);

    const starter = await screen.findByRole('button', { name: 'Troubleshoot a problem' });
    fireEvent.click(starter);

    expect(starter).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Type your message')).toHaveValue('');
    expect(screen.getByText(/Windows version, what changed/)).toBeInTheDocument();
    expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('starter_selected', {
      outcome: 'troubleshoot',
    });
    expect(JSON.stringify(telemetryMocks.reportClientEvent.mock.calls)).not.toContain('most useful missing details');
  });

  it('opens an actionable sync status and recovers through Retry sync now', async () => {
    apiMocks.listSavedConversations
      .mockRejectedValueOnce(new APIError('temporary failure', { status: 503, retryable: true }))
      .mockResolvedValueOnce({ success: true, conversations: [], next_cursor: null });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    const status = await screen.findByLabelText('History status: Sync paused');
    fireEvent.click(status);
    expect(await screen.findByText('Retry cloud sync. Changes stay on this device.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry sync now' }));

    await waitFor(() => expect(apiMocks.listSavedConversations).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('sync_failed', expect.objectContaining({
      outcome: 'local_copy_safe',
    }));
    expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('sync_recovered', expect.objectContaining({
      outcome: 'synced',
    }));
  });

  it.each([true, false])('reports a network failure only if the page stays open (leaves=%s)', async leaves => {
    apiMocks.listSavedConversations.mockRejectedValueOnce(new APIError('Network request failed', {
      code: 'network_error', retryable: true,
    }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByLabelText('History status: Sync paused');
    const failures = () => telemetryMocks.reportClientEvent.mock.calls.filter(([event]) => event === 'sync_failed');
    // A reload aborts the request first and hides the page afterwards.
    expect(failures()).toEqual([]);
    if (leaves) act(() => { window.dispatchEvent(new Event('pagehide')); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2200)); });
    expect(failures()).toHaveLength(leaves ? 0 : 1);
  });

  it('offers a reload instead of a futile retry when the secure page token is stale', async () => {
    apiMocks.listSavedConversations.mockRejectedValueOnce(new APIError('csrf unavailable', {
      status: 403,
      code: 'csrf_unavailable',
      retryable: false,
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    fireEvent.click(await screen.findByLabelText('History status: Sync paused'));
    const statusDialog = screen.getByRole('dialog', { name: 'Chat history' });
    expect(within(statusDialog).getByRole('button', { name: 'Reload chat' })).toBeInTheDocument();
    expect(within(statusDialog).queryByRole('button', { name: 'Retry sync now' })).not.toBeInTheDocument();
  });

  it('opens the consolidated export dialog and reports a content-free copy outcome', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Test reply', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_export" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), { target: { value: 'Test question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Test reply');

    fireEvent.click(await screen.findByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export conversation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export conversation' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Copy plain text/ }));

    await waitFor(() => expect(telemetryMocks.reportConversationExport).toHaveBeenCalledWith(
      'text', 'clipboard', 3,
    ));
    expect(screen.getAllByText('Conversation copied as plain text.')).toHaveLength(1);
    expect(JSON.stringify(telemetryMocks.reportConversationExport.mock.calls)).not.toContain('Welcome to WindowsForum');
  });

  it('branches into a new local chat without modifying the original', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Original answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByLabelText('Type your message'), { target: { value: 'Original question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Original answer');
    await waitFor(() => expect(window.localStorage.getItem('chat_store:v5:42')).toContain('Original answer'));

    const before = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
      conversations: Record<string, { messages: unknown[] }>;
    };
    const originalId = Object.keys(before.conversations)[0];
    const originalMessages = before.conversations[originalId].messages;

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Branch to new chat' }));

    await waitFor(() => {
      const after = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { messages: unknown[]; needsServerResync?: boolean }>;
      };
      expect(Object.keys(after.conversations)).toHaveLength(2);
      expect(after.conversations[originalId].messages).toEqual(originalMessages);
      const branchId = Object.keys(after.conversations).find(id => id !== originalId);
      expect(branchId).toBeDefined();
      expect(after.conversations[branchId ?? ''].needsServerResync).toBe(true);
      expect(window.localStorage.getItem('current_conversation_id:v5:42')).toBe(branchId);
    });
  });

  it('shows approaches at their fork point and returns to the original message', async () => {
    const history = {
      version: 5,
      conversations: {
        conv_original: {
          id: 'conv_original', title: 'Original diagnosis', createdAt: 1000, updatedAt: 2000,
          messages: [
            { id: 'msg_question', role: 'user', rawContent: 'Original question', timestamp: 1500 },
            { id: 'msg_answer', role: 'ai', rawContent: 'Original answer', timestamp: 2000 },
          ],
        },
        conv_edited: {
          id: 'conv_edited', title: 'Different question', createdAt: 3000, updatedAt: 3000,
          messages: [{ id: 'msg_edited', role: 'user', rawContent: 'Edited question', timestamp: 3000 }],
          lineage: { parent_conversation_id: 'conv_original', fork_message_id: 'msg_question', family_id: 'conv_original' },
        },
        conv_archived: {
          id: 'conv_archived', title: 'Archived answer', createdAt: 4000, updatedAt: 4000, archivedAt: 4500,
          messages: [{ id: 'msg_archived', role: 'ai', rawContent: 'Archived alternative', timestamp: 4000 }],
          lineage: { parent_conversation_id: 'conv_original', fork_message_id: 'msg_question', family_id: 'conv_original' },
        },
        conv_deleted: {
          id: 'conv_deleted', title: 'Deleted approach', createdAt: 4000, updatedAt: 4000,
          messages: [{ id: 'msg_deleted', role: 'ai', rawContent: 'Deleted content', timestamp: 4000 }],
          lineage: { parent_conversation_id: 'conv_original', fork_message_id: 'msg_question', family_id: 'conv_original' },
        },
        conv_unrelated: {
          id: 'conv_unrelated', title: 'Unrelated', createdAt: 4000, updatedAt: 4000,
          messages: [{ id: 'msg_unrelated', role: 'ai', rawContent: 'Unrelated content', timestamp: 4000 }],
        },
      },
      tombstones: { conv_deleted: 5000 }, pendingServerDeletions: {}, trimmed: {},
    };
    window.localStorage.setItem('chat_store:v5:guest_approaches', JSON.stringify(history));
    window.localStorage.setItem('current_conversation_id:v5:guest_approaches', 'conv_original');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_approaches" />);

    // Navigation of already-saved branches is available even if creating new
    // branches is currently disabled or the capability check has not loaded.
    const summary = await screen.findByText('2 alternate approaches');
    fireEvent.click(summary);
    expect(screen.queryByRole('button', { name: /Deleted approach/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Unrelated/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Archived answer (archived)' }));
    expect(await screen.findByText('Archived alternative')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View original approach: Original diagnosis' }));
    await screen.findByText('Original answer');
    fireEvent.click(screen.getByText('2 alternate approaches'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Different question' }));
    expect(await screen.findByText('Edited question')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Chat messages' })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: 'View original approach: Original diagnosis' }));
    await screen.findByText('Original answer');
    await waitFor(() => expect(document.activeElement?.id).toBe('wf-message-msg_question'));
    expect(window.localStorage.getItem('current_conversation_id:v5:guest_approaches')).toBe('conv_original');

    apiMocks.sendMessage.mockImplementation((_message: string, options: { signal: AbortSignal }) => (
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new StreamCancelledError('cancelled', '')), { once: true });
      })
    ));
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Another question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByRole('button', { name: 'Stop generation' });
    fireEvent.click(screen.getByText('2 alternate approaches'));
    expect(screen.getByRole('button', { name: 'Open Different question' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }));
  });

  it('explains when an approach’s original is no longer in loaded history', async () => {
    window.localStorage.setItem('chat_store:v5:guest_missing_approach', JSON.stringify({
      version: 5,
      conversations: {
        conv_alternate: {
          id: 'conv_alternate', title: 'Alternative', createdAt: 1000, updatedAt: 2000,
          messages: [{ id: 'msg_alt', role: 'ai', rawContent: 'Alternative answer', timestamp: 2000 }],
          lineage: { parent_conversation_id: 'conv_missing', fork_message_id: 'msg_missing', family_id: 'conv_missing' },
        },
      },
      tombstones: { conv_missing: 3000 }, pendingServerDeletions: {}, trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_missing_approach', 'conv_alternate');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_missing_approach" />);
    expect(await screen.findByText('Original approach is not available in this history.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View original approach/ })).not.toBeInTheDocument();
  });

  it('keeps the pasted draft and does not overwrite a newer draft from another tab after upload', async () => {
    apiMocks.getChatCapabilities.mockResolvedValueOnce({
      success: true, version: 1, features: { diagnostics: true, branches: false },
      limits: { max_attachments: 4, max_image_bytes: 8388608, max_text_file_bytes: 1048576, max_total_text_bytes: 131072, max_total_image_bytes: 10485760 },
    });
    const uploaded = {
      id: 'att_1234567890abcdef1234567890abcdef', name: 'pasted-diagnostic.txt.reviewed.txt',
      mime: 'text/plain', size: 4100, expires_at: Date.now() + 60_000,
    };
    let finishUpload: ((result: { success: true; attachment: typeof uploaded }) => void) | undefined;
    apiMocks.uploadChatAttachment.mockImplementationOnce(() => new Promise(resolve => { finishUpload = resolve; }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    const textarea = screen.getByLabelText('Type your message') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Please inspect: ' } });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    const pasted = 'x'.repeat(4100);
    // jsdom doesn't perform the browser's default text insertion on paste.
    fireEvent.paste(textarea, { clipboardData: { items: [], getData: () => pasted } });
    fireEvent.change(textarea, { target: { value: `Please inspect: ${pasted}` } });
    fireEvent.click(await screen.findByRole('button', { name: 'Review pasted text' }));
    await screen.findByRole('dialog', { name: 'Review diagnostic files' });
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed selection' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
    const storeKey = 'chat_store:v5:42';
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem(storeKey) ?? '{}') as {
        conversations?: Record<string, { draft?: string }>;
      };
      expect(Object.values(saved.conversations ?? {}).some(conversation => conversation.draft === `Please inspect: ${pasted}`)).toBe(true);
    });
    const remote = JSON.parse(window.localStorage.getItem(storeKey) ?? '{}') as {
      conversations: Record<string, { draft?: string; draftUpdatedAt?: number }>;
    };
    const conversation = Object.values(remote.conversations).find(item => item.draft === `Please inspect: ${pasted}`)!;
    conversation.draft = 'Newer draft from the other tab';
    conversation.draftUpdatedAt = Date.now() + 10_000;
    const remoteValue = JSON.stringify(remote);
    act(() => {
      window.localStorage.setItem(storeKey, remoteValue);
      window.dispatchEvent(new StorageEvent('storage', { key: storeKey, newValue: remoteValue }));
    });
    await act(async () => { finishUpload?.({ success: true, attachment: uploaded }); });
    expect(textarea).toHaveValue(`Please inspect: ${pasted}`);
    expect(await screen.findByText(/pasted-diagnostic\.txt\.reviewed\.txt/)).toBeVisible();
    await waitFor(() => {
      const store = JSON.parse(window.localStorage.getItem(storeKey) ?? '{}') as {
        conversations?: Record<string, { draft?: string }>;
      };
      expect(Object.values(store.conversations ?? {}).some(item => item.draft === 'Newer draft from the other tab')).toBe(true);
    });
  });

  it('keeps an upload bound to the conversation that started it when navigation races completion', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_original: {
          id: 'conv_original', title: 'Original diagnosis', createdAt: 1000, updatedAt: 2000,
          messages: [{ id: 'msg_question', role: 'user', rawContent: 'Question', timestamp: 1500 }],
        },
        conv_alternate: {
          id: 'conv_alternate', title: 'Alternate diagnosis', createdAt: 3000, updatedAt: 3000,
          messages: [{ id: 'msg_alt', role: 'user', rawContent: 'Alternate question', timestamp: 3000 }],
          lineage: { parent_conversation_id: 'conv_original', fork_message_id: 'msg_question', family_id: 'conv_original' },
        },
      },
      tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_original');
    const uploaded = { id: 'att_1234567890abcdef1234567890abcdef', name: 'race.png', mime: 'image/png', size: 10, expires_at: Date.now() + 60_000 };
    let finishUpload: ((result: { success: true; attachment: typeof uploaded }) => void) | undefined;
    apiMocks.uploadChatAttachment.mockImplementationOnce(() => new Promise(resolve => { finishUpload = resolve; }));

    const { container } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['imagebytes'], 'race.png', { type: 'image/png' })] },
    });
    await screen.findByRole('img', { name: 'Image preview' });
    expect(apiMocks.uploadChatAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload reviewed image' }));
    await waitFor(() => expect(apiMocks.uploadChatAttachment).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByText('1 alternate approach'));
    const navigate = screen.getByRole('button', { name: 'Open Alternate diagnosis' });
    await act(async () => {
      // Native click and completion run inside one React batch, before the
      // original tray's unmount effect can abort its pending request.
      finishUpload?.({ success: true, attachment: uploaded });
      navigate.click();
      await Promise.resolve();
    });
    await screen.findByText('Alternate question');
    expect(screen.queryByText(/race\.png ·/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View original approach: Original diagnosis' }));
    expect(await screen.findByText(/race\.png ·/)).toBeInTheDocument();
  });

  it('persists visible uploaded metadata but does not copy a bound handle into a branch', async () => {
    const uploaded = {
      id: 'att_1234567890abcdef1234567890abcdef',
      name: 'diagnostic.txt',
      mime: 'text/plain',
      size: 10,
      expires_at: Date.now() + 60_000,
    };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    apiMocks.sendMessage
      .mockResolvedValueOnce({ text: 'Attachment answer', annotations: [] })
      .mockResolvedValueOnce({ text: 'Regenerated attachment answer', annotations: [] });

    const { container } = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />,
    );
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    const file = new File(['diagnostic'], uploaded.name, { type: uploaded.mime });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [file] },
    });
    expect(await screen.findByText(/diagnostic\.txt · 10 B/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Type your message'), {
      target: { value: 'Read the diagnostic' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Attachment answer')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls[0][1]).toMatchObject({
      attachmentIds: [uploaded.id],
    });
    await waitFor(() => expect(screen.queryByText(/diagnostic\.txt · 10 B/)).not.toBeInTheDocument());
    const sentFiles = screen.getByRole('list', { name: 'Files attached to this message' });
    expect(within(sentFiles).getByText('diagnostic.txt')).toBeVisible();
    expect(within(sentFiles).getByText('10 B')).toHaveAccessibleName('10 bytes');
    await waitFor(() => {
      const store = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { messages: Array<{ role: string; rawContent: string; attachments?: unknown[] }> }>;
      };
      const userMessage = Object.values(store.conversations)
        .flatMap(conversation => conversation.messages)
        .find(message => message.role === 'user' && message.rawContent === 'Read the diagnostic');
      expect(userMessage?.attachments).toEqual([{
        id: uploaded.id,
        name: uploaded.name,
        mime: uploaded.mime,
        size: uploaded.size,
      }]);
    });

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Branch to new chat' }));
    await waitFor(() => {
      const store = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { messages: Array<{ attachments?: unknown[] }> }>;
      };
      expect(Object.values(store.conversations)).toHaveLength(2);
      const conversations = Object.values(store.conversations);
      expect(conversations.filter(conversation => (
        conversation.messages.some(message => Array.isArray(message.attachments) && message.attachments.length === 1)
      ))).toHaveLength(1);
      const branchId = window.localStorage.getItem('current_conversation_id:v5:42');
      expect(store.conversations[branchId ?? '']?.messages.every(message => message.attachments === undefined)).toBe(true);
    });

    fireEvent.click(screen.getByLabelText('Regenerate response'));
    expect(await screen.findByText('Regenerated attachment answer')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({ attachmentIds: [], resetConversation: true });
  });

  it('vetoes an update reload while an uploaded attachment is staged in the composer', async () => {
    const uploaded = {
      id: 'att_updateupdateupdateupdateupdate12',
      name: 'staged-update.txt',
      mime: 'text/plain',
      size: 6,
      expires_at: Date.now() + 60_000,
    };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    const { container } = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />,
    );
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['staged'], uploaded.name, { type: uploaded.mime })] },
    });
    expect(await screen.findByText(/staged-update\.txt · 6 B/)).toBeInTheDocument();

    const saveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let reloadAccepted = true;
    act(() => { reloadAccepted = window.dispatchEvent(saveEvent); });

    expect(reloadAccepted).toBe(false);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(screen.getByText('Finish the current chat action or remove staged attachments before reloading the update.'))
      .toBeInTheDocument();
  });

  it('retains a handle after failure and clears it after an explicit retry succeeds', async () => {
    const uploaded = {
      id: 'att_abcdefabcdefabcdefabcdefabcdefab',
      name: 'retry.txt',
      mime: 'text/plain',
      size: 5,
      expires_at: Date.now() + 60_000,
    };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    apiMocks.sendMessage
      .mockRejectedValueOnce(new APIError('Attachment send failed.', { status: 500, retryable: false }))
      .mockResolvedValueOnce({ text: 'Retry succeeded', annotations: [] });

    const { container } = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />,
    );
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['retry'], uploaded.name, { type: uploaded.mime })] },
    });
    expect(await screen.findByText(/retry\.txt · 5 B/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Retry this file' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Failed to send the message. Please retry.')).toBeInTheDocument();
    expect(telemetryMocks.reportChatLifecycle).toHaveBeenCalledWith('chat_failed', expect.objectContaining({
      eventId: expect.any(String),
      outcome: 'send',
    }));
    expect(screen.getByText(/retry\.txt · 5 B/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Retry message'));
    expect(await screen.findByText('Retry succeeded')).toBeInTheDocument();
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({
      attachmentIds: [uploaded.id],
      resetConversation: true,
    });
    await waitFor(() => expect(screen.queryByText(/retry\.txt · 5 B/)).not.toBeInTheDocument());
  });

  it('still opens a chat saved with data from the retired guided support mode', async () => {
    const caseId = `case_${'a'.repeat(32)}`;
    const details = { cards: [{ id: 'check_1', check: 'Check old case', explanation: 'Prior explanation', expected_result: 'Prior result', evidence_ids: [] }] };
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, conversations: {
        conv_local: {
          id: 'conv_local', title: 'Prior case', createdAt: 1000, updatedAt: 2000,
          mode: 'troubleshoot', supportCaseId: caseId,
          messages: [{ id: 'saved_answer', role: 'ai', rawContent: 'Existing answer', timestamp: 2000, details }],
        },
      }, tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_local');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Existing answer');
    await waitFor(() => expect(apiMocks.getChatCapabilities).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Check old case' })).not.toBeInTheDocument();

  });

  it('keeps attachment handles bound to a parked CAPTCHA turn', async () => {
    let turnstileConfig: Record<string, unknown> | undefined;
    window.turnstile = {
      render: vi.fn((_selector, config) => {
        turnstileConfig = config;
        return 'widget-member';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    const uploaded = {
      id: 'att_ffffffffffffffffffffffffffffffff',
      name: 'challenge.json',
      mime: 'application/json',
      size: 2,
      expires_at: Date.now() + 60_000,
    };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    apiMocks.sendMessage
      .mockRejectedValueOnce(new CaptchaRequiredError())
      .mockResolvedValueOnce({ text: 'Verified attachment reply', annotations: [] });

    const { container } = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />,
    );
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['{}'], uploaded.name, { type: uploaded.mime })] },
    });
    await screen.findByText(/challenge\.json · 2 B/);
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Verify this file' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledTimes(1));
    await act(async () => {
      (turnstileConfig?.callback as (token: string) => void)('member-token');
    });

    expect(await screen.findByText('Verified attachment reply')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({
      attachmentIds: [uploaded.id],
      captchaToken: 'member-token',
    });
    await waitFor(() => expect(screen.queryByText(/challenge\.json · 2 B/)).not.toBeInTheDocument());
  });

  it('server-deletes a removed composer upload before dropping its chip', async () => {
    const uploaded = {
      id: 'att_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      name: 'remove.csv',
      mime: 'text/csv',
      size: 3,
      expires_at: Date.now() + 60_000,
    };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    const { container } = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />,
    );
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['csv'], uploaded.name, { type: uploaded.mime })] },
    });
    expect(await screen.findByText(/remove\.csv · 3 B/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Remove remove.csv'));
    await waitFor(() => expect(apiMocks.deleteChatAttachment).toHaveBeenCalledWith(uploaded.id));
    await waitFor(() => expect(screen.queryByText(/remove\.csv · 3 B/)).not.toBeInTheDocument());
  });

  it('offers device chat settings to guests without exposing member account data', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_settings" />);
    await screen.findByText(/Welcome to WindowsForum\.com/);
    fireEvent.click(screen.getByLabelText('Chat actions'));
    const settingsItem = await screen.findByRole('menuitem', { name: 'Chat settings' });
    expect(screen.queryByRole('menuitem', { name: 'Account data' })).not.toBeInTheDocument();
    fireEvent.click(settingsItem);
    expect(await screen.findByRole('dialog', { name: /Chat settings/ })).toBeInTheDocument();
  });

  it('warns when browser history persistence becomes unavailable after startup', async () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });
    apiMocks.listSavedConversations.mockRejectedValueOnce(new APIError('temporary failure', {
      status: 503,
      retryable: true,
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    const historyStatus = await screen.findByLabelText('History status: Sync paused');
    expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('sync_failed', expect.objectContaining({
      outcome: 'memory_only',
    }));

    const saveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let reloadAccepted = true;
    act(() => { reloadAccepted = window.dispatchEvent(saveEvent); });
    expect(reloadAccepted).toBe(false);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(screen.getByText('This browser cannot safely save the current chat before an update reload.'))
      .toBeInTheDocument();
    fireEvent.click(historyStatus);
    expect(await screen.findByText(/Browser storage is unavailable/)).toBeInTheDocument();
  });

  it('binds a Turnstile token to the pending turn and submits it only once', async () => {
    let turnstileConfig: Record<string, unknown> | undefined;
    window.turnstile = {
      render: vi.fn((_selector, config) => {
        turnstileConfig = config;
        return 'widget-1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    apiMocks.sendMessage
      .mockRejectedValueOnce(new CaptchaRequiredError())
      .mockResolvedValueOnce({ text: 'Verified reply', annotations: [] });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_abc" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Guest question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledTimes(1));
    const callback = turnstileConfig?.callback;
    expect(typeof callback).toBe('function');
    await act(async () => {
      (callback as (token: string) => void)('fresh-token');
    });

    await waitFor(() => expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2));
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({
      captchaToken: 'fresh-token',
      conversationId: expect.stringMatching(/^conv_/),
    });
    expect(await screen.findByText('Verified reply')).toBeInTheDocument();
    expect(screen.getAllByText('Guest question').filter(element => element.tagName === 'P')).toHaveLength(1);
  });
});

describe('authenticated history, feedback, and sharing', () => {
  it('announces the pending history state once without an unnamed progress indicator', async () => {
    apiMocks.listSavedConversations.mockReturnValueOnce(new Promise(() => {}));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const status = await screen.findByRole('button', { name: /History status: Loading history/ });
    expect(within(status).queryByRole('progressbar')).not.toBeInTheDocument();
  });

  const savedConversation = (overrides: Record<string, unknown> = {}) => ({
    id: 'conv_cloud',
    title: 'Cloud chat',
    revision: 3,
    metadata_revision: 7,
    pinned_at: null,
    archived_at: null,
    created_at: 1_000,
    updated_at: 3_000,
    messages: [
      { id: 'cloud_user', role: 'user', rawContent: 'Cloud question', timestamp: 2_000, status: 'complete' },
      { id: 'cloud_ai', role: 'ai', rawContent: 'Cloud answer', timestamp: 3_000, status: 'complete' },
    ],
    ...overrides,
  });

  const mockCloudList = (conversation = savedConversation()) => {
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true,
      conversations: [{
        id: conversation.id,
        title: conversation.title,
        revision: conversation.revision,
        metadata_revision: conversation.metadata_revision,
        pinned_at: conversation.pinned_at,
        archived_at: conversation.archived_at,
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
        message_count: conversation.messages.length,
      }],
      next_cursor: null,
    });
    apiMocks.getSavedConversation.mockResolvedValue({ success: true, conversation });
  };

  it.each([0, 299, 301, 850].flatMap(ms => [false, true].map(reject => ({ ms, reject }))))(
    'preserves edits during a member clear at $ms ms with reject=$reject', async ({ ms, reject }) => {
      const original = savedConversation({ messages: Array.from({ length: 5 }, (_, i) => ({
        id: 'original_' + i, role: i % 2 ? 'user' : 'ai', status: 'complete', timestamp: 2000 + i,
        rawContent: 'Original row ' + i,
      })) });
      mockCloudList(original);
      let finish!: () => void;
      const gate = new Promise<void>(resolve => { finish = resolve; });
      apiMocks.clearSavedConversation.mockImplementationOnce(async () => {
        await gate;
        if (reject) throw new APIError('Conflict', { status: 409, code: 'revision_conflict' });
        const empty = savedConversation({ messages: [], revision: 4, clear_revision: 4, clear_pending: false, updated_at: 4000 });
        mockCloudList(empty);
        return { success: true, conversation: empty };
      });
      const view = <ChatWindow userAvatar="" userName="Member" userId="42" />;
      const { unmount } = renderThemed(view);
      await screen.findByText('Original row 4');
      const input = screen.getByLabelText('Type your message');
      fireEvent.click(screen.getByLabelText('Chat actions'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
      const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
      const confirm = within(dialog).getByRole('button', { name: 'Clear messages' });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      expect(apiMocks.clearSavedConversation).toHaveBeenCalledOnce();
      vi.useFakeTimers();
      try {
        fireEvent.change(input, { target: { value: 'New member draft' } });
        await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
        if (ms === 299) act(() => { window.dispatchEvent(new Event('pagehide')); });
        await act(async () => { finish(); });
        expect(input).toHaveValue('New member draft');
        act(() => { window.dispatchEvent(new Event('pagehide')); });
        const local = JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations.conv_cloud;
        expect(local.draft).toBe('New member draft');
        expect(local.messages).toHaveLength(reject ? 5 : 1);
      } finally { vi.useRealTimers(); }
      unmount();
      renderThemed(view);
      await screen.findByLabelText('History status: Synced');
      expect(screen.getByLabelText('Type your message')).toHaveValue('New member draft');
      expect(!!screen.queryByText('Original row 4')).toBe(reject);
      expect(apiMocks.sendMessage).not.toHaveBeenCalled();
    },
  );

  it('clears the account at the expected revision and starts a clean turn in that generation', async () => {
    mockCloudList();
    apiMocks.clearSavedConversation.mockResolvedValueOnce({ success: true, conversation: savedConversation({
      clear_revision: 4, clear_pending: false, revision: 4, updated_at: 4100, messages: [],
    }) });
    renderThemed(<ChatWindow userAvatar="" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    expect(dialog).toHaveTextContent(/share links/i);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(apiMocks.clearSavedConversation).toHaveBeenCalledWith(expect.objectContaining({
      id: 'conv_cloud', expectedRevision: 3, operationId: expect.any(String), title: 'Cloud chat',
    }), expect.any(AbortSignal)));
    expect(apiMocks.clearConversation).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('Cloud answer')).toBeNull());
    const saved = JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations.conv_cloud;
    expect(saved).toMatchObject({ title: 'Cloud chat', clearRevision: 4, cloudRevision: 4 });
    expect(saved.messages).toHaveLength(1);
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'New reply', annotations: [] });
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Fresh question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('New reply');
    expect(apiMocks.sendMessage.mock.calls[0][1]).toMatchObject({ clearRevision: 4, history: [] });
  });

  it('preserves a device-only pin when a first account clear creates an empty record', async () => {
    localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {}, conversations: {
        local: { id: 'local', createdAt: 1000, updatedAt: 2000, pinnedAt: 3000, title: 'Local',
          messages: [{ role: 'user', id: 'question', rawContent: 'Unsent account history', timestamp: 2000 }],
          saveIssue: { updatedAt: 2000, code: 'messages_too_large' } },
      },
    }));
    localStorage.setItem('current_conversation_id:v5:42', 'local');
    apiMocks.clearSavedConversation.mockResolvedValueOnce({ success: true, conversation: savedConversation({
      id: 'local', title: 'Local', revision: 1, clear_revision: 1, clear_pending: false,
      metadata_revision: 1, pinned_at: 4000, messages: [], message_count: 0,
    }) });
    renderThemed(<ChatWindow userAvatar="" userName="Member" userId="42" />);
    await screen.findByText('Unsent account history');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(apiMocks.clearSavedConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'local', expectedRevision: 0, initialPinned: true, initialArchived: false }),
      expect.any(AbortSignal),
    ));
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  it('keeps a newer confirmed pin when a clear acknowledgement arrives late', async () => {
    const remote = savedConversation();
    mockCloudList(remote);
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const empty = savedConversation({ revision: 4, messages: [], clear_revision: 4, clear_pending: false, updated_at: 4000 });
    apiMocks.clearSavedConversation.mockImplementationOnce(async () => {
      await gate;
      return { success: true, conversation: empty };
    });
    apiMocks.setSavedConversationState.mockResolvedValueOnce({
      success: true, conversation: { ...empty, metadata_revision: 8, pinned_at: 5000, message_count: 0 },
    });
    renderThemed(<ChatWindow userAvatar="" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear messages' }));
    await screen.findByText('Clearing messages…');
    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenCalledOnce());
    await act(async () => { finish(); });
    expect(screen.queryByText('Cloud answer')).toBeNull();
    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    expect(await screen.findByRole('menuitem', { name: 'Unpin' })).toBeInTheDocument();
  });

  it('applies an account clear over a future-dated offline copy and finishes pending cleanup', async () => {
    const stale = { id: 'conv_cloud', title: 'Stale', createdAt: 1000, updatedAt: Date.now() + 60000,
      messages: savedConversation().messages, cloudRevision: 3, draft: 'Do not lose me', draftUpdatedAt: 8900 };
    localStorage.setItem('chat_store:v5:42', JSON.stringify({ version: 5, conversations: { conv_cloud: stale },
      tombstones: {}, pendingServerDeletions: {}, trimmed: {} }));
    localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    const remote = savedConversation({ clear_revision: 4, clear_pending: true, revision: 4, messages: [], updated_at: 7600 });
    mockCloudList(remote);
    apiMocks.clearSavedConversation.mockResolvedValueOnce({ success: true, conversation: { ...remote, clear_pending: false } });
    renderThemed(<ChatWindow userAvatar="" userName="Member" userId="42" />);
    await screen.findByLabelText('History status: Synced');
    expect(apiMocks.clearSavedConversation).toHaveBeenCalledWith(expect.objectContaining({
      resumeOnly: true, expectedRevision: 4, id: 'conv_cloud',
    }), expect.any(AbortSignal));
    expect(screen.queryByText('Cloud answer')).toBeNull();
    expect(screen.getByLabelText('Type your message')).toHaveValue('Do not lose me');
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations.conv_cloud.messages).toHaveLength(1);
  });

  it('rehydrates a surviving account chat after a legacy browser queued an ambiguous delete', async () => {
    mockCloudList();
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, conversations: {}, tombstones: { conv_cloud: 1000 },
      pendingServerDeletions: { conv_cloud: 1000 }, trimmed: { conv_cloud: 999 },
    }));
    const { unmount } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    expect(await screen.findByText('Cloud answer')).toBeInTheDocument();
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Keep this recovered draft' } });
    unmount();
    const restored = JSON.parse(window.localStorage.getItem('chat_store:v5:42')!);
    expect(restored.conversations.conv_cloud?.draft).toBe('Keep this recovered draft');
    expect(restored.trimmed.conv_cloud).toBeUndefined();
  });

  it.each(['inventory', 'conversation_deleted'])('closes a pending challenge if %s confirms removal of the chat', async source => {
    mockCloudList();
    let verify!: (token: string) => void;
    window.turnstile = {
      render: vi.fn((_selector, config) => {
        verify = config.callback as (token: string) => void;
        return 'removed-widget';
      }),
      remove: vi.fn(), reset: vi.fn(),
    };
    const app = (generation: number) => <>
      <ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42"
        identityVerificationGeneration={generation} />
    </>;
    const { rerender } = render(app(1));
    await screen.findByText('Cloud answer');
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError());
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Verify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledOnce());
    if (source === 'inventory') {
      apiMocks.listSavedConversations.mockResolvedValueOnce({ success: true, conversations: [], next_cursor: null });
    } else {
      apiMocks.getSavedConversation.mockRejectedValueOnce(new APIError('gone', {
        status: 409, code: 'conversation_deleted',
      }));
    }
    rerender(app(2));
    await waitFor(() => expect(screen.queryByText('Cloud answer')).not.toBeInTheDocument());
    expect(window.turnstile?.remove).toHaveBeenCalledWith('removed-widget');
    await act(async () => { verify('stale'); });
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Type your message')).toHaveValue('');
    expect(screen.queryByText('Complete the security check to send your message.')).not.toBeInTheDocument();
  });

  it.each([false, true])('keeps browser quota eviction local (permanent failure %s)', async permanent => {
    const key = 'chat_store:v5:guest_quota';
    const conversation = (id: string, time: number) => ({
      id, title: id, createdAt: time, updatedAt: time,
      messages: [{ id: id + '_message', role: 'ai', rawContent: id + ' content', timestamp: time }],
    });
    window.localStorage.setItem(key, JSON.stringify({
      version: 5,
      conversations: { current: conversation('current', 2000), oldest: conversation('oldest', 1000) },
      tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_quota', 'current');
    const realWrite = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((item: string, value: string) => {
      if (item === key && (permanent || JSON.parse(value).conversations.oldest)) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      realWrite(item, value);
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_quota" />);
    await screen.findByText(/Browser storage is full/);
    await screen.findByRole('searchbox', { name: 'Search chat history' });
    if (permanent) {
      expect((await screen.findAllByText('oldest')).length).toBeGreaterThan(0);
    } else {
      const saved = JSON.parse(window.localStorage.getItem(key)!);
      expect(saved.trimmed.oldest).toEqual(expect.any(Number));
      expect(saved.tombstones).toEqual({});
      expect(saved.pendingServerDeletions).toEqual({});
    }
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
  });

  it('removes a previously synced local record absent from a complete cloud inventory', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_deleted_elsewhere: {
          id: 'conv_deleted_elsewhere', title: 'Deleted elsewhere', createdAt: 1_000, updatedAt: 2_000,
          cloudRevision: 4, cloudUpdatedAt: 2_000, cloudSyncedLocalUpdatedAt: 2_000,
          messages: [{ id: 'private_ai', role: 'ai', rawContent: 'Stale private answer', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_deleted_elsewhere');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    await waitFor(() => expect(screen.queryByText('Stale private answer')).not.toBeInTheDocument());
    expect(await screen.findByText(/Welcome to WindowsForum\.com/)).toBeInTheDocument();
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}');
      expect(stored.conversations).toEqual({});
      expect(stored.tombstones.conv_deleted_elsewhere).toEqual(expect.any(Number));
    });
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_deleted_elsewhere' }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('does not recreate a cloud-deleted record after conflict resolution returns not found', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Dirty local edit', createdAt: 1_000, updatedAt: 4_000,
          cloudRevision: 3, cloudUpdatedAt: 3_000, cloudSyncedLocalUpdatedAt: 3_000,
          messages: [{ id: 'local_user', role: 'user', rawContent: 'Do not resurrect me', timestamp: 4_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    const remote = savedConversation({ updated_at: 3_000 });
    mockCloudList(remote);
    apiMocks.getSavedConversation
      .mockResolvedValueOnce({ success: true, conversation: remote })
      .mockRejectedValueOnce(new APIError('gone', { status: 404, code: 'not_found' }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', {
      status: 409,
      code: 'revision_conflict',
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    await waitFor(() => expect(screen.queryByText('Do not resurrect me')).not.toBeInTheDocument());
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1);
    expect(apiMocks.upsertSavedConversation.mock.calls[0]?.[1]).toBe(3);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}');
      expect(stored.conversations.conv_cloud).toBeUndefined();
      expect(stored.tombstones.conv_cloud).toEqual(expect.any(Number));
    });
  });

  it('honors the server deletion guard without retrying a stale local upsert', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_stale_device: {
          id: 'conv_stale_device', title: 'Stale device copy', createdAt: 1_000, updatedAt: 4_000,
          messages: [{ id: 'stale_user', role: 'user', rawContent: 'Old offline copy', timestamp: 4_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_stale_device');
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('deleted', {
      status: 409,
      code: 'conversation_deleted',
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    await waitFor(() => expect(screen.queryByText('Old offline copy')).not.toBeInTheDocument());
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}');
      expect(stored.conversations.conv_stale_device).toBeUndefined();
      expect(stored.tombstones.conv_stale_device).toEqual(expect.any(Number));
    });
  });

  it('loads a requested cloud chat and lets the newest timestamp win', async () => {
    window.history.replaceState(null, '', '/?conversation=conv_cloud');
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Older local chat', createdAt: 1_000, updatedAt: 2_000,
          messages: [{ id: 'local_ai', role: 'ai', rawContent: 'Older local answer', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText('Cloud answer')).toBeInTheDocument();
    expect(screen.queryByText('Older local answer')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('conversation')).toBe('conv_cloud');
  });

  it('does not roll a synchronized record back to an older revision with a later timestamp', async () => {
    const remote = savedConversation();
    const local = {
      id: remote.id, title: 'Saved from this device', createdAt: 1000, updatedAt: 2000,
      cloudRevision: 4, cloudUpdatedAt: 2000, cloudSyncedLocalUpdatedAt: 2000,
      messages: [remote.messages[0], { ...remote.messages[1], rawContent: 'Already synchronized reply' }],
    };
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, conversations: { [remote.id]: local }, tombstones: {}, pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', remote.id);
    mockCloudList(remote);
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByLabelText('History status: Synced');
    expect(apiMocks.getSavedConversation).toHaveBeenCalledOnce();
    expect(await screen.findByText('Already synchronized reply')).toBeInTheDocument();
    expect(screen.queryByText('Cloud answer')).toBeNull();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  it('shows the requested chat before slower peers and refills at most five detail slots', async () => {
    window.history.replaceState(null, '', '/?conversation=conv_remote_8');
    const rows = Array.from({ length: 9 }, (_, i) => savedConversation({
      id: 'conv_remote_' + i, title: 'Remote chat ' + i, updated_at: 5000 - i,
      messages: [{ id: 'answer_' + i, role: 'ai', rawContent: 'Distinct answer ' + i, timestamp: 3000 }],
    }));
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true, conversations: rows.map(({ messages, ...r }) => ({ ...r, message_count: messages.length })),
      next_cursor: null,
    });
    const pending = new Map<string, () => void>();
    let peak = 0;
    apiMocks.getSavedConversation.mockImplementation((id: string) => new Promise(resolve => {
      pending.set(id, () => {
        pending.delete(id);
        resolve({ success: true, conversation: rows.find(r => r.id === id) });
      });
      peak = Math.max(peak, pending.size);
    }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await waitFor(() => expect(pending.size).toBe(5));
    expect(apiMocks.getSavedConversation.mock.calls[0][0]).toBe('conv_remote_8');
    await act(async () => { pending.get('conv_remote_8')!(); });
    expect(await screen.findByText('Distinct answer 8')).toBeInTheDocument();
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(6);
    expect(await screen.findByText(/Search and selection cover loaded chats/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Editing while the other chats load' } });
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'Distinct answer 6' } });
    expect(screen.queryByText(/No chats match/)).toBeNull();
    while (pending.size) {
      await act(async () => { for (const done of [...pending.values()]) done(); });
    }
    await screen.findByLabelText('History status: Synced');
    expect(screen.queryByText(/Search and selection cover loaded chats/)).toBeNull();
    expect(screen.getByText('Remote chat 6')).toBeInTheDocument();
    expect(screen.getByText('Distinct answer 8')).toBeInTheDocument();
    expect(screen.getByLabelText('Type your message')).toHaveValue('Editing while the other chats load');
    expect(peak).toBe(5);
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(9);
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  const openWhileRestoring = async () => {
    window.history.replaceState(null, '', '/?conversation=conv_cloud');
    const first = savedConversation();
    const other = savedConversation({
      id: 'conv_other', title: 'Other chat', updated_at: 4_000,
      messages: [{ id: 'other_answer', role: 'ai', rawContent: 'Other reply', timestamp: 4_000 }],
    });
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true, next_cursor: null,
      conversations: [other, first].map(({ messages, ...row }) => ({ ...row, message_count: messages.length })),
    });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    apiMocks.getSavedConversation.mockImplementation(async id => {
      if (id === other.id) await pending;
      return { success: true, conversation: id === other.id ? other : first };
    });
    const { unmount } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    const signal = apiMocks.getSavedConversation.mock.calls[1][1].signal as AbortSignal;
    return { unmount, signal, release: () => act(async () => { finish(); }) };
  };

  it('keeps an active turn out of bootstrap uploads and avoids a false deletion warning', async () => {
    const { release } = await openWhileRestoring();
    let finish!: () => void;
    const turn = new Promise<void>(resolve => { finish = resolve; });
    apiMocks.sendMessage.mockImplementationOnce(async () => {
      await turn;
      return { text: 'Finished during restore', annotations: [] };
    });
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Continue now' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByRole('button', { name: 'Stop generation' });
    await release();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
    expect(screen.queryByText(/cloud deletion is still pending/i)).toBeNull();
    expect(screen.getByLabelText('History status: Saving…')).toBeInTheDocument();
    await act(async () => { finish(); });
    expect(await screen.findByText('Finished during restore')).toBeInTheDocument();
    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledOnce(), { timeout: 2500 });
    expect(apiMocks.upsertSavedConversation.mock.calls[0][0].messages.at(-1).rawContent).toBe('Finished during restore');
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
  });

  it('honors another tab deleting the early selection before the remaining details arrive', async () => {
    const { release } = await openWhileRestoring();
    const key = 'chat_store:v5:42';
    const newValue = JSON.stringify({
      version: 5, conversations: {}, tombstones: { conv_cloud: Date.now() },
      explicitDeletions: { conv_cloud: Date.now() }, pendingServerDeletions: {}, trimmed: {},
    });
    act(() => {
      window.localStorage.setItem(key, newValue);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    });
    await release();
    await screen.findByLabelText('History status: Synced');
    expect(screen.queryByText('Cloud answer')).toBeNull();
    expect(await screen.findByText('Other chat')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('conversation')).not.toBe('conv_cloud');
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  it('cancels remaining detail requests as the identity changes and ignores a late success', async () => {
    const { unmount, signal, release } = await openWhileRestoring();
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    window.history.replaceState(null, '', '/');
    apiMocks.listSavedConversations.mockResolvedValue({ success: true, conversations: [], next_cursor: null });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Next member" userId="91" />);
    await release();
    await screen.findByLabelText('History status: Synced');
    expect(screen.queryByText('Cloud answer')).toBeNull();
    expect(screen.queryByText('Other chat')).toBeNull();
    expect(window.localStorage.getItem('chat_store:v5:91') ?? '').not.toMatch(/conv_cloud|conv_other/);
  });

  it('does not replace a fallback chat when the user types during initial cloud hydration', async () => {
    const remote = savedConversation();
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true,
      conversations: [{
        id: remote.id,
        title: remote.title,
        revision: remote.revision,
        metadata_revision: remote.metadata_revision,
        pinned_at: remote.pinned_at,
        archived_at: remote.archived_at,
        created_at: remote.created_at,
        updated_at: remote.updated_at,
        message_count: remote.messages.length,
      }],
      next_cursor: null,
    });
    let resolveDetail: ((value: { success: true; conversation: typeof remote }) => void) | undefined;
    apiMocks.getSavedConversation.mockImplementationOnce(() => new Promise(resolve => {
      resolveDetail = resolve;
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledWith(
      'conv_cloud',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    fireEvent.change(screen.getByLabelText('Type your message'), {
      target: { value: 'Do not discard this draft' },
    });

    await act(async () => { resolveDetail?.({ success: true, conversation: remote }); });

    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Do not discard this draft')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('conversation')).not.toBe('conv_cloud');
  });

  it('revalidates cloud history without replacing the chat selected after bootstrap', async () => {
    window.history.replaceState(null, '', '/?conversation=conv_cloud');
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Older local chat', createdAt: 1_000, updatedAt: 2_000,
          messages: [{ id: 'local_ai', role: 'ai', rawContent: 'Older local answer', timestamp: 2_000 }],
        },
        conv_scratch: {
          id: 'conv_scratch', title: 'Local scratch', createdAt: 1_500, updatedAt: 2_500,
          messages: [{ id: 'scratch_ai', role: 'ai', rawContent: 'Local notes', timestamp: 2_500 }],
          draft: 'keep this draft',
          draftUpdatedAt: 2_600,
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText('Cloud answer')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Local scratch Draft saved$/ }));
    expect(await screen.findByDisplayValue('keep this draft')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('conversation')).toBe('conv_scratch');

    fireEvent.click(screen.getByLabelText('History status: Synced'));
    fireEvent.click(screen.getByRole('button', { name: 'Retry sync now' }));

    await waitFor(() => expect(apiMocks.listSavedConversations).toHaveBeenCalledTimes(2));
    expect(screen.getByDisplayValue('keep this draft')).toBeInTheDocument();
    expect(screen.getByText('Local notes')).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get('conversation')).toBe('conv_scratch');
  });

  it.each(['oversize', 'mismatch', 'permanent'])('preserves local text after a %s save and offers export', async problem => {
    const text = problem === 'oversize' ? '🌍'.repeat(8193) : 'Keep my full answer';
    localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {}, trimmed: {}, conversations: {
        conv_big: { id: 'conv_big', title: 'Keep this history', createdAt: 1000, updatedAt: 3000,
          messages: [{ id: 'm_user', role: 'user', rawContent: 'My question', timestamp: 2000 },
            { id: 'm_answer', role: 'ai', rawContent: text, timestamp: 3000 }] },
      },
    }));
    localStorage.setItem('current_conversation_id:v5:42', 'conv_big');
    if (problem === 'mismatch') apiMocks.upsertSavedConversation.mockImplementationOnce(async draft => ({
      success: true, conversation: { ...draft, updated_at: 4000, revision: 1, messages: draft.messages.slice(0, 1) },
    }));
    if (problem === 'permanent') apiMocks.upsertSavedConversation.mockRejectedValueOnce(
      new APIError('Invalid', { status: 400, code: 'messages_too_large', retryable: false }));
    const view = <ChatWindow userAvatar="" userName="Member" userId="42" />;
    const { unmount } = renderThemed(view);
    await screen.findByRole('button', { name: 'Export local copy' });
    expect(screen.getByLabelText('History status: Sync paused')).toBeInTheDocument();
    const local = () => JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations.conv_big;
    expect(local().messages[1].rawContent).toBe(text);
    expect(local().cloudSyncedLocalUpdatedAt).toBeUndefined();
    unmount();
    renderThemed(view);
    await screen.findByRole('button', { name: 'Export local copy' });
    await waitFor(() => expect(apiMocks.listSavedConversations).toHaveBeenCalledTimes(2));
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(problem === 'oversize' ? 0 : 1);
    expect(local().messages[1].rawContent).toBe(text);
  });

  it('does not claim a permanent issue in a different chat is still saving', async () => {
    localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {}, trimmed: {}, conversations: {
        paused: { id: 'paused', title: 'Keep local', createdAt: 1000, updatedAt: 3000,
          saveIssue: { updatedAt: 3000, code: 'messages_too_large' },
          messages: [{ id: 'm_user', role: 'user', rawContent: 'Preserve me', timestamp: 2000 }] },
      },
    }));
    localStorage.setItem('current_conversation_id:v5:42', 'paused');
    renderThemed(<ChatWindow userAvatar="" userName="Member" userId="42" />);
    await screen.findByRole('button', { name: 'Export local copy' });
    fireEvent.click(screen.getAllByLabelText('New chat')[0]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Export local copy' })).toBeNull());
    fireEvent.click(await screen.findByLabelText('History status: Sync paused'));
    expect(await screen.findByText(/another chat.*export/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry sync now' })).toBeNull();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  it('retries a dirty cloud write before reporting sync recovery', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Dirty local edit', createdAt: 1_000, updatedAt: 4_000,
          cloudRevision: 3, cloudUpdatedAt: 3_000, cloudSyncedLocalUpdatedAt: 3_000,
          messages: [{ id: 'local_user', role: 'user', rawContent: 'Unsaved edit', timestamp: 4_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    window.localStorage.setItem('chat_cloud_bootstrap:v1:42', 'complete');
    mockCloudList(savedConversation({ updated_at: 3_000 }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('temporary', {
      status: 503,
      code: 'temporarily_unavailable',
      retryable: true,
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByLabelText('History status: Sync paused')).toBeInTheDocument();
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('History status: Sync paused'));
    const statusDialog = screen.getByRole('dialog', { name: 'Chat history' });
    fireEvent.click(within(statusDialog).getByRole('button', { name: 'Retry sync now' }));

    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('sync_recovered', expect.objectContaining({
      outcome: 'synced',
    }));
  });

  it.each([false, true])('reopens nine matching chats without detail reads and preserves resync=%s', async needsServerResync => {
    const conversations = Array.from({ length: 9 }, (_, i) => savedConversation({
      id: 'conv_match_' + i, title: 'Saved ' + i, updated_at: 3000 + i,
    }));
    const summaries = conversations.map(({ messages, ...row }) => ({ ...row, message_count: messages.length }));
    apiMocks.listSavedConversations.mockResolvedValue({ success: true, conversations: summaries, next_cursor: null });
    apiMocks.getSavedConversation.mockImplementation(async id => ({
      success: true, conversation: conversations.find(c => c.id === id),
    }));
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: Object.fromEntries(conversations.map(row => [row.id, {
        id: row.id, title: row.title, messages: row.messages,
        createdAt: row.created_at, updatedAt: row.updated_at,
        cloudRevision: row.revision, metadataRevision: row.metadata_revision,
        cloudUpdatedAt: row.updated_at, cloudSyncedLocalUpdatedAt: row.updated_at,
        needsServerResync, draft: 'Continue here', draftUpdatedAt: 4000,
      }])),
      tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    // No stored selection. The newest eligible chat can be a cache hit.
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByLabelText('History status: Synced');
    expect(apiMocks.listSavedConversations).toHaveBeenCalledOnce();
    expect(apiMocks.getSavedConversation).not.toHaveBeenCalled();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Type your message')).toHaveValue('Continue here');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Continued', annotations: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Continued');
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    expect(apiMocks.sendMessage.mock.calls[0][1]).toMatchObject({
      conversationId: 'conv_match_8',
      resetConversation: needsServerResync || undefined,
      history: [{ role: 'user', content: 'Cloud question' }, { role: 'assistant', content: 'Cloud answer' }],
    });
  });

  it.each([['complete', undefined], ['stopped', true]] as const)(
    'continues a chat from another device whose last answer is %s', async (status, resetConversation) => {
      const [question, answer] = savedConversation().messages;
      mockCloudList(savedConversation({ messages: [question, { ...answer, status }] }));
      renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
      await screen.findByText('Cloud answer');
      apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Continued', annotations: [] });
      fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'And then?' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
      await screen.findByText('Continued');
      const options = apiMocks.sendMessage.mock.lastCall?.[1];
      expect(options.resetConversation).toBe(resetConversation);
      // Ready for a server that no longer has the conversation.
      expect(options.history).toHaveLength(2);
    });

  it('fetches a partial local transcript even with identical content and metadata revisions', async () => {
    const remote = savedConversation();
    mockCloudList(remote);
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5, conversations: { conv_cloud: {
        id: 'conv_cloud', title: 'Cloud chat', createdAt: 1000, updatedAt: 3000,
        messages: remote.messages.slice(0, 1), cloudRevision: 3, metadataRevision: 7,
        cloudUpdatedAt: 3000, cloudSyncedLocalUpdatedAt: 3000,
      } }, tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    expect(await screen.findByText('Cloud answer')).toBeInTheDocument();
    expect(apiMocks.getSavedConversation).toHaveBeenCalledOnce();
  });

  it('skips unchanged cloud detail reads during manual revalidation', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Cloud chat', createdAt: 1_000, updatedAt: 3_000,
          cloudRevision: 3, cloudUpdatedAt: 3_000, cloudSyncedLocalUpdatedAt: 3_000,
          messages: [{ id: 'cloud_ai', role: 'ai', rawContent: 'Cloud answer', timestamp: 3_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('History status: Synced'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Chat history' })).getByRole('button', { name: 'Retry sync now' }));

    await waitFor(() => expect(apiMocks.listSavedConversations).toHaveBeenCalledTimes(2));
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
  });

  it('hydrates cloud details with bounded concurrency', async () => {
    const remotes = Array.from({ length: 12 }, (_, index) => savedConversation({
      id: `conv_cloud_${index}`,
      title: `Cloud chat ${index}`,
      revision: index + 1,
      created_at: 1_000 + index,
      updated_at: 3_000 + index,
      messages: [{
        id: `cloud_ai_${index}`,
        role: 'ai',
        rawContent: `Cloud answer ${index}`,
        timestamp: 3_000 + index,
        status: 'complete',
      }],
    }));
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true,
      conversations: remotes.map(remote => ({
        id: remote.id,
        title: remote.title,
        revision: remote.revision,
        metadata_revision: remote.metadata_revision,
        pinned_at: remote.pinned_at,
        archived_at: remote.archived_at,
        created_at: remote.created_at,
        updated_at: remote.updated_at,
        message_count: remote.messages.length,
      })),
      next_cursor: null,
    });
    let activeReads = 0;
    let maximumActiveReads = 0;
    apiMocks.getSavedConversation.mockImplementation(async (id: string) => {
      activeReads += 1;
      maximumActiveReads = Math.max(maximumActiveReads, activeReads);
      await new Promise(resolve => setTimeout(resolve, 5));
      activeReads -= 1;
      return { success: true, conversation: remotes.find(remote => remote.id === id) };
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText('Cloud answer 11')).toBeInTheDocument();
    // The newest chat is published before background reads finish.
    // Wait for the final merge before counting the complete request set.
    await screen.findByLabelText('History status: Synced');
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(12);
    expect(new Set(apiMocks.getSavedConversation.mock.calls.map(([id]) => id)))
      .toEqual(new Set(remotes.map(remote => remote.id)));
    expect(activeReads).toBe(0);
    expect(maximumActiveReads).toBeGreaterThan(1);
    expect(maximumActiveReads).toBeLessThanOrEqual(5);
  });

  it('keeps available cloud chats visible and reports a partial hydration failure', async () => {
    const available = savedConversation();
    const recovered = savedConversation({
      id: 'conv_unavailable',
      title: 'Recovered newer chat',
      revision: 1,
      created_at: 2_000,
      updated_at: 4_500,
      messages: [{ id: 'recovered_ai', role: 'ai', rawContent: 'Recovered answer', timestamp: 4_500 }],
    });
    apiMocks.listSavedConversations.mockResolvedValue({
      success: true,
      conversations: [
        {
          id: available.id,
          title: available.title,
          revision: available.revision,
          metadata_revision: available.metadata_revision,
          pinned_at: available.pinned_at,
          archived_at: available.archived_at,
          created_at: available.created_at,
          updated_at: available.updated_at,
          message_count: available.messages.length,
        },
        {
          id: 'conv_unavailable',
          title: 'Temporarily unavailable',
          revision: 1,
          metadata_revision: 0,
          pinned_at: null,
          archived_at: null,
          created_at: 2_000,
          updated_at: 2_500,
          message_count: 2,
        },
      ],
      next_cursor: null,
    });
    apiMocks.getSavedConversation
      .mockResolvedValueOnce({ success: true, conversation: available })
      .mockRejectedValueOnce(new APIError('temporary failure', { status: 503, retryable: true }))
      .mockResolvedValueOnce({ success: true, conversation: recovered });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText('Cloud answer')).toBeInTheDocument();
    expect(await screen.findByLabelText('History status: Sync paused')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Keep working in this chat' } });
    fireEvent.click(screen.getByLabelText('History status: Sync paused'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Chat history' })).getByRole('button', { name: 'Retry sync now' }));

    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Keep working in this chat')).toBeInTheDocument();
    expect(screen.getByText('Cloud answer')).toBeInTheDocument();
    expect(screen.queryByText('Recovered answer')).not.toBeInTheDocument();
  });

  it('uploads existing local history once and records the returned revision', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_local: {
          id: 'conv_local', title: 'Local history', createdAt: 1_000, updatedAt: 4_000,
          messages: [{ id: 'local_user', role: 'user', rawContent: 'Local question', timestamp: 4_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_local');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_local', title: 'Local history' }),
      0,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}');
      expect(stored.conversations.conv_local.cloudRevision).toBe(1);
      expect(window.localStorage.getItem('chat_cloud_bootstrap:v1:42')).toBe('complete');
    });
  });

  it('recovers a revision conflict by accepting a concurrently newer cloud copy', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud', title: 'Cloud chat', createdAt: 1_000, updatedAt: 4_000,
          cloudRevision: 3, cloudSyncedLocalUpdatedAt: 3_000,
          messages: [{ id: 'cloud_user', role: 'user', rawContent: 'Local edit', timestamp: 4_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    const olderRemote = savedConversation({ updated_at: 3_000 });
    const concurrentRemote = savedConversation({
      revision: 4,
      updated_at: 5_000,
      messages: [{ id: 'cloud_user', role: 'user', rawContent: 'Concurrent cloud edit', timestamp: 5_000 }],
    });
    mockCloudList(olderRemote);
    apiMocks.getSavedConversation
      .mockResolvedValueOnce({ success: true, conversation: olderRemote })
      .mockResolvedValueOnce({ success: true, conversation: concurrentRemote });
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', {
      status: 409,
      code: 'revision_conflict',
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    expect(await screen.findByText('Concurrent cloud edit')).toBeInTheDocument();
    expect(screen.queryByText('Local edit')).not.toBeInTheDocument();
  });

  it('debounces a renamed cloud chat into a revision-safe save', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Chat name'), { target: { value: 'Renamed cloud chat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_cloud', title: 'Renamed cloud chat' }),
      3,
      expect.any(Object),
    ), { timeout: 3_000 });
  });

  it('restores sidebar search focus after Rename is cancelled or saved', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    const search = await screen.findByRole('searchbox', { name: 'Search chat history' });

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const cancelledDialog = await screen.findByRole('dialog', { name: 'Rename chat' });
    fireEvent.click(within(cancelledDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename chat' })).not.toBeInTheDocument());
    await waitFor(() => expect(search).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const savedDialog = await screen.findByRole('dialog', { name: 'Rename chat' });
    const nameInput = within(savedDialog).getByLabelText('Chat name');
    fireEvent.change(nameInput, { target: { value: 'Keyboard-safe title' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename chat' })).not.toBeInTheDocument());
    await waitFor(() => expect(search).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
    expect((await screen.findAllByRole('button', { name: /Keyboard-safe title/ })).length).toBeGreaterThan(0);
  });

  it('pins, archives, and restores a synced chat with independent metadata revisions', async () => {
    const remote = savedConversation();
    const stateSummary = (
      metadataRevision: number,
      pinnedAt: number | null,
      archivedAt: number | null,
    ) => ({
      id: remote.id,
      title: remote.title,
      revision: remote.revision,
      metadata_revision: metadataRevision,
      pinned_at: pinnedAt,
      archived_at: archivedAt,
      created_at: remote.created_at,
      updated_at: remote.updated_at,
      message_count: remote.messages.length,
    });
    mockCloudList(remote);
    apiMocks.setSavedConversationState
      .mockResolvedValueOnce({ success: true, conversation: stateSummary(8, 4_000, null) })
      .mockResolvedValueOnce({ success: true, conversation: stateSummary(9, 4_000, 5_000) })
      .mockResolvedValueOnce({ success: true, conversation: stateSummary(10, 4_000, null) });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      1,
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    fireEvent.click(screen.getAllByLabelText('Pinned chats')[0]);
    expect((await screen.findAllByRole('button', { name: /Cloud chat/ })).length).toBeGreaterThan(0);

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      2,
      'conv_cloud',
      8,
      { archived: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    fireEvent.click(screen.getAllByLabelText('Archived chats')[0]);
    expect((await screen.findAllByRole('button', { name: /Cloud chat/ })).length).toBeGreaterThan(0);
    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      3,
      'conv_cloud',
      9,
      { archived: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    fireEvent.click(screen.getAllByLabelText('All chats')[0]);
    expect((await screen.findAllByRole('button', { name: /Cloud chat/ })).length).toBeGreaterThan(0);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, {
          pinnedAt?: number;
          archivedAt?: number;
          metadataRevision?: number;
        }>;
      };
      expect(stored.conversations.conv_cloud).toMatchObject({
        pinnedAt: 4_000,
        metadataRevision: 10,
      });
      expect(stored.conversations.conv_cloud.archivedAt).toBeUndefined();
    });
  });

  it('serializes a rapid pin then unpin and commits only the final desired state', async () => {
    const remote = savedConversation();
    mockCloudList(remote);
    let resolvePin: ((value: { success: true; conversation: Record<string, unknown> }) => void) | undefined;
    apiMocks.setSavedConversationState
      .mockImplementationOnce(() => new Promise(resolve => { resolvePin = resolve; }))
      .mockResolvedValueOnce({
        success: true,
        conversation: {
          id: remote.id,
          title: remote.title,
          revision: remote.revision,
          metadata_revision: 9,
          pinned_at: null,
          archived_at: null,
          created_at: remote.created_at,
          updated_at: remote.updated_at,
          message_count: remote.messages.length,
        },
      });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      1,
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unpin' }));
    expect(apiMocks.setSavedConversationState).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePin?.({
        success: true,
        conversation: {
          id: remote.id,
          title: remote.title,
          revision: remote.revision,
          metadata_revision: 8,
          pinned_at: 4_000,
          archived_at: null,
          created_at: remote.created_at,
          updated_at: remote.updated_at,
          message_count: remote.messages.length,
        },
      });
    });
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      2,
      'conv_cloud',
      8,
      { pinned: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1);
    expect(apiMocks.setSavedConversationState).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { pinnedAt?: number; metadataRevision?: number }>;
      };
      expect(stored.conversations.conv_cloud.metadataRevision).toBe(9);
      expect(stored.conversations.conv_cloud.pinnedAt).toBeUndefined();
    });
  });

  it('preserves another device archive when retrying a local pin after a metadata conflict', async () => {
    const remote = savedConversation();
    const archivedRemote = savedConversation({
      metadata_revision: 8,
      pinned_at: null,
      archived_at: 5_000,
    });
    mockCloudList(remote);
    apiMocks.getSavedConversation
      .mockReset()
      .mockResolvedValueOnce({ success: true, conversation: remote })
      .mockResolvedValueOnce({ success: true, conversation: archivedRemote });
    apiMocks.setSavedConversationState
      .mockRejectedValueOnce(new APIError('changed', {
        status: 409,
        code: 'metadata_revision_conflict',
      }))
      .mockResolvedValueOnce({
        success: true,
        conversation: {
          id: remote.id,
          title: remote.title,
          revision: remote.revision,
          metadata_revision: 9,
          pinned_at: 4_000,
          archived_at: 5_000,
          created_at: remote.created_at,
          updated_at: remote.updated_at,
          message_count: remote.messages.length,
        },
      });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));

    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      1,
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      2,
      'conv_cloud',
      8,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { pinnedAt?: number; archivedAt?: number; metadataRevision?: number }>;
      };
      expect(stored.conversations.conv_cloud).toMatchObject({
        pinnedAt: 4_000,
        archivedAt: 5_000,
        metadataRevision: 9,
      });
    });
  });

  it('does not let a deferred stale bootstrap detail overwrite a successful local pin', async () => {
    // A newer content revision forces a read while the pin is still in flight.
    const remote = savedConversation({ revision: 4, updated_at: 3_500, metadata_revision: 7, pinned_at: null });
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud',
          title: 'Cloud chat',
          createdAt: 1_000,
          updatedAt: 3_000,
          cloudRevision: 3,
          cloudUpdatedAt: 3_000,
          cloudSyncedLocalUpdatedAt: 3_000,
          metadataRevision: 7,
          metadataUpdatedAt: 3_000,
          messages: [
            { id: 'cloud_user', role: 'user', rawContent: 'Cloud question', timestamp: 2_000, status: 'complete' },
            { id: 'cloud_ai', role: 'ai', rawContent: 'Cloud answer', timestamp: 3_000, status: 'complete' },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList(remote);
    let resolveBootstrapDetail: ((value: { success: true; conversation: typeof remote }) => void) | undefined;
    apiMocks.getSavedConversation
      .mockReset()
      .mockImplementationOnce(() => new Promise(resolve => { resolveBootstrapDetail = resolve; }));
    apiMocks.setSavedConversationState.mockResolvedValueOnce({
      success: true,
      conversation: {
        id: remote.id,
        title: remote.title,
        revision: remote.revision,
        metadata_revision: 8,
        pinned_at: 4_000,
        archived_at: null,
        created_at: remote.created_at,
        updated_at: remote.updated_at,
        message_count: remote.messages.length,
      },
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenCalledWith(
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await screen.findByText('Chat pinned and synced.');

    await act(async () => {
      resolveBootstrapDetail?.({ success: true, conversation: remote });
    });
    await screen.findByLabelText('History status: Synced');

    const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
      conversations: Record<string, { pinnedAt?: number; metadataRevision?: number }>;
    };
    expect(stored.conversations.conv_cloud).toMatchObject({
      pinnedAt: 4_000,
      metadataRevision: 8,
    });
    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    expect(await screen.findByRole('menuitem', { name: 'Unpin' })).toBeInTheDocument();
  });

  it('skips a stale conflict retry when an opposite pin intent arrives during hydration', async () => {
    const remote = savedConversation();
    const latestRemote = savedConversation({ metadata_revision: 8 });
    mockCloudList(remote);
    let resolveConflictGet: ((value: { success: true; conversation: typeof latestRemote }) => void) | undefined;
    apiMocks.getSavedConversation
      .mockReset()
      .mockResolvedValueOnce({ success: true, conversation: remote })
      .mockImplementationOnce(() => new Promise(resolve => { resolveConflictGet = resolve; }));
    apiMocks.setSavedConversationState
      .mockRejectedValueOnce(new APIError('changed', {
        status: 409,
        code: 'metadata_revision_conflict',
      }))
      .mockResolvedValueOnce({
        success: true,
        conversation: {
          id: remote.id,
          title: remote.title,
          revision: remote.revision,
          metadata_revision: 9,
          pinned_at: null,
          archived_at: null,
          created_at: remote.created_at,
          updated_at: remote.updated_at,
          message_count: remote.messages.length,
        },
      });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(2));
    expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      1,
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unpin' }));
    expect(apiMocks.setSavedConversationState).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveConflictGet?.({ success: true, conversation: latestRemote });
    });
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      2,
      'conv_cloud',
      8,
      { pinned: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    expect(apiMocks.setSavedConversationState.mock.calls.map(call => call[2])).toEqual([
      { pinned: true },
      { pinned: false },
    ]);
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { pinnedAt?: number; metadataRevision?: number }>;
      };
      expect(stored.conversations.conv_cloud.metadataRevision).toBe(9);
      expect(stored.conversations.conv_cloud.pinnedAt).toBeUndefined();
    });
  });

  it('vetoes an update reload while a metadata mutation is pending', async () => {
    const remote = savedConversation();
    mockCloudList(remote);
    let resolvePin: ((value: { success: true; conversation: Record<string, unknown> }) => void) | undefined;
    apiMocks.setSavedConversationState.mockImplementationOnce(() => new Promise(resolve => { resolvePin = resolve; }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenCalledWith(
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    const pendingSaveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let pendingReloadAccepted = true;
    act(() => { pendingReloadAccepted = window.dispatchEvent(pendingSaveEvent); });
    expect(pendingReloadAccepted).toBe(false);
    expect(pendingSaveEvent.defaultPrevented).toBe(true);

    await act(async () => {
      resolvePin?.({
        success: true,
        conversation: {
          id: remote.id,
          title: remote.title,
          revision: remote.revision,
          metadata_revision: 8,
          pinned_at: 4_000,
          archived_at: null,
          created_at: remote.created_at,
          updated_at: remote.updated_at,
          message_count: remote.messages.length,
        },
      });
    });
    await screen.findByText('Chat pinned and synced.');

    const settledSaveEvent = new Event('wf-chat-save-before-update', { cancelable: true });
    let settledReloadAccepted = false;
    act(() => { settledReloadAccepted = window.dispatchEvent(settledSaveEvent); });
    expect(settledReloadAccepted).toBe(true);
    expect(settledSaveEvent.defaultPrevented).toBe(false);
  });

  it('serializes pin then archive into an aggregate metadata write that preserves both intents', async () => {
    const remote = savedConversation();
    const summary = (metadataRevision: number, pinnedAt: number | null, archivedAt: number | null) => ({
      id: remote.id,
      title: remote.title,
      revision: remote.revision,
      metadata_revision: metadataRevision,
      pinned_at: pinnedAt,
      archived_at: archivedAt,
      created_at: remote.created_at,
      updated_at: remote.updated_at,
      message_count: remote.messages.length,
    });
    mockCloudList(remote);
    let resolvePin: ((value: { success: true; conversation: ReturnType<typeof summary> }) => void) | undefined;
    apiMocks.setSavedConversationState
      .mockImplementationOnce(() => new Promise(resolve => { resolvePin = resolve; }))
      .mockResolvedValueOnce({ success: true, conversation: summary(9, 4_000, 5_000) });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      1,
      'conv_cloud',
      7,
      { pinned: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(apiMocks.setSavedConversationState).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePin?.({ success: true, conversation: summary(8, 4_000, null) });
    });
    await waitFor(() => expect(apiMocks.setSavedConversationState).toHaveBeenNthCalledWith(
      2,
      'conv_cloud',
      8,
      { pinned: true, archived: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { pinnedAt?: number; archivedAt?: number; metadataRevision?: number }>;
      };
      expect(stored.conversations.conv_cloud).toMatchObject({
        pinnedAt: 4_000,
        archivedAt: 5_000,
        metadataRevision: 9,
      });
    });
    expect(apiMocks.setSavedConversationState).toHaveBeenCalledTimes(2);
  });

  it('reconciles an equal-revision optimistic metadata mismatch to authoritative server state after reboot', async () => {
    const remote = savedConversation({ pinned_at: null, archived_at: null, metadata_revision: 7 });
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud',
          title: 'Cloud chat',
          createdAt: 1_000,
          updatedAt: 4_000,
          cloudRevision: 3,
          cloudUpdatedAt: 3_000,
          cloudSyncedLocalUpdatedAt: 4_000,
          metadataRevision: 7,
          metadataUpdatedAt: 4_500,
          pinnedAt: 4_500,
          messages: [
            { id: 'cloud_user', role: 'user', rawContent: 'Cloud question', timestamp: 2_000, status: 'complete' },
            { id: 'cloud_ai', role: 'ai', rawContent: 'Cloud answer', timestamp: 3_000, status: 'complete' },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList(remote);

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledWith(
      'conv_cloud',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, { pinnedAt?: number; archivedAt?: number; metadataRevision?: number }>;
      };
      expect(stored.conversations.conv_cloud.metadataRevision).toBe(7);
      expect(stored.conversations.conv_cloud.pinnedAt).toBeUndefined();
      expect(stored.conversations.conv_cloud.archivedAt).toBeUndefined();
    });
    expect(apiMocks.setSavedConversationState).not.toHaveBeenCalled();
  });

  it('submits either thumb directly and lets the reader change a rating without touching the draft', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Answer with ids', annotations: [], responseId: 'resp_1' });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const composer = await screen.findByLabelText('Type your message');
    fireEvent.change(composer, { target: { value: 'Question with feedback' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    const article = (await screen.findByText('Answer with ids')).closest('article')!;
    fireEvent.change(composer, { target: { value: 'My next question' } });

    for (const [label, rating] of [['Not helpful', 'down'], ['Helpful', 'up']]) {
      const button = within(article).getByRole('button', { name: label });
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'));
      expect(apiMocks.submitChatFeedback).toHaveBeenLastCalledWith({
        responseId: 'resp_1', turnId: apiMocks.sendMessage.mock.calls[0][1].turnId,
        conversationId: apiMocks.sendMessage.mock.calls[0][1].conversationId, rating,
      });
      expect(telemetryMocks.reportClientEvent).toHaveBeenCalledWith('message_feedback', {
        eventId: apiMocks.sendMessage.mock.calls[0][1].turnId, outcome: rating,
      });
      fireEvent.click(button);
      expect(composer).toHaveValue('My next question');
      expect(screen.queryByLabelText('Reason (optional)')).toBeNull();
      expect(screen.queryByText(/Which step failed|Tell us what happened/)).toBeNull();
    }
    expect(apiMocks.submitChatFeedback).toHaveBeenCalledTimes(2);
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    expect(apiMocks.forkConversation).not.toHaveBeenCalled();
  });

  it('copies a stable link to an individual message in the current chat', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    const answer = await screen.findByText('Cloud answer');
    const answerArticle = answer.closest('article');
    expect(answerArticle).not.toBeNull();
    fireEvent.click(within(answerArticle as HTMLElement).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link to this message' }));

    await waitFor(() => expect(clipboardWriteMock).toHaveBeenCalledWith(
      'https://windowsforum.com/pages/ai/?conversation=conv_cloud&message=cloud_ai',
    ));
    expect(screen.getByText('Link to message copied.')).toBeInTheDocument();
  });

  it('creates and one-time discloses a canonical public link only for a synced member chat', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByLabelText('History status: Synced');

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Share links' }));
    expect(await screen.findByText('No share links yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));

    await waitFor(() => expect(clipboardWriteMock).toHaveBeenCalledWith(
      'https://windowsforum.com/pages/ai/#share=share_token_12345678901234567890'
    ));
    expect(await screen.findByText(/This URL is disclosed only now/)).toBeInTheDocument();
    expect(apiMocks.createConversationShare).toHaveBeenCalledWith(
      'conv_cloud',
      3,
      expect.objectContaining({ expiresIn: 604_800, signal: expect.any(AbortSignal) }),
    );
  });

  it('preserves an unsent draft when clearing is cancelled or the server rejects it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiMocks.clearConversation.mockRejectedValueOnce(new APIError('down', {
      status: 503,
      retryable: true,
    }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_clear" />);

    const composer = await screen.findByLabelText('Type your message');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Existing reply', annotations: [] });
    fireEvent.change(composer, { target: { value: 'Existing question' } });
    fireEvent.click(screen.getByLabelText('Send message'));
    await screen.findByText('Existing reply');
    fireEvent.change(composer, { target: { value: 'Do not discard this draft' } });
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const cancelledDialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(cancelledDialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Clear messages?' })).not.toBeInTheDocument());
    expect(composer).toHaveValue('Do not discard this draft');
    expect(apiMocks.clearConversation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear messages' }));
    const failedDialog = await screen.findByRole('dialog', { name: 'Clear messages?' });
    fireEvent.click(within(failedDialog).getByRole('button', { name: 'Clear messages' }));

    expect(await screen.findByText(/could not clear this conversation/)).toBeInTheDocument();
    expect(composer).toHaveValue('Do not discard this draft');
  });

  it('clears the local member store only after delete-all succeeds and leaves provider cleanup separate', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_old: {
          id: 'conv_old',
          title: 'Old local chat',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [
            { id: 'old_user', role: 'user', rawContent: 'Delete this local history', timestamp: 1_500 },
            { id: 'old_ai', role: 'ai', rawContent: 'Old private answer', timestamp: 2_000 },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_old');
    window.localStorage.setItem('chat_scroll_positions:v1:42', JSON.stringify({ conv_old: 375 }));
    // #8: an earlier unreadable envelope quarantined by loadStore() (raw text).
    window.localStorage.setItem('chat_store_corrupt:v1:42', '{"version":4,"conversations":{"conv_q":{"messages":[{"rawContent":"Quarantined private question"');
    apiMocks.deleteAllSavedChatData.mockResolvedValue({
      success: true,
      deleted_scope: 'saved_chat_product_data',
      attachment_files_deleted: 1,
      attachment_files_deferred: 0,
      deletion_guards_retained: 1,
      deletion_guard_expires_at: 1_818_659_200_000,
      deletion_guard_max_retention_days: 365,
    });

    const view = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    expect(await screen.findByText('Old private answer')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Account data' }));
    const accountDialog = await screen.findByRole('dialog', { name: /Your AI chat data/ });
    expect(within(accountDialog).getByText(/separate 30-day cleanup process/)).toBeInTheDocument();
    // A tab with an older version writes its own copy of the history.
    window.localStorage.setItem('chat_store:v4:42', JSON.stringify({
      version: 4,
      conversations: {
        conv_older_tab: {
          id: 'conv_older_tab', title: 'Older tab', createdAt: 1, updatedAt: 2,
          messages: [{ id: 'm1', role: 'user', rawContent: 'Written by an older tab', timestamp: 2, status: 'complete' }],
        },
      },
      tombstones: {},
    }));
    window.localStorage.setItem('current_conversation_id:v4:42', 'conv_old');
    fireEvent.click(within(accountDialog).getByRole('button', { name: 'Delete all data' }));

    const confirmation = screen.getByRole('dialog', { name: 'Permanently delete saved chat data?' });
    fireEvent.change(within(confirmation).getByLabelText('Confirmation phrase'), {
      target: { value: 'DELETE SAVED CHAT DATA' },
    });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete saved data' }));

    await waitFor(() => expect(apiMocks.deleteAllSavedChatData).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/deleted from the server and this browser/)).toBeInTheDocument();
    await waitFor(() => {
      const store = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
        conversations: Record<string, unknown>;
        tombstones: Record<string, number>;
        pendingServerDeletions: Record<string, number>;
      };
      expect(store.conversations.conv_old).toBeUndefined();
      expect(store.conversations).toEqual({});
      expect(store.tombstones.conv_old).toEqual(expect.any(Number));
      expect(store.tombstones.conv_older_tab).toEqual(expect.any(Number));
      expect(store.pendingServerDeletions).toEqual({});
      expect(window.localStorage.getItem('current_conversation_id:v5:42')).toBeNull();
      expect(window.localStorage.getItem('chat_cloud_bootstrap:v1:42')).toBeNull();
      expect(window.localStorage.getItem('chat_scroll_positions:v1:42')).toBeNull();
      expect(window.localStorage.getItem('chat_store_corrupt:v1:42')).toBeNull();
      expect(window.localStorage.getItem('chat_store:v4:42')).toBeNull();
      expect(window.localStorage.getItem('current_conversation_id:v4:42')).toBeNull();
    });
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(screen.queryByText('Old private answer')).not.toBeInTheDocument();
    view.unmount();
    expect(window.localStorage.getItem('chat_scroll_positions:v1:42')).toBeNull();
  });

  it('aborts cloud persistence before starting delete-all and resumes after the reset', async () => {
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_old: {
          id: 'conv_old', title: 'Pending cloud write', createdAt: 1_000, updatedAt: 2_000,
          messages: [{ id: 'old_user', role: 'user', rawContent: 'Pending private question', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_old');
    let syncSignal: AbortSignal | undefined;
    apiMocks.upsertSavedConversation.mockImplementation((_conversation, _revision, options: { signal: AbortSignal }) => (
      new Promise((_resolve, reject) => {
        syncSignal = options.signal;
        options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      })
    ));
    apiMocks.deleteAllSavedChatData.mockImplementation(() => {
      expect(syncSignal?.aborted).toBe(true);
      return Promise.resolve({
        success: true,
        deleted_scope: 'saved_chat_product_data',
        attachment_files_deleted: 0,
        attachment_files_deferred: 0,
        deletion_guards_retained: 1,
        deletion_guard_expires_at: 1_818_659_200_000,
        deletion_guard_max_retention_days: 365,
      });
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Account data' }));
    const accountDialog = await screen.findByRole('dialog', { name: /Your AI chat data/ });
    fireEvent.click(within(accountDialog).getByRole('button', { name: 'Delete all data' }));
    const confirmation = screen.getByRole('dialog', { name: 'Permanently delete saved chat data?' });
    fireEvent.change(within(confirmation).getByLabelText('Confirmation phrase'), {
      target: { value: 'DELETE SAVED CHAT DATA' },
    });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete saved data' }));

    await waitFor(() => expect(apiMocks.deleteAllSavedChatData).toHaveBeenCalledTimes(1));
    expect(syncSignal?.aborted).toBe(true);
    expect(await screen.findByText(/deleted from the server and this browser/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Pending private question')).not.toBeInTheDocument());
  });

  it('keeps cloud sync paused after server deletion succeeds but browser cleanup fails', async () => {
    mockCloudList();
    apiMocks.deleteAllSavedChatData.mockResolvedValue({
      success: true,
      deleted_scope: 'saved_chat_product_data',
      attachment_files_deleted: 0,
      attachment_files_deferred: 0,
      deletion_guards_retained: 1,
      deletion_guard_expires_at: 1_818_659_200_000,
      deletion_guard_max_retention_days: 365,
    });

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await screen.findByLabelText('History status: Synced');
    const historyReadsBeforeDelete = apiMocks.listSavedConversations.mock.calls.length;
    const historyWritesBeforeDelete = apiMocks.upsertSavedConversation.mock.calls.length;

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Account data' }));
    const accountDialog = await screen.findByRole('dialog', { name: /Your AI chat data/ });
    const originalRemoveItem = window.localStorage.removeItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'removeItem').mockImplementation(key => {
      if (key === 'chat_scroll_positions:v1:42') {
        throw new DOMException('Browser storage is locked.', 'InvalidStateError');
      }
      originalRemoveItem(key);
    });

    fireEvent.click(within(accountDialog).getByRole('button', { name: 'Delete all data' }));
    const confirmation = screen.getByRole('dialog', { name: 'Permanently delete saved chat data?' });
    fireEvent.change(within(confirmation).getByLabelText('Confirmation phrase'), {
      target: { value: 'DELETE SAVED CHAT DATA' },
    });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete saved data' }));

    expect(await within(confirmation).findByText(/Saved server data was deleted, but this browser could not clear/))
      .toBeInTheDocument();
    await act(async () => {
      await new Promise(resolve => window.setTimeout(resolve, 100));
    });
    expect(apiMocks.listSavedConversations).toHaveBeenCalledTimes(historyReadsBeforeDelete);
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(historyWritesBeforeDelete);
  });

  it('renders a public share as a read-only snapshot without local history or a composer', async () => {
    window.history.replaceState(null, '', '/pages/ai/#share=share_token_12345678901234567890');
    apiMocks.getConversationShare.mockResolvedValue({
      success: true,
      share: {
        id: 'share_1', title: 'Shared repair', created_at: 1_000, expires_at: Date.now() + 86_400_000,
        messages: [{ role: 'assistant', content: 'Shared answer', createdAt: 1_000 }],
      },
    });

    const view = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_public" />);

    expect(await screen.findByText('Shared answer')).toBeInTheDocument();
    expect(screen.getByText(/Read-only snapshot/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Type your message')).not.toBeInTheDocument();
    expect(apiMocks.listSavedConversations).not.toHaveBeenCalled();
    expect(apiMocks.getConversationShare).toHaveBeenCalledWith(
      'share_token_12345678901234567890',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    await waitFor(() => {
      const url = new URL(window.location.href);
      expect(url.hash).toBe('');
      expect(url.searchParams.get('share')).toBeNull();
      expect(window.history.state).toMatchObject({
        wfShareToken: 'share_token_12345678901234567890',
      });
    });
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex,nofollow,noarchive',
    );

    view.unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('keeps legacy query share links compatible and scrubs their bearer token', async () => {
    window.history.replaceState(null, '', '/pages/ai/?share=share_token_12345678901234567890');
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'index,follow';
    document.head.appendChild(robots);
    let locationAtShareFetch = '';
    let historyStateAtShareFetch: unknown;
    apiMocks.getConversationShare.mockImplementation(() => {
      locationAtShareFetch = window.location.href;
      historyStateAtShareFetch = window.history.state;
      return new Promise(() => {});
    });

    const view = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_public" />);
    expect(robots).toHaveAttribute('content', 'noindex,nofollow,noarchive');
    await waitFor(() => expect(apiMocks.getConversationShare).toHaveBeenCalledTimes(1));
    expect(new URL(locationAtShareFetch).searchParams.get('share')).toBeNull();
    expect(historyStateAtShareFetch).toMatchObject({
      wfShareToken: 'share_token_12345678901234567890',
    });
    await waitFor(() => {
      const url = new URL(window.location.href);
      expect(url.searchParams.get('share')).toBeNull();
      expect(url.hash).toBe('');
      expect(window.history.state).toMatchObject({
        wfShareToken: 'share_token_12345678901234567890',
      });
    });

    view.unmount();
    expect(robots).toHaveAttribute('content', 'index,follow');
    robots.remove();
  });

  it('replaces a retained share when an explicit hash navigates from token A to token B', async () => {
    const tokenA = 'share_token_A_12345678901234567890';
    const tokenB = 'share_token_B_12345678901234567890';
    window.history.replaceState(null, '', `/pages/ai/#share=${tokenA}`);
    apiMocks.getConversationShare.mockImplementation(async (token: string) => ({
      success: true,
      share: {
        id: token === tokenA ? 'share_a' : 'share_b',
        title: token === tokenA ? 'Shared A' : 'Shared B',
        created_at: 1_000,
        expires_at: Date.now() + 86_400_000,
        messages: [{
          role: 'assistant',
          content: token === tokenA ? 'Answer from share A' : 'Answer from share B',
          createdAt: 1_000,
        }],
      },
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_public" />);
    expect(await screen.findByText('Answer from share A')).toBeInTheDocument();
    expect(window.history.state).toMatchObject({ wfShareToken: tokenA });

    act(() => {
      window.history.pushState(window.history.state, '', `/pages/ai/#share=${tokenB}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByText('Answer from share B')).toBeInTheDocument();
    expect(screen.queryByText('Answer from share A')).not.toBeInTheDocument();
    expect(apiMocks.getConversationShare).toHaveBeenLastCalledWith(
      tokenB,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(new URL(window.location.href).hash).toBe('');
    expect(window.history.state).toMatchObject({ wfShareToken: tokenB });
  });

  it('deletes a member’s unsent New Chat without deleting the saved chat it returns to', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    fireEvent.click(screen.getAllByRole('button', { name: 'New chat' })[0]);
    const blank = new URL(location.href).searchParams.get('conversation');
    expect(blank).toMatch(/^conv_/);
    expect(blank).not.toBe('conv_cloud');
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Discard this draft' } });
    fireEvent.click(await screen.findByLabelText('Actions for New Chat'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Cloud answer');
    expect(screen.getByLabelText('Type your message')).toHaveValue('');
    expect(localStorage.getItem('current_conversation_id:v5:42')).toBe('conv_cloud');
    expect(Object.keys(JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations)).toEqual(['conv_cloud']);
    expect(apiMocks.deleteConversation.mock.calls).toEqual([[blank]]);
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalled();
  });

  it('deletes the synced cloud record after local confirmation', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(apiMocks.deleteSavedConversation).toHaveBeenCalledWith(
      'conv_cloud',
      3,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('chat_store:v5:42')!).conversations).toEqual({});
  });

  it('restores sidebar search focus after Delete is cancelled or confirmed', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    const search = await screen.findByRole('searchbox', { name: 'Search chat history' });

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const cancelledDialog = await screen.findByRole('dialog', { name: 'Delete chat?' });
    fireEvent.click(within(cancelledDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete chat?' })).not.toBeInTheDocument());
    await waitFor(() => expect(search).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmedDialog = await screen.findByRole('dialog', { name: 'Delete chat?' });
    fireEvent.click(within(confirmedDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete chat?' })).not.toBeInTheDocument());
    await waitFor(() => expect(search).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByText('Cloud answer')).not.toBeInTheDocument();
  });

  it('restores the persistent Select control after cancelling bulk Delete', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Cloud chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected chats' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete selected chats?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete selected chats?' })).not.toBeInTheDocument());
    const select = screen.getByRole('button', { name: 'Select' });
    await waitFor(() => expect(select).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByText('Cloud answer')).toBeInTheDocument();
  });

  it('restores the persistent Select control after closing bulk Export', async () => {
    mockCloudList();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Cloud chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export selected chats' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export selected chats' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export selected chats' })).not.toBeInTheDocument());
    const select = screen.getByRole('button', { name: 'Select' });
    await waitFor(() => expect(select).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByText('Cloud answer')).toBeInTheDocument();
  });

  it('does not resurrect or upload a locally deleted chat when its stale bootstrap detail resolves', async () => {
    const remote = savedConversation({ revision: 4, updated_at: 3_500 });
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud',
          title: 'Cloud chat',
          createdAt: 1_000,
          updatedAt: 3_000,
          cloudRevision: 3,
          cloudUpdatedAt: 3_000,
          cloudSyncedLocalUpdatedAt: 3_000,
          metadataRevision: 7,
          metadataUpdatedAt: 3_000,
          messages: [
            { id: 'cloud_user', role: 'user', rawContent: 'Cloud question', timestamp: 2_000, status: 'complete' },
            { id: 'cloud_ai', role: 'ai', rawContent: 'Cloud answer', timestamp: 3_000, status: 'complete' },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList(remote);
    let resolveBootstrapDetail: ((value: { success: true; conversation: typeof remote }) => void) | undefined;
    apiMocks.getSavedConversation
      .mockReset()
      .mockImplementationOnce(() => new Promise(resolve => { resolveBootstrapDetail = resolve; }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Cloud answer');
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(1));

    fireEvent.click((await screen.findAllByLabelText('Actions for Cloud chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Delete chat?' });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Cloud answer')).not.toBeInTheDocument());

    await act(async () => {
      resolveBootstrapDetail?.({ success: true, conversation: remote });
    });
    await screen.findByLabelText('History status: Synced');

    expect(screen.queryByText('Cloud answer')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Actions for Cloud chat')).not.toBeInTheDocument();
    expect(apiMocks.upsertSavedConversation).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_cloud' }),
      expect.anything(),
      expect.anything(),
    );
    const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
      conversations: Record<string, unknown>;
      tombstones: Record<string, number>;
    };
    expect(stored.conversations.conv_cloud).toBeUndefined();
    expect(stored.tombstones.conv_cloud).toEqual(expect.any(Number));
  });

  it('does not apply a stale revision-conflict winner after the local chat is deleted', async () => {
    const initialRemote = savedConversation({ updated_at: 3_000 });
    const conflictRemote = savedConversation({
      revision: 4,
      updated_at: 5_000,
      messages: [{
        id: 'remote_user',
        role: 'user',
        rawContent: 'Stale conflict winner',
        timestamp: 5_000,
        status: 'complete',
      }],
    });
    window.localStorage.setItem('chat_store:v5:42', JSON.stringify({
      version: 5,
      conversations: {
        conv_cloud: {
          id: 'conv_cloud',
          title: 'Dirty local chat',
          createdAt: 1_000,
          updatedAt: 4_000,
          cloudRevision: 3,
          cloudUpdatedAt: 3_000,
          cloudSyncedLocalUpdatedAt: 3_000,
          metadataRevision: 7,
          metadataUpdatedAt: 3_000,
          messages: [{
            id: 'local_user',
            role: 'user',
            rawContent: 'Dirty local message',
            timestamp: 4_000,
            status: 'complete',
          }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:42', 'conv_cloud');
    mockCloudList(initialRemote);
    let resolveConflictDetail: ((value: { success: true; conversation: typeof conflictRemote }) => void) | undefined;
    apiMocks.getSavedConversation
      .mockReset()
      .mockResolvedValueOnce({ success: true, conversation: initialRemote })
      .mockImplementationOnce(() => new Promise(resolve => { resolveConflictDetail = resolve; }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', {
      status: 409,
      code: 'revision_conflict',
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByText('Dirty local message');
    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiMocks.getSavedConversation).toHaveBeenCalledTimes(2));

    fireEvent.click((await screen.findAllByLabelText('Actions for Dirty local chat'))[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Delete chat?' });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Dirty local message')).not.toBeInTheDocument());

    await act(async () => {
      resolveConflictDetail?.({ success: true, conversation: conflictRemote });
    });
    await screen.findByLabelText('History status: Synced');

    expect(screen.queryByText('Stale conflict winner')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Actions for Dirty local chat')).not.toBeInTheDocument();
    expect(apiMocks.upsertSavedConversation).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:42') ?? '{}') as {
      conversations: Record<string, unknown>;
      tombstones: Record<string, number>;
    };
    expect(stored.conversations.conv_cloud).toBeUndefined();
    expect(stored.tombstones.conv_cloud).toEqual(expect.any(Number));
  });
});

describe('message scrolling', () => {
  /**
   * The transcript is the app's one scroll container, and the window is never
   * scrolled. On the XenForo page node the document is ~770px taller than the
   * chat — an AdSense reservation and the page title above it, share buttons,
   * a breadcrumb and the forum footer below — so scrolling the window to
   * `document.documentElement.scrollHeight` landed in the footer rather than
   * at the end of the conversation, once per streamed frame.
   */
  const ANCHOR_TOP = 640;

  /** Everything reports a viewport top of 0 except the current turn's anchor. */
  const stubBoundingRects = () => {
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      value(this: Element) {
        const top = this.hasAttribute?.('data-wf-turn-anchor') ? ANCHOR_TOP : 0;
        return { top, y: top, bottom: top, left: 0, right: 0, x: 0, width: 0, height: 0, toJSON: () => ({}) };
      },
    });
  };

  const setPaneGeometry = (
    element: HTMLElement,
    { scrollHeight = 1_200, clientHeight = 200, scrollTop = 0 } = {},
  ) => {
    Object.defineProperties(element, {
      scrollHeight: { configurable: true, value: scrollHeight },
      clientHeight: { configurable: true, value: clientHeight },
      scrollTop: { configurable: true, writable: true, value: scrollTop },
    });
  };

  const findPane = async () => {
    const pane = await screen.findByLabelText('Chat messages');
    setPaneGeometry(pane);
    return pane;
  };

  /** A person's scroll arrives with the input that caused it; one of ours does not. */
  const readerScroll = (pane: HTMLElement) => {
    fireEvent.wheel(pane, { deltaY: -100 });
    fireEvent.scroll(pane);
  };

  beforeEach(stubBoundingRects);

  it('targets matching messages beyond the initial tail and navigates within the same chat', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({
      id: 'target_' + i, role: i % 2 ? 'user' : 'ai', timestamp: 3000 + i,
      rawContent: i === 1 || i === 25 ? 'Dock   lost display ' + i : 'Other text ' + i,
    }));
    localStorage.setItem('chat_store:v5:guest_finder', JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {},
      conversations: {
        conv_open: { id: 'conv_open', title: 'Original', createdAt: 1, updatedAt: 5000, messages: rows.slice(5, 7) },
        conv_long: { id: 'conv_long', title: 'Laptop', createdAt: 1, updatedAt: 4000, messages: rows },
      },
    }));
    localStorage.setItem('current_conversation_id:v5:guest_finder', 'conv_open');
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_finder" />);
    const search = await screen.findByLabelText('Search chat history');
    fireEvent.change(search, { target: { value: 'dock lost' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    const check = (index: number) => waitFor(() => {
      const target = document.getElementById('wf-message-target_' + index);
      expect(target).toHaveFocus();
      expect(target).toHaveClass('wf-message-permalink-target');
    });
    await check(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next matching message' }));
    await check(25);
    fireEvent.click(screen.getByRole('button', { name: 'Previous matching message' }));
    await check(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next matching message' }));
    fireEvent.keyDown(search, { key: 'Enter' });
    await check(1);
    fireEvent.change(search, { target: { value: 'Laptop' } });
    expect(screen.queryByLabelText('Next matching message')).toBeNull();
    expect(decodeURIComponent(window.location.href)).not.toContain('dock lost');
    expect(JSON.stringify(telemetryMocks.reportClientEvent.mock.calls)).not.toContain('dock lost');
  });

  it('does not offer a jump during a pending reply with nothing below the fold', async () => {
    apiMocks.sendMessage.mockReturnValueOnce(new Promise(() => {}));
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_pending" />);
    const pane = await screen.findByLabelText('Chat messages');
    Object.defineProperties(pane, {
      scrollHeight: { value: 574, configurable: true },
      clientHeight: { value: 574, configurable: true },
    });
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByLabelText('Stop generation');
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('stops following a streaming answer as soon as the reader moves up', async () => {
    apiMocks.sendMessage.mockReturnValueOnce(new Promise(() => {}));
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_follow" />);
    const pane = await findPane();
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByLabelText('Stop generation');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 750)); });
    pane.scrollTop = 1_000;
    fireEvent.scroll(pane);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull());
    // Still within the distance that otherwise counts as being at the end.
    pane.scrollTop = 990;
    fireEvent.scroll(pane);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
    pane.scrollTop = 1_000;
    fireEvent.scroll(pane);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull());
  });

  it('restores an independent transcript position when returning to a chat', async () => {
    window.localStorage.setItem('chat_store:v5:guest_scroll', JSON.stringify({
      version: 5,
      conversations: {
        conv_first: {
          id: 'conv_first',
          title: 'First chat',
          createdAt: 1_000,
          updatedAt: 3_000,
          messages: [{ id: 'first_ai', role: 'ai', rawContent: 'First answer', timestamp: 3_000 }],
        },
        conv_second: {
          id: 'conv_second',
          title: 'Second chat',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [{ id: 'second_ai', role: 'ai', rawContent: 'Second answer', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_scroll', 'conv_first');

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_scroll" />);
    expect(await screen.findByText('First answer')).toBeInTheDocument();
    const pane = await findPane();
    // The message starts at the top of the transcript, so it moves with the pane.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return new DOMRect(0, this.id === 'wf-message-first_ai' ? -pane.scrollTop : 0, 800, 1_600);
    });
    pane.scrollTop = 420;
    readerScroll(pane);
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem('chat_scroll_positions:v1:guest_scroll') ?? '{}'))
      .toEqual({ conv_first: ['first_ai', -420] }));

    fireEvent.click((await screen.findAllByRole('button', { name: /^Second chat/ }))[0]);
    expect(await screen.findByText('Second answer')).toBeInTheDocument();
    await waitFor(() => expect(pane.scrollTop).toBe(1_200));

    fireEvent.click((await screen.findAllByRole('button', { name: /^First chat/ }))[0]);
    expect(await screen.findByText('First answer')).toBeInTheDocument();
    await waitFor(() => expect(pane.scrollTop).toBe(420));
    rect.mockRestore();
  });

  const scrolledStore = (userId: string, position?: unknown) => {
    window.localStorage.setItem(`chat_store:v5:${userId}`, JSON.stringify({
      version: 5,
      conversations: {
        conv_place: {
          id: 'conv_place', title: 'Read chat', createdAt: 1_000, updatedAt: 3_000,
          messages: [
            { id: 'place_user', role: 'user', rawContent: 'Read question', timestamp: 2_000 },
            { id: 'place_ai', role: 'ai', rawContent: 'Read answer', timestamp: 3_000 },
          ],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem(`current_conversation_id:v5:${userId}`, 'conv_place');
    if (position !== undefined) {
      window.localStorage.setItem(`chat_scroll_positions:v1:${userId}`, JSON.stringify({ conv_place: position }));
    }
  };

  it('forgets the position of a chat that is left at its end', async () => {
    scrolledStore('guest_end', ['place_user', 0]);
    renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_end" />);
    expect(await screen.findByText('Read answer')).toBeInTheDocument();
    const pane = await findPane();
    pane.scrollTop = 1_000;
    readerScroll(pane);
    await waitFor(() => expect(window.localStorage.getItem('chat_scroll_positions:v1:guest_end')).toBeNull());
  });

  it.each([
    ['a pixel offset from an earlier release', 420],
    ['a message that no longer exists', ['gone', 5]],
  ])('opens at the latest message instead of %s', async (_name, position) => {
    const scrollTops: number[] = [];
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1_600);
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true, get: () => 0,
      set(this: Element, value: number) { if (this.classList.contains('chat-messages-container')) scrollTops.push(value); },
    });
    try {
      scrolledStore('guest_px', position);
      renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_px" />);
      expect(await screen.findByText('Read answer')).toBeInTheDocument();
      expect(new Set(scrollTops)).toEqual(new Set([1_600]));
    } finally {
      Object.defineProperty(Element.prototype, 'scrollTop', original);
      height.mockRestore();
    }
  });

  it.each([['null'], ['"x"'], ['{"conv_place":[420,"place_ai",0]}'], ['{"conv_place":["place_ai"]}'], ['{"bad id":["a",1]}']])(
    'ignores an unusable stored position: %s', async stored => {
      scrolledStore('guest_bad');
      window.localStorage.setItem('chat_scroll_positions:v1:guest_bad', stored);
      renderThemed(<ChatWindow userAvatar="" userName="Guest" userId="guest_bad" />);
      expect(await screen.findByText('Read answer')).toBeInTheDocument();
      const pane = await findPane();
      pane.scrollTop = 1_000;
      readerScroll(pane);
      await waitFor(() => expect(window.localStorage.getItem('chat_scroll_positions:v1:guest_bad')).toBeNull());
    });

  it('does not resurrect scroll ids removed by another tab when this stale tab unmounts', async () => {
    const scrollKey = 'chat_scroll_positions:v1:guest_scroll_event';
    window.localStorage.setItem('chat_store:v5:guest_scroll_event', JSON.stringify({
      version: 5,
      conversations: {
        conv_old: {
          id: 'conv_old',
          title: 'Old scrolled chat',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [{ id: 'old_ai', role: 'ai', rawContent: 'Old scroll answer', timestamp: 2_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_scroll_event', 'conv_old');
    window.localStorage.setItem(scrollKey, JSON.stringify({ conv_old: 510 }));
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');

    const view = renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_scroll_event" />,
    );
    expect(await screen.findByText('Old scroll answer')).toBeInTheDocument();
    setItemSpy.mockClear();

    window.localStorage.removeItem(scrollKey);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: scrollKey, newValue: null }));
    });
    view.unmount();

    expect(window.localStorage.getItem(scrollKey)).toBeNull();
    expect(setItemSpy).not.toHaveBeenCalledWith(scrollKey, expect.any(String));
  });

  it('never scrolls the window, whatever happens in a turn', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Contained answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Contained question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Contained answer')).toBeInTheDocument();
    fireEvent.scroll(pane);

    // The whole point of the change: the forum page around the embed stays
    // exactly where the reader left it.
    expect(windowScrollToMock).not.toHaveBeenCalled();
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it('anchors a new turn to the question rather than to the end of the transcript', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Anchored answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await findPane();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Anchored question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    // Chasing the end of the text instead slides every line upward under the
    // reader while the answer is being written.
    await waitFor(() => expect(elementScrollToMock)
      .toHaveBeenCalledWith({ top: ANCHOR_TOP, behavior: 'smooth' }));
  });

  it('reserves enough room below the newest question for it to reach the top', async () => {
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Short answer', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();
    // A short exchange: only 60px of content sits below the anchor, so 140px
    // of the 200px pane has to be reserved or the anchor scroll clamps back.
    setPaneGeometry(pane, { scrollHeight: ANCHOR_TOP + 60, clientHeight: 200 });

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Short question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    const spacer = document.querySelector<HTMLElement>('[data-wf-tail-spacer]');
    await waitFor(() => expect(spacer?.style.height).toBe('140px'));
  });

  it('smoothly jumps to the latest message when the user requests it', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();
    readerScroll(pane);

    fireEvent.click(await screen.findByRole('button', { name: 'Jump to latest' }));

    expect(elementScrollToMock).toHaveBeenCalledWith({ top: 1_200, behavior: 'smooth' });
    expect(windowScrollToMock).not.toHaveBeenCalled();
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it('keeps the next keyboard target when a smooth jump finishes', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();
    const input = screen.getByLabelText('Type your message');
    readerScroll(pane);
    const jump = await screen.findByRole('button', { name: 'Jump to latest' });
    vi.useFakeTimers();
    try {
      jump.focus();
      fireEvent.click(jump);
      expect(pane).toHaveFocus();
      input.focus();
      act(() => { vi.advanceTimersByTime(1_000); });
      expect(input).toHaveFocus();
    } finally { vi.useRealTimers(); }
  });

  it('does not let a smooth jump cancel its own auto-follow', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();
    readerScroll(pane);

    fireEvent.click(await screen.findByRole('button', { name: 'Jump to latest' }));
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();

    // A smooth scroll emits intermediate events from far above the bottom.
    // Reacting to them turned auto-follow back off mid-animation, which made
    // the button reappear and flicker on every use.
    fireEvent.scroll(pane);
    fireEvent.scroll(pane);

    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();
  });

  it('jumps immediately when reduced motion is requested', async () => {
    prefersReducedMotion = true;
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    const pane = await findPane();
    readerScroll(pane);

    fireEvent.click(await screen.findByRole('button', { name: 'Jump to latest' }));

    expect(pane.scrollTop).toBe(1_200);
    expect(elementScrollToMock).not.toHaveBeenCalled();
    expect(windowScrollToMock).not.toHaveBeenCalled();
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });
});

describe('the relocated forum ad', () => {
  /**
   * /pages/ai is a full-viewport shell that does not scroll, so the forum's
   * 280px breadcrumb unit (390px on a phone) is no longer emitted above the
   * chat — `_ads.html` skips it for `page-313` — and is rendered as the last
   * row of the shell instead. Both gates here mirror the host rather than
   * restating its policy, so this is what pins that.
   */
  const withAdSenseLoader = () => {
    const script = document.createElement('script');
    script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=x';
    document.head.appendChild(script);
    return () => script.remove();
  };

  afterEach(() => {
    document.querySelectorAll('script[src*="adsbygoogle.js"]').forEach(s => s.remove());
    document.getElementById('wf-ad-breadcrumb')?.remove();
    delete window.adsbygoogle;
    delete window.__wfAdGate;
    if (vi.isFakeTimers()) {
      // Removing an iframe queues a shared jsdom render. Losing its timer
      // leaves later streaming tests waiting forever for an animation frame.
      cleanup();
      vi.runOnlyPendingTimers();
    }
    vi.useRealTimers();
  });

  it('renders for a guest on the embed and enqueues the slot exactly once', async () => {
    const cleanup = withAdSenseLoader();
    const pushed: Record<string, unknown>[] = [];
    window.adsbygoogle = { push: (config: Record<string, unknown>) => { pushed.push(config); } } as never;

    // StrictMode double-mounts in development, and AdSense throws on a second
    // push into the same <ins>.
    renderThemed(
      <StrictMode>
        <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_abc" />
      </StrictMode>,
    );

    const slot = await screen.findByLabelText('Advertisement');
    expect(slot).toBeInTheDocument();
    expect(slot.querySelector('ins.adsbygoogle')?.getAttribute('data-ad-slot')).toBe('6778196821');
    // `auto` would let the unit resize itself, which is the one thing this
    // position must never do.
    expect(slot.querySelector('ins.adsbygoogle')?.getAttribute('data-ad-format')).toBe('horizontal');
    expect(pushed).toHaveLength(1);
    cleanup();
  });

  it('renders when the host inserts its approved loader after the chat mounts', async () => {
    const pushed: Record<string, unknown>[] = [];
    window.adsbygoogle = { push: (config: Record<string, unknown>) => { pushed.push(config); } } as never;
    renderThemed(<StrictMode><AdSlot isGuest /></StrictMode>);
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    const removeLoader = withAdSenseLoader();
    expect(await screen.findByLabelText('Advertisement')).toBeInTheDocument();
    await waitFor(() => expect(pushed).toHaveLength(1));
    removeLoader();
  });

  it('holds the space of the ad only while the forum decides', async () => {
    window.adsbygoogle = { push: vi.fn() } as never;
    for (const gate of [undefined, { load: 'withheld' }]) {
      window.__wfAdGate = gate;
      const view = renderThemed(<AdSlot isGuest />);
      expect(view.container.querySelector('.wf-chat-ad')).toBeNull();
      view.unmount();
    }

    window.__wfAdGate = { load: 'none' };
    const { container } = renderThemed(<AdSlot isGuest />);
    expect(container.querySelector('.wf-chat-ad')).toBeEmptyDOMElement();
    const removeLoader = withAdSenseLoader();
    await screen.findByLabelText('Advertisement');
    expect(container.querySelectorAll('.wf-chat-ad')).toHaveLength(1);
    removeLoader();
  });

  it('reacquires the host hold under StrictMode while enqueueing only once', () => {
    const removeLoader = withAdSenseLoader();
    const push = vi.fn();
    window.adsbygoogle = { push } as never;
    const breadcrumb = document.createElement('div');
    breadcrumb.id = 'wf-ad-breadcrumb';
    document.body.appendChild(breadcrumb);
    const view = renderThemed(<StrictMode><AdSlot isGuest /></StrictMode>);
    expect(push).toHaveBeenCalledTimes(1);
    expect(breadcrumb.dataset.wfChatHeld).toBe('1');
    expect(breadcrumb.style.height).toBe('0px');
    view.unmount();
    expect(breadcrumb.dataset.wfChatHeld).toBeUndefined();
    removeLoader();
  });

  it.each([
    { load: 'error', lateDeny: 0 },
    { load: 'withheld', lateDeny: 0 },
    { load: 'loaded', lateDeny: 1 },
  ])('does not enqueue when the host gate is failed or denied: %j', async gate => {
    const push = vi.fn();
    window.adsbygoogle = { push } as never;
    window.__wfAdGate = gate;
    const removeLoader = withAdSenseLoader();
    renderThemed(<AdSlot isGuest />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    removeLoader();
  });

  it('does not create an ad when the host has not approved its loader', async () => {
    const push = vi.fn();
    window.adsbygoogle = { push } as never;
    renderThemed(<AdSlot isGuest />);
    const unrelated = document.createElement('script');
    unrelated.src = 'https://example.invalid/unrelated.js';
    document.head.appendChild(unrelated);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    unrelated.remove();
  });

  it('does not create an ad for members when the host inserts a loader', async () => {
    const push = vi.fn();
    window.adsbygoogle = { push } as never;
    renderThemed(<AdSlot isGuest={false} />);
    const removeLoader = withAdSenseLoader();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    removeLoader();
  });

  it('does not enqueue an ad if the component unmounts before host approval', async () => {
    const push = vi.fn();
    window.adsbygoogle = { push } as never;
    const view = renderThemed(<AdSlot isGuest />);
    view.unmount();
    const removeLoader = withAdSenseLoader();
    await act(async () => { await Promise.resolve(); });
    expect(push).not.toHaveBeenCalled();
    removeLoader();
  });

  it('keeps an unresolved unit long enough for a fill after 20 seconds', async () => {
    vi.useFakeTimers();
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    const slot = screen.getByLabelText('Advertisement');
    const unit = slot.querySelector('ins.adsbygoogle')!;
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(slot).toBeInTheDocument();
    await act(async () => { unit.setAttribute('data-ad-status', 'filled'); });
    act(() => { vi.advanceTimersByTime(11_000); });
    expect(slot).toBeInTheDocument();
    removeLoader();
  });

  it('keeps Google rendered fallback content when the status is unfill-optimized', async () => {
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    const slot = screen.getByLabelText('Advertisement');
    await act(async () => { slot.querySelector('ins')!.setAttribute('data-ad-status', 'unfill-optimized'); });
    expect(slot).toBeInTheDocument();
    removeLoader();
  });

  it('keeps a filled creative if the host queue throws after processing it', () => {
    const removeLoader = withAdSenseLoader();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.adsbygoogle = { push: () => {
      document.querySelector('ins.adsbygoogle')!.setAttribute('data-ad-status', 'filled');
      throw new Error('unit already processed');
    } } as never;
    renderThemed(<AdSlot isGuest />);
    expect(screen.getByLabelText('Advertisement').querySelector('ins')).toHaveAttribute('data-ad-status', 'filled');
    removeLoader();
  });

  it('removes an explicitly unfilled unit without reviving it later', async () => {
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    const unit = screen.getByLabelText('Advertisement').querySelector('ins')!;
    await act(async () => { unit.setAttribute('data-ad-status', 'unfilled'); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    await act(async () => { unit.setAttribute('data-ad-status', 'filled'); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    removeLoader();
  });

  it('treats unknown status as pending until the deadline and never revives it', async () => {
    vi.useFakeTimers();
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    const slot = screen.getByLabelText('Advertisement');
    const unit = slot.querySelector('ins')!;
    unit.appendChild(document.createElement('iframe')); // An unsized iframe is not a rendered creative.
    await act(async () => { unit.setAttribute('data-ad-status', 'pending-other'); });
    act(() => { vi.advanceTimersByTime(29_999); });
    expect(slot).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    await act(async () => { unit.setAttribute('data-ad-status', 'filled'); });
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    removeLoader();
  });

  it('keeps a sized iframe without a status at the pending deadline', () => {
    vi.useFakeTimers();
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    const slot = screen.getByLabelText('Advertisement');
    const frame = document.createElement('iframe');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({ width: 320, height: 50 } as DOMRect);
    slot.querySelector('ins')!.appendChild(frame);
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(slot).toBeInTheDocument();
    removeLoader();
  });

  it('removes a pending unit when the approved loader errors', () => {
    const removeLoader = withAdSenseLoader();
    window.adsbygoogle = { push: vi.fn() } as never;
    renderThemed(<AdSlot isGuest />);
    expect(screen.getByLabelText('Advertisement')).toBeInTheDocument();
    fireEvent.error(document.querySelector('script[src*="adsbygoogle.js"]')!);
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    removeLoader();
  });

  it('never renders for a member, who has never seen this unit', async () => {
    const cleanup = withAdSenseLoader();
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);

    await screen.findByLabelText('Chat messages');
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
    cleanup();
  });

  it('renders nothing off the embed, where no forum ad loader exists', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_abc" />);

    await screen.findByLabelText('Chat messages');
    expect(screen.queryByLabelText('Advertisement')).not.toBeInTheDocument();
  });
});

describe('composer and message integrity', () => {
  it('does not submit Enter while an IME composition is active and enforces the byte limit', () => {
    const onSend = vi.fn();
    const commonProps = {
      setInput: vi.fn(),
      isLoading: false,
      isListening: false,
      isSpeechRecognitionSupported: false,
      isMuted: true,
      voiceEnabled: false,
      onSend,
      onStop: vi.fn(),
      onStartListening: vi.fn(),
      onStopListening: vi.fn(),
      onToggleMute: vi.fn(),
      textFieldRef: createRef<HTMLDivElement>(),
      maxMessageBytes: 500,
    };
    const { rerender } = renderThemed(<InputArea {...commonProps} input="日本語" inputBytes={9} />);
    fireEvent.keyDown(screen.getByRole('textbox'), {
      key: 'Enter',
      shiftKey: false,
      isComposing: true,
    });
    // Safari has ended the composition by now; only the key code tells.
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    rerender(
      <>
        <InputArea {...commonProps} input={'é'.repeat(251)} inputBytes={502} />
      </>
    );
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(screen.getByText('Message is 2 bytes too long')).toBeInTheDocument();
  });

  it('shows what the assistant is doing instead of a bare spinner', async () => {
    let emitActivity: ((activities: { id: string; label: string; state: 'active' | 'done' }[]) => void) | undefined;
    apiMocks.sendMessage.mockImplementation((_message: string, options: {
      onActivity?: (activities: { id: string; label: string; state: 'active' | 'done' }[]) => void;
    }) => new Promise(() => {
      // Never settles: hold the turn in its pre-answer phase.
      emitActivity = options.onActivity;
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Why is my PC slow?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    // Before any progress event arrives, a generic wait is all we can say.
    expect(await screen.findByText('Thinking…')).toBeInTheDocument();

    await act(async () => {
      emitActivity?.([
        { id: 'a', label: 'Searching WindowsForum', state: 'done' },
        { id: 'b', label: 'Reading a thread', state: 'active' },
      ]);
    });

    expect(screen.getByText('Searching WindowsForum')).toBeInTheDocument();
    expect(screen.getByText('Reading a thread')).toBeInTheDocument();
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
    // A step is running, so it owns the only spinner.
    expect(screen.queryByText('Preparing the answer…')).not.toBeInTheDocument();
  });

  /**
   * Every step flips to a green check on `response.output_item.done`, so the
   * gaps between them — reasoning closed but the message item not yet open, or a
   * local tool running between the two upstream calls — used to leave a
   * motionless list of ticks that read as finished-but-broken.
   */
  it('keeps a live row when every step so far has finished', async () => {
    let emitActivity: ((activities: { id: string; label: string; state: 'active' | 'done' }[]) => void) | undefined;
    apiMocks.sendMessage.mockImplementation((_message: string, options: {
      onActivity?: (activities: { id: string; label: string; state: 'active' | 'done' }[]) => void;
    }) => new Promise(() => {
      emitActivity = options.onActivity;
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Why is my PC slow?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Thinking…');

    await act(async () => {
      emitActivity?.([
        { id: 'a', label: 'Searching WindowsForum', state: 'done' },
        { id: 'b', label: 'Reading a thread', state: 'done' },
      ]);
    });

    expect(screen.getByText('Searching WindowsForum')).toBeInTheDocument();
    expect(screen.getByText('Preparing the answer…')).toBeInTheDocument();
  });

  /** Stopping used to leave the dead turn's step list in state, so the next
   * turn rendered the previous turn's steps and duration until its own first
   * activity event arrived. */
  it('does not carry the stopped turn\'s steps into the next turn', async () => {
    let emitActivity: ((activities: { id: string; label: string; state: 'active' | 'done' }[]) => void) | undefined;
    apiMocks.sendMessage.mockImplementation((_message: string, options: {
      onActivity?: (activities: { id: string; label: string; state: 'active' | 'done' }[]) => void;
    }) => new Promise(() => {
      emitActivity = options.onActivity;
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'First question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Thinking…');

    await act(async () => {
      emitActivity?.([
        { id: 'a', label: 'Searching WindowsForum', state: 'done' },
        { id: 'b', label: 'Reading a thread', state: 'active' },
      ]);
    });
    expect(screen.getByText('Searching WindowsForum')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stop generation' }));
    await waitFor(() => expect(screen.queryByText('Searching WindowsForum')).not.toBeInTheDocument());

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Second question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    // The new turn starts from an empty step list: the generic wait, not the
    // stopped turn's trail.
    expect(await screen.findByText('Thinking…')).toBeInTheDocument();
    expect(screen.queryByText('Searching WindowsForum')).not.toBeInTheDocument();
    expect(screen.queryByText('Reading a thread')).not.toBeInTheDocument();
  });

  it('collapses the finished steps above the answer once it starts streaming', async () => {
    apiMocks.sendMessage.mockImplementation((_message: string, options: {
      onActivity?: (activities: { id: string; label: string; state: 'active' | 'done' }[]) => void;
      onChunk?: (text: string, annotations: []) => void;
    }) => new Promise(() => {
      options.onActivity?.([
        { id: 'a', label: 'Searching WindowsForum', state: 'done' },
        { id: 'b', label: 'Reading a thread', state: 'done' },
      ]);
      options.onChunk?.('Your disk is nearly full', []);
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Why is my PC slow?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(await screen.findByText('Your disk is nearly full')).toBeInTheDocument();
    // The pre-answer panel is gone, but what it did is still on the page.
    expect(screen.queryByLabelText('Waiting for assistant response')).not.toBeInTheDocument();
    const summary = screen.getByRole('button', { name: /2 steps/ });
    expect(screen.queryByText('Reading a thread')).not.toBeInTheDocument();

    fireEvent.click(summary);
    expect(screen.getByText('Searching WindowsForum')).toBeInTheDocument();
    expect(screen.getByText('Reading a thread')).toBeInTheDocument();
  });

  it('keeps the composer editable and focused while a response streams', () => {
    const onSend = vi.fn();
    const props = {
      setInput: vi.fn(),
      isListening: false,
      isSpeechRecognitionSupported: false,
      isMuted: true,
      voiceEnabled: false,
      onSend,
      onStop: vi.fn(),
      onStartListening: vi.fn(),
      onStopListening: vi.fn(),
      onToggleMute: vi.fn(),
      textFieldRef: createRef<HTMLDivElement>(),
      maxMessageBytes: 500,
      input: 'drafting the next question',
      inputBytes: 26,
    };
    renderThemed(<InputArea {...props} isLoading />);

    const textbox = screen.getByRole('textbox');
    // Disabling the focused textarea moves focus to <body> on every send.
    expect(textbox).not.toBeDisabled();
    textbox.focus();
    expect(document.activeElement).toBe(textbox);

    // The submit action is still gated: Enter must not send mid-stream.
    fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Stop generation' })).toBeInTheDocument();
  });

  it('opens the editor with the original Markdown rather than flattened rendered text', () => {
    const onEdit = vi.fn();
    renderThemed(
      <Message
        msg={{
          id: 'user-1',
          role: 'user',
          rawContent: '**bold** [example](https://example.com)',
          timestamp: Date.now(),
          status: 'complete',
        }}
        userAvatar="/avatar.webp"
        userName="Member"
        onEdit={onEdit}
        onRegenerate={vi.fn()}
        onRetry={vi.fn()}
        isLastMessage={false}
        isLastUserMessage
        isStreaming={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit message' }));
    expect(screen.getByRole('textbox')).toHaveValue('**bold** [example](https://example.com)');
  });

  it('adds keyboard-operable code wrapping and per-message read-aloud controls', () => {
    const onSpeak = vi.fn().mockResolvedValue(undefined);
    renderThemed(
      <Message
        msg={{
          id: 'ai-1',
          role: 'ai',
          rawContent: '```ts\nconst answer = 42;\n```',
          timestamp: Date.now(),
          status: 'complete',
        }}
        userAvatar="/avatar.webp"
        userName="Member"
        onEdit={vi.fn()}
        onRegenerate={vi.fn()}
        onRetry={vi.fn()}
        isLastMessage
        isStreaming={false}
        onSpeak={onSpeak}
        onStopSpeaking={vi.fn()}
      />
    );

    const wrap = screen.getByRole('button', { name: 'Toggle code wrapping' });
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute('aria-pressed', 'true');
    expect(wrap.closest('.wf-code-block')).toHaveClass('is-wrapped');

    fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Read aloud' }));
    expect(onSpeak).toHaveBeenCalledWith('ai-1', '```ts\nconst answer = 42;\n```');
  });
});

describe('usage from the chat menu preserves the composer draft', () => {
  it('does not wipe an unsent draft when Usage runs from the menu', async () => {
    window.localStorage.setItem('chat_store:v5:guest_menu_usage', JSON.stringify({
      version: 5,
      conversations: {
        conv_usage: {
          id: 'conv_usage',
          title: 'Chat U',
          createdAt: 1_000,
          updatedAt: 2_000,
          messages: [{ id: 'u1', role: 'user', rawContent: 'Earlier question', timestamp: 1_000 }],
        },
      },
      tombstones: {},
      pendingServerDeletions: {},
    }));
    window.localStorage.setItem('current_conversation_id:v5:guest_menu_usage', 'conv_usage');

    renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_menu_usage" />,
    );
    const composer = await screen.findByLabelText('Type your message');
    fireEvent.change(composer, { target: { value: 'Unsent question about GPUs' } });

    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Usage' }));
    expect(await screen.findByText(/no per-account quota is tracked/)).toBeInTheDocument();

    expect(composer).toHaveValue('Unsent question about GPUs');
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem('chat_store:v5:guest_menu_usage') ?? '{}') as {
        conversations: Record<string, { draft?: string }>;
      };
      expect(stored.conversations.conv_usage.draft).toBe('Unsent question about GPUs');
    });
  });

  it('still clears the composer when /usage is typed as a command', async () => {
    renderThemed(
      <ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_typed_usage" />,
    );
    const composer = await screen.findByLabelText('Type your message');
    fireEvent.change(composer, { target: { value: '/usage' } });
    fireEvent.keyDown(composer, { key: 'Enter' });

    expect(await screen.findByText(/no per-account quota is tracked/)).toBeInTheDocument();
    expect(composer).toHaveValue('');
  });
});
