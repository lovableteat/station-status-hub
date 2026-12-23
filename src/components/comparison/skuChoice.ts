/** 上件組合（SKU）: which SKU column of a side's DSN decides what is installed, chosen before a compare (desktop ui_sku.py).
 * Pure pieces only: the engine's answer, the option labels, the notes under the picker and the choices remembered per DSN. */

export interface SkuColumn { name: string; ni: number; on: number; blank: number; unknown: number; missing: number }
export interface SkuOpenPart { refdes: string; why: string; raw: string }
export interface SkuPeek {
  available: true; columns: SkuColumn[]; general: string[]; sku: string; how: string; why: string; bomDecides: boolean;
  open: SkuOpenPart[]; openCount: number; openMissing: number; openOdd: number; conflicts: string[]; conflictCount: number;
}
export type SkuAnswer = SkuPeek | { available: false; error?: string };

export const SKU_LABEL = "上件組合（SKU）";
export const SKU_HINT = "這一版要照哪一個 SKU 欄判斷上件。SKU 欄寫不上件的零件，在這個組合當成不上件；欄位空白算上件。通用欄（例如 Optional）寫不上件的，所有組合都不上件。";
export const SKU_READING = "正在讀 DSN 的 SKU 欄…";
export const SKU_OPEN_HINT = "展開看哪些零件在這個 SKU 欄沒有可以判讀的標記";
/** Radix Select cannot hold "": the "not specified" option uses this value instead. */
export const SKU_NONE = "__sku_none__";
export const SKU_STORAGE_KEY = "autocheck:sku-choice:v1";
export const SKU_KEEP = 30;

const WHY: Record<string, string> = {
  many: "有標不上件的 SKU 欄不只一欄，請選這次要看哪一個。",
  one_but_unknown: "只有一欄有不上件標記，但別的 SKU 欄有認不得的文字，所以沒有自動選，請確認。",
  none_but_unknown: "SKU 欄裡沒有不上件標記，只有認不得的文字，請確認。",
  none: "SKU 欄都沒有不上件標記，不用選；要指定某一個 SKU 也可以選。",
};

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === "string";

/** The engine's answer as the page may use it; anything malformed (an older worker, a broken reply) is "no picker". */
export function parseSkuAnswer(raw: unknown): SkuAnswer {
  const none = (): SkuAnswer => {
    const error = (raw as { error?: unknown } | null)?.error;
    return text(error) && error ? { available: false, error } : { available: false };
  };
  if (!raw || typeof raw !== "object" || (raw as { available?: unknown }).available !== true) return none();
  const r = raw as Record<string, unknown>;
  const columns = Array.isArray(r.columns) ? r.columns : [];
  const open = Array.isArray(r.open) ? r.open : [];
  const fine = columns.length > 0 && columns.every(c => c && text(c.name) && c.name && ["ni", "on", "blank", "unknown", "missing"].every(k => count(c[k])))
    && Array.isArray(r.general) && r.general.every(text) && text(r.sku) && text(r.how) && text(r.why) && typeof r.bomDecides === "boolean"
    && open.every(p => p && text(p.refdes) && text(p.why) && text(p.raw)) && Array.isArray(r.open)
    && ["openCount", "openMissing", "openOdd", "conflictCount"].every(k => count(r[k])) && Array.isArray(r.conflicts) && r.conflicts.every(text);
  if (!fine) return { available: false };
  return {
    available: true, columns: columns.map(({ name, ni, on, blank, unknown, missing }) => ({ name, ni, on, blank, unknown, missing })),
    general: [...r.general as string[]], sku: r.sku as string, how: r.how as string, why: r.why as string, bomDecides: r.bomDecides as boolean,
    open: open.map(({ refdes, why, raw: value }) => ({ refdes, why, raw: value })), openCount: r.openCount as number,
    openMissing: r.openMissing as number, openOdd: r.openOdd as number, conflicts: [...r.conflicts as string[]], conflictCount: r.conflictCount as number,
  };
}

export function noneLabel(bomDecides: boolean): string {
  return bomDecides ? "未指定（依 BOM 判定）" : "未指定（依通用欄位判定）";
}

export function optionLabel(column: SkuColumn): string {
  return `${column.name}（不上件 ${column.ni} 顆）`;
}

export function noneHint(bomDecides: boolean): string {
  return bomDecides ? "不指定 SKU：上件照 BOM 判斷，SKU 欄只拿來交叉比對。" : "不指定 SKU：SKU 欄不參與上件判斷，只看通用欄（例如 Optional）。";
}

export function optionHint(column: SkuColumn): string {
  return `照 ${column.name} 這一欄判斷上件：這一欄寫不上件的 ${column.ni} 顆當成不上件，空白的算上件。`;
}

/** The select's value for a column ("" = not specified). */
export function selectValue(column: string): string {
  return column === "" ? SKU_NONE : column;
}

export function columnOf(value: string): string {
  return value === SKU_NONE ? "" : value;
}

export interface SkuNote { kind: "note" | "warning"; text: string; open?: boolean }

/** The lines under the picker, in the order and words of ui_sku.block(). The line with open = true gets the list of those parts. */
export function skuNotes(peek: SkuPeek): SkuNote[] {
  const notes: SkuNote[] = [];
  const used = peek.columns.filter(c => c.ni).map(c => c.name);
  const rest = peek.columns.filter(c => !c.ni).map(c => c.name);
  const detected = used.length ? `偵測到 ${used.join("、")}` + (rest.length ? `（另有 ${rest.length} 欄沒有不上件標記）` : "")
    : `偵測到 ${rest.join("、")}，都沒有不上件標記`;
  notes.push({ kind: "note", text: detected + "　" + (peek.general.length ? `通用欄位：${peek.general.join("、")}` : "未找到 Optional、POP? 等通用欄位") });
  if (peek.bomDecides) notes.push({ kind: "note", text: "有 BOM：上件依 BOM，SKU 只做交叉比對。" });
  if (peek.how === "auto") {
    notes.push({ kind: "note", text: `只有 ${peek.sku} 有不上件標記，已自動選用。其他 SKU 欄都沒有標記，若有其他組態請手選。` });
  } else if (!peek.sku && used.length && !peek.bomDecides) {
    notes.push({ kind: "warning", text: (WHY[peek.why] ?? "目前沒有指定 SKU。") + "不選也能比對，但 SKU 欄不會參與上件判定，可能出現實際產品不會有的問題。" });
  } else if (!peek.sku && (peek.why === "one_but_unknown" || peek.why === "none_but_unknown")) {
    notes.push({ kind: "note", text: WHY[peek.why] });
  }
  if (peek.openCount > 0) {
    const what = [peek.openMissing ? `${peek.openMissing} 顆零件缺少 ${peek.sku} 屬性` : "", peek.openOdd ? `${peek.openOdd} 顆零件的 ${peek.sku} 文字認不得` : ""].filter(Boolean).join("、");
    notes.push({ kind: "warning", open: true, text: what + (peek.bomDecides ? "，這幾顆沒辦法跟 BOM 核對。" : "，依預設上件處理。本次結果不代表該 SKU 的正式上件審查結論。") });
  }
  if (peek.conflictCount > 0 && !peek.bomDecides) {
    notes.push({ kind: "warning", text: `${peek.conflictCount} 顆零件的上件標示互相矛盾，每條規則會各取最壞的情況，結果不是正式審查結論：${peek.conflicts.slice(0, 10).join("、")}` });
  }
  return notes;
}

export function openToggleLabel(peek: SkuPeek): string {
  return `查看未確認上件零件（${peek.openCount} 顆）`;
}

/** R1（raw）、R2… ; a list the engine cut short says how many there are in all. */
export function openPartsText(peek: SkuPeek): string {
  const parts = peek.open.map(p => p.refdes + (p.raw ? `（${p.raw}）` : "")).join("、");
  return peek.open.length < peek.openCount ? `${parts}…等 ${peek.openCount} 顆，其餘請看比對結果` : parts;
}

/** The line under the two panels when the two sides are judged with different columns; "" when they are the same. */
export function bothSidesNote(a: string, b: string): string {
  return a === b ? "" : `A 版 ${a || "未指定"}、B 版 ${b || "未指定"}：比對結果同時含改版與 SKU 差異。`;
}

export interface FileStamp { path: string; lastModified: number; size: number }

export function dsnIdentity(file: FileStamp): string {
  return `${file.path}|${file.lastModified}|${file.size}`;
}

export type RememberedChoices = Array<[string, string]>;

/** [[DSN id, column or ""], ...] newest first; malformed storage is ignored, never thrown. */
export function readRemembered(raw: string | null | undefined): RememberedChoices {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.filter((item): item is [string, string] => Array.isArray(item) && item.length === 2 && text(item[0]) && text(item[1]) && !!item[0])
      .filter(([id]) => !seen.has(id) && !!seen.add(id)).slice(0, SKU_KEEP).map(([id, column]) => [id, column]);
  } catch { return []; }
}

export function rememberedFor(list: RememberedChoices, id: string): string | undefined {
  return list.find(([key]) => key === id)?.[1];
}

export function remember(list: RememberedChoices, id: string, column: string): RememberedChoices {
  return [[id, column] as [string, string], ...list.filter(([key]) => key !== id)].slice(0, SKU_KEEP);
}

export function loadRemembered(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): RememberedChoices {
  try { return readRemembered(storage?.getItem(SKU_STORAGE_KEY)); }
  catch { return []; }
}

export function saveRemembered(list: RememberedChoices, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(SKU_STORAGE_KEY, JSON.stringify(list)); }
  catch { /* a full or blocked storage only forgets the choice */ }
}

/** What the compare gets for this side: the column chosen by hand for the current DSN, or undefined (the tool picks). A remembered
 * column this DSN no longer has counts as none, as on the desktop. */
export function runSkuValue(peek: SkuAnswer | undefined, remembered: string | undefined): string | undefined {
  if (remembered === undefined || !peek?.available) return undefined;
  return remembered === "" || peek.columns.some(c => c.name === remembered) ? remembered : undefined;
}

/** What one side shows, and what its compare gets (undefined = the tool picks). `fresh` = the answer was read with this very
 * choice. While the DSN is still being read (`reading`), a column chosen earlier for this very file already counts, as on the
 * desktop, which applies the stored choice at once: a compare started right after picking the folders keeps it. */
export function sideSku(answer: SkuAnswer | undefined, fresh: boolean, remembered: string | undefined, reading: boolean): { shown?: string; send?: string } {
  if (answer?.available) return { shown: fresh ? answer.sku : remembered ?? answer.sku, send: runSkuValue(answer, remembered) };
  return reading && !answer && remembered !== undefined ? { shown: remembered, send: remembered } : {};
}
