import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom } from "./bomCompare69.ts";
import { makerKey } from "./bomCompare69Audit.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { findNvBomTable, readNvBomItems } from "./bomCompareSources.ts";

test("CPU AML legal names map to 69 brand codes only for known full spellings", () => {
  for (const [brand, name] of [
    ["MURATA", "Murata Manufacturing Co., Ltd."],
    ["TAIYO", "TAIYO YUDEN CO., LTD."],
    ["TAIYO", "Taiyo Yuden (U.S.A.) Inc."],
    ["SAMSUNG", "Samsung Electro-Mechanics Co., Ltd."],
    ["TDK", "TDK Corporation"],
    ["TDK", "TDK Corporation of America"],
    ["PANASONIC", "Panasonic Corporation"],
    ["TFT", "Thin Film Technology Corporation"],
    ["VISHAY", "Vishay Americas Inc."],
    ["VISHAY", "Vishay Intertechnology, Inc."],
    ["HOLY STONE", "Holy Stone Enterprise (Hong Kong) Co., Ltd."],
    ["NIC", "NIC COMPONENTS CORP."],
    ["YAGEO", "Yageo Corporation"],
    ["WALSIN", "Walsin Technology Corporation USA"],
    ["ROHM", "ROHM Co. Ltd."],
    ["TA-I", "TA-I Technology Co., Ltd."],
    ["VIIYONG", "Guangdong Viiyong Electronic Technology Co., Ltd."],
    ["VIIYONG", "Guangdong Viiyong Electronics Technology Co., Ltd."],
  ]) assert.equal(makerKey(name), makerKey(brand));
  assert.notEqual(makerKey("TA-I"), makerKey("TAI-TECH"));
  assert.notEqual(makerKey("Kyocera Corporation"), makerKey("AVX Corporation"));
  assert.notEqual(makerKey("Thin Film Technology Corporation USA"), makerKey("TFT"));
  assert.notEqual(makerKey("Samsung Electronics Co., Ltd."), makerKey("SAMSUNG"));
  assert.notEqual(makerKey("Murata Manufacturing Co., Ltd. Distributor"), makerKey("MURATA"));
});

function compare(maker, mpn = "MODEL001, MODEL002", voltage = "10V") {
  const own = parse69Bom({ name: "69.xlsx", sheets: [{ name: "69", rows: [
    ["主件料號", "品名", "規格", "插件位置"],
    ["|---P1", "MLCC 1uF 10V 0402 10%", "TEST/BASE100", "C6_C0P9"],
    ["| | -S-P2", "MLCC 1uF 10V 0402 10%", "MURATA/MODEL002", ""],
  ] }] });
  const sheet = { name: "NvidiaMultiLevelBOMWithAML", rows: [
    ["Level", "Item Type", "Number", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer"],
    ["2", "Library Part", "NV1", "CAP 1uF 10V 0402 10%", "1", "C6_C0P9", "DEMO123", "Other"],
    ["2", "Library Part", "NV1", "CAP 1uF " + voltage + " 0402 10%", "1", "C6_C0P9", mpn, maker],
  ] };
  const nv = readNvBomItems(sheet, findNvBomTable({ name: "NV.xlsx", sheets: [sheet] }).mapping);
  return resolve69Groups(compareBoms(own, nv)).rows[0];
}

test("an accepted CPU alternate keeps the actual AML row, complete code and printed manufacturer", () => {
  const name = "Murata Manufacturing Co., Ltd.";
  const row = compare(name);
  assert.equal(row.verdict, "same");
  assert.equal(row.group69.winner.line.partNumber, "P2");
  const source = row.group69.winner.nvSource;
  assert.deepEqual([source.row, source.manufacturer, source.mpn], [3, name, "MODEL002"]);
  assert.deepEqual(row.audit.matches[0].source, source);
  assert.deepEqual(compare69Lines({ ...row, nvConflict: "ambiguous placement" }), []);
  for (const other of [compare(""), compare("Murata Trading"), compare(name, "MODEL002,125"),
    compare(name, "MODEL002", "25V")]) {
    assert.notEqual(other.verdict, "same");
    assert.equal(other.group69.winner, undefined);
  }
});
