import { ruleName } from "./ruleNames.ts";
import { undetermined } from "./reviewRuleFile.ts";
import type { FindingWording, ReviewReply, TrackRow } from "./types";

export const comparisonTabs = ["compare", "coupon", "review", "power", "i2c", "control", "library", "diagram", "rules", "bom", "nobom"] as const;
export type ComparisonTab = typeof comparisonTabs[number];
export const filterKeys = { query: "compareSearch", status: "compareStatus", owner: "compareOwner", severity: "compareSeverity", category: "compareCategory", rule: "compareRule", page: "comparePage", disposition: "compareDisposition", key: "compareKey", group: "compareGroup", power: "comparePowerFrom", undetermined: "compareUndetermined" } as const;
export type ReviewMode = "side" | "batch" | "list";
export const readReviewMode = (params: URLSearchParams): ReviewMode => {
  const mode = params.get("compareReviewMode");
  return mode === "batch" || mode === "list" ? mode : "side";
};
const batchParam = (key: string) => key.replace(/^compare/, "compareBatch");
const batchActive = (params: URLSearchParams) => params.get("comparisonTab") === "review" && readReviewMode(params) === "batch";
export type FilterKey = keyof typeof filterKeys;
export type ComparisonFilters = Record<FilterKey, string> & { tab: ComparisonTab };
export const statusLabels: Record<string, string> = Object.assign(Object.create(null), { NEW: "新增問題", EXISTING: "既有問題", CHANGE: "改版差異", none: "未選取任何狀態" });
export const severityOptions = ["ERROR", "WARN", "INFO"];
export const findingSeverityLabels: Record<string, string> = Object.assign(Object.create(null), { ERROR: "錯誤", WARN: "警告", INFO: "提示" });
export const findingStatusLabels: Record<string, string> = Object.assign(Object.create(null), { NEW: "新增", EXISTING: "舊版就有", CHANGE: "改版差異" });
const statusOptions = ["NEW", "EXISTING", "CHANGE"];
const reviewSearch = "compareReviewSearch";
const legacyRevision = "compareRevisionStatus";
const replyOnly = ["key", "group", "owner", "disposition", "power", "undetermined"] as const;
const isFillState = (value: string | null) => value === "unfilled" || value === "filled";
const multi = (value: string | null, options: string[]) => {
  if (value === "none") return "none";
  const values = value?.split(",") ?? [];
  return values.length && values.every(item => options.includes(item)) ? [...new Set(values)].join(",") : "all";
};
const includes = (selection: string, value: string) => selection === "all" || selection.split(",").includes(value);

/** A short code for a saved result, for the compareRun link parameter. The result's id is JSON of its name and
 *  version labels; those stay out of the address bar (a reload sends the address to the hosting server). */
export function runToken(id: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let index = 0; index < id.length; index += 1) {
    const code = id.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ ((code << 5) | (code >>> 3)) ^ index, 0x85ebca6b) >>> 0;
  }
  return `r${a.toString(36)}${b.toString(36)}`;
}

export function readComparisonFilters(search: string): ComparisonFilters {
  const params = new URLSearchParams(search);
  if (batchActive(params)) {
    const scoped = new URLSearchParams({ comparisonTab: "review" });
    for (const param of Object.values(filterKeys)) {
      const value = params.get(batchParam(param));
      if (value !== null) scoped.set(param, value);
    }
    return readComparisonFilters(scoped.toString());
  }
  const requested = params.get("comparisonTab") as ComparisonTab;
  let tab = comparisonTabs.includes(requested) ? requested : !requested && params.has("bomRun") ? "bom" : "compare";
  const oldStatus = params.get(filterKeys.status);
  const legacyFill = isFillState(oldStatus);
  // Reply-only links from the former combined list still open their actual tracking rows.
  if (tab === "compare" && (legacyFill || replyOnly.some(key => {
    const value = params.get(filterKeys[key]);
    return value && (key === "group" || key === "key" || value !== "all");
  }))) tab = "review";
  let status = oldStatus === "none" ? "none" : multi(oldStatus, statusOptions);
  const revision = params.get(legacyRevision);
  if (revision !== null) {
    const second = multi(revision, statusOptions);
    if (status === "all") status = second;
    else if (second !== "all") status = status.split(",").filter(item => includes(second, item)).join(",") || "none";
  } else if (oldStatus === null && tab === "compare") status = "NEW,CHANGE";
  let disposition = params.get(filterKeys.disposition) || "all";
  if (legacyFill && disposition === "all") disposition = oldStatus!;
  else if (oldStatus === "unfilled" && disposition !== "unfilled" || oldStatus === "filled" && disposition === "unfilled") disposition = "none";
  return {
    tab, status,
    power: ["ERROR", "WARN"].includes(params.get(filterKeys.power) ?? "") ? params.get(filterKeys.power)! : "all",
    undetermined: params.get(filterKeys.undetermined) === "show" ? "show" : "all",
    query: (tab === "review" ? params.get(reviewSearch) : null) ?? params.get(filterKeys.query) ?? "", key: params.get(filterKeys.key) ?? "", group: params.get(filterKeys.group) ?? "",
    owner: params.get(filterKeys.owner) || "all", rule: params.get(filterKeys.rule) || "all",
    category: params.get(filterKeys.category) || "all", page: params.get(filterKeys.page) || "all",
    severity: params.has(filterKeys.severity) ? multi(params.get(filterKeys.severity), severityOptions) : tab === "review" && (params.get(filterKeys.key) || params.get(filterKeys.group)) ? "all" : "ERROR,WARN",
    disposition,
  };
}

// A shared review URL written before the searches were separated used compareSearch.
function migrateReviewSearch(params: URLSearchParams, tab: ComparisonTab) {
  if (tab === "review" && !params.has(reviewSearch) && params.has(filterKeys.query)) {
    params.set(reviewSearch, params.get(filterKeys.query)!);
    params.delete(filterKeys.query);
  }
}

export function writeComparisonFilter(url: URL, key: FilterKey | "tab", value: string) {
  // Migrate both legacy controls together before editing either one or changing tabs.
  const params = url.searchParams;
  if (key === "power" && (value === "ERROR" || value === "WARN")) {
    clearComparisonFilters(url);
    writeComparisonFilter(url, "severity", "INFO");
  }
  if (batchActive(params) && key !== "tab") {
    const param = batchParam(filterKeys[key]);
    if (value && (value !== "all" || ["status", "severity", "query"].includes(key))) params.set(param, value);
    else params.delete(param);
    return;
  }
  const current = readComparisonFilters(url.search);
  migrateReviewSearch(params, current.tab);
  if (isFillState(params.get(filterKeys.status)) || params.has(legacyRevision)) {
    params.set(filterKeys.status, current.status);
    if (current.disposition !== "all") params.set(filterKeys.disposition, current.disposition);
    params.delete(legacyRevision);
  }
  if (key === "tab") {
    if (value !== "bom" && value !== "review") {
      for (const field of ["bomRun", "bomSide", "bomRef"]) params.delete(field);
    }
    if (value === "review" && params.has(filterKeys.query) && !params.has(reviewSearch)) params.set(reviewSearch, "");
    if (value === "compare") {
      params.delete("comparisonTab");
      for (const field of replyOnly) params.delete(filterKeys[field]);
    } else params.set("comparisonTab", value);
  } else {
    if (current.tab === "review") params.set("comparisonTab", "review");
    if (key === "query" && current.tab === "review") {
      if (value || params.has(filterKeys.query)) params.set(reviewSearch, value);
      else params.delete(reviewSearch);
      return;
    }
    if (value && (value !== "all" || ["status", "severity", "query", "key", "group"].includes(key))) params.set(filterKeys[key], value);
    else params.delete(filterKeys[key]);
  }
}

export function clearComparisonFilters(url: URL) {
  if (batchActive(url.searchParams)) {
    for (const param of Object.values(filterKeys)) url.searchParams.delete(batchParam(param));
    url.searchParams.set(batchParam(filterKeys.severity), "all");
    return;
  }
  const { tab } = readComparisonFilters(url.search);
  migrateReviewSearch(url.searchParams, tab);
  for (const param of Object.values(filterKeys)) {
    if (param !== filterKeys.query || tab !== "review") url.searchParams.delete(param);
  }
  if (tab === "review") {
    if (url.searchParams.has(filterKeys.query)) url.searchParams.set(reviewSearch, "");
    else url.searchParams.delete(reviewSearch);
  }
  url.searchParams.delete(legacyRevision);
  if (tab === "review") url.searchParams.set("comparisonTab", "review");
  url.searchParams.set(filterKeys.status, "all");
  url.searchParams.set(filterKeys.severity, "all");
}

export type Finding = Pick<TrackRow, "category" | "severity" | "status" | "rule" | "title" | "page" | "page_title" | "detail" | "key" | "refdes" | "nets" | "pins" | "wording"> & { id: string; index: number };

export function readFindings(records: Record<string, unknown>[], wording?: FindingWording[]): Finding[] {
  const findings = records.map((record, index) => {
    const text = (key: string) => typeof record[key] === "string" ? record[key] as string : "";
    const list = (key: string): string[] => Array.isArray(record[key]) ? record[key].filter(value => typeof value === "string") : [];
    return { index, id: text("id"), key: text("key"), category: text("category"), severity: text("severity"), status: text("status"),
      rule: text("rule"), title: text("title"), detail: text("detail"), page_title: text("page_title"),
      page: typeof record.page === "number" ? record.page : null, refdes: list("refdes"), nets: list("nets"), pins: list("pins") };
  });
  if (!wording) return findings;
  return wording.map(({ index, ...display }) => ({ ...findings[index], wording: display }));
}

export function findingRefdes(refdes: string[]) {
  const first = refdes.slice(0, 8).join(", ");
  return refdes.length > 8 ? `${first} 等 ${refdes.length} 顆` : first;
}

function matchesRow(row: Omit<Finding, "id" | "index">, filters: ComparisonFilters, also = false) {
  return includes(filters.status, row.status) && (also || includes(filters.severity, row.severity)) && includes(filters.rule, row.rule)
    && (filters.category === "all" || row.category === filters.category)
    && (filters.page === "all" || String(row.page ?? "unknown") === filters.page);
}

function matchesQuery(row: Finding, query: string, names?: Record<string, string>) {
  return !query || [row.id, row.key, row.rule, ruleName(row.rule, names), row.title, row.detail, row.wording?.tag,
    row.wording?.title, row.wording?.detail, row.page_title, ...row.refdes, ...row.nets, ...row.pins].join(" ").toLocaleLowerCase().includes(query);
}

export function filterFindings(rows: Finding[], filters: ComparisonFilters, names?: Record<string, string>) {
  const query = filters.query.trim().toLocaleLowerCase();
  return rows.filter(row => matchesRow(row, filters) && matchesQuery(row, query, names));
}

export function filterTrackingRows(rows: TrackRow[], replies: Record<string, ReviewReply>, filters: ComparisonFilters, mode: ReviewMode = "side"): TrackRow[] {
  const search = filters.query.trim();
  const query = mode === "list" ? search.toLocaleLowerCase() : search.toUpperCase();
  return rows.filter(row => {
    if (filters.power && filters.power !== "all" && (row.dgReason !== "Power" || row.toolSeverity !== filters.power)) return false;
    const optional = undetermined(row);
    if ((filters.key && row.key !== filters.key) || (filters.group && row.gid !== filters.group)
      || !matchesRow(row, filters, optional && filters.undetermined === "show")) return false;
    if (optional && ["filled", "unfilled"].includes(filters.disposition)) return false;
    const reply = replies[row.key];
    const disp = reply?.disp || "";
    if (filters.disposition === "none" || (filters.disposition === "filled" && !disp) || (filters.disposition === "unfilled" && disp)) return false;
    if (!["all", "filled", "unfilled"].includes(filters.disposition) && filters.disposition !== disp) return false;
    if (filters.owner === "unassigned" && reply?.owner) return false;
    if (!["all", "unassigned"].includes(filters.owner) && reply?.owner !== filters.owner) return false;
    if (!query) return true;
    const fields = [row.refdes.join(", "), row.nets.join(", "), row.rule, reply?.owner];
    if (mode === "list") {
      return [...fields, row.title, row.key, row.wording?.title, row.wording?.detail].join(" ").toLocaleLowerCase().includes(query);
    }
    return [...fields, (row.wording ?? row).title, row.key].join(" ").toUpperCase().includes(query);
  });
}
