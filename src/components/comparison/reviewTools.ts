import type { Artifact, ComparisonSession, ReviewReply, TrackRow } from "./types";
import { undetermined } from "./reviewRuleFile.ts";
import { getReviewDevice } from "./reviewDevice.ts";

export function reviewCounts({ result, replies }: ComparisonSession) {
  const { rows, findings } = result;
  const need = rows.filter(row => !row.parent && (row.severity === "ERROR" || row.severity === "WARN"));
  const filled = (row: TrackRow) => replies[row.key]?.disp;
  return {
    total: rows.length, needReply: need.length, needReplyFilled: need.filter(filled).length,
    childRows: rows.filter(row => row.parent).length, fixes: rows.filter(row => filled(row) === "修改").length,
    answered: rows.filter(row => filled(row) && !undetermined(row)).length,
    newErrors: findings.filter(row => row.severity === "ERROR" && row.status === "NEW").length,
    newWarnings: findings.filter(row => row.severity === "WARN" && row.status === "NEW").length,
    changes: findings.filter(row => row.status === "CHANGE").length,
    unresolved: result.capRows.filter(row => row.verdict === "UNRESOLVED").length,
  };
}

export const DISPOSITIONS = ["修改", "刻意設計", "誤報", "待討論", "N/A"];
export const EMPTY_REPLY: ReviewReply = { disp: "", owner: "", target_rev: "", note: "", filled: "" };
export type ReplyPatch = Partial<Pick<ReviewReply, "disp" | "owner" | "target_rev" | "note">>;
export type ReplyPatches = Record<string, ReplyPatch>;
export interface PdfLocation {
  page: number | null | undefined;
  centre: [number, number] | null;
  boxed: boolean | null;
  found?: string[];
}

/** What the page says when PDF.js cannot open the file or draw a page: what happened, what to do, the original text. */
export function pdfProblem(reason: unknown, stage: "open" | "page"): string {
  const name = reason instanceof Error ? reason.name : "";
  const detail = (reason instanceof Error ? reason.message : String(reason)).replace(/\s+/g, " ").trim();
  const why = name === "PasswordException" ? "檔案有密碼"
    : name === "InvalidPDFException" ? "檔案結構損壞或不完整"
    : /memory|allocation/i.test(detail) ? "這台電腦的瀏覽器記憶體不夠" : "";
  const head = stage === "open" ? "這份標註線路圖在網頁裡打不開" : "這一頁在網頁裡畫不出來";
  const technical = detail.length > 160 ? `${detail.slice(0, 159)}…` : detail;
  return `${head}${why ? `：${why}` : ""}。可以按「另開」用瀏覽器內建的 PDF 閱讀器看，或在「報表與完整資料」下載後開啟。${technical ? `（技術訊息：${technical}）` : ""}`;
}

export function describePdfAnnotation(location: PdfLocation | undefined, nets: string[]): string {
  if (location?.page === null) return "未定位到 PDF 頁面。";
  if (location?.page && location.boxed === false) return "只定位到這一頁，圖上沒有框。";
  if (!location?.page || location.boxed !== true || !location.found?.length) {
    return "這份結果沒有記錄完整的框選資訊，標框狀態未知。";
  }
  const labels = [...new Set(location.found)];
  const foundNets = labels.filter(label => nets.includes(label));
  if (foundNets.length) return `net 名已框起來（${foundNets.join("、")}）。`;
  return `已框選相關零件 ${labels.join("、")}。`;
}

/** Use the engine's annotated-PDF sidecars, whose physical pages include the index. */
export function readPdfLocations(artifacts: Artifact[], side: "a" | "b"): Map<string, PdfLocation> {
  const output = new Map<string, PdfLocation>();
  const artifact = artifacts.find(item => item.key === (side === "a" ? "annotations_a" : "annotations"));
  if (!artifact || artifact.bytes.byteLength > 32 * 1024 * 1024) return output;
  try {
    const source = JSON.parse(new TextDecoder().decode(artifact.bytes));
    for (const [key, item] of Object.entries(source?.rows ?? {})) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const centre = row.centre_top;
      output.set(key, {
        page: row.pdf_page === null ? null : Number.isSafeInteger(row.pdf_page) && Number(row.pdf_page) > 0 ? Number(row.pdf_page) : undefined,
        centre: Array.isArray(centre) && centre.length === 2 && centre.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0) ? centre as [number, number] : null,
        boxed: typeof row.boxed === "boolean" ? row.boxed : null,
        found: Array.isArray(row.found) ? row.found.filter((label): label is string => typeof label === "string" && label.length > 0) : undefined,
      });
    }
  } catch { /* Old backups may not have a usable sidecar; leave locations explicitly unknown. */ }
  return output;
}

/** Same root-cause semantics as AutoCheck ui_viewer.with_parents/fold_children. */
export function rootCauseView(all: TrackRow[], matches: TrackRow[], fold: boolean, locations: Map<string, PdfLocation>, revealKey?: string): TrackRow[] {
  const keys = new Set(matches.map(row => row.key));
  for (const row of matches) if (row.parent) keys.add(row.parent);
  return all.filter(row => keys.has(row.key) && (!fold || !row.parent || !keys.has(row.parent)
    || locations.get(row.key)?.boxed === true || row.key === revealKey));
}

export function resumableKey(matches: TrackRow[], key?: string) {
  return key && matches.some(row => row.key === key) ? key : "";
}

export function savedCellsMessage(count: number, now = new Date()) {
  const time = now.toLocaleTimeString("en-GB", { timeZone: "Asia/Taipei", hour12: false });
  return count > 0 ? `已儲存 ${count} 格（${time}）` : "";
}

// Desktop snapshots use the engine's wall clock. Preserve it when there is no offset.
function checkTimestamp(value: string) {
  const wall = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d)(:\d\d(?:\.\d+)?)?)?$/.exec(value);
  return Date.parse(wall ? `${wall[1]}T${wall[2] ?? "00:00"}${wall[3] ?? ":00"}+08:00` : value);
}

export function checkTimeLabel(value: string) {
  const time = checkTimestamp(value);
  if (!Number.isFinite(time)) return value || "未記錄檢查時間";
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return `${value}（未記錄時分）`;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(time);
}

// UUIDv7 keeps runs sortable even when the engine only reports whole seconds.
// Its time prefix is immutable, unlike savedAt, which also changes on review.
export function newRunId(name: string, a: string, b: string) {
  const ms = Date.now().toString(16).padStart(12, "0");
  const uuid = `${ms.slice(0, 8)}-${ms.slice(8)}-7${crypto.randomUUID().slice(15)}`;
  return JSON.stringify([name, a, b, uuid]);
}

const runSuffix = /,"([a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})"\]$/;
export function validRunId(id: string, name: string, a: string, b: string) {
  const uuid = runSuffix.exec(id)?.[1];
  return id === JSON.stringify(uuid ? [name, a, b, uuid] : [name, a, b]);
}

export function byCheckTime(a: ComparisonSession, b: ComparisonSession) {
  const time = (item: ComparisonSession) => {
    const value = checkTimestamp(item.result.meta.generated);
    return Number.isFinite(value) ? value : -Infinity;
  };
  return time(b) - time(a)
    || (runSuffix.exec(b.id)?.[1] ?? "").localeCompare(runSuffix.exec(a.id)?.[1] ?? "")
    || a.id.localeCompare(b.id);
}

export function pdfTarget(url: string, row: TrackRow, location: PdfLocation | undefined, zoom: number, width: number, height: number): string {
  const base = url.split("#")[0];
  if (zoom && location?.page && location.centre) {
    const left = Math.max(0, location.centre[0] * 4 / 3 - width / (zoom / 100) / 2);
    const top = Math.max(0, location.centre[1] * 4 / 3 - Math.max(0, height - 56) / (zoom / 100) / 2);
    return `${base}#page=${location.page}&zoom=${zoom},${Math.round(left)},${Math.round(top)}`;
  }
  return row.dest ? `${base}#nameddest=${encodeURIComponent(row.dest)}` : location?.page ? `${base}#page=${location.page}` : base;
}

// Register edits at the input event, so both exports and reruns can wait for every earlier write.
export function createReviewQueue() {
  let pending = Promise.resolve();
  return {
    write<T>(work: () => Promise<T>): Promise<T> {
      const result = pending.then(work);
      pending = result.then(() => {}, () => {});
      return result;
    },
    settled: () => pending,
  };
}

/** Apply only edited cells to the latest snapshot, once, so batch saves cannot erase other replies. */
export function applyReplyPatches(current: ComparisonSession, patches: ReplyPatches, now = new Date(),
  via = Object.keys(patches).length > 1 ? "批次填寫" : "並排瀏覽"): ComparisonSession {
  const host = getReviewDevice();
  const replies = { ...current.replies };
  const answered = current.reviewState?.answered && { ...current.reviewState.answered };
  const history = [...current.history];
  const rowKeys = new Set([...current.result.rows, ...current.result.heldRows ?? []].map(row => row.key));
  const date = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  for (const [key, patch] of Object.entries(patches)) {
    if (!rowKeys.has(key)) throw new Error("找不到要回覆的追蹤項目，請重新選取。");
    const old = current.replies[key] ?? EMPTY_REPLY;
    const next = { ...old };
    let changed = false;
    for (const field of ["disp", "owner", "target_rev", "note"] as const) {
      if (patch[field] === undefined) continue;
      if (typeof patch[field] !== "string") throw new Error("回覆欄位必須是文字。");
      const value = patch[field].trim();
      if (value === old[field]) continue;
      history.push({ key, field, old: old[field], value, at: now.toISOString(), via, host });
      next[field] = value; changed = true;
    }
    if (changed) {
      replies[key] = { ...next, filled: date };
      if (answered) delete answered[key];
    }
  }
  return history.length === current.history.length ? current : { ...current, replies, history, savedAt: now.toISOString(),
    ...(answered && current.reviewState && { reviewState: { ...current.reviewState, answered } }) };
}

/** Carry the previous finding's identity across a rerun, including changes in spreadsheet row order. */
export function previousReplyContext(previous?: ComparisonSession) {
  if (!previous || !Object.keys(previous.replies).length) return {};
  const previousSubjects: Record<string, object> = {};
  const replyEvidence = { ...previous.result.replyEvidence };
  const legacyRule = (key: string) => /^(BOM_ALT_ORPHAN|BOM_REF_UNRESOLVED)\|(?:#\d+)?$/.exec(key)?.[1];
  const legacyCount = new Map<string, number>();
  for (const key of Object.keys(previous.replies)) {
    const rule = legacyRule(key);
    if (rule) legacyCount.set(rule, (legacyCount.get(rule) ?? 0) + 1);
  }
  for (const key of Object.keys(previous.replies)) {
    const rule = legacyRule(key);
    if (!rule || key in replyEvidence) continue;
    const rows = previous.result.rows.filter(row => row.rule === rule);
    const row = rows.find(row => row.key === key);
    const finding = row && previous.result.findings.find(item => item.id === row.gid && item.rule === rule);
    if (row && finding) previousSubjects[key] = { findingKey: finding.key || "", detail: finding.detail || row.detail, refdes: row.refdes, pins: row.pins };
    // A bare desktop key names no subject: attach it only when it is the rule's sole old reply and the rule has one row.
    else if (rows.length === 1 && legacyCount.get(rule) === 1 && /^[^|]+\|[a-f0-9]{24}$/.test(rows[0].key) && key.endsWith("|")) replyEvidence[key] = rows[0].key;
    else replyEvidence[key] = "";
  }
  return { replies: previous.replies, previousSubjects, replyEvidence };
}

export function relinkReplies(replies: ComparisonSession["replies"], aliases = {} as Record<string, string>) {
  const linked = { ...replies };
  for (const [old, target] of Object.entries(aliases)) {
    if (linked[old] && !linked[target]) {
      linked[target] = linked[old];
      delete linked[old];
    }
  }
  return linked;
}
