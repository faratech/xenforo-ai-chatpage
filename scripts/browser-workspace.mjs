import assert from 'node:assert/strict';
import { composer, fixtureId, histories, prepare, savedHistories } from './browser-chat-fixture.mjs';

const original = 'First line\n\n```powershell\n  Get-Date\n```\n<script>unsafe()</script>\n';
const edit = '  Get-Date -Format yyyy\n\n';
const id = 'att_' + '2'.repeat(32);
const stream = (text, complete = true) => ({
  stream: 'data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: text }) + '\n\n'
    + (complete ? 'data: {"type":"chat.stream.completed"}\n\n' : ''),
});

/** Server state lives outside the page. Reloading and racing a second tab
 * exercise the same owner-scoped inventory, with no actual network access. */
async function workspace(browser, origin, open, mobile) {
  const chats = histories(3, 2);
  const current = fixtureId(0);
  chats[current].messages[2].rawContent = original;
  const saved = savedHistories(chats);
  const { context, errors } = await prepare(browser, {
    workspace: true, modes: true, member: true, conversations: chats, saved, mobile,
    viewport: mobile ? { width: 375, height: 750 } : undefined,
  });
  const items = [];
  const staged = new Map();
  const turns = [];
  const revisions = [];
  let requests = 0, uploads = 0, reads = 0, cut = true, stale = true;
  let failValidation = false;
  const respond = value => ({ data: { success: true, ...value } });
  const subject = origin + (mobile ? '/pages/ai/' : '/chatpage/') + '?conversation=' + current;
  try {
    await context.exposeFunction('workspaceFixture', (data, turn) => {
      const { action, client_conversation_id: chat } = data;
      if (!['listChatItems', 'saveChatItem', 'getChatItem', 'deleteChatItem', 'listProjectChats',
        'reviseChatCopy', 'chatWithOptions', 'extractChatPdf', 'stageChatAttachment', 'deleteChatAttachment',
        'validateChatStaging'].includes(action)) return;
      assert.equal(data.expected_identity_id, '1'.repeat(64));
      assert.equal(data._xfToken, 'synthetic');
      if (action === 'listChatItems') return respond({ items: items.map(({ id, title, kind, revision, updated_at, expires_at }) => ({ id, title, kind, revision, updated_at, expires_at })) });
      if (action === 'getChatItem') return respond({ item: items.find(row => row.id === data.id) });
      if (action === 'listProjectChats') {
        const group = items.find(item => item.id === data.project_id);
        return respond({ chats: saved.filter(row => (!group || group.chats.includes(row.id))
          && row.title.includes(data.query ?? '')).map(({ id, title }) => ({ id, title })) });
      }
      if (action === 'saveChatItem') {
        assert.equal(data.generation, '0');
        const old = items.find(item => item.id === data.id);
        assert.equal(old?.revision ?? 0, data.expected_revision);
        const item = { ...data, id: data.id ?? String(items.length + 1).padStart(32, '0'),
          revision: data.expected_revision + 1, updated_at: Date.now(), expires_at: Date.now() + 31_536_000_000 };
        if (old) items.splice(items.indexOf(old), 1, item);
        else items.push(item);
        return respond({ item });
      }
      if (action === 'deleteChatItem') {
        assert.equal(data.intent, 'delete_item_v1');
        items.splice(items.findIndex(item => item.id === data.id), 1);
        return respond({});
      }
      if (action === 'reviseChatCopy') {
        revisions.push({ ...data, turn });
        if (!data.captcha_token && revisions.length === 1) return { data: { captcha_required: true }, status: 403 };
        return stream(edit, !cut);
      }
      if (action === 'extractChatPdf') {
        requests++;
        assert.equal(data.file.name, 'report.pdf');
        return respond({ pages: ['Host name and password=canary', 'Windows 11'] });
      }
      if (action === 'stageChatAttachment') {
        assert.equal(data.file.name, 'report.pdf.reviewed.txt');
        assert(!data.file.text.includes('canary') && !data.file.text.includes('%PDF'));
        assert.match(data.file.text, /--- Page 2 ---\nWindows 11/);
        assert.equal(data.stage_version, '1');
        uploads++;
        const file = { id, name: data.file.name, mime: 'text/plain', size: data.file.size, expires_at: Date.now() + 86400000 };
        staged.set(chat, file);
        return respond({ attachment: file });
      }
      if (action === 'validateChatStaging') {
        reads++;
        if (failValidation) return { status: 503, data: { error: 'Storage unavailable' } };
        return respond({ attachments: staged.has(chat) ? [staged.get(chat)] : [],
          unavailable: !staged.has(chat) && data.attachment_ids.length ? 1 : 0 });
      }
      if (action === 'deleteChatAttachment') {
        assert.equal(data.attachment_id, id);
        staged.clear();
        return respond({});
      }
      assert.equal(data.options_version, 2);
      turns.push({ ...data, turn });
      if (stale) return { status: 409, data: { code: 'workspace_changed', error: 'Review the updated selection.' } };
      if (data.attachment_ids) staged.delete(chat);
      return stream('Workspace reply.');
    });
    const page = await open(context);
    await page.goto(subject);
    const button = name => page.getByRole('button', { name, exact: true });
    const field = name => page.getByRole('textbox', { name, exact: true });
    const input = page.locator(composer);
    const dialog = page.getByRole('dialog');
    const library = async () => {
      await button('Chat actions').click();
      await page.getByRole('menuitem', { name: 'My workspace' }).click();
      await button('New device').waitFor();
    };
    const fits = async () => {
      // Measure after the dialog's entrance transform. WebKit reports a
      // transient scrollbar while the content is scaled.
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))));
      const bounds = await dialog.evaluate(el => {
        const body = el.querySelector('.wf-dialog-content');
        return { width: el.getBoundingClientRect().width, overflow: body.scrollWidth - body.clientWidth };
      });
      assert(bounds.overflow < 3, 'Workspace must not scroll sideways');
      if (mobile) assert(bounds.width >= 373, 'Mobile editor must be full screen');
    };
    await input.waitFor();
    if (mobile) {
      await button('Attach screenshots or files').waitFor();
      await button('Send message').waitFor();
      const scope = page.getByRole('combobox', { name: 'Source for this question' });
      for (const width of [320, 360, 375]) {
        await page.setViewportSize({ width, height: 750 });
        for (const value of ['microsoft', 'forum', 'compare', '']) {
          await scope.selectOption(value);
          const top = await page.locator('.wf-composer-row').evaluate(row =>
            [...row.querySelectorAll('button, .wf-scope')].filter(control => control.offsetWidth)
              .map(control => control.getBoundingClientRect().top));
          assert(Math.max(...top) - Math.min(...top) < 6, `Composer wrapped at ${width}px (${value || 'automatic'})`);
        }
      }
    }
    await button('Edit a copy').first().click();
    await field('Your copy').waitFor();
    assert.equal(await field('Your copy').inputValue(), original);
    await fits();
    await button('Use code block').click();
    assert.equal(await field('Your copy').inputValue(), '  Get-Date\n');
    await button('Undo').click();
    assert.equal(await field('Your copy').inputValue(), original);
    await field('Copy name').fill('Lab copy');
    await field('Request an AI edit').fill('Just return the command');
    assert.equal(revisions.length, 0);
    await button('Propose edit').click();
    await page.waitForFunction(() => globalThis.chatLab.challenge);
    await page.evaluate(() => globalThis.chatLab.challenge.callback('approval'));
    await page.getByText(/edit could not be completed/).waitFor();
    assert.equal(await field('Your copy').inputValue(), original);
    assert.equal(await button('Apply edit').count(), 0);
    assert.deepEqual(revisions[1], { ...revisions[0], captcha_token: 'approval' });
    assert.equal(revisions[0].client_conversation_id, undefined);
    cut = false;
    await button('Propose edit').click();
    await button('Apply edit').waitFor();
    await page.getByRole('region', { name: 'Line changes' }).waitFor();
    await fits();
    assert.equal(await field('Your copy').inputValue(), original);
    await button('Apply edit').click();
    assert.equal(await field('Your copy').inputValue(), edit);
    await button('Save').click();
    await page.getByText('Saved to your workspace.').waitFor();
    assert.equal(items[0].body.original, original);
    assert.equal(items[0].body.text, edit);
    await button('Close workspace').click();
    await library();
    await button('Copies').click();
    await page.getByRole('button', { name: /Lab copy/ }).click();
    assert.equal(await field('Your copy').inputValue(), edit);
    await button('My workspace').click();
    await button('Projects').click();
    await button('New project').click();
    await field('Project name').fill('Testing project');
    await field('Project instructions').fill('Use built-in tools.');
    await button('Pin a note').click();
    await field('Pinned note 1').fill('private note marker');
    await page.getByRole('checkbox', { name: /Chat history 1/ }).check();
    await button('Save').click();
    await page.getByText('Saved to your workspace.').waitFor();
    await button('In project').click();
    await field('Search saved chats').fill('history 1');
    await page.getByRole('checkbox', { name: /Chat history 1/ }).waitFor();
    await fits();
    await button('Use for this question').click();
    await button('Remove project context').waitFor();
    await library();
    await button('New device').click();
    await field('Profile name').fill('Work PC');
    await page.getByLabel('Windows edition').selectOption('Windows 11 Pro');
    await field('OS build').fill('26100.226');
    await page.getByLabel('Answer style', { exact: true }).selectOption('Concise');
    await fits();
    await button('Save and use').click();
    await button('Remove device context').waitFor();
    await input.fill('Which Windows edition am I using?');
    await input.press('Enter');
    await page.getByText('Review the updated selection.').waitFor();
    assert.equal(await input.inputValue(), 'Which Windows edition am I using?');
    assert.deepEqual(Object.keys(turns[0].user_context).sort(), ['device', 'project']);
    assert.equal(turns[0].reset_conversation, true);
    assert(!/26100\.226|private note marker|Testing project|Work PC/.test(JSON.stringify(turns[0])));
    stale = false;
    await button('Remove device context').click();
    await input.press('Enter');
    await page.getByText('Workspace reply.').first().waitFor();
    assert.equal(turns[1].user_context.device, undefined);
    assert.equal(await button('Remove project context').count(), 0);

    const attach = async () => {
      const count = uploads;
      await page.locator('input[type=file]').setInputFiles({
        name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF server extraction only'),
      });
      await button('Extract text').waitFor();
      assert.equal(requests, count);
      assert(await button('Upload reviewed selection').isDisabled());
      await button('Extract text').click();
      const text = field('Reviewed text for report.pdf');
      const raw = await text.inputValue();
      assert(raw.includes('password=canary') && raw.includes('--- Page 2 ---'));
      await text.fill(raw.replace('Page 2', 'Page 5'));
      assert(await button('Upload reviewed selection').isDisabled());
      await text.fill(raw);
      await page.getByRole('button', { name: /Apply 1 suggested redaction/ }).click();
      assert.equal(uploads, count);
      await button('Upload reviewed selection').click();
      await button('Remove report.pdf.reviewed.txt').waitFor();
      assert.equal(uploads, count + 1);
      const stored = await page.evaluate(() => globalThis.localStorage.getItem('chat_pending_files:v1:42:conv_fixture_00'));
      assert.deepEqual(JSON.parse(stored), [id]);
    };
    await input.fill('Draft with file');
    await attach();
    await page.waitForFunction(() => globalThis.localStorage.getItem(globalThis.chatLab.key).includes('Draft with file'));
    const readBefore = reads;
    failValidation = true;
    await page.reload();
    await button('Retry file check').waitFor();
    assert(reads > readBefore);
    assert.equal(await input.inputValue(), 'Draft with file');
    await input.press('Enter');
    assert.equal(turns.length, 2);
    failValidation = false;
    await button('Retry file check').click();
    const remove = button('Remove report.pdf.reviewed.txt');
    await remove.waitFor();
    const second = await open(context);
    await second.goto(subject);
    const secondRemove = second.getByRole('button', { name: 'Remove report.pdf.reviewed.txt' });
    await secondRemove.waitFor();
    await secondRemove.click();
    await remove.waitFor({ state: 'hidden' });
    await button('Continue without missing files').click();
    await second.close();
    await attach();
    await page.getByText('Checking files…').waitFor({ state: 'hidden' });
    await input.press('Enter');
    await remove.waitFor({ state: 'hidden' });
    assert.deepEqual(turns.at(-1).attachment_ids, [id]);
    assert.equal(turns.at(-1).file_intent, 'staged');
    assert.equal(turns.at(-1).user_context, undefined);
    assert(!staged.size);
    await page.reload();
    await input.waitFor();
    await page.getByText('Checking files…').waitFor({ state: 'hidden' });
    assert.equal(await remove.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

export async function checkWorkspace(browser, origin, open) {
  await workspace(browser, origin, open, false);
  await workspace(browser, origin, open, true);
}
