import assert from "node:assert/strict";
import test from "node:test";
import { expandBomRefs, findNvBomTable, looksLikeOwnBom, parseOwnBomText, readNvBomItems, readNvBomLayoutAt, readOwnBomFile, rememberNvBomLayout } from "./bomCompareSources.ts";

const OWN_HEADER = ["Part Number", "Quantity", "Part Reference", "Package_Type", "Critical_Part", "Component_Name", "Description", "Subsystem_ID", "Optional", "OEM_Component", "Colay_Group", "Colay_Alternate"];
const ownLine = (partNumber, ref, name, description = "", optional = "N/A", mount = "SMD") => [partNumber, "1", ref, mount, "N", name, description, "", optional, "", "", ""].join("\t");
const ownText = (...lines) => [OWN_HEADER.join("\t"), ...lines].join("\r\n");
const sheet = (name, ...rows) => ({ name, rows });
const file = (...sheets) => ({ name: "nv.xlsx", sheets });
const blank = (headerRow) => ({ headerRow, partNumber: null, mpn: null, manufacturer: null, description: null, qty: null, refs: null });

// ------------------------------------------------------------------------------------------------- own BOM

test("the OrCAD tab-separated report parses one part per reference", () => {
  const bom = parseOwnBomText(ownText(
    ownLine("OWN-C-0001", "C1", "MLCC 0.1UF/16V(0402) X7R 10%", "ACME/CAP0402X7R104K"),
    ownLine("OWN-J-0001", "J1", "CONN HEADER 2X5", "", "N/A", "DIP"),
    "",
  ), "demo.BOM");
  assert.equal(bom.name, "demo.BOM");
  assert.deepEqual(bom.warnings, []);
  assert.equal(bom.parts.length, 2);
  assert.deepEqual({ ...bom.parts[0] }, {
    ref: "C1", partNumber: "OWN-C-0001", name: "MLCC 0.1UF/16V(0402) X7R 10%", description: "ACME/CAP0402X7R104K", mount: "SMD", optional: "N/A", notFitted: false, line: 2,
  });
  assert.equal(bom.parts[1].mount, "DIP");
});

test("a file that is not the OrCAD report is refused in plain words", () => {
  assert.throws(() => parseOwnBomText("Item,Desc,Qty\n1,CAP,2", "x.csv"), error => /Part Reference/.test(error.message) && /Part Number/.test(error.message) && /Item,Desc,Qty/.test(error.message));
  assert.throws(() => parseOwnBomText("", "empty.BOM"), /Part Reference.*空的/);
  assert.throws(() => parseOwnBomText(OWN_HEADER.join("\t"), "head.BOM"), /沒有任何一列有位號/);
});

test("Optional NI, DNI, DNP and friends mean not fitted", () => {
  const bom = parseOwnBomText(ownText(
    ownLine("P1", "TP1", "TEST POINT", "", "NI"),
    ownLine("P1", "TP2", "TEST POINT", "", "DNI"),
    ownLine("P1", "TP3", "TEST POINT", "", "dnp"),
    ownLine("P1", "TP4", "TEST POINT", "", "NO POP"),
    ownLine("P1", "TP5", "TEST POINT", "", "N/A"),
    ownLine("P1", "TP6", "TEST POINT", "", ""),
  ), "demo.BOM");
  assert.deepEqual(bom.parts.map(part => [part.ref, part.notFitted]), [["TP1", true], ["TP2", true], ["TP3", true], ["TP4", true], ["TP5", false], ["TP6", false]]);
  assert.equal(bom.parts[2].optional, "dnp", "the value is kept as written");
});

test("blank and repeated references are reported, the first line wins", () => {
  const bom = parseOwnBomText(ownText(
    ownLine("P1", "R1", "RES 10K 0402"),
    ownLine("P2", "", "RES 1K 0402"),
    ownLine("P3", "R1", "RES 2K 0402"),
    ownLine("P4", "R2 R3", "RES 4.7K 0402"),
  ), "demo.BOM");
  assert.deepEqual(bom.parts.map(part => [part.ref, part.partNumber]), [["R1", "P1"], ["R2", "P4"], ["R3", "P4"]]);
  assert.equal(bom.warnings.length, 2);
  assert.match(bom.warnings[0], /1 列沒有位號/);
  assert.match(bom.warnings[1], /1 個位號重複出現.*R1/);
});

test("looksLikeOwnBom and readOwnBomFile tell the two files apart", async () => {
  const csvNv = "Part Number,Part Reference,Qty\nNV-1,C1,1\n";
  assert.equal(await looksLikeOwnBom(new File(["anything"], "board.BOM")), true, ".BOM name");
  assert.equal(await looksLikeOwnBom(new File([ownText(ownLine("P1", "R1", "RES"))], "export.txt")), true, "OrCAD header in a text file");
  assert.equal(await looksLikeOwnBom(new File([ownText(ownLine("P1", "R1", "RES"))], "nv.xlsx")), false, ".xlsx is never the own BOM");
  assert.equal(await looksLikeOwnBom(new File([csvNv], "nv.csv")), false, "no Component_Name: an NV table saved as CSV");
  await assert.rejects(readOwnBomFile(new File(["x"], "nv.xlsx")), /不是 OrCAD 匯出的 BOM 文字檔/);
  const bom = await readOwnBomFile(new File([ownText(ownLine("P1", "R1", "RES 10K 0402"))], "board.BOM"));
  assert.equal(bom.parts[0].ref, "R1");
});

// ------------------------------------------------------------------------------------------- references

test("expandBomRefs reads lists and ranges", () => {
  assert.deepEqual(expandBomRefs("C1,C2"), { refs: ["C1", "C2"], odd: [] });
  assert.deepEqual(expandBomRefs("C1 C2"), { refs: ["C1", "C2"], odd: [] });
  assert.deepEqual(expandBomRefs("C1-C4"), { refs: ["C1", "C2", "C3", "C4"], odd: [] });
  assert.deepEqual(expandBomRefs("C1~4"), { refs: ["C1", "C2", "C3", "C4"], odd: [] });
  assert.deepEqual(expandBomRefs("R10..R12"), { refs: ["R10", "R11", "R12"], odd: [] });
  assert.deepEqual(expandBomRefs("c1, c1"), { refs: ["C1"], odd: [] }, "upper case, no duplicates");
  assert.deepEqual(expandBomRefs("R1, ME, ???"), { refs: ["R1"], odd: ["ME", "???"] });
});

// ----------------------------------------------------------------------------------------------- NV tables

const PLM_HEADER = ["Level", "Parent Number", "Part Number", "Part Description", "State", "Manufacturer", "Manufacturer Part Number", "S/D", "Qty", "UoM", "Location"];
const plmSheet = () => sheet("BOM",
  ["Part Number:", "ASSY-DEMO"],
  ["Revision:", "A"],
  ["BOM List"],
  PLM_HEADER,
  ["1", "ASSY-DEMO", "NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "Released", "ACME;OTHERCO", "CAP0402X7R104K;OC0402104K", "SMT", "4", "EA", "C1,C2,C3,C4"],
  ["A", "ASSY-DEMO", "NV-100091", "CHIP CAP C 0.1U 16V K0402 X7R", "Released", "THIRDCO", "TC104K0402", "", "", "", ""],
  ["1", "ASSY-DEMO", "NV-200001", "CHIP RES 10K F 1/16W 0402", "Released", "OTHERCO", "OC0402-1002F", "SMT", "3", "EA", "R1,R2,R3"],
  ["1", "ASSY-DEMO", "NV-500001", "SCREW M3X6", "Released", "SCREWCO", "M3X6-ZN", "", "4", "EA", ""],
  [],
  ["Green Factor Type Summary", "", "", "", "", "", "", "", "", "", ""],
  ["Green Factor Type", "Count", "", "", "", "", "", "", "", "", ""],
  ["HF", "3", "", "", "", "", "", "", "", "", ""],
);

test("PLM layout: alternates attach to the item above, parallel lists split, unplaced lines and footers kept apart", () => {
  const found = findNvBomTable(file(plmSheet()));
  assert.deepEqual(found, { sheet: 0, basis: "header", mapping: { headerRow: 4, partNumber: 3, mpn: 7, manufacturer: 6, description: 4, qty: 9, refs: 11 } });
  const read = readNvBomItems(plmSheet(), found.mapping);
  assert.deepEqual(read.warnings, []);
  assert.equal(read.items.length, 2);
  const [cap, res] = read.items;
  assert.deepEqual({ ...cap, sources: undefined }, { row: 5, partNumber: "NV-100001", description: "CHIP CAP C 0.1U 16V K0402 X7R", qty: "4", mount: "SMT", refs: ["C1", "C2", "C3", "C4"], sources: undefined, notFitted: false });
  assert.deepEqual(cap.sources, [
    { partNumber: "NV-100001", manufacturer: "ACME", mpn: "CAP0402X7R104K", row: 5, alternate: false },
    { partNumber: "NV-100001", manufacturer: "OTHERCO", mpn: "OC0402104K", row: 5, alternate: false },
    { partNumber: "NV-100091", manufacturer: "THIRDCO", mpn: "TC104K0402", row: 6, alternate: true },
  ]);
  assert.deepEqual(res.refs, ["R1", "R2", "R3"]);
  assert.equal(read.unplaced.length, 1);
  assert.equal(read.unplaced[0].description, "SCREW M3X6");
  assert.ok(![...read.items, ...read.unplaced].some(item => /Green Factor/i.test(item.partNumber + item.description)), "the footer is not an item");
});

test("one line per manufacturer on the second sheet: the Customer P/N column is the part number and lines merge", () => {
  const cover = sheet("Cover", ["Demo BOM report"], ["Generated for testing"]);
  const report = sheet("Report",
    ["Supplier BOM"],
    [],
    ["Item", "Customer P/N", "Desc", "Mfr", "Mfr P/N", "Qty", "Ref Des"],
    ["1", "NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "ACME", "CAP0402X7R104K", "2", "C1,C2"],
    ["1", "NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "OTHERCO", "OC0402104K", "2", "C1,C2"],
    ["2", "NV-200001", "CHIP RES 10K F 1/16W 0402", "OTHERCO", "OC0402-1002F", "1", "R1"],
  );
  const found = findNvBomTable(file(cover, report));
  assert.equal(found.sheet, 1);
  assert.equal(found.basis, "header");
  assert.equal(found.mapping.headerRow, 3);
  assert.equal(found.mapping.partNumber, 2, "Customer P/N, not Item");
  assert.equal(found.mapping.refs, 7);
  assert.equal(found.mapping.mpn, 5);
  assert.equal(found.mapping.manufacturer, 4);
  const read = readNvBomItems(report, found.mapping);
  assert.equal(read.items.length, 2);
  assert.equal(read.items[0].partNumber, "NV-100001");
  assert.deepEqual(read.items[0].refs, ["C1", "C2"]);
  assert.deepEqual(read.items[0].sources.map(source => [source.manufacturer, source.mpn, source.alternate]), [["ACME", "CAP0402X7R104K", false], ["OTHERCO", "OC0402104K", false]]);
  assert.deepEqual(read.warnings, [], "merged lines are not repeated references");
});

test("Chinese headers are found by name", () => {
  const rows = sheet("料表",
    ["品號", "規格說明", "製造商", "製造商編號", "用量", "插件位置"],
    ["NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "ACME", "CAP0402X7R104K", "2", "C1,C2"],
    ["NV-200001", "CHIP RES 10K F 1/16W 0402", "OTHERCO", "OC0402-1002F", "1", "R1"],
  );
  const found = findNvBomTable(file(rows));
  assert.deepEqual(found, { sheet: 0, basis: "header", mapping: { headerRow: 1, partNumber: 1, mpn: 4, manufacturer: 3, description: 2, qty: 5, refs: 6 } });
  assert.deepEqual(readNvBomItems(rows, found.mapping).items.map(item => item.refs), [["C1", "C2"], ["R1"]]);
});

const unknownSheet = () => sheet("Data",
  ["X1", "X2", "X3", "X4", "X5"],
  ["NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "CAP0402X7R104K", "2", "C1,C2"],
  ["NV-100002", "CHIP CAP C 1U 16V K0402 X5R", "CAP0402X5R105K", "3", "C3,C4,C5"],
  ["NV-200001", "CHIP RES 10K F 1/16W 0402", "OC0402-1002F", "2", "R1,R2"],
  ["NV-200002", "CHIP RES 4.7K F 1/16W 0402", "OC0402-4701F", "1", "R3"],
);

test("headers nobody knows: the reference column is found by what its cells hold", () => {
  const found = findNvBomTable(file(unknownSheet()));
  assert.equal(found.basis, "content");
  assert.equal(found.mapping.refs, 5);
  assert.equal(found.mapping.description, 2);
  assert.equal(found.mapping.qty, 4);
  assert.equal(found.mapping.headerRow, 1);
  const read = readNvBomItems(unknownSheet(), found.mapping);
  assert.deepEqual(read.items.map(item => [item.description, item.qty, item.refs.join(",")]), [
    ["CHIP CAP C 0.1U 16V K0402 X7R", "2", "C1,C2"], ["CHIP CAP C 1U 16V K0402 X5R", "3", "C3,C4,C5"],
    ["CHIP RES 10K F 1/16W 0402", "2", "R1,R2"], ["CHIP RES 4.7K F 1/16W 0402", "1", "R3"],
  ]);
  assert.deepEqual(readNvBomLayoutAt(unknownSheet(), 1), found.mapping, "a header line chosen by hand reads the same way");
});

test("a sheet without references is not a table, and reading it fails in plain words", () => {
  const empty = sheet("Notes", ["Part Number", "Description"], ["NV-1", "SCREW"], ["NV-2", "LABEL"]);
  assert.equal(findNvBomTable(file(empty)), null);
  assert.throws(() => readNvBomItems(empty, { ...blank(1), partNumber: 1, description: 2 }), /還不知道 NV BOM 的位號在哪一欄/);
  assert.throws(() => readNvBomItems(empty, { ...blank(1), partNumber: 1, refs: 2 }), /找不到任何像 R1、C12 這樣的位號/);
});

test("a repeated reference stays on the first item; quantity and reference count are checked", () => {
  const rows = sheet("BOM",
    ["Part Number", "Description", "Qty", "Ref Des"],
    ["NV-1", "CHIP RES 10K F 1/16W 0402", "2", "R1,R2"],
    ["NV-2", "CHIP RES 1K F 1/16W 0402", "1", "R2"],
    ["NV-3", "CHIP RES 4.7K F 1/16W 0402", "3", "R3"],
  );
  const found = findNvBomTable(file(rows));
  const read = readNvBomItems(rows, found.mapping);
  assert.deepEqual(read.items.map(item => [item.partNumber, item.refs.join(",")]), [["NV-1", "R1,R2"], ["NV-3", "R3"]], "NV-2 loses its only reference to NV-1");
  assert.ok(read.warnings.some(warning => /1 個位號出現在兩筆料：R2（第 2、3 列）/.test(warning)), read.warnings.join("\n"));
  assert.ok(read.warnings.some(warning => /數量和位號個數對不上：第 4 列數量 3、位號 1 個/.test(warning)), read.warnings.join("\n"));
});

test("a population column marks parts not fitted", () => {
  const status = sheet("BOM",
    ["Part Number", "Description", "Qty", "Ref Des", "Population"],
    ["NV-1", "TEST POINT PAD", "1", "TP1", "DNP"],
    ["NV-2", "TEST POINT PAD", "1", "TP2", ""],
    ["NV-3", "TEST POINT PAD", "1", "TP3", "Not Fitted"],
  );
  const statusRead = readNvBomItems(status, findNvBomTable(file(status)).mapping);
  assert.deepEqual(statusRead.items.map(item => [item.refs[0], item.notFitted]), [["TP1", true], ["TP2", false], ["TP3", true]]);

  const flag = sheet("BOM",
    ["Part Number", "Description", "Qty", "Ref Des", "DNP"],
    ["NV-1", "TEST POINT PAD", "1", "TP1", "Y"],
    ["NV-2", "TEST POINT PAD", "1", "TP2", "N"],
    ["NV-3", "TEST POINT PAD", "1", "TP3", "DNP"],
  );
  const flagRead = readNvBomItems(flag, findNvBomTable(file(flag)).mapping);
  // A column called DNP takes a plain yes, and the word 「DNP」 written in it means the same; 「N」 is fitted.
  assert.deepEqual(flagRead.items.map(item => [item.refs[0], item.notFitted]), [["TP1", true], ["TP2", false], ["TP3", true]]);
});

test("a vendor code written after a maker part is not part of the part number", () => {
  const rows = sheet("BOM",
    ["Part Number", "Description", "Manufacturer", "Manufacturer Part Number", "Qty", "Ref Des"],
    ["NV-1", "CHIP RES 10K F 1/16W 0402", "ACME; OTHERCO", "RES0402-103F(1234567); OC0402-1002F", "1", "R1"],
  );
  const read = readNvBomItems(rows, findNvBomTable(file(rows)).mapping);
  assert.deepEqual(read.items[0].sources.map(source => [source.manufacturer, source.mpn]), [["ACME", "RES0402-103F"], ["OTHERCO", "OC0402-1002F"]]);
});

test("a layout corrected by hand is remembered by its header line only", (context) => {
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, writable: true,
    value: { getItem: key => saved.has(key) ? saved.get(key) : null, setItem: (key, value) => saved.set(key, String(value)), removeItem: key => saved.delete(key) },
  });
  context.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; });

  const original = unknownSheet();
  const mapping = { headerRow: 1, partNumber: 1, mpn: 3, manufacturer: null, description: 2, qty: 4, refs: 5 };
  rememberNvBomLayout(original, mapping);
  const stored = saved.get("bom-compare:nv-layouts:v1");
  assert.ok(stored, "stored under its key");
  const parsed = JSON.parse(stored);
  assert.deepEqual(parsed, { ["X1\u001fX2\u001fX3\u001fX4\u001fX5"]: { partNumber: 1, mpn: 3, manufacturer: null, description: 2, qty: 4, refs: 5 } });
  for (const value of ["NV-100001", "CAP0402X7R104K", "C1", "CHIP"]) assert.ok(!stored.includes(value), `no row data: ${value}`);

  // Another delivery with the same header line and different rows, one line lower.
  const next = sheet("Data",
    ["Delivery 2"],
    ["x1", "x2", "x3", "x4", "x5"],
    ["NV-900001", "CHIP RES 100 F 1/16W 0402", "OC0402-1000F", "1", "R9"],
  );
  const found = findNvBomTable(file(next));
  assert.deepEqual(found, { sheet: 0, basis: "remembered", mapping: { headerRow: 2, partNumber: 1, mpn: 3, manufacturer: null, description: 2, qty: 4, refs: 5 } });
  assert.deepEqual(readNvBomItems(next, found.mapping).items.map(item => item.refs), [["R9"]]);
});
