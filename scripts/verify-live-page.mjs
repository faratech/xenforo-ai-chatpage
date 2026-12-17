// Guest release check. Never submits a chat message or loads a saved session.
// node scripts/verify-live-page.mjs [origin] [--dist path] [--all] [--first-party]
import { parseArgs } from 'node:util';
import { composer, launch } from './browser-chat-fixture.mjs';
import { chatModuleEntry, embeddedPreloads } from './embedded-preloads.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  dist: { type: 'string' }, all: { type: 'boolean' }, 'first-party': { type: 'boolean' },
} });
const origin = new URL(positionals[0] ?? 'https://windowsforum.com').origin;
const graph = values.dist ? embeddedPreloads(values.dist) : null;
if (graph && !graph.length) throw new Error('Unverifiable release preload graph');
const problems = [];
const engines = values.all ? ['chromium', 'firefox', 'webkit'] : ['chromium'];
for (const engine of engines) {
  const browser = await launch(engine);
  try {
    for (const [name, options] of [
      ['desktop', { viewport: { width: 1440, height: 900 } }],
      ['phone', { viewport: { width: 390, height: 844 }, isMobile: engine !== 'firefox', hasTouch: true }],
    ]) {
      const context = await browser.newContext({ ...options, serviceWorkers: 'allow' });
      const page = await context.newPage();
      const report = text => problems.push(engine + ' ' + name + ' ' + text);
      let identities = 0;
      if (values['first-party']) {
        // Operator diagnostics only. Interception changes cache and timing.
        await context.route('**/*', route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== origin) return route.abort();
          if (request.method() === 'POST') {
            if (url.pathname !== '/chat.php') return route.abort();
            let action;
            try { action = request.postDataJSON()?.action; } catch { return route.abort(); }
            if (action === 'clientTelemetry') return route.fulfill({ json: { success: true } });
            if (!['getUserData', 'getChatCapabilities', 'getUsage'].includes(action)) return route.abort();
          } else if (!['GET', 'HEAD'].includes(request.method())) return route.abort();
          return route.continue();
        });
      }
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== origin || url.pathname !== '/chat.php') return;
        try {
          if (request.postDataJSON()?.action === 'getUserData') identities++;
        } catch { /* other forum traffic */ }
      });
      page.on('pageerror', error => {
        if (String(error.stack).includes('/chatpage/static/js/')) report('page error ' + error.name);
      });
      page.on('response', response => {
        const url = new URL(response.url());
        if (url.pathname.startsWith('/chatpage/') && response.status() >= 400) {
          report(response.status() + ' ' + url.pathname);
        }
      });
      try {
        const response = await page.goto(origin + '/pages/ai/', { waitUntil: 'domcontentloaded', timeout: 45_000 });
        const source = await response.text();
        const entry = chatModuleEntry(source, origin);
        if (entry.async && source.indexOf(entry.tag) < source.indexOf('id="root"')) report('module precedes root');
        await page.locator(composer).waitFor({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Chat actions' }).waitFor({ timeout: 15_000 });
        const links = (source.match(/<link\b[^>]*\bmodulepreload\b[^>]*>/gi) ?? []).join('\n');
        const state = await page.evaluate(({ selector, links }) => {
          const input = globalThis.document.querySelector(selector);
          const box = input.getBoundingClientRect();
          const icon = globalThis.document.querySelector('#react-chat-container .wf-icon-btn svg');
          const top = globalThis.document.querySelector('.p-header')?.getBoundingClientRect().bottom ?? 0;
          const transfers = performance.getEntriesByType('resource').filter(e =>
            e.name.includes('/chatpage/static/') && e.transferSize > 0 && e.encodedBodySize > 0);
          const initial = new globalThis.DOMParser().parseFromString(links, 'text/html');
          return {
            editable: !input.disabled && !input.readOnly && box.top >= top - 1 && box.bottom <= globalThis.innerHeight + 1,
            overflow: globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
            iconFill: icon && globalThis.getComputedStyle(icon).fill,
            duplicates: transfers.length - new Set(transfers.map(t => t.name)).size,
            preloads: [...initial.querySelectorAll('link[rel=modulepreload]')]
              .filter(link => link.href.includes('/chatpage/')).map(link => [link.href, link.crossOrigin]),
          };
        }, { selector: composer, links });
        if (!state.editable) report('the composer is unavailable or outside the viewport');
        if (state.overflow > 1) report('the page scrolls sideways by ' + state.overflow + 'px');
        if (state.iconFill !== 'none') report('outline icons are filled');
        if (identities !== 1) report('expected one identity request, saw ' + identities);
        if (state.duplicates) report('duplicate chat transfers ' + state.duplicates);
        if (graph && (state.preloads.length !== graph.length ||
          graph.some(path => !state.preloads.some(([href]) => href === origin + path)))) report('stale preload graph');
        for (const [href, mode] of state.preloads) {
          if (!href.startsWith(origin + '/chatpage/static/js/') || !['', 'anonymous'].includes(mode)) {
            report('unexpected preload URL or credentials');
            continue;
          }
          const { status } = await fetch(href, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(12000) });
          if (status !== 200) report('stale preload ' + status + ' ' + new URL(href).pathname);
        }
        console.log(engine, name, 'identity requests', identities, 'preloads', state.preloads.length, 'duplicate transfers', state.duplicates);
      } catch (error) {
        report(error.message.split('\n')[0]);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
if (problems.length) {
  console.error('Guest check found problems\n- ' + [...new Set(problems)].join('\n- '));
  process.exitCode = 1;
} else {
  console.log('Guest checks passed on desktop and phone.');
}
