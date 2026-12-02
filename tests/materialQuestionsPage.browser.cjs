// 問題收集 on the real 料號申請 page. Run materialWorkspace.browser.cjs first (MATERIAL_QA_PORT, default 8096); all data and
// writes stay in its QA fixture (questions and notifications are kept in the page).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const origin = process.env.MATERIAL_QA_URL || 'http://127.0.0.1:8096';
const evidence = path.resolve(process.env.MATERIAL_QUESTIONS_EVIDENCE_DIR || '../material-questions-evidence');
fs.mkdirSync(evidence, { recursive: true });

const ME = '00000000-0000-4000-8000-000000000001', CE = '00000000-0000-4000-8000-000000000002';
const SEEDED = '99999999-9999-4999-8999-999999999999';
// One question already waiting for the signed-in QA account, as a colleague would have sent it.
const seed = [{ table_key: `material-question:${SEEDED}`, updated_at: '2026-12-02T08:00:00.000Z', column_order: { id: SEEDED, title: '已經在等你回覆的問題', points: ['請確認 R12 的阻值'], images: [], files: [],
  reporterId: CE, reporterName: 'CE 王同學', createdAt: '2026-12-02T08:00:00.000Z', assigneeId: ME, assigneeName: 'QA 目前使用者', status: 'open', context: { workspaceName: 'QA 主板' }, replies: [], events: [] } }];

async function context(browser, width) {
  const phone = width < 1024;
  const value = await browser.newContext({ viewport: { width, height: 884 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce', locale: 'zh-TW' });
  await value.route('**/*', route => new URL(route.request().url()).origin === origin || route.request().url().startsWith('blob:') ? route.continue() : route.abort());
  await value.addInitScript(rows => { globalThis.__qaSeedPreferenceRows = rows; }, seed);
  return value;
}

async function desktop(browser) {
  const ctx = await context(browser, 1440), page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(20000);
  try {
    await page.goto(origin + '/?qaMainRows', { timeout: 180000 });
    // The header button sits before 上傳說明 in its own colour and counts what waits for this account.
    const button = page.getByTestId('material-questions-button');
    await button.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="material-questions-button"] strong')?.textContent === '1');
    const order = await page.locator('[data-material-zone="actions"] > button').evaluateAll(nodes => nodes.map(node => node.textContent.trim().replace(/\s+/g, ' ')));
    assert.deepEqual(order.slice(-3).map(text => text.replace(/\d+$/, '').trim()), ['RLC 優先順序', '問題收集', '上傳說明']);
    assert.equal((await button.boundingBox()).height >= 36, true);
    await page.screenshot({ path: path.join(evidence, 'page-1440-header.png'), clip: { x: 0, y: 0, width: 1440, height: 160 } });
    await button.click();
    const dialog = page.getByTestId('material-questions');
    await dialog.waitFor();
    await dialog.getByText('已經在等你回覆的問題').waitFor();
    await dialog.getByRole('button', { name: '新增問題', exact: true }).click();
    const form = dialog.getByRole('region', { name: '新增問題' });
    await form.getByLabel('問題標題').fill('頁面上的提問');
    await form.getByLabel('問題說明第 1 條').fill('從料號申請頁首開啟');
    await form.getByLabel('負責回覆的人').selectOption({ label: 'CE 王同學' });
    await form.locator('input[type="file"][accept^=".pdf"]').setInputFiles([{ name: 'note.dsn', mimeType: 'application/octet-stream', buffer: Buffer.alloc(512, 1) }]);
    await page.waitForFunction(() => document.querySelectorAll('.mq-form .mq-files li[data-status="done"]').length === 1);
    assert.match(await form.locator('.mq-stamp').innerText(), /送出人：QA 目前使用者/);
    await form.getByRole('button', { name: '送出問題', exact: true }).click();
    await dialog.getByText('問題已送出，CE 王同學 會在「協作」收到通知。').waitFor();
    const notices = await page.evaluate(() => globalThis.__qaNotices);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].recipient_id, CE); assert.equal(notices[0].sender_id, ME); assert.equal(notices[0].notification_type, 'material_question');
    assert.match(notices[0].action_url, /\?workspace=material-requests(&project=[^&]+)?&materialQuestion=[0-9a-f-]{36}$/);
    const stored = await page.evaluate(() => [...globalThis.__qaPreferenceRows.keys()]);
    assert.equal(stored.length, 2, 'one shared row per question');
    await dialog.getByRole('button', { name: '關閉問題收集', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    return ['1440 page: 問題收集 before 上傳說明 with 待我回覆 1; sending writes one shared row and a notification whose link opens the question'];
  } finally { await ctx.close(); }
}

async function link(browser) {
  // The notification's link opens the page with that question open; closing it drops the link from the address.
  const ctx = await context(browser, 1440), page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(20000);
  try {
    await page.goto(`${origin}/?qaMainRows&materialQuestion=${SEEDED}`, { timeout: 180000 });
    const dialog = page.getByTestId('material-questions');
    await dialog.waitFor();
    await dialog.getByRole('heading', { name: '已經在等你回覆的問題', exact: true }).waitFor();
    await dialog.getByLabel('回覆這個問題').fill('R12 是 10K，已確認。');
    await dialog.getByRole('button', { name: '送出回覆', exact: true }).click();
    await dialog.locator('.mq-reply').waitFor();
    const notices = await page.evaluate(() => globalThis.__qaNotices);
    assert.deepEqual(notices.map(notice => notice.recipient_id), [CE], 'the asker hears of the answer');
    await page.waitForFunction(() => !document.querySelector('[data-testid="material-questions-button"] strong'), null, { timeout: 5000 });
    await dialog.getByRole('button', { name: '關閉問題收集', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).searchParams.has('materialQuestion'), false);
    assert.deepEqual(errors, []);
    return ['a link with materialQuestion opens that question; the answer clears 待我回覆 and tells the asker; closing drops the link'];
  } finally { await ctx.close(); }
}

async function phone(browser) {
  const ctx = await context(browser, 390), page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(20000);
  try {
    await page.goto(origin + '/?qaMainRows', { timeout: 180000 });
    await page.getByTestId('material-mobile-list-row').first().waitFor();
    await page.getByRole('button', { name: '排序與工具', exact: true }).tap();
    const sheet = page.getByTestId('material-mobile-tools');
    await sheet.waitFor();
    const item = sheet.getByTestId('material-mobile-questions');
    await page.waitForFunction(() => document.querySelector('[data-testid="material-mobile-questions"] span')?.textContent === '1');
    assert.ok((await item.boundingBox()).height >= 44);
    await page.screenshot({ path: path.join(evidence, 'page-390-tools.png') });
    await item.tap();
    const dialog = page.getByTestId('material-questions');
    await dialog.waitFor();
    await dialog.getByRole('button', { name: /已經在等你回覆的問題/ }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(evidence, 'page-390-list.png') });
    await dialog.getByRole('button', { name: '關閉問題收集', exact: true }).tap();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '排序與工具', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    return ['390 page: 問題收集 in 排序與工具 counts 1 and opens the list full screen; closing returns to the page'];
  } finally { await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' }), report = { result: 'running', checks: [] };
  try {
    report.checks.push(...await desktop(browser), ...await link(browser), ...await phone(browser));
    report.result = 'passed'; console.log(JSON.stringify(report));
  } catch (error) { report.result = 'failed'; report.error = error.stack; throw error; }
  finally { fs.writeFileSync(path.join(evidence, 'page-report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
