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
      case 'getForumDestinations':
        return ok({forums:[{id:7,title:'Hardware',url:'/forums/hardware.7/',required:false,prefixes:[]}],needsVerification:true});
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
    const alerts=page.getByRole('link',{name:'View replies in XenForo Alerts'});
    await alerts.waitFor();
    assert.equal(await alerts.getAttribute('href'),'/account/alerts');
    assert.equal(new URL(page.url()).pathname,'/pages/ai/');
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.forumCalls),[]);
    assert(!await page.evaluate(() => globalThis.chatLab.requests.includes('send')));
    await button('Dismiss forum link').click();
    await input.fill('Show my watched discussions');
    await input.press('Enter');
    await page.getByRole('link',{name:'View watched discussions'}).waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.forumCalls),[]);
    await button('Dismiss forum link').click();
    await input.fill('Post this');
    await input.press('Enter');
    await dialog.getByLabel('Post title').fill('Monitor disconnects');
    await dialog.getByLabel('Post preview').fill('Here is the revised text.');
    await button('Choose forum').click();
    await dialog.locator('select').first().selectOption('7');
    await button('Review public post').click();
    const post = button('Post thread');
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
    await dialog.getByText('Thread posted').waitFor();
    const calls = await page.evaluate(() => globalThis.chatLab.forumCalls);
    const writes = calls.filter(r => r.action === 'publishForumPost');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].captcha_token, 'forum-token');
    assert.equal(writes[0].draft.body, 'Here is the revised text.');
    assert.equal(calls.at(-1).action, 'getForumPostStatus');
    assert.equal(calls.at(-1).request_id, writes[0].request_id);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert(!await page.evaluate(() => JSON.stringify({ ...globalThis.localStorage, ...globalThis.sessionStorage })
      .match(/Here is the revised text|forum-token/)));
    await button('Close').click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
