import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";
import { checkGroups, explainLine, summaryFor } from "./bomManufacturerEvidence.ts";
import { summarize69 } from "./bom69Overview.ts";

test("each group has one queue and the summary names the primary and alternatives separately", () => {
  const spec = "MLCC 4.7uF 16V 0603 X6S 10%";
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置"],
    ["|---MAIN", spec, "TEST/MODEL1", "C1,C2,C3"],
    ["| | -S-ALT1", spec, "TEST/MODEL2", ""],
    ["| | -S-ALT2", spec, "TEST/MODEL3", ""],
  ] }] });
  const sheet = { name: "NV", rows: [
    ["NV Part Number", "Name", "Ref Des", "Qty", "Manufacturer", "Manufacturer Part Number"],
    ["NV1", "CAP 4.7uF 16V 0603 X6S 20%", "C1", "1", "TEST", "MODEL1"],
    ["NV2", "CAP 4.7uF 16V 0603 X6S 10%", "C2", "1", "TEST", "MODEL1"],
    ["NV3", "CAP 4.7uF 16V 0603 X6S 10%", "C3", "1", "TEST", "MODEL1, MODEL2, MODEL3"],
  ] };
  const { rows } = compareBoms(own, readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping));
  const lines = new Map([...checkGroups(rows).groups].map(([id, entries]) => [id, entries.map(item => explainLine(item))]));
  const { summaries, counts } = summarize69(rows, lines);
  assert.deepEqual(counts, { all: 3, main: 1, alt: 1, clear: 1 });
  const group = ref => rows.find(row => row.refs.includes(ref)).id;
  assert.match(summaries.get(group("C1")).text, /主料.*誤差.*10%.*20%/);
  assert.match(summaries.get(group("C1")).detail, /2 筆替代料/);
  assert.equal(summaries.get(group("C2")).queue, "alt");
  assert.equal(summaries.get(group("C3")).queue, "clear");
  const exported = summaryFor(lines.get(group("C1")));
  assert.match(exported, /主料 MAIN.*10%.*20%\n替代料 ALT1.*\n替代料 ALT2/);
  assert.doesNotMatch(exported, /另有/);
});
