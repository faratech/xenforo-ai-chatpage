import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForumBriefing } from '../components/ForumBriefing';
import { citedJob, editionKey, primaryAction, selectEdition, storiesFor } from '../components/briefingSelection';
import type { ForumItem, ForumPage, ForumFinding } from '../services/memberForum';
import { ChatAPI } from '../services/api';

const features = { activity: true, threads: true, replies: true, assist: true };
const lead: ForumItem = { id: 1, thread: 10, revision: 'a'.repeat(64), kind: 'quote', title: 'Sound on wake',
  time: 1700100000, author: 'Jamie', excerpt: 'Which output do you see?', url: '/posts/1/', forum: 'Sound',
  public: true, useful: true, accepted: false, unread: true, canReply: true, canQuote: true };
const guide: ForumItem = { ...lead, id: 2, thread: 12, kind: 'news', type: 'tutorials', revision: 'b'.repeat(64),
  article: true, reference: true, linkedTo: 1, why: 'Covers Volume Mixer', passage: 'd'.repeat(16),
  title: 'Change output by app', excerpt: 'Check the Volume Mixer.', url: '/posts/2/' };
const news: ForumItem = { ...guide, type: 'news', id: 3, thread: 13, revision: 'c'.repeat(64), title: 'Latest news', url: '/posts/3/' };
const f: ForumFinding = { kind: 'change', headline: 'An output can differ by app', text: 'Check the selected audio output.', ids: [1,2], next: 'setting' };
const page: ForumPage = { items: [lead,guide], snapshot: 1700200000, partial: false, cursor: null, articles: true,
  preferences: { version: 2, topics: [], muted: [], news: true, tutorials: true, alerts: false, automatic: true, revision: 1, caughtUp: 0 },
  edition: { version: 2, features: { presentation: true, research: true, ranking: true, library: true, builds: true, audio: true, extraction: true },
    library: { saved: [], tracked: [], issues: [], dismissed: [], less: [] } } };
const calls: Array<Record<string,unknown>> = [];
const button = (name: string) => screen.getByRole('button', { name });
function useData(data: ForumPage, refreshed?: ForumPage) {
  vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
    const input = JSON.parse(String(options.body));
    calls.push(input);
    const result = input.action === 'getForumActivity' ? (calls.length > 1 && refreshed || data) : input.action === 'saveForumPreferences'
      ? { preferences: { ...data.preferences, revision: 2 } } : { findings: [f] };
    return new Response(JSON.stringify({success:true,result}));
  }));
}
beforeEach(() => { calls.length = 0; ChatAPI.setExpectedIdentityId('mock'); ChatAPI.setCsrfToken('synthetic'); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  ChatAPI.setExpectedIdentityId('');
  ChatAPI.setCsrfToken('');
});
const open = (manual = false) => render(<ForumBriefing features={features} initial={{view:'catchup',briefing:true,manual}}
  userName="Morgan" cache={new Map()} onClose={vi.fn()} onGenerated={vi.fn()}/>);

describe('connected briefing', () => {
  it('groups an article and guide under the lead and does not leak history in a job', () => {
    const selected = selectEdition([[guide],[news],[lead]]);
    expect(selected).toEqual([lead,guide,news]);
    const stories = storiesFor(selected,[f],false);
    expect(stories).toHaveLength(1);
    expect(stories[0].refs).toEqual([lead,guide,news]);
    expect(primaryAction(stories[0],true,true)).toBe('setting');
    const job = citedJob(selected,page);
    expect(job.evidence?.[1]).toEqual({id:2, revision:guide.revision, passage:guide.passage, anchor:1});
    expect(JSON.stringify(job)).not.toMatch(/Jamie|Volume Mixer|topics|Morgan|title/);
  });
  it('reserves diverse cold-start sources and six slots without private or muted filler', () => {
    const posts = Array.from({ length: 9 }, (_, i) => [{...lead,kind:'community' as const,id:100+i,thread:100+i}]);
    const selected = selectEdition([...posts,[{...guide,linkedTo:null}],[{...news,linkedTo:null}],[{...news,public:false,id:7}]]);
    expect(selected.map(p=>p.id)).toEqual([100,3,2]);
    const full = selectEdition([[lead,...posts.flat()], [guide],[news]]);
    expect(full).toHaveLength(6);
  });
  it('keeps the same evidence cache across harmless read-flag changes only', () => {
    const key = editionKey(page,[lead,guide]);
    expect(editionKey(page,[guide,{...lead,unread:false}])).toBe(key);
    expect(editionKey(page,[lead,{...guide,passage:'other'}])).not.toBe(key);
    expect(editionKey({...page, preferences:{...page.preferences,alerts:true}},[lead,guide])).not.toBe(key);
    expect(editionKey(page,[lead,{...guide,revision:'changed'}])).not.toBe(key);
  });
  it('does not promote unavailable reply or build actions', () => {
    const story = { lead: {...lead,canReply:false,codes:['KB7000010']}, refs:[lead,guide], finding:{...f,kind:'follow_up' as const,next:'reply' as const} };
    expect(primaryAction(story,true,false)).toBe('setting');
    expect(primaryAction({...story,lead},true,true)).toBe('reply');
  });
  it('accepts only explicit changes for the three independent sections', async () => {
    useData(page);open(true);
    await screen.findByRole('button',{name:'Show the guide'});
    fireEvent.click(button('Interests'));
    expect(screen.getByLabelText('Windows News')).toBeChecked();
    expect(screen.getByLabelText('Tutorials')).toBeChecked();
    expect(screen.getByLabelText('Security alerts')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Windows News'));
    fireEvent.click(screen.getByLabelText('Security alerts'));
    expect(calls).toHaveLength(1);
    fireEvent.click(button('Save interests'));
    await waitFor(()=>expect(calls).toHaveLength(3));
    expect(calls[1]).toMatchObject({version:2,action:'saveForumPreferences',news:false,tutorials:true,alerts:true});
    expect(calls.some(c=>c.action==='assistForumPosts')).toBe(false);
  });
  it('offers one-click opt-in to legacy exclusions without changing security alerts', async () => {
    useData({...page,items:[lead],preferences:{...page.preferences,news:false,tutorials:false,version:1,legacyOff:true}}, page);
    open(true);
    fireEvent.click(await screen.findByRole('button',{name:'Turn on news and tutorials'}));
    await waitFor(()=>expect(calls[1]).toMatchObject({version:2,news:true,tutorials:true,alerts:false}));
    expect(await screen.findByRole('button',{name:'Show the guide'})).toBeVisible();
    expect(calls.map(c => c.action)).toEqual(['getForumActivity','saveForumPreferences','getForumActivity']);
    expect(calls[2].rank).toBe(false);
  });
  it('lets a new question surface above previously seen replies in the same or other threads', () => {
    const seen = {...lead,change:'seen' as const};
    const question = {...lead,id:75,kind:'joined' as const,change:'question' as const};
    const other = [21,22,23].map(id => [{...seen,id,thread:id}]);
    expect(selectEdition([...other,[seen,question]])[0]).toBe(question);
  });
  it('does not charge a previously seen lead again simply because it has a reference', async () => {
    useData({...page,items:[{...lead,change:'seen'},guide]});
    open();
    await screen.findByText(/You’re caught up/);
    expect(calls).toHaveLength(1);
    fireEvent.click(button('Review previously seen (1)'));
    expect(screen.getByRole('heading', {name:'Sound on wake'})).toBeVisible();
  });
  it('shows changed coverage and can disable advanced tools independently', async () => {
    const edition = { ...page.edition!, features:{...page.edition!.features, research:false, audio:false} };
    useData({...page,edition,items:[{...lead,change:'coverage'},guide]});open();
    expect(await screen.findByText('New coverage')).toBeVisible();
    fireEvent.click(button('More story actions'));
    expect(screen.queryByText('Research in depth')).toBeNull();
    expect(screen.queryByText('Listen')).toBeNull();
  });
});
