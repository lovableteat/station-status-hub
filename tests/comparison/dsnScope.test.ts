import assert from "node:assert/strict";
import test from "node:test";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import type { ComparisonResult, ComparisonSession } from "../../src/components/comparison/types.ts";
import {
  annotationFailure, annotationFailureNotice, diagramSourceLabel, dsnPropertyBreakdown, dsnScopeNotice, selectedNetlistFolder,
} from "../../src/components/comparison/runPresentation.ts";
import { missingAddressSummary, missingControlNote } from "../../src/components/comparison/controlSignals.ts";

// The list the bridge sends (dsn_only.py); the page shows it as written and does not keep its own copy.
const DSN_NOT_CHECKED = ["線路連接", "基本 DRC", "電容耐壓", "短路／開路", "BOM 與線路的一致性", "Power Tree", "I²C Map", "控制訊號 PU／PD"];
const issue = "沒有 Netlist：這次只比兩版 DSN 裡的零件與零件屬性（A 4 顆、B 5 顆）。" + DSN_NOT_CHECKED.join("、") + " 都沒有檢查。";
function snapshot(): ComparisonSession {
  const generated = "2026-12-04T00:00:00.000Z";
  const skipped = { status: "skipped", reason: "沒有 Netlist" } as const;
  const result: ComparisonResult = {
    meta: { tool_version: "1", generated, a: { label: "A", sources: [{ role: "dsn", path: "one.dsn" }] }, b: { label: "B", sources: [] } },
    findings: [], rows: [], overview: [], capRows: [], railTodo: [], railDomain: [], powerTree: {}, powerTreeA: {},
    i2cMap: {}, i2cMapA: {}, inputIssues: [["ERROR", issue]], warnings: [], library: [], artifacts: [],
    scope: { kind: "dsn", parts: { a: 4, b: 5 }, notChecked: [...DSN_NOT_CHECKED] },
    source: { a: ".", b: "New", generated }, engineNotes: { ctrlPull: skipped, i2c: skipped },
  };
  return { version: 1, id: JSON.stringify(["Sample", "A", "B"]), projectName: "Sample", savedAt: generated, result, replies: {}, history: [] };
}

test("DSN source and all result notices describe the reduced check", () => {
  const { result } = snapshot();
  assert.equal(dsnScopeNotice(result), issue + " 補上兩版的 Netlist 三份再比一次，就會完整檢查。");
  assert.equal(diagramSourceLabel(result), "來源資料夾：A = one.dsn　B = New");
  const files = ["Kit/Netlist/pstxnet.dat", "Kit/Design/drawing.dsn"].map(path => ({ path, bytes: new ArrayBuffer(1) }));
  assert.equal(selectedNetlistFolder(files), "Kit/Netlist");
  assert.equal(selectedNetlistFolder(files, true), "Kit/Design");
  assert.equal(selectedNetlistFolder(files.slice(1)), "Kit/Design");
  assert.equal(missingControlNote(result.engineNotes?.ctrlPull), "這次沒有 Netlist，控制訊號沒有檢查。補上兩版的 Netlist 三份再比一次。");
  assert.deepEqual(missingAddressSummary(result), { rows: [], count: null, message: "這次沒有 Netlist，I²C 沒有檢查。" });
});

test("snapshot accepts DSN scope and rejects malformed scopes, statuses and unknown keys", () => {
  const original = snapshot();
  assert.deepEqual(parseSessionSnapshot(original), original);
  const { scope, engineNotes } = original.result;
  for (const change of [
    { scope: { ...scope, other: true } }, { scope: { ...scope, kind: "other" } },
    { scope: { ...scope, parts: { a: 0, b: 1 } } }, { scope: { ...scope, parts: { a: 1.5, b: 2 } } },
    { scope: { ...scope, parts: { a: 1, b: 1, c: 2 } } }, { scope: { ...scope, notChecked: [] } },
    { scope: { ...scope, notChecked: "線路連接" } }, { scope: { ...scope, notChecked: ["線路連接", ""] } },
    { scope: { ...scope, notChecked: ["線路連接", 7] } }, { scope: { ...scope, notChecked: Array(41).fill("線路連接") } },
    { inputIssues: [] },
    { engineNotes: undefined }, { engineNotes: { ...engineNotes, i2c: { status: "ran" } } },
    { engineNotes: { ...engineNotes, i2c: { status: "skipped" } } }, { engineNotes: { ...engineNotes, i2c: { status: "skipped", reason: " " } } },
    { engineNotes: { ...engineNotes, ctrlPull: { status: "skipped", reason: "沒有 Netlist", extra: true } } },
  ]) assert.throws(() => parseSessionSnapshot({ ...original, result: { ...original.result, ...change } }), /工作階段資料無效/);
});

test("a DSN run counts the parts each property changed on, most first", () => {
  const row = (rule: string, title: string) => ({ rule, title });
  assert.deepEqual(dsnPropertyBreakdown([
    row("DSN_PROP_CHANGED", "R1 的零件屬性有變更：Part Number、PCB Footprint"),
    row("DSN_PROP_CHANGED", "R2 的零件屬性有變更：PCB Footprint"),
    row("DSN_PROP_CHANGED", "C1 的零件屬性有變更：Optional"),
    row("DSN_PROP_CHANGED", "C2 的零件屬性有變更：Value、PCB Footprint"),
    row("PART_ADDED", "TP1 的零件屬性有變更：PCB Footprint"),
    row("DSN_PROP_CHANGED", "沒有屬性名稱的標題"),
  ]), [["PCB Footprint", 3], ["Optional", 1], ["Part Number", 1], ["Value", 1]]);
  assert.deepEqual(dsnPropertyBreakdown([]), []);
});

test("a drawing that could not be boxed says why, and old results keep the old line", () => {
  const warnings = [
    "annotate A: A-side schematic not annotated (ValueError: x)",
    "B 版電路圖 PDF（drawing.pdf）無法標註：檔案受密碼保護。其他報表照常產生；請匯出沒有密碼的 PDF 再比對",
  ];
  assert.equal(annotationFailure(warnings, "B"), warnings[1]);
  assert.equal(annotationFailure(warnings, "A"), "");
  assert.equal(annotationFailureNotice(warnings, "B"), `這次沒有產生 B 版的框選標註檔。${warnings[1]}`);
  assert.equal(annotationFailureNotice(warnings, "A"), "這次未能產生 A 版的框選標註檔。請查看下方的解析與輸出提示。");
  assert.equal(annotationFailure(["B 版電路圖 PDF（drawing.pdf）已標註"], "B"), "");
});

test("a saved DSN result still loads after the engine rewords what it skipped", () => {
  const original = snapshot();
  const skipped = { status: "skipped", reason: "這一版沒有 Netlist" } as const;
  const reworded: ComparisonSession = { ...original, result: { ...original.result,
    scope: { kind: "dsn", parts: { a: 4, b: 5 }, notChecked: ["I²C Map", "線路連接（接到哪裡）"] },
    engineNotes: { ctrlPull: skipped, i2c: skipped } } };
  assert.deepEqual(parseSessionSnapshot(reworded), reworded);
});
