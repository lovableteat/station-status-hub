import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const service = () => loader()("src/components/circuit-changes/circuitFindingDifference.ts");
const plain = value => JSON.parse(JSON.stringify(value));
const marked = pieces => plain(pieces.filter(piece => piece.changed).map(piece => piece.text));

test("a finding card shows exactly which characters two long line names differ by (2026-12-02: one digit in two long names)", () => {
  const k = service();
  const pair = k.circuitFindingPair("線名對不上：基準版 X4_GP61_BUS2_1V8_R_SDA，比對版 X4_GP60_BUS2_1V8_R_SDA");
  assert.deepEqual(plain(pair), { base: "X4_GP61_BUS2_1V8_R_SDA", work: "X4_GP60_BUS2_1V8_R_SDA" });
  const difference = k.circuitTextDifference(pair.base, pair.work);
  assert.deepEqual(marked(difference.base), ["1"]);
  assert.deepEqual(marked(difference.work), ["0"]);
  assert.equal(difference.base.map(piece => piece.text).join(""), pair.base, "the pieces spell the whole name");
  assert.equal(difference.work.map(piece => piece.text).join(""), pair.work);
});

test("the pair is read from every title form the comparison writes, without its reference prefix or tails", () => {
  const k = service();
  const cases = [
    ["參考：線名對不上：基準版 NET_A，比對版 NET_B", { base: "NET_A", work: "NET_B" }],
    ["I2C 訊號接反：基準版 BUS_SCL，比對版 BUS_SDA", { base: "BUS_SCL", work: "BUS_SDA" }],
    ["差動對正負接反：基準版 LANE0_P，比對版 LANE0_N", { base: "LANE0_P", work: "LANE0_N" }],
    ["R12 的數值不一樣：2.2KΩ → 4.7KΩ", { base: "2.2KΩ", work: "4.7KΩ" }],
    ["參考：字改了：PART-A1 → PART-A2（接法照腳位比過）", { base: "PART-A1", work: "PART-A2" }],
    ["位號改了：R101 → R110", { base: "R101", work: "R110" }],
  ];
  for (const [title, expected] of cases) assert.deepEqual(plain(k.circuitFindingPair(title)), expected, title);
  for (const title of ["R5 第 2 腳接的地方不一樣：…", "判讀有問題：比對版讀到的字比基準版少很多", "線名對不上：基準版 SAME，比對版 SAME"]) assert.equal(k.circuitFindingPair(title), null, title);
});

test("names with nothing in common are marked whole; one only longer marks just what it adds", () => {
  const k = service();
  assert.deepEqual(plain(k.circuitTextDifference("VCC", "GND")), { base: [{ text: "VCC", changed: true }], work: [{ text: "GND", changed: true }] });
  const longer = k.circuitTextDifference("R10", "R101");
  assert.deepEqual(marked(longer.base), []);
  assert.deepEqual(marked(longer.work), ["1"]);
  assert.deepEqual(plain(k.circuitTextDifference("SAME", "SAME")), { base: [{ text: "SAME", changed: false }], work: [{ text: "SAME", changed: false }] });
});
