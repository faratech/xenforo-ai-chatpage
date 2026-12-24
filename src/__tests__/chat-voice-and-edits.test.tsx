import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getChatCapabilities: vi.fn(),
  getUsage: vi.fn(),
  listSavedConversations: vi.fn(),
  forkConversation: vi.fn(),
  sendMessage: vi.fn(),
  submitChatFeedback: vi.fn(),
}));
const audio = vi.hoisted(() => ({ playTTS: vi.fn(), stop: vi.fn(), setMuted: vi.fn() }));

vi.mock('../services/api', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return { ...actual, ChatAPI: { ...actual.ChatAPI, ...api } };
});
vi.mock('../services/speech', () => ({ AudioService: audio }));
vi.mock('../services/telemetry', async importOriginal => ({
  ...await importOriginal<typeof import('../services/telemetry')>(),
  reportChatLifecycle: vi.fn(),
  reportClientEvent: vi.fn(),
}));

import { APIError } from '../services/api';
import { ChatWindow } from '../components/ChatWindow';
// The page loads this one later. Doing that inside the first test takes too long on a busy machine.
import '../components/Message';

const values = new Map<string, string>();
const storage = {
  get length() { return values.size; },
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => { values.delete(key); },
  setItem: (key: string, value: string) => { values.set(key, String(value)); },
};
const loadedElements = vi.fn();
const limits = {
  max_attachments: 4, max_image_bytes: 8388608, max_text_file_bytes: 1048576,
  max_total_text_bytes: 131072, max_total_image_bytes: 10485760,
};

beforeEach(() => {
  values.clear();
  vi.stubGlobal('localStorage', storage);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo;
  vi.stubGlobal('scrollTo', vi.fn());
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(loadedElements);
  window.history.replaceState(null, '', '/');
  Object.values(api).forEach(mock => mock.mockReset());
  Object.values(audio).forEach(mock => mock.mockReset());
  audio.playTTS.mockResolvedValue(undefined);
  api.getUsage.mockResolvedValue({ logged_in: true, used: 1, limit: 10 });
  api.getChatCapabilities.mockResolvedValue({ success: true, version: 1, features: { diagnostics: true, branches: true }, limits });
  api.sendMessage.mockResolvedValue({ text: 'Second answer', annotations: [] });
  api.listSavedConversations.mockResolvedValue({
    success: true,
    next_cursor: null,
    conversations: [{
      id: 'conv_one', title: 'First chat', revision: 3, metadata_revision: 0, message_count: 2,
      pinned_at: null, archived_at: null, created_at: 1000, updated_at: 9_000_000,
    }],
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = async (user: string, { question = {}, chats = 1, muted = true } = {}) => {
  const conversations: Record<string, unknown> = {
    conv_one: {
      id: 'conv_one', title: 'First chat', createdAt: 1000, updatedAt: 9_000_000,
      messages: [
        { id: 'q', role: 'user', rawContent: 'Original question', timestamp: 1500, ...question },
        { id: 'a', role: 'ai', rawContent: 'Original answer', timestamp: 2000, responseId: 'resp_1', turnId: 'turn_1' },
      ],
      cloudRevision: 3, cloudSyncedLocalUpdatedAt: 9_000_000, metadataRevision: 0,
    },
  };
  for (let index = 1; index < chats; index += 1) {
    conversations[`conv_x${index}`] = {
      id: `conv_x${index}`, title: `Chat ${index}`, createdAt: 1000, updatedAt: 2000 + index,
      messages: [{ id: `m${index}`, role: 'user', rawContent: `Topic ${index}`, timestamp: 1500 }],
    };
  }
  storage.setItem(`chat_store:v5:${user}`, JSON.stringify({ version: 5, conversations, tombstones: {}, pendingServerDeletions: {}, trimmed: {} }));
  storage.setItem(`current_conversation_id:v5:${user}`, 'conv_one');
  storage.setItem(`chat_mute:v1:${user}`, String(muted));
  render(<ChatWindow userAvatar="/a.webp" userName="Reader" userId={user} />);
  await screen.findByText('Original answer');
  await waitFor(() => expect(api.getChatCapabilities).toHaveBeenCalled());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
};
const choose = async (text: string, item: string) => {
  const article = screen.getByText(text).closest('article') as HTMLElement;
  fireEvent.click(await within(article).findByRole('button', { name: 'Message actions' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const ask = async (text: string) => {
  fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  await screen.findByText('Second answer');
};

describe('reading aloud', () => {
  // First in this file on purpose: the element is made once per page.
  it('loads one audio element during the tap and plays every answer with it', async () => {
    await open('guest_tap', { muted: false });
    expect(loadedElements).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Type your message'), { target: { value: 'Next question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    // Before anything is awaited: Safari forgets the tap long before the speech arrives.
    expect(loadedElements).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(audio.playTTS).toHaveBeenCalledWith('Second answer', expect.any(HTMLAudioElement)));
    await choose('Original answer', 'Read aloud');
    await waitFor(() => expect(audio.playTTS).toHaveBeenCalledTimes(2));
    expect(audio.playTTS.mock.calls[1][1]).toBe(audio.playTTS.mock.calls[0][1]);
    expect(loadedElements).toHaveBeenCalledTimes(1);
  });

  it('reads one answer without switching on reading for later ones', async () => {
    await open('guest_once');
    await choose('Original answer', 'Read aloud');
    await waitFor(() => expect(audio.playTTS).toHaveBeenCalledTimes(1));
    await ask('Next question');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(audio.playTTS).toHaveBeenCalledTimes(1);
    expect(storage.getItem('chat_mute:v1:guest_once')).toBe('true');
  });

  it('says so when an answer could not be read automatically', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await open('guest_silent', { muted: false });
    audio.playTTS.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));
    await ask('Next question');
    expect(await screen.findByText(/could not be read aloud/)).toBeInTheDocument();
  });

  it('stops when a new chat is started', async () => {
    await open('guest_new');
    audio.playTTS.mockReturnValue(new Promise(() => {}));
    await choose('Original answer', 'Read aloud');
    await waitFor(() => expect(audio.playTTS).toHaveBeenCalled());
    audio.stop.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    expect(audio.stop).toHaveBeenCalled();
  });

  it('does not start after a stop that came while the speech code was loading', async () => {
    await open('guest_slow');
    const article = screen.getByText('Original answer').closest('article') as HTMLElement;
    fireEvent.click(await within(article).findByRole('button', { name: 'Message actions' }));
    const item = await screen.findByRole('menuitem', { name: 'Read aloud' });
    // Both clicks before anything is awaited.
    fireEvent.click(item);
    fireEvent.click(screen.getAllByRole('button', { name: /New chat/i })[0]);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(audio.playTTS).not.toHaveBeenCalled();
  });
});

describe('a guest whose security check has expired', () => {
  const refused = () => new APIError('Verification required', { status: 403, code: 'captcha_required', retryable: false });

  it('is told how to use Read aloud again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await open('guest_voice');
    audio.playTTS.mockRejectedValue(refused());
    await choose('Original answer', 'Read aloud');
    expect(await screen.findByText(/complete the security check/)).toBeInTheDocument();
  });

  it('is told how to send feedback again', async () => {
    await open('guest_rating');
    api.submitChatFeedback.mockRejectedValue(refused());
    fireEvent.click(await screen.findByRole('button', { name: 'Helpful' }));
    expect(await screen.findByText(/complete the security check/)).toBeInTheDocument();
  });
});

describe('an edit that goes into a new branch', () => {
  const edit = async () => {
    await choose('Original question', 'Edit message');
    fireEvent.change(screen.getByLabelText('Edit message'), { target: { value: 'A long rewritten question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  };
  const expectKept = () => expect(screen.getByLabelText('Edit message')).toHaveValue('A long rewritten question');

  it('keeps the text when history is full', async () => {
    await open('guest_full', { chats: 50 });
    await edit();
    await screen.findByText(/History is at its limit/);
    expectKept();
  });

  it('keeps the text when choosing files is cancelled', async () => {
    await open('42', { question: { attachments: [{ id: 'att_1234567890abcdef1234567890abcdef', name: 'log.txt', mime: 'text/plain', size: 10 }] } });
    await edit();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expectKept();
  });

  it('ignores a second click on Save', async () => {
    await open('42');
    api.forkConversation.mockReturnValue(new Promise(() => {}));
    await edit();
    await waitFor(() => expect(api.forkConversation).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByText(/cannot be sent yet/)).not.toBeInTheDocument();
    expect(api.forkConversation).toHaveBeenCalledTimes(1);
  });

  it('keeps the text when the server does not answer, and closes once a retry works', async () => {
    await open('42');
    api.forkConversation.mockRejectedValueOnce(new APIError('Request timed out', { code: 'timeout', retryable: true }));
    await edit();
    await screen.findByText(/timed out/);
    expectKept();

    api.forkConversation.mockResolvedValue({
      success: true,
      attachments: [],
      conversation: {
        id: 'conv_fork', title: 'Alternate', revision: 1, metadata_revision: 0, messages: [], message_count: 0,
        pinned_at: null, archived_at: null, created_at: 9_000_001, updated_at: 9_000_001,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Second answer');
    expect(api.sendMessage.mock.calls[0][0]).toBe('A long rewritten question');
    expect(screen.queryByLabelText('Edit message')).not.toBeInTheDocument();
  });
});

describe('an input method that confirms a word with Enter', () => {
  // Safari: `isComposing` is false again at this point.
  const composing = { key: 'Enter', keyCode: 229 };

  it('does not save an unfinished chat name', async () => {
    await open('guest_name');
    fireEvent.click(screen.getByLabelText('Chat actions'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Rename/ }));
    const field = await screen.findByLabelText('Chat name');
    fireEvent.change(field, { target: { value: 'にほん' } });
    fireEvent.keyDown(field, composing);
    expect(field).toBeInTheDocument();
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(field).not.toBeInTheDocument());
  });

  it('does not open a search result', async () => {
    await open('guest_search', { chats: 3 });
    const field = screen.getAllByRole('searchbox')[0];
    fireEvent.change(field, { target: { value: 'Topic 1' } });
    fireEvent.keyDown(field, composing);
    expect(screen.getByText('Original answer')).toBeInTheDocument();
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByText('Original answer')).not.toBeInTheDocument());
  });
});
