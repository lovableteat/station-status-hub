import test from "node:test";
import assert from "node:assert/strict";
import { reviewSession, shortKey, longKey } from "./fixtures/controlReview.mjs";
import { prepareReview, resolveReview, checkedReview, reviewVersions, boardCandidate, ReviewConflict, findTargets } from "../../src/components/comparison/reviewBoard.ts";
import { reviewScope } from "../../src/components/comparison/reviewScope.ts";
import { applyReplyPatches } from "../../src/components/comparison/reviewTools.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { importBackup, exportBackup } from "../../src/components/comparison/backup.ts";
import { drawingSpots, locate, linkedPage } from "../../src/components/comparison/reviewViewer.ts";

test("review edits retain the actual input method and device through backup without inventing old values", async () => {
  const s = reviewSession();
  const patch = { [shortKey]: { note: "已核對" } };
  const saved = checkedReview(s, s, patch, reviewVersions(s, [shortKey]), "批次填寫");
  const change = saved.history.at(-1);
  assert.equal(change.via, "批次填寫");
  assert.match(change.host, /^瀏覽器-[A-F0-9]{8}$/);
  assert.equal(applyReplyPatches(saved, patch), saved);
  const copy = await importBackup(new File([await exportBackup(saved)], "test.autocheck.zip"));
  assert.deepEqual(copy.history, saved.history);
  const legacy = { ...change };
  delete legacy.via;
  delete legacy.host;
  assert.deepEqual(parseSessionSnapshot({ ...saved, history: [legacy] }).history, [legacy]);
  for (const extra of [{ host: {} }, { via: "a".repeat(65) }]) {
    assert.throws(() => parseSessionSnapshot({ ...saved, history: [{ ...change, ...extra }] }));
  }
});

const old = () => applyReplyPatches(reviewSession(), { [shortKey]: { disp: "修改", note: "舊回覆" }, [longKey]: { owner: "覆核組" } });
function run(id, hash, refs = ["U1", "J1"]) {
  const session = reviewSession();
  const side = { files: { dsn: { name: "same.dsn", size: 12, sha256: hash.repeat(64) } } };
  session.result.engine051 = { runId: id, refdes: { a: refs, b: refs }, manifest: { a: side, b: side } };
  session.result.rows.forEach((r, i) => { r.fingerprint = "v1:" + String(i).repeat(64); });
  return session;
}
test("only an I2C missing-library folder change can carry a reply across differing v1 fingerprints", () => {
  const before = run("A", "a"), after = run("B", "a");
  const detail = "symbol IC9 | ADDR=0\n把 datasheet PDF 放進 datasheets (檔名用料號，例 MP5926GF.pdf)，請核對";
  const old = before.result.rows[0], current = after.result.rows[0];
  Object.assign(old, { rule: "I2C_LIB_MISSING", detail: detail.replace("datasheets", "C:\\my board\\datasheets") });
  Object.assign(current, { rule: old.rule, detail, fingerprint: "v1:" + "e".repeat(64) });
  const answered = applyReplyPatches(before, { [old.key]: { note: "等規格書" } });
  assert.equal(prepareReview(after, answered).replies[old.key].note, "等規格書");
  for (const change of [{ detail: detail.replace("ADDR=0", "ADDR=1") }, { detail: old.detail },
    { pins: ["P9"] }, { fingerprint: "rf1:" + "f".repeat(64) }]) {
    const saved = { ...current };
    Object.assign(current, change);
    assert.equal(reviewScope(answered, after.result).changed, 1);
    Object.assign(current, saved);
  }
});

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
  // This old result has no fingerprints, so its own text decides: the same statement keeps its reply, another one does not.
  assert.equal(resolveReview(pending, pending, legacy, legacy).replies[shortKey].note, "舊回覆");
  const other = structuredClone(legacy);
  other.result.rows.find(row => row.key === shortKey).title += " (old text)";
  const resolved = resolveReview(pending, pending, other, other);
  assert.equal(resolved.replies[shortKey], undefined);
  assert.equal(resolved.reviewState.changed[shortKey].note, "舊回覆");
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

test("a result from before 0.5.1 continues by its recorded files and keeps every reply whose statement is unchanged", () => {
  const hash = c => c.repeat(64);
  const legacy = old();
  for (const side of ["a", "b"]) legacy.result.meta[side].sources = [{ role: "dsn", path: "X:/old/same.dsn", sha256: hash("a") }];
  assert.equal(legacy.result.engine051, undefined);
  assert.ok(legacy.result.rows.every(r => !r.fingerprint));

  const same = prepareReview(run("after", "a"), legacy);
  assert.equal(same.reviewState.pending, false, "the same design files continue without a question");
  assert.deepEqual(same.replies, legacy.replies);
  assert.deepEqual(same.history, legacy.history);

  // One statement says something else now: that reply is kept to read, and the item waits for a new one.
  const reworded = run("after", "a");
  reworded.result.rows.find(r => r.key === shortKey).detail += " changed";
  const partly = prepareReview(reworded, legacy);
  assert.equal(partly.replies[shortKey], undefined);
  assert.deepEqual(partly.reviewState.changed[shortKey], legacy.replies[shortKey]);
  assert.deepEqual(partly.replies[longKey], legacy.replies[longKey]);

  // Another file, or a file the old run did not have, is a decision for the user.
  assert.equal(prepareReview(run("after", "b"), legacy).reviewState.pending, true);
  const extra = run("after", "a");
  extra.result.engine051.manifest.b = { files: { ...extra.result.engine051.manifest.b.files, bom: { name: "bom.csv", size: 1, sha256: hash("c") } } };
  assert.equal(prepareReview(extra, legacy).reviewState.pending, true);
  const unknown = structuredClone(legacy);
  unknown.result.meta.a.sources = [];
  assert.equal(prepareReview(run("after", "a"), unknown).reviewState.pending, true, "no recorded file is never the same input");
});
