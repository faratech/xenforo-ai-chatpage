import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForumBriefing } from '../components/ForumBriefing';
import { checkedAnswer, checkedBriefing } from '../components/briefingSelection';
import { ChatAPI } from '../services/api';
import { forumIntent, nativeForum, type Briefing, type WrittenBriefing } from '../services/memberForum';

const features = { activity:true, threads:true, replies:true, assist:true };
const meta = { version:4 as const, asOf:1797552000, revision:'c'.repeat(64), community:false, audio:true, more:[] };
const available: Briefing = { ...meta, state:'available' };
const paragraphs = [
  {text:'A new release now checks the installation itself.',sources:[0]},
  {text:'The older guide explains what a complete download can still be missing.',sources:[0,1]},
  {text:'Check whether recovery started before comparing two machines.',sources:[0]},
];
type Paragraphs = { text: string; sources: number[] }[];
const told = (rows: Paragraphs, extra = {}) => ({ stories:[{ title:'The first check changed', paragraphs:rows, facts:[], ...extra }] });
const edition: WrittenBriefing = {
  ...meta, state:'ready', headline:'The first check changed', ...told(paragraphs),
  sources: [
    { index:0, title:'Release notes', type:'news', url:'/news/release.819/', date:'2026-12-17' },
    { index:1, title:'Recovery guide', type:'tutorials', url:'/tutorials/recovery.690/', date:'2026-08-01' },
  ],
};
const issue: WrittenBriefing = {
  ...meta, state:'ready', headline:'An update fix arrives as a print fault stays open',
  more:[{ title:'Another article', type:'tutorials', url:'/tutorials/another.7/', date:'2026-12-16' }],
  stories:[
    { title:'The update repair has a workaround', paragraphs:[{text:'The repair now starts on its own.',sources:[0]},{text:'An older guide covers the manual route.',sources:[0,1]}],
      facts:[{kind:'product',value:'Windows 11'},{kind:'kb',value:'KB5034441',release:'2026-12-08',url:'/builds/windows11/26100.2033/',source:'https://support.microsoft.com/help/5034441'},{kind:'error',value:'0x80070005'}],
      why:{basis:'topic',label:'Windows 11'}, topic:{key:'updates',label:'Windows Update'}, issue:'KB5034441' },
    { title:'A print fault has no confirmed cause', paragraphs:[{text:'Reports continue and no cause is confirmed.',sources:[2]}], facts:[], why:{basis:'general'} },
  ],
  sources:[...edition.sources, { index:2, title:'Print reports', type:'news', url:'/news/print.900/', date:'2026-12-15' }],
};
const pref = { version:2, revision:1, topics:[], muted:[], news:true, tutorials:true, alerts:false, automatic:true, caughtUp:0 };
const settings = { preferences:pref, suggestions:['Audio'], library:{saved:[{key:'f'.repeat(64),at:1797552000}],tracked:[]} };
const calls: Record<string,unknown>[] = [];
const ok = (result: unknown) => new Response(JSON.stringify({success:true,result}));
const fail = (code: string,status=403) => new Response(JSON.stringify({error:'UNSAFE server error',code}),{status});
const actions = () => calls.map(c=>c.action);
const button = (name: string) => screen.getByRole('button',{name});
const question = () => screen.getByLabelText('Ask about this briefing');
function useTransport(handler: (body: Record<string,unknown>)=>Response|Promise<Response>) {
  vi.stubGlobal('fetch',vi.fn((_url: string, init: RequestInit)=>{
    expect(init).toMatchObject({credentials:'include',redirect:'error',cache:'no-store'});
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({expected_identity_id:'viewer',_xfToken:'csrf'});
    calls.push(body);
    return handler(body);
  }));
}
function open(manual=false,attempts=new Set<string>(),assist=true) {
  return render(<StrictMode><ForumBriefing features={{ ...features, assist }} attempts={attempts}
    initial={{view:'catchup',briefing:true,manual}} onClose={vi.fn()} onGenerated={vi.fn()}/></StrictMode>);
}
async function submit(text:string) {
  await screen.findByText(edition.headline);
  fireEvent.change(question(),{target:{value:text}});
  fireEvent.click(button('Ask AI'));
}
beforeEach(()=>{
  calls.length=0;
  ChatAPI.setExpectedIdentityId('viewer');
  ChatAPI.setCsrfToken('csrf');
});
afterEach(()=>{
  cleanup();
  ChatAPI.setExpectedIdentityId('');
  ChatAPI.setCsrfToken('');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('exclusive editorial response',()=>{
  it.each([
    { ...edition, items:[{author:'Forbidden',excerpt:'Secret'}] },
    { ...edition, version:2 }, { ...edition, state:'wrong' }, { ...edition, asOf:NaN },
    { ...edition, revision:'' }, { ...edition, headline:'<script>' },
    { ...edition, ...told([]) }, { ...edition, ...told([...paragraphs,...paragraphs]) },
    { ...edition, ...told([{text:'An assertion',sources:[4]}]) },
    { ...edition, ...told([{text:'An assertion',sources:[]}]) },
    { ...edition, version:3 }, { ...edition, stories:[] }, { ...edition, paragraphs },
    { ...edition, ...told(paragraphs,{author:'Forbidden'}) },
    { ...edition, ...told(paragraphs,{facts:[{kind:'kb',value:'KB5034441',release:'2026-12-08',url:'/builds/windows11/26100.2033/',source:'https://outside.test/help/5034441'}]}) },
    { ...edition, ...told(paragraphs,{facts:[{kind:'kb',value:'KB5034441',release:'2026-12-08',url:'/threads/private.1/',source:'https://support.microsoft.com/help/5034441'}]}) },
    { ...edition, ...told(paragraphs,{facts:[{kind:'build',value:'26100.2033',url:'/builds/windows11/26100.2033/'}]}) },
    { ...edition, ...told(paragraphs,{facts:[{kind:'product',value:'<b>Windows</b>'}]}) },
    { ...edition, ...told(paragraphs,{why:{basis:'post',label:'Your reply'}}) },
    { ...edition, ...told(paragraphs,{why:{basis:'topic',label:'user@example.com'}}) },
    { ...edition, ...told(paragraphs,{topic:{key:'Updates!',label:'Windows Update'}}) },
    { ...edition, ...told(paragraphs,{issue:'thread 55'}) },
    { ...edition, more:[{title:'Private',type:'news',date:'2026-12-17',url:'/threads/private.1/'}] },
    { ...edition, more:[{title:'Extra',type:'news',date:'2026-12-17',url:'/news/extra.1/',excerpt:'Secret'}] },
    { ...available, more:undefined },
    { ...edition, sources:[] }, { ...edition, sources:[edition.sources[0],edition.sources[0]] },
    { ...edition, sources:[{...edition.sources[0],excerpt:'Secret'},edition.sources[1]] },
    { ...available, items:[] },
  ])('fails closed on malformed edition %#',row=>{
    expect(()=>checkedBriefing(row as Briefing)).toThrow();
  });
  it.each(['/posts/15/','/threads/private.1/','//outside.test','https://outside.test/news/1/','/news/../','/news/%2e%2e/','/news/test?redirect=foo/'])(
    'rejects non-editorial destinations %s',url=>{
      expect(()=>checkedBriefing({...edition,sources:[{...edition.sources[0],url},edition.sources[1]]})).toThrow();
    });
  it('rejects an answer for a different source revision',()=>{
    expect(()=>checkedAnswer(edition,'a'.repeat(64))).toThrow();
    expect(checkedAnswer(edition,meta.revision)).toEqual(edition);
  });
});

describe('briefing reading flow',()=>{
  it('starts once, sends no activity or article identifiers and shows one connected piece',async()=>{
    useTransport(body=>ok(body.action==='getBriefing'?available:edition));
    open();
    const h=await screen.findByRole('heading',{name:edition.headline});
    expect(h.tagName).toBe('H1');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(document.querySelectorAll('article > p')).toHaveLength(3);
    expect(actions()).toEqual(['getBriefing','writeBriefing']);
    expect(calls[0]).toMatchObject({version:4,rank:true});
    expect(calls[1]).toEqual({action:'writeBriefing',version:4,revision:meta.revision,request_id:expect.stringMatching(/^[a-f\d]{32}$/),_xfToken:'csrf',expected_identity_id:'viewer'});
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/replies to me|unanswered|saved|following|remember this|focus on one|draft a reply|more story actions/i)).toBeNull();
    const rail=within(screen.getByRole('complementary',{name:'Sources'}));
    edition.sources.forEach((s,i)=>{
      expect(rail.getByRole('link',{name:s.title})).toHaveAttribute('href','https://windowsforum.com'+s.url);
      expect(screen.getAllByRole('link',{name:'Source '+(i+1)+', '+s.title})[0]).toHaveAttribute('href','https://windowsforum.com'+s.url);
    });
    expect(document.querySelectorAll('article sup a')).toHaveLength(4);
    expect(screen.getByText('1 min read')).toBeVisible();
    expect(calls).toHaveLength(2);
  });
  it('never bills for direct navigation and only starts after a deliberate request',async()=>{
    useTransport(body=>ok(body.action==='getBriefing'?available:edition));
    open(true);
    fireEvent.click(await screen.findByRole('button',{name:'Create briefing'}));
    await screen.findByText(edition.headline);
    expect(actions()).toEqual(['getBriefing','writeBriefing']);
    expect(calls[0].rank).toBe(false);
  });
  it.each(['quiet','off','caught_up'])('does not fill %s with posts, writing or quiet-day charges',async state=>{
    useTransport(()=>ok({...meta,state}));
    open();
    await screen.findByText(state==='off'?'Choose your sources':'You’re caught up');
    expect(actions()).toEqual(['getBriefing']);
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByText('Create briefing')).toBeNull();
  });
  it('shows a checked edition on re-entry without asking for another draft',async()=>{
    useTransport(()=>ok(edition));
    open(true);
    await screen.findByText(edition.headline);
    fireEvent(document,new Event('visibilitychange'));
    // The verified page stays in place while it is rechecked.
    expect(screen.getByText(edition.headline)).toBeVisible();
    await waitFor(()=>expect(calls).toHaveLength(2));
    expect(await screen.findByText(edition.headline)).toBeVisible();
    expect(calls.every(c=>c.action==='getBriefing'&&c.rank===false)).toBe(true);
  });
  it('does not silently retry after failure',async()=>{
    const attempts=new Set<string>();
    useTransport(c=>c.action==='writeBriefing'?fail('draft_incomplete',502):ok(available));
    const mounted=open(false,attempts);
    await screen.findByText(/couldn’t prepare/);
    expect(document.body.textContent).not.toMatch(/UNSAFE|caught up/);
    mounted.unmount();open(false,attempts);
    await screen.findByText('Create briefing');
    expect(actions()).toEqual(['getBriefing','writeBriefing','getBriefing']);
  });
  it('cancels a generation and ignores the late response',async()=>{
    let finish!: (r:Response)=>void;
    useTransport(c=>c.action==='writeBriefing'?new Promise(resolve=>{finish=resolve;}):ok(available));
    open();
    fireEvent.click(await screen.findByRole('button',{name:'Stop'}));
    await act(async()=>{finish(ok(edition));});
    expect(screen.queryByText(edition.headline)).toBeNull();
    expect(button('Create briefing')).toBeEnabled();
    expect(calls).toHaveLength(2);
  });
  it('never writes when assistance is disabled',async()=>{
    useTransport(()=>ok(available));open(false,new Set(),false);
    await screen.findByText(/writing is unavailable/);
    expect(calls[0].rank).toBe(false);
    expect(calls).toHaveLength(1);
  });
  it('does not display mixed-version responses or raw errors on outage',async()=>{
    useTransport(()=>ok({...edition,items:[{author:'Forbidden',excerpt:'Sensitive text'}]}));
    open();
    await screen.findByText(/couldn’t check/);
    expect(document.body.textContent).not.toMatch(/Forbidden|Sensitive|caught up|first check changed/);
    expect(actions()).toEqual(['getBriefing']);
  });
  it('marks the public fallback and clears both answers on permission loss',async()=>{
    let valid=true;
    useTransport(c=>valid?ok({...edition,community:true,...(c.question?told([{text:'One follow-up answer.',sources:[0,1]}]):{})}):fail('forum_disabled'));
    open();
    await submit('What changed?');
    expect(await screen.findByText('One follow-up answer.')).toBeVisible();
    expect(screen.getByText('Around WindowsForum')).toBeVisible();
    valid=false;
    fireEvent(document,new Event('visibilitychange'));
    await screen.findByText(/no longer available/);
    expect(document.body.textContent).not.toMatch(/follow-up answer|first check changed|UNSAFE/);
  });
  it('keeps an unsent question on failed follow-up and never transfers excerpts',async()=>{
    useTransport(c=>c.action==='writeBriefing'?fail('draft_incomplete',502):ok(edition));
    open();
    await submit('Which release?');
    await screen.findByText(/still here/);
    expect(question()).toHaveValue('Which release?');
    expect(calls[1]).toMatchObject({revision:meta.revision,question:'Which release?'});
    expect(JSON.stringify(calls)).not.toMatch(/excerpt|title|posts|history|source|ids|passage/i);
  });
  it('keeps earlier answers, offers each prompt once and bills one request per question',async()=>{
    useTransport(c=>ok(c.question?{...edition,...told([{text:'Answer to '+c.question,sources:[0]}]),sources:[edition.sources[0]]}:edition));
    open(true);
    await screen.findByText(edition.headline);
    fireEvent.click(button('What should I check first?'));
    await screen.findByText('Answer to What should I check first?');
    expect(screen.queryByRole('button',{name:'What should I check first?'})).toBeNull();
    expect(button('Who does this affect?')).toBeEnabled();
    await submit('Which build?');
    await screen.findByText('Answer to Which build?');
    expect(screen.getByText('Answer to What should I check first?')).toBeVisible();
    expect(question()).toHaveValue('');
    expect(actions()).toEqual(['getBriefing','writeBriefing','writeBriefing']);
    expect(calls.slice(1).map(c=>c.question)).toEqual(['What should I check first?','Which build?']);
    expect(document.querySelectorAll('.wf-edition-answer sup')).toHaveLength(0);
  });
  it('checks for a newer edition on request without writing',async()=>{
    useTransport(()=>ok(edition));
    open(true);
    await screen.findByText(edition.headline);
    fireEvent.click(button('Check for a newer briefing'));
    await screen.findByText('This is the latest briefing.');
    expect(screen.getByText(edition.headline)).toBeVisible();
    expect(calls.map(c=>[c.action,c.rank])).toEqual([['getBriefing',false],['getBriefing',false]]);
  });
  it('marks codes for scanning without changing the text',async()=>{
    useTransport(()=>ok({...edition,...told([{text:'KB5034441 can stop with 0x80070005 before it finishes.',sources:[0,1]}])}));
    open(true);
    await screen.findByText(edition.headline);
    expect([...document.querySelectorAll('article code')].map(c=>c.textContent)).toEqual(['KB5034441','0x80070005']);
    expect(document.querySelector('article > p')!.textContent).toBe('KB5034441 can stop with 0x80070005 before it finishes.12');
  });
  it('offers settings and public sections instead of a paid action when nothing is new',async()=>{
    useTransport(c=>ok(c.action==='getBriefingSettings'?settings:{...meta,state:'quiet'}));
    open();
    await screen.findByText('You’re caught up');
    expect(screen.getByRole('link',{name:'Browse Windows News'})).toHaveAttribute('href','https://windowsforum.com/news/');
    expect(screen.getByRole('link',{name:'Browse Tutorials'})).toHaveAttribute('href','https://windowsforum.com/tutorials/');
    fireEvent.click(button('Adjust topics and sources'));
    await screen.findByLabelText('Topics to follow');
    expect(actions()).toEqual(['getBriefing','getBriefingSettings']);
  });
  it('reads several stories with their own facts, reasons and a list of other articles',async()=>{
    useTransport(()=>ok(issue));
    open(true);
    await screen.findByRole('heading',{level:1,name:issue.headline});
    const nav=within(screen.getByRole('navigation',{name:'In this briefing'}));
    expect(nav.getAllByRole('button').map(b=>b.textContent)).toEqual(issue.stories.map(s=>s.title));
    issue.stories.forEach(s=>expect(screen.getByRole('heading',{level:2,name:s.title})).toBeVisible());
    fireEvent.click(nav.getByRole('button',{name:issue.stories[1].title}));
    expect(screen.getByRole('heading',{level:2,name:issue.stories[1].title})).toHaveFocus();
    expect(screen.getByText('2 stories')).toBeVisible();
    const first=within(screen.getByRole('region',{name:issue.stories[0].title}));
    expect(first.getByText('You follow “Windows 11”')).toBeVisible();
    expect(first.getByRole('link',{name:'Build details for KB5034441'})).toHaveAttribute('href','https://windowsforum.com/builds/windows11/26100.2033/');
    expect(first.getByRole('link',{name:'Microsoft article for KB5034441'})).toHaveAttribute('href','https://support.microsoft.com/help/5034441');
    expect(first.getByText('0x80070005').tagName).toBe('CODE');
    expect(within(screen.getByRole('region',{name:issue.stories[1].title})).getByText('A general pick from this week’s articles')).toBeVisible();
    expect(document.querySelectorAll('article sup a')).toHaveLength(4);
    const also=within(screen.getByRole('region',{name:'Also this week'}));
    expect(also.getByRole('link',{name:'Another article'})).toHaveAttribute('href','https://windowsforum.com/tutorials/another.7/');
    expect(actions()).toEqual(['getBriefing']);
  });
  it('saves one choice about a story without AI, pauses follow-ups and can take it back',async()=>{
    let less=false;
    useTransport(c=>ok(c.action==='tuneBriefing'?(less=c.operation!=='undo',{applied:c.operation,target:'updates',changed:true})
      :less?{...meta,revision:'d'.repeat(64),state:'available'}:issue));
    open(true);
    await screen.findByRole('heading',{level:1,name:issue.headline});
    const first=within(screen.getByRole('region',{name:issue.stories[0].title}));
    expect(first.getByRole('button',{name:'Follow KB5034441'})).toBeEnabled();
    fireEvent.click(first.getByRole('button',{name:'Less about Windows Update'}));
    await screen.findByText(/You’ll see less about Windows Update\./);
    expect(calls[1]).toEqual({action:'tuneBriefing',version:4,operation:'less',story:0,revision:meta.revision,_xfToken:'csrf',expected_identity_id:'viewer'});
    expect(screen.getByText(issue.headline)).toBeVisible();
    expect(screen.queryByLabelText('Ask about this briefing')).toBeNull();
    expect(screen.queryByRole('button',{name:'Less about Windows Update'})).toBeNull();
    fireEvent(document,new Event('visibilitychange'));
    expect(actions()).toEqual(['getBriefing','tuneBriefing','getBriefing']);
    expect(button('Create new briefing')).toBeEnabled();
    fireEvent.click(button('Undo'));
    await screen.findByText('Undone.');
    expect(calls[3]).toMatchObject({action:'tuneBriefing',operation:'undo',of:'less',target:'updates'});
    expect(calls[3]).not.toHaveProperty('revision');
    expect(question()).toBeEnabled();
    expect(actions()).toEqual(['getBriefing','tuneBriefing','getBriefing','tuneBriefing','getBriefing']);
  });
  it('keeps the briefing current when a choice does not change the selection',async()=>{
    useTransport(c=>ok(c.action==='tuneBriefing'?{applied:'follow',target:'KB5034441',changed:true}:issue));
    open(true);
    await screen.findByRole('heading',{level:1,name:issue.headline});
    fireEvent.click(button('Follow KB5034441'));
    expect(await screen.findByText('You’re following KB5034441. News about it will lead your briefing.')).toBeVisible();
    expect(question()).toBeEnabled();
    expect(button('Undo')).toBeEnabled();
    expect(screen.queryByRole('button',{name:'Create new briefing'})).toBeNull();
    expect(calls.every(c=>c.action!=='writeBriefing')).toBe(true);
  });
  it('creates a new briefing after a choice only when asked',async()=>{
    let tunedNow=false;
    const next={...edition,revision:'d'.repeat(64),headline:'A different lead'};
    useTransport(c=>{
      if (c.action==='tuneBriefing') { tunedNow=true; return ok({applied:'mute',target:'updates',changed:true}); }
      if (c.action==='writeBriefing') return ok(next);
      return ok(tunedNow?{...meta,revision:next.revision,state:'available'}:issue);
    });
    open(true);
    await screen.findByRole('heading',{level:1,name:issue.headline});
    fireEvent.click(within(screen.getByRole('region',{name:issue.stories[0].title})).getByRole('button',{name:'Mute Windows Update'}));
    await screen.findByText(/Windows Update is muted\./);
    expect(actions()).toEqual(['getBriefing','tuneBriefing','getBriefing']);
    fireEvent.click(button('Create new briefing'));
    await screen.findByRole('heading',{level:1,name:'A different lead'});
    expect(calls.map(c=>[c.action,c.rank,c.revision])).toEqual([['getBriefing',false,undefined],['tuneBriefing',undefined,meta.revision],
      ['getBriefing',false,undefined],['getBriefing',true,undefined],['writeBriefing',undefined,next.revision]]);
  });
  it('lists other recent articles when there is nothing new to write',async()=>{
    useTransport(()=>ok({...meta,state:'caught_up',more:issue.more}));
    open();
    await screen.findByText('You’re caught up');
    expect(screen.getByRole('link',{name:'Another article'})).toBeVisible();
    expect(screen.queryByRole('link',{name:'Browse Windows News'})).toBeNull();
    expect(screen.queryByRole('button',{name:/create/i})).toBeNull();
    expect(actions()).toEqual(['getBriefing']);
  });
  it('edits topics as chips and saves only values the server accepts',async()=>{
    useTransport(c=>ok(c.action==='getBriefingSettings'?{...settings,preferences:{...pref,topics:['Windows Update']}}:c.action==='saveForumPreferences'?{preferences:pref}:edition));
    open(true);
    await screen.findByText(edition.headline);
    fireEvent.click(button('Settings'));
    const follow=await screen.findByLabelText('Topics to follow');
    fireEvent.change(follow,{target:{value:'Wi-Fi, windows update, KB5034441,'}});
    expect(screen.getByRole('button',{name:'Remove Wi-Fi'})).toBeVisible();
    expect(screen.getByRole('button',{name:'Remove KB5034441'})).toBeVisible();
    fireEvent.change(follow,{target:{value:'bad@topic'}});
    fireEvent.keyDown(follow,{key:'Enter'});
    expect(screen.getByRole('alert')).toHaveTextContent(/letters, numbers/);
    expect(screen.queryByRole('button',{name:'Remove bad@topic'})).toBeNull();
    fireEvent.change(follow,{target:{value:''}});
    fireEvent.click(button('Remove Windows Update'));
    fireEvent.change(screen.getByLabelText('Muted topics'),{target:{value:'Xbox'}});
    fireEvent.blur(screen.getByLabelText('Muted topics'));
    fireEvent.click(button('Follow Audio'));
    expect(screen.queryByRole('button',{name:'Mute Audio'})).toBeNull();
    fireEvent.click(button('Save settings'));
    await screen.findByText(edition.headline);
    expect(calls[2]).toMatchObject({action:'saveForumPreferences',topics:['Wi-Fi','KB5034441','Audio'],muted:['Xbox']});
  });
  it('answers a selection question locally and rejects a private value',async()=>{
    useTransport(()=>ok(edition));open();
    await submit('What are you showing me exactly?');
    await screen.findByText(/Use Settings to change/);
    await submit('Is this right? user@example.com');
    await screen.findByText(/Remove private/);
    expect(actions()).toEqual(['getBriefing']);
  });
  it.each(['Who replied to me?','Show my watched threads','My unanswered questions'])('routes %s to XenForo without AI', async q=>{
    useTransport(()=>ok(edition));open();
    await submit(q);
    const next=nativeForum(forumIntent(q)?.view)!;
    expect(screen.getByText(next.label)).toHaveAttribute('href',next.url);
    expect(actions()).toEqual(['getBriefing']);
  });
  it('edits sources separately and never charges when saving preferences',async()=>{
    useTransport(c=>ok(c.action==='getBriefingSettings'?settings:c.action==='saveForumPreferences'?{preferences:pref}:edition));
    open();
    await screen.findByText(edition.headline);
    fireEvent.click(button('Settings'));
    expect(await screen.findByLabelText('Windows News')).toBeChecked();
    expect(screen.getByLabelText('Tutorials')).toBeChecked();
    expect(screen.getByLabelText('Security alerts')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Windows News'));
    fireEvent.click(screen.getByLabelText('Security alerts'));
    fireEvent.click(button('Mute Audio'));
    fireEvent.click(screen.getByLabelText(/Suggest topics/));
    fireEvent.click(button('Save settings'));
    await screen.findByText(edition.headline);
    expect(actions()).toEqual(['getBriefing','getBriefingSettings','saveForumPreferences','getBriefing']);
    expect(calls[2]).toMatchObject({version:2,automatic:false,news:false,tutorials:true,alerts:true,muted:['Audio']});
    expect(calls[3].rank).toBe(false);
  });
  it('exposes only removal and requires confirmation before clearing all data',async()=>{
    useTransport(c=>ok(c.action==='getBriefing'?edition:settings));
    open();
    await screen.findByText(edition.headline);
    fireEvent.click(button('Settings'));
    fireEvent.click(await screen.findByText('Manage briefing data'));
    fireEvent.click(button('Remove'));
    await screen.findByText('Removed.');
    expect(calls[2]).toMatchObject({action:'clearBriefingData',bucket:'saved',key:settings.library.saved[0].key});
    fireEvent.click(button('Clear briefing data'));
    expect(calls).toHaveLength(3);
    fireEvent.click(button('Clear all'));
    await screen.findByText(/Topic settings kept/);
    expect(calls[3]).toMatchObject({action:'clearBriefingData',bucket:'all'});
    expect(actions()).not.toContain('writeBriefing');
  });
});
