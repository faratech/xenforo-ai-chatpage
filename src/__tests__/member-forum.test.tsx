import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChatAPI } from '../services/api';
import { forumFeatures, forumIntent, type ForumItem } from '../services/memberForum';
import { forumLink } from '../components/forumCommon';
import { ForumPublisher, suggestedForum } from '../components/ForumPublisher';

const item: ForumItem = {
  revision: 'b'.repeat(64),
  id: 42, thread: 13, author: 'Example member', url: '/posts/42/', title: 'Which dock?', forum: 'Hardware',
  excerpt: 'Check the cable', canQuote: true,
};

const initial = { title: item.title, body: 'Which port did you test?' };
const props = { initial, reply: item, onBack: vi.fn(), onClose: vi.fn(), onGenerated: vi.fn() };
const button = (name: string) => screen.getByRole('button', { name });
const calls: Record<string, unknown>[] = [];
const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
const error = (code: string, status: number, message: string) => new Response(JSON.stringify({ code, error: message }), { status });

function transport(handle: (request: Record<string, unknown>) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
    expect(options.credentials).toBe('include');
    expect(options.cache).toBe('no-store');
    expect(options.redirect).toBe('error');
    const request = JSON.parse(String(options.body));
    expect(request.expected_identity_id).toBe('identity');
    expect(request._xfToken).toBe('csrf');
    calls.push(request);
    return handle(request);
  }));
}
const preview = (request: Record<string, unknown>, siteKey: string | null = null) => ({
  confirmation: 'a'.repeat(64), validFor: 120, request_id: request.request_id, siteKey,
  review: { ...initial, ...(request.draft as object), author: 'Jamie', forum: item.forum, url: item.url, prefix: '' },
});

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  ChatAPI.setExpectedIdentityId('identity');
  ChatAPI.setCsrfToken('csrf');
});
afterEach(() => {
  cleanup();
  ChatAPI.setExpectedIdentityId('');
  ChatAPI.setCsrfToken('');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('member entry', () => {
  it('keeps missing and malformed flags off and separates write permissions', () => {
    expect(forumFeatures(undefined)).toBeUndefined();
    expect(forumFeatures({ activity: 1, threads: 'yes' })).toBeUndefined();
    expect(forumFeatures({ replies: true, threads: true })).toEqual({
      activity: false, replies: false, threads: true, assist: false,
    });
  });

  it.each([
    ['Who replied to my post about USB?', 'replies'],
    ['Did anyone answer my question?', 'replies'],
    ['What happened on WindowsForum this week?', 'catchup'],
    ['Anything new about Windows 11 updates?', 'catchup'],
    ['Summarize discussions I’m following.', 'watched'],
    ['What did I miss this week?', 'catchup'],
    ['Give me a rundown of topics I follow', 'catchup'],
    ['Who’s replied to stuff I wrote?', 'replies'],
    ['Summarize this discussion', 'watched'],
    ['Which of my threads still need a response?', 'waiting'],
    ['Can you post this?', 'write'],
    ['Post it', 'write'],
  ])('routes the explicit request %s without publishing', (text, view) => {
    expect(forumIntent(text)?.view).toBe(view);
    expect(calls).toHaveLength(0);
  });

  it.each(['yes', 'confirm', 'What are forum alerts?', 'Is USB-C fast?', 'Post this log to the server', 'I want to write a driver',
    'What did I miss in the second step?', 'What is new in Windows Server 2025?', 'Catch me up on C++'])(
    'leaves ordinary chat alone for %s', text => expect(forumIntent(text)).toBeUndefined(),
  );
  it('extracts a topic and a bounded period', () => {
    expect(forumIntent('Who replied about my dock today?')).toEqual({ view: 'replies', query: 'dock', period: 'day' });
  });
  it('keeps a reference on the current site', () => {
    expect(forumLink('/posts/42/')).toBe('https://windowsforum.com/posts/42/');
    for (const path of ['//another.test/', '/\\another.test', 'javascript:alert(1)', 'data:,x', '/\n/another.test']) {
      expect(forumLink(path)).toBeUndefined();
    }
  });
  it('suggests only a returned destination', () => {
    const board = { title: 'Hardware', id: 7, url: '/forums/7/', required: false, prefixes: [] };
    expect(suggestedForum([board], 'USB dock')).toBe(7);
    expect(suggestedForum([], 'USB dock')).toBe(0);
  });
  it('does not send without identity or accept a delayed result for a different user', async () => {
    let done!: (r: Response) => void;
    transport(() => new Promise(resolve => { done = resolve; }));
    const result = ChatAPI.memberForum('getForumDestinations', {});
    ChatAPI.setExpectedIdentityId('');
    done(ok({ forums: [] }));
    await expect(result).rejects.toMatchObject({ code: 'identity_changed' });
    await expect(ChatAPI.memberForum('getForumDestinations', {})).rejects.toMatchObject({ code: 'identity_required' });
    expect(calls).toHaveLength(1);
  });
});

describe('reviewed posting', () => {
  it('revalidates the exact edited text before a single submission, and recovers a lost response by status', async () => {
    transport(request => {
      if (request.action === 'previewForumPost') return ok(preview(request));
      if (request.action === 'publishForumPost') throw new TypeError('offline');
      return ok({ state: 'posted', id: 92, url: '/posts/92/' });
    });
    render(<StrictMode><ForumPublisher {...props} /></StrictMode>);
    expect(calls).toHaveLength(0);
    fireEvent.click(button('Review public post'));
    await screen.findByText('Jamie');
    fireEvent.click(button('Edit'));
    fireEvent.change(screen.getByLabelText('Your reply'), { target: { value: 'Only this text' } });
    fireEvent.click(button('Review public post'));
    const confirm = await screen.findByRole('button', { name: 'Post reply' });
    expect(calls.map(c => c.action)).toEqual(['previewForumPost', 'previewForumPost']);
    expect(calls[0].request_id).not.toEqual(calls[1].request_id);
    expect(screen.getByText('Only this text')).toBeInTheDocument();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByText('Reply posted');
    expect(calls.map(c => c.action)).toEqual(['previewForumPost', 'previewForumPost', 'publishForumPost', 'getForumPostStatus']);
    expect(calls[2]).toMatchObject({ draft: { body: 'Only this text' }, confirmed: true, request_id: calls[1].request_id, confirmation: 'a'.repeat(64) });
    expect(calls[3]).toEqual({ action: 'getForumPostStatus', request_id: calls[1].request_id, expected_identity_id: 'identity', _xfToken: 'csrf' });
  });
  it('never claims moderated content has a public link', async () => {
    transport(r => r.action === 'previewForumPost' ? ok(preview(r)) : ok({ state: 'moderated' }));
    render(<ForumPublisher {...props} />);
    fireEvent.click(button('Review public post'));
    fireEvent.click(await screen.findByRole('button', { name: 'Post reply' }));
    await screen.findByText(/Awaiting moderation/);
    expect(screen.queryByRole('link', { name: 'Open your post' })).toBeNull();
  });
  it('does not silently retry or drop edits when the native editor already has a draft', async () => {
    transport(() => error('native_draft_exists', 409, 'Your existing draft is safe. Continue in the forum editor.'));
    render(<ForumPublisher {...props} />);
    fireEvent.click(button('Review public post'));
    await screen.findByText(/existing draft is safe/);
    expect(calls).toHaveLength(1);
    expect(screen.getByLabelText('Your reply')).toHaveValue(initial.body);
  });
  it('asks for a separate posting check and never publishes on successful verification alone', async () => {
    let pass!: (value: string) => void;
    vi.stubGlobal('turnstile', { render: vi.fn((_id, opts) => { pass = opts.callback; return 'a'; }), remove: vi.fn() });
    transport(r => r.action === 'previewForumPost' ? ok(preview(r, 'forum-key')) : ok({ state: 'posted', id: 44, url: '/posts/44/' }));
    render(<ForumPublisher {...props} />);
    fireEvent.click(button('Review public post'));
    const confirm = await screen.findByRole('button', { name: 'Post reply' });
    await waitFor(() => expect(pass).toBeDefined());
    expect(confirm).toBeDisabled();
    act(() => { pass('approval'); pass('stale'); });
    expect(confirm).toBeEnabled();
    expect(calls).toHaveLength(1);
    fireEvent.click(confirm);
    await screen.findByText('Reply posted');
    expect(calls[1].captcha_token).toBe('approval');
  });
  it('offers a delayed AI reply alongside manual edits', async () => {
    let finish!: (res: Response) => void;
    transport(() => new Promise(resolve => { finish = resolve; }));
    render(<StrictMode><ForumPublisher {...props} initial={{ ...initial, body: '' }} assisted mayAssist /></StrictMode>);
    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.change(screen.getByLabelText('Your reply'), { target: { value: 'My edit' } });
    await act(async () => { finish(ok({ body: 'Late draft' })); });
    expect(screen.getByLabelText('Your reply')).toHaveValue('My edit');
    fireEvent.click(await screen.findByRole('button', { name: 'Use AI reply' }));
    expect(screen.getByLabelText('Your reply')).toHaveValue('Late draft');
    expect(calls).toHaveLength(1);
  });
});
