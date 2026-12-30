import { defaultOptions, liveHidden, liveJudge, powerSwitches, type ReviewSwitches, type RuleEvaluation, type RuleProfile } from "./rulePool.ts";
import type { ProfileState } from "./profileStore.ts";
import type { ComparisonResult } from "./types.ts";
import { selectVariants, variantState } from "./liveVariants.ts";

export const builtinName = "全部開啟（內建）";
export function currentRules(state: ProfileState, isAdmin: boolean) {
  const saved = state.profiles.find(p => p.profile_id === state.activeId) ?? null;
  const draft = state.draft;
  if (state.activeId !== null && !saved) throw new Error("找不到使用中的設定組，請重新選擇。");
  const base = draft ? state.profiles.find(p => p.profile_id === draft.profile_id) : saved;
  if (draft && !(draft.type === "builtin" && draft.profile_id === "builtin-all-on" && draft.revision === 1)
      && (!base || base.revision !== draft.revision)) throw new Error("草稿對應的設定組已變更，請重新選擇。");
  const profile = draft ?? saved;
  if (profile && (!Array.isArray(profile.disabled_rule_ids) || typeof profile.name !== "string" || !profile.name.trim()))
    throw new Error("讀不到設定組內容，請重新選擇。");
  if (!isAdmin && (profile?.options?.dev_unlock || profile?.force_on?.length))
    throw new Error("這組含管理員限定設定，請改選其他設定組。");
  return { saved, profile, dirty: !!draft, name: !profile || profile.type === "builtin" ? builtinName : profile.name };
}

// Engine 0.5.4: the Power switches and the protected Power scope act on the stored rows at once, like TP and Coupon.
export const switchesOf = (profile?: RuleProfile | null): Required<ReviewSwitches> => ({
  tp_review: profile?.options?.tp_review ?? true, coupon_review: profile?.options?.coupon_review ?? true,
  power: powerSwitches(profile?.options),
  scope: profile?.options?.protected_power_scope === "custom" ? "custom" : "default",
});
/** rerun.switches_changed compares the settings written to the reports at save time. */
export function switchChangeLabels(a: RuleProfile | null, b: RuleProfile | null) {
  const x = { ...defaultOptions, ...a?.options }, y = { ...defaultOptions, ...b?.options };
  const labels = { tp_review: "測試點", coupon_review: "Coupon", ...checkOptions };
  const changed: string[] = (Object.keys(labels) as (keyof typeof labels)[]).filter(key => x[key] !== y[key]).map(key => labels[key]);
  const before = powerSwitches(x), after = powerSwitches(y);
  if (before.some((value, index) => value !== after[index])) changed.push("Power 件");
  return changed;
}
export function switchesChanged(a: RuleProfile | null, b: RuleProfile | null) {
  return switchChangeLabels(a, b).length > 0;
}
export function changeCount(base: RuleProfile, draft: RuleProfile) {
  const difference = (a: string[] = [], b: string[] = []) =>
    a.filter(x => !b.includes(x)).length + b.filter(x => !a.includes(x)).length;
  const a = { ...defaultOptions, ...base.options }, b = { ...defaultOptions, ...draft.options };
  return difference(base.disabled_rule_ids, draft.disabled_rule_ids) + difference(base.force_on, draft.force_on)
    + (Object.keys(a) as (keyof typeof a)[]).filter(k => k !== "dev_unlock" && JSON.stringify(a[k]) !== JSON.stringify(b[k])).length;
}
export function newConfirmations(base: RuleProfile, profile: RuleProfile, evaluation: RuleEvaluation) {
  return profile.disabled_rule_ids.filter(id => !base.disabled_rule_ids.includes(id)
    && evaluation.needs_confirm[id]?.length && !evaluation.gaps.some(g => g.rules.includes(id)));
}
export function profileSignature(p: RuleProfile | null) {
  return p && JSON.stringify([p.profile_id, p.revision, [...p.disabled_rule_ids].sort(), [...p.force_on ?? []].sort(),
    { ...defaultOptions, ...p.options }]);
}

export interface RerunNeed { label: string; switch?: string }
const checkOptions = { gp_keep_warn: "-GP 符號名變更", pc_decouple: "PC 電容算去耦電容", protected_power_scope: "自訂 Power 範圍", i2c_speed_khz: "I²C／SMBus 速度" } as const;
/** Settings that change what the engine checks and that the stored run was not made with. They show only after another run. */
export function rerunNeeds(result: ComparisonResult, profile: RuleProfile | null): RerunNeed[] {
  const info = result.engine051;
  const now = { ...defaultOptions, ...profile?.options }, then = { ...defaultOptions, ...info?.settings?.options };
  const ran = new Set(info?.rulePool.force_on?.effective?.map(e => e.switch));
  // Same test as rulepool.recompare_lines: the stored run had this switch off in its config and did not force it.
  const wasOff = (s: string) => !info || !!info.rulePool.yaml_off_rules?.some(({ by }) =>
    s.startsWith("netrules:") ? by === `netrules.enabled（沒有 ${s.slice(9)}）` : by.startsWith(s + ":"));
  const needs: RerunNeed[] = (profile?.force_on ?? []).filter(s => !ran.has(s) && wasOff(s)).map(s => ({ label: "強制開啟的規則", switch: s }));
  if (JSON.stringify(now.not_populated) !== JSON.stringify(then.not_populated)) needs.push({ label: "不上件寫法" });
  if (now.pair_test_points !== then.pair_test_points) needs.push({ label: "測試點配對" });
  // Engine 0.5.4 stores the protected-rule patterns of both scopes, so the page follows that switch without a new run.
  const scopes = info?.downgradeSnapshot?.power?.protected_by_scope;
  for (const key of Object.keys(checkOptions) as (keyof typeof checkOptions)[]) {
    if (key === "gp_keep_warn" || key === "pc_decouple") {
      const state = variantState(info, key === "gp_keep_warn" ? "gp" : "pc");
      if (!state.other && now[key] !== state.on) needs.push({ label: checkOptions[key] });
      continue;
    }
    if (key === "protected_power_scope" && scopes && typeof scopes[now.protected_power_scope] === "object"
      && scopes[now.protected_power_scope] !== null) continue;
    if (now[key] !== then[key]) needs.push({ label: checkOptions[key] });
  }
  // Earlier engines did not store which parts are coupons, so this switch has nothing to act on.
  if (!info && !now.coupon_review) needs.push({ label: "Coupon" });
  return needs;
}
export const needLabels = (needs: RerunNeed[]) => [...new Set(needs.map(n => n.label))].join("、");

// undefined means the selection cannot be read. null is an explicit built-in selection.
// Results of earlier engines have no snapshot. Like the desktop tool, their stored rows still follow the current switches.
export function projectReview(original: ComparisonResult, profile: RuleProfile | null | undefined) {
  const info = original.engine051;
  if (original.mode === "single" || profile === undefined) {
    const all = [...original.rows, ...original.heldRows ?? []];
    return { original, all, result: original, changed: false, hidden: all.length - original.rows.length, power: undefined, lowered: 0, loweredFrom: { ERROR: 0, WARN: 0 } };
  }
  const selected = selectVariants(original, profile);
  const { all } = selected;
  const judge = liveJudge(info?.downgradeSnapshot, switchesOf(profile));
  // Power parts are off by default, so say how many of their rows, and how many errors, are not in the list.
  const power = { rows: 0, errors: 0 };
  const loweredFrom = { ERROR: 0, WARN: 0 };
  const displayed = new Set<string>();
  const rows = selected.rows.flatMap(row => {
    const reason = liveHidden(row, profile, info);
    if (reason === "power") { power.rows++; if ((row.toolSeverity || row.severity) === "ERROR") power.errors++; }
    if (reason) return [];
    const [severity, dgReason] = judge(row);
    if (dgReason === "TP" || dgReason === "Coupon") return [];
    displayed.add(row.key);
    // Since engine 0.5.4 Power parts stay in the list as INFO. The page counts the rows that came down from ERROR or WARN, as
    // the desktop review page does: a Power row the tool itself lists as INFO is marked, not lowered.
    const was = row.toolSeverity || row.severity;
    if (dgReason === "Power" && (was === "ERROR" || was === "WARN")) loweredFrom[was]++;
    return [{ ...row, severity, dgReason, toolSeverity: was }];
  });
  // One finding can expand to several review rows. Preserve its display order and count it once.
  const levels = new Map<string, string>();
  for (const row of rows) {
    // Use links from before the compare suppressed TP/Coupon rows. Do not mutate the saved result.
    const [parent, children] = row.links ?? [row.parent, row.children];
    if (parent) row.parent = displayed.has(parent) ? parent : "";
    if (children) row.children = children.filter(key => displayed.has(key));
    const old = levels.get(row.gid);
    if (!old || old === "INFO" || row.severity === "ERROR") levels.set(row.gid, row.severity);
  }
  const grouped = new Set(selected.rows.map(row => row.gid));
  const indexes = new Map<number, number>();
  const findings = selected.findings.flatMap((finding, index) => {
    const id = String(finding.id);
    if (grouped.has(id) && !levels.has(id)) return [];
    indexes.set(index, indexes.size);
    return [{ ...finding, severity: levels.get(id) ?? finding.severity }];
  });
  const findingWording = selected.findingWording?.flatMap(item =>
    indexes.has(item.index) ? [{ ...item, index: indexes.get(item.index)! }] : []);
  const hidden = selected.rows.length - rows.length;
  const lowered = loweredFrom.ERROR + loweredFrom.WARN;
  return { original, all, result: { ...original, engine051: selected.engine051, rows, heldRows: [], findings, findingWording }, hidden, power, lowered, loweredFrom,
    // A run stored before 2026-12-17 with the built-in set still lists the wiring of Power parts in its reports.
    changed: info ? selected.findings !== original.findings || profileSignature(profile) !== profileSignature(info.settings) || rows.length !== original.rows.length
      || rows.some((r, i) => r.key !== original.rows[i]?.key || r.severity !== original.rows[i]?.severity) : !!profile || hidden > 0 };
}

export function ruleImpact(result: ComparisonResult, profile: RuleProfile | null) {
  const counts = new Map<string, number>();
  const { rows, findings } = selectVariants(result, profile);
  for (const row of findings) if (typeof row.rule === "string") counts.set(row.rule, (counts.get(row.rule) ?? 0) + 1);
  const judge = liveJudge(result.engine051?.downgradeSnapshot, switchesOf(profile));
  const severity = { ERROR: 0, WARN: 0, INFO: 0 };
  const reasons = { rule: 0, yaml_off: 0, power: 0, replaced: 0, TP: 0, Coupon: 0, Power: 0 };
  let visible = 0;
  for (const row of rows) {
    const hidden = liveHidden(row, profile, result.engine051);
    if (hidden) { reasons[hidden]++; continue; }
    const [level, reason] = judge(row);
    if (reason !== "TP" && reason !== "Coupon") {
      visible++;
      if (level === "ERROR" || level === "WARN" || level === "INFO") severity[level]++;
    }
    // "N 筆降為 INFO" counts what came down: a Power row the tool itself lists as INFO is marked, not lowered.
    if (reason && !(reason === "Power" && (row.toolSeverity || row.severity) === "INFO")) reasons[reason]++;
  }
  return { counts, visible, total: rows.length, reasons, severity };
}
