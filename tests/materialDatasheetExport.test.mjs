import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve("src/components/material-requests");
function loadModule(name, mocks = {}, cache = new Map()) {
  if (name in mocks) return mocks[name];
  if (cache.has(name)) return cache.get(name);
  const code = ts.transpileModule(readFileSync(path.join(root, name + ".ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  cache.set(name, module.exports);
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {
    Blob, Uint8Array, TextEncoder, TextDecoder, AbortController, DOMException, Error, Intl, Date, Map, Set, fetch,
  })(specifier => loadModule(specifier.replace(/^\.\//, ""), mocks, cache), module, module.exports);
  return module.exports;
}
const { buildMaterialDatasheetPlan, buildDatasheetManifest } = loadModule("materialDatasheetPlan");
const { exportMaterialDatasheets } = loadModule("materialDatasheetExport", {
  materialSpecDocuments: { createMaterialSpecUrl() { throw new Error("Test must not access Storage"); } },
  materialDatasheetArchive: { createDatasheetArchive() { throw new Error("Test supplies archive writer"); } },
});
const doc = (name, source = name) => ({ name, path: source, mimeType: "application/octet-stream", size: 3, uploadedAt: "2026-12-15T00:00:00Z" });
const row = (id, partNumber, docs = [], extra = {}) => ({ id, partNumber, name: "QA material", manufacturerPartNumber: "MPN-" + id, manufacturer: "QA", refDes: "R" + id, specDocuments: docs, ...extra });

test("all BOM vendor rows merge by physical Pega number, retain multi + legacy specs and avoid path/name overwrites", () => {
  const a = doc("original.PDF", "source/a");
  const b = doc("original.PDF", "source/b");
  const plan = buildMaterialDatasheetPlan([
    row("1", "1234-001", [a], { specDocument: a }),
    row("2", "1234-001", [a, b, doc("model.STEP", "source/model")]),
    row("3", "1234-002", [], { specDocument: a, isGroupStart: false }),
    row("4", "1234-003"),
  ]);
  assert.equal(plan.recordCount, 3);
  assert.equal(plan.partCount, 2);
  assert.equal(plan.fileCount, 4);
  assert.equal(plan.missingSpecCount, 1);
  assert.equal(plan.groups[0].references.join(","), "R1,R2");
  assert.equal(plan.files.map(f => f.path).join("|"), "1234-001/1234-001.pdf|1234-001/1234-001_02.pdf|1234-001/1234-001.step|1234-002/1234-002.pdf");
  assert.equal(plan.files[0].recordIds.join(","), "1,2");
  assert.equal(plan.groups.some(group => group.partNumber === "1234-003"), false);
});

test("missing or temporary physical Pega numbers never use the virtual number and still retain their original attachments", () => {
  const plan = buildMaterialDatasheetPlan([
    row("1", "", [doc("spec.zip")], { virtualAlternative: "VIRTUAL-ONLY", manufacturerPartNumber: "CHIP/ONE" }),
    row("2", "TEMP-003", [doc("spec.pdf")]),
    row("3", "A/B", [doc("three.pdf")]),
    row("4", "A_B", [doc("four.pdf")]),
  ]);
  assert.equal(plan.missingPartNumberCount, 2);
  assert.equal(plan.partCount, 2);
  assert.equal(plan.files[0].path, "未編料/CHIP_ONE/CHIP_ONE.zip");
  assert.equal(plan.files[1].partNumber, "");
  assert.equal(new Set(plan.files.map(f => f.path.toLowerCase())).size, 4);
  assert.equal(plan.files.some(f => f.path.includes("VIRTUAL-ONLY")), false);
});

test("one source downloads once across part folders; export contains only Datasheets and the manifest", async () => {
  const plan = buildMaterialDatasheetPlan([
    row("1", "P-1", [doc("one.pdf", "shared")]), row("2", "P-2", [doc("one.pdf", "shared"), doc("bad.zip", "broken")]), row("3", "P-3"),
  ]);
  const reads = [], progress = [];
  let packed;
  const result = await exportMaterialDatasheets({
    plan, format: "7z", sourceName: "Vera.xlsx", now: new Date("2026-12-14T20:00:00Z"),
    loadDocument: async document => { reads.push(document.path); if (document.path === "broken") throw new Error("QA missing object"); return new Uint8Array([1, 2, 3]); },
    archive: async input => { packed = input; input.onProgress(100); return new Blob(["archive"]); },
    onProgress: p => progress.push(p),
  });
  assert.equal(reads.sort().join(","), "broken,shared");
  assert.equal(result.downloadedCount, 2);
  assert.equal(result.failedCount, 1);
  assert.equal(result.fileName, "Vera_Datasheets_20261215.7z");
  assert.equal(packed.format, "7z");
  assert.equal(packed.files.filter(f => f.path.endsWith(".pdf")).length, 2);
  assert.equal(packed.files.length, 3);
  assert.equal(packed.files.some(f => f.path.endsWith(".txt")), false);
  assert.equal(packed.files.some(f => f.path.startsWith("P-3/")), false);
  const csv = new TextDecoder().decode(packed.files.find(f => f.path === "匯出清單.csv").data);
  assert.match(csv, /QA missing object/);
  assert.match(csv, /one.pdf/);
  assert.match(csv, /讀取失敗/);
  assert.doesNotMatch(csv, /P-3|未上傳 SPEC/);
  assert.equal(progress.at(-1).percent, 100);
});

test("a material with a Datasheet is retained after merging even when its first row has no attachment", () => {
  const plan = buildMaterialDatasheetPlan([
    row("first", "P-1"), row("attached", "P-1", [doc("later.pdf")]),
    row("blank", "", [], { manufacturerPartNumber: "NO-SPEC-MPN" }),
  ]);
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.partCount, 1);
  assert.equal(plan.missingPartNumberCount, 0);
  assert.equal(plan.groups[0].references.join(","), "Rfirst,Rattached");
  assert.doesNotMatch(buildDatasheetManifest(plan), /NO-SPEC-MPN/);
});

test("all failed attachments do not download an archive containing only placeholder files", async () => {
  const plan = buildMaterialDatasheetPlan([row("1", "P-1", [doc("missing.pdf")])]);
  let wroteArchive = false;
  await assert.rejects(exportMaterialDatasheets({
    plan, format: "zip", sourceName: "QA",
    loadDocument: async () => { throw new Error("missing object"); },
    archive: async () => { wroteArchive = true; return new Blob(); },
  }), /沒有取得可匯出的 Datasheet/);
  assert.equal(wroteArchive, false);
});

test("materials without Datasheets reserve no folder names or unnumbered export slots", () => {
  const plan = buildMaterialDatasheetPlan([
    row("empty", "A/B"), row("attached", "A_B", [doc("spec.pdf")]), row("unnumbered", ""),
  ]);
  assert.equal(plan.files[0].path, "A_B/A_B.pdf");
  assert.equal(plan.missingPartNumberCount, 0);
  const empty = buildMaterialDatasheetPlan([row("none", "P-1"), row("none2", "")]);
  assert.equal(empty.groups.length, 0);
  assert.equal(empty.fileCount, 0);
  assert.equal(empty.partCount, 0);
});

test("a large export has four concurrent downloads and cancellation never creates a partial success download", async () => {
  const plan = buildMaterialDatasheetPlan(Array.from({ length: 35 }, (_, i) => row(String(i), "P-" + i, [doc(i + ".pdf")])));
  let active = 0, peak = 0;
  await exportMaterialDatasheets({ plan, format: "zip", sourceName: "QA", loadDocument: async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 1)); active--;
    return new Uint8Array([1]);
  }, archive: async () => new Blob(["zip"]) });
  assert.equal(peak, 4);
  const controller = new AbortController();
  let wroteArchive = false;
  await assert.rejects(exportMaterialDatasheets({ plan, format: "zip", sourceName: "QA", signal: controller.signal,
    loadDocument: async () => { controller.abort(); throw new DOMException("cancelled", "AbortError"); },
    archive: async () => { wroteArchive = true; return new Blob(); },
  }), error => error.name === "AbortError");
  assert.equal(wroteArchive, false);
});

test("the manifest keeps exact source names, quotes and missing-number explanation", () => {
  const plan = buildMaterialDatasheetPlan([row("1", "", [doc('規格,"原檔".pdf')], { manufacturerPartNumber: "MPN" })]);
  const csv = buildDatasheetManifest(plan);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /規格,""原檔""\.pdf/);
  assert.match(csv, /尚無 Pega 實體料號/);
});
