import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// A finding is judged right on its card (2026-12-04): the page lists the drawing shows, the pure judgement helper and the
// hook's one-after-another saves, with the conflicts two people judging one page at once can run into.
const require = createRequire(import.meta.url);
const { React, create, act, browser, deferred, loader } = require("../../../tests/support/renderHarness.cjs");
const hookFile = "src/components/circuit-changes/useCircuitPdfAiResults.ts";
const clone = value => JSON.parse(JSON.stringify(value));
const STAMP = "2026-12-04T01:00:00.000Z";
const REPORT_ID = "00000000-0000-4000-8000-000000000001";

const finding = (id, extra = {}) => ({ id, category: "net-name", priority: "medium", title: `比對版多了：QA_NET_${id}`, location: "", officialEvidence: "", workingEvidence: "QA_NET",
  suggestion: "", certainty: "suspected", officialBox: null, workingBox: { x: .1, y: .1, width: .05, height: .02 }, decision: "pending", reviewNote: "", reviewedBy: "", reviewedAt: "", ...extra });
const report = (extra = {}) => ({ id: REPORT_ID, key: "v1:base:work:1:1", officialPage: 1, workingPage: 1, createdAt: STAMP, updatedAt: STAMP, source: "local", summary: "QA",
  findings: [
    finding("F1"),
    finding("F2", { decision: "confirmed", reviewNote: "要改", reviewedBy: "QA Reviewer", reviewedAt: STAMP }),
    finding("F3", { decision: "dismissed", reviewedBy: "QA Reviewer", reviewedAt: STAMP }),
    finding("F4", { title: "不算錯：標題欄不一樣（公司 1 處）", category: "label-name" }),
    finding("F5", { title: "參考：這裡的線或符號不一樣（接法照腳位比過）", category: "connectivity", decision: "dismissed", reviewedBy: "QA Reviewer", reviewedAt: STAMP }),
  ],
  additionalLocalFindings: [finding("F41")],
  ...extra });

class Conflict extends Error { constructor(message) { super(message); this.name = "CircuitAiReviewConflict"; } }

function fixture({ save, initial = report() } = {}) {
  const store = new Map([[initial.id, { report: clone(initial), revision: 1 }]]);
  const calls = { saves: [], loads: [], pairLoads: 0 };
  // The stored row as another person's save leaves it.
  const othersSave = change => { const row = store.get(REPORT_ID); store.set(REPORT_ID, { report: change(clone(row.report)), revision: row.revision + 1 }); };
  const storeSave = (report, revision) => {
    const known = store.get(report.id);
    if (!known || known.revision !== revision) throw new Conflict("revision moved");
    const next = { report: clone(report), revision: revision + 1 };
    store.set(report.id, next);
    return clone(next);
  };
  const api = {
    CircuitAiReviewConflict: Conflict,
    async loadCircuitPdfAiPairReviews() { calls.pairLoads++; return clone([...store.values()]); },
    async loadCircuitPdfAiReviews(series, key) { calls.loads.push(key); return clone([...store.values()].filter(row => row.report.key === key)); },
    async saveCircuitPdfAiReview(series, report, revision) {
      calls.saves.push({ series, report: clone(report), revision });
      return save ? save(report, revision, { store, storeSave, othersSave }) : storeSave(report, revision);
    },
  };
  const { useCircuitPdfAiResults, judgeCircuitFinding, CIRCUIT_NOTE_MAX } = loader({ window: browser(), mocks: { "./pdfAiReviewStorage": api } })(hookFile);
  const comparePageFor = page => page;
  const base = { open: true, seriesId: "series-A", baselineId: "base", workingId: "work", workingPages: 2, comparePageFor, alignmentKey: "1", refresh: 0, canEdit: true, userName: "Alice" };
  let props = base, model, root;
  function Probe(next) { model = useCircuitPdfAiResults(next); return null; }
  return { store, calls, othersSave, judgeCircuitFinding, CIRCUIT_NOTE_MAX, get model() { return model; },
    stored: id => store.get(REPORT_ID).report.findings.find(item => item.id === id),
    async mount(patch = {}) { props = { ...base, ...patch }; await act(async () => { root = create(React.createElement(Probe, props)); }); await this.settle(); },
    async settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); },
    async judge(id, judgement) { let failure = null; await act(async () => { await model.judge(REPORT_ID, id, judgement).catch(error => { failure = error; }); }); await this.settle(); return failure; },
    async unmount() { await act(async () => { root.unmount(); }); },
  };
}
const ids = list => clone(list.map(item => item.id));

test("judgeCircuitFinding puts the answer and the note on one finding with who and when, and nothing else", () => {
  const f = fixture(), before = report();
  const both = f.judgeCircuitFinding(before, "F1", { decision: "confirmed", reviewNote: "  QA_NET_1 要改  " }, "Alice", "2026-12-04T02:00:00.000Z");
  const judged = both.findings.find(item => item.id === "F1");
  assert.deepEqual([judged.decision, judged.reviewNote, judged.reviewedBy, judged.reviewedAt], ["confirmed", "QA_NET_1 要改", "Alice", "2026-12-04T02:00:00.000Z"]);
  assert.equal(both.updatedAt, "2026-12-04T02:00:00.000Z");
  assert.equal(both.createdAt, STAMP, "the result keeps its creation time");
  assert.deepEqual(clone(both.findings.filter(item => item.id !== "F1")), clone(before.findings.filter(item => item.id !== "F1")), "the other findings are untouched");
  assert.deepEqual(clone(both.additionalLocalFindings), clone(before.additionalLocalFindings), "findings beyond the summary are untouched");
  assert.equal(before.findings[0].decision, "pending", "the report given is not changed");
  // A note alone keeps the answer; an answer alone keeps the note.
  const noteOnly = f.judgeCircuitFinding(before, "F2", { reviewNote: "再看一次" }, "Alice", "2026-12-04T03:00:00.000Z").findings[1];
  assert.deepEqual([noteOnly.decision, noteOnly.reviewNote, noteOnly.reviewedBy], ["confirmed", "再看一次", "Alice"]);
  const answerOnly = f.judgeCircuitFinding(before, "F2", { decision: "pending" }, "Alice", "2026-12-04T03:00:00.000Z").findings[1];
  assert.deepEqual([answerOnly.decision, answerOnly.reviewNote, answerOnly.reviewedAt], ["pending", "要改", "2026-12-04T03:00:00.000Z"]);
  // The note is cut at 2000 characters.
  assert.equal(f.CIRCUIT_NOTE_MAX, 2000);
  const long = f.judgeCircuitFinding(before, "F1", { reviewNote: ` ${"字".repeat(2100)} ` }, "Alice", STAMP).findings[0];
  assert.equal(long.reviewNote, "字".repeat(2000));
  // An id beyond the summary changes no finding.
  const outside = f.judgeCircuitFinding(before, "F41", { decision: "dismissed" }, "Alice", STAMP);
  assert.deepEqual(clone(outside.findings), clone(before.findings));
  assert.deepEqual(clone(outside.additionalLocalFindings), clone(before.additionalLocalFindings));
});

test("each page lists what stands, what was looked at and what is only for reference", async () => {
  const f = fixture(); await f.mount();
  const page = f.model.pages.get(1);
  assert.ok(page, "the saved result shows on its page");
  assert.equal(f.model.pages.has(2), false, "a page with no result has none");
  assert.deepEqual(ids(page.live), ["F1", "F2", "F41"], "differences not judged 只是資訊, those beyond the summary too");
  assert.deepEqual(ids(page.seen), ["F3"], "a difference judged 只是資訊 stays on the drawing as looked at");
  assert.deepEqual(ids(page.reference), ["F4", "F5"], "reference items, judged 只是資訊 or not");
  assert.equal(page.pending, 1, "pending counts the summary's differences still 待判定");
  assert.equal(page.confirmed, 1);
  await f.unmount();
});

test("judge is offered only to an account that may edit", async () => {
  const f = fixture(); await f.mount({ canEdit: false });
  assert.equal(f.model.judge, undefined);
  assert.equal(f.model.pages.get(1).live.length, 3, "the page still shows");
  await f.unmount();
});

test("a judgement is saved with the row's revision and shows on the page at once", async () => {
  const f = fixture(); await f.mount();
  assert.equal(await f.judge("F1", { decision: "dismissed", reviewNote: "QA 故意改的" }), null);
  assert.equal(f.calls.saves.length, 1);
  assert.equal(f.calls.saves[0].revision, 1);
  assert.equal(f.calls.saves[0].series, "series-A");
  const stored = f.stored("F1");
  assert.deepEqual([stored.decision, stored.reviewNote, stored.reviewedBy], ["dismissed", "QA 故意改的", "Alice"]);
  assert.ok(Date.parse(stored.reviewedAt) > Date.parse(STAMP));
  const page = f.model.pages.get(1);
  assert.deepEqual(ids(page.seen), ["F1", "F3"]);
  assert.deepEqual(ids(page.live), ["F2", "F41"]);
  assert.equal(page.pending, 0);
  assert.equal(f.model.judgeFailure, "");
  await f.unmount();
});

test("two quick judgements are saved one after another, each with the revision the one before got", async () => {
  const gate = deferred(); let first = true;
  const f = fixture({ save: async (report, revision, { storeSave }) => { if (first) { first = false; await gate.promise; } return storeSave(report, revision); } });
  await f.mount();
  let one, two;
  await act(async () => { one = f.model.judge(REPORT_ID, "F1", { decision: "confirmed", reviewNote: "QA 要改" }); two = f.model.judge(REPORT_ID, "F2", { decision: "dismissed" }); });
  await f.settle();
  assert.equal(f.calls.saves.length, 1, "the second waits for the first");
  await act(async () => { gate.resolve(); await one; await two; });
  await f.settle();
  assert.deepEqual(f.calls.saves.map(call => call.revision), [1, 2]);
  assert.equal(f.store.get(REPORT_ID).revision, 3);
  assert.equal(f.stored("F1").decision, "confirmed");
  assert.equal(f.stored("F1").reviewNote, "QA 要改");
  assert.equal(f.stored("F2").decision, "dismissed");
  assert.equal(f.stored("F2").reviewNote, "要改", "an answer alone keeps the note");
  assert.deepEqual(ids(f.model.pages.get(1).seen), ["F2", "F3"]);
  await f.unmount();
});

test("a conflict over another finding re-applies the judgement on the stored row and keeps the other person's work", async () => {
  const f = fixture(); await f.mount();
  // Somebody else judged F4 meanwhile: the stored row moved on to revision 2.
  f.othersSave(row => ({ ...row, findings: row.findings.map(item => item.id === "F4" ? { ...item, decision: "dismissed", reviewNote: "QA 標題欄", reviewedBy: "QA Reviewer", reviewedAt: "2026-12-04T01:30:00.000Z" } : item) }));
  assert.equal(await f.judge("F1", { decision: "confirmed", reviewNote: "QA 要改" }), null);
  assert.deepEqual(f.calls.saves.map(call => call.revision), [1, 2], "tried with the old revision, then saved on the fresh one");
  assert.deepEqual(f.calls.loads, ["v1:base:work:1:1"]);
  assert.equal(f.stored("F1").decision, "confirmed");
  assert.equal(f.stored("F1").reviewedBy, "Alice");
  assert.deepEqual([f.stored("F4").decision, f.stored("F4").reviewNote, f.stored("F4").reviewedBy], ["dismissed", "QA 標題欄", "QA Reviewer"], "their judgement stays");
  const page = f.model.pages.get(1);
  assert.equal(page.report.findings.find(item => item.id === "F4").reviewedBy, "QA Reviewer", "and shows on the page");
  assert.equal(f.model.judgeFailure, "");
  await f.unmount();
});

test("a conflict over a finding last judged by the same person re-applies the judgement", async () => {
  const f = fixture(); await f.mount();
  // The same account judged F1 in another window.
  f.othersSave(row => ({ ...row, findings: row.findings.map(item => item.id === "F1" ? { ...item, decision: "pending", reviewNote: "QA 先記下", reviewedBy: "Alice", reviewedAt: "2026-12-04T01:30:00.000Z" } : item) }));
  assert.equal(await f.judge("F1", { decision: "dismissed" }), null);
  assert.equal(f.calls.saves.length, 2);
  assert.deepEqual([f.stored("F1").decision, f.stored("F1").reviewNote, f.stored("F1").reviewedBy], ["dismissed", "QA 先記下", "Alice"]);
  await f.unmount();
});

test("when somebody else judged that very finding, theirs is shown and nothing is saved over it", async () => {
  const f = fixture(); await f.mount();
  f.othersSave(row => ({ ...row, findings: row.findings.map(item => item.id === "F1" ? { ...item, decision: "confirmed", reviewNote: "QA 他的備註", reviewedBy: "QA Reviewer", reviewedAt: "2026-12-04T01:30:00.000Z" } : item) }));
  const failure = await f.judge("F1", { decision: "dismissed", reviewNote: "QA 我的備註" });
  assert.ok(failure, "the judgement is refused");
  assert.equal(failure.message, "QA Reviewer剛剛也判定了 F1，所以你這次的沒有存進去，也沒有蓋掉他的。現在看到的判定是他的；看過之後還要改，再按一次。");
  assert.equal(f.calls.saves.length, 1, "only the first try, which the store refused");
  assert.equal(f.store.get(REPORT_ID).revision, 2);
  assert.deepEqual([f.stored("F1").decision, f.stored("F1").reviewNote, f.stored("F1").reviewedBy], ["confirmed", "QA 他的備註", "QA Reviewer"]);
  const shown = f.model.pages.get(1).report.findings.find(item => item.id === "F1");
  assert.deepEqual([shown.decision, shown.reviewNote, shown.reviewedBy], ["confirmed", "QA 他的備註", "QA Reviewer"], "the page shows theirs");
  assert.equal(f.model.judgeFailure, failure.message);
  // Judged again after seeing theirs: saved on the revision now held.
  assert.equal(await f.judge("F1", { decision: "dismissed" }), null);
  assert.equal(f.calls.saves.at(-1).revision, 2);
  assert.equal(f.stored("F1").decision, "dismissed");
  assert.equal(f.model.judgeFailure, "", "a saved judgement clears the failure");
  await f.unmount();
});

test("a second conflict in a row saves nothing, says so and reads the page again", async () => {
  const f = fixture({ save: async (report, revision, { othersSave }) => {
    // Every save meets a row that somebody else has just saved again.
    othersSave(row => ({ ...row, summary: `${row.summary}+` }));
    throw new Conflict("revision moved");
  } });
  await f.mount();
  const loadsBefore = f.calls.pairLoads;
  const failure = await f.judge("F1", { decision: "confirmed" });
  assert.ok(failure);
  assert.match(failure.message, /^這一頁的比對結果剛剛被別人改過，所以你這次的判定沒有存進去，也沒有蓋掉別人的。/);
  assert.equal(f.calls.saves.length, 2);
  assert.equal(f.stored("F1").decision, "pending");
  assert.equal(f.model.judgeFailure, failure.message);
  assert.ok(f.calls.pairLoads > loadsBefore, "the page's results are read again");
  await f.unmount();
});

test("a failure that is not a conflict is said and kept for when the card is closed", async () => {
  const f = fixture({ save: async () => { throw new TypeError("Failed to fetch"); } });
  await f.mount();
  const failure = await f.judge("F1", { decision: "confirmed", reviewNote: "QA" });
  assert.ok(failure);
  assert.match(failure.message, /^F1 的判定沒有存進系統，因為現在連不上系統/);
  assert.match(failure.message, /你寫的內容還留在這一項的卡片上。/);
  assert.equal(f.model.judgeFailure, failure.message);
  assert.equal(f.calls.loads.length, 0, "no reload for a failure that is not a conflict");
  assert.equal(f.stored("F1").decision, "pending");
  await f.unmount();
});

test("a finding beyond the summary is only looked at, never judged", async () => {
  const f = fixture(); await f.mount();
  const failure = await f.judge("F41", { decision: "dismissed" });
  assert.ok(failure);
  assert.equal(failure.message, "這一項在摘要以外，只能查看，不能判定。");
  assert.equal(f.calls.saves.length, 0);
  await f.unmount();
});
