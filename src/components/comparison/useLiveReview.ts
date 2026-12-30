import { useEffect, useMemo, useState } from "react";
import type { useComparisonRules } from "./useRuleProfile";
import type { RuleEvaluation, RuleProfile } from "./rulePool";
import { needLabels, projectReview, rerunNeeds } from "./ruleProfileModel";
import type { ComparisonSession } from "./types";
import { liveSession } from "./liveVariants";

// Use the workspace's single useRuleProfile subscription, also used for runs and exports.
export function useLiveReview(session: ComparisonSession | null, rules: ReturnType<typeof useComparisonRules>) {
  const result = session?.result;
  const { name, dirty, request, editorProfile } = rules;
  // A saved comparison belongs to the rules it ran with. A file imported later must never replace its built-in rows.
  const file = result?.mode !== "single" ? result?.engine051?.ruleFile : undefined;
  const [read, setRead] = useState<{ file: typeof file; request: typeof request; editorProfile: RuleProfile | null;
    applied?: RuleProfile | null; error?: string }>();
  const sameFile = !!file?.file?.file_sha256 && file.file.file_sha256 === rules.activeFile?.file_sha256;
  const historical = !!result && result.mode !== "single" && !sameFile && !!(file?.catalog || rules.activeFile)
    && !rules.loading && !rules.error;
  useEffect(() => {
    if (!historical) return;
    let ignore = false;
    // An empty catalogue explicitly means this compare ran without the file in use today.
    void request<RuleEvaluation>({ action: "evaluate", profile: editorProfile, catalog: file?.catalog ?? [], tunes: file?.tunes ?? [] })
      .then(e => {
        if (e.appliedProfile === undefined) throw new Error("請更新比對伺服器至 0.6.0。");
        if (!ignore) setRead({ file, request, editorProfile, applied: e.appliedProfile });
      })
      .catch(e => { if (!ignore) setRead({ file, request, editorProfile, error: "無法核對這次比對使用的規則。" + (e instanceof Error ? e.message : "") }); });
    return () => { ignore = true; };
  }, [file, historical, request, editorProfile]);
  const old = read && read.file === file && read.editorProfile === editorProfile && read.request === request ? read : undefined;
  const loading = rules.loading || (historical ? !old : !!rules.pending);
  const error = rules.error || (historical ? old?.error : !loading && rules.blocker) || "";
  const profile = historical ? old?.applied : rules.profile;
  const data = useMemo(() => {
    if (!result || result.mode === "single") return;
    const unavailable = loading || !!error;
    const projection = projectReview(result, unavailable ? undefined : profile);
    const waiting = unavailable || profile === undefined ? "" : needLabels(rerunNeeds(result, profile));
    return { ...projection, changed: projection.changed || !!waiting, name: name + (dirty ? "（未儲存）" : ""), loading, error, profile,
      waiting };
  }, [result, profile, loading, error, name, dirty]);
  return useMemo(() => session && data ? { ...data, session: liveSession(session, data.result) } : undefined, [data, session]);
}
export type LiveReview = ReturnType<typeof useLiveReview>;
