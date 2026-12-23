import assert from "node:assert/strict";
import test from "node:test";
import harness from "../support/renderHarness.cjs";
import { reviewSession } from "./fixtures/controlReview.mjs";
import { comparisonTabs, readComparisonFilters, writeComparisonFilter } from "../../src/components/comparison/filters.ts";
import { inputSummary, installAlerts } from "../../src/components/comparison/runPresentation.ts";

const { React, act, create, loader, browser } = harness;
const label = node => typeof node === "string" ? node : node.children.map(label).join("");
const button = (node, name) => node.find(item => item.type === "stub" && item.props["aria-label"] === name);

test("all eleven destinations round-trip without dropping review, control or workspace context", () => {
  const url = new URL("https://example.test/?module=comparison&compareSearch=net&ctrlSearch=pin&compareRun=r1");
  const { groups } = loader()("src/components/comparison/comparisonNav.ts");
  assert.equal(groups.length, 5);
  const ids = groups.flatMap(([, items]) => [...items]);
  assert.deepEqual([...ids].sort(), [...comparisonTabs].sort());
  assert.equal(ids.length, 11);
  for (const id of ids) {
    writeComparisonFilter(url, "tab", id);
    assert.equal(readComparisonFilters(url.search).tab, id);
    assert.equal(url.searchParams.get("module"), "comparison");
    assert.equal(url.searchParams.get("compareRun"), "r1");
    assert.equal(url.searchParams.get("ctrlSearch"), "pin");
    assert.equal(url.searchParams.get("compareSearch"), "net");
  }
});

test("input summary supports legacy sources, only shows file names and keeps single-board alerts", () => {
  const { result } = reviewSession();
  result.meta.a.sources = [{ path: "folder/first.dat" }];
  result.meta.b.sources = [{ path: ["folder", "second.dat"].join(String.fromCharCode(92)) }];
  const legacy = inputSummary(result);
  assert.match(legacy.lines.join(" "), /first.dat.*second.dat/);
  assert.doesNotMatch(legacy.lines.join(" "), /folder/);
  result.mode = "single";
  result.engine051 = { inputNotes: { lines: ["來源"], alerts: ["請確認"], skuAlert: "核對上件" } };
  result.inputIssues = [["INFO", "補充"], ["WARN", "請確認"]];
  const single = inputSummary(result);
  assert.doesNotMatch(single.lines.join(" "), /first.dat/);
  assert.match(single.lines.join(" "), /來源.*補充.*單板.*second.dat/);
  assert.deepEqual(single.alerts.filter(value => ["請確認", "核對上件"].includes(value)), ["請確認", "核對上件"]);
});

test("each warning of the input summary is said once, and the review page shows the engine's own warnings", () => {
  const { result } = reviewSession();
  const boxes = ["尚未指定上件組合（A 版）：SKU 欄位未參與上件判定。", "上件標示互相矛盾：A 版 1 顆：每條規則各取最壞的情況。"];
  // Engine 0.5.4: the lines begin with the warnings, and skuAlert joins them.
  result.engine051 = { inputNotes: { lines: [...boxes, "A 版 X、B 版 Y：比對結果同時含改版與 SKU 差異。", "EVT：BOM 120 列。"], alerts: boxes, skuAlert: boxes.join("；") } };
  result.warnings = [];
  result.inputIssues = [];
  const summary = inputSummary(result);
  assert.deepEqual(summary.alerts, boxes);
  assert.deepEqual(summary.lines.slice(0, 2), ["A 版 X、B 版 Y：比對結果同時含改版與 SKU 差異。", "EVT：BOM 120 列。"], "an info box is a line, not a warning");
  assert.ok(!summary.lines.some(line => boxes.includes(line)) && !summary.alerts.includes(boxes.join("；")));
  assert.deepEqual(installAlerts(result), boxes);
  // Engine 0.5.1 kept one sentence about the SKU among its warnings.
  result.engine051 = { inputNotes: { lines: ["未指定 SKU：EVT", "腳名有反斜線", "EVT：BOM 120 列。"], alerts: ["未指定 SKU：EVT", "腳名有反斜線"], skuAlert: "未指定 SKU：EVT" } };
  assert.deepEqual(inputSummary(result).alerts, ["未指定 SKU：EVT", "腳名有反斜線"]);
  assert.deepEqual(inputSummary(result).lines.slice(0, 1), ["EVT：BOM 120 列。"]);
  assert.deepEqual(installAlerts(result), ["未指定 SKU：EVT"]);
  result.engine051 = { inputNotes: { lines: ["EVT：BOM 120 列。"], alerts: [], skuAlert: "" } };
  assert.deepEqual(installAlerts(result), []);
});

test("navigation badges, persisted rail choices, sorted searchable runs and selection callbacks", async () => {
  const window = browser();
  const { ComparisonShell } = loader({ window, globals: { localStorage: window.localStorage } })("src/components/comparison/ComparisonShell.tsx");
  const older = reviewSession(), newer = reviewSession();
  older.id = "older"; newer.id = "newer";
  older.result.meta.generated = "2026-01-01"; newer.result.meta.generated = "2026-02-01";
  newer.result.mode = "single";
  const calls = [];
  const render = tab => React.createElement(ComparisonShell, {
    tab, sessions: [older, newer], session: older, title: item => item.id,
    counts: { needReply: 9, needReplyFilled: 4, childRows: 1, fixes: 2 },
    bomCount: 8, noBomCount: 6, navigate: id => calls.push(id), choose: id => calls.push(id), canEdit: true,
  });
  let view;
  try {
    await act(async () => { view = create(render("compare")); });
    const nav = () => view.root.findByType("nav");
    assert.equal(nav().findAllByProps({ role: "group" }).length, 5);
    assert.deepEqual(nav().findAllByType("em").map(label), ["5", "8", "6", "3"]);
    await act(async () => button(view.root, "收合選單").props.onClick());
    assert.equal(window.localStorage.getItem("autocheck.nav.general"), "true");
    await act(async () => view.update(render("review")));
    await act(async () => button(view.root, "展開選單").props.onClick());
    assert.equal(window.localStorage.getItem("autocheck.nav.canvas"), "false");
    await act(async () => button(nav(), "兩版 BOM 都沒有").props.onClick());
    const items = () => view.root.findByProps({ className: "ac-run-list" }).findAllByType("small");
    assert.deepEqual(items().map(label), ["單板", "雙板"]);
    await act(async () => button(view.root, "搜尋已儲存的比對").props.onChange({ target: { value: "OLD" } }));
    assert.deepEqual(items().map(label), ["雙板"]);
    await act(async () => items()[0].parent.props.onClick());
    assert.deepEqual(calls, ["nobom", "older"]);
    assert.equal(items().length, 2);
  } finally { await act(async () => view?.unmount()); }
});

test("run card shows indeterminate text or structured page progress and exposes cancel", async () => {
  const { ComparisonRun } = loader()("src/components/comparison/ComparisonRun.tsx");
  let cancelled = false, view;
  const render = progress => React.createElement(ComparisonRun, { name: "test", single: true, progress, started: Date.now(), cancel: () => { cancelled = true; } });
  try {
    await act(async () => { view = create(render("正在讀檔")); });
    assert.equal(view.root.findByType("progress").props.value, undefined);
    assert.match(label(view.root), /正在檢查單板.*正在讀檔/);
    await act(async () => view.update(render({ step: 3, percent: 54, message: "標註中", sides: [{ label: "B", page: 2, pages: 3, phase: "定位" }] })));
    assert.deepEqual(view.root.findAllByType("progress").map(n => n.props.value), [54, 2]);
    assert.match(label(view.root.findByProps({ "aria-current": "step" })), /定位 2／3 頁/);
    view.root.find(n => n.type === "stub" && label(n) === "取消").props.onClick();
    assert.equal(cancelled, true);
  } finally { await act(async () => view?.unmount()); }
});

test("datasheet shortcut opens import even after browsing another library panel, back restores context", async () => {
  const window = browser();
  window.location.search = "?module=comparison&libraryPanel=current&librarySearch=part&compareStatus=NEW";
  const previous = window.location.href;
  const { useComparisonFilters } = loader({ window, mocks: {
    "@/lib/workspaceHistory": { pushWorkspaceHistory: url => window.history.pushState(null, "", url) },
  } })("src/components/comparison/useComparisonFilters.ts");
  let api, view;
  function Probe() {
    api = useComparisonFilters();
    return null;
  }
  try {
    await act(async () => { view = create(React.createElement(Probe)); });
    await act(async () => api.openLibraryImport());
    assert.equal(api.filters.tab, "library");
    assert.equal(window.location.searchParams.get("libraryPanel"), "import");
    assert.equal(window.location.searchParams.get("librarySearch"), "part");
    assert.equal(window.location.searchParams.get("compareStatus"), "NEW");
    window.location.href = previous;
    await act(async () => { window.dispatchEvent(new Event("popstate")); });
    assert.equal(api.filters.tab, "compare");
    assert.equal(window.location.searchParams.get("libraryPanel"), "current");
  } finally { await act(async () => view?.unmount()); }
});
