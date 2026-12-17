// HTTP/2 replay of an anonymous forum capture. The page module's execution
// mode, chat distribution and optional header treatment vary. All pages
// run in new contexts with an isolated local origin and synthetic chat API.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';
import { launch, prepare } from './browser-chat-fixture.mjs';
import { firstAction, installProbe, startup } from './browser-chat-metrics.mjs';
import { chatModuleEntry, embeddedPreloads } from './embedded-preloads.mjs';

const { values } = parseArgs({ options: {
  capture: { type: 'string' }, baseline: { type: 'string' }, dist: { type: 'string', default: 'dist' },
  runs: { type: 'string', default: '1' }, profile: { type: 'string', default: 'startup' },
  'test-headers': { type: 'boolean' }, 'same-build': { type: 'boolean' },
  'candidate-hints': { type: 'string' }, guest: { type: 'boolean' },
  'settle-ms': { type: 'string' },
} });
const runs = Number(values.runs);
const settleMs = Number(values['settle-ms'] ?? (values.profile === 'startup' ? 600 : 0));
assert(Number.isSafeInteger(settleMs) && settleMs >= 0 && settleMs <= 60000);
assert(values.capture && values.baseline && Number.isSafeInteger(runs) && runs > 0);
assert(['startup', 'actions', 'send'].includes(values.profile));
assert(!values.guest || values.profile === 'startup', 'Guest startup has no account-only controls');
const capture = JSON.parse(readFileSync(values.capture, 'utf8'));
const filtered = values['candidate-hints'] ? JSON.parse(readFileSync(values['candidate-hints'], 'utf8')) : null;
assert.equal(capture.version, 1);
const origin = 'https://windowsforum.com';
const route = '/pages/ai/';
const pageData = capture.files.find(f => f.url === route);
const html = Buffer.from(pageData.body, 'base64').toString();
const entry = chatModuleEntry(html);
assert(html.indexOf('id="root"') >= 0 && html.indexOf('id="root"') < html.indexOf(entry.tag));
const certificates = mkdtempSync(join(tmpdir(), 'wf-forum-replay-'));
function localCertificate() {
  try {
    const key = join(certificates, 'key');
    const cert = join(certificates, 'cert');
    execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-x509', '-days', '1',
      '-subj', '/CN=windowsforum.com', '-addext', 'subjectAltName=DNS:windowsforum.com',
      '-keyout', key, '-out', cert], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(certificates, { recursive: true, force: true });
  }
}
const tls = localCertificate();
const pin = createHash('sha256').update(new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const resource = (bytes, type, meta = {}) => {
  const compress = /javascript|text|json|svg/.test(type);
  const body = compress ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : bytes;
  const headers = {
    ':status': 200, 'content-type': type, 'content-length': body.length,
    'cache-control': meta.cache || 'private, max-age=300',
    ...(compress ? { 'content-encoding': 'br' } : {}),
    ...(meta.scope ? { 'service-worker-allowed': meta.scope } : {}),
  };
  return { body, headers };
};
const shared = new Map(capture.files.filter(f => f.url !== route && !f.url.startsWith('/chatpage/'))
  .map(f => [f.url, resource(Buffer.from(f.body, 'base64'), f.type, f)]));
const types = { '.js': 'application/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.json': 'application/json', '.html': 'text/html' };
const script = '/chatpage/static/js/main.js?v=2';
const css = '/chatpage/static/css/main.css?v=2';
function build(name, root, asyncEntry, headers) {
  const graph = embeddedPreloads(root);
  assert(graph.length);
  const files = new Map(shared);
  const newHints = graph.map(src => '<link rel="modulepreload" crossorigin href="' + origin + src + '" />').join('\n');
  const preloads = /<link\b[^>]*rel="modulepreload"[^>]*href="https:\/\/windowsforum\.com\/chatpage\/[^"]+"[^>]*>/gi;
  let count = 0;
  const source = html.replace(preloads, () => count++ ? '' : newHints)
    .replace(entry.tag, '<script type="module" src="' + origin + script + '"' + (asyncEntry ? ' async' : '') + '>');
  assert(count > 0 && chatModuleEntry(source).async === asyncEntry);
  const doc = resource(Buffer.from(source), pageData.type, pageData);
  const hintSource = asyncEntry && filtered ? filtered : { link: pageData.link, hints: capture.hints };
  const links = (hintSource.link ?? '').replace(/\n/g, ', ');
  const extra = [script, ...graph].map(url => '<' + url + '>; rel=preload; as=script; crossorigin; fetchpriority=high');
  extra.push('<' + css + '>; rel=preload; as=style');
  doc.headers.link = headers ? [...extra, links].join(', ') : links;
  files.set(route, doc);
  for (const f of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const type = types[extname(f.name)];
    if (!f.isFile() || !type) continue;
    const file = join(f.parentPath, f.name);
    const url = '/chatpage/' + relative(root, file);
    files.set(url, resource(readFileSync(file), type, {
      cache: url.endsWith('.chunk.js') ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate',
      scope: url.endsWith('/service-worker.js') ? route : undefined,
    }));
  }
  return { name, files, hints: hintSource.hints, entries: [script, css, ...graph].map(u => u.split('?')[0]) };
}
const variants = [
  build('baseline', values.baseline, false, false),
  build('candidate', values.dist, !values['same-build'], false),
];
if (values['test-headers']) variants.push(build('async-headers', values.dist, true, true));
const server = createSecureServer(tls);
let variant;
let counts;
server.on('stream', (stream, headers) => {
  stream.on('error', () => {});
  const url = headers[':path'];
  const pathname = new URL(url, origin).pathname;
  const file = variant.files.get(url) ?? variant.files.get(pathname);
  if (headers[':method'] !== 'GET' || !file) {
    stream.respond({ ':status': 404 });
    stream.end();
    return;
  }
  if (variant.entries.includes(pathname)) counts.set(pathname, 1 + (counts.get(pathname) ?? 0));
  if (pathname === route && variant.hints) {
    stream.additionalHeaders({ ':status': 103, link: variant.hints.replace(/\n/g, ', ') });
  }
  stream.respond(file.headers);
  stream.end(file.body);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await launch('chromium', ['--disable-quic', '--ignore-certificate-errors-spki-list=' + pin,
    '--host-resolver-rules=MAP windowsforum.com 127.0.0.1:' + server.address().port + ',MAP * ~NOTFOUND,EXCLUDE localhost']);
  for (let run = 1; run <= runs; run++) {
    const offset = variants.length === 2 ? 0 : Math.floor((run - 1) / 2) % variants.length;
    const order = variants.slice(offset).concat(variants.slice(0, offset));
    const actions = values.profile === 'actions' ? ['send', 'drawer', 'attach', 'menu']
      : [values.profile === 'send' ? 'send' : null];
    for (const action of actions) {
      for (variant of run % 2 ? order : order.slice().reverse()) {
        counts = new Map();
        const { context, errors } = await prepare(browser, { mobile: true, member: !values.guest, streaming: action === 'send', forumReplay: true });
        try {
          await context.addInitScript(installProbe, false);
          const page = await context.newPage();
          page.setDefaultTimeout(27000);
          const cdp = await context.newCDPSession(page);
          const report = result => {
            if (result.cache !== 'warm') {
              for (const url of variant.entries) assert.equal(counts.get(url), 1, 'startup transfer count for ' + url);
            }
            console.log(JSON.stringify({ run, build: variant.name, scenario: route, guest: !!values.guest, settleMs, ...result }));
          };
          if (action) await firstAction(page, cdp, origin + route, report, action, settleMs);
          else await startup(page, cdp, origin + route, report, settleMs);
          assert.equal(await page.evaluate(() => globalThis.chatLab.requests.filter(a => a === 'getUserData').length), 1);
          assert.deepEqual(errors, []);
        } finally { await context.close(); }
      }
    }
  }
} finally {
  await browser?.close();
  server.close();
}
