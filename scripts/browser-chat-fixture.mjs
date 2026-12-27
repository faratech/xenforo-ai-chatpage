// A loopback-only production build with synthetic chat state. Serve real files
// over HTTP so Chromium's network throttling and warm cache both take effect.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, firefox, webkit } from 'playwright-core';
import { embeddedPreloads } from './embedded-preloads.mjs';

export const composer = 'textarea[aria-label="Type your message"]';
export const fixtureId = number => 'conv_fixture_' + String(number).padStart(2, '0');
export const launch = (name, extraArgs = []) => {
  if (name === 'firefox' || name === 'webkit') return ({ firefox, webkit })[name].launch();
  assert.equal(name, 'chromium');
  const executablePath = [process.env.WF_CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(candidate => candidate && existsSync(candidate));
  return chromium.launch({ executablePath, args: ['--disable-dev-shm-usage', '--disable-background-networking', ...extraArgs] });
};

export async function serve(dist, { compress = true, preload = false, workerTest } = {}) {
  const root = resolve(dist);
  const hints = (preload ? embeddedPreloads(root) : []).map(href => {
    // A cached forum document can still refer to an older application chunk.
    if (preload === 'stale') href = href.replace(/\/app-[\w-]+\.chunk\.js$/, '/app-stale123.chunk.js');
    return '<link rel="modulepreload" crossorigin href="' + href + '">';
  }).join('');
  const files = new Map();
  const mime = {
    '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html',
    '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png',
  };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (workerTest && path === '/forum-worker.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end('self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));');
      return;
    }
    const embedded = path === '/pages/ai/';
    const file = embedded ? 'index.html' : path.slice('/chatpage/'.length) || 'index.html';
    const target = resolve(root, file);
    const ext = extname(target);
    if (req.method !== 'GET' || (!embedded && !path.startsWith('/chatpage/'))
      || !target.startsWith(root + sep) || !mime[ext] || !existsSync(target)) {
      res.writeHead(404).end();
      return;
    }
    const encoded = compress && !['.webp', '.png'].includes(ext);
    // A local revision exercises a real waiting worker without changing the
    // release files or their URL. Only worker tests opt into the change.
    const key = workerTest?.updated && path.endsWith('service-worker.js') ? path + ':updated' : path;
    if (!files.has(key)) {
      let body = readFileSync(target);
      if (key !== path) body = Buffer.concat([body, Buffer.from('\n// local update\n')]);
      if (embedded) {
        // Mirror the forum's fixed root AND the flex chain below it. A
        // viewport-height app would put the composer below the screen.
        body = Buffer.from(body.toString().replace(/<link\s+rel="modulepreload"[^>]*>/g, '')
          .replace('</head>', hints + '<style>'
            + 'html,body{height:100%;margin:0;overflow:hidden}'
            + '#root,#react-chat-container,#react-chat-container .wf-app{display:flex;flex-direction:column;min-height:0;flex:1 1 auto}'
            + '#root{position:fixed;inset:var(--wf-shell-top,57px) 0 0;height:auto;min-height:0!important}'
            + '#react-chat-container .wf-app{height:auto}'
            // Forum-wide rules that reach into the app, restated by hand.
            + 'svg{fill:currentColor}button,input,select,textarea{font-family:serif}a{text-decoration:none}'
            + '#XF[data-wf-shell="4.1"] :is(a,button,input,select,textarea,summary,[tabindex]):focus-visible{outline:3px solid #9f1d35!important;outline-offset:3px}'
            + '@media print{div[class*="google-anno"]{display:none!important}}'
            + '</style></head>')
          .replace(/<html/, '<html id="XF" data-wf-shell="4.1"')
          .replace('<body>', '<body><header class="p-header" style="height:70px"></header>')
        );
      }
      files.set(key, encoded ? gzipSync(body, { level: 9 }) : body);
    }
    if (workerTest) {
      if (path.startsWith('/chatpage/static/js/')) workerTest.requests.push(path);
      if (path.endsWith('service-worker.js')) workerTest.workers.push(path);
      if (path.includes('/Message-')) {
        workerTest.started.resolve();
        await workerTest.release.promise;
      }
    }
    const body = files.get(key);
    const allowed = workerTest ? "'self'" : "'none'";
    res.writeHead(200, {
      'Content-Type': mime[ext] + (encoded || ext === '.html' ? '; charset=utf-8' : ''),
      'Content-Length': body.length,
      'Content-Security-Policy': `default-src 'self'; connect-src ${allowed}; img-src 'self' data:; media-src blob:; style-src 'self' 'unsafe-inline'; worker-src ${allowed}`,
      ...(workerTest && path === '/chatpage/service-worker.js' ? { 'Service-Worker-Allowed': '/pages/ai/' } : {}),
      'Cache-Control': file.endsWith('.chunk.js') ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(encoded ? { 'Content-Encoding': 'gzip' } : {}),
    });
    res.end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close() };
}

export function histories(messages, count = 1) {
  const now = Date.now() - 1_000_000;
  return Object.fromEntries(Array.from({ length: count }, (_, j) => {
    const id = fixtureId(j);
    const createdAt = now + 1_000 * j;
    const rows = Array.from({ length: j === 0 ? messages : 3 }, (_, i) => ({
      id: 'msg_' + j + '_' + i,
      role: i % 2 ? 'user' : 'ai',
      rawContent: i === 0 ? 'Hello in conversation ' + j
        : i % 2 ? 'How can I check Windows Update in step ' + i + '?'
          : '**Step ' + i + '** Find the update in Settings.\n\n1. Open **Settings**.\n2. Select Windows Update and view update history.\n\nSee [Microsoft help](https://support.microsoft.com/) for details. Check the version using winver.',
      timestamp: createdAt + i, status: 'complete',
    }));
    return [id, { id, title: 'Chat history ' + j, createdAt, updatedAt: createdAt + 200, messages: rows }];
  }));
}

export function savedHistories(conversations = histories(3, 9)) {
  return Object.values(conversations).map(row => ({
    id: row.id, title: row.title, mode: 'chat', messages: row.messages, revision: 2, metadata_revision: 1,
    updated_at: row.updatedAt, created_at: row.createdAt, pinned_at: null, archived_at: null,
  }));
}

export async function prepare(browser, {
  conversations, mobile = false, member = false, streaming = false, holdCapabilities = false, saved = [], modes = false,
  holdIdentity = false, detailDelays = {}, forumReplay = false, allowWorker = false, workspace = false,
  viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
} = {}) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: forumReplay || allowWorker ? 'allow' : 'block', ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const errors = [];
  context.on('page', page => page.on('pageerror', e => {
    // The browser's note that a resize is delivered one frame later.
    if (!e.message.startsWith('ResizeObserver loop')) errors.push(e.message);
  }));
  await context.addInitScript(({ conversations, member, streaming, holdCapabilities, saved, holdIdentity, detailDelays, forumReplay, modes, workspace }) => {
    if (globalThis.top !== globalThis || globalThis.location.hostname !== (forumReplay ? 'windowsforum.com' : '127.0.0.1')) return;
    const user = member ? '42' : 'guest_lab';
    const key = 'chat_store:v5:' + user;
    const storage = globalThis.localStorage;
    if (conversations && !storage.getItem(key)) {
      storage.setItem(key, JSON.stringify({
        version: 5, conversations, tombstones: {}, explicitDeletions: {}, pendingServerDeletions: {}, trimmed: {},
      }));
      storage.setItem('current_conversation_id:v5:' + user, Object.keys(conversations)[0]);
    }
    const lab = globalThis.chatLab = { key, requests: [], tokens: [], events: [], attempts: [], details: [], saved };
    const capabilities = {
      success: true, version: 1, modes: ['chat'],
      ...(workspace && member ? { workspace_generation: '0' } : {}),
      features: { branches: true, diagnostics: true, ...(modes ? { source_check: true, public_threads: true, temporary: true } : {}),
        ...(workspace ? { answer_editor: true, source_compare: true } : {}),
        ...(workspace && member ? { workspace: true, staged_files: true, pdf_review: true } : {}) },
      limits: { max_attachments: 4, max_image_bytes: 8388608, max_text_file_bytes: 1048576, max_total_text_bytes: 131072, max_total_image_bytes: 10485760 },
    };
    globalThis.turnstile = {
      render(_element, config) { lab.challenge = config; return 'local-widget'; },
      reset() {}, remove() {},
    };
    const browserFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (url, options) => {
      if (forumReplay && !String(url).endsWith('/chat.php')) return browserFetch(url, options);
      if (!String(url).endsWith('/chat.php')) throw new Error('Unexpected fixture request');
      if (workspace) {
        const data = options.body instanceof FormData ? Object.fromEntries(options.body) : JSON.parse(options.body);
        if (data.file) data.file = { name: data.file.name, text: await data.file.text(), size: data.file.size,
          ...(data.file.type === 'image/png' && data.file.size < 65536
            ? { pixels: Array.from(new Uint8Array(await data.file.arrayBuffer())) } : {}) };
        const result = await globalThis.workspaceFixture(data, options.headers?.['X-WF-Turn-Id']);
        if (result) return new Response(result.stream ?? JSON.stringify(result.data), {
          status: result.status ?? 200,
          headers: { 'content-type': result.stream ? 'text/event-stream' : 'application/json' },
        });
      }
      if (options.body instanceof FormData) {
        lab.requests.push('upload');
        throw new Error('No upload expected in this fixture');
      }
      const request = JSON.parse(options.body);
      const { action, message } = request;
      lab.requests.push(action === 'clientTelemetry' ? 'telemetry:' + request.event : action ?? 'send');
      const reply = (data, status = 200) => new Response(JSON.stringify(data), {
        status, headers: { 'content-type': 'application/json' },
      });
      if (action === 'getUserData' && forumReplay) await new Promise(resolve => setTimeout(resolve, 150));
      if (action === 'getUserData' && holdIdentity) {
        await new Promise(resolve => { lab.releaseIdentity = resolve; });
      }
      if (action === 'getUserData') return reply({
        user_id: user, identity_id: '1'.repeat(64), name: 'Fixture', avatar: '/chatpage/bot-avatar.webp', csrf_token: 'synthetic',
        ...(!holdCapabilities ? { capabilities } : {}),
      });
      if (action === 'getChatCapabilities' && holdCapabilities) {
        const fail = await new Promise(resolve => { lab.releaseCapabilities = resolve; });
        if (fail) return reply({ code: 'unavailable' }, 503);
      }
      if (action === 'getChatCapabilities') return reply(capabilities);
      if (action === 'getUsage') return lab.failUsage ? reply({ code: 'unavailable' }, 503)
        : reply({ logged_in: member, limit: 10, used: 0 });
      if (action === 'listSavedConversations' && modes && globalThis.fixtureSavedChats) {
        saved.splice(0, saved.length, ...await globalThis.fixtureSavedChats());
      }
      if (action === 'listSavedConversations') return reply({
        success: true, conversations: saved.map(({ messages, ...row }) => ({ ...row, message_count: messages.length })),
        next_cursor: null,
      });
      if (action === 'getSavedConversation') {
        const id = request.client_conversation_id;
        const detail = { id, start: performance.now() };
        lab.details.push(detail);
        const delay = detailDelays[id];
        if (delay === 'hold') await new Promise(resolve => { lab.releaseDetail = resolve; });
        else if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        detail.received = performance.now();
        const conversation = saved.find(row => row.id === id);
        return conversation ? reply({ success: true, conversation }) : reply({ code: 'not_found' }, 404);
      }
      if (action === 'clearSavedConversation' || action === 'upsertSavedConversation') {
        if (!member || request._xfToken !== 'synthetic' || request.expected_identity_id !== '1'.repeat(64)) {
          return reply({ code: 'identity_changed' }, 409);
        }
        const id = request.client_conversation_id ?? request.conversation.id;
        const existing = saved.find(r => r.id === id);
        if ((existing?.revision ?? 0) !== request.expected_revision) return reply({ code: 'revision_conflict' }, 409);
        const nextRevision = request.expected_revision + 1;
        const row = existing ?? { id, metadata_revision: 0, pinned_at: null, archived_at: null, created_at: Date.now() };
        if (action === 'clearSavedConversation') {
          if (!request.operation_id || request.clear_intent !== 'user_confirmed_v1') return reply({ code: 'invalid_request' }, 400);
          if (lab.holdClear) await new Promise(resolve => { lab.finishClear = resolve; });
          Object.assign(row, { title: request.title, messages: [], clear_revision: nextRevision, clear_pending: false });
        } else {
          if ((request.conversation.clear_revision ?? 0) !== (row.clear_revision ?? 0)) return reply({ code: 'conversation_cleared' }, 409);
          Object.assign(row, request.conversation);
        }
        Object.assign(row, { updated_at: Date.now(), revision: nextRevision, message_count: row.messages.length });
        if (!existing) saved.push(row);
        return reply({ success: true, conversation: row });
      }
      if (action === 'deleteConversation') {
        if (request.expected_identity_id !== '1'.repeat(64) || request.delete_intent !== 'user_confirmed_v1') {
          throw new Error('Missing confirmed deletion or identity');
        }
        (lab.deleted ??= []).push(request.client_conversation_id);
        return reply({ success: true });
      }
      if (action === 'submitChatFeedback') {
        if (request.expected_identity_id !== '1'.repeat(64) || request._xfToken !== 'synthetic'
          || !['up', 'down'].includes(request.rating) || !request.turn_id || !request.response_id || 'reason' in request)
          throw new Error('Unexpected feedback payload');
        (lab.ratings ??= []).push(request.rating);
        return reply({ success: true, feedback: { rating: request.rating } });
      }
      if (action === 'clientTelemetry') { lab.events.push(request); return reply({ success: true }); }
      if (modes && action === 'previewChatThread') {
        return reply({ success: true, thread: { id: request.thread_id, title: 'Windows Update stuck at 30% after restart',
          url: 'https://windowsforum.com/threads/151/', count: 3, revision: (lab.changed ? 'b' : 'a').repeat(64) } });
      }
      if (modes && (action === 'temporaryChat' || action === 'chatWithOptions')) {
        (lab.turns ??= []).push({ ...request, turn: options.headers['X-WF-Turn-Id'] });
        if (lab.reject && !request.captcha_token) return reply({ captcha_required: true }, 403);
        if (lab.changed && request.public_thread?.revision === 'a'.repeat(64)) {
          return reply({ error: 'The thread changed or is no longer public.', code: 'thread_changed' }, 409);
        }
        if (lab.tempDown) return reply({ code: 'feature_unavailable' }, 409);
        const url = 'https://learn.microsoft.com/windows/';
        const frames = action === 'temporaryChat' ? [{ type: 'response.output_text.delta', delta: 'Private reply 4279' }] : [
          { type: 'response.output_text.delta', delta: 'See [Windows documentation](' + url + ').' },
          { type: 'chat.evidence', evidence: request.source_scope === 'forum'
            ? [{ id: 'none', kind: 'forum', title: 'WindowsForum', status: 'unverified' }]
            : [{ id: 'found', kind: 'microsoft', title: 'Windows documentation', url, status: 'found' }] },
        ];
        if (!lab.cut) frames.push({ type: 'chat.stream.completed' });
        return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join(''),
          { headers: { 'content-type': 'text/event-stream' } });
      }
      if (!message) throw new Error('Unexpected chat action ' + action);
      if (lab.restoreProvider) {
        lab.attempts.push({ turn: options.headers['X-WF-Turn-Id'], history: request.history,
          local: request.has_local_history, reset: !!request.reset_conversation, id: request.client_conversation_id });
        if (!request.history) return reply({ code: 'history_required' }, 409);
      }
      lab.tokens.push({ message, token: request.captcha_token });
      if (lab.delayChallenge) {
        await new Promise(resolve => { lab.release = resolve; });
        lab.delayChallenge = false;
        return reply({ captcha_required: true }, 403);
      }
      const headers = { 'content-type': 'text/event-stream' };
      if (!streaming) {
        const frame = 'data: {"type":"response.output_text.delta",\r\ndata: "delta":"Success 🌍"}\r\n\r\ndata: {"type":"chat.stream.completed","response_id":"resp_synthetic"}\r\n\r\n';
        const bytes = new TextEncoder().encode(frame);
        return new Response(new ReadableStream({ start(controller) {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        } }), { headers });
      }
      lab.started = performance.now();
      const encoder = new TextEncoder();
      const chunks = Array.isArray(streaming) ? streaming : null;
      let cancelled = false;
      return new Response(new ReadableStream({
        cancel() {
          cancelled = true;
          lab.streamCancellations = (lab.streamCancellations ?? 0) + 1;
        },
        start(controller) {
          const emit = event => controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
          for (const event of lab.presentation ?? []) emit(event);
          let i = 0;
          const next = () => {
            if (cancelled || options.signal.aborted) return;
            if (lab.pauseBefore === i) {
              lab.resume = () => { delete lab.resume; next(); };
              return;
            }
            if (i === (chunks?.length ?? 32)) {
              emit({ type: 'chat.stream.completed', response_id: 'resp_synthetic' });
              controller.close();
              return;
            }
            const delta = chunks ? chunks[i] : i === 31 ? 'FINALTEST' : ' text answer ' + i;
            emit({ type: 'response.output_text.delta', delta });
            i++;
            setTimeout(next, 40);
          };
          setTimeout(next, 40);
        },
      }), { headers });
    };
  }, { conversations, member, streaming, holdCapabilities, saved, holdIdentity, detailDelays, forumReplay, modes, workspace });
  return { context, errors };
}
