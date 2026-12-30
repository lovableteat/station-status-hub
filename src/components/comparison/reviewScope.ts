import type { ComparisonResult, ComparisonSession, InputManifest, TrackRow } from "./types.ts";
import { alignLiveReplies, storedRows } from "./liveVariants.ts";

/** Compare only the portable file identity. Request-specific temporary folders never identify a board. */
export function sameInput(a?: InputManifest, b?: InputManifest): boolean {
  if (!a || !b || !(Object.keys(a.a.files).length || Object.keys(a.b.files).length)) return false;
  return (["a", "b"] as const).every(side => {
    const x = a[side].files, y = b[side].files;
    return Object.keys(x).length === Object.keys(y).length && Object.entries(x).every(([role, f]) =>
      f.name === y[role]?.name && f.size === y[role].size && f.sha256 === y[role].sha256);
  });
}
export function jaccard(x: Iterable<string> = [], y: Iterable<string> = []): number | null {
  const a = new Set(x), b = new Set(y);
  if (!a.size || !b.size) return null;
  const n = [...a].filter(r => b.has(r)).length;
  return n / (a.size + b.size - n);
}
export function allRows(result: ComparisonResult) { return storedRows(result); }
type Identity = Pick<TrackRow, "key" | "fingerprint">;
export function classifyReplies(replies: Identity[], current: Identity[]) {
  const by = new Map(current.map(r => [r.key, r.fingerprint]));
  const carry: string[] = [], changed: string[] = [], gone: string[] = [];
  for (const { key, fingerprint } of replies) {
    if (!by.has(key)) gone.push(key);
    else if (fingerprint && by.get(key) === fingerprint) carry.push(key);
    else changed.push(key);
  }
  return { carry: carry.length, changed: changed.length, gone: gone.length,
    carry_keys: carry.sort(), changed_keys: [...new Set(changed)].sort(), gone_keys: [...new Set(gone)].sort() };
}

// Results from before 0.5.1 carry neither a fingerprint nor an input manifest. They do keep the tool's own text of every row
// and the SHA-256 of the design files, so the same two questions can be answered from what they recorded.
const groupTitles: Record<string, RegExp> = {
  STUFF_CHANGED: /^p\S* [^]*: \d+ (?=part\(s\) )/, PART_SYMBOL_CHANGED: /^p\S* [^]*: \d+ (?=symbol\/value )/,
  MLCC_DERATING: /^\d+ x (?=[\d.]+ V MLCC )/, NON_MLCC_RATIO: /^\d+ x (?=non-MLCC )/,
};
/** The fields of review_store.fingerprint, compared one by one. */
function sameStatement(a: TrackRow, b: TrackRow) {
  const fields = (r: TrackRow) => [r.rule, r.key, r.dgReason && r.toolSeverity ? r.toolSeverity : r.severity, r.status,
    r.refdes.join(", "), r.pins.join(", "), r.nets.join(", "), groupTitles[r.rule] ? r.title.replace(groupTitles[r.rule], "") : r.title, r.detail];
  return JSON.stringify(fields(a)) === JSON.stringify(fields(b));
}
// Desktop includes its working folder, while web and server use the portable "datasheets" name.
// Ignore only that directory in the engine's instruction, never the part, address or actual diagnosis.
function sameDatasheetHint(a: TrackRow, b: TrackRow) {
  if (a.rule !== "I2C_LIB_MISSING" || b.rule !== a.rule || a.detail === b.detail ||
      (a.fingerprint && !a.fingerprint.startsWith("v1:")) || !b.fingerprint?.startsWith("v1:")) return false;
  const portable = (detail: string) => detail.replace(
    /^(把 datasheet PDF 放進 )(?:[^\r\n]*[\\/])datasheets(?= \(檔名用料號，例 MP5926GF\.pdf\))/m, "$1datasheets");
  return sameStatement({ ...a, detail: portable(a.detail) }, { ...b, detail: portable(b.detail) });
}

const recordedRoles = ["pstxnet", "pstxprt", "pstchip", "bom", "dsn"];
function sameRecordedSources(old: ComparisonResult, manifest?: InputManifest) {
  return !!manifest && (["a", "b"] as const).every(side => {
    const before = new Map(old.meta[side].sources.map(f => [String(f.role), f.sha256]));
    const now = manifest[side].files;
    return recordedRoles.some(role => before.has(role))
      && recordedRoles.every(role => before.has(role) ? !!before.get(role) && before.get(role) === now[role]?.sha256 : !now[role]);
  });
}
export function reviewScope(source: ComparisonSession, next: ComparisonResult) {
  const incoming = new Map(allRows(next).map(row => [row.key, row]));
  const previous = alignLiveReplies(source, next, incoming);
  const old = previous.result, a = old.engine051, b = next.engine051;
  const sameName = old.meta.a.label === next.meta.a.label && old.meta.b.label === next.meta.b.label;
  const by = new Map(allRows(old).map(row => {
    const target = incoming.get(row.key);
    const equivalent = target && ((!row.fingerprint && sameStatement(row, target)) || sameDatasheetHint(row, target));
    return [row.key, equivalent ? target.fingerprint : row.fingerprint];
  }));
  const replies = Object.entries(previous.replies).filter(([, r]) => r.disp || r.owner || r.target_rev || r.note)
    .map(([key]) => ({ key, fingerprint: by.get(key) }));
  return { sameName, sameInput: sameName && (a ? sameInput(a.manifest, b?.manifest) : sameRecordedSources(old, b?.manifest)),
    overlapA: jaccard(a?.refdes.a, b?.refdes.a), overlapB: jaccard(a?.refdes.b, b?.refdes.b),
    ...classifyReplies(replies, [...incoming.values()]) };
}
