import test from "node:test";
import assert from "node:assert/strict";
import { clearComparisonFilters, filterFindings, filterTrackingRows, readComparisonFilters, readFindings, writeComparisonFilter } from "../../src/components/comparison/filters.ts";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedRunSources, diagramSourceLabel, FINDING_TAG_GUIDE, findingFilterEmptyText, pdfFontNotice, singleBomNotice, singleRunMessages } from "../../src/components/comparison/runPresentation.ts";
import type { ComparisonResult } from "../../src/components/comparison/types.ts";

const row = (key: string, severity = "WARN", status = "NEW", page = 1) => ({ key, gid: key, category: "CONN", rule: "PIN_MOVED", severity, status, page, page_title: "Power", refdes: [key], pins: [`${key}.1`], nets: ["P3V3"], title: "接腳移動", detail: "舊版 GND / 新版 P3V3", related: [], dest: key });
const rows = [row("U1"), row("C2", "INFO", "EXISTING", 2), row("R3", "ERROR", "CHANGE")];
const replies = { U1: { disp: "修改", owner: "審查組", target_rev: "PVT", note: "下版修正", filled: "2026-10-12" } };

test("filters actual tracking keys, review disposition and owner together", () => {
  const filters = readComparisonFilters("?compareSearch=p3v3&compareStatus=filled&compareOwner=審查組&compareSeverity=WARN");
  assert.deepEqual(filterTrackingRows(rows, replies, filters).map(row => row.key), ["U1"]);
});

test("display order and search preserve two findings with the same tool ID", () => {
  const raw = rows.slice(0, 2).map(item => ({ ...item, id: "DRC-123ABC" }));
  const wording = [
    { index: 1, tag: "請修改", title: "分開假線", detail: "測試細節乙" },
    { index: 0, tag: "請確認", title: "核對假板", detail: "測試細節甲" },
  ];
  const findings = readFindings(raw, wording);
  assert.deepEqual(findings.map(item => item.key), ["C2", "U1"]);
  assert.deepEqual(findings.map(item => item.id), ["DRC-123ABC", "DRC-123ABC"]);
  const filters = readComparisonFilters("?compareStatus=all&compareSeverity=all&compareSearch=測試細節乙");
  assert.deepEqual(filterFindings(findings, filters).map(item => item.key), ["C2"]);
  const localized = { ...rows[0], wording: wording[1] };
  assert.deepEqual(filterTrackingRows([localized], replies, { ...filters, query: "核對假板" }), [localized]);
});

test("single-board missing BOM notice and source changes use the recorded evidence", () => {
  assert.equal(singleBomNotice([["ERROR", "Paper: no BOM found. DNP rule disabled (every part treated as stuffed)"]]),
    "沒有 BOM，每顆零件都當成上件。");
  assert.equal(singleBomNotice([["WARN", "Paper: no BOM found. DNP taken from the DSN only (1 part(s) marked NI)"]]),
    "沒有 BOM，DNP 依 DSN 的 NI 標記判定。");
  assert.equal(singleBomNotice([["WARN", "Paper: no DSN found."]]), "");
  assert.deepEqual(changedRunSources(undefined, { a: "", b: "Paper" }), []);
  assert.deepEqual(changedRunSources({ a: "", b: "." }, { a: "", b: "Paper" }), []);
  assert.match(changedRunSources({ a: "", b: "Paper" }, { a: "", b: "Cloth" })[0], /Paper.*Cloth/);
});

const desktopUi = process.env.AUTOCHECK_DESKTOP ? pathToFileURL(process.env.AUTOCHECK_DESKTOP + "/autocheck/")
  : new URL("../../tmp/codex-desktop-code-1203/autocheck/", import.meta.url);
const desktopCopy = ["ui_results.py", "ui_nav.py"].every(name => existsSync(new URL(name, desktopUi))) ? ""
  : "Set AUTOCHECK_DESKTOP to the extracted AutoCheck desktop folder to verify the UI wording";

test("tag guide and filtered-zero text are the desktop ui_results wording", () => {
  assert.equal(FINDING_TAG_GUIDE, "標籤：【請修改】證據充分，要改線路或文件；【請確認】工具無法判定，請 RD 看一下；【備查】看過就好，不必回覆。"
    + "嚴重度是風險高低，標籤是要不要動作，兩者分開看。提示 (INFO) 不等於沒問題。");
  assert.equal(findingFilterEmptyText(0, new Map(), new Map()), "這次沒有任何檢查結果。");
  assert.equal(findingFilterEmptyText(3, new Map([["ERROR", 2], ["INFO", 1]]), new Map([["EXISTING", 1], ["NEW", 2]])),
    "目前的篩選沒有結果。全部共 3 筆：錯誤 2、提示 1；新增 2、舊版就有 1。請點上面的按鈕把它們加進來。");
});

test("tag guide and filtered-zero text match the desktop source", { skip: desktopCopy || false }, () => {
  const source = readFileSync(new URL("ui_results.py", desktopUi), "utf8");
  const caption = [...source.matchAll(/st\.caption\(("[^"]*")\s*\n?\s*("[^"]*")\)/g)].map(match => JSON.parse(match[1]) + JSON.parse(match[2]));
  assert.ok(caption.includes(FINDING_TAG_GUIDE));
  for (const piece of ["目前的篩選沒有結果。全部共 ", "。請點上面的按鈕把它們加進來。", "這次沒有任何檢查結果。"]) assert.ok(source.includes(piece), piece);
});

const runResult = (patch: Partial<ComparisonResult>) => ({
  mode: "run", meta: { generated: "2026-12-03 10:20:30", a: { label: "A1", sources: [{ role: "pstxnet", path: "pstxnet.dat" }] }, b: { label: "B1", sources: [{ role: "pstxnet", path: "pstxnet.dat" }] } },
  artifacts: [], inputIssues: [], warnings: [], powerTree: {}, i2cMap: {}, ...patch,
}) as unknown as ComparisonResult;

test("drawing source line follows desktop ui_nav.run_source on both pages", () => {
  assert.equal(diagramSourceLabel(runResult({ source: undefined })),
    "來源資料夾：沒有紀錄 (2026-12-03 以前產生的圖；標籤相同的不同板子會互相覆蓋，重跑一次就會記錄)");
  assert.equal(diagramSourceLabel(runResult({ source: { a: "Paper/Before", b: "Paper/After", generated: "" } })), "來源資料夾：A = Paper/Before　B = Paper/After");
  // Files picked one by one have no folder: the netlist file name fills the same sentence.
  assert.equal(diagramSourceLabel(runResult({ source: { a: ".", b: ".", generated: "" } })), "來源資料夾：A = pstxnet.dat　B = pstxnet.dat");
  assert.equal(diagramSourceLabel(runResult({ mode: "single", source: { a: "", b: "Paper", generated: "" } })), "來源資料夾：Paper");
  assert.equal(diagramSourceLabel(runResult({ mode: "single", source: { a: "", b: "", generated: "" } })), "來源資料夾：(未知)");
});

test("single-board messages follow desktop ui_nav.single_board_panel", () => {
  const messages = singleRunMessages(runResult({
    mode: "single", source: { a: "", b: "Paper", generated: "" },
    artifacts: [{ name: "power_tree_B1.html" }, { name: "circuit_B1.txt" }] as ComparisonResult["artifacts"],
    inputIssues: [["ERROR", "B1: no BOM found. DNP rule disabled (every part treated as stuffed)"]], warnings: ["paper warning"],
    powerTree: { rails: { P3V3: {} }, rows: [{}] }, i2cMap: { buses: [] },
  }));
  assert.equal(messages.ok, "B1 的圖已產生：單板_B1　(circuit_B1.txt, power_tree_B1.html)");
  assert.equal(messages.summary, "B1 畫完了 (10:20:30)：power tree 1 個 rail / 1 個轉換器；沒有 I2C bus (I2C map 頁只會有說明文字)。");
  assert.deepEqual(messages.issues, [["ERROR", "B1: no BOM found. DNP rule disabled (every part treated as stuffed)"]]);
  assert.equal(messages.bomNotice, "沒有 BOM，每顆零件都當成上件。");
  assert.deepEqual(messages.warnings, ["paper warning"]);
});

test("single-board messages and source line match the desktop source", { skip: desktopCopy || false }, () => {
  const source = readFileSync(new URL("ui_nav.py", desktopUi), "utf8");
  for (const piece of ['f"{label} 的圖已產生：{out}　(', '畫完了 (', "來源資料夾：沒有紀錄 (2026-12-03 以前產生的圖；標籤相同的不同板子會互相覆蓋，重跑一次就會記錄)",
    'f"A = {a}　B = {b}" if a else b or "(未知)"']) assert.ok(source.includes(piece), piece);
});

test("PDF font notice names the font actually used", () => {
  assert.equal(pdfFontNotice({ pdfWording: "zh", pdfFont: "embedded" })?.kind, "help");
  assert.match(pdfFontNotice({ pdfWording: "zh", pdfFont: "cid" })?.text ?? "", /後備字型，字型沒有內嵌/);
  assert.doesNotMatch(pdfFontNotice({ pdfWording: "zh", pdfFont: "cid" })?.text ?? "", /\?/);
  assert.match(pdfFontNotice({ pdfWording: "no-cjk", pdfFont: "none" })?.text ?? "", /顯示成「\?」/);
  assert.match(pdfFontNotice({ pdfWording: "no-cjk" })?.text ?? "", /顯示成「\?」/);
  assert.equal(pdfFontNotice({ pdfWording: "zh" }), undefined);
  assert.equal(pdfFontNotice({ pdfWording: "raw", pdfFont: "embedded" }), undefined);
});

test("unfilled includes absent replies and combines with original revision status", () => {
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareStatus=unfilled&compareSeverity=all")).map(row => row.key), ["C2", "R3"]);
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareStatus=CHANGE&comparePage=1")).map(row => row.key), ["R3"]);
});

test("invalid enum URL values cannot create an invisible condition", () => {
  const filters = readComparisonFilters("?workspace=comparison&compareSeverity=invalid&compareStatus=bogus&comparisonTab=bad");
  assert.equal(filters.severity, "all");
  assert.equal(filters.status, "all");
  assert.equal(filters.tab, "compare");
  assert.equal(filterTrackingRows(rows, replies, filters).length, 3);
});

test("diagram editor deep links retain the tab without changing tracking filters", () => {
  const filters = readComparisonFilters("?workspace=comparison&comparisonTab=diagram&compareSearch=p3v3&compareStatus=filled");
  assert.equal(filters.tab, "diagram");
  assert.equal(filters.query, "p3v3");
  assert.equal(filters.status, "all");
  assert.equal(filters.disposition, "filled");
  assert.deepEqual(filterTrackingRows(rows, replies, filters).map(row => row.key), ["U1"]);
});

test("missing conditions follow each tab; explicit all survives editing, changing tab and clearing", () => {
  const url = new URL("https://paper.test/?workspace=comparison&module=comparison");
  const read = () => readComparisonFilters(url.search);
  assert.deepEqual([read().status, read().severity], ["NEW,CHANGE", "ERROR,WARN"]);
  writeComparisonFilter(url, "query", "U1");
  writeComparisonFilter(url, "tab", "review");
  assert.deepEqual([read().status, read().severity, read().query], ["all", "ERROR,WARN", ""]);
  writeComparisonFilter(url, "tab", "compare");
  assert.equal(read().status, "NEW,CHANGE");
  assert.equal(read().query, "U1");
  clearComparisonFilters(url);
  assert.equal(url.searchParams.get("compareStatus"), "all");
  assert.equal(url.searchParams.get("compareSeverity"), "all");
  assert.equal(url.searchParams.get("module"), "comparison");
  assert.equal(read().query, "");
  assert.deepEqual(filterTrackingRows(rows, replies, read()), rows);
});

test("precise review links include INFO by default and honor each explicitly shared severity or status", () => {
  for (const target of ["compareGroup=paper", "compareKey=C2"]) {
    const search = "?comparisonTab=review&" + target;
    assert.equal(readComparisonFilters(search).severity, "all");
    assert.equal(readComparisonFilters(search).status, "all");
    assert.equal(readComparisonFilters(search + "&compareSeverity=WARN").severity, "WARN");
    assert.equal(readComparisonFilters(search + "&compareStatus=EXISTING").status, "EXISTING");
  }
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareKey=C2")).map(row => row.key), ["C2"]);
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareKey=C2&compareSeverity=WARN")), []);
});

test("each tab keeps its search through edits and clear, and legacy review searches stay on review", () => {
  const url = new URL("https://paper.test/?workspace=comparison&compareSearch=board");
  const read = () => readComparisonFilters(url.search).query;
  writeComparisonFilter(url, "tab", "review");
  assert.equal(read(), "");
  writeComparisonFilter(url, "query", "reply only");
  assert.equal(url.searchParams.get("compareReviewSearch"), "reply only");
  writeComparisonFilter(url, "tab", "compare");
  assert.equal(read(), "board");
  clearComparisonFilters(url);
  writeComparisonFilter(url, "tab", "review");
  assert.equal(read(), "reply only");

  const old = new URL("https://paper.test/?comparisonTab=review&compareSearch=old+reply");
  assert.equal(readComparisonFilters(old.search).query, "old reply");
  writeComparisonFilter(old, "tab", "compare");
  assert.equal(readComparisonFilters(old.search).query, "");
  writeComparisonFilter(old, "query", "fresh board");
  writeComparisonFilter(old, "tab", "review");
  assert.equal(readComparisonFilters(old.search).query, "old reply");
  clearComparisonFilters(old);
  assert.equal(readComparisonFilters(old.search).query, "");
  writeComparisonFilter(old, "tab", "compare");
  assert.equal(readComparisonFilters(old.search).query, "fresh board");
});

test("legacy status links expose one revision selection and one disposition, including after editing", () => {
  for (const fill of ["unfilled", "filled"]) {
    const url = new URL("https://paper.test/?compareStatus=" + fill + "&compareRevisionStatus=NEW,CHANGE");
    const before = readComparisonFilters(url.search);
    assert.deepEqual([before.tab, before.status, before.disposition], ["review", "NEW,CHANGE", fill]);
    writeComparisonFilter(url, "status", "all");
    assert.equal(url.searchParams.has("compareRevisionStatus"), false);
    assert.equal(readComparisonFilters(url.search).disposition, fill);
    writeComparisonFilter(url, "disposition", "all");
    assert.equal(readComparisonFilters(url.search).disposition, "all");
  }
  const old = readComparisonFilters("?compareStatus=NEW,CHANGE&compareRevisionStatus=CHANGE,EXISTING&compareSearch=R3&compareOwner=unassigned&compareSeverity=ERROR&compareCategory=CONN&comparePage=1&compareRule=PIN_MOVED&compareDisposition=unfilled&compareKey=R3");
  assert.equal(old.status, "CHANGE");
  assert.deepEqual(filterTrackingRows(rows, replies, old), [rows[2]]);
  assert.equal(readComparisonFilters("?compareRevisionStatus=all").status, "all");
  assert.equal(readComparisonFilters("?compareStatus=NEW,CHANGE").status, "NEW,CHANGE");
  assert.equal(readComparisonFilters("?compareStatus=filled&compareDisposition=修改").disposition, "修改");
  const conflict = new URL("https://paper.test/?compareStatus=unfilled&compareDisposition=修改");
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters(conflict.search)), []);
  writeComparisonFilter(conflict, "disposition", "filled");
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters(conflict.search)), [rows[0]]);
});

test("findings retain engine order and search all refs, pins and the displayed rule name", () => {
  const findings = readFindings(rows.map(r => ({ ...r, id: "F-" + r.key })));
  const defaults = readComparisonFilters("");
  assert.deepEqual(filterFindings(findings, defaults).map(f => f.id), ["F-U1", "F-R3"]);
  for (const query of ["R3.1", "F-R3", "舊版", "接腳調整"]) {
    const selected = filterFindings(findings, { ...defaults, query }, { PIN_MOVED: "接腳調整" });
    assert.ok(selected.some(f => f.id === "F-R3"));
  }
  assert.deepEqual(filterFindings(findings, { ...defaults, page: "2", status: "all", severity: "all" }), [findings[1]]);
  assert.deepEqual(filterFindings(findings, { ...defaults, category: "DRC" }), []);
  assert.deepEqual(filterFindings(findings, { ...defaults, rule: "PART_ADDED" }), []);
});

test("exact group and exact key are independent, clearable and preserve the selected run", () => {
  const url = new URL("https://paper.test/?comparisonTab=review&compareGroup=F-1&compareRun=paper&compareSeverity=all");
  const expanded = rows.map((r, i) => ({ ...r, gid: i === 1 ? "F-10" : "F-1" }));
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), [expanded[0], expanded[2]]);
  writeComparisonFilter(url, "key", "R3");
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), [expanded[2]]);
  writeComparisonFilter(url, "group", "");
  assert.equal(url.searchParams.has("compareGroup"), false);
  assert.equal(url.searchParams.get("compareKey"), "R3");
  clearComparisonFilters(url);
  assert.equal(url.searchParams.get("compareRun"), "paper");
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), expanded);
});

test("the link parameter of a saved result is a code that never contains its name", async () => {
  const { runToken } = await import("../../src/components/comparison/filters.ts");
  const id = JSON.stringify(["PAPER BOARD", "EVT", "DVT"]);
  const token = runToken(id);
  assert.match(token, /^r[0-9a-z]{8,16}$/);
  assert.equal(runToken(id), token, "stable for the same result");
  assert.notEqual(runToken(JSON.stringify(["PAPER BOARD", "EVT", "PVT"])), token);
  assert.notEqual(runToken(JSON.stringify(["PAPER BOARE", "EVT", "DVT"])), token);
  for (const part of ["PAPER", "EVT", "DVT"]) assert.ok(!token.toUpperCase().includes(part));
});
