import { withRelativePath } from "../../lib/droppedFiles.ts";
import { filePath, isSafeRelativePath } from "./files.ts";

import { ENGINE_LIMITS } from "./inputBytes.ts";

export const DATASHEET_FILE_LIMIT = ENGINE_LIMITS.file;
export const DATASHEET_BATCH_LIMIT = ENGINE_LIMITS.total;
export const DATASHEET_COUNT_LIMIT = ENGINE_LIMITS.count;

export interface DatasheetDraft {
  entry_yaml: string;
  pages: number[];
  notes: string[];
  pageTexts?: { page: number; text: string }[];
}

export interface DraftWork {
  name: string;
  customName?: boolean;
  parametersChanged?: boolean;
  mpn: string;
  draft: DatasheetDraft | null;
  candidate: string;
  state: "new" | "ready" | "error" | "signed";
  error: string;
}

export interface DatasheetSession {
  files: File[];
  activePath: string;
  work: Record<string, DraftWork>;
}

export function sortedDatasheets(files: readonly File[]): File[] {
  const compare = (left: string, right: string) => {
    const a = left.toLowerCase(), b = right.toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  };
  return [...files].sort((a, b) => compare(a.name, b.name) || compare(filePath(a), filePath(b)));
}

export function datasheetName(file: File, files: File[]): string {
  const duplicate = files.some(other => other !== file && other.name.toLowerCase() === file.name.toLowerCase());
  return (duplicate ? filePath(file) : file.name).replace(/\.pdf$/i, "");
}

export function selectDatasheets(current: DatasheetSession, files: File[]): DatasheetSession {
  const retained = new Set(files);
  const paths = new Map(current.files.filter(file => retained.has(file)).map(file => [filePath(file), file]));
  const first = sortedDatasheets(files)[0];
  const work: DatasheetSession["work"] = {};
  for (const [path, item] of Object.entries(current.work)) {
    const file = paths.get(path);
    if (file) work[path] = item.customName || item.draft ? item : { ...item, name: datasheetName(file, files) };
  }
  return {
    files,
    activePath: paths.has(current.activePath) ? current.activePath : first ? filePath(first) : "",
    work,
  };
}

export interface DatasheetFileSelection {
  files: File[];
  added: number;
  duplicates: number;
  skipped: number;
  totalBytes: number;
}

export interface DatasheetFileSelectionOptions {
  maxTotalBytes?: number;
}

function checkedPath(file: File): string {
  const path = filePath(file);
  if (!isSafeRelativePath(path)) throw new Error(`不安全的檔案路徑：${path}`);
  if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new Error(`${path}：PDF 檔案是空的或大小無效`);
  if (file.size > DATASHEET_FILE_LIMIT) throw new Error(`${path}：單一 Datasheet PDF 不可超過 5 GiB`);
  if (!Number.isSafeInteger(file.lastModified)) throw new Error(`${path}：檔案修改時間無效，請重新選取`);
  return path;
}

/** Merge picker results without reading bytes or changing the previous selection. */
export function mergeDatasheetFiles(previous: readonly File[], incoming: readonly File[], options: DatasheetFileSelectionOptions = {}): DatasheetFileSelection {
  const maxTotalBytes = options.maxTotalBytes ?? DATASHEET_BATCH_LIMIT;
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes <= 0) throw new Error("Datasheet PDF 批次大小上限無效");
  const files: File[] = [];
  const paths = new Map<string, File>();
  let totalBytes = 0;
  let added = 0;
  let duplicates = 0;
  let skipped = 0;
  let pdfCount = 0;

  const append = (file: File, isNew: boolean) => {
    const path = checkedPath(file);
    const key = path.toLowerCase();
    const existing = paths.get(key);
    if (existing) {
      if (existing.size !== file.size || existing.lastModified !== file.lastModified) {
        throw new Error(`同一路徑有不同檔案：${path}。請先移除原檔，或放進不同資料夾再選取`);
      }
      if (isNew) duplicates++;
      return;
    }
    if (files.length >= DATASHEET_COUNT_LIMIT) throw new Error("Datasheet PDF 最多選取 1000 份，請分批匯入");
    const nextTotal = totalBytes + file.size;
    if (!Number.isSafeInteger(nextTotal) || nextTotal > maxTotalBytes) throw new Error(maxTotalBytes === DATASHEET_BATCH_LIMIT ? "Datasheet PDF 總量不可超過 16 GiB，請分批匯入" : "Datasheet PDF 總量超過目前批次上限，請分批匯入");
    paths.set(key, file);
    files.push(file);
    totalBytes = nextTotal;
    if (isNew) added++;
  };

  for (const file of previous) {
    if (!/\.pdf$/i.test(file.name)) throw new Error(`原本選取的檔案不是 PDF：${filePath(file)}`);
    append(file, false);
  }
  for (const file of incoming) {
    if (!/\.pdf$/i.test(file.name)) { skipped++; continue; }
    pdfCount++;
    append(file, true);
  }
  if (!pdfCount) throw new Error(incoming.length ? `沒有找到 PDF，已略過 ${skipped} 份其他檔案。請選擇包含 Datasheet PDF 的資料夾或檔案` : "沒有選到 PDF。請選擇包含 Datasheet PDF 的資料夾或檔案");
  return { files, added, duplicates, skipped, totalBytes };
}


/** Take the entries during the drop event. Read only the immediate files of each chosen folder. */
export function droppedDatasheets(data: DataTransfer): Promise<File[]> {
  const entries = Array.from(data.items ?? []).filter(item => item.kind === "file").map(item => item.webkitGetAsEntry?.());
  if (!entries.length || entries.some(entry => !entry)) return Promise.resolve(Array.from(data.files));
  const file = (entry: FileSystemEntry) => new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
  return (async () => {
    const files: File[] = [];
    for (const entry of entries) {
      if (entry?.isFile) files.push(await file(entry));
      if (!entry?.isDirectory) continue;
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) {
          if (child.isFile) files.push(withRelativePath(await file(child), entry.name + "/" + child.name));
        }
      }
    }
    return files;
  })();
}
