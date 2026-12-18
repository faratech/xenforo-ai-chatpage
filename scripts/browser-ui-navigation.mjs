import assert from 'node:assert/strict';
import { composer, fixtureId, histories, prepare } from './browser-chat-fixture.mjs';

const atCenter = node => {
  const rect = node.getBoundingClientRect();
  return node.contains(globalThis.document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
};

async function draftAndOutcome(browser, origin, fixturePage) {
  const { context, errors } = await prepare(browser, { mobile: true, viewport: { width: 390, height: 844 } });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/pages/ai/');
    const input = page.locator(composer);
    const actions = page.getByRole('button', { name: 'Chat actions' });
    await input.waitFor();
    await actions.focus();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      assert(!await page.evaluate(() => globalThis.document.activeElement.closest('[inert], [aria-hidden=true]') !== null));
    }
    await actions.click();
    await page.getByRole('menuitem', { name: 'Chat settings' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: /Clear|Delete|Print|Export|Branch/ }).count(), 0);
    await page.keyboard.press('Escape');
    const initial = 'The update KB5034441 stopped with 0x80070005. I already restarted.';
    await input.fill(initial);
    await page.getByText(/Windows version and build/).waitFor();
    await input.evaluate(el => el.setSelectionRange(5, 11));
    await page.getByRole('button', { name: 'Diagnose an error' }).click();
    assert.equal(await input.inputValue(), initial);
    assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [5, 11]);
    await page.waitForFunction(() => globalThis.localStorage.getItem(globalThis.chatLab.key)?.includes('0x80070005'));
    await page.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(), initial);
    const draftLoaded = () => performance.getEntriesByType('resource').some(e => e.name.includes('/ForumPostDialog-'));
    assert(!await page.evaluate(draftLoaded));
    await page.getByRole('button', { name: 'Write a support post' }).click();
    const dialog = page.getByRole('dialog', { name: 'Forum post draft' });
    await dialog.waitFor();
    assert(await page.evaluate(draftLoaded));
    assert(!await page.evaluate(() => performance.getEntriesByType('resource').some(e => e.name.includes('/ForumBriefing-'))));
    await dialog.getByText(/AI draft ready/).waitFor();
    assert.equal(await dialog.getByLabel('Post title').inputValue(), 'KB5034441 fails with 0x80070005');
    const requestsForDraft = await page.evaluate(() => globalThis.chatLab.drafts);
    assert.equal(requestsForDraft.length, 1);
    assert.deepEqual(requestsForDraft[0].notes, [initial]);
    assert(!Object.hasOwn(requestsForDraft[0], 'client_conversation_id'));
    assert((await dialog.getByLabel('Post preview').inputValue()).includes('0x80070005'));
    await dialog.getByLabel('Post preview').fill('Different text for a public post.');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), initial);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.events.some(e => e.event === 'chat_first_frame'));
    const answer = page.locator('[role=log] article').last();
    await answer.getByRole('button', { name: 'Message actions' }).click();
    const outcome = answer.getByRole('menuitem', { name: 'Solved my problem' });
    await outcome.waitFor();
    assert(await outcome.evaluate(atCenter), 'Outcome action was clipped');
    await outcome.click();
    const { events, tokens, requests } = await page.evaluate(() => globalThis.chatLab);
    const votes = events.filter(e => e.event === 'message_feedback');
    const completion = events.find(e => e.event === 'chat_completed');
    const frame = events.find(e => e.event === 'chat_first_frame');
    assert.equal(votes.length, 1);
    assert.equal(votes[0].outcome, 'resolved');
    assert.equal(votes[0].duration_ms, completion.duration_ms);
    assert.equal(votes[0].event_id, 'resolution.' + completion.event_id);
    assert(Math.abs(votes[0].value * 1000 - frame.duration_ms) <= 1);
    assert(!JSON.stringify(events).includes('0x80070005'));
    assert.deepEqual(tokens.map(entry => entry.message), [initial]);
    assert(!requests.includes('upload'));
    assert.equal(requests.filter(action => action === 'send').length, 1);
    await page.reload();
    await page.locator(composer).waitFor();
    await page.getByRole('button', { name: 'Open chat history' }).click();
    await page.getByText('Solved', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert(!await page.evaluate(() => globalThis.chatLab.events.some(e => e.event === 'message_feedback')));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function guestNeedsTopic(browser, origin, fixturePage) {
  const { context, errors } = await prepare(browser, { mobile: true });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/pages/ai/');
    const input = page.locator(composer);
    await input.fill('Test 1 2 3');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.events.some(e => e.event === 'chat_completed'));
    await input.fill('Test');
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: 'Write a support post' }).click();
    const dialog = page.getByRole('dialog', { name: 'Forum post draft' });
    await dialog.getByText(/What should the post be about/).waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.drafts?.length ?? 0), 0);
    assert.equal(await dialog.getByLabel('Post preview').inputValue(), '');
    assert(!await dialog.getByText(/AI writing is unavailable/).count());
    const note = 'KB5034441 fails with 0x80070005.';
    await dialog.getByLabel('Post preview').fill(note);
    await dialog.getByRole('button', { name: 'Write with AI' }).click();
    await dialog.getByText(/AI draft ready/).waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.drafts.map(r => r.notes)), [[note]]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await input.inputValue(), 'Test');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function verifiedPost(browser, origin, fixturePage) {
  const { context, errors } = await prepare(browser, { member: true, mobile: true, viewport: { width: 320, height: 640 } });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/pages/ai/');
    const input = page.locator(composer);
    await input.waitFor();
    await page.evaluate(() => Object.assign(globalThis.chatLab, { draftCheck: true, holdPost: true }));
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: 'Write a support post' }).click();
    const dialog = page.getByRole('dialog', { name: 'Forum post draft' });
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.drafts?.length ?? 0), 0);
    const preview = dialog.getByLabel('Post preview');
    await preview.fill('KB5034441 fails with 0x80070005.');
    await dialog.getByRole('button', { name: 'Write with AI' }).click();
    await page.waitForFunction(() => !!globalThis.chatLab.challenge);
    assert((await dialog.getByRole('group', { name: 'Security check' }).boundingBox()).width >= 300);
    await page.evaluate(() => {
      const old = globalThis.chatLab.challenge;
      old.callback('check-once');
      old.callback('stale');
    });
    await page.waitForFunction(() => !!globalThis.chatLab.finishPost);
    await preview.fill('My own revised text');
    await page.evaluate(() => globalThis.chatLab.finishPost());
    await dialog.getByText('Compare AI version').click();
    assert.equal(await preview.inputValue(), 'My own revised text');
    await dialog.getByRole('button', { name: 'Use AI version' }).click();
    assert((await preview.inputValue()).includes('0x80070005'));
    await dialog.getByRole('button', { name: 'Restore previous text' }).click();
    assert.equal(await preview.inputValue(), 'My own revised text');
    const { drafts, tokens } = await page.evaluate(() => globalThis.chatLab);
    assert.equal(drafts.length, 2);
    assert.equal(drafts[0].request_id, drafts[1].request_id);
    assert.equal(drafts[1].captcha_token, 'check-once');
    assert.equal(tokens.length, 0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await input.inputValue(), '');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function memberOutcome(browser, origin, fixturePage) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/chatpage/');
    const input = page.locator(composer);
    await input.fill('An ordinary Windows question');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.saved.length === 1
      && globalThis.chatLab.events.some(e => e.event === 'chat_first_frame'));
    const initial = await page.evaluate(() => ({
      writes: globalThis.chatLab.requests.filter(action => action === 'upsertSavedConversation').length,
      time: globalThis.chatLab.saved[0].updated_at,
    }));
    await page.locator('[role=log] article').last().getByRole('button', { name: 'Message actions' }).click();
    await page.getByRole('menuitem', { name: 'Still unresolved' }).click();
    await page.getByText('Unresolved', { exact: true }).waitFor();
    // A label-only change must not turn into a delayed cloud save.
    await page.waitForTimeout(1350);
    const result = await page.evaluate(() => ({
      writes: globalThis.chatLab.requests.filter(action => action === 'upsertSavedConversation').length,
      time: globalThis.chatLab.saved[0].updated_at,
      sends: globalThis.chatLab.tokens.length,
      outcomes: globalThis.chatLab.events.filter(e => e.event === 'message_feedback').map(e => e.outcome),
    }));
    assert.deepEqual(result, { ...initial, sends: 1, outcomes: ['unresolved'] });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function returnToAnswer(browser, origin, fixturePage) {
  const conversations = histories(43, 2);
  const chat = conversations[fixtureId(0)];
  chat.messages[1].rawContent = 'Monitor loses signal after sleep';
  chat.messages[29].rawContent = 'Monitor loses signal on the dock';
  const last = chat.messages.at(-1);
  last.rawContent = '## Display settings\n\n'
    + 'Connection | Screen after wake | Windows version | Power setting | Monitor status\n'
    + '---|---|---|---|---\nUSB-C dock | No signal | Windows 11 | Sleep after 15 min | No picture\n\n'
    + 'Item | Count\n---|---\nScreen | 2\n\n'
    + 'Check your display settings.\n\n'.repeat(18)
    + '\u0060\u0060\u0060text\nwinver\n\u0060\u0060\u0060\n\n' + 'Compare the results.\n\n'.repeat(6);
  last.annotations = [{ type: 'url_citation', title: 'Display reference', url: 'https://example.org/display' }];
  const { context, errors } = await prepare(browser, { conversations });
  try {
    const page = await fixturePage(context);
    await page.goto(origin + '/pages/ai/?conversation=' + fixtureId(1));
    const search = page.getByRole('searchbox', { name: 'Search chat history' });
    await search.fill('monitor loses');
    await page.getByText('2 matches').waitFor();
    await search.press('Enter');
    const focused = index => page.waitForFunction(id => {
      const node = globalThis.document.activeElement;
      const pane = node.closest('.chat-messages-container');
      if (!pane || node.id !== 'wf-message-' + id) return false;
      const { top, bottom } = node.getBoundingClientRect();
      return bottom > pane.getBoundingClientRect().top && top < pane.getBoundingClientRect().bottom;
    }, chat.messages[index].id);
    await focused(1);
    // Visible rows can replace estimated heights after focus settles.
    await page.waitForTimeout(350);
    await focused(1);
    await page.getByRole('button', { name: 'Next matching message' }).click();
    await focused(29);
    await page.waitForTimeout(350);
    await focused(29);
    await page.getByRole('button', { name: 'Previous matching message' }).click();
    await focused(1);
    assert(!decodeURIComponent(page.url()).includes('monitor loses'));
    assert(!await page.evaluate(() => JSON.stringify(globalThis.chatLab.events).includes('monitor loses')));
    await page.getByRole('button', { name: 'Close search matches' }).click();
    const jump = page.getByRole('button', { name: 'Jump to latest' });
    await jump.click();
    await jump.waitFor({ state: 'hidden' });
    const start = page.getByRole('button', { name: 'Start of answer' });
    await start.waitFor();
    await start.click();
    await focused(42);
    await page.setViewportSize({ width: 390, height: 844 });
    const table = page.getByRole('region', { name: /Table with more columns/ });
    await table.waitFor();
    assert.equal(await table.count(), 1, 'Only a wide table should gain an extra focus stop');
    await table.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => globalThis.document.querySelector('.wf-table-scroll')?.scrollLeft > 0);
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1));
    const wrap = page.getByRole('button', { name: 'Toggle code wrapping' });
    await wrap.evaluate(button => {
      const pane = button.closest('.chat-messages-container');
      pane.scrollTop += button.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 8;
    });
    await jump.waitFor();
    await page.waitForFunction(() => {
      const button = globalThis.document.querySelector('.wf-code-actions button');
      const pane = button.closest('.chat-messages-container');
      return button.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom;
    });
    assert(await wrap.evaluate(atCenter), 'Jump to latest intercepted the code toolbar');
    await jump.click();
    await jump.waitFor({ state: 'hidden' });
    const sources = page.getByRole('button', { name: '1 source', exact: true });
    await sources.click();
    const close = page.getByRole('button', { name: 'Close sources' });
    await close.waitFor();
    assert(await close.evaluate(node => node === globalThis.document.activeElement));
    await page.keyboard.press('Shift+Tab');
    assert(await page.evaluate(() => !!globalThis.document.activeElement.closest('.wf-source-panel')));
    await page.keyboard.press('Tab');
    assert(await close.evaluate(node => node === globalThis.document.activeElement));
    await page.keyboard.press('Escape');
    await close.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => globalThis.document.activeElement?.classList.contains('wf-sources-trigger'));
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

export async function checkChatNavigation(browser, origin, fixturePage) {
  await draftAndOutcome(browser, origin, fixturePage);
  await guestNeedsTopic(browser, origin, fixturePage);
  await verifiedPost(browser, origin, fixturePage);
  await memberOutcome(browser, origin, fixturePage);
  await returnToAnswer(browser, origin, fixturePage);
}
