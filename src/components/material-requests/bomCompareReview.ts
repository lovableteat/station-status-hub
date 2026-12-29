// BOM COMPARE review marks (2026-12-05): 「看過後讓我打勾代表這些沒問題，並且讓我能可以留言」.
// A tick and a note belong to one group of the comparison as it reads now, and are written into the Excel export.
// A group whose content changed in a newer BOM (its verdict, its references, either part number or what differs) is a
// new group: an old 「沒問題」 is never carried onto it. Since the same day they are kept with the board, next to its
// comparisons (bomCompareBoard.ts); this computer's own store is what is left when a board cannot be reached.
import type { BomCompareRow } from "./bomCompare.ts";
import { groupSignature } from "./bomCompare69.ts";

export interface BomCompareMark { ok: boolean; note: string; at: string; /** Who ticked or wrote it, when it is kept with a board. */ by?: string }
export type BomCompareMarks = Record<string, BomCompareMark>;
export type BomCompareReviewFilter = "all" | "open" | "ok" | "noted";

export const BOM_COMPARE_REVIEW_KEY = "bom-compare:review:v1";
export const BOM_COMPARE_NOTE_LIMIT = 500;
const KEPT = 4000;

export const BOM_COMPARE_REVIEW_FILTERS: Array<{ key: Exclude<BomCompareReviewFilter, "all">; label: string; hint: string }> = [
  { key: "open", label: "還沒打勾", hint: "只列還沒打勾的，方便接著看剩下的" },
  { key: "ok", label: "已打勾", hint: "只列你打過勾、確定沒問題的" },
  { key: "noted", label: "有留言", hint: "只列你寫了留言的" },
];

/** Two 32-bit hashes side by side: the store holds no part number and no reference, only this and what the user wrote. */
function hash(text: string) {
  let high = 0xdeadbeef, low = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761); low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return (high >>> 0).toString(16).padStart(8, "0") + (low >>> 0).toString(16).padStart(8, "0");
}

/** What the user looked at when ticking: the same content gives the same key, anything else a different one. */
export function bomCompareMarkKey(row: BomCompareRow) {
  if (row.mode) return hash([row.mode, row.group69?.primaryVerdict ?? row.verdict, row.summary, row.companyA && groupSignature(row.companyA),
    row.companyB && groupSignature(row.companyB), row.nv?.partNumber, row.nv?.description,
    row.nv?.sources.map(s => [s.manufacturer, s.mpn, s.partNumber].join("|")).sort().join("\n"), [...row.refs].sort().join(",")].join("\u001f"));
  return hash([row.verdict, row.own?.partNumber ?? "", row.own?.name ?? "", row.nv?.partNumber ?? "", row.nv?.description ?? "", row.summary, [...row.refs].sort().join(",")].join("\u001f"));
}

const usable = (value: unknown): value is BomCompareMark => Boolean(value) && typeof value === "object"
  && typeof (value as BomCompareMark).ok === "boolean" && typeof (value as BomCompareMark).note === "string" && typeof (value as BomCompareMark).at === "string"
  && ["undefined", "string"].includes(typeof (value as BomCompareMark).by);

/** Whatever was stored, by this version or another, read without ever throwing: what is not a mark is left out. */
export function normalizeBomCompareMarks(stored: unknown): BomCompareMarks {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, BomCompareMark] => usable(entry[1])));
}

/** The newest marks, when a very long history would not fit. */
export const newestBomCompareMarks = (marks: BomCompareMarks, kept = KEPT): BomCompareMarks =>
  Object.fromEntries(Object.entries(marks).sort((left, right) => right[1].at.localeCompare(left[1].at)).slice(0, kept));

export function readBomCompareMarks(): BomCompareMarks {
  try { return normalizeBomCompareMarks(JSON.parse(globalThis.localStorage?.getItem(BOM_COMPARE_REVIEW_KEY) ?? "{}")); }
  catch { return {}; }
}

/** Returns false when the browser would not keep them (private window, storage full), so the page can say so. */
export function writeBomCompareMarks(marks: BomCompareMarks) {
  try {
    // The oldest go first when a very long history would not fit.
    globalThis.localStorage?.setItem(BOM_COMPARE_REVIEW_KEY, JSON.stringify(newestBomCompareMarks(marks)));
    return Boolean(globalThis.localStorage);
  } catch { return false; }
}

/** A mark with neither a tick nor a note is no mark: it is removed rather than kept empty. */
export function setBomCompareMark(marks: BomCompareMarks, key: string, patch: Partial<Pick<BomCompareMark, "ok" | "note">>, now = new Date(), by = ""): BomCompareMarks {
  const current = marks[key];
  const ok = patch.ok ?? current?.ok ?? false;
  const note = (patch.note ?? current?.note ?? "").slice(0, BOM_COMPARE_NOTE_LIMIT);
  if (current && current.ok === ok && current.note === note) return marks;
  const next = { ...marks };
  if (!ok && !note.trim()) delete next[key]; else next[key] = { ok, note, at: now.toISOString(), ...(by ? { by } : {}) };
  return next;
}

export const bomCompareMarkOf = (marks: BomCompareMarks, row: BomCompareRow): BomCompareMark | undefined => marks[bomCompareMarkKey(row)];

export function filterBomCompareByReview<Row extends BomCompareRow>(rows: readonly Row[], marks: BomCompareMarks, filter: BomCompareReviewFilter): Row[] {
  if (filter === "all") return [...rows];
  return rows.filter(row => {
    const mark = bomCompareMarkOf(marks, row);
    return filter === "ok" ? Boolean(mark?.ok) : filter === "noted" ? Boolean(mark?.note.trim()) : !mark?.ok;
  });
}

/** How far the review is: over every group, and over the ones that are not 「相同」 (the ones there are to look at). */
export function countBomCompareReview(rows: readonly BomCompareRow[], marks: BomCompareMarks) {
  let ok = 0, noted = 0, okToLook = 0;
  for (const row of rows) {
    const mark = bomCompareMarkOf(marks, row);
    if (mark?.ok) { ok++; if (row.verdict !== "same") okToLook++; }
    if (mark?.note.trim()) noted++;
  }
  return { ok, noted, open: rows.length - ok, okToLook };
}
