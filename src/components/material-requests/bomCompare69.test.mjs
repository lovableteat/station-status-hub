import assert from "node:assert/strict";
import test from "node:test";
import { compareBoardId, parse69Bom, read69Right, require69Table } from "./bomCompare69.ts";
import { bomCompareVerdicts, compareBoms, filterBomCompareRows } from "./bomCompare.ts";
import { primaryDescription } from "./bomCompareExplanation.ts";
import { bomCompareFilePath, bomCompareIndexPath, bomCompareMarksPath } from "./bomCompareBoard.ts";
import { bomCompareDelta, bomCompareDeltaExportRows } from "./bomCompareDelta.ts";
import { bomCompareMarkKey, setBomCompareMark } from "./bomCompareReview.ts";
import { bomCompareExportRows, bomCompareNvFormatRows, buildBomComparisonWorkbook } from "./bomCompareExport.ts";
import { findNvBomTable, parseOwnBomText, readNvBomItems } from "./bomCompareSources.ts";

const head = ["項次", "主件料號", "品名", "規格", "組成用量", "用量(*)", "插件位置", "承認狀態", "打件方式"];
const main = (pn, refs, qty = "1/1", mount = "SMT", spec = "ACME/DEMO1000") =>
  ["1", "|　|　|---" + pn, "MLCC 10nF 16V 0402", spec, qty, "999", refs, "完全承認", mount];
const alt = (pn, spec = "TEST/ALT2000") => ["", "|　|　|　|-S-" + pn, "MLCC 10nF 16V 0402", spec, "", "", "", "完全承認", ""];
const file = (...data) => ({ name: "demo.xlsx", sheets: [{ name: "intro", rows: [head] },
  { name: "BOM", rows: [["ERP"], head, ["", "69-BOARD"], ["", "|---ASSEMBLY"], ...data] }] });
const asB = book => {
  const table = require69Table(book);
  return read69Right(book.sheets[table.sheet], table.mapping.headerRow);
};
const resultOf = (a, b) => compareBoms(parse69Bom(a), asB(b));
const mixed = (a, mpn, text = "CAP 10nF 16V 0402") => {
  const sheet = { name: "NV", rows: [["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"],
    ["NV-1", text, "C1", "1", "TEST", mpn]] };
  const table = findNvBomTable({ name: "NV.xlsx", sheets: [sheet] });
  return compareBoms(parse69Bom(a), readNvBomItems(sheet, table.mapping));
};

test("69 reads real tree depths, suppresses assemblies, keeps ERP row numbers and uses component quantities", () => {
  const book = file(main("P1", "C1-C3", "3.0/1"), alt("P2"), alt("P3"), main("P4", "C8"));
  const parsed = parse69Bom(book);
  assert.deepEqual(parsed.company, { sheet: "BOM", header: 2, root: "69-BOARD", mains: 2, alternates: 2 });
  assert.deepEqual(parsed.parts.map(part => [part.ref, part.partNumber, part.company.qty]), [
    ["C1", "P1", "3"], ["C2", "P1", "3"], ["C3", "P1", "3"], ["C8", "P4", "1"],
  ]);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.parts[0].line, 5);
  assert.deepEqual(parsed.parts[0].company.alternates.map(p => p.line), [6, 7]);
  assert.equal(parsed.parts[3].company.alternates.length, 0);
  assert.deepEqual(resultOf(book, book).counts.same, { rows: 2, refs: 4 });
  const rearranged = file(main("P4", "C8"), main("P1", "C3,C1,C2", "3"), alt("P3"), alt("P2"));
  rearranged.sheets[1].rows = rearranged.sheets[1].rows.map(row => [8, 6, 1, 3, 4, 5, 2, 0, 7].map(i => row[i] ?? ""));
  const rows = resultOf(book, rearranged).rows;
  assert.equal(rows.filter(r => r.verdict === "same").length, 2);
  assert.equal(bomCompareMarkKey(rows[0]), bomCompareMarkKey(resultOf(book, book).rows[0]));
});

test("69 rejects a wrong file or no placements, and reports conflicting positions, orphans and quantity discrepancies", () => {
  assert.throws(() => parse69Bom({ name: "other.xlsx", sheets: [{ rows: [["Name", "Ref Des"]] }] }), /插件位置/);
  assert.throws(() => parse69Bom(file()), /插件位置/);
  const a = parse69Bom(file(alt("ORPHAN"), main("P1", "C1", "2/1"), main("P2", "C1")));
  assert.equal(a.parts.length, 1);
  assert.equal(a.parts[0].partNumber, "P1");
  assert.deepEqual(a.parts[0].company.alternates, []);
  for (const warning of [/替代料/, /重複/, /用量/]) assert.match(a.warnings.join("\n"), warning);
});

test("A to B distinguishes main/alternate exchange, additional sources, fitting, qty, spec, removed and added refs", () => {
  const a = file(main("P1", "C1"), alt("P2"), main("P3", "C2"), alt("P4"), main("P5", "C3"), main("P6", "C4"),
    main("P7", "C5"), main("P8", "C6"), main("P9", "C7"), alt("P10"));
  const b = file(main("P2", "C1"), alt("P1"), alt("P20"), main("P3", "C2"), alt("P12"), main("P5", "C3", "0/1"),
    main("P6", "C4、C8", "2/1"), main("P7", "C5", "1/1", "DIP"), main("P9", "C7"), alt("P10", "TEST/ALT3333"));
  const compare = resultOf(a, b);
  const at = ref => compare.rows.find(r => r.refs.includes(ref));
  assert.deepEqual(compare.refs, { own: 7, nv: 7, both: 6 });
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => at("C" + (i + 1)).verdict),
    ["part", "alternate", "fitted", "qty", "spec", "ownOnly", "alternate", "nvOnly"]);
  assert.match(at("C1").summary, /主替互換.*新增替代料 P20/);
  assert.match(at("C2").summary, /新增替代料 P12.*移除替代料 P4/);
  assert.match(at("C3").summary, /上件 → 不上件/);
  assert.match(at("C7").summary, /替代料資料變更 P10/);
  const detail = ref => bomCompareExportRows([at(ref)])[0][3];
  assert.match(detail("C1"), /• 主替互換　A P1 ｜ B P2\n• B 新增替代料　P20/);
  assert.doesNotMatch(detail("C1"), /移除替代料/);
  assert.match(detail("C2"), /• B 移除替代料　P4\n• B 新增替代料　P12\n【相同】\n• 主件料號　P3/);
  assert.match(detail("C4"), /• 組成用量　A 1 ｜ B 2/);
  assert.match(detail("C7"), /• 替代料 P10 規格　A TEST\/ALT2000 ｜ B TEST\/ALT3333/);
  assert.deepEqual(filterBomCompareRows(compare.rows, { verdict: "alternate", query: "ALT3333" }), [at("C7")]);
  assert.equal(resultOf(b, a).rows.find(r => r.refs.includes("C8")).verdict, "ownOnly");
});

test("69 vs NV reports primary discrepancies even when a substitute matches, and preserves the separate source audit", () => {
  const a = file(main("P1", "C1"), alt("P2"));
  const check = (mpn, text) => mixed(a, mpn, text).rows[0];
  assert.equal(check("DEMO1000").verdict, "same");
  assert.equal(check("ALT2000").verdict, "mpn");
  assert.match(primaryDescription(check("ALT2000")), /C1.*DEMO1000.*NV.*沒有這顆/);
  assert.match(check("ALT2000").audit.reason, /C1.*替代料.*ALT2000.*PEGA P2/);
  assert.equal(check("ALT2000").audit.matches[0].line.partNumber, "P2");
  const altMatch = check("ALT1000, ALT2000");
  assert.equal(altMatch.audit.kind, "alternate");
  const details = bomCompareExportRows([altMatch])[0][3];
  assert.match(details, /• 廠商料號　69 BOM ACME DEMO1000 未列入 NV 清單/);
  assert.match(details, /• 替代料廠商料號　PEGA P2 對應 NV ALT2000/);
  assert.equal(check("DEMO1000A").verdict, "same");
  assert.equal(check("DEMO1000A").mpn, "near");
  assert.match(primaryDescription(check("DEMO1000A")), /結尾不同.*DEMO1000.*DEMO1000A/);
  assert.equal(check("OTHER3333").verdict, "mpn");
  assert.equal(check("ALT2000", "CAP 10nF 6.3V 0402").verdict, "spec");
  assert.equal(mixed(file(main("P1", "C1", "1/1", "SMT", "ACME/DEMO1000 G")), "DEMO1000G").rows[0].verdict, "same");
});

test("identical primary parts produce the same NV verdicts, order, filters and NV export in both formats", () => {
  const parts = [
    main("P1", "C1"), alt("P2"), main("P3", "C2"), main("P4", "C3", "0"),
    main("P5", "C4"), main("P6", "C5"), main("P7", "C6"), main("P8", "C7", "1", "SMT", ""),
    main("P9", "C9", "1", "SMT", "ACME/ABC12345X"),
  ];
  const orcad = parseOwnBomText([["Part Reference", "Part Number", "Component Name", "Description", "Package Type", "Optional"],
    ...parts.filter(p => p[6]).map(p => [p[6], p[1].split("---")[1], p[2], p[3], p[8], p[4] === "0" ? "NI" : ""]),
  ].map(row => row.join("\t")).join("\n"), "control.BOM");
  const sheet = { name: "NV", rows: [
    ["Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"],
    ...["ALT2000", "DEMO1000X", "DEMO1000", "DEMO1000", "OTHER3333, DEMO1000", null, "", "NEW9999", "ABC12345"]
      .flatMap((code, i) => code === null ? [] : [["N" + i, i === 3 ? "CAP 10nF 6.3V 0402" : i === 6 ? "CAP" : "CAP 10nF 16V 0402", "C" + (i + 1), "1", i ? "ACME" : "TEST", code]]),
  ] };
  const nv = readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping);
  const control = compareBoms(orcad, nv), company = compareBoms(parse69Bom(file(...parts)), nv);
  assert.deepEqual(bomCompareVerdicts("69-nv"), bomCompareVerdicts("orcad-nv"));
  assert.deepEqual(company.counts, control.counts);
  const view = result => filterBomCompareRows(result.rows, { query: "", verdict: "all" })
    .map(r => [r.refs, r.verdict, r.differences, r.mpn, r.mpnMatch]);
  assert.deepEqual(view(company), view(control));
  assert.equal(company.rows.find(r => r.refs.includes("C1")).audit.kind, "alternate");
  assert.equal(company.rows.find(r => r.refs.includes("C2")).audit.kind, "verify");
  assert.deepEqual(bomCompareNvFormatRows(company.rows), bomCompareNvFormatRows(control.rows));
  assert.deepEqual(filterBomCompareRows(company.rows, { query: "", verdict: "mpn", audit: "alternate" }).map(r => r.refs), [["C1"]]);
});

test("69 history is separate and changing only an alternate invalidates review and appears in the delta", () => {
  const ids = ["orcad-nv", "69-nv", "69-69"].map(mode => compareBoardId("board", mode));
  assert.equal(ids[0], "board");
  assert.equal(compareBoardId("", "69-69"), "");
  for (const path of [bomCompareIndexPath, bomCompareMarksPath]) assert.equal(new Set(ids.map(path)).size, 3);
  assert.match(bomCompareFilePath(ids[2], "own", "book.xlsx", "a"), /own\.xlsx$/);
  const own = parse69Bom(file(main("P1", "C1")));
  const snap = pn => {
    const nv = asB(file(main("P1", "C1"), alt(pn)));
    return { own, nv, result: compareBoms(own, nv) };
  };
  const old = snap("OLD"), fresh = snap("NEW");
  assert.notEqual(bomCompareMarkKey(old.result.rows[0]), bomCompareMarkKey(fresh.result.rows[0]));
  const delta = bomCompareDelta(old, fresh);
  assert.deepEqual(delta.nv.swapped.map(s => s.ref), ["C1"]);
  assert.match(bomCompareDeltaExportRows(delta)[0][2], /OLD.*NEW/);
});

test("69 XLSX reports have mode-specific headings, source rows, alternate numbers and review columns", async () => {
  const a = file(main("P1", "C1"), alt("P2"));
  for (const result of [mixed(a, "ALT2000"), resultOf(a, file(main("P1", "C1"), alt("P3")))]) {
    const marks = setBomCompareMark({}, bomCompareMarkKey(result.rows[0]), { ok: true, note: "reviewed" });
    const book = await buildBomComparisonWorkbook(result, { ownName: "A.xlsx", nvName: "B.xlsx", nvSheet: "B", nvHeaderRow: 1, nvColumns: [] }, marks);
    const main = book.getWorksheet("比對結果");
    const header = main.getRow(1).values;
    const cell = title => main.getCell(2, header.indexOf(title)).value;
    const both = result.mode === "69-69";
    assert.equal(cell("看過沒問題"), "✓");
    assert.equal(cell("留言"), "reviewed");
    assert.equal(cell(both ? "A Excel 列" : "69 Excel 列"), 5);
    assert.match(cell(both ? "B 替代料" : "符合 NV 的替代料"), both ? /P3/ : /P2/);
    assert.equal(header.some(name => name.startsWith("NV")), !both);
    assert.equal(book.getWorksheet("逐位號").getCell("A2").value, "C1");
    for (const sheet of [main, book.getWorksheet("逐位號")]) {
      assert.equal(sheet.getCell(2, sheet === main ? 1 : 2).value, both ? "替代料異動" : "廠商料號不同");
      const fill = "FFFFF0BF"; // 替代料異動 / 廠商料號不同
      for (let col = 1; col <= sheet.columnCount; col++) {
        assert.equal(sheet.getCell(2, col).fill.fgColor.argb, fill, `${result.mode} ${sheet.name} column ${col}`);
      }
    }
  }
});
