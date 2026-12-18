import assert from 'node:assert/strict';
import { composer, prepare } from './browser-chat-fixture.mjs';

// Runs in a fresh browser with a synthetic member and no model or forum writes.
export function installEdition({ state='available', community=false, audio, four=false, short=false, legacy=false }={}) {
  const lab = globalThis.chatLab;
  const more = [
    {type:'tutorials',title:'Fix spatial sound that is greyed out',date:'2026-12-18',url:'/tutorials/spatial-sound.901/'},
    {type:'news',title:'A preview build widens the scrollbars',date:'2026-12-16',url:'/news/preview-scrollbars.902/'},
  ];
  const meta = { version:4, asOf:Math.floor(Date.now()/1000),revision:'c'.repeat(64),audio:true,community,more };
  const paragraphs = [
      { text:'Windows can finish downloading an update and still fail at 99%. Even with the whole package on disk, Windows may be missing a component it needs to finish the installation.', sources:[0] },
      { text:'Yesterday’s news changes what to try first. On affected PCs, Windows Update may now start a repair on its own after error 0x800f081f. That moves the manual repair in the older guide further down the list.', sources:[0,1] },
      { text:'To tell whether the workaround helped, look past the first failure. Did Windows start a repair, and did the next installation finish? Those two details tell you more than another screenshot of the same error code.', sources:[0] },
  ];
  const article = {
    ...meta,state:'ready',headline:'Why a Windows update can fail at 99%',
    stories:[
      { title:'The update repair now starts on its own', paragraphs,
        facts:[
          {kind:'product',value:'Windows 11'},
          {kind:'kb',value:'KB5135566',release:'2026-12-08',url:'/builds/windows11/26300.10248/',source:'https://support.microsoft.com/help/5135566'},
          {kind:'error',value:'0x800F081F'},
        ],
        why:{basis:'topic',label:'Windows Update'}, topic:{key:'updates',label:'Windows Update'}, issue:'KB5135566' },
      { title:'A virtual machine update closes an escape route',
        paragraphs:[{ text:'A new virtualization release adds support for the latest Windows version and closes a route from a guest to its host. The release is documented, but reports about a rival product remain unconfirmed.', sources:[2] }],
        facts:[{kind:'version',value:'26H2'},{kind:'cve',value:'CVE-2026-149556'}],
        why:{basis:'general'} },
    ],
    sources:[
      {index:0,type:'news',title:'Automatic repair for the December update',date:'2026-12-17',url:'/news/automatic-repair.867/'},
      {index:1,type:'tutorials',title:'Why Windows Update reports 0x800f081f',date:'2026-08-16',url:'/tutorials/recovery.840/'},
      {index:2,type:'news',title:'Workstation release fixes a guest escape',date:'2026-12-17',url:'/news/workstation.868/'},
    ],
  };
  if (four) paragraphs.push({text:'The testing so far covers one Windows build. A preview build may behave differently even if it shows the same error.',sources:[0]});
  if (short) {paragraphs.length=1;article.stories.length=1;article.sources.length=1;}
  const prefs={version:legacy?1:2,revision:1,legacyOff:legacy,news:!legacy,tutorials:!legacy,alerts:false,automatic:true,muted:[],topics:['Windows Update'],caughtUp:0};
  const settings={preferences:prefs,suggestions:['Audio','Microsoft 365'],library:{saved:[{key:'a'.repeat(64),at:meta.asOf}],tracked:[]}};
  lab.actions=[];
  lab.editionState=state;
  lab.memberAction=(req,respond)=>{
    lab.actions.push(req);
    const ok=result=>respond({success:true,result});
    if (req._xfToken!=='synthetic'||req.expected_identity_id!=='1'.repeat(64)) return respond({code:'identity_changed'},409);
    const current=lab.editionState;
    if (current==='denied') return respond({code:'forum_disabled',error:'Unavailable'},403);
    if (req.action==='getBriefingSettings') return ok(settings);
    if (req.action==='saveForumPreferences') {
      Object.assign(prefs,{news:req.news,tutorials:req.tutorials,alerts:req.alerts,revision:prefs.revision+1});
      lab.editionState='available';
      return ok({preferences:prefs});
    }
    if (req.action==='clearBriefingData') {settings.library.saved=[];return ok(settings);}
    if (req.action==='markBriefingViewed') return ok({viewed:true});
    if (req.action==='tuneBriefing') {
      if (req.version!==4||(req.operation!=='undo'&&req.revision!==meta.revision)) return respond({code:'forum_disabled'},403);
      lab.tuned=req.operation!=='undo';
      return ok({applied:req.operation,target:req.operation==='follow'?'KB5135566':'updates',changed:true});
    }
    if (req.action==='getBriefing') {
      if (lab.tuned) return ok({...meta,revision:'d'.repeat(64),state:'available'});
      if (current==='error') return respond({error:'Sensitive provider data',code:'forum_unavailable'},503);
      if (current==='old') return ok({ items:[{ author:'Hidden Author', excerpt:'A hidden reply' }] });
      if (current==='ready') return ok(article);
      return ok({...meta,state:current});
    }
    if (req.action!=='writeBriefing'||req.revision!==meta.revision||req.version!==4) return respond({code:'forum_disabled'},403);
    if (lab.rejectWriting) return respond({error:'Sensitive failure',code:'draft_incomplete'},502);
    if (lab.verification&&!req.captcha_token) return respond({code:'captcha_required',captcha_required:true},403);
    if (req.question) return ok({...article, headline:'The installation step matters', sources:article.sources.slice(0,2), stories:[{
      title:'The installation step matters', facts:[], paragraphs:[
        {text:'Compare the build and the stage of failure. The older guide covers manual repair, while this release can start repair automatically.', sources:[0,1]},
      ]}]});
    lab.editionState='ready';
    return ok(article);
  };
  if (audio) {
    const previous=globalThis.fetch;
    globalThis.fetch=async (url,init)=>{
      if (String(url).includes('/tts.php')) {
        lab.spoken=String(init.body);
        return new Response(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)),{headers:{'Content-Type':'audio/ogg'}});
      }
      return previous(url,init);
    };
  }
}

export async function checkEdition(browser, origin, fixturePage) {
  for (const mobile of [false,true]) {
    const {context,errors}=await prepare(browser,{member:true,myForum:true,holdIdentity:true,mobile,
      viewport:mobile?{width:320,height:700}:{width:1280,height:820}});
    try {
      const p=await fixturePage(context);
      const b=name=>p.getByRole('button',{name,exact:true});
      const link=p.getByRole('link',{name:'Briefing',exact:true});
      const heading=p.getByRole('heading',{name:'Why a Windows update can fail at 99%'});
      const setup=async()=>{
        await p.waitForFunction(()=>!!globalThis.chatLab.releaseIdentity);
        await p.evaluate(installEdition,{});
        await p.evaluate(()=>globalThis.chatLab.releaseIdentity());
      };
      const writes=()=>p.evaluate(()=>globalThis.chatLab.actions.filter(a=>a.action==='writeBriefing'));
      await p.goto(origin+'/ai/briefing/');
      await setup();
      await b('Create briefing').waitFor();
      assert.equal((await writes()).length,0);
      await p.reload();
      await setup();
      await b('Create briefing').waitFor();
      assert.equal((await writes()).length,0);
      await b('Back to chat').click();
      if (mobile) await p.evaluate(()=>{globalThis.chatLab.verification=true;});
      await p.locator(composer).fill('Unsent text stays in chat');
      if(mobile)await b('Open chat history').click();
      await link.click();
      const continuations=Number(mobile);
      if (mobile) {
        await p.waitForFunction(()=>!!globalThis.chatLab.challenge);
        const box=await p.getByRole('group',{name:'Security check'}).boundingBox();
        assert(box.x>=0 && box.width>=300 && box.x+box.width<=320);
        await p.evaluate(()=>{
          const challenge=globalThis.chatLab.challenge;
          globalThis.chatLab.verification=false;
          challenge.callback('synthetic-token');
          challenge.callback('duplicate-token');
        });
        await heading.waitFor();
        const jobs=await writes();
        assert.equal(jobs.length,2);
        assert.equal(jobs[0].request_id,jobs[1].request_id);
        assert.equal(jobs[1].captcha_token,'synthetic-token');
      }
      await heading.waitFor();
      assert.equal(new URL(p.url()).pathname,'/ai/briefing/');
      assert.equal((await writes()).length,1+continuations);
      assert.equal(await p.locator('.wf-edition-story').count(),2);
      assert.equal(await p.locator('.wf-edition-story > p:not(.wf-edition-why)').count(),4);
      // Each story is reachable from the list at the top and takes focus there.
      const second=p.getByRole('heading',{level:2,name:'A virtual machine update closes an escape route'});
      await p.getByRole('navigation',{name:'In this briefing'}).getByRole('button',{name:'A virtual machine update closes an escape route'}).click();
      assert(await second.evaluate(el=>el===globalThis.document.activeElement));
      const facts=p.getByRole('region',{name:'The update repair now starts on its own'});
      assert.equal(new URL(await facts.getByRole('link',{name:'Build details for KB5135566'}).getAttribute('href')).pathname,'/builds/windows11/26300.10248/');
      assert.equal(await facts.getByRole('link',{name:'Microsoft article for KB5135566'}).getAttribute('href'),'https://support.microsoft.com/help/5135566');
      assert.equal(await p.getByRole('region',{name:'Also this week'}).getByRole('link').count(),2);
      assert.equal(await p.getByRole('dialog').count(),0);
      assert.equal(await p.getByRole('combobox').count(),0);
      const section=p.getByRole('region',{name:'Forum briefing'});
      assert(!/Replies to me|Unanswered|Focus on one thread|Saved|Filters|Draft a reply/.test(await section.innerText()));
      // Sources are readable without a click: beside the text when there
      // is room, below it on a phone, with every marker inside the column.
      const rail=p.getByRole('complementary',{name:'Sources'});
      const source=rail.getByRole('link',{name:'Automatic repair for the December update',exact:true});
      await source.focus();
      assert.equal(await rail.getByRole('link').count(),3);
      assert.equal(await p.locator('article sup a').count(),5);
      assert.equal(await p.locator('.wf-edition-story > p code').innerText(),'0x800f081f');
      assert.equal(await p.locator('.wf-chat-window').evaluate(el=>el.scrollTop),0);
      const text=await p.locator('.wf-edition-article').boundingBox();
      const side=await rail.boundingBox();
      if (mobile) assert(side.y>=text.y+text.height && side.x===text.x);
      else assert(side.x>=text.x+text.width && side.y<text.y+text.height && text.width>=560);
      for (const mark of await p.locator('article sup a').all()) {
        const m=await mark.boundingBox();
        assert(m.x>=text.x && m.x+m.width<=text.x+text.width+1);
      }
      assert.equal(await section.evaluate(el=>globalThis.getComputedStyle(el).outlineStyle),'none');
      const input=p.getByLabel('Ask about this briefing');
      await input.fill('Who replied to me?');
      await input.press('Enter');
      await p.getByRole('link',{name:'View replies in XenForo Alerts'}).waitFor();
      assert.equal((await writes()).length,1+continuations);
      await input.fill('What should I compare?');
      await input.press('Enter');
      await p.getByText(/Compare the build and the stage/).waitFor();
      assert.equal((await writes()).length,2+continuations);
      assert.equal(await p.getByRole('heading',{name:'What should I compare?'}).count(),1);
      assert.equal(await p.getByRole('group',{name:'Ask a follow-up'}).getByRole('button').count(),3);
      assert.equal(await p.locator('.wf-brief-scroll').evaluate(el=>el.scrollWidth-el.clientWidth),0);
      await p.goBack();
      await p.locator(composer).waitFor();
      assert.equal(await p.locator(composer).inputValue(),'Unsent text stays in chat');
      await p.goForward();
      await heading.waitFor();
      assert.equal((await writes()).length,2+continuations);
      // A choice about a story is saved without AI. The text stays, follow-ups
      // pause, and Undo brings the same briefing back.
      await facts.getByText('Tune',{exact:true}).click();
      await facts.getByRole('button',{name:'Less about Windows Update'}).click();
      await p.getByText(/You’ll see less about Windows Update/).waitFor();
      assert.equal(await heading.count(),1);
      assert.equal(await input.count(),0);
      const bar=await p.locator('.wf-brief-stale').boundingBox();
      const column=await p.locator('.wf-brief-rest').boundingBox();
      assert(bar.x>=column.x && bar.x+bar.width<=column.x+column.width+1);
      await b('Undo').click();
      await p.getByText('Undone.',{exact:true}).waitFor();
      await input.waitFor();
      assert.equal((await writes()).length,2+continuations);
      assert.equal(await p.locator('.wf-brief-scroll').evaluate(el=>el.scrollWidth-el.clientWidth),0);
      await b('Settings').click();
      await p.getByLabel('Tutorials',{exact:true}).waitFor();
      const topics=p.getByLabel('Topics to follow');
      await topics.fill('Wi-Fi');
      await topics.press('Enter');
      await b('Remove Wi-Fi').waitFor();
      assert.equal(await p.locator('.wf-forum-settings').count(),1);
      const legend=await p.locator('.wf-forum-settings fieldset > b').first().boundingBox();
      const card=await p.locator('.wf-forum-settings fieldset').first().boundingBox();
      assert(legend.y>=card.y+8);
      assert(await p.getByLabel('Windows News').isChecked());
      assert(!await p.getByLabel('Security alerts').isChecked());
      await b('Cancel').click();
      await heading.waitFor();
      assert.equal((await writes()).length,2+continuations);
      const actions=await p.evaluate(()=>globalThis.chatLab.actions);
      assert(!JSON.stringify(actions).match(/excerpt|items|history|threads|ids|expected_member|getForumActivity|assistForumPosts|author/));
      assert(!await p.evaluate(()=>/Automatic repair for|What should I compare|Why a Windows update/.test(JSON.stringify({...localStorage,...sessionStorage}))));
      await p.evaluate(()=>{globalThis.chatLab.editionState='denied';globalThis.document.dispatchEvent(new Event('visibilitychange'));});
      await p.getByText(/no longer available/).waitFor();
      assert.equal(await heading.count(),0);
      await p.evaluate(()=>{
        globalThis.chatLab.switched=true;
        globalThis.dispatchEvent(new Event('wf-chat-identity-changed'));
      });
      await section.waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
}
