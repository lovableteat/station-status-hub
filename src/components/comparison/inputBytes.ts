import type { InputFile } from "./types.ts";

export const MiB = 1024 ** 2;
export const GiB = 1024 ** 3;
// Keep these in sync with autocheck.worker.js and server/autocheck_api/engine.py.
export const ENGINE_LIMITS = { count: 1000, file: 5 * GiB, total: 16 * GiB } as const;
export const LIMIT_MESSAGE = "輸入超過限制（1000 份、單檔 5 GiB、合計 16 GiB）";

export function inputSize(bytes: InputFile["bytes"]) {
  return bytes instanceof ArrayBuffer ? bytes.byteLength : bytes.size;
}

export function fileSizeError(size: number, path: string) {
  if (!Number.isSafeInteger(size) || size < 0) return `${path}：檔案大小無效`;
  return size > ENGINE_LIMITS.file ? `${path}：單一檔案不可超過 5 GiB` : "";
}

/** Keep the File handle across postMessage / multipart. Only small inputs are buffered. */
export async function readEngineFile(file: File, path: string): Promise<InputFile> {
  const error = fileSizeError(file.size, path);
  if (error) throw new Error(error);
  if (file.size > 128 * 1024) return { path, bytes: file };
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== file.size) throw new Error(`檔案讀取大小不符：${path}`);
  return { path, bytes };
}

export function inputPrefix(bytes: InputFile["bytes"], length: number) {
  return bytes instanceof ArrayBuffer ? bytes.slice(0, length) : bytes.slice(0, length).arrayBuffer();
}

export function checkRunFiles(files: readonly File[]) {
  if (files.length > ENGINE_LIMITS.count) throw new Error(LIMIT_MESSAGE);
  let total = 0;
  for (const file of files) {
    const error = fileSizeError(file.size, file.name);
    if (error) throw new Error(error);
    total += file.size;
  }
  if (total > ENGINE_LIMITS.total) throw new Error(`本次實際選用的檔案合計 ${formatBytes(total)}，超過 16 GiB，請減少選用檔案。`);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes >= GiB) return `${(bytes / GiB).toFixed(2)} GiB`;
  return bytes < MiB ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / MiB).toFixed(1)} MiB`;
}
