import assert from 'node:assert/strict';
import { composer, fixtureId, histories, launch, prepare, serve } from './browser-chat-fixture.mjs';

const server = await serve('dist');
const open = async (context, id) => {
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  await page.goto(server.origin + '/chatpage/?conversation=' + id);
  await page.locator(composer).waitFor();
  return page;
};

// Keep the code for rich messages and dialogs in flight. These tests need
// explicit release of the request, independent of how fast loopback runs.
async function holdPanels(page) {
  const { promise, resolve } = Promise.withResolvers();
  const pattern = /\/(?:panels|Message)-[^/]+\.chunk\.js$/;
  await page.route(pattern, async route => {
    const fail = await promise;
    if (fail) await route.abort();
    else await route.continue();
  }, { times: 2 });
  const requested = page.waitForRequest(pattern);
  await page.goto(server.origin + '/chatpage/', { waitUntil: 'domcontentloaded' });
  await requested;
  return resolve;
}

async function dismissDelayedControls(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
    await context.setOffline(false);
    for (const name of ['Chat actions', 'Open chat history', 'History status: Synced']) {
      const button = page.getByRole('button', { name, exact: true });
      await button.click();
      assert.equal(await button.getAttribute('aria-busy'), 'true');
      if (name === 'Chat actions') await page.keyboard.press('Escape');
      else if (name === 'Open chat history') await input.focus();
      else await input.click();
      await page.locator('[aria-busy=true][aria-expanded=true]').waitFor({ state: 'hidden' });
      assert.notEqual(await button.getAttribute('aria-expanded'), 'true');
    }
    await input.fill('Keep typing');
    release();
    await page.getByRole('button', { name: 'Copy message content' }).first().waitFor();
    await page.locator('.wf-history-mobile-drawer').waitFor({ state: 'attached' });
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert(await input.evaluate(element => globalThis.document.activeElement === element));
    assert.equal(await input.inputValue(), 'Keep typing');
    await page.keyboard.press('Control+k');
    const search = page.getByRole('searchbox', { name: 'Search chat history' });
    await search.waitFor();
    await page.waitForFunction(() => globalThis.document.activeElement?.getAttribute('aria-label') === 'Search chat history');
    await search.fill('New');
    await page.setViewportSize({ width: 1024, height: 844 });
    await page.locator('.wf-history-mobile-drawer').waitFor({ state: 'detached' });
    await search.waitFor();
    assert.equal(await search.inputValue(), 'New');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open chat history', expanded: false }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function earlyTurn(browser, challenge) {
  const { context, errors } = await prepare(browser, { member: !challenge });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
    await context.setOffline(false);
    await input.evaluate((element, challenge) => {
      globalThis.chatLab.composer = element;
      globalThis.chatLab.delayChallenge = challenge;
    }, challenge);
    await input.fill('Original <b>question</b>');
    await page.getByRole('button', { name: 'Send message', disabled: false }).waitFor();
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.tokens.length === 1);
    const requests = await page.evaluate(() => globalThis.chatLab.requests);
    assert(requests.indexOf('send') >= 0 && requests.indexOf('send') < requests.indexOf('telemetry:chat_send_started'));
    await input.fill('Follow-up draft');
    if (challenge) {
      await page.evaluate(() => globalThis.chatLab.release());
      await page.waitForFunction(() => !globalThis.chatLab.delayChallenge);
      assert.equal(await page.evaluate(() => !!globalThis.chatLab.challenge), false);
    } else {
      await page.getByText('Success 🌍', { exact: true }).waitFor();
      assert.equal(await page.locator('.wf-user-bubble .message-content').textContent(), 'Original <b>question</b>');
      assert.equal(await page.locator('.wf-user-bubble b').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Copy message content' }).count(), 0);
    }
    release();
    if (challenge) {
      await page.getByRole('dialog', { name: 'Quick security check' }).waitFor();
      await page.waitForFunction(() => !!globalThis.chatLab.challenge);
      await page.evaluate(() => globalThis.chatLab.challenge.callback('valid-fixture'));
    }
    await page.getByRole('button', { name: 'Copy message content' }).last().waitFor();
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    assert.equal(await page.locator('[role=log] article').count(), 3);
    assert.equal(await input.inputValue(), 'Follow-up draft');
    assert(await input.evaluate(element => element === globalThis.chatLab.composer));
    if (!challenge) assert(await input.evaluate(element => element === globalThis.document.activeElement));
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.tokens.map(t => [t.message, t.token || ''])), [
      ['Original <b>question</b>', ''], ...(challenge ? [['Original <b>question</b>', 'valid-fixture']] : []),
    ]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const localFile = { name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic review data') };

async function slowCapabilities(browser) {
  const { context, errors } = await prepare(browser, { member: true, holdCapabilities: true });
  try {
    const page = await open(context, '');
    await context.setOffline(false);
    const input = page.locator(composer);
    await input.fill('Plain chat while checking file rules');
    await page.getByRole('button', { name: 'Send message', disabled: false }).click();
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Copy message content' }).last().waitFor();
    const picker = page.getByRole('button', { name: 'Attach screenshots or files' });
    await picker.waitFor();
    // Also exercise the handler independently of the disabled label.
    await page.locator('input[type=file]').setInputFiles(localFile);
    assert(!await page.evaluate(() => globalThis.chatLab.requests.includes('upload')));
    assert(await picker.isDisabled());
    assert.equal(await page.getByRole('button', { name: 'Regenerate response' }).count(), 0);
    await page.evaluate(() => globalThis.chatLab.releaseCapabilities(true));
    const retry = page.getByRole('button', { name: 'Retry options' });
    await retry.waitFor();
    assert(await picker.isDisabled());
    await retry.click();
    await page.waitForFunction(() => globalThis.chatLab.requests.filter(a => a === 'getChatCapabilities').length === 2);
    await page.evaluate(() => globalThis.chatLab.releaseCapabilities());
    await page.getByRole('button', { name: 'Regenerate response' }).waitFor();
    assert(await picker.isEnabled());
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function earlyAttachment(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const release = await holdPanels(page);
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Attach screenshots or files', disabled: false }).waitFor();
    await page.locator('input[type=file]').setInputFiles(localFile);
    await page.getByText('Loading diagnostic review…').waitFor();
    release();
    const dialog = page.getByRole('dialog', { name: 'Review diagnostic files' });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('textbox', { name: 'Reviewed text for report.txt' }).inputValue(), 'Synthetic review data');
    await dialog.getByRole('button', { name: 'Cancel review' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert(!await page.evaluate(() => globalThis.chatLab.requests.includes('upload')));
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.events
      .filter(row => row.event === 'app_error').map(row => row.error_code)), []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function restoreProvider(browser) {
  const conversations = histories(5, 9);
  const saved = Object.values(conversations).map(row => {
    Object.assign(row, {
      cloudRevision: 2, metadataRevision: 1, cloudUpdatedAt: row.updatedAt, cloudSyncedLocalUpdatedAt: row.updatedAt,
    });
    return {
      id: row.id, title: row.title, mode: 'chat', messages: row.messages, revision: 2, metadata_revision: 1,
      updated_at: row.updatedAt, created_at: row.createdAt, pinned_at: null, archived_at: null,
    };
  });
  const { context, errors } = await prepare(browser, { member: true, conversations, saved });
  try {
    const page = await open(context, fixtureId(0));
    await context.setOffline(false);
    await page.getByRole('button', { name: 'History status: Synced' }).waitFor();
    const requests = await page.evaluate(() => globalThis.chatLab.requests);
    assert.equal(requests.filter(r => r === 'listSavedConversations').length, 1);
    assert(!requests.includes('getSavedConversation'));

    // A clean account record does not prove the provider still has its mapping.
    await page.evaluate(() => { globalThis.chatLab.restoreProvider = true; });
    await page.locator(composer).fill('Continue this conversation');
    await page.locator(composer).press('Enter');
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    const attempts = await page.evaluate(() => globalThis.chatLab.attempts);
    assert.equal(attempts.length, 2);
    const [resume, recover] = attempts;
    assert(resume.local && !resume.reset && !resume.history && resume.turn);
    assert.equal(recover.id, fixtureId(0));
    assert.equal(resume.id, recover.id);
    assert.equal(resume.turn, recover.turn);
    assert(!recover.reset);
    assert.deepEqual(recover.history, saved[0].messages.map(msg => ({
      role: msg.role === 'ai' ? 'assistant' : 'user', content: msg.rawContent,
    })));
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    assert.equal(await page.locator('[role=log] article').count(), 7);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function failedPanelsDuringTurn(browser) {
  const { context, errors } = await prepare(browser, { streaming: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
    await context.setOffline(false);
    await input.fill('Question during load');
    await page.getByRole('button', { name: 'Send message', disabled: false }).click();
    await page.waitForFunction(() => globalThis.chatLab.started);
    await input.fill('Keep this next draft');
    release(true);
    await page.getByText(/Some chat controls could not load/).waitFor();
    await page.getByText(/FINALTEST/).first().waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    assert.equal(await input.inputValue(), 'Keep this next draft');
    await page.getByRole('button', { name: 'Reload chat' }).click();
    await page.getByRole('button', { name: 'Copy message content' }).last().waitFor();
    assert.equal(await input.inputValue(), 'Keep this next draft');
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    await page.getByText(/FINALTEST/).first().waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function lateRestore(browser) {
  const { context, errors } = await prepare(browser, { conversations: histories(5) });
  try {
    const first = await context.newPage();
    first.setDefaultTimeout(8_000);
    const release = await holdPanels(first);
    await first.getByText('Loading chat history…', { exact: true }).waitFor();
    const second = await open(context, fixtureId(0));
    await second.locator(composer).fill('Draft saved from the second tab');
    await second.waitForFunction(id => JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key))
      .conversations[id]?.draft === 'Draft saved from the second tab', fixtureId(0));
    await first.bringToFront();
    release();
    await first.locator(composer).waitFor();
    assert.equal(await first.locator(composer).inputValue(), 'Draft saved from the second tab');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

// Exercise a real touch sequence. A synthetic click will miss the browser
// intercepting a horizontal drag as a history navigation.
async function swipeHistory(browser, restored) {
  const { context, errors } = await prepare(browser, {
    conversations: restored ? histories(5, 3) : undefined, mobile: true,
  });
  try {
    const page = await open(context, restored ? fixtureId(0) : '');
    await page.locator('.wf-history-mobile-drawer').waitFor({ state: 'attached' });
    const input = page.locator(composer);
    await input.fill('Swipe away and return');
    const before = page.url();
    const cdp = await context.newCDPSession(page);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: x ? [{ x, y: 330, radiusX: 2, radiusY: 2, id: 1 }] : [],
    });
    await touch('touchStart', 4);
    for (const x of [12, 35, 62, 97, 132, 160, 199, 242, 284, 332]) {
      await touch('touchMove', x);
      await page.waitForTimeout(30);
    }
    await touch('touchEnd');
    const search = page.getByRole('searchbox', { name: 'Search chat history' });
    await search.waitFor();
    await page.getByRole('button', { name: 'Close chat history' }).click();
    await search.waitFor({ state: 'hidden' });
    assert.equal(page.url(), before);
    assert.equal(await input.inputValue(), 'Swipe away and return');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function composerLayout(browser, fallback = false) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    if (fallback) await context.addInitScript(() => {
      const supports = globalThis.CSS.supports.bind(globalThis.CSS);
      globalThis.CSS.supports = (...args) => args[0] !== 'field-sizing' && supports(...args);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(server.origin + '/pages/ai/');
    const input = page.locator(composer);
    await input.waitFor();
    await page.getByRole('button', { name: 'Attach screenshots or files' }).waitFor();
    await page.evaluate(() => {
      const notice = globalThis.document.createElement('div');
      notice.style.height = '44px';
      globalThis.document.querySelector('.p-header').before(notice);
    });
    await page.waitForFunction(() => Math.abs(globalThis.document.querySelector('#root').getBoundingClientRect().top - 114) <= 1);
    for (const lines of [1, 4, 10, 1]) {
      await input.fill(Array(lines).fill('Line').join('\n'));
      const bounds = await input.evaluate(element => {
        const line = parseFloat(globalThis.getComputedStyle(element).lineHeight);
        return { rows: Math.round(element.clientHeight / line), bottom: element.getBoundingClientRect().bottom };
      });
      assert.equal(bounds.rows, Math.min(lines, 6));
      assert(bounds.bottom <= 844, 'composer must stay visible under the forum header');
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function controlHints(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await open(context, '');
    await page.getByRole('searchbox').waitFor();
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1),
      'hidden announcements must not widen the desktop page');
    const actions = page.getByRole('button', { name: 'Chat actions' });
    const tip = page.getByRole('tooltip');
    await actions.hover();
    await tip.waitFor();
    assert.equal(await tip.textContent(), 'Chat actions');
    assert(await tip.evaluate(element => element.getBoundingClientRect().right <= globalThis.innerWidth));
    await tip.hover();
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });

    // Keyboard focus must neither replace the original description nor leave
    // stale IDs when Escape dismisses the hint. Use real keyboard navigation.
    await actions.evaluate(element => element.setAttribute('aria-describedby', 'wf-composer-help'));
    await actions.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await tip.waitFor();
    const id = await tip.getAttribute('id');
    assert.equal(await actions.getAttribute('aria-describedby'), 'wf-composer-help ' + id);
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });
    assert.equal(await actions.getAttribute('aria-describedby'), 'wf-composer-help');
    await actions.evaluate(element => element.removeAttribute('aria-describedby'));

    await page.mouse.move(0, 0);
    await actions.dispatchEvent('pointerdown', { pointerType: 'touch' });
    await tip.waitFor();
    await actions.dispatchEvent('pointerup', { pointerType: 'touch' });
    await tip.waitFor({ state: 'hidden' });
    await actions.click();
    await page.getByRole('menuitem', { name: 'Chat settings' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
    await actions.click();
    await page.getByRole('menuitem', { name: 'Account data' }).click();
    const close = page.getByRole('button', { name: 'Close account data' });
    await close.hover();
    await tip.waitFor();
    assert.equal(await tip.textContent(), 'Close');
    const closeBox = await close.boundingBox();
    const tipBox = await tip.boundingBox();
    assert(Math.abs(closeBox.x + closeBox.width / 2 - tipBox.x - tipBox.width / 2) < 2);
    assert.equal(await page.evaluate(() => globalThis.dispatchEvent(
      new Event('wf-chat-save-before-update', { cancelable: true }),
    )), false, 'a portal dialog must veto a reload');
    await close.click();
    await close.waitFor({ state: 'hidden' });
    await tip.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function trim(browser, count) {
  const { context, errors } = await prepare(browser, { conversations: histories(5, count) });
  try {
    const first = await open(context, fixtureId(0));
    const other = await open(context, fixtureId(count - 1));
    await first.bringToFront();
    await first.locator(composer).fill('Keep this draft');
    await other.waitForFunction(id => JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key))
      .conversations[id]?.draft === 'Keep this draft', fixtureId(0));
    await other.bringToFront();
    await other.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await other.waitForFunction(id => !globalThis.location.href.includes(id), fixtureId(count - 1));
    await first.bringToFront();
    await first.waitForFunction(count => {
      const store = JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key));
      return Object.keys(store.conversations).length === 50 && Object.keys(store.trimmed).length === count - 49;
    }, count);
    assert.equal(await first.locator(composer).inputValue(), 'Keep this draft');
    await first.locator(composer).fill('Still editing after overflow');
    // Reload inside the trailing save window. pagehide must flush the draft.
    await first.reload();
    await first.locator(composer).waitFor();
    assert.equal(await first.locator(composer).inputValue(), 'Still editing after overflow');
    assert.equal(await first.getByRole('heading', { name: 'Chat history 0' }).count(), 1);
    assert.equal(await first.locator('[role="log"] article').count(), 5);
    const state = await first.evaluate(() => JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key)));
    assert.equal(Object.keys(state.conversations).length, 50);
    assert.deepEqual(state.tombstones, {});
    assert.deepEqual(state.pendingServerDeletions, {});
    assert.deepEqual(Object.keys(state.trimmed), count === 50 ? [fixtureId(1)] : []);
    for (const page of [first, other]) {
      assert.equal(await page.evaluate(() => globalThis.chatLab.requests.some(a => a.startsWith('delete'))), false);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function pinnedOverflow(browser) {
  const rows = histories(5, 50);
  for (const row of Object.values(rows).slice(1)) row.pinnedAt = row.updatedAt;
  const { context, errors } = await prepare(browser, { conversations: rows });
  try {
    const first = await open(context, fixtureId(0));
    const other = await open(context, fixtureId(49));
    await other.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await first.waitForFunction(id => !globalThis.location.href.includes(id), fixtureId(0));
    await first.waitForTimeout(500);
    for (const page of [first, other]) {
      const state = await page.evaluate(() => {
        const store = JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key));
        const selected = new URL(globalThis.location.href).searchParams.get('conversation');
        return { selected: !!store.conversations[selected], trimmed: Object.keys(store.trimmed) };
      });
      assert.deepEqual(state, { selected: true, trimmed: [fixtureId(0)] });
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function challenge(browser) {
  const { context, errors } = await prepare(browser, { conversations: histories(5) });
  try {
    const page = await open(context, fixtureId(0));
    const input = page.locator(composer);
    await page.evaluate(() => { globalThis.chatLab.delayChallenge = true; });
    // Exercise the offline draft path explicitly. Headless WebKit can start
    // subsequent contexts offline even with a reachable loopback server.
    await context.setOffline(true);
    await input.fill('Original question');
    await page.getByRole('button', { name: 'Send message', disabled: true }).waitFor();
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Send message', disabled: false }).waitFor();
    assert.equal(await input.inputValue(), 'Original question');
    await input.press('Enter');
    await page.waitForFunction(() => Boolean(globalThis.chatLab.release));
    await input.fill('Keep typing during the request');
    await page.evaluate(() => globalThis.chatLab.release());
    await page.waitForFunction(() => Boolean(globalThis.chatLab.challenge));
    assert.equal(await input.inputValue(), 'Keep typing during the request');
    await page.evaluate(() => {
      const widget = globalThis.chatLab.challenge;
      widget['expired-callback']();
      widget.callback('valid-fixture');
      widget.callback('stale-fixture');
    });
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.tokens.map(t => [t.message, t.token || ''])), [
      ['Original question', ''], ['Original question', 'valid-fixture'],
    ]);
    assert.equal(await input.inputValue(), 'Keep typing during the request');
    await page.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(), 'Keep typing during the request');
    await input.focus();
    await input.press('Shift+Enter');
    assert.equal(await input.evaluate(element => element === globalThis.document.activeElement), true);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function restoreHistory(browser) {
  const { context, errors } = await prepare(browser, { conversations: histories(33) });
  try {
    await context.addInitScript(() => {
      globalThis.shifts = 0;
      if (globalThis.PerformanceObserver?.supportedEntryTypes.includes('layout-shift')) {
        new globalThis.PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) globalThis.shifts += entry.value;
        }).observe({ type: 'layout-shift', buffered: true });
      }
    });
    const page = await open(context, fixtureId(0));
    await page.getByRole('searchbox').waitFor();
    await page.waitForTimeout(450);
    const state = await page.evaluate(() => {
      const pane = globalThis.document.querySelector('.chat-messages-container');
      return {
        space: pane.querySelector('[data-wf-tail-spacer]').offsetHeight,
        below: pane.scrollHeight - pane.scrollTop - pane.clientHeight,
        shifts: globalThis.shifts,
      };
    });
    assert.equal(state.space, 0, 'restoring a finished question must not reserve space for a new answer');
    assert(state.below <= 2, 'latest answer must remain visible');
    assert(state.shifts <= 0.05, 'history shifted by ' + state.shifts);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

try {
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['chromium']) {
    const browser = await launch(name);
    try {
      await dismissDelayedControls(browser);
      if (name === 'chromium') {
        await swipeHistory(browser, false);
        await swipeHistory(browser, true);
      }
      await slowCapabilities(browser);
      await earlyAttachment(browser);
      await restoreProvider(browser);
      await failedPanelsDuringTurn(browser);
      await lateRestore(browser);
      await earlyTurn(browser, false);
      await earlyTurn(browser, true);
      await composerLayout(browser);
      await composerLayout(browser, true);
      await controlHints(browser);
      await trim(browser, 49);
      await trim(browser, 50);
      await pinnedOverflow(browser);
      await challenge(browser);
      await restoreHistory(browser);
      console.log(name, browser.version(), 'delayed startup, local file review, control hints, multi-tab drafts, CAPTCHA replay, CRLF streaming, focus and history restore passed');
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
