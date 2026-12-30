import assert from "node:assert/strict";
import test from "node:test";
import { parse69Bom } from "./bomCompare69.ts";
import { compareBoms } from "./bomCompare.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";
import { checkGroups, explainLine } from "./bomManufacturerEvidence.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { overviewFor } from "./bom69Overview.ts";
import { classify69 } from "./bom69Queue.ts";

const spec = "CAP 2.2uF 10V 0402 X6S 10%";
const lower = spec.replace("10V", "6.3V");
const part = (ref, pn, code, name = spec, mount = "SMT") =>
  [(ref ? "|---" : "| | -S-") + pn, name, "TEST/" + code, ref, mount];
const nv = (ref, code, name = spec, maker = "TEST") => ["2", "Library Part", "NV-CAP", name, "1", ref, code, maker];
function compare(lines, sources, evidence) {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置", "打件方式"], ...lines,
  ] }] });
  const sheet = { name: "NvidiaMultiLevelBOMWithAML", rows: [
    ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer"], ...sources,
  ] };
  const raw = compareBoms(own, readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping));
  const findings = new Map([...checkGroups(raw.rows).groups].map(([key, items]) => [key, items.map(item => explainLine(item, evidence))]));
  const result = resolve69Groups(raw, findings);
  return ref => {
    const row = result.rows.find(r => r.refs.includes(ref));
    assert.ok(row, ref);
    const found = findings.get(row.id) ?? [];
    return classify69(row, found, overviewFor(row, found));
  };
}

test("CPU AML passes one matching alternate only for that position and reports the actual PEGA part", () => {
  const find = compare([
    part("C1_C0P9,C2_C0P9", "P1", "ABC111", lower), part("", "P2", "ABC222"),
  ], [nv("C1_C0P9", "ABC111"), nv("C1_C0P9", "ABC222"), nv("C2_C0P9", "ABC333")]);
  assert.equal(find("C1_C0P9").bucket, "pass");
  assert.match(find("C1_C0P9").text, /替代料 P2/);
  assert.equal(find("C2_C0P9").bucket, "review");
  assert.equal(find("C2_C0P9").label, "料號未列");
  assert.equal(find("C2_C0P9").focusLine, 3);
  assert.match(find("C2_C0P9").text, /替代料 P2.*ABC222/);
  assert.match(find("C2_C0P9").detail, /主料耐壓較低.*6.3 V.*10 V/);
});

test("no NV MPN keeps identical values unverified but still shows an explicit rating difference", () => {
  const find = compare([
    part("C1", "P1", "ABC111"), part("C2", "P2", "ABC222", lower),
  ], [nv("C1", "", spec, ""), nv("C2", "", spec, "")]);
  assert.equal(find("C1").bucket, "review");
  assert.equal(find("C1").label, "缺資料");
  assert.match(find("C1").text, /NV 缺廠商料號.*規格相同/);
  assert.equal(find("C2").bucket, "diff");
  assert.match(find("C2").text, /耐壓較低，69 為 6.3 V，NV 為 10 V/);
  assert.match(find("C2").detail, /NV 缺廠商料號/);
});

test("same NV manufacturer and code with contradictory ratings cannot pass in either order", () => {
  const same = nv("C1", "ABC111"), other = nv("C1", "ABC111", lower);
  for (const sources of [[same, other], [other, same]]) {
    const result = compare([part("C1", "P1", "ABC111")], sources)("C1");
    assert.equal(result.bucket, "review");
    assert.equal(result.label, "待確認");
    assert.match(result.text, /NV 第 2、3 列.*ABC111/);
  }
  const valid = compare([part("C1", "P1", "ABC111")], [same, nv("C1", "ABC111", spec.replace("2.2uF", "2200nF"))])("C1");
  assert.equal(valid.bucket, "pass");
});

test("a matching part at another location is a reference only, and one-sided placements are distinct", () => {
  const find = compare([part("C1", "P1", "ABC111"), part("C2", "P2", "ABC222")],
    [nv("C1", "ABC222"), nv("C3", "ABC333")]);
  assert.equal(find("C1").bucket, "review");
  assert.match(find("C1").detail, /C2.*PEGA P2.*不能直接換用/);
  assert.equal(find("C2").bucket, "single");
  assert.equal(find("C3").bucket, "single");
  assert.notEqual(find("C2").label, find("C3").label);
});

test("fitted mismatch takes precedence, a missing maker cannot pass", () => {
  const find = compare([part("C1", "P1", "ABC111", spec, "DNP"), part("C2", "P2", "ABC222")],
    [nv("C1", "ABC111"), nv("C2", "ABC222", spec, "")]);
  assert.equal(find("C1").bucket, "diff");
  assert.equal(find("C1").text, "69 不上件，NV 上件");
  assert.equal(find("C2").bucket, "review");
  assert.match(find("C2").text, /NV 缺廠牌/);
});

test("partial ordering code and conflicting manufacturer are different review reasons", () => {
  const find = compare([part("C1", "P1", "ABC111"), part("C2", "P2", "ABC222")],
    [nv("C1", "ABC111,125"), nv("C2", "ABC222", spec, "OTHER")]);
  assert.equal(find("C1").bucket, "review");
  assert.equal(find("C1").label, "尾碼不同");
  assert.match(find("C1").text, /69 為 ABC111，NV 為 ABC111,125/);
  assert.equal(find("C2").bucket, "review");
  assert.equal(find("C2").label, "廠牌不同");
  assert.match(find("C2").text, /69 為 TEST，NV 為 OTHER/);
});

test("a possible name error in a listed alternate is a review with evidence, not a false pass or a confirmed wrong part", () => {
  const evidence = new Map([["TEST|ABC222", { spec: { kind: "capacitor", voltage: 10 } }]]);
  const find = compare([part("C1", "P1", "ABC111"), part("", "P2", "ABC222", lower)],
    [nv("C1", "ABC222")], evidence);
  assert.equal(find("C1").bucket, "review");
  assert.equal(find("C1").focusLine, 3);
  assert.match(find("C1").text, /替代料 P2.*69 品名可能寫錯.*10 V.*6.3 V/);
});
