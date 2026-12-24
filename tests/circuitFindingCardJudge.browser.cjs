// Judging an AI 比對 finding directly on its card, in the real workspace with isolated persistence: desktop 1440,
// a view-only account, and phone 390 (Playwright mobile emulation with touch, not a real device).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { jsPDF } = require('jspdf');
const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || '../qa-tools', 'package.json'))('playwright');
const { createCircuitChangesServer } = require('./support/circuitChangesServer.cjs');
const evidence = path.resolve(process.env.CIRCUIT_CARD_JUDGE_EVIDENCE_DIR || '../circuit-card-judge-evidence');
const dialog = page => page.getByTestId('circuit-changes-dialog');
const panel = page => page.getByTestId('circuit-pdf-panel');
const card = page => panel(page).locator('.circuit-finding-card');
const mark = (page, id, pane = 'active') => panel(page).locator(`[data-pane="${pane}"] .circuit-pdf-ai-mark[data-mark-ids~="${id}"]`);
const reviewDialog = page => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'AI 比對新舊版', exact: true }) });

function sheet(label) {
  const pdf = new jsPDF({ unit: 'pt', format: [1190, 842], orientation: 'landscape' });
  for (let page = 1; page <= 2; page++) {
    if (page > 1) pdf.addPage([1190, 842], 'landscape');
    pdf.setFontSize(18); pdf.text(`QA SHEET ${page}`, 60, 50);
    pdf.setFontSize(10);
    for (let row = 0; row < 5; row++) for (let column = 0; column < 6; column++) {
      const x = 90 + column * 180, y = 120 + row * 130;
      pdf.rect(x, y, 70, 44); pdf.text(`U${page}${row}${column}`, x + 8, y + 18); pdf.line(x + 70, y + 22, x + 150, y + 22); pdf.text(`QA_NET_${page}_${row}${column}`, x + 74, y + 14);
    }
    pdf.text(label, 1000, 820);
  }
  return Buffer.from(pdf.output('arraybuffer'));
}
async function eventually(read, message, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await read()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(message);
}
async function rendered(page) {
  await page.waitForFunction(() => { const pages = [...document.querySelectorAll('.circuit-pdf-surface')]; return pages.length > 0 && pages.every(node => node.dataset.rendering === 'false'); }, null, { timeout: 120000 });
}
async function marksShown(page, count) {
  await page.waitForFunction(minimum => document.querySelectorAll('.circuit-pdf-page[data-pane="active"] .circuit-pdf-ai-mark').length >= minimum, count, { timeout: 120000 });
  await rendered(page);
}
async function within(page, locator, what) {
  const box = await locator.boundingBox(), view = page.viewportSize();
  assert.ok(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= view.width + 1 && box.y + box.height <= view.height + 1, `${what} inside the screen: ${JSON.stringify(box)}`);
  return box;
}
// Red is only what must be fixed (owner 2026-12-04: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」).
const RED = 'rgb(225, 29, 72)', GREY = 'rgb(100, 116, 139)', GREEN = 'rgb(22, 163, 74)';
const outline = (page, id, pane = 'active') => mark(page, id, pane).evaluate(node => { const line = getComputedStyle(node, '::before'); return { colour: line.borderTopColor, style: line.borderTopStyle, width: node.hasAttribute('data-selected') || node.matches(':hover, :focus-within') ? 'selected' : parseFloat(line.borderTopWidth) < 2 ? 'thin' : line.borderTopWidth, tag: node.querySelector('span')?.textContent.trim() }; });
// The card's coloured edge: the left border of the card beside the box, the top border of the bottom sheet the card becomes
// at 1023 px and narrower (circuitPdf.css).
const edge = page => card(page).evaluate(node => { const style = getComputedStyle(node); return matchMedia('(max-width: 1023px)').matches ? style.borderTopColor : style.borderLeftColor; });
const strip = page => panel(page).locator('.circuit-pdf-strip');
// An overview cell's colour, and the row's own grey read from a not-compared probe cell laid in the same overview.
const cell = (page, n) => strip(page).evaluate((node, n) => {
  const target = node.querySelector(`[data-strip-page="${n}"]`), probe = document.createElement('span'); probe.setAttribute('data-strip-page', '9999'); probe.setAttribute('data-ai', 'none'); node.append(probe);
  const grey = getComputedStyle(probe).backgroundColor; probe.remove();
  if (grey === 'rgba(0, 0, 0, 0)') throw Error('the probe cell took no colour');
  return { colour: getComputedStyle(target).backgroundColor, grey, fix: target.hasAttribute('data-fix'), current: target.hasAttribute('data-current') };
}, n);
async function settles(read, expected, message) {
  let last;
  await eventually(async () => { last = await read(); return JSON.stringify(last) === JSON.stringify(expected); }, message, 10000).catch(() => { assert.deepEqual(last, expected, message); });
}
// Page 2 has nothing that must be fixed: F1 and F5 必須檢查, F2 需要判斷, F3 (必須檢查) and F4 (需要判斷) in one box, and F6 for
// reference. Everything is grey on the drawing, the card and the overview until something is judged 有問題; 有問題 turns
// the box, the card edge and the overview cell red, except on the reference item; 只是資訊 turns a box green; once nothing
// stands the page is green. At desktop width the overview cells are read too; the phone layout has no page overview in
// AI 比對, so there only the drawing and the bottom sheet are checked, and pages change with 上一頁／下一頁.
async function judgeOnPageTwo(page, phone) {
  const press = locator => phone ? locator.tap() : locator.click();
  const goTo = async n => {
    // The boxes on screen now are marked: for an instant after the page changes they are still there (then taken away
    // while the new page is drawn), and a box found in that instant is gone before it can be pressed.
    await page.evaluate(() => document.querySelectorAll('.circuit-pdf-ai-mark').forEach(node => node.setAttribute('data-qa-before', '')));
    if (phone) {
      await press(panel(page).getByRole('button', { name: n === 2 ? '下一頁' : '上一頁', exact: true }).filter({ visible: true }).first());
      await eventually(async () => (await panel(page).locator('input[aria-label="目前頁碼"]').filter({ visible: true }).first().inputValue()) === String(n), `page ${n} is shown`);
    } else {
      // A click on a cell of the overview opens that page.
      await press(strip(page).locator(`[data-strip-page="${n}"]`));
      await page.waitForFunction(n => document.querySelector(`[data-strip-page="${n}"]`)?.hasAttribute('data-current'), n);
    }
    // Both pages have boxes: the new page is there once boxes are shown and none of them is one from before.
    await page.waitForFunction(() => document.querySelector('.circuit-pdf-ai-mark') && !document.querySelector('.circuit-pdf-ai-mark[data-qa-before]'), null, { timeout: 60000 });
    await rendered(page);
  };
  // What the page overview and the page status say: desktop only.
  const overview = async check => { if (!phone) await check(); };
  // Page 2's overview cell is read from page 1 (the page shown takes the marker colour).
  const pageTwoCell = async (expected, message) => {
    if (phone) return;
    await goTo(1);
    await settles(async () => { const read = await cell(page, 2); return { fix: read.fix, colour: read.colour === read.grey ? 'grey' : read.colour }; }, expected, message);
    await goTo(2);
  };
  const open = async id => { const box = mark(page, id); await box.scrollIntoViewIfNeeded(); await press(box); await card(page).getByRole('group', { name: `${id} 判定` }).waitFor(); };
  const answer = (id, words) => press(card(page).getByRole('group', { name: `${id} 判定` }).getByRole('button', { name: words, exact: true }));
  const close = async () => { await press(card(page).getByRole('button', { name: /^關閉這一/ })); await card(page).waitFor({ state: 'hidden' }); };
  const status = () => panel(page).locator('.circuit-pdf-ai-status').getAttribute('data-fix');
  // The width of a box at rest. Mobile emulation keeps the tapped box in :hover, so on the phone only its colour, line and tag
  // are compared.
  const restingAs = expected => { const copy = { ...expected }; if (phone) delete copy.width; return copy; };
  const resting = async id => restingAs(await outline(page, id));
  // A box being pointed at or holding the keyboard is drawn 3 px; move both away to read its own width.
  const rest = async () => {
    if (!phone) await page.mouse.move(2, 2);
    await eventually(() => page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); return !document.querySelector('.circuit-pdf-ai-mark:focus-within, .circuit-pdf-ai-mark:hover'); }), 'no box is pointed at or focused', 5000)
      .catch(async error => { console.error(await page.evaluate(() => [document.activeElement?.outerHTML.slice(0, 200), [...document.querySelectorAll('.circuit-pdf-ai-mark:hover')].map(node => node.dataset.markId)])); throw error; });
  };

  await goTo(2);
  await mark(page, 'F1').waitFor(); await rendered(page);
  await overview(async () => { assert.equal((await cell(page, 2)).fix, false, 'page 2 has nothing to fix'); assert.equal(await status(), null); });
  await settles(() => outline(page, 'F1'), { colour: GREY, style: 'solid', width: '2px', tag: 'F1' }, '必須檢查: a grey full line');
  await settles(() => outline(page, 'F2'), { colour: GREY, style: 'dashed', width: '2px', tag: '?F2' }, '需要判斷: a grey dashed line');
  await settles(() => outline(page, 'F3'), { colour: GREY, style: 'solid', width: '2px', tag: 'F3 等 2 項' }, 'a box of 必須檢查 and 需要判斷 nobody judged: grey, named by the more serious one');

  // A reference box judged 有問題 stays grey, thin and dashed; its tag ends with ✓; the page is still not to fix.
  const referenceToggle = panel(page).locator('.circuit-pdf-ai-reference-toggle').filter({ visible: true });
  if (await referenceToggle.count()) {
    if (await referenceToggle.getAttribute('aria-pressed') !== 'true') await press(referenceToggle);
    await mark(page, 'F6').waitFor();
    await settles(() => outline(page, 'F6'), { colour: GREY, style: 'dashed', width: 'thin', tag: 'F6' }, 'a reference box: grey, thin, dashed');
    await open('F6'); await answer('F6', '有問題');
    await eventually(async () => (await outline(page, 'F6')).tag === 'F6✓', 'the reference tag ends with ✓');
    await settles(() => outline(page, 'F6'), { colour: GREY, style: 'dashed', width: 'selected', tag: 'F6✓' }, 'a reference item judged 有問題 stays grey and dashed');
    assert.equal(await mark(page, 'F6').getAttribute('data-fix'), null);
    await settles(() => edge(page), GREY, 'its card edge stays grey');
    await close(); await rest();
    await settles(() => resting('F6'), restingAs({ colour: GREY, style: 'dashed', width: 'thin', tag: 'F6✓' }), 'closed, the reference box judged 有問題 is still thin, grey and dashed');
    await overview(async () => { assert.equal((await cell(page, 2)).fix, false, 'a reference item judged 有問題 does not make the page red'); assert.equal(await status(), null); });
    await pageTwoCell({ fix: false, colour: 'grey' }, 'the overview cell stays grey after a reference item is judged 有問題');
    await open('F6'); await answer('F6', '只是資訊');
    await mark(page, 'F6').and(panel(page).locator('[data-seen]')).waitFor();
    await close();
  } else assert.ok(phone, 'the 參考框 switch is shown at desktop width');

  // 必須檢查 judged 有問題: red, a full line, ✓; the card edge, the page status and the overview cell turn red.
  await open('F1');
  await settles(() => edge(page), GREY, 'the card of a 必須檢查 has a grey edge');
  await answer('F1', '有問題');
  await mark(page, 'F1').and(panel(page).locator('[data-fix]')).waitFor();
  await settles(() => outline(page, 'F1'), { colour: RED, style: 'solid', width: 'selected', tag: 'F1✓' }, 'judged 有問題: red and a full line, the tag ends with ✓');
  await settles(() => outline(page, 'F1', 'compare'), { colour: RED, style: 'solid', width: 'selected', tag: 'F1✓' }, 'red on the reference drawing too');
  await settles(() => edge(page), RED, 'the card of a finding judged 有問題 has a red edge');
  assert.equal(await card(page).getAttribute('data-fix'), 'true');
  await overview(async () => {
    await eventually(async () => (await cell(page, 2)).fix, 'the overview cell of page 2 is to fix');
    assert.equal(await status(), 'true', 'the page status says there is something to fix');
    assert.match(await strip(page).getAttribute('title'), /。紅色 2 頁（紅：/);
  });
  await close(); await rest();
  await settles(() => resting('F1'), restingAs({ colour: RED, style: 'solid', width: '2px', tag: 'F1✓' }), 'closed: a 必須檢查 judged 有問題 keeps the 2 px of its level, red and solid');
  await pageTwoCell({ fix: true, colour: RED }, 'the overview cell of page 2 is red after 有問題');
  // Changed to 只是資訊: green; with only 檢查／判斷 standing the page is grey again.
  await open('F1'); await answer('F1', '只是資訊');
  await mark(page, 'F1').and(panel(page).locator('[data-seen]')).waitFor();
  await settles(() => outline(page, 'F1'), { colour: GREEN, style: 'solid', width: 'selected', tag: 'F1' }, 'changed to 只是資訊: green');
  await settles(() => edge(page), GREEN, 'the card turns green with it');
  assert.equal(await mark(page, 'F1').getAttribute('data-fix'), null);
  await close();
  await overview(async () => { await eventually(async () => !(await cell(page, 2)).fix, 'page 2 is no longer to fix'); assert.equal(await status(), null); });
  await pageTwoCell({ fix: false, colour: 'grey' }, 'with only 檢查／判斷 left the overview cell of page 2 is grey again');

  // A box of several: 需要判斷 judged 有問題 makes the box red and names it; dismissing the other item keeps the card red.
  await open('F3');
  assert.equal(await card(page).locator('.circuit-finding-card-item').count(), 2);
  // Two findings on the very same spot, neither about a part: the card says it is one place.
  assert.match(await card(page).locator('h4').innerText(), /^這一處有 2 項/);
  assert.match(await card(page).locator('.circuit-finding-card-side').innerText(), /同一處的項目合成一個框/);
  assert.match(await mark(page, 'F3').getAttribute('title'), /^這一處有 2 項（F4、F3）：點一下看全部內容；按住拖曳可移動圖面$/);
  await settles(() => edge(page), GREY, 'the card of a box of 必須檢查 and 需要判斷 is grey');
  await answer('F4', '有問題');
  await eventually(async () => (await outline(page, 'F3')).tag === '?F4✓ 等 2 項', 'the box is named by the item to be fixed');
  await settles(() => outline(page, 'F3'), { colour: RED, style: 'solid', width: 'selected', tag: '?F4✓ 等 2 項' }, 'an untouched 必須檢查 and a 需要判斷 judged 有問題 in one box: red, named by the one judged');
  await settles(() => edge(page), RED, 'the card of the box is red');
  await answer('F3', '只是資訊');
  await eventually(async () => (await card(page).locator('.circuit-finding-card-item[data-seen]').count()) === 1, 'F3 is looked at');
  await settles(() => edge(page), RED, 'one item looked at, another still to fix: the card stays red, not green');
  assert.equal(await card(page).getAttribute('data-seen'), null);
  assert.equal(await card(page).getAttribute('data-fix'), 'true');
  assert.deepEqual(await card(page).locator('.circuit-finding-card-item').evaluateAll(nodes => nodes.map(node => [node.querySelector('[role="group"]').getAttribute('aria-label').split(' ')[0], node.hasAttribute('data-fix'), node.hasAttribute('data-seen')]).sort()),
    [['F3', false, true], ['F4', true, false]]);
  await settles(() => outline(page, 'F3'), { colour: RED, style: 'solid', width: 'selected', tag: '?F4✓ 等 2 項' }, 'the box stays red while F4 is to fix');
  await overview(async () => { assert.equal((await cell(page, 2)).fix, true, 'the page is to fix while F4 is'); });
  await answer('F4', '只是資訊');
  await mark(page, 'F3').and(panel(page).locator('[data-seen]')).waitFor();
  await settles(() => edge(page), GREEN, 'every item looked at: the card is green');
  await close();

  // 需要判斷 judged 只是資訊.
  await open('F2'); await answer('F2', '只是資訊');
  await mark(page, 'F2').and(panel(page).locator('[data-seen]')).waitFor();
  await close();
  // The last finding standing, an untouched 必須檢查, judged 只是資訊 directly (no 有問題 first): its tag stays F5 and its box
  // still turns green, with nothing else done.
  await open('F5');
  await settles(() => edge(page), GREY, 'an untouched 必須檢查 card is grey');
  await answer('F5', '只是資訊');
  await settles(() => outline(page, 'F5'), { colour: GREEN, style: 'solid', width: 'selected', tag: 'F5' }, 'the last untouched 必須檢查 judged 只是資訊 turns green at once');
  await settles(() => outline(page, 'F5', 'compare'), { colour: GREEN, style: 'solid', width: 'selected', tag: 'F5' }, 'green on the reference drawing too');
  await close();
  await pageTwoCell({ fix: false, colour: GREEN }, 'nothing left standing on page 2: green');
  await goTo(1);
}
// The saved review of the page as the storage mock holds it.
const stored = page => page.evaluate(() => (window.__circuitAiReviews || []).map(row => ({ revision: row.revision, findings: row.report.findings.map(item => ({ id: item.id, decision: item.decision, note: item.reviewNote, by: item.reviewedBy, at: Boolean(item.reviewedAt) })) }))[0]);
// Another person saves meanwhile: change the stored row and bump its revision, as a save from another tab would.
const otherPersonSaves = (page, id, change) => page.evaluate(({ id, change }) => {
  const row = window.__circuitAiReviews[0];
  Object.assign(row.report.findings.find(item => item.id === id), change.reviewedBy ? { ...change, reviewedAt: new Date().toISOString() } : change);
  row.revision++;
}, { id, change });
// One valid saved review, stored through the real saveCircuitPdfAiReview so it passes the same validation as a real one
// (possible-issue checks have a finding of their category, no-visible-issue has none).
const seed = (page, ids) => page.evaluate(async ({ baselineId, workingId }) => {
  const { saveCircuitPdfAiReview } = await import('/src/components/circuit-changes/pdfAiReviewStorage.ts');
  const now = new Date().toISOString(), key = `v1:${baselineId}:${workingId}:1:1`;
  const f = (n, title, box, extra = {}) => ({ id: `F${n}`, title, category: 'connectivity', priority: 'high', certainty: 'suspected', location: '左上（橫 14%、直 23%）',
    officialEvidence: `基準版：U${n} 第 2 腳和 U1.3 接在一起（線名 QA_NET_${n}）`, workingEvidence: `比對版：U${n} 第 2 腳和 U1.4 接在一起（線名 QA_NET_${n}B）`, suggestion: '打開兩版核對這支腳接到哪裡。',
    officialBox: box, workingBox: box, decision: 'pending', reviewNote: '', reviewedAt: '', reviewedBy: '', ...extra });
  const long = '這一段是很長的說明，用來確認卡片內容很長的時候，判定的三個按鈕和備註欄還是留在卡片下緣、不用捲動就按得到。'.repeat(6);
  const findings = [
    f(1, 'U5 第 2 腳接的地方不一樣', { x: .075, y: .14, width: .06, height: .055 }),
    f(2, '字改了：QA4_GP61_BUS_R_SDA → QA4_GP60_BUS_R_SDA', { x: .29, y: .125, width: .09, height: .03 }, { category: 'net-name', priority: 'medium' }),
    // F3 and F4 are two pins of one part whose boxes touch: one box with a card of two. Only one part's boxes are joined
    // (owner 2026-12-24: 「改成只合併同一顆零件的」).
    f(3, 'U7 第 4 腳接的地方不一樣', { x: .53, y: .45, width: .06, height: .055 }),
    f(4, 'U7 第 9 腳接的地方不一樣', { x: .535, y: .455, width: .06, height: .055 }),
    f(5, '參考：2 顆電阻、電容的腳接的地方和基準版不一樣（電阻電容的第 1、2 腳不列為問題）：C7、R5', { x: .22, y: .60, width: .06, height: .055 }, { priority: 'low', certainty: 'unclear' }),
    // F7 is a pin of another part inside the box of F6: they stay two boxes, the small one on top.
    f(6, 'U9 第 1 腳接的地方不一樣', { x: .78, y: .70, width: .14, height: .16 }, { officialEvidence: long, workingEvidence: long }),
    f(7, 'U11 第 3 腳接的地方不一樣', { x: .79, y: .715, width: .03, height: .03 }),
    // 需要判斷 (2026-12-04: grey and dashed, never red until somebody judges it 有問題).
    f(8, '本頁未對到 R99，比對版第 6 頁有同名標示', { x: .40, y: .76, width: .06, height: .055 }, { category: 'label-name', priority: 'medium', certainty: 'unclear' }),
  ];
  const checks = names => ['connectivity', 'net-name', 'label-name'].map(category => ({ category, state: names.includes(category) ? 'possible-issue' : 'no-visible-issue', note: 'QA' }));
  await saveCircuitPdfAiReview('series:qa', { version: 1, id: crypto.randomUUID(), key, officialVersionId: baselineId, workingVersionId: workingId, officialPage: 1, workingPage: 1,
    officialName: 'Reference.pdf', workingName: 'Own.pdf', createdAt: now, updatedAt: now, generatedBy: 'QA', modelLabel: '本機比對', summary: 'QA',
    checks: checks(['connectivity', 'net-name', 'label-name']), findings, source: 'local',
    local: { identical: false, changed: 8, removed: 0, added: 0, moved: 0, graphic: 0, omitted: 0, common: 0, method: 14, fullPaint: 'different', graphicsComparable: true } }, 0);
  // Page 2 has nothing that must be fixed: one 必須檢查 (F1) and one 需要判斷 (F2), so its overview cell is grey until one is judged 有問題.
  await saveCircuitPdfAiReview('series:qa', { version: 1, id: crypto.randomUUID(), key: `v1:${baselineId}:${workingId}:2:2`, officialVersionId: baselineId, workingVersionId: workingId, officialPage: 2, workingPage: 2,
    officialName: 'Reference.pdf', workingName: 'Own.pdf', createdAt: now, updatedAt: now, generatedBy: 'QA', modelLabel: '本機比對', summary: 'QA',
    checks: checks(['connectivity', 'net-name', 'label-name']), source: 'local', findings: [
      f(1, '字改了：QA_NET_2_00 → QA_NET_2_0O', { x: .16, y: .13, width: .09, height: .03 }, { category: 'net-name', priority: 'medium' }),
      f(2, '本頁未對到 R98，比對版第 6 頁有同名標示', { x: .53, y: .45, width: .06, height: .055 }, { category: 'label-name', priority: 'medium', certainty: 'unclear' }),
      // F3 and F4 mark the very same spot, so they are one box with a card of two whatever they are about (the one
      // underneath could not be clicked otherwise).
      f(3, '字改了：QA_NET_2_31 → QA_NET_2_3l', { x: .29, y: .60, width: .06, height: .055 }, { category: 'net-name', priority: 'medium' }),
      f(4, '本頁未對到 R97，比對版第 6 頁有同名標示', { x: .29, y: .60, width: .06, height: .055 }, { category: 'label-name', priority: 'medium', certainty: 'unclear' }),
      f(5, '字改了：QA_NET_2_14 → QA_NET_2_I4', { x: .75, y: .30, width: .09, height: .03 }, { category: 'net-name', priority: 'medium' }),
      f(6, '參考：2 顆電阻、電容的腳接的地方和基準版不一樣（電阻電容的第 1、2 腳不列為問題）：C8、R6', { x: .10, y: .76, width: .06, height: .055 }, { priority: 'low', certainty: 'unclear' }),
    ],
    local: { identical: false, changed: 6, removed: 0, added: 0, moved: 0, graphic: 0, omitted: 0, common: 0, method: 14, fullPaint: 'different', graphicsComparable: true } }, 0);
}, ids);

(async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const fixture = createCircuitChangesServer(), report = { result: 'running', checks: [] };
  const ok = text => { report.checks.push(text); console.log('✓ ' + text); };
  const at = '2026-12-04T00:00:00.000Z';
  fixture.state.sets.set('qa-group-a', { id: 'qa-group-a', seriesId: 'series:qa', workspaceId: 'bom:qa-board:v2:qa0002', projectId: 'qa-project', title: 'QA', fromLabel: 'V1', toLabel: 'V2', createdAt: at, updatedAt: at, createdBy: '00000000-0000-4000-8000-000000000001' });
  const materialMock = path.resolve('tests/support/materialWorkspaceMock.js');
  const { createServer } = await import('vite');
  let server, browser;
  const contexts = [], errors = [];
  try {
    server = await createServer({ configFile: false, root: process.cwd(), logLevel: 'error', cacheDir: path.join(evidence, 'vite-cache'), resolve: { alias: [
      { find: /^@\/(components\/auth\/UserContext|hooks\/usePermissions|components\/test-projects\/TestProjectProvider)$/, replacement: materialMock },
      { find: '@/integrations/supabase/client', replacement: path.resolve('tests/support/circuitChangesSupabaseMock.js') },
      { find: /^\.\/(materialBomStorage|useMaterialBomPresence|materialRequestAudit)$/, replacement: materialMock },
      { find: '@', replacement: path.resolve('src') },
    ] }, worker: { format: 'es' }, optimizeDeps: { entries: ['tests/support/circuitChangesFixture.jsx'], include: ['react/jsx-dev-runtime', 'exceljs', 'pdfjs-dist'] }, server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, fs: { allow: [process.cwd(), evidence, fs.realpathSync('node_modules')] } }, plugins: [
      { name: 'card-judge-storage', enforce: 'pre', resolveId(source, importer) { if (!importer?.replaceAll('\\', '/').includes('/circuit-changes/')) return; if (source === './storage') return path.resolve('tests/support/circuitChangesStorageMock.js'); if (source === './pdfStorage') return path.resolve('tests/support/circuitChangesPdfStorageMock.js'); if (source === './officialPdfStorage') return path.resolve('tests/support/circuitPdfOfficialMock.js'); } },
      { name: 'card-judge-http', configureServer(vite) { vite.middlewares.use(fixture.middleware); vite.middlewares.use((req, res, next) => { if (req.url?.split('?')[0] !== '/') return next(); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/support/circuitChangesFixture.jsx"></script></html>'); }); } },
    ] });
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ channel: process.env.CI ? 'chromium' : 'chrome' });
    const registry = () => fixture.state.pdfRegistries.get('series:qa');
    const ids = () => { const documents = registry().documents; return { baselineId: documents.find(row => row.name === 'Reference.pdf').id, workingId: documents.find(row => row.name === 'Own.pdf').id }; };
    const open = async (width, height, account, label) => {
      const phone = width < 1024;
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', locale: 'zh-TW', ...(phone ? { hasTouch: true, isMobile: true } : {}) }); contexts.push(context);
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage(); page.on('pageerror', error => errors.push(`${label}: ${error.message}`)); page.setDefaultTimeout(60000);
      await page.goto(`${origin}/?qaMainRows&qaPages&qaUser=${account}`, { timeout: 180000 }); await page.getByTestId('material-table-card').waitFor();
      if (phone) { await page.getByRole('button', { name: '排序與工具', exact: true }).tap(); await page.getByTestId('material-mobile-tools').waitFor(); }
      await page.getByTestId('material-circuit-changes').filter({ visible: true }).click(); await dialog(page).waitFor();
      return page;
    };

    // ---------- desktop 1440 ----------
    {
      const page = await open(1440, 884, 'A', 'desktop');
      await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await panel(page).waitFor();
      const upload = (name, label) => ({ name, mimeType: 'application/pdf', buffer: sheet(label) });
      await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(upload('Reference.pdf', 'REFERENCE')); await rendered(page);
      await dialog(page).getByRole('tab', { name: /^官方版本/ }).click();
      await dialog(page).getByRole('button', { name: '設為官方版本：Reference.pdf', exact: true }).click();
      await dialog(page).getByRole('button', { name: '確定更換', exact: true }).click();
      await eventually(() => fixture.state.pdfOfficials.get('series:qa')?.documentId === registry().documents[0].id, 'Reference.pdf becomes the official version');
      await dialog(page).getByRole('tab', { name: /^線路 Review/ }).click(); await rendered(page);
      await panel(page).locator('input[aria-label="選擇原理圖 PDF"]').setInputFiles(upload('Own.pdf', 'OWN'));
      await eventually(() => registry().documents.length === 2, 'Own.pdf is listed'); await rendered(page);
      await seed(page, ids());
      await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
      await marksShown(page, 5);
      // 2026-12-04: 必須馬上修正 is red and thick with 「!」; 必須檢查 grey; 需要判斷 grey dashed with 「?」. Page 1 has findings
      // that must be fixed, so its overview cell is to fix; page 2 has only 檢查／判斷 and is not.
      await settles(() => outline(page, 'F1'), { colour: RED, style: 'solid', width: '3px', tag: '!F1' }, '必須馬上修正: red');
      assert.equal(await mark(page, 'F1').evaluate(node => getComputedStyle(node, '::before').borderTopWidth), '3px', '必須馬上修正 is thicker');
      await settles(() => outline(page, 'F2'), { colour: GREY, style: 'solid', width: '2px', tag: 'F2' }, '必須檢查: grey');
      await settles(() => outline(page, 'F8'), { colour: GREY, style: 'dashed', width: '2px', tag: '?F8' }, '需要判斷: grey dashed');
      assert.equal(await mark(page, 'F2').getAttribute('data-fix'), null);
      assert.equal(await mark(page, 'F8').getAttribute('data-fix'), null);
      assert.equal((await cell(page, 1)).fix, true, 'page 1 is to fix');
      await settles(async () => { const read = await cell(page, 2); return { fix: read.fix, grey: read.colour === read.grey }; }, { fix: false, grey: true }, 'page 2 (only 檢查／判斷) keeps the grey of the row');
      assert.notEqual((await cell(page, 2)).grey, RED);
      assert.equal(await panel(page).locator('.circuit-pdf-ai-status').getAttribute('data-fix'), 'true');
      assert.match(await strip(page).getAttribute('title'), /。紅色 1 頁（紅：有必須馬上修正的，或你判定「有問題」的；綠：兩版相同、沒有差異，或列出的項目你都判定「只是資訊」了；灰：其餘，只有要檢查、要判斷、參考或沒辦法確認的，以及還沒比對的；橘框：基準版頁碼待確認）。/);
      assert.match(await panel(page).locator('.circuit-pdf-ai-legend').getAttribute('title'), /紅色的框是必須馬上修正的，或你判定有問題的（參考項目除外）；灰色的框是要檢查、要判斷或參考的。/);
      ok('desktop: 必須馬上修正 red and thick with !, 必須檢查 grey, 需要判斷 grey dashed with ?; only page 1 (something to fix) is red in the overview');

      // One click on a box: the card, with the three answers and the note right there.
      await mark(page, 'F1').click(); await card(page).waitFor();
      const choices = card(page).getByRole('group', { name: 'F1 判定' }).getByRole('button');
      assert.deepEqual((await choices.allTextContents()).map(text => text.trim()), ['有問題', '只是資訊', '待判定']);
      assert.deepEqual(await choices.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))), ['false', 'false', 'false'], 'nothing chosen before anybody judged it');
      assert.ok(await card(page).getByLabel('F1 判定備註').isVisible());
      assert.equal((await card(page).locator('.circuit-finding-judge-status').innerText()).trim(), '還沒有人判定這一項');
      for (const button of await choices.all()) assert.ok((await button.getAttribute('title')).length > 8, 'each answer says what it is for');
      await within(page, card(page), 'the card');
      await page.screenshot({ path: path.join(evidence, 'card-1440.png') });
      ok('desktop: one click on a box opens the card with 有問題 / 只是資訊 / 待判定 and 判定備註, nothing chosen yet');

      // 只是資訊: one click, saved, the box turns green on both drawings.
      await card(page).getByRole('button', { name: '只是資訊', exact: true }).click();
      await mark(page, 'F1').and(panel(page).locator('[data-seen]')).waitFor();
      await card(page).locator('.circuit-finding-judge-status[data-state="saved"]').waitFor();
      assert.equal(await mark(page, 'F1', 'compare').getAttribute('data-seen'), 'true', 'green on the reference drawing too');
      // The site's reduced-motion rule makes every change a 0.01 ms transition, so the colour is read once it has settled.
      await eventually(async () => (await mark(page, 'F1').evaluate(node => getComputedStyle(node, '::before').borderTopColor)) === 'rgb(22, 163, 74)', 'the box of F1 is green');
      assert.equal((await mark(page, 'F1').locator('span').innerText()).trim(), 'F1');
      let row = await stored(page); assert.deepEqual(row.findings[0], { id: 'F1', decision: 'dismissed', note: '', by: 'QA 目前使用者', at: true });
      assert.match(await card(page).locator('.circuit-finding-judge-status').innerText(), /已儲存 · QA 目前使用者/);
      assert.match(await panel(page).locator('.circuit-pdf-ai-status').innerText(), /1 項已看過/);
      ok('desktop: 只是資訊 is one click: saved with who and when, the box is green on both drawings, the page says 1 項已看過');

      // 有問題: chosen, then written; 儲存備註 saves the words.
      await mark(page, 'F2').click(); await card(page).getByRole('group', { name: 'F2 判定' }).waitFor();
      await settles(() => edge(page), GREY, 'the card of a 必須檢查 has a grey edge before anybody judged it');
      assert.equal(await card(page).getAttribute('data-fix'), null);
      await card(page).getByRole('button', { name: '有問題', exact: true }).click();
      await eventually(async () => (await stored(page)).findings[1].decision === 'confirmed', 'F2 confirmed');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'F2 判定備註', 'the note is ready to type into');
      await page.keyboard.type('線名打錯一碼，要改回 GP61');
      await card(page).locator('.circuit-finding-judge-status[data-state="unsaved"]').waitFor();
      const saveNote = card(page).getByRole('button', { name: '儲存備註', exact: true });
      assert.ok((await saveNote.getAttribute('title')).includes('Ctrl + Enter'));
      await saveNote.click();
      await card(page).locator('.circuit-finding-judge-status[data-state="saved"]').waitFor();
      row = await stored(page); assert.deepEqual(row.findings[1], { id: 'F2', decision: 'confirmed', note: '線名打錯一碼，要改回 GP61', by: 'QA 目前使用者', at: true });
      assert.equal((await mark(page, 'F2').locator('span').innerText()).trim(), 'F2✓');
      await settles(() => outline(page, 'F2'), { colour: RED, style: 'solid', width: 'selected', tag: 'F2✓' }, 'a 必須檢查 judged 有問題 is red and a full line');
      await settles(() => edge(page), RED, 'its card edge turns red');
      ok('desktop: 有問題 saves at once and puts the cursor in the note; 儲存備註 stores the words; the tag ends with ✓; the grey box and card edge turn red');

      // 待判定 + Ctrl+Enter, on a card with long evidence: the answers stay in reach.
      await mark(page, 'F6').click(); await card(page).getByRole('group', { name: 'F6 判定' }).waitFor();
      const act = card(page).locator('.circuit-finding-card-act');
      await within(page, act, 'the answers of a long card');
      const cardBox = await card(page).boundingBox(), actBox = await act.boundingBox();
      assert.ok(actBox.y + actBox.height <= cardBox.y + cardBox.height + 1, 'the answers are inside the card without scrolling');
      assert.ok(await card(page).evaluate(node => node.scrollHeight > node.clientHeight + 20), 'the evidence is long enough to scroll');
      await card(page).getByRole('button', { name: '待判定', exact: true }).click();
      await page.keyboard.type('要問 layout 這支腳是不是改接');
      await page.keyboard.press('Control+Enter');
      await eventually(async () => { const item = (await stored(page)).findings[5]; return item.decision === 'pending' && item.note === '要問 layout 這支腳是不是改接' && item.at; }, 'F6 pending with its note');
      assert.equal((await mark(page, 'F6').locator('span').innerText()).trim(), '!F6待');
      ok('desktop: on a long card the answers stay at the bottom; 待判定 then Ctrl + Enter saves the note; the tag ends with 待');

      // Esc while a note is half written: saved before the card goes.
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      await mark(page, 'F7').click(); await card(page).getByRole('group', { name: 'F7 判定' }).waitFor();
      await card(page).getByLabel('F7 判定備註').click(); await page.keyboard.type('寫到一半就按 Esc');
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      await eventually(async () => (await stored(page)).findings[6].note === '寫到一半就按 Esc', 'F7 note saved on close');
      assert.equal((await mark(page, 'F7').locator('span').innerText()).trim(), '!F7待');
      ok('desktop: Esc with a note half written saves it first (nothing typed is lost)');

      // Boxes of different parts are not joined, even one lying inside the other (owner 2026-12-24: 「改成只合併同一顆零件
      // 的」): F7 is a pin of U11 inside the box of U9 (F6). Two boxes; the small one is on top, also after the pointer was
      // on the big one, and its whole outline takes the click.
      assert.equal(await mark(page, 'F6').getAttribute('data-mark-ids'), 'F6'); assert.equal(await mark(page, 'F7').getAttribute('data-mark-ids'), 'F7');
      assert.equal(await mark(page, 'F7').getAttribute('data-group'), null);
      for (const pane of ['compare', 'active']) assert.equal(await panel(page).locator(`[data-pane="${pane}"] .circuit-pdf-ai-mark`).count(), 6, `seven findings shown, two of one part in one box: six boxes on ${pane}`);
      const bigBox = await mark(page, 'F6').boundingBox(), smallBox = await mark(page, 'F7').boundingBox();
      assert.ok(smallBox.x > bigBox.x && smallBox.y > bigBox.y && smallBox.x + smallBox.width < bigBox.x + bigBox.width && smallBox.y + smallBox.height < bigBox.y + bigBox.height, 'the box of F7 lies inside the box of F6');
      await page.mouse.move(bigBox.x + bigBox.width / 2, bigBox.y + bigBox.height / 2);
      await page.mouse.move(smallBox.x + smallBox.width / 2, smallBox.y + smallBox.height / 2, { steps: 4 });
      await page.mouse.down(); await page.mouse.up();
      await card(page).getByRole('group', { name: 'F7 判定' }).waitFor();
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 1, 'the card of the small box holds F7 alone');
      await page.screenshot({ path: path.join(evidence, 'box-inside-box-1440.png') });
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      // On its outline, just outside the area it marks: still F7.
      await page.mouse.click(smallBox.x - 2, smallBox.y + smallBox.height / 2);
      await card(page).getByRole('group', { name: 'F7 判定' }).waitFor();
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      // The rest of the big box is the big box.
      await page.mouse.click(bigBox.x + bigBox.width - 6, bigBox.y + bigBox.height - 6);
      await card(page).getByRole('group', { name: 'F6 判定' }).waitFor();
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 1, 'the card of the big box holds F6 alone');
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      ok('desktop: boxes of different parts stay two boxes even when one lies inside the other: the small one opens its own card (after pointing at the big one too, and on its outline), the big one its own');

      // A box of several: each item judged by itself.
      const group = panel(page).locator('[data-pane="active"] .circuit-pdf-ai-mark[data-group]').first();
      await group.click(); await card(page).waitFor();
      assert.equal(await card(page).locator('.circuit-finding-card-item').count(), 2);
      // Two pins of one part: the box and its card say which part it is.
      assert.equal(await group.getAttribute('data-mark-ids'), 'F3 F4');
      assert.match(await group.getAttribute('title'), /^U7 這顆零件有 2 項（F3、F4）：點一下看全部內容；按住拖曳可移動圖面$/);
      assert.match(await group.getAttribute('aria-label'), /^AI 標記，U7 這顆零件有 2 項：F3 U7 第 4 腳接的地方不一樣；F4 U7 第 9 腳接的地方不一樣$/);
      assert.match(await card(page).locator('h4').innerText(), /^U7 這顆零件有 2 項/);
      assert.match(await card(page).locator('.circuit-finding-card-side').innerText(), /同一顆零件的項目合成一個框/);
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 2, 'each item has its own answers');
      await page.screenshot({ path: path.join(evidence, 'group-1440.png') });
      const idsOf = tags => tags.map(tag => (tag.match(/F\d+/) || [''])[0]);
      const orderAtOpen = idsOf(await card(page).locator('.circuit-finding-card-item .circuit-finding-card-tag').allTextContents());
      const f3Note = card(page).getByLabel('F3 判定備註');
      // Somebody else judges F3 meanwhile, nothing typed here: theirs is shown, nothing overwritten.
      await otherPersonSaves(page, 'F3', { decision: 'dismissed', reviewNote: '同事寫的：這是故意改的', reviewedBy: 'QA 第二位同仁' });
      await card(page).getByRole('group', { name: 'F3 判定' }).getByRole('button', { name: '有問題', exact: true }).click();
      const alert = card(page).locator('.circuit-finding-judge-error');
      await alert.waitFor();
      assert.match(await alert.innerText(), /QA 第二位同仁剛剛也判定了 F3，所以你這次的沒有存進去，也沒有蓋掉他的。現在看到的判定是他的/);
      await eventually(async () => (await f3Note.inputValue()) === '同事寫的：這是故意改的', 'their note is shown');
      assert.deepEqual(await card(page).getByRole('group', { name: 'F3 判定' }).getByRole('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))), ['false', 'true', 'false'], 'their answer is the one pressed');
      row = await stored(page); assert.deepEqual(row.findings[2], { id: 'F3', decision: 'dismissed', note: '同事寫的：這是故意改的', by: 'QA 第二位同仁', at: true }, 'theirs is not overwritten');
      assert.deepEqual(idsOf(await card(page).locator('.circuit-finding-card-item .circuit-finding-card-tag').allTextContents()), orderAtOpen, 'the items keep their order while the card is open');
      // The same again while something typed here is waiting: the typed words stay, theirs is shown above them, and nothing
      // is saved until a button is pressed (leaving the field does not write over the other person's).
      await f3Note.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('我自己寫的一句');
      await otherPersonSaves(page, 'F3', { decision: 'confirmed', reviewNote: '同事第二次寫的', reviewedBy: 'QA 第二位同仁' });
      await page.keyboard.press('Control+Enter');
      await card(page).locator('.circuit-finding-judge-said').waitFor();
      assert.match(await card(page).locator('.circuit-finding-judge-said').innerText(), /QA 第二位同仁存的備註：同事第二次寫的/);
      assert.equal(await f3Note.inputValue(), '我自己寫的一句', 'what was typed here stays');
      const revisionBeforeBlur = (await stored(page)).revision;
      await card(page).locator('h4').click();
      await eventually(async () => !(await f3Note.evaluate(node => node === document.activeElement)), 'the note field is left');
      // A save on leaving the field would be immediate in the mock; give it a moment to (wrongly) happen before checking.
      await page.waitForTimeout(600);
      row = await stored(page);
      assert.equal(row.revision, revisionBeforeBlur, 'leaving the field saves nothing');
      assert.deepEqual(row.findings[2], { id: 'F3', decision: 'confirmed', note: '同事第二次寫的', by: 'QA 第二位同仁', at: true }, 'leaving the field does not write over theirs');
      await card(page).locator('.circuit-finding-judge-error').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(evidence, 'other-person-1440.png') });
      await card(page).getByRole('button', { name: '再存一次', exact: true }).click();
      await eventually(async () => { const item = (await stored(page)).findings[2]; return item.note === '我自己寫的一句' && item.by === 'QA 目前使用者' && item.decision === 'confirmed'; }, 'pressing 再存一次 saves the typed note');
      await card(page).locator('.circuit-finding-judge-said').waitFor({ state: 'hidden' });
      await card(page).getByRole('group', { name: 'F3 判定' }).getByRole('button', { name: '只是資訊', exact: true }).click();
      await eventually(async () => (await stored(page)).findings[2].decision === 'dismissed', 'F3 back to 只是資訊');
      // Somebody else changed another finding of the page meanwhile: ours goes on top of theirs, silently.
      await otherPersonSaves(page, 'F7', { reviewNote: '別人補的一句' });
      await card(page).getByRole('group', { name: 'F4 判定' }).getByRole('button', { name: '只是資訊', exact: true }).click();
      await eventually(async () => { const items = (await stored(page)).findings; return items[3].decision === 'dismissed' && items[6].note === '別人補的一句'; }, 'F4 saved on top of the other change');
      await group.and(panel(page).locator('[data-seen]')).waitFor();
      ok('desktop: a box of several judges each item in a fixed order; another person\'s judgement of the same item is shown and kept (nothing typed: their note shown; typed: the typed words stay, theirs above, leaving the field saves nothing, 再存一次 saves); a change elsewhere on the page is kept; the box turns green once every item in it is 只是資訊');
      await card(page).getByRole('button', { name: '關閉這一處的內容', exact: true }).click(); await card(page).waitFor({ state: 'hidden' });

      // 參考框: a reference item is judged the same way.
      await panel(page).locator('.circuit-pdf-ai-reference-toggle').click();
      await mark(page, 'F5').click(); await card(page).waitFor();
      await card(page).getByRole('button', { name: '只是資訊', exact: true }).click();
      await mark(page, 'F5').and(panel(page).locator('[data-seen]')).waitFor();
      await page.keyboard.press('Escape'); await card(page).waitFor({ state: 'hidden' });
      ok('desktop: a reference item (參考框 on) turns green the same way');
      // The row of tools stays readable with the longer page result: no button is squeezed or lies over its neighbour.
      const tools = await page.evaluate(() => ['.circuit-pdf-ai-status', '.circuit-pdf-ai-legend', '.circuit-pdf-ai-reference-toggle', '.circuit-pdf-ai-marks-toggle', '.circuit-pdf-ai-run'].map(selector => { const node = [...document.querySelectorAll('[data-testid="circuit-pdf-panel"] ' + selector)].find(item => item.getClientRects().length); if (!node) return { selector, missing: true }; const r = node.getBoundingClientRect(); return { selector, left: Math.round(r.left), right: Math.round(r.right), cut: node.scrollWidth > node.clientWidth + 1 }; }));
      const shownTools = tools.filter(item => !item.missing);
      assert.ok(shownTools.some(item => /toggle/.test(item.selector)), 'the tool row is shown: ' + JSON.stringify(tools));
      for (let i = 1; i < shownTools.length; i++) assert.ok(shownTools[i].left >= shownTools[i - 1].right - 1, `${shownTools[i].selector} lies over ${shownTools[i - 1].selector}: ` + JSON.stringify(tools));
      for (const item of shownTools.filter(item => /toggle/.test(item.selector))) assert.equal(item.cut, false, `${item.selector} is squeezed: ` + JSON.stringify(tools));
      ok('desktop: the AI 比對 tool-row buttons do not overlap and the toggles are not squeezed');

      // 放大看兩版 still opens the review at the item, with the same three answers and what was judged.
      await mark(page, 'F2').click(); await card(page).waitFor();
      await card(page).getByRole('button', { name: '放大看兩版', exact: true }).click();
      const review = reviewDialog(page);
      await review.waitFor();
      const decisions = review.getByRole('group', { name: 'F2 判定' }).getByRole('button');
      await decisions.first().waitFor();
      assert.deepEqual((await decisions.allTextContents()).map(text => text.trim()), ['有問題', '只是資訊', '待判定']);
      assert.deepEqual(await decisions.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))), ['true', 'false', 'false']);
      assert.equal(await review.getByLabel('F2 判定備註').inputValue(), '線名打錯一碼，要改回 GP61');
      await review.getByRole('button', { name: /^(關閉 AI 比對|Close)$/ }).first().click(); await review.waitFor({ state: 'hidden' });
      ok('desktop: 放大看兩版 opens the review at the item with the same three answers, the one chosen and the note');
      await judgeOnPageTwo(page, false);
      ok('desktop: a page with only 必須檢查／需要判斷 is grey (box, card edge, overview); a reference box judged 有問題 stays thin grey dashed with ✓ and the page grey; 有問題 turns a box, its card and the overview cell red; 只是資訊 green; a box of 檢查 + 判斷 judged 有問題 is red and named by it, and stays red with its other item looked at; the last untouched 必須檢查 judged 只是資訊 directly turns green; then the page is green');
    }

    // ---------- a view-only account ----------
    {
      const page = await open(1440, 884, 'view', 'view-only');
      await seed(page, ids());
      await page.evaluate(() => { const item = window.__circuitAiReviews[0].report.findings[0]; Object.assign(item, { decision: 'confirmed', reviewNote: '線接錯了', reviewedBy: 'QA 目前使用者', reviewedAt: new Date().toISOString() }); });
      await dialog(page).getByRole('tab', { name: /^AI 比對/ }).click();
      await marksShown(page, 5);
      await mark(page, 'F1').click(); await card(page).waitFor();
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 0, 'no answer buttons for a view-only account');
      const said = (await card(page).locator('.circuit-finding-judge').innerText()).replace(/\s+/g, ' ');
      assert.match(said, /判定： ?有問題 ?· QA 目前使用者/); assert.match(said, /線接錯了/); assert.match(said, /這個帳號在這裡只能看，不能判定。/);
      await page.screenshot({ path: path.join(evidence, 'view-only-1440.png') });
      ok('view-only account: no answer buttons; the card shows what was judged and 「這個帳號在這裡只能看，不能判定。」');
    }

    // ---------- phone 390 × 844 (mobile emulation with touch) ----------
    {
      const page = await open(390, 844, 'A', 'phone');
      await seed(page, ids());
      await dialog(page).getByRole('tab', { name: /^AI 比對/ }).tap();
      await marksShown(page, 3);
      const first = mark(page, 'F1'); await first.scrollIntoViewIfNeeded(); await first.tap(); await card(page).waitFor();
      const sheetBox = await within(page, card(page), 'the phone sheet');
      assert.ok(Math.abs(sheetBox.y + sheetBox.height - 844) <= 1 && sheetBox.x === 0 && Math.abs(sheetBox.width - 390) <= 1, 'a bottom sheet across the screen: ' + JSON.stringify(sheetBox));
      const item = card(page).locator('.circuit-finding-card-item').filter({ has: page.getByRole('group', { name: 'F1 判定' }) });
      const scope = (await item.count()) ? item : card(page);
      const buttons = scope.getByRole('group', { name: 'F1 判定' }).getByRole('button');
      assert.equal(await buttons.count(), 3);
      for (const button of await buttons.all()) { await button.scrollIntoViewIfNeeded(); const box = await button.boundingBox(); assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, 'a thumb-sized answer inside the screen: ' + JSON.stringify(box)); }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'no sideways scrolling');
      assert.equal(await scope.getByLabel('F1 判定備註').evaluate(node => getComputedStyle(node).fontSize), '16px', 'the phone does not zoom into the note');
      // Nothing covers the answers: the element at the centre of each is the button itself.
      for (const button of await buttons.all()) assert.equal(await button.evaluate(node => { const r = node.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return node === top || node.contains(top); }), true, 'nothing lies over an answer');
      await page.screenshot({ path: path.join(evidence, 'card-390.png') });
      await buttons.nth(0).tap();
      await eventually(async () => (await stored(page)).findings[0].decision === 'confirmed', 'phone F1 confirmed');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'F1 判定備註');
      await page.keyboard.type('手機上寫的：這支腳接錯');
      const save = scope.getByRole('button', { name: '儲存備註', exact: true }); await save.scrollIntoViewIfNeeded();
      const saveBox = await save.boundingBox(); assert.ok(saveBox.height >= 44, '儲存備註 is thumb-sized: ' + JSON.stringify(saveBox));
      await save.tap();
      await scope.locator('.circuit-finding-judge-status[data-state="saved"]').waitFor();
      assert.equal((await stored(page)).findings[0].note, '手機上寫的：這支腳接錯');
      ok('phone 390 (emulated): a tap on a box opens a bottom sheet across the screen; the three answers are ≥ 44 px, inside the screen and uncovered; no sideways scroll; 有問題 puts the cursor in the 16 px note; 儲存備註 (≥ 44 px) saves it');
      await buttons.nth(1).tap();
      await eventually(async () => (await stored(page)).findings[0].decision === 'dismissed', 'phone F1 dismissed');
      await card(page).getByRole('button', { name: /^關閉這一/ }).tap(); await card(page).waitFor({ state: 'hidden' });
      await first.and(panel(page).locator('[data-seen], [data-group]')).waitFor();
      ok('phone 390 (emulated): 只是資訊 is one tap; the sheet closes with its close button and the drawing shows the result');
      await settles(() => outline(page, 'F2'), { colour: GREY, style: 'solid', width: '2px', tag: 'F2' }, 'phone: 必須檢查 grey');
      await settles(() => outline(page, 'F8'), { colour: GREY, style: 'dashed', width: '2px', tag: '?F8' }, 'phone: 需要判斷 grey dashed');
      await settles(() => outline(page, 'F7'), { colour: RED, style: 'solid', width: '3px', tag: '!F7' }, 'phone: 必須馬上修正 red');
      // The pin of another part inside the box of F6 is its own box on the phone too. A finger cannot pick one of two
      // boxes lying on each other, so a tap there lists both (they stay two boxes); beside it the big box opens alone.
      assert.equal(await mark(page, 'F7').getAttribute('data-mark-ids'), 'F7'); assert.equal(await mark(page, 'F6').getAttribute('data-mark-ids'), 'F6');
      const small = mark(page, 'F7'); await small.scrollIntoViewIfNeeded(); await small.tap();
      await card(page).getByRole('group', { name: 'F7 判定' }).waitFor(); await card(page).getByRole('group', { name: 'F6 判定' }).waitFor();
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 2, 'phone: a tap on two boxes lying on each other lists both');
      assert.match(await card(page).locator('h4').innerText(), /^這一處有 2 項/);
      assert.match(await card(page).locator('.circuit-finding-card-side').innerText(), /疊在一起的框一次列出/);
      assert.equal(await mark(page, 'F7').getAttribute('data-mark-ids'), 'F7', 'they stay two boxes on the drawing');
      assert.equal(await mark(page, 'F6').getAttribute('data-selected'), 'true'); assert.equal(await mark(page, 'F7').getAttribute('data-selected'), 'true');
      await page.screenshot({ path: path.join(evidence, 'box-inside-box-390.png') });
      await card(page).getByRole('button', { name: /^關閉這一/ }).tap(); await card(page).waitFor({ state: 'hidden' });
      const big = mark(page, 'F6'); await big.scrollIntoViewIfNeeded();
      const bigBounds = await big.boundingBox();
      await page.touchscreen.tap(bigBounds.x + bigBounds.width - 5, bigBounds.y + bigBounds.height - 5);
      await card(page).getByRole('group', { name: 'F6 判定' }).waitFor();
      assert.equal(await card(page).getByRole('group', { name: /判定$/ }).count(), 1, 'phone: beside the small box the big one opens alone');
      await card(page).getByRole('button', { name: /^關閉這一/ }).tap(); await card(page).waitFor({ state: 'hidden' });
      // Two pins of one part are one box on the phone too, and its sheet says which part.
      const part = mark(page, 'F3'); await part.scrollIntoViewIfNeeded();
      assert.deepEqual((await part.getAttribute('data-mark-ids')).split(' ').sort(), ['F3', 'F4']);
      await part.tap(); await card(page).waitFor();
      assert.match(await card(page).locator('h4').innerText(), /^U7 這顆零件有 2 項/);
      assert.match(await card(page).locator('.circuit-finding-card-side').innerText(), /同一顆零件的項目合成一個框/);
      await page.screenshot({ path: path.join(evidence, 'part-group-390.png') });
      await card(page).getByRole('button', { name: /^關閉這一/ }).tap(); await card(page).waitFor({ state: 'hidden' });
      ok('phone 390 (emulated): a tap where a small box of another part lies inside a big one lists both in one sheet and they stay two boxes; beside it the big one opens alone; the box of one part opens a sheet headed by the part');
      await judgeOnPageTwo(page, true);
      assert.equal(await strip(page).count(), 0, 'the phone shows no page overview (so its cells are checked at desktop width only)');
      await mark(page, 'F6').waitFor(); await rendered(page);
      ok('phone 390 (emulated): the same grey / red / green on the boxes, the box of several and the sheet edge, moving between pages with 上一頁／下一頁 (the phone has no page overview, so no overview cell is read there)');
      const second = mark(page, 'F6'); await second.scrollIntoViewIfNeeded(); await second.tap(); await card(page).waitFor();
      const openReview = card(page).getByRole('button', { name: '放大看兩版', exact: true }).first(); await openReview.scrollIntoViewIfNeeded();
      const openBox = await openReview.boundingBox(); assert.ok(openBox.height >= 44, '放大看兩版 is thumb-sized: ' + JSON.stringify(openBox));
      await openReview.tap();
      await reviewDialog(page).waitFor();
      ok('phone 390 (emulated): 放大看兩版 opens the review');
    }
    assert.deepEqual(errors, [], 'no page errors');
    report.result = 'passed'; console.log(JSON.stringify(report));
  } catch (error) {
    report.result = 'failed'; report.failure = String(error.stack || error); console.error(error); process.exitCode = 1;
    if (errors.length) console.error('page errors: ' + errors.join(' | '));
    for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(evidence, `failure-${index}.png`) }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(evidence, 'browser-report.json'), JSON.stringify(report, null, 2));
    for (const context of contexts) await context.close();
    if (browser) await browser.close();
    if (server) await server.close();
    fixture.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
