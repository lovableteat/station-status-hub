import sevenZipWasmUrl from "7z-wasm/7zz.wasm?url";
import { buildDatasheetArchiveBytes } from "./materialDatasheetArchiveCore";
import type { DatasheetArchiveRequest, DatasheetArchiveResponse } from "./materialDatasheetArchiveTypes";

const reply = (message: DatasheetArchiveResponse, transfer?: Transferable[]) => self.postMessage(message, { transfer: transfer ?? [] });

self.onmessage = async ({ data }: MessageEvent<DatasheetArchiveRequest>) => {
  try {
    let wasmBinary: ArrayBuffer | undefined;
    if (data.format === "7z") {
      const response = await fetch(sevenZipWasmUrl);
      if (!response.ok) throw new Error("7z 壓縮器載入失敗，請重試。");
      wasmBinary = await response.arrayBuffer();
    }
    const bytes = await buildDatasheetArchiveBytes({
      ...data,
      wasmBinary,
      onProgress: percent => reply({ type: "progress", percent }),
    });
    const buffer = bytes.buffer as ArrayBuffer;
    reply({ type: "complete", bytes: buffer }, [buffer]);
  } catch (error) {
    reply({ type: "error", message: error instanceof Error ? error.message : "Datasheet 打包失敗，請重試。" });
  }
};
