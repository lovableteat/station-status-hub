import { useEffect, useMemo, useState } from "react";
import { readProfiles } from "./profileStore";
import { liveJudge, liveHidden, defaultOptions, type RuleProfile } from "./rulePool";
import { allRows } from "./reviewScope";
import type { ComparisonSession } from "./types";

export function useLiveReview(account: string, session: ComparisonSession | null) {
  const info = session?.result.engine051;
  const [active, setActive] = useState<{ account: string; profile: RuleProfile | null; error?: boolean }>();
  useEffect(() => {
    if (!account || !info) return;
    let disposed = false;
    const load = () => void readProfiles(account).then(state => {
      const profile = state.profiles.find(p => p.profile_id === state.activeId) ?? null;
      if (!disposed) setActive({ account, profile });
    }).catch(() => { if (!disposed) setActive({ account, profile: null, error: true }); });
    load();
    window.addEventListener("focus", load);
    return () => { disposed = true; window.removeEventListener("focus", load); };
  }, [account, info]);

  const result = session?.result;
  const data = useMemo(() => {
    if (!info || !result) return;
    const available = active?.account === account && !active.error;
    const profile = available ? active.profile : info.settings;
    const changed = JSON.stringify(profile) !== JSON.stringify(info.settings);
    const all = allRows(result);
    const judge = liveJudge(info.downgradeSnapshot, { ...defaultOptions, ...profile?.options });
    const visible = changed ? all.filter(row => !liveHidden(row, profile, info)).map(row => {
      const [severity, dgReason] = judge(row);
      return { ...row, severity, dgReason };
    }) : result.rows;
    return { all, original: result, result: { ...result, rows: visible }, changed, hidden: all.length - visible.length,
      name: profile?.name ?? "內建設定", error: active?.error && active.account === account };
  }, [result, info, active, account]);
  return useMemo(() => session && data ? { ...data, session: { ...session, result: data.result } } : undefined, [data, session]);
}
export type LiveReview = ReturnType<typeof useLiveReview>;
