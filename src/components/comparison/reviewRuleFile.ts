import type { ComparisonSession, TrackRow } from "./types.ts";

/** The record sent with a rule-file result, including what the user saw at the time of a reply. */
type RuleRecord = Record<string, unknown>;
export interface PastStatement {
  severity: string;
  record?: RuleRecord;
}

function record(row: TrackRow): RuleRecord | undefined {
  const data = row.evidence?.rulefile;
  return data && typeof data === "object" && !Array.isArray(data) ? data as RuleRecord : undefined;
}

export function undetermined(row: TrackRow) {
  return row.severity === "INFO" && record(row)?.state === "無法判定";
}

export function undeterminedCounts(rows: TrackRow[], catalog: RuleRecord[] = []) {
  const errors = new Set(catalog.filter(r => r.severity === "ERROR").map(r => r.id));
  let total = 0, bad = 0, entries = 0;
  for (const row of rows) {
    if (!undetermined(row)) continue;
    const { key, digest } = record(row)!;
    // All the results of a rule that can only be settled with a BOM share one review row.
    const n = Array.isArray(key) && key.length === 1 && key[0] === "no_bom" && Array.isArray(digest)
      ? Math.max(1, digest.length) : 1;
    entries++;
    total += n;
    if (errors.has(row.rule)) bad += n;
  }
  return { total, bad, entries };
}

/** Equality of JSON values from a reply record, independent of the key order in a restored backup. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as RuleRecord, y = b as RuleRecord;
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every(k =>
    Object.prototype.hasOwnProperty.call(y, k) && same(x[k], y[k]));
}

export function atReply(row: TrackRow, previous?: PastStatement): PastStatement {
  const data = record(row);
  return previous ?? { severity: row.toolSeverity || row.severity, ...(data && { record: data }) };
}

// The Python fingerprint already decides whether the answer carries. A changed digest alone still carries.
export function valueChange(row: TrackRow, previous?: PastStatement) {
  const old = previous?.record, now = record(row);
  if (now && old && old.digest != null && !same(old.digest, now.digest))
    return { before: String(old.text ?? ""), after: String(now.text ?? "") };
}

export function conditionMoved(row: TrackRow, previous?: PastStatement) {
  const old = previous?.record, now = record(row);
  return !!(old && now && (!old.cond || !now.cond || !same(old.cond, now.cond)));
}

export function changeReason(row: TrackRow, session: ComparisonSession) {
  const previous = session.reviewState?.previous?.[row.key];
  const old = previous?.record, now = record(row);
  const levels = ["INFO", "WARN", "ERROR"];
  const raised = previous && session.reviewState?.changed[row.key]?.disp && row.severity !== "INFO"
    && levels.includes(previous.severity) && levels.indexOf(row.toolSeverity || row.severity) > levels.indexOf(previous.severity)
    ? `嚴重度從 ${previous.severity} 升為 ${row.toolSeverity || row.severity}` : "";
  if (old && now) {
    const reason = conditionMoved(row, previous) ? "SKU 欄或 BOM 來源已變"
      : old.dict !== now.dict || old.settings !== now.settings ? "判定方式已變"
      : old.hash === now.hash ? "判定結果已變"
      : Array.isArray(old.key) && old.key[0] === "no_bom" ? "缺 BOM 的檢查對象已變" : "規則或檢查對象已變";
    return raised ? reason + "，" + raised : reason;
  }
  return raised || "內容已變";
}
