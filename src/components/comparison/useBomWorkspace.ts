import { useEffect, useMemo, useState } from "react";
import { readProfiles } from "./profileStore";
import { bomModel, defaultMarks, markSignature, type DrawingSettings } from "./bomPage";
import type { ComparisonResult } from "./types";
import type { RuleProfile } from "./rulePool";

// Replace this adapter with the shared profile hook when the rule editor lands.
async function currentBomProfile(account: string, admin: boolean) {
  const state = await readProfiles(account);
  if (!state.activeId) return null;
  const profile = state.profiles.find(p => p.profile_id === state.activeId);
  if (!profile || (!admin && (profile.options?.dev_unlock || profile.force_on?.length))) {
    throw new Error("無法使用目前設定組，請到 Rule pool 重新選擇。");
  }
  return profile;
}

export function useBomWorkspace(account: string, result: ComparisonResult | undefined, tab: string, admin: boolean) {
  const [current, setCurrent] = useState<{ account: string; admin: boolean; profile: RuleProfile | null; error?: string }>();
  const data = result?.bomLookup;
  useEffect(() => {
    if (!account || !data) return;
    let seq = 0;
    const read = async () => {
      const request = ++seq;
      try {
        const profile = await currentBomProfile(account, admin);
        if (seq === request) setCurrent({ account, admin, profile });
      } catch {
        if (seq === request) setCurrent({ account, admin, profile: null, error: "無法讀取目前設定組。請確認瀏覽器允許本機儲存，再到 Rule pool 選擇設定組。" });
      }
    };
    void read();
    window.addEventListener("focus", read);
    return () => { ++seq; window.removeEventListener("focus", read); };
  }, [account, data, admin, tab]);
  const ready = current?.account === account && current?.admin === admin;
  const profile = ready ? current.profile : null;
  const error = ready ? current.error : "";
  const model = useMemo(() => data && ready && !error ? bomModel(result, profile, admin) : undefined,
    [data, ready, error, result, profile, admin]);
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
