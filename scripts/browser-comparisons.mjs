import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { composer, fixtureId, histories, prepare } from './browser-chat-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const response = evidence => ({
  stream: [
    { type: 'chat.evidence', evidence },
    { type: 'response.output_text.delta', delta: 'Check [Windows settings](https://learn.microsoft.com/windows/).' },
    { type: 'chat.stream.completed', response_id: 'resp_comparison' },
  ].map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
});

async function compare(browser, origin, open) {
  const chats = histories(5, 2);
  const first = chats[fixtureId(0)], other = chats[fixtureId(1)];
  other.lineage = { parent_conversation_id: first.id, fork_message_id: first.messages[2].id, family_id: first.id };
  other.messages[2].rawContent = 'Alternate solution <script>untrusted()</script>';
  const { context, errors } = await prepare(browser, { workspace: true, modes: true, conversations: chats });
  const attempts = [];
  try {
    await context.exposeFunction('workspaceFixture', (data, id) => {
      if (data.action !== 'chatWithOptions') return;
      attempts.push({ ...data, id });
      if (attempts.length === 1) return { status: 403, data: { captcha_required: true } };
      return response([
        { kind: 'microsoft', title: 'Settings', url: 'https://learn.microsoft.com/windows/', id: 'ms', status: 'found' },
        { kind: 'forum', title: 'Older report', url: 'https://windowsforum.com/threads/1/', id: 'wf', status: 'found', published_at: '2025-04-01' },
        { kind: 'forum', title: 'WindowsForum', id: 'wf2', status: 'unavailable' },
      ]);
    });
    const page = await open(context);
    await page.goto(origin + '/pages/ai/?conversation=' + first.id);
    const input = page.locator(composer);
    await input.fill('A question draft');
    await button(page, 'Compare replies').click();
    const left = page.getByLabel('First reply text'), right = page.getByLabel('Second reply text');
    assert.match(await right.textContent(), /Alternate solution/);
    assert.equal(await right.locator('script').count(), 0);
    const a = await left.boundingBox(), b = await right.boundingBox();
    assert(b.x > a.x + a.width - 2);
    await page.setViewportSize({ width: 375, height: 810 });
    await page.locator('.wf-dialog-surface.is-fullscreen').waitFor();
    assert((await right.boundingBox()).y > (await left.boundingBox()).y);
    await button(page, 'Swap replies').click();
    assert.match(await left.textContent(), /Alternate solution/);
    await button(page, 'Done').click();
    assert.equal(await input.inputValue(), 'A question draft');
    assert.equal(attempts.length, 0);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens.length), 0);
    const scope = page.getByLabel('Source for this question');
    await scope.selectOption('compare');
    const search = page.getByLabel('Public search terms');
    await input.press('Enter');
    await page.getByText(/Review the search terms/).waitFor();
    assert.equal(attempts.length, 0);
    await search.fill('Windows Settings build 26100');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.challenge);
    await input.fill('Save this newer question');
    await page.evaluate(() => globalThis.chatLab.challenge.callback('approved'));
    await page.getByText('Microsoft · Found 1 result').click();
    await page.getByText('WindowsForum · Found 1 result · Partial search').click();
    await page.getByText(/Cited ·/).waitFor();
    await page.getByText(/2025-04-01/).waitFor();
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[1], { ...attempts[0], captcha_token: 'approved' });
    assert.equal(attempts[1].message, 'A question draft');
    assert.equal(attempts[1].source_scope, 'compare');
    assert.equal(attempts[1].search_terms, 'Windows Settings build 26100');
    assert.equal(await input.inputValue(), 'Save this newer question');
    assert.equal(await scope.inputValue(), '');
    assert.equal(await search.count(), 0);
    await page.waitForFunction(() => globalThis.chatLab.events.some(e => e.outcome === 'ms_found_forum_partial'));
    assert(!/26100|question draft|Older report/.test(JSON.stringify(await page.evaluate(() => globalThis.chatLab.events))));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

// Add valid private PNG text metadata to a synthetic red and blue screenshot.
async function sample(page) {
  const encoded = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160; c.height = 100;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0066cc'; ctx.fillRect(0, 0, 160, 100);
    ctx.fillStyle = '#ff0000'; ctx.fillRect(60, 38, 12, 12);
    return c.toDataURL().split(',')[1];
  });
  const png = Buffer.from(encoded, 'base64');
  const data = Buffer.from('tEXtDescription\0original-private-metadata');
  const length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length - 4);
  crc.writeUInt32BE(crc32(data));
  return Buffer.concat([png.subarray(0, -12), length, data, crc, png.subarray(-12)]);
}

async function screenshots(browser, origin, open) {
  const { context, errors } = await prepare(browser, { member: true, workspace: true, mobile: true });
  const uploads = [];
  let file;
  try {
    await context.exposeFunction('workspaceFixture', data => {
      if (data.action === 'stageChatAttachment') {
        uploads.push(data.file);
        file = { id: 'att_' + 'e'.repeat(32), mime: 'image/png', name: data.file.name, size: data.file.size,
          expires_at: Date.now() + 600000 };
        return { data: { success: true, attachment: file } };
      }
      if (data.action === 'validateChatStaging') return { data: { attachments: file ? [file] : [], unavailable: 0 } };
    });
    const page = await open(context);
    await page.goto(origin + '/chatpage/');
    const input = page.locator(composer);
    await input.fill('Keep this draft');
    const bytes = await sample(page);
    const screenshot = { name: 'private-screen.png', mimeType: 'image/png', buffer: bytes };
    const picker = page.locator('input[type="file"]');
    await button(page, 'Attach screenshots or files').waitFor();
    const canvas = page.getByRole('img', { name: 'Image preview' });
    await picker.setInputFiles([screenshot, screenshot]);
    await canvas.waitFor();
    await button(page, 'Next image').click();
    await button(page, 'Upload reviewed images').waitFor();
    await button(page, 'Cancel review').click();
    assert.equal(uploads.length, 0);
    for (const method of ['drop', 'paste']) {
      await input.evaluate((el, args) => {
        const item = new globalThis.File([new Uint8Array(args.bytes)], 'paste-private.png', { type: 'image/png' });
        const event = new Event(args.method, { bubbles: true, cancelable: true });
        Object.defineProperty(event, args.method === 'drop' ? 'dataTransfer' : 'clipboardData', {
          value: { types: ['Files'], files: [item], items: [{ kind: 'file', getAsFile: () => item }], getData: () => '' },
        });
        el.dispatchEvent(event);
      }, { method, bytes: Array.from(bytes) });
      await canvas.waitFor();
      if (method === 'drop') await button(page, 'Cancel review').click();
    }
    await canvas.evaluate(el => Promise.all(el.closest('[role=dialog]').getAnimations().map(a => a.finished.catch(() => {}))));
    const rect = await canvas.boundingBox();
    const point = (x,y) => page.mouse.move(rect.x + x/160 * rect.width, rect.y + y/100 * rect.height);
    await point(45,25); await page.mouse.down(); await point(85,60); await page.mouse.up();
    const approve = button(page, 'Upload reviewed image');
    assert(await approve.isDisabled());
    await button(page, 'Cover area').click();
    await button(page, 'Undo').click();
    const mark = async (values, action) => {
      for (const [i,name] of ['Left','Top','Width','Height'].entries()) {
        await page.getByRole('spinbutton', { name }).fill(String(values[i]));
      }
      assert(await approve.isDisabled());
      await button(page, action).click();
    };
    await mark([50,30,30,30], 'Cover area');
    await mark([10,10,120,70], 'Crop');
    assert.equal(uploads.length, 0);
    await approve.click();
    await button(page, 'Remove reviewed-image-1.png').waitFor();
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].name, 'reviewed-image-1.png');
    const out = Buffer.from(uploads[0].pixels);
    assert(!out.includes('original-private-metadata'));
    const samplePixels = await page.evaluate(async data => {
      const img = new globalThis.Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const c = globalThis.document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const pixel = (x,y) => Array.from(ctx.getImageData(x,y,1,1).data);
      return [img.width, img.height, pixel(55, 32), pixel(10, 10)];
    }, out.toString('base64'));
    assert.deepEqual(samplePixels, [120,70,[17,17,17,255],[0,102,204,255]]);
    assert.equal(await input.inputValue(), 'Keep this draft');
    assert(!/original-private-metadata|private-screen|paste-private/.test(JSON.stringify(
      await page.evaluate(() => [globalThis.localStorage,globalThis.sessionStorage,globalThis.chatLab.events]))));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

export async function checkComparisons(browser, origin, open) {
  await compare(browser, origin, open);
  await screenshots(browser, origin, open);
}
