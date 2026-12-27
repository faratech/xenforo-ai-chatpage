import assert from 'node:assert/strict';
import { composer, prepare } from './browser-chat-fixture.mjs';

async function modes(browser, origin, open, member) {
  const { context, errors } = await prepare(browser, { modes: true, member, mobile: !member });
  try {
    const page = await open(context);
    await page.goto(origin + (member ? '/chatpage/' : '/pages/ai/') + '#thread=151');
    const button = name => page.getByRole('button', { name, exact: true });
    const input = page.locator(composer);
    const scope = page.getByRole('combobox', { name: 'Source for this question' });
    const preview = page.getByRole('link', { name: /Windows Update stuck/ });
    await preview.waitFor();
    assert.equal(await page.evaluate(() => globalThis.chatLab.turns?.length ?? 0), 0);
    assert(!page.url().includes('thread='));
    assert.equal(await scope.inputValue(), '');
    await scope.selectOption('microsoft');
    await input.fill('Can you check the build number?');
    await page.evaluate(() => { globalThis.chatLab.changed = true; });
    await input.press('Enter');
    await button('Preview again').waitFor();
    assert.equal(await input.inputValue(), 'Can you check the build number?');
    assert.equal(await scope.inputValue(), 'microsoft');
    await button('Preview again').click();
    await preview.waitFor();
    await page.evaluate(() => { globalThis.chatLab.reject = true; });
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.challenge);
    await page.evaluate(() => globalThis.chatLab.challenge.callback('approval'));
    await page.locator('.wf-note summary').click();
    await page.getByText(/Cited ·/).waitFor();
    assert.equal(await scope.inputValue(), '');
    assert.equal(await button('Remove thread').count(), 0);
    const [stale, pending, sent] = await page.evaluate(() => globalThis.chatLab.turns);
    assert.equal(stale.public_thread.revision, 'a'.repeat(64));
    assert.deepEqual(sent.public_thread, { id: 151, revision: 'b'.repeat(64) });
    assert.equal(sent.source_scope, 'microsoft');
    assert.deepEqual(sent, { ...pending, captcha_token: 'approval' });
    await page.evaluate(() => { globalThis.chatLab.reject = false; });
    await scope.selectOption('forum');
    await input.fill('Similar discussions?');
    await input.press('Enter');
    await page.getByText('Could not verify with WindowsForum.').waitFor();
    // Entering temporary chat unmounts the ordinary composer. If its draft
    // cannot be saved, the UI must stay on the current chat.
    await page.evaluate(() => {
      const lab = globalThis.chatLab;
      lab.write = globalThis.Storage.prototype.setItem;
      globalThis.Storage.prototype.setItem = function(key, value) {
        if (key === lab.key) throw new Error('Storage unavailable');
        return lab.write.call(this, key, value);
      };
    });
    await input.fill('Unsaved draft');
    await button('Chat actions').click();
    await page.getByRole('menuitem', { name: 'Temporary chat' }).click();
    await page.getByText(/Browser storage is full/).waitFor();
    assert.equal(await page.getByText(/update reload/).count(), 0);
    assert.equal(await input.inputValue(), 'Unsaved draft');
    assert.equal(await button('End temporary chat').count(), 0);
    await page.evaluate(() => { globalThis.Storage.prototype.setItem = globalThis.chatLab.write; });
    await input.fill('Keep my normal draft');
    await page.waitForFunction(() => globalThis.localStorage.getItem(globalThis.chatLab.key)?.includes('Keep my normal draft'));
    if (member) await page.waitForFunction(() => globalThis.chatLab.saved.some(row =>
      row.messages.some(message => message.rawContent === 'Similar discussions?')));

    const temporary = async () => {
      await button('Chat actions').click();
      await page.getByRole('menuitem', { name: 'Temporary chat' }).click();
      await button('End temporary chat').waitFor();
      await page.getByText(/OpenAI may retain content/).waitFor();
      assert.equal(await input.inputValue(), '');
      assert.equal(await page.getByRole('combobox').count(), 0);
      assert.equal(await button('Chat actions').count(), 0);
      assert.equal(await page.locator('input[type=file]').count(), 0);
    };
    await temporary();
    const leak = () => page.evaluate(() => /secret-draft-4279|Private reply 4279/.test(
      JSON.stringify([globalThis.localStorage, globalThis.sessionStorage, globalThis.chatLab.events,
        globalThis.chatLab.saved, globalThis.chatLab.tokens, globalThis.history.state, globalThis.location.href])));
    await page.evaluate(() => { globalThis.chatLab.reject = true; globalThis.chatLab.challenge = null; });
    await input.fill('secret-draft-4279');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.challenge);
    await input.fill('A newer secret-draft-4279');
    await page.evaluate(() => {
      const lab = globalThis.chatLab;
      lab.challenge.callback('approval');
      lab.challenge.callback('stale');
      lab.reject = false;
    });
    await page.getByText('Private reply 4279').waitFor();
    assert.equal(await input.inputValue(), 'A newer secret-draft-4279');
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.turns.length === 7);
    const [first, retry, second] = await page.evaluate(() => globalThis.chatLab.turns.slice(-3));
    assert.deepEqual(retry, { ...first, captcha_token: 'approval' });
    assert.equal(first.action, 'temporaryChat');
    assert.equal(first.text, 'secret-draft-4279');
    assert.equal(first.client_conversation_id, undefined);
    assert.deepEqual(second.history, [{ role: 'user', content: first.text }, { role: 'assistant', content: 'Private reply 4279' }]);
    await page.evaluate(() => { globalThis.chatLab.tempDown = true; });
    await input.fill('secret-draft-4279 unavailable');
    await input.press('Enter');
    await page.waitForFunction(sel => globalThis.document.querySelector(sel).value === 'secret-draft-4279 unavailable'
      && globalThis.chatLab.turns.length === 8, composer);
    assert.equal(await leak(), false);
    await button('End temporary chat').click();
    await scope.waitFor();
    assert.equal(await input.inputValue(), 'Keep my normal draft');
    assert.equal(await page.getByText('Private reply 4279').count(), 0);
    assert.equal(await leak(), false);
    await temporary();
    await input.fill('secret-draft-4279 buffered');
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide', { persisted: true })));
    await scope.waitFor();
    assert.equal(await input.inputValue(), 'Keep my normal draft');
    assert.equal(await leak(), false);
    await temporary();
    await input.fill('secret-draft-4279 account change');
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('wf-chat-identity-changed')));
    await scope.waitFor();
    assert.equal(await page.getByText('Private reply 4279').count(), 0);
    assert.equal(await leak(), false);
    await temporary();
    await input.fill('secret-draft-4279 reload');
    // A fresh JS realm must see the same synthetic server inventory.
    // Otherwise the app correctly treats the saved chat as deleted elsewhere.
    const saved = await page.evaluate(() => globalThis.chatLab.saved);
    await page.exposeFunction('fixtureSavedChats', () => saved);
    await page.reload();
    await scope.waitFor();
    assert.equal(await input.inputValue(), 'Keep my normal draft');
    assert.equal(await leak(), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

export async function checkChatModes(browser, origin, open) {
  for (const member of [false, true]) await modes(browser, origin, open, member);
}
