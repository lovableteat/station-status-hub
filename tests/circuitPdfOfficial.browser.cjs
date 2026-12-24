// Official PDF pinning, retained revisions and mouse page-map dragging in the real workspace, with isolated persistence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { jsPDF } = require('jspdf');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const { createCircuitChangesServer } = require('./support/circuitChangesServer.cjs');
const { verifyCrossTemplate } = require('./support/circuitPdfCrossTemplateFixture.cjs');
const evidence = path.resolve(process.env.CIRCUIT_OFFICIAL_EVIDENCE_DIR || '../circuit-official-evidence');
const dialog = page => page.getByTestId('circuit-changes-dialog');
const panel = page => page.getByTestId('circuit-pdf-panel');

function schematic(label) {
  const pdf = new jsPDF({ unit: 'pt', format: [1190, 842], orientation: 'landscape' });
  for (let page = 1; page <= 500; page++) {
    if (page > 1) pdf.addPage([1190, 842], 'landscape');
    pdf.setFontSize(20); pdf.text(`${label} - page ${page}`, 60, 60);
    let sheet = page;
    if (label.startsWith('WORKING')) {
      if (page === 1 || page === 493) sheet = 494 - page;
      if (page === 300) sheet = 900; // An unrelated new sheet must remain unmatched.
    }
    pdf.setFontSize(11); pdf.rect(100, 150, 90, 50); pdf.text(`R${2300 + sheet}`, 110, 170); pdf.line(190, 175, 400, 175); pdf.text(`P12V_EN_${sheet}`, 250, 165);
  }
  return Buffer.from(pdf.output('arraybuffer'));
}
async function eventually(read, message, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await read()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(message);
}
async function rendered(page) {
  await page.waitForFunction(() => { const pages = [...document.querySelectorAll('.circuit-pdf-surface')]; return pages.length > 0 && pages.every(node => node.dataset.rendering === 'false'); });
}
const versionManagerFor = page => panel(page).getByRole('group', { name: 'PDF 清單（依圖面日期）' });
async function headerFits(page, width) {
  await page.waitForFunction(() => {
    const frame = document.querySelector('[data-testid="circuit-changes-dialog"]')?.getBoundingClientRect();
    const actions = document.querySelector('.circuit-header-actions')?.getBoundingClientRect();
    return frame && actions && Math.abs(frame.width - (innerWidth - (innerWidth >= 1024 ? 34 : 0))) <= 1 && frame.left >= 0 && frame.right <= innerWidth + 1 && actions.left >= 0 && actions.right <= innerWidth + 1;
  }, undefined, { timeout: 3000 });
  const geometry = await dialog(page).locator('.circuit-header-actions').evaluate(node => {
    const r = node.getBoundingClientRect();
    return { left: r.left, right: r.right, overflow: node.scrollWidth - node.clientWidth, buttons: [...node.querySelectorAll('button')].map(button => { const b = button.getBoundingClientRect(); return { label: button.getAttribute('aria-label'), top: b.top, left: b.left, right: b.right, height: b.height }; }), labels: [...node.querySelectorAll('button')].map(button => button.getAttribute('aria-label')) };
  });
  // 匯出問題清單 is shown where there is a problem list (線路 Review, 改善追蹤), not in AI 比對 or 官方版本. On a phone it is inside 更多.
  const listTask = await dialog(page).locator('.circuit-task[aria-selected="true"]').evaluate(node => ['review', 'track'].includes(node.dataset.task));
  assert.deepEqual(geometry.labels, listTask && width >= 1024 ? ['匯出問題清單', '更多', '關閉線路修改'] : ['更多', '關閉線路修改']);
  if (width >= 1024) {
    const tasks = await dialog(page).locator('.circuit-tasks').boundingBox();
    assert.ok(tasks && tasks.x >= 0 && tasks.x + tasks.width <= width + 1, 'the four task tabs fit: ' + JSON.stringify(tasks));
  } else {
    // Phone, in the drawing: the top bar is one row with a worded way back, and the drawing's own actions replace the tabs.
    const header = await dialog(page).locator('.circuit-header').boundingBox();
    assert.ok(header && header.height <= 60, 'the phone top bar is one row: ' + JSON.stringify(header));
    assert.ok((await dialog(page).getByRole('button', { name: /^返回/ }).innerText()).trim().length >= 2, 'the way back carries its word');
    assert.equal(await dialog(page).getByRole('tab').count(), 0, 'a pushed screen does not stack the tabs under its own actions');
  }
  assert.ok(geometry.left >= 0 && geometry.right <= width + 1 && geometry.overflow <= 1, JSON.stringify(geometry));
  assert.ok(geometry.buttons.every(button => Math.abs(button.top - geometry.buttons[0].top) <= 1 && button.height >= (width < 1024 ? 44 : 40)), JSON.stringify(geometry));
  assert.equal(await panel(page).locator('.circuit-pdf-official').count(), 0, 'The baseline banner no longer takes a PDF row');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

async function managerFits(page, label) {
  const bounds = await panel(page).locator('.circuit-pdf-version-list').evaluate(node => {
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; };
    const body = node.querySelector('.circuit-pdf-version-body');
    return { manager: rect(node), pdf: rect(node.closest('.circuit-pdf-panel')), body: rect(body), overflow: node.scrollWidth - node.clientWidth, ownScroll: getComputedStyle(body).overflowY };
  });
  assert.ok(bounds.manager.x >= bounds.pdf.x - 1 && bounds.manager.right <= bounds.pdf.right + 1 && bounds.manager.y >= bounds.pdf.y - 1 && bounds.manager.bottom <= bounds.pdf.bottom + 1, label + ': ' + JSON.stringify(bounds));
  assert.ok(bounds.body.bottom <= bounds.manager.bottom + 1 && bounds.overflow <= 1, label + ' controls must stay inside the manager');
  assert.equal(bounds.ownScroll, 'auto');
  return bounds;
}

(async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const files = ['Official_20261101.pdf', 'Working_20261108.pdf', 'Working_20261109.pdf'].map(name => path.join(evidence, name));
  const crossTemplateOnly = process.argv.includes('--cross-template');
  if (!crossTemplateOnly) files.forEach((filename, index) => fs.writeFileSync(filename, schematic(index ? `WORKING ${index}` : 'OFFICIAL')));
  const fixture = createCircuitChangesServer(), report = { result: 'running', checks: [] };
  const at = '2026-11-09T00:00:00.000Z';
  for (const [id, title] of [['qa-group-a', 'QA 修改組 A'], ['qa-group-b', 'QA 修改組 B']]) fixture.state.sets.set(id, { id, seriesId: 'series:qa', workspaceId: 'bom:qa-board:v2:qa0002', projectId: 'qa-project', title, fromLabel: 'V1', toLabel: 'V2', createdAt: at, updatedAt: at, createdBy: '00000000-0000-4000-8000-000000000001' });
  const materialMock = path.resolve('tests/support/materialWorkspaceMock.js');
  const { createServer } = await import('vite');
  let server, browser;
  const contexts = [];
  try {
    server = await createServer({ configFile: false, root: process.cwd(), cacheDir: path.join(evidence, 'vite-cache'), resolve: { alias: [
      { find: /^@\/(components\/auth\/UserContext|hooks\/usePermissions|components\/test-projects\/TestProjectProvider)$/, replacement: materialMock },
      { find: '@/integrations/supabase/client', replacement: path.resolve('tests/support/circuitChangesSupabaseMock.js') },
      { find: /^\.\/(materialBomStorage|useMaterialBomPresence|materialRequestAudit)$/, replacement: materialMock },
      { find: '@', replacement: path.resolve('src') },
    ] }, worker: { format: 'es' }, optimizeDeps: { entries: ['tests/support/circuitChangesFixture.jsx'], include: ['react/jsx-dev-runtime', 'exceljs', 'pdfjs-dist'] }, server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [process.cwd(), evidence, fs.realpathSync('node_modules')] } }, plugins: [
      { name: 'official-pdf-storage', enforce: 'pre', resolveId(source, importer) { if (!importer?.replaceAll('\\', '/').includes('/circuit-changes/')) return; if (source === './storage') return path.resolve('tests/support/circuitChangesStorageMock.js'); if (source === './pdfStorage') return path.resolve('tests/support/circuitChangesPdfStorageMock.js'); if (source === './officialPdfStorage') return path.resolve('tests/support/circuitPdfOfficialMock.js'); } },
      { name: 'official-pdf-http', configureServer(vite) { vite.middlewares.use(fixture.middleware); vite.middlewares.use((req, res, next) => { if (req.url?.split('?')[0] !== '/') return next(); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/support/circuitChangesFixture.jsx"></script></html>'); }); } },
    ] });
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ channel: process.env.CI ? 'chromium' : 'chrome' });
    const registry = () => fixture.state.pdfRegistries.get('series:qa');
    const open = async (width, account = 'A') => {
      const context = await browser.newContext({ viewport: { width, height: 884 }, hasTouch: true, isMobile: width < 1024, reducedMotion: 'reduce', locale: 'zh-TW' }); contexts.push(context);
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(25000);
      await page.goto(origin + '/?qaMainRows&qaPages&qaUser=' + account); await page.getByTestId('material-table-card').waitFor();
      if (width < 1024) await page.getByRole('button', { name: '排序與工具', exact: true }).click();
      await page.getByTestId('material-circuit-changes').filter({ visible: true }).click(); await dialog(page).waitFor();
      if (width < 1024) { await page.waitForFunction(()=>{const list=document.querySelector('[data-testid="circuit-changes-dialog"] .circuit-item-list');return list&&list.getAttribute('aria-busy')!=='true';});await page.waitForTimeout(300); await dialog(page).getByRole('button', { name: '看圖面', exact: true }).filter({ visible: true }).first().click(); }
      return { page, errors };
    };
    const desktop = await open(1440), page = desktop.page;
    if (crossTemplateOnly) {
      await verifyCrossTemplate(page, panel, dialog, rendered, evidence, () => fixture.state.pdfWrites);
      assert.deepEqual(desktop.errors, []);
      report.result = 'passed'; report.checks.push(
        'separately formatted, renumbered and reordered 3-of-8 extract maps to 7, 2, 5, including a repeated title with distinct circuit content',
        'desktop and 390px Chromium: both sheet titles, printed and PDF page numbers and all five missing sheets in the downloaded workbook',
        'both downloaded workbooks include 11 physical-page evidence rows with source titles, printed page totals and bounded circuit clues; neither package includes PDF data, embedded media or signed storage links',
        'sampled preview preserves 3,1 ordering without changing the drawing page or writing the PDF registry',
        'swapped DDR channels paired across file positions; title/circuit conflicts, reused printed number, unresolved repeated title and shared regulator across unrelated interfaces held for review',
      );
      console.log(JSON.stringify(report)); return;
    }
    const versionManager = () => panel(page).getByRole('group', { name: 'PDF 清單（依圖面日期）' });
    await dialog(page).getByRole('tab', { name: /^官方版本/ }).click();
    await dialog(page).getByTestId('circuit-official-versions').getByText('還沒有設定', { exact: true }).waitFor();
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    await panel(page).waitFor();
    await panel(page).getByRole('region', { name: 'AI 比對怎麼用', exact: true }).waitFor();
    assert.equal(await panel(page).getByRole('button', { name: '上傳 PDF', exact: true }).count(), 1, 'with no PDF yet AI 比對 offers upload');
    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click();
    report.checks.push('官方版本 has its own page that says when none is set; AI 比對 waits for a PDF');
    await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(files[0]); await rendered(page);
    assert.ok(!fixture.state.pdfOfficials.get('series:qa'), 'Uploading a PDF must not silently designate an official baseline');
    const baselineId = registry().documents[0].id;
    // The official version is set on its own page only; the version list just shows it.
    await dialog(page).getByRole('tab', { name: /^官方版本/ }).click();
    // 2026-11-23: every PDF is a row of 官方版本／自己畫的版本 with its own 設為官方版本; no separate chooser.
    await dialog(page).getByRole('button', { name: '設為官方版本：Official_20261101.pdf', exact: true }).click();
    assert.ok(!fixture.state.pdfOfficials.get('series:qa'), 'The confirmation must show before changing the shared pointer');
    await dialog(page).getByRole('button', { name: '確定更換', exact: true }).click();
    await eventually(() => fixture.state.pdfOfficials.get('series:qa')?.documentId === baselineId, 'The explicit pin must persist separately from the version registry');
    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await rendered(page);
    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    assert.equal(await panel(page).getByRole('button', { name: /^設為官方版本：|^刪除 PDF：/ }).count(), 0, 'The version list has no second way to set the official version or delete');
    const baselineSnapshot = structuredClone(fixture.state.pdfOfficials.get('series:qa').document);
    assert.equal(baselineSnapshot.name, 'Official_20261101.pdf');
    assert.match(await panel(page).locator('.circuit-pdf-baseline-section').innerText(), /Official_20261101\.pdf/);
    assert.equal(await panel(page).getByRole('button', { name: '刪除 PDF：Official_20261101.pdf', exact: true }).count(), 0, 'The official original cannot be deleted');
    const manager = panel(page).getByRole('group', { name: 'PDF 清單（依圖面日期）' });
    await manager.getByText('沒有其他 PDF', { exact: true }).waitFor();
    assert.equal(await manager.locator('.circuit-pdf-baseline-section input').count(), 0, 'A fixed baseline is a readable summary, not disabled input fields');
    assert.equal(await manager.locator('.circuit-pdf-working-section li').count(), 0, 'The official baseline must not be duplicated among working versions');
    await managerFits(page, 'desktop empty working versions');
    await page.screenshot({ path: path.join(evidence, 'manager-official-only-1440.png') });
    await manager.getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    await manager.waitFor({ state: 'hidden' });
    assert.ok(await dialog(page).isVisible(), 'Closing the manager must retain the workspace');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '選擇 PDF');
    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await page.keyboard.press('Escape');
    await manager.waitFor({ state: 'hidden' });
    assert.ok(await dialog(page).isVisible());
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '選擇 PDF');
    report.checks.push('first upload is not silently official; explicit official baseline persists');

    for (const file of files.slice(1)) {
      if (file === files[1]) {
        const chooser = page.waitForEvent('filechooser');
        await panel(page).getByRole('button', { name: '上傳 PDF', exact: true }).click();
        await (await chooser).setFiles(file);
      } else await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(file);
      await rendered(page);
      await eventually(() => registry().documents.some(row => row.name === path.basename(file)), 'Every working PDF must append to history');
      assert.equal(fixture.state.pdfOfficials.get('series:qa').documentId, baselineId);
      // AI 比對 shows the official version beside the new one; 線路 Review shows the drawing alone.
      await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
      await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').waitFor();
      assert.match(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').getAttribute('aria-label'), /Official_20261101\.pdf/);
      // The uploaded working file moved its first drawing to/from page 493. A same-number fallback would compare the wrong sheet.
      // The sheets are paired by what is on them once both files have been read, a moment after the first sheet is drawn.
      await page.waitForFunction(() => document.querySelector('[data-testid="circuit-pdf-panel"] input[aria-label="基準版頁碼"]')?.value === '493', null, { timeout: 30000 }).catch(() => {});
      assert.equal(await panel(page).getByLabel('基準版頁碼', { exact: true }).inputValue(), '493');
      await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click();
      await panel(page).locator('.circuit-pdf-page[data-pane="compare"]').waitFor({ state: 'detached' });
    }
    assert.equal(registry().documents.length, 3); assert.equal(fixture.state.pdfs.size, 3, 'No older original file may be overwritten or deleted');
    report.checks.push('two newer working revisions retain the same official pointer and all three original PDFs');

    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    assert.equal(await manager.locator('.circuit-pdf-working-section li').count(), 2);
    assert.equal(await manager.getByLabel('Working_20261109.pdf 的備註', { exact: true }).count(), 0, 'Metadata editors stay hidden until explicitly opened');
    await manager.getByRole('button', { name: '改日期與備註：Working_20261109.pdf', exact: true }).click();
    await manager.getByLabel('Working_20261109.pdf 的備註', { exact: true }).fill('訊號修正'); await page.keyboard.press('Tab');
    await manager.getByLabel('Working_20261109.pdf 的圖面日期', { exact: true }).fill('2026-11-10'); await page.keyboard.press('Tab');
    await eventually(() => { const row = registry().documents.find(row => row.name === 'Working_20261109.pdf'); return row.label === '訊號修正' && row.date === '2026-11-10'; }, 'Version metadata keeps the existing save timing');
    await managerFits(page, 'desktop metadata editing');
    await page.screenshot({ path: path.join(evidence, 'manager-working-edit-1440.png') });
    await manager.getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await manager.getByRole('button', { name: '改日期與備註：Working_20261109.pdf', exact: true }).click();
    assert.equal(await manager.getByLabel('Working_20261109.pdf 的備註', { exact: true }).inputValue(), '訊號修正');
    assert.equal(await manager.getByLabel('Working_20261109.pdf 的圖面日期', { exact: true }).inputValue(), '2026-11-10');
    await page.keyboard.press('Escape');
    report.checks.push('manager separates baseline and working versions; metadata editing is explicit and persists across closing/reopening');

    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await panel(page).getByRole('button', { name: '刪除 PDF：Working_20261108.pdf', exact: true }).click();
    await panel(page).getByRole('button', { name: '確認刪除 Working_20261108.pdf', exact: true }).click();
    if (!(await manager.isVisible())) await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await eventually(() => registry().documents.find(row => row.name === 'Working_20261108.pdf')?.removedAt, 'Archiving must persist without deleting the original');
    assert.equal(fixture.state.pdfs.size, 3);
    await panel(page).getByRole('button', { name: /已刪除的 PDF/ }).click();
    await panel(page).getByRole('button', { name: '還原 PDF：Working_20261108.pdf', exact: true }).click();
    await eventually(() => !registry().documents.find(row => row.name === 'Working_20261108.pdf')?.removedAt, 'An archived working PDF must be restorable');
    assert.equal(fixture.state.pdfs.size, 3); assert.equal(fixture.state.pdfOfficials.get('series:qa').documentId, baselineId);
    await page.keyboard.press('Escape');
    report.checks.push('official original cannot be archived; working version archive and restore preserve originals and baseline');

    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').waitFor();
    await panel(page).getByLabel('目前頁碼', { exact: true }).fill('5'); await panel(page).getByLabel('目前頁碼', { exact: true }).press('Enter'); await rendered(page);
    // The baseline page is typed where it is shown; from this page on the pages pair that way, earlier pages stay.
    const basePage = panel(page).getByLabel('基準版頁碼', { exact: true });
    await basePage.fill('6'); await basePage.press('Enter'); await rendered(page);
    assert.equal(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').getAttribute('aria-label'), 'Official_20261101.pdf 第 6 頁');
    await panel(page).getByRole('button', { name: '改回自動對齊', exact: true }).waitFor();
    await panel(page).getByLabel('目前頁碼', { exact: true }).fill('4'); await panel(page).getByLabel('目前頁碼', { exact: true }).press('Enter'); await rendered(page);
    assert.equal(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').getAttribute('aria-label'), 'Official_20261101.pdf 第 4 頁', 'Pages before the pinned page keep their own match');
    await panel(page).getByLabel('目前頁碼', { exact: true }).fill('5'); await panel(page).getByLabel('目前頁碼', { exact: true }).press('Enter'); await rendered(page);
    report.checks.push('official comparison supports an explicitly matched page from that page on, without moving earlier pages');

    // The overview is a slider: drag the white marker, read the label, release to open that page.
    const strip = panel(page).locator('.circuit-pdf-strip'), box = await strip.boundingBox();
    assert.ok(await strip.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'All 500 pages fit the row; nothing to scroll');
    const marker = await strip.locator('[data-current]').boundingBox();
    await page.mouse.move(marker.x + marker.width / 2, marker.y + marker.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width * .6, box.y + box.height / 2, { steps: 10 });
    const scrubbed = /第 (\d+) 頁/.exec(await strip.locator('.circuit-pdf-strip-label').innerText())[1];
    // The drawing follows while the button is still held.
    await page.waitForFunction(value => document.querySelector('input[aria-label="目前頁碼"]').value === value, scrubbed);
    await page.mouse.up();
    assert.ok(Number(scrubbed) > 250, 'Dragging the marker moves through the pages: ' + scrubbed);
    // 500 pages are ~1px each: hovering shows which page a click opens, and the click opens exactly that page.
    // The tools beside the strip change with the page and squeeze it for a moment after the drag (649px, 658px, 649px
    // measured): the label is read once the strip has stopped moving, so that the page it names is still the page under
    // the pointer when the button goes down. Read while it moved, the click opened the page next to it and the wait below
    // never ended (2026-12-04, two runs in a row).
    await strip.evaluate(node => new Promise(resolve => {
      let last = '', same = 0;
      const look = () => { const rect = node.getBoundingClientRect(), now = rect.x + ':' + rect.width; same = now === last ? same + 1 : 0; last = now; if (same >= 12) resolve(); else requestAnimationFrame(look); };
      look();
    }));
    const still = await strip.boundingBox();
    await page.mouse.move(still.x + still.width * .2, still.y + still.height / 2);
    // The label follows the pointer on the next paint: read it once it shows the page under the pointer, never the one the
    // marker was just dragged to (read stale, the click below then waited for the wrong page; 2026-12-02).
    await page.waitForFunction(dragged => { const label = document.querySelector('[data-testid="circuit-pdf-panel"] .circuit-pdf-strip-label'); return Boolean(label) && !label.textContent.includes(`第 ${dragged} 頁`); }, scrubbed);
    const hovered = /第 (\d+) 頁/.exec(await strip.locator('.circuit-pdf-strip-label').innerText())[1];
    await page.mouse.click(still.x + still.width * .2, still.y + still.height / 2);
    await page.waitForFunction(value => document.querySelector('input[aria-label="目前頁碼"]').value === value, hovered);
    await strip.focus(); await page.keyboard.press('ArrowRight');
    await page.waitForFunction(value => document.querySelector('input[aria-label="目前頁碼"]').value === String(Number(value) + 1), hovered);
    await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelector('input[aria-label="目前頁碼"]').value === '1');
    // The same press held for a moment, as a hand does it, beside the comparison tools: they change with the page and
    // squeeze the strip, and the release must still open the page the button went down on (2026-12-04).
    // Which page is under the pointer is read at the instant the button goes down, in the page itself: read a moment
    // earlier from here, the tools could still be settling after the last page change and the strip a few pixels
    // elsewhere (500 pages are about 1px each; the first press came out three pages off once, 2026-12-04).
    await strip.evaluate(node => node.addEventListener('pointerdown', event => {
      const cells = [...node.querySelectorAll('[data-strip-page]')];
      window.__pressedStripPage = (cells.find(cell => event.clientX < cell.getBoundingClientRect().right) ?? cells.at(-1)).dataset.stripPage;
    }, { capture: true }));
    for (const at of [.35, .8, .05, .999, .5]) {
      const now = await strip.boundingBox(), x = now.x + now.width * at;
      await page.mouse.move(x, now.y + now.height / 2); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up();
      await page.waitForTimeout(150);
      const under = await page.evaluate(() => window.__pressedStripPage);
      assert.ok(Math.abs(Number(under) - at * 500) <= 15, `the press at ${at} of the strip went down near page ${Math.round(at * 500)}: ${under}`);
      assert.equal(await page.locator('input[aria-label="目前頁碼"]').inputValue(), under, `a held press at ${at} of the strip opens the page under it`);
    }
    await strip.focus(); await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelector('input[aria-label="目前頁碼"]').value === '1');
    report.checks.push('dragging the page marker opens the page its label shows; click, held press and arrow keys still work');
    for (const width of [1440, 1280, 1173]) {
      await page.setViewportSize({ width, height: 884 });
      await headerFits(page, width);
      await page.screenshot({ path: path.join(evidence, `header-actions-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 884 });
    report.checks.push('task tabs, 匯出, 更多 and close stay on one row at 1440/1280/1173');
    await strip.focus(); await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('input[aria-label="目前頁碼"]').value === '500'); await rendered(page);
    await panel(page).getByLabel('基準版頁碼', { exact: true }).fill('500'); await panel(page).getByLabel('基準版頁碼', { exact: true }).press('Enter'); await rendered(page);
    assert.equal(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').getAttribute('aria-label'), 'Official_20261101.pdf 第 500 頁');
    const aiButton = panel(page).getByTestId('circuit-pdf-ai-bar').getByRole('button', { name: 'AI 比對新舊版', exact: true });
    assert.equal(await aiButton.isEnabled(), true, 'Matching the last official page must resolve the out-of-range offset and enable review');
    // Model a saved result of the previous release that compared only text after a redraw.
    await page.evaluate(({ baselineId, workingId }) => {
      const target = { officialVersionId: baselineId, workingVersionId: workingId, officialPage: 500, workingPage: 500 };
      const key = `v1:${baselineId}:${workingId}:500:500`, at = new Date().toISOString();
      const report = { version: 1, id: crypto.randomUUID(), key, ...target, officialName: 'baseline.pdf', workingName: 'work.pdf',
        createdAt: at, updatedAt: at, generatedBy: 'QA', modelLabel: '本機比對', summary: 'Legacy text-only result',
        checks: ['connectivity','net-name','label-name'].map(category => ({ category, state: 'unverifiable', note: 'QA' })), findings: [], source: 'local',
        local: { identical: false, changed: 0, removed: 0, added: 0, moved: 0, graphic: 0, omitted: 0, common: 0, redrawn: 'layout' } };
      window.__circuitAiReviews = [{ series_id: 'series:qa', target_key: key, created_at: at, report, revision: 1 }];
    }, { baselineId, workingId: registry().documents.find(row => row.name === 'Working_20261109.pdf').id });
    await aiButton.click();
    const aiDialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'AI 比對新舊版', exact: true }) });
    await aiDialog.waitFor();
    const coverage = aiDialog.locator('details').filter({ has: page.locator('summary', { hasText: /已配對 .*組.*頁未配對/ }) });
    await coverage.locator('summary').click();
    assert.match(await coverage.innerText(), /基準版頁碼：\d/);
    assert.match(await coverage.innerText(), /比對版頁碼：.*300/);
    await coverage.locator('summary').click();
    await aiDialog.getByRole('button', { name: /^(關閉 AI 比對|Close)$/ }).first().click();
    await aiDialog.waitFor({ state: 'hidden' });
    await panel(page).locator('.circuit-pdf-ai-status[data-kind="unverified"]').filter({hasText:'有地方沒辦法確認'}).waitFor();
    assert.equal(await strip.locator('[data-strip-page="500"]').getAttribute('data-ai'), 'unverified');
    // 2026-12-04, owner: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」. Red is only a page with
    // something to fix (data-fix: 必須馬上修正 standing, or judged 有問題); a page with only 檢查／判斷／參考, one that could
    // not be confirmed, and one not compared yet all keep the row's grey. Read on cells of each kind laid in the real overview.
    assert.equal(await strip.locator('[data-strip-page="500"]').getAttribute('data-fix'), null, 'a page that only could not be confirmed is not to fix');
    const stripColours = await strip.evaluate(node => {
      // Each probe is a real overview cell (data-strip-page), so it takes the row's own grey when no colour rule applies.
      const paint = attributes => { const cell = document.createElement('span'); cell.setAttribute('data-strip-page', '9999'); for (const [name, value] of Object.entries(attributes)) cell.setAttribute(name, value); node.append(cell); const colour = getComputedStyle(cell).backgroundColor; cell.remove(); return colour; };
      const probe = document.createElement('i'); probe.style.background = 'hsl(var(--warning))'; node.append(probe); const warning = getComputedStyle(probe).backgroundColor; probe.remove();
      return { warning, none: paint({ 'data-ai': 'none' }), unverified: paint({ 'data-ai': 'unverified' }), unverifiedWithFindings: paint({ 'data-ai': 'unverified', 'data-severity': 'check' }),
        check: paint({ 'data-ai': 'diff', 'data-severity': 'check' }), judge: paint({ 'data-ai': 'diff', 'data-severity': 'judge' }), critical: paint({ 'data-ai': 'diff', 'data-severity': 'critical' }),
        reference: paint({ 'data-ai': 'reference' }), fix: paint({ 'data-ai': 'diff', 'data-severity': 'check', 'data-fix': 'true' }),
        criticalFix: paint({ 'data-ai': 'diff', 'data-severity': 'critical', 'data-fix': 'true' }), clear: paint({ 'data-ai': 'clear' }), confirmed: paint({ 'data-ai': 'confirmed' }),
        current: paint({ 'data-ai': 'diff', 'data-severity': 'critical', 'data-fix': 'true', 'data-current': 'true' }),
        // A page the baseline has no match for: the warning colour as an outline, nothing filled.
        unmatched: (() => { const cell = document.createElement('span'); cell.setAttribute('data-strip-page', '9999'); cell.setAttribute('data-ai', 'new'); node.append(cell); const style = getComputedStyle(cell), read = { background: style.backgroundColor, shadow: style.boxShadow }; cell.remove(); return read; })(),
        warningOutline: (() => { const probe = document.createElement('i'); probe.style.color = 'hsl(var(--warning) / .85)'; node.append(probe); const colour = getComputedStyle(probe).color; probe.remove(); return colour; })() };
    });
    const colours = JSON.stringify(stripColours);
    assert.notEqual(stripColours.none, 'rgba(0, 0, 0, 0)', `the probe takes the row's grey: ${colours}`);
    assert.notEqual(stripColours.none, 'rgb(225, 29, 72)', colours);
    assert.notEqual(stripColours.none, 'rgb(22, 163, 74)', colours);
    assert.notEqual(stripColours.none, stripColours.warning, colours);
    for (const kind of ['unverified', 'unverifiedWithFindings', 'check', 'judge', 'critical', 'reference']) assert.equal(stripColours[kind], stripColours.none, `${kind} keeps the row's grey: ${colours}`);
    assert.equal(stripColours.fix, 'rgb(225, 29, 72)', colours);
    assert.equal(stripColours.criticalFix, 'rgb(225, 29, 72)', colours);
    assert.equal(stripColours.clear, 'rgb(22, 163, 74)', colours);
    assert.equal(stripColours.confirmed, 'rgb(22, 163, 74)', colours);
    assert.notEqual(stripColours.current, 'rgb(225, 29, 72)', `the page shown keeps its own marker colour: ${colours}`);
    // The warning colour stays apart from the red; an unmatched page shows it as an inset outline on a transparent cell.
    assert.notEqual(stripColours.warning, 'rgb(225, 29, 72)', colours);
    assert.equal(stripColours.unmatched.background, 'rgba(0, 0, 0, 0)', colours);
    assert.equal(stripColours.unmatched.shadow, `${stripColours.warningOutline} 0px 0px 0px 1px inset`, colours);
    assert.doesNotMatch(stripColours.unmatched.shadow, /225, 29, 72/, colours);
    assert.match(await strip.getAttribute('title') ?? '', /。紅色 0 頁（紅：有必須馬上修正的，或你判定「有問題」的；綠：兩版相同、沒有差異，或列出的項目你都判定「只是資訊」了；灰：其餘，只有要檢查、要判斷、參考或沒辦法確認的，以及還沒比對的；橘框：基準版頁碼待確認）。拖曳白色標記換頁；點一格直接跳頁，也可以按方向鍵換頁$/);
    assert.match(await strip.getAttribute('aria-valuetext'), /有地方沒辦法確認/);
    assert.ok(await dialog(page).isVisible());
    report.checks.push('the AI 比對 button opens and closes its review surface without starting a provider analysis');
    // All 40 editable findings were dismissed. The remaining 208 local candidates still belong on the drawing, and since
    // 2026-12-04 the 40 judged 只是資訊 stay there too, drawn green as looked at (data-seen), never counted.
    await page.evaluate(async () => {
      const { saveCircuitPdfAiReview } = await import('/src/components/circuit-changes/pdfAiReviewStorage.ts');
      const source = window.__circuitAiReviews[0].report;
      const at = new Date().toISOString();
      const findings = Array.from({ length: 248 }, (_, i) => {
        const box = i === 247 ? { x: .86, y: .16, width: .025, height: .018 }
          : { x: .04 + (i % 16) * .043, y: .04 + Math.floor(i / 16) * .052, width: .025, height: .018 };
        // F247 is a line name rewritten one character off, as the owner's sheet had it (2026-12-02): its card marks that
        // character. A 必須檢查 form, so the page's counts below stay the same.
        // F101, F117 and F133, one above the other, are three pins of one part: the only boxes of this sheet that become
        // one where they touch (owner 2026-12-24: 「改成只合併同一顆零件的」). 必須檢查 forms too.
        const pin = [100, 116, 132].indexOf(i);
        return { id: `F${i + 1}`, title: i === 246 ? '字改了：QA4_GP61_BUS_R_SDA → QA4_GP60_BUS_R_SDA' : pin >= 0 ? `J5 的不接標記（X）不一樣：第 ${pin + 3} 腳基準版打叉（不接）、比對版沒有` : `QA_NET_${i + 1}`, category: 'net-name', priority: 'medium', certainty: 'suspected',
          location: '圖面', officialEvidence: `OLD_${i + 1}`, workingEvidence: `NEW_${i + 1}`, suggestion: '核對兩側原圖',
          officialBox: box, workingBox: box, decision: i < 40 ? 'dismissed' : 'pending', reviewNote: '',
          reviewedAt: i < 40 ? at : '', reviewedBy: i < 40 ? 'QA' : '' };
      });
      await saveCircuitPdfAiReview('series:qa', { ...source, id: crypto.randomUUID(), createdAt: at, updatedAt: at,
        summary: 'QA 密集頁 248 個網名', local: { ...source.local, method: 14, fullPaint: 'different', graphicsComparable: true, changed: 248, omitted: 208 },
        findings: findings.slice(0, 40), additionalLocalFindings: findings.slice(40) }, 0);
    });
    await aiButton.click();
    await aiDialog.getByRole('button', { name: /^(關閉 AI 比對|Close)$/ }).first().click();
    await aiDialog.waitFor({state: 'hidden'});
    const remaining = panel(page).locator('.circuit-pdf-ai-status[data-kind="diff"]').filter({hasText: '檢查 208'});
    await remaining.waitFor();
    assert.ok(!(await panel(page).innerText()).includes('已判定，沒有要改的地方'));
    assert.match(await strip.getAttribute('aria-valuetext'), /檢查 208/);
    assert.equal(await strip.locator('[data-strip-page="500"]').getAttribute('data-severity'), 'check', 'the page overview takes the colour of the most serious level');
    // Only 必須檢查 standing: not to fix, so the status and the marks are grey, not red (2026-12-04).
    assert.equal(await strip.locator('[data-strip-page="500"]').getAttribute('data-fix'), null, 'only 必須檢查: the page is not red');
    assert.equal(await remaining.getAttribute('data-fix'), null);
    assert.notEqual(await remaining.evaluate(node => getComputedStyle(node).color), 'rgb(255, 154, 158)', 'the status of a page with only 必須檢查 is not red');
    assert.match(await strip.getAttribute('title') ?? '', /。紅色 0 頁（紅：/);
    assert.equal(await panel(page).locator('.circuit-pdf-ai-mark[data-fix], .circuit-pdf-ai-mark[data-confirmed]').count(), 0);
    assert.equal(await panel(page).locator('[data-pane="active"] [data-mark-id="F41"]').evaluate(node => getComputedStyle(node, '::before').borderTopColor), 'rgb(100, 116, 139)', 'a 必須檢查 box is grey');
    assert.match(await remaining.innerText(), /40 項已看過/);
    assert.match(await panel(page).locator('.circuit-pdf-ai-legend').innerText(), /已看過/);
    for (const side of ['compare', 'active']) {
      const marks = panel(page).locator(`[data-pane="${side}"] .circuit-pdf-ai-mark`);
      assert.equal(await marks.count(), 248);
      // The looked-at ones are drawn first (under the rest), with their plain number.
      assert.deepEqual(await marks.locator('span').allTextContents(), Array.from({length: 248}, (_, i) => `F${i + 1}`));
      const seen = panel(page).locator(`[data-pane="${side}"] .circuit-pdf-ai-mark[data-seen]`);
      assert.equal(await seen.count(), 40);
      assert.deepEqual(await seen.evaluateAll(nodes => nodes.map(node => node.dataset.markId)), Array.from({length: 40}, (_, i) => `F${i + 1}`));
    }
    // A click on a mark's box (not only its number) opens its card at once, with the whole finding (owner 2026-12-02:
    // 「我希望我點一下那個框就可以看到完整內容，不要每次我滑上去還要等一下子他才會顯示出來」).
    const card = panel(page).locator('.circuit-finding-card');
    const pairMark = panel(page).locator('[data-pane="active"] [data-mark-id="F247"]');
    await pairMark.scrollIntoViewIfNeeded();
    const pairBox = await pairMark.boundingBox();
    await page.mouse.click(pairBox.x + pairBox.width / 2, pairBox.y + pairBox.height / 2);
    await card.waitFor();
    assert.equal(await card.count(), 1, 'one card, on the drawing that was clicked');
    assert.match(await card.locator('h4').innerText(), /字改了：QA4_GP61_BUS_R_SDA → QA4_GP60_BUS_R_SDA/);
    assert.deepEqual(await card.locator('.circuit-finding-card-pair mark').allTextContents(), ['1', '0'], 'only the differing character is marked on each side');
    assert.match(await card.innerText(), /OLD_247[\s\S]*NEW_247[\s\S]*核對兩側原圖/);
    for (const side of ['compare', 'active']) assert.equal(await panel(page).locator(`[data-pane="${side}"] [data-mark-id="F247"]`).getAttribute('data-selected'), 'true', `the clicked mark is marked on ${side}`);
    await page.screenshot({ path: path.join(evidence, 'finding-card-1440.png') });
    // Esc closes the card only; the 線路修改 window stays open and the keyboard is back on the box.
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'hidden' });
    assert.ok(await dialog(page).isVisible(), 'Esc on the card must not close the window');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-mark-id') === 'F247');
    // A drag that starts on a box moves the drawing and opens nothing (zoomed in, so there is room to move).
    for (let step = 0; step < 3; step++) await panel(page).getByRole('button', { name: '放大', exact: true }).first().click();
    await rendered(page);
    await pairMark.scrollIntoViewIfNeeded();
    const viewport = panel(page).locator('.circuit-pdf-page[data-pane="active"] .circuit-pdf-viewport');
    const before = await viewport.evaluate(node => [node.scrollLeft, node.scrollTop]);
    const dragBox = await pairMark.boundingBox();
    await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2); await page.mouse.down();
    await page.mouse.move(dragBox.x + dragBox.width / 2 - 60, dragBox.y + dragBox.height / 2 - 40, { steps: 6 }); await page.mouse.up();
    assert.notDeepEqual(await viewport.evaluate(node => [node.scrollLeft, node.scrollTop]), before, 'the drawing moved');
    assert.equal(await card.count(), 0, 'a drag opens no card');
    await panel(page).getByRole('button', { name: '符合寬度', exact: true }).first().click();
    await rendered(page);
    // Zoomed out on a computer the outlines lie on each other. Only the three pins of one part become one box (owner
    // 2026-12-24: 「改成只合併同一顆零件的」; until then every box that touched another was joined); every other box
    // stays its own however close, and fit again pulls the three apart.
    for (let step = 0; step < 2; step++) await panel(page).getByRole('button', { name: '縮小', exact: true }).first().click();
    await rendered(page);
    // The boxes are grouped once the drawing has its new size on screen.
    await page.waitForFunction(() => document.querySelectorAll('.circuit-pdf-page[data-pane="active"] .circuit-pdf-ai-mark[data-group]').length > 0, null, { timeout: 15000 })
      .catch(async () => assert.fail(`zoomed out, the touching boxes of one part become one box (${await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark').count()} boxes at ${await panel(page).locator('.circuit-pdf-zoom span').first().innerText().catch(() => '?')})`));
    const joined = panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark[data-group]');
    assert.equal(await joined.count(), 1, 'one joined box: the part with three findings');
    assert.equal(await joined.getAttribute('data-mark-ids'), 'F101 F117 F133');
    assert.match(await joined.getAttribute('title'), /^J5 這顆零件有 3 項（F101、F117、F133）：點一下看全部內容；按住拖曳可移動圖面$/);
    assert.equal(await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark').count(), 246, 'zoomed out, every other finding keeps its own box');
    // And they do lie on each other here: the outlines (at least 18 px, 4 px round the area) of many pairs overlap.
    const lying = await panel(page).locator('[data-pane="active"]').evaluate(pane => {
      const outlines = [...pane.querySelectorAll('.circuit-pdf-ai-mark:not([data-group])')].map(node => { const r = node.getBoundingClientRect(), w = Math.max(r.width + 8, 18), h = Math.max(r.height + 8, 18), x = r.x + r.width / 2, y = r.y + r.height / 2; return [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; });
      let pairs = 0;
      for (let i = 0; i < outlines.length; i++) for (let j = i + 1; j < outlines.length; j++) if (outlines[i][0] < outlines[j][2] && outlines[j][0] < outlines[i][2] && outlines[i][1] < outlines[j][3] && outlines[j][1] < outlines[i][3]) pairs++;
      return pairs;
    });
    assert.ok(lying > 100, `the outlines of different things lie on each other and stay apart (${lying} pairs)`);
    await page.screenshot({ path: path.join(evidence, 'finding-group-1440.png') });
    await panel(page).getByRole('button', { name: '符合寬度', exact: true }).first().click();
    await rendered(page);
    await page.waitForFunction(() => document.querySelectorAll('.circuit-pdf-page[data-pane="active"] .circuit-pdf-ai-mark').length === 248, null, { timeout: 15000 });
    assert.equal(await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark').count(), 248, 'at fit width every box is its own again');
    // Phone: a tap on the box opens the same card inside the screen, its buttons big enough and not covered. On a phone the
    // dense sheet's boxes lie on each other; the boxes of one part are one box holding them all (owner 2026-12-02: 「如果同一個地方
    // 同一個元件上面的有問題的地方被框的太多你就給我框一個大的，然後把所有內容貼進去就好不要影響我看到裡面的元件」; 2026-12-24:
    // 「改成只合併同一顆零件的」), and every other finding keeps its own.
    await page.setViewportSize({ width: 390, height: 844 });
    // A phone opens the drawings when AI 比對 is chosen (the resize alone keeps the desktop's state).
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).tap();
    await rendered(page);
    const phoneMark = panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark[data-mark-ids~="F101"]');
    assert.equal(await phoneMark.getAttribute('data-group'), 'true', 'the three pins of one part are one box on a phone');
    const held = (await phoneMark.getAttribute('data-mark-ids')).split(' ');
    assert.deepEqual(held, ['F101', 'F117', 'F133'], 'the part, and none of the boxes around it');
    assert.match(await phoneMark.locator('span').innerText(), new RegExp(`^F\\d+ 等 ${held.length} 項$`));
    assert.equal(await phoneMark.evaluate(node => getComputedStyle(node, '::before').backgroundColor), 'rgba(0, 0, 0, 0)', 'nothing is drawn inside the big box, so the parts within stay visible');
    assert.equal(await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark').count(), 246, 'every other finding keeps its own box on the phone');
    // A finger cannot pick one of several outlines lying on each other, so on a phone a tap lists every box under it and
    // the boxes stay as they are drawn. `tapAlone` taps a box at the first point of its outline, from the middle outwards,
    // where it is the only box under the finger (on a sheet this dense the outlines and number tags of neighbours cover
    // part of it).
    const tapAlone = async box => {
      await box.scrollIntoViewIfNeeded();
      const point = await box.evaluate(node => {
        const root = node.closest('.circuit-pdf-page');
        const r = node.getBoundingClientRect(), w = Math.max(r.width + 8, 18), h = Math.max(r.height + 8, 18), left = r.x + r.width / 2 - w / 2, top = r.y + r.height / 2 - h / 2;
        for (const row of [3, 2, 4, 1, 5, 0, 6]) for (const column of [3, 2, 4, 1, 5, 0, 6]) {
          const x = left + w * (column + .5) / 7, y = top + h * (row + .5) / 7;
          if (document.elementFromPoint(x, y) !== node) continue;
          if (new Set(document.elementsFromPoint(x, y).map(item => item.closest('.circuit-pdf-ai-mark')).filter(item => item && root.contains(item))).size === 1) return { x, y };
        }
        return null;
      });
      assert.ok(point, `somewhere the box ${await box.getAttribute('data-mark-ids')} is alone under the finger`);
      await page.touchscreen.tap(point.x, point.y);
    };
    await phoneMark.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidence, 'finding-group-390.png') });
    // One finding, tapped where nothing else is under the finger, opens by itself, with its marked characters.
    const single = panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark[data-mark-ids="F247"]');
    await tapAlone(single);
    await card.waitFor();
    assert.match(await card.locator('h4').innerText(), /字改了：QA4_GP61_BUS_R_SDA → QA4_GP60_BUS_R_SDA/);
    assert.deepEqual(await card.locator('.circuit-finding-card-pair mark').allTextContents(), ['1', '0'], 'the card of one finding keeps its marked characters');
    await card.getByRole('button', { name: '關閉這一項的內容', exact: true }).tap();
    await card.waitFor({ state: 'hidden' });
    // The middle of the part's box lies under the outlines and number tags of its neighbours: a tap there lists the part's
    // three items with the boxes lying over them, and those boxes are the ones shown selected.
    await phoneMark.scrollIntoViewIfNeeded();
    const middle = await phoneMark.evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const piled = await page.evaluate(({ x, y }) => {
      const root = document.querySelector('.circuit-pdf-page[data-pane="active"]');
      return [...new Set(document.elementsFromPoint(x, y).map(item => item.closest('.circuit-pdf-ai-mark')).filter(item => item && root.contains(item)))].map(item => item.dataset.markIds);
    }, middle);
    assert.ok(piled.length > 1 && piled.includes(held.join(' ')), `other boxes lie over the middle of the part's box: ${JSON.stringify(piled)}`);
    const listed = piled.flatMap(ids => ids.split(' '));
    await page.touchscreen.tap(middle.x, middle.y);
    await card.waitFor();
    assert.match(await card.locator('h4').innerText(), new RegExp(`^這一處有 ${listed.length} 項`));
    assert.match(await card.locator('.circuit-finding-card-side').innerText(), /疊在一起的框一次列出/);
    assert.equal(await card.locator('.circuit-finding-card-item').count(), listed.length, 'the card lists every item of every box under the finger');
    assert.equal(await card.locator('.circuit-finding-card-item h5').filter({ hasText: /^J5 的不接標記（X）不一樣：第 \d 腳基準版打叉（不接）、比對版沒有$/ }).count(), held.length, 'the three items of the part are among them');
    assert.equal(await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark').count(), 246, 'the boxes stay as they are drawn');
    assert.deepEqual((await panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark[data-selected]').evaluateAll(nodes => nodes.map(node => node.dataset.markIds))).sort(), [...piled].sort(), 'the boxes listed are the ones shown selected');
    const pairItem = card.locator('.circuit-finding-card-item').first();
    const cardBounds = await card.boundingBox();
    assert.ok(cardBounds.x >= 0 && cardBounds.x + cardBounds.width <= 390 && cardBounds.y >= 0 && cardBounds.y + cardBounds.height <= 844, `the card fits the phone screen: ${JSON.stringify(cardBounds)}`);
    const openReview = pairItem.getByRole('button', { name: '放大看兩版', exact: true }), closeCard = card.getByRole('button', { name: '關閉這一處的內容', exact: true });
    await openReview.scrollIntoViewIfNeeded();
    const [openBounds, closeBounds] = [await openReview.boundingBox(), await closeCard.boundingBox()];
    assert.ok(openBounds.height >= 44 && closeBounds.width >= 44 && closeBounds.height >= 44, 'touch targets of at least 44 px');
    await page.screenshot({ path: path.join(evidence, 'finding-card-390.png') });
    for (const button of [openReview, closeCard]) {
      const cover = await button.evaluate(node => { const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return node.contains(hit) ? '' : `${hit?.tagName}.${hit?.className} at ${Math.round(r.x)},${Math.round(r.y)}`; });
      assert.equal(cover, '', 'nothing covers the card buttons');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'the card does not widen the phone page');
    await closeCard.tap();
    await card.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1440, height: 884 });
    await rendered(page);
    report.checks.push('390 px: the touching boxes of one part are one box with nothing drawn inside and every other finding keeps its own; a tap on one finding with nothing else under the finger opens it alone; a tap where boxes lie on each other lists every box under the finger in one card (the three items of the part among them) and shows those boxes selected, with 44 px buttons nobody covers; its close button closes it');
    report.checks.push('a click on a mark box opens its card at once with the differing characters marked; Esc closes only the card; a drag from a box moves the drawing');
    // The number tag opens the card too; 放大看兩版 (was 看兩版並判定) opens the review there, as the tag used to.
    await panel(page).locator('[data-pane="active"]').getByRole('button', {name: 'AI 標記 F248：QA_NET_248', exact: true}).locator('span').click();
    await card.waitFor();
    assert.match(await card.locator('h4').innerText(), /QA_NET_248/);
    await card.getByRole('button', { name: '放大看兩版', exact: true }).click();
    const zoom = page.getByTestId('circuit-pdf-ai-zoom');
    for (const side of ['比對版', '基準版']) {
      const mark = zoom.getByRole('button', {name: `放大圖 ${side} F248：QA_NET_248`, exact: true});
      await mark.waitFor();
      assert.equal(await mark.getAttribute('aria-pressed'), 'true');
    }
    await zoom.getByRole('button', {name: '關閉放大檢視'}).click();
    await aiDialog.getByRole('button', {name: /^(關閉 AI 比對|Close)$/}).first().click();
    await aiDialog.waitFor({state: 'hidden'});
    report.checks.push('all 40 editable findings dismissed: page strip counts 208, drawing keeps all 248 per side with the 40 drawn as looked at; F248 opens both saved markers');
    const compareBounds = await panel(page).locator('.circuit-pdf-page[data-pane="compare"]').boundingBox(), workingBounds = await panel(page).locator('.circuit-pdf-page[data-pane="active"]').boundingBox();
    assert.ok(compareBounds.x < workingBounds.x && Math.abs(compareBounds.y - workingBounds.y) < 2, 'The desktop official and working drawings must appear side by side');
    report.checks.push('500-page working and official PDFs can navigate and render the last matched page');

    await dialog(page).getByRole('tab', { name: /^改善追蹤/ }).click();
    await dialog(page).getByRole('combobox', { name: '選擇改版紀錄', exact: true }).selectOption('qa-group-b');
    assert.equal(fixture.state.pdfOfficials.get('series:qa').documentId, baselineId);
    await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    assert.match(await panel(page).locator('select[aria-label="選擇基準版 PDF"]').getAttribute('title'), /Official_20261101\.pdf/);
    await page.screenshot({ path: path.join(evidence, 'official-compare-1440.png') });
    await dialog(page).getByRole('button', { name: '關閉線路修改', exact: true }).click(); await dialog(page).waitFor({ state: 'hidden' });
    // Legacy version metadata may change; it must never replace the protected official file snapshot.
    const legacyBaseline = registry().documents.find(row => row.id === baselineId);
    Object.assign(legacyBaseline, { name: 'Edited_legacy_metadata.pdf', path: registry().documents.find(row => row.name === 'Working_20261109.pdf').path });
    await page.getByTestId('material-circuit-changes').filter({ visible: true }).click(); await dialog(page).waitFor(); await rendered(page);
    assert.equal(await dialog(page).getByRole('tab', { name: /^AI 比對/ }).getAttribute('aria-selected'), 'true', 'the window reopens on the task used last');
    assert.match(await panel(page).locator('select[aria-label="選擇基準版 PDF"]').getAttribute('title'), /Official_20261101\.pdf/);
    assert.deepEqual(fixture.state.pdfOfficials.get('series:qa').document, baselineSnapshot, 'Legacy registry metadata cannot mutate the official file snapshot');
    assert.match(await panel(page).locator('.circuit-pdf-page[data-pane="compare"] canvas[role="img"]').getAttribute('aria-label'), /Official_20261101\.pdf/);
    report.checks.push('official baseline survives a modification-group switch and closing/reopening the workspace');
    report.checks.push('protected official file snapshot remains independent of later legacy registry edits');

    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click();
    await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await manager.getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    for (const name of ['Working_20261108.pdf', 'Working_20261109.pdf']) {
      if (!(await manager.isVisible())) await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
      const confirmBar = panel(page).getByRole('group', { name: '確認刪除 PDF' });
      await manager.getByRole('button', { name: '刪除 PDF：' + name, exact: true }).click();
      if (name === 'Working_20261108.pdf') {
        await confirmBar.getByRole('button', { name: '取消', exact: true }).click();
        assert.ok(!registry().documents.find(row => row.name === name).removedAt, 'Cancel must leave the PDF available');
        await manager.getByRole('button', { name: '刪除 PDF：' + name, exact: true }).click();
      }
      await confirmBar.getByRole('button', { name: '確認刪除 ' + name, exact: true }).click();
      await eventually(() => registry().documents.find(row => row.name === name)?.removedAt, 'Deleting the work version keeps its original for restoration');
    }
    if (!(await manager.isVisible())) await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await manager.getByText('沒有其他 PDF', { exact: true }).waitFor();
    await manager.getByRole('button', { name: /已刪除的 PDF/ }).click();
    assert.equal(await manager.getByRole('button', { name: /^還原 PDF：/ }).count(), 2);
    await managerFits(page, 'desktop official-only with deleted working versions');
    await page.screenshot({ path: path.join(evidence, 'manager-deleted-1440.png') });
    const beforeRestore = await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).innerText();
    for (const name of ['Working_20261108.pdf', 'Working_20261109.pdf']) {
      await manager.getByRole('button', { name: '還原 PDF：' + name, exact: true }).click();
      await eventually(() => !registry().documents.find(row => row.name === name)?.removedAt, 'Restore returns the PDF to working versions');
      assert.equal(await panel(page).getByRole('button', { name: '選擇 PDF', exact: true }).innerText(), beforeRestore, 'Restoring does not change the current PDF');
    }
    await manager.getByRole('status').waitFor();
    assert.equal(await manager.locator('.circuit-pdf-working-section li').count(), 2);
    await manager.getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    report.checks.push('official-only empty state, named delete cancel, compact restoration and restored-work feedback are usable without switching the active PDF');

    const viewer = await open(390, 'view'); await rendered(viewer.page);
    await headerFits(viewer.page, 390);
    await viewer.page.screenshot({ path: path.join(evidence, 'header-actions-390.png') });
    await panel(viewer.page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await versionManagerFor(viewer.page).waitFor();
    assert.match(await panel(viewer.page).locator('.circuit-pdf-baseline-section').innerText(), /Official_20261101\.pdf/);
    await versionManagerFor(viewer.page).getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    assert.equal(await viewer.page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '選擇 PDF', 'closing the version list returns focus to its button');
    await panel(viewer.page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    assert.equal(await panel(viewer.page).getByRole('button', { name: /設為官方版本：/ }).count(), 0, 'A viewer cannot designate a baseline');
    const versionBounds = await panel(viewer.page).locator('.circuit-pdf-version-list').boundingBox();
    assert.ok(versionBounds.x >= 0 && versionBounds.x + versionBounds.width <= 390 && versionBounds.y + versionBounds.height <= 884, 'The whole phone version popup must fit within the viewport');
    await viewer.page.screenshot({ path: path.join(evidence, 'official-versions-390.png') });
    await managerFits(viewer.page, 'phone manager');
    assert.equal(await panel(viewer.page).getByRole('button', { name: /^改日期與備註：|^刪除 PDF：|^還原 PDF：/ }).count(), 0, 'Read-only people only see opening controls');
    await viewer.page.setViewportSize({ width: 390, height: 500 });
    await viewer.page.waitForFunction(() => document.querySelector('.circuit-pdf-version-list').getBoundingClientRect().bottom <= innerHeight + 1);
    await managerFits(viewer.page, 'short phone manager');
    await viewer.page.screenshot({ path: path.join(evidence, 'manager-short-390.png') });
    await viewer.page.keyboard.press('Escape');
    await viewer.page.screenshot({ path: path.join(evidence, 'official-compare-390.png') });
    assert.equal(await viewer.page.evaluate(() => document.documentElement.scrollWidth), 390, 'The phone page must not overflow horizontally');
    report.checks.push('phone viewer can read the fixed official baseline but has no baseline mutation controls');

    // A legacy board can have every PDF removed before an official baseline was designated.
    fixture.state.pdfOfficials.delete('series:qa');
    for (const row of registry().documents) row.removedAt = '2026-11-10T01:00:00.000Z';
    const recovery = await open(390);
    await panel(recovery.page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    const recoveryManager = panel(recovery.page).getByRole('group', { name: 'PDF 清單（依圖面日期）' });
    await recoveryManager.getByText('沒有其他 PDF', { exact: true }).waitFor();
    await recoveryManager.getByRole('button', { name: /已刪除的 PDF/ }).click();
    await managerFits(recovery.page, 'phone all-archived recovery');
    await recovery.page.screenshot({ path: path.join(evidence, 'manager-all-archived-390.png') });
    await recoveryManager.getByRole('button', { name: '還原 PDF：Working_20261108.pdf', exact: true }).click();
    await eventually(() => !registry().documents.find(row => row.name === 'Working_20261108.pdf')?.removedAt, 'All-archived PDFs remain reachable and restorable');
    assert.ok(!fixture.state.pdfOfficials.get('series:qa'), 'Recovery does not silently assign a new baseline');
    await recoveryManager.getByRole('button', { name: '改日期與備註：Working_20261108.pdf', exact: true }).click();
    await recoveryManager.getByLabel('Working_20261108.pdf 的備註', { exact: true }).fill('手機版本註記');
    await recovery.page.keyboard.press('Tab');
    await eventually(() => registry().documents.find(row => row.name === 'Working_20261108.pdf')?.label === '手機版本註記', 'Phone explicit metadata editing saves');
    await managerFits(recovery.page, 'phone editing working version');
    await recovery.page.screenshot({ path: path.join(evidence, 'manager-edit-390.png') });
    await recoveryManager.getByRole('button', { name: '關閉 PDF 清單', exact: true }).click();
    await recoveryManager.waitFor({ state: 'hidden' });
    assert.ok(await dialog(recovery.page).isVisible());
    const mobileFile = path.join(evidence, 'Mobile_Working_20261110.pdf'); fs.copyFileSync(files[2], mobileFile);
    const mobileChooser = recovery.page.waitForEvent('filechooser');
    // On a phone 上傳 PDF is at the top of the PDF list.
    await panel(recovery.page).getByRole('button', { name: '選擇 PDF', exact: true }).click();
    await recoveryManager.getByRole('button', { name: '上傳 PDF', exact: true }).click();
    await (await mobileChooser).setFiles(mobileFile);
    await recoveryManager.waitFor({ state: 'hidden' });
    await eventually(() => registry().documents.some(row => row.name === 'Mobile_Working_20261110.pdf'), 'Phone new-work button opens a file chooser and uploads its PDF');
    await rendered(recovery.page);
    report.checks.push('a board with no official baseline and every PDF archived can still open the manager and restore a working PDF');
    assert.deepEqual(desktop.errors, []); assert.deepEqual(viewer.errors, []); assert.deepEqual(recovery.errors, []);
    report.result = 'passed'; console.log(JSON.stringify(report));
  } catch (error) {
    report.result = 'failed'; report.failure = String(error.stack || error); console.error(error); process.exitCode = 1;
    for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(evidence, `failure-${index}.png`) }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(evidence, 'browser-report.json'), JSON.stringify(report, null, 2));
    for (const context of contexts) await context.close();
    if (browser) await browser.close();
    if (server) await server.close();
    fixture.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
