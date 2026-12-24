import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const groups = () => loader()("src/components/circuit-changes/circuitPdfMarkGroups.ts");
const tags = () => loader()("src/components/circuit-changes/circuitPdfMarkTags.ts");
const mark = (id, x, y, width = 0.01, height = 0.01) => ({ id, rect: { x, y, width, height } });
const plain = value => JSON.parse(JSON.stringify(value));

const of = (part, ...marks) => marks.map(item => ({ ...item, part }));
const ids = list => plain(list).map(group => group.id);

test("boxes of one part are one box holding them all; zooming in pulls them apart again", () => {
  // Owner 2026-12-02: 「如果同一個地方同一個元件上面的有問題的地方被框的太多你就給我框一個大的，然後把所有內容貼進去就好」.
  const k = groups();
  // Three pins of one part, 0.2 % of the page apart: their drawn boxes touch on a whole-page view.
  const onOnePart = [...of("U1", mark("F1", 0.30, 0.30), mark("F2", 0.312, 0.30), mark("F3", 0.324, 0.30)), ...of("U1", mark("F9", 0.7, 0.7))];
  const atFit = plain(k.groupCircuitMarks(onOnePart, 1200, 800));
  assert.deepEqual(atFit.map(group => group.id), ["group:F1+F2+F3", "F9"]);
  assert.deepEqual(atFit[0].members.map(member => member.id), ["F1", "F2", "F3"]);
  // The box goes round all of them, and says which part it is; a mark alone says nothing more than itself.
  assert.ok(Math.abs(atFit[0].rect.x - 0.30) < 1e-9 && Math.abs(atFit[0].rect.x + atFit[0].rect.width - 0.334) < 1e-9 && Math.abs(atFit[0].rect.y + atFit[0].rect.height - 0.31) < 1e-9, JSON.stringify(atFit[0].rect));
  assert.equal(atFit[0].part, "U1");
  assert.equal("part" in atFit[1], false);
  // At 1200 % the same boxes are far apart on screen: each its own again. Boxes of the part that overlap on the page stay one.
  assert.deepEqual(ids(k.groupCircuitMarks(onOnePart, 14400, 9600)), ["F1", "F2", "F3", "F9"]);
  assert.deepEqual(ids(k.groupCircuitMarks(of("U1", mark("F1", 0.3, 0.3), mark("F2", 0.305, 0.305)), 14400, 9600)), ["group:F1+F2"]);
  // Chained neighbours of the part join; a part as large as a third of the sheet is not one box (its far pins are another).
  assert.deepEqual(ids(k.groupCircuitMarks(of("J1", mark("A", 0.1, 0.1), mark("B", 0.112, 0.1), mark("C", 0.124, 0.1)), 1200, 800)), ["group:A+B+C"]);
  const tall = of("J1", ...Array.from({ length: 40 }, (_, row) => mark(`P${row + 1}`, 0.5, 0.1 + row * 0.012)));
  const column = plain(k.groupCircuitMarks(tall, 1200, 800));
  assert.ok(column.length > 1 && column.every(group => group.rect.height <= 0.3 + 1e-9), JSON.stringify(column.map(group => group.rect.height)));
  assert.deepEqual(plain(k.groupCircuitMarks([], 1200, 800)), []);
});

test("boxes of different parts stay apart however close they are, and so does a box about a line or a word", () => {
  // Owner 2026-12-24: 「改成只合併同一顆零件的」. Until then every box that touched another was joined: on the real boards
  // 91 of 108 such outlines went round different parts, up to 13 findings and 29 % of the sheet across in one.
  const k = groups();
  // Three resistors in a row, a line name and a word beside them: the same places as the three pins above.
  const row = [...of("R1", mark("F1", 0.30, 0.30)), ...of("R2", mark("F2", 0.312, 0.30)), ...of("R3", mark("F3", 0.324, 0.30)), mark("F4", 0.336, 0.30), mark("F5", 0.348, 0.30)];
  for (const width of [390, 1200, 14400]) assert.deepEqual(ids(k.groupCircuitMarks(row, width, width / 1.5)), ["F1", "F2", "F3", "F4", "F5"], `at ${width} px`);
  // Two parts side by side, each boxed with the words beside it: the boxes cover each other by more than half (0.58 on a
  // real renumbered sheet) and are still two parts.
  const sideBySide = [...of("R10", mark("F1", 0.400, 0.50, 0.055, 0.032)), ...of("R11", mark("F2", 0.4146, 0.50, 0.055, 0.032))];
  assert.deepEqual(ids(k.groupCircuitMarks(sideBySide, 1200, 800)), ["F1", "F2"]);
  // A finding of no part between two findings of one part is no bridge, and is not taken in.
  const between = [...of("U2", mark("F1", 0.30, 0.30)), mark("F2", 0.312, 0.30), ...of("U2", mark("F3", 0.324, 0.30))];
  assert.deepEqual(ids(k.groupCircuitMarks(between, 1200, 800)), ["F1", "F2", "F3"]);
  // A part renumbered on the other drawing is asked about by the name this drawing gives it: here both findings are R6.
  assert.deepEqual(ids(k.groupCircuitMarks(of("R6", mark("F1", 0.30, 0.30), mark("F2", 0.305, 0.30)), 1200, 800)), ["group:F1+F2"]);
  // A small box inside a large one of something else stays its own (the panel draws the smaller one on top).
  assert.deepEqual(ids(k.groupCircuitMarks([...of("J1", mark("F1", 0.1, 0.1, 0.2, 0.25)), mark("F2", 0.15, 0.2)], 1200, 800)), ["F1", "F2"]);
});

test("two boxes on the very same spot are one at any zoom, whatever they are about", () => {
  // The one underneath could not be clicked: two findings about one word, or a not-fitted mark printed between two parts
  // and listed for both (a real sheet: two parts, one box).
  const k = groups();
  const word = [mark("F1", 0.30, 0.30, 0.04, 0.01), mark("F2", 0.30, 0.30, 0.04, 0.01)];
  for (const width of [390, 1200, 14400]) assert.deepEqual(ids(k.groupCircuitMarks(word, width, width / 1.5)), ["group:F1+F2"], `at ${width} px`);
  const sharedMark = plain(k.groupCircuitMarks([...of("R1", mark("F1", 0.5, 0.5, 0.014, 0.01)), ...of("C1", mark("F2", 0.5, 0.5, 0.014, 0.01))], 14400, 9600));
  assert.deepEqual(sharedMark.map(group => group.id), ["group:F1+F2"]);
  assert.equal("part" in sharedMark[0], false, "two parts: the box names neither");
  // Nearly the same box (one drawn a little wider round the same word) is the same spot; half over each other is not.
  assert.deepEqual(ids(k.groupCircuitMarks([mark("F1", 0.300, 0.30, 0.040, 0.010), mark("F2", 0.2995, 0.2998, 0.041, 0.0104)], 14400, 9600)), ["group:F1+F2"]);
  assert.deepEqual(ids(k.groupCircuitMarks([mark("F1", 0.30, 0.30, 0.04, 0.01), mark("F2", 0.32, 0.30, 0.04, 0.01)], 1200, 800)), ["F1", "F2"]);
  // Whatever its size: two findings boxing the same half sheet are one box, and nothing around them is taken in.
  const halfSheet = [mark("G1", 0.1, 0.1, 0.5, 0.4), mark("G2", 0.1, 0.1, 0.5, 0.4), ...of("U1", mark("F4", 0.2, 0.2), mark("F5", 0.205, 0.2)), mark("F6", 0.21, 0.2)];
  assert.deepEqual(ids(k.groupCircuitMarks(halfSheet, 1200, 800)), ["group:G1+G2", "group:F4+F5", "F6"]);
  // A point marked twice is one spot too.
  assert.deepEqual(ids(k.groupCircuitMarks([mark("F1", 0.3, 0.3, 0, 0), mark("F2", 0.3, 0.3, 0, 0)], 1200, 800)), ["group:F1+F2"]);
  // The same spot joins what it touches of its own part: the part's other finding, and the word boxed where it stands.
  const mixed = plain(k.groupCircuitMarks([...of("U3", mark("F1", 0.30, 0.30), mark("F2", 0.312, 0.30)), mark("F3", 0.312, 0.30)], 1200, 800));
  assert.deepEqual(mixed.map(group => group.id), ["group:F1+F2+F3"]);
  assert.equal("part" in mixed[0], false, "one of them is about no part");
});

test("a tag with Chinese words is measured wide enough to be placed clear of its neighbours", () => {
  const k = tags();
  assert.equal(k.circuitMarkTagWidth("F12"), 33);
  assert.ok(k.circuitMarkTagWidth("!F3 等 4 項") >= 10 + 7.5 * 4 + 12 * 2 + 3.5 * 3, "two Chinese characters count about 12 px each");
});
