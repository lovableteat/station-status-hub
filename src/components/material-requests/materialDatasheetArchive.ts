import type { DatasheetArchiveFile, DatasheetArchiveFormat, DatasheetArchiveResponse } from "./materialDatasheetArchiveTypes";

export type { DatasheetArchiveFile, DatasheetArchiveFormat } from "./materialDatasheetArchiveTypes";

export interface CreateDatasheetArchiveOptions {
  files: DatasheetArchiveFile[];
  format: DatasheetArchiveFormat;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

/**
 * Transfers the input buffers to one export worker. Callers should not read them
 * after starting compression. Terminating the worker also releases its WASM heap.
 */
export function createDatasheetArchive({ files, format, signal, onProgress }: CreateDatasheetArchiveOptions): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("已取消匯出。", "AbortError"));
      return;
    }
    const worker = new Worker(new URL("./materialDatasheetArchive.worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(new DOMException("已取消匯出。", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<DatasheetArchiveResponse>) => {
      if (data.type === "progress") {
        onProgress?.(Math.max(0, Math.min(100, data.percent)));
      } else if (data.type === "complete") {
        finish();
        resolve(new Blob([data.bytes], { type: format === "7z" ? "application/x-7z-compressed" : "application/zip" }));
      } else {
        finish();
        reject(new Error(data.message));
      }
    };
    worker.onerror = event => {
      event.preventDefault();
      finish();
      reject(new Error("Datasheet 壓縮器無法完成打包，請重試。"));
    };
    try {
      const transfers = [...new Set(files.map(file => file.data.buffer as ArrayBuffer))];
      worker.postMessage({ files, format }, transfers);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
