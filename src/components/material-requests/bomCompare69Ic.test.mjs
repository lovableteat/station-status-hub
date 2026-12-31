import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { makerKey } from "./bomCompare69Audit.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";
import { resolve69Groups } from "./bom69Decision.ts";

const infineon = "Infineon Technologies North America Corp.";
const diodes = "Diodes Incorporated";
const mux = "PI3USB221AZUAEX";
const muxSpec = "DII UQFN-10 USB2.0 1:2";

function compare(refs, parts, sources) {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置", "打件方式", "承認狀態"],
    ...parts.map(([name, spec], i) => [(i ? "| | -S-" : "|---") + "P" + i, name, spec, i ? "" : refs, "SMT", "完全承認"]),
  ] }] });
  const sheet = { name: "NvidiaMultiLevelBOMWithAML", rows: [
    ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer", "S/D"],
    ...sources.map(([maker, code, mount = "SMT"]) => [
      "2", "Library Part", "NV1", "IC", String(refs.split(",").length), refs, code, maker, mount,
    ]),
  ] };
  const nv = readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping);
  const raw = compareBoms(own, nv);
  return { lines: compare69Lines(raw.rows[0]), audit: raw.rows[0].audit, row: resolve69Groups(raw).rows[0] };
}

test("U363 and U364 use the driver's model from 品名, never its PG-TSNP package", () => {
  const parts = [["DRIVER IC 2EDL900G3", "INFINEON/PG-TSNP-16-5"]];
  const { row, audit } = compare("U363,U364", parts, [[infineon, "2EDL900G3"]]);
  assert.deepEqual(row.refs, ["U363", "U364"]);
  assert.equal(row.group69.winner.maker, "INFINEON");
  assert.equal(row.group69.winner.mpn, "2EDL900G3");
  assert.equal(audit.matches[0].source.mpn, "2EDL900G3");
  const wrong = compare("U363", parts, [[infineon, "PG-TSNP-16-5"]]);
  assert.equal(wrong.row.group69.winner, undefined);
  assert.equal(wrong.audit.matches.length, 0);
  assert.equal(wrong.lines[0].mpn, "2EDL900G3");
});

test("U1250 identifies DII and its exact mux code, retaining both manufacturers' original labels", () => {
  const parts = [["MUX/DEMUX " + mux, muxSpec]];
  const { row, audit } = compare("U1250", parts, [[diodes, mux]]);
  assert.equal(row.group69.winner.maker, "DII");
  assert.equal(row.group69.winner.mpn, mux);
  assert.equal(row.group69.winner.nvSource.manufacturer, diodes);
  assert.equal(audit.matches[0].line.description, muxSpec);
  const alternate = compare("U1250", [["LOGIC", "OTHER/OTHER123"], ...parts], [["DIODES", mux]]);
  assert.equal(alternate.row.group69.winner.line.partNumber, "P1");
  assert.equal(alternate.audit.matches[0].line.partNumber, "P1");
});

test("DII is not an alias for unverified models, alternate suffixes or distributors", () => {
  assert.notEqual(makerKey("DII"), makerKey(diodes));
  for (const [ownCode, spec, maker, nvCode] of [
    ["MODEL123", muxSpec, diodes, "MODEL123"],
    [mux + "-R", muxSpec, diodes, mux + "-R"],
    [mux, muxSpec, diodes, mux + "-R"],
    [mux, muxSpec, diodes + " Distribution", mux],
    [mux, muxSpec.replace("DII", "OTHER"), diodes, mux],
    [mux, muxSpec + " OTHER", diodes, mux],
  ]) {
    const { row, audit } = compare("U1250", [["MUX/DEMUX " + ownCode, spec]], [[maker, nvCode]]);
    assert.equal(row.group69.winner, undefined);
    assert.equal(audit.matches.length, 0);
  }
});

test("alternate names on repeated AML lines still flag conflicting mounting methods", () => {
  const { row, lines } = compare("U1250", [["MUX/DEMUX " + mux, muxSpec]], [[diodes, mux], ["DII", mux, "DIP"]]);
  assert.match(lines[0].sourceConflict, /第 2、3 列.*SMT.*DIP/);
  assert.equal(row.group69.winner, undefined);
});
