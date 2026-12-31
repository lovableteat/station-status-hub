import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";
import { bomCompareMarkKey, setBomCompareMark } from "./bomCompareReview.ts";
import { checkGroups, explainLine } from "./bomManufacturerEvidence.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { summarize69 } from "./bom69Overview.ts";
import { buildBomComparisonWorkbook, buildBomComparisonNvWorkbook } from "./bomCompareExport.ts";

const spec = "MLCC 2.2uF 10V 0402 X6S 10%";
const part = (ref, number, code, name = spec, mount = "SMT") =>
  [(ref ? "|---" : "| | -S-") + number, name, "TEST/" + code, ref, mount, "完全承認"];
const nv = (refs, mpn, name = "CAP 2.2uF 10V 0402 X6S 10%", maker = "TEST", mount = "SMT") =>
  ["NV" + mpn, name, refs, refs ? String(refs.split(",").length) : "", maker, mpn, mount];

function compare(lines, sources) {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置", "打件方式", "承認狀態"], ...lines,
  ] }] });
  const sheet = { name: "NV", rows: [
    ["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number", "S/D"], ...sources,
  ] };
  const raw = compareBoms(own, readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping));
  const findings = new Map([...checkGroups(raw.rows).groups].map(([key, items]) => [key, items.map(item => explainLine(item))]));
  const result = resolve69Groups(raw, findings);
  assert.deepEqual(resolve69Groups(raw), result);
  return { raw, result, findings, ...summarize69(result.rows, findings) };
}

test("69-NV uses the final group for the spec filter, Excel summary, group rows and reference rows", async () => {
  const high = spec.replace("10V", "25V");
  const { result, findings, analysis, summaries, topics } = compare([
    part("C1,C2", "P1", "MAIN111", high), part("", "P2", "ALT222"),
    part("C3", "P3", "MAIN333", high),
    part("C4", "P4", "MAIN444"), part("C5", "P5", "MAIN555"),
    part("C6", "P6", "MAIN666", spec, "DNP"),
  ], [nv("C1,C2", "OTHER999"), nv("C3", "OTHER888"), nv("C4", "MAIN444"), nv("C6", "MAIN666")]);
  assert.equal(result.counts.spec.rows, 2); // The C1/C2 primary differs but an alternate needs review.
  assert.deepEqual(analysis.counts, { diff: 2, review: 1, single: 1, pass: 1 });
  assert.deepEqual(analysis.refs, { diff: 2, review: 2, single: 1, pass: 1 });
  assert.equal(topics.get("spec"), 1);
  assert.deepEqual(result.rows.filter(row => summaries.get(row.id).topics.includes("spec")).flatMap(row => row.refs), ["C3"]);
  const book = await buildBomComparisonWorkbook(result, {
    ownName: "69.xlsx", nvName: "NV.xlsx", nvSheet: "NV", nvHeaderRow: 1, nvColumns: [], lineChecks: findings,
  });
  const info = new Map(book.getWorksheet("讀檔資訊").getSheetValues().slice(1).map(r => [r[1], r[2]]));
  for (const [label, groups, refs] of [
    ["全部", 5, 6], ["有差異", 2, 2], ["待確認", 1, 2], ["單邊位號", 1, 1], ["PASS", 1, 1],
    ["規格不同", 1, 1], ["上件不同", 1, 1], ["料號未列", 1, 2],
  ]) assert.equal(info.get(label), `${groups} 組，${refs} 個位號`, label);
  const grouped = book.getWorksheet("比對結果").getSheetValues().slice(2);
  const each = new Map(book.getWorksheet("逐位號").getSheetValues().slice(2).map(r => [r[1], r[2]]));
  for (const row of result.rows) {
    const label = analysis.byId.get(row.id).label;
    assert.equal(grouped.find(r => r[3] === row.refs.join(", "))[1], label);
    for (const ref of row.refs) assert.equal(each.get(ref), label);
  }
});

test("one exact 69 line passes only its NV positions, retains reviews and is omitted from NV differences", async () => {
  const { raw, result, summaries, counts } = compare([
    part("C1,C2,C3,C4", "P1", "CAP111D"), part("", "P2", "CAP222D"), part("", "P3", "CAP144D"),
  ], [nv("C1,C2", "CAP144D"), nv("C3", "CAP111D"), nv("C4", "CAP999D")]);
  const find = (r, ref) => r.rows.find(row => row.refs.includes(ref));
  const c1 = find(result, "C1"), primary = find(raw, "C1");
  assert.equal(primary.verdict, "mpn");
  assert.equal(c1.verdict, "same");
  assert.equal(c1.group69.winner.line.partNumber, "P3");
  assert.equal(find(result, "C3").group69.winner.main, true);
  assert.equal(summaries.get(c1.id).label, "PASS");
  assert.match(summaries.get(c1.id).text, /替代料 P3/);
  assert.deepEqual(counts, { all: 3, main: 1, alt: 0, clear: 2 });
  assert.deepEqual(result.counts.same, { rows: 2, refs: 3 });
  assert.equal(bomCompareMarkKey(primary), bomCompareMarkKey(c1));
  const marks = setBomCompareMark({}, bomCompareMarkKey(primary), { ok: true, note: "reviewed" });
  const book = await buildBomComparisonWorkbook(result, { ownName: "69.xlsx", nvName: "NV.xlsx", nvSheet: "NV", nvHeaderRow: 1, nvColumns: [] }, marks);
  for (const sheet of ["比對結果", "逐位號"]) {
    const [,head,...data] = book.getWorksheet(sheet).getSheetValues();
    const row = data.find(r => r[head.indexOf("位號")].startsWith("C1"));
    assert.equal(row[head.indexOf("結果")], "PASS");
    assert.match(row[head.indexOf("差在哪")], /替代料 P3.*CAP144D/);
    assert.equal(row[head.indexOf("留言")], "reviewed");
    assert.equal(row[head.indexOf("看過沒問題")], "✓");
  }
  const delta = (await buildBomComparisonNvWorkbook(result)).getWorksheet("BOM 差異料");
  assert.equal(delta.rowCount, 3);
  assert.equal(delta.getRow(3).values.at(-1), "C4");
});

test("an alternate can resolve a primary spec mismatch, but must itself meet the matched NV source", () => {
  const different = spec.replace("10V", "25V");
  const lines = [part("C1", "A", "BASE123", different), part("", "B", "ALT123")];
  const run = (entries, sources) => compare(entries, sources).result.rows[0];
  assert.equal(run(lines, [nv("C1", "ALT123")]).group69.winner.line.partNumber, "B");
  assert.equal(run(lines, [nv("C1", "BASE123"), nv("", "ALT123")]).group69.winner.line.partNumber, "B");
  for (const source of [nv("C1", "ALT123X"), nv("C1", "ALT123", undefined, "OTHER"),
    nv("C1", "ALT123", different), nv("C1", "ALT123", undefined, "TEST", "DIP")]) {
    assert.notEqual(run(lines, [source]).verdict, "same");
  }
  for (const invalid of [part("", "B", "ALT123", different), part("", "B", "ALT123", spec.replace("10V", "")),
    part("", "B", "ALT123", spec, "DNP")]) {
    const mismatch = run([part("C1", "A", "BASE123"), invalid], [nv("C1", "ALT123")]);
    assert.equal(mismatch.group69.winner, undefined);
  }
  assert.notEqual(run([part("C1", "A", "BASE123", spec, "DNP"), lines[1]], [nv("C1", "ALT123")]).verdict, "same");
  const other = compare([part("C1", "A", "BASE123"), part("C2", "B", "ALT123")], [nv("C1", "ALT123")]);
  assert.equal(other.counts.clear, 0);
});
