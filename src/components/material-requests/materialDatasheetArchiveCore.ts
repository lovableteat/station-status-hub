import type { DatasheetArchiveFile, DatasheetArchiveFormat } from "./materialDatasheetArchiveTypes";

export interface DatasheetArchiveCoreOptions {
  files: DatasheetArchiveFile[];
  format: DatasheetArchiveFormat;
  wasmBinary?: ArrayBuffer;
  onProgress?: (percent: number) => void;
}

/** Build an archive in the export worker, keeping compression off the UI thread. */
export async function buildDatasheetArchiveBytes({ files, format, wasmBinary, onProgress }: DatasheetArchiveCoreOptions): Promise<Uint8Array> {
  const paths = new Set<string>();
  for (const file of files) {
    if (!file.path || file.path.startsWith("/") || file.path.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("匯出檔案路徑不完整，請重新開始匯出。");
    }
    if (paths.has(file.path)) throw new Error(`匯出檔名重複：${file.path}`);
    paths.add(file.path);
  }
  if (!files.length) throw new Error("沒有可打包的 Datasheet。");
  onProgress?.(0);

  if (format === "zip") {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    files.forEach(file => archive.file(file.path, file.data));
    const bytes = await archive.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 1 },
      streamFiles: true,
    }, metadata => onProgress?.(metadata.percent));
    onProgress?.(100);
    return bytes;
  }

  if (format !== "7z") throw new Error("請選擇 ZIP 或 7z 格式。");
  if (!wasmBinary) throw new Error("7z 壓縮器尚未載入，請重試。");
  const { default: SevenZip } = await import("7z-wasm");
  let output = "";
  let progressText = "";
  const recordOutput = (code: number) => {
    const char = String.fromCharCode(code);
    output = (output + char).slice(-6000);
    progressText = (progressText + char).slice(-80);
    const match = progressText.match(/(\d{1,3})%$/);
    if (match) onProgress?.(20 + Math.min(100, Number(match[1])) * 0.79);
  };
  const engine = await SevenZip({ wasmBinary, stdout: recordOutput, stderr: recordOutput, stdin: () => -1 });
  engine.FS.mkdir("/datasheets");
  const directories = new Set(["/datasheets"]);
  files.forEach((file, index) => {
    const parts = file.path.split("/");
    parts.pop();
    let directory = "/datasheets";
    for (const part of parts) {
      directory += `/${part}`;
      if (!directories.has(directory)) {
        engine.FS.mkdir(directory);
        directories.add(directory);
      }
    }
    engine.FS.writeFile(`/datasheets/${file.path}`, file.data);
    onProgress?.(2 + ((index + 1) / files.length) * 18);
  });
  engine.FS.chdir("/datasheets");
  const status = engine.callMain(["a", "-t7z", "/datasheets.7z", ".", "-mx=1", "-ms=off", "-bsp1", "-bso0", "-bse1", "-y"]);
  if (Number(status)) throw new Error(`7z 打包失敗，請重新匯出。${output.trim() ? ` ${output.trim().slice(-300)}` : ""}`);
  const bytes = new Uint8Array(engine.FS.readFile("/datasheets.7z"));
  onProgress?.(100);
  return bytes;
}
