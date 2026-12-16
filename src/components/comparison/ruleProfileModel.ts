import { defaultOptions, liveHidden, liveJudge, type RuleEvaluation, type RuleProfile } from "./rulePool.ts";
import type { ProfileState } from "./profileStore.ts";
import type { ComparisonResult } from "./types.ts";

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

export const switchesOf = (profile?: RuleProfile | null) => ({
  tp_review: profile?.options?.tp_review ?? true, coupon_review: profile?.options?.coupon_review ?? true,
});
export function switchesChanged(a: RuleProfile | null, b: RuleProfile | null) {
  const x = switchesOf(a), y = switchesOf(b);
  return x.tp_review !== y.tp_review || x.coupon_review !== y.coupon_review;
}
export function changeCount(base: RuleProfile, draft: RuleProfile) {
  const difference = (a: string[] = [], b: string[] = []) =>
    a.filter(x => !b.includes(x)).length + b.filter(x => !a.includes(x)).length;
  const a = { ...defaultOptions, ...base.options }, b = { ...defaultOptions, ...draft.options };
  return difference(base.disabled_rule_ids, draft.disabled_rule_ids) + difference(base.force_on, draft.force_on)
    + (Object.keys(a) as (keyof typeof a)[]).filter(k => k !== "dev_unlock" && a[k] !== b[k]).length;
}
export function newConfirmations(base: RuleProfile, profile: RuleProfile, evaluation: RuleEvaluation) {
  return profile.disabled_rule_ids.filter(id => !base.disabled_rule_ids.includes(id)
    && evaluation.needs_confirm[id]?.length && !evaluation.gaps.some(g => g.rules.includes(id)));
}
export function ruleImpact(result: ComparisonResult, profile: RuleProfile | null) {
  const counts = new Map<string, number>();
  for (const row of result.findings) if (typeof row.rule === "string") counts.set(row.rule, (counts.get(row.rule) ?? 0) + 1);
  const judge = liveJudge(result.engine051?.downgradeSnapshot, switchesOf(profile));
  const rows = [...result.rows, ...result.heldRows ?? []];
  const reasons = { rule: 0, yaml_off: 0, power: 0, TP: 0, Coupon: 0 };
  let visible = 0;
  for (const row of rows) {
    const hidden = liveHidden(row, profile, result.engine051);
    if (hidden) { reasons[hidden]++; continue; }
    visible++;
    const [, reason] = judge(row);
    if (reason) reasons[reason]++;
  }
  return { counts, visible, total: rows.length, reasons };
}
