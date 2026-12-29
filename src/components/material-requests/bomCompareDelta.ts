// BOM COMPARE against the comparison before it (2026-12-07): 「我第二次上傳新 BOM，怎麼他還是用第一次的 BOM？
// 我怎麼沒有看到他有做改變？」 The new BOM had been compared; nothing on screen said so, and nothing said what it changed.
// Two comparisons of one board are set side by side here, position by position: which positions a BOM lost or gained,
// which carry another part, and which got another result. A new file that changes nothing a comparison looks at is
// said to change nothing, in words, instead of leaving the same rows on screen without a comment.
// Pure: no files, no network.
import { bomCompareVerdictLabel, type BomCompareResult, type BomCompareRow, type BomCompareVerdict } from "./bomCompare.ts";
import { compareRefs, type NvBomRead, type OwnBom } from "./bomCompareSources.ts";

import { compareModes, groupSignature, type CompanyGroup, type CompareMode } from "./bomCompare69.ts";

/** One comparison as it was read: both BOMs and what came of them. */
export interface BomCompareSnapshot { own: OwnBom; nv: NvBomRead; result: BomCompareResult }
export interface BomCompareSwap { ref: string; before: string; after: string }
export interface BomCompareSideDelta { gone: string[]; added: string[]; swapped: BomCompareSwap[] }
/** 「none」: the position is in neither BOM, or both leave it unfitted, so the comparison has no line for it. */
export type BomCompareStanding = BomCompareVerdict | "none";
export interface BomCompareTurn { ref: string; before: BomCompareStanding; after: BomCompareStanding }
export interface BomCompareDelta {
  mode?: CompareMode;
  own: BomCompareSideDelta; nv: BomCompareSideDelta;
  /** Every position whose result is another one now, leaving and arriving ones included. */
  turned: BomCompareTurn[];
  /** Positions of the newer comparison that are new, carry another part or got another result, each with why. */
  touched: Map<string, string>;
  /** Nothing differs, position by position. */
  same: boolean;
}
export interface BomCompareDeltaGroup { refs: string[]; text: string }
export interface BomCompareDeltaLine { key: string; label: string; total: number; groups: BomCompareDeltaGroup[] }

type Entry = { identity: string; text: string };
const fitted = (notFitted: boolean) => notFitted ? "（不上件）" : "";

function companyText(group: CompanyGroup) {
  const alts = group.alternates.map(alt => [alt.partNumber, alt.description || alt.name, alt.approval].filter(Boolean).join(" ")).sort();
  return [group.partNumber + fitted(group.notFitted), group.name, group.description, group.mount, group.approval,
    group.qty && "用量 " + group.qty, alts.length && "替代料 " + alts.join("、")].filter(Boolean).join(" · ");
}

function ownEntries(own: OwnBom) {
  return new Map<string, Entry>(own.parts.map(part => [part.ref, {
    // The part number says which part it is; a line without one is told by its name.
    identity: part.company ? groupSignature(part.company) : `${part.partNumber || part.name}|${part.notFitted}`,
    text: part.company ? companyText(part.company) : `${[part.partNumber, part.name].filter(Boolean).join(" ")}${fitted(part.notFitted)}`,
  }]));
}
function nvEntries(nv: NvBomRead) {
  const entries = new Map<string, Entry>();
  // The same order the comparison reads them in: a position listed twice counts as its last line.
  for (const item of nv.items) for (const ref of item.refs) entries.set(ref, {
    identity: item.company ? groupSignature(item.company) : `${item.partNumber || item.description}|${item.notFitted}`,
    text: item.company ? companyText(item.company) : `${[item.partNumber, item.description].filter(Boolean).join(" ")}${fitted(item.notFitted)}`,
  });
  return entries;
}
function side(before: Map<string, Entry>, after: Map<string, Entry>): BomCompareSideDelta {
  const gone = [...before.keys()].filter(ref => !after.has(ref)).sort(compareRefs);
  const added = [...after.keys()].filter(ref => !before.has(ref)).sort(compareRefs);
  const swapped = [...after].filter(([ref, entry]) => before.has(ref) && before.get(ref)!.identity !== entry.identity)
    .map(([ref, entry]) => ({ ref, before: before.get(ref)!.text, after: entry.text })).sort((left, right) => compareRefs(left.ref, right.ref));
  return { gone, added, swapped };
}
const standings = (result: BomCompareResult) => {
  const byRef = new Map<string, BomCompareVerdict>();
  for (const row of result.rows) for (const ref of row.refs) byRef.set(ref, row.verdict);
  return byRef;
};
const standingLabel = (standing: BomCompareStanding, mode?: CompareMode) => standing === "none" ? "沒有列入" :
  mode === "69-nv" && standing === "same" ? "PASS" : bomCompareVerdictLabel(standing, mode);

export function bomCompareDelta(before: BomCompareSnapshot, after: BomCompareSnapshot): BomCompareDelta {
  const own = side(ownEntries(before.own), ownEntries(after.own)), nv = side(nvEntries(before.nv), nvEntries(after.nv));
  const was = standings(before.result), is = standings(after.result);
  const turned = [...new Set([...was.keys(), ...is.keys()])].filter(ref => was.get(ref) !== is.get(ref))
    .map(ref => ({ ref, before: was.get(ref) ?? "none" as const, after: is.get(ref) ?? "none" as const })).sort((left, right) => compareRefs(left.ref, right.ref));

  const mode = after.result.mode;
  const { left, right } = compareModes[mode ?? "orcad-nv"];
  const reasons = new Map<string, string[]>();
  const say = (ref: string, reason: string) => { if (is.has(ref)) reasons.set(ref, [...(reasons.get(ref) ?? []), reason]); };
  for (const ref of own.added) say(ref, left + " 這次才有這個位號");
  for (const ref of nv.added) say(ref, right + " 這次才有這個位號");
  for (const swap of own.swapped) say(swap.ref, mode ? `${left} 資料變更，原為 ${swap.before}` : `我的料換了，上次是 ${swap.before}`);
  for (const swap of nv.swapped) say(swap.ref, mode === "69-69" ? `${right} 資料變更，原為 ${swap.before}` : `NV 的料換了，上次是 ${swap.before}`);
  for (const turn of turned) if (turn.before !== "none") say(turn.ref, `上次的結果是「${standingLabel(turn.before, mode)}」`);
  const touched = new Map([...reasons].map(([ref, list]) => [ref, list.join("；")] as [string, string]));
  const quiet = (delta: BomCompareSideDelta) => !delta.gone.length && !delta.added.length && !delta.swapped.length;
  return { ...(mode ? { mode } : {}), own, nv, turned, touched, same: quiet(own) && quiet(nv) && !turned.length };
}

/** Positions that were in both comparisons and read differently now: the ones a BOM lost or gained are counted there. */
const turnedInPlace = (delta: BomCompareDelta) => delta.turned.filter(turn => turn.before !== "none" && turn.after !== "none");
const total = (value: number) => value.toLocaleString();

/** One sentence: which file is new, and what that did. A new file that changes nothing is said to change nothing. */
export function bomCompareDeltaSummary(delta: BomCompareDelta, replaced: { own: boolean; nv: boolean }): string {
  const { left, right } = compareModes[delta.mode ?? "orcad-nv"];
  const lead = delta.mode && replaced.own !== replaced.nv ? "換了 " + (replaced.own ? left : right) : replaced.own && replaced.nv ? "兩份檔案都換了" : replaced.own ? "換了我的 BOM" : replaced.nv ? "換了 NV 的 BOM" : "兩份檔案和上次一樣";
  if (delta.same) return `${lead}${replaced.own || replaced.nv ? "，但" : "，"}每個位號的料和比對結果都和上次一樣。`;
  const pieces = (name: string, part: BomCompareSideDelta, isNew: boolean) => {
    const list = [part.gone.length ? `少了 ${total(part.gone.length)} 個位號` : "", part.added.length ? `多了 ${total(part.added.length)} 個位號` : "", part.swapped.length ? `${total(part.swapped.length)} 個位號${delta.mode ? "資料變更" : "換了料"}` : ""].filter(Boolean);
    if (!list.length) return isNew ? `${name}每個位號的料都沒變` : "";
    return `${name}${list.join("、")}${part.swapped.length ? "" : "，其餘位號的料都沒變"}`;
  };
  const moved = turnedInPlace(delta).length;
  return `${lead}：${[pieces(left + " ", delta.own, replaced.own), pieces(right + " ", delta.nv, replaced.nv), moved ? `比對結果變了的位號 ${total(moved)} 個` : "比對結果沒有位號變"].filter(Boolean).join("；")}。`;
}

function grouped(entries: Array<{ ref: string; text: string }>): BomCompareDeltaGroup[] {
  const groups = new Map<string, string[]>();
  for (const entry of entries) groups.set(entry.text, [...(groups.get(entry.text) ?? []), entry.ref]);
  return [...groups].map(([text, refs]) => ({ refs, text }));
}

/** Every position behind the sentence, positions with the same story on one line. */
export function bomCompareDeltaLines(delta: BomCompareDelta): BomCompareDeltaLine[] {
  const { left: a, right: b } = compareModes[delta.mode ?? "orcad-nv"];
  const was = new Map(delta.turned.map(turn => [turn.ref, turn.before])), is = new Map(delta.turned.map(turn => [turn.ref, turn.after]));
  const left = (ref: string) => `上次：${standingLabel(was.get(ref) ?? "none", delta.mode)}`, arrived = (ref: string) => `這次：${standingLabel(is.get(ref) ?? "none", delta.mode)}`;
  const lines: BomCompareDeltaLine[] = [];
  const add = (key: string, label: string, entries: Array<{ ref: string; text: string }>) => { if (entries.length) lines.push({ key, label, total: entries.length, groups: grouped(entries) }); };
  add("own-gone", a + " 少了的位號", delta.own.gone.map(ref => ({ ref, text: left(ref) })));
  add("own-added", a + " 多了的位號", delta.own.added.map(ref => ({ ref, text: arrived(ref) })));
  add("own-swapped", a + (delta.mode ? " 資料變更的位號" : " 換了料的位號"), delta.own.swapped.map(swap => ({ ref: swap.ref, text: `${swap.before} → ${swap.after}` })));
  add("nv-gone", b + " 少了的位號", delta.nv.gone.map(ref => ({ ref, text: left(ref) })));
  add("nv-added", b + " 多了的位號", delta.nv.added.map(ref => ({ ref, text: arrived(ref) })));
  add("nv-swapped", b + (delta.mode === "69-69" ? " 資料變更的位號" : " 換了料的位號"), delta.nv.swapped.map(swap => ({ ref: swap.ref, text: `${swap.before} → ${swap.after}` })));
  add("turned", "比對結果變了的位號", turnedInPlace(delta).map(turn => ({ ref: turn.ref, text: `${standingLabel(turn.before, delta.mode)} → ${standingLabel(turn.after, delta.mode)}` })));
  return lines;
}

/** The same, one position a line, for the Excel export. */
export const bomCompareDeltaExportRows = (delta: BomCompareDelta): Array<[ref: string, change: string, detail: string]> =>
  bomCompareDeltaLines(delta).flatMap(line => line.groups.flatMap(group => group.refs.map(ref => [ref, line.label, group.text] as [string, string, string])));

/** One earlier comparison, for counting back: its number on the board and the groups it had, by their fingerprint. */
export interface BomCompareEarlier { number: number; keys: ReadonlySet<string> }

/**
 * 2026-12-07 「至少要標記一下，這是哪一版已經有的…直接呈現出來代表我可以不用處理」: for every group on screen, the first
 * comparison it has been in exactly so, counting back from the one before without a gap. The fingerprint is the one a
 * tick is kept by, so a group marked as there before is also a group whose tick and note carried over.
 * A group that is not in the comparison before is left out: it is new this time. `earlier` runs newest first.
 */
export function bomCompareSince(keys: Iterable<string>, earlier: readonly BomCompareEarlier[]): Map<string, number> {
  const since = new Map<string, number>();
  let alive = [...new Set(keys)];
  for (const run of earlier) {
    alive = alive.filter(key => run.keys.has(key));
    if (!alive.length) break;
    for (const key of alive) since.set(key, run.number);
  }
  return since;
}

/** Why a group is new this time: its positions with the same reason together, or what changed in the group itself. */
export function bomCompareRowChange(row: BomCompareRow, delta: BomCompareDelta): string {
  const list = grouped(row.refs.filter(ref => delta.touched.has(ref)).map(ref => ({ ref, text: delta.touched.get(ref)! })));
  if (!list.length) return delta.mode ? "品名、規格、替代料或位號分組和上次不同" : "位號和料號都和上次一樣；是品名、NV 描述、差在哪，或哪些位號分在同一組和上次不同";
  return list.map(group => `${group.refs.length > 6 ? `${group.refs.slice(0, 6).join("、")} 等 ${total(group.refs.length)} 個` : group.refs.join("、")}：${group.text}`).join("\n");
}
