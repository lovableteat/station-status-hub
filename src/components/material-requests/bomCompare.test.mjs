import assert from "node:assert/strict";
import test from "node:test";
import { BOM_COMPARE_VERDICTS, bomCompareSourceList, bomCompareVerdictLabel, compareBoms, filterBomCompareRows } from "./bomCompare.ts";
import {
  BOM_COMPARE_COLUMN_CAPS, BOM_COMPARE_DESCRIPTION_COLUMNS, BOM_COMPARE_EXPORT_COLOURS, BOM_COMPARE_EXPORT_FONT, BOM_COMPARE_NV_HEAD, BOM_COMPARE_NV_LOOK, BOM_COMPARE_NV_VERSION_LABEL, BOM_COMPARE_NV_VIRTUAL_MAKER, bomCompareNvVirtualPart, bomCompareNvFormatRows, buildBomComparisonNvWorkbook, BOM_COMPARE_EXPORT_HEAD, bomCompareTextWidth, bomCompareExportName, bomCompareExportOrigin, bomCompareExportRows, buildBomComparisonWorkbook,
} from "./bomCompareExport.ts";
import { bomCompareMarkKey, setBomCompareMark } from "./bomCompareReview.ts";
import { findNvBomTable, individualNvSources, parseOwnBomText, readNvBomItems } from "./bomCompareSources.ts";

const OWN_HEADER = ["Part Number", "Quantity", "Part Reference", "Package_Type", "Critical_Part", "Component_Name", "Description", "Subsystem_ID", "Optional", "OEM_Component", "Colay_Group", "Colay_Alternate"];
const ownLines = (refs, partNumber, mount, name, description = "", optional = "N/A") =>
  refs.map(ref => [partNumber, "1", ref, mount, "N", name, description, "", optional, "", "", ""].join("\t"));
const range = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${from + index}`);
const ownBom = (...groups) => parseOwnBomText([OWN_HEADER.join("\t"), ...groups.flat()].join("\r\n"), "demo.BOM");

const KIT_OWN = [
  ownLines(range("C", 1, 4), "OWN-C-0001", "SMD", "MLCC 0.1UF/16V(0402) X7R 10%", "ACME/CAP0402X7R104K"),
  ownLines(["C5"], "OWN-C-0002", "SMD", "MLCC 1UF/16V(0402) X5R 10%"),
  ownLines(["C6", "C7"], "OWN-C-0003", "SMD", "MLCC 10UF/6.3V(0603) X5R 20%"),
  ownLines(range("R", 1, 3), "OWN-R-0001", "SMD", "RES FILM 10K ohm 1/16W 0402 1%"),
  ownLines(["R4"], "OWN-R-0002", "SMD", "RES FILM 0 ohm 1/16W 0402 5%", "ACME/RC0402JR070RL"),
  ownLines(["R5"], "OWN-R-0003", "SMD", "RES FILM 4.7K ohm 1/16W 0402 1%", "402"),
  ownLines(["R9"], "OWN-R-0004", "SMD", "RES FILM 100 ohm 1/16W 0402 1%"),
  ownLines(["U1"], "OWN-U-0001", "SMD", "CLOCK BUFFER DEMO1204REXR", "DEMOCHIP/VQFN-28"),
  ownLines(["U2"], "OWN-U-0002", "SMD", "LDO 3.3V", "DEMOCHIP/DEMO7333DBVR"),
  ownLines(["J1"], "OWN-J-0001", "DIP", "CONN HEADER 2X5"),
  ownLines(["TP1", "TP2"], "OWN-T-0001", "SMD", "TEST POINT", "", "NI"),
];

const PLM_HEADER = ["Level", "Parent Number", "Part Number", "Part Description", "State", "Manufacturer", "Manufacturer Part Number", "S/D", "Qty", "UoM", "Location"];
const nvLine = (partNumber, description, makers, mpns, mount, qty, location, level = "1") => [level, "ASSY-DEMO", partNumber, description, "Released", makers, mpns, mount, qty, qty ? "EA" : "", location];
const KIT_NV = {
  name: "BOM",
  rows: [
    ["Part Number:", "ASSY-DEMO"], ["Revision:", "A"], ["BOM List"], PLM_HEADER,
    nvLine("NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "ACME;OTHERCO", "CAP0402X7R104K;OC0402104K", "SMT", "4", "C1,C2,C3,C4"),
    nvLine("NV-100091", "CHIP CAP C 0.1U 16V K0402 X7R", "THIRDCO", "TC104K0402", "", "", "", "A"),
    nvLine("NV-100002", "CHIP CAP C 0.1U 16V K0402 X7R", "ACME", "CAP0402X7R104K", "SMT", "1", "C5"),
    nvLine("NV-100003", "CHIP CAP C 10U 6.3V M0603 X5R", "OTHERCO", "OC0603106M", "SMT", "2", "C6,C7"),
    nvLine("NV-200001", "CHIP RES 10K F 1/16W 0402", "OTHERCO", "OC0402-1002F", "SMT", "3", "R1,R2,R3"),
    nvLine("NV-200002", "CHIP RES 0 J 1/16W 0402", "OTHERCO", "OC0402-000J", "SMT", "1", "R4"),
    nvLine("NV-200003", "CHIP RES 4.7K F 1/16W 0603", "OTHERCO", "OC0603-4701F", "SMT", "1", "R5"),
    nvLine("NV-200004", "CHIP RES 100 F 1/16W 0402", "OTHERCO", "OC0402-1000F", "SMT", "1", "R10"),
    nvLine("NV-300001", "IC CLOCK BUFFER", "DEMOCHIP", "DEMO1204REXR", "SMT", "1", "U1"),
    nvLine("NV-300002", "IC LDO 3.3V", "DEMOCHIP", "DEMO7333DBVRG4", "SMT", "1", "U2"),
    nvLine("NV-400001", "CONN HEADER 2X5 2.54MM", "CONNCO", "CH-2X5-254", "DIP", "1", "J1"),
    nvLine("NV-600001", "TEST POINT PAD", "PADCO", "TP-1", "SMT", "1", "TP2"),
    nvLine("NV-500001", "SCREW M3X6", "SCREWCO", "M3X6-ZN", "", "4", ""),
  ],
};

function kit() {
  const own = ownBom(...KIT_OWN);
  const found = findNvBomTable({ name: "nv.xlsx", sheets: [KIT_NV] });
  assert.equal(found.basis, "header");
  return compareBoms(own, readNvBomItems(KIT_NV, found.mapping));
}
const byRef = (result, ref) => result.rows.find(row => row.refs.includes(ref));

test("the synthetic kit: counts, verdicts and the reference totals", () => {
  const result = kit();
  assert.deepEqual(result.refs, { own: 18, nv: 17, both: 16 });
  assert.equal(result.rows.length, 12);
  const rows = Object.fromEntries(Object.entries(result.counts).map(([verdict, entry]) => [verdict, entry.rows]));
  assert.deepEqual(rows, { spec: 2, fitted: 1, mpn: 1, ownOnly: 1, nvOnly: 1, unknown: 1, same: 5 });
  assert.deepEqual(result.counts.same, { rows: 5, refs: 11 });
  assert.deepEqual(result.rows.map(row => [row.verdict, row.refs.join(",")]), [
    ["spec", "C5"], ["spec", "R5"],
    ["fitted", "TP2"],
    ["mpn", "R4"],
    ["ownOnly", "R9"],
    ["nvOnly", "R10"],
    ["unknown", "J1"],
    ["same", "C1,C2,C3,C4"], ["same", "C6,C7"], ["same", "R1,R2,R3"], ["same", "U1"], ["same", "U2"],
  ], "verdict order first, then the first reference");
});

test("the synthetic kit: what each row says", () => {
  const result = kit();
  const c5 = byRef(result, "C5");
  assert.deepEqual(c5.differences, [{ label: "容值", own: "1 µF", nv: "100 nF" }, { label: "介質", own: "X5R", nv: "X7R" }]);
  const r5 = byRef(result, "R5");
  assert.deepEqual(r5.differences, [{ label: "尺寸", own: "0402", nv: "0603" }]);
  assert.equal(r5.note, undefined, "the description 402 agrees with the name's 0402");

  const tp2 = byRef(result, "TP2");
  assert.equal(tp2.verdict, "fitted");
  assert.equal(tp2.own.notFitted, true);
  assert.equal(tp2.nv.notFitted, false);
  assert.match(tp2.summary, /Optional = NI/);
  assert.equal(byRef(result, "TP1"), undefined, "a not-fitted part NV does not list is not shown");

  const r4 = byRef(result, "R4");
  assert.equal(r4.mpn, "different");
  assert.equal(r4.own.maker, "ACME");
  assert.equal(r4.own.mpn, "RC0402JR070RL");
  assert.match(r4.summary, /ACME RC0402JR070RL 不在 NV 列的廠商料號裡/);
  assert.match(r4.summary, /OTHERCO OC0402-000J/);

  const r9 = byRef(result, "R9"), r10 = byRef(result, "R10");
  assert.equal(r9.nv, undefined);
  assert.equal(r10.own, undefined);
  assert.equal(r9.note, "NV 多出來的 R10 看起來是同一顆料，可能只是位號不同");
  assert.equal(r10.note, "我多出來的 R9 看起來是同一顆料，可能只是位號不同");

  const j1 = byRef(result, "J1");
  assert.equal(j1.verdict, "unknown");
  assert.equal(j1.mpn, "none");
  assert.deepEqual(j1.compared, ["安裝方式"]);

  const caps = byRef(result, "C1");
  assert.equal(caps.mpn, "same");
  assert.equal(caps.mpnMatch, "CAP0402X7R104K");
  assert.equal(caps.summary, "廠商料號相同（CAP0402X7R104K）");
  assert.ok(caps.nv.sources.some(source => source.alternate && source.mpn === "TC104K0402"), "the level-A line is one more source");

  for (const ref of ["C6", "R1"]) {
    const row = byRef(result, ref);
    assert.equal(row.verdict, "same", ref);
    assert.equal(row.mpn, "none", ref);
    assert.ok(row.compared.includes(ref === "C6" ? "容值" : "阻值"), ref);
    assert.deepEqual(row.differences, [], ref);
  }
  const u1 = byRef(result, "U1");
  assert.equal(u1.mpn, "same");
  assert.equal(u1.mpnMatch, "DEMO1204REXR");
  assert.equal(u1.own.mpn, "DEMO1204REXR", "the part named in the own name, not the package in the description");
  const u2 = byRef(result, "U2");
  assert.equal(u2.mpn, "near");
  assert.equal(u2.mpnMatch, "DEMO7333DBVRG4");

  assert.deepEqual(result.unplaced.map(item => item.description), ["SCREW M3X6"]);
  assert.ok(result.warnings.includes("我的 BOM 有 1 個位號標不上件，NV 也沒有列，兩邊一致，沒有列在結果裡。"), result.warnings.join("\n"));
});

test("an NVIDIA Multi-Level BOM With AML: Number is the NV part number and its one-line-per-maker lines are one part", () => {
  const header = ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer"];
  const cap = "CAP DEMO X6S 0805 22uF 20% 6.3V", res = "RES DEMO 0402 47kohm 1%";
  const report = { name: "BOM", rows: [
    ["Nvidia Multi-Level BOM With AML"], ["Target Part :", "ASSY-DEMO"], [], header,
    ["0", "Project Part", "ASSY-DEMO", "Board", "", "", "", ""],
    ["2", "Library Part", "NV-100001", cap, "2", "C1_A, C2_A", "AC0805226M", "ACME"],
    ["2", "Library Part", "NV-100001", cap, "2", "C1_A, C2_A", "OC0805226M", "OTHERCO"],
    ["2", "Library Part", "NV-100001", cap, "2", "C1_A, C2_A", "TC0805226M", "THIRDCO"],
    ["3", "Document", "NV-900001", "Series spec", "", "-", "", ""],
    ["2", "Library Part", "NV-200001", res, "1", "R1_A", "AR0402-4702F", "ACME"],
    ["2", "Library Part", "NV-200001", res, "1", "R1_A", "TC0402-4702F", "THIRDCO"],
  ] };
  const found = findNvBomTable({ name: "nv.xlsx", sheets: [report] });
  assert.deepEqual({ ...found.mapping }, { headerRow: 4, partNumber: 3, mpn: 7, manufacturer: 8, description: 4, qty: 5, refs: 6 });
  const read = readNvBomItems(report, found.mapping);
  assert.deepEqual(read.items.map(item => [item.partNumber, item.refs.join(","), item.sources.map(source => source.manufacturer).join(",")]),
    [["NV-100001", "C1_A,C2_A", "ACME,OTHERCO,THIRDCO"], ["NV-200001", "R1_A", "ACME,THIRDCO"]]);
  assert.equal(read.warnings.filter(warning => warning.includes("兩筆料")).length, 0, "the maker lines are merged, not reported as a reference listed twice");
  // Our maker part is NV's second maker line: before, only the first line was kept and this read 廠商料號不同.
  const own = ownBom(ownLines(["C1_A", "C2_A"], "OWN-C-0022", "SMD", "MLCC 22UF/6.3V(0805) X6S 20%", "OTHERCO/OC0805226M"),
    ownLines(["R1_A"], "OWN-R-0100", "SMD", "RES FILM 47K ohm 1/16W 0402 1%", "THIRDCO/TC0402-4702F"));
  const result = compareBoms(own, read);
  for (const ref of ["C1_A", "R1_A"]) {
    const row = byRef(result, ref);
    assert.notEqual(row.verdict, "mpn", `${ref}: our maker part is one of NV's maker lines`);
    assert.equal(row.nv.partNumber, ref === "C1_A" ? "NV-100001" : "NV-200001");
  }
});

test("filterBomCompareRows: verdicts and every query word", () => {
  const { rows } = kit();
  assert.equal(filterBomCompareRows(rows, { query: "", verdict: "all" }).length, 12);
  assert.deepEqual(filterBomCompareRows(rows, { query: "", verdict: "different" }).map(row => row.verdict), ["spec", "spec", "fitted", "mpn", "ownOnly", "nvOnly", "unknown"]);
  assert.deepEqual(filterBomCompareRows(rows, { query: "", verdict: "spec" }).map(row => row.refs[0]), ["C5", "R5"]);
  assert.deepEqual(filterBomCompareRows(rows, { query: "demochip", verdict: "all" }).map(row => row.refs[0]), ["U1", "U2"], "case-insensitive, NV sources searched");
  assert.deepEqual(filterBomCompareRows(rows, { query: "DEMOCHIP  DBVR", verdict: "all" }).map(row => row.refs[0]), ["U2"], "all words must match");
  assert.deepEqual(filterBomCompareRows(rows, { query: "TC104K0402", verdict: "all" }).map(row => row.refs[0]), ["C1"], "alternate MPNs are searched");
  assert.deepEqual(filterBomCompareRows(rows, { query: "OWN-R-0001", verdict: "different" }), [], "verdict and query combine");
  assert.deepEqual(filterBomCompareRows(rows, { query: "nothing-like-this", verdict: "all" }), []);
});

test("bomCompareExportRows: one array per row, verdict label first, references joined", () => {
  const { rows } = kit();
  const exported = bomCompareExportRows(rows);
  assert.equal(exported.length, rows.length);
  // 2026-12-07: 「拿掉提示這一欄」: one column fewer, its remark now sits under 差在哪.
  assert.ok(exported.every(line => line.length === 19));
  assert.equal(BOM_COMPARE_EXPORT_HEAD.length, 19);
  assert.ok(!BOM_COMPARE_EXPORT_HEAD.includes("提示"));
  assert.ok(exported.every(line => line[17] === "" && line[18] === ""), "nothing ticked, nothing noted: the last two cells are empty");
  assert.deepEqual(exported.map(line => line[0]), rows.map(row => bomCompareVerdictLabel(row.verdict)));
  const caps = exported[rows.findIndex(row => row.refs[0] === "C1")];
  assert.equal(caps[0], "相同");
  assert.equal(caps[1], 4);
  assert.equal(caps[2], "C1, C2, C3, C4");
  assert.deepEqual(caps[3].split("\n"), [
    "【差異】已比對項目無差異", "【相同】", "• 容值　100 nF", "• 尺寸　0402", "• 耐壓　16 V",
    "• 介質　X7R", "• 誤差　10%", "• 安裝方式　我的 BOM SMD ｜ NV SMT", "• 廠商料號　CAP0402X7R104K（NV 已列入）",
  ]);
  assert.equal(caps[4], "OWN-C-0001");
  assert.equal(caps[10], "NV-100001");
  assert.equal(caps[14], "ACME CAP0402X7R104K、OTHERCO OC0402104K、THIRDCO TC104K0402（替代料）", "one line, so many alternates do not make the row tall");
  const at = rows.findIndex(row => row.verdict === "nvOnly"), nvOnly = exported[at];
  assert.equal(nvOnly[0], "只有 NV 有");
  assert.equal(nvOnly[4], "", "no own side: empty cells");
  assert.equal(nvOnly[3], "【差異】\n• 位號　我的 BOM 無此位號 ｜ NV 有此位號（NV-200004）\n【相同】無可確認項目\n【待確認】\n• 我多出來的 R9 看起來是同一顆料，可能只是位號不同");
  assert.equal(BOM_COMPARE_VERDICTS.map(entry => entry.key).join(), "spec,fitted,mpn,ownOnly,nvOnly,unknown,same");
  assert.equal(bomCompareSourceList(byRef({ rows }, "C1").nv.sources, 2), "ACME CAP0402X7R104K、OTHERCO OC0402104K 等 3 個");
});

test("Excel details list both values, exclude mismatches from matches, and keep missing or uncertain evidence separate", () => {
  const exported = bomCompareExportRows(kit().rows);
  const detail = ref => exported.find(cells => cells[2] === ref)[3];
  assert.match(detail("C5"), /^【差異】\n• 容值　我的 BOM 1 µF ｜ NV 100 nF\n• 介質　我的 BOM X5R ｜ NV X7R\n【相同】\n• 尺寸　0402\n• 耐壓　16 V\n• 誤差　10%/);
  assert.match(detail("C5"), /【待確認】\n• 廠商料號　我的 BOM 未提供/);
  assert.match(detail("TP2"), /• 上件狀態　我的 BOM 不上件（NI） ｜ NV 上件/);
  assert.match(detail("R4"), /ACME RC0402JR070RL 未列入 NV 清單\n  NV　OC0402-000J/);
  assert.match(detail("R4"), /【相同】\n• 阻值　0 Ω/);
  assert.doesNotMatch(detail("R4"), /誤差/);
  assert.match(detail("J1"), /^【差異】資料不足，無法判定/);
  assert.match(detail("U2"), /【待確認】\n• 料號結尾不同，請確認完整料號.*DEMO7333DBVR.*DEMO7333DBVRG4/);
  const own = ownBom(ownLines(["R11"], "R-11", "SMD", "RES 10mΩ 0402"));
  const nv = { items: [{ row: 2, partNumber: "NV-11", description: "RES 10MOHM 0402", qty: "1", mount: "SMT", refs: ["R11"], sources: [], notFitted: false }], unplaced: [], warnings: [] };
  const uncertain = bomCompareExportRows(compareBoms(own, nv).rows)[0][3];
  assert.match(uncertain, /【待確認】\n• 阻值.*mΩ.*MΩ/);
  assert.doesNotMatch(uncertain.split("【待確認】")[0], /阻值/);
});

test("NV comma-separated MPNs stay with their original manufacturer and packing suffixes stay intact", () => {
  const own = ownBom(ownLines(["C1"], "P1", "SMD", "MLCC 1uF 16V 0402 X5R 10%", "MURATA/GRM155C81C105KE11D"));
  const numbers = "CHIP1000,125;GRM155C81C105KE11J, GRM155C81C105KE11D;OTHER3300";
  const sheet = { name: "BOM", rows: [PLM_HEADER,
    nvLine("NV-1", "CAP 1uF 16V X5R 10% 0402W", "ACME;Murata Manufacturing Co., Ltd.;THIRD", numbers, "SMT", "1", "C1")] };
  const { mapping } = findNvBomTable({ name: "multi.xlsx", sheets: [sheet] });
  const nv = readNvBomItems(sheet, mapping);
  const listed = nv.items[0].sources;
  assert.deepEqual(individualNvSources(listed).map(s => [s.manufacturer, s.mpn]), [
    ["ACME", "CHIP1000,125"], ["Murata Manufacturing Co., Ltd.", "GRM155C81C105KE11J"],
    ["Murata Manufacturing Co., Ltd.", "GRM155C81C105KE11D"], ["THIRD", "OTHER3300"],
  ]);
  assert.equal(listed.map(s => s.mpn).join(";"), numbers);
  const result = compareBoms(own, nv);
  assert.equal(result.rows[0].verdict, "same");
  const report = bomCompareExportRows(result.rows)[0][3];
  assert.match(report, /• 廠商料號　GRM155C81C105KE11D（NV 已列入）/);
  assert.match(report, /【待確認】\n• 尺寸　我的 BOM 0402 ｜ NV 0402W（請確認尺寸）/);
  assert.doesNotMatch(report, /未列入|NV 清單/);
  const other = ownBom(ownLines(["C1"], "P1", "SMD", "MLCC 1uF 16V 0402 X5R 10%", "MURATA/GRM155C81C105KE11D-X"));
  assert.equal(compareBoms(other, nv).rows[0].verdict, "mpn", "an explicit MPN with another suffix is not a full match");
});

// 2026-12-05: 「最後面新增一欄看過後讓我打勾…並且讓我能可以留言」: the file carries what the screen shows.
test("bomCompareExportRows: the tick and the note are the last two cells of the group they belong to", () => {
  const { rows } = kit();
  const at = ref => rows.findIndex(row => row.refs[0] === ref);
  const now = new Date("2026-12-05T03:00:00.000Z");
  let marks = setBomCompareMark({}, bomCompareMarkKey(rows[at("C5")]), { ok: true, note: "已和 NV 確認，下一版會改" }, now);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[at("R5")]), { ok: true }, now);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[at("U1")]), { note: "等 NV 回覆" }, now);
  const exported = bomCompareExportRows(rows, marks);
  assert.ok(exported.every(line => line.length === 19));
  assert.deepEqual(exported[at("C5")].slice(17), ["✓", "已和 NV 確認，下一版會改"]);
  assert.deepEqual(exported[at("R5")].slice(17), ["✓", ""]);
  assert.deepEqual(exported[at("U1")].slice(17), ["", "等 NV 回覆"], "a note without a tick is not a tick");
  assert.equal(exported.filter(line => line[17] || line[18]).length, 3, "no other group picks them up");
  assert.deepEqual(exported.map(line => line.slice(0, 17)), bomCompareExportRows(rows).map(line => line.slice(0, 17)), "the comparison itself is the same with or without marks");
});

test("an own description whose size contradicts the name's size gets a note", () => {
  const own = ownBom(ownLines(["R7"], "OWN-R-0009", "SMD", "RES FILM 4.7K ohm 1/16W 0402 1%", "0603"));
  const nv = { items: [{ row: 2, partNumber: "NV-1", description: "CHIP RES 4.7K F 1/16W 0402", qty: "1", mount: "SMT", refs: ["R7"], sources: [], notFitted: false }], unplaced: [], warnings: [] };
  const [row] = compareBoms(own, nv).rows;
  assert.equal(row.verdict, "same");
  assert.equal(row.note, "我的 BOM 自己寫了兩種尺寸：品名 0402，Description 0603");
});

test("a mount method that differs is a spec difference; NV not-fitted parts are not nvOnly", () => {
  const own = ownBom(ownLines(["J2"], "OWN-J-0002", "SMD", "CONN HEADER 2X5"));
  const nv = { items: [
    { row: 2, partNumber: "NV-1", description: "CONN HEADER 2X5", qty: "1", mount: "DIP", refs: ["J2"], sources: [], notFitted: false },
    { row: 3, partNumber: "NV-2", description: "TEST POINT PAD", qty: "1", mount: "SMT", refs: ["TP9"], sources: [], notFitted: true },
  ], unplaced: [], warnings: [] };
  const result = compareBoms(own, nv);
  assert.deepEqual(result.rows.map(row => [row.verdict, row.refs.join()]), [["spec", "J2"]]);
  assert.deepEqual(result.rows[0].differences, [{ label: "安裝方式", own: "SMD", nv: "DIP" }]);
});

test("the export file name carries the board name in a form Windows accepts", () => {
  const day = "2026-12-05";
  assert.equal(bomCompareExportName(undefined, day), "BOM_COMPARE_2026-12-05.xlsx");
  assert.equal(bomCompareExportName("", day), "BOM_COMPARE_2026-12-05.xlsx");
  assert.equal(bomCompareExportName("板子一", day), "BOM_COMPARE_板子一_2026-12-05.xlsx");
  assert.equal(bomCompareExportName('a\\b/c:d*e?f"g<h>i|j', day), "BOM_COMPARE_a b c d e f g h i j_2026-12-05.xlsx");
  assert.equal(bomCompareExportName("demo\tboard\u0001x\n", day), "BOM_COMPARE_demo board x_2026-12-05.xlsx");
  assert.equal(bomCompareExportName("  demo    board  ", day), "BOM_COMPARE_demo board_2026-12-05.xlsx");
  for (const name of ["demo_board.BOM", "demo_board.xlsx", "demo_board.XLS", "demo_board.csv", "demo_board.txt", "demo_board.xlsm", "demo_board.tsv"]) {
    assert.equal(bomCompareExportName(name, day), "BOM_COMPARE_demo_board_2026-12-05.xlsx", name);
  }
  assert.equal(bomCompareExportName("A".repeat(100), day), `BOM_COMPARE_${"A".repeat(60)}_2026-12-05.xlsx`);
  assert.equal(bomCompareExportName("demo board. . .", day), "BOM_COMPARE_demo board_2026-12-05.xlsx", "no trailing dots or spaces");
  assert.equal(bomCompareExportName("***", day), "BOM_COMPARE_2026-12-05.xlsx");
  for (const name of [undefined, "板子二", "x".repeat(300), "demo.BOM", "::"]) assert.ok(bomCompareExportName(name, day).endsWith(".xlsx"));
});

test("the export origin rows: board and comparison first when there are any, then the four file rows", () => {
  const source = { ownName: "demo_board.BOM", nvName: "nv_demo_plm.xlsx", nvSheet: "BOM", nvHeaderRow: 4, nvColumns: [] };
  const files = [["我的 BOM", "demo_board.BOM"], ["NV 的 BOM", "nv_demo_plm.xlsx"], ["NV 工作表", "BOM"], ["NV 表頭列", 4]];
  assert.deepEqual(bomCompareExportOrigin(source), files);
  assert.equal(bomCompareExportOrigin(source)[0][0], "我的 BOM");
  const record = "第 3 次，2026-12-05 14:20，Operator 7 上傳";
  assert.deepEqual(bomCompareExportOrigin({ ...source, boardName: "板子一", runRecord: record }), [["板子", "板子一"], ["比對紀錄", record], ...files]);
  // 2026-12-07: set against the comparison before, 讀檔資訊 says which one and what changed.
  const delta = { against: "第 2 次（12/05 14:20）", summary: "換了我的 BOM：我的 BOM 少了 1 個位號，其餘位號的料都沒變；比對結果沒有位號變。", rows: [], since: () => "" };
  assert.deepEqual(bomCompareExportOrigin({ ...source, delta }), [...files, ["和上一次比", `和第 2 次（12/05 14:20）比：${delta.summary}`]]);
});

test("bomCompareExportRows: set against the comparison before, since when each group has been there comes after the note", () => {
  const { rows } = kit();
  const since = row => row.refs.includes("C5") ? "這次才有：C5：我的 BOM 這次才有這個位號" : "第 1 次就有";
  const exported = bomCompareExportRows(rows, {}, since);
  assert.ok(exported.every(line => line.length === 20));
  assert.equal(exported[rows.findIndex(row => row.refs.includes("C5"))][19], "這次才有：C5：我的 BOM 這次才有這個位號");
  assert.equal(exported.filter(line => line[19] === "第 1 次就有").length, rows.length - 1);
  assert.deepEqual(exported.map(line => line.slice(0, 19)), bomCompareExportRows(rows).map(line => line.slice(0, 19)), "everything before it is unchanged");
  assert.ok(bomCompareExportRows(rows).every(line => line.length === 19), "without a comparison before, no extra column");
});

test("the export file: coloured header, green tab and full verdict colours even after review on both sheets", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const result = kit(), { rows } = result;
  const at = ref => rows.findIndex(row => row.refs[0] === ref);
  const marks = setBomCompareMark({}, bomCompareMarkKey(rows[at("C5")]), { ok: true, note: "已核對耐壓" }, new Date("2026-12-07T03:00:00.000Z"));
  const source = { ownName: "demo_board.BOM", nvName: "nv_demo_plm.xlsx", nvSheet: "BOM", nvHeaderRow: 1, nvColumns: [] };
  const built = await buildBomComparisonWorkbook(result, source, marks);
  // Read back what Excel would open, not the objects in memory.
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await built.xlsx.writeBuffer());
  const colours = BOM_COMPARE_EXPORT_COLOURS;
  const main = book.getWorksheet("比對結果"), each = book.getWorksheet("逐位號"), info = book.getWorksheet("讀檔資訊");

  assert.deepEqual(main.getRow(1).values.slice(1), [...BOM_COMPARE_EXPORT_HEAD]);
  for (const sheet of [main, each]) {
    sheet.getRow(1).eachCell(cell => {
      assert.equal(cell.fill.fgColor.argb, colours.head, `${sheet.name} ${cell.address}`);
      assert.equal(cell.font.color.argb, colours.headText);
      assert.equal(cell.font.bold, true);
    });
  }
  assert.equal(main.properties.tabColor.argb, colours.tab);
  for (const sheet of [each, info]) assert.equal(sheet.properties.tabColor, undefined, `${sheet.name} keeps its tab`);

  const refs = result.rows.reduce((total, row) => total + row.refs.length, 0);
  assert.equal(main.rowCount, result.rows.length + 1);
  assert.equal(each.rowCount, refs + 1);
  for (const [index, row] of rows.entries()) {
    const detail = main.getCell(index + 2, 4).value;
    assert.match(detail, /【差異】[\s\S]*\n【相同】/);
    for (const ref of row.refs) assert.equal(each.getCell(each.getColumn(1).values.indexOf(ref), 3).value, detail);
  }
  const palette = {
    規格不同: ["FFFCE2E1", "FF9F2026"], 上件不同: ["FFFFE4C7", "FF93420E"],
    廠商料號不同: ["FFFFF0BF", "FF795400"], 只有我有: ["FFD9EEFC", "FF105B88"],
    "只有 NV 有": ["FFEDE1FB", "FF6B339C"], 要人工看: ["FFE6EAF0", "FF3D4B61"],
    相同: [undefined, undefined],
  };
  for (const [label, [fill, ink]] of Object.entries(palette)) {
    const line = info.getColumn(1).values.indexOf(label);
    assert.ok(line > 0, label);
    assert.equal(info.getCell(line, 1).font.color?.argb, ink);
    for (const column of [1, 2]) assert.equal(info.getCell(line, column).fill?.fgColor?.argb, fill);
  }
  for (const sheet of [main, each]) {
    const headers = sheet.getRow(1).values;
    const verdict = headers.indexOf("結果"), tick = headers.indexOf("看過沒問題");
    // Editing a tick in Excel must never override the original verdict.
    assert.equal(sheet.conditionalFormattings.length, 0, sheet.name);
    for (let line = 2; line <= sheet.rowCount; line++) {
      const cell = sheet.getCell(line, verdict), [fill, ink] = palette[cell.value];
      assert.equal(cell.font.color?.argb, ink, `${sheet.name} ${cell.address}`);
      if (fill) assert.equal(cell.font.bold, true);
      for (let col = 1; col <= sheet.columnCount; col++) {
        const entry = sheet.getCell(line, col);
        assert.equal(entry.fill?.fgColor?.argb, fill, `${sheet.name} ${entry.address} ${cell.value}`);
        if (fill) assert.equal(entry.fill.pattern, "solid");
      }
      const box = sheet.getCell(line, tick).dataValidation;
      assert.equal(box.type, "list");
      assert.deepEqual(box.formulae, ['"✓"']);
      assert.match(box.prompt, /已核對.*保留/);
    }
    const reviewed = sheet.getColumn(headers.indexOf("位號")).values.indexOf("C5");
    assert.ok(reviewed > 1);
    assert.equal(sheet.getCell(reviewed, verdict).value, "規格不同");
    assert.equal(sheet.getCell(reviewed, tick).value, "✓");
    assert.equal(sheet.getCell(reviewed, headers.indexOf("留言")).value, "已核對耐壓");
    assert.equal(sheet.getCell(reviewed, tick).fill.fgColor.argb, palette.規格不同[0]);
  }
  const legend = info.getColumn(1).values.indexOf("顏色");
  assert.ok(legend > 0);
  assert.match(info.getCell(legend, 2).value, /整列標色.*白底.*已核對.*保留/);
});

// 2026-12-07 「能不能自動排列整齊一點」: columns sized by what is in them, so short values never break onto a second line.
test("the export file: every column as wide as its content, wrapping only the long-text columns past their cap", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const result = kit();
  const marks = setBomCompareMark({}, bomCompareMarkKey(result.rows[0]), { ok: true, note: "示範：網站上打過勾" }, new Date("2026-12-07T03:00:00.000Z"));
  const built = await buildBomComparisonWorkbook(result, { ownName: "demo_board.BOM", nvName: "nv_demo_plm.xlsx", nvSheet: "BOM", nvHeaderRow: 1, nvColumns: [] }, marks);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await built.xlsx.writeBuffer());

  assert.ok(bomCompareTextWidth("差") > 2 * bomCompareTextWidth("0"), "in 新細明體 a Chinese letter takes more than two digits");
  assert.ok(bomCompareTextWidth("M") > bomCompareTextWidth("0") && bomCompareTextWidth("0") > bomCompareTextWidth("m"), "新細明體 Latin letters differ in width");
  assert.ok(bomCompareTextWidth("規格不同", true) > bomCompareTextWidth("規格不同"), "bold is wider");

  for (const name of ["比對結果", "逐位號"]) {
    const sheet = book.getWorksheet(name);
    sheet.getRow(1).eachCell((cell, at) => {
      const header = String(cell.value), column = sheet.getColumn(at), cap = BOM_COMPARE_COLUMN_CAPS[header] ?? 60;
      assert.ok(column.width >= bomCompareTextWidth(header, true) + 4, `${name} ${header}: the header fits on one line beside its filter button`);
      assert.ok(column.width <= Math.max(cap, bomCompareTextWidth(header, true) + 4, 24) + 1, `${name} ${header}: no wider than its cap`);
      for (const value of column.values.slice(2)) {
        for (const line of value == null ? [] : String(value).split("\n")) {
          const need = bomCompareTextWidth(line, header === "結果" || BOM_COMPARE_DESCRIPTION_COLUMNS.has(header)) + 2;
          if (need <= cap) assert.ok(column.width >= need, `${name} ${header}: "${line}" stays on one line`);
        }
      }
      const look = sheet.getCell(2, at).alignment;
      assert.equal(look.vertical, "top", `${name} ${header}: rows read from the top`);
      if (header.includes("廠商料號（含替代料）")) assert.ok(!look.wrapText, "NV's alternates stay on one line and do not make the row tall");
      if (["位號數", "看過沒問題"].includes(header)) assert.equal(look.horizontal, "center");
    });
  }
  const main = book.getWorksheet("比對結果"), headers = main.getRow(1).values;
  assert.ok(main.getColumn(headers.indexOf("留言")).width >= 24, "room to type a note in Excel");
  assert.equal(main.getCell(2, headers.indexOf("差在哪")).alignment.wrapText, true, "差在哪 wraps past its cap");
});

// 2026-12-07 「所有框線都拉起來」: every cell of every sheet framed on all four sides; the same night 「不要用標楷體…所有的網頁都使用新細明體」
// and 「零件描述裡面的字用粗體」.
test("the export file: 新細明體 everywhere, bold part descriptions, all borders on every table cell, the empty ones included", async () => {
  const { default: ExcelJS } = await import("exceljs");
  const result = kit();
  const built = await buildBomComparisonWorkbook(result, { ownName: "demo_board.BOM", nvName: "nv_demo_plm.xlsx", nvSheet: "BOM", nvHeaderRow: 1, nvColumns: [] });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await built.xlsx.writeBuffer());
  assert.deepEqual(BOM_COMPARE_EXPORT_FONT, { name: "新細明體", size: 11 });
  for (const sheet of book.worksheets) {
    const columns = sheet.name === "讀檔資訊" ? 2 : sheet.getRow(1).cellCount;
    for (let line = 1; line <= sheet.rowCount; line++) {
      for (let at = 1; at <= columns; at++) {
        const cell = sheet.getCell(line, at), where = `${sheet.name} ${cell.address}`;
        assert.equal(cell.font?.name, "新細明體", where);
        assert.equal(cell.font?.size, 11, where);
        for (const side of ["top", "left", "bottom", "right"]) assert.equal(cell.border?.[side]?.style, "thin", `${where} ${side}`);
      }
    }
  }
  const main = book.getWorksheet("比對結果");
  assert.equal(main.getCell("A1").font.bold, true, "the header keeps its bold white letters");
  assert.equal(main.getCell("A1").font.color.argb, BOM_COMPARE_EXPORT_COLOURS.headText);
  const differs = main.getColumn(1).values.findIndex(value => value === "規格不同");
  assert.equal(main.getCell(differs, 1).font.color.argb, "FF9F2026", "the verdict keeps its dark red letters");
  for (const name of ["比對結果", "逐位號"]) {
    const sheet = book.getWorksheet(name), headers = sheet.getRow(1).values;
    let bold = 0;
    headers.forEach((header, at) => {
      if (!at || header === "結果") return;
      for (let line = 2; line <= sheet.rowCount; line++) {
        const cell = sheet.getCell(line, at);
        if (!cell.value) continue;
        if (BOM_COMPARE_DESCRIPTION_COLUMNS.has(header)) { assert.equal(cell.font.bold, true, `${name} ${cell.address} ${header}: bold`); bold++; }
        else assert.ok(!cell.font.bold, `${name} ${cell.address} ${header}: not bold`);
      }
    });
    assert.ok(bold > 0, `${name}: the descriptions are there and bold`);
  }
});

// 2026-12-07: NV asked for the parts the BOMs differ on in its own columns; a second export, the full one unchanged.
test("the NV format: every group that is not 相同, in NV's columns, makers and maker parts paired line by line", async () => {
  const result = kit(), { rows } = result;
  assert.deepEqual([...BOM_COMPARE_NV_HEAD], ["NV Part Number", "NV Part Description", "Manufacturer", "Manufacturer Part Number",
    "Pega Part Description", "Manufacturer", "Manufacturer Part Number", "Location"]);
  const lines = bomCompareNvFormatRows(rows), differing = rows.filter(row => row.verdict !== "same");
  assert.equal(lines.length, differing.length, "one row per group that is not 相同");
  assert.ok(lines.every(line => line.length === 8));
  lines.forEach((line, at) => assert.equal(line[7], differing[at].refs.join(", "), "Location: the group's positions"));
  const r4 = lines[differing.findIndex(row => row.refs.includes("R4"))], row4 = differing.find(row => row.refs.includes("R4"));
  assert.equal(r4[0], row4.nv.partNumber);
  assert.equal(r4[1], row4.nv.description);
  assert.equal(r4[4], row4.own.name, "Pega Part Description is my part's name");
  assert.equal(r4[5], "ACME");
  assert.equal(r4[6], "RC0402JR070RL");
  const makers = r4[2].split("\n"), parts = r4[3].split("\n");
  assert.equal(makers.length, parts.length, "line N of the makers belongs to line N of the maker parts");
  const nvOnly = lines[differing.findIndex(row => row.verdict === "nvOnly")];
  assert.deepEqual(nvOnly.slice(4, 7), ["", "", ""], "a position only NV has: the Pega side stays empty");
  const ownOnly = lines[differing.findIndex(row => row.verdict === "ownOnly")];
  assert.deepEqual(ownOnly.slice(0, 4), ["", "", "", ""], "a position only I have: the NV side stays empty");
  // 2026-12-10: a Pega part with no maker and no maker part is on a Pega virtual part number (several companies in one).
  const r9 = differing.find(row => row.refs.includes("R9"));
  assert.equal(r9.own.maker + r9.own.mpn, "", "R9 names no maker in my BOM");
  assert.deepEqual(ownOnly.slice(5, 7), [BOM_COMPARE_NV_VIRTUAL_MAKER, bomCompareNvVirtualPart("OWN-R-0004")], "the Pega part number stands in, said plainly");
  assert.equal(bomCompareNvVirtualPart("OWN-R-0004"), "Pega P/N OWN-R-0004 (virtual P/N covering several manufacturers)");
  assert.deepEqual(r4.slice(5, 7), ["ACME", "RC0402JR070RL"], "a part that names its maker keeps it");

  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await buildBomComparisonNvWorkbook(result)).xlsx.writeBuffer());
  assert.deepEqual(book.worksheets.map(sheet => sheet.name), ["BOM 差異料"], "one sheet, nothing else");
  const sheet = book.worksheets[0];
  // Row 1: the NV BOM version, a label and an empty yellow cell to type it in (2026-12-10).
  assert.equal(sheet.getCell("A1").value, BOM_COMPARE_NV_VERSION_LABEL);
  assert.equal(sheet.getCell("B1").value ?? "", "", "the version is left for the user to fill in");
  assert.equal(sheet.getCell("B1").fill.fgColor.argb, BOM_COMPARE_NV_LOOK.versionInput);
  assert.equal(sheet.getCell("A1").font.bold, true);
  for (const address of ["A1", "B1"]) assert.equal(sheet.getCell(address).border.right.style, "thin", `${address} framed`);
  assert.ok(sheet.getColumn(1).width >= bomCompareTextWidth(BOM_COMPARE_NV_VERSION_LABEL, true), "the label fits");
  // Row 2: the column names, NV's four in one colour, the Pega side and Location in another; the table from row 3.
  assert.deepEqual(sheet.getRow(2).values.slice(1), [...BOM_COMPARE_NV_HEAD]);
  assert.equal(sheet.rowCount, lines.length + 2);
  assert.equal(sheet.getCell(3, 8).value, lines[0][7]);
  assert.deepEqual(sheet.views[0].ySplit, 2, "the version row and the column names stay on screen");
  assert.equal(String(sheet.autoFilter), "A2:H2", "the filter buttons sit on the column names");
  BOM_COMPARE_NV_HEAD.forEach((name, index) => {
    const cell = sheet.getCell(2, index + 1), side = index < 4 ? BOM_COMPARE_NV_LOOK.nv : BOM_COMPARE_NV_LOOK.pega;
    assert.equal(cell.fill.fgColor.argb, side.fill, `${name} (column ${index + 1}): ${index < 4 ? "NV" : "Pega"} colour`);
    assert.equal(cell.font.color.argb, side.text);
    assert.equal(cell.font.bold, true);
  });
  assert.notEqual(BOM_COMPARE_NV_LOOK.nv.fill, BOM_COMPARE_NV_LOOK.pega.fill, "two different colours");
  for (let line = 1; line <= sheet.rowCount; line++) {
    for (let at = 1; at <= 8; at++) assert.equal(sheet.getCell(line, at).font?.name, "新細明體", `${sheet.getCell(line, at).address}: 新細明體, the empty cells of row 1 included`);
  }
  for (const at of [2, 5]) {
    for (let line = 3; line <= sheet.rowCount; line++) {
      if (sheet.getCell(line, at).value) assert.equal(sheet.getCell(line, at).font.bold, true, `${BOM_COMPARE_NV_HEAD[at - 1]} row ${line}: bold`);
    }
  }
  for (const at of [1, 3, 4, 6, 7, 8]) assert.ok(!sheet.getCell(3, at).font.bold, `${BOM_COMPARE_NV_HEAD[at - 1]}: not bold`);
  assert.equal(sheet.getCell(lines.length + 2, 8).border.right.style, "thin");
  assert.equal(bomCompareExportName("demo board", "2026-12-07", "NV格式"), "BOM_COMPARE_NV格式_demo board_2026-12-07.xlsx");
  assert.equal(bomCompareExportName("demo board", "2026-12-07"), "BOM_COMPARE_demo board_2026-12-07.xlsx", "the full export keeps its name");
});
