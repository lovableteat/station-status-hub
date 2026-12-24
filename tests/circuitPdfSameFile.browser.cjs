// One PDF file listed twice (as 官方版本 and as an own version) in the real workspace: every sheet pairs with itself, the
// file is read once, what was read is kept on this computer for the same build, and the checked drawing is on screen while
// the reference is still on its way. Another file with the same sheets pairs its title-only sheets by their place. A
// title-only sheet whose words changed is paired by its page number, and said to be, when both drawings have as many sheets
// (2026-12-17); in a drawing with one sheet fewer it waits for a person. Isolated persistence; the PDFs are made here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { jsPDF } = require('jspdf');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const { createCircuitChangesServer } = require('./support/circuitChangesServer.cjs');
const evidence = path.resolve(process.env.CIRCUIT_SAME_FILE_EVIDENCE_DIR || '../circuit-same-file-evidence');
const dialog = page => page.getByTestId('circuit-changes-dialog');
const panel = page => page.getByTestId('circuit-pdf-panel');
const PAGES = 24, BARE = [3, 9, 10, 17, 22];
const DATABASE = 'work-platform:circuit-sheet-evidence:v1';

/**
 * A drawing whose sheets 3, 9, 10, 17 and 22 carry a title and a sheet number only: nothing in their words tells them apart.
 * `sheets` below 24 leaves the last ones out with every title block as it was (a page taken out of the PDF).
 */
function schematic(note, reworded = [], sheets = PAGES) {
  const pdf = new jsPDF({ unit: 'pt', format: [1190, 842], orientation: 'landscape' });
  pdf.setProperties({ subject: note });
  for (let page = 1; page <= sheets; page++) {
    if (page > 1) pdf.addPage([1190, 842], 'landscape');
    pdf.setFontSize(11);
    if (BARE.includes(page)) { pdf.text('MECHANICAL NOTES', 900, 800); pdf.text(`Sheet ${page} of ${PAGES}`, 1060, 800); if (reworded.includes(page)) pdf.text('REWORKED', 900, 780); continue; }
    pdf.text(`QA STAGE ${page}`, 900, 800); pdf.text(`Sheet ${page} of ${PAGES}`, 1060, 800);
    for (let row = 0; row < 6; row++) {
      const y = 140 + row * 90;
      pdf.rect(120, y, 90, 50); pdf.text(`R${page * 100 + row}`, 130, y + 20); pdf.line(210, y + 25, 420, y + 25); pdf.text(`QA_NET_${page}_${row}`, 260, y + 15);
    }
  }
  return Buffer.from(pdf.output('arraybuffer'));
}
async function eventually(read, message, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await read()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(message);
}
const rendered = page => page.waitForFunction(() => { const pages = [...document.querySelectorAll('.circuit-pdf-surface')]; return pages.length > 0 && pages.every(node => node.dataset.rendering === 'false'); });
const cells = page => panel(page).locator('.circuit-pdf-strip').evaluate(node => [...node.querySelectorAll('[data-strip-page]')].map(cell => cell.dataset.ai || ''));
const waiting = page => cells(page).then(list => list.map((state, index) => state === 'new' ? index + 1 : 0).filter(Boolean));
// The reference sheet is beside the checked one and the pairing is finished. While it is being worked out, two drawings of as
// many sheets are already shown page by page (對齊中, 2026-12-17): the reference sheet alone no longer says the sheets were read.
const paired = page => page.waitForFunction(() => Boolean(document.querySelector('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]')) && !document.querySelector('.circuit-pdf-align[data-kind="busy"]'), null, { timeout: 30000 });
const kept = page => page.evaluate(name => new Promise(resolve => {
  const opening = indexedDB.open(name);
  opening.onerror = () => resolve(null);
  opening.onsuccess = () => {
    const database = opening.result;
    if (!database.objectStoreNames.contains('documents')) { database.close(); resolve([]); return; }
    const all = database.transaction('documents').objectStore('documents').getAll();
    all.onsuccess = () => { database.close(); resolve(all.result.map(row => ({ stamp: row.stamp, pages: row.pages, sheets: row.sheets.length, images: row.images.length, pdf: Object.keys(row).some(key => /bytes|data|file|blob/i.test(key)) }))); };
  };
}), DATABASE);
/** The reference page shown for the page on screen; it follows the page a moment after the page number does. */
async function referencePage(page, expected, message) {
  await page.waitForFunction(value => document.querySelector('input[aria-label="基準版頁碼"]')?.value === value, String(expected), { timeout: 8000 })
    .catch(async () => assert.fail(`${message}: 基準版頁碼 shows ${await panel(page).getByLabel('基準版頁碼', { exact: true }).inputValue().catch(() => 'nothing')}`));
}
async function goTo(page, number) {
  const input = panel(page).getByLabel('目前頁碼', { exact: true });
  await input.fill(String(number)); await input.press('Enter');
  await page.waitForFunction(value => document.querySelector('input[aria-label="目前頁碼"]').value === value, String(number));
}

(async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const REWORDED = [9, 17];
  const same = schematic('one file'), saved = schematic('the same sheets saved again'), reworded = schematic('two title-only sheets carry one more word', REWORDED);
  const shorter = schematic('the reworded drawing without its last sheet', REWORDED, PAGES - 1);
  assert.notEqual(Buffer.compare(same, saved), 0, 'the second drawing is another file with the same words');
  const upload = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });
  const fixture = createCircuitChangesServer(), report = { result: 'running', checks: [], numbers: {} };
  const at = '2026-12-04T00:00:00.000Z';
  fixture.state.sets.set('qa-group-a', { id: 'qa-group-a', seriesId: 'series:qa', workspaceId: 'bom:qa-board:v2:qa0002', projectId: 'qa-project', title: 'QA 修改組 A', fromLabel: 'V1', toLabel: 'V2', createdAt: at, updatedAt: at, createdBy: '00000000-0000-4000-8000-000000000001' });
  const materialMock = path.resolve('tests/support/materialWorkspaceMock.js');
  const { createServer } = await import('vite');
  let server, browser;
  try {
    server = await createServer({ configFile: false, root: process.cwd(), cacheDir: path.join(evidence, 'vite-cache'), resolve: { alias: [
      { find: /^@\/(components\/auth\/UserContext|hooks\/usePermissions|components\/test-projects\/TestProjectProvider)$/, replacement: materialMock },
      { find: '@/integrations/supabase/client', replacement: path.resolve('tests/support/circuitChangesSupabaseMock.js') },
      { find: /^\.\/(materialBomStorage|useMaterialBomPresence|materialRequestAudit)$/, replacement: materialMock },
      { find: '@', replacement: path.resolve('src') },
    ] }, worker: { format: 'es' }, optimizeDeps: { entries: ['tests/support/circuitChangesFixture.jsx'], include: ['react/jsx-dev-runtime', 'exceljs', 'pdfjs-dist'] }, server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [process.cwd(), evidence, fs.realpathSync('node_modules')] } }, plugins: [
      { name: 'same-file-storage', enforce: 'pre', resolveId(source, importer) {
        if (!importer?.replaceAll('\\', '/').includes('/circuit-changes/')) return;
        if (source === './storage') return path.resolve('tests/support/circuitChangesStorageMock.js');
        if (source === './pdfStorage') return path.resolve('tests/support/circuitChangesPdfStorageMock.js');
        if (source === './officialPdfStorage') return path.resolve('tests/support/circuitPdfOfficialMock.js');
        if (source === './circuitPdfSheetCacheStamp') return path.resolve('tests/support/circuitSheetCacheStampMock.js');
      } },
      { name: 'same-file-http', configureServer(vite) { vite.middlewares.use(fixture.middleware); vite.middlewares.use((req, res, next) => { if (req.url?.split('?')[0] !== '/') return next(); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/support/circuitChangesFixture.jsx"></script></html>'); }); } },
    ] });
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ channel: process.env.CI ? 'chromium' : 'chrome' });
    const registry = () => fixture.state.pdfRegistries.get('series:qa');
    let hold = null; // a PDF download kept waiting: { path, release }
    const context = await browser.newContext({ viewport: { width: 1440, height: 884 }, reducedMotion: 'reduce', locale: 'zh-TW' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (hold && route.request().method() === 'GET' && url.pathname === '/__circuit/pdf-object' && url.searchParams.get('path') === hold.path) await hold.released;
      return route.continue();
    });
    // Every sheet whose words pdf.js is asked for, counted where the request leaves the page.
    await context.addInitScript(() => {
      window.__sheetWords = 0;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message && message.action === 'GetTextContent') window.__sheetWords++;
        return post.call(this, message, ...rest);
      };
    });
    const errors = [];
    const open = async (build, width = 1440) => {
      const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(25000);
      await page.setViewportSize({ width, height: 884 });
      await page.goto(`${origin}/?qaMainRows&qaPages&qaUser=A&qaBuild=${build}`); await page.getByTestId('material-table-card').waitFor();
      if (width < 1024) await page.getByRole('button', { name: '排序與工具', exact: true }).click();
      await page.getByTestId('material-circuit-changes').filter({ visible: true }).click(); await dialog(page).waitFor();
      return page;
    };
    const words = page => page.evaluate(() => window.__sheetWords);

    // 1. The reference, then the very same file again as the own version.
    let page = await open('build-a');
    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await panel(page).waitFor();
    await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(upload('Reference_20261005.pdf', same)); await rendered(page);
    await dialog(page).getByRole('tab', { name: /^官方版本/ }).click();
    await dialog(page).getByRole('button', { name: '設為官方版本：Reference_20261005.pdf', exact: true }).click();
    await dialog(page).getByRole('button', { name: '確定更換', exact: true }).click();
    await eventually(() => fixture.state.pdfOfficials.get('series:qa')?.documentId === registry().documents[0].id, 'the reference is the official version');
    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await rendered(page);
    const before = await words(page);
    await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(upload('Own_20261005.pdf', same));
    await eventually(() => registry().documents.length === 2, 'the same file is listed a second time');
    await rendered(page);
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    await paired(page); await rendered(page);
    assert.deepEqual(await waiting(page), [], 'no sheet of a file compared with itself waits for a reference page');
    for (const bare of BARE) {
      await goTo(page, bare);
      await referencePage(page, bare, `sheet ${bare} has only a title and a sheet number, and is its own counterpart`);
      await panel(page).locator(`.circuit-pdf-page[data-pane="compare"] canvas[role="img"][aria-label="Reference_20261005.pdf 第 ${bare} 頁"]`).waitFor();
      await rendered(page);
    }
    await panel(page).locator('.circuit-pair-preview summary').click();
    await panel(page).locator('.circuit-pair-preview').getByText('兩邊是同一個 PDF 檔，每一頁對同一頁').waitFor();
    assert.match(await panel(page).locator('.circuit-pair-preview-body').innerText(), /已配對/);
    await page.screenshot({ path: path.join(evidence, 'same-file-bare-sheet-1440.png') });
    await panel(page).locator('.circuit-pair-preview summary').click();
    report.numbers.firstOpen = await words(page) - before;
    assert.ok(report.numbers.firstOpen >= PAGES && report.numbers.firstOpen < PAGES * 2, `one file is read once, not once per side: ${report.numbers.firstOpen} sheets for ${PAGES} pages`);
    await eventually(async () => (await kept(page))?.length === 1, 'what was read is kept once for the one file');
    const [entry] = await kept(page);
    assert.deepEqual(entry, { stamp: 'build-a', pages: PAGES, sheets: PAGES, images: PAGES, pdf: false }, 'sheet words and picture notes only; the PDF itself is not kept');
    report.checks.push('the same file as 官方版本 and own version: all 24 sheets paired, bare sheets included, the file read once and its sheets kept once');

    // 2. The next visit with the same build does not read the sheets again.
    await page.close(); page = await open('build-a');
    let started = Date.now();
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click(); await paired(page); await rendered(page);
    report.numbers.secondOpenMs = Date.now() - started;
    report.numbers.secondOpen = await words(page);
    assert.ok(report.numbers.secondOpen < PAGES / 2, `a drawing read before is not read again: ${report.numbers.secondOpen} sheets`);
    assert.deepEqual(await waiting(page), []);
    await goTo(page, BARE[1]); await referencePage(page, BARE[1], 'the bare sheet is still paired with itself on the second visit'); await rendered(page);
    report.checks.push('second visit, same build: pairing is ready without reading the sheets again');

    // 3. Another build reads the PDF again and replaces what was kept.
    await page.close(); page = await open('build-b');
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click(); await paired(page); await rendered(page);
    report.numbers.otherBuild = await words(page);
    assert.ok(report.numbers.otherBuild >= PAGES, `another build may read a sheet differently, so it reads: ${report.numbers.otherBuild} sheets`);
    assert.deepEqual(await waiting(page), []);
    await eventually(async () => { const rows = await kept(page); return rows?.length === 1 && rows[0].stamp === 'build-b'; }, 'the entry now belongs to the newer build');
    report.checks.push('another build reads again; the kept entry is replaced, not added');

    // 4. The reference is slow to arrive: the checked drawing is already on screen and nothing is called unmatched.
    const reference = registry().documents.find(row => row.name === 'Reference_20261005.pdf');
    let release; hold = { path: reference.path, released: new Promise(resolve => { release = resolve; }) };
    await page.close(); page = await open('build-b');
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    await panel(page).locator('.circuit-pdf-page[data-pane="active"] canvas[role="img"]').waitFor();
    await page.waitForFunction(() => document.querySelector('.circuit-pdf-page[data-pane="active"] .circuit-pdf-surface')?.dataset.rendering === 'false');
    assert.equal(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').count(), 0, 'the reference has not arrived');
    assert.equal((await panel(page).locator('.circuit-pdf-page[data-pane="compare"] div[role="status"]').innerText()).trim(), '正在開啟基準版 PDF…');
    assert.equal((await panel(page).locator('.circuit-pdf-page[data-pane="compare"] .circuit-pdf-align').innerText()).trim(), '開啟中', 'the header says the reference is opening, not that pages are being matched');
    assert.deepEqual(await waiting(page), [], 'while the reference is opening no sheet is framed as waiting for a reference page');
    await panel(page).locator('.circuit-pdf-strip').hover();
    assert.match(await panel(page).locator('.circuit-pdf-strip-label').innerText(), /正在配對基準版頁碼…/);
    await page.screenshot({ path: path.join(evidence, 'reference-still-opening-1440.png') });
    release(); hold = null;
    await paired(page); await rendered(page);
    assert.deepEqual(await waiting(page), []);
    report.checks.push('the checked drawing shows while the reference is still downloading; the strip says pairing is in progress, not unmatched');

    // 5. Another file with the same sheets (saved again): a title-only sheet that reads the same as the reference sheet at its
    //    place, between paired sheets, is paired by that place.
    const add = async (name, buffer, count, at = 0) => {
      await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await rendered(page);
      await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(upload(name, buffer));
      await eventually(() => registry().documents.length === count, `${name} is listed`);
      await rendered(page);
      // A drawing opens on the page last read; `at` names a sheet that has its reference sheet in this drawing as well.
      if (at) { await goTo(page, at); await rendered(page); }
      await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
      await paired(page); await rendered(page);
    };
    await add('Saved_20261006.pdf', saved, 3);
    assert.deepEqual(await waiting(page), [], 'another file with the same sheets: no title-only sheet is left waiting');
    await goTo(page, BARE[0]); await referencePage(page, BARE[0], 'the title-only sheet is paired with the sheet at its place'); await rendered(page);
    await panel(page).locator('.circuit-pair-preview summary').click();
    await panel(page).locator('.circuit-pair-preview').getByText('這一頁的字與基準版同一位置的頁完全相同，前後的頁也都已配對').waitFor();
    await page.screenshot({ path: path.join(evidence, 'other-file-same-sheets-1440.png') });
    await panel(page).locator('.circuit-pair-preview summary').click();
    report.checks.push('another file with the same sheets: its title-only sheets are paired by their place, and the pairing says so');

    //    Two of those sheets carry one more word in a third file of as many sheets. Their words no longer say which sheet they
    //    are, but every sheet that can be told is at its own number: they are paired by their page number, said as what it is
    //    and marked for a look (2026-12-17). The unchanged one beside them is still paired by its words.
    const preview = panel(page).locator('.circuit-pair-preview'), mark = panel(page).locator('.circuit-pdf-page[data-pane="compare"] .circuit-pdf-align');
    await add('Reworded_20261007.pdf', reworded, 4);
    assert.deepEqual(await waiting(page), [], 'as many sheets as the reference: no sheet is left waiting');
    await goTo(page, REWORDED[0]); await referencePage(page, REWORDED[0], 'the title-only sheet whose words changed is paired with the sheet at its number'); await rendered(page);
    await eventually(async () => (await mark.innerText().catch(() => '')).trim() === '已配對 · 圖名待核', 'a pairing by page number is marked as one to look at (已配對 · 圖名待核)');
    assert.match(await mark.getAttribute('title'), /請看一下是不是同一頁$/, 'the mark says what to look at');
    await preview.locator('summary').click();
    await preview.getByText('依頁碼推定：兩份圖頁數相同，認得出來的頁都是同一個頁碼，這一頁的內容本身不足以確認').waitFor();
    await page.screenshot({ path: path.join(evidence, 'reworded-title-only-sheets-1440.png') });
    await preview.locator('summary').click();
    await goTo(page, 10); await referencePage(page, 10, 'the unchanged title-only sheet beside it keeps its place'); await rendered(page);
    await preview.locator('summary').click();
    await preview.getByText('這一頁的字與基準版同一位置的頁完全相同，前後的頁也都已配對').waitFor();
    await preview.locator('summary').click();
    report.checks.push('as many sheets as the reference: a title-only sheet with one more word is paired by its page number, said as 依頁碼推定 and marked 圖名待核; the unchanged one beside it is paired by its words');

    //    The same drawing with its last sheet left out has one sheet fewer than the reference. There a page number proves
    //    nothing, and exactly those two sheets wait for a person.
    await add('Shorter_20261008.pdf', shorter, 5, 4);
    await eventually(async () => (await waiting(page)).length > 0, 'with one sheet fewer, a title-only sheet whose words changed is not paired by its page number');
    assert.deepEqual(await waiting(page), REWORDED, 'exactly the title-only sheets whose words changed');
    await goTo(page, REWORDED[0]);
    await panel(page).locator('.circuit-pdf-page[data-pane="compare"]').getByText('這一頁需要確認對應頁碼').waitFor();
    await goTo(page, 10); await referencePage(page, 10, 'the unchanged title-only sheet beside it keeps its place'); await rendered(page);
    await page.screenshot({ path: path.join(evidence, 'shorter-drawing-reworded-sheets-1440.png') });
    // The phone below opens this drawing on the page last read, which has to be one with its reference sheet.
    const shorterId = registry().documents.find(row => row.name === 'Shorter_20261008.pdf').id;
    await eventually(() => Object.values(registry().positions || {}).some(position => position.documentId === shorterId && position.page === 10), 'the page being read is recorded');
    report.checks.push('one sheet fewer than the reference: a title-only sheet with one more word stays 基準版頁碼待確認; the unchanged one beside it is paired');

    // 6. Phone: the same pair, the same answer.
    await page.close(); page = await open('build-b', 390);
    await page.waitForFunction(() => { const list = document.querySelector('[data-testid="circuit-changes-dialog"] .circuit-item-list'); return !list || list.getAttribute('aria-busy') !== 'true'; });
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    await paired(page); await rendered(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the phone screen does not scroll sideways');
    await page.screenshot({ path: path.join(evidence, 'pair-390.png') });
    report.checks.push('390px: the pair opens and the screen holds its width');

    assert.deepEqual(errors, []);
    report.result = 'passed';
    console.log(JSON.stringify(report));
  } catch (error) {
    report.result = 'failed'; report.error = String(error?.stack || error);
    console.log(JSON.stringify(report)); process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {}); await server?.close().catch(() => {}); fixture.close();
  }
})();
