import assert from 'node:assert/strict';
import { composer } from './browser-chat-fixture.mjs';

export function installProbe(markdown) {
  if (globalThis.top !== globalThis) return;
  const probe = globalThis.chatMetrics = { keys: [], long: [], shifts: [], updates: 0 };
  const observe = (type, listener) => {
    new globalThis.PerformanceObserver(list => list.getEntries().forEach(listener)).observe({ type, buffered: true });
  };
  observe('longtask', e => probe.long.push(Math.round(e.duration)));
  observe('largest-contentful-paint', e => { probe.lcp = Math.round(e.startTime); });
  observe('layout-shift', e => {
    if (!e.hadRecentInput) probe.shifts.push(e.value);
  });
  const afterFrame = fn => globalThis.requestAnimationFrame(() => setTimeout(fn, 0));
  globalThis.addEventListener('keydown', event => {
    const start = event.timeStamp;
    if (event.key === 'Enter') probe.enter = Math.round(start);
    afterFrame(() => probe.keys.push(Math.round(performance.now() - start)));
  }, true);
  const doc = globalThis.document;
  globalThis.addEventListener('click', event => { probe.click ??= Math.round(event.timeStamp); }, true);
  let last;
  new globalThis.MutationObserver(records => {
    const input = !probe.mount && doc.querySelector('textarea[aria-label="Type your message"]');
    if (input) {
      probe.mount = Math.round(performance.now());
      afterFrame(() => {
        probe.ready = Math.round(performance.now());
        const box = input.getBoundingClientRect();
        const top = doc.querySelector('.p-header')?.getBoundingClientRect().bottom ?? 0;
        probe.editableInViewport = input.isConnected && !input.disabled && !input.readOnly
          && box.width > 0 && box.height > 0 && box.top >= top - 1 && box.bottom <= globalThis.innerHeight + 1
          && box.left >= -1 && box.right <= globalThis.innerWidth + 1;
      });
    }
    const start = globalThis.chatLab?.started;
    if (!start || probe.done) return;
    const tail = doc.querySelector('.wf-streaming-plain');
    if (markdown) {
      probe.headingInsertions ??= 0;
      for (const r of records) {
        if (r.type !== 'childList' || !r.target.closest?.('article') || r.target.closest('[role=log]')) continue;
        for (const node of r.addedNodes) {
          probe.headingInsertions += node.nodeName === 'H3' ? 1 : (node.querySelectorAll?.('h3').length ?? 0);
        }
      }
    }
    const text = markdown ? tail?.parentElement?.textContent : tail?.textContent;
    if (text && text !== last) {
      last = text;
      probe.updates++;
      if (probe.first === undefined) {
        probe.first = Math.round(performance.now() - start);
        afterFrame(() => { probe.answerFrame = Math.round(performance.now()); });
      }
    }
    if (doc.querySelector('[role=log]')?.textContent.includes('FINALTEST')) {
      probe.done = Math.round(performance.now() - start);
    }
  }).observe(doc, { subtree: true, childList: true, characterData: true });
}

async function throttleMobile(cdp) {
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 100, downloadThroughput: 200_000, uploadThroughput: 75_000, connectionType: 'cellular3g',
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

export async function startup(page, cdp, url, report, settleMs = 600) {
  await throttleMobile(cdp);
  for (const cache of ['cold', 'warm']) {
    await page.goto(url, { waitUntil: 'commit' });
    await page.waitForFunction(() => globalThis.chatMetrics?.ready);
    await page.waitForTimeout(cache === 'cold' ? settleMs : 600);
    const metrics = await page.evaluate(() => {
      const scripts = performance.getEntriesByType('resource').filter(e => e.name.includes('/chatpage/static/js/'));
      const downloads = scripts.filter(e => e.transferSize && e.encodedBodySize).map(e => e.name);
      return {
        ...globalThis.chatMetrics, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        identity: globalThis.chatLab.requests.filter(a => a === 'getUserData').length,
        usage: globalThis.chatLab.requests.filter(a => a === 'getUsage').length,
        duplicateScripts: downloads.length - new Set(downloads).size,
        appErrors: globalThis.chatLab.events.filter(e => e.event === 'app_error').map(e => e.error_code),
        jsBytes: scripts.reduce((total, entry) => total + (entry.transferSize ? entry.encodedBodySize : 0), 0),
        waterfall: scripts.map(e => [new URL(e.name).pathname.split('/').at(-1), Math.round(e.startTime), Math.round(e.responseEnd)]),
      };
    });
    assert.equal(metrics.identity, 1);
    assert.equal(metrics.duplicateScripts, 0);
    assert.deepEqual(metrics.appErrors, []);
    assert(metrics.editableInViewport, 'composer must be editable and inside the viewport at readiness');
    const box = page.locator(composer);
    await box.press('x');
    assert.equal(await box.inputValue(), 'x');
    await box.fill('');
    report({ cache, ...metrics });
  }
}

export async function assertAnswer(page) {
  const answer = await page.locator('[role=log] .message-content').last().innerText();
  assert.equal(answer.trim(), Array.from({ length: 31 }, (_, i) => 'text answer ' + i).join(' ') + 'FINALTEST');
}

// Use a fresh context per action. Start as soon as the composer is visible
// so work deferred past first paint cannot disappear from the measurements.
export async function firstAction(page, cdp, url, report, action, settleMs = 0) {
  await throttleMobile(cdp);
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(() => globalThis.chatMetrics?.ready);
  const ready = await page.evaluate(() => globalThis.chatMetrics.ready);
  assert(await page.evaluate(() => globalThis.chatMetrics.editableInViewport));
  if (settleMs) await page.waitForTimeout(settleMs);
  if (action === 'send') {
    const box = page.locator(composer);
    await box.fill('Question');
    await box.press('Enter');
    await page.waitForFunction(() => globalThis.chatMetrics.done && globalThis.chatMetrics.answerFrame);
    const metrics = await page.evaluate(() => {
      const { enter, answerFrame, first, done, updates } = globalThis.chatMetrics;
      return { enter, first, done, updates, at: answerFrame, afterEnter: answerFrame - enter,
        sends: globalThis.chatLab.tokens.length, dispatch: Math.round(globalThis.chatLab.started) - enter };
    });
    assert.equal(metrics.sends, 1);
    await assertAnswer(page);
    report({ action, ready, afterReady: metrics.at - ready, ...metrics });
    return;
  }
  if (action === 'attach') {
    // A locator waiting for a deferred control can back off by 500 ms.
    // Detect readiness every frame before asking Playwright to click.
    await page.waitForFunction(() => globalThis.document.querySelector('[aria-label="Attach screenshots or files"]')?.offsetWidth);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Attach screenshots or files' }).click(),
    ]);
    await chooser.setFiles([]);
  } else if (action === 'drawer') {
    await page.getByRole('button', { name: 'Open chat history' }).click();
    await page.waitForFunction(() => [...globalThis.document.querySelectorAll('input[type="search"]')].some(element =>
      element.offsetWidth && !element.closest('[aria-hidden=true]') && element.getBoundingClientRect().right > 0));
  } else {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.waitForFunction(() => [...globalThis.document.querySelectorAll('[role=menuitem]')]
      .some(element => element.textContent.includes('Chat settings') && element.offsetWidth));
  }
  const { click, at } = await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => {
    setTimeout(() => resolve({ click: globalThis.chatMetrics.click, at: Math.round(performance.now()) }), 0);
  })));
  if (action === 'drawer') await page.getByRole('searchbox', { name: 'Search chat history' }).waitFor();
  if (action === 'menu') await page.getByRole('menuitem', { name: 'Chat settings' }).waitFor();
  assert(Number.isFinite(click));
  assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
  report({ action, ready, afterReady: at - ready, at, click, afterClick: at - click });
}
