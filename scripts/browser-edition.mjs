import assert from 'node:assert/strict';
import { composer, prepare } from './browser-chat-fixture.mjs';

// Called inside an isolated browser context. All data and actions are synthetic.
export function installEdition({ sample, old, audio, silent, changed } = {}) {
  const lab = globalThis.chatLab;
  const fixtures = {
    saved: [], tracked: [], issues: [], dismissed: [], less: [],
  };
  const features = { presentation: true, ranking: true, audio: true, builds: true, library: true, research: true, extraction: true };
  const prefs = { version: old ? 1 : 2, revision: 1, tutorials: !old, news: !old, alerts: false, automatic: true,
    topics: ['USB-C'], muted: [], legacyOff: !!old, caughtUp: 0 };
  const base = { public: true, useful: true, canReply: true, canQuote: true, unread: true, accepted: false,
    category: 'audio', forum: 'Windows Help', kind: 'joined', time: Math.floor(Date.now()/1000) - 7200 };
  const posts = [
    { id: 1, kind: 'quote', author: 'Mira', title: 'Sound after a meeting',
      excerpt: 'The meeting ended, but the laptop speakers stayed silent. Which output is selected in the app?',
      change: changed ? 'correction' : null },
    { id: 2, article: true, forum: 'Windows Tutorials', type: 'tutorials', passage: 'e'.repeat(16),
      linkedTo: 1, why: 'Covers Volume Mixer', heading: 'Choose app output', author: 'Editor', reference: true,
      title: 'Select a playback device for each app', time: base.time - 35 * 86400,
      excerpt: 'Open Settings → System → Sound → Volume Mixer. Check the output device beside the meeting app.' },
    { id: 3, author: 'Rae', category: 'updates', title: 'Update failed during setup', codes: ['KB7000123'], kind: 'own',
      excerpt: 'The optional update KB7000123 stopped while checking a sample driver.' },
    { id: 4, article: true, type: 'news', linkedTo: 3, forum: 'Windows News', why: 'Same update KB7000123',
      author: 'Lee', category: 'updates', title: 'Update paused for a driver check', codes: ['KB7000123'],
      excerpt: 'The test team paused the rollout while investigating a particular driver. No fix has been announced.' },
  ].map(p => ({ ...base, ...p, thread: p.id + 10, revision: String(p.id).repeat(64), url: '/posts/' + p.id + '/' }));
  lab.actions = [];
  lab.memberAction = (req, respond) => {
    lab.actions.push(req);
    const ok = result => respond({ success: true, result });
    if (req._xfToken !== 'synthetic' || req.expected_identity_id !== '1'.repeat(64)) return respond({ code: 'identity_changed' }, 409);
    if (req.action === 'getForumActivity') {
      const items = posts.filter(p => !p.article || prefs[p.type]);
      return ok({ preferences: prefs, snapshot: base.time, cursor: null, partial: false, items: silent ? [] : items,
        edition: { version: 2, features, library: fixtures }, articles: prefs.news || prefs.tutorials,
        inferred: [{topic: 'Audio', basis: 'read'}] });
    }
    if (req.action === 'saveForumPreferences') {
      Object.assign(prefs, { news: req.news, tutorials: req.tutorials, alerts: req.alerts, revision: prefs.revision+1, version: 2, legacyOff: false });
      return ok({ preferences: prefs });
    }
    if (req.action === 'getBriefingLibrary') return ok({ items: posts.filter(p => fixtures[req.bucket].includes(p.thread)), library: fixtures });
    if (req.action === 'verifyBriefing') return ok({ valid: true });
    if (req.action === 'updateBriefing') {
      const field = { save: 'saved', track: 'tracked', less: 'less', dismiss: 'dismissed' }[req.operation];
      if (field) fixtures[field].push(field === 'less' ? 'audio' : req.items[0].id + 10);
      if (req.operation === 'remove') fixtures[req.bucket] = fixtures[req.bucket].filter(id => id !== req.target);
      if (req.operation === 'clear') for (const key of Object.keys(fixtures)) fixtures[key] = [];
      return ok({ library: fixtures });
    }
    if (req.action === 'checkBriefingBuild') return ok({ status: 'match', kb: req.kb, builds: ['88000.345'],
      release: '2026-12-14', source: 'https://support.microsoft.com/help/7000123', url: '/builds/windows11/88000.345/' });
    if (req.action !== 'assistForumPosts') throw new Error('Unexpected request ' + req.action);
    if (req.mode === 'research') return ok({ findings: [{ kind: 'open', headline: 'Output routing needs checking',
      ids: [1, 2], text: 'The app and the system can have different outputs. The original report does not identify the selected output.' }] });
    if (req.question === 'What should I compare?') return ok({ findings: [{ kind: 'change', headline: 'Compare the two outputs',
      text: 'Look at the app output and the Windows default.', ids: [1, 2] }] });
    return ok(sample || { findings: [
      { kind: 'change', headline: 'The meeting app may still be using the headset', ids: [1, 2].filter(id => req.ids.includes(id)),
        text: 'Mira asked which output the app uses after a call. Windows and the app can route sound to different devices.',
        why: 'The Volume Mixer guide shows where to compare the two settings.', next: 'setting' },
      { kind: 'change', headline: 'A driver check paused the rollout', ids: [3, 4].filter(id => req.ids.includes(id)),
        text: 'The team is investigating the driver. The pause only covers some machines.', next: 'build' },
    ].filter(f => f.ids.length) });
  };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/tts.php')) return previous(url, init);
    lab.speech = JSON.parse(init.body).text;
    if (!audio) return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => { lab.audioAborted = true; reject(new Error('stopped')); });
    });
    return new Response(Uint8Array.from(atob(audio), c => c.charCodeAt(0)), {headers:{'Content-Type':'audio/ogg'}});
  };
}

export async function checkEdition(browser, origin, makePage) {
  const { context, errors } = await prepare(browser, { member: true, myForum: true, viewport: { width: 1280, height: 820 } });
  try {
    const p = await makePage(context);
    await p.goto(origin + '/pages/ai/');
    const input = p.locator(composer);
    await input.fill('Existing unsent text');
    await p.evaluate(installEdition, { changed: true });
    await p.getByRole('link', {name:'Briefing',exact:true}).click();
    const b = name => p.getByRole('button', {name, exact:true});
    const first = p.locator('article.wf-story').first();
    const action = name => first.getByRole('button', {name,exact:true});
    await b('Show the guide').waitFor();
    assert(!await p.evaluate(() => performance.getEntriesByType('resource').some(e => e.name.includes('/StoryTools-'))));
    const calls = () => p.evaluate(() => globalThis.chatLab.actions);
    const turn = (await calls()).find(r => r.mode === 'summary');
    assert.deepEqual(turn.ids, [1,3,2,4]);
    assert.equal(turn.evidence.find(r => r.id === 2).anchor, 1);
    assert(!JSON.stringify(turn).includes('Mira'));
    await b('Show the guide').click();
    await p.getByText('Choose app output').waitFor();
    await b('Close story details').click();
    await action('Save story').click();
    await action('Remove saved story').waitFor();
    await b('Saved').click();
    await p.locator('.wf-reader-library').getByText('Sound after a meeting').waitFor();
    await b('Briefing').click();
    await action('More story actions').click();
    await action('Follow discussion').click();
    await action('Unfollow').waitFor();
    await action('Compare evidence').click();
    assert.equal(await p.locator('.wf-story-panel .wf-passage').count(), 2);
    await b('Close story details').click();
    await action('Research in depth').click();
    await b('Research · 1 AI request').click();
    await p.getByText('Output routing needs checking').waitFor();
    await b('Close story details').click();
    await b('Compare builds').click();
    await p.getByLabel('Your build, version or KB').fill('88000.345');
    await b('Check release').click();
    await p.getByText('Exact match in the release catalog').waitFor();
    await b('Close story details').click();
    await b('Listen').click();
    await p.waitForFunction(() => globalThis.chatLab.speech);
    await b('Stop audio').click();
    await p.waitForFunction(() => globalThis.chatLab.audioAborted);
    await action('Ask about this').click();
    const text = p.getByLabel('Ask about these discussions');
    await text.fill('What should I compare?');
    await text.press('Enter');
    await p.getByText('Compare the two outputs').waitFor();
    assert.deepEqual((await calls()).filter(r => r.mode === 'summary').at(-1).ids.sort(),[1,2]);
    assert(!await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('Mira')));
    await action('More story actions').click();
    await action('Continue in chat').click();
    const preview = await p.getByLabel('Public context for new chat').inputValue();
    assert(preview.includes('Volume Mixer') && !preview.includes('KB7000123'));
    await b('Open unsent draft').click();
    await input.waitFor();
    assert.equal(await input.inputValue(),preview);
    assert(!await p.evaluate(() => globalThis.chatLab.requests.includes('send')));
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}
