const assert = require('node:assert/strict');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { jsPDF } = require('jspdf');

// Independently declared drawings, actual printed page identifiers and expected file positions.
// No hidden page IDs or synthetic tokens are injected into the PDF text layer.
const reference = [
  { title: 'Power Entry', body: ['F11', 'VIN_RAW', 'INPUT_FUSE'] },
  { title: 'Clock Fanout', body: ['X24', 'CLK_OUT', 'OSC_BIAS'] },
  { title: 'Fan Drive', body: ['Q31', 'PWM_FAN', 'TACH_RETURN'] },
  { title: 'Expansion Bank', body: ['U41', 'CARD_DETECT', 'SPI_SELECT'] },
  { title: 'Expansion Bank', body: ['J52', 'AUX_SENSE', 'SLOT_RESET'] },
  { title: 'Input Protection', body: ['D63', 'CLAMP_IN', 'CLAMP_OUT'] },
  { title: 'Thermal Monitor', body: ['U72', 'TEMP_ALERT', 'SENSE_REMOTE'] },
  { title: 'Debug Header', body: ['J84', 'TRST_IN', 'DEBUG_TDO'] },
].map((sheet, index) => ({ ...sheet, printed: 101 + index, printedTotal: 108 }));

function makePdf(sheets, format) {
  const library = format === 'library';
  const width = library ? 842 : 1008, height = library ? 595 : 648;
  const pdf = new jsPDF({ unit: 'pt', format: [width, height], orientation: 'landscape' });
  for (const [index, sheet] of sheets.entries()) {
    if (index) pdf.addPage([width, height], 'landscape');
    const pageLabel = sheet.printedTotal ? sheet.printed + ' / ' + sheet.printedTotal : String(sheet.printed);
    pdf.setDrawColor(library ? 90 : 45);
    pdf.rect(16, 16, width - 32, height - 32);
    if (library) {
      // KiCad-style landscape frame: lower right, field names and values in separate cells.
      pdf.setFont('helvetica'); pdf.setFontSize(9);
      pdf.rect(456, 489, 370, 90); pdf.line(456, 519, 826, 519); pdf.line(456, 549, 826, 549);
      pdf.text('Title:', 466, 506); pdf.text(sheet.title, 523, 506);
      pdf.text('Sheet:', 466, 537); pdf.text(pageLabel, 523, 537);
      pdf.text('Revision: A', 466, 568); pdf.text('Format: A3', 681, 568);
    } else {
      // Alternative CAD frame: header at the top left, larger drawing name above the sheet number.
      pdf.setFont('courier'); pdf.setFontSize(10);
      pdf.rect(30, 30, 540, 76); pdf.line(30, 66, 570, 66);
      pdf.text('DRAWING TITLE', 40, 49); pdf.setFontSize(16); pdf.text(sheet.title, 190, 52);
      pdf.setFontSize(10); pdf.text('SHEET NO.', 40, 90); pdf.text(pageLabel, 190, 90);
      pdf.text('RELEASE B', 370, 90);
    }
    const x = library ? 85 : 230, y = library ? 182 : 265;
    pdf.rect(x, y, 80, 65); pdf.line(x + 80, y + 23, x + 215, y + 23); pdf.line(x + 80, y + 49, x + 215, y + 49);
    pdf.setFontSize(11);
    sheet.body.forEach((text, i) => pdf.text(text, i === 0 ? x + 6 : x + 99, y + 13 + 24 * i));
  }
  return Buffer.from(pdf.output('arraybuffer'));
}

async function verifyCrossTemplate(page, panel, dialog, rendered, evidenceDir, getRegistryWriteCount) {
  const pick = (name, sheets, format) => ({ name, mimeType: 'application/pdf', buffer: makePdf(sheets, format) });
  const oldName = 'Library_A_20261101.pdf';
  const workingName = 'Design_Extract_B_20261110.pdf';
  const work = [reference[6], reference[1], reference[4]].map((sheet, i) => ({ ...sheet, printed: 31 + i, printedTotal: 33 }));
  const upload = async file => {
    await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click();
    await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(file);
    await panel(page).locator('canvas[role="img"]').filter({ visible: true }).first().waitFor();
    await page.waitForFunction(name => [...document.querySelectorAll('.circuit-pdf-page[data-pane="active"] canvas[role="img"]')].some(canvas => canvas.getAttribute('aria-label')?.startsWith(name)), file.name);
    await rendered(page);
  };
  const designate = async (name, sheets) => {
    await upload(pick(name, sheets, 'library'));
    await dialog(page).getByRole('tab', { name: /^官方版本/ }).click();
    await dialog(page).getByRole('button', { name: '設為官方版本：' + name, exact: true }).click();
    await dialog(page).getByRole('button', { name: '確定更換', exact: true }).click();
  };
  await designate(oldName, reference);
  await upload(pick(workingName, work, 'design'));
  await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
  const go = async (working, expected, filename = workingName, baseline = oldName) => {
    const field = panel(page).getByLabel('目前頁碼', { exact: true });
    await field.fill(String(working)); await field.press('Enter');
    await page.waitForFunction(({ working, expected, baseline, filename }) => {
      const name = pane => document.querySelector('.circuit-pdf-page[data-pane="' + pane + '"] canvas[role="img"]')?.getAttribute('aria-label');
      const active = name('active') === filename + ' 第 ' + working + ' 頁';
      if (expected == null) return active && !name('compare') && document.querySelector('.circuit-pdf-stage')?.innerText.includes('需要確認對應頁碼');
      const input = document.querySelector('input[aria-label="基準版頁碼"]');
      return active && name('compare') === baseline + ' 第 ' + expected + ' 頁' && input?.value === String(expected);
    }, { working, expected, baseline, filename });
    if (expected != null) assert.equal(await panel(page).getByLabel('基準版頁碼', { exact: true }).inputValue(), String(expected));
  };
  await go(1, 7); await go(2, 2); await go(3, 5);
  // Where this person is reading is saved by itself about 2.4 s after the last page turn (1.5 s of rest, then the 0.9 s
  // save delay). That save is not a pairing: it has to land before the writes are counted below, or it falls into the
  // sampling check now and then (2026-12-04: 3 !== 2 once in six runs, the second width's check sits 2.4 s after the turn).
  for (let seen = getRegistryWriteCount(), since = Date.now(); Date.now() - since < 2600;) {
    await page.waitForTimeout(100);
    if (getRegistryWriteCount() !== seen) { seen = getRegistryWriteCount(); since = Date.now(); }
  }
  const aiButton = dialog(page).getByRole('button', { name: 'AI 比對新舊版', exact: true }).filter({ visible: true });
  const review = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'AI 比對新舊版', exact: true }) });
  const workbookChecks = [];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 884 });
    if (width < 1024) await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
    const disclosure = panel(page).locator('summary').filter({ hasText: /^配對依據/ });
    await disclosure.click();
    const details = disclosure.locator('..');
    const preview = details.getByLabel('預覽比對版 PDF 頁', { exact: true });
    await preview.fill('1');
    await preview.press('Enter');
    await details.getByRole('button', { name: '下一個配對頁', exact: true }).click();
    await details.getByText(/^Clock Fanout/).first().waitFor();
    await details.getByRole('button', { name: '上一個配對頁', exact: true }).click();
    await details.getByText(/^Thermal Monitor/).first().waitFor();
    const sample = details.getByRole('region', { name: '抽頁預覽', exact: true });
    const writesBefore = getRegistryWriteCount();
    await sample.getByLabel('抽頁預覽頁碼', { exact: true }).fill('3,1');
    await sample.getByRole('button', { name: '預覽抽頁配對', exact: true }).click();
    const sampleRows = sample.locator('ol > li');
    await sampleRows.nth(1).waitFor();
    assert.deepEqual(await sampleRows.evaluateAll(rows => rows.map(row => row.getAttribute('aria-label'))),
      ['抽頁：比對版 PDF 第 3 頁', '抽頁：比對版 PDF 第 1 頁']);
    assert.match(await sampleRows.nth(1).innerText(), /Thermal Monitor/);
    assert.equal(await panel(page).getByLabel('目前頁碼', { exact: true }).inputValue(), '3');
    assert.equal(getRegistryWriteCount(), writesBefore, 'Sampling must not modify stored pairings.');
    await sampleRows.nth(1).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidenceDir, 'template-sampled-pages-' + width + '.png') });
    const downloadEvent = page.waitForEvent('download');
    await details.getByRole('button', { name: '下載配對清單', exact: true }).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), '圖頁配對清單.xlsx');
    const bytes = await readFile(await download.path());
    const zip = await JSZip.loadAsync(bytes);
    for (const entry of Object.values(zip.files).filter(file => !file.dir)) {
      assert.doesNotMatch(entry.name, /\.(?:pdf|bin)$|^xl\/(?:embeddings|media)\//i);
      const content = await entry.async('string');
      assert.doesNotMatch(content, /%PDF-|JVBERi0|data:application\/pdf|\/storage\/v1\/object\/sign\/|X-Amz-Signature|[?&]token=/i);
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    workbookChecks.push(workbook);
    await page.screenshot({ path: path.join(evidenceDir, 'template-pair-evidence-' + width + '.png') });
    await disclosure.click();
    await aiButton.click();
    const current = review.getByRole('group', { name: '本頁配對依據', exact: true });
    assert.match(await current.innerText(), /Expansion Bank/);
    assert.match(await current.innerText(), /105/);
    assert.match(await current.innerText(), /33/);
    const summary = review.locator('summary').filter({ hasText: /已配對 3 組/ });
    if ((await summary.locator('..').getAttribute('open')) === null) await summary.click();
    assert.match(await summary.locator('..').innerText(), /未配對的基準版頁碼：1、3、4、6、8/);
    await current.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidenceDir, 'template-ai-evidence-' + width + '.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await review.getByRole('button', { name: /^(關閉 AI 比對|Close)$/ }).first().click();
  }
  await page.setViewportSize({ width: 1440, height: 884 });

  // Neither physical file position nor a reused printed number can prove these are the same drawing.
  // The two reference sheets called Expansion Bank have different circuits, and neither appears in this extract.
  const ambiguousName = 'Check_Extract_20261112.pdf';
  const ambiguous = [
    { title: 'Wireless Antenna Feed', printed: reference[0].printed, body: ['L91', 'ANT_BIAS', 'RF_MONITOR'] },
    { title: 'Expansion Bank', printed: 40, body: ['GND', 'VCC', 'NC'] },
  ];
  await upload(pick(ambiguousName, ambiguous, 'design'));
  await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
  await go(1, null, ambiguousName);
  await go(2, null, ambiguousName);
  await page.screenshot({ path: path.join(evidenceDir, 'template-ambiguous-pending.png') });

  // The channel and polarity suffixes on engineering sheets carry identity. C1 in the circuit can also be a capacitor.
  const channels = [
    { title: 'DDR4 C1', printed: 3, body: ['C1', 'DDR1_DQS', 'DDR1_CS', 'DDR1_DQ0', 'DDR1_CKE'] },
    { title: 'DDR4 C0', printed: 8, body: ['C1', 'DDR0_DQS', 'DDR0_CS', 'DDR0_DQ0', 'DDR0_CKE'] },
    { title: 'USB Host PHY', printed: 5, body: ['U16', 'AP2112', 'GND', '+3V3', 'USB_D_N', 'USB_D_P'] },
  ];
  const oldChannels = 'Standard_Interfaces_20261113.pdf';
  const movedChannels = 'Revised_Interfaces_20261114.pdf';
  await designate(oldChannels, channels);
  await upload(pick(movedChannels, [
    { ...channels[1], printed: 3 }, { ...channels[0], printed: 8 },
    { title: 'Ethernet PHY', printed: 5, body: ['U16', 'AP2112', 'GND', '+3V3', 'ETH_RX_N', 'ETH_RX_P'] },
  ], 'design'));
  await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
  await go(1, 2, movedChannels, oldChannels);
  await go(2, 1, movedChannels, oldChannels);
  await go(3, null, movedChannels, oldChannels);

  const conflictingChannel = 'Conflicting_Interface_20261115.pdf';
  await upload(pick(conflictingChannel, [{ ...channels[1], title: channels[0].title, printed: channels[0].printed }], 'design'));
  await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
  await go(1, null, conflictingChannel, oldChannels);
  for (const workbook of workbookChecks) verifyWorkbook(workbook);
}

function verifyWorkbook(workbook) {
  const sheet = workbook.getWorksheet('配對依據');
  assert.ok(sheet);
  const headers = sheet.getRow(1).values;
  const keys = ['比對版 PDF 頁', '基準版 PDF 頁', '配對狀態', '配對依據', '配對理由碼', '基準版圖名', '基準版圖上頁碼', '比對版圖名', '比對版圖上頁碼', '基準版圖名來源', '比對版圖名來源'];
  for (const key of keys) assert.ok(headers.includes(key), key);
  const rows = sheet.getRows(2, sheet.actualRowCount - 1).map(row => Object.fromEntries(keys.map(key => [key, row.getCell(headers.indexOf(key)).text])));
  const pairs = rows.filter(row => /^\d+$/.test(row['比對版 PDF 頁']));
  assert.deepEqual(pairs.map(row => Number(row['基準版 PDF 頁'])), [7, 2, 5]);
  for (const [index, expected] of [6, 1, 4].entries()) {
    const row = pairs[index];
    assert.equal(row['比對版 PDF 頁'], String(index + 1));
    assert.equal(row['基準版圖名'], reference[expected].title);
    assert.equal(row['比對版圖名'], reference[expected].title);
    assert.equal(row['基準版圖上頁碼'], String(reference[expected].printed));
    assert.equal(row['比對版圖上頁碼'], String(index + 31));
    for (const key of ['配對理由碼', '基準版圖名來源', '比對版圖名來源']) assert.ok(row[key], key);
  }
  assert.equal(rows.length, 3);
  const baselineOnly = workbook.getWorksheet('僅基準版');
  assert.ok(baselineOnly, 'The exported subset should account for every sheet in the reference drawing.');
  const column = baselineOnly.getRow(1).values.findIndex(label => label === '基準版 PDF 頁');
  assert.ok(column > 0);
  const omitted = baselineOnly.getRows(2, baselineOnly.actualRowCount - 1).map(row => Number(row.getCell(column).text));
  assert.deepEqual(omitted, [1, 3, 4, 6, 8]);

  const pageClues = workbook.getWorksheet('圖頁線索');
  assert.ok(pageClues, 'Each page on either side must be accounted for.');
  const clueHeaders = pageClues.getRow(1).values;
  const expectedPages = [
    ...reference.map((sheet, index) => ({ side: '基準版', page: index + 1, sheet })),
    ...[6, 1, 4].map((source, index) => ({
      side: '比對版', page: index + 1, sheet: { ...reference[source], printed: 31 + index, printedTotal: 33 },
    })),
  ];
  assert.equal(pageClues.actualRowCount, 1 + expectedPages.length);
  for (const [index, { side, page, sheet: drawing }] of expectedPages.entries()) {
    const row = pageClues.getRow(index + 2);
    const value = label => {
      const col = clueHeaders.indexOf(label);
      assert.ok(col > 0, label);
      return row.getCell(col).text;
    };
    assert.equal(value('版本'), side);
    assert.equal(value('PDF 實體頁'), String(page));
    assert.equal(value('圖上頁碼'), String(drawing.printed));
    assert.equal(value('圖上總頁數'), String(drawing.printedTotal));
    assert.equal(value('直接圖名'), drawing.title);
    assert.equal(value('直接圖名來源'), '圖框');
    assert.ok(Number(value('工程線索數')) > 0);
    const sample = value('代表工程線索（最多 5 個）');
    assert.ok(sample.split('、').length <= 5);
    assert.ok(drawing.body.some(label => sample.includes(label)), 'Expected a real circuit label for ' + drawing.title);
  }
}

module.exports = { verifyCrossTemplate };
