import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom, read69Right } from "./bomCompare69.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { checkGroups, explainLine } from "./bomManufacturerEvidence.ts";
import { findNvBomTable, parseOwnBomText, readNvBomItems } from "./bomCompareSources.ts";
import { buildComparisonSnapshot } from "./bomCompareSnapshotData.ts";
import { archiveComparison, archivePages } from "./bomCompareArchive.ts";

const spec = "MLCC 1uF 16V 0402 10%";
const nvRow = (refs, mpn, voltage = "16V") => [
  "NV-" + refs, "CAP 1uF " + voltage + " 0402 10%", refs, String(refs.split(",").length), "TEST", mpn,
];
function nv(...entries) {
  const sheet = { name: "NV", rows: [
    ["Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"], ...entries,
  ] };
  return readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping);
}
const sheet69 = (alternate = "P2") => ({ name: "69", rows: [
  ["主件料號", "品名", "規格", "插件位置", "承認狀態"],
  ["|---P1", spec, "TEST/BASE100", "C1_C0P9,C2_C0P9", "完全承認"],
  ["| | -S-" + alternate, spec, "TEST/ALT222", "", "完全承認"],
  ["|---P3", spec, "TEST/BASE300", "C3", "完全承認"],
] });
const own69 = () => parse69Bom({ name: "69.xlsx", sheets: [sheet69()] });
const snapshot = (...args) => JSON.parse(JSON.stringify(buildComparisonSnapshot(...args)));

test("OrCAD snapshot includes all matching, differing and one-sided groups with all positions", () => {
  const file = parseOwnBomText([
    "Part Reference\tPart Number\tComponent_Name\tDescription",
    "C1,C2\tP1\t" + spec + "\tTEST/BASE100",
    "C3\tP2\t" + spec + "\tTEST/BASE200",
    "C4\tP3\t" + spec + "\tTEST/BASE300",
  ].join("\n"), "sample.BOM");
  const result = compareBoms(file, nv(nvRow("C1,C2", "BASE100"), nvRow("C3", "BASE200", "25V"), nvRow("C5", "BASE500")));
  const { rows, summary } = snapshot(result);
  assert.equal(summary.mode, "orcad-nv");
  assert.deepEqual([summary.groups, summary.same, summary.review], [4, 1, 3]);
  assert.deepEqual(rows.flatMap(row => row.refs).sort(), ["C1", "C2", "C3", "C4", "C5"]);
  const find = v => rows.find(row => row.verdict === v);
  assert.equal(find("ownOnly").nv, null);
  assert.equal(find("nvOnly").own, null);
  assert.match(find("same").reason, /BASE100/);
  assert.match(find("spec").reason, /16 V.*25 V/);
  assert.equal(find("spec").differences[0].label, "耐壓");
});

test("69 vs NV snapshot stores one complete match and its source separately from the primary mismatch", () => {
  const raw = compareBoms(own69(), nv(nvRow("C1_C0P9,C2_C0P9", "ALT111, ALT222"), nvRow("C3", "ALT222")));
  const checks = new Map([...checkGroups(raw.rows).groups].map(([id, lines]) => [id, lines.map(item => explainLine(item))]));
  const resolved = resolve69Groups(raw, checks);
  const { rows, summary } = snapshot(resolved, checks);
  assert.deepEqual(snapshot(raw), { rows, summary });
  assert.equal(summary.mode, "69-nv");
  assert.deepEqual([summary.same, summary.review], [1, 1]);
  assert.deepEqual(summary.counts.same, { rows: 1, refs: 2 });
  const pass = rows.find(r => r.verdict === "same");
  assert.equal(pass.label, "PASS");
  assert.match(pass.reason, /替代料 P2.*ALT222/);
  assert.deepEqual(pass.refs, ["C1_C0P9", "C2_C0P9"]);
  assert.equal(pass.own.partNumber, "P1");
  assert.equal(pass.own.alternates[0].partNumber, "P2");
  assert.equal(pass.winner.partNumber, "P2");
  assert.equal(pass.winner.nvRow, 2);
  assert.deepEqual(pass.nv.sources.map(s => s.mpn), ["ALT111", "ALT222"]);
  assert.deepEqual(pass.checks.map(c => [c.main, c.match]), [[true, "missing"], [false, "exact"]]);
  assert.equal(pass.primaryVerdict, "mpn");
  assert.deepEqual(pass.differences, []);
  const other = rows.find(r => r.refs.includes("C3"));
  assert.equal(other.winner, null);
  assert.equal(other.audit.candidates[0].parentLine, pass.own.line);
  assert.equal(other.audit.candidates[0].partNumber, "P2");
  assert.equal(other.audit.candidates[0].parent, undefined);
  assert.equal(pass.checks[0].item, undefined);
  assert.equal(raw.rows.some(r => r.group69), false);
});

test("69 vs 69 snapshot preserves both alternate lists and distinguishes added and removed parts", () => {
  const { rows, summary } = snapshot(compareBoms(own69(), read69Right(sheet69("P4"), 1)));
  assert.equal(summary.mode, "69-69");
  assert.equal(summary.same, 1);
  const row = rows.find(r => r.verdict === "alternate");
  assert.equal(row.own.alternates[0].partNumber, "P2");
  assert.equal(row.nv.alternates[0].partNumber, "P4");
  assert.match(row.reason, /移除替代料.*P2/);
  assert.match(row.reason, /新增替代料.*P4/);
  assert.equal(row.checks, undefined);
  assert.equal(row.audit, undefined);
});

test("cloud archive only confirms a complete run and retries the same snapshot without duplicating it", async () => {
  const input = {
    board: { id: "cpu", name: "CPU" }, mode: "69-nv", number: 3, source: "comparison",
    run: { id: "third", createdAt: "2026-12-28T08:58:24Z", own: { name: "own.xlsx", hash: "a" }, nv: { name: "NV.xlsx", hash: "b" }, layout: null },
    result: compareBoms(own69(), nv(nvRow("C1_C0P9,C2_C0P9", "ALT222"), nvRow("C3", "BASE300"))),
  };
  const pages = await archivePages(input, 128);
  assert.ok(pages.length > 1);
  assert.equal(pages[0].info.runNumber, 3);
  assert.equal(pages.flatMap(page => page.items).length, 2);
  assert.ok(pages.every(page => page.revision === pages[0].revision && page.page_count === pages.length));
  await assert.rejects(archivePages({ ...input, mode: "69-69" }));
  const stored = [];
  let drop = true;
  const store = {
    async saved(board, mode, run, revision) {
      assert.deepEqual([board, mode, run], ["cpu", "69-nv", "third"]);
      return stored.filter(page => page.revision === revision);
    },
    async append(page) { if (!drop) stored.push(page); },
  };
  await assert.rejects(archiveComparison(store, input), /未收到/);
  drop = false;
  await archiveComparison(store, input);
  await archiveComparison(store, { ...input, source: "recalculated" });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].items[0].refs.length > 0, true);
  assert.equal(stored[0].info.summary.groups, 2);
});
