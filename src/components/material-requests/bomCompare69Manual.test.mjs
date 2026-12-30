import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { guessManual69, normalizeManual69, parse69Bom, readManual69 } from "./bomCompare69.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";

const file = (...rows) => ({ name: "69.xlsx", sheets: [{ name: "Notes", rows: [["Notes"]] }, { name: "Parts", rows }] });

test("manual split manufacturer columns support CPU placements, ERP alternates and source coordinates", () => {
  const book = file(["Revision 2"], [],
    ["Location", "Approval", "MPN", "Mount", "Part Name", "Manufacturer", "PEGA P/N", "Spec", "Qty", "Population"],
    ["", "", "", "", "", "", "69-CPU", "", "", ""],
    ["C25_C0P9,C31_C0P9", "Approved", "ABC101", "SMD", "CAP 22uF", "TEST", "|---P1", "10V 0805 X6S 20%", "2/1", ""],
    ["", "Approved", "ABC202,125", "SMT", "CAP 22uF", "TEST", "| | -S-P2", "6.3V 0805 X6S 20%"],
    ["C2", "", "ABC303", "SMD", "CAP 22uF", "TEST", "|---P3", "10V 0805 X6S 20%", "1", "DNP"]);
  const before = structuredClone(book);
  assert.throws(() => parse69Bom(book), /找不到/);
  const mapping = guessManual69(book);
  assert.deepEqual(mapping, { sheet: 1, headerRow: 3, refs: 1, approval: 2, mpn: 3, mount: 4, name: 5,
    maker: 6, pn: 7, spec: 8, qty: 9, fitted: 10 });
  const own = readManual69(book, mapping);
  assert.deepEqual(book, before);
  assert.deepEqual(own.company, { sheet: "Parts", header: 3, root: "69-CPU", mains: 2, alternates: 1 });
  assert.deepEqual(own.parts.map(p => [p.ref, p.line, p.notFitted]), [["C25_C0P9", 5, false], ["C31_C0P9", 5, false], ["C2", 7, true]]);
  const main = own.parts[0].company;
  assert.equal(main.qty, "2");
  assert.equal(main, own.parts[1].company);
  assert.deepEqual(main.alternates[0], { line: 6, name: "CAP 22uF 6.3V 0805 X6S 20%", partNumber: "P2",
    description: "TEST/ABC202,125", approval: "Approved", mount: "SMT" });
  const sheet = { name: "NV", rows: [
    ["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number", "S/D"],
    ["NV1", "CAP 22uF 6.3V 0805 X6S 20%", "C25_C0P9,C31_C0P9", "2", "TEST", "ABC202,125", "SMT"],
  ] };
  const nv = readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping);
  assert.equal(resolve69Groups(compareBoms(own, nv)).rows[0].group69.winner.line.partNumber, "P2");
});

test("manual combined spec mapping is identical to the original automatic reader even after column moves", () => {
  const book = file(["Title"], ["插件位置", "規格", "主件料號", "品名", "組成用量", "打件方式", "上件狀態", "承認狀態"],
    ["C3", "TEST/ABC101", "|---P1", "MLCC 2.2uF", "1", "SMD", "", "Approved"],
    ["", "TEST/ABC202", "| | -S-P2", "MLCC 2.2uF", "", "SMD", "", "Approved"]);
  const mapping = guessManual69(book);
  assert.equal(mapping.sheet, 1);
  assert.equal(mapping.headerRow, 2);
  assert.deepEqual(readManual69(book, mapping), parse69Bom(book));
});

test("unknown headers allow just PN and reference designator, without guessed optional columns", () => {
  const book = file(["Title"], ["Custom field 1", "Custom field 2"], ["ZZ123", "ignored", "R10"]);
  assert.equal(guessManual69(book).sheet, 1);
  const selected = guessManual69(book, 1, 2);
  assert.equal(selected.headerRow, 2);
  assert.equal(selected.sheet, 1);
  assert.equal(selected.pn, null);
  assert.equal(selected.refs, null);
  const manual = { ...selected, pn: 1, refs: 3 };
  const { parts } = readManual69(book, manual);
  assert.equal(parts[0].ref, "R10");
  assert.equal(parts[0].partNumber, "ZZ123");
  assert.equal(parts[0].name, "");
  assert.equal(parts[0].description, "");
  assert.equal(parts[0].line, 3);
  assert.deepEqual(normalizeManual69({ ...manual, unexpected: true }), manual);
  assert.deepEqual(normalizeManual69({ sheet: 1, headerRow: 2, pn: 1, refs: 3 }), manual);
});

test("manual assignment rejects duplicate, incomplete, invalid and stale workbook coordinates", () => {
  const book = file(["料號", "位號", "品名"], ["PN1", "C1", "CAP"]);
  const selected = guessManual69(book, 1);
  for (const [change, reason] of [
    [{ pn: null }, /PEGA 料號/], [{ refs: null }, /位號/], [{ name: 2 }, /重複/],
    [{ qty: 0 }, /用量/], [{ maker: "3" }, /廠牌/], [{ spec: -1 }, /規格/],
    [{ sheet: -1 }, /工作表/], [{ headerRow: 1.1 }, /表頭/],
  ]) {
    const invalid = { ...selected, ...change };
    assert.equal(normalizeManual69(invalid), undefined);
    assert.throws(() => readManual69(book, invalid), reason);
  }
  assert.throws(() => readManual69(book, { ...selected, sheet: 2 }), /工作表/);
  assert.throws(() => readManual69(book, { ...selected, headerRow: 2 }), /表頭/);
  assert.throws(() => readManual69(book, { ...selected, mpn: 4 }), /廠商料號/);
});
