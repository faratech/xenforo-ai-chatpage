import assert from 'node:assert/strict';
import { composer, fixtureId, histories, prepare } from './browser-chat-fixture.mjs';

const paragraph = i => 'Paragraph ' + i + ' explains one more check in Windows Update settings.\n\n';

/** A finished answer takes its place in the transcript without moving the reader. */
export async function finishedAnswerStaysPut(browser, origin, openPage) {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) for (const follow of [false, true]) {
    const { context, errors } = await prepare(browser, { viewport, streaming: Array.from({ length: 34 }, (_, i) => paragraph(i)) });
    try {
      const page = await openPage(context);
      await page.goto(origin + '/pages/ai/');
      const input = page.locator(composer);
      await input.waitFor();
      const pane = page.locator('.chat-messages-container');
      // The second turn has a finished answer above it.
      for (const turn of [1, 2]) {
        await page.evaluate(() => { globalThis.chatLab.pauseBefore = 33; delete globalThis.chatLab.resume; });
        await input.fill('How do I check?');
        await input.press('Enter');
        await page.waitForFunction(() => globalThis.chatLab.resume);
        await page.waitForTimeout(300);
        if (follow) {
          await pane.evaluate(element => { element.scrollTop = element.scrollHeight; });
          await page.waitForTimeout(150);
        }
        const place = () => pane.evaluate(element => {
          const question = [...element.querySelectorAll('article')].filter(a => a.querySelector('.wf-user-bubble')).pop();
          return {
            top: Math.round(question.getBoundingClientRect().top - element.getBoundingClientRect().top),
            fromEnd: Math.round(element.scrollHeight - element.scrollTop - element.clientHeight),
          };
        });
        const before = await place();
        await page.evaluate(() => {
          globalThis.shifts = [];
          // Only Chromium reports layout shifts.
          new globalThis.PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) globalThis.shifts.push(entry.value); })
            .observe({ type: 'layout-shift' });
          globalThis.chatLab.pauseBefore = -1;
          globalThis.chatLab.resume();
        });
        await page.waitForFunction(count => globalThis.chatLab.events.filter(e => e.event === 'chat_completed').length === count, turn);
        await page.waitForTimeout(700);
        const after = await place();
        const label = `${viewport.width}px turn ${turn} ${follow ? 'following' : 'reading the start'}: ${JSON.stringify([before, after])}`;
        if (follow) assert(after.fromEnd <= 2, 'a finished answer lost the end, ' + label);
        else assert(Math.abs(after.top - before.top) <= 2, 'a finished answer moved the reader, ' + label);
        const shift = await page.evaluate(() => globalThis.shifts.reduce((sum, value) => sum + value, 0));
        assert(shift < 0.02, `a finished answer counted as a layout shift of ${shift}, ` + label);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}

const reachable = (page, selector) => page.locator(selector).evaluateAll(nodes => nodes
  .filter(node => node.getClientRects().length)
  .map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const hit = globalThis.document.elementFromPoint(x + width / 2, y + height / 2);
    return [node.getAttribute('aria-label') || node.textContent.trim(), node.contains(hit)];
  }));

/** Nothing the forum paints on a phone covers our panels, and short windows still show the chat. */
export async function smallScreens(browser, origin, openPage) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 360 }, { width: 320, height: 256 }]) {
    const { context, errors } = await prepare(browser, { viewport, member: true, conversations: histories(5) });
    try {
      const page = await openPage(context);
      await page.goto(origin + '/pages/ai/?conversation=' + fixtureId(0));
      await page.locator(composer).waitFor();
      // The layers the forum's page template and phone theme put around the app.
      await page.evaluate(() => {
        const { document } = globalThis;
        document.documentElement.id = 'XF';
        document.documentElement.className = 'wf-phone';
        const style = document.createElement('style');
        style.textContent = '.p-body{position:relative;z-index:1!important}.p-header{position:sticky;top:0;z-index:200;background:#fff}'
          + '.tabs{position:fixed;inset:auto 0 0;height:62px;z-index:250;background:#fff}#root{inset:57px 0 62px!important}';
        const body = document.createElement('div');
        body.className = 'p-body';
        const root = document.getElementById('root');
        const tabs = document.createElement('nav');
        tabs.className = 'tabs';
        document.head.append(style);
        root.before(body);
        body.append(root);
        document.body.append(tabs);
        document.querySelector('.p-header').style.height = '57px';
      });
      const pane = page.locator('.chat-messages-container');
      const label = viewport.width + 'x' + viewport.height;
      const assertPageBehindTabs = async () => {
        const layer = await page.locator('.p-body').evaluate(node => globalThis.getComputedStyle(node).zIndex);
        assert.equal(layer, '1', label + ' closed chat overlays must leave forum navigation accessible');
      };
      await assertPageBehindTabs();
      const room = await pane.evaluate(element => element.clientHeight);
      if (viewport.height === 360) assert(room >= 90, label + ' shows only ' + room + 'px of the chat');
      if (viewport.width === 390) {
        // Standard XenForo can append a push prompt well after startup.
        // It is a sibling of the isolated page body, above the tab bar.
        await page.evaluate(() => {
          globalThis.document.documentElement.classList.remove('wf-phone');
          const notice = globalThis.document.createElement('div');
          notice.className = 'u-bottomFixer';
          notice.style.cssText = 'position:fixed;inset:auto 0 0;height:71px;z-index:800';
          globalThis.document.body.append(notice);
        });
        const fits = () => page.waitForFunction(() => {
          const doc = globalThis.document;
          const bottom = selector => doc.querySelector(selector).getBoundingClientRect().bottom;
          const edge = doc.querySelector('.u-bottomFixer')?.getBoundingClientRect().top;
          return Math.abs(bottom('.wf-input-area') - (edge ?? bottom('#root'))) < 2;
        });
        await fits();
        await page.locator('.u-bottomFixer').evaluate(el => { el.style.height = '119px'; });
        await fits();
      }

      const actions = page.getByRole('button', { name: 'Chat actions' });
      const closed = async (selector, what) => {
        const hidden = (await reachable(page, selector)).filter(([, visible]) => !visible).map(([name]) => name);
        assert.deepEqual(hidden, [], label + ' ' + what + ' has covered controls');
      };
      await actions.click();
      const menu = page.locator('.wf-floating-menu');
      await menu.waitFor();
      const bounds = await menu.boundingBox();
      assert(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height, label + ' menu leaves the screen');
      const remove = menu.getByRole('menuitem', { name: 'Delete chat' });
      await remove.scrollIntoViewIfNeeded();
      await remove.click({ trial: true });
      await menu.getByRole('menuitem', { name: 'Account data' }).click();
      await page.locator('.wf-dialog-surface[data-open=true]').waitFor();
      await page.waitForTimeout(250);
      await closed('.wf-dialog-surface[data-open=true] .wf-dialog-title, .wf-dialog-surface[data-open=true] .wf-dialog-actions button', 'Account data');
      await page.keyboard.press('Escape');
      await page.locator('.wf-dialog-surface[data-open=true]').waitFor({ state: 'hidden' });
      if (viewport.width === 390) {
        await page.locator('.u-bottomFixer').evaluate(el => el.remove());
        await page.waitForFunction(() => Math.abs(
          globalThis.document.querySelector('.wf-input-area').getBoundingClientRect().bottom
          - globalThis.document.getElementById('root').getBoundingClientRect().bottom
        ) < 2);
      }
      if (viewport.width < 900) {
        await page.getByRole('button', { name: 'Open chat history' }).click();
        await page.locator('.wf-history-mobile-drawer').waitFor();
        await page.waitForTimeout(250);
        await closed('.wf-history-mobile-drawer [aria-label="Close chat history"]', 'history');
        await page.locator('.wf-history-mobile-drawer').getByRole('button', { name: 'Settings' }).click({ trial: true });
        await page.locator('.wf-history-mobile-drawer [aria-label="Close chat history"]').click();
        await page.locator('.wf-history-mobile-drawer').waitFor({ state: 'hidden' });
        await assertPageBehindTabs();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}

/** Typing straight after coming back to the page is not lost to the session check. */
export async function typeOnReturn(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, { conversations: histories(3) });
  try {
    const page = await openPage(context);
    await page.goto(origin + '/chatpage/');
    const input = page.locator(composer);
    await input.waitFor();
    await input.focus();
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const { fetch: answer } = globalThis;
      globalThis.fetch = async (url, options) => {
        if (String(options?.body).includes('getUserData')) await new Promise(resolve => setTimeout(resolve, 400));
        return answer(url, options);
      };
      const now = Date.now;
      Date.now = () => now() + 31_000;
      globalThis.dispatchEvent(new Event('focus'));
    });
    await page.keyboard.type('winver shows build 26100', { delay: 25 });
    assert.equal(await input.inputValue(), 'winver shows build 26100');
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.filter(r => r === 'getUserData').length), 2);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
