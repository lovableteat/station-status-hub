import { useEffect, useMemo, useState } from "react";
import { bomModel, marksDiff, marksOf, type DrawingSettings } from "./bomPage";
import type { ComparisonResult } from "./types";
import type { RuleSelection } from "./useRuleProfile";

export function useBomWorkspace(result: ComparisonResult | undefined, rules: RuleSelection) {
  const { profile, isAdmin, loading, error } = rules;
  const model = useMemo(() => result?.bomLookup && !loading && !error ? bomModel(result, profile, isAdmin) : undefined,
    [result, profile, isAdmin, loading, error]);
  return { model, error };
}

export function useDrawingChange(then: DrawingSettings, config?: File, notPopulated?: string[] | null): { error?: string; warning?: string } {
  const [settings, setSettings] = useState<{ file: File; dnp?: Record<string, unknown> }>();
  useEffect(() => {
    if (!config) return;
    let active = true;
    void (async () => {
      if (config.size > 2 * 1024 * 1024) throw new Error();
      const { parse } = await import("yaml");
      const dnp = parse(await config.text(), { maxAliasCount: 100, version: "1.1" })?.dnp;
      if (active) setSettings({ file: config, dnp: dnp && typeof dnp === "object" && !Array.isArray(dnp) ? dnp : {} });
    })().catch(() => { if (active) setSettings({ file: config }); });
    return () => { active = false; };
  }, [config]);
  if (config && settings?.file !== config) return {};
  const unreadable = { error: "讀不到規則設定檔，無法確認圖面標記設定是否已變更。" };
  if (config && !settings.dnp) return unreadable;
  let now: DrawingSettings;
  try { now = marksOf(config ? settings.dnp : undefined, notPopulated); }
  catch { return unreadable; }
  const names = { props: "屬性", values: "算不上件的值", install: "算上件的值" };
  const diff = marksDiff(then, now);
  if (!diff.length) return {};
  const changes = diff.map(key => names[key] + " " + (now[key]?.join("、") || "（沒有）")).join("；");
  return { warning: `設定已變更，請重跑比對。這一頁仍照比對當時的設定分類，現在${changes}。` };
}
