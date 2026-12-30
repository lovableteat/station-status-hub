import assert from "node:assert/strict";
import test from "node:test";
import { reviewSession } from "./fixtures/controlReview.mjs";
import { checkedReview, prepareReview, reviewVersions, ReviewConflict } from "../../src/components/comparison/reviewBoard.ts";
import { reviewScope } from "../../src/components/comparison/reviewScope.ts";
import { alignLiveReplies, liveSession, saveLiveReview, selectLiveSession } from "../../src/components/comparison/liveVariants.ts";
import { needLabels, projectReview, rerunNeeds, ruleImpact, switchChangeLabels } from "../../src/components/comparison/ruleProfileModel.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";

const profile = (options, disabled_rule_ids = []) => ({ options, disabled_rule_ids, profile_id: "main", revision: 1 });
const both = profile({ gp_keep_warn: false, pc_decouple: false });
const gp = "PART_SYMBOL_CHANGED|U5";
const pc = "DECOUPLE_NO_SMALL|P12V";
const missing = "DECOUPLE_MISSING|P3V3";
const hash = n => "v1:" + n.repeat(64);
const reply = disp => ({ disp, note: "", owner: "", target_rev: "", filled: "2026-12-29" });
function fixture() {
  const session = reviewSession(), result = session.result;
  const make = (key, gid, fp, detail, severity = "WARN") => ({
    ...result.rows[0], rule: key.split("|")[0], key, gid, detail, severity, fingerprint: hash(fp),
    wording: { tag: "", title: gid, detail },
  });
  const state = rows => ({
    rows, findings: rows.map(({ gid, rule, detail, severity }) => ({ id: gid, rule, detail, severity })),
    findingWording: rows.map(({ wording }, index) => ({ ...wording, index })),
  });
  const variant = rows => ({ ok: true, on: true, why: "", ...state(rows) });
  const settings = {
    gp: variant([make(gp, "new-group", "1", "疑似零件庫改名", "INFO")]),
    pc: variant([make(pc, "supply", "3", "PC 未列入"), make(missing, "missing", "4", "沒有去耦電容")]),
  };
  Object.assign(result, state([make(gp, "group", "1", "維持 WARN"), make(pc, "supply", "2", "PC 已列入")]));
  result.rows[0].dest = "original";
  result.engine051 = {
    runId: "a".repeat(32), manifest: { a: { files: { dsn: { name: "A.dsn", sha256: "b".repeat(64), size: 10 } } }, b: { files: {} } }, refdes: { a: [], b: [] },
    inputNotes: { lines: ["電源區電容（PC 開頭）納入去耦證據：開"], alerts: [], skuAlert: "" },
    rulePool: { profile: { sha256: "123" }, total: 2, gaps: [], hidden_rules: [], yaml_off_rules: [] },
    downgradeSnapshot: { not_listed: { TP: 0 } }, gpSuffix: null, settings: null,
    powerParts: { refdes_regex: "", rules: [] }, liveVariants: settings,
  };
  session.replies = { [gp]: reply("修改"), [pc]: reply("誤報") };
  return session;
}

test("the two independent live switches replace statements and grouped findings before applying the rule filters", () => {
  const { result } = fixture(), before = structuredClone(result);
  const normal = projectReview(result, null);
  assert.deepEqual(normal.result.rows.map(r => r.key), [gp, pc]);
  assert.deepEqual(normal.all.map(r => r.key), [gp, pc, missing], "review numbers do not move");
  assert.equal(normal.hidden, 0);
  for (const [gp_keep_warn, pc_decouple, warn, info] of [[true, true, 2, 0], [false, true, 1, 1], [true, false, 3, 0], [false, false, 2, 1]]) {
    const set = profile({ gp_keep_warn, pc_decouple });
    const current = projectReview(result, set).result;
    assert.deepEqual(rerunNeeds(result, set), []);
    assert.deepEqual(ruleImpact(result, set).severity, { ERROR: 0, WARN: warn, INFO: info });
    assert.equal(current.rows.length, warn + info);
    assert.equal(current.rows[0].dest, "original");
    assert.equal(current.rows[0].severity, gp_keep_warn ? "WARN" : "INFO");
    assert.equal(current.rows[1].detail, pc_decouple ? "PC 已列入" : "PC 未列入");
    assert.ok(current.engine051.inputNotes.lines[0].endsWith(pc_decouple ? "開" : "關"));
    for (const word of current.findingWording) {
      const finding = current.findings[word.index];
      assert.equal(finding.detail, word.detail);
      assert.equal(finding.detail, current.rows.find(r => r.gid === finding.id).detail);
    }
  }
  const disabled = projectReview(result, profile(both.options, ["DECOUPLE_MISSING"]));
  assert.deepEqual(disabled.result.rows.map(r => r.key), [gp, pc]);
  assert.equal(disabled.hidden, 1);
  assert.deepEqual(result, before);
  assert.deepEqual(switchChangeLabels(null, both), ["-GP 符號名變更", "PC 電容算去耦電容"]);
  assert.deepEqual(switchChangeLabels(null, profile({ power_net_review: false })), []);
});

test("same-fingerprint GP replies stay, distinct PC replies and alternate-only rows survive editing and backup", async () => {
  const session = fixture(), selected = projectReview(session.result, both).result;
  const display = liveSession(session, selected);
  assert.equal(display.replies[gp].disp, "修改");
  assert.equal(display.replies[pc], undefined);
  const patches = { [pc]: { disp: "修改" }, [missing]: { note: "補 100nF" }, [gp]: { owner: "EE" } };
  const base = reviewVersions(display, Object.keys(patches));
  const save = current => saveLiveReview(current, display, latest => checkedReview(latest, display, patches, base));
  const updated = save(session);
  assert.equal(updated.result, session.result);
  assert.equal(updated.replies[pc].disp, "誤報");
  assert.equal(updated.replies[gp].owner, "EE");
  assert.throws(() => save(updated), ReviewConflict);
  const restored = await importBackup(new File([await exportBackup(updated)], "test.autocheck.zip"));
  assert.equal(selectLiveSession(restored, null).replies[pc].disp, "誤報");
  assert.equal(selectLiveSession(restored, both).replies[pc].disp, "修改");
  assert.equal(selectLiveSession(restored, both).replies[missing].note, "補 100nF");
  const aligned = alignLiveReplies(restored, selected);
  assert.equal(aligned.replies[pc].disp, "修改");
  assert.equal(aligned.variantReplies[pc].reply.disp, "誤報");
  const rerun = fixture();
  const { result } = rerun;
  result.engine051.liveVariants.pc = { on: false, ok: true, why: "", rows: [result.rows[1]],
    findings: [result.findings[1]], findingWording: [{ ...result.findingWording[1], index: 0 }] };
  result.rows = selected.rows;
  result.findings = selected.findings;
  result.findingWording = selected.findingWording;
  const preview = reviewScope(restored, result);
  assert.deepEqual([preview.carry, preview.changed, preview.gone], [3, 0, 0]);
  const continued = prepareReview(rerun, restored);
  assert.equal(continued.replies[pc].disp, "修改");
  assert.equal(selectLiveSession(continued, null).replies[pc].disp, "誤報");
});

test("a failed second pass keeps the comparison state, while a successful empty state removes its rows", () => {
  const session = fixture(), { result } = session, variants = result.engine051.liveVariants;
  variants.pc = { on: true, ok: false, why: "第二種結果未保存" };
  assert.equal(needLabels(rerunNeeds(result, both)), "PC 電容算去耦電容");
  assert.equal(projectReview(result, both).result.rows[1].detail, "PC 已列入");
  parseSessionSnapshot(session);
  variants.pc = { on: true, ok: true, why: "", rows: [], findings: [], findingWording: [] };
  assert.deepEqual(projectReview(result, both).result.rows.map(r => r.key), [gp]);
  assert.deepEqual(rerunNeeds(result, both), []);
  variants.pc.rows.push(...variants.gp.rows);
  assert.throws(() => parseSessionSnapshot(session), /審查開關/);
  delete result.engine051.liveVariants;
  result.engine051.gpSuffix = { enabled: true };
  assert.equal(needLabels(rerunNeeds(result, null)), "-GP 符號名變更");
  assert.equal(needLabels(rerunNeeds(result, both)), "PC 電容算去耦電容");
});
