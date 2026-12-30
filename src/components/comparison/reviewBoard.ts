import type { ComparisonSession, ReviewReply, TrackRow } from "./types.ts";
import { allRows, reviewScope } from "./reviewScope.ts";
import { applyReplyPatches, newRunId, type ReplyPatches } from "./reviewTools.ts";
import { alignLiveReplies } from "./liveVariants.ts";
import { atReply, changeReason, valueChange, type PastStatement } from "./reviewRuleFile.ts";

type Session = ComparisonSession;
export type ReviewState = { baseName: string; pending: boolean; changed: Record<string, ReviewReply>;
  previous?: Record<string, PastStatement>; answered?: Record<string, PastStatement> };
export type ReviewBase = Record<string, string>;
export type SaveReview = (patches: ReplyPatches, base?: ReviewBase, via?: string) => Promise<number>;

export function findTargets(rows: TrackRow[], query: string) {
  const text = query.trim().toUpperCase();
  const number = /^#?\s*(\d+)$/.exec(text);
  if (number) return { keys: rows[Number(number[1]) - 1] ? [rows[Number(number[1]) - 1].key] : [], candidates: [] };
  const parts = rows.map(row => ({ key: row.key, refs: row.refdes.join(",").toUpperCase().split(/[\s,;]+/).filter(Boolean) }));
  const about = (ref: string) => parts.filter(p => p.refs.includes(ref))
    .sort((a, b) => Number(a.refs.length > 1) - Number(b.refs.length > 1)).map(p => p.key);
  const keys = about(text);
  const candidates = !text || keys.length ? [] : [...new Set(parts.flatMap(p => p.refs).filter(r => r.startsWith(text)))].sort();
  return candidates.length === 1 ? { keys: about(candidates[0]), candidates: [] } : { keys, candidates };
}

const baseName = (s: Session) => s.reviewState?.baseName ?? s.projectName;
export function boardCandidate(s: Session, target: Session) {
  return s.id !== target.id && !s.reviewState?.pending && s.result.mode !== "single"
    && baseName(s) === baseName(target) && reviewScope(s, target.result).sameName;
}

export function reviewRun(s: Session) {
  return JSON.stringify([s.id, s.result.engine051?.runId, s.result.meta.generated, s.result.engine051?.manifest]);
}

// Keep orphan replies and the complete audit trail. A changed statement must never become
// an answered item, even if the tracking key itself was reused.
function carry(next: Session, source: Session) {
  const previous = alignLiveReplies(source, next.result);
  const { changed_keys, carry_keys } = reviewScope(previous, next.result);
  const replies = { ...previous.replies };
  const changed = { ...previous.reviewState?.changed };
  const past = { ...previous.reviewState?.previous };
  const answered: Record<string, PastStatement> = {};
  const before = new Map(allRows(previous.result).map(row => [row.key, row]));
  const after = new Map(allRows(next.result).map(row => [row.key, row]));
  for (const key of changed_keys) {
    changed[key] = replies[key];
    const row = before.get(key);
    if (row) past[key] = atReply(row, previous.reviewState?.answered?.[key]);
    delete replies[key];
  }
  for (const key of carry_keys) {
    const row = before.get(key), now = after.get(key);
    if (!row || !now) continue;
    const original = atReply(row, previous.reviewState?.answered?.[key]);
    if (valueChange(now, original)) answered[key] = original;
  }
  return { ...next, replies, history: previous.history, lastReviewKey: previous.lastReviewKey,
    ...(previous.variantReplies && { variantReplies: previous.variantReplies }),
    reviewState: { baseName: baseName(previous), pending: false, changed,
      ...(Object.keys(past).length && { previous: past }), ...(Object.keys(answered).length && { answered }) } };
}

export function earlierReplies(session: Session) {
  const byKey = new Map(allRows(session.result).map(row => [row.key, row]));
  return Object.fromEntries(Object.entries(session.reviewState?.changed ?? {}).map(([key, reply]) => {
    const row = byKey.get(key);
    return [key, [row ? changeReason(row, session) : "這次沒有對應結果", reply.disp, reply.owner,
      reply.target_rev, reply.note, reply.filled].filter(Boolean).join(" · ")];
  }));
}

export function prepareReview(next: Session, previous?: Session, otherCandidates = false) {
  if (next.result.mode === "single" || !next.result.engine051) return next;
  const clean = { ...next, replies: {}, history: [], lastReviewKey: undefined };
  delete clean.variantReplies;
  if (!previous && !otherCandidates) return clean;
  const same = previous && !previous.reviewState?.pending && reviewScope(previous, next.result).sameInput;
  if (previous && same) return carry(clean, previous);
  const suffix = "（新輸入 " + crypto.randomUUID().slice(0, 8) + "）";
  const projectName = previous && previous.id === next.id ? next.projectName.slice(0, 120 - suffix.length) + suffix : next.projectName;
  return { ...clean, projectName, id: previous?.id === next.id ? newRunId(projectName, next.result.meta.a.label, next.result.meta.b.label) : next.id,
    reviewState: { baseName: previous ? baseName(previous) : next.projectName, pending: true, changed: {} } };
}

export function resolveReview(target: Session, expected: Session, selected?: Session, source?: Session) {
  if (reviewRun(target) !== reviewRun(expected) || !target.reviewState?.pending || target.history.length || Object.keys(target.replies).length)
    throw new Error("這次審查已處理或比對已更新，請重新整理。");
  const next = { ...target, savedAt: new Date().toISOString(), reviewState: { ...target.reviewState, pending: false } };
  if (!selected) return next;
  if (!source || !boardCandidate(source, target) || reviewRun(selected) !== reviewRun(source)
    || selected.savedAt !== source.savedAt || JSON.stringify(selected.replies) !== JSON.stringify(source.replies))
    throw new Error("原審查已有更新，請重新整理後再確認接續筆數。");
  return carry(next, source);
}

// History is append-only. Counting each key's changes detects even a change followed
// by an undo, without invalidating drafts on unrelated rows.
export function reviewVersions(s: Session, keys: string[]): ReviewBase {
  const counts = new Map(keys.map(key => [key, 0]));
  const fingerprints = new Map(allRows(s.result).map(row => [row.key, row.fingerprint]));
  for (const change of s.history) if (counts.has(change.key)) counts.set(change.key, counts.get(change.key)! + 1);
  return Object.fromEntries(keys.map(key => [key, JSON.stringify([fingerprints.get(key), counts.get(key), s.replies[key] ?? null])]));
}
export class ReviewConflict extends Error {
  latest: Session;
  keys: string[];
  constructor(latest: Session, keys: string[]) {
    super("有 " + keys.length + " 筆已在其他分頁修改，這次一筆都沒有寫入。請重新確認。");
    this.latest = latest; this.keys = keys;
  }
}
export function checkedReview(latest: Session, expected: Session, patches: ReplyPatches, base: ReviewBase, via?: string) {
  if (latest.reviewState?.pending || expected.reviewState?.pending) throw new Error("請先選擇要接續的審查或另一塊板子。");
  if (reviewRun(latest) !== reviewRun(expected)) throw new Error("比對已更新，草稿未寫入。請先複製草稿，再重新整理。");
  const keys = [...new Set([...Object.keys(base), ...Object.keys(patches)])];
  const versions = reviewVersions(latest, keys);
  const stale = keys.filter(key => versions[key] !== base[key]);
  if (stale.length) throw new ReviewConflict(latest, stale);
  return applyReplyPatches(latest, patches, new Date(), via);
}

export const rowNumbers = (session: Session) => new Map(allRows(session.result).map((row, index) => [row.key, index + 1]));
