import assert from "node:assert/strict";
import test from "node:test";
import {
  BOM_COMPARE_NOTE_LIMIT, BOM_COMPARE_REVIEW_FILTERS, BOM_COMPARE_REVIEW_KEY, bomCompareMarkKey, bomCompareMarkOf, countBomCompareReview,
  filterBomCompareByReview, newestBomCompareMarks, normalizeBomCompareMarks, readBomCompareMarks, setBomCompareMark, writeBomCompareMarks,
} from "./bomCompareReview.ts";

// 2026-12-05: 「最後面新增一欄看過後讓我打勾代表這些沒問題，並且讓我能可以留言的功能」.
const row = (overrides = {}) => ({
  id: "g1", verdict: "spec", refs: ["C5"], differences: [], compared: ["容值"], mpn: "", summary: "容值：我 1 µF，NV 100 nF",
  own: { partNumber: "OWN-C-0002", name: "MLCC 1UF/16V(0402) X5R 10%" }, nv: { partNumber: "NV-100002", description: "CHIP CAP C 0.1U 16V K0402 X7R", sources: [] },
  ...overrides,
});
const NOW = new Date("2026-12-05T03:00:00.000Z");

/** A stand-in for the browser's store, put in place for one test and taken away after it. */
function withStore(initial, run) {
  const kept = new Map(Object.entries(initial));
  const store = { getItem: key => kept.has(key) ? kept.get(key) : null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: key => { kept.delete(key); } };
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  try { return run(kept); }
  finally { if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage; }
}

test("the key of a group: the same content gives the same key, whatever its place in the list", () => {
  const key = bomCompareMarkKey(row());
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.equal(bomCompareMarkKey(row({ id: "another-id" })), key, "the row id changes from run to run; the content does not");
  assert.equal(bomCompareMarkKey(row({ refs: ["C5"], compared: ["容值", "耐壓"] })), key);
  assert.equal(bomCompareMarkKey(row({ refs: ["C6", "C5"] })), bomCompareMarkKey(row({ refs: ["C5", "C6"] })), "the order of the references does not matter");
});

test("the key of a group: anything the user was looking at when ticking changes it", () => {
  const key = bomCompareMarkKey(row());
  const changed = {
    verdict: row({ verdict: "mpn" }),
    "one more reference": row({ refs: ["C5", "C6"] }),
    "another reference": row({ refs: ["C7"] }),
    "what differs": row({ summary: "容值：我 1 µF，NV 220 nF" }),
    "own part number": row({ own: { partNumber: "OWN-C-0009", name: "MLCC 1UF/16V(0402) X5R 10%" } }),
    "own name": row({ own: { partNumber: "OWN-C-0002", name: "MLCC 1UF/25V(0402) X5R 10%" } }),
    "NV part number": row({ nv: { partNumber: "NV-100009", description: "CHIP CAP C 0.1U 16V K0402 X7R", sources: [] } }),
    "NV description": row({ nv: { partNumber: "NV-100002", description: "CHIP CAP C 0.22U 16V K0402 X7R", sources: [] } }),
    "no NV side": row({ nv: undefined }),
  };
  const keys = new Set([key]);
  for (const [what, other] of Object.entries(changed)) {
    const next = bomCompareMarkKey(other);
    assert.notEqual(next, key, `${what} changed: an old tick must not be carried onto it`);
    keys.add(next);
  }
  assert.equal(keys.size, Object.keys(changed).length + 1, "and they do not collide with each other");
});

test("the key is a short fingerprint, however big the group is", () => {
  const big = row({ refs: Array.from({ length: 400 }, (_, index) => `C${index + 1}`), summary: "容值、尺寸、耐壓、介質、誤差相同".repeat(20) });
  assert.match(bomCompareMarkKey(big), /^[0-9a-f]{16}$/);
  assert.match(bomCompareMarkKey(row({ own: undefined, nv: undefined, refs: [], summary: "" })), /^[0-9a-f]{16}$/, "an empty group still has one");
});

test("setBomCompareMark: a tick, a note, both; nothing left is no mark", () => {
  const key = bomCompareMarkKey(row());
  const ticked = setBomCompareMark({}, key, { ok: true }, NOW);
  assert.deepEqual(ticked, { [key]: { ok: true, note: "", at: "2026-12-05T03:00:00.000Z" } });
  const noted = setBomCompareMark(ticked, key, { note: "已和 NV 確認" }, NOW);
  assert.deepEqual(noted[key], { ok: true, note: "已和 NV 確認", at: "2026-12-05T03:00:00.000Z" }, "the tick stays when a note is added");
  const unticked = setBomCompareMark(noted, key, { ok: false }, NOW);
  assert.deepEqual(unticked[key], { ok: false, note: "已和 NV 確認", at: "2026-12-05T03:00:00.000Z" }, "the note stays when the tick is taken off");
  assert.deepEqual(setBomCompareMark(unticked, key, { note: "" }, NOW), {}, "no tick and no note: the mark is removed");
  assert.deepEqual(setBomCompareMark(ticked, key, { ok: false }, NOW), {});
  assert.deepEqual(setBomCompareMark({}, key, { note: "   " }, NOW), {}, "spaces alone are not a note");
  assert.deepEqual(ticked, { [key]: { ok: true, note: "", at: "2026-12-05T03:00:00.000Z" } }, "the map handed in is never changed in place");
});

test("setBomCompareMark: the same map comes back when nothing changed, a long note is cut at the limit", () => {
  const key = bomCompareMarkKey(row());
  const marks = setBomCompareMark({}, key, { ok: true, note: "一樣" }, NOW);
  assert.equal(setBomCompareMark(marks, key, { ok: true }, new Date("2026-12-06T00:00:00.000Z")), marks, "no new object, so the page does not write again");
  assert.equal(setBomCompareMark(marks, key, { note: "一樣" }), marks);
  const long = setBomCompareMark({}, key, { note: "字".repeat(BOM_COMPARE_NOTE_LIMIT + 40) }, NOW);
  assert.equal(long[key].note.length, BOM_COMPARE_NOTE_LIMIT);
  assert.equal(BOM_COMPARE_NOTE_LIMIT, 500);
});

test("the marks of one group never show on another", () => {
  const one = row(), two = row({ id: "g2", refs: ["R5"], summary: "尺寸：我 0402，NV 0603" });
  const marks = setBomCompareMark({}, bomCompareMarkKey(one), { ok: true, note: "看過" }, NOW);
  assert.deepEqual(bomCompareMarkOf(marks, one), { ok: true, note: "看過", at: "2026-12-05T03:00:00.000Z" });
  assert.equal(bomCompareMarkOf(marks, two), undefined);
  assert.equal(bomCompareMarkOf(marks, row({ summary: "容值：我 1 µF，NV 220 nF" })), undefined, "the same group after NV changed it: unticked again");
});

test("filter by review: 還沒打勾, 已打勾, 有留言, and all", () => {
  const rows = [row({ id: "a", refs: ["C1"] }), row({ id: "b", refs: ["C2"] }), row({ id: "c", refs: ["C3"] }), row({ id: "d", refs: ["C4"] })];
  let marks = setBomCompareMark({}, bomCompareMarkKey(rows[0]), { ok: true }, NOW);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[1]), { ok: true, note: "已確認" }, NOW);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[2]), { note: "等回覆" }, NOW);
  const ids = filter => filterBomCompareByReview(rows, marks, filter).map(entry => entry.id);
  assert.deepEqual(ids("all"), ["a", "b", "c", "d"]);
  assert.deepEqual(ids("ok"), ["a", "b"]);
  assert.deepEqual(ids("open"), ["c", "d"], "a note alone is not a tick");
  assert.deepEqual(ids("noted"), ["b", "c"]);
  assert.notEqual(filterBomCompareByReview(rows, marks, "all"), rows, "a new list every time");
  assert.deepEqual(BOM_COMPARE_REVIEW_FILTERS.map(option => [option.key, option.label]), [["open", "還沒打勾"], ["ok", "已打勾"], ["noted", "有留言"]]);
  assert.ok(BOM_COMPARE_REVIEW_FILTERS.every(option => option.hint.length > 6), "each one explains itself on hover");
});

test("how far the review is: over every group and over the ones there are to look at", () => {
  const rows = [row({ id: "a", refs: ["C1"] }), row({ id: "b", refs: ["C2"], verdict: "mpn" }), row({ id: "c", refs: ["C3"], verdict: "same" }), row({ id: "d", refs: ["C4"], verdict: "same" })];
  let marks = setBomCompareMark({}, bomCompareMarkKey(rows[0]), { ok: true, note: "已確認" }, NOW);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[2]), { ok: true }, NOW);
  marks = setBomCompareMark(marks, bomCompareMarkKey(rows[3]), { note: "  " + "等回覆" }, NOW);
  marks = setBomCompareMark(marks, "0000000000000000", { ok: true }, NOW); // a group of an older comparison, not in this one
  assert.deepEqual(countBomCompareReview(rows, marks), { ok: 2, noted: 2, open: 2, okToLook: 1 });
  assert.deepEqual(countBomCompareReview(rows, {}), { ok: 0, noted: 0, open: 4, okToLook: 0 });
  assert.deepEqual(countBomCompareReview([], marks), { ok: 0, noted: 0, open: 0, okToLook: 0 });
});

test("kept on this computer: written under one key, read back, nothing but the key and the user's words", () => {
  withStore({}, kept => {
    const one = row();
    const marks = setBomCompareMark({}, bomCompareMarkKey(one), { ok: true, note: "已和 NV 確認" }, NOW);
    assert.equal(writeBomCompareMarks(marks), true);
    assert.deepEqual([...kept.keys()], [BOM_COMPARE_REVIEW_KEY]);
    assert.equal(BOM_COMPARE_REVIEW_KEY, "bom-compare:review:v1");
    const text = kept.get(BOM_COMPARE_REVIEW_KEY);
    for (const piece of ["C5", "OWN-C-0002", "NV-100002", "MLCC", "CHIP CAP", "µF"]) assert.ok(!text.includes(piece), `the store holds no ${piece}`);
    assert.deepEqual(readBomCompareMarks(), marks);
  });
});

test("reading is forgiving: broken text, another shape or half an entry never breaks the page", () => {
  const good = { ok: true, note: "", at: "2026-12-05T03:00:00.000Z" };
  const cases = [
    ["{not json", {}],
    ["[1,2]", {}],
    ["null", {}],
    ['"text"', {}],
    [JSON.stringify({ a: good, b: { ok: "yes", note: "", at: "x" }, c: { ok: true, note: 3, at: "x" }, d: { ok: true, note: "" }, e: null, f: 7 }), { a: good }],
  ];
  for (const [stored, expected] of cases) withStore({ [BOM_COMPARE_REVIEW_KEY]: stored }, () => assert.deepEqual(readBomCompareMarks(), expected, stored));
  withStore({}, () => assert.deepEqual(readBomCompareMarks(), {}, "nothing kept yet"));
});

test("a browser that will not keep data says so instead of throwing", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const refuse = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); } };
  Object.defineProperty(globalThis, "localStorage", { value: refuse, configurable: true, writable: true });
  try {
    assert.equal(writeBomCompareMarks({ a: { ok: true, note: "", at: "2026-12-05T03:00:00.000Z" } }), false);
    assert.deepEqual(readBomCompareMarks(), {});
  } finally { if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage; }
  Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true, writable: true });
  try {
    assert.equal(writeBomCompareMarks({}), false, "no store at all");
    assert.deepEqual(readBomCompareMarks(), {});
  } finally { if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage; }
});

test("a very long history keeps the newest marks", () => {
  withStore({}, () => {
    const marks = {};
    for (let index = 0; index < 4100; index++) marks[`k${index}`] = { ok: true, note: "", at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString() };
    assert.equal(writeBomCompareMarks(marks), true);
    const kept = readBomCompareMarks();
    assert.equal(Object.keys(kept).length, 4000);
    assert.ok(kept.k4099 && kept.k100, "the newest stay");
    assert.ok(!kept.k0 && !kept.k99, "the oldest go first");
  });
});

test("setBomCompareMark stores who made the mark only when it is given", () => {
  const withBy = setBomCompareMark({}, "k1", { ok: true }, NOW, "Operator 9");
  assert.deepEqual(withBy.k1, { ok: true, note: "", at: "2026-12-05T03:00:00.000Z", by: "Operator 9" });
  assert.ok(!("by" in setBomCompareMark({}, "k1", { ok: true }, NOW).k1), "no by key without a person");
  assert.ok(!("by" in setBomCompareMark({}, "k1", { ok: true }, NOW, "").k1), "an empty person is no person");
  const changed = setBomCompareMark(withBy, "k1", { note: "已確認" }, NOW, "Operator 7");
  assert.equal(changed.k1.by, "Operator 7", "the last person to change it");
});

test("normalizeBomCompareMarks keeps marks with or without a person and drops the rest", () => {
  const plain = { ok: true, note: "", at: "2026-12-05T03:00:00.000Z" };
  const named = { ok: false, note: "等回覆", at: "2026-12-05T04:00:00.000Z", by: "Operator 7" };
  assert.deepEqual(normalizeBomCompareMarks({
    a: plain, b: named, c: { ...plain, by: 3 }, d: { ...plain, by: null }, e: { ok: true, at: "x" }, f: { note: "", at: "x" }, g: { ok: true, note: "" }, h: null, i: "x",
  }), { a: plain, b: named });
  for (const junk of [[plain], null, undefined, "text", 3]) assert.deepEqual(normalizeBomCompareMarks(junk), {}, JSON.stringify(junk));
});

test("newestBomCompareMarks keeps the n newest by time", () => {
  const at = minute => ({ ok: true, note: "", at: `2026-12-05T03:0${minute}:00.000Z` });
  const marks = { old: at(1), newest: at(5), middle: at(3), older: at(2) };
  assert.deepEqual(newestBomCompareMarks(marks, 2), { newest: at(5), middle: at(3) });
  assert.deepEqual(newestBomCompareMarks(marks, 10), marks);
  assert.deepEqual(newestBomCompareMarks({}, 2), {});
});
