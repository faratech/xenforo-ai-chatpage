// Explicit, anonymous first-party capture for measure-forum.mjs. The archive
// stays outside the checkout and contains no request bodies or cookies.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { resolve, sep } from 'node:path';
import { launch, composer } from './browser-chat-fixture.mjs';

const [destination, edge] = process.argv.slice(2);
assert(destination && isIPv4(edge), 'Usage: node scripts/capture-forum.mjs /private/path/fixture.json EDGE_IP');
assert(!resolve(destination).startsWith(process.cwd() + sep), 'Store the temporary capture outside the repo');
const origin = 'https://windowsforum.com';
const browser = await launch('chromium', [
  '--disable-quic', '--host-resolver-rules=MAP windowsforum.com ' + edge + ',MAP * ~NOTFOUND,EXCLUDE localhost',
]);
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  await context.addInitScript(() => {
    if (globalThis.location.hostname !== 'windowsforum.com') return;
    const send = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? input, globalThis.location.href);
      if (url.origin !== globalThis.location.origin) return Promise.reject(new TypeError('External request omitted'));
      if ((init.method ?? input.method ?? 'GET').toUpperCase() !== 'GET') {
        const bootstrap = url.pathname === '/chat.php' && typeof init.body === 'string'
          && init.body === JSON.stringify({ action: 'getUserData' });
        if (!bootstrap) return Promise.reject(new TypeError('Only guest bootstrap is permitted'));
      }
      return send(input, init);
    };
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  let hints = '';
  const files = new Map();
  const reads = [];
  cdp.on('Network.responseReceivedEarlyHints', ({ headers }) => { hints = headers.link ?? headers.Link ?? ''; });
  context.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== origin || response.request().method() !== 'GET' || !response.ok()) return;
    if (!/^\/(pages\/ai\/$|styles\/|js\/|data\/(?:local\/icons|styles)\/|css\.php$|favicon|service_worker\.js$|manifest|images\/)/.test(url.pathname)) return;
    const headers = response.headers();
    const type = headers['content-type'] ?? '';
    if (!type || (type.includes('html') && url.pathname !== '/pages/ai/')) return;
    reads.push((async () => {
      let body;
      try { body = await response.body(); } catch { return; }
      if (!body.length) return;
      const key = url.pathname + url.search;
      files.set(key, { url: key, type, body: body.toString('base64'), link: headers.link,
        cache: headers['cache-control'], scope: headers['service-worker-allowed'] });
    })());
  });
  const doc = await page.goto(origin + '/pages/ai/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  assert(doc.ok() && doc.headers()['cf-ray']);
  await page.locator(composer).waitFor();
  await page.waitForTimeout(2500);
  await Promise.all(reads);
  assert(files.has('/pages/ai/') && files.size > 10, 'Incomplete public forum capture');
  await writeFile(destination, JSON.stringify({ version: 1, hints, files: [...files.values()] }), { mode: 0o600, flag: 'wx' });
  console.log('Captured', files.size, 'public resources and', hints.length, 'bytes of Early Hints');
} finally {
  await browser.close();
}
