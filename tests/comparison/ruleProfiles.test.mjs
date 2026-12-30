import test from "node:test";
import assert from "node:assert/strict";
import harness from "../support/renderHarness.cjs";
import { changeCount, currentRules, needLabels, newConfirmations, projectReview, rerunNeeds, ruleImpact, switchesChanged } from "../../src/components/comparison/ruleProfileModel.ts";
import { reviewCounts } from "../../src/components/comparison/reviewTools.ts";

const { React, create, act, loader, browser } = harness;
const profile = { profile_id: "a", revision: 1, name: "主板", type: "personal", disabled_rule_ids: [] };
const state = { profiles: [profile], activeId: "a", confirmations: {}, draft: null, records: [] };
const draft = { ...profile, options: { tp_review: false }, disabled_rule_ids: ["PART_ADDED"] };
const text = node => typeof node === "string" ? node : node.children.map(text).join("");

test("the current account sees its matching draft, with stale and privileged profiles blocked", () => {
  assert.equal(currentRules({ ...state, activeId: null }, false).profile, null);
  assert.equal(currentRules({ ...state, draft }, false).profile, draft);
  assert.throws(() => currentRules({ ...state, draft: { ...draft, revision: 2 } }, false), /草稿/);
  assert.throws(() => currentRules({ ...state, activeId: "missing" }, true), /找不到/);
  const admin = { ...draft, options: { dev_unlock: true }, force_on: ["bomchk.findings"] };
  assert.throws(() => currentRules({ ...state, draft: admin }, false), /管理員/);
  assert.equal(currentRules({ ...state, draft: admin }, true).profile, admin);
  assert.equal(changeCount(profile, admin), 2);
  assert.equal(changeCount(profile, draft), 2);
  assert.equal(switchesChanged(profile, draft), true);
  assert.equal(switchesChanged(profile, admin), false);
  assert.equal(switchesChanged(null, { ...profile, options: { coupon_review: false } }), true);
});

test("a newly hidden rule requiring confirmation outside coverage is listed separately", () => {
  const evaluation = { needs_confirm: { A: ["可能出錯"], B: ["缺口"], C: ["已關閉"] }, gaps: [{ rules: ["B"] }] };
  assert.deepEqual(newConfirmations({ disabled_rule_ids: ["C"] }, { disabled_rule_ids: ["A", "B", "C", "D"] }, evaluation), ["A"]);
});

test("live preview counts findings separately from visible, held and downgraded tracking rows", () => {
  const row = (rule, ref) => ({ rule, refdes: [ref], severity: "WARN" });
  const result = { findings: [{ rule: "PART_ADDED" }], rows: [row("PART_ADDED", "R1"), row("PART_ADDED", "R2")],
    heldRows: [row("PIN_MOVED", "TP1"), row("PIN_MOVED", "PU1")] };
  const preview = ruleImpact(result, draft);
  assert.equal(preview.counts.get("PART_ADDED"), 1);
  assert.deepEqual(preview.reasons, { rule: 2, power: 1, yaml_off: 0, replaced: 0, TP: 1, Coupon: 0, Power: 0 });
  assert.equal(preview.visible, 0, "0.5.5 removes TP rows from the list when the switch is off");
  assert.equal(preview.total, 4);
  assert.equal(ruleImpact(result, null).visible, 3, "the built-in set has the Power switch off as well");
  assert.deepEqual(projectReview({ ...result, heldRows: [...result.heldRows, { ...row("NET_SHORTED", "PU2"), severity: "ERROR" }] }, null).power, { rows: 2, errors: 1 });
  assert.equal(ruleImpact(result, profile).visible, 3);
  assert.equal(ruleImpact(result, { ...profile, options: { include_power: true, power_net_review: true } }).visible, 4);
  // Engine 0.5.4 stores a Power block: Power parts are listed as INFO with the mark Power instead of being left out.
  const power = { schema: 1, regex: "^P(?:AD|VTT|\\d{2})?(?:C|CE|R|L|U|Q|D|EC|FB|F|TC|G|JP|SP)\\d", part_rules: ["PART_ADDED"], protected: {}, keep: [],
    part_review: false, net_review: false };
  const engine051 = { downgradeSnapshot: { downgrade_version: 1, switches: { tp_review: true, coupon_review: true }, tp: { schema: 1, regex: "", refdes: ["TP1"] }, power },
    rulePool: {}, powerParts: { refdes_regex: power.regex, rules: ["PART_ADDED"] } };
  const now = { ...result, engine051 };
  assert.deepEqual(ruleImpact(now, null).reasons, { rule: 0, power: 0, yaml_off: 0, replaced: 0, TP: 0, Coupon: 0, Power: 1 });
  assert.equal(ruleImpact(now, null).visible, 4);
  assert.deepEqual(ruleImpact(now, { ...profile, options: { include_power: true } }).reasons.Power, 0);
  assert.deepEqual(projectReview(now, null).result.rows.map(r => [r.refdes[0], r.severity, r.dgReason]),
    [["R1", "WARN", ""], ["R2", "WARN", ""], ["TP1", "WARN", ""], ["PU1", "INFO", "Power"]]);
  // The page counts what came down from ERROR or WARN, as the desktop review page does. A Power row the tool itself lists
  // as INFO is marked but was not lowered; a row the compare already lowered keeps the severity the tool gave it.
  const mixed = { ...now, heldRows: [...now.heldRows, { ...row("PART_ADDED", "PR9"), severity: "ERROR", toolSeverity: "ERROR" },
    { ...row("PART_ADDED", "PC9"), severity: "INFO", toolSeverity: "INFO" },
    { ...row("PIN_MOVED", "PQ9"), severity: "INFO", toolSeverity: "ERROR", dgReason: "Power" }] };
  const view = projectReview(mixed, null);
  assert.deepEqual(view.result.rows.slice(-3).map(r => [r.refdes[0], r.severity, r.dgReason]),
    [["PR9", "INFO", "Power"], ["PC9", "INFO", "Power"], ["PQ9", "INFO", "Power"]]);
  assert.deepEqual([view.lowered, view.loweredFrom], [3, { ERROR: 2, WARN: 1 }]);
  assert.equal(ruleImpact(mixed, null).reasons.Power, 3, "the Rule pool footer counts the same three rows");
  assert.deepEqual(projectReview(mixed, { ...profile, options: { include_power: true, power_part_review: true, power_net_review: true } }).loweredFrom, { ERROR: 0, WARN: 0 });
});

test("hook rechecks coverage, blocks a bad read, then drops the old account immediately", async () => {
  let account = "A", selected = { ...state, draft }, latest, view;
  const window = browser();
  const { useComparisonRules } = loader({ window, mocks: {
    "@/components/auth/UserContext": { useUser: () => ({ user: { userId: account } }) },
    "@/hooks/usePermissions": { usePermissions: () => ({ isAdmin: false }) },
    "./profileStore": { readProfiles: async id => {
      if (id === "broken") throw Error("blocked");
      return id === "A" ? selected : { ...state, activeId: null };
    } },
  } })("src/components/comparison/useRuleProfile.ts");
  const runtime = { async request(kind, input) {
    assert.equal(kind, "rulepool");
    assert.equal(input.isAdmin, false);
    return { unconfirmed: input.profile.disabled_rule_ids.length ? [{}] : [] };
  } };
  function Reader() { latest = useComparisonRules(runtime, undefined, true); return null; }
  try {
    await act(async () => { view = create(React.createElement(Reader)); });
    assert.match(latest.blocker, /涵蓋缺口/);
    assert.equal(latest.options.ruleProfile, draft);
    selected = state;
    await act(async () => latest.reload());
    assert.equal(latest.blocker, "");
    assert.equal(latest.dirty, false);
    account = "broken";
    await act(async () => { view.update(React.createElement(Reader)); });
    assert.match(latest.blocker, /讀不到/);
    assert.equal(latest.profile, null);
    account = "B";
    await act(async () => { view.update(React.createElement(Reader)); });
    assert.equal(latest.blocker, "");
    assert.equal(latest.profile, null);
  } finally { await act(async () => view?.unmount()); }
});

test("GP detail preserves introduction, two tables, unsafe-looking literal text and notes", async () => {
  const { GpComparison } = loader()("src/components/comparison/GpComparison.tsx");
  const block = "R1\n項目｜舊版｜新版\n符號｜<舊>｜新\n備註";
  let view;
  try {
    await act(async () => { view = create(React.createElement(GpComparison, { detail: "說明\n\n" + block + "\n\n" + block })); });
    assert.equal(view.root.findAllByType("table").length, 2);
    assert.match(text(view.root), /說明R1項目舊版新版符號<舊>新備註/);
  } finally { await act(async () => view?.unmount()); }
});

test("only unchanged files from the selected folder qualify for an automatic rerun", async () => {
  const { sameInputs, reopenDirectory } = loader()("src/components/comparison/comparisonFolders.ts");
  const file = new File(["abc"], "pstchip.dat");
  const dir = { name: "A", requestPermission: async () => "granted",
    async *values() { yield { kind: "file", name: file.name, getFile: async () => file }; } };
  const source = await reopenDirectory(dir, { pstchip: "A/pstchip.dat" });
  const manifest = { files: { pstchip: { name: file.name, size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" } } };
  assert.equal(await sameInputs(source, manifest), true);
  manifest.files.pstchip.sha256 = "changed";
  assert.equal(await sameInputs(source, manifest), false);
  assert.equal(await sameInputs(source, undefined), false);
  await assert.rejects(reopenDirectory({ ...dir, requestPermission: async () => "denied" }), /權限/);
});

test("rule list locks protected and configuration-off rows, keeps rule filters scoped and reversible", async () => {
  const window = browser();
  const { RuleList } = loader({ window })("src/components/comparison/RuleList.tsx");
  const rules = ["A", "B", "C"].map(id => ({ id, name: "規則" + id, help: "說明", category: id === "A" ? "x" : "y" }));
  const effective = { A: { policy: "protected", setting: "enabled" }, B: { setting: "yaml_off" }, C: { setting: "enabled" } };
  const props = { catalog: { categories: { x: "甲", y: "乙" }, rules },
    evaluation: { effective, gaps: [], needs_confirm: {}, summary: { enabled: 2 } }, profile, newly: [], disabled: false };
  let view;
  try {
    await act(async () => { view = create(React.createElement(RuleList, { ...props, isAdmin: false })); });
    const switches = () => view.root.findAll(n => n.type === "stub" && /^規則[A-C]$/.test(n.props["aria-label"]));
    assert.deepEqual(switches().map(n => !!n.props.disabled), [true, true, false]);
    await act(async () => view.update(React.createElement(RuleList, { ...props, isAdmin: true })));
    assert.deepEqual(switches().map(n => !!n.props.disabled), [false, false, false]);
    await act(async () => view.root.find(n => n.type === "stub" && text(n).startsWith("甲")).props.onClick());
    assert.equal(switches().length, 1);
    await act(async () => view.root.find(n => n.type === "stub" && n.props.type === "search").props.onChange({ target: { value: "C" } }));
    assert.match(text(view.root), /規則名稱與代號上次比對目前篩選條件沒有符合的規則/);
    assert.equal(window.location.searchParams.get("ruleSearch"), "C");
    assert.equal(window.location.searchParams.get("ruleCategory"), "x");
    await act(async () => view.root.find(n => n.type === "stub" && text(n) === "全部清除").props.onClick());
    assert.equal(window.location.searchParams.get("project"), "A");
    assert.equal(window.location.searchParams.has("ruleCategory"), false);
    assert.equal(window.location.searchParams.has("ruleSearch"), false);
    assert.equal(switches().length, 3);
  } finally { await act(async () => view?.unmount()); }
});

test("the review list, its counts and the Rule pool impact agree, and replies of hidden rows stay stored", () => {
  const row = (key, gid, rule, refdes, severity, extra = {}) => ({ key, gid, rule, refdes: [refdes], severity, status: "NEW", nets: [], pins: [], ...extra });
  const result = {
    findings: [{ id: "g1", rule: "PART_ADDED", severity: "WARN", status: "NEW" }, { id: "g2", rule: "PIN_MOVED", severity: "ERROR", status: "NEW" },
      { id: "g3", rule: "PIN_MOVED", severity: "WARN", status: "CHANGE" }],
    rows: [row("a", "g1", "PART_ADDED", "R1", "WARN"), row("b", "g1", "PART_ADDED", "R2", "WARN"), row("c", "g2", "PIN_MOVED", "U1", "ERROR"),
      row("d", "g3", "PIN_MOVED", "TP1", "WARN")],
    heldRows: [], capRows: [],
    engine051: { settings: null, rulePool: {}, downgradeSnapshot: { downgrade_version: 1, tp: { schema: 1, regex: "", refdes: ["TP1"] } } },
  };
  const replies = { a: { disp: "修改" }, c: { disp: "誤報" } };
  const before = JSON.stringify({ result, replies });
  const at = selected => {
    const view = projectReview(result, selected);
    const impact = ruleImpact(result, selected);
    const counts = reviewCounts({ result: view.result, replies });
    assert.equal(counts.total, impact.visible, "overview and Rule pool show the same number of rows");
    assert.equal(view.result.rows.length + view.hidden, impact.total);
    assert.ok(view.result.findings.every(f => view.result.rows.some(r => r.gid === f.id)), "no finding is left without a row");
    return counts;
  };
  const all = at(null);
  assert.deepEqual([all.total, all.needReply, all.needReplyFilled, all.fixes, all.newErrors, all.newWarnings, all.changes], [4, 4, 2, 1, 1, 1, 1]);
  const hidden = at({ ...profile, disabled_rule_ids: ["PART_ADDED"] });
  assert.deepEqual([hidden.total, hidden.needReply, hidden.needReplyFilled, hidden.fixes, hidden.newWarnings], [2, 2, 1, 0, 0]);
  const points = at({ ...profile, options: { include_power: true, power_net_review: true, tp_review: false, coupon_review: false } });
  assert.deepEqual([points.total, points.needReply], [3, 3], "a test point is omitted from the review list and no longer waits for a reply");
  assert.equal(at(null).needReplyFilled, 2, "switching the rule on again brings the stored reply back");
  assert.equal(projectReview(result, null).changed, false);
  const earlier = { ...result, rows: [...result.rows, row("p", "g5", "PIN_MOVED", "PU1", "WARN")] };
  assert.deepEqual([projectReview(earlier, null).result.rows.length, projectReview(earlier, null).changed], [4, true],
    "a run stored with Power wiring in its list follows the switch at once and says that its reports do not");
  assert.equal(JSON.stringify({ result, replies }), before, "a switch never edits the stored result or replies");

  // Results from before 0.5.1 carry no rule snapshot. Their rows still follow the switches, as on the desktop.
  const { engine051: _none, heldRows: _held, ...old } = result;
  old.rows = [...old.rows, row("e", "g4", "PART_ADDED", "PU1", "WARN")];
  old.findings = [...old.findings, { id: "g4", rule: "PART_ADDED", severity: "WARN", status: "NEW" }];
  const keys = selected => projectReview(old, selected).result.rows.map(r => r.key).join("");
  assert.equal(keys(null), "abcd", "Power parts follow their switch, which is off by default");
  assert.equal(projectReview(old, null).changed, true, "the hidden row is announced");
  assert.equal(keys({ ...profile, options: { include_power: true } }), "abcde");
  assert.equal(keys({ ...profile, options: { include_power: true }, disabled_rule_ids: ["PART_ADDED"] }), "cd");
  assert.equal(keys({ ...profile, options: { tp_review: false } }), "abc", "the TP switch also omits test points from old runs");
  assert.equal(projectReview(old, undefined).result, old, "an unreadable profile changes nothing");
  const single = { ...old, mode: "single" };
  assert.equal(projectReview(single, { ...profile, disabled_rule_ids: ["PART_ADDED"] }).result, single);
});

test("a switch the stored run was not made with is named until the comparison runs again", () => {
  const off = { yaml_off_rules: [{ rule: "BOM_NETLIST_MISMATCH", name: "", by: "bomchk.findings: false" }, { rule: "STRAP_PU_PD_BOTH", name: "", by: "netrules.enabled（沒有 STRAP）" }] };
  const result = { engine051: { settings: null, rulePool: off } };
  const names = (r, options, force_on) => needLabels(rerunNeeds(r, { ...profile, options, force_on }));
  assert.equal(needLabels(rerunNeeds(result, null)), "");
  assert.equal(names(result, { tp_review: false, coupon_review: false, include_power: true }), "", "these act on the stored rows");
  assert.equal(names(result, { gp_keep_warn: false, pc_decouple: false }), "-GP 符號名變更、PC 電容算去耦電容");
  assert.deepEqual(rerunNeeds(result, { ...profile, force_on: ["bomchk.findings", "netrules:STRAP", "i2c.enabled"] }).map(n => n.switch),
    ["bomchk.findings", "netrules:STRAP"], "a switch that was already on in the config needs nothing");
  const ran = { engine051: { settings: { ...profile, options: { pc_decouple: false } }, rulePool: { ...off, force_on: { effective: [{ switch: "bomchk.findings" }] } } } };
  assert.equal(names(ran, { pc_decouple: false }, ["bomchk.findings"]), "");
  assert.equal(names(ran, {}), "PC 電容算去耦電容", "switching back also needs a run");
  assert.equal(names({}, { coupon_review: false }, ["bomchk.findings"]), "強制開啟的規則、Coupon", "earlier results did not store coupons");
});
