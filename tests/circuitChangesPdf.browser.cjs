// 線路修改 PDF 圖面 in Chrome: dated versions, page by page framing into a change, comparison, progress across days,
// two editors and a viewer at once, a PDF over the server limit, and the phone layout. All data stays in the local fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {jsPDF} = require('jspdf');
const {chromium} = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const {createCircuitChangesServer} = require('./support/circuitChangesServer.cjs');
const evidence = path.resolve(process.env.CIRCUIT_EVIDENCE_DIR || '../circuit-change-evidence', 'pdf');
const dialog = page => page.getByTestId('circuit-changes-dialog');
const panel = page => page.getByTestId('circuit-pdf-panel');
const stateOf = async origin => (await fetch(origin + '/__circuit/state')).json();
const control = (origin, body) => fetch(origin + '/__circuit/control', {method:'POST', body:JSON.stringify(body)});
const registryOf = async origin => Object.values((await stateOf(origin)).pdfRegistries)[0];

// Twelve A3 sheets; sheet 5 changes R2301 and its net between the two drawing dates.
function schematic(changed) {
  const pdf = new jsPDF({unit:'pt', format:[1190, 842], orientation:'landscape'});
  for (let sheet = 1; sheet <= 12; sheet++) {
    if (sheet > 1) pdf.addPage([1190, 842], 'landscape');
    pdf.setDrawColor(40); pdf.setLineWidth(1.2); pdf.rect(20, 20, 1150, 802);
    pdf.setFontSize(10); pdf.text(`Vera CPU Rack Sheet ${sheet} of 12 ${changed ? 'Rev B 2026-11-09' : 'Rev A 2026-11-08'}`, 880, 790);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 6; col++) { const x = 90 + col * 170, y = 90 + row * 150; pdf.rect(x, y, 70, 40); pdf.line(x + 70, y + 20, x + 150, y + 20); }
    if (sheet === 5) { pdf.setFontSize(9); pdf.rect(420, 400, 40, 14); pdf.text(changed ? 'R2301 4.7K  P12V_VR_EN' : 'R2301 10K  P12V_EN', 420, 395); if (changed) pdf.line(460, 407, 560, 470); }
  }
  return Buffer.from(pdf.output('arraybuffer'));
}

async function createPage(browser, origin, account, width = 1440, height = 960) {
  const context = await browser.newContext({viewport:{width,height}, deviceScaleFactor:1, isMobile:width < 1024, hasTouch:width < 1024, reducedMotion:'reduce', locale:'zh-TW', timezoneId:'Asia/Taipei'});
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  const open = async () => {
    // The first load of a fresh cache directory scans and bundles the dependencies, which takes longer than a step should.
    await page.goto(origin + '/?qaMainRows&qaPages&qaUser=' + account, {timeout:120000});
    await page.getByTestId('material-table-card').waitFor({timeout:60000});
    if (width < 1024) { await page.getByRole('button', {name:'排序與工具', exact:true}).tap(); await page.getByTestId('material-mobile-tools').waitFor(); }
    await page.getByTestId('material-circuit-changes').filter({visible:true}).click();
    await dialog(page).waitFor();
  };
  await open();
  return {context, page, errors, open};
}
async function rendered(page) {
  await page.waitForFunction(() => { const pages = [...document.querySelectorAll('.circuit-pdf-surface')]; return pages.length > 0 && pages.every(node => node.dataset.rendering === 'false'); });
}
async function frame(page, index = 0, from = [400 / 1190, 380 / 842], to = [590 / 1190, 480 / 842]) {
  const surface = panel(page).locator('.circuit-pdf-surface').nth(index);
  await surface.scrollIntoViewIfNeeded();
  const box = await surface.boundingBox();
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]); await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], {steps:5}); await page.mouse.up();
  await panel(page).getByRole('group', {name:'加入截圖'}).waitFor();
}
const pageNumber = page => panel(page).getByLabel('目前頁碼', {exact:true}).inputValue();
const versionLabel = async page => (await panel(page).locator('.circuit-pdf-version-button > span').innerText()).trim();
async function openVersions(page) { if (!(await panel(page).locator('#circuit-pdf-version-manager').isVisible())) await panel(page).getByRole('button', {name:'選擇 PDF', exact:true}).click(); }
async function onPage(page, value) { await page.waitForFunction(expected => document.querySelector('input[aria-label="目前頁碼"]')?.value === String(expected), value); }
async function saved(page) { await page.waitForFunction(() => document.querySelector('.circuit-detail-footer [role="status"]')?.textContent === '已儲存'); }
async function imageCount(page, side, count) { await page.waitForFunction(([key, expected]) => Number(document.querySelector(`.circuit-image-column[data-side="${key}"]`)?.dataset.imageCount || 0) === expected, [side, count]); }
async function eventually(check, message, timeout = 8000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 150)); }
  throw new Error(`${message}${last instanceof Error ? `: ${last.message}` : ''}`);
}

(async () => {
  fs.mkdirSync(evidence, {recursive:true});
  const older = path.join(evidence, 'Vera_SCH_20261108.pdf'), newer = path.join(evidence, 'Vera_SCH_20261109.pdf'), large = path.join(evidence, 'Vera_SCH_20261110.pdf');
  fs.writeFileSync(older, schematic(false)); fs.writeFileSync(newer, schematic(true));
  // Over the 50 MB server limit: the same sheets followed by padding after the end of the PDF.
  fs.writeFileSync(large, Buffer.concat([schematic(true), Buffer.from('\n%'), Buffer.alloc(51 * 1024 * 1024, 0x30), Buffer.from('\n')]));
  const fixture = createCircuitChangesServer();
  const {createServer} = await import('vite');
  const materialMock = path.resolve('tests/support/materialWorkspaceMock.js');
  const storageMock = path.resolve('tests/support/circuitChangesStorageMock.js');
  const pdfStorageMock = path.resolve('tests/support/circuitChangesPdfStorageMock.js');
  const supabaseMock = path.resolve('tests/support/circuitChangesSupabaseMock.js');
  let server, browser;
  const sessions = [], report = {checks:[], result:'running'};
  const check = name => { report.checks.push(name); console.log('✓', name); };
  try {
    server = await createServer({configFile:false, root:process.cwd(), cacheDir:path.join(evidence, 'vite-cache'), resolve:{alias:[
      {find:/^@\/(components\/auth\/UserContext|hooks\/usePermissions|components\/test-projects\/TestProjectProvider)$/, replacement:materialMock},
      {find:'@/integrations/supabase/client', replacement:supabaseMock},
      {find:/^\.\/(materialBomStorage|useMaterialBomPresence|materialRequestAudit)$/, replacement:materialMock},
      {find:'@', replacement:path.resolve('src')},
    ]}, worker:{format:'es'}, optimizeDeps:{entries:['tests/support/circuitChangesFixture.jsx'], include:['react/jsx-dev-runtime', 'exceljs', 'pdfjs-dist']},
    server:{host:'127.0.0.1', port:0, fs:{allow:[process.cwd(), evidence, fs.realpathSync('node_modules')]}}, plugins:[
      {name:'circuit-repository-fixture', enforce:'pre', resolveId(source, importer) { const own = importer?.replaceAll('\\', '/').includes('/circuit-changes/'); if (own && source === './storage') return storageMock; if (own && source === './pdfStorage') return pdfStorageMock; if (own && source === './officialPdfStorage') return path.resolve('tests/support/circuitPdfOfficialMock.js'); }},
      {name:'circuit-http-fixture', configureServer(vite) { vite.middlewares.use(fixture.middleware); vite.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/') return next();
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws:; font-src 'self' data:; worker-src 'self' blob:; base-uri 'none'");
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><title>線路修改 PDF 隔離驗證</title><div id="root"></div><script type="module" src="/tests/support/circuitChangesFixture.jsx"></script></html>');
      }); }},
    ]});
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({channel:'chrome'});

    // --- First use on a laptop screen: the PDF pane is there with its upload target, the form beside it, the list folded.
    const a = await createPage(browser, origin, 'A'); sessions.push(a);
    const p = a.page;
    await panel(p).getByRole('button', {name:/^上傳 PDF/}).waitFor();
    assert.ok(await dialog(p).getByRole('textbox', {name:'標題', exact:true}).isVisible(), 'the form stays on screen beside the PDF');
    assert.equal(await dialog(p).getByRole('tab', {name:/^線路 Review/}).getAttribute('aria-selected'), 'true', '線路 Review is the first task');
    await dialog(p).getByRole('button', {name:'展開清單', exact:true}).click();
    await dialog(p).locator('.circuit-item-list').waitFor();
    await dialog(p).getByRole('button', {name:'收合清單', exact:true}).click();
    await dialog(p).getByRole('button', {name:'展開清單', exact:true}).waitFor();
    assert.equal((await stateOf(origin)).pdfWrites, 0, 'opening the pane writes nothing');
    await p.screenshot({path:path.join(evidence, '1-first-use-1440.png')});
    check('first use: upload target, form beside it, list folds and unfolds, nothing written');

    // --- Upload the first dated PDF; its date comes from the file name.
    await panel(p).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(older);
    await rendered(p);
    assert.equal(await versionLabel(p), '11/08 版');
    assert.equal(await panel(p).locator('.circuit-pdf-strip > [data-strip-page]').count(), 12);
    assert.match(await panel(p).locator('.circuit-pdf-progress').innerText(), /已看 0 \/ 12 頁/);
    assert.equal(await pageNumber(p), '1');
    let registry = await registryOf(origin);
    assert.equal(registry.documents.length, 1); assert.equal(registry.documents[0].date, '2026-11-08'); assert.equal((await stateOf(origin)).pdfs.length, 1);
    check('upload: dated from the file name, stored, opened on page 1 with a 12-page overview');

    // --- Zoom and page turning.
    const zoomText = () => panel(p).locator('.circuit-pdf-zoom > span').innerText();
    const fitted = await zoomText();
    await panel(p).getByRole('button', {name:'放大', exact:true}).click(); await rendered(p);
    assert.notEqual(await zoomText(), fitted); assert.equal(await panel(p).getByRole('button', {name:'符合寬度', exact:true}).getAttribute('aria-pressed'), 'false');
    await panel(p).getByRole('button', {name:'縮小', exact:true}).click(); await rendered(p);
    await panel(p).getByRole('button', {name:'符合寬度', exact:true}).click(); await rendered(p);
    assert.equal(await zoomText(), fitted);
    await panel(p).getByLabel('目前頁碼', {exact:true}).fill('5'); await panel(p).getByLabel('目前頁碼', {exact:true}).press('Enter'); await onPage(p, 5);
    assert.equal(await panel(p).getByRole('button', {name:'下一頁', exact:true}).count(), 0, 'one way forward in 線路 Review: 看完，下一頁');
    await panel(p).locator('.circuit-pdf-stage').focus(); await p.keyboard.press('ArrowRight'); await onPage(p, 6);
    await panel(p).getByRole('button', {name:'上一頁', exact:true}).click(); await onPage(p, 5);
    await panel(p).locator('.circuit-pdf-strip > [data-strip-page="3"]').click(); await onPage(p, 3);
    // A press held for a moment (how a hand clicks) opens the page it went down on, wherever in the cell it lands. The
    // marker moving into the cell and the bar changing with the page (the last page adds a button) used to move the
    // cells before the release, which then opened the page beside it or none (2026-12-04: 19 of 41 presses on a 24-page
    // drawing; the last page of a 46-page one could not be opened at all).
    for (const target of [9, 4, 12, 11, 2, 12, 3]) {
      const cell = await panel(p).locator(`.circuit-pdf-strip > [data-strip-page="${target}"]`).boundingBox();
      await p.mouse.move(cell.x + cell.width * .15, cell.y + cell.height / 2); await p.mouse.down(); await p.waitForTimeout(80); await p.mouse.up();
      await p.waitForTimeout(120);
      assert.equal(await pageNumber(p), String(target), `a held press on page ${target} of the strip opens page ${target}`);
      const marker = await panel(p).locator('.circuit-pdf-strip > [data-current]').boundingBox();
      assert.ok(Math.abs(marker.width - cell.width) < 1, `the marker keeps the width of its cell (${cell.width} → ${marker.width}), so no other cell moves`);
    }
    check('page strip: a held press opens the page under the pointer, the last page included');
    await panel(p).locator('.circuit-pdf-stage').focus(); await p.keyboard.press('ArrowRight'); await onPage(p, 4);
    await rendered(p);
    check('zoom in, out and back to fit width; page number, previous, next, overview cell and arrow key');

    // --- Framing: Escape drops only the framed area; a framed area goes into the change and fills its page.
    await frame(p);
    for (const name of ['加到問題截圖', '加到補充圖']) assert.ok(await panel(p).getByRole('button', {name, exact:true}).isVisible(), name);
    assert.equal(await panel(p).getByRole('button', {name:'加到改好後截圖', exact:true}).count(), 0, '線路 Review frames the problem, not the fix');
    await p.keyboard.press('Escape');
    await panel(p).getByRole('group', {name:'加入截圖'}).waitFor({state:'hidden'});
    assert.ok(await dialog(p).isVisible(), 'Escape with a framed area keeps the dialog open');
    await frame(p);
    await panel(p).getByRole('button', {name:'加到補充圖', exact:true}).click();
    await imageCount(p, 'reference', 1); await saved(p);
    let state = await stateOf(origin);
    assert.equal(state.items.length, 1, 'the framed area created the change');
    assert.equal(state.items[0].content.page, '4', 'the page field is filled from the PDF');
    const reference = state.items[0].content.images[0];
    assert.equal(reference.side, 'reference'); assert.equal(reference.source.page, 4); assert.equal(reference.source.date, '2026-11-08');
    assert.match(reference.caption, /2026-11-08 版 PDF「Vera_SCH_20261108\.pdf」第 4 頁/);
    // The framed area is 190 points wide; on screen it is about 115 px, rendered from the PDF it is 8 times its own size.
    assert.equal(reference.width, 1520, `the picture is rendered from the PDF, not copied from the screen (${reference.width} px wide)`);
    check('Escape drops the framed area only; 加到補充圖 creates the change, fills 頁碼 and keeps the source page');

    // --- Version list: edit the date and the note, Escape closes it.
    await panel(p).getByRole('button', {name:'選擇 PDF', exact:true}).click();
    const versions = panel(p).getByRole('group', {name:'PDF 清單（依圖面日期）'});
    await versions.waitFor();
    await versions.getByRole('button', {name:'改日期與備註：Vera_SCH_20261108.pdf', exact:true}).click();
    await versions.getByLabel('Vera_SCH_20261108.pdf 的備註', {exact:true}).fill('第1天'); await p.keyboard.press('Tab');
    await versions.getByLabel('Vera_SCH_20261108.pdf 的圖面日期', {exact:true}).fill('2026-11-07'); await p.keyboard.press('Tab');
    await eventually(async () => { const row = (await registryOf(origin)).documents[0]; return row.label === '第1天' && row.date === '2026-11-07'; }, 'date and note are saved');
    await p.keyboard.press('Escape');
    await versions.waitFor({state:'hidden'});
    assert.ok(await dialog(p).isVisible());
    assert.equal(await versionLabel(p), '11/07 版 第1天');
    check('version list: drawing date and note are edited and saved; Escape closes the list, not the dialog');

    // --- The next day's PDF: 上傳 PDF, it opens at the page reached so far.
    const chooser = p.waitForEvent('filechooser');
    await panel(p).getByRole('button', {name:'上傳 PDF', exact:true}).click();
    await (await chooser).setFiles(newer);
    await p.waitForFunction(() => document.querySelector('.circuit-pdf-version-button > span')?.textContent.trim() === '11/09 版');
    await onPage(p, 4); await rendered(p);
    check('上傳 PDF adds the next dated version and keeps the page reached');

    // --- 線路 Review shows one drawing (comparing versions is AI 比對). A new problem framed on the older date's page 5,
    //     then its fix framed in 改善追蹤 on the newer date.
    assert.equal(await panel(p).getByRole('combobox', {name:'對照較早的 PDF 版本', exact:true}).count(), 0, 'no second comparison outside AI 比對');
    await dialog(p).getByRole('button', {name:'新增問題', exact:true}).click();
    await openVersions(p);
    await panel(p).getByRole('button', {name:'開啟 11/07 版 第1天 Vera_SCH_20261108.pdf', exact:true}).click(); await rendered(p);
    await panel(p).getByLabel('目前頁碼', {exact:true}).fill('5'); await panel(p).getByLabel('目前頁碼', {exact:true}).press('Enter'); await onPage(p, 5); await rendered(p);
    await frame(p, 0);
    await panel(p).getByRole('button', {name:'加到問題截圖', exact:true}).click();
    await imageCount(p, 'before', 1); await saved(p);
    await frame(p, 0, [100 / 1190, 80 / 842], [300 / 1190, 160 / 842]);
    await panel(p).getByRole('button', {name:'加到問題截圖', exact:true}).click();
    await imageCount(p, 'before', 2); await saved(p);
    await panel(p).getByRole('group', {name:'本頁的問題'}).getByRole('button', {name:'#002', exact:true}).waitFor();
    await dialog(p).getByRole('tab', {name:/^改善追蹤/}).click();
    await panel(p).waitFor({state:'hidden'});
    await dialog(p).getByRole('button', {name:'從圖面截圖', exact:true}).click();
    await panel(p).waitFor();
    await openVersions(p);
    await panel(p).getByRole('button', {name:'開啟 11/09 版 Vera_SCH_20261109.pdf', exact:true}).click(); await rendered(p);
    await panel(p).getByLabel('目前頁碼', {exact:true}).fill('5'); await panel(p).getByLabel('目前頁碼', {exact:true}).press('Enter'); await onPage(p, 5); await rendered(p);
    assert.equal(await panel(p).getByRole('button', {name:'看完，下一頁', exact:true}).count(), 0, '改善追蹤 does not walk the pages');
    await frame(p, 0);
    await panel(p).getByRole('button', {name:'加到改好後截圖', exact:true}).click();
    await imageCount(p, 'after', 1); await saved(p);
    state = await stateOf(origin);
    const second = state.items.find(row => row.number === 2);
    assert.ok(second, 'the second change exists'); assert.equal(second.content.page, '5');
    assert.deepEqual(second.content.images.map(image => [image.side, image.source.date, image.source.page]), [['before', '2026-11-07', 5], ['before', '2026-11-07', 5], ['after', '2026-11-09', 5]]);
    await p.screenshot({path:path.join(evidence, '2-track-frame-1440.png')});
    await dialog(p).getByRole('tab', {name:/^線路 Review/}).click(); await panel(p).waitFor(); await rendered(p);
    check('one drawing in 線路 Review; 加到問題截圖 twice on the 11/07 page, then 改善追蹤 opens the drawing on request and 加到改好後截圖 from 11/09');

    // --- Progress: finish two pages, undo one.
    await panel(p).getByRole('button', {name:'看完，下一頁', exact:true}).click(); await onPage(p, 6);
    await panel(p).getByRole('button', {name:'看完，下一頁', exact:true}).click(); await onPage(p, 7);
    await panel(p).getByRole('button', {name:'上一頁', exact:true}).click(); await onPage(p, 6);
    const seen = panel(p).getByRole('button', {name:'已看過', exact:true}).first();
    assert.equal(await seen.getAttribute('aria-pressed'), 'true', 'a page marked 看過 shows 已看過');
    await seen.click();
    await panel(p).getByRole('button', {name:'看完，下一頁', exact:true}).first().waitFor();
    assert.equal(await panel(p).locator('[data-strip-page="5"]').getAttribute('data-state'), 'here');
    assert.equal(await panel(p).locator('[data-strip-page="6"]').getAttribute('data-state'), 'none');
    await eventually(async () => { const pages = (await registryOf(origin)).pages; return pages[5]?.checked === true && pages[6]?.checked === false; }, 'page marks are saved');
    check('看完，下一頁 marks pages and turns; 本頁看過 can be undone; the overview shows it');

    // --- Tomorrow: reopening continues on the newest PDF at the page this person reached.
    await panel(p).locator('.circuit-pdf-stage').focus(); await p.keyboard.press('ArrowRight'); await onPage(p, 7);
    await eventually(async () => (await registryOf(origin)).positions['00000000-0000-4000-8000-000000000001']?.page === 7, 'the reading position is saved');
    await a.open();
    await rendered(p); await onPage(p, 7);
    assert.equal(await versionLabel(p), '11/09 版');
    assert.equal(await panel(p).locator('[data-strip-page="5"]').getAttribute('data-state'), 'here');
    check('reopening continues on the newest PDF at page 7 with the marks shown');

    // --- Two editors finishing pages at the same moment keep both marks.
    const b = await createPage(browser, origin, 'B'); sessions.push(b);
    await rendered(b.page);
    assert.equal(await pageNumber(b.page), '1', 'a colleague who has not read yet starts at the first page nobody went through');
    await panel(p).getByLabel('目前頁碼', {exact:true}).fill('8'); await panel(p).getByLabel('目前頁碼', {exact:true}).press('Enter'); await onPage(p, 8);
    await control(origin, {action:'pdf_write_delay', ms:400});
    await Promise.all([panel(p).getByRole('button', {name:'看完，下一頁', exact:true}).click(), panel(b.page).getByRole('button', {name:'看完，下一頁', exact:true}).click()]);
    await eventually(async () => { const pages = (await registryOf(origin)).pages; return pages[1]?.checked && pages[8]?.checked && pages[5]?.checked; }, 'both editors\' marks are stored', 15000);
    await control(origin, {action:'pdf_write_delay', ms:0});
    report.pdfConflicts = (await stateOf(origin)).pdfConflicts;
    check(`two editors finishing pages at once keep both marks (${report.pdfConflicts} overlapping save(s) retried)`);

    // --- A viewer can read and turn pages but is offered nothing that would be refused.
    const viewer = await createPage(browser, origin, 'view'); sessions.push(viewer);
    await rendered(viewer.page);
    assert.equal(await panel(viewer.page).getByRole('button', {name:'上傳 PDF', exact:true}).count(), 0);
    assert.equal(await panel(viewer.page).getByRole('button', {name:'看完，下一頁', exact:true}).count(), 0);
    await frame(viewer.page);
    assert.match(await panel(viewer.page).locator('.circuit-pdf-actions-target').innerText(), /目前為檢視權限，無法加入截圖/);
    assert.equal(await panel(viewer.page).getByRole('button', {name:'加到問題截圖', exact:true}).isDisabled(), true);
    check('viewer: reads PDFs, no upload or progress controls, framing explains why it cannot add');

    // --- A PDF over 50 MB opens on this computer only; a colleague opens it from the same file.
    const objectsBefore = (await stateOf(origin)).pdfs.length;
    await panel(p).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(large);
    await p.waitForFunction(() => document.querySelector('.circuit-pdf-version-button > span')?.textContent.trim() === '11/10 版', null, {timeout:60000});
    await rendered(p);
    assert.match(await panel(p).locator('.circuit-pdf-message').innerText(), /50 MB/);
    registry = await registryOf(origin);
    const big = registry.documents.find(row => row.date === '2026-11-10');
    assert.equal(big.localOnly, true); assert.equal(big.path, ''); assert.equal((await stateOf(origin)).pdfs.length, objectsBefore, 'nothing over the limit is sent to the server');
    await b.open();
    await panel(b.page).getByRole('button', {name:'選擇 PDF', exact:true}).click();
    await panel(b.page).getByRole('button', {name:/^開啟 11\/10 版/}).click();
    await panel(b.page).getByRole('button', {name:'選擇檔案開啟', exact:true}).waitFor();
    await panel(b.page).locator('input[aria-label="選擇本機 PDF 原檔"]').setInputFiles(large);
    await rendered(b.page);
    check('a 51 MB PDF opens locally without uploading; a colleague is asked for the file and opens it');

    // --- Archiving a version: it leaves the main list while its original and pictures stay.
    // One place to delete: the PDF's row in the version list, right above where it can be restored.
    await openVersions(p);
    await panel(p).getByRole('button', {name:'刪除 PDF：Vera_SCH_20261108.pdf', exact:true}).click();
    await panel(p).getByRole('button', {name:'確認刪除 Vera_SCH_20261108.pdf', exact:true}).click();
    await eventually(async () => (await registryOf(origin)).documents.find(row => row.date === '2026-11-07')?.removedAt, 'the version is marked removed');
    await eventually(async () => (await stateOf(origin)).pdfs.every(name => !name.includes(big.id)) && (await stateOf(origin)).pdfs.length === objectsBefore, 'archiving keeps the original PDF file');
    await p.keyboard.press('Escape');
    await dialog(p).getByRole('button', {name:'展開清單', exact:true}).click();
    await dialog(p).getByTestId('circuit-change-item').filter({hasText:'#002'}).click();
    await imageCount(p, 'before', 2);
    await dialog(p).locator('.circuit-image-column[data-side="before"]').getByRole('button', {name:/到 PDF 第 5 頁（2026-11-07）/}).click();
    await dialog(p).getByRole('alert').filter({hasText:'已從 PDF 清單刪除'}).waitFor();
    assert.equal((await stateOf(origin)).items.find(row => row.number === 2).content.images.filter(image => image.side === 'before').length, 2);
    check('archiving a version: hidden from the main list, its original and pictures kept, and P5 explains where it went');

    // --- 刪除 in the version list: it asks first, Escape or 取消 keep the PDF, 刪除 hides it, and it can be restored.
    const shownName = async () => (await panel(p).getByRole('button', {name:'選擇 PDF', exact:true}).getAttribute('title')).split(' · ')[0];
    const doomed = await shownName();
    const deleteButton = panel(p).getByRole('button', {name:'刪除 PDF：' + doomed, exact:true});
    await openVersions(p); await deleteButton.click();
    const confirmBar = panel(p).getByRole('group', {name:'確認刪除 PDF'});
    assert.ok((await confirmBar.innerText()).includes(doomed), 'the confirmation names the PDF');
    await confirmBar.getByRole('button', {name:'取消', exact:true}).click();
    await confirmBar.waitFor({state:'hidden'});
    await deleteButton.click(); await confirmBar.waitFor();
    await p.keyboard.press('Escape'); await confirmBar.waitFor({state:'hidden'});
    assert.equal(await dialog(p).isVisible(), true, 'Escape cancels the deletion, not the window');
    assert.ok(!(await registryOf(origin)).documents.find(row => row.name === doomed)?.removedAt, 'cancelling deletes nothing');
    await openVersions(p); await deleteButton.click();
    await confirmBar.getByRole('button', {name:'確認刪除 ' + doomed, exact:true}).click();
    await eventually(async () => (await registryOf(origin)).documents.find(row => row.name === doomed)?.removedAt, 'the PDF is deleted from the list');
    await openVersions(p);
    await panel(p).getByRole('button', {name:/已刪除的 PDF/}).click();
    await panel(p).getByRole('button', {name:'還原 PDF：' + doomed, exact:true}).click();
    await eventually(async () => !(await registryOf(origin)).documents.find(row => row.name === doomed)?.removedAt, 'the deleted PDF is restored');
    await p.keyboard.press('Escape');
    check('刪除 in the version list: named confirmation, 取消 and Escape keep the PDF, 刪除 removes it, 還原 brings it back');

    // --- The picture's page button from a version that is still there (in 改善追蹤 it opens the drawing there), and closing it.
    await dialog(p).getByRole('tab', {name:/^改善追蹤/}).click();
    await dialog(p).locator('.circuit-image-column[data-side="after"]').getByRole('button', {name:/到 PDF 第 5 頁（2026-11-09）/}).click();
    await panel(p).waitFor();
    await onPage(p, 5);
    assert.equal(await versionLabel(p), '11/09 版');
    await dialog(p).getByRole('tab', {name:/^改善追蹤/}).click();
    await panel(p).waitFor({state:'hidden'});
    assert.equal(await dialog(p).locator('.circuit-workspace').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), 2, 'without the PDF the dialog is list | form as before');
    await dialog(p).getByRole('tab', {name:/^線路 Review/}).click();
    await panel(p).waitFor();
    check('P5 opens the picture\'s page; 改善追蹤 shows list | form without the drawing and 線路 Review brings it back');

    // --- Phone: the PDF is a pane of its own, framing and finishing are within thumb reach.
    const phone = await createPage(browser, origin, 'A', 390, 844); sessions.push(phone);
    const q = phone.page;
    await q.waitForFunction(()=>{const list=document.querySelector('[data-testid="circuit-changes-dialog"] .circuit-item-list');return list&&list.getAttribute('aria-busy')!=='true';});await q.waitForTimeout(300);
    await dialog(q).getByRole('button', {name:'看圖面', exact:true}).tap();
    // This browser has no copy of the 51 MB PDF last opened on the laptop, so it offers the file picker; the phone switches to 11/09.
    await panel(q).getByRole('button', {name:'選擇 PDF', exact:true}).tap();
    await panel(q).getByRole('button', {name:'開啟 11/09 版 Vera_SCH_20261109.pdf', exact:true}).tap();
    await rendered(q);
    assert.equal(await dialog(q).locator('.circuit-detail').isVisible(), false, 'one screen at a time on a phone');
    assert.equal(await dialog(q).getByRole('tab').count(), 0, 'the drawing shows its own actions instead of the four tabs');
    const bar = panel(q).locator('.circuit-pdf-phone-bar');
    const barBox = await bar.boundingBox();
    assert.ok(barBox && barBox.y + barBox.height <= 844 + 1, 'the action row is on screen');
    const words = await bar.locator('.circuit-pdf-phone-row > button').evaluateAll(nodes => nodes.map(node => ({text:node.innerText.trim(), height:node.getBoundingClientRect().height})));
    assert.ok(words.length >= 3 && words.every(button => button.text && button.height >= 48), 'every action is a 48px button with its word: ' + JSON.stringify(words));
    // Opened from the list, a framed area becomes a new problem on the spot: no trip back to a form.
    const itemsBefore = (await stateOf(origin)).items.length;
    await bar.getByRole('button', {name:'截圖', exact:true}).tap();
    assert.deepEqual(await bar.locator('.circuit-pdf-phone-row > button').evaluateAll(nodes => nodes.map(node => node.innerText.trim())), ['取消截圖'], 'while framing the row offers only the way out');
    await frame(q);
    const actionsBox = await panel(q).getByRole('group', {name:'加入截圖'}).boundingBox();
    assert.ok(actionsBox.y + actionsBox.height <= 844 + 1, 'the title field and its buttons are on screen');
    await bar.getByRole('button', {name:'記下問題', exact:true}).tap();
    await bar.getByRole('alert').waitFor();
    assert.equal((await stateOf(origin)).items.length, itemsBefore, 'without a title nothing is recorded, and the row says so');
    await bar.getByRole('textbox', {name:'新問題的標題', exact:true}).fill('QA 手機看圖時記下');
    await bar.getByRole('button', {name:'記下問題', exact:true}).tap();
    await bar.locator('.circuit-pdf-phone-note').waitFor();
    const recorded = (await stateOf(origin)).items.find(item => item.content.title === 'QA 手機看圖時記下');
    assert.ok(recorded && recorded.content.images.length === 1 && recorded.content.images[0].side === 'before' && recorded.content.images[0].source?.page === Number(recorded.content.page), 'the new problem has its title, the screenshot as 問題截圖 and the page: ' + JSON.stringify(recorded?.content));
    assert.ok(await panel(q).isVisible(), 'the drawing stays on screen to keep reading');
    assert.equal(await q.evaluate(() => document.documentElement.scrollWidth), 390, 'no sideways page scroll');
    await q.screenshot({path:path.join(evidence, '3-phone-390.png')});
    // 本頁問題 opens that problem on top of the drawing; the way back returns to the page.
    await panel(q).getByRole('group', {name:'本頁的問題'}).getByRole('button').last().tap();
    await dialog(q).locator('.circuit-detail').waitFor();
    assert.equal(await dialog(q).getByRole('textbox', {name:'標題', exact:true}).inputValue(), 'QA 手機看圖時記下');
    await dialog(q).getByRole('button', {name:'返回圖面', exact:true}).tap();
    await rendered(q);
    await dialog(q).getByRole('button', {name:'返回問題清單', exact:true}).tap();
    // From a problem, a framed area is added to that problem.
    await dialog(q).getByTestId('circuit-change-item').filter({hasText:'QA 手機看圖時記下'}).tap();
    await dialog(q).getByRole('button', {name:'從圖面截圖', exact:true}).tap();
    await rendered(q);
    await bar.getByRole('button', {name:'截圖', exact:true}).tap();
    await frame(q, 0, [700 / 1190, 500 / 842], [900 / 1190, 620 / 842]);
    await bar.getByRole('button', {name:'加到問題截圖', exact:true}).tap();
    await bar.locator('.circuit-pdf-phone-note').waitFor();
    assert.equal((await stateOf(origin)).items.find(item => item.content.title === 'QA 手機看圖時記下').content.images.length, 2);
    await dialog(q).getByRole('button', {name:'返回問題', exact:true}).tap();
    await dialog(q).locator('.circuit-detail').waitFor();
    check('phone 390: drawing alone with one worded action row, a framed area recorded as a new problem on the spot, 本頁問題 and back, framing into an open problem');

    for (const session of sessions) assert.deepEqual(session.errors, [], 'no page errors');
    report.result = 'passed';
    console.log('Circuit change PDF workflow passed: ' + report.checks.length + ' checks');
  } catch (error) {
    report.result = 'failed'; report.failure = String(error.stack || error);
    for (const [index, session] of sessions.entries()) await session.page.screenshot({path:path.join(evidence, `failure-${index}.png`)}).catch(() => {});
    console.error(error); process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(evidence, 'pdf-report.json'), JSON.stringify(report, null, 2));
    fs.rmSync(large, {force:true});
    for (const session of sessions) await session.context.close().catch(() => {});
    await browser?.close(); await server?.close(); fixture.close();
  }
})();
