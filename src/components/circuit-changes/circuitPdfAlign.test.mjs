import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const align = loader()("src/components/circuit-changes/circuitPdfAlign.ts");
const plain = value => JSON.parse(JSON.stringify(value));

// A synthetic schematic: every sheet carries the same title block and grid letters, plus its own title, nets and parts.
const block = ["NVIDIA", "CORPORATION", "SIZE", "REV", "B00", "DATE", "SHEET", "OF", "A", "B", "C", "D", "1", "2", "3", "4"];
const sheet = (name, extra = []) => [...block, `${name}_TITLE`, `${name}_NET1`, `${name}_NET2`, `${name}_NET3`, `R${name}01`, `C${name}02`, ...extra];
const names = Array.from({ length: 20 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
const doc = list => list.map(entry => align.circuitPdfPageTokens(Array.isArray(entry) ? entry : sheet(entry)));

test("words are upper-cased once per page and punctuation-only marks are dropped", () => {
  assert.deepEqual(plain(align.circuitPdfPageTokens(["r101  R101 -", "P12V_EN ／ (x)"])), ["R101", "P12V_EN", "(X)"]);
});

test("identical versions keep the same page numbers", () => {
  assert.deepEqual(plain(align.alignCircuitPdfPages(doc(names), doc(names))), names.map((_, index) => index + 1));
});

test("an inserted sheet shifts every later page and is reported as a sheet only the new version has", () => {
  const work = [...names.slice(0, 7), "NEW", ...names.slice(7)];
  const map = align.alignCircuitPdfPages(doc(names), doc(work));
  assert.deepEqual(plain(map), [1, 2, 3, 4, 5, 6, 7, null, ...names.slice(7).map((_, index) => index + 8)]);
  assert.deepEqual(plain(align.circuitAlignOffsets(map)).slice(5, 10), [0, 0, null, -1, -1]);
});

test("a removed sheet shifts later pages the other way", () => {
  const work = [...names.slice(0, 4), ...names.slice(5)];
  assert.deepEqual(plain(align.alignCircuitPdfPages(doc(names), doc(work))), [1, 2, 3, 4, ...names.slice(5).map((_, index) => index + 6)]);
});

test("a wholly redrawn sheet needs confirmation; readable repeated sheets retain their own matches", () => {
  const work = [...names];
  work[9] = sheet("REDRAWN"); // nothing of S10 is left on the page except the title block
  const map = align.alignCircuitPdfPages(doc(names), doc(work));
  assert.equal(map[9], null);
  // Repeated sheets that differ only in one connector name still pair in order.
  const repeated = ["P1", "P2", "P3", "P4"].map(name => [...block, "CONN_HD", "CONNECTOR", "SSD0", "SSD1", `${name}_ONLY`]);
  const base = doc([...names.slice(0, 3), ...repeated, ...names.slice(3, 8)]);
  const shifted = doc([...names.slice(0, 3), "INSERTED", ...repeated, ...names.slice(3, 8)]);
  assert.deepEqual(plain(align.alignCircuitPdfPages(base, shifted)).slice(3, 8), [null, 4, 5, 6, 7]);
});

test("without readable text nothing is guessed", () => {
  const blank = Array.from({ length: 6 }, () => []);
  assert.equal(align.alignCircuitPdfPages(blank, doc(names.slice(0, 6))), null);
  assert.equal(align.alignCircuitPdfPages([], []), null);
  // Two unrelated drawings: too few pages match, so a person must supply the counterpart.
  const other = Array.from({ length: 20 }, (_, index) => [`X${index}A`, `X${index}B`, `X${index}C`, `X${index}D`]);
  assert.equal(align.alignCircuitPdfPages(doc(names), doc(other)), null);
});

test("pins hold from their page until the next pin or the next change of the automatic step", () => {
  const auto = [0, 0, 0, 0, 0, -1, -1, -1, null, -1];
  const at = (page, pins = []) => plain(align.resolveCircuitComparePage(page, 30, auto, pins));
  assert.deepEqual(at(3), { page: 3, offset: 0, source: "same" });
  assert.deepEqual(at(7), { page: 6, offset: -1, source: "auto" });
  assert.deepEqual(at(9), { page: 0, offset: null, source: "unmatched" });
  const pins = align.setCircuitAlignPin([], 2, 3);
  assert.deepEqual(at(1, pins), { page: 1, offset: 0, source: "same" }, "pages before a pin are not moved");
  assert.deepEqual(at(4, pins), { page: 7, offset: 3, source: "pin" });
  assert.deepEqual(at(6, pins), { page: 5, offset: -1, source: "auto" }, "the automatic step change after the pin takes over");
  // Without automatic offsets a pin holds to the end; the page beyond the baseline is 0, never clamped.
  assert.deepEqual(plain(align.resolveCircuitComparePage(29, 30, null, pins)), { page: 0, offset: 3, source: "pin" });
  assert.deepEqual(plain(align.resolveCircuitComparePage(12, 30, null, pins)), { page: 15, offset: 3, source: "pin" });
  assert.deepEqual(plain(align.clearCircuitAlignPin(pins, 12)), []);
});

test("pins replace each other per page, survive storage and turn around when the versions swap", () => {
  let pins = align.setCircuitAlignPin([], 7, -2);
  pins = align.setCircuitAlignPin(pins, 3, 1);
  pins = align.setCircuitAlignPin(pins, 7, -1);
  assert.deepEqual(plain(pins), [{ from: 3, offset: 1 }, { from: 7, offset: -1 }]);
  assert.deepEqual(plain(align.invertCircuitAlignPins(pins)), [{ from: 4, offset: -1 }, { from: 6, offset: 1 }]);
  assert.deepEqual(plain(align.normalizeCircuitAlignPins([{ from: 2, offset: 1 }, { from: 0, offset: 1 }, { from: 2.5, offset: 1 }, null, { from: 5, offset: "x" }, { from: 2, offset: 4 }])), [{ from: 2, offset: 4 }]);
  assert.deepEqual(plain(align.normalizeCircuitAlignPins("broken")), []);
});

test("page words are read one page at a time and reading stops when asked", async () => {
  const pdf = { numPages: 3, getPage: async page => ({ getTextContent: async () => ({ items: [{ str: `sheet ${page}` }, { str: "R10" }, {}] }) }) };
  assert.deepEqual(plain(await align.readCircuitPdfPageTokens(pdf, new AbortController().signal)), [["SHEET", "1", "R10"], ["SHEET", "2", "R10"], ["SHEET", "3", "R10"]]);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(align.readCircuitPdfPageTokens(pdf, controller.signal), /aborted/);
});

test("374 baseline sheets map to their content across a 185-sheet redraw with moves and unreadable or duplicate pages", () => {
  const original = Array.from({ length: 374 }, (_, i) => `AREA_${i + 1}`);
  const selected = original.filter((_, i) => i % 2 === 1).slice(0, 185);
  [selected[120], selected[1]] = [selected[1], selected[120]];
  const base = doc(original), work = doc(selected);
  base[200] = base[201]; // identical text on two candidates
  work[70] = []; // no text; positional guesses would recall an unrelated result
  const map = plain(align.alignCircuitPdfPages(base, work));
  assert.equal(map.length, 185);
  assert.deepEqual(map, selected.map((id, i) => i === 70 || id === original[201] ? null : original.indexOf(id) + 1));
  const unpaired = align.unpairedCircuitBaselinePages(374, map);
  assert.equal(unpaired.length, 191);
  assert.ok(unpaired.includes(201) && unpaired.includes(202));
  assert.deepEqual(plain(align.resolveCircuitComparePage(12, 374, null, [])), { page: 0, offset: null, source: "unmatched" });
});

test("one unreadable page does not erase usable text from the rest of the document", async () => {
  const pdf = { numPages: 3, getPage: async n => ({ getTextContent: async () => {
    if (n === 2) throw new Error("broken text stream");
    return { items: [{str: `PART_${n}`}] };
  } }) };
  assert.deepEqual(plain(await align.readCircuitPdfPageTokens(pdf, new AbortController().signal)), [["PART_1"], [], ["PART_3"]]);
});

test("common page furniture and a lone page number do not match unrelated drawings", () => {
  const shared = ["BOARD", "REV", "COMPANY", "CONFIDENTIAL", "DRAWING"];
  const a = Array.from({length: 30}, (_, i) => [...shared, String(i + 1), `PART_${i}`]);
  const b = Array.from({length: 15}, (_, i) => [...shared, String(i + 1), `UNRELATED_${i}`]);
  assert.equal(align.alignCircuitPdfPages(a, b), null);
});

test("manual mappings reserve baseline sheets and equally explicit conflicts stay unmatched", () => {
  const auto = [0, 0, 0, null, 0, 0]; // a section boundary limits the pin
  const exact = align.resolveCircuitPagePairs(6, 6, auto, [{ from: 2, offset: -1 }]);
  assert.deepEqual(plain(exact.map(pair => pair.page)), [0, 1, 2, 0, 5, 6]);
  assert.deepEqual(plain(exact[0]), { page: 0, offset: null, source: "unmatched", conflict: true });
  const colliding = align.resolveCircuitPagePairs(6, 6, auto, [{from: 2, offset: 2}, {from: 3, offset: 1}]);
  assert.equal(colliding[1].page, 0); assert.equal(colliding[2].page, 0);
  assert.ok(colliding[1].conflict && colliding[2].conflict);
  for (const result of [exact, colliding]) {
    const matched = result.map(row => row.page).filter(Boolean);
    assert.equal(new Set(matched).size, matched.length);
    assert.equal(matched.length + result.filter(row => !row.page).length, 6);
    assert.equal(matched.length + align.unpairedCircuitBaselinePages(6, matched).length, 6);
  }
});

test("grid or ball coordinates alone cannot pair two sheets", () => {
  const base = [["F2", "F3", "F12"], ["F5", "F6", "F3"], ["POWER", "RAIL", "SWITCH"]],
    work = [["F6", "F5", "F3"], ["POWER", "RAIL", "SWITCH"]];
  assert.deepEqual(plain(align.alignCircuitPdfPages(base, work)), [null, 3]);
});

test("a shared sub-block does not claim a whole page in place of a competing drawing", () => {
  const block = ["CPLD", "CONTROLS", "SEQUENCE"];
  const big = [...block, "ENABLE", "POWER_SENSE", "STANDBY", ...Array.from({length: 48}, (_, i) => `A_NET_${i}`)];
  const base = [big, [...block, "OVERT"], ["ARBITER", "BUFFER1", "RX_A"]];
  const work = [[...block, "ENABLE", "POWER_SENSE", "STANDBY", "REDRAW_LABEL"], ["ARBITER", "BUFFER1", "RX_A"]];
  assert.notEqual(align.alignCircuitPdfPages(base, work)[0], 2);
});
