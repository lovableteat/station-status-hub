import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const groups = () => loader()("src/components/circuit-changes/circuitPdfMarkGroups.ts");
const tags = () => loader()("src/components/circuit-changes/circuitPdfMarkTags.ts");
const mark = (id, x, y, width = 0.01, height = 0.01) => ({ id, rect: { x, y, width, height } });
const plain = value => JSON.parse(JSON.stringify(value));

test("boxes of one place are one box holding them all; boxes apart stay apart; zooming in pulls them apart again", () => {
  // Owner 2026-12-02: 「如果同一個地方同一個元件上面的有問題的地方被框的太多你就給我框一個大的，然後把所有內容貼進去就好」.
  const k = groups();
  // Three pins of one part, 0.2 % of the page apart: their drawn boxes touch on a whole-page view.
  const onOnePart = [mark("F1", 0.30, 0.30), mark("F2", 0.312, 0.30), mark("F3", 0.324, 0.30), mark("F9", 0.7, 0.7)];
  const atFit = plain(k.groupCircuitMarks(onOnePart, 1200, 800));
  assert.deepEqual(atFit.map(group => group.id), ["group:F1+F2+F3", "F9"]);
  assert.deepEqual(atFit[0].members.map(member => member.id), ["F1", "F2", "F3"]);
  // The box goes round all of them.
  assert.ok(Math.abs(atFit[0].rect.x - 0.30) < 1e-9 && Math.abs(atFit[0].rect.x + atFit[0].rect.width - 0.334) < 1e-9 && Math.abs(atFit[0].rect.y + atFit[0].rect.height - 0.31) < 1e-9, JSON.stringify(atFit[0].rect));
  // At 1200 % the same boxes are far apart on screen: each its own again. Boxes that overlap on the page stay one.
  assert.deepEqual(plain(k.groupCircuitMarks(onOnePart, 14400, 9600)).map(group => group.id), ["F1", "F2", "F3", "F9"]);
  assert.deepEqual(plain(k.groupCircuitMarks([mark("F1", 0.3, 0.3), mark("F2", 0.305, 0.305)], 14400, 9600)).map(group => group.id), ["group:F1+F2"]);
  // Chained neighbours join; one large drawing difference does not swallow the marks around it.
  const chained = plain(k.groupCircuitMarks([mark("A", 0.1, 0.1), mark("B", 0.112, 0.1), mark("C", 0.124, 0.1)], 1200, 800));
  assert.deepEqual(chained.map(group => group.id), ["group:A+B+C"]);
  const big = plain(k.groupCircuitMarks([mark("G1", 0.1, 0.1, 0.5, 0.4), mark("F4", 0.2, 0.2), mark("F5", 0.205, 0.2)], 1200, 800));
  assert.deepEqual(big.map(group => group.id), ["G1", "group:F4+F5"]);
  assert.deepEqual(plain(k.groupCircuitMarks([], 1200, 800)), []);
});

test("a tag with Chinese words is measured wide enough to be placed clear of its neighbours", () => {
  const k = tags();
  assert.equal(k.circuitMarkTagWidth("F12"), 33);
  assert.ok(k.circuitMarkTagWidth("!F3 等 4 項") >= 10 + 7.5 * 4 + 12 * 2 + 3.5 * 3, "two Chinese characters count about 12 px each");
});
