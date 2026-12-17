// Run actual vector PDFs through the production PDF.js reader and Chromium canvas.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { jsPDF } = require('jspdf');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');

function sheet({ reflow, junction, branch, extension, unrelated, faint, label, labelMark, engineeringSheet, manyChanges, wider, colour, ghost, glyph, blank } = {}) {
  const format = engineeringSheet ? [1190, 842] : [wider ? 470 : 400, 300];
  const pdf = new jsPDF({ unit: 'pt', format, orientation: 'landscape' });
  if (blank) {
    if (blank === 'solid') { pdf.setFillColor(0); pdf.rect(0, 0, format[0], format[1], 'F'); }
    return Buffer.from(pdf.output('arraybuffer')).toString('base64');
  }
  pdf.setFontSize(7);
  for (let i = 0; i < 24; i++) {
    const x = 20 + 55 * (i % 6);
    const y = 25 + 12 * Math.floor(i / 6);
    pdf.text('GND', x + (reflow ? (i % 2 ? 22 : 12) : 0), y + (reflow ? 14 : 0));
  }
  if (engineeringSheet) for (let y = 285; y < 800; y += 22) for (let x = 30; x < 1160; x += 50) {
    pdf.text('CPU_DATA_' + Math.round((x + y) / 2), x, y - 5);
    pdf.line(x, y, x + 38, y);
  }
  pdf.setLineWidth(0.7);
  pdf.line(80, 150, 220 + (extension || 0), 150);
  pdf.line(150, 110, 150, 190);
  if (junction) pdf.circle(150, 150, 1.6, 'F');
  if (branch) pdf.line(200, 150, 200, 177);
  if (unrelated) pdf.line(295, 241, 355, 241);
  if (faint) {
    pdf.setDrawColor(237, 237, 237);
    pdf.setLineWidth(1.5);
    pdf.line(42, 232, 90, 232);
  }
  if (label) pdf.text(label, 180, 213);
  if (labelMark) pdf.line(183, 210, 191, 210);
  if (manyChanges) for (let x = 30; x <= 360; x += 55) for (let y = 80; y <= 280; y += 40) pdf.line(x, y, x + 18, y);
  if (colour) {
    pdf.setDrawColor(...colour);
    pdf.setLineWidth(2.2);
    pdf.line(45, 235, 100, 235);
  }
  if (ghost) {
    pdf.setDrawColor(253, 253, 253);
    pdf.setLineWidth(0.35);
    pdf.line(43, 220.25, 100, 220.25);
  }
  if (glyph) {
    pdf.setFont('courier', glyph);
    pdf.setFontSize(26);
    pdf.text('X', 195, 102);
  }
  return Buffer.from(pdf.output('arraybuffer')).toString('base64');
}

function covers(diff, x, y) {
  return diff.regions.some(({ box, kind }) => !kind && x / 400 >= box.x && x / 400 <= box.x + box.width && y / 300 >= box.y && y / 300 <= box.y + box.height);
}

// Physical A0 at the long-edge inspection cap. Each short branch starts on its own common black wire.
const a0Branches = [
  { x: 680, y: 510.25, width: 0.10 },
  { x: 1520, y: 1130.625, width: 0.20 },
  { x: 2540, y: 1852.375, width: 0.40 },
];
function largeSheet(addBranches) {
  const pdf = new jsPDF({ format: 'a0', unit: 'pt', orientation: 'landscape' });
  const size = pdf.internal.pageSize;
  for (const { x, y, width } of a0Branches) {
    pdf.setLineWidth(0.75);
    pdf.line(x, y - 30, x, y + 30);
    if (addBranches) {
      pdf.setLineWidth(width);
      pdf.line(x, y, x + 24, y);
    }
  }
  return { width: size.getWidth(), height: size.getHeight(), bytes: Buffer.from(pdf.output('arraybuffer')).toString('base64') };
}

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false, root: process.cwd(), logLevel: 'error',
    resolve: { alias: { '@': path.resolve('src') } },
    optimizeDeps: { include: ['pdfjs-dist'], entries: [] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: process.env.CI ? 'chromium' : 'chrome' });
    const page = await browser.newPage();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    await page.route(origin + '/graphics-test', route => route.fulfill({ contentType: 'text/html', body: '<html lang="en"><title>PDF graphics regression</title></html>' }));
    await page.goto(origin + '/graphics-test');
    const compare = (left, right, failFullPaint = false) => page.evaluate(async ([a, b, fail]) => {
      const { openCircuitPdf } = await import('/src/components/circuit-changes/pdfRender.ts');
      const { compareCircuitPdfPages } = await import('/src/components/circuit-changes/circuitPdfLocalDiffReader.ts');
      const load = data => openCircuitPdf(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
      const [base, work] = await Promise.all([load(a), load(b)]);
      const read = CanvasRenderingContext2D.prototype.getImageData;
      if (fail) CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        if (this.canvas.width === 1200 && this.canvas.height === 900) throw new Error('Cannot read the inspection grid');
        return read.apply(this, args);
      };
      try { return await compareCircuitPdfPages({ pdf: base, page: 1 }, { pdf: work, page: 1 }); }
      finally {
        if (fail) CanvasRenderingContext2D.prototype.getImageData = read;
        await Promise.all([base.destroy(), work.destroy()]);
      }
    }, [left, right, failFullPaint]);
    const base = sheet();
    const same = await compare(base, base);
    assert.equal(same.graphicsComparable, true);
    assert.deepEqual(same.regions, []);
    assert.equal(same.fullPaint?.state, 'equal', 'identical requires an unfiltered whole-page RGB comparison');
    assert.deepEqual([same.fullPaint.width, same.fullPaint.height], [1200, 900]);
    const unreadable = await compare(base, base, true);
    assert.ok(unreadable.fullPaint.state === 'unavailable' && !unreadable.graphicsComparable);
    const green = [25, 125, 15], blue = [93, 85, 211];
    const luma = ([r, g, b]) => 2126 * r + 7152 * g + 722 * b;
    assert.equal(luma(green), luma(blue));
    const recoloured = await compare(sheet({ colour: green }), sheet({ colour: blue }));
    assert.ok(recoloured.fullPaint.state === 'different' && recoloured.regions.some(r => r.paintOnly && r.box.x <= 70/400 && (r.box.x+r.box.width)>=70/400), 'equal Rec.709 luma and binary ink but different hues need a localized appearance finding');
    const ghost = await compare(base, sheet({ ghost: true }));
    // A colour nobody can see is no difference (owner, 2026-12-02; rule G1): the pages are known to differ, nothing is listed.
    assert.ok(ghost.fullPaint.state === 'different' && ghost.fullPaint.nudged && !ghost.regions.length, 'a near-white sub-point line is known and not listed: ' + JSON.stringify([ghost.fullPaint, ghost.regions]));
    const glyph = await compare(sheet({ glyph: 'normal' }), sheet({ glyph: 'bold' }));
    assert.ok(glyph.fullPaint.state === 'different' && !glyph.textChanges.length && glyph.regions.length, 'same Unicode, different font paint');
    const glyphReflow = await compare(sheet({ glyph: 'normal' }), sheet({ glyph: 'bold', reflow: true }));
    // On a sheet laid out again words are compared by what they say, never by how they are painted (rules T1 and G1).
    assert.ok(glyphReflow.redrawn && glyphReflow.fullPaint.state === 'different' && !glyphReflow.regions.some(r => r.paintOnly), 'a bolder word on a reflowed page: the pages are known to differ, its paint is not listed: ' + JSON.stringify(glyphReflow.regions));
    const bothBlank = await compare(sheet({ blank: true }), sheet({ blank: true }));
    assert.equal(bothBlank.fullPaint.state, 'blank');
    const solid = sheet({ blank: 'solid' });
    assert.equal((await compare(solid, solid)).fullPaint.state, 'blank', 'a uniform nonwhite frame has no verifiable artwork');
    const oneBlank = await compare(sheet({ blank: true }), base);
    assert.ok(oneBlank.fullPaint.state === 'blank' && oneBlank.regions.length, 'one blank side cannot verify the schematic');
    const relocated = await compare(base, sheet({ reflow: true }));
    assert.equal(relocated.redrawn, 'layout');
    assert.equal(relocated.graphicsComparable, false, 'font glyphs can draw pins: a graphics-only overlay cannot clear the whole sheet');
    assert.deepEqual(relocated.regions, [], 'relocated label ink alone is not a new wire');
    for (const [key, x, y] of [['junction', 150, 150], ['branch', 200, 165]]) {
      const diff = await compare(base, sheet({ reflow: true, [key]: true }));
      assert.ok(covers(diff, x, y), 'relocated names plus added ' + key + ': ' + JSON.stringify(diff.regions));
    }
    const mixed = await compare(base, sheet({ extension: 0.85, unrelated: true }));
    assert.ok(covers(mixed, 220.5, 150), 'short wire extension remains visible beside an unrelated long wire: ' + JSON.stringify(mixed.regions));
    assert.ok(covers(mixed, 325, 241), 'the long wire is located independently');
    const removed = await compare(sheet({ junction: true }), base);
    assert.ok(covers(removed, 150, 150) && removed.regions.some(r => r.base), 'removed junction is found in reverse');
    const pale = await compare(base, sheet({ faint: true }));
    assert.ok(covers(pale, 68, 232), 'light grey artwork remains visible');
    const rename = await compare(sheet({ label: 'CPU_POWER_A' }), sheet({ label: 'CPU_POWER_B' }));
    assert.equal(rename.regions.length, 0, 'a renamed label alone introduces no graphic difference');
    const marked = await compare(sheet({ label: 'CPU_POWER_A' }), sheet({ label: 'CPU_POWER_B', labelMark: true }));
    assert.ok(covers(marked, 187, 210), 'a wire inside the renamed label is not blanked out');
    const widespread = await compare(base, sheet({ reflow: true, manyChanges: true }));
    assert.equal(widespread.graphicsComparable, false);
    assert.ok(widespread.regions.length > 0 && widespread.regions.length <= 16 && widespread.regions.every(region => region.unregistered && !region.base && region.work));
    for (let x = 30; x <= 360; x += 55) for (let y = 80; y <= 280; y += 40) assert.ok(covers(widespread, x + 9, y), 'all 42 new strokes have an inspection area');
    const differentPaper = await compare(base, sheet({ wider: true, branch: true }));
    assert.ok(!differentPaper.graphicsComparable && differentPaper.sizeChanged && differentPaper.regions.length && differentPaper.regions.every(region => region.unregistered));
    const started = Date.now();
    const engineering = await compare(sheet({ engineeringSheet: true }), sheet({ engineeringSheet: true, branch: true }));
    assert.ok(engineering.regions.some(({ box, kind }) => !kind && box.x <= 200 / 1190 && box.x + box.width >= 200 / 1190 && box.y <= 165 / 842 && box.y + box.height >= 165 / 842));
    console.log('PASS Chrome/PDF.js graphics regressions, including an A3-class 1190 × 842 pt sheet with 552 additional labels and wires in ' + (Date.now() - started) + ' ms.');
    const a0Base = largeSheet(false), a0Work = largeSheet(true);
    const a0 = await compare(a0Base.bytes, a0Work.bytes);
    assert.equal(a0.fullPaint.width, 3600);
    assert.equal(a0.fullPaint.state, 'different');
    for (const branch of a0Branches) {
      const x = (branch.x + 12) / a0Base.width, y = branch.y / a0Base.height;
      const local = a0.regions.some(({ box, kind }) => !kind && box.width < 0.04 && box.height < 0.04 &&
        box.x <= x && box.y <= y && x <= box.x + box.width && y <= box.y + box.height);
      assert.ok(local, 'A0 black 24 pt branch of width ' + branch.width + ' pt has a local box');
    }
    console.log('PASS A0, ' + a0.fullPaint.width + ' × ' + a0.fullPaint.height + ' px: each of three 24 pt black branches localized at 0.10, 0.20 and 0.40 pt stroke widths.');
  } finally { await browser?.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
