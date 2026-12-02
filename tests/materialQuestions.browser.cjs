// 問題收集 (2026-12-02) in a real browser: the real window with an in-page store; no account, database or upload.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const evidence = path.resolve(process.env.MATERIAL_QUESTIONS_EVIDENCE_DIR || '../material-questions-evidence');

/** Puts screenshots on the clipboard of the dialog the way Ctrl+V does (no name of their own, like a real screenshot). */
async function pasteScreenshots(page, count, target = '[data-testid="material-questions"]') {
  await page.evaluate(async ({ count, target }) => {
    const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 30;
    const context = canvas.getContext('2d');
    const transfer = new DataTransfer();
    for (let index = 0; index < count; index++) {
      context.fillStyle = `hsl(${(index * 37) % 360} 70% 50%)`; context.fillRect(0, 0, 40, 30);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      transfer.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    }
    document.querySelector(target).dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, { count, target });
}
const fileOf = (name, mimeType, size = 2048) => ({ name, mimeType, buffer: Buffer.alloc(size, 7) });
const png = name => ({ name, mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
const qa = (page, read) => page.evaluate(read);
async function noOverflow(page) { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scrolling of the page'); }
async function uncovered(locator, label) {
  await locator.scrollIntoViewIfNeeded();
  const cover = await locator.evaluate(node => { const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return node.contains(hit) ? '' : `${hit?.tagName}.${hit?.className}`; });
  assert.equal(cover, '', `${label} is not covered`);
}

async function desktop(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce', locale: 'zh-TW' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin || route.request().url().startsWith('blob:') || route.request().url().startsWith('data:') ? route.continue() : route.abort());
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000);
  const checks = [];
  try {
    await page.goto(origin, { timeout: 180000 });
    await page.getByRole('button', { name: '以提問人開啟', exact: true }).click();
    const dialog = page.getByTestId('material-questions');
    await dialog.waitFor();
    // Nothing asked yet: the window opens on the form, ready to type (first screen ready to use).
    const form = dialog.getByRole('region', { name: '新增問題' });
    await form.waitFor();
    await form.getByRole('button', { name: '送出問題', exact: true }).click();
    assert.deepEqual(await form.locator('ul.mq-error li').allInnerTexts(), ['請填寫問題標題', '請至少寫一條問題說明', '請選擇負責回覆的人'], 'sending an empty form says what is missing');
    await form.getByLabel('問題標題').fill('C1 的料號申請被退回，要補什麼？');
    assert.deepEqual(await form.locator('ul.mq-error li').allInnerTexts(), ['請至少寫一條問題說明', '請選擇負責回覆的人'], 'what is filled in stops being listed as missing');
    // The explanation is a list: a blank point is written before another is added, Enter goes to the next point,
    // Backspace on a blank one takes it away, and several pasted lines become one point each.
    const first = form.getByLabel('問題說明第 1 條');
    await form.getByRole('button', { name: '再加一條說明', exact: true }).click();
    assert.equal(await form.locator('.mq-point-input').count(), 1, 'no second blank point while the first is blank');
    assert.ok((await first.boundingBox()).height <= 44, 'a blank point is one line high');
    await first.fill('PLM 退件原因寫「缺 SPEC」');
    await first.press('Enter');
    const second = form.getByLabel('問題說明第 2 條');
    await second.waitFor();
    assert.ok(await second.evaluate(node => node === document.activeElement), 'Enter moves to the new point');
    await second.press('Backspace');
    assert.equal(await form.locator('.mq-point-input').count(), 1, 'Backspace on a blank point removes it');
    await first.press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '問題說明第 2 條');
    await page.evaluate(() => { const transfer = new DataTransfer(); transfer.setData('text/plain', '1. SPEC 已經上傳過一次\n- 退件單號 A-1\n\n'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })); });
    await form.getByLabel('問題說明第 3 條').waitFor();
    assert.deepEqual(await form.locator('.mq-point-input').evaluateAll(nodes => nodes.map(node => node.value)), ['PLM 退件原因寫「缺 SPEC」', 'SPEC 已經上傳過一次', '退件單號 A-1'], 'pasted lines become points, their own marks dropped');
    await form.getByRole('button', { name: '刪掉第 3 條說明', exact: true }).click();
    // Removing a point puts the cursor at the end of the one before it; wait for that before typing.
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '問題說明第 2 條');
    await second.fill('第一行');
    await second.press('Shift+Enter');
    await second.pressSequentially('第二行');
    assert.equal(await second.inputValue(), '第一行\n第二行', 'Shift+Enter stays in the point');
    assert.ok((await second.boundingBox()).height > (await first.boundingBox()).height, 'a point grows with its lines');
    await second.fill('SPEC 已經上傳過一次');
    await form.getByLabel('負責回覆的人').selectOption({ label: 'QA 負責人' });
    // What is asked and who answers share a row; the footer with 送出問題 stays inside the window.
    const [titleBox, whoBox] = [await form.getByLabel('問題標題').boundingBox(), await form.getByLabel('負責回覆的人').boundingBox()];
    assert.ok(Math.abs(titleBox.y - whoBox.y) < 4 && whoBox.x > titleBox.x + titleBox.width - 1, 'title and person on one row');
    // Three screenshots pasted with Ctrl+V, a failing one chosen from the computer, and seven common files.
    await pasteScreenshots(page, 3);
    await form.locator('input[type="file"][accept^=".png"]').setInputFiles([png('fail-1.png')]);
    await form.locator('input[type="file"][accept^=".pdf"]').setInputFiles([fileOf('spec.pdf', 'application/pdf'), fileOf('board.dsn', 'application/octet-stream'), fileOf('list.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      fileOf('deck.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'), fileOf('pack.7z', 'application/x-7z-compressed'), fileOf('pack.zip', 'application/zip'), fileOf('pack.rar', 'application/vnd.rar')]);
    await form.getByText('1 個沒有上傳成功：fail-1.png').waitFor();
    assert.equal(await form.locator('.mq-thumbs li').count(), 4);
    await form.getByRole('button', { name: '重試', exact: true }).first().click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="material-questions"] [data-status="uploading"], [data-testid="material-questions"] [data-status="failed"]'));
    assert.equal(await form.locator('.mq-files li').count(), 7, 'PDF, DSN, Excel, PPT, 7z, zip and rar are all taken');
    assert.match(await form.locator('.mq-stamp').innerText(), /送出人：QA 提問人，送出時會自動記下時間；附上目前的 BOM：QA 主板 V2/);
    assert.match(await form.locator('.mq-attach-label').innerText(), /截圖與檔案（選填）\s*截圖 4 張 · 檔案 7 個/);
    const sendBox = await form.getByRole('button', { name: '送出問題', exact: true }).boundingBox();
    assert.ok(sendBox.y + sendBox.height <= 900, '送出問題 stays in view whatever the form holds');
    await page.screenshot({ path: path.join(evidence, 'questions-1440-form.png') });
    await form.getByRole('button', { name: '送出問題', exact: true }).click();
    await dialog.getByText('問題已送出，QA 負責人 會在「協作」收到通知。').waitFor();
    const saved = await qa(page, () => [...window.__questionsQA.rows.values()]);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].reporterName, 'QA 提問人');
    assert.ok(Math.abs(Date.parse(saved[0].createdAt) - Date.now()) < 120000, 'stamped with the time it was sent');
    assert.equal(saved[0].images.length, 4); assert.equal(saved[0].files.length, 7);
    assert.deepEqual(saved[0].points, ['PLM 退件原因寫「缺 SPEC」', 'SPEC 已經上傳過一次']);
    const notices = await qa(page, () => window.__questionsQA.notices);
    assert.equal(notices.length, 1); assert.equal(notices[0].recipientId, '00000000-0000-4000-8000-000000000002');
    assert.match(notices[0].actionUrl, new RegExp(`materialQuestion=${saved[0].id}`), 'the notification opens this question');
    const detail = dialog.locator('article.mq-question');
    await detail.waitFor();
    assert.match(await detail.locator('.mq-question-meta').innerText(), /發問：QA 提問人 · \d{4}\/\d{2}\/\d{2} \d{2}:\d{2} · BOM：QA 主板 V2/);
    assert.equal(await detail.getByRole('button', { name: /^下載/ }).count(), 7);
    checks.push('1440: an empty form says what is missing; 3 pasted screenshots, a failed upload retried, 7 file types; sending stamps the asker and time and notifies the person asked');
    // A screenshot opens large; Esc closes it and leaves the window open.
    await detail.locator('.mq-thumb-open').first().click();
    const viewer = dialog.getByRole('dialog', { name: /^截圖 1 \/ 4/ });
    await viewer.waitFor();
    await page.keyboard.press('ArrowRight');
    await dialog.getByRole('dialog', { name: /^截圖 2 \/ 4/ }).waitFor();
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    assert.ok(await dialog.isVisible(), 'Esc on a screenshot closes only the screenshot');
    await page.screenshot({ path: path.join(evidence, 'questions-1440-detail.png') });
    await dialog.getByRole('button', { name: '關閉問題收集', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });

    // The person asked: the question waits for them; the filters show what they keep and clear one by one or all at once.
    await page.getByRole('button', { name: '以負責人開啟', exact: true }).click();
    await dialog.waitFor();
    const list = dialog.getByRole('region', { name: '問題清單' });
    await list.getByText('待你回覆').waitFor();
    await list.getByRole('button', { name: /^待我回覆 1 只看這些$/ }).click();
    assert.deepEqual(await list.locator('.mq-chip').allInnerTexts(), ['狀態：待回覆', '負責人：我（QA 負責人）']);
    await list.getByRole('button', { name: /^待我回覆 1 看全部$/ }).waitFor();
    await list.getByRole('button', { name: '全部清除', exact: true }).click();
    assert.equal(await list.locator('.mq-chip').count(), 0);
    // The statuses say how many each holds; choosing one shows as a chip like every other condition.
    const tabs = list.getByRole('group', { name: '依狀態篩選' });
    assert.deepEqual((await tabs.getByRole('button').allInnerTexts()).map(label => label.replace(/\s+/g, ' ')), ['全部 1', '待回覆 1', '已回覆 0', '已結案 0']);
    await tabs.getByRole('button', { name: /^已回覆/ }).click();
    assert.deepEqual(await list.locator('.mq-chip').allInnerTexts(), ['狀態：已回覆']);
    await list.getByText('目前篩選條件沒有符合的問題').waitFor();
    await list.getByRole('button', { name: '狀態：已回覆', exact: true }).click();
    await page.screenshot({ path: path.join(evidence, 'questions-1440-waiting.png') });
    await list.getByPlaceholder('搜尋標題、說明、回覆、人名').fill('不存在的字');
    await list.getByText('目前篩選條件沒有符合的問題').waitFor();
    await list.getByRole('button', { name: '搜尋：不存在的字', exact: true }).click();
    await list.getByRole('button', { name: /C1 的料號申請被退回/ }).click();
    const answer = dialog.locator('article.mq-question');
    await answer.getByLabel('回覆這個問題').fill('請補上新版 SPEC，並在申請備註寫上版次。');
    await pasteScreenshots(page, 1);
    await page.waitForFunction(() => document.querySelectorAll('.mq-compose .mq-thumbs li[data-status="done"]').length === 1);
    await answer.getByRole('button', { name: '送出回覆', exact: true }).click();
    await answer.locator('.mq-reply').waitFor();
    assert.equal(await answer.locator('.mq-question-head .mq-status').innerText(), '已回覆');
    assert.match(await answer.locator('.mq-reply').innerText(), /QA 負責人[\s\S]*負責人[\s\S]*請補上新版 SPEC/);
    const replyNotices = await qa(page, () => window.__questionsQA.notices.slice(1));
    assert.deepEqual(replyNotices.map(notice => notice.recipientId), ['00000000-0000-4000-8000-000000000001'], 'the asker hears of the answer');
    checks.push('1440: the person asked sees 待你回覆, filters show as chips and clear one by one or all; the reply with a screenshot marks it 已回覆 and tells the asker');
    // At most 100 screenshots at once: the rest are named, nothing is dropped silently.
    await pasteScreenshots(page, 102);
    await answer.locator('.mq-tray-notice').waitFor();
    assert.match(await answer.locator('.mq-tray-notice').innerText(), /已達上限（截圖 100 張、檔案 100 個），沒有加入：screenshot-\d{8}-\d{6}-101\.png、screenshot-\d{8}-\d{6}-102\.png/);
    assert.equal(await answer.locator('.mq-compose .mq-thumbs li').count(), 100);
    await page.screenshot({ path: path.join(evidence, 'questions-1440-hundred.png') });
    checks.push('1440: 102 pasted screenshots: 100 taken, the 2 left out named');
    await noOverflow(page);
    assert.deepEqual(errors, []);
    return checks;
  } finally { await context.close(); }
}

async function phone(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce', locale: 'zh-TW' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin || route.request().url().startsWith('blob:') || route.request().url().startsWith('data:') ? route.continue() : route.abort());
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000);
  try {
    await page.goto(origin, { timeout: 180000 });
    await page.getByRole('button', { name: '以提問人開啟', exact: true }).tap();
    const dialog = page.getByTestId('material-questions');
    await dialog.waitFor();
    // One screen at a time: the list first, with 新增問題 in the row at the bottom, under the thumb.
    await dialog.getByText('還沒有人提問。').waitFor();
    assert.equal(await dialog.getByRole('region', { name: '新增問題' }).count(), 0);
    const add = dialog.getByRole('button', { name: '新增問題', exact: true }), addBox = await add.boundingBox();
    await page.screenshot({ path: path.join(evidence, 'questions-390-empty.png') });
    assert.ok(addBox.height >= 52 && addBox.y > 844 - 80, '新增問題 is the bottom row, 52 px high: ' + JSON.stringify(addBox));
    await add.tap();
    const form = dialog.getByRole('region', { name: '新增問題' });
    await form.waitFor();
    assert.equal(await dialog.getByRole('region', { name: '問題清單' }).count(), 0, 'the form has the screen to itself');
    const back = form.getByRole('button', { name: '返回清單', exact: true });
    assert.ok((await back.boundingBox()).height >= 44);
    await form.getByLabel('問題標題').fill('手機上的提問');
    await form.getByLabel('問題說明第 1 條').fill('在手機貼不到截圖時，用「選擇截圖」');
    // On a phone Enter is a new line; another point comes from the button.
    await form.getByLabel('問題說明第 1 條').press('Enter');
    assert.equal(await form.locator('.mq-point-input').count(), 1);
    await form.getByLabel('問題說明第 1 條').fill('在手機貼不到截圖時，用「選擇截圖」');
    await form.getByLabel('負責回覆的人').selectOption({ label: 'QA 負責人' });
    await form.locator('input[type="file"][accept^=".png"]').setInputFiles([png('phone.png')]);
    await page.waitForFunction(() => document.querySelectorAll('.mq-form .mq-thumbs li[data-status="done"]').length === 1);
    const send = form.getByRole('button', { name: '送出問題', exact: true });
    await uncovered(send, '送出問題');
    assert.ok((await send.boundingBox()).height >= 44, '送出問題 is big enough to tap');
    await noOverflow(page);
    await page.screenshot({ path: path.join(evidence, 'questions-390-form.png') });
    await send.tap();
    const detail = dialog.locator('article.mq-question');
    await detail.waitFor();
    await uncovered(detail.getByRole('button', { name: '送出回覆', exact: true }), '送出回覆');
    await noOverflow(page);
    await page.screenshot({ path: path.join(evidence, 'questions-390-detail.png') });
    await detail.getByRole('button', { name: '返回清單', exact: true }).tap();
    await dialog.getByRole('button', { name: /手機上的提問/ }).waitFor();
    await page.screenshot({ path: path.join(evidence, 'questions-390-list.png') });
    await dialog.getByRole('button', { name: '關閉問題收集', exact: true }).tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    return ['390: list first; 新增問題 opens the form alone with 返回清單; 送出問題 and 送出回覆 uncovered and 44 px; no sideways scrolling'];
  } finally { await context.close(); }
}

(async () => {
  fs.mkdirSync(evidence, { recursive: true }); const { createServer } = await import('vite'); const report = { result: 'running', checks: [] }; let server, browser;
  try {
    server = await createServer({ configFile: false, root: process.cwd(), cacheDir: path.join(evidence, '.vite'), resolve: { alias: { '@': path.resolve('src') } }, optimizeDeps: { entries: ['tests/support/materialQuestionsFixture.jsx'], include: ['react/jsx-dev-runtime'] }, server: { host: '127.0.0.1', port: 0 },
      plugins: [{ name: 'questions-local-fixture', configureServer(vite) { vite.middlewares.use((req, res, next) => { if (req.url?.split('?')[0] !== '/') return next(); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/support/materialQuestionsFixture.jsx"></script></html>'); }); } }] });
    await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port; browser = await chromium.launch({ channel: 'chrome' });
    report.checks.push(...await desktop(browser, origin), ...await phone(browser, origin));
    report.result = 'passed'; console.log(JSON.stringify(report));
  } catch (error) { report.result = 'failed'; report.error = error.stack; throw error; }
  finally { fs.writeFileSync(path.join(evidence, 'browser-report.json'), JSON.stringify(report, null, 2)); if (browser) await browser.close(); if (server) await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
