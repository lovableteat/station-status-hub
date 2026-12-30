import { useCallback, useEffect, useRef, useState } from "react";
import { pushWorkspaceHistory, replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import { clearBomLocation } from "./bomPage";
import { clearComparisonFilters, filterKeys, readReviewMode, type ReviewMode, readComparisonFilters, runToken, writeComparisonFilter, type ComparisonFilters } from "./filters";

export function useComparisonFilters() {
  const [filters, setFilters] = useState(() => readComparisonFilters(window.location.search));
  const beforePower = useRef<Partial<Record<"review" | "batch", ComparisonFilters>>>({});
  useEffect(() => {
    const restore = () => setFilters(readComparisonFilters(window.location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const commit = useCallback((url: URL, push = false) => {
    if (url.href !== window.location.href) (push ? pushWorkspaceHistory : replaceWorkspaceHistory)(url);
    setFilters(readComparisonFilters(url.search));
  }, []);
  const update = <K extends keyof ComparisonFilters>(key: K, value: ComparisonFilters[K]) => {
    const url = new URL(window.location.href);
    const mode = readReviewMode(url.searchParams) === "batch" ? "batch" : "review";
    if (key === "power") {
      if (value === "restore") {
        const previous = beforePower.current[mode] ?? readComparisonFilters("?comparisonTab=review");
        clearComparisonFilters(url);
        for (const name of Object.keys(filterKeys) as (keyof typeof filterKeys)[]) writeComparisonFilter(url, name, previous[name]);
        delete beforePower.current[mode];
        commit(url, true);
        return;
      }
      if (filters.power === "all") beforePower.current[mode] = filters;
    }
    writeComparisonFilter(url, key, value);
    commit(url, key === "tab" || key === "power" || key === "undetermined");
  };
  const openLibraryImport = () => {
    const url = new URL(window.location.href);
    writeComparisonFilter(url, "tab", "library");
    url.searchParams.set("libraryPanel", "import");
    commit(url, true);
  };
  const changeReviewMode = (mode: ReviewMode) => {
    const url = new URL(window.location.href);
    if (mode === "side") url.searchParams.delete("compareReviewMode");
    else url.searchParams.set("compareReviewMode", mode);
    commit(url);
  };
  const clear = () => {
    const url = new URL(window.location.href);
    clearComparisonFilters(url);
    commit(url);
  };
  const openReview = (kind: "group" | "key", value: string, run: string) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("compareReviewMode");
    writeComparisonFilter(url, "tab", "review");
    clearComparisonFilters(url);
    url.searchParams.delete(filterKeys.severity);
    url.searchParams.delete(filterKeys.status);
    url.searchParams.set("compareRun", runToken(run));
    url.searchParams.set(filterKeys[kind], value);
    commit(url, true);
  };
  const selectRun = useCallback((id: string) => {
    const url = new URL(window.location.href);
    clearBomLocation(url.searchParams);
    url.searchParams.delete("noBomPrefix");
    if (id) url.searchParams.set("compareRun", runToken(id));
    else url.searchParams.delete("compareRun");
    url.searchParams.delete(filterKeys.group);
    url.searchParams.delete(filterKeys.key);
    beforePower.current = {};
    if (url.searchParams.has(filterKeys.power)) url.searchParams.delete(filterKeys.severity);
    if (url.searchParams.has("compareBatchPowerFrom")) url.searchParams.delete("compareBatchSeverity");
    for (const key of [filterKeys.power, filterKeys.undetermined]) {
      url.searchParams.delete(key);
      url.searchParams.delete(key.replace(/^compare/, "compareBatch"));
    }
    commit(url);
  }, [commit]);
  const params = new URLSearchParams(window.location.search);
  const runId = params.get("compareRun") || (filters.tab === "bom" || filters.tab === "nobom" ? params.get("bomRun") : null);
  return { filters, update, clear, openReview, openLibraryImport, selectRun, runId, reviewMode: readReviewMode(params), changeReviewMode, commit };
}
