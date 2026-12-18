import assert from 'node:assert/strict';
import { composer, prepare } from './browser-chat-fixture.mjs';

function memberActions() {
  const lab = globalThis.chatLab;
  lab.forumCalls = [];
  lab.memberAction = (data, respond) => {
    if (data.expected_identity_id !== '1'.repeat(64) || data._xfToken !== 'synthetic') return respond({ code: 'identity_changed' }, 409);
    lab.forumCalls.push(data);
    const ok = result => respond({ success: true, result });
    switch (data.action) {
      case 'getForumActivity':
        return ok({
          preferences: { revision: 1, topics: [], muted: [], news: false, automatic: true, caughtUp: 0 },
          inferred: [{ topic: 'Displays and graphics', basis: 'read' }],
          articles: data.articles,
          partial: false, cursor: null, snapshot: 1730120000,
          items: [{ id: 23, thread: 13, title: 'Monitor disconnects', forum: 'Hardware', author: 'ExampleAuthor',
            kind: 'quote', public: true, unread: true, excerpt: 'Which dock is in use?', url: '/posts/23/', revision: 'fresh',
            time: 1730110000, canReply: true, canQuote: true },
            ...(data.articles ? [{ id: 65, thread: 42, title: 'Monitor firmware update', forum: 'News', author: 'Fixture editor',
              article: true, match: { topic: 'Displays and graphics', basis: 'read' }, kind: 'topic', topic: 'Displays and graphics',
              public: true, unread: true, excerpt: 'A new display firmware arrived.', url: '/posts/65/', revision: 'news', time: 1730112100 }] : [])],
        });
      case 'assistForumPosts':
        return data.mode === 'reply' ? ok({ body: 'My reply draft' }) : ok({ findings: [
          { kind: 'change', ids: [23], text: 'Someone quoted your post about the monitor disconnecting after the computer wakes from sleep. They want to know which dock connects the external screen to your computer.' },
          { kind: 'open', ids: [23], text: 'The report does not say whether a direct connection works or which cable you tried. Check the display with the dock disconnected before ruling it out.' },
          { kind: 'follow_up', headline: 'Which dock is connected?', ids: [23], text: 'Dock model requested.' },
        ] });
      case 'previewForumPost':
        return ok({ request_id: data.request_id, confirmation: 'a'.repeat(64), validFor: 120, siteKey: 'test-site',
          review: { ...data.draft, author: 'Fixture', title: 'Monitor disconnects', forum: 'Hardware', url: '/threads/13/' } });
      case 'publishForumPost': throw new TypeError('lost response');
      case 'getForumPostStatus': return ok({ state: 'posted', id: 24, url: '/posts/24/' });
      default: throw new Error('Unexpected member action');
    }
  };
}

export async function checkMemberForum(browser, origin, fixturePage) {
  const { context, errors } = await prepare(browser, { member: true, myForum: true, mobile: true, viewport: { width: 320, height: 660 } });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/pages/ai/');
    const input = page.locator(composer);
    await input.waitFor();
    const button = name => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    await page.evaluate(memberActions);
    assert(!await page.evaluate(() => globalThis.chatLab.requests.some(a => /Forum/.test(a))));
    await input.fill('Who replied to my post about the monitor?');
    await input.press('Enter');
    const section = page.getByRole('region', { name: 'Forum briefing' });
    await section.getByText('ExampleAuthor').waitFor();
    assert.equal(new URL(page.url()).pathname, '/ai/briefing/');
    assert(!await dialog.isVisible());
    assert(!await input.isVisible());
    await section.getByLabel('Ask about these discussions').fill('Which question should I answer?');
    await button('Ask AI').click();
    await section.getByText('Dock model requested.').waitFor();
    await button('Draft a reply to ExampleAuthor with AI').click();
    await page.waitForFunction(() => globalThis.document.querySelector('.wf-forum-draft textarea')?.value === 'My reply draft');
    await dialog.getByLabel('Your reply').fill('Here is the revised text.');
    await button('Review public post').click();
    const post = button('Post reply');
    await post.waitFor();
    assert(await post.isDisabled());
    await page.waitForFunction(() => !!globalThis.chatLab.challenge);
    await page.evaluate(() => globalThis.chatLab.challenge.callback('forum-token'));
    await page.waitForFunction(() => !globalThis.document.querySelector('#wf-post-verification'));
    assert(await post.isEnabled());
    assert.equal(await page.evaluate(() => globalThis.chatLab.forumCalls.filter(r => r.action === 'publishForumPost').length), 0);
    const box = await dialog.boundingBox();
    assert(box.x >= -1 && box.x + box.width <= 321);
    await post.click();
    await dialog.getByText('Reply posted').waitFor();
    const calls = await page.evaluate(() => globalThis.chatLab.forumCalls);
    const writes = calls.filter(r => r.action === 'publishForumPost');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].captcha_token, 'forum-token');
    assert.equal(writes[0].draft.body, 'Here is the revised text.');
    assert.equal(calls.at(-1).action, 'getForumPostStatus');
    assert.equal(calls.at(-1).request_id, writes[0].request_id);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert(!await page.evaluate(() => JSON.stringify({ ...globalThis.localStorage, ...globalThis.sessionStorage })
      .match(/ExampleAuthor|Here is the revised text|Dock model requested|forum-token/)));
    await button('Close').click();
    await dialog.waitFor({ state: 'hidden' });
    await button('Back to chat').click();
    await input.fill('Unsent chat text');
    const link = page.getByRole('link', { name: 'Briefing', exact: true });
    const openPage = async () => {
      await button('Open chat history').click();
      await link.waitFor();
      assert.equal(await link.getAttribute('href'), '/ai/briefing/');
      assert.equal(await link.evaluate(e => e.previousElementSibling?.textContent.trim()), 'New chat');
      await link.click();
      await dialog.waitFor({ state: 'hidden' });
      await section.getByText('Dock model requested.').waitFor();
      assert.match(await page.title(), /Briefing/);
      assert.equal(new URL(page.url()).pathname, '/ai/briefing/');
      assert(!await input.isVisible());
      assert(await section.getByRole('heading', { name: /^(Hi|Good morning|Good afternoon|Good evening), Fixture$/ }).isVisible());
      assert(await section.getByRole('heading', { name: 'Which dock is connected?' }).isVisible());
      assert(await section.locator('article').first().getByText('ExampleAuthor quoted you').isVisible());
      assert(await section.locator('.wf-brief-scroll').evaluate(e => e.scrollWidth <= e.clientWidth && e.clientHeight > 120));
      assert(!await section.locator('.wf-brief-evidence').evaluate(el => el.open), 'Lead with the briefing');
      await section.locator('.wf-brief-evidence').evaluate(el => el.scrollIntoView({ block: 'start' }));
      assert.equal(await page.locator('.wf-chat-window').evaluate(el => el.scrollTop), 0, 'Jumping to sources must leave the toolbar in place');
    };
    await openPage();
    const summaryCount = () => page.evaluate(() => globalThis.chatLab.forumCalls.filter(r => r.mode === 'summary').length);
    assert.equal(await summaryCount(), 2, 'Opening the briefing generates one new summary');
    await page.goBack();
    await input.waitFor();
    assert.equal(await input.inputValue(), 'Unsent chat text');
    assert.equal(new URL(page.url()).pathname, '/pages/ai/');
    await page.goForward();
    await section.getByText('Dock model requested.').waitFor();
    await button('Back to chat').click();
    await input.waitFor();
    assert.equal(await input.inputValue(), 'Unsent chat text');
    await openPage();
    assert.equal(await summaryCount(), 2, 'No repeat charge for the same evidence');
    const question = section.getByLabel('Ask about these discussions');
    await question.fill('What are you showing me exactly?');
    await question.press('Enter');
    await section.getByRole('heading', { name: 'How these posts were picked' }).waitFor();
    assert.equal(await summaryCount(), 2, 'Explain the selected posts without another generation');
    await button('Why these posts?').click();
    await button('Include matching articles').click();
    await section.getByRole('heading', { name: 'Monitor firmware update' }).waitFor();
    assert.equal(await summaryCount(), 2, 'Preview articles without spending AI usage');
    await button('Hide articles').click();
    await button('Include matching articles').waitFor();
    await button('Interests').click();
    await button('Mute Displays and graphics').click();
    assert.equal(await section.getByLabel('Muted topics').inputValue(), 'Displays and graphics');
    await button('Cancel').click();
    assert(!await page.evaluate(() => globalThis.chatLab.forumCalls.some(r => r.action === 'saveForumPreferences')));
    assert(!await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('Displays and graphics')));
    await page.evaluate(() => {
      globalThis.chatLab.switched = true;
      globalThis.dispatchEvent(new Event('wf-chat-identity-changed'));
    });
    await section.waitFor({ state: 'hidden' });
    await button('Open chat history').click();
    await button('Close chat history').waitFor();
    assert.equal(await link.count(), 0);
    assert.equal(await page.getByText('Dock model requested.').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }

  const desktop = await prepare(browser, { member: true, myForum: true, holdIdentity: true });
  try {
    const page = await fixturePage(desktop.context);
    const path = origin + '/ai/briefing/';
    await page.goto(path);
    for (let i = 0; i < 2; i++) {
      if (i) await page.reload();
      await page.waitForFunction(() => !!globalThis.chatLab.releaseIdentity);
      await page.evaluate(memberActions);
      await page.evaluate(() => globalThis.chatLab.releaseIdentity());
      await page.getByRole('button', { name: 'Create briefing' }).waitFor();
      assert(await page.locator('.wf-brief-digest').getByText('ExampleAuthor quoted you').isVisible());
      assert.equal(await page.getByRole('link', { name: 'Briefing' }).getAttribute('aria-current'), 'page');
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(page.url(), path);
      assert.deepEqual(await page.evaluate(() => globalThis.chatLab.forumCalls.map(r => r.action)), ['getForumActivity']);
      assert.equal(await page.evaluate(() => globalThis.chatLab.forumCalls[0].rank), false);
    }
    await page.getByRole('button', { name: 'New chat', exact: true }).click();
    await page.locator(composer).waitFor();
    assert.equal(new URL(page.url()).pathname, '/pages/ai/');
    assert.deepEqual(desktop.errors, []);
  } finally { await desktop.context.close(); }
}
