import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms, filterBomCompareRows } from "./bomCompare.ts";
import { parse69Bom, read69Right } from "./bomCompare69.ts";
import { bomCompareMarkKey } from "./bomCompareReview.ts";
import { buildBomComparisonWorkbook } from "./bomCompareExport.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";

const head = ["主件料號", "品名", "規格", "插件位置", "組成用量", "承認狀態"];
const main = (ref, pn, spec, name = "MLCC 10nF 16V 0402", qty = "1") =>
  ["|---" + pn, name, spec, ref, qty, "完全承認"];
const alt = (pn, spec, approval = "完全承認", name = "MLCC 10nF 16V 0402") =>
  ["| | -S-" + pn, name, spec, "", "", approval];
const nv = (ref, maker, mpn, description = "CAP 10nF 16V 0402") =>
  ["NV-" + ref, description, ref, "1", maker, mpn];
function compare(lines, entries, notes = []) {
  const sheet = { name: "NV", rows: [["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"], ...entries] };
  const layout = findNvBomTable({ name: "NV.xlsx", sheets: [sheet] });
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [head, ...lines] }] });
  return compareBoms(own, readNvBomItems(sheet, layout.mapping), notes);
}
const at = (result, ref) => result.rows.find(row => row.refs.includes(ref));
const codes = matches => matches.map(m => m.line.partNumber);

test("69/NV: checks ALL approved manufacturer pairs even when the first verdict is a spec mismatch", () => {
  const lines = [main("C1,C2,C3", "A", "TEST/BASE100", undefined, "3"), alt("B", "TA-I/RES100-X<G>"), alt("C", "TEST/DEMO300 <G>")];
  const result = compare(lines, [nv("C1,C2", "TAI;TEST;TEST", "RES100-X;DEMO300;DEMO300"), nv("C3", "TAI;TEST", "RES100-X;DEMO300", "CAP 10nF 25V 0402")]);
  assert.deepEqual(result.audit.alternate, { rows: 1, refs: 2 });
  assert.deepEqual(result.audit.altCheck, { rows: 1, refs: 1 });
  assert.deepEqual(codes(at(result, "C1").audit.matches), ["B", "C"]);
  const c3 = at(result, "C3");
  assert.equal(c3.verdict, "spec");
  assert.deepEqual(codes(c3.audit.matches), ["B", "C"]);
  assert.match(c3.audit.reason, /耐壓/);
  assert.equal(bomCompareMarkKey(c3), bomCompareMarkKey({ ...c3, audit: undefined }));
});

test("69/NV: cross-group search includes other choices for rows already covered locally", () => {
  const result = compare([main("C1", "69001", "V/DEMO001"), main("C2", "B", "V/DEMO002"), main("C3", "C", "Y/DEMO003")],
    [nv("C1", "V\r\nV", "DEMO001;\nDEMO002"), nv("C2", "Y", "DEMO003"), nv("C3", "Y", "DEMO003")]);
  const find = (query, audit) => filterBomCompareRows(result.rows, { query, verdict: "all", audit }).map(r => r.refs[0]).sort();
  assert.deepEqual(find("", "candidates"), ["C1", "C2"]);
  assert.deepEqual(find("", "elsewhere"), ["C2"]);
  assert.deepEqual(find("69001"), ["C1"]);
  assert.deepEqual(find("69 第 3 列", "candidates"), ["C1", "C2"]);
  assert.deepEqual(find("NV3列"), ["C2"]);
  assert.deepEqual(codes(at(result, "C1").audit.candidates), ["B"]);
  assert.equal(at(result, "C1").audit.kind, "main");
});

test("69/NV: only other groups have these Pega numbers; parent and actual matching alternatives keep separate rows", async () => {
  const lines = [main("C1", "BASE", "A/DEMO101"), main("C2,C3", "PEGA-B", "V/DEMO102", undefined, "2"),
    alt("PEGA-C", "V/DEMO103"), alt("PEGA-D", "Y/DEMO103"), main("C4", "NONE", "K/DEMO104")];
  const result = compare(lines, [nv("C1", "V;V", "DEMO102;DEMO103"), nv("C2,C3", "A", "DEMO101"), nv("C4", "K", "DEMO999")]);
  assert.deepEqual(result.audit.elsewhere, { rows: 2, refs: 3 });
  assert.equal(at(result,"C4").audit.kind, "missing");
  const first = at(result, "C1");
  assert.deepEqual(codes(first.audit.candidates), ["PEGA-B", "PEGA-C"]);
  assert.equal(first.audit.candidates[1].parent.line, 3);
  assert.deepEqual(codes(at(result, "C2").audit.candidates), ["BASE"]);
  assert.deepEqual(filterBomCompareRows(result.rows, { verdict: "all", query: "PEGA-C", audit: "elsewhere" }).map(r => r.refs[0]).sort(), ["C1", "C2"]);
  assert.deepEqual(filterBomCompareRows(result.rows, { verdict: "all", query: "NV 2" }), [first]);
  const book = await buildBomComparisonWorkbook(result, { ownName: "69.xlsx", nvName: "NV.xlsx", nvSheet: "NV", nvHeaderRow: 1, nvColumns: [] });
  for (const name of ["比對結果", "逐位號"]) {
    const sheet = book.getWorksheet(name), head = sheet.getRow(1).values;
    const data = sheet.getSheetValues().find(r => r?.[head.indexOf("位號")] === "C1");
    assert.equal(data[head.indexOf("其他位號列的 PEGA 料號")], "PEGA-B、PEGA-C");
    assert.equal(data[head.indexOf("符合 NV 的替代料")], "");
    assert.match(data[head.indexOf("差在哪")], /其他位號.*\n.*C2、C3.*PEGA PEGA-B/);
    assert.match(data[head.indexOf("為什麼")], /C1 的主料，.*廠牌和完整料號.*\n.*DEMO102.*C2、C3 的主料.*PEGA-B.*\n.*DEMO103.*C2、C3 的替代料.*PEGA-C/);
    assert.match(data[head.indexOf("接下來怎麼做")], /確認.*C1.*不能直接換/);
  }
  const detail = book.getWorksheet("料源明細").getSheetValues().find(r => r?.[5] === "PEGA-C");
  assert.equal(detail[15], "C2, C3");
  assert.deepEqual([detail[4], detail[7], detail[10], detail[11], detail[12]], ["其他位號的替代料", "DEMO103", 4, "PEGA-B", 3]);
});

test("69/NV: a shared MPN alone, suffix, ambiguous ordering or missing company approval never authorizes a substitute", () => {
  const audit = (entry, maker = "V", code = "X-10100") =>
    compare([main("C1", "A", "A/MAIN100"), entry], [nv("C1", maker, code)]).rows[0].audit;
  assert.equal(audit(alt("B", "W/X-10100")).kind, "maker");
  assert.equal(audit(alt("B", "V/X10100")).kind, "missing");
  assert.equal(audit(alt("B", "V/X-10100"), "V", "X-10100,125").kind, "verify");
  assert.equal(audit(alt("B", "V/X-10100"), "V;Z", "X-10100;Y00000;Z99999").kind, "incomplete");
  assert.equal(audit(alt("B", "V/X-10100"), "", "X-10100").kind, "incomplete");
  for (const ack of ["", "限量承認", "未承認"]) {
    const r = audit(alt("B", "V/X-10100", ack));
    assert.equal(r.kind, "altCheck");
    assert.ok(r.matches[0].caution);
  }
  assert.equal(audit(alt("B", "V/X-10100", "完全承認", "MLCC 22nF 16V 0402")).kind, "altCheck");
  assert.equal(audit(alt("B", "V/SOT-23", "完全承認", "IC X-10100 SOT-23")).kind, "alternate");
});

test("69/NV: no double counting between local and other hits; fitting, labels, and MCU notes remain visible", () => {
  const result = compare([main("C1", "A", "A/DEMO100"), alt("B", "V/DEMO200"), main("C2", "D", "V/DEMO200", undefined, "0"),
    main("MCU1", "E", "CPU/QFN-8", "MICRO P. CPU99900")],
    [nv("C1", "V", "DEMO200"), nv("C2", "V", "DEMO200"), nv("LAB1", "L", "L99900", "BLACK LABEL"),
      nv("MCU1", "V", "KIT9000", "IC MCU FW")], [{ name: "Notes", rows: [["MCU is pre-programmed"]] }]);
  assert.equal(result.audit.alternate.rows, 1);
  assert.equal(result.audit.elsewhere.rows, 0);
  assert.deepEqual(codes(at(result, "C1").audit.candidates), ["D"]);
  assert.match(at(result, "C1").audit.candidates[0].caution, /不上件/);
  assert.equal(at(result, "C2").audit.kind, "placement");
  assert.equal(at(result, "LAB1").audit.kind, "other");
  assert.match(at(result, "MCU1").audit.note, /Notes 第 1 列/);
  assert.equal(at(result, "C1").audit.note, undefined);
  const sheet = { name: "69", rows: [head, main("C1", "A", "V/X10100")] };
  const company = parse69Bom({ name: "69", sheets: [sheet] });
  assert.equal(compareBoms(company, read69Right(sheet, 1)).audit, undefined);
});
