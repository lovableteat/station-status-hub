import assert from "node:assert/strict";
import test from "node:test";
import { applyReplyPatches, byCheckTime, checkTimeLabel, pdfProblem, pdfTarget, readPdfLocations, resumableKey, rootCauseView, savedCellsMessage } from "../../src/components/comparison/reviewTools.ts";
import { filterTrackingRows, readComparisonFilters } from "../../src/components/comparison/filters.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
import { inspectRevision, NETLIST_ROLES, readRevision, validateRevision } from "../../src/components/comparison/files.ts";
import type { ComparisonSession, TrackRow } from "../../src/components/comparison/types.ts";

const row = (key: string, parent = "", severity = "WARN"): TrackRow => ({ key, parent, gid: key, category: "DRC", rule: "NET_SHORTED", severity, status: "NEW", page: 1, page_title: "POWER", refdes: ["U1"], pins: ["U1.1"], nets: ["P3V3"], title: key, detail: key, related: [], dest: key });
const rows = [row("parent", "", "INFO"), row("child", "parent"), row("boxed-child", "parent", "ERROR"), row("independent")];
rows[0].children = ["child", "boxed-child"];
function session(): ComparisonSession {
  return { version: 1, projectName: "TEST", id: JSON.stringify(["TEST", "A", "B"]), savedAt: "2026-11-04T01:00:00.000Z", replies: {}, history: [], result: { meta: { tool_version: "0.2.0", generated: "2026-11-04", a: { label: "A", sources: [] }, b: { label: "B", sources: [] } }, rows, findings: [], overview: [], capRows: [], railTodo: [], railDomain: [], powerTree: {}, powerTreeA: {}, i2cMap: {}, i2cMapA: {}, inputIssues: [], warnings: [], library: [], artifacts: [] } };
}

test("root-cause folding includes filtered-out parents but keeps explicitly boxed children visible", () => {
  const locations = new Map([["child", { page: 2, centre: null, boxed: false }], ["boxed-child", { page: 2, centre: null, boxed: true }]]);
  assert.deepEqual(rootCauseView(rows, rows.slice(1, 3), true, locations).map(item => item.key), ["parent", "boxed-child"]);
  assert.deepEqual(rootCauseView(rows, rows.slice(1, 3), false, locations).map(item => item.key), ["parent", "child", "boxed-child"]);
  assert.deepEqual(rootCauseView(rows, rows.slice(1, 3), true, locations, "child").map(item => item.key), ["parent", "child", "boxed-child"]);
  assert.deepEqual(rootCauseView(rows, rows.slice(1, 3), true, new Map()).map(item => item.key), ["parent"]);
});

test("annotation evidence distinguishes the exact net, fallback parts, an unboxed page, an unlocated row and missing evidence", async () => {
  const { describePdfAnnotation } = await import("../../src/components/comparison/reviewTools.ts");
  const cases = [
    [{ found: ["SYN_EN"], boxed: true, pdf_page: 2 }, /net 名已框.*SYN_EN/],
    [{ found: ["J1", "U2", "J1"], boxed: true, pdf_page: 2 }, /相關零件.*J1、U2/],
    [{ found: ["SYN_EN"], boxed: false, pdf_page: 2 }, /只定位到這一頁，圖上沒有框/],
    [{ found: [], boxed: false, pdf_page: null }, /未定位到 PDF 頁面/],
    [{ found: ["SYN_EN"], pdf_page: 2 }, /標框狀態未知/],
    [{ boxed: true, pdf_page: 2 }, /標框狀態未知/],
  ] as const;
  for (const [record, expected] of cases) {
    const artifact = { key: "annotations", name: "marks.json", mime: "application/json",
      bytes: new TextEncoder().encode(JSON.stringify({ rows: { test: record } })).buffer };
    const note = describePdfAnnotation(readPdfLocations([artifact], "b").get("test"), ["SYN_EN"]);
    assert.match(note, expected);
    if (!record.boxed || !("found" in record)) assert.doesNotMatch(note, /net 名已框/);
  }
});

test("a PDF the page cannot open or draw says what happened, what to do, and the original text", () => {
  const named = (name: string, message: string) => Object.assign(new Error(message), { name });
  const way = "。可以按「另開」用瀏覽器內建的 PDF 閱讀器看，或在「報表與完整資料」下載後開啟。";
  assert.equal(pdfProblem(named("PasswordException", "No password given"), "open"),
    `這份標註線路圖在網頁裡打不開：檔案有密碼${way}（技術訊息：No password given）`);
  assert.equal(pdfProblem(named("InvalidPDFException", "Invalid PDF structure."), "open"),
    `這份標註線路圖在網頁裡打不開：檔案結構損壞或不完整${way}（技術訊息：Invalid PDF structure.）`);
  assert.equal(pdfProblem(new Error("Array buffer allocation failed"), "page"),
    `這一頁在網頁裡畫不出來：這台電腦的瀏覽器記憶體不夠${way}（技術訊息：Array buffer allocation failed）`);
  assert.equal(pdfProblem("", "page"), `這一頁在網頁裡畫不出來${way}`);
  const long = pdfProblem(new Error(`bad\n${"x".repeat(300)}`), "open");
  assert.match(long, /（技術訊息：bad x+…）$/);
  assert.ok(long.length < 260);
});

test("PDF targeting uses physical annotation pages and the native 300 percent centred jump formula", () => {
  const artifacts = [{ key: "annotations", name: "B.annotations.json", mime: "application/json", bytes: new TextEncoder().encode(JSON.stringify({ rows: { parent: { pdf_page: 4, centre_top: [600, 450], boxed: true }, child: { pdf_page: null, boxed: false }, broken: { pdf_page: -1, centre_top: ["bad", null] } } })).buffer }];
  const locations = readPdfLocations(artifacts, "b");
  assert.equal(locations.get("parent")?.page, 4);
  assert.equal(locations.get("child")?.page, null);
  assert.equal(locations.get("broken")?.centre, null);
  assert.equal(readPdfLocations(artifacts, "a").size, 0);
  assert.equal(pdfTarget("blob:local", rows[0], locations.get("parent"), 300, 600, 740), "blob:local#page=4&zoom=300,700,486");
  assert.equal(pdfTarget("blob:local", rows[0], undefined, 300, 600, 740), "blob:local#nameddest=parent");
  assert.equal(pdfTarget("blob:local", rows[0], locations.get("parent"), 0, 600, 740), "blob:local#nameddest=parent");
  assert.equal(readPdfLocations([{ ...artifacts[0], bytes: new TextEncoder().encode("broken").buffer }], "b").size, 0);
});

test("batch edits update only touched cells, preserve other reviewers and export through the normal backup", async () => {
  const original = session();
  original.replies.parent = { disp: "自由文字舊處置", owner: "Original RD", target_rev: "C", note: "Original note", filled: "2026-11-03" };
  const first = applyReplyPatches(original, { parent: { owner: " New RD " }, child: { note: " batch note ", disp: "修改" } }, new Date("2026-11-03T17:00:00Z"));
  assert.equal(first.replies.parent.note, "Original note");
  assert.equal(first.replies.parent.disp, "自由文字舊處置");
  assert.equal(first.replies.parent.owner, "New RD");
  assert.equal(first.replies.child.filled, new Date("2026-11-03T17:00:00Z").toLocaleDateString("sv-SE"));
  assert.equal(first.history.length, 3);
  assert.equal(original.history.length, 0);
  const second = applyReplyPatches(first, { parent: { target_rev: "D" } });
  assert.equal(second.replies.parent.owner, "New RD");
  assert.equal(second.replies.child.note, "batch note");
  assert.equal(applyReplyPatches(first, { child: { disp: "修改" } }), first, "no-op must not create history");
  assert.throws(() => applyReplyPatches(first, { missing: { note: "cannot write" } }), /找不到/);
  const longReply = { owner: "甲".repeat(512), target_rev: "R".repeat(250), note: "核".repeat(10001) };
  const edited = applyReplyPatches(first, { child: longReply });
  const archive = await exportBackup(edited);
  const reopened = await importBackup(new File([archive], "long-replies.autocheck.zip"));
  assert.deepEqual(reopened.replies.child, { ...edited.replies.child, ...longReply });
  second.lastReviewKey = "child";
  assert.equal(parseSessionSnapshot(second).lastReviewKey, "child");
  const blob = await exportBackup(second);
  const restored = await importBackup(new File([blob], "backup.autocheck.zip"));
  assert.deepEqual(restored.replies, second.replies);
  assert.deepEqual(restored.history, second.history);
  assert.equal(restored.lastReviewKey, "child");
});

test("native combinations of severity, revision state, rule and disposition filter the same rows", () => {
  const filters = readComparisonFilters("?compareSeverity=ERROR,WARN&compareRevisionStatus=NEW,CHANGE&compareRule=NET_SHORTED,PIN_ISOLATED&compareDisposition=修改");
  const replies = { child: { disp: "修改", owner: "RD", target_rev: "", note: "", filled: "" } };
  assert.deepEqual(filterTrackingRows(rows, replies, filters).map(item => item.key), ["child"]);
  assert.equal(readComparisonFilters("?compareRevisionStatus=bad").status, "all");
});

test("single board requires only the three netlist files, OrCAD BOM text remains selectable, and backups retain mode", async () => {
  const files = ["pstxnet.dat", "pstxprt.dat", "pstchip.dat"].map(name => new File(["test"], name));
  assert.equal(validateRevision(inspectRevision(files), {}, NETLIST_ROLES).length, 0);
  assert.deepEqual(validateRevision(inspectRevision(files)), []);
  assert.deepEqual((await readRevision(inspectRevision(files))).map(file => file.path), files.map(file => file.name));
  assert.equal((await readRevision(inspectRevision(files), {}, NETLIST_ROLES)).length, 3);
  assert.equal(inspectRevision([new File(["Capture Bill of Materials"], "board.BOM")]).roles.bom.length, 1);
  const saved = session(); saved.result.mode = "single"; saved.result.rows = []; saved.result.bomCheck = { BOARD: { stats: {} } };
  const blob = await exportBackup(saved);
  const restored = await importBackup(new File([blob], "single.autocheck.zip"));
  assert.equal(restored.result.mode, "single");
  assert.deepEqual(restored.result.bomCheck, saved.result.bomCheck);
});

test("unknown box state folds; resume reveals a matched child without adding an out-of-range key", () => {
  const locations = new Map([["child", { page: 2, centre: null, boxed: null }]]);
  const matches = [rows[1]];
  assert.deepEqual(rootCauseView(rows, matches, true, locations), [rows[0]]);
  const last = resumableKey(matches, "child");
  assert.equal(last, "child");
  assert.deepEqual(rootCauseView(rows, matches, true, locations, last), [rows[0], rows[1]]);
  assert.equal(resumableKey(matches, "independent"), "");
  assert.deepEqual(rootCauseView(rows, matches, true, locations, "independent"), [rows[0]]);
  assert.deepEqual(rootCauseView(rows, [], true, locations, "child"), []);
});

test("saved comparisons sort by their original check time even after a later reply", () => {
  const early = session(), late = session();
  early.result.meta.generated = "2026-11-03 23:59:55";
  late.result.meta.generated = "2026-11-03T16:01:10Z";
  const changed = applyReplyPatches(early, { child: { note: "測試組填寫" } }, new Date("2026-12-01T13:00:00Z"));
  assert.deepEqual([changed, late].sort(byCheckTime), [late, changed]);
  assert.equal(checkTimeLabel(early.result.meta.generated), "2026-11-03 23:59");
  assert.equal(checkTimeLabel(late.result.meta.generated), "2026-11-04 00:01");
  assert.match(checkTimeLabel("2026-11-03"), /未記錄時分/);
  assert.equal(savedCellsMessage(2, new Date("2026-11-03T06:05:09Z")), "已儲存 2 格（14:05:09）");
  assert.equal(savedCellsMessage(0), "");
});


test("old BOM replies attach only to a unique saved subject and keep their original history", async () => {
  const item = session();
  const rule = "BOM_ALT_ORPHAN";
  const old = rule + "|", key = old + "abc123".repeat(4);
  item.result.rows = [{ ...row(key), rule }];
  item.replies[old] = { disp: "修改", owner: "測試組", target_rev: "R2", note: "same subject", filled: "2026-11-01" };
  item.history = [{ key: old, field: "note", old: "", value: "same subject", at: item.savedAt }];
  const exact = parseSessionSnapshot(item);
  assert.deepEqual(exact.replies, { [key]: item.replies[old] });
  assert.equal(exact.history[0].key, old);

  item.result.rows.push({ ...row(key + "#2"), rule });
  const uncertain = parseSessionSnapshot(item);
  assert.deepEqual(uncertain.replies, item.replies);
  const copy = await importBackup(new File([await exportBackup(uncertain)], "ambiguous.zip"));
  assert.deepEqual(copy.replies, item.replies);
  item.result.rows.pop();
  item.result.replyEvidence = { [old]: old + "111111".repeat(4) };
  assert.deepEqual(parseSessionSnapshot(item).replies, item.replies);
});

test("an old BOM reply ending in a bar stays unmatched when the same rule has other old replies", async () => {
  const { previousReplyContext } = await import("../../src/components/comparison/reviewTools.ts");
  const item = session();
  const rule = "BOM_ALT_ORPHAN";
  const old = rule + "|", key = old + "abc123".repeat(4);
  item.result.rows = [{ ...row(key), rule }];
  item.replies[old] = { disp: "修改", owner: "測試組", target_rev: "R2", note: "bar key", filled: "2026-11-01" };
  item.replies[old + "#2"] = { disp: "", owner: "", target_rev: "", note: "numbered key", filled: "2026-11-01" };
  assert.equal(previousReplyContext(item).replyEvidence?.[old], "");
  const opened = parseSessionSnapshot(item);
  assert.deepEqual(opened.replies, item.replies);
  assert.equal(opened.result.replyAliases, undefined);
  const rowKeys = new Set(opened.result.rows.map(item => item.key));
  assert.deepEqual(Object.keys(opened.replies).filter(item => !rowKeys.has(item)).sort(), [old, old + "#2"]);
  const copy = await importBackup(new File([await exportBackup(opened)], "two-old-keys.zip"));
  assert.deepEqual(copy.replies, item.replies);

  delete item.replies[old + "#2"];
  item.replies["BOM_REF_UNRESOLVED|#1"] = { disp: "", owner: "", target_rev: "", note: "other rule", filled: "2026-11-01" };
  assert.deepEqual(Object.keys(parseSessionSnapshot(item).replies).sort(), [key, "BOM_REF_UNRESOLVED|#1"]);
});

test("parallel and batch search use the desktop fields and the displayed description", () => {
  const entries = rows.map(row => row.key === "child" ? {
    ...row, title: "raw-title-only", detail: "raw-detail-only",
    wording: { tag: "請確認", title: "【請確認】核對測試接腳", detail: "new super-net" },
  } : row);
  const replies = { child: { disp: "修改", owner: "測試組", target_rev: "only-revision", note: "only-note", filled: "2026-10-01" } };
  const cases: [string, string[]][] = [
    ["new super-net", []], ["only-note", []], ["核對測試接腳", ["child"]],
    ["raw-title-only", []], ["raw-detail-only", []], ["only-revision", []], ["U1.1", []],
    ["2026-10-01", []], ["測試組", ["child"]], ["  cHiLd  ", ["child", "boxed-child"]],
  ];
  for (const [mode, search] of [["side", "compareReviewSearch"], ["batch", "compareBatchSearch"]] as const) {
    const matches = (query: string, tracking = entries) => {
      const filters = readComparisonFilters(new URLSearchParams({
        comparisonTab: "review", compareReviewMode: mode, [search]: query,
      }).toString());
      return filterTrackingRows(tracking, replies, filters, mode).map(row => row.key);
    };
    for (const [query, expected] of cases) assert.deepEqual(matches(query), expected, `${mode}: ${query}`);
    assert.deepEqual(matches("raw-title-only", entries.map(row => ({ ...row, wording: undefined }))), ["child"]);
  }
});
