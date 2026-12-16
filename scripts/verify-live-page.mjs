// Open the released chat the way a guest does. The other gates inspect files
// and a local fixture; only the real forum page has the forum's own CSS, its
// cached HTML and the edge in front of it. Sends no message.
//
// usage: verify-live-page.mjs [origin]
import { composer, launch } from './browser-chat-fixture.mjs';

const origin = process.argv[2] ?? 'https://windowsforum.com';
const problems = [];
const browser = await launch('chromium');
try {
  for (const [name, options] of [
    ['desktop', { viewport: { width: 1440, height: 900 } }],
    ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ]) {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    const page = await context.newPage();
    const report = text => problems.push(name + ': ' + text);
    page.on('pageerror', error => {
      // Ads and forum scripts fail on their own schedule; only ours count.
      if (String(error.stack).includes('/chatpage/static/js/')) report('page error ' + error.name);
    });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.pathname.startsWith('/chatpage/') && response.status() >= 400) {
        report(response.status() + ' ' + url.pathname);
      }
    });
    try {
      await page.goto(origin + '/pages/ai/', { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.locator(composer).waitFor({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Chat actions' }).waitFor({ timeout: 15_000 });
      const state = await page.evaluate(selector => {
        const box = globalThis.document.querySelector(selector).getBoundingClientRect();
        const icon = globalThis.document.querySelector('#react-chat-container .wf-icon-btn svg');
        return {
          inView: box.top >= 0 && box.bottom <= globalThis.innerHeight,
          overflow: globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
          iconFill: icon && globalThis.getComputedStyle(icon).fill,
          preloads: [...globalThis.document.querySelectorAll('link[rel=modulepreload]')].map(link => link.href),
        };
      }, composer);
      if (!state.inView) report('the message box is outside the window');
      if (state.overflow > 1) report('the page scrolls sideways by ' + state.overflow + 'px');
      if (state.iconFill !== 'none') report('outline icons are filled: ' + state.iconFill);
      for (const href of state.preloads.filter(href => href.includes('/chatpage/'))) {
        const { status } = await fetch(href, { method: 'HEAD' });
        if (status !== 200) report('stale preload ' + status + ' ' + new URL(href).pathname);
      }
    } catch (error) {
      report(error.message.split('\n')[0]);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
if (problems.length) {
  console.error('Live page check found problems:\n- ' + [...new Set(problems)].join('\n- '));
  process.exitCode = 1;
} else {
  console.log('Live page check passed on desktop and phone.');
}
