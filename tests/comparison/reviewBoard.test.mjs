import test from "node:test";
import assert from "node:assert/strict";
import { reviewSession, shortKey, longKey } from "./fixtures/controlReview.mjs";
import { prepareReview, resolveReview, checkedReview, reviewVersions, boardCandidate, ReviewConflict, findTargets } from "../../src/components/comparison/reviewBoard.ts";
import { reviewScope } from "../../src/components/comparison/reviewScope.ts";
import { applyReplyPatches } from "../../src/components/comparison/reviewTools.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { importBackup, exportBackup } from "../../src/components/comparison/backup.ts";
import { drawingSpots, locate, linkedPage } from "../../src/components/comparison/reviewViewer.ts";

const old = () => applyReplyPatches(reviewSession(), { [shortKey]: { disp: "修改", note: "舊回覆" }, [longKey]: { owner: "覆核組" } });
function run(id, hash, refs = ["U1", "J1"]) {
  const session = reviewSession();
  const side = { files: { dsn: { name: "same.dsn", size: 12, sha256: hash.repeat(64) } } };
  session.result.engine051 = { runId: id, refdes: { a: refs, b: refs }, manifest: { a: side, b: side } };
  session.result.rows.forEach((r, i) => { r.fingerprint = "v1:" + String(i).repeat(64); });
  return session;
}
const first = () => ({ ...old(), result: run("first", "a").result });

test("same-name and same-size replacement requires a fresh decision, even with identical labels and tracking keys", () => {
  const prior = first(), incoming = run("next", "b");
  const pending = prepareReview({ ...incoming, replies: prior.replies, history: prior.history }, prior);
  assert.notEqual(pending.id, prior.id);
  assert.ok(pending.reviewState.pending && boardCandidate(prior, pending));
  assert.deepEqual(pending.replies, {});
  assert.deepEqual(pending.history, []);
  assert.throws(() => checkedReview(pending, pending, { [shortKey]: { note: "x" } }, {}), /先選擇/);
  assert.equal(reviewScope(prior, incoming.result).overlapA, 1);
  const continued = resolveReview(pending, pending, prior, prior);
  assert.deepEqual(continued.replies, prior.replies);
  assert.deepEqual(continued.history, prior.history);
  assert.throws(() => resolveReview(continued, pending), /已處理/);
  const modified = applyReplyPatches(prior, { [longKey]: { note: "更新" } });
  assert.throws(() => resolveReview(pending, pending, prior, modified), /已有更新/);
});

test("another board with the same name starts empty and cannot overwrite the first board", () => {
  const prior = first(), incoming = run("other", "f", ["R8"]);
  const pending = prepareReview(incoming, prior);
  assert.equal(reviewScope(prior, incoming.result).overlapB, 0);
  const isolated = resolveReview(pending, pending);
  assert.equal(isolated.reviewState.pending, false);
  assert.deepEqual(isolated.history, []);
  const saved = checkedReview(isolated, isolated, { [shortKey]: { note: "新板" } }, reviewVersions(isolated, [shortKey]));
  assert.equal(saved.replies[shortKey].note, "新板");
  assert.equal(prior.replies[shortKey].note, "舊回覆");
  assert.throws(() => resolveReview(saved, pending, prior, prior), /已處理/);
  assert.throws(() => checkedReview(prior, incoming, {}, {}), /比對已更新/);
});

test("identical inputs carry only matching fingerprints, archive changed statements, retain orphans and history", () => {
  const previous = first(), next = run("rerun", "a");
  const carried = prepareReview(next, previous);
  assert.equal(carried.reviewState.pending, false);
  assert.deepEqual(carried.replies, previous.replies);
  next.result.rows[0].fingerprint = "new";
  next.result.rows.pop();
  const result = prepareReview(next, previous);
  assert.equal(result.replies[shortKey], undefined);
  assert.equal(result.reviewState.changed[shortKey].note, "舊回覆");
  assert.equal(result.replies[longKey].owner, "覆核組");
  assert.deepEqual(result.history, previous.history);
  const legacy = old();
  const pending = prepareReview(next, legacy);
  assert.ok(pending.reviewState.pending);
  assert.equal(resolveReview(pending, pending, legacy, legacy).replies[shortKey], undefined);
});

test("two tabs changing one key conflict, an explicit retry is versioned, unrelated keys merge and a stale batch writes nothing", () => {
  const initial = reviewSession(), base = reviewVersions(initial, [shortKey, longKey]);
  const write = (latest, expected, key, note) => checkedReview(latest, expected, { [key]: { note } }, reviewVersions(expected, [key]));
  const replaced = structuredClone(initial);
  replaced.result.rows.find(row => row.key === shortKey).fingerprint = "replacement";
  assert.throws(() => write(replaced, initial, shortKey, "舊內容"), ReviewConflict);
  const first = write(initial, initial, shortKey, "第一個分頁");
  assert.throws(() => write(first, initial, shortKey, "第二個分頁"), ReviewConflict);
  const peer = write(first, initial, longKey, "不同項目");
  assert.equal(peer.replies[shortKey].note, "第一個分頁");
  const changed = write(peer, first, shortKey, "指定覆蓋");
  assert.throws(() => write(changed, first, shortKey, "過期的覆蓋"), ReviewConflict);
  const undo = write(changed, changed, shortKey, "第一個分頁");
  assert.throws(() => write(undo, first, shortKey, "再次儲存"), ReviewConflict);
  assert.throws(() => checkedReview(first, initial, { [longKey]: { disp: "修改" } }, base), ReviewConflict);
  assert.equal(first.replies[longKey], undefined);
  assert.equal(first.history.length, 1);
});

test("old ZIPs, archived answers and pending locks round-trip through strict snapshot validation", async () => {
  const legacy = old();
  const copy = async s => importBackup(new File([await exportBackup(s)], "test.autocheck.zip"));
  assert.deepEqual(await copy(legacy), legacy);
  const archived = { ...reviewSession(), reviewState: { pending: false, baseName: "TEST", changed: legacy.replies } };
  assert.deepEqual(await copy(archived), archived);
  const pending = { ...archived, reviewState: { ...archived.reviewState, pending: true, changed: {} } };
  assert.deepEqual(await copy(pending), pending);
  for (const state of [{ ...archived.reviewState, pending: true }, { ...archived.reviewState, changed: { bad: {} } },
    { ...pending.reviewState, unexpected: 1 }]) assert.throws(() => parseSessionSnapshot({ ...legacy, reviewState: state }));
});

test("jump uses exact item numbers, single-part priority and explicit candidates, without stripping section letters", () => {
  const rows = [["U1", "J3"], ["U1"], ["U19"], ["U1B"]].map((refdes, k) => ({ key: String(k), refdes }));
  assert.deepEqual(findTargets(rows, " # 2 ").keys, ["1"]);
  assert.deepEqual(findTargets(rows, "22").keys, []);
  assert.deepEqual(findTargets(rows, "u1").keys, ["1", "0"]);
  assert.deepEqual(findTargets(rows, "U").candidates, ["U1", "U19", "U1B"]);
  assert.deepEqual(findTargets(rows, "j").keys, ["0"]);
});

test("viewer links only unique drawing numbers and never guesses a pin from a candidate section", () => {
  const box = [0, 1, 4, 5], pinBox = [1, 2, 2, 3];
  const side = { sheet: { 1: 9 }, sections: { U1: [[1, box, "A"], [1, [10, 2, 12, 8], "B"]] } };
  assert.equal(linkedPage(side, { sheet: { 3: 9 } }, 1), 3);
  assert.equal(linkedPage(side, { sheet: { 1: 9, 3: 9 } }, 1), null);
  for (const st of ["pin", "sec", "cand", "none"]) {
    const raw = { p: 1, box, boxed: true, pin: { st, p: 2, box: pinBox, rd: "U1", sec: "B" } };
    const target = locate(raw, side);
    assert.deepEqual(target.box, ["pin", "sec"].includes(st) ? pinBox : [0, 1, 12, 8]);
    assert.equal(target.whole, st !== "pin");
    const spots = drawingSpots([{ a: raw }, { a: raw }], "a");
    assert.equal(spots.length, 1);
    assert.equal(spots[0].rows.length, 2);
    assert.equal(spots[0].page, st === "pin" ? 2 : 1);
  }
});
