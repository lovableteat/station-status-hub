import assert from "node:assert/strict";
import test from "node:test";
import { findNvBomTable, parseOwnBomText, readNvBomItems } from "./bomCompareSources.ts";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { overviewFor } from "./bom69Overview.ts";
import { buildBomComparisonWorkbook } from "./bomCompareExport.ts";
import { compareBomSpecs, parseBomSpec } from "./bomCompareSpec.ts";

test("the CPU report's 62.5mW means 1/16W, while a different rating is reported", () => {
  const own = parseBomSpec("RES FILM 100Kohm 1/16W 0402 1%");
  const compare = power => compareBomSpecs(own, parseBomSpec("RES NCS Anti Sulfur 0402 100kohm 1% " + power));
  assert.ok(compare("62.5mW").compared.includes("power"));
  assert.deepEqual(compare("62.5mW").differences, []);
  assert.equal(compare("125 mW").differences[0].field, "power");
});

const title = ["Nvidia Multi-Level BOM With AML"];
const header = ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer"];
const cap = "CAP NCS X6S 0805 22uF +/-20% 6.3V";
const assembly = id => ["1", "Project Part", "ASSEMBLY-" + id, "Power", "1", "SBOM" + id];
const doc = ["3", "Document", "NV-DOC", "Series specification", "", "D99", "DOC0001", "TEST"];
const line = (refs, code, maker = "TEST", pn = "NV-C") =>
  ["2", "Library Part", pn, cap, String(refs.split(",").length), refs, code, maker];
const company = refs => parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
  ["主件料號", "品名", "規格", "插件位置"],
  ["|---P1", cap, "TEST/OTHER123", refs],
  ["| | -S-P2", cap, "MURATA/CAP0002", ""],
] }] });
function read(rows) {
  const sheet = { name: "Report", rows };
  const table = findNvBomTable({ name: "renamed.xlsx", sheets: [
    { name: "Notes", rows: [["Part Number", "Description", "Qty", "Ref Des", "Manufacturer", "MPN"], ["EXAMPLE", "sample", "1", "R1"]] },
    sheet,
  ] });
  assert.equal(table.sheet, 1);
  return readNvBomItems(sheet, table.mapping);
}

test("AML merges repeated vendors once per full CPU position, excludes hierarchy and documents, exports the actual winner row", async () => {
  const refs = "C6_C0P9,C7_C0P9";
  const nv = read([title, ["Target part"], [], header, ["0", "Project Part", "ROOT"], assembly(320),
    line(refs, "OTHER000"), line("C7_C0P9,C6_C0P9", "CAP0001,\nCAP0002", "Murata Manufacturing Co., Ltd."), doc,
    ["2", "Library Part", "NV-S", "SCREW", "1", "", "SCREW01", "TEST"]]);
  assert.deepEqual(nv.aml, { skipped: 3, rows: 2 });
  assert.deepEqual(nv.warnings, []);
  assert.deepEqual(nv.unplaced.map(p => p.partNumber), ["NV-S"]);
  assert.equal(nv.items.length, 1);
  assert.equal(nv.items[0].qty, "2");
  assert.deepEqual(nv.items[0].refs, refs.split(","));
  assert.deepEqual(nv.items[0].sources.map(s => s.mpn), ["OTHER000", "CAP0001", "CAP0002"]);
  const result = resolve69Groups(compareBoms(company(refs), nv));
  assert.deepEqual(result.counts.same, { rows: 1, refs: 2 });
  assert.equal(result.rows[0].group69.winner.line.partNumber, "P2");
  const book = await buildBomComparisonWorkbook(result, { ownName: "69.xlsx", nvName: "NV.xlsx", nvSheet: "Report", nvHeaderRow: 4, nvColumns: [] });
  const [,head,row] = book.getWorksheet("比對結果").getSheetValues();
  assert.equal(row[head.indexOf("NV Excel 列")], 8);
  assert.equal(row[head.indexOf("結果")], "PASS");
  assert.equal(book.getWorksheet("NV 沒有位號的項目").rowCount, 2);
});

test("AML varies the header, position order and columns, accepts an adjacent vendor, preserves ordering suffix", () => {
  const rows = [header.concat("Find #", "Primary"), assembly(1), line("C6_C0P9", "ABC123,125").concat("123", "True"),
    ["", "", "", "", "", "", "ABC234", "TEST"], line("C6_C0P9", "ABC345", "TEST", "NV-A").concat("123", "False"), doc];
  const reordered = rows.map(row => [4, 2, 7, 1, 3, 5, 0, 6, 9, 8].map(i => row[i] ?? ""));
  reordered[0][5] = "Reference Designators";
  reordered[0][7] = "MFR P/N";
  const nv = read([[], ...reordered]);
  assert.equal(nv.items[0].partNumber, "NV-C");
  assert.deepEqual(nv.items[0].sources.map(s => [s.mpn, s.alternate]), [["ABC123,125", false], ["ABC234", false], ["ABC345", true]]);
});

test("partial overlaps never lend another position a manufacturer, including OrCAD", () => {
  const refs = "C6_C0P9,C6_C1P9";
  const nv = read([header, assembly(2), line(refs, "CAP0001"), line("C6_C1P9", "CAP0002", "MURATA")]);
  const result = resolve69Groups(compareBoms(company(refs), nv));
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.find(r => r.verdict === "same").refs, ["C6_C1P9"]);
  const own = parseOwnBomText("Part Reference\tPart Number\tComponent Name\tDescription\n" + refs + "\tP2\t" + cap + "\tMURATA/CAP0002", "A.BOM");
  assert.deepEqual(compareBoms(own, nv).rows.find(r => r.verdict === "same").refs, ["C6_C1P9"]);
});

test("same designator in two assemblies or with contradictory placement cannot be approved by the first matching part", () => {
  const ref = "C6_C0P9", a = line(ref, "CAP0002", "MURATA");
  for (const more of [[assembly(2), a], [line(ref, "CAP0002", "MURATA", "NV-OTHER")], [a.concat("Yes")]]) {
    const nv = read([header.concat("DNP"), assembly(1), a, ...more]);
    const result = resolve69Groups(compareBoms(company(ref), nv));
    const row = result.rows[0];
    assert.equal(row.verdict, "unknown");
    assert.match(row.nvConflict, /第 3、[45] 列/);
    assert.equal(overviewFor(row, []).label, "NV 位號重複");
    assert.equal(row.group69.winner, undefined);
    assert.equal(row.audit.kind, "incomplete");
  }
});
