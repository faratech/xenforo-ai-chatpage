import assert from 'node:assert/strict';
import { composer, fixtureId, prepare } from './browser-chat-fixture.mjs';

// Answers of very different heights. Rows that have not been near the viewport
// only have an estimated height, which is what used to move the reader.
const answer = (row, paragraphs) => Array.from({ length: paragraphs }, (_, i) =>
  'Paragraph ' + i + ' of answer ' + row + '. Open **Settings**, choose Windows Update and read the history entry. '
  + 'The servicing stack has to finish before the next cumulative update can install.').join('\n\n');
const chat = (number, paragraphs) => {
  const createdAt = Date.now() - 1_000_000;
  return {
    id: fixtureId(number), title: 'Reading ' + number, createdAt, updatedAt: createdAt + 100 - number,
    messages: paragraphs.map((count, i) => ({
      id: 'msg_' + number + '_' + i, role: i % 2 ? 'ai' : 'user', status: 'complete', timestamp: createdAt + i,
      rawContent: i % 2 ? answer(i, count) : 'Question ' + i,
    })),
  };
};

const place = pane => pane.evaluate(element => {
  const edge = element.getBoundingClientRect().top;
  const row = [...element.querySelectorAll('article')].find(a => a.getBoundingClientRect().bottom > edge + 1);
  return {
    row: row?.id, offset: Math.round(row.getBoundingClientRect().top - edge),
    fromEnd: Math.round(element.scrollHeight - element.scrollTop - element.clientHeight),
  };
});
const settled = async (page, pane) => {
  // Playwright's WebKit calls a new page offline for its first two seconds, and Enter does nothing then.
  await page.waitForFunction(() => globalThis.navigator.onLine);
  let last = '';
  for (let same = 0; same < 4;) {
    await page.waitForTimeout(80);
    const next = JSON.stringify(await place(pane));
    same = next === last ? same + 1 : 0;
    last = next;
  }
  return JSON.parse(last);
};

/** A chat opens at its latest message, and returns to where it was being read. */
export async function readingPlace(browser, origin, openPage) {
  for (const width of [1440, 390]) for (const paragraphs of [[1, 6, 1, 25], Array.from({ length: 40 }, (_, i) => 3 + (i * 7) % 11)]) {
    const label = paragraphs.length + ' messages at ' + width + 'px';
    const { context, errors } = await prepare(browser, {
      conversations: { [fixtureId(0)]: chat(0, paragraphs), [fixtureId(1)]: chat(1, [1, 2]) },
      viewport: { width, height: 844 },
    });
    try {
      const page = await openPage(context);
      const pane = page.locator('.chat-messages-container');
      const select = async number => {
        if (width < 900) await page.getByRole('button', { name: 'Open chat history' }).click();
        await page.getByRole('button', { name: new RegExp('^Reading ' + number) }).last().click();
        await page.locator('#wf-message-msg_' + number + '_1 p').first().waitFor({ state: 'attached' });
      };
      await page.goto(origin + '/chatpage/');
      await pane.locator('article p').first().waitFor({ state: 'attached' });
      assert((await settled(page, pane)).fromEnd <= 1, label + ' must open at the latest message');

      await pane.hover();
      // Up to the first message, so every row has been measured, then back down.
      for (let i = 0; i < 200 && await pane.evaluate(e => e.scrollTop) > 0; i += 1) {
        await page.mouse.wheel(0, -1500);
        await page.waitForTimeout(16);
      }
      for (let i = 0; i < 3; i += 1) { await page.mouse.wheel(0, 500); await page.waitForTimeout(60); }
      const { row, offset } = await settled(page, pane);
      await page.waitForTimeout(350);
      const same = async how => {
        const now = await settled(page, pane);
        assert.equal(now.row, row, label + ' lost the reader ' + how);
        assert(Math.abs(now.offset - offset) <= 2, label + ' moved ' + (now.offset - offset) + 'px ' + how);
      };
      await page.reload();
      await pane.locator('article p').first().waitFor({ state: 'attached' });
      await same('on reload');
      await select(1);
      await settled(page, pane);
      await select(0);
      await same('after opening another chat');

      await page.getByRole('button', { name: 'Jump to latest' }).click();
      await page.waitForTimeout(900);
      assert((await settled(page, pane)).fromEnd <= 1, label + ' must reach the latest message');
      await page.waitForTimeout(350);
      await page.reload();
      await pane.locator('article p').first().waitFor({ state: 'attached' });
      assert((await settled(page, pane)).fromEnd <= 1, label + ' must reopen at the end it was left at');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}

/** Going back to a chat while another one is still being answered must open it where it was left. */
export async function placeKeptWhileAnswering(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, {
    conversations: { [fixtureId(0)]: chat(0, [1, 2]), [fixtureId(1)]: chat(1, Array(12).fill(4)) },
    viewport: { width: 1280, height: 720 },
    streaming: Array.from({ length: 80 }, (_, i) => 'Sentence ' + i + ' of the new answer. '),
  });
  try {
    const page = await openPage(context);
    const pane = page.locator('.chat-messages-container');
    const select = async number => {
      await page.getByRole('button', { name: new RegExp('^Reading ' + number) }).last().click();
      await page.locator('#wf-message-msg_' + number + '_1 p').first().waitFor({ state: 'attached' });
    };
    await page.goto(origin + '/chatpage/');
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    await select(1);
    await settled(page, pane);
    await pane.hover();
    for (let i = 0; i < 3; i += 1) { await page.mouse.wheel(0, -350); await page.waitForTimeout(60); }
    const left = await settled(page, pane);
    await page.waitForTimeout(350);
    await select(0);
    await page.locator(composer).fill('A question in the other chat');
    await page.locator(composer).press('Enter');
    await page.getByText('Sentence 1 of the new answer.').first().waitFor();
    await select(1);
    const now = await settled(page, pane);
    assert.equal(now.row, left.row, 'the reading place was lost while another chat was answered');
    assert(Math.abs(now.offset - left.offset) <= 2, 'the reading place moved ' + (now.offset - left.offset) + 'px');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** Edit and Regenerate open a branch. Its question must stay at the top while the answer is written, like any other. */
export async function branchQuestionStaysPut(browser, origin, openPage) {
  for (const how of ['Edit', 'Regenerate']) {
    const { context, errors } = await prepare(browser, {
      conversations: { [fixtureId(0)]: chat(0, Array(8).fill(4)) },
      viewport: { width: 1280, height: 720 },
      streaming: Array.from({ length: 90 }, (_, i) => 'Sentence ' + i + ' of the new answer, long enough to fill the screen in the end. '
        + (i % 4 === 3 ? '\n\n' : '')),
    });
    try {
      const page = await openPage(context);
      const pane = page.locator('.chat-messages-container');
      await page.goto(origin + '/chatpage/');
      await pane.locator('article p').first().waitFor({ state: 'attached' });
      await settled(page, pane);
      const row = page.locator('#wf-message-msg_0_' + (how === 'Edit' ? 6 : 7));
      await row.scrollIntoViewIfNeeded();
      await row.hover();
      if (how === 'Edit') {
        await row.getByRole('button', { name: 'Message actions' }).click();
        await page.getByRole('menuitem', { name: 'Edit message' }).click();
        await row.locator('textarea').fill('The new question');
        await row.getByRole('button', { name: 'Save' }).click();
      } else await row.getByRole('button', { name: 'Regenerate response' }).click();
      const question = pane.locator('article', { hasText: how === 'Edit' ? 'The new question' : 'Question 6' }).last();
      await page.getByText('Sentence 1 of the new answer').first().waitFor();
      const seen = [];
      for (let i = 0; i < 4; i += 1) {
        await page.waitForTimeout(500);
        seen.push(await question.evaluate(element => Math.round(element.getBoundingClientRect().top
          - element.closest('.chat-messages-container').getBoundingClientRect().top)));
      }
      assert(seen.every(top => Math.abs(top) <= 2), how + ' let its question scroll away: ' + seen);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}

/** Opening a long chat mounts the rows on screen first, wherever it opens. */
export async function longChatOpensAtOnce(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, {
    conversations: {
      [fixtureId(0)]: chat(0, [1, 2]),
      [fixtureId(1)]: chat(1, Array.from({ length: 90 }, (_, i) => 1 + (i * 7) % 5)),
    },
    viewport: { width: 1440, height: 844 },
  });
  try {
    await context.addInitScript(() => {
      globalThis.rowCounts = [];
      new globalThis.MutationObserver(() => {
        const { length } = globalThis.document.querySelectorAll('[role=log] article');
        if (globalThis.rowCounts.at(-1) !== length) globalThis.rowCounts.push(length);
      }).observe(globalThis.document, { childList: true, subtree: true });
    });
    const page = await openPage(context);
    const pane = page.locator('.chat-messages-container');
    const select = async (number, rows) => {
      await page.evaluate(() => { globalThis.rowCounts = []; });
      await page.getByRole('button', { name: new RegExp('^Reading ' + number) }).last().click();
      await page.waitForFunction(count => globalThis.rowCounts.at(-1) === count, rows);
      return page.evaluate(() => globalThis.rowCounts);
    };
    const rowNumber = ({ row }) => Number(row.split('_').at(-1));
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(1));
    await page.locator('#wf-message-msg_1_0').waitFor({ state: 'attached' });
    await settled(page, pane);
    await pane.hover();
    for (let i = 0; i < 12; i += 1) { await page.mouse.wheel(0, -700); await page.waitForTimeout(30); }
    const left = await settled(page, pane);
    assert(rowNumber(left) > 12 && rowNumber(left) < 78, 'the reader must be in the middle, not at ' + left.row);
    await page.waitForTimeout(350);

    await select(0, 2);
    assert.deepEqual(await select(1, 90), [12, 90], 'a chat left in its middle must open with the rows around it');
    assert.equal((await settled(page, pane)).row, left.row, 'the chat must open where it was left');

    // Scrolling before the other rows are there is not reaching the end.
    await select(0, 2);
    await page.evaluate(() => { globalThis.rowCounts = []; });
    await page.getByRole('button', { name: /^Reading 1/ }).last().focus();
    await pane.hover();
    await page.keyboard.press('Enter');
    for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => globalThis.rowCounts.at(-1) === 90);
    const moved = rowNumber(await settled(page, pane)) - rowNumber(left);
    assert(moved >= 0 && moved < 12, 'an early scroll moved the reader by ' + moved + ' messages');

    // A link to one message.
    await page.goto(origin + '/chatpage/?conversation=' + fixtureId(1) + '&message=msg_1_40');
    await page.locator('#wf-message-msg_1_89').waitFor({ state: 'attached' });
    const counts = (await page.evaluate(() => globalThis.rowCounts)).filter(count => count > 0);
    assert(counts[0] <= 12, 'a message link must not mount all ' + counts[0] + ' rows at once');
    const target = await settled(page, pane);
    assert.equal(await page.evaluate(() => globalThis.document.activeElement.id), 'wf-message-msg_1_40');
    assert(Math.abs(rowNumber(target) - 40) <= 1, 'a message link must show its message, not ' + target.row);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** A chat opens in parts when it has more than 12 messages. A question that takes it past 12 must not start that. */
export async function askPastTwelve(browser, origin, openPage) {
  const streaming = Array.from({ length: 70 }, (_, i) =>
    'Sentence ' + i + ' of the new answer, long enough to fill several lines on the screen in the end. ' + (i % 4 === 3 ? '\n\n' : ''));
  const { context, errors } = await prepare(browser, {
    conversations: { [fixtureId(0)]: chat(0, Array.from({ length: 12 }, (_, i) => 3 + i % 4)) },
    streaming, viewport: { width: 1280, height: 720 },
  });
  try {
    const page = await openPage(context);
    const pane = page.locator('.chat-messages-container');
    await page.goto(origin + '/chatpage/');
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    await settled(page, pane);
    await page.locator(composer).fill('The new question');
    await page.keyboard.press('Enter');
    const question = page.getByRole('article').filter({ hasText: 'The new question' });
    await question.waitFor();
    await page.waitForTimeout(1_200);
    const top = await question.evaluate(element =>
      element.getBoundingClientRect().top - element.closest('.chat-messages-container').getBoundingClientRect().top);
    assert(top >= -2 && top < 80, 'the new question must be at the top, not at ' + top);

    // Read on, and stop there. The answer ends, and the page is left and opened again.
    await pane.hover();
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => globalThis.chatLab.events.some(event => event.event === 'chat_completed'), null, { timeout: 15_000 });
    const { row, offset } = await settled(page, pane);
    await page.waitForTimeout(400);
    await page.reload();
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    const now = await settled(page, pane);
    assert.equal(now.row, row, 'the reader must return to the answer');
    assert(Math.abs(now.offset - offset) <= 2, 'the reader moved ' + (now.offset - offset) + 'px');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/**
 * Without animations the jump to a new question is a plain scroll, which once
 * counted as the reader heading for the end. PageUp must win against following.
 */
export async function reducedMotionQuestion(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, {
    conversations: { [fixtureId(0)]: chat(0, Array(8).fill(4)) },
    streaming: Array.from({ length: 260 }, (_, i) => 'Sentence ' + i + ' of the new answer, long enough to fill the screen in the end. '
      + (i % 4 === 3 ? '\n\n' : '')),
    viewport: { width: 1280, height: 720 },
  });
  try {
    const page = await openPage(context);
    const pane = page.locator('.chat-messages-container');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/chatpage/');
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    await settled(page, pane);
    await page.locator(composer).fill('The new question');
    await page.keyboard.press('Enter');
    const question = pane.locator('article', { hasText: 'The new question' }).last();
    await page.getByText('Sentence 1 of the new answer').first().waitFor();
    const seen = [];
    for (let i = 0; i < 8; i += 1) {
      await page.waitForTimeout(400);
      seen.push(await question.evaluate(element => Math.round(element.getBoundingClientRect().top
        - element.closest('.chat-messages-container').getBoundingClientRect().top)));
    }
    assert(seen.every(top => Math.abs(top) <= 2), 'the question scrolled away: ' + seen);

    for (let i = 0; i < 3; i += 1) {
      await page.getByRole('button', { name: 'Jump to latest' }).click();
      await page.waitForTimeout(600);
      assert((await place(pane)).fromEnd <= 4, 'the page must follow the answer after a jump to its end');
      await page.keyboard.press('PageUp');
      await page.waitForTimeout(600);
      assert((await place(pane)).fromEnd > 60, 'PageUp was undone at try ' + i);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

/** The list of steps folds when the answer starts and stays as the reader left it when the answer is finished.
 * Neither may move the page, and a reload in between must come back to the same line. */
export async function stepsDoNotMoveThePage(browser, origin, openPage) {
  const { context, errors } = await prepare(browser, {
    conversations: { [fixtureId(0)]: chat(0, Array(6).fill(3)) },
    streaming: Array.from({ length: 90 }, (_, i) => 'Sentence ' + i + ' of the new answer, long enough to fill the screen in the end. '
      + (i % 4 === 3 ? '\n\n' : '')),
    viewport: { width: 390, height: 844 },
  });
  try {
    await context.addInitScript(() => {
      const answer = globalThis.fetch;
      globalThis.fetch = async (url, options) => {
        const request = typeof options?.body === 'string' ? JSON.parse(options.body) : {};
        if (!request.message || request.action) return answer(url, options);
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
        return new Response(new ReadableStream({ async start(controller) {
          const put = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
          for (let i = 0; i < 5; i += 1) {
            const item = { id: 'step_' + i, type: i % 2 ? 'web_search_call' : 'reasoning' };
            put({ type: 'response.output_item.added', item });
            await pause(250);
            put({ type: 'response.output_item.done', item });
          }
          await pause(900);
          const reader = (await answer(url, options)).body.getReader();
          for (let part; !(part = await reader.read()).done;) controller.enqueue(part.value);
          controller.close();
        } }), { headers: { 'content-type': 'text/event-stream' } });
      };
    });
    const page = await openPage(context);
    const pane = page.locator('.chat-messages-container');
    await page.goto(origin + '/chatpage/');
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    await settled(page, pane);
    await page.locator(composer).fill('The new question');
    await page.locator(composer).press('Enter');
    const question = pane.locator('article', { hasText: 'The new question' }).last();
    const top = locator => locator.evaluate(element => Math.round(element.getBoundingClientRect().top
      - element.closest('.chat-messages-container').getBoundingClientRect().top));
    await page.locator('.wf-waiting-panel').waitFor();
    await page.waitForTimeout(1600);
    assert(Math.abs(await top(question)) <= 2, 'the question must be at the top while the assistant works');
    await page.getByText('Sentence 1 of the new answer').first().waitFor();
    await page.waitForTimeout(300);
    assert(Math.abs(await top(question)) <= 2, 'the question moved ' + await top(question) + 'px when the steps folded');

    const steps = page.getByRole('button', { name: /5 steps/ });
    await steps.click();
    const line = page.getByText('Sentence 1 of the new answer').first();
    await page.waitForTimeout(300);
    const before = await top(line);
    await page.getByLabel('Stop generation').waitFor({ state: 'detached', timeout: 30_000 });
    await page.waitForTimeout(400);
    assert.equal(await steps.getAttribute('aria-expanded'), 'true', 'the open list of steps was closed');
    assert(Math.abs(await top(line) - before) <= 2, 'the end of the answer moved the page ' + (await top(line) - before) + 'px');

    await page.locator(composer).fill('The next question');
    await page.locator(composer).press('Enter');
    await page.getByText('Sentence 30 of the new answer').nth(1).waitFor();
    await pane.hover();
    await page.mouse.wheel(0, 260);
    const left = await settled(page, pane);
    await page.waitForTimeout(350);
    await page.reload();
    await pane.locator('article p').first().waitFor({ state: 'attached' });
    const now = await settled(page, pane);
    assert.equal(now.row, left.row, 'a reload during the answer lost the reading place');
    assert(Math.abs(now.offset - left.offset) <= 2, 'a reload during the answer moved the page ' + (now.offset - left.offset) + 'px');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
