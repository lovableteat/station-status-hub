import assert from "node:assert/strict";
import test from "node:test";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { resolve69Groups } from "./bom69Decision.ts";

const header = ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer", "DNP"];
const cap = "CAP NCS X6S 0805 22uF +/-20% 6.3V";
const root = ["0", "Project Part", "ROOT", "CPU"];
const board = (id, level = "1") => [level, "Project Part", "500-" + id, "PWR", "1", "SBOM" + id];
const part = (refs, code, level = "2") =>
  [level, "Library Part", "NV-C", cap, String(refs.split(",").length), refs, code, "MURATA"];
const company = refs => parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
  ["主件料號", "品名", "規格", "插件位置"],
  ["|---P1", cap, "TEST/OTHER123", refs],
  ["| | -S-P2", cap, "MURATA/CAP0002", ""],
] }] });
function read(rows, opts) {
  const sheet = { name: "CPU", rows: [header, root, ...rows] };
  const { mapping } = findNvBomTable({ name: "NV.xlsx", sheets: [sheet] });
  return readNvBomItems(sheet, mapping, opts);
}

const position = "C11_1VR1_C1P2";
for (const [name, headerRow, headings, line, columns, aml] of [
  ["753", 9,
    ["Level", "Parent Number", "Part Number", "Part Description", "Green Factor String", "State", "Manufacturer",
      "Manufacturer Part Number", "Source", "CMS3 Bonded Flag", "Material Category", "S/D", "Qty", "UoM", "Location"],
    ["1", "ROOT", "NV-C", cap, "", "", "MURATA", "CAP0002", "", "", "", "", "1", "EA", position],
    [3, 4, 13, 15, 8, 7], false],
  ["CPU Module AML", 4, header.slice(0, 8), part(position, "CAP0002"), [3, 4, 5, 6, 7, 8], true],
  ["legacy AML", 2,
    ["Level", "Item Type", "Number", "Name", "Qty", "Find #", "Primary", "Ref Des", "Manufacturer Part Number", "Manufacturer"],
    ["2", "Library Part", "NV-C", cap, "1", "17", "True", position, "CAP0002", "MURATA"],
    [3, 4, 5, 8, 9, 10], true],
  ["Baseboard", 1,
    ["Part Number", "Quantity", "Part Reference", "", "", "", "Description"],
    ["NV-C", "1", position, "", "", "", cap], [1, 7, 2, 3, null, null], false],
]) {
  test("69 ↔ NV detects " + name + " by header and matches the complete position", () => {
    const rows = [...Array.from({ length: headerRow - 1 }, () => ["Report"]), headings, ...(aml ? [board(1)] : []), line];
    const sheet = { name: "Parts", rows };
    const { mapping } = findNvBomTable({ name: "renamed.xlsx", sheets: [sheet] });
    const [partNumber, description, qty, refs, mpn, manufacturer] = columns;
    assert.deepEqual(mapping, { headerRow, partNumber, description, qty, refs, mpn, manufacturer });
    const nv = readNvBomItems(sheet, mapping, {});
    assert.equal(!!nv.aml, aml);
    const result = resolve69Groups(compareBoms(company(position), nv));
    assert.deepEqual(result.refs, { own: 1, nv: 1, both: 1 });
    assert.deepEqual(result.rows[0].refs, [position]);
    assert.equal(result.rows[0].nv.row, rows.length);
    assert.equal(result.counts.same.refs, mpn ? 1 : 0);
  });
}

test("69 ↔ NV separates CPU subassemblies, preserves Excel lines and all suffixes, and changes PASS only at the selected position", () => {
  const ref = "C25_C0P9", refs = ref + ",C11_1VR1_C1P2";
  const rows = [
    board(320), part(refs, "FIRST123,125"), part(refs, "CAP0001,\nCAP0002"),
    ["3", "Document", "DOC", "Notes", "", "C25", "CAP0003", "MURATA"],
    board(320), part(ref, "OTHER789"), part("C25_C1P9", "CAP0002"),
    ["2", "Library Part", "SCREW", "screw"],
  ];
  const compare = nv => resolve69Groups(compareBoms(company(ref), nv));
  const legacy = read(rows);
  assert.deepEqual(legacy.aml, { rows: 4, skipped: 4 });
  const all = read(rows, {});
  assert.deepEqual(all.items, legacy.items);
  assert.deepEqual(all.aml.scopes, [
    { id: "2/3", name: "500-320 · PWR", refs: 2, row: 3 },
    { id: "2/7", name: "500-320 · PWR", refs: 2, row: 7 },
  ]);
  assert.match(all.items.find(item => item.refs.includes(ref)).conflict, /不同子組件/);
  assert.equal(compare(all).counts.same.refs, 0);
  const first = read(rows, { scope: "2/3" });
  assert.equal(first.aml.selectedScope, "2/3");
  assert.deepEqual(first.aml.scopes, all.aml.scopes);
  assert.deepEqual(first.items[0].refs.sort(), ["C11_1VR1_C1P2", ref]);
  assert.deepEqual(first.items[0].sources.map(s => [s.row, s.mpn]), [[4, "FIRST123,125"], [5, "CAP0001"], [5, "CAP0002"]]);
  assert.deepEqual(first.unplaced, []);
  assert.equal(compare(first).rows.find(r => r.verdict === "same").group69.winner.line.partNumber, "P2");
  const second = read(rows, { scope: "2/7" });
  assert.deepEqual(second.unplaced.map(i => i.row), [10]);
  assert.equal(compare(second).counts.same.refs, 0);
  assert.throws(() => read(rows, { scope: "2/404" }), /重新選擇子板/);
});

test("the selected parent includes descendants but not siblings; empty levels start new scopes and a blank vendor row inherits DNP", () => {
  const rows = [
    board(1), part("C1", "CAP0001"), board(2, "2"), part("C2", "CAP0002", "3").concat("X"),
    ["", "", "", "", "", "", "CAP0003", "MURATA"],
    board(3, ""), part("C3", "CAP0004"),
  ];
  const nv = read(rows, { scope: "2/3" });
  assert.deepEqual(nv.aml.scopes.map(s => [s.id, s.refs]), [["2/3", 2], ["2/3/5", 1], ["2/8", 1]]);
  assert.deepEqual(nv.items.map(i => i.refs), [["C1"], ["C2"]]);
  assert.equal(nv.items[1].notFitted, true);
  assert.deepEqual(nv.items[1].sources.map(s => s.mpn), ["CAP0002", "CAP0003"]);
  const child = read(rows, { scope: "2/3/5" });
  assert.deepEqual(child.items.map(i => i.row), [6]);
  assert.deepEqual(read(rows, { scope: "2/8" }).items.map(i => i.row), [9]);
});

test("69 ↔ NV suggests a move only on a unique exact manufacturer/MPN in the same CPU instance, without borrowing a PASS", () => {
  const compare = (...parts) => compareBoms(company("C25_C0P9"), read([board(1), ...parts], {}));
  const matching = part("C26_C0P9", "CAP0002");
  const result = compare(matching);
  assert.deepEqual(result.rows.map(r => r.verdict), ["ownOnly", "nvOnly"]);
  assert.match(result.rows[0].note, /C26_C0P9/);
  assert.match(result.rows[1].note, /C25_C0P9/);
  const other = compare(part("C26_C1P9", "CAP0002"));
  assert.equal(other.rows[1].audit.candidates[0].line.partNumber, "P2");
  assert.ok(other.rows.every(r => !r.note));
  assert.ok(compare(matching, part("C27_C0P9", "CAP0002")).rows.every(r => !r.note));
  assert.ok(compare(part("C26_C0P9", "OTHER999")).rows.every(r => !r.note));
});

test("flat NV formats are unchanged and reject a stale CPU subassembly", () => {
  const sheet = { name: "Baseboard", rows: [
    ["Part Number", "Quantity", "Part Reference", "Description"], ["NV-C", "1", "C11_1VR1_C1P2", cap],
  ] };
  const { mapping } = findNvBomTable({ name: "NV.xlsx", sheets: [sheet] });
  assert.deepEqual(readNvBomItems(sheet, mapping, {}), readNvBomItems(sheet, mapping));
  assert.throws(() => readNvBomItems(sheet, mapping, { scope: "2/3" }), /重新選擇工作表/);
});

test("69 ↔ NV accepts complete CPU AML maker aliases only with matching part and specifications", () => {
  const ref = "U11_C0P9";
  const compare = (maker, manufacturer, mpn = "IC12345", name = cap) => {
    const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
      ["主件料號", "品名", "規格", "插件位置"],
      ["|---P1", cap, maker + "/IC12345", ref],
    ] }] });
    const row = ["2", "Library Part", "NV-X", name, "1", ref, mpn, manufacturer];
    return resolve69Groups(compareBoms(own, read([board(1), row], {}))).rows[0];
  };
  for (const [code, full] of [
    ["TI", "Texas Instruments, Inc."],
    ["INFINEON", "Infineon Technologies North America Corp."],
    ["SILABS", "Silicon Laboratories Inc."],
    ["MPS", "Monolithic Power Systems, Inc."],
  ]) {
    assert.equal(compare(code, full).group69.winner?.maker, code);
    assert.equal(compare(code, full + " Distribution").group69.winner, undefined);
    assert.equal(compare(code, full, "IC12345-R").group69.winner, undefined);
    assert.equal(compare(code, full, "IC12345", cap.replace("6.3V", "10V")).verdict, "spec");
  }
  assert.equal(compare("DII", "Diodes Incorporated").group69.winner, undefined);
  assert.equal(compare("ELECTROLUBE", "Alpha Assembly Solutions").group69.winner, undefined);
});
