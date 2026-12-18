import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChatAPI } from '../services/api';
import { forumFeatures, forumIntent, type ForumItem } from '../services/memberForum';
import { forumLink } from '../components/forumCommon';
import { ForumPublisher, suggestedForum } from '../components/ForumPublisher';
import { ForumBriefing, briefingSources, groupForumItems } from '../components/ForumBriefing';

const features = { activity: true, threads: true, replies: true, assist: true };
const item: ForumItem = {
  revision: 'b'.repeat(64),
  id: 42, thread: 13, author: 'Example member', url: '/posts/42/', title: 'Which dock?', forum: 'Hardware',
  time: 1713120000, unread: true, excerpt: 'Check the cable', public: true, kind: 'quote',
  accepted: false, canReply: true, canQuote: true,
};
const prefs = { revision: 1, topics: ['USB'], muted: [], news: false, caughtUp: 0 };
const page = { items: [item], partial: false, cursor: null, snapshot: 1713120001, preferences: prefs };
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
    ['Summarize discussions I’m following.', 'catchup'],
    ['What did I miss this week?', 'catchup'],
    ['Give me a rundown of topics I follow', 'catchup'],
    ['Who’s replied to stuff I wrote?', 'replies'],
    ['Summarize this discussion', 'catchup'],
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

describe('private activity and interests', () => {
  it('uses the dedicated page to explain inferred interests requested in chat', () => {
    for (const query of ['What are my interests?', 'Show my forum interests', 'What do you think I’m interested in?']) {
      expect(forumIntent(query)).toMatchObject({ view: 'catchup', manual: true, explain: true });
    }
    expect(forumIntent('What interests are tax deductible?')).toBeUndefined();
  });
  it('keeps direct replies ahead of topic scores and does not pad a briefing with emoji', () => {
    const noise = { ...item, excerpt: '👏👏', id: 9, thread: 9 };
    const group = (id: number, quality: number): ForumItem => ({ ...item, id, thread: id, kind: 'topic', quality });
    const posts = [noise, item, { ...item, id: 34, kind: 'own' as const }, group(20, .67), group(21, .99),
      { ...group(22, 1), useful: false }, { ...group(23, .92), article: true }, { ...group(24, 1), public: false }];
    const groups = groupForumItems(posts);
    expect(briefingSources(groups, false).map(p => p.id)).toEqual([42, 21, 20, 34]);
    expect(briefingSources(groups, true).map(p => p.id)).toEqual([42, 21, 23, 34]);
  });
  const openBriefing = (cache: Map<string, undefined>, assist = true) => (
    <StrictMode><ForumBriefing userName="Jamie" initial={{ view: 'catchup', briefing: true }} cache={cache}
      features={{ ...features, assist }} onClose={vi.fn()} onGenerated={vi.fn()} /></StrictMode>
  );
  it('answers the selection question locally and only requests ranking on deliberate opens', async () => {
    const inferred = [{ topic: 'Audio', basis: 'read' }];
    transport(({ action }) => action === 'getForumActivity'
      ? ok({ ...page, inferred, items: [{ ...item, match: inferred[0] }] })
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'New information.' }] }));
    render(openBriefing(new Map()));
    await screen.findByText('New information.');
    expect(calls[0].rank).toBe(true);
    fireEvent.change(screen.getByLabelText('Ask about these discussions'), { target: { value: 'What are you showing me exactly?' } });
    fireEvent.click(button('Ask AI'));
    expect(screen.getByText('How these posts were picked')).toBeVisible();
    expect(screen.getByText(/Audio · Recent reading/)).toBeVisible();
    expect(calls.map(c => c.action)).toEqual(['getForumActivity','assistForumPosts']);
    expect(JSON.stringify(calls[1])).not.toMatch(/Audio|Recent reading/);
    fireEvent.click(button('Refresh'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].rank).toBe(false);
  });
  it('adds only matching articles for this visit without saving or billing a second summary', async () => {
    transport(({action,articles}) => action === 'getForumActivity' ? ok(articles ? { ...page, articles,
      items: [item, { ...item, title: 'Audio update', id: 94, revision: 'r2', thread: 15, article: true, kind: 'topic' }] } : page)
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'New information.' }] }));
    render(openBriefing(new Map()));
    await screen.findByText('New information.');
    fireEvent.click(button('Include matching articles'));
    await screen.findByRole('heading', { name: 'Audio update' });
    expect(screen.getByText('New information.')).toBeVisible();
    expect(calls[2]).toMatchObject({ rank: true, articles: true, action: 'getForumActivity' });
    fireEvent.click(button('Hide articles'));
    await screen.findByRole('button', { name: 'Include matching articles' });
    expect(screen.getByText('New information.')).toBeVisible();
    expect(calls[3]).toMatchObject({ rank: false, articles: false });
    expect(calls.map(c => c.action)).toEqual(['getForumActivity','assistForumPosts','getForumActivity','getForumActivity']);
  });
  it('supports muting an estimate and disabling future estimation using existing preferences', async () => {
    transport(({action}) => action === 'getForumActivity' ? ok({ ...page, preferences: { ...prefs, muted: ['tablets'] }, inferred: [{topic:'Audio',basis:'read'}] })
      : ok({ preferences: { ...prefs, revision: 2, automatic: false, muted: ['tablets','Audio'] }}));
    render(<ForumBriefing initial={{ view:'catchup',manual:true,briefing:true }} features={features}
      userName="Jamie" onClose={vi.fn()} onGenerated={vi.fn()} />);
    await screen.findByRole('button', { name: 'Create briefing' });
    fireEvent.click(button('Interests'));
    fireEvent.click(button('Mute Audio'));
    expect(screen.getByLabelText('Muted topics')).toHaveValue('tablets, Audio');
    fireEvent.click(screen.getByLabelText('Suggest interests from my forum activity'));
    expect(calls).toHaveLength(1);
    fireEvent.click(button('Save interests'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]).toMatchObject({ action:'saveForumPreferences', automatic:false, muted:['tablets','Audio'] });
  });
  it('shows a dedicated page with highlights on a direct visit and waits for a gesture before billing', async () => {
    const originalTitle = document.title;
    transport(({ action }) => action === 'getForumActivity' ? ok(page)
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'A fresh briefing.' }] }));
    const view = render(<StrictMode><ForumBriefing userName="Jamie" cache={new Map()} features={features}
      initial={{ view: 'catchup', briefing: true, manual: true }} onClose={vi.fn()} onGenerated={vi.fn()} /></StrictMode>);
    expect(await screen.findByText('Example member quoted you')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(document.title).toContain('Briefing');
    expect(calls.map(r => r.action)).toEqual(['getForumActivity']);
    fireEvent.click(button('Create briefing'));
    expect(await screen.findByText('A fresh briefing.')).toBeVisible();
    expect(calls.map(r => r.action)).toEqual(['getForumActivity', 'assistForumPosts']);
    view.unmount();
    expect(document.title).toBe(originalTitle);
  });
  it('leads with a personal, source-linked question when a generated heading is missing', async () => {
    const follow = { ...item, excerpt: 'Which cable are you using? Does a direct connection work?' };
    const reply = { ...item, id: 57, kind: 'own', author: 'Robin', excerpt: 'My short cable worked.', url: '/posts/57/' };
    transport(({ action }) => action === 'getForumActivity' ? ok({ ...page, items: [follow, reply] })
      : ok({ findings: [{ kind: 'follow_up', ids: [42, 57], text: 'Discuss the cable.' }] }));
    render(openBriefing(new Map()));
    await screen.findByRole('heading', { name: 'Which cable are you using?' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/, Jamie$/);
    expect(screen.getByText('Example member quoted you')).toBeVisible();
    expect(screen.getByText(reply.excerpt, { selector: 'q' })).toBeVisible();
    expect([...document.querySelectorAll('.wf-forum-brief a')].map(a => a.getAttribute('href')))
      .toEqual(['https://windowsforum.com/posts/42/', 'https://windowsforum.com/posts/57/']);
    expect(screen.getByRole('article')).toHaveTextContent('Example member quoted you');
    expect(JSON.stringify(calls)).not.toMatch(/Jamie|Robin|Which cable/);
  });
  it('keeps community perspectives distinct and answers a typed follow-up directly', async () => {
    const posts = [
      { ...item, kind: 'community', excerpt: 'I moved the receiver to an extension cable.' },
      { ...item, kind: 'community', id: 55, author: 'Pat', excerpt: 'I moved mine closer.', url: '/posts/55/' },
    ];
    let count = 0;
    transport(({ action }) => action === 'getForumActivity' ? ok({ ...page, community: true, items: posts })
      : ok({ findings: [{ kind: 'agreement', headline: 'Moving the receiver helped', ids: [42, 55],
        text: ++count === 1 ? 'Both used extension cables.' : 'Only one mentioned an extension cable.' }] }));
    render(openBriefing(new Map()));
    await screen.findByRole('heading', { name: 'Moving the receiver helped' });
    expect(screen.getByText(/No personal updates/)).toBeVisible();
    expect(screen.queryByText('Both used extension cables.')).toBeNull();
    for (const post of posts) expect(screen.getByText(post.excerpt, { selector: 'q' })).toBeVisible();
    expect(calls[1].question).toMatch(/community roundup/);
    fireEvent.change(screen.getByLabelText('Ask about these discussions'), { target: { value: 'Did both use an extension cable?' } });
    fireEvent.click(button('Ask AI'));
    expect(await screen.findByText('Only one mentioned an extension cable.')).toBeVisible();
    expect(calls.filter(c => c.action === 'assistForumPosts')).toHaveLength(2);
  });
  it('gives the same post a stable citation number across findings', async () => {
    transport(({ action }) => action === 'getForumActivity'
      ? ok({ ...page, items: [item, { ...item, id: 43, url: '/posts/43/', author: 'Second' }] })
      : ok({ findings: [
        { kind: 'change', ids: [42, 43], text: 'Two reports.' },
        { kind: 'follow_up', ids: [43], text: 'Answer the second person.' },
      ] }));
    render(openBriefing(new Map()));
    await screen.findByText('Answer the second person.');
    const links = screen.getAllByRole('link', { name: /Second · Which dock/ });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute('href', 'https://windowsforum.com/posts/43/');
      expect(link.textContent).toMatch(/^2/);
    }
  });
  it('drops the previous answer and its private sources if a refresh loses access', async () => {
    let allowed = true;
    transport(({ action }) => !allowed ? error('forum_disabled', 403, 'Access changed.')
      : action === 'getForumActivity' ? ok(page)
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'Private summary' }] }));
    render(openBriefing(new Map()));
    await screen.findByText('Private summary');
    allowed = false;
    fireEvent.click(button('Refresh'));
    await screen.findByText('Access changed.');
    expect(screen.queryByText('Private summary')).toBeNull();
    expect(screen.queryByText('Example member')).toBeNull();
    expect(calls.filter(r => r.action === 'assistForumPosts')).toHaveLength(1);
  });
  it('opens on evidence, synthesizes once, and only reuses a result after rechecking current sources', async () => {
    const cache = new Map();
    let current = item;
    let deliver!: (r: Response) => void;
    transport(({ action }) => action === 'getForumActivity' ? ok({ ...page, items: [current] })
      : new Promise(resolve => { deliver = resolve; }));
    const first = render(openBriefing(cache));
    await screen.findByText(/Preparing your briefing/);
    expect(screen.getByText(/Example member quoted you/)).toBeVisible();
    expect(calls.map(r => r.action)).toEqual(['getForumActivity', 'assistForumPosts']);
    expect(calls[0].briefing).toBe(true);
    await act(async () => deliver(ok({ findings: [{ kind: 'change', ids: [42], text: 'My immediate briefing' }] })));
    expect(await screen.findByText('My immediate briefing')).toBeVisible();
    first.unmount();
    const second = render(openBriefing(cache));
    expect(await screen.findByText('My immediate briefing')).toBeVisible();
    expect(calls.map(r => r.action)).toEqual(['getForumActivity', 'assistForumPosts', 'getForumActivity']);
    second.unmount();
    current = { ...item, revision: 'different' };
    render(openBriefing(cache));
    await screen.findByText(/Preparing your briefing/);
    expect(screen.queryByText('My immediate briefing')).toBeNull();
    expect(calls.filter(r => r.action === 'assistForumPosts')).toHaveLength(2);
  });

  it('does not bill for empty or inaccessible posts, or on refresh after a stopped generation', async () => {
    const cache = new Map();
    let visible = false;
    transport(({ action }) => action === 'getForumActivity' ? ok({ ...page, items: visible ? [item] : [] }) : new Promise(() => {}));
    const first = render(openBriefing(cache));
    await screen.findByText(/No matching updates/);
    visible = true;
    fireEvent.click(button('Refresh'));
    await screen.findByRole('button', { name: 'Create briefing' });
    expect(calls.filter(r => r.action === 'assistForumPosts')).toHaveLength(0);
    first.unmount();
    const second = render(openBriefing(cache));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop AI' }));
    second.unmount();
    render(openBriefing(cache));
    await screen.findByRole('button', { name: 'Create briefing' });
    expect(calls.filter(r => r.action === 'assistForumPosts')).toHaveLength(1);
  });

  it('identifies public fallback material and never invokes AI when assistance is disabled', async () => {
    transport(() => ok({ ...page, community: true, items: [{ ...item, kind: 'community' }] }));
    render(openBriefing(new Map(), false));
    await screen.findByText(/No personal updates/);
    expect(calls.map(r => r.action)).toEqual(['getForumActivity']);
  });

  const panel = <StrictMode><ForumBriefing userName="Jamie" initial={{ view: 'catchup' }} features={features}
    onClose={vi.fn()} onGenerated={vi.fn()} /></StrictMode>;
  it('prioritizes direct interactions and groups by thread before displaying discoveries', () => {
    const newTopic: ForumItem = { ...item, id: 44, thread: 16, kind: 'topic' };
    const other: ForumItem = { ...item, id: 43, kind: 'own' };
    expect(groupForumItems([newTopic, other, item])).toEqual([[item, other], [newTopic]]);
  });
  it('never includes a restricted post in the AI request and maps every summary back to a source', async () => {
    transport(({ action }) => action === 'getForumActivity'
      ? ok({ ...page, items: [item, { ...item, id: 48, public: false, thread: 19, excerpt: '', canReply: false }] })
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'A dock was discussed.' }] }));
    render(panel);
    fireEvent.click(await screen.findByRole('button', { name: 'Create briefing' }));
    await screen.findByText('A dock was discussed.');
    expect(calls.map(c => c.action)).toEqual(['getForumActivity', 'assistForumPosts']);
    expect(calls[1].ids).toEqual([42]);
    expect(JSON.stringify(calls)).not.toContain(item.excerpt);
    expect(screen.getByRole('link', { name: /Example member · Which dock/ })).toHaveAttribute('href', 'https://windowsforum.com/posts/42/');
    expect(screen.getByRole('link', { name: 'Open in forum' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reply' })).toHaveLength(1);
  });
  it('rejects invented summary references and preserves the original posts', async () => {
    transport(({ action }) => action === 'getForumActivity' ? ok(page) : ok({ findings: [{ kind: 'change', ids: [1000], text: 'Unsupported claim' }] }));
    render(panel);
    fireEvent.click(await screen.findByRole('button', { name: 'Create briefing' }));
    await screen.findByText(/AI writing is unavailable/);
    expect(screen.queryByText('Unsupported claim')).toBeNull();
    expect(screen.getByText(item.excerpt, { selector: '.wf-forum-row p' })).toBeInTheDocument();
  });
  it('saves topic preferences only on request and never invokes the model when filtering', async () => {
    transport(({ action }) => action === 'getForumActivity' ? ok(page) : ok({ preferences: { ...prefs, revision: 2 } }));
    render(panel);
    await screen.findByText(item.excerpt, { selector: '.wf-forum-row p' });
    fireEvent.click(button('Interests'));
    fireEvent.change(screen.getByLabelText('Topics to follow'), { target: { value: 'USB, Windows 11' } });
    fireEvent.change(screen.getByLabelText('Muted topics'), { target: { value: 'tablets' } });
    expect(calls).toHaveLength(1);
    fireEvent.click(button('Save interests'));
    await screen.findByText(item.excerpt, { selector: '.wf-forum-row p' });
    expect(calls[1]).toMatchObject({ action: 'saveForumPreferences', topics: ['USB', 'Windows 11'], muted: ['tablets'], news: false, revision: 1 });
    expect(calls.map(c => c.action)).toEqual(['getForumActivity', 'saveForumPreferences', 'getForumActivity']);
  });

  it('keeps a paid briefing through read-state changes and drops it on a source revision', async () => {
    let source = item;
    transport(({ action }) => action === 'getForumActivity' ? ok({ ...page, items: [source] })
      : ok({ findings: [{ kind: 'change', ids: [42], text: 'Supported by the earlier post.' }] }));
    render(panel);
    fireEvent.click(await screen.findByRole('button', { name: 'Create briefing' }));
    await screen.findByText('Supported by the earlier post.');
    source = { ...source, unread: false };
    fireEvent.click(button('Refresh'));
    await screen.findByText('Supported by the earlier post.');
    source = { ...source, revision: 'edited' };
    fireEvent.click(button('Refresh'));
    await screen.findByRole('button', { name: 'Create briefing' });
    expect(screen.queryByText('Supported by the earlier post.')).toBeNull();
    expect(calls.filter(c => c.action === 'assistForumPosts')).toHaveLength(1);
  });

  it('synthesizes different discussions but only shares the destination thread with reply drafting', async () => {
    const questions = [item, { ...item, id: 45, thread: 110, author: 'OtherAuthor' }, { ...item, id: 46, kind: 'own' }];
    transport(request => request.action === 'getForumActivity' ? ok({ ...page, items: questions })
      : request.mode === 'summary' ? ok({ findings: [{ kind: 'conflict', ids: [42, 45], text: 'Reports differ.' },
        { kind: 'follow_up', ids: [42], text: 'Describe your dock.' }] }) : ok({ body: 'I use a wired dock.' }));
    render(panel);
    fireEvent.change(await screen.findByLabelText('Ask about these discussions'), { target: { value: 'Which results disagree?' } });
    fireEvent.click(button('Ask AI'));
    await screen.findByText('Where reports differ');
    expect(calls[1].question).toBe('Which results disagree?');
    expect(screen.getByRole('link', { name: /OtherAuthor · Which dock/ })).toBeInTheDocument();
    fireEvent.click(button('Draft a reply to Example member with AI'));
    await screen.findByDisplayValue('I use a wired dock.');
    expect(calls[2]).toMatchObject({ mode: 'reply', ids: [42, 46] });
    expect(calls[2]).not.toHaveProperty('question');
    expect(calls.filter(c => c.action === 'publishForumPost')).toHaveLength(0);
  });
  it('marks only the separate catch-up cursor after an explicit gesture', async () => {
    transport(({ action }) => action === 'getForumActivity' ? ok(page) : ok({ preferences: { ...prefs, revision: 2, caughtUp: page.snapshot } }));
    render(panel);
    fireEvent.click(await screen.findByRole('button', { name: 'Remember this catch-up' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]).toMatchObject({ action: 'saveForumPreferences', caughtUp: page.snapshot, catchUp: true });
    expect(calls[2]).toMatchObject({ action: 'getForumActivity', period: 'since' });
  });

  it('requires a deliberate selection before summarizing one discussion', async () => {
    transport(({ action }) => action === 'getForumActivity' ? ok({
      ...page, items: [item, { ...item, thread: 15, id: 47, title: 'Another discussion' }],
    }) : ok({ findings: [{ kind: 'change', ids: [47], text: 'A separate summary.' }] }));
    render(<ForumBriefing userName="Jamie" initial={{ view: 'catchup', pickThread: true }} features={features}
      onClose={vi.fn()} onGenerated={vi.fn()} />);
    await screen.findByText(/Which discussion should AI summarize/);
    expect(calls).toHaveLength(1);
    fireEvent.click(button('Another discussion'));
    await screen.findByText('A separate summary.');
    expect(calls[1]).toMatchObject({ action: 'assistForumPosts', ids: [47] });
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
