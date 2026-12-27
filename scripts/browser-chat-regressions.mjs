import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { composer, fixtureId, histories, launch, prepare, savedHistories, serve } from './browser-chat-fixture.mjs';
import {
  drawerKeyboard, failedSecurityDialog, keyboardSelect, offlineSettings, forumStyles, printedSources, leaveSharedChat, readAloudLongAfterTap, scrollUpWhileStreaming, twoTabsComeToRest,
} from './browser-controls.mjs';
import { askPastTwelve, branchQuestionStaysPut, longChatOpensAtOnce, placeKeptWhileAnswering, readingPlace, reducedMotionQuestion, stepsDoNotMoveThePage } from './browser-reading-place.mjs';
import { finishedAnswerStaysPut, smallScreens, typeOnReturn } from './browser-shell.mjs';
import { checkChatNavigation } from './browser-ui-navigation.mjs';
import { followUps } from './browser-follow-ups.mjs';
import { checkChatModes } from './browser-chat-modes.mjs';
import { checkWorkspace } from './browser-workspace.mjs';
import { checkComparisons } from './browser-comparisons.mjs';

const server = await serve('dist', { preload: true });
// Headless WebKit can report the system network as offline on loopback.
// Establish its network state before navigating. A false/true transition
// during startup can cancel the very module requests being tested.
const fixturePage = async context => {
  const first = !context.pages().length;
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  if (first && context.browser()?.browserType().name() === 'webkit') {
    await context.setOffline(true);
    await context.setOffline(false);
    await page.waitForFunction(() => globalThis.navigator.onLine);
  }
  return page;
};
const open = async (context, id) => {
  const page = await fixturePage(context);
  await page.goto(server.origin + '/chatpage/?conversation=' + id);
  await page.locator(composer).waitFor();
  return page;
};

// Keep the code for rich messages and dialogs in flight. These tests need
// explicit release of the request, independent of how fast loopback runs.
async function holdPanels(page) {
  const { promise, resolve } = Promise.withResolvers();
  const pattern = /\/(?:panels|Message)-[^/]+\.chunk\.js$/;
  const held = [];
  let released = false;
  const hold = route => {
    if (released) return route.continue();
    const request = promise.then(fail => fail ? route.abort() : route.continue());
    held.push(request);
    return request;
  };
  await page.route(pattern, hold);
  const requested = page.waitForRequest(pattern);
  await page.goto(server.origin + '/chatpage/', { waitUntil: 'domcontentloaded' });
  await requested;
  return async (fail = false) => {
    // Browsers can coalesce an import with its preload. Stop intercepting at
    // the boundary of the failure under test, before the recovery navigation.
    released = true;
    resolve(fail);
    await Promise.all(held);
    await page.unroute(pattern, hold);
  };
}

async function dismissDelayedControls(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await fixturePage(context);
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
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
    await release();
    await page.locator('[role=log][inert] .message-actions').waitFor({ state: 'attached' });
    assert.equal(await page.getByRole('button', { name: 'Copy message content' }).count(), 0);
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
    const page = await fixturePage(context);
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
    await input.evaluate((element, challenge) => {
      globalThis.chatLab.composer = element;
      globalThis.chatLab.delayChallenge = challenge;
    }, challenge);
    await input.fill('Original <b>question</b>');
    await page.getByRole('button', { name: 'Send message', disabled: false }).waitFor();
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.tokens.length === 1);
    const requests = await page.evaluate(() => globalThis.chatLab.requests);
    // A guest's events count only once the server has answered the send.
    const reported = requests.indexOf('telemetry:chat_send_started');
    assert(requests.indexOf('send') >= 0 && (challenge ? reported === -1 : requests.indexOf('send') < reported));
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
    await release();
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
    const page = await fixturePage(context);
    const release = await holdPanels(page);
    await page.getByRole('button', { name: 'Attach screenshots or files', disabled: false }).waitFor();
    await page.locator('input[type=file]').setInputFiles(localFile);
    // The picker brings its review dialog along, so neither waits for panels.
    const dialog = page.getByRole('dialog', { name: 'Review diagnostic files' });
    await dialog.waitFor();
    await release();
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

async function embeddedStartup(browser, stale) {
  const { context, errors } = await prepare(browser, { member: true, holdIdentity: true });
  const cached = stale ? await serve('dist', { preload: 'stale' }) : null;
  try {
    const page = await fixturePage(context);
    const scripts = [];
    page.on('request', request => {
      if (request.url().endsWith('.chunk.js')) scripts.push(request.url());
    });
    await page.goto((cached ?? server).origin + '/pages/ai/');
    await page.waitForFunction(() => !!globalThis.chatLab.releaseIdentity);
    const hints = await page.locator('link[rel=modulepreload]').evaluateAll(links => links.map(link => link.href));
    assert(hints.some(href => href.includes('/ChatWindow-')));
    assert.equal(hints.some(href => href.includes('stale123')), stale);
    assert.equal(await page.locator(composer).count(), 0);
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.includes('listSavedConversations')), false);
    await page.evaluate(() => globalThis.chatLab.releaseIdentity());
    await page.locator(composer).waitFor();
    await page.getByRole('button', { name: 'History status: Synced' }).waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.includes('getChatCapabilities')), false,
      'a combined identity response must not request capabilities again');
    const look = await page.evaluate(selector => {
      const style = element => globalThis.getComputedStyle(element);
      const app = globalThis.document.getElementById('react-chat-container');
      return {
        filled: [...app.querySelectorAll('.wf-icon-btn svg[stroke]')].filter(icon => style(icon).fill !== 'none').length,
        fieldFont: style(globalThis.document.querySelector(selector)).fontFamily === style(app).fontFamily,
      };
    }, composer);
    assert.deepEqual(look, { filled: 0, fieldFont: true }, 'forum CSS must not restyle icons or the message box');
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.filter(r => r === 'getUserData').length), 1);
    assert.equal(await page.evaluate(() => globalThis.chatLab.events.some(e => e.event === 'app_error')), false);
    if (!stale) {
      for (const href of hints) assert.equal(scripts.filter(url => url === href).length, 1, href);
    } else {
      assert(scripts.some(url => url.includes('/app-') && !url.includes('stale123')));
    }
    assert.deepEqual(errors, []);
  } finally {
    cached?.close();
    await context.close();
  }
}

async function usageBreakpoint(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const page = await fixturePage(context);
    const resize = width => page.setViewportSize({ width, height: 844 });
    const count = () => page.evaluate(() => globalThis.chatLab.requests.filter(r => r === 'getUsage').length);
    await resize(390);
    await page.goto(server.origin + '/pages/ai/');
    const input = page.locator(composer);
    await input.fill('Test narrow usage');
    await input.press('Enter');
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    await resize(599);
    await input.fill('/usage');
    assert.equal(await count(), 0);
    await input.press('Enter');
    await page.getByRole('complementary', { name: 'Usage' }).getByText('Messages today', { exact: true }).waitFor();
    assert.equal(await page.getByRole('log').getByText('Messages today', { exact: true }).count(), 0);
    assert.equal(await count(), 1);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    const badge = page.getByText('0 / 10 today', { exact: true });
    await resize(600);
    await badge.waitFor();
    await page.waitForFunction(() => globalThis.chatLab.requests.filter(r => r === 'getUsage').length === 2);
    await page.evaluate(() => { globalThis.chatLab.failUsage = true; });
    await input.fill('Test visible usage');
    await input.press('Enter');
    await badge.waitFor({ state: 'detached' });
    assert.equal(await count(), 3);
    await page.evaluate(() => {
      const media = globalThis.matchMedia('(max-width: 599px)');
      globalThis.chatLab.narrow = new Promise(resolve => {
        media.addEventListener('change', () => resolve(media.matches), { once: true });
      });
    });
    await resize(599);
    assert(await page.evaluate(() => globalThis.chatLab.narrow));
    await page.evaluate(() => { globalThis.chatLab.failUsage = false; });
    await resize(600);
    await badge.waitFor();
    assert.equal(await count(), 4);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function clearAccountHistory(browser) {
  const id = fixtureId(0);
  const { context, errors } = await prepare(browser, { member: true, saved: savedHistories(histories(5)) });
  try {
    const page = await open(context, id);
    await page.getByRole('log').getByText('Hello in conversation 0').waitFor();
    await page.evaluate(() => { globalThis.chatLab.holdClear = true; });
    await page.getByRole('button', { name: 'Chat actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Clear messages' }).click();
    await page.getByRole('dialog', { name: 'Clear messages?' }).getByRole('button', { name: 'Clear messages' }).click();
    await page.waitForFunction(() => !!globalThis.chatLab.finishClear);
    const draft = 'After the clear request';
    const input = page.locator(composer);
    await input.fill(draft);
    await page.waitForFunction(({ id, draft }) => JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key))
      ?.conversations[id]?.draft === draft, { id, draft });
    await page.evaluate(() => globalThis.chatLab.finishClear());
    await page.waitForFunction(() => globalThis.document.querySelectorAll('[role=log] article').length === 1);
    assert.equal(await input.inputValue(), draft);
    const serverRows = await page.evaluate(() => globalThis.chatLab.saved);
    assert.equal(serverRows[0].messages.length, 0);
    assert.equal(serverRows[0].clear_revision, 3);
    const other = await prepare(browser, { member: true, saved: serverRows });
    try {
      const again = await open(other.context, id);
      await again.getByRole('button', { name: 'History status: Synced' }).waitFor();
      // The empty-chat screen intentionally hides the transcript heading.
      await again.locator('button[id^="wf-history-desktop-result-"][aria-current=page]')
        .getByText('Chat history 0', { exact: true }).waitFor();
      assert.equal(await again.getByRole('log').getByText('Hello in conversation 0').count(), 0);
      assert.equal(await again.locator(composer).inputValue(), '');
      assert.deepEqual(other.errors, []);
    } finally {
      await other.context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function exportOversizedHistory(browser) {
  const rows = histories(5);
  const answer = '🌍'.repeat(8192) + ' end marker';
  rows[fixtureId(0)].messages.at(-1).rawContent = answer;
  const { context, errors } = await prepare(browser, { member: true, conversations: rows });
  try {
    const page = await open(context, fixtureId(0));
    await page.getByRole('button', { name: 'Export local copy' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Download JSON/ }).click(),
    ]);
    const file = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(file.conversation.messages.at(-1).raw_content, answer);
    await download.delete();
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.includes('upsertSavedConversation')), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function requestedHistory(browser) {
  const saved = savedHistories();
  const { context, errors } = await prepare(browser, { member: true, saved, detailDelays: { [fixtureId(0)]: 'hold' } });
  try {
    const page = await open(context, fixtureId(8));
    await page.waitForFunction(() => !!globalThis.chatLab.releaseDetail);
    const loading = page.getByText(/Loading history… Search/);
    await loading.waitFor();
    await page.getByRole('log').getByText('Hello in conversation 8').waitFor();
    const input = page.locator(composer);
    await input.fill('Keep the work in this chat');
    await page.evaluate(() => globalThis.chatLab.releaseDetail());
    await loading.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'History status: Synced' }).waitFor();
    assert.equal(await input.inputValue(), 'Keep the work in this chat');
    assert(await input.evaluate(element => element === globalThis.document.activeElement));
    assert.equal(await page.evaluate(() => globalThis.chatLab.details.length), saved.length);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function stopFormattedReply(browser) {
  const chunks = [
    '### Before you start\n\nOpen **Settings** (if available).\n\n',
    '### Instructions\n\n~~~txt\none\n\ntwo\n~~~\n\nSee (example.org).\n\n',
    'This must never be displayed.',
  ];
  const { context, errors } = await prepare(browser, { conversations: histories(33), streaming: chunks });
  try {
    const page = await fixturePage(context);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(server.origin + '/chatpage/?conversation=' + fixtureId(0));
    const input = page.locator(composer);
    const controls = page.locator('button[aria-label="Regenerate response"]');
    await controls.nth(15).waitFor({ state: 'attached' });
    await page.evaluate(() => { globalThis.chatLab.pauseBefore = 1; });
    await input.fill('Show the steps');
    await input.press('Enter');
    await page.waitForFunction(() => !!globalThis.chatLab.resume);
    const heading = page.getByRole('heading', { name: 'Before you start' });
    await heading.waitFor();
    assert.equal(await controls.count(), 0);
    await heading.evaluate(node => {
      globalThis.chatLab.firstHeading = node;
      const range = globalThis.document.createRange();
      range.selectNodeContents(node);
      const selection = globalThis.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const pane = page.locator('.chat-messages-container');
    // Establish the reader's position before releasing another section.
    // The scroll event and layout of previously skipped rows run on frames.
    const position = () => pane.evaluate(node => ({
      top: node.scrollTop, scrollable: node.scrollHeight > node.clientHeight,
    }));
    await pane.evaluate(async node => {
      node.scrollTop = 0;
      await new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)));
    });
    const before = await position();
    assert(before.scrollable && before.top <= 2, 'reader must reach the start of the history');
    await page.evaluate(() => {
      globalThis.chatLab.pauseBefore = 2;
      globalThis.chatLab.resume();
    });
    await page.waitForFunction(() => !!globalThis.chatLab.resume);
    await page.getByRole('button', { name: 'Copy code', exact: true }).waitFor();
    assert(await heading.evaluate(node => node === globalThis.chatLab.firstHeading));
    assert.equal(await page.evaluate(() => globalThis.getSelection().toString()), 'Before you start');
    const after = await position();
    assert(after.scrollable && after.top <= 2, 'new answer moved the reader to ' + after.top);
    await page.getByRole('button', { name: 'Stop generation' }).click();
    await page.getByText('Generation stopped.', { exact: true }).waitFor();
    await page.waitForFunction(() => globalThis.chatLab.streamCancellations === 1);
    await page.evaluate(() => {
      delete globalThis.chatLab.pauseBefore;
      globalThis.chatLab.resume();
    });
    const last = page.locator('[role=log] article').last();
    assert.equal((await last.locator('pre code').textContent()).trim(), 'one\n\ntwo');
    assert.equal(await last.locator('sup').count(), 1);
    assert.equal(await controls.count(), 17);
    assert.equal(await page.locator('.wf-streaming-plain').count(), 0);
    assert.equal(await page.getByText(chunks.at(-1)).count(), 0);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function greetingReload(browser) {
  const { context, errors } = await prepare(browser, { member: true });
  try {
    const first = await open(context, '');
    await first.locator(composer).fill('Unsent after reload');
    await first.waitForFunction(() => globalThis.localStorage.getItem(globalThis.chatLab.key)?.includes('Unsent after reload'));
    await first.close();
    const second = await fixturePage(context);
    second.setDefaultTimeout(8000);
    const release = await holdPanels(second);
    const input = second.locator(composer);
    try {
      await input.waitFor();
      assert.equal(await input.inputValue(), 'Unsent after reload');
      await input.fill('Kept typing during formatting');
    } finally { await release(); }
    await second.locator('[role=log][inert] .message-actions').waitFor({ state: 'attached' });
    assert.equal(await second.getByRole('button', { name: 'Copy message content' }).count(), 0);
    assert.equal(await input.inputValue(), 'Kept typing during formatting');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

// A worker taking control during interdependent module downloads can cause
// WebKit to download a module twice. Count actual loopback requests.
async function startupWorkerHandoff(browser, route, withForumWorker = false) {
  const workerTest = { requests: [], workers: [], started: Promise.withResolvers(), release: Promise.withResolvers() };
  const site = await serve('dist', { preload: true, workerTest });
  const { context, errors } = await prepare(browser, { mobile: true, allowWorker: true, conversations: histories(3) });
  try {
    const page = await fixturePage(context);
    page.setDefaultTimeout(10_000);
    const requested = page.waitForRequest(/\/Message-[\w-]+\.chunk\.js$/);
    await page.goto(site.origin + route + '?conversation=' + fixtureId(0), { waitUntil: 'domcontentloaded' });
    await requested;
    await workerTest.started.promise;
    assert.deepEqual(workerTest.workers, [], 'registration started while startup imports were outstanding');
    if (withForumWorker) {
      // The host forum can claim its root scope while the lazy renderer
      // is still downloading, independently of chat's own registration.
      await page.evaluate(async () => { await globalThis.navigator.serviceWorker.register('/forum-worker.js'); });
      await page.waitForFunction(() => globalThis.navigator.serviceWorker.controller?.scriptURL.endsWith('/forum-worker.js'));
    }
    workerTest.release.resolve();
    await page.locator(composer).waitFor();
    await page.waitForFunction(async scope => {
      const sw = globalThis.navigator.serviceWorker;
      const registration = await sw.getRegistration();
      return registration?.scope === scope && registration.active?.state === 'activated'
        && sw.controller?.scriptURL === registration.active.scriptURL;
    }, site.origin + route);
    assert.equal(await page.getByRole('button', { name: 'Reload update' }).count(), 0,
      'First chat worker installation must not prompt for a reload');
    assert(await page.getByRole('button', { name: 'Chat actions' }).evaluate(button => {
      const r = button.getBoundingClientRect();
      return button.contains(globalThis.document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }));
    assert.equal(await page.evaluate(() => globalThis.chatLab.requests.filter(r => r === 'getUserData').length), 1);
    assert.deepEqual(workerTest.requests, [...new Set(workerTest.requests)], 'startup script fetched twice');
    assert.deepEqual(errors, []);
  } finally {
    workerTest.release.resolve();
    await context.close();
    site.close();
  }
}

async function idleGuest(browser, route) {
  const workerTest = { requests: [], workers: [], started: Promise.withResolvers(), release: Promise.withResolvers() };
  workerTest.release.resolve();
  const site = await serve('dist', { preload: true, workerTest });
  const { context, errors } = await prepare(browser, { allowWorker: true, mobile: true });
  try {
    const page = await fixturePage(context);
    await page.goto(site.origin + route);
    const input = page.locator(composer);
    await input.waitFor();
    await page.waitForFunction(() => !!globalThis.navigator.serviceWorker.controller);
    await page.waitForTimeout(650);
    const formats = () => workerTest.requests.filter(path => path.includes('/Message-'));
    assert.equal(formats().length, 0, 'An empty chat must not download Markdown');
    await page.reload();
    await input.waitFor();
    await page.waitForTimeout(650);
    assert.equal(formats().length, 0, 'A saved welcome must not download Markdown');
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    await input.fill('Typing should prepare the renderer');
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/Message-')));
    assert.equal(formats().length, 1);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    workerTest.updated = true;
    await page.evaluate(async () => {
      const registration = await globalThis.navigator.serviceWorker.ready;
      await registration.update();
    });
    const update = page.getByRole('button', { name: 'Reload update' });
    await update.waitFor();
    const headerHits = await page.locator('.wf-chat-header button').evaluateAll(buttons => buttons
      .filter(b => b.offsetWidth).map(b => {
        const r = b.getBoundingClientRect();
        return b.contains(globalThis.document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }));
    assert(headerHits.length > 0 && headerHits.every(Boolean), 'An update covered the toolbar');
    await page.getByRole('button', { name: 'Later' }).click();
    await update.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), 'Typing should prepare the renderer');
    assert(await page.evaluate(async () => !!(await globalThis.navigator.serviceWorker.ready).waiting));
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); site.close(); }
}

async function slowForumResource(browser) {
  const { context, errors } = await prepare(browser, { member: true, streaming: true });
  const pending = Promise.withResolvers();
  try {
    const page = await fixturePage(context);
    page.setDefaultTimeout(10_000);
    await page.route('**/bot-avatar.webp?host-slow', async route => {
      await pending.promise;
      await route.continue();
    });
    await page.addInitScript(selector => {
      const doc = globalThis.document;
      doc.addEventListener('DOMContentLoaded', () => {
        const slow = doc.createElement('img');
        slow.hidden = true;
        slow.alt = '';
        slow.src = '/chatpage/bot-avatar.webp?host-slow';
        doc.body.append(slow);
      }, { once: true });
      const observer = new globalThis.MutationObserver(() => {
        if (!doc.querySelector(selector)) return;
        globalThis.inputMountedAt = performance.now();
        observer.disconnect();
      });
      observer.observe(doc, { childList: true, subtree: true });
    }, composer);
    await page.goto(server.origin + '/pages/ai/', { waitUntil: 'domcontentloaded' });
    const input = page.locator(composer);
    await input.waitFor();
    await input.fill('Early question');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.events.some(e => e.event === 'chat_first_frame'));
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/Message-')));
    const result = await page.evaluate(() => ({
      delay: performance.getEntriesByType('resource').find(e => e.name.includes('/Message-')).startTime
        - globalThis.inputMountedAt,
      sent: globalThis.chatLab.tokens.length,
      state: globalThis.document.readyState,
    }));
    assert.equal(result.state, 'interactive');
    assert.equal(result.sent, 1);
    assert(result.delay > 300, 'formatter started before the empty forum chat could use its initial bandwidth');
    pending.resolve();
    await page.waitForLoadState('load');
    await page.getByRole('log').getByText(/FINALTEST/).waitFor();
    assert.deepEqual(errors, []);
  } finally { pending.resolve(); await context.close(); }
}

async function visibleFrame(browser, streaming) {
  const { context, errors } = await prepare(browser, { streaming });
  try {
    const page = await open(context, '');
    await page.locator(composer).fill('Do not include this text in telemetry');
    await page.locator(composer).press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.events.some(item => item.event === 'chat_completed')
      && globalThis.chatLab.events.some(item => item.event === 'chat_first_frame'));
    const events = await page.evaluate(() => globalThis.chatLab.events.filter(e =>
      ['chat_send_started', 'chat_first_token', 'chat_first_frame', 'chat_completed'].includes(e.event)));
    assert.equal(events.length, 4);
    assert.equal(new Set(events.map(e => e.event_id)).size, 1);
    assert(events.every(e => e.event_id && e.duration_ms >= 0));
    assert(!JSON.stringify(events).includes('Do not include'));
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function restoreProvider(browser) {
  const conversations = histories(5, 9);
  const saved = savedHistories(conversations);
  for (const row of Object.values(conversations)) {
    Object.assign(row, {
      cloudRevision: 2, metadataRevision: 1, cloudUpdatedAt: row.updatedAt, cloudSyncedLocalUpdatedAt: row.updatedAt,
    });
  }
  const { context, errors } = await prepare(browser, { member: true, conversations, saved });
  try {
    const page = await open(context, fixtureId(0));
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
    assert.equal(recover.reset, true, 'the history starts the conversation over, so the server sends its files again');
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

async function failedAttachmentDownload(browser) {
  const { context, errors } = await prepare(browser, { member: true, streaming: true });
  const next = Promise.withResolvers();
  try {
    const page = await fixturePage(context);
    const pattern = /\/AttachmentTray-[\w-]+\.chunk\.js$/;
    const requested = page.waitForRequest(pattern);
    const held = async route => {
      await next.promise;
      await route.abort('connectionfailed');
    };
    await page.route(pattern, held);
    await page.goto(server.origin + '/chatpage/', { waitUntil: 'domcontentloaded' });
    const input = page.locator(composer);
    await input.fill('Keep typing if files fail');
    await requested;
    const failed = page.waitForEvent('requestfailed', req => pattern.test(req.url()));
    next.resolve();
    await failed;
    await page.unroute(pattern, held);
    const retry = page.getByRole('button', { name: 'Reload chat to restore file attachments' });
    await retry.waitFor();
    assert.equal(await input.inputValue(), 'Keep typing if files fail');
    await input.press('Enter');
    await page.waitForFunction(() => !!globalThis.chatLab.started);
    assert(await retry.isDisabled());
    await input.fill('Keep this new draft');
    await page.waitForFunction(() => globalThis.chatLab.events.some(e => e.event === 'chat_completed'));
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 1);
    await retry.click();
    await page.getByRole('button', { name: 'Attach screenshots or files' }).waitFor();
    assert.equal(await input.inputValue(), 'Keep this new draft');
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    assert.deepEqual(errors, []);
  } finally { next.resolve(); await context.close(); }
}

async function failedPanelsDuringTurn(browser) {
  const { context, errors } = await prepare(browser, { streaming: true });
  try {
    const page = await fixturePage(context);
    const release = await holdPanels(page);
    const input = page.locator(composer);
    await input.waitFor();
    await input.fill('Question during load');
    await page.getByRole('button', { name: 'Send message', disabled: false }).click();
    await page.waitForFunction(() => globalThis.chatLab.started);
    await input.fill('Keep this next draft');
    await release(true);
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
    const first = await fixturePage(context);
    const release = await holdPanels(first);
    await first.getByText('Loading chat history…', { exact: true }).waitFor();
    const second = await open(context, fixtureId(0));
    await second.locator(composer).fill('Draft saved from the second tab');
    await second.waitForFunction(id => JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key))
      .conversations[id]?.draft === 'Draft saved from the second tab', fixtureId(0));
    await first.bringToFront();
    await release();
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
    assert(await page.evaluate(() => {
      const edge = globalThis.document.querySelector('#wf-chat-window .wf-swipe-area');
      return edge && globalThis.document.elementFromPoint(4, 330) === edge;
    }), 'the first swipe must reach the chat edge instead of the browser');
    const input = page.locator(composer);
    await input.fill('Swipe away and return');
    // The first edit assigns a conversation URL. Capture that navigation
    // before checking that opening the drawer leaves the URL unchanged.
    await page.waitForURL(url => restored
      ? url.searchParams.get('conversation') === fixtureId(0)
      : url.searchParams.get('conversation')?.startsWith('conv_'));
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
    const page = await fixturePage(context);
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
    // Move off the dismissed overlay before switching input modalities.
    // Otherwise Firefox can dispatch the delayed pointerout during Tab.
    await page.mouse.move(0, 0);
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

async function deleteActiveChat(browser) {
  const conversations = histories(3);
  const id = fixtureId(0);
  conversations[id].draft = 'Keep this unsent draft';
  const { context, errors } = await prepare(browser, { conversations });
  try {
    const first = await open(context, id);
    const remove = async title => {
      await first.getByRole('button', { name: 'Actions for ' + title }).click();
      await first.getByRole('menuitem', { name: 'Delete', exact: true }).click();
      const dialog = first.getByRole('dialog', { name: 'Delete chat?' });
      await dialog.getByRole('button', { name: 'Delete' }).click();
      await dialog.waitFor({ state: 'detached' });
    };
    const rows = page => page.evaluate(() =>
      Object.keys(JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key)).conversations));
    await first.getByRole('button', { name: 'New chat', exact: true }).first().click();
    const blank = new URL(first.url()).searchParams.get('conversation');
    assert(blank && blank !== id);
    const other = await open(context, blank);
    await first.bringToFront();
    await remove('New Chat');
    for (const page of [first, other]) {
      await page.waitForURL(url => url.searchParams.get('conversation') === id);
      assert.equal(await page.locator(composer).inputValue(), conversations[id].draft);
      assert.deepEqual(await rows(page), [id]);
    }
    await remove('Chat history 0');
    for (const page of [first, other]) {
      await page.getByText('No chats yet.', { exact: true }).waitFor();
      assert(!new URL(page.url()).searchParams.has('conversation'));
      assert.deepEqual(await rows(page), []);
      assert.equal(await page.locator(composer).inputValue(), '');
    }
    assert.deepEqual(await first.evaluate(() => globalThis.chatLab.deleted), [blank, id]);
    assert.deepEqual(await other.evaluate(() => globalThis.chatLab.deleted ?? []), []);
    await first.reload({ waitUntil: 'domcontentloaded' });
    await first.getByText('No chats yet.', { exact: true }).waitFor();
    await first.locator(composer).fill('Start again');
    await first.waitForURL(url => url.searchParams.has('conversation'));
    await first.reload({ waitUntil: 'domcontentloaded' });
    await first.locator(composer).waitFor();
    assert.equal(await first.locator(composer).inputValue(), 'Start again');
    assert.equal(await first.evaluate(() => globalThis.sessionStorage.getItem('wf_chat_lazy_reload:v1')), null);
    const fresh = new URL(first.url()).searchParams.get('conversation');
    assert(fresh && fresh !== blank && fresh !== id);
    assert.deepEqual(await rows(first), [fresh]);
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

// Off-screen row windowing clips each message, so a menu can be in the
// document, pass every role query and still be hidden behind the next one.
async function messageMenus(browser, mobile) {
  const { context, errors } = await prepare(browser, { conversations: histories(9), mobile });
  try {
    const page = await open(context, fixtureId(0));
    const triggers = page.locator('[role=log]').getByRole('button', { name: 'Message actions' });
    await triggers.last().waitFor();
    const count = await triggers.count();
    for (const index of [0, 1, 4, count - 1]) {
      const trigger = triggers.nth(index);
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      const menu = page.getByRole('menu', { name: 'Message actions' });
      await menu.waitFor();
      const covered = await menu.evaluate(element => {
        const box = element.getBoundingClientRect();
        return [[4, 12], [box.width - 4, 12], [4, box.height - 12], [box.width - 4, box.height - 12]]
          .filter(([x, y]) => !element.contains(globalThis.document.elementFromPoint(box.left + x, box.top + y)));
      });
      assert.deepEqual(covered, [], 'message menu ' + index + ' must not be covered or cut off');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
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

async function securityCheckRecovery(browser) {
  const { context, errors } = await prepare(browser, { mobile: true, viewport: { width: 320, height: 640 } });
  try {
    const page = await fixturePage(context);
    await page.goto(server.origin + '/pages/ai/');
    await page.evaluate(() => { globalThis.chatLab.delayChallenge = true; });
    const input = page.locator(composer);
    await input.fill('Original question');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.waitForFunction(() => Boolean(globalThis.chatLab.release));
    await input.fill('New draft');
    await page.evaluate(() => globalThis.chatLab.release());
    const dialog = page.getByRole('dialog', { name: 'Quick security check' });
    await dialog.waitFor();
    await page.waitForFunction(() => Boolean(globalThis.chatLab.challenge));
    const fits = await dialog.locator('#turnstile-container').evaluate(slot => {
      const host = slot.parentElement;
      return slot.clientWidth >= 300 && host.scrollWidth <= host.clientWidth + 1;
    });
    assert(fits, 'The full security widget must fit in a narrow dialog');
    const before = await page.evaluate(() => {
      const lab = globalThis.chatLab;
      lab.firstWidget = lab.challenge;
      const count = lab.requests.filter(r => r === 'getUserData').length;
      globalThis.document.dispatchEvent(new Event('visibilitychange'));
      globalThis.dispatchEvent(new Event('focus'));
      globalThis.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      return count;
    });
    await page.waitForFunction(n => globalThis.chatLab.requests.filter(r => r === 'getUserData').length > n, before);
    await page.evaluate(() => globalThis.chatLab.firstWidget['error-callback']());
    await dialog.getByRole('status').filter({ hasText: /could not load/i }).waitFor();
    await dialog.getByRole('button', { name: 'Retry check' }).click();
    await page.waitForFunction(() => globalThis.chatLab.firstWidget !== globalThis.chatLab.challenge);
    await page.evaluate(() => {
      const lab = globalThis.chatLab;
      lab.firstWidget.callback('old-token');
      lab.challenge.callback('fresh-token');
      lab.challenge.callback('duplicate');
    });
    await page.getByText('Success 🌍', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.tokens.map(t => [t.message, t.token || ''])), [
      ['Original question', ''], ['Original question', 'fresh-token'],
    ]);
    assert.equal(await input.inputValue(), 'New draft');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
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
      await embeddedStartup(browser, false);
      await embeddedStartup(browser, true);
      await requestedHistory(browser);
      await usageBreakpoint(browser);
      await clearAccountHistory(browser);
      await exportOversizedHistory(browser);
      await stopFormattedReply(browser);
      await dismissDelayedControls(browser);
      if (name === 'chromium') {
        await swipeHistory(browser, false);
        await swipeHistory(browser, true);
      }
      await slowCapabilities(browser);
      await earlyAttachment(browser);
      await restoreProvider(browser);
      await greetingReload(browser);
      await startupWorkerHandoff(browser, '/pages/ai/');
      await startupWorkerHandoff(browser, '/pages/ai/', true);
      await startupWorkerHandoff(browser, '/chatpage/');
      await idleGuest(browser, '/pages/ai/');
      await idleGuest(browser, '/chatpage/');
      await slowForumResource(browser);
      await visibleFrame(browser, true);
      await visibleFrame(browser, false);
      await failedAttachmentDownload(browser);
      await failedPanelsDuringTurn(browser);
      await lateRestore(browser);
      await earlyTurn(browser, false);
      await earlyTurn(browser, true);
      await composerLayout(browser);
      await composerLayout(browser, true);
      await controlHints(browser);
      await deleteActiveChat(browser);
      await trim(browser, 49);
      await trim(browser, 50);
      await pinnedOverflow(browser);
      await messageMenus(browser, false);
      await messageMenus(browser, true);
      await challenge(browser);
      await securityCheckRecovery(browser);
      await checkChatNavigation(browser, server.origin, fixturePage);
      await checkChatModes(browser, server.origin, fixturePage);
      await checkWorkspace(browser, server.origin, fixturePage);
      await checkComparisons(browser, server.origin, fixturePage);
      await followUps(browser, server.origin, fixturePage, false);
      await followUps(browser, server.origin, fixturePage, true);
      await restoreHistory(browser);
      for (const check of [offlineSettings, failedSecurityDialog, keyboardSelect, drawerKeyboard, forumStyles, printedSources, leaveSharedChat, scrollUpWhileStreaming, twoTabsComeToRest, readingPlace, placeKeptWhileAnswering, branchQuestionStaysPut, longChatOpensAtOnce, askPastTwelve, reducedMotionQuestion, stepsDoNotMoveThePage, finishedAnswerStaysPut, smallScreens, typeOnReturn]) {
        await check(browser, server.origin, fixturePage);
      }
      if (name === 'chromium') await readAloudLongAfterTap(launch, server.origin, fixturePage);
      console.log(name, browser.version(), 'preloads, quota, progressive history, formatted stop, delayed startup, local file review, control hints, multi-tab drafts, CAPTCHA replay, CRLF streaming, focus, history restore, offline dialogs, keyboard controls, forum styles, printed sources, leaving a shared chat, reading aloud, reader scrolling, two tabs at rest, reading position, long chats, finished answers, small screens, typing on return, selection, one-click ratings and supplied files passed');
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
