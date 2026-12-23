import { useEffect, useMemo, useState } from "react";
import { readProfiles } from "./profileStore";
import { bomModel, marksDiff, marksOf, type DrawingSettings } from "./bomPage";
import type { ComparisonResult } from "./types";
import type { RuleSelection } from "./useRuleProfile";

export function useBomWorkspace(result: ComparisonResult | undefined, rules: RuleSelection) {
  const { profile, isAdmin, loading, error } = rules;
  const model = useMemo(() => result?.bomLookup && !loading && !error ? bomModel(result, profile, isAdmin) : undefined,
    [result, profile, isAdmin, loading, error]);
  return { model, error };
}

export function useDrawingChange(then: DrawingSettings, config?: File) {
  const [settings, setSettings] = useState<{ file: File; marks?: DrawingSettings }>();
  useEffect(() => {
    if (!config) return;
    let active = true;
    void (async () => {
      if (config.size > 2 * 1024 * 1024) throw new Error();
      const { parse } = await import("yaml");
      const dnp = parse(await config.text(), { maxAliasCount: 100, version: "1.1" })?.dnp;
      const marks = marksOf(dnp && typeof dnp === "object" && !Array.isArray(dnp) ? dnp : {});
      if (active) setSettings({ file: config, marks });
    })().catch(() => { if (active) setSettings({ file: config }); });
    return () => { active = false; };
  }, [config]);
  if (config && settings?.file !== config) return "";
  const now = config ? settings.marks : marksOf();
  if (!now) return "讀不到規則設定檔，無法確認圖面標記設定是否已變更。";
  // lookup.dnp_changed: the engine reads more properties and spellings since 0.5.2, so a result of 0.5.1 differs from now.
  const names = { props: "屬性", values: "算不上件的值", install: "算上件的值" };
  const diff = marksDiff(then, now);
  return diff.length ? `目前的上件與不上件標記設定和比對當時不同（${diff.map(key => names[key]).join("、")}），圖面分類仍依比對當時的設定，重新比對後才會更新。` : "";
}
