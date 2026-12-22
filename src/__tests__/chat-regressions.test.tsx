import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ChatStoreV5 } from '../types';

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
  configureSpeechRecognition: (recognition: unknown) => recognition,
  saveStoredTTSPreferences: (preferences: { voice: string; speed: number }) => preferences,
}));

import {
  APIError,
  CaptchaRequiredError,
  IncompleteStreamError,
  StreamCancelledError,
} from '../services/api';
import { ChatWindow } from '../components/ChatWindow';
import { Message } from '../components/Message';

// jsdom evaluates CSS at 1024 px. Match the sidebar tests by raising md for
// the mobile case so the CSS and mocked media query select the same drawer.
let mobileViewport = false;
const renderThemed = (node: React.ReactNode) =>
  render(<>{node}</>);

const readStore = (userId: string): ChatStoreV5 => {
  const raw = window.localStorage.getItem(`chat_store:v5:${userId}`);
  if (!raw) throw new Error(`no v5 store for user ${userId}`);
  return JSON.parse(raw) as ChatStoreV5;
};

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
      matches: (mobileViewport && query.includes('max-width'))
        || (!mobileViewport && query.includes('min-width:600px')),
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
    value: vi.fn(),
  });
  // jsdom implements neither of these on elements; the transcript is a real
  // scroll container and the app anchors each turn by calling them.
  Object.defineProperty(Element.prototype, 'scrollTo', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    value: vi.fn(),
  });
});

beforeEach(() => {
  mobileViewport = false;
  apiMocks.getChatCapabilities.mockReset().mockResolvedValue({ success: true, version: 1, features: { diagnostics: false, branches: false }, limits: { max_attachments: 4, max_image_bytes: 8388608, max_text_file_bytes: 1048576, max_total_text_bytes: 131072, max_total_image_bytes: 10485760 } });
  apiMocks.forkConversation.mockReset();
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  apiMocks.sendMessage.mockReset();
  apiMocks.getUsage.mockReset().mockResolvedValue({ logged_in: true, used: 1, limit: 10 });
  apiMocks.clearConversation.mockReset().mockResolvedValue({ success: true });
  apiMocks.clearSavedConversation.mockReset().mockImplementation(async ({ id, title, expectedRevision }) => ({
    success: true, conversation: { id, title, revision: expectedRevision + 1, clear_revision: expectedRevision + 1,
      clear_pending: false, metadata_revision: 0, created_at: Date.now(), updated_at: Date.now(), messages: [], message_count: 0 },
  }));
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
      created_at: conversation.created_at ?? Date.now(),
      updated_at: Date.now(),
    },
  }));
  apiMocks.deleteSavedConversation.mockReset().mockResolvedValue({ success: true });
  apiMocks.submitChatFeedback.mockReset().mockResolvedValue({ success: true, feedback: {} });
  apiMocks.createConversationShare.mockReset();
  apiMocks.getConversationShare.mockReset();
  apiMocks.listConversationShares.mockReset().mockResolvedValue({ success: true, shares: [], next_cursor: null });
  apiMocks.revokeConversationShare.mockReset().mockResolvedValue({ success: true });
  apiMocks.uploadChatAttachment.mockReset();
  apiMocks.deleteChatAttachment.mockReset().mockResolvedValue({ success: true, deferred_cleanup: false });
  apiMocks.exportSavedChatData.mockReset();
  apiMocks.deleteAllSavedChatData.mockReset();
  delete window.turnstile;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const composer = () => screen.getByPlaceholderText(/Describe the problem|Reply/);

/** Matches message-bubble paragraphs only; conversation titles repeat the text. */
const messageParagraphs = (text: string) =>
  screen.getAllByText(text).filter(element => element.tagName === 'P');

const sendText = (text: string) => {
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
};

/** Renders a chat with one completed exchange: "First question" → "First answer". */
const bootWithExchange = async (userId = '42') => {
  apiMocks.sendMessage.mockResolvedValueOnce({ text: 'First answer', annotations: [] });
  const utils = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId={userId} />);
  await screen.findByPlaceholderText(/Describe the problem|Reply/);
  sendText('First question');
  await screen.findByText('First answer');
  // Plain text can arrive before the action controls finish downloading.
  await screen.findByRole('button', { name: 'Regenerate response' });
  return utils;
};

describe('account switching', () => {
  it('never shows one account\'s history to another account', async () => {
    const { unmount } = await bootWithExchange('42');
    await waitFor(() => expect(window.localStorage.getItem('chat_store:v5:42')).not.toBeNull());
    unmount();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Other" userId="99" />);
    expect(await screen.findByText(/Welcome to WindowsForum\.com/)).toBeInTheDocument();
    expect(screen.queryByText('First question')).not.toBeInTheDocument();
    expect(screen.queryByText('First answer')).not.toBeInTheDocument();
    // User 42's history is still intact in their own store.
    expect(Object.values(readStore('42').conversations)[0].messages.some(
      message => message.rawContent === 'First question',
    )).toBe(true);
  });
});

describe('transactional branch operations', () => {
  it('rejects an over-limit edit without destroying the branch', async () => {
    await bootWithExchange();
    const questionArticle = screen.getByRole('article', { name: 'Member message' });
    fireEvent.click(within(questionArticle).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit message' }));
    const editor = screen.getAllByRole('textbox').find(
      element => (element as HTMLTextAreaElement).value === 'First question',
    );
    expect(editor).toBeDefined();
    fireEvent.change(editor as Element, { target: { value: 'x'.repeat(4097) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Message is 1 byte too long.')).toBeInTheDocument();
    expect(messageParagraphs('First answer')).toHaveLength(1);
    expect(editor).toHaveValue('x'.repeat(4097));
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('restores the original branch when regeneration fails', async () => {
    await bootWithExchange();
    // Both attempts fail: a transient error that consumed no output is
    // retried once, so the branch may only be restored after that too.
    apiMocks.sendMessage
      .mockRejectedValueOnce(
        new APIError('Network request failed', { code: 'network_error', retryable: true }),
      )
      .mockRejectedValueOnce(
        new APIError('Network request failed', { code: 'network_error', retryable: true }),
      );
    fireEvent.click(screen.getByLabelText('Regenerate response'));

    expect(await screen.findByText(/Network error\. Check your connection/, undefined, { timeout: 3000 }))
      .toBeInTheDocument();
    expect(messageParagraphs('First answer')).toHaveLength(1);
    expect(messageParagraphs('First question')).toHaveLength(1);
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({ resetConversation: true });
    // The server may have consumed the failed turn: flagged for resync.
    await waitFor(() => {
      const stored = Object.values(readStore('42').conversations)
        .find(conversation => conversation.messages.some(message => message.rawContent === 'First answer'));
      expect(stored?.needsServerResync).toBe(true);
    });
  });

  it.each(['command', 'menu'])('keeps a pending usage %s out of the next turn and the transcript', async kind => {
    mobileViewport = true;
    await bootWithExchange();
    let finish!: () => void;
    apiMocks.getUsage.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ logged_in: true, used: 8, limit: 10 });
    }));
    if (kind === 'command') sendText('/usage');
    else {
      fireEvent.click(screen.getByLabelText('Chat actions'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Usage' }));
    }
    await waitFor(() => expect(apiMocks.getUsage).toHaveBeenCalledOnce());
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    sendText('A question while checking quota');
    await act(async () => { finish(); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Second answer')).toBeInTheDocument();
    expect(screen.queryByText(/8 of 10/)).toBeNull();
    expect(JSON.stringify(readStore('42'))).not.toContain('Answered locally');
  });

  it('cancels an outstanding menu quota read on clear', async () => {
    mobileViewport = true;
    await bootWithExchange();
    let finish!: () => void;
    apiMocks.getUsage.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ logged_in: true, used: 6, limit: 10 });
    }));
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Usage' }));
    await waitFor(() => expect(apiMocks.getUsage).toHaveBeenCalledOnce());
    sendText('/clear');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Clear messages?' })).getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(screen.queryByText('First answer')).toBeNull());
    await act(async () => { finish(); });
    expect(screen.queryByText(/6 of 10/)).toBeNull();
    const clearedLog = screen.getByRole('log', { hidden: true });
    expect(clearedLog).toHaveAttribute('inert');
    expect(clearedLog.querySelectorAll('article')).toHaveLength(1);
  });

  it('skips invisible usage refreshes but honors a narrow-screen /usage command', async () => {
    mobileViewport = true;
    await bootWithExchange();
    expect(apiMocks.getUsage).not.toHaveBeenCalled();
    apiMocks.getUsage.mockResolvedValueOnce({ logged_in: true, used: 7, limit: 100, remaining: 93 });
    sendText('/usage');
    expect(await screen.findByText(/7 of 100/)).toBeInTheDocument();
    expect(screen.getByRole('log')).not.toHaveTextContent('7 of 100');
    expect(JSON.stringify(readStore('42'))).not.toContain('7 of 100');
    expect(apiMocks.getUsage).toHaveBeenCalledTimes(1);
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('cancels an outstanding usage refresh when the account is replaced', async () => {
    apiMocks.getUsage.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await waitFor(() => expect(apiMocks.getUsage).toHaveBeenCalledTimes(1));
    const signal = apiMocks.getUsage.mock.calls[0][0] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Other" userId="99" />);
    expect(await screen.findByText('1 / 10 today')).toBeInTheDocument();
  });

  it('answers /usage locally without spending an AI message', async () => {
    apiMocks.getUsage.mockResolvedValue({
      logged_in: true, tier: 'premium', used: 7, limit: 100, remaining: 93,
    });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    const before = apiMocks.sendMessage.mock.calls.length;

    sendText('/usage');

    expect(await screen.findByText(/Premium Supporter/)).toBeInTheDocument();
    expect(screen.getByText(/7 of 100/)).toBeInTheDocument();
    // The whole point: asking how much quota is left must not consume any.
    expect(apiMocks.sendMessage.mock.calls.length).toBe(before);
  });

  it('fetches the quota for /usage rather than trusting the header cache', async () => {
    // The header badge's value is never populated for guests and may not have
    // arrived yet for anyone else, which made /usage report "not available" to
    // people who had a perfectly good quota.
    apiMocks.getUsage.mockRejectedValueOnce(new Error('badge fetch failed'));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);

    apiMocks.getUsage.mockResolvedValueOnce({
      logged_in: true, tier: 'unlimited', used: 7, unlimited: true, tokens_today: 246196,
    });
    sendText('/usage');

    expect(await screen.findByText(/Staff/)).toBeInTheDocument();
    expect(screen.getByText(/no limit/)).toBeInTheDocument();
    expect(screen.getByText(/246,196/)).toBeInTheDocument();
  });

  it('tells a guest there is no per-account quota instead of an error', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_abc" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);

    sendText('/usage');

    expect(await screen.findByText(/no per-account quota is tracked/)).toBeInTheDocument();
    expect(screen.queryByText(/not available right now/)).not.toBeInTheDocument();
  });

  it('recovers from a transient failure that delivered nothing', async () => {
    await bootWithExchange();
    const callsBefore = apiMocks.sendMessage.mock.calls.length;
    apiMocks.sendMessage.mockRejectedValueOnce(
      new APIError('Network request failed', { code: 'network_error', retryable: true }),
    );
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Recovered answer', annotations: [] });
    fireEvent.click(screen.getByLabelText('Regenerate response'));

    expect(await screen.findByText('Recovered answer', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(/Network error/)).not.toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls.length).toBe(callsBefore + 2);
  });

  it.each([false, true])('honors the service restart window on the same turn (stop=%s)', async stop => {
    vi.useFakeTimers();
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Unavailable', {
      code: 'upstream_unavailable', status: 503, retryable: true, retryAfterMs: 8000,
    })).mockResolvedValueOnce({ text: 'Back online', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_restart" />);
    sendText('Wait for service');
    await act(async () => { await vi.advanceTimersByTimeAsync(7999); });
    expect(apiMocks.sendMessage).toHaveBeenCalledOnce();
    if (stop) fireEvent.click(screen.getByLabelText('Stop generation'));
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(stop ? 1 : 2);
    if (!stop) {
      expect(apiMocks.sendMessage.mock.calls[1][1].turnId).toBe(apiMocks.sendMessage.mock.calls[0][1].turnId);
      expect(screen.getByText('Back online')).toBeInTheDocument();
    }
  });

  it('does not retry a 429 after the generic short transport backoff', async () => {
    await bootWithExchange();
    const callsBefore = apiMocks.sendMessage.mock.calls.length;
    apiMocks.sendMessage.mockRejectedValueOnce(
      new APIError('Please wait before trying again.', { status: 429, retryable: true }),
    );
    fireEvent.click(screen.getByLabelText('Regenerate response'));

    expect(await screen.findByText('Please wait before trying again.')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls.length).toBe(callsBefore + 1);
  });

  it('never retries a turn that already delivered part of an answer', async () => {
    await bootWithExchange();
    const callsBefore = apiMocks.sendMessage.mock.calls.length;
    // Replaying this would duplicate text the user has already seen.
    apiMocks.sendMessage.mockRejectedValueOnce(
      new IncompleteStreamError('truncated', 'partial text', [], undefined, 'stream_truncated'),
    );
    fireEvent.click(screen.getByLabelText('Regenerate response'));

    expect(await screen.findByText(/interrupted before completion/)).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls.length).toBe(callsBefore + 1);
  });

  it('keeps a partial new answer and explains how to regenerate it', async () => {
    await bootWithExchange();
    apiMocks.sendMessage.mockRejectedValueOnce(
      new IncompleteStreamError('truncated', 'partial answer', [], undefined, 'stream_truncated'),
    );
    sendText('Second question');
    expect(await screen.findByText(/partial answer is shown above; use Regenerate/)).toBeInTheDocument();
    expect(messageParagraphs('partial answer')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Regenerate response' })).toBeEnabled();
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('replaces the branch when regeneration succeeds', async () => {
    await bootWithExchange();
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    fireEvent.click(screen.getByLabelText('Regenerate response'));

    expect(await screen.findByText('Second answer')).toBeInTheDocument();
    expect(screen.queryByText('First answer')).not.toBeInTheDocument();
    expect(messageParagraphs('First question')).toHaveLength(1);
  });

  it('blocks branch operations while a security check is pending', async () => {
    await bootWithExchange();
    // Short-circuit the Turnstile loader so no module-level script load
    // leaks into later tests in this file.
    window.turnstile = { render: vi.fn().mockReturnValue('widget-9'), reset: vi.fn(), remove: vi.fn() };
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError());
    sendText('Second question');
    await screen.findByText('Complete the security check to send your message.');

    fireEvent.click(screen.getByLabelText('Regenerate response'));
    expect(await screen.findByText(
      'Complete the security check before sending another message.',
    )).toBeInTheDocument();
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(messageParagraphs('First answer')).toHaveLength(1);
  });

  it('restores the original branch when a regeneration is stopped before any output', async () => {
    await bootWithExchange();
    // The turn hangs until aborted, producing no partial text.
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: {
      signal: AbortSignal;
    }) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(new StreamCancelledError('cancelled', ''));
      }, { once: true });
    }));

    fireEvent.click(screen.getByLabelText('Regenerate response'));
    fireEvent.click(await screen.findByLabelText('Stop generation'));

    // Stopping before any output must NOT leave the branch truncated: the
    // previous answer is restored, and the turn is flagged for resync.
    expect(await screen.findByText('First answer')).toBeInTheDocument();
    expect(messageParagraphs('First question')).toHaveLength(1);
    await waitFor(() => {
      const stored = Object.values(readStore('42').conversations)
        .find(conversation => conversation.messages.some(message => message.rawContent === 'First answer'));
      expect(stored?.needsServerResync).toBe(true);
    });
  });
});

describe('/clear', () => {
  it('resets the current conversation in place only after the server succeeds', async () => {
    await bootWithExchange();
    const conversationId = apiMocks.sendMessage.mock.calls[0][1].conversationId as string;

    sendText('/clear');
    expect(await screen.findByRole('dialog', { name: 'Clear messages?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear messages' }));
    await waitFor(() => expect(apiMocks.clearSavedConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: conversationId }), expect.any(AbortSignal)));
    await waitFor(() => expect(screen.queryByText('First answer')).not.toBeInTheDocument());
    expect(screen.getByText(/Welcome to WindowsForum\.com/)).toBeInTheDocument();

    // Same conversation id, reset in place — not a new conversation.
    await waitFor(() => {
      const stored = readStore('42').conversations[conversationId];
      expect(stored).toBeDefined();
      expect(stored.messages).toHaveLength(1);
      expect(stored.title).toBe('First question');
    });
  });

  it('keeps everything when the server clear fails', async () => {
    await bootWithExchange();
    apiMocks.clearSavedConversation.mockRejectedValueOnce(new APIError('down', { status: 503, retryable: true }));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    sendText('/clear');
    expect(await screen.findByRole('dialog', { name: 'Clear messages?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear messages' }));
    expect(await screen.findByText(/could not clear this conversation/)).toBeInTheDocument();
    expect(messageParagraphs('First answer')).toHaveLength(1);
    expect(messageParagraphs('First question')).toHaveLength(1);
  });
});

describe('interrupted-turn resynchronization', () => {
  it('records a stop before text arrives and keeps that marker out of recovery history', async () => {
    apiMocks.sendMessage.mockImplementationOnce((_message, options) => new Promise((_resolve, reject) => {
      options.onActivity?.([{ id: 'desktop', label: 'Working in managed Windows', state: 'active' }]);
      options.signal.addEventListener('abort', () => reject(new StreamCancelledError()), { once: true });
    }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    sendText('Open Notepad');
    fireEvent.click(await screen.findByLabelText('Stop generation'));
    await screen.findByText(/Generation stopped/);
    expect(screen.getByText(/Windows task may still be running/)).toBeInTheDocument();
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Status checked', annotations: [] });
    sendText('Check its status');
    await screen.findByText('Status checked');
    expect(apiMocks.sendMessage.mock.calls[1][1]).toMatchObject({ resetConversation: true });
    expect(apiMocks.sendMessage.mock.calls[1][1].history).toEqual([{ role: 'user', content: 'Open Notepad' }]);
  });

  it('resynchronizes after a failure without text and retains its support reference', async () => {
    apiMocks.sendMessage.mockRejectedValue(new APIError('Lost connection', { code: 'network_error', retryable: true }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    sendText('Uncertain question');
    await screen.findByText(/Network error/, undefined, { timeout: 3000 });
    await waitFor(() => {
      const conversation = Object.values(readStore('42').conversations).find(c => c.messages.some(m => m.rawContent === 'Uncertain question'));
      expect(conversation?.needsServerResync).toBe(true);
      expect(conversation?.messages.find(m => m.rawContent === 'Uncertain question')?.turnId).toBe(apiMocks.sendMessage.mock.calls[0][1].turnId);
    });
    expect(apiMocks.sendMessage.mock.calls[1][1].turnId).toBe(apiMocks.sendMessage.mock.calls[0][1].turnId);
  });

  it('publishes the first useful chunk immediately and coalesces subsequent updates', async () => {
    let chunk!: (text: string, annotations: []) => void;
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: {
      onChunk: typeof chunk;
    }) => new Promise(() => { chunk = options.onChunk; }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    sendText('First visible response');
    await waitFor(() => expect(chunk).toBeDefined());
    vi.useFakeTimers();
    act(() => {
      chunk('  ', []);
      chunk('  First useful text', []);
      chunk('  First useful text and more', []);
    });
    expect(document.querySelector('.wf-streaming-plain')).toHaveTextContent(/^First useful text$/);
    act(() => vi.advanceTimersByTime(20));
    expect(document.querySelector('.wf-streaming-plain')).toHaveTextContent(/and more$/);
  });

  it('marks a stopped turn and resyncs the server on the next turn', async () => {
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: {
      signal: AbortSignal;
      onChunk?: (text: string, annotations: []) => void;
    }) => new Promise((_resolve, reject) => {
      options.onChunk?.('Partial answer', []);
      options.signal.addEventListener('abort', () => {
        reject(new StreamCancelledError('cancelled', 'Partial answer'));
      }, { once: true });
    }));

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    sendText('Interrupted question');
    await screen.findByText('Partial answer');
    fireEvent.click(screen.getByLabelText('Stop generation'));
    await screen.findByText(/Generation stopped/);

    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Recovered answer', annotations: [] });
    sendText('Follow-up question');
    await screen.findByText('Recovered answer');

    const options = apiMocks.sendMessage.mock.calls[1][1];
    expect(options).toMatchObject({ resetConversation: true });
    // The stopped partial is sent as recovery context without the UI marker.
    expect(options.history).toContainEqual({ role: 'assistant', content: 'Partial answer' });
    expect(options.history).toContainEqual({ role: 'user', content: 'Interrupted question' });
  });
});

describe('composer work', () => {
  it('does not read scroll history or write the store on each character', async () => {
    await bootWithExchange('guest_scroll');
    const read = vi.spyOn(localStorage, 'getItem');
    const write = vi.spyOn(localStorage, 'setItem');
    try {
      for (const value of ['a', 'ab', 'abc']) fireEvent.change(composer(), { target: { value } });
      expect(read).not.toHaveBeenCalledWith('chat_scroll_positions:v1:guest_scroll');
      expect(write).not.toHaveBeenCalledWith('chat_store:v5:guest_scroll', expect.anything());
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });
});

describe('active chat deletion', () => {
  const user = 'guest_delete';
  const currentKey = 'current_conversation_id:v5:' + user;
  const mount = () => renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
  const seed = (ids: string[], current: string) => {
    const conversations = Object.fromEntries(ids.map((id, i) => [id, {
      id, title: id === 'conv_new' ? 'New Chat' : id, createdAt: 100 + i, updatedAt: 100 + i,
      messages: [{ id: id + '_welcome', role: 'ai', rawContent: 'Welcome', timestamp: 100 + i }],
      ...(id === 'conv_archive' && { archivedAt: 200 }),
      ...(id === 'conv_keep' && { draft: 'Unsent work', draftUpdatedAt: 1234 }),
    }]));
    localStorage.setItem('chat_store:v5:' + user, JSON.stringify({
      version: 5, conversations, tombstones: {}, pendingServerDeletions: {}, trimmed: {},
    }));
    localStorage.setItem(currentKey, current);
    window.history.replaceState(null, '', '/pages/ai/?conversation=' + current + '&keep=1');
  };
  const deleteNew = async () => {
    fireEvent.click(await screen.findByLabelText('Actions for New Chat'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  };

  it('restores the newest unarchived chat and its draft without adding a history or Back entry', async () => {
    seed(['conv_old', 'conv_keep', 'conv_archive', 'conv_new'], 'conv_new');
    mount();
    const entries = history.length;
    await deleteNew();
    expect(composer()).toHaveValue('Unsent work');
    expect(localStorage.getItem(currentKey)).toBe('conv_keep');
    expect(location.search).toBe('?conversation=conv_keep&keep=1');
    expect(history.length).toBe(entries);
    expect(Object.keys(readStore(user).conversations).sort()).toEqual(['conv_archive', 'conv_keep', 'conv_old']);
    expect(apiMocks.deleteConversation.mock.calls).toEqual([['conv_new']]);
  });

  it('leaves an empty composer after the last deletion, including after reload, until there is a draft', async () => {
    seed(['conv_new'], 'conv_new');
    const first = mount();
    await deleteNew();
    expect(readStore(user).conversations).toEqual({});
    expect(readStore(user).tombstones.conv_new).toBeDefined();
    expect(localStorage.getItem(currentKey)).toBeNull();
    expect(location.search).toBe('?keep=1');
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    first.unmount();
    const second = mount();
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    expect(composer()).toHaveValue('');
    expect(readStore(user).conversations).toEqual({});
    fireEvent.change(composer(), { target: { value: 'A new draft' } });
    second.unmount();
    const id = localStorage.getItem(currentKey)!;
    expect(id).toMatch(/^conv_/);
    expect(id).not.toBe('conv_new');
    expect(Object.keys(readStore(user).conversations)).toEqual([id]);
    mount();
    expect(composer()).toHaveValue('A new draft');
    expect(apiMocks.deleteConversation).toHaveBeenCalledOnce();
  });

  it('keeps the current input and location when deleting a different chat', async () => {
    seed(['conv_keep', 'conv_new'], 'conv_keep');
    mount();
    fireEvent.change(composer(), { target: { value: 'Edit in progress' } });
    await deleteNew();
    expect(composer()).toHaveValue('Edit in progress');
    expect(location.search).toBe('?conversation=conv_keep&keep=1');
    expect(Object.keys(readStore(user).conversations)).toEqual(['conv_keep']);
  });

  it('keeps archived history intact and sends the next message with a fresh ID', async () => {
    seed(['conv_archive', 'conv_new'], 'conv_new');
    mount();
    await deleteNew();
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    expect(Object.keys(readStore(user).conversations)).toEqual(['conv_archive']);
    expect(readStore(user).conversations.conv_archive.archivedAt).toBe(200);
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Fresh reply', annotations: [] });
    sendText('Fresh question');
    await screen.findByText('Fresh reply');
    const fresh = localStorage.getItem(currentKey)!;
    expect(fresh).toMatch(/^conv_/);
    expect(['conv_archive', 'conv_new']).not.toContain(fresh);
    expect(apiMocks.sendMessage.mock.calls[0][1].conversationId).toBe(fresh);
    expect(Object.keys(readStore(user).conversations).sort()).toEqual(['conv_archive', fresh].sort());
    expect(readStore(user).conversations[fresh].composerOnly).toBeUndefined();
  });

  it('chooses once after a bulk deletion, skipping all selected rows and archives', async () => {
    seed(['conv_keep', 'conv_new', 'conv_other', 'conv_archive'], 'conv_new');
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    for (const name of ['New Chat', 'conv_other']) {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select ' + name }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected chats' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete selected chats?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete selected' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(composer()).toHaveValue('Unsent work');
    expect(localStorage.getItem(currentKey)).toBe('conv_keep');
    expect(Object.keys(readStore(user).conversations).sort()).toEqual(['conv_archive', 'conv_keep']);
    expect(apiMocks.deleteConversation.mock.calls.flat().sort()).toEqual(['conv_new', 'conv_other']);
  });
});

describe('bulk archive', () => {
  it('moves once, to a chat that is not being archived', async () => {
    const user = 'guest_bulk_archive';
    const ids = ['conv_keep', 'conv_a', 'conv_b', 'conv_open'];
    localStorage.setItem('chat_store:v5:' + user, JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {}, trimmed: {},
      conversations: Object.fromEntries(ids.map((id, i) => [id, {
        id, title: id, createdAt: 100 + i, updatedAt: 100 + i,
        messages: [{ id: id + '_welcome', role: 'ai', rawContent: 'Welcome', timestamp: 100 + i }],
      }])),
    }));
    localStorage.setItem('current_conversation_id:v5:' + user, 'conv_open');
    window.history.replaceState(null, '', '/pages/ai/?conversation=conv_open');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Select' }));
    for (const id of ['conv_a', 'conv_b', 'conv_open']) {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select ' + id }));
    }
    const push = vi.spyOn(window.history, 'pushState');
    fireEvent.click(screen.getByRole('button', { name: 'Archive selected chats' }));
    await waitFor(() => expect(location.search).toBe('?conversation=conv_keep'));
    expect(push).toHaveBeenCalledOnce();
    push.mockRestore();
    await waitFor(() => expect(Object.values(readStore(user).conversations)
      .filter(chat => chat.archivedAt).map(chat => chat.id).sort()).toEqual(['conv_a', 'conv_b', 'conv_open']));
  });
});

describe('dictation', () => {
  class FakeRecognition {
    static current: FakeRecognition;
    onresult: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    start = vi.fn();
    stop = vi.fn();
    abort = vi.fn();
    constructor() { FakeRecognition.current = this; }
    hear(...phrases: string[]) {
      act(() => this.onresult?.({ results: phrases.map(transcript => [{ transcript }]) }));
    }
  }
  const begin = async (user = 'guest_dictation') => {
    window.SpeechRecognition = FakeRecognition as unknown as typeof window.SpeechRecognition;
    await bootWithExchange(user);
    fireEvent.click(screen.getByRole('button', { name: 'Start voice input' }));
    await waitFor(() => expect(FakeRecognition.current.start).toHaveBeenCalledOnce());
    return FakeRecognition.current;
  };
  afterEach(() => { delete window.SpeechRecognition; });

  it('keeps what was said before the browser restarted recognition', async () => {
    const recognition = await begin();
    recognition.hear('my printer is offline');
    act(() => recognition.onend?.());
    expect(recognition.start).toHaveBeenCalledTimes(2);
    recognition.hear('since the update');
    expect(composer()).toHaveValue('my printer is offline since the update');
  });

  it('accepts the final words after Stop, then ignores the ended session', async () => {
    const recognition = await begin();
    recognition.hear('blue');
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    expect(recognition.stop).toHaveBeenCalledOnce();
    recognition.hear('blue screen');
    expect(composer()).toHaveValue('blue screen');
    act(() => recognition.onend?.());
    recognition.hear('late');
    expect(composer()).toHaveValue('blue screen');
  });

  it('does not refill the composer after sending', async () => {
    const recognition = await begin();
    recognition.hear('second question');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    recognition.hear('second question');
    act(() => recognition.onerror?.({ error: 'aborted' }));
    act(() => recognition.onend?.());
    await screen.findByText('Second answer');
    expect(composer()).toHaveValue('');
    expect(screen.queryByText(/Voice input stopped/)).toBeNull();
    expect(recognition.start).toHaveBeenCalledOnce();
  });

  it('does not write into a chat opened while dictating', async () => {
    const recognition = await begin();
    recognition.hear('for the first chat');
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    expect(composer()).toHaveValue('');
    recognition.hear('for the first chat only');
    expect(composer()).toHaveValue('');
  });
});

describe('removing an attachment while switching chats', () => {
  it('does not bring the deleted file back', async () => {
    const uploaded = { id: 'att_' + 'e'.repeat(32), name: 'remove.csv', mime: 'text/csv', size: 3, expires_at: Date.now() + 60_000 };
    apiMocks.uploadChatAttachment.mockResolvedValueOnce({ success: true, attachment: uploaded });
    let finish!: () => void;
    apiMocks.deleteChatAttachment.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ success: true, deferred_cleanup: false });
    }));
    const { container } = await bootWithExchange('42');
    const first = new URL(location.href).searchParams.get('conversation')!;
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['csv'], uploaded.name, { type: uploaded.mime })] },
    });
    fireEvent.click(await screen.findByLabelText('Remove remove.csv'));
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    expect(new URL(location.href).searchParams.get('conversation')).not.toBe(first);
    await act(async () => { finish(); });
    fireEvent.click(screen.getAllByText('First question').find(node => node.closest('button'))!.closest('button')!);
    await waitFor(() => expect(new URL(location.href).searchParams.get('conversation')).toBe(first));
    await screen.findByRole('region', { name: 'File attachment drop zone' });
    expect(screen.queryByText(/remove\.csv/)).toBeNull();
  });
});

describe('account save of provider metadata', () => {
  it('submits citations the account accepts and keeps the full local answer', async () => {
    const annotations = Array.from({ length: 25 }, (_, i) => ({
      type: 'url_citation' as const, url: 'https://de.wikipedia.org/wiki/Über_' + i, title: ' Über\n' + i + ' ',
    }));
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Cited answer', annotations });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    sendText('Cite it');
    await screen.findByText('Cited answer');
    await waitFor(() => expect(apiMocks.upsertSavedConversation).toHaveBeenCalled(), { timeout: 4000 });
    const saved = apiMocks.upsertSavedConversation.mock.lastCall![0].messages.at(-1).annotations;
    expect(saved).toHaveLength(20);
    expect(saved[0]).toEqual({ type: 'url_citation', url: 'https://de.wikipedia.org/wiki/%C3%9Cber_0', title: 'Über 0' });
    const local = Object.values(readStore('42').conversations)[0].messages;
    expect(local[local.length - 1].annotations).toHaveLength(25);
    expect(await screen.findByLabelText('History status: Synced')).toBeInTheDocument();
  });
});

describe('cross-tab deletion propagation', () => {
  it('does not resave repeated automatic replacements until a local action or a page-hide flush', async () => {
    const user = 'guest_repeat';
    const key = 'chat_store:v5:' + user;
    await bootWithExchange(user);
    fireEvent.change(composer(), { target: { value: 'Draft under pressure' } });
    const trimCurrent = () => {
      const id = new URL(location.href).searchParams.get('conversation')!;
      const remote = readStore(user);
      delete remote.conversations[id];
      remote.trimmed[id] = Date.now();
      const newValue = JSON.stringify(remote);
      localStorage.setItem(key, newValue);
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })); });
      expect(composer()).toHaveValue('Draft under pressure');
      return new URL(location.href).searchParams.get('conversation')!;
    };
    const first = trimCurrent();
    expect(readStore(user).conversations[first].draft).toBe('Draft under pressure');
    const second = trimCurrent();
    expect(second).not.toBe(first);
    expect(readStore(user).conversations[second]).toBeUndefined();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(readStore(user).conversations[second].draft).toBe('Draft under pressure');
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
  });

  it('keeps unsaved input recoverable when another tab trims the active chat', async () => {
    const user = 'guest_trim';
    const { unmount } = await bootWithExchange(user);
    const oldId = apiMocks.sendMessage.mock.calls[0][1].conversationId as string;
    fireEvent.change(composer(), { target: { value: 'Follow-up in progress' } });
    const remote = readStore(user);
    delete remote.conversations[oldId];
    remote.trimmed[oldId] = Date.now();
    const key = 'chat_store:v5:' + user;
    const newValue = JSON.stringify(remote);
    window.localStorage.setItem(key, newValue);
    act(() => window.dispatchEvent(new StorageEvent('storage', { key, newValue })));
    const next = new URL(location.href).searchParams.get('conversation')!;
    expect(next).not.toBe(oldId);
    expect(composer()).toHaveValue('Follow-up in progress');
    expect(screen.getByRole('alert')).toHaveTextContent(/another tab/i);
    fireEvent.change(composer(), { target: { value: 'Follow-up after trim' } });
    unmount();
    const stored = readStore(user);
    expect(stored.conversations[next]?.draft).toBe('Follow-up after trim');
    expect(stored.conversations[oldId]).toBeUndefined();
    expect(stored.trimmed[oldId]).toBeDefined();
    expect(stored.pendingServerDeletions).toEqual({});
    expect(stored.tombstones).toEqual({});
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
    expect(composer()).toHaveValue('Follow-up after trim');
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
    expect(apiMocks.deleteSavedConversation).not.toHaveBeenCalled();
  });

  it('applies another tab\'s tombstone and abandons the deleted conversation', async () => {
    await bootWithExchange();
    const conversationId = apiMocks.sendMessage.mock.calls[0][1].conversationId as string;
    await waitFor(() => expect(readStore('42').conversations[conversationId]).toBeDefined());

    const remote: ChatStoreV5 = {
      version: 5,
      conversations: {},
      tombstones: { [conversationId]: Date.now() },
      explicitDeletions: { [conversationId]: Date.now() },
      pendingServerDeletions: {},
      trimmed: {},
    };
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'chat_store:v5:42',
        newValue: JSON.stringify(remote),
      }));
    });

    await waitFor(() => expect(screen.queryByText('First answer')).not.toBeInTheDocument());
    expect(await screen.findByText(/Welcome to WindowsForum\.com/)).toBeInTheDocument();
    await waitFor(() => expect(readStore('42').conversations).toEqual({}));
    expect(apiMocks.deleteConversation).not.toHaveBeenCalled();
  });

  it('cancels a parked CAPTCHA turn when another tab deletes the chat', async () => {
    await bootWithExchange();
    const conversationId = apiMocks.sendMessage.mock.calls[0][1].conversationId as string;
    await waitFor(() => expect(readStore('42').conversations[conversationId]).toBeDefined());

    let turnstileConfig: Record<string, unknown> | undefined;
    window.turnstile = {
      render: vi.fn((_selector: string, config: Record<string, unknown>) => {
        turnstileConfig = config;
        return 'widget-1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError());
    sendText('Second question');
    await screen.findByText('Complete the security check to send your message.');
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledTimes(1));
    const callsBeforeDelete = apiMocks.sendMessage.mock.calls.length;

    const remote: ChatStoreV5 = {
      version: 5,
      conversations: {},
      tombstones: { [conversationId]: Date.now() },
      explicitDeletions: { [conversationId]: Date.now() },
      pendingServerDeletions: {},
      trimmed: {},
    };
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'chat_store:v5:42',
        newValue: JSON.stringify(remote),
      }));
    });

    // The parked turn is cancelled (widget torn down), mirroring same-tab delete.
    await waitFor(() => expect(window.turnstile?.remove).toHaveBeenCalled());

    // Completing the stale check must not re-send for the deleted chat.
    const callback = turnstileConfig?.callback as ((token: string) => void) | undefined;
    expect(typeof callback).toBe('function');
    await act(async () => { callback?.('fresh-token'); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(callsBeforeDelete);
    await waitFor(() => expect(readStore('42').conversations[conversationId]).toBeUndefined());
  });
});

describe('server deletion retries', () => {
  it.each([false, true])('records a failed server deletion and retries it on the next mount (mobile=%s)', async mobile => {
    mobileViewport = mobile;
    apiMocks.deleteConversation.mockRejectedValueOnce(new APIError('down', { status: 503, retryable: true }));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const { unmount } = await bootWithExchange();
    const conversationId = apiMocks.sendMessage.mock.calls[0][1].conversationId as string;

    if (mobile) {
      fireEvent.click(await screen.findByRole('button', { name: 'Open chat history' }));
      expect(document.getElementById('wf-chat-window')).toContainElement(await screen.findByRole('dialog', { name: 'Chat history' }));
    }
    const history = await screen.findByRole('list', { name: 'Chat history' });
    fireEvent.click(within(history).getByRole('button', { name: /Actions for / }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      const stored = readStore('42');
      expect(stored.pendingServerDeletions[conversationId]).toBeDefined();
      expect(stored.tombstones[conversationId]).toBeDefined();
      expect(stored.conversations[conversationId]).toBeUndefined();
    });
    unmount();

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await waitFor(() => {
      expect(apiMocks.deleteConversation).toHaveBeenCalledTimes(2);
      expect(readStore('42').pendingServerDeletions[conversationId]).toBeUndefined();
    });
  });
});

describe('Turnstile loading resilience', () => {
  it('retries the widget in place without sending or accepting an old callback', async () => {
    const widgets: Array<Record<string, unknown>> = [];
    window.turnstile = {
      render: vi.fn((_selector, config) => { widgets.push(config); return 'widget-' + widgets.length; }),
      reset: vi.fn(), remove: vi.fn(),
    };
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError())
      .mockResolvedValueOnce({ text: 'Resumed once', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_widget_retry" />);
    sendText('Park this question');
    const dialog = within(await screen.findByRole('dialog', { name: 'Quick security check' }));
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => { (widgets[0]['error-callback'] as () => void)(); });
    expect(dialog.getByRole('status')).toHaveTextContent(/could not load/i);
    expect(window.turnstile.reset).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Retry check' }));
    await waitFor(() => expect(widgets).toHaveLength(2));
    expect(window.turnstile.remove).toHaveBeenCalledWith('widget-1');
    expect(composer()).toHaveValue('Park this question');
    act(() => {
      (widgets[1]['timeout-callback'] as () => void)();
      (widgets[0].callback as (token: string) => void)('stale');
      (widgets[0]['error-callback'] as () => void)();
    });
    expect(dialog.getByRole('status')).toHaveTextContent(/timed out/i);
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      (widgets[1].callback as (token: string) => void)('new');
      (widgets[1].callback as (token: string) => void)('duplicate');
    });
    expect(await screen.findByText('Resumed once')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls.map(([, options]) => options.captchaToken)).toEqual([undefined, 'new']);
    expect(apiMocks.sendMessage.mock.calls[1][1].turnId).toBe(apiMocks.sendMessage.mock.calls[0][1].turnId);
  });

  it('does not replace a newer draft from another tab when a delayed challenge returns', async () => {
    const user = 'guest_peer_draft';
    const key = 'chat_store:v5:' + user;
    let verify!: (token: string) => void;
    window.turnstile = {
      render: vi.fn((_selector, config) => { verify = config.callback as (token: string) => void; return 'widget'; }),
      reset: vi.fn(), remove: vi.fn(),
    };
    let challenge!: (reason: unknown) => void;
    apiMocks.sendMessage.mockReturnValueOnce(new Promise((_resolve, reject) => { challenge = reject; }))
      .mockResolvedValueOnce({ text: 'Verified reply', annotations: [] });
    const { unmount } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
    sendText('Original question');
    const id = apiMocks.sendMessage.mock.calls[0][1].conversationId;
    const remote = readStore(user);
    remote.conversations[id].draft = 'Other tab draft';
    remote.conversations[id].draftUpdatedAt = remote.conversations[id].draftUpdatedAt! + 1;
    const newValue = JSON.stringify(remote);
    localStorage.setItem(key, newValue);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })); });
    await act(async () => { challenge(new CaptchaRequiredError()); });
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledOnce());
    await act(async () => { verify('token'); });
    expect(await screen.findByText('Verified reply')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls[1][0]).toBe('Original question');
    unmount();
    expect(readStore(user).conversations[id].draft).toBe('Other tab draft');
  });

  it('can replace a rejected challenge immediately without accepting the previous widget again', async () => {
    const widgets: Array<Record<string, unknown>> = [];
    window.turnstile = {
      render: vi.fn((_selector, config) => { widgets.push(config); return 'widget-' + widgets.length; }),
      reset: vi.fn(), remove: vi.fn(),
    };
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError())
      .mockRejectedValueOnce(new CaptchaRequiredError())
      .mockResolvedValueOnce({ text: 'Verified once', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_two_checks" />);
    sendText('Initial question');
    await waitFor(() => expect(widgets).toHaveLength(1));
    const answer = (index: number, token: string) => (widgets[index].callback as (token: string) => void)(token);
    await act(async () => { answer(0, 'expired'); });
    await waitFor(() => expect(widgets).toHaveLength(2));
    await act(async () => { answer(0, 'stale'); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
    await act(async () => { answer(1, 'accepted'); });
    expect(await screen.findByText('Verified once')).toBeInTheDocument();
    expect(apiMocks.sendMessage.mock.calls.map(([, options]) => options.captchaToken))
      .toEqual([undefined, 'expired', 'accepted']);
    expect(messageParagraphs('Initial question')).toHaveLength(1);
  });

  it.each(['verified', 'cancelled', 'reloaded'])('keeps a newer draft separate from a delayed challenge when %s', async outcome => {
    const user = 'guest_captcha_draft';
    let options!: Record<string, unknown>;
    window.turnstile = {
      render: vi.fn((_selector, config) => { options = config; return 'widget'; }),
      reset: vi.fn(), remove: vi.fn(),
    };
    let challenge!: (reason: unknown) => void;
    apiMocks.sendMessage.mockReturnValueOnce(new Promise((_resolve, reject) => { challenge = reject; }))
      .mockResolvedValueOnce({ text: 'Verified reply', annotations: [] });
    const { unmount } = renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
    sendText('Original question');
    const chatId = apiMocks.sendMessage.mock.calls[0][1].conversationId;
    fireEvent.change(composer(), { target: { value: 'Separate follow-up' } });
    await act(async () => { challenge(new CaptchaRequiredError()); });
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledOnce());
    expect(composer()).toHaveValue('Separate follow-up');
    const callback = options.callback as (token: string) => void;
    if (outcome === 'verified') {
      await act(async () => {
        (options['expired-callback'] as () => void)();
        callback('valid-token');
        callback('duplicate-token');
      });
      expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
      expect(apiMocks.sendMessage).toHaveBeenLastCalledWith('Original question',
        expect.objectContaining({
          captchaToken: 'valid-token', conversationId: chatId,
          turnId: apiMocks.sendMessage.mock.calls[0][1].turnId,
        }));
      expect(await screen.findByText('Verified reply')).toBeInTheDocument();
      expect(messageParagraphs('Original question')).toHaveLength(1);
    } else if (outcome === 'cancelled') {
      fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
      await act(async () => { callback('stale'); });
      expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);
      expect(await screen.findByLabelText('Retry message')).toBeInTheDocument();
    }
    unmount();
    await act(async () => { callback('after-unmount'); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(outcome === 'verified' ? 2 : 1);
    const saved = readStore(user).conversations[chatId];
    expect(saved?.draft).toBe('Separate follow-up');
    const original = saved.messages.filter(row => row.rawContent === 'Original question');
    expect(original).toHaveLength(1);
    expect(original[0].status).toBe(outcome === 'verified' ? 'complete' : 'failed');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId={user} />);
    expect(composer()).toHaveValue('Separate follow-up');
  });

  it('recreates a timed-out Turnstile script on the next attempt', async () => {
    vi.useFakeTimers();
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError());
    vi.spyOn(console, 'error').mockImplementation(() => {});

    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_1" />);
    fireEvent.change(composer(), { target: { value: 'Guest question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await act(async () => { await Promise.resolve(); });

    const firstScript = document.querySelector('script[data-wf-turnstile]');
    expect(firstScript).not.toBeNull();

    // The script never loads; after 15s it is torn down for recreation.
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(document.querySelector('script[data-wf-turnstile]')).toBeNull();
    expect(screen.getByText('The security check could not load. Please retry.')).toBeInTheDocument();

    // Recreate the script without resubmitting the message.
    fireEvent.click(screen.getByRole('button', { name: 'Retry check' }));
    await act(async () => { await Promise.resolve(); });

    const secondScript = document.querySelector('script[data-wf-turnstile]');
    expect(secondScript).not.toBeNull();
    expect(secondScript).not.toBe(firstScript);
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Retry message')).toBeInTheDocument();
    expect(composer()).toHaveValue('Guest question');
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('citation rendering', () => {
  it('renders only validated http(s) citations as links', () => {
    renderThemed(
      <Message
        msg={{
          id: 'ai-1',
          role: 'ai',
          rawContent: 'Cited answer',
          timestamp: Date.now(),
          status: 'complete',
          annotations: [
            { type: 'url_citation', url: 'https://good.example/docs', title: 'Good source' },
            { type: 'url_citation', url: 'javascript:alert(1)', title: 'Evil source' },
            { type: 'file_citation', filename: 'guide.pdf' },
          ],
        }}
        userAvatar="/avatar.webp"
        userName="Member"
        onEdit={vi.fn()}
        onRegenerate={vi.fn()}
        onRetry={vi.fn()}
        isLastMessage
        isStreaming={false}
      />
    );

    const goodLink = screen.getByRole('link', { name: 'Good source' });
    expect(goodLink).toHaveAttribute('href', 'https://good.example/docs');
    expect(goodLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Evil source' })).not.toBeInTheDocument();
    expect(screen.getByText(/Evil source/)).toBeInTheDocument();
    expect(screen.getByText(/guide\.pdf/)).toBeInTheDocument();
  });

  it('renders streaming content as escaped plain text without markdown parsing', () => {
    renderThemed(
      <Message
        msg={{
          id: 'stream-1',
          role: 'ai',
          rawContent: '**not bold yet** <img src=x onerror=alert(1)>',
          timestamp: Date.now(),
          status: 'sending',
        }}
        userAvatar="/avatar.webp"
        userName="Member"
        onEdit={vi.fn()}
        onRegenerate={vi.fn()}
        onRetry={vi.fn()}
        isLastMessage
        isStreaming
      />
    );

    expect(screen.getByText(/\*\*not bold yet\*\*/)).toBeInTheDocument();
    expect(document.querySelector('.wf-streaming-plain')).not.toBeNull();
    expect(document.querySelector('.wf-streaming-plain img')).toBeNull();
    expect(document.querySelector('.wf-streaming-plain strong')).toBeNull();
  });

  const renderStreaming = (rawContent: string) => renderThemed(
    <Message
      msg={{ id: 'stream-x', role: 'ai', rawContent, timestamp: Date.now(), status: 'sending' }}
      userAvatar="/avatar.webp"
      userName="Member"
      onEdit={vi.fn()}
      onRegenerate={vi.fn()}
      onRetry={vi.fn()}
      isLastMessage
      isStreaming
    />
  );

  const view = (rawContent: string, streaming = true, id = 'growing') => (
    <>
      <Message msg={{ id, role: 'ai', rawContent, timestamp: 1 }}
        userAvatar="" userName="Member" onEdit={vi.fn()} onRegenerate={vi.fn()} onRetry={vi.fn()}
        isLastMessage isStreaming={streaming} />
    </>
  );

  it('keeps ordinary parentheticals stable across timer ticks and numbers real domains together', () => {
    vi.useFakeTimers();
    const initial = '### First\n\nUse Settings (if present) and check (1) and (2).\n\n### Second\n\n';
    const { rerender } = render(view(initial));
    const head = screen.getByText('Second');
    const prose = screen.getByText(/Use Settings/);
    const withSource = initial + 'First source (example.com).\n\nSecond source (example.org).\n\n';
    rerender(view(withSource));
    act(() => vi.advanceTimersByTime(160));
    expect(screen.getByText('Second')).toBe(head);
    expect(screen.getByText(/Use Settings/)).toBe(prose);
    const refs = document.querySelectorAll('.message-content sup');
    expect(refs).toHaveLength(2);
    expect(refs[1]).toHaveTextContent('2');
    rerender(view('### Changed\n\nReplacement (text).\n\n'));
    expect(screen.queryByText('Second')).toBeNull();
    expect(screen.getByText('Replacement (text).')).toBeVisible();
  });

  it('keeps formatted sections mounted while appending blocks and reconciles a changed prefix', () => {
    const first = '### Check the version\n\nOpen **Settings** and run `winver`.\n\n';
    const { rerender } = render(view(first));
    const heading = screen.getByRole('heading', { name: 'Check the version' });
    const bold = screen.getByText('Settings');
    rerender(view(first + '### Check updates\n\nKeep typing'));
    expect(screen.getByText('Check the version')).toBe(heading);
    expect(screen.getByText('Settings')).toBe(bold);
    expect(screen.getByText('Keep typing')).toBeInTheDocument();
    const replaced = '### Revised answer\n\n**Corrected**';
    rerender(view(replaced));
    expect(screen.queryByText('Check the version')).toBeNull();
    expect(screen.getByText('Revised answer')).toBeVisible();
    rerender(view(replaced, false));
    expect(screen.getByText('Corrected').tagName).toBe('STRONG');
    expect(document.querySelector('.wf-streaming-plain')).toBeNull();
  });

  it('shows complex additions immediately as inert text and refreshes them on a fixed schedule', () => {
    vi.useFakeTimers();
    const start = 'To begin\n\n- One\n- Two\n\n';
    const { rerender } = render(view(start));
    const table = start + 'Item | Count\n--- | ---\nDisk | 2\n\n';
    rerender(view(table));
    expect(document.querySelector('.wf-streaming-plain')).toHaveTextContent('Disk | 2');
    expect(document.querySelector('.message-content table')).toBeNull();
    act(() => vi.advanceTimersByTime(90));
    rerender(view(table + '<script>bad()</script>\n\n**Still typing**'));
    expect(document.querySelector('.wf-streaming-plain')).toHaveTextContent('<script>');
    act(() => vi.advanceTimersByTime(30));
    expect(document.querySelector('.message-content td')).toHaveTextContent('Disk');
    expect(document.querySelector('.message-content script')).toBeNull();
    expect(document.querySelector('.wf-streaming-plain')?.textContent).toBe('**Still typing**');
    rerender(view(table + 'New text\n\n'));
    rerender(view('A different reply.\n\n- New item\n\n', true, 'other'));
    act(() => vi.advanceTimersByTime(200));
    expect(document.querySelector('.message-content li')).toHaveTextContent('New item');
    expect(document.querySelector('.message-content table')).toBeNull();
  });

  it('reconciles references, citations, code and hostile markup even when the stream ends before the timer', () => {
    const prefix = '### Steps\n\nUse [this guide][ref] and (example.org).\n\n';
    const fence = '~~~txt\nline one\n\nline two\n~~~\n\n';
    const final = prefix + fence + '[ref]: https://example.net/guide\n\nRead (example.com).\n\n<img src=x onerror=bad()>';
    const { rerender, unmount } = render(view(prefix));
    rerender(view(prefix + fence));
    rerender(view(final, false));
    const content = () => document.querySelector('.message-content')!;
    expect(content().querySelector('a[href="https://example.net/guide"]')).toHaveTextContent('this guide');
    expect(content().querySelector('pre code')?.textContent).toContain('line one\n\nline two');
    expect(content().querySelector('.wf-code-actions button')).not.toBeNull();
    expect(content().querySelector('[onerror],script')).toBeNull();
    expect(content().querySelectorAll('sup')).toHaveLength(2);
    const reconciled = content().innerHTML;
    unmount();
    render(view(final, false));
    expect(content().innerHTML).toEqual(reconciled);
  });

  it('formats the completed blocks of a streaming answer', () => {
    renderStreaming('**Install updates**\n\n## Free up storage\n\npartial senten');

    // Everything before the last blank line is structurally settled.
    expect(document.querySelector('.message-content strong')?.textContent).toBe('Install updates');
    expect(document.querySelector('.message-content h2')?.textContent).toBe('Free up storage');
    // The unfinished tail is still inert text.
    expect(document.querySelector('.wf-streaming-plain')?.textContent).toContain('partial senten');
  });

  it('never renders an unterminated code fence as markup mid-stream', () => {
    renderStreaming('Run this:\n\n```bash\nsfc /scannow\n\nDISM /Online');

    // The fence is still open, so the boundary must stay before it.
    expect(document.querySelector('.message-content pre')).toBeNull();
    const tail = document.querySelector('.wf-streaming-plain')?.textContent ?? '';
    expect(tail).toContain('```bash');
    expect(tail).toContain('sfc /scannow');
  });

  it('keeps hostile markup inert in the unfinished tail', () => {
    renderStreaming('Some prose.\n\n<img src=x onerror=alert(1)> and <script>alert(1)</script>');

    expect(document.querySelector('.message-content img')).toBeNull();
    expect(document.querySelector('.message-content script')).toBeNull();
    expect(document.querySelector('.wf-streaming-plain')?.textContent).toContain('<img src=x');
  });

  it('closes a fence and formats it once the block completes', () => {
    renderStreaming('Run this:\n\n```bash\nsfc /scannow\n```\n\nNext');

    expect(document.querySelector('.message-content pre code')?.textContent).toContain('sfc /scannow');
    expect(document.querySelector('.wf-streaming-plain')?.textContent).toBe('Next');
  });
});
