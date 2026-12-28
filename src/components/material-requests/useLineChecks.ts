import { useEffect, useMemo, useState } from "react";
import type { BomCompareResult } from "./bomCompare";
import { checkGroups, explainLine, readCitations, type Finding, type Status } from "./bomManufacturerEvidence";

export const checkLabels = {
  any: "主料或替代料有疑問", spec: "逐顆規格有差異", name: "品名可能寫錯", mismatch: "料的規格不同", review: "待查證",
} as const;
export type CheckFilter = keyof typeof checkLabels;
export function includesCheck(lines: Finding[], filter: CheckFilter) {
  return lines.some(f => {
    if (filter === "any") return f.category !== "ok";
    if (filter === "spec") return f.differences.length > 0 || ["name", "nv", "mismatch"].includes(f.category);
    if (filter === "name") return f.category === "name" || f.category === "nv";
    if (filter === "review") return f.category === "review" || f.category === "unlisted";
    return f.category === filter;
  });
}

// Only the preference is persistent. Cache public part lookups in this tab, scoped to one account.
const cache = new Map<string, Map<string, Status>>();
function savedPreference(key: string) {
  try { return !!key && localStorage.getItem(key) === "yes"; } catch { return false; }
}

export function useLineChecks(result: BomCompareResult | undefined, account: string, ready: boolean) {
  const { groups, requests } = useMemo(() => checkGroups(result?.mode === "69-nv" ? result.rows : []), [result]);
  const pref = account && "bom-compare:manufacturer-search:" + account;
  const [enabledFor, setEnabledFor] = useState<string | undefined>(() => savedPreference(pref) ? pref : undefined);
  const enabled = pref === enabledFor;
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState({ sources: new Map<string, Status>(), error: "", account });
  const sources = useMemo(() => status.account === account ? status.sources : new Map<string, Status>(), [status, account]);
  useEffect(() => {
    const saved = cache.get(account) ?? new Map<string, Status>();
    if (account) cache.set(account, saved);
    const state = new Map<string, Status>();
    const todo = [...requests].filter(([key]) => !saved.has(key));
    const run = enabled && ready && todo.length > 0;
    for (const key of requests.keys()) {
      const prior = saved.get(key);
      if (prior) state.set(key, prior);
      else if (run) state.set(key, "pending");
    }
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (error = "") => {
      if (!signal.aborted) setStatus({ sources: new Map(state), error, account });
    };
    publish();
    if (!run) return;
    const search = async () => {
      const { createManufacturerSearch } = await import("./bomManufacturerSearch");
      const query = await createManufacturerSearch(signal);
      // A failed API or exhausted quota stops the queue. Resume skips every completed lookup.
      for (const [key, request] of todo) {
        signal.throwIfAborted();
        const hits = await query(request, signal);
        signal.throwIfAborted();
        const outcome = readCitations(request, hits);
        saved.set(key, outcome);
        state.set(key, outcome);
        publish();
      }
    };
    const start = window.setTimeout(() => {
      void search().catch(error => {
        if (signal.aborted) return;
        for (const [key, value] of state) if (value === "pending") state.set(key, "error");
        publish(error instanceof Error ? error.message : "查詢中斷，請稍後再試。");
      });
    }, 500);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [requests, ready, enabled, attempt, account]);

  const findings = useMemo(() => new Map(Array.from(groups, ([id, items]) =>
    [id, items.map(item => explainLine(item, sources))] as const)), [groups, sources]);
  const totals = useMemo(() => {
    const all = [...findings.values()];
    return (Object.keys(checkLabels) as CheckFilter[]).map(key => ({
      key, total: all.filter(lines => includesCheck(lines, key)).length,
    }));
  }, [findings]);
  const done = [...sources.values()].filter(value => value !== "pending" && value !== "error").length;
  const found = [...sources.values()].filter(value => typeof value === "object").length;
  const toggle = () => {
    if (!enabled && !window.confirm("開啟後，每次 69 BOM 比對 NV 都會自動查原廠，包含重開紀錄。這次最多查 " +
      (requests.size - done) + " 個料號，會使用網站的 OpenAI 搜尋額度。\n\n只送出廠牌和廠商料號，不傳檔案、位號、PEGA 料號或專案名稱。可隨時關閉。")) return;
    try { if (pref) localStorage.setItem(pref, enabled ? "no" : "yes"); } catch { /* Use in memory only. */ }
    setEnabledFor(enabled ? undefined : pref);
  };
  return { findings, totals, toggle, sources, enabled, done, found, total: requests.size, error: status.error, retry: () => setAttempt(n => n + 1) };
}
