import { useEffect, useState } from "react";
import { pushWorkspaceHistory, replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import { clearComparisonFilters, filterKeys, readComparisonFilters, runToken, writeComparisonFilter, type ComparisonFilters } from "./filters";

export function useComparisonFilters() {
  const [filters, setFilters] = useState(() => readComparisonFilters(window.location.search));
  useEffect(() => {
    const restore = () => setFilters(readComparisonFilters(window.location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const commit = (url: URL, push = false) => {
    if (url.href !== window.location.href) (push ? pushWorkspaceHistory : replaceWorkspaceHistory)(url);
    setFilters(readComparisonFilters(url.search));
  };
  const update = <K extends keyof ComparisonFilters>(key: K, value: ComparisonFilters[K]) => {
    const url = new URL(window.location.href);
    writeComparisonFilter(url, key, value);
    commit(url, key === "tab");
  };
  const clear = () => {
    const url = new URL(window.location.href);
    clearComparisonFilters(url);
    commit(url);
  };
  const openReview = (kind: "group" | "key", value: string, run: string) => {
    const url = new URL(window.location.href);
    writeComparisonFilter(url, "tab", "review");
    clearComparisonFilters(url);
    url.searchParams.delete(filterKeys.severity);
    url.searchParams.delete(filterKeys.status);
    url.searchParams.set("compareRun", runToken(run));
    url.searchParams.set(filterKeys[kind], value);
    commit(url, true);
  };
  const selectRun = (id: string) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("compareRun", runToken(id));
    else url.searchParams.delete("compareRun");
    url.searchParams.delete(filterKeys.group);
    url.searchParams.delete(filterKeys.key);
    commit(url);
  };
  const runId = new URLSearchParams(window.location.search).get("compareRun");
  return { filters, update, clear, openReview, selectRun, runId };
}
