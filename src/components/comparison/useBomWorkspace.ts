import { useEffect, useMemo, useState } from "react";
import { readProfiles } from "./profileStore";
import { bomModel, defaultMarks, markSignature, type DrawingSettings } from "./bomPage";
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
      const dnp = parse(await config.text(), { maxAliasCount: 100, version: "1.1" })?.dnp ?? {};
      const marks = { props: dnp.dsn_property ?? defaultMarks.props, values: dnp.dsn_values ?? defaultMarks.values,
        install: dnp.dsn_install_values ?? defaultMarks.install };
      markSignature(marks);
      if (active) setSettings({ file: config, marks });
    })().catch(() => { if (active) setSettings({ file: config }); });
    return () => { active = false; };
  }, [config]);
  if (config && settings?.file !== config) return "";
  const now = config ? settings.marks : defaultMarks;
  if (!now) return "讀不到規則設定檔，無法確認圖面標記設定是否已變更。";
  return markSignature(then) === markSignature(now) ? "" : "目前的上件與不上件標記設定已變更，圖面分類仍依比對當時的設定。";
}
