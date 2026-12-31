import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { explainLine } from "./bomManufacturerEvidence.ts";
import { classify69 } from "./bom69Queue.ts";
import { overviewFor } from "./bom69Overview.ts";
import { individualNvSources } from "./bomCompareSources.ts";
import { name69, sources69 } from "./bom69Scope.ts";

function run(ref, ownName, nvName, maker, mpn, nvMaker = maker) {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置", "打件方式"],
    ["|---P1", ownName, maker + "/" + mpn, ref, "SMT"],
  ] }] });
  const source = { manufacturer: nvMaker, mpn, row: 2, alternate: false, partNumber: "NV" };
  const nv = { items: [{ row: 2, description: nvName, qty: "1", partNumber: "NV", sources: [source],
    mount: "SMT", notFitted: false, refs: [ref] }], warnings: [] };
  const row = resolve69Groups(compareBoms(own, nv)).rows[0];
  const findings = compare69Lines(row).map(item => explainLine(item));
  return { row, finding: findings[0], info: classify69(row, findings, overviewFor(row, findings)) };
}

test("69 keeps the raw resistor name and reads the run-on size and tolerance separately", () => {
  const name = "RES FILM 3.92Kohm 1/16W 04021%";
  const { row, finding } = run("R11803", name, "RES 0402 3.92kohm 1% 62.5mW", "YAGEO", "AF0402FR-073K92L");
  assert.equal(row.verdict, "same");
  assert.equal(row.own.name, name);
  assert.equal(row.specs.own.size, "0402");
  assert.equal(finding.item.ownSpec.tolerance, 1);
  assert.equal(name69("X04021% 0.04021% 10% 0402 1%"), "X04021% 0.04021% 10% 0402 1%");
  assert.equal(run("R1", name, "RES 0402 3.92kohm 5% 62.5mW", "YAGEO", "AF0402FR-073K92L").info.bucket, "diff");
});

test("69 AML extracts both codes around a comma without losing ordering suffixes or changing OrCAD lists", () => {
  const list = "EMK105 C6105KV-F, MSASE105SC6105KFNA01";
  const raw = [{ manufacturer: "TAIYO YUDEN CO., LTD.", mpn: list, row: 33 }];
  assert.deepEqual(sources69(raw).map(s => s.mpn), ["EMK105C6105KV-F", "MSASE105SC6105KFNA01"]);
  assert.equal(individualNvSources(raw)[0].mpn, list);
  assert.equal(sources69([{ mpn: "74LVC1G08GW,125" }])[0].mpn, "74LVC1G08GW,125");
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置"],
    ["|---P1", "MLCC 1uF 16V 10% 0402 X6S", "TEST/OTHER123", "C5_1VR1_C0P1"],
    ["| | -S-P2", "MLCC 1uF 16V 10% 0402 X6S", "TAIYO/MSASE105SC6105KFNA01", ""],
  ] }] });
  const nv = { items: [{ row: 33, refs: ["C5_1VR1_C0P1"], description: "CAP 0402 X6S 1uF 16V 10%",
    notFitted: false, mount: "", partNumber: "N1", sources: raw }], warnings: [] };
  const row = resolve69Groups(compareBoms(own, nv)).rows[0];
  assert.equal(row.group69.winner.line.partNumber, "P2");
  assert.deepEqual(row.group69.alternatives, ["P2"]);
  assert.equal(row.audit.matches[0].source.row, 33);
  assert.equal(row.nv.sources[0].mpn, list);
});

test("only the confirmed onsemi code and voltage pair can explain the two voltage ratings", () => {
  const { info, finding } = run("D56", "ZENER 3.3V SOD923", "ZENER SOD923 0.9V 0.25W", "ONSEMI", "NZ9F3V3ST5G");
  assert.equal(info.bucket, "pass");
  assert.match(info.detail, /穩壓.*順向/);
  assert.match(finding.evidence.url, /onsemi.com/);
  for (const code of ["NZ9F3V3T5G", "NZ9F3V3ST5G-X"]) {
    assert.equal(run("D56", "ZENER 3.3V", "ZENER 0.9V", "ONSEMI", code).info.bucket, "review");
  }
  assert.equal(run("D56", "ZENER 5.1V", "ZENER 0.9V", "ONSEMI", "NZ9F3V3ST5G").info.bucket, "review");
});

test("check same-code current and voltage discrepancies without guessing electrical meaning", () => {
  for (const args of [
    ["L1", "INDUCTOR 2.2uH 6.2A 20%", "IND 2.2uH 20% 6.3A", "CYNTEC", "HBLE043T-2R2MS-99"],
    ["L2", "INDUCTOR 2.2uH 3.35A20%", "IND 2.2 uH 20% 2.4 A", "CYNTEC", "HMLQ25201B-2R2MSR-83"],
    ["L857", "INDUCTOR 4.7uH2.3A 20%", "IND 4.7uH 20% 1.5A", "CYNTEC", "HTTX25201B-4R7MSR-59"],
    ["Q307", "P-MOSFET 60V DFN1006-3L", "P-CH MOSFET -0.5A 20V", "PANJIT", "PJQ5091NV"],
  ]) {
    const { row, info } = run(...args);
    assert.equal(row.group69.winner, undefined);
    assert.equal(info.label, "待確認");
    assert.match(info.text, /69 寫 .+，NV 寫/);
  }
  assert.equal(run("L1", "INDUCTOR 4.7uH 1.5A", "IND 4.7uH 1500mA", "CYNTEC", "COIL123").info.bucket, "pass");
});
