import type { ComparisonResult, ComparisonSession, InputManifest, TrackRow } from "./types.ts";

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
export function allRows(result: ComparisonResult) { return [...result.rows, ...result.heldRows ?? []]; }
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
export function reviewScope(previous: ComparisonSession, next: ComparisonResult) {
  const old = previous.result, a = old.engine051, b = next.engine051;
  const sameName = old.meta.a.label === next.meta.a.label && old.meta.b.label === next.meta.b.label;
  const by = new Map(allRows(old).map(row => [row.key, row.fingerprint]));
  const replies = Object.entries(previous.replies).filter(([, r]) => r.disp || r.owner || r.target_rev || r.note)
    .map(([key]) => ({ key, fingerprint: by.get(key) }));
  return { sameName, sameInput: sameName && sameInput(a?.manifest, b?.manifest),
    overlapA: jaccard(a?.refdes.a, b?.refdes.a), overlapB: jaccard(a?.refdes.b, b?.refdes.b),
    ...classifyReplies(replies, allRows(next)) };
}
