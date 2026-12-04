import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const load = loader();
const k = { ...load("src/components/circuit-changes/circuitPdfAiReport.ts"), ...load("src/components/circuit-changes/circuitPdfAiReview.ts") };
const plain = value => JSON.parse(JSON.stringify(value));
const side = (id, page) => ({ id, name: `${id}.pdf`, page });
const item = (str, x, y) => ({ str, x, y, width: 0.05, height: 0.012 });
const same = { fullPaint: { state: "equal", width: 800, height: 600 }, textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [] };
const changed = { ...same, textChanges: [{ kind: "changed", before: item("USB_DP", 0.3, 0.2), after: item("USB_D_P", 0.3, 0.2) }], regions: [{ box: { x: 0.6, y: 0.6, width: 0.1, height: 0.02 }, base: false, work: true }] };
const local = (page, diff) => k.buildCircuitLocalReport({ official: side("official", page), working: side("working", page), userName: "RD", diff });

test("sampled pages preserve the supplied physical order and reject unsupported input", () => {
  const { parseSubsetPages } = load("src/components/circuit-changes/circuitPdfSubsetInput.ts");
  assert.deepEqual(plain(parseSubsetPages("１７９，57、172", 185).pages), [179, 57, 172]);
  for (const value of ["", "2,02", "4,,5", "4–5", "0", "186", Array.from({ length: 21 }, (_, i) => i + 1).join(",")]) {
    assert.equal(typeof parseSubsetPages(value, 185).error, "string", value);
  }
});

test("drawing titles are verbatim in Excel and both title sources survive manual and automatic pairing", () => {
  const { projectPairEvidence, pairEvidenceValues } = load("src/components/circuit-changes/circuitPdfPairEvidence.ts");
  const e = { page: 41, title: "LINK GROUP", baselineTitle: "041_LINK_GROUP", printedPage: null, baselinePrintedPage: 41, titleSource: "field", baselineTitleSource: "contents", reason: "manual" };
  const view = projectPairEvidence(44, 41, e);
  assert.deepEqual(plain([view.working.pdfPage, view.official.pdfPage, view.working.printedPage, view.official.printedPage]), [44, 41, null, "41"]);
  assert.deepEqual(plain(pairEvidenceValues(view).slice(3)), ["041_LINK_GROUP", "41", "LINK GROUP", "", "目錄", "圖框"]);
  const mystery = projectPairEvidence(44, 41, { ...e, reason: "future", titleSource: "unknown" });
  assert.match(mystery.reasonText, /人工核對/);
  assert.equal(mystery.working.titleSource, "");
});

test("pair evidence in the report separates physical, printed and unmatched sheet identities", () => {
  const base = { page: 83, title: "=RAIL_C1", baselineTitle: "+RAIL_C1", printedPage: 3, baselinePrintedPage: 17, reason: "title-and-content" };
  const entries = [
    { workingPage: 5, officialPage: 83, pairing: base },
    { workingPage: 6, officialPage: null, pairing: { ...base, page: null, reason: "ambiguous" } },
    { workingPage: 7, officialPage: 4 },
    { workingPage: 8, officialPage: 22, pairing: base },
  ];
  const data = k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "", generatedAt: "", pages: entries });
  assert.deepEqual(plain(data.pageRows.map(row => row.slice(0, 2))), [[5, 83], [6, "無"], [7, 4], [8, 22]]);
  const [paired, unmatched, old, stale] = data.pageRows.map(row => row.slice(13).map(String));
  assert.ok(paired.includes("=RAIL_C1") && paired.includes("+RAIL_C1") && paired.includes("3") && paired.includes("17"));
  assert.ok(unmatched.includes("=RAIL_C1") && !unmatched.includes("+RAIL_C1") && !unmatched.includes("17"));
  assert.ok(old.every(cell => cell !== "4" && cell !== "7"), "legacy physical pages must never be substituted for printed pages");
  assert.ok(!stale.includes("+RAIL_C1") && !stale.includes("17"), "evidence for page 83 cannot be attached to displayed page 22");
  for (const row of data.pageRows) assert.equal(row.length, data.pageHeader.length);
});

test("unassigned 10k labels on a redrawn CPU sheet remain visible as an uncertain difference", () => {
  const tenK = item("10K", .31, .46);
  const report = local(159, { ...same, redrawn: "layout", graphicsComparable: false, contentChanges: [],
    valueLeftovers: { base: [], work: [{ key: "R:10000", item: tenK }, { key: "R:10000", item: { ...tenK, x: .58 } }] } });
  const row = { officialPage: 159, workingPage: 159, report };
  assert.equal(k.describeCircuitAiPage(row).outcome, "different");
  // Each label is its own item, boxed where it is (2026-12-02: one line 「10KΩ 多 2 個」 boxed only the first).
  const labels = report.findings.filter(finding => finding.title === "1 顆電阻的數值不一樣：比對版這裡標 10KΩ，另一版沒有對到同樣的數值（旁邊對不到零件編號）");
  assert.equal(labels.length, 2, report.findings.map(finding => finding.title).join(" | "));
  assert.ok(labels.every(finding => finding.certainty === "unclear" && finding.workingBox && !finding.officialBox));
  assert.notEqual(labels[0].workingBox.x, labels[1].workingBox.x);
  assert.doesNotMatch(report.summary, /未找到差異|都一樣/);
});

test("every page is described by what it turned out to be", () => {
  // 線路比對檢查規範 (2026-12-02): the result in plain words, its levels and what to do next.
  const describe = page => { const { outcome, label, method, top, action } = plain(k.describeCircuitAiPage(page)); return { outcome, label, method, top, action }; };
  assert.deepEqual(describe({ workingPage: 1, officialPage: 1, report: local(1, same) }), { outcome: "identical", label: "兩版相同", method: "本機比對", top: null, action: "不用處理" });
  // A line name rewritten in place (N6): one to check. The drawing difference beside it is no finding (method 22).
  assert.deepEqual(describe({ workingPage: 2, officialPage: 2, report: local(2, changed) }), { outcome: "different", label: "檢查 1", method: "本機比對", top: "check", action: "要逐項核對" });
  assert.deepEqual(describe({ workingPage: 3, officialPage: 3, error: "AI 回應逾時" }), { outcome: "failed", label: "比對失敗：AI 太久沒有回應", method: "", top: null, action: "稍後再試" });
  assert.deepEqual(describe({ workingPage: 3, officialPage: 3, error: "x", failureKind: "auth" }).action, "馬上處理");
  assert.deepEqual(describe({ workingPage: 4, officialPage: 4 }), { outcome: "pending", label: "還沒比對", method: "", top: null, action: "還沒比對" });
  assert.equal(describe({ workingPage: 5, officialPage: null }).label, "沒有比對：官方版沒有對應的頁");
  // Every finding judged 不是錯誤: nothing left to change on the page.
  const judged = local(2, changed);
  judged.findings = judged.findings.map(finding => ({ ...finding, decision: "dismissed" }));
  assert.deepEqual(describe({ workingPage: 2, officialPage: 2, report: judged }), { outcome: "clean", label: "已判定，沒有要改的地方（1 項只是資訊）", method: "本機比對", top: null, action: "不用處理" });
  const prior = local(1, same);
  assert.equal(describe({ workingPage: 1, officialPage: 1, report: { ...prior, local: { ...prior.local, method: 8 } } }).outcome, "unverified");
  const reviewed = { ...local(6, changed), source: "ai", modelLabel: "GPT＋本機比對", usage: { input: 5000, output: 400 } };
  assert.equal(describe({ workingPage: 6, officialPage: 6, report: reviewed }).method, "本機比對＋AI");
  // Only the title block changed (the same spot on most sheets): its own outcome, never "相同".
  const title = page => ({ kind: "changed", before: item(`SHEET ${page} OF 20`, 0.8, 0.95), after: item(`SHEET ${page + 1} OF 21`, 0.8, 0.95) });
  const diffs = Array.from({ length: 12 }, (_, index) => ({ ...same, textChanges: [title(index)] }));
  const common = load("src/components/circuit-changes/circuitPdfLocalDiff.ts").findCircuitCommonChanges(diffs.map(diff => diff.textChanges));
  const shared = k.buildCircuitLocalReport({ official: side("official", 7), working: side("working", 7), userName: "RD", diff: diffs[0], common });
  assert.deepEqual(describe({ workingPage: 7, officialPage: 7, report: shared }), { outcome: "common", label: "沒有差異，只有參考 1 項", method: "本機比對", top: null, action: "不用處理" });
  assert.equal(k.isCircuitReportIdentical(shared), false);
  // 2026-11-24 「右下角的我要換成我們公司跟我這個作者，但他也報錯?」: one page compared on its own (no other sheets to learn
  // the title block from) with a new company is not "different" either, and neither is it after an AI read it.
  const alone = k.buildCircuitLocalReport({ official: side("official", 8), working: side("working", 8), userName: "RD", diff: { ...same, textChanges: [{ kind: "changed", before: item("NVIDIA Corporation", 0.93, 0.935), after: item("PEGATRON Corp.", 0.93, 0.935) }] } });
  assert.equal(describe({ workingPage: 8, officialPage: 8, report: alone }).outcome, "common");
  assert.equal(describe({ workingPage: 8, officialPage: 8, report: { ...alone, source: "ai" } }).outcome, "common");
});

test("only a page with something to fix is red: 必須馬上修正 standing, or a finding judged 有問題 (2026-12-04)", () => {
  // Owner 2026-12-04: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」.
  const base = local(2, changed);
  const pin = { id: "F9", title: "U1 第 1 腳接的地方不一樣", category: "connectivity", certainty: "suspected", decision: "pending" };
  const page = findings => ({ workingPage: 2, officialPage: 2, report: { ...base, findings } });
  const view = findings => { const { outcome, top, fix } = k.describeCircuitAiPage(page(findings)); return { outcome, top, fix }; };
  const check = base.findings[0];
  assert.equal(load("src/components/circuit-changes/circuitCheckRules.ts").circuitFindingSeverity(check, base), "check", "the fixture's finding is 必須檢查");
  // A finding that must be fixed: red.
  assert.deepEqual(view([check, pin]), { outcome: "different", top: "critical", fix: true });
  // Only 必須檢查 still to judge: grey.
  assert.deepEqual(view([check]), { outcome: "different", top: "check", fix: false });
  assert.deepEqual(view([{ ...check, decision: "pending" }]), { outcome: "different", top: "check", fix: false });
  // The same finding judged 有問題: red, whatever its level.
  assert.deepEqual(view([{ ...check, decision: "confirmed" }]), { outcome: "different", top: "check", fix: true });
  // Judged 只是資訊: nothing stands, so not red.
  assert.equal(view([{ ...check, decision: "dismissed" }]).fix, false);
  assert.equal(view([{ ...check, decision: "dismissed" }, { ...pin, decision: "dismissed" }]).fix, false);
  // A 必須馬上修正 judged 只是資訊 no longer makes the page red; one judged 有問題 does.
  assert.equal(view([check, { ...pin, decision: "dismissed" }]).fix, false);
  assert.equal(view([check, { ...pin, decision: "confirmed" }]).fix, true);
  // Only items for reference (outcome common): not red, also when one of them was marked 有問題.
  const title = { kind: "changed", before: item("NVIDIA Corporation", 0.93, 0.935), after: item("PEGATRON Corp.", 0.93, 0.935) };
  const alone = k.buildCircuitLocalReport({ official: side("official", 8), working: side("working", 8), userName: "RD", diff: { ...same, textChanges: [title] } });
  const reference = { workingPage: 8, officialPage: 8, report: alone };
  assert.equal(k.describeCircuitAiPage(reference).outcome, "common");
  assert.equal(k.describeCircuitAiPage(reference).fix, false);
  assert.ok(alone.findings.length > 0, "the reference fixture lists its item");
  const marked = { ...alone, findings: alone.findings.map(finding => ({ ...finding, decision: "confirmed" })) };
  assert.equal(k.describeCircuitAiPage({ ...reference, report: marked }).fix, false);
  // Pages with no findings at all are never red either.
  assert.equal(k.describeCircuitAiPage({ workingPage: 1, officialPage: 1, report: local(1, same) }).fix, false);
  assert.equal(k.describeCircuitAiPage({ workingPage: 4, officialPage: 4 }).fix, false);
  assert.equal(k.describeCircuitAiPage({ workingPage: 3, officialPage: 3, error: "AI 回應逾時" }).fix, false);
});

test("the report counts the pages, lists every difference with its judgement and names what was not compared", () => {
  const judged = local(2, changed);
  judged.findings[0] = { ...judged.findings[0], decision: "confirmed", reviewNote: "已核對", reviewedBy: "主管", reviewedAt: "2026-11-19T02:00:00.000Z" };
  const reviewed = { ...local(6, changed), source: "ai", modelLabel: "GPT＋本機比對", usage: { input: 5000, output: 400 } };
  const data = k.buildCircuitAiReportData({ officialName: "V1.pdf", workingName: "V2.pdf", generatedBy: "RD", generatedAt: "2026-11-19T03:00:00.000Z", note: "連續 3 頁比對失敗，已自動停止",
    pages: [{ workingPage: 6, officialPage: 6, report: reviewed }, { workingPage: 1, officialPage: 1, report: local(1, same) }, { workingPage: 2, officialPage: 2, report: judged },
      { workingPage: 3, officialPage: 3, error: "AI 回應逾時" }, { workingPage: 4, officialPage: 4 }, { workingPage: 5, officialPage: null }] });
  const summary = Object.fromEntries(plain(data.summary));
  assert.equal(summary["已比對"], "3 頁（兩版相同 1、沒有差異 0、只有參考 0、有問題 2、有地方沒辦法確認 0）");
  assert.match(summary["比對失敗"], /^1 頁（第 3 頁）/); assert.equal(summary["還沒比對"], "1 頁"); assert.equal(summary["沒有比對（官方版沒有對應的頁）"], "1 頁");
  assert.equal(summary["有「必須檢查」的頁（沒有必修）"], "2 頁（第 2、6 頁）");
  assert.equal(summary["必須馬上修正"], "0 項"); assert.equal(summary["必須檢查"], "2 項"); assert.equal(summary["需要判斷"], "0 項");
  assert.equal(summary["網站上的判定"], "待判定 1、有問題 1、只是資訊 0");
  assert.match(summary["AI 用量"], /輸入 5,000、輸出 400/);
  assert.equal(summary["這次比對提早停止"], "連續 3 頁比對失敗，已自動停止");
  assert.match(summary["檢查規範"], /線路比對檢查規範 1\.4（2026-12-04）/);
  assert.deepEqual(plain(data.pageRows.map(row => [row[0], row[2]])), [[1, "兩版相同"], [2, "檢查 1"], [3, "比對失敗：AI 太久沒有回應"], [4, "還沒比對"], [5, "沒有比對：官方版沒有對應的頁"], [6, "檢查 1"]]);
  // Only page 2 (its 必須檢查 judged 有問題) is to be fixed, so only its result is filled red (2026-12-04); page 6 has the
  // same level still to judge and is not.
  assert.deepEqual(plain(data.pageFix), [false, true, false, false, false, false]);
  assert.equal(data.pageFix.length, data.pageRows.length);
  // 各頁結果: what to do, and why a page failed in words with the system's own message kept.
  assert.deepEqual(plain(data.pageRows[1].slice(3, 8)), ["要逐項核對", 0, 1, 0, 0]);
  assert.match(data.pageRows[2][10], /AI 太久沒有回應。.*要不要處理：稍後再試。怎麼處理：.*（系統訊息：AI 回應逾時）/);
  // 問題清單: severity and rule first, the reviewer's judgement in the site's words, review columns left empty to fill in.
  assert.deepEqual(plain(data.findingRows[0].slice(0, 6)), ["必須檢查", "N6 只有一版有的線名", 2, 2, "F1", "字改了：USB_DP → USB_D_P"]);
  assert.equal(data.findingRows[0][12], "有問題");
  assert.match(data.findingRows[0][13], /已核對\n主管/);
  assert.deepEqual(plain(data.findingRows[0].slice(14, 21)), ["", "", "", "", "", "", ""]);
  // The second item is page 6's rewritten name: a drawing difference is no finding by itself (method 22).
  assert.equal(data.findingRows[1][1], "N6 只有一版有的線名");
  assert.deepEqual(plain(data.markedPages), [2, 6]);
  assert.equal(data.findingHeader.length, data.findingRows[0].length);
  assert.equal(data.pageHeader.length, data.pageRows[0].length);
  assert.deepEqual(plain(data.findingHeader.slice(14, 21)), ["覆檢結論", "覆檢後嚴重度", "負責人", "期限", "覆檢說明", "覆檢人", "覆檢日期"]);
  // Every column is explained, those of 參考（不是錯誤） too, and so is every rule.
  for (const [sheet, names] of [["問題清單", data.findingHeader], ["各頁結果", data.pageHeader], ["參考（不是錯誤）", data.referenceHeader]]) for (const name of names) assert.ok(data.columnRows.some(row => row[0] === sheet && row[1].startsWith(name)), `${sheet} ${name}`);
  // Every item is cropped (2026-12-02: 「截圖最多300項我覺得不行必須全部」), and 總覽 says so without a cap.
  assert.match(summary["怎麼看這份報告"], /每一項都附官方版本和自己畫的那一塊截圖（「參考（不是錯誤）」的項目也有）/);
  assert.doesNotMatch(summary["怎麼看這份報告"], /最多|300|網站查看/);
  // Red is only 必須馬上修正 and what was judged 有問題 (2026-12-04); the crops say the same.
  assert.match(summary["怎麼看這份報告"], /紅色是必須馬上修正；必須檢查和需要判斷是灰色。在網站上判定「有問題」的項目，截圖上的框也是紅色。/);
  assert.ok(data.ruleRows.some(row => row[1] === "C2 腳位接法"));
});

test("a crop is drawn at the detail the page has there: the cell's width at least, twice it at most", () => {
  const x = load("src/components/circuit-changes/circuitPdfAiReportExport.ts");
  // A small label on a 2400 × 1600 page shows 336 pixels of the page: drawn at that, not blown up to 640 (2026-12-02:
  // every item is cropped now, and the doubled pixels only made the file twice as big).
  const small = x.planCircuitReportCrop({ x: .4, y: .4, width: .03, height: .012 }, 2400, 1600);
  assert.deepEqual(plain([Math.round(small.sw), Math.round(small.sh), x.circuitReportCropWidth(small)]), [336, 189, 336]);
  // A wide block is drawn at twice the cell, sharp when zoomed; a small box on a portrait page never below the cell.
  assert.equal(x.circuitReportCropWidth(x.planCircuitReportCrop({ x: .1, y: .1, width: .5, height: .2 }, 2400, 1600)), 640);
  assert.equal(x.circuitReportCropWidth(x.planCircuitReportCrop({ x: .4, y: .4, width: .01, height: .01 }, 1697, 2400)), 320);
  // Kept on the page at its edge.
  const corner = x.planCircuitReportCrop({ x: .98, y: .98, width: .02, height: .02 }, 2400, 1600);
  assert.ok(corner.sx + corner.sw <= 2400 && corner.sy + corner.sh <= 1600 && corner.sx >= 0 && corner.sy >= 0);
});

test("every crop is planned from its own drawing and page into its own cell, those of 參考（不是錯誤） too", () => {
  // ChatGPT review 2026-12-02: a count of pictures cannot show a crop taken from the wrong page or put in another row.
  const x = load("src/components/circuit-changes/circuitPdfAiReportExport.ts");
  const report = k.buildCircuitLocalReport({ official: side("official", 7), working: side("working", 3), userName: "RD", diff: changed });
  const base = report.findings[0], at = value => ({ x: value, y: .5, width: .05, height: .02 });
  report.findings = [
    { ...base, id: "F1", title: "U5 第 2 腳接的地方不一樣", category: "connectivity", officialBox: at(.1), workingBox: at(.2) },
    { ...base, id: "F2", title: "R6 的數值不一樣：10K → 4.7K", category: "label-name", officialBox: null, workingBox: at(.3) },
    { ...base, id: "F3", title: "不算錯：線名和基準版不一樣、但接到同樣腳位的線 NET_A → NET_B", category: "net-name", officialBox: at(.4), workingBox: at(.5) },
    { ...base, id: "F4", title: "參考：跨頁符號 NET_C 寫第 9 頁", category: "net-name", officialBox: null, workingBox: at(.6) },
  ];
  const data = k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: report.createdAt, pages: [{ workingPage: 3, officialPage: 7, report }] });
  const plan = x.planCircuitReportCrops(data);
  // The reference drawing first, each page once; every crop from the item's own page.
  assert.deepEqual(plain(plan.pages.map(entry => [entry.side, entry.page, entry.targets.length])), [["official", 7, 2], ["working", 3, 4]]);
  const cells = plain(plan.pages.flatMap(entry => entry.targets.map(target => [target.item.finding.id, target.sheet, target.row, target.column, target.side, target.page, target.box.x])));
  assert.deepEqual(cells, [
    ["F1", "problems", 2, 11, "official", 7, .1], ["F3", "references", 2, 9, "official", 7, .4],
    ["F1", "problems", 2, 12, "working", 3, .2], ["F2", "problems", 3, 12, "working", 3, .3],
    ["F3", "references", 2, 10, "working", 3, .5], ["F4", "references", 3, 10, "working", 3, .6],
  ]);
  // Drawings without a box say so in their own cell.
  assert.deepEqual(plain(plan.noBox), [{ sheet: "problems", row: 3, column: 11, text: "（這一版沒有可以框的位置）" }, { sheet: "references", row: 3, column: 9, text: "（這一版沒有可以框的位置）" }]);
  // A page's renamed lines merged into one line by an older comparison say how to get a crop of each.
  report.findings = [{ ...base, id: "F1", title: "不算錯：線名和基準版不一樣、但接到同樣腳位的線 3 條", category: "net-name", officialBox: null, workingBox: null }];
  const old = x.planCircuitReportCrops(k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: report.createdAt, pages: [{ workingPage: 3, officialPage: 7, report }] }));
  assert.ok(old.noBox.length === 2 && old.noBox.every(cell => /勾「比對過的頁也重新比對」再比一次，就會每一條各列一項並附截圖/.test(cell.text)));
  assert.deepEqual([data.findingHeader[10], data.findingHeader[11], data.referenceHeader[8], data.referenceHeader[9]], ["官方版截圖", "自己畫的截圖", "官方版截圖", "自己畫的截圖"]);
});

test("a zip step that fails while the report is written ends the wait with a plain error, not 寫入 Excel… for good", async () => {
  // ExcelJS 4.4.0 never settles writeBuffer when JSZip rejects (ChatGPT review 2026-12-02); the rejection goes unhandled.
  const target = new EventTarget(), x = loader({ window: target })("src/components/circuit-changes/circuitPdfAiReportExport.ts");
  const never = { xlsx: { writeBuffer: () => new Promise(() => {}) } };
  const unhandled = (reason) => { const event = new Event("unhandledrejection", { cancelable: true }); event.reason = reason; target.dispatchEvent(event); return event; };
  const pending = x.writeCircuitReportWorkbook(never);
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });
  // Someone else's rejection meanwhile is left alone.
  const other = unhandled(Object.assign(new Error("realtime channel closed"), { stack: "Error: realtime channel closed\n    at channel.js:1:1" }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(settled, false); assert.equal(other.defaultPrevented, false);
  const zip = unhandled(Object.assign(new Error("FORCED_FAILURE is not a valid compression method !"), { stack: "Error: FORCED_FAILURE is not a valid compression method !\n    at exceljs.min.js:3:1" }));
  await assert.rejects(pending, /^Error: 報告沒有寫成 Excel 檔（FORCED_FAILURE is not a valid compression method !）。截圖很多時可能是這台電腦的記憶體不夠/);
  assert.equal(zip.defaultPrevented, true);
  // Memory running out (a RangeError, whatever realm made it) ends it too; a write that works returns its bytes.
  const memory = x.writeCircuitReportWorkbook(never);
  unhandled(Object.assign(new Error("Array buffer allocation failed"), { name: "RangeError" }));
  await assert.rejects(memory, /Array buffer allocation failed/);
  const bytes = new ArrayBuffer(4);
  assert.equal(await x.writeCircuitReportWorkbook({ xlsx: { writeBuffer: async () => bytes } }), bytes);
  // Another part of the page failing with a RangeError of its own is left alone; a plain text reason from the zip step is read.
  const waiting = x.writeCircuitReportWorkbook(never);
  let done = false;
  waiting.then(() => { done = true; }, () => { done = true; });
  const ui = unhandled(Object.assign(new Error("UI array length"), { name: "RangeError", stack: "RangeError: UI array length\n    at list.js:1:1" }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(done, false); assert.equal(ui.defaultPrevented, false);
  unhandled("Allocation failed");
  await assert.rejects(waiting, /報告沒有寫成 Excel 檔（Allocation failed）/);
  // Closing the window ends the wait; a write that throws at once is passed on. Neither leaves anything listening.
  const controller = new AbortController(), closing = x.writeCircuitReportWorkbook(never, undefined, controller.signal);
  controller.abort(new Error("視窗關了"));
  await assert.rejects(closing, /視窗關了/);
  await assert.rejects(x.writeCircuitReportWorkbook({ xlsx: { writeBuffer: () => { throw new Error("壞掉了"); } } }), /壞掉了/);
  const after = unhandled(Object.assign(new Error("Array buffer allocation failed"), { name: "RangeError" }));
  assert.equal(after.defaultPrevented, false, "no listener is left behind");
});

test("a page whose last comparison failed says so even while an earlier or unsaved result is listed", () => {
  const earlier = local(4, changed);
  const data = k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: earlier.createdAt, pages: [
    { workingPage: 4, officialPage: 4, report: earlier, error: "選用的 AI 模型回應逾時，請稍後重試。", failureKind: "timeout" },
    { workingPage: 5, officialPage: 5, report: local(5, changed), error: "QA 模擬儲存失敗", failureKind: "save" },
  ] });
  assert.equal(data.pageRows[0][2], "檢查 1（這次比對失敗，顯示先前結果）");
  assert.match(data.pageRows[0][10], /^這次比對失敗，顯示先前結果。AI 太久沒有回應。/);
  assert.equal(data.pageRows[1][2], "檢查 1（這一頁比好了，但還沒存進系統）");
  assert.match(data.pageRows[1][10], /結果已經比好，但存不進系統/);
  // The overview counts them as failures too (round 3: it said 0 while 各頁結果 listed them).
  assert.match(Object.fromEntries(plain(data.summary))["比對失敗"], /^2 頁（第 4、5 頁）（其中 2 頁這次失敗，列的是先前或還沒存的結果）/);
});

test("findings not errors go to their own list, and the problem list runs most serious first", () => {
  const report = local(9, changed);
  const base = report.findings[0];
  report.findings = [
    { ...base, id: "F1", title: "字改了：10K → 4.7K", category: "label-name" },
    { ...base, id: "F2", title: "U5 第 2 腳接的地方不一樣", category: "connectivity" },
    { ...base, id: "F3", title: "不算錯：標題欄不一樣（公司、作者、日期等 2 處）", category: "label-name" },
    { ...base, id: "F4", title: "判讀有問題：比對版有 3 個零件編號對不到零件", category: "connectivity", certainty: "unclear" },
    { ...base, id: "F5", title: "U7 第 1 腳接的地方不一樣", category: "connectivity", decision: "dismissed" },
  ];
  const data = k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: report.createdAt, pages: [{ workingPage: 9, officialPage: 9, report }] });
  assert.deepEqual(plain(data.findingItems.map(item => [item.finding.id, item.severity])), [["F2", "critical"], ["F1", "check"], ["F4", "judge"], ["F5", "critical"]]);
  assert.deepEqual(plain(data.referenceRows.map(row => [row[2], row[3]])), [["F3", "R1 不算錯的地方"]]);
  // Each reference row has its finding beside it, so the export can crop it; the crop columns are left for the export.
  assert.deepEqual(plain(data.referenceItems.map(item => [item.finding.id, item.severity, item.rule, item.workingPage, item.officialPage])), [["F3", "reference", "R1", 9, 9]]);
  assert.equal(data.referenceRows[0].length, data.referenceHeader.length);
  assert.deepEqual(plain(data.referenceRows[0].slice(-2)), ["", ""]);
  assert.deepEqual(plain(data.pageRows[0].slice(2, 8)), ["讀不完整・必修 1・檢查 1・判斷 1", "要馬上改圖", 1, 1, 1, 1]);
  assert.equal(data.totals.critical, 1, "a finding judged 不是錯誤 is not counted");
  // The overview counts the decisions there are to make, as the site does: the reference item F3 needs none.
  assert.equal(Object.fromEntries(plain(data.summary))["網站上的判定"], "待判定 3、有問題 0、只是資訊 1");
});

test("judgements made on a mark's card reach the report with their answer, note and who · when, all three kinds (2026-12-04)", () => {
  // The storage module is not needed for the pure helper (and would reach for the database client).
  const { judgeCircuitFinding } = loader({ mocks: { "./pdfAiReviewStorage": {} } })("src/components/circuit-changes/useCircuitPdfAiResults.ts");
  let report = local(9, changed);
  const base = report.findings[0];
  report.findings = [
    { ...base, id: "F1", title: "U5 第 2 腳接的地方不一樣", category: "connectivity" },
    { ...base, id: "F2", title: "U6 第 1 腳接的地方不一樣", category: "connectivity" },
    { ...base, id: "F3", title: "U7 第 1 腳接的地方不一樣", category: "connectivity" },
    { ...base, id: "F4", title: "U8 第 1 腳接的地方不一樣", category: "connectivity" },
  ];
  // As the card saves them: an answer with the note as it stands, one after another.
  report = judgeCircuitFinding(report, "F1", { decision: "confirmed", reviewNote: "QA_NET_1 接錯，要改" }, "Alice", "2026-12-04T02:00:00.000Z");
  report = judgeCircuitFinding(report, "F2", { decision: "dismissed", reviewNote: "" }, "QA Reviewer", "2026-12-04T03:00:00.000Z");
  report = judgeCircuitFinding(report, "F3", { decision: "pending", reviewNote: "還要查 U7 的規格" }, "Alice", "2026-12-04T04:00:00.000Z");
  const data = k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: "2026-12-04T05:00:00.000Z", pages: [{ workingPage: 9, officialPage: 9, report }] });
  const decisionColumn = data.findingHeader.indexOf("網站上的判定"), noteColumn = data.findingHeader.indexOf("網站上的備註");
  assert.ok(decisionColumn > 0 && noteColumn === decisionColumn + 1);
  const row = id => data.findingRows.find(cells => cells[4] === id);
  const taipei = stamp => new Date(stamp).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
  assert.equal(row("F1")[decisionColumn], "有問題");
  assert.equal(row("F1")[noteColumn], `QA_NET_1 接錯，要改\nAlice · ${taipei("2026-12-04T02:00:00.000Z")}`);
  assert.equal(row("F2")[decisionColumn], "只是資訊");
  assert.equal(row("F2")[noteColumn], `QA Reviewer · ${taipei("2026-12-04T03:00:00.000Z")}`);
  assert.equal(row("F3")[decisionColumn], "待判定");
  assert.equal(row("F3")[noteColumn], `還要查 U7 的規格\nAlice · ${taipei("2026-12-04T04:00:00.000Z")}`);
  // Untouched: 待判定 with nobody beside it.
  assert.equal(row("F4")[decisionColumn], "待判定");
  assert.equal(row("F4")[noteColumn], "");
  // The one judged 只是資訊 goes last and is not counted; the overview counts every answer.
  assert.equal(data.findingRows.at(-1)[4], "F2");
  assert.equal(data.totals.critical, 3);
  assert.equal(Object.fromEntries(plain(data.summary))["網站上的判定"], "待判定 2、有問題 1、只是資訊 1");
});

test("all 248 saved candidates on a dense sheet reach Excel with stable IDs, coordinates and accurate review counts", () => {
  const report = local(172, changed);
  const finding = { ...report.findings[0], officialBox: { x: .1, y: .2, width: .05, height: .006 }, workingBox: null };
  report.findings = Array.from({ length: 40 }, (_, i) => ({ ...finding, id: `F${i + 1}` }));
  report.additionalLocalFindings = Array.from({ length: 208 }, (_, i) => ({ ...finding, id: `F${i + 41}` }));
  report.local.omitted = 208;
  const build = () => k.buildCircuitAiReportData({ officialName: "base", workingName: "work", generatedBy: "RD", generatedAt: report.createdAt,
    pages: [{ workingPage: 172, officialPage: 328, report }] });
  const data = build();
  assert.equal(data.findingRows.length, 248);
  assert.equal(data.pageRows[0][5], 248, "all 248 are 必須檢查");
  assert.equal(data.totals.pendingDecisions, 40);
  assert.equal(data.totals.findings, 248);
  assert.equal(new Set(data.findingRows.map(row => row[4])).size, 248);
  // Listed with the pages its boxes belong to (the report's), the pages its crops are taken from.
  assert.deepEqual(plain(data.findingRows.at(-1).slice(2, 5)), [172, 172, "F248"]);
  assert.equal(data.findingRows.at(-1)[12], "還沒判定（這一項在摘要以外，網站上只能查看）");
  assert.equal(data.findingRows.at(-1).at(-1), "官方版：10, 20, 5, 0.6");
  assert.equal(Object.fromEntries(data.summary)["舊報告缺少明細"], undefined);
  delete report.additionalLocalFindings;
  const prior = build();
  assert.equal(prior.findingRows.length, 40);
  assert.match(Object.fromEntries(prior.summary)["舊報告缺少明細"], /208/);
});

// 2026-11-24: a redrawn sheet counts only the parts and nets one side lacks.
test("a redrawn sheet is labelled by its parts and nets, not by every word that differs", () => {
  const redrawn = contentChanges => ({ textComparable: true, graphicsComparable: false, sizeChanged: false, textChanges: [], regions: [], redrawn: "layout", contentChanges, pages: { base: 7, work: 7 }, contents: { base: [], work: [] } });
  const value = { side: "work", token: "4.7K", type: "other", count: 1, item: item("4.7K", 0.4, 0.4) };
  const frame = { side: "work", token: "REV", type: "other", count: 1, item: item("REV", 0.9, 0.95), frame: true };
  const clean = local(7, redrawn([value, frame]));
  const view = page => { const { outcome, label, method } = plain(k.describeCircuitAiPage(page)); return { outcome, label, method }; };
  assert.deepEqual(view({ workingPage: 7, officialPage: 7, report: clean }), { outcome: "unverified", label: "內容沒有差異（參考 2 項），接線沒比到", method: "本機比對" }, "a sheet drawn again is compared by its content; with no pins read its wiring is said to be not compared");
  // A part only the reference draws, found on no other sheet: 位號 (C1), 必須馬上修正.
  const missing = local(7, redrawn([{ side: "base", token: "R99", type: "refdes", count: 1, item: item("R99", 0.5, 0.5) }, value, frame]));
  assert.deepEqual(view({ workingPage: 7, officialPage: 7, report: missing }), { outcome: "different", label: "必修 1（接線沒比到）", method: "本機比對" });
});
