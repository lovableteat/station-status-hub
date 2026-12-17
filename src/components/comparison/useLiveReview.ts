import { useMemo } from "react";
import type { RuleSelection } from "./useRuleProfile";
import { needLabels, projectReview, rerunNeeds } from "./ruleProfileModel";
import type { ComparisonSession } from "./types";

// Use the workspace's single useRuleProfile subscription, also used for runs and exports.
export function useLiveReview(session: ComparisonSession | null, rules: RuleSelection) {
  const result = session?.result;
  const { profile, loading, error, name, dirty } = rules;
  const data = useMemo(() => {
    if (!result || result.mode === "single") return;
    const unavailable = loading || !!error;
    const projection = projectReview(result, unavailable ? undefined : profile);
    return { ...projection, name: name + (dirty ? "（未儲存）" : ""), loading, error,
      waiting: unavailable ? "" : needLabels(rerunNeeds(result, profile)) };
  }, [result, profile, loading, error, name, dirty]);
  return useMemo(() => session && data ? { ...data, session: { ...session, result: data.result } } : undefined, [data, session]);
}
export type LiveReview = ReturnType<typeof useLiveReview>;
