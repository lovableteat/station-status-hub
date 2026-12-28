import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { checkGroups, explainLine, readCitations, summaryFor } from "./bomManufacturerEvidence.ts";
import { buildBomComparisonWorkbook } from "./bomCompareExport.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";

function compare(ref, parts, sources) {
  const rows = [["主件料號", "品名", "規格", "插件位置", "打件方式"],
    ...parts.map(([number, name, spec, mount = "SMT"], i) => [(i ? "| | -S-" : "|---") + number, name, spec, i ? "" : ref, mount])];
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows }] });
  const sheet = { name: "NV", rows: [
    ["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number", "S/D"],
    ...sources.map(([name, maker, mpn, mount = "SMT"], i) => ["NV" + i, name, i ? "" : ref, i ? "" : "1", maker, mpn, mount]),
  ] };
  const layout = findNvBomTable({ name: "NV.xlsx", sheets: [sheet] });
  const row = compareBoms(own, readNvBomItems(sheet, layout.mapping)).rows[0];
  const before = structuredClone(row);
  const lines = compare69Lines(row);
  assert.deepEqual(row, before);
  assert.deepEqual(lines.filter(l => l.match === "exact").map(l => l.line.line), row.audit.matches.map(m => m.line.line).sort((a, b) => a - b));
  return lines;
}

test("PR100 checks all four alternatives even though the primary is on NV's list", () => {
  const name = "RES FILM 5.76Kohm 1/16W0402 1%";
  const lines = compare("PR100", [
    ["EXAMPLE-1", name, "YAGEO/AF0402FR-075K76L"],
    ["EXAMPLE-2", "RES FILM5.76Kohm 1/16W 0402 1%", "TA-I/RMS04FT5761"],
    ["EXAMPLE-3", name, "UNI-OHM/NQ02WGF5761TCE"],
    ["EXAMPLE-4", name, "RALEC/ARST025761FTH"],
    ["EXAMPLE-5", "RES FILM 5.76ohm 1/16W 0402 1%", "WALSIN/WR04X5761FTLZ"],
  ], [["CHIP RES 5.76K F 1/16W 0402 ASR(NAOMI)", "YAGEO;TFT;ROHM;RALEC", "AF0402FR-075K76L;TFAS0402R5761F-T10;SFR01MZPF5761;RST025761FBTH"]]);
  assert.deepEqual(lines.map(l => l.match), ["exact", "missing", "missing", "missing", "missing"]);
  assert.ok(lines[0].main && lines[0].equal.includes("阻值 5.76 kΩ"));
  assert.ok(lines.slice(0, 4).every(l => !l.differences.length));
  assert.equal(lines[4].main, false);
  assert.equal(explainLine(lines[0]).category, "ok");
  assert.equal(explainLine(lines[4]).category, "name");
  assert.match(explainLine(lines[4]).identity, /沒列/);
  assert.match(summaryFor(lines.map(line => explainLine(line))), /替代料 EXAMPLE-5.*品名可能寫錯/);
  assert.equal(lines[4].mpn, "WR04X5761FTLZ");
  assert.deepEqual(lines[4].differences, [{ label: "阻值", own: "5.76 Ω", nv: "5.76 kΩ" }]);
});

test("PC100 keeps the PDC dielectric discrepancy separate from the Samsung ordering code", () => {
  const name = "MLCC 10uF/100V 1210 X7S 10%";
  const lines = compare("PC100", [
    ["EXAMPLE-6", name, "TAIYO/MSASH32MAC7106KPCA01"],
    ["EXAMPLE-7", name, "MURATA/GRM32EC72A106KE05L"],
    ["EXAMPLE-8", "MLCC 10uF/100V 1210 X7R 10%", "PDC/FP32X106K101EGG"],
    ["EXAMPLE-9", name, "SAMSUNG/CL32Y106KCVZNWE"],
  ], [["CHIP CAP C 10UF 100V K1210 X7S", "SAMSUNG;MURATA;IHHEC;TAIYO", "CL32Y106KCV6NWE;GRM32EC72A106KE05L;C1210R106K101T;MSASH32MAC7106KPCA01"]]);
  assert.deepEqual(lines.map(l => l.match), ["exact", "exact", "missing", "missing"]);
  assert.deepEqual(lines[2].differences, [{ label: "介質", own: "X7R", nv: "X7S" }]);
  assert.equal(explainLine(lines[2]).category, "mismatch");
  assert.match(explainLine(lines[2]).reasons[0], /X7R.*X7S/);
  assert.deepEqual(lines[3].differences, []);
  assert.equal(lines[3].nvSource, undefined);
});

test("an exact NV substitute uses its own source row's specifications and mounting method", () => {
  const [main, sub] = compare("PC1", [
    ["A", "MLCC 10nF 25V 0402 5%", "A/MAIN100", "SMD"],
    ["B", "MLCC 10nF 50V 0402 10%", "B/SUB100<G>", "DIP"],
  ], [["CAP 10N 25V J0402", "A", "MAIN100"], ["CAP 10N 50V K0402", "B", "SUB101, SUB100", "TH"]]);
  assert.deepEqual([main.nvSpec.voltage, sub.nvSpec.voltage], [25, 50]);
  assert.equal(sub.nvSource.row, 3);
  assert.deepEqual(sub.differences, []);
});

test("a package, conflicting maker, packing suffix and ambiguous NV list cannot certify a match", () => {
  const lines = compare("U1", [
    ["A", "LOGIC 74LVC1G07GW SOT353", "NEXPERIA"],
    ["B", "LOGIC", "OTHER/74LVC1G07GW,125"],
    ["C", "LOGIC", "NEXPERIA/SOT353"],
  ], [["LOGIC", "NEXPERIA", "74LVC1G07GW,125"]]);
  assert.deepEqual(lines.map(l => l.match), ["suffix", "maker", "unknown"]);
  assert.equal(lines[0].nvSource.mpn, "74LVC1G07GW,125");
  assert.equal(lines[2].mpn, "");
  const [unknown] = compare("R1", [["A", "", "V/DEMO123"]], [["RES 20K", "V;Y", "DEMO123"]]);
  assert.equal(unknown.match, "unknown");
  assert.ok(unknown.uncertain.length);
});

test("a cited exact part can explain a typo, but unsupported or conflicting sources cannot", () => {
  const request = { maker: "MURATA", mpn: "MODEL1", domains: ["murata.com"] };
  const hit = { url: "https://www.murata.com/catalog", quote: "MODEL1 1 uF 10% 0402 X7R 25V" };
  const [part] = compare("C3", [["A", "MLCC 1uF 16V 0402 X7R 10%", "MURATA/MODEL1"]], [["CAP 1uF 25V 0402 X7R 10%", "TEST", "OTHER1"]]);
  const evidence = readCitations(request, [hit]);
  assert.equal(evidence.spec.voltage, 25);
  const classify = outcome => explainLine(part, new Map([["MURATA|MODEL1", outcome]])).category;
  assert.equal(classify(evidence), "name");
  assert.equal(classify("none"), "review");
  assert.equal(classify(readCitations(request, [{ ...hit, quote: "MODEL1 1uF" }])), "review");
  for (const url of ["https://murata.com.example.org", "https://murata.com@other.com", "http://murata.com"]) {
    assert.equal(readCitations(request, [{ ...hit, url }]), "none");
  }
  assert.equal(readCitations(request, [{ ...hit, quote: "MODEL1,125 25V 1uF" }]), "none");
  assert.equal(readCitations(request, [hit, { ...hit, quote: "MODEL1 1uF 16V" }]), "conflict");
});

test("the same model is checked once, judged per NV row and exported with source and original verdict", async () => {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置"], ["|---P1", "RES 5mohm 1/10W 0603 1%", "YAGEO/PE0603FRE070R005L", "R1,R2"],
    ["| | -S-P2", "RES 5mohm 1/10W 0603 1%", "YAGEO/EXAMPLE99", ""],
  ] }] });
  const sheet = { name: "NV", rows: [["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"],
    ["NV1", "CHIP RES 5mohm 1/16W 0603 1%", "R1", "1", "YAGEO", "PE0603FRE070R005L"],
    ["NV2", "CHIP RES 5mohm 1/10W 0603 1%", "R2", "1", "YAGEO", "PE0603FRE070R005L"]] };
  const result = compareBoms(own, readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping));
  const checks = checkGroups(result.rows);
  assert.deepEqual([...checks.requests.keys()], ["YAGEO|EXAMPLE99"]);
  const book = await buildBomComparisonWorkbook(result, { ownName: "69.xlsx", nvName: "NV.xlsx", nvSheet: "NV", nvHeaderRow: 1, nvColumns: [] });
  const lines = book.getWorksheet("逐顆查證").getSheetValues();
  assert.equal(lines.length, 6);
  const r1 = lines.find(line => line?.[1] === "R1" && line[3] === "P1");
  assert.match(r1[6], /NV 描述可能寫錯/);
  assert.match(r1[12].hyperlink, /yageogroup.com/);
  assert.match(lines.find(line => line?.[1] === "R2" && line[3] === "P1")[6], /未發現差異/);
  assert.equal(book.getWorksheet("比對結果").getCell("A2").value, "規格不同");
});
