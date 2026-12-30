import { useCallback, useEffect, useRef, useState } from "react";
import { useUser } from "@/components/auth/UserContext";
import { usePermissions } from "@/hooks/usePermissions";
import { readProfiles, type ProfileState } from "./profileStore";
import { currentRules, switchesOf } from "./ruleProfileModel";
import type { RuleEvaluation, RuleRequest } from "./rulePool";
import type { EngineRuntime } from "./runtime";
import { activeRuleFile } from "./ruleFile";

const changed = "comparison-profile-change";
export function notifyRuleProfile(accountId: string) {
  window.dispatchEvent(new CustomEvent(changed, { detail: accountId }));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(changed);
    channel.postMessage(accountId);
    channel.close();
  }
}

/** Shared by the editor, review and exports. Reading a draft never starts the Python runtime. */
export function useRuleProfile() {
  const { user } = useUser();
  const { isAdmin } = usePermissions();
  const accountId = user?.userId ?? "";
  const [data, setData] = useState<{ account: string; state?: ProfileState; error?: string }>();
  const version = useRef(0);
  const reload = useCallback(async () => {
    const request = ++version.current;
    try {
      const state = await readProfiles(accountId);
      if (request === version.current) setData({ account: accountId, state });
    } catch {
      if (request === version.current) setData({ account: accountId, error: "讀不到設定組，請確認瀏覽器允許本機儲存，再重新讀取。" });
    }
  }, [accountId]);
  useEffect(() => {
    void reload();
    const refresh = (event: CustomEvent<string>) => { if (event.detail === accountId) void reload(); };
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(changed);
    if (channel) channel.onmessage = event => { if (event.data === accountId) void reload(); };
    window.addEventListener(changed, refresh);
    const invalidate = () => { ++version.current; };
    return () => { invalidate(); channel?.close(); window.removeEventListener(changed, refresh); };
  }, [accountId, reload]);
  const current = data?.account === accountId ? data : undefined;
  const state = current?.state;
  let error = current?.error ?? "";
  let selection: ReturnType<typeof currentRules> = { saved: null, profile: null, name: current ? "設定組無法使用" : "正在讀取設定組", dirty: false };
  if (state) {
    try { selection = currentRules(state, isAdmin); }
    catch (e) { error = (e as Error).message; }
  }
  return { ...selection, accountId, state, isAdmin, reload, error, loading: !current };
}

export type RuleSelection = ReturnType<typeof useRuleProfile>;

export function useComparisonRules(runtime: EngineRuntime, config: File | undefined, check: boolean) {
  const selection = useRuleProfile();
  const { state, profile: editorProfile, isAdmin, error, loading } = selection;
  const activeFile = activeRuleFile(state?.ruleFiles);
  const [skipHash, skip] = useState("");
  const skipFile = !!activeFile && skipHash === activeFile.file_sha256;
  const skipNext = (on: boolean) => skip(on ? activeFile?.file_sha256 ?? "" : "");
  const request = useCallback(async <T,>(action: RuleRequest) => {
    if (config && config.size > 2 * 1024 * 1024) throw new Error("規則設定 YAML 超過 2 MiB，請更換檔案。");
    const historical = action.action === "evaluate" && action.catalog !== undefined;
    return runtime.request<T>("rulepool", { ruleFile: historical ? undefined : activeFile?.raw,
      confirmations: state?.confirmations, ...action, isAdmin, config: await config?.text() });
  }, [config, runtime, isAdmin, activeFile, state?.confirmations]);
  const [checked, setChecked] = useState<{ state: ProfileState; request: typeof request; message: string; evaluation?: RuleEvaluation }>();
  const required = !!state && !error && !!(editorProfile || activeFile || (check && config));
  useEffect(() => {
    if (!required) return;
    let ignore = false;
    void request<RuleEvaluation>({ action: "evaluate", profile: editorProfile })
      .then(e => {
        if (activeFile && !("appliedProfile" in e)) throw new Error("請更新比對伺服器至 0.6.0 或改用瀏覽器模式。");
        const message = e.unconfirmed.length && !("appliedProfile" in e) ? "涵蓋缺口尚未確認，請到 Rule pool 確認並儲存。" : "";
        if (!ignore) setChecked({ state, request, message, evaluation: e });
      })
      .catch(e => { if (!ignore) setChecked({ state, request, message: "讀不到設定組，請到 Rule pool 檢查。" + e.message }); });
    return () => { ignore = true; };
  }, [required, editorProfile, activeFile, request, state]);
  const pending = required && (checked?.state !== state || checked?.request !== request);
  const blocker = error || (loading || pending ? "正在核對設定組…" : required ? checked?.message : "");
  const evaluation = required && !pending ? checked?.evaluation : undefined;
  const profile = evaluation?.appliedProfile === undefined ? editorProfile : evaluation.appliedProfile;
  return { ...selection, profile, editorProfile, request, pending, blocker, switches: switchesOf(profile),
    activeFile, skipFile, skipNext, waitingFor: evaluation?.unconfirmed ?? [],
    customDnp: evaluation?.customDnp ?? Boolean(editorProfile?.options?.not_populated || config),
    options: { ruleProfile: editorProfile, isAdmin, confirmations: state?.confirmations,
      ...(activeFile && { ruleFile: activeFile.raw, ruleFileSkip: skipFile }) } };
}
