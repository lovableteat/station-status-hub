import test from "node:test";
import assert from "node:assert/strict";
import { reviewSession, shortKey } from "./fixtures/controlReview.mjs";
import harness from "../support/renderHarness.cjs";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { prepareReview, earlierReplies } from "../../src/components/comparison/reviewBoard.ts";
import { changeReason, valueChange, undeterminedCounts } from "../../src/components/comparison/reviewRuleFile.ts";
import { applyReplyPatches, reviewCounts } from "../../src/components/comparison/reviewTools.ts";
import { locate, drawingSpots } from "../../src/components/comparison/reviewViewer.ts";
import { projectReview, ruleImpact } from "../../src/components/comparison/ruleProfileModel.ts";
import { readComparisonFilters, filterTrackingRows, writeComparisonFilter, clearComparisonFilters } from "../../src/components/comparison/filters.ts";

function run() {
  const s = reviewSession();
  const side = { files: { dsn: { name: "a.dsn", size: 12, sha256: "a".repeat(64) } } };
  s.result.engine051 = { runId: "test", refdes: { a: ["U1"], b: ["U1"] }, manifest: { a: side, b: side }, rulePool: {}, settings: null,
    downgradeSnapshot: { downgrade_version: 1, power: { regex: "^PU", part_rules: [], keep: [] },
      tp: { refdes: ["TP1"] }, coupon: { excludable: ["TP1", "X2"] } } };
  Object.assign(s.result.rows[0], { rule: "USR_A", fingerprint: "rf1:" + "1".repeat(64),
    evidence: { rulefile: { key: ["whole", "U1"], cond: { sku: "AA", source: "export" }, hash: "v1", state: "抓到",
      text: "原說明", digest: [{ percent: 30, unit: "%" }] } } });
  return s;
}

test("a changed rule or SKU archives the previous reply, a digest change alone keeps the reply and its original text", () => {
  const old = applyReplyPatches(run(), { [shortKey]: { disp: "修改", note: "已查核" } });
  const next = run();
  const record = next.result.rows[0].evidence.rulefile;
  record.digest = [{ unit: "%", percent: 30 }];
  assert.equal(prepareReview(next, old).reviewState.answered, undefined, "JSON field order does not change values");
  record.digest[0].percent = 35;
  record.text = "新說明";
  const carried = prepareReview(next, old);
  assert.equal(carried.replies[shortKey].disp, "修改");
  assert.deepEqual(valueChange(next.result.rows[0], carried.reviewState.answered[shortKey]), { before: "原說明", after: "新說明" });
  const renewed = applyReplyPatches(carried, { [shortKey]: { note: "再次查核" } });
  assert.equal(renewed.reviewState.answered[shortKey], undefined);
  const changed = run();
  const row = changed.result.rows[0];
  row.fingerprint = "rf1:" + "2".repeat(64);
  row.evidence.rulefile.hash = "v2";
  assert.match(changeReason(row, prepareReview(changed, old)), /規則或檢查對象/);
  row.evidence.rulefile.cond.sku = "BB";
  const archived = prepareReview(changed, old);
  assert.equal(archived.replies[shortKey], undefined);
  assert.match(earlierReplies(archived)[shortKey], /SKU.*已查核/);
});

test("undetermined entries expand only their own INFO rows, count grouped members and never affect reply totals", () => {
  const s = run();
  const row = s.result.rows[0];
  row.evidence.rulefile = { state: "無法判定", key: ["no_bom"], digest: [{}, {}, {}] };
  row.severity = "INFO";
  s.result.rows.push({ ...row, key: "other", evidence: {} });
  const url = new URL("https://comparison.test/?comparisonTab=review");
  const visible = () => filterTrackingRows(s.result.rows, s.replies, readComparisonFilters(url.search)).map(row => row.key);
  assert.deepEqual(undeterminedCounts(s.result.rows, [{ id: "USR_A", severity: "ERROR" }]), { total: 3, bad: 3, entries: 1 });
  assert.equal(visible().length, 1);
  writeComparisonFilter(url, "undetermined", "show");
  assert.deepEqual(visible(), [shortKey, s.result.rows[1].key]);
  writeComparisonFilter(url, "disposition", "unfilled");
  assert.equal(visible().length, 1);
  s.replies = { [shortKey]: { disp: "誤報" } };
  assert.equal(reviewCounts(s).answered, 0);
  writeComparisonFilter(url, "disposition", "filled");
  assert.equal(visible().length, 0);
  clearComparisonFilters(url);
  assert.equal(visible().length, 3);
});

test("Power drill-down ignores unrelated filters, preserves non-review URL context and filters the original level exactly", () => {
  const s = run();
  const url = new URL("https://comparison.test/?comparisonTab=review&compareReviewMode=batch&compareBatchSearch=old&project=X");
  const row = s.result.rows[0];
  s.result.rows = ["WARN", "ERROR", "INFO"].map((severity, i) => ({ ...row, severity, key: String(i), refdes: ["PU2"] }));
  const view = projectReview(s.result, null);
  assert.deepEqual(view.loweredFrom, { ERROR: 1, WARN: 1 });
  writeComparisonFilter(url, "power", "ERROR");
  assert.equal(url.searchParams.get("project"), "X");
  const filters = readComparisonFilters(url.search);
  assert.equal(filters.severity, "INFO");
  assert.deepEqual(filterTrackingRows(view.result.rows, {}, filters).map(r => r.key), ["1"]);
});

test("TP/Coupon off hides WARN and INFO only, preserves KEEP and ERROR, and reattaches hidden parents on restore", () => {
  const { result } = run();
  const row = result.rows[1];
  result.rows = [
    { ...row, key: "root", refdes: ["TP1"], severity: "WARN", children: ["child"] },
    { ...row, key: "child", refdes: ["TP1"], severity: "ERROR", links: ["root", []] },
    { ...row, key: "info", refdes: ["X2"], severity: "INFO" },
    { ...row, key: "kept", refdes: ["X2"], evidence: { keep: true } },
    { ...row, key: "power", refdes: ["PU2"], severity: "ERROR", evidence: { keep: true } },
    { ...row, key: "old", evidence: { rulefile_superseded: { by: "USR_A" } } },
    { ...row, key: "file", rule: "USR_A" },
  ];
  const profile = { disabled_rule_ids: [], options: { tp_review: false, coupon_review: false } };
  const active = projectReview(result, profile);
  assert.deepEqual(active.result.rows.map(r => r.key), ["child", "kept", "power", "file"]);
  assert.equal(active.result.rows[0].parent, "");
  assert.equal(active.result.rows[2].severity, "ERROR");
  assert.equal(projectReview(result, null).result.rows[1].parent, "root");
  assert.equal(ruleImpact(result, profile).visible, 4);
  assert.deepEqual(projectReview(result, { ...profile, disabled_rule_ids: ["USR_A"] }).result.rows.map(r => r.key),
    ["child", "kept", "power", "old"]);
  assert.equal(projectReview(result, { ...profile, _no_replace: ["USR_A"] }).result.rows.length, 5);
});

test("a missing net name uses the engine page and explanation without manufacturing a box", () => {
  const raw = { p: 12, boxed: false, why: "A 版圖上找不到 RESET_N，沒有畫框。" };
  assert.equal(locate(raw, {}).message, raw.why);
  assert.equal(locate(raw, {}).p, 12);
  assert.equal(drawingSpots([{ a: raw }], "a").length, 0);
});

test("old comparisons use their own catalogue, including no file, without re-evaluating matching file hashes", async () => {
  const { React, act, create, loader } = harness;
  const { useLiveReview } = loader()("src/components/comparison/useLiveReview.ts");
  const calls = [];
  const rules = { name: "檢查", editorProfile: null, profile: null, activeFile: { file_sha256: "current" },
    async request(input) { calls.push(structuredClone(input)); return { appliedProfile: null }; } };
  let latest, view;
  function Reader({ session }) { latest = useLiveReview(session, rules); return null; }
  const withFile = hash => {
    const session = run();
    session.result.engine051.ruleFile = { file: { file_sha256: hash }, catalog: [{ id: "USR_A" }], tunes: [{ key: "Y" }] };
    return session;
  };
  try {
    await act(async () => { view = create(React.createElement(Reader, { session: run() })); });
    assert.deepEqual(calls[0].catalog, []);
    assert.equal(latest.loading, false);
    await act(async () => { view.update(React.createElement(Reader, { session: withFile("older") })); });
    assert.deepEqual(calls[1].catalog, [{ id: "USR_A" }]);
    assert.deepEqual(calls[1].tunes, [{ key: "Y" }]);
    await act(async () => { view.update(React.createElement(Reader, { session: withFile("current") })); });
    assert.equal(calls.length, 2);
    assert.equal(latest.error, "");
  } finally { await act(async () => view?.unmount()); }
});

test("review backup rejects invalid link, previous or changed-value metadata", () => {
  const session = reviewSession();
  const bad = { severity: "INFO", record: 2 };
  for (const key of ["previous", "answered"]) assert.throws(() => parseSessionSnapshot({ ...session,
    reviewState: { baseName: session.projectName, pending: false, changed: {}, [key]: { [shortKey]: bad } } }), /先前回覆/);
  session.result.rows[0].links = ["", "bad"];
  assert.throws(() => parseSessionSnapshot(session), /原始關聯列/);
});
