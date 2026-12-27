import assert from 'node:assert/strict';
import { composer, prepare } from './browser-chat-fixture.mjs';

/** Real selection, form focus and scroll geometry on top of local synthetic replies. */
export async function followUps(browser, origin, openPage, member) {
  const { context, errors } = await prepare(browser, {
    member, mobile: !member,
    streaming: ['Check **Windows Update**.', '\n\nSee [example.com](https://example.com/update).'],
  });
  try {
    const page = await openPage(context);
    await page.goto(origin + (member ? '/chatpage/' : '/pages/ai/'));
    const input = page.locator(composer);
    await input.waitFor();
    if (member) {
      await page.evaluate(() => {
        const id = 'att_' + '2'.repeat(32);
        globalThis.chatLab.presentation = [
          { type: 'chat.context', context: {
            mode: 'chat', included_attachment_ids: [id], history_items: 20, history_limit: 20,
            history_item_bytes: 4000, recovery_used: true, history_truncated: true,
          } },
          { type: 'chat.evidence', evidence: [{
            id: 'diagnostic_' + id, kind: 'diagnostic', title: 'setup.log.reviewed.txt',
            attachment_id: id, line_start: 1, line_end: 247,
          }] },
        ];
      });
    }
    await input.fill('Check my build');
    await input.press('Enter');
    const answer = page.locator('[role=log] article').last();
    await answer.getByRole('button', { name: 'Helpful', exact: true }).waitFor();
    assert.equal(await page.getByText(/Solved my problem|Still unresolved|Tell us what happened|Try another approach/).count(), 0);
    if (member) {
      await answer.getByText(/Only part/).waitFor();
      await answer.getByRole('button', { name: /1 source.*1 file supplied/ }).click();
      const panel = page.locator('.wf-source-panel');
      await panel.getByText('Cited links', { exact: true }).waitFor();
      await panel.getByText('Files supplied', { exact: true }).waitFor();
      await panel.getByText('setup.log.reviewed.txt · lines 1–247', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('link').count(), 1);
      assert(!/att_2222/.test(await panel.innerText()));
      await panel.getByRole('button', { name: 'Close sources' }).click();
      await page.waitForFunction(() => globalThis.document.activeElement?.classList.contains('wf-sources-trigger'));
    }
    const draft = 'Where is this setting?';
    await input.fill(draft);
    assert.equal(await input.inputValue(), draft);
    // Wait for the browser to report the selection before switching to the
    // answer. The DOM offsets change synchronously, before the event fires.
    await input.evaluate(field => {
      field.addEventListener('selectionchange', () => {
        globalThis.chatLab.draftSelection = [field.selectionStart, field.selectionEnd];
      }, { once: true });
      field.setSelectionRange(2, 6);
    });
    await page.waitForFunction(() => globalThis.chatLab.draftSelection);
    assert.deepEqual(await page.evaluate(() => globalThis.chatLab.draftSelection), [2, 6]);
    await answer.locator('strong').first().evaluate(node => {
      const range = globalThis.document.createRange();
      range.selectNodeContents(node);
      const selection = globalThis.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.getByRole('button', { name: 'Ask about selection' }).click();
    const preview = page.getByLabel('Quoted answer');
    await preview.waitFor();
    assert.equal(await preview.innerText(), 'Windows Update');
    assert.equal(await input.inputValue(), draft);
    assert.deepEqual(await input.evaluate(field => [field.selectionStart, field.selectionEnd]), [2, 6]);
    await page.getByLabel('Remove quote').click();
    assert.equal(await preview.count(), 0);
    // Exercise the same flow without selecting rendered text.
    await answer.getByLabel('Message actions').click();
    await answer.getByRole('menuitem', { name: 'Ask about selection' }).click();
    const field = answer.getByLabel('Select text from the answer');
    await field.waitFor();
    assert(await field.evaluate(el => el.readOnly && globalThis.document.activeElement === el));
    await field.evaluate(el => {
      const start = el.value.indexOf('Windows Update');
      el.setSelectionRange(start, start + 'Windows Update'.length);
    });
    await field.press('Control+Enter');
    await preview.waitFor();
    assert.equal(await input.inputValue(), draft);
    const before = await page.evaluate(() => ({
      votes: globalThis.chatLab.events.filter(e => e.event === 'message_feedback').map(e => e.outcome),
      events: JSON.stringify(globalThis.chatLab.events), sends: globalThis.chatLab.tokens.length,
      stored: globalThis.localStorage.getItem(globalThis.chatLab.key),
    }));
    assert.equal(before.sends, 1);
    assert.deepEqual(before.votes, []);
    assert(!/Where is this|Windows Update|reviewed.txt|att_22/.test(before.events));
    assert(!/history_truncated|recovery_used|Only part of|included_attachment_ids|> Windows Update/.test(before.stored));
    await input.press('Enter');
    await page.waitForFunction(() => globalThis.chatLab.tokens.length === 2);
    assert.equal(await page.evaluate(() => globalThis.chatLab.tokens[1].message), '> Windows Update\n\n' + draft);
    assert.equal(await preview.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
