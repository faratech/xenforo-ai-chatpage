// Run after building. Compare production bundles in alternating order with
// the same Chrome binary, synthetic transcripts and deterministic SSE source.
import assert from 'node:assert/strict';
import { assertAnswer, firstAction, installProbe, startup } from './browser-chat-metrics.mjs';
import { parseArgs } from 'node:util';
import { composer, fixtureId, histories, launch, prepare, savedHistories, serve } from './browser-chat-fixture.mjs';

const { values: options } = parseArgs({ options: {
  baseline: { type: 'string' }, dist: { type: 'string', default: 'dist' },
  runs: { type: 'string', default: '1' }, sizes: { type: 'string', default: '5,33,136' },
  conversations: { type: 'string' },
  'embed-preloads': { type: 'boolean' },
  'matched-preloads': { type: 'boolean' },
  profile: { type: 'string', default: 'all' }, raw: { type: 'boolean' },
} });
const runs = Number(options.runs);
assert(!options['matched-preloads'] || (options.baseline && !options['embed-preloads']),
  'Use --matched-preloads with --baseline and without --embed-preloads.');
const memory = options.profile === 'memory';
const punctuation = options.profile === 'punctuation';
const markdown = options.profile === 'markdown' || punctuation;
const restore = options.profile === 'restore';
const conversations = Number(options.conversations ?? (memory ? 10 : 1));
assert(Number.isInteger(conversations) && conversations >= (memory ? 2 : 1) && conversations <= 50);
const sizes = options.sizes.split(',').map(Number);
assert(Number.isSafeInteger(runs) && runs > 0 && sizes.every(n => Number.isSafeInteger(n) && n > 0));
assert(['startup', 'actions', 'memory', 'history', 'markdown', 'punctuation', 'restore', 'all'].includes(options.profile));

function formattedAnswer(count) {
  return Array.from({ length: count }, (_, i) =>
    '### Check ' + (i + 1) + '\n\nOpen **Settings** and review the most recent Windows Update entry. '
    + 'Confirm the version with `winver`'
    + ' and note the build number before continuing.\n\n' + (i === count - 1 ? 'FINALTEST' : ''));
}

async function history(page, cdp, url, report, messages, chunks) {
  await cdp.send('Performance.enable');
  const task = async () => (await cdp.send('Performance.getMetrics')).metrics.find(e => e.name === 'TaskDuration').value;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.locator(composer).waitFor();
  await page.waitForTimeout(380);
  assert.equal(await page.locator('[role=log] article').count(), messages);
  await page.locator(composer).focus();
  await page.waitForTimeout(100);
  const before = await task();
  for (let k = 1; k <= 12; k++) {
    await page.keyboard.press('a');
    await page.waitForFunction(n => globalThis.chatMetrics.keys.length >= n, k);
  }
  const keyTask = Math.round(1000 * (await task() - before));
  const init = await page.evaluate(() => {
    const { ready, shifts, keys } = globalThis.chatMetrics;
    return { ready, shifts, keys };
  });
  await page.waitForTimeout(420);
  await page.evaluate(() => { globalThis.chatMetrics.long = []; });
  const start = await task();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => globalThis.chatMetrics.done);
  await page.waitForTimeout(210);
  const streamTask = Math.round(1000 * (await task() - start));
  const stream = await page.evaluate(() => {
    const { long, updates, first, done, headingInsertions } = globalThis.chatMetrics;
    const frameSeconds = globalThis.chatLab.events.find(e => e.event === 'chat_completed')?.value;
    return { long, updates, first, done, headingInsertions, sends: globalThis.chatLab.tokens.length, frameSeconds };
  });
  assert.equal(stream.sends, 1);
  if (chunks) {
    assert.equal(await page.locator('[role=log] article:last-of-type .message-content h3').count(), chunks.length);
    assert(await page.evaluate(answer => {
      const store = JSON.parse(globalThis.localStorage.getItem(globalThis.chatLab.key));
      return Object.values(store.conversations).some(chat => chat.messages.at(-1).rawContent === answer);
    }, chunks.join('')));
  } else await assertAnswer(page);
  report({ messages, ...init, keyTask, streamTask, ...stream });
}

async function repeatedSwitches(page, cdp, url, report) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.locator(composer).waitFor();
  await page.getByRole('searchbox').waitFor();
  for (let count = 1; count <= 120; count++) {
    const index = count % 2;
    const row = page.locator('button[id^="wf-history-desktop-result-"]').getByText('Chat history ' + index, { exact: true });
    await row.evaluate(element => element.click());
    await page.waitForFunction(id => new URL(globalThis.location.href).searchParams.get('conversation') === id, fixtureId(index));
    if (![10, 40, 80, 120].includes(count)) continue;
    await page.waitForTimeout(350);
    const visible = await page.locator('[role=log] article').count();
    assert.equal(visible, 33);
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    report({ count, visible, usedSize, ...await cdp.send('Memory.getDOMCounters') });
  }
}

async function restoreHistory(page, origin, report) {
  await page.addInitScript(() => {
    const doc = globalThis.document;
    const observer = new globalThis.MutationObserver(() => {
      if (!doc.querySelector('[role=log]')?.textContent.includes('Hello in conversation 8')) return;
      globalThis.chatLab.shown = performance.now();
      observer.disconnect();
    });
    observer.observe(doc, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(origin + '/chatpage/?conversation=' + fixtureId(8));
  await page.waitForFunction(() => globalThis.chatLab.shown);
  await page.getByRole('button', { name: 'History status: Synced' }).waitFor();
  const { details, shown, sends } = await page.evaluate(() => {
    const { details, shown, tokens } = globalThis.chatLab;
    return { details, shown, sends: tokens.length };
  });
  const selected = details[0];
  assert.equal(selected.id, fixtureId(8));
  assert.equal(sends, 0);
  assert.equal(details.length, 9);
  assert.equal(new Set(details.map(row => row.id)).size, details.length);
  const peak = Math.max(...details.map(({ start }) =>
    details.filter(d => d.start <= start && d.received > start).length));
  assert(peak <= 5);
  report({
    details: details.length, peak, sends, selected: Math.round(selected.received - selected.start),
    display: Math.round(shown - selected.start), afterDetail: Math.round(shown - selected.received),
    lastDetail: Math.round(Math.max(...details.map(d => d.received)) - selected.start),
  });
}

const browser = await launch('chromium');
const builds = [];
try {
  for (const build of ['baseline', 'dist']) {
    if (options[build]) builds.push({ build, ...await serve(options[build], {
      compress: !options.raw, preload: options['matched-preloads'] || (build === 'dist' && options['embed-preloads']),
    }) });
  }
  for (let run = 1; run <= runs; run++) {
    const scenarios = [];
    if (punctuation) {
      const variants = ['commas', 'parentheses'];
      for (const variant of run % 2 ? variants : variants.reverse()) scenarios.push([64, undefined, variant]);
    } else if (markdown) scenarios.push(...(run % 2 ? [16, 32, 64] : [64, 32, 16]).map(n => [n]));
    else if (restore) scenarios.push(...(run % 2 ? [80, 500] : [500, 80]).map(n => [n]));
    else if (memory) scenarios.push([33]);
    else if (options.profile === 'actions') {
      for (const action of ['send', 'drawer', 'attach', 'menu']) {
        for (const route of ['/chatpage/', '/pages/ai/']) scenarios.push([route, action]);
      }
    } else {
      if (options.profile !== 'history') scenarios.push(['/chatpage/'], ['/pages/ai/']);
      if (options.profile !== 'startup') scenarios.push(...(run % 2 ? sizes : sizes.slice().reverse()).map(n => [n]));
    }
    for (const [scenario, action, variant] of scenarios) {
      for (const { origin, build } of run % 2 ? builds : builds.slice().reverse()) {
        const mobile = typeof scenario === 'string';
        const chunks = markdown ? formattedAnswer(scenario) : undefined;
        if (variant) {
          const clause = variant === 'commas' ? ', if present,' : ' (if present)';
          chunks[0] = chunks[0].replace('entry.', 'entry' + clause + ' on this device.');
          assert.equal(Buffer.byteLength(chunks.join('')), 10332);
        }
        const messages = markdown ? 33 : scenario;
        const saved = restore ? savedHistories() : null;
        const { context, errors } = await prepare(browser, saved ? {
          member: true, saved, detailDelays: Object.fromEntries(saved.map(({ id }) => [id, id === fixtureId(7) ? scenario : 80])),
        } : mobile ? { mobile, member: true, streaming: action === 'send' }
          : { conversations: histories(messages, conversations), streaming: chunks ?? true });
        const report = values => console.log(JSON.stringify({
          run, build, scenario, variant, conversations: mobile ? 0 : saved?.length ?? conversations, ...values,
        }));
        try {
          await context.addInitScript(installProbe, markdown);
          const page = await context.newPage();
          page.setDefaultTimeout(18_000);
          const cdp = await context.newCDPSession(page);
          if (restore) await restoreHistory(page, origin, report);
          else if (memory) await repeatedSwitches(page, cdp, origin + '/chatpage/', report);
          else if (action) await firstAction(page, cdp, origin + scenario, report, action);
          else if (mobile) await startup(page, cdp, origin + scenario, report);
          else await history(page, cdp, origin + '/chatpage/', report, messages, chunks);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }
  }
} finally {
  builds.forEach(b => b.close());
  await browser.close();
}
