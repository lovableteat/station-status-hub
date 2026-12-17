import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  CONTROL_COLUMNS, CONTROL_EMPTY, CONTROL_FILTERED_EMPTY, CONTROL_VIEWS, controlBreakdown, controlCounts, controlFilterFields, controlLeftOut,
  filterControlRows, controlEmptyText, missingAddressParts, missingAddressSummary, missingControlNote, missingSchematicNote, readControlFilters,
} from "../../src/components/comparison/controlSignals.ts";
import { comparisonTabs, readComparisonFilters } from "../../src/components/comparison/filters.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
import type { ComparisonSession, ControlSignalResult } from "../../src/components/comparison/types.ts";

// Invented nets and parts, in the shape the 2026-12-02 engine returns through browser_bridge._ctrl_pull.
function control(single = true): ControlSignalResult {
  const status = single ? "單板" : "EXISTING";
  return {
    label: "MB", generated: "2026-12-03 09:00:00", single, summary: "CTRL_PULL 控制訊號 PU/PD: 3 nodes", intro: "列出 net 名像控制訊號的訊號。",
    coverage: { hit_nodes: 3, PU: 1, PD: 0, DIVIDER: 0, NONE: 2, 無法判定: 0, N1: 1, N2: 1, N3: 0, warn: 1, info: 1, connectors: { J: 1 }, near_miss: ["SYSRST"], rail_hits: ["P3V3_ENABLE"] },
    limits: ["對接板的上下拉看不到。"], listTokens: ["GPIO"], hasPdf: true, annotated: single ? { rows: 1, located: 1, boxed: 1 } : {},
    tables: {
      warn: [{ "#": "#1", Net: "SLOT_PRSNT_N", 本板上下拉: "有畫未上件：R4 10Kohm -> P3V3 [DNP]", 出板位置: "J1.1 1", "IC 連接端點": "U1.3 PRSNT", 頁: 2, 請確認: "請確認對接端是否提供上下拉。", 備註: "線路有畫 R4 但未上件", _key: "CTRL_PULL_NONE|SLOT_PRSNT_N", _status: status }],
      unknown: [],
      gpio: [{ Net: "BMC_GPIO5", 狀態: "NONE", 電位: "", 上件上拉: "", 上件下拉: "", 有畫未上件: "", 出板位置: "J1.3 3", "IC 連接端點": "U1.5 IO5", 已列待確認: "", "node 內 net": "BMC_GPIO5", 頁: 1, _key: "", _status: "" }],
      all: [
        { Net: "SLOT_PRSNT_N", 狀態: "NONE", 分級: "N1", 電位: "", 上件上拉: "", 上件下拉: "", 有畫未上件: "R4 10Kohm -> P3V3 [DNP]", 出板位置: "J1.1 1", "IC 連接端點": "U1.3 PRSNT", 備註: "線路有畫 R4 但未上件", 頁: 1, _key: "CTRL_PULL_NONE|SLOT_PRSNT_N", _status: status },
        { Net: "CARD_RST_N", 狀態: "NONE (經 FET 開關)", 分級: "N2", 電位: "", 上件上拉: "", 上件下拉: "", 有畫未上件: "", 出板位置: "", "IC 連接端點": "U1.6 RST, U2.4 RST", 備註: "", 頁: 1, _key: "CTRL_PULL_NONE|CARD_RST_N", _status: single ? "單板" : "NEW" },
        { Net: "FAN_EN", 狀態: "PU", 分級: "", 電位: "3.30 V", 上件上拉: "R3 10Kohm -> P3V3 (3.3V)", 上件下拉: "", 有畫未上件: "", 出板位置: "", "IC 連接端點": "U1.4 EN, U2.3 EN", 備註: "", 頁: 1, _key: "", _status: "" },
      ],
    },
  };
}

function session(ctrlPull?: ControlSignalResult): ComparisonSession {
  return {
    version: 1, projectName: "TEST", id: JSON.stringify(["TEST", "MB", "MB"]), savedAt: "2026-12-03T01:00:00.000Z", replies: {}, history: [],
    result: {
      mode: ctrlPull?.single === false ? "compare" : "single", meta: { tool_version: "0.2.0", generated: "2026-12-03", a: { label: "MB", sources: [] }, b: { label: "MB", sources: [] } },
      findings: [], rows: [], overview: [], capRows: [], railTodo: [], railDomain: [], powerTree: {}, powerTreeA: {}, i2cMap: {}, i2cMapA: {},
      inputIssues: [], warnings: [], library: [], artifacts: [], ...(ctrlPull ? { ctrlPull } : {}), ruleNames: { CTRL_PULL_NONE: "控制訊號沒有上下拉" },
    },
  };
}

test("the 控制訊號 tab is a workspace page and its list conditions live in the URL", () => {
  assert.ok(comparisonTabs.includes("control"));
  assert.equal(readComparisonFilters("?comparisonTab=control").tab, "control");
  assert.deepEqual(readControlFilters(""), { view: "warn", query: "", state: "all", status: "all" });
  assert.deepEqual(readControlFilters("?ctrlView=all&ctrlSearch=fan&ctrlState=PU&ctrlStatus=NEW"), { view: "all", query: "fan", state: "PU", status: "NEW" });
  assert.deepEqual(readControlFilters("?ctrlView=bogus&ctrlState=x&ctrlStatus=CHANGE"), { view: "warn", query: "", state: "all", status: "all" });
});

test("the four lists keep the desktop page's columns and order", () => {
  assert.deepEqual(CONTROL_VIEWS.map(view => view.key), ["warn", "unknown", "gpio", "all"]);
  assert.deepEqual(CONTROL_COLUMNS.warn, ["#", "Net", "本板上下拉", "出板位置", "IC 連接端點", "頁", "請確認", "備註"]);
  assert.deepEqual(CONTROL_COLUMNS.unknown, ["Net", "原因", "有畫未上件", "出板位置", "IC 連接端點", "頁"]);
  assert.equal(CONTROL_COLUMNS.gpio.includes("已列待確認"), true);
  assert.equal(CONTROL_COLUMNS.all.includes("分級"), true);
  const data = control();
  for (const view of CONTROL_VIEWS) for (const row of data.tables[view.key]) for (const column of CONTROL_COLUMNS[view.key]) assert.ok(column in row, `${view.key} row has ${column}`);
  assert.equal(CONTROL_FILTERED_EMPTY, "目前篩選條件沒有符合的控制訊號");
  assert.ok(Object.values(CONTROL_EMPTY).every(text => text && !/[。.]$/.test(text)));
});

test("search, pull state and version status narrow the list; a field a list does not have never filters it", () => {
  const data = control(false);
  const base = { view: "all" as const, query: "", state: "all", status: "all" };
  assert.equal(filterControlRows(data.tables.all, base, false).length, 3);
  assert.deepEqual(filterControlRows(data.tables.all, { ...base, query: "fan_en" }, false).map(row => row.Net), ["FAN_EN"]);
  assert.deepEqual(filterControlRows(data.tables.all, { ...base, query: "u2.4" }, false).map(row => row.Net), ["CARD_RST_N"]);
  // 狀態 "NONE (經 FET 開關)" is still a NONE row.
  assert.deepEqual(filterControlRows(data.tables.all, { ...base, state: "NONE" }, false).map(row => row.Net), ["SLOT_PRSNT_N", "CARD_RST_N"]);
  assert.deepEqual(filterControlRows(data.tables.all, { ...base, status: "NEW" }, false).map(row => row.Net), ["CARD_RST_N"]);
  // The hidden status value is not searchable text, so typing "new" does not match every new row.
  assert.equal(filterControlRows(data.tables.all, { ...base, query: "new" }, false).length, 0);
  // A single board has no NEW / EXISTING, and 待確認 has no 狀態 column: stale URL values must not empty those lists.
  assert.equal(filterControlRows(control().tables.all, { ...base, status: "NEW" }, true).length, 3);
  assert.equal(filterControlRows(data.tables.warn, { view: "warn", query: "", state: "PU", status: "all" }, false).length, 1);
  assert.deepEqual(controlFilterFields("warn", false), { state: false, status: true });
  assert.deepEqual(controlFilterFields("gpio", false), { state: true, status: false });
  assert.deepEqual(controlFilterFields("all", true), { state: true, status: false });
});

test("counts, the classification line and the names left out come from the engine's coverage", () => {
  const data = control();
  assert.deepEqual(controlCounts(data), { checked: 3, warn: 1, unknown: 0, gpio: 1, all: 3 });
  const line = controlBreakdown(data.coverage);
  assert.match(line, /PU 1／PD 0／DIVIDER 0／NONE 2／無法判定 0/);
  assert.match(line, /出板 N1 1、板內有 IC 端點 N2 1、沒有端點 N3 0/);
  assert.match(line, /本次認到的 connector：J x1/);
  assert.match(controlBreakdown({}), /connector：（無）/);
  assert.deepEqual(controlLeftOut(data.coverage), { near: ["SYSRST"], rails: ["P3V3_ENABLE"] });
  assert.deepEqual(controlLeftOut({ near_miss: "x" }), { near: [], rails: [] });
});

test("a single board with waiting rows says why there is no annotated schematic", () => {
  const data = control();
  assert.equal(missingSchematicNote(data, true), "");
  assert.match(missingSchematicNote(data, false), /open-drain 規則涵蓋/);
  assert.match(missingSchematicNote({ ...data, hasPdf: false }, false), /沒有放線路圖 PDF/);
  assert.equal(missingSchematicNote(control(false), false), "", "a comparison has its own annotated schematic");
  assert.equal(missingSchematicNote({ ...data, tables: { ...data.tables, warn: [] } }, false), "");
});

test("parts the address library cannot decode are listed from the I²C map", () => {
  const map = { devices: {
    U10: { symbol: "ZZ9000", bom: "PN_U10 ZZ9000", pin_states: ["A0=0", "A1=1"], addr_note: "料號不在 I2C 庫" },
    U3: { symbol: "QQ1", bom: "", pin_states: [], addr_note: "庫裡還沒有位址表" },
    U4: { symbol: "TEST_KNOWN", bom: "PN_U4", pin_states: [], addr_note: "" },
    U5: { symbol: "X", addr_note: "位址腳浮接" },
  } };
  assert.deepEqual(missingAddressParts(map), [
    { bus: "", refdes: "U3", symbol: "QQ1", bom: "", states: "", note: "庫裡還沒有位址表" },
    { bus: "", refdes: "U10", symbol: "ZZ9000", bom: "PN_U10 ZZ9000", states: "A0=0 A1=1", note: "料號不在 I2C 庫" },
  ]);
  assert.deepEqual(missingAddressParts(undefined), []);
  assert.deepEqual(missingAddressParts({ devices: [] }), []);
});

test("saved results keep the control-signal data and rule names; malformed ones are refused, older ones still open", async () => {
  const saved = parseSessionSnapshot(session(control()));
  assert.equal(saved.result.ctrlPull?.tables.warn[0].Net, "SLOT_PRSNT_N");
  assert.equal(saved.result.ruleNames?.CTRL_PULL_NONE, "控制訊號沒有上下拉");
  const old = session();
  delete old.result.ruleNames;
  assert.equal(parseSessionSnapshot(old).result.ctrlPull, undefined);
  const broken: Array<(data: Record<string, unknown>) => void> = [
    data => { delete data.tables; },
    data => { data.extra = 1; },
    data => { data.single = "yes"; },
    data => { data.single = false; },
    data => { (data.tables as Record<string, unknown>).warn = [{}]; },
    data => { (data.coverage as Record<string, unknown>).hit_nodes = "3"; },
    data => { (data.coverage as Record<string, unknown>).N1 = 0.5; },
    data => { (data.coverage as Record<string, unknown>).connectors = { J: -1 }; },
    data => { data.annotated = { boxed: -3 }; },
    data => { (data.tables as Record<string, unknown>).warn = [{ Net: { nested: true } }]; },
    data => { (data.tables as Record<string, unknown>).other = []; },
    data => { data.limits = [1]; },
    data => { data.annotated = { rows: "1" }; },
  ];
  for (const breakIt of broken) {
    const copy = structuredClone(session(control())) as unknown as { result: { ctrlPull: Record<string, unknown> } };
    breakIt(copy.result.ctrlPull);
    assert.throws(() => parseSessionSnapshot(copy), /控制訊號 PU／PD 資料/);
  }
  const names = structuredClone(session(control())) as unknown as { result: { ruleNames: Record<string, unknown> } };
  names.result.ruleNames.CTRL_PULL_NONE = 5;
  assert.throws(() => parseSessionSnapshot(names), /規則名稱/);
  const restored = await importBackup(new File([await exportBackup(session(control(false)))], "backup.autocheck.zip"));
  assert.deepEqual(restored.result.ctrlPull, control(false));
  assert.deepEqual(restored.result.ruleNames, { CTRL_PULL_NONE: "控制訊號沒有上下拉" });
});

test("the workspace wires the page: tab, single-board wording, review jump, feedback tab contract, engine revision", async () => {
  const read = (name: string) => readFile(new URL(`../../src/components/comparison/${name}`, import.meta.url), "utf8");
  const workspace = await read("ComparisonWorkspace.tsx");
  assert.match(await read("comparisonNav.ts"), /control: \["控制訊號"/);
  assert.match(workspace, /filters\.tab === "control" && <ComparisonControlSignals/);
  assert.match(workspace, />單板檢查<\/Button>/);
  assert.match(workspace, /"開始單板檢查"/);
  assert.match(workspace, /setChartSide\("b"\);\s*setEditing\(false\);[^\n]+\s*update\("tab", "compare"\)/);
  // 意見收集 and the failure log keep the five tabs the cloud functions accept.
  assert.match(workspace, /diagram: "圖表編輯器", control: "控制訊號 PU／PD"/);
  assert.match(workspace, /const feedbackTab = feedbackPage \? "compare" : filters.tab/);
  assert.match(workspace, /tab: feedbackTab, projectName/);
  assert.match(workspace, /const reviewControlRow = \(key: string\) => \{ if \(session\) openReview\("key", key, session\.id\); \}/);
  const page = await read("ComparisonControlSignals.tsx");
  assert.match(page, /<details className="comparison-control-extra comparison-control-limits">/, "known limits have a disclosure below the detail");
  assert.match(page, /className="comparison-filterbar"/);
  assert.match(page, /aria-label={`清除\$\{chip\.field\}條件`}/);
  assert.match(page, />全部清除<\/Button>/);
  assert.match(page, /colSpan=\{showStatus \? 4 : 3\}/, "an empty list keeps its header row");
  assert.match(await read("runtime.ts"), /autocheck\.worker\.js\?revision=2026-12-17\.2/);
  const results = await read("ComparisonResults.tsx");
  assert.match(results, /displayRuleName\(code, ruleNames\)/);
  const library = await read("ComparisonLibrary.tsx");
  assert.match(library, /目前這份結果缺位址表的料/);
  assert.match(library, /colSpan=\{6\} className="comparison-empty-result">\{missing\.missingBusOrder \? "這份結果沒有可列出的缺料紀錄。" : missing\.message\}/);
});

test("each control table rejects missing columns, non-text cells and invalid page numbers", () => {
  for (const { key } of CONTROL_VIEWS) {
    const snapshot = session(control());
    const row = Object.fromEntries(CONTROL_COLUMNS[key].map(column => [column, ""]));
    Object.assign(row, { _key: "", _status: "", Net: "FAN_EN" });
    snapshot.result.ctrlPull!.tables[key] = [row];
    assert.doesNotThrow(() => parseSessionSnapshot(snapshot));
    for (const column of CONTROL_COLUMNS[key]) {
      const invalid = structuredClone(snapshot);
      delete invalid.result.ctrlPull!.tables[key][0][column];
      assert.throws(() => parseSessionSnapshot(invalid), /控制訊號 PU／PD 資料/, key + " " + column);
    }
    snapshot.result.ctrlPull!.tables[key][0].Net = 5;
    assert.throws(() => parseSessionSnapshot(snapshot), /控制訊號 PU／PD 資料/);
    snapshot.result.ctrlPull!.tables[key][0].Net = "FAN_EN";
    snapshot.result.ctrlPull!.tables[key][0]["頁"] = "3";
    assert.throws(() => parseSessionSnapshot(snapshot), /控制訊號 PU／PD 資料/);
  }
});

test("a 25,000-character GPIO cell survives validation and a backup byte for byte", async () => {
  const old = session(control(false));
  delete old.result.mode; // 238902ad comparison with ctrlPull + ruleNames and no newer fields.
  assert.deepEqual(parseSessionSnapshot(old), old);
  const current = structuredClone(old);
  const data = current.result.ctrlPull!;
  data.tables.gpio[0]["node 內 net"] = "訊號ABC".repeat(5000);
  data.gpioComplete = true;
  data.listTokensEmpty = false;
  current.result.engineNotes = { ctrlPull: { status: "ran" }, i2c: { status: "ran" } };
  current.result.i2cMissing = [];
  const value = data.tables.gpio[0]["node 內 net"];
  assert.equal(value.length, 25000);
  assert.equal(parseSessionSnapshot(current).result.ctrlPull?.tables.gpio[0]["node 內 net"], value);
  const restored = await importBackup(new File([await exportBackup(current)], "synthetic.autocheck.zip"));
  assert.deepEqual(restored, current);
});

test("check outcomes and GPIO settings distinguish missing calculations from zero matches", () => {
  assert.equal(missingControlNote(), "這份結果沒有記錄控制訊號的計算狀態，無法確認當時是否執行。");
  assert.match(missingControlNote({ status: "ran" }), /已執行/);
  assert.match(missingControlNote({ status: "disabled" }), /規則設定把 CTRL_PULL 關掉了/);
  assert.equal(missingControlNote({ status: "failed", reason: "設定格式錯誤" }), "這次計算失敗：設定格式錯誤");
  const data = control(false);
  assert.match(controlEmptyText(data, "gpio"), /沒有保存完整/);
  assert.match(controlEmptyText({ ...data, gpioComplete: true }, "gpio"), /沒有名稱含 GPIO 的訊號/);
  assert.match(controlEmptyText({ ...data, listTokens: [], listTokensEmpty: true }, "gpio"), /設定沒有列出.*GPIO/);
  const result = session().result;
  assert.match(missingAddressSummary().message, /請先執行/);
  assert.match(missingAddressSummary(result).message, /沒有保存.*計算紀錄/);
  assert.match(missingAddressSummary({}).message, /沒有保存.*計算紀錄/);
  result.engineNotes = { ctrlPull: { status: "ran" }, i2c: { status: "disabled" } };
  assert.match(missingAddressSummary(result).message, /I²C 檢查關掉了/);
  assert.equal(missingAddressSummary(result).count, null);
  result.engineNotes.i2c = { status: "failed", reason: "設定格式錯誤" };
  assert.equal(missingAddressSummary(result).message, "I²C 這次計算失敗：設定格式錯誤");
  result.engineNotes.i2c = { status: "ran" };
  result.i2cMap = { buses: [] };
  assert.match(missingAddressSummary(result).message, /沒有找到 I²C bus/);
  assert.equal(missingAddressSummary(result).count, 0);
  result.i2cMap = { buses: [{ bid: "Bus 1" }] };
  assert.match(missingAddressSummary(result).message, /資料不足/);
  assert.equal(missingAddressSummary(result).count, null);
});

test("old results without the projection retain every bus/device membership in its recorded order", () => {
  const devices = {
    U5: { symbol: "TEST_U5", addr_note: "庫裡還沒有位址表", pin_states: ["A0=0", "A1=1"] },
    U2: { symbol: "TEST_U2", addr_note: "料號不在 I2C 庫" },
    U10: { symbol: "TEST_U10", addr_note: "料號不在 I2C 庫" },
    U1: { symbol: "TEST_U1", addr_note: "" },
  };
  const buses = [{ bid: "ONE", devices: ["U10", "U1", "U5"] }, { bid: "TWO", devices: ["U2", "U5"] }];
  const summary = missingAddressSummary({ i2cMap: { devices, buses } });
  assert.deepEqual(summary.rows.map(row => [row.bus, row.refdes]),
    [["ONE", "U10"], ["ONE", "U5"], ["TWO", "U2"], ["TWO", "U5"]]);
  assert.equal(summary.rows[3].states, "A0=0 A1=1");
  assert.equal(summary.count, 3);
  assert.equal(summary.message, "");
  const fallback = missingAddressSummary({ i2cMap: { devices } });
  assert.deepEqual(fallback.rows.map(row => [row.bus, row.refdes]), [["", "U2"], ["", "U5"], ["", "U10"]]);
  assert.match(fallback.message, /這份舊結果沒有保存 bus 順序/);

  const noDetails = missingAddressSummary({ i2cMap: { buses } });
  assert.equal(noDetails.count, null);
  assert.match(noDetails.message, /資料不足/);
  const noOrderOrAddress = missingAddressSummary({ i2cMap: { devices: { U1: {} } } });
  assert.equal(noOrderOrAddress.missingBusOrder, true);
  assert.match(noOrderOrAddress.message, /沒有保存 bus 順序.*裝置資料不足/);
  const partial = missingAddressSummary({ i2cMap: { buses, devices: { U5: devices.U5 } } });
  assert.deepEqual(partial.rows.map(row => [row.bus, row.refdes]), [["ONE", "U5"], ["TWO", "U5"]]);
  assert.match(partial.message, /資料不足/);
  assert.match(missingAddressSummary({ i2cMap: { buses, devices }, i2cMissing: [] }).message, /沒有列出缺位址表的料/);
});

test("the engine projection keeps duplicate devices on different buses and an authoritative empty list", () => {
  const make = (bus: string, refdes: string) => ({ bus, refdes, symbol: "TEST_IO", bom: "", states: "A0=0", note: "庫裡還沒有位址表" });
  const rows = [make("Bus 1", "U10"), make("Bus 2", "U2"), make("Bus 2", "U10")];
  const oldMap = { devices: { U1: { addr_note: "料號不在 I2C 庫" } } };
  assert.deepEqual(missingAddressSummary({ i2cMap: oldMap, i2cMissing: rows }), { rows, count: 2, message: "" });
  assert.deepEqual(missingAddressParts(oldMap, rows), rows);
  assert.deepEqual(missingAddressParts(oldMap, []), []);
  assert.deepEqual(missingAddressParts(oldMap).map(row => row.refdes), ["U1"]);
});
