import assert from "node:assert/strict";
import test from "node:test";
import { compareBoms } from "./bomCompare.ts";
import { bomCompareDelta, bomCompareDeltaExportRows, bomCompareDeltaLines, bomCompareDeltaSummary, bomCompareRowChange, bomCompareSince } from "./bomCompareDelta.ts";
import { bomCompareMarkKey } from "./bomCompareReview.ts";
import { findNvBomTable, parseOwnBomText, readNvBomItems } from "./bomCompareSources.ts";

// 2026-12-07: a second own BOM was compared and nothing on screen said what it changed; then 「至少要標記一下，這是哪一版
// 已經有的」. Synthetic boards only: generic positions, made-up part numbers.
const OWN_HEADER = ["Part Number", "Quantity", "Part Reference", "Package_Type", "Critical_Part", "Component_Name", "Description", "Subsystem_ID", "Optional", "OEM_Component", "Colay_Group", "Colay_Alternate"];
const ownLines = (refs, partNumber, name) => refs.map(ref => [partNumber, "1", ref, "SMD", "N", name, "", "", "N/A", "", "", ""].join("\t"));
const ownBom = (...groups) => parseOwnBomText([OWN_HEADER.join("\t"), ...groups.flat()].join("\r\n"), "demo.BOM");

const PLM_HEADER = ["Level", "Parent Number", "Part Number", "Part Description", "State", "Manufacturer", "Manufacturer Part Number", "S/D", "Qty", "UoM", "Location"];
const nvLine = (partNumber, description, qty, location) => ["1", "ASSY-DEMO", partNumber, description, "Released", "OTHERCO", `${partNumber}-M`, "SMT", qty, "EA", location];
const NV_SHEET = {
  name: "BOM",
  rows: [
    ["BOM List"], PLM_HEADER,
    nvLine("NV-100001", "CHIP CAP C 0.1U 16V K0402 X7R", "4", "C1,C2,C3,C4"),
    nvLine("NV-200001", "CHIP RES 10K F 1/16W 0402", "3", "R1,R2,R3"),
    nvLine("NV-200002", "CHIP RES 0 J 1/16W 0402", "1", "R4"),
    nvLine("NV-300001", "IC LDO 3.3V", "1", "U1"),
  ],
};
const CAPS = ownLines(["C1", "C2", "C3", "C4"], "OWN-C-0001", "MLCC 0.1UF/16V(0402) X7R 10%");
const RES = ownLines(["R1", "R2", "R3"], "OWN-R-0001", "RES FILM 10K ohm 1/16W 0402 1%");
const ZERO = ownLines(["R4"], "OWN-R-0002", "RES FILM 0 ohm 1/16W 0402 5%");
const LDO = ownLines(["U1"], "OWN-U-0001", "LDO 3.3V");

function snapshot(own) {
  const found = findNvBomTable({ name: "nv.xlsx", sheets: [NV_SHEET] });
  const nv = readNvBomItems(NV_SHEET, found.mapping);
  return { own, nv, result: compareBoms(own, nv) };
}
const byRef = (snap, ref) => snap.result.rows.find(row => row.refs.includes(ref));

// First comparison: one extra position of mine (R20). Second: R20 gone, R4 carries a 10 ohm part now, C8 is new.
const first = snapshot(ownBom(CAPS, RES, ZERO, LDO, ownLines(["R20"], "OWN-R-0001", "RES FILM 10K ohm 1/16W 0402 1%")));
const second = snapshot(ownBom(CAPS, RES, ownLines(["R4"], "OWN-R-0005", "RES FILM 10 ohm 1/16W 0402 1%"), LDO, ownLines(["C8"], "OWN-C-0001", "MLCC 0.1UF/16V(0402) X7R 10%")));

test("the kit reads as meant", () => {
  assert.equal(byRef(first, "R4").verdict, "same");
  assert.equal(byRef(second, "R4").verdict, "spec");
  assert.equal(byRef(first, "R20").verdict, "ownOnly");
  assert.equal(byRef(second, "C8").verdict, "ownOnly");
  assert.equal(byRef(second, "R20"), undefined);
});

test("bomCompareDelta: positions a BOM lost, gained or carries another part on, and every position with another result", () => {
  const delta = bomCompareDelta(first, second);
  assert.deepEqual(delta.own.gone, ["R20"]);
  assert.deepEqual(delta.own.added, ["C8"]);
  assert.deepEqual(delta.own.swapped, [{ ref: "R4", before: "OWN-R-0002 RES FILM 0 ohm 1/16W 0402 5%", after: "OWN-R-0005 RES FILM 10 ohm 1/16W 0402 1%" }]);
  assert.deepEqual(delta.nv, { gone: [], added: [], swapped: [] }, "the NV file did not change");
  assert.deepEqual(delta.turned, [
    { ref: "C8", before: "none", after: "ownOnly" },
    { ref: "R4", before: "same", after: "spec" },
    { ref: "R20", before: "ownOnly", after: "none" },
  ]);
  assert.equal(delta.same, false);
  assert.deepEqual([...delta.touched.keys()].sort(), ["C8", "R4"], "only positions of the newer comparison are marked");
  assert.equal(delta.touched.get("C8"), "我的 BOM 這次才有這個位號");
  assert.equal(delta.touched.get("R4"), "我的料換了，上次是 OWN-R-0002 RES FILM 0 ohm 1/16W 0402 5%；上次的結果是「相同」");
});

test("bomCompareDeltaSummary: which file is new and what that did; a new file that changes nothing says so", () => {
  const delta = bomCompareDelta(first, second);
  assert.equal(bomCompareDeltaSummary(delta, { own: true, nv: false }), "換了我的 BOM：我的 BOM 少了 1 個位號、多了 1 個位號、1 個位號換了料；比對結果變了的位號 1 個。");
  const nothing = bomCompareDelta(second, second);
  assert.equal(nothing.same, true);
  assert.equal(bomCompareDeltaSummary(nothing, { own: true, nv: false }), "換了我的 BOM，但每個位號的料和比對結果都和上次一樣。");
  assert.equal(bomCompareDeltaSummary(nothing, { own: false, nv: false }), "兩份檔案和上次一樣，每個位號的料和比對結果都和上次一樣。");
  // Only positions dropped: the rest is said to be unchanged.
  const dropped = bomCompareDelta(first, snapshot(ownBom(CAPS, RES, ZERO, LDO)));
  assert.equal(bomCompareDeltaSummary(dropped, { own: true, nv: false }), "換了我的 BOM：我的 BOM 少了 1 個位號，其餘位號的料都沒變；比對結果沒有位號變。");
  // A new NV file that changes nothing on its side while mine did.
  assert.equal(bomCompareDeltaSummary(dropped, { own: true, nv: true }), "兩份檔案都換了：我的 BOM 少了 1 個位號，其餘位號的料都沒變；NV 的 BOM 每個位號的料都沒變；比對結果沒有位號變。");
});

test("bomCompareDeltaLines and the export rows: every position behind the sentence", () => {
  const delta = bomCompareDelta(first, second);
  assert.deepEqual(bomCompareDeltaLines(delta), [
    { key: "own-gone", label: "我的 BOM 少了的位號", total: 1, groups: [{ refs: ["R20"], text: "上次：只有我有" }] },
    { key: "own-added", label: "我的 BOM 多了的位號", total: 1, groups: [{ refs: ["C8"], text: "這次：只有我有" }] },
    { key: "own-swapped", label: "我的 BOM 換了料的位號", total: 1, groups: [{ refs: ["R4"], text: "OWN-R-0002 RES FILM 0 ohm 1/16W 0402 5% → OWN-R-0005 RES FILM 10 ohm 1/16W 0402 1%" }] },
    { key: "turned", label: "比對結果變了的位號", total: 1, groups: [{ refs: ["R4"], text: "相同 → 規格不同" }] },
  ], "positions that left or arrived are counted there, not again under results");
  assert.deepEqual(bomCompareDeltaExportRows(delta), [
    ["R20", "我的 BOM 少了的位號", "上次：只有我有"],
    ["C8", "我的 BOM 多了的位號", "這次：只有我有"],
    ["R4", "我的 BOM 換了料的位號", "OWN-R-0002 RES FILM 0 ohm 1/16W 0402 5% → OWN-R-0005 RES FILM 10 ohm 1/16W 0402 1%"],
    ["R4", "比對結果變了的位號", "相同 → 規格不同"],
  ]);
  assert.deepEqual(bomCompareDeltaLines(bomCompareDelta(second, second)), []);
});

test("bomCompareSince: since which comparison every group has been there exactly so, counting back without a gap", () => {
  const keys = snap => new Set(snap.result.rows.map(bomCompareMarkKey));
  const zeroth = snapshot(ownBom(RES, ZERO, LDO));
  const since = bomCompareSince(second.result.rows.map(bomCompareMarkKey), [{ number: 2, keys: keys(first) }, { number: 1, keys: keys(zeroth) }]);
  const at = ref => since.get(bomCompareMarkKey(byRef(second, ref)));
  assert.equal(at("R1"), 1, "there in both comparisons before");
  assert.equal(at("U1"), 1);
  assert.equal(at("C1"), 2, "the first comparison did not have the caps: since the second");
  assert.equal(at("R4"), undefined, "another part now: new this time");
  assert.equal(at("C8"), undefined, "a new position: new this time");
  // A group that was there two comparisons ago but not in the one before counts as new.
  const gap = bomCompareSince(keys(first), [{ number: 2, keys: keys(second) }, { number: 1, keys: keys(first) }]);
  assert.equal(gap.get(bomCompareMarkKey(byRef(first, "R4"))), undefined);
  assert.equal(gap.get(bomCompareMarkKey(byRef(first, "R1"))), 1);
  assert.deepEqual([...bomCompareSince(["a", "b"], [])], [], "nothing before: nothing marked");
});

test("bomCompareRowChange: why a group is new, or what changed in the group itself", () => {
  const delta = bomCompareDelta(first, second);
  assert.equal(bomCompareRowChange(byRef(second, "R4"), delta), "R4：我的料換了，上次是 OWN-R-0002 RES FILM 0 ohm 1/16W 0402 5%；上次的結果是「相同」");
  assert.equal(bomCompareRowChange(byRef(second, "C8"), delta), "C8：我的 BOM 這次才有這個位號");
  // Same part numbers on every position, only the name of my line is written differently: the group is not the same one.
  const renamed = snapshot(ownBom(ownLines(["C1", "C2", "C3", "C4"], "OWN-C-0001", "MLCC 0.1UF/16V(0402) X7R 10% LF"), RES, ZERO, LDO));
  const quiet = bomCompareDelta(snapshot(ownBom(CAPS, RES, ZERO, LDO)), renamed);
  assert.equal(quiet.touched.size, 0);
  assert.notEqual(bomCompareMarkKey(byRef(renamed, "C1")), bomCompareMarkKey(byRef(first, "C1")));
  assert.equal(bomCompareRowChange(byRef(renamed, "C1"), quiet), "位號和料號都和上次一樣；是品名、NV 描述、差在哪，或哪些位號分在同一組和上次不同");
  // Many positions with one reason are shortened.
  const many = ownLines(Array.from({ length: 9 }, (_, index) => `C${20 + index}`), "OWN-C-0001", "MLCC 0.1UF/16V(0402) X7R 10%");
  const grown = snapshot(ownBom(CAPS, RES, ZERO, LDO, many));
  const text = bomCompareRowChange(byRef(grown, "C20"), bomCompareDelta(first, grown));
  assert.equal(text, "C20、C21、C22、C23、C24、C25 等 9 個：我的 BOM 這次才有這個位號");
});
