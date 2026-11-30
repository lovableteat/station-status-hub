// Acrobat markup is stored outside page content. Exercise the production reader with real annotation dictionaries.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const qa = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'));
const { chromium } = qa('playwright');

function pdfStream(data, extra = '') {
  return `<< /Length ${Buffer.byteLength(data)} ${extra} >>\nstream\n${data}\nendstream`;
}

function annotatedPdf(kind, appearance) {
  const font = '/Resources << /Font << /F1 5 0 R >> >>';
  const drawing = '0 G 1 w 20 30 m 140 30 l S BT /F1 8 Tf 20 38 Td (R12) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] ${font} /Contents 4 0 R ${kind ? '/Annots [6 0 R]' : ''} >>`,
    pdfStream(drawing),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  if (kind) {
    const detail = {
      Ink: '/InkList [[65 68 75 80 90 72]]',
      Line: '/L [65 68 90 80]',
      FreeText: '/DA (/F1 9 Tf 0 g) /Contents (Check wire)',
    }[kind];
    objects.push(`<< /Type /Annot /Subtype /${kind} /P 3 0 R /Rect [60 60 130 88] /F 4 /C [1 0 0] /BS << /W 1 >> ${detail} ${appearance ? '/AP << /N 7 0 R >>' : ''} >>`);
    if (appearance) {
      const paint = kind === 'FreeText' ? 'BT /F1 9 Tf 2 8 Td (Check wire) Tj ET' : '1 0 0 RG 1 w 5 8 m 15 20 l 30 12 l S';
      objects.push(pdfStream(paint, `/Type /XObject /Subtype /Form /FormType 1 /BBox [0 0 70 28] ${font}`));
    }
  }
  let data = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(data));
    data += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(data);
  data += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) data += String(offset).padStart(10, '0') + ' 00000 n \n';
  data += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(data).toString('base64');
}

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: false, root: process.cwd(), logLevel: 'error',
    resolve: { alias: { '@': path.resolve('src') } }, optimizeDeps: { include: ['pdfjs-dist'], entries: [] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: process.env.CI ? 'chromium' : 'chrome' });
    const page = await browser.newPage();
    const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/annotation-check';
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<title>PDF annotation checks</title>' }));
    await page.goto(url);
    for (const kind of ['Ink', 'Line', 'FreeText']) for (const appearance of [true, false]) {
      const result = await page.evaluate(async ([plain, marked]) => {
        const { openCircuitPdf } = await import('/src/components/circuit-changes/pdfRender.ts');
        const { compareCircuitPdfPages } = await import('/src/components/circuit-changes/circuitPdfLocalDiffReader.ts');
        const { isCircuitPageIdentical } = await import('/src/components/circuit-changes/circuitPdfLocalDiff.ts');
        const read = text => openCircuitPdf(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer);
        const [base, work] = await Promise.all([read(plain), read(marked)]);
        try {
          const annotations = await (await work.getPage(1)).getAnnotations({ intent: 'display' });
          const diff = await compareCircuitPdfPages({ pdf: base, page: 1 }, { pdf: work, page: 1 });
          return { subtypes: annotations.map(a => a.subtype), paint: diff.fullPaint.state, comparable: diff.graphicsComparable,
            same: isCircuitPageIdentical(diff), regions: diff.regions };
        } finally { await Promise.all([base.destroy(), work.destroy()]); }
      }, [annotatedPdf(), annotatedPdf(kind, appearance)]);
      const label = kind + ' ' + (appearance ? 'with' : 'without') + ' appearance stream';
      assert.deepEqual(result.subtypes, [kind], label + ': generated annotation must be visible to PDF.js');
      assert.equal(result.same, false, label + ': annotated and unannotated page cannot silently be equal: ' + JSON.stringify(result));
      assert.ok(!result.comparable || result.regions.some(({ box }) =>
        box.x <= 0.60 && box.y <= 0.60 && box.x+box.width >= 0.30 && box.y+box.height >= 0.41), label + ': expected review location or incomplete coverage');
      console.log('PASS', label, result.paint);
    }
  } finally { await browser?.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
