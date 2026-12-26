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
import { NativeDialog } from '../components/NativeDialog';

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

  it('keeps waiting for a chat that is still closing its previous turn', async () => {
    vi.useFakeTimers();
    const busy = () => new APIError('Busy', { code: 'conversation_busy', status: 409, retryable: true, retryAfterMs: 2000 });
    apiMocks.sendMessage
      .mockRejectedValueOnce(new APIError('Network request failed', { code: 'network_error', retryable: true }))
      .mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy())
      .mockResolvedValueOnce({ text: 'Answered after the wait', annotations: [] });
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_busy" />);
    sendText('Sent right after Stop');
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(screen.getByText('Answered after the wait')).toBeInTheDocument();
    expect(new Set(apiMocks.sendMessage.mock.calls.map(call => call[1].turnId)).size).toBe(1);
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(4);
  });

  it('stops asking a chat that stays busy, and never repeats an unexplained failure', async () => {
    vi.useFakeTimers();
    apiMocks.sendMessage.mockRejectedValue(new APIError('Busy', { code: 'conversation_busy', status: 409, retryable: true, retryAfterMs: 2000 }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_busy_long" />);
    sendText('Never free');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(12);
    expect(screen.getByRole('alert')).toHaveTextContent('still finishing another operation');
    apiMocks.sendMessage.mockReset();
    apiMocks.sendMessage.mockRejectedValue(new APIError('Failed', { code: 'stream_proxy_error', status: 502, retryable: true }));
    sendText('Broken');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
    apiMocks.sendMessage.mockReset();
  });

  it('waits longer each time when a server says to try again at once', async () => {
    vi.useFakeTimers();
    apiMocks.sendMessage.mockRejectedValue(new APIError('Busy', { code: 'conversation_busy', status: 409, retryable: true, retryAfterMs: 0 }));
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_busy_zero" />);
    sendText('No wait named');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(apiMocks.sendMessage.mock.calls.length).toBeGreaterThan(5);
    expect(apiMocks.sendMessage.mock.calls.length).toBeLessThan(15);
    expect(screen.getByRole('alert')).toHaveTextContent('still finishing another operation');
    apiMocks.sendMessage.mockReset();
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

  it('sends the files of earlier messages with the history of a chat opened on another device', async () => {
    const attachments = [{ id: `att_${'a'.repeat(32)}`, name: 'setupact.log', mime: 'text/plain', size: 9 }];
    localStorage.setItem('chat_store:v5:member_files', JSON.stringify({
      version: 5, tombstones: {}, pendingServerDeletions: {}, trimmed: {},
      conversations: { conv_files: {
        id: 'conv_files', title: 'Setup log', createdAt: 1, updatedAt: 2, needsServerResync: true,
        messages: [
          { id: 'q1', role: 'user', rawContent: 'What is wrong here?', timestamp: 1, status: 'complete', attachments },
          { id: 'a1', role: 'ai', rawContent: 'Line 900 fails.', timestamp: 2, status: 'complete' },
        ],
      } },
    }));
    localStorage.setItem('current_conversation_id:v5:member_files', 'conv_files');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="member_files" />);
    await screen.findByText('Line 900 fails.');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'It is a driver.', annotations: [] });
    sendText('What does line 900 say?');
    await screen.findByText('It is a driver.');
    const options = apiMocks.sendMessage.mock.lastCall?.[1];
    expect(options).toMatchObject({ resetConversation: true, attachmentIds: [] });
    expect(options.history[0]).toEqual({ role: 'user', content: 'What is wrong here?', attachments });
  });

  it('sends and stores a pasted text without the characters the account refuses', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Try\u0000 this.', annotations: [] });
    sendText('No boot\u000bblue screen \u001b[31mERROR');
    await screen.findByText('Try this.');
    expect(apiMocks.sendMessage.mock.lastCall?.[0]).toBe('No boot\nblue screen [31mERROR');
    await waitFor(() => expect(apiMocks.upsertSavedConversation.mock.lastCall?.[0].messages.slice(-2)
      .map((message: { rawContent: string }) => message.rawContent))
      .toEqual(['No boot\nblue screen [31mERROR', 'Try this.']), { timeout: 4000 });
  });

  it('starts a branch over on the server at once, which has no conversation for it yet', async () => {
    apiMocks.getChatCapabilities.mockResolvedValue({ success: true, version: 1, features: { diagnostics: false, branches: true }, limits: {} });
    await bootWithExchange();
    apiMocks.forkConversation.mockImplementation(async ({ sourceConversationId }) => ({
      success: true, attachments: [], conversation: {
        ...apiMocks.upsertSavedConversation.mock.lastCall![0], id: `${sourceConversationId}_branch`, title: 'Branch',
        revision: 1, metadata_revision: 0, pinned_at: null, archived_at: null, created_at: Date.now(), updated_at: Date.now(),
      },
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Chat actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Branch to new chat' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Created an alternate approach/).length).toBeGreaterThan(0), { timeout: 4000 });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Another way', annotations: [] });
    sendText('Try another way');
    await screen.findByText('Another way');
    expect(apiMocks.sendMessage.mock.lastCall?.[1]).toMatchObject({ resetConversation: true });
  });
});

describe('menus and dialogs from the keyboard', () => {
  it.each(['Rename', 'Export conversation', 'Chat settings', 'Account data', 'Clear messages', 'Delete chat'])(
    'returns the focus to Chat actions after %s', async item => {
      await bootWithExchange();
      const button = screen.getByRole('button', { name: 'Chat actions' });
      fireEvent.click(button);
      fireEvent.click(await screen.findByRole('menuitem', { name: item }));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      await screen.findByRole('dialog');
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(button).toHaveFocus();
    });

  it('goes to the messages when nothing had the focus before the dialog', () => {
    const dialog = (open: boolean) => (
      <>
        <div role="region" className="chat-messages-container" tabIndex={0} />
        <NativeDialog open={open} aria-label="Security check"><button type="button">Cancel</button></NativeDialog>
      </>
    );
    const { rerender } = render(dialog(false));
    expect(document.body).toHaveFocus();
    rerender(dialog(true));
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    rerender(dialog(false));
    expect(screen.getByRole('region')).toHaveFocus();
  });

  it('moves through the message menu with the arrow keys', async () => {
    await bootWithExchange();
    const button = screen.getAllByRole('button', { name: 'Message actions' }).slice(-1)[0];
    fireEvent.click(button);
    const items = screen.getAllByRole('menuitem');
    expect(items.length).toBeGreaterThan(1);
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1], { key: 'Home' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});

describe('a question that was not sent', () => {
  it('is replaced when the same question is sent again', async () => {
    await bootWithExchange();
    const refused = new APIError('Refused', { status: 400, code: 'refused', retryable: false });
    apiMocks.sendMessage.mockRejectedValueOnce(refused);
    sendText('Second question');
    await screen.findByText(/Not sent/);
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    sendText('Second question');
    await screen.findByText('Second answer');
    expect(messageParagraphs('Second question')).toHaveLength(1);
    expect(screen.queryByText(/Not sent/)).not.toBeInTheDocument();
    expect(messageParagraphs('First answer')).toHaveLength(1);
  });

  it('stays when another question follows', async () => {
    await bootWithExchange();
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Refused', { status: 400, code: 'refused', retryable: false }));
    sendText('Second question');
    await screen.findByText(/Not sent/);
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Third answer', annotations: [] });
    sendText('Third question');
    await screen.findByText('Third answer');
    expect(messageParagraphs('Second question')).toHaveLength(1);
  });

  it('is reported at once when the wait would be long', async () => {
    await bootWithExchange();
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Busy', { status: 429, code: 'upstream_http_error', retryable: true, retryAfterMs: 900_000 }));
    sendText('Second question');
    await screen.findByText(/Not sent/);
    expect(apiMocks.sendMessage).toHaveBeenCalledTimes(2);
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
      // A browser starts the next phrase only once the one before it is final.
      act(() => this.onresult?.({
        results: phrases.map((transcript, at) => Object.assign([{ transcript }], { isFinal: at < phrases.length - 1 })),
      }));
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

  it('keeps what was typed between two spoken phrases', async () => {
    await begin('guest_dictation_typing');
    FakeRecognition.current.hear('error code');
    fireEvent.change(composer(), { target: { value: 'error code 0x80070057 ' } });
    // The browser finalizes the phrase it had already shown.
    FakeRecognition.current.hear('error code');
    expect(composer()).toHaveValue('error code 0x80070057 ');
    FakeRecognition.current.hear('error code', ' after the update');
    expect(composer()).toHaveValue('error code 0x80070057 after the update');
    act(() => FakeRecognition.current.onend?.());
    FakeRecognition.current.hear('on two computers');
    expect(composer()).toHaveValue('error code 0x80070057 after the update on two computers');
  });

  it('keeps the next phrase when an unfinished one arrived in parts', async () => {
    const recognition = await begin('guest_dictation_parts');
    const hear = (...results: Array<[string, boolean]>) => act(() => recognition.onresult?.({
      results: results.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })),
    }));
    hear(['the printer shows', false], [' error code', false]);
    fireEvent.change(composer(), { target: { value: 'the printer shows error code 0x80070057' } });
    hear(['the printer shows error code', true]);
    hear(['the printer shows error code', true], [' after the', false]);
    hear(['the printer shows error code', true], [' after the update', true]);
    expect(composer()).toHaveValue('the printer shows error code 0x80070057 after the update');
  });

  it.each<[string, Array<[string, boolean]>, string, Array<Array<[string, boolean]>>, string]>([
    ['in two parts', [['my printer', false], [' shows an error', false]], 'My printer shows an error',
      [[['my printer shows', false], [' an error', false]], [['my printer shows an error', true]]], 'My printer shows an error'],
    ['that splits afterwards', [['my printer', false]], 'My printer',
      [[['my', false], [' printer shows', false]], [['my printer shows', true]]], 'My printer'],
    ['after a finished one', [['hello', true], [' my printer', false], [' is off', false]], 'Hello my printer is off',
      [[['hello', true], [' my printer is', false], [' off', false]], [['hello', true], [' my printer is off', true]],
        [['hello', true], [' my printer is off', true], [' again', true]]], 'Hello my printer is off again'],
  ])('does not repeat words typed over during a phrase %s', async (_name, first, typed, later, expected) => {
    const recognition = await begin('guest_dictation_over');
    const hear = (results: Array<[string, boolean]>) => act(() => recognition.onresult?.({
      results: results.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })),
    }));
    hear(first);
    fireEvent.change(composer(), { target: { value: typed } });
    later.slice(0, 2).forEach(results => {
      hear(results);
      expect(composer()).toHaveValue(typed);
    });
    later.slice(2).forEach(hear);
    expect(composer()).toHaveValue(expected);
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

describe('retrying an earlier failed message', () => {
  const setup = async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Server error.', { status: 500, retryable: false }));
    sendText('Failed question');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    await screen.findByLabelText('Retry message');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Later answer', annotations: [] });
    sendText('Later question');
    await screen.findByText('Later answer');
  };
  const storedText = () => Object.values(readStore('42').conversations)[0].messages.map(message => message.rawContent);

  it('asks again at the end and keeps every later message', async () => {
    await setup();
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Answer at last', annotations: [] });
    fireEvent.click(screen.getByLabelText('Retry message'));
    await screen.findByText('Answer at last');
    const expected = ['Later question', 'Later answer', 'Failed question', 'Answer at last'];
    await waitFor(() => expect(storedText().slice(-4)).toEqual(expected));
    expect(storedText().filter(text => text === 'Failed question')).toHaveLength(1);
    expect(apiMocks.sendMessage.mock.lastCall?.[1]).toMatchObject({ resetConversation: true });
    await waitFor(() => expect(apiMocks.upsertSavedConversation.mock.lastCall?.[0].messages
      .map((message: { rawContent: string }) => message.rawContent).slice(-4)).toEqual(expected), { timeout: 4000 });
  });

  it('does not offer to resend it when something else goes wrong', async () => {
    await setup();
    apiMocks.playTTS.mockRejectedValueOnce(new Error('no audio'));
    const answers = screen.getAllByRole('article', { name: /WindowsForum|AI/ });
    fireEvent.click(within(answers[answers.length - 1]).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Read aloud' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read aloud');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByLabelText('Retry message')).toBeInTheDocument();
  });
});

describe('a Retry that comes to nothing', () => {
  it.each(['fails', 'is stopped', 'is cut off by a reload'])('keeps what another tab added meanwhile when it %s', async how => {
    await bootWithExchange('42');
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Server error.', { status: 500, retryable: false }));
    sendText('Failed question');
    const retry = await screen.findByLabelText('Retry message');
    let fail!: (error: Error) => void;
    apiMocks.sendMessage.mockImplementationOnce((_message: string, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      fail = reject;
      options.signal.addEventListener('abort', () => reject(new StreamCancelledError('cancelled', '')), { once: true });
    }));
    fireEvent.click(retry);
    await screen.findByLabelText('Stop generation');
    await waitFor(() => expect(Object.values(readStore('42').conversations)[0].messages.some(message => message.status === 'failed')).toBe(false));
    const key = 'chat_store:v5:42';
    const store = readStore('42');
    const chat = Object.values(store.conversations)[0];
    const later = Date.now() + 1000;
    chat.messages.push({ id: 'msg_other_tab', role: 'user', rawContent: 'Asked in the other tab', timestamp: later, status: 'complete' });
    chat.updatedAt = later;
    const newValue = JSON.stringify(store);
    localStorage.setItem(key, newValue);
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })); });
    await screen.findByText('Asked in the other tab');
    if (how === 'fails') await act(async () => { fail(new APIError('Server error.', { status: 500, retryable: false })); });
    else if (how === 'is stopped') fireEvent.click(screen.getByLabelText('Stop generation'));
    else fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(texts()).toEqual(['First question', 'First answer', 'Failed question', 'Asked in the other tab']));
    expect(Object.values(readStore('42').conversations)[0].messages.filter(message => message.status === 'failed')).toHaveLength(1);
  });
  const texts = () => Object.values(readStore('42').conversations)[0].messages.slice(-4).map(message => message.rawContent)
    .filter(text => !text.startsWith('Hello') && !text.startsWith('Welcome'));
});

describe('the name of a chat', () => {
  const rename = async (from: string, to: string) => {
    fireEvent.click(await screen.findByLabelText('Actions for ' + from));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const box = within(await screen.findByRole('dialog')).getByRole('textbox');
    fireEvent.change(box, { target: { value: to } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };
  const names = (user: string) => Object.values(readStore(user).conversations).map(chat => chat.title);

  it('stays when it was given before the first question', async () => {
    await bootWithExchange('guest_named');
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    await rename('New Chat', 'Printer project');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    sendText('Why is it offline?');
    await screen.findByText('Second answer');
    await waitFor(() => expect(names('guest_named').sort()).toEqual(['First question', 'Printer project']));
  });

  it('stays when the first question failed and is sent again', async () => {
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="guest_named_retry" />);
    await screen.findByPlaceholderText(/Describe the problem|Reply/);
    apiMocks.sendMessage.mockRejectedValueOnce(new APIError('Server error.', { status: 500, retryable: false }));
    sendText('Failed question');
    const retry = await screen.findByLabelText('Retry message');
    await rename('Failed question', 'Printer project');
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Answer at last', annotations: [] });
    fireEvent.click(retry);
    await screen.findByText('Answer at last');
    await waitFor(() => expect(names('guest_named_retry')).toEqual(['Printer project']));
  });

  it('stays when the first question needs a security check', async () => {
    let solved!: (token: string) => void;
    window.turnstile = { render: vi.fn((_selector, config) => { solved = config.callback; return 'widget-named'; }), reset: vi.fn(), remove: vi.fn() };
    await bootWithExchange('guest_named_check');
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    await rename('New Chat', 'Printer project');
    apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError())
      .mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    sendText('Why is it offline?');
    await waitFor(() => expect(solved).toBeTypeOf('function'));
    await act(async () => { solved('token'); });
    await screen.findByText('Second answer');
    await waitFor(() => expect(names('guest_named_check').sort()).toEqual(['First question', 'Printer project']));
  });

  it.each([false, true])('follows an edited first question (security check: %s)', async check => {
    let solved!: (token: string) => void;
    window.turnstile = { render: vi.fn((_selector, config) => { solved = config.callback; return 'widget-edit'; }), reset: vi.fn(), remove: vi.fn() };
    await bootWithExchange('guest_named_edit');
    fireEvent.click(within(screen.getByRole('article', { name: 'Member message' })).getByRole('button', { name: 'Message actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit message' }));
    fireEvent.change(screen.getByLabelText('Edit message'), { target: { value: 'A better question' } });
    if (check) apiMocks.sendMessage.mockRejectedValueOnce(new CaptchaRequiredError());
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    if (check) {
      await waitFor(() => expect(solved).toBeTypeOf('function'));
      await act(async () => { solved('token'); });
    }
    await screen.findByText('Second answer');
    await waitFor(() => expect(names('guest_named_edit')).toContain('A better question'));
  });
});

describe('an answer that is being written', () => {
  type Options = { onChunk: (text: string, annotations: []) => void; onActivity: (steps: { id: string; label: string; state: string }[]) => void };
  const begin = async () => {
    await bootWithExchange('42');
    let finish!: () => void;
    apiMocks.sendMessage.mockImplementationOnce((_content: string, options: Options) => {
      options.onActivity([{ id: 'a', label: 'Searching WindowsForum', state: 'done' }]);
      options.onChunk('First half', []);
      return new Promise(resolve => { finish = () => resolve({ text: 'First half and the rest', annotations: [] }); });
    });
    sendText('Second question');
    const row = (await screen.findByText('First half')).closest('article')!.id;
    return { row, finish: () => act(async () => { finish(); }) };
  };
  const rows = () => Object.values(readStore('42').conversations)[0].messages.map(message => 'wf-message-' + message.id);

  // The reader's place in the chat is kept under the name of the row.
  it('keeps the name of its row when it is finished', async () => {
    const { row, finish } = await begin();
    await finish();
    expect((await screen.findByText('First half and the rest')).closest('article')!.id).toBe(row);
    await waitFor(() => expect(rows().slice(-1)).toEqual([row]));
  });

  it.each(['stopped', 'cut off by a reload'])('keeps the name of its row when it is %s', async how => {
    const { row } = await begin();
    if (how === 'stopped') fireEvent.click(screen.getByLabelText('Stop generation'));
    else fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(rows().slice(-1)).toEqual([row]));
  });

  it('leaves the list of steps open when it is finished', async () => {
    const { finish } = await begin();
    const steps = () => screen.getByRole('button', { name: /1 step/ });
    fireEvent.click(steps());
    expect(steps()).toHaveAttribute('aria-expanded', 'true');
    await finish();
    await screen.findByText('First half and the rest');
    expect(steps()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(steps());
    expect(steps()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('leaving the page during an answer', () => {
  it.each([
    ['before any text', '', '_Generation stopped._'],
    ['part way through', 'First half', 'First half\n\n_Generation stopped._'],
  ])('keeps the question answerable when the tab closes %s', async (_name, partial, expected) => {
    await bootWithExchange('42');
    apiMocks.sendMessage.mockImplementationOnce((_content: string, options: { onChunk: (text: string, annotations: []) => void }) => {
      if (partial) options.onChunk(partial, []);
      return new Promise(() => {});
    });
    sendText('Unanswered question');
    await screen.findByLabelText('Stop generation');
    fireEvent(window, new Event('pagehide'));
    const stored = Object.values(readStore('42').conversations)[0];
    expect(stored.messages.slice(-2).map(message => [message.rawContent.trim(), message.status])).toEqual([
      ['Unanswered question', 'complete'], [expected, 'stopped'],
    ]);
    expect(stored.needsServerResync).toBe(true);
  });

  it('replaces that marker when the page comes back and the answer finishes', async () => {
    await bootWithExchange('42');
    let finish!: () => void;
    apiMocks.sendMessage.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ text: 'Whole answer', annotations: [] });
    }));
    sendText('Second question');
    await screen.findByLabelText('Stop generation');
    fireEvent(window, new Event('pagehide'));
    await act(async () => { finish(); });
    await screen.findByText('Whole answer');
    await waitFor(() => expect(Object.values(readStore('42').conversations)[0].messages.map(message => message.rawContent).slice(-2))
      .toEqual(['Second question', 'Whole answer']));
  });
});

describe('one chat on two devices', () => {
  const row = (id: string, role: 'user' | 'ai', rawContent: string, timestamp: number) => ({ id, role, rawContent, timestamp, status: 'complete' });
  const original = [row('q1', 'user', 'First question', 2_000), row('a1', 'ai', 'First answer', 3_000)];
  const phone = [row('q2', 'user', 'Asked on the phone', 3_900), row('a2', 'ai', 'Answered on the phone', 4_000)];
  const record = (overrides: Record<string, unknown> = {}) => ({
    id: 'conv_shared', title: 'Shared chat', revision: 3, metadata_revision: 0, pinned_at: null, archived_at: null,
    created_at: 1_000, updated_at: 3_000, messages: original, ...overrides,
  });
  const account = (saved: ReturnType<typeof record>) => {
    const { messages, ...summary } = saved;
    apiMocks.listSavedConversations.mockResolvedValue({ success: true, next_cursor: null, conversations: [{ ...summary, message_count: messages.length }] });
    apiMocks.getSavedConversation.mockResolvedValue({ success: true, conversation: saved });
  };
  const device = (overrides: Record<string, unknown>) => {
    localStorage.setItem('chat_store:v5:42', JSON.stringify({ version: 5, tombstones: {}, pendingServerDeletions: {}, conversations: { conv_shared: {
      id: 'conv_shared', title: 'Shared chat', createdAt: 1_000, updatedAt: 3_000, metadataRevision: 0, cloudRevision: 3,
      cloudUpdatedAt: 3_000, cloudSyncedLocalUpdatedAt: 3_000, messages: original, ...overrides,
    } } }));
    localStorage.setItem('current_conversation_id:v5:42', 'conv_shared');
  };
  const open = () => renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Member" userId="42" />);
  const synced = () => screen.findByLabelText(/History status: Synced/, undefined, { timeout: 4000 });
  const uploads = () => apiMocks.upsertSavedConversation.mock.calls.map(([draft, revision]) => ({
    revision, title: draft.title, messages: draft.messages.map((message: { id: string }) => message.id),
  }));

  it('shows and keeps the other device\'s messages when this clock runs fast', async () => {
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, ...phone] }));
    device({ updatedAt: 5_000, cloudSyncedLocalUpdatedAt: 5_000 });
    open();
    expect(await screen.findByText('Answered on the phone')).toBeInTheDocument();
    await synced();
    expect(readStore('42').conversations.conv_shared.messages.map(message => message.id)).toEqual(['q1', 'a1', 'q2', 'a2']);
    expect(uploads()).toEqual([]);
  });

  it('keeps a follow-up that was not saved when this clock runs slow', async () => {
    account(record());
    device({ updatedAt: 2_500, cloudSyncedLocalUpdatedAt: 2_000, messages: [...original, row('local', 'user', 'Not saved yet', 2_500)] });
    open();
    await waitFor(() => expect(uploads()).toEqual([{ revision: 3, title: 'Shared chat', messages: ['q1', 'a1', 'local'] }]), { timeout: 4000 });
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
  });

  it.each([[2_500, 'slow'], [9_000, 'fast']])('combines messages added on both (local time %i, %s clock)', async updatedAt => {
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, ...phone] }));
    device({ updatedAt, cloudSyncedLocalUpdatedAt: 2_000, messages: [...original, row('local', 'user', 'Not saved yet', updatedAt)] });
    open();
    expect(await screen.findByText('Answered on the phone')).toBeInTheDocument();
    expect(screen.getByText('Not saved yet')).toBeInTheDocument();
    await waitFor(() => expect(uploads()).toEqual([{ revision: 4, title: 'Shared chat', messages: ['q1', 'a1', 'q2', 'a2', 'local'] }]), { timeout: 4000 });
  });

  it('does not bring back a failed message that was resent here', async () => {
    const failed = { ...row('failed', 'user', 'Try this', 2_900), status: 'failed' };
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, failed, ...phone] }));
    device({ updatedAt: 5_000, messages: [...original, row('resent', 'user', 'Try this', 5_000)] });
    open();
    await waitFor(() => expect(uploads().map(upload => upload.messages)).toEqual([['q1', 'a1', 'q2', 'a2', 'resent']]), { timeout: 4000 });
  });

  it('keeps a question that failed on the other device, also when it is older than this copy', async () => {
    const failed = { ...row('failed', 'user', 'My long question from the phone', 2_900), status: 'failed' };
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, failed] }));
    device({ updatedAt: 5_000, messages: [...original, row('local', 'user', 'Another question', 5_000)] });
    open();
    await waitFor(() => expect(uploads().map(upload => upload.messages)).toEqual([['q1', 'a1', 'failed', 'local']]), { timeout: 4000 });
    expect(screen.getByText('My long question from the phone')).toBeInTheDocument();
  });

  it.each([
    ['the other device', { title: 'Shared chat' }, 'Renamed on the phone', 'Renamed on the phone'],
    ['this device', { title: 'Renamed here' }, 'Shared chat', 'Renamed here'],
  ])('keeps the name given on %s, whatever the clocks say', async (_name, local, saved, expected) => {
    for (const updatedAt of [2_500, 9_000]) {
      apiMocks.upsertSavedConversation.mockClear();
      account(record({ revision: 4, updated_at: 4_000, title: saved, messages: [...original, ...phone] }));
      device({ updatedAt, cloudSyncedLocalUpdatedAt: 2_000, cloudTitle: 'Shared chat', ...local,
        messages: [...original, row('local', 'user', 'Not saved yet', updatedAt)] });
      open();
      await waitFor(() => expect(uploads().map(upload => upload.title)).toEqual([expected]), { timeout: 4000 });
      cleanup();
    }
  });

  it('keeps a name the other device gave while this window stayed open', async () => {
    account(record());
    open();
    await screen.findByText('First answer');
    await synced();
    account(record({ revision: 4, updated_at: 4_000, title: 'Renamed on the phone' }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', { status: 409, code: 'revision_conflict' }));
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'Second answer', annotations: [] });
    sendText('Second question');
    await screen.findByText('Second answer');
    await waitFor(() => expect(uploads().map(upload => upload.title)).toEqual(['Shared chat', 'Renamed on the phone']), { timeout: 5000 });
  }, 12_000);

  it('does not bring back a failed message that was resent from the other device', async () => {
    const failed = { ...row('failed', 'user', 'Try this', 2_900), status: 'failed' };
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, row('resent', 'user', 'Try this', 3_900), phone[1]] }));
    device({ updatedAt: 9_000, cloudSyncedLocalUpdatedAt: 3_000, messages: [...original, failed, row('local', 'user', 'Not saved yet', 9_000)] });
    open();
    await waitFor(() => expect(uploads().map(upload => upload.messages)).toEqual([['q1', 'a1', 'resent', 'a2', 'local']]), { timeout: 4000 });
  });

  it('takes over the copy another tab saved when neither is newer, so the tabs do not answer each other forever', async () => {
    account(record());
    device({});
    open();
    await synced();
    const other = readStore('42');
    other.conversations.conv_shared.needsServerResync = true;
    const saved = JSON.stringify(other);
    localStorage.setItem('chat_store:v5:42', saved);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'chat_store:v5:42', newValue: saved })); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    expect(readStore('42').conversations.conv_shared.needsServerResync).toBe(true);
    expect(write.mock.calls.filter(([key]) => key === 'chat_store:v5:42').length).toBeLessThan(2);
    write.mockRestore();
  });

  it.each([
    ['failed on both devices', { ...row('theirs', 'user', 'Try this', 2_950), status: 'failed' }, 2_900, ['theirs']],
    ['was answered there earlier', row('theirs', 'user', 'Try this', 3_500), 8_900, ['theirs', 'mine']],
  ])('keeps a failed question that %s once', async (_name, theirs, failedAt, kept) => {
    const failed = { ...row('mine', 'user', 'Try this', failedAt), status: 'failed' };
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, theirs] }));
    device({ updatedAt: 9_000, cloudSyncedLocalUpdatedAt: 3_000, messages: [...original, failed] });
    open();
    await waitFor(() => expect(readStore('42').conversations.conv_shared.messages.map(message => message.id)).toEqual(['q1', 'a1', ...kept]), { timeout: 4000 });
    expect(readStore('42').conversations.conv_shared.messages.slice(-1)[0]).toMatchObject({ rawContent: 'Try this', status: 'failed' });
  });

  it('keeps a message that has only just failed here, also when this clock runs slow', async () => {
    const failed = { ...row('failed', 'user', 'Only here', 2_500), status: 'failed' };
    account(record({ revision: 4, updated_at: 4_000, messages: [...original, ...phone] }));
    device({ updatedAt: 2_600, cloudSyncedLocalUpdatedAt: 2_000, messages: [...original, failed] });
    open();
    await waitFor(() => expect(uploads().map(upload => upload.messages)).toEqual([['q1', 'a1', 'q2', 'a2', 'failed']]), { timeout: 4000 });
  });

  it('does not take a save of its own as proof for the copy that another tab wrote meanwhile', async () => {
    // This tab sends both questions. Before the account answers, the other tab, which has
    // not seen the phone's question, finishes an answer and its newer copy arrives here.
    const now = Date.now();
    const desktop = [row('q3', 'user', 'Asked on the desktop', now - 2_000)];
    account(record({ revision: 4, updated_at: now - 5_000, messages: [...original, ...phone] }));
    device({ updatedAt: now - 2_000, messages: [...original, ...desktop] });
    const save = apiMocks.upsertSavedConversation.getMockImplementation()!;
    let accept!: () => void;
    apiMocks.upsertSavedConversation.mockImplementationOnce((...args: unknown[]) => new Promise(resolve => { accept = () => resolve(save(...args)); }));
    open();
    await waitFor(() => expect(uploads()).toEqual([{ revision: 4, title: 'Shared chat', messages: ['q1', 'a1', 'q2', 'a2', 'q3'] }]), { timeout: 4000 });
    account(record({ revision: 5, updated_at: now, messages: [...original, ...phone, ...desktop] }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', { status: 409, code: 'revision_conflict' }));
    const store = readStore('42');
    Object.assign(store.conversations.conv_shared, {
      cloudRevision: 3, updatedAt: now + 1_000, messages: [...original, ...desktop, row('a3', 'ai', 'Answered on the desktop', now)],
    });
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'chat_store:v5:42', newValue: JSON.stringify(store) })); });
    await act(async () => { accept(); });
    await waitFor(() => expect(uploads().slice(-1)[0].messages).toEqual(['q1', 'a1', 'q2', 'a2', 'q3', 'a3']), { timeout: 6000 });
    expect(await screen.findByText('Answered on the phone')).toBeInTheDocument();
    expect(screen.getByText('Answered on the desktop')).toBeInTheDocument();
  }, 12_000);

  it('reconciles another tab’s different transcript even when both saves start from the same revision', async () => {
    const now = Date.now();
    const desktop = row('desktop', 'user', 'Asked on this tab', now - 1_000);
    account(record());
    device({ updatedAt: now - 1_000, messages: [...original, desktop] });
    const save = apiMocks.upsertSavedConversation.getMockImplementation()!;
    let acceptFirst!: () => void;
    apiMocks.upsertSavedConversation.mockImplementationOnce((...args: unknown[]) => new Promise(resolve => {
      acceptFirst = () => resolve(save(...args));
    }));
    open();
    await waitFor(() => expect(uploads()).toEqual([{ revision: 3, title: 'Shared chat', messages: ['q1', 'a1', 'desktop'] }]));

    account(record({ revision: 4, updated_at: now, messages: [...original, desktop] }));
    const other = readStore('42');
    Object.assign(other.conversations.conv_shared, {
      cloudRevision: 3, updatedAt: now + 1_000, messages: [...original, ...phone],
    });
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'chat_store:v5:42', newValue: JSON.stringify(other) })); });
    expect(await screen.findByText('Answered on the phone')).toBeInTheDocument();
    apiMocks.upsertSavedConversation.mockImplementationOnce((draft, revision) => revision === 3
      ? Promise.reject(new APIError('changed', { status: 409, code: 'revision_conflict' })) : save(draft, revision));
    await act(async () => { acceptFirst(); });

    await waitFor(() => expect(uploads().slice(1)).toEqual([
      { revision: 3, title: 'Shared chat', messages: ['q1', 'a1', 'q2', 'a2'] },
      { revision: 4, title: 'Shared chat', messages: ['q1', 'a1', 'desktop', 'q2', 'a2'] },
    ]), { timeout: 6000 });
  }, 12_000);

  it('keeps an unrelated local transcript recoverable without overwriting the account', async () => {
    account(record({ revision: 4, updated_at: 4_000, messages: phone }));
    device({ updatedAt: 5_000, messages: [row('local', 'user', 'Only saved here', 5_000)] });
    open();
    expect(await screen.findByText('Only saved here')).toBeInTheDocument();
    await waitFor(() => expect(readStore('42').conversations.conv_shared).toMatchObject({
      cloudRevision: 3, saveIssue: { code: 'save_mismatch', updatedAt: 5_000 },
    }));
    expect(uploads()).toEqual([]);
  });

  it('does not bring back an answer that was replaced while its save was on the way', async () => {
    const now = Date.now();
    account(record());
    device({ updatedAt: now - 2_000, messages: [...original, row('q3', 'user', 'Second question', now - 3_000), row('a3', 'ai', 'Old answer', now - 2_000)] });
    const save = apiMocks.upsertSavedConversation.getMockImplementation()!;
    let accept!: () => void;
    apiMocks.upsertSavedConversation.mockImplementationOnce((...args: unknown[]) => new Promise(resolve => { accept = () => resolve(save(...args)); }));
    open();
    await waitFor(() => expect(uploads()).toHaveLength(1), { timeout: 4000 });
    apiMocks.sendMessage.mockResolvedValueOnce({ text: 'New answer', annotations: [] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Regenerate response' }).slice(-1)[0]);
    await screen.findByText('New answer');
    await act(async () => { accept(); });
    await waitFor(() => expect(uploads()).toHaveLength(2), { timeout: 4000 });
    expect(uploads()[1].revision).toBe(4);
    expect(uploads()[1].messages).not.toContain('a3');
    await synced();
    expect(screen.queryByText('Old answer')).toBeNull();
  }, 12_000);

  it('keeps messages the other device added after this window last refreshed', async () => {
    const now = Date.now();
    account(record({ updated_at: now - 60_000 }));
    open();
    await screen.findByText('First answer');
    await synced();
    account(record({ revision: 4, updated_at: now - 5_000, messages: [...original, ...phone] }));
    apiMocks.upsertSavedConversation.mockRejectedValueOnce(new APIError('changed', { status: 409, code: 'revision_conflict' }));
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Chat name'), { target: { value: 'New name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(uploads()).toEqual([
      { revision: 3, title: 'New name', messages: ['q1', 'a1'] },
      { revision: 4, title: 'New name', messages: ['q1', 'a1', 'q2', 'a2'] },
    ]), { timeout: 5000 });
    expect(await screen.findByText('Answered on the phone')).toBeInTheDocument();
    await waitFor(() => expect(readStore('42').conversations.conv_shared).toMatchObject({ title: 'New name', cloudRevision: 5 }));
    await synced();
    expect(uploads()).toHaveLength(2);
  }, 12_000);
});

describe('a draft typed just before the tab is hidden', () => {
  it('is still in the message box after opening another chat', async () => {
    const chat = (id: string, title: string, updatedAt: number) => ({ id, title, createdAt: 1_000, updatedAt,
      messages: [{ id: `answer_${id}`, role: 'ai', rawContent: `Answer in ${title}`, timestamp: updatedAt, status: 'complete' }] });
    localStorage.setItem('chat_store:v5:guest_draft', JSON.stringify({ version: 5, tombstones: {}, pendingServerDeletions: {},
      conversations: { conv_a: chat('conv_a', 'Chat A', 2_000), conv_b: chat('conv_b', 'Chat B', 1_900) } }));
    localStorage.setItem('current_conversation_id:v5:guest_draft', 'conv_a');
    renderThemed(<ChatWindow userAvatar="/avatar.webp" userName="Guest" userId="guest_draft" />);
    await screen.findByText('Answer in Chat A');
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    fireEvent.change(composer(), { target: { value: 'Half a question' } });
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(readStore('guest_draft').conversations.conv_a.draft).toBe('Half a question');
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    fireEvent.click(screen.getAllByRole('button', { name: /Chat B/ })[0]);
    await screen.findByText('Answer in Chat B');
    fireEvent.click(screen.getAllByRole('button', { name: /Chat A/ })[0]);
    await screen.findByText('Answer in Chat A');
    expect(composer()).toHaveValue('Half a question');
    visibility.mockRestore();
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
    const unformatted = Array.from(document.querySelectorAll('.wf-streaming-plain'), block => block.textContent);
    // One element per block, spaced like the formatted ones: drawing the blank
    // lines made the answer shrink each time a paragraph was formatted.
    expect(unformatted[unformatted.length - 2]).toBe('<script>bad()</script>');
    expect(unformatted[unformatted.length - 1]).toBe('**Still typing**');
    expect(unformatted.join('')).not.toMatch(/^\n|\n$/);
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
