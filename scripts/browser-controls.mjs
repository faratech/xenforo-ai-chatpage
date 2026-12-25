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

/** The forum's own rules hid the chat on paper and drew a frame inside the message box. */
export async function forumStyles(browser, origin, openPage) {
  const conversations = histories(14);
  const rows = Object.values(conversations)[0].messages;
  rows[rows.length - 1].rawContent += '\n\n```powershell\n' + 'Get-WinEvent -LogName System | '.repeat(12) + '\n```';
  const { context, errors } = await prepare(browser, { conversations });
  try {
    const page = await openPage(context);
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto(origin + '/pages/ai/?conversation=' + fixtureId(0));
    const outline = target => target.evaluate(e => { e.focus(); return globalThis.getComputedStyle(e).outlineStyle; });
    await page.locator('.wf-code-block pre').last().waitFor();
    await page.waitForFunction(count => globalThis.document.querySelectorAll('[role=log] article').length >= count, rows.length);
    assert.equal(await outline(page.locator(composer)), 'none', 'the message box marks the focus on its own border');
    await page.keyboard.press('Tab');
    assert.notEqual(await page.evaluate(() => globalThis.getComputedStyle(globalThis.document.activeElement).outlineStyle), 'none');
    await page.emulateMedia({ media: 'print' });
    const paper = await page.evaluate(() => {
      const { document } = globalThis;
      const articles = [...document.querySelectorAll('[role=log] article')].map(e => e.getBoundingClientRect());
      const code = [...document.querySelectorAll('.wf-code-block pre')].at(-1);
      return { shown: articles.filter(box => box.height > 0).length, all: articles.length,
        end: articles.at(-1).bottom + globalThis.scrollY, height: document.documentElement.scrollHeight,
        hiddenCode: code.scrollWidth - code.clientWidth };
    });
    assert.ok(paper.all >= rows.length && paper.shown === paper.all, 'every message must print: ' + JSON.stringify(paper));
    assert.ok(paper.height >= paper.end - 1 && paper.height > 1000, 'the page must be as long as the chat: ' + JSON.stringify(paper));
    assert.ok(paper.hiddenCode <= 1, 'a long command must wrap on paper: ' + JSON.stringify(paper));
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

/** The page's only way out must leave the shared chat. Chromium keeps the history state when a link leads to the same address. */
export async function leaveSharedChat(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, { conversations: histories(3) });
  try {
    await context.addInitScript(() => {
      const send = globalThis.fetch;
      globalThis.fetch = (url, options) => typeof options?.body === 'string' && options.body.includes('"getConversationShare"')
        ? Promise.resolve(Response.json({ success: true, share: {
          id: 'share_1', title: 'A shared chat', created_at: 1, expires_at: Date.now() + 1e9,
          messages: [{ role: 'user', content: 'Question', createdAt: 1 }, { role: 'assistant', content: 'Answer', createdAt: 2 }],
        } }))
        : send(url, options);
    });
    const page = await openPage(context);
    await page.goto(origin + '/pages/ai/#share=' + 'a'.repeat(43));
    await page.getByRole('heading', { name: 'A shared chat' }).waitFor();
    await page.getByRole('link', { name: 'Open AI chat' }).click();
    await page.locator(composer).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'A shared chat' }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** Two open tabs share one history. After a question both must come to rest, not answer each other's saves forever. */
export async function twoTabsComeToRest(browser, origin, openPage) {
  for (const member of [false, true]) {
    const { context, errors } = await prepare(browser, { conversations: histories(5, 3), member });
    try {
      await context.addInitScript(() => {
        globalThis.writes = 0;
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(key, value) {
          if (key.startsWith('chat_store')) globalThis.writes++;
          write.call(this, key, value);
        };
      });
      const tabs = [await openPage(context), await openPage(context)];
      for (const tab of tabs) {
        await tab.goto(origin + '/chatpage/');
        await tab.locator(composer).waitFor();
      }
      await tabs[1].locator(composer).fill('A question from one of two tabs');
      await tabs[1].locator(composer).press('Enter');
      await tabs[1].waitForFunction(() => globalThis.chatLab.events.some(e => e.event === 'chat_completed'));
      await tabs[0].getByText('A question from one of two tabs').first().waitFor({ state: 'attached' });
      await tabs[1].waitForTimeout(2000);
      const count = () => Promise.all(tabs.map(tab => tab.evaluate(() => globalThis.writes)));
      const before = await count();
      await tabs[1].waitForTimeout(1500);
      const writes = (await count()).map((total, i) => total - before[i]);
      assert(writes.every(n => n <= 1), `two idle tabs of a ${member ? 'member' : 'guest'} keep saving: ${writes}`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}

/** Safari's rule, which Chromium can apply too: a tap allows sound for a few seconds, and speech takes longer to arrive. */
export async function readAloudLongAfterTap(launch, origin, openPage) {
  const browser = await launch('chromium', ['--autoplay-policy=user-gesture-required']);
  try {
    // The reader taps Read aloud, or has automatic reading on and starts with Regenerate.
    for (const first of ['Read aloud', 'Regenerate response']) await readsAfter(browser, origin, openPage, first);
  } finally { await browser.close(); }
}

async function readsAfter(browser, origin, openPage, first) {
  const automatic = first !== 'Read aloud';
  const { context, errors } = await prepare(browser, { conversations: histories(3) });
  try {
    await context.addInitScript(automatic => {
      if (globalThis.location.protocol === 'http:') {
        globalThis.localStorage.setItem('wf_chat_tts_preferences:v1', JSON.stringify({ voice: 'alloy', speed: 1.5 }));
        globalThis.localStorage.setItem('chat_mute:v1:guest_lab', String(!automatic));
      }
      const send = globalThis.fetch;
      const play = globalThis.HTMLMediaElement.prototype.play;
      globalThis.played = [];
      globalThis.HTMLMediaElement.prototype.play = function () {
        const started = play.call(this);
        started.then(() => globalThis.played.push(this.playbackRate), error => globalThis.played.push(error.name));
        return started;
      };
      globalThis.fetch = async (url, options) => {
        if (!String(url).endsWith('/tts.php')) return send(url, options);
        await new Promise(resolve => setTimeout(resolve, 5_500));
        // One second of silence.
        const wave = new DataView(new ArrayBuffer(8_044));
        const text = (at, value) => [...value].forEach((letter, i) => wave.setUint8(at + i, letter.charCodeAt(0)));
        text(0, 'RIFF'); wave.setUint32(4, 8_036, true); text(8, 'WAVEfmt '); wave.setUint32(16, 16, true);
        wave.setUint16(20, 1, true); wave.setUint16(22, 1, true); wave.setUint32(24, 8_000, true); wave.setUint32(28, 8_000, true);
        wave.setUint16(32, 1, true); wave.setUint16(34, 8, true); text(36, 'data'); wave.setUint32(40, 8_000, true);
        for (let i = 44; i < 8_044; i += 1) wave.setUint8(i, 128);
        return new Response(wave.buffer, { headers: { 'content-type': 'audio/wav' } });
      };
    }, automatic);
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(0));
    const answer = page.locator('[role=log] article').last();
    if (automatic) await answer.getByRole('button', { name: first }).click();
    else {
      await answer.getByRole('button', { name: 'Message actions' }).click();
      await answer.getByRole('menuitem', { name: first }).click();
    }
    await page.waitForFunction(() => globalThis.played.length === 1);
    assert.deepEqual(await page.evaluate(() => globalThis.played), [1.5], first);
    await page.waitForFunction(() => globalThis.chatLab.events.some(event => event.event === 'tts_completed'));
    assert.equal(await page.getByText('could not be read aloud').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
