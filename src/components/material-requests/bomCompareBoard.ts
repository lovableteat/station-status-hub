// BOM COMPARE kept with each board (2026-12-05): 「不要每次都讓我一直上傳，每個板子都要有自己的這個功能，像是 PDF 比對
// 一樣我可以一直不斷地上傳比對，並且可以讓我匯出」.
// A board keeps every comparison made for it (the two files as they were chosen, how the NV table was read, who and when)
// and one set of ticks and notes. These files live in the 料號申請 file store, which only signed-in accounts with 料號申請
// rights can read; nothing of it goes into ui_table_preferences, which the database lets anyone read.
// This file has no network in it: the store is handed a bucket, so a test can give it one that lives in memory.
import type { NvBomMapping } from "./nvBomCompare.ts";
import { compareModes, normalizeManual69, type Manual69, type CompareMode } from "./bomCompare69.ts";
import { newestBomCompareMarks, normalizeBomCompareMarks, setBomCompareMark, type BomCompareMark, type BomCompareMarks } from "./bomCompareReview.ts";

export const BOM_COMPARE_FOLDER = "bom-compare";
export const BOM_COMPARE_FILE_LIMIT = 50 * 1024 * 1024;
export type BomCompareSide = "own" | "nv";
export interface BomCompareStoredFile { /** The name the user's file had. */ name: string; path: string; size: number; hash: string }
export interface BomCompareLayout { sheet: number; mapping: NvBomMapping; scope?: string; own69?: Manual69 }
export interface BomCompareRunCounts { toLook: number; same: number; ownRefs: number; nvRefs: number }
/** One comparison: which two files, how the NV table was read, and enough figures to tell the runs apart in a list. */
export interface BomCompareRun { id: string; createdAt: string; by: string; own: BomCompareStoredFile; nv: BomCompareStoredFile; layout: BomCompareLayout | null; counts: BomCompareRunCounts }
export interface BomCompareBoard { runs: BomCompareRun[]; marks: BomCompareMarks }
export interface BomCompareMarkPatch { key: string; patch: Partial<Pick<BomCompareMark, "ok" | "note">>; at: string; by: string }

const text = (value: unknown) => typeof value === "string" ? value : "";
const whole = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
const FIELDS = ["partNumber", "mpn", "manufacturer", "description", "qty", "refs"] as const;

function storedFile(value: unknown): BomCompareStoredFile | null {
  if (!value || typeof value !== "object") return null;
  const file = value as Record<string, unknown>;
  return text(file.name) && text(file.path) && text(file.hash) ? { name: text(file.name), path: text(file.path), size: whole(file.size), hash: text(file.hash) } : null;
}

function layout(value: unknown): BomCompareLayout | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as { sheet?: unknown; mapping?: unknown; scope?: unknown; own69?: unknown };
  if (!entry.mapping || typeof entry.mapping !== "object") return null;
  const source = entry.mapping as Record<string, unknown>;
  const mapping = { headerRow: whole(source.headerRow) || 1, ...Object.fromEntries(FIELDS.map(field => [field, whole(source[field]) || null])) } as NvBomMapping;
  // A table without its reference column cannot be compared: such a layout is no layout.
  const scope = typeof entry.scope === "string" && /^\d+(?:\/\d+)*$/.test(entry.scope) ? entry.scope : undefined;
  const own69 = normalizeManual69(entry.own69);
  if (entry.own69 && !own69) return null;
  return mapping.refs ? { sheet: whole(entry.sheet), mapping, ...(scope && { scope }), ...(own69 && { own69 }) } : null;
}

function run(value: unknown): BomCompareRun | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>, own = storedFile(entry.own), nv = storedFile(entry.nv);
  if (!text(entry.id) || !own || !nv || Number.isNaN(Date.parse(text(entry.createdAt)))) return null;
  const counts = (entry.counts && typeof entry.counts === "object" ? entry.counts : {}) as Record<string, unknown>;
  return { id: text(entry.id), createdAt: new Date(text(entry.createdAt)).toISOString(), by: text(entry.by), own, nv, layout: layout(entry.layout),
    counts: { toLook: whole(counts.toLook), same: whole(counts.same), ownRefs: whole(counts.ownRefs), nvRefs: whole(counts.nvRefs) } };
}

/** Oldest first, one entry per id; whatever is not a run is left out, so an odd file never breaks the window. */
export function normalizeBomCompareRuns(stored: unknown): BomCompareRun[] {
  const list = Array.isArray(stored) ? stored : stored && typeof stored === "object" && Array.isArray((stored as { runs?: unknown }).runs) ? (stored as { runs: unknown[] }).runs : [];
  const byId = new Map<string, BomCompareRun>();
  for (const entry of list) { const read = run(entry); if (read) byId.set(read.id, read); }
  return [...byId.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

/** Adds a run, or replaces the one with the same id (its NV columns were adjusted). */
export const withBomCompareRun = (runs: readonly BomCompareRun[], next: BomCompareRun) => normalizeBomCompareRuns([...runs.filter(entry => entry.id !== next.id), next]);

export function sameBomCompareLayout(left: BomCompareLayout | null, right: BomCompareLayout | null) {
  if (!left || !right) return left === right;
  return left.scope === right.scope && JSON.stringify(normalizeManual69(left.own69)) === JSON.stringify(normalizeManual69(right.own69))
    && left.sheet === right.sheet && left.mapping.headerRow === right.mapping.headerRow && FIELDS.every(field => (left.mapping[field] ?? null) === (right.mapping[field] ?? null));
}
export const sameBomCompareCounts = (left: BomCompareRunCounts, right: BomCompareRunCounts) =>
  left.toLook === right.toLook && left.same === right.same && left.ownRefs === right.ownRefs && left.nvRefs === right.nvRefs;

/** The same two files compared before: the newest such run, so a pair is never stored twice. */
export const findBomCompareRun = (runs: readonly BomCompareRun[], ownHash: string, nvHash: string) =>
  [...runs].reverse().find(entry => entry.own.hash === ownHash && entry.nv.hash === nvHash);

/** A file the board already holds (the own BOM usually stays while NV sends a new one): it is not uploaded again. */
export const findBomCompareFile = (runs: readonly BomCompareRun[], side: BomCompareSide, hash: string) =>
  [...runs].reverse().find(entry => entry[side].hash === hash)?.[side];

const taipei = (iso: string) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Taipei" });
/** 「12/05 14:20」 in Taipei time, wherever the browser is. */
export const bomCompareRunTime = (iso: string) => taipei(iso).slice(5, 16).replace("-", "/");
/** Which file a comparison brought in, against the one before it: the thing that tells two lines of the list apart. */
export function bomCompareRunBrought(entry: BomCompareRun, previous?: BomCompareRun, mode: CompareMode = "orcad-nv") {
  if (!previous) return "第一次比對";
  const own = entry.own.hash !== previous.own.hash, nv = entry.nv.hash !== previous.nv.hash;
  if (mode !== "orcad-nv") return own && nv ? "兩份檔案都換了" : own ? "換了 " + compareModes[mode].left + " · " + entry.own.name :
    nv ? "換了 " + compareModes[mode].right + " · " + entry.nv.name : "同樣兩份檔案";
  return own && nv ? "兩份檔案都換了" : own ? `換了我的 BOM：${entry.own.name}` : nv ? `換了 NV 的 BOM：${entry.nv.name}` : "同樣兩份檔案";
}
/**
 * One line of the board's list: which time it was, when, which file was new that time, how much there is to look at, who.
 * It used to name the NV file only, so a new own BOM left the line reading as before (2026-12-07).
 */
export const bomCompareRunLabel = (entry: BomCompareRun, number: number, previous?: BomCompareRun, mode?: CompareMode) =>
  [`第 ${number} 次`, bomCompareRunTime(entry.createdAt), bomCompareRunBrought(entry, previous, mode), `${entry.counts.toLook.toLocaleString()} 組要看`, entry.by].filter(Boolean).join("　");
/** The same, in full, for the Excel export. */
export const bomCompareRunRecord = (entry: BomCompareRun, number: number) =>
  `第 ${number} 次，${taipei(entry.createdAt).slice(0, 16)}${entry.by ? `，${entry.by} 上傳` : ""}`;

/** Ticks and notes are applied to the freshest copy one by one, so what a colleague saved a moment ago is kept. */
export const applyBomCompareMarkPatches = (marks: BomCompareMarks, patches: readonly BomCompareMarkPatch[]) =>
  patches.reduce((current, entry) => setBomCompareMark(current, entry.key, entry.patch, new Date(entry.at), entry.by), marks);

function plainHash(bytes: Iterable<number>) {
  let high = 0xdeadbeef, low = 0x41c6ce57;
  for (const byte of bytes) { high = Math.imul(high ^ byte, 2654435761); low = Math.imul(low ^ byte, 1597334677); }
  return `${(high >>> 0).toString(16).padStart(8, "0")}${(low >>> 0).toString(16).padStart(8, "0")}`;
}

/** What the file holds, whatever it is called: the same content is the same file. */
export async function bomCompareFileHash(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (globalThis.crypto?.subtle) return [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].slice(0, 16).map(byte => byte.toString(16).padStart(2, "0")).join("");
  // A page that is not served securely has no digest: two plain hashes and the length still tell files apart.
  return `${plainHash(bytes)}${bytes.length.toString(16)}`;
}

let counter = 0;
/** Sorts by time, and two made in the same millisecond still differ. */
export const bomCompareStamp = () => `${Date.now().toString(36).padStart(9, "0")}-${globalThis.crypto?.randomUUID?.().slice(0, 8) ?? `${(counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`}`;

// ---- The store ----

export interface BomCompareBucketError { message?: string; status?: number; statusCode?: string | number }
/** The part of the file store the board needs: put an object, get an object. */
export interface BomCompareBucket {
  upload(path: string, body: Blob, options: { contentType: string; upsert: boolean; cacheControl: string }): PromiseLike<{ error: BomCompareBucketError | null }>;
  /** `fresh` is for the two lists, which change: the answer must be what is stored now, never a copy kept along the way. */
  download(path: string, fresh?: boolean): PromiseLike<{ data: Blob | null; error: BomCompareBucketError | null }>;
}

export interface BomCompareStore {
  archive?: import("./bomCompareArchive.ts").ArchiveStore;
  /** Everything kept for a board; empty when nothing was ever saved for it. */
  load(boardId: string): Promise<BomCompareBoard>;
  /** Reads the list as it is now, lets the caller decide the run from it, writes it back and checks it is there. */
  saveRun(boardId: string, pick: (latest: BomCompareRun[]) => BomCompareRun): Promise<{ runs: BomCompareRun[]; run: BomCompareRun }>;
  /** Applies the ticks and notes to the marks as they are now, writes them back and checks they are there. */
  saveMarks(boardId: string, patches: readonly BomCompareMarkPatch[]): Promise<BomCompareMarks>;
  putFile(boardId: string, side: BomCompareSide, file: File, hash: string): Promise<BomCompareStoredFile>;
  getFile(file: BomCompareStoredFile): Promise<Blob>;
}

/** One folder per board. A board id that is not already a plain name gets its own fingerprint, so two boards never share a folder. */
function segment(boardId: string) {
  if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(boardId)) return boardId;
  const tidy = boardId.normalize("NFKC").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${tidy || "board"}-${plainHash([...boardId].map(letter => letter.codePointAt(0)!))}`;
}
const folder = (boardId: string) => `${BOM_COMPARE_FOLDER}/${segment(boardId)}`;
/** The stored name says nothing about the board: the name the user's file had stays inside the run. */
export function bomCompareFilePath(boardId: string, side: BomCompareSide, fileName: string, stamp: string) {
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1].toLowerCase() ?? "";
  // The file store takes a fixed list of endings; a .BOM is text, and anything else it does not know is kept as it is under .txt.
  const spreadsheet = side === "nv" || /--bom-69-(?:69|nv)$/.test(boardId);
  const kept = spreadsheet && ["xlsx", "xls", "csv", "tsv"].includes(extension) ? extension : "txt";
  return `${folder(boardId)}/${stamp}-${side}.${kept}`;
}
export const bomCompareIndexPath = (boardId: string) => `${folder(boardId)}/index.json`;
export const bomCompareMarksPath = (boardId: string) => `${folder(boardId)}/marks.json`;

const GONE = "已經不在系統裡";
/** The file store saying 「there is no such object」, in any of the ways it says it. */
export const bomCompareObjectMissing = (error: BomCompareBucketError) => error.status === 404 || String(error.statusCode ?? "") === "404" || /not.?found|does not exist|no such/i.test(error.message ?? "");

/** Says what went wrong in the words of someone standing next to the user: what happened, why, what to do. */
export function sayBomCompareStoreFailure(error: unknown, doing: string) {
  const message = error instanceof Error ? error.message : (error as BomCompareBucketError | null)?.message ?? "";
  if (message.includes(GONE)) return `${doing}沒有成功：${message}。請把那一份檔案再放進來一次，就會重新存。`;
  if (/row-level security|not authorized|unauthorized|permission|forbidden|403/i.test(message)) return `${doing}沒有成功：這個帳號沒有料號申請的編輯權限。請管理員開權限，或請有權限的同事上傳。`;
  if (/exceeded|too large|payload|413/i.test(message)) return `${doing}沒有成功：檔案超過 50 MB，系統不收。`;
  if (/逾時/.test(message)) return `${doing}沒有成功：等太久沒有回應。請確認網路後再試一次。`;
  if (/failed to fetch|network|load failed|fetch/i.test(message)) return `${doing}沒有成功：現在連不上系統。請確認網路後再試一次。`;
  if (/jwt|token|session|401/i.test(message)) return `${doing}沒有成功：登入已經過期。請重新登入後再試一次。`;
  return `${doing}沒有成功${message ? `（${message}）` : ""}。請再試一次。`;
}

function withDeadline<T>(work: PromiseLike<T>, milliseconds: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("連線逾時")), milliseconds);
    Promise.resolve(work).then(value => { clearTimeout(timer); resolve(value); }, failure => { clearTimeout(timer); reject(failure); });
  });
}

const sameMark = (left?: BomCompareMark, right?: BomCompareMark) => left?.ok === right?.ok && left?.note === right?.note && left?.at === right?.at;
// The file store has no 「only if nobody wrote since I read」. Two people saving in the same moment could overwrite each
// other, so every write is read back and put in again when it is not there.
const ROUNDS = 3;

export function createBomCompareStore(bucket: () => BomCompareBucket, stamp: () => string = bomCompareStamp): BomCompareStore {
  async function readJson(path: string): Promise<unknown> {
    const { data, error } = await withDeadline(bucket().download(path, true), 25_000);
    if (error) { if (bomCompareObjectMissing(error)) return null; throw new Error(error.message || "讀取失敗"); }
    if (!data) return null;
    // A half-written or foreign file is treated as nothing kept, never as a reason to stop the window.
    try { return JSON.parse(await data.text()); } catch { return null; }
  }
  async function writeJson(path: string, value: unknown) {
    // Never cached: the next reader must see what was just written.
    const { error } = await withDeadline(bucket().upload(path, new Blob([JSON.stringify(value)], { type: "application/json" }), { contentType: "application/json", upsert: true, cacheControl: "0" }), 25_000);
    if (error) throw new Error(error.message || "儲存失敗");
  }
  const readRuns = async (boardId: string) => normalizeBomCompareRuns(await readJson(bomCompareIndexPath(boardId)));
  const readMarks = async (boardId: string) => normalizeBomCompareMarks(((await readJson(bomCompareMarksPath(boardId))) as { marks?: unknown } | null)?.marks);
  return {
    async load(boardId) {
      const [runs, marks] = await Promise.all([readRuns(boardId), readMarks(boardId)]);
      return { runs, marks };
    },
    async saveRun(boardId, pick) {
      let latest = await readRuns(boardId);
      const saved = pick(latest);
      for (let round = 1; ; round++) {
        await writeJson(bomCompareIndexPath(boardId), { version: 1, runs: withBomCompareRun(latest, saved) });
        latest = await readRuns(boardId);
        const kept = latest.find(entry => entry.id === saved.id);
        if (kept && sameBomCompareLayout(kept.layout, saved.layout) && sameBomCompareCounts(kept.counts, saved.counts)) return { runs: latest, run: kept };
        if (round === ROUNDS) throw new Error("儲存後讀回來的清單裡沒有這一次比對");
      }
    },
    async saveMarks(boardId, patches) {
      let latest = await readMarks(boardId);
      for (let round = 1; ; round++) {
        const next = newestBomCompareMarks(applyBomCompareMarkPatches(latest, patches));
        await writeJson(bomCompareMarksPath(boardId), { version: 1, marks: next });
        latest = await readMarks(boardId);
        // In, or changed again later by someone else: either way nothing of ours is missing.
        const lastAt = new Map(patches.map(entry => [entry.key, entry.at]));
        if ([...lastAt].every(([key, at]) => sameMark(latest[key], next[key]) || (latest[key]?.at ?? "") > at)) return latest;
        if (round === ROUNDS) throw new Error("儲存後讀回來的打勾和留言不完整");
      }
    },
    async putFile(boardId, side, file, hash) {
      if (file.size > BOM_COMPARE_FILE_LIMIT) throw new Error("payload too large");
      const path = bomCompareFilePath(boardId, side, file.name, stamp());
      const { error } = await withDeadline(bucket().upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false, cacheControl: "3600" }), 120_000);
      if (error) throw new Error(error.message || "上傳失敗");
      return { name: file.name, path, size: file.size, hash };
    },
    async getFile(file) {
      const { data, error } = await withDeadline(bucket().download(file.path), 120_000);
      if (error && !bomCompareObjectMissing(error)) throw new Error(error.message || "讀取失敗");
      if (!data) throw new Error(`「${file.name}」${GONE}`);
      return data;
    },
  };
}
