import assert from 'node:assert/strict';
import { composer, fixtureId, histories, prepare } from './browser-chat-fixture.mjs';

const settings = async page => {
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Chat settings' }).click();
};
const activeName = page => page.evaluate(() => {
  const element = globalThis.document.activeElement;
  return element?.getAttribute('aria-label') || element?.textContent?.trim() || element?.tagName;
});

/** Settings is downloaded on first use. Without a connection the chat must stay. */
export async function offlineSettings(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, { conversations: histories(3) });
  try {
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(0));
    const input = page.locator(composer);
    await input.fill('Keep this draft');
    await page.getByRole('button', { name: 'Copy message content' }).last().waitFor();
    await context.setOffline(true);
    await settings(page);
    await page.getByText(/Some chat controls could not load/).waitFor();
    assert.equal(await input.inputValue(), 'Keep this draft');
    assert.equal(await page.getByText('Something went wrong').count(), 0);
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Reload chat' }).click();
    await page.getByText(/Some chat controls could not load/).waitFor({ state: 'hidden' });
    await input.waitFor();
    assert.equal(await input.inputValue(), 'Keep this draft');
    await settings(page);
    await page.getByRole('heading', { name: 'Chat settings' }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** The security check can never finish without its dialog, so a reload must be allowed. */
export async function failedSecurityDialog(browser, origin, openPage) {
  const { context } = await prepare(browser, {});
  try {
    const page = await openPage(context);
    const pattern = /\/(?:AttachmentTray|PreferencesDialog)-[\w-]+\.chunk\.js$/;
    await page.goto(origin + '/chatpage/');
    const input = page.locator(composer);
    await input.waitFor();
    await page.getByRole('button', { name: 'Chat actions' }).waitFor();
    await page.route(pattern, route => route.abort('connectionfailed'));
    await page.evaluate(() => { globalThis.chatLab.delayChallenge = true; });
    await input.fill('Question that needs the check');
    await page.getByRole('button', { name: 'Send message', disabled: false }).click();
    await page.waitForFunction(() => Boolean(globalThis.chatLab.release));
    await page.evaluate(() => globalThis.chatLab.release());
    await page.getByText(/Some chat controls could not load/).waitFor();
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Reload chat' }).click();
    await page.waitForFunction(() => globalThis.chatLab?.tokens.length === 0);
    await page.getByText('Question that needs the check', { exact: true }).first().waitFor();
    assert.equal(await page.getByText(/Some chat controls could not load/).count(), 0);
  } finally { await context.close(); }
}

export async function keyboardSelect(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/');
    await page.locator(composer).waitFor();
    await settings(page);
    const voice = page.getByRole('combobox', { name: 'Voice' });
    await voice.focus();
    const before = await page.evaluate(() => JSON.stringify(globalThis.localStorage));
    await page.keyboard.press('ArrowDown');
    // Some platforms open the list first and choose on Enter.
    if (await page.evaluate(() => JSON.stringify(globalThis.localStorage)) === before) {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
    }
    await page.waitForFunction(text => JSON.stringify(globalThis.localStorage) !== text, before);
    assert.equal(await page.getByRole('heading', { name: 'Chat settings' }).count(), 1);
    const box = await voice.boundingBox();
    assert(box.height >= 32, 'the voice list is only ' + box.height + 'px tall');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

export async function drawerKeyboard(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, {
    member: true, conversations: histories(3, 2), viewport: { width: 390, height: 844 },
  });
  try {
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(0));
    const opener = page.getByRole('button', { name: 'Open chat history' });
    await page.locator('.wf-history-mobile-drawer').waitFor({ state: 'attached' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog', { name: 'Chat history' });
    await drawer.waitFor();
    const inside = () => page.evaluate(() => !!globalThis.document.activeElement?.closest('.wf-history-mobile-drawer'));
    await page.waitForFunction(() => globalThis.document.activeElement?.closest('.wf-history-mobile-drawer'));
    const stops = await drawer.locator('button:enabled, input:enabled').count();
    for (const key of ['Tab', 'Shift+Tab']) {
      const seen = new Set();
      for (let i = 0; i <= stops + 1; i += 1) {
        await page.keyboard.press(key);
        assert(await inside(), key + ' ' + i + ' left the drawer for ' + await activeName(page));
        seen.add(await activeName(page));
      }
      assert(seen.size > 3, 'focus must move through the drawer');
    }
    const actions = drawer.getByRole('button', { name: /^Actions for / }).first();
    const label = await actions.getAttribute('aria-label');
    await actions.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menu').waitFor();
    assert.equal(await activeName(page), 'Pin');
    await page.keyboard.press('ArrowDown');
    assert.equal(await activeName(page), 'Archive');
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'detached' });
    assert.equal(await activeName(page), label);
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('dialog', { name: 'Delete chat?' });
    await confirm.waitFor();
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'detached' });
    assert(await drawer.isVisible(), 'closing the dialog must leave the drawer open');
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(await activeName(page), 'Open chat history');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

export async function printedSources(browser, origin, openPage) {
  const conversations = histories(3);
  const rows = Object.values(conversations)[0].messages;
  rows[2].annotations = [{ type: 'url_citation', url: 'https://support.microsoft.com/windows/update', title: 'Windows Update help' }];
  const { context, errors } = await prepare(browser, { conversations });
  try {
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(0));
    const sources = page.locator('.wf-print-sources').first();
    await sources.waitFor({ state: 'attached' });
    assert.equal(await sources.isVisible(), false);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await sources.isVisible(), true, 'a printed answer must list its sources');
    assert.match(await sources.textContent(), /support\.microsoft\.com/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** A reader who scrolls up must not be pulled back by the answer still arriving. */
export async function scrollUpWhileStreaming(browser, origin, openPage) {
  const lines = Array.from({ length: 600 }, (_, i) => 'Line ' + i + ' of a long answer about Windows Update.\n\n');
  const { context, errors } = await prepare(browser, { streaming: lines, conversations: histories(9) });
  try {
    const page = await openPage(context);
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(0));
    await page.locator(composer).fill('Long answer please');
    await page.locator(composer).press('Enter');
    const pane = page.locator('.chat-messages-container');
    const gap = () => pane.evaluate(e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
    await page.getByText(/^Line 25 /).waitFor();
    await pane.hover();
    const pulled = [];
    // A wheel notch, then the few pixels at a time that a trackpad sends.
    for (let trial = 0; trial < 6; trial += 1) {
      const slow = trial % 2 === 1;
      // Reach the tail as a reader does, then confirm that it is followed.
      for (let i = 0; i < 20 && await gap() > 4; i += 1) { await page.mouse.wheel(0, 3000); await page.waitForTimeout(40); }
      await page.waitForTimeout(250);
      assert(await gap() < 80, 'the tail must be followed before the test, gap ' + await gap());
      for (let i = 0; i < (slow ? 25 : 1); i += 1) {
        await page.mouse.wheel(0, slow ? -10 : -400);
        if (slow) await page.waitForTimeout(12);
      }
      await page.waitForTimeout(450);
      if (await gap() < 200) pulled.push([slow ? 'slow' : 'notch', await gap()]);
    }
    assert.equal(await page.evaluate(() => globalThis.chatLab.events.some(e => e.event === 'chat_completed')), false, 'the answer ended before the test did');
    assert.deepEqual(pulled, [], 'the view jumped back to the end: ' + JSON.stringify(pulled));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
