import { createMaterialSpecUrl } from "./materialSpecDocuments";
import { createDatasheetArchive, type DatasheetArchiveFormat, type DatasheetArchiveFile } from "./materialDatasheetArchive";
import { buildDatasheetManifest, datasheetFileSegment, type DatasheetExportFailure, type MaterialDatasheetPlan } from "./materialDatasheetPlan";
import type { MaterialSpecDocument } from "./materialRequestUtils";

export { buildMaterialDatasheetPlan } from "./materialDatasheetPlan";
export type { MaterialDatasheetPlan, DatasheetExportFailure } from "./materialDatasheetPlan";
export type { DatasheetArchiveFormat } from "./materialDatasheetArchive";

export interface DatasheetExportProgress {
  stage: "downloading" | "compressing";
  completed: number;
  total: number;
  percent: number;
  currentFile?: string;
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("已取消匯出", "AbortError");
}

async function readDocument(document: MaterialSpecDocument, signal?: AbortSignal) {
  checkAbort(signal);
  const url = await createMaterialSpecUrl(document.path);
  checkAbort(signal);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`附件下載失敗（${response.status}）`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new Error("附件內容是空的");
  return bytes;
}

export async function exportMaterialDatasheets({
  plan, format, sourceName, signal, onProgress,
  loadDocument = readDocument, archive = createDatasheetArchive, now = new Date(),
}: {
  plan: MaterialDatasheetPlan;
  format: DatasheetArchiveFormat;
  sourceName: string;
  signal?: AbortSignal;
  onProgress?: (progress: DatasheetExportProgress) => void;
  loadDocument?: (document: MaterialSpecDocument, signal?: AbortSignal) => Promise<Uint8Array>;
  archive?: typeof createDatasheetArchive;
  now?: Date;
}) {
  checkAbort(signal);
  // One object can belong to several Pega numbers. Download once, retain every destination.
  const bySource = new Map<string, typeof plan.files>();
  for (const file of plan.files) bySource.set(file.document.path, [...(bySource.get(file.document.path) ?? []), file]);
  const jobs = [...bySource.values()];
  const sources = new Map<string, Uint8Array>();
  const failures: DatasheetExportFailure[] = [];
  let cursor = 0;
  let completed = 0;
  onProgress?.({ stage: "downloading", completed, total: plan.fileCount, percent: 0 });
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      checkAbort(signal);
      const destinations = jobs[cursor++];
      const document = destinations[0].document;
      try {
        sources.set(document.path, await loadDocument(document, signal));
      } catch (error) {
        checkAbort(signal);
        if (error instanceof Error && error.name === "AbortError") throw error;
        const message = error instanceof Error ? error.message : "附件讀取失敗";
        failures.push(...destinations.map(file => ({ path: file.path, message })));
      }
      checkAbort(signal);
      completed += destinations.length;
      onProgress?.({ stage: "downloading", completed, total: plan.fileCount, percent: plan.fileCount ? completed / plan.fileCount * 100 : 100, currentFile: destinations[0].path });
    }
  }));
  checkAbort(signal);
  const files: DatasheetArchiveFile[] = plan.files.flatMap(file => {
    const data = sources.get(file.document.path);
    return data ? [{ path: file.path, data }] : [];
  });
  const downloadedCount = files.length;
  const encoder = new TextEncoder();
  for (const group of plan.groups) {
    if (!group.files.length) files.push({ path: `${group.folder}/未上傳SPEC.txt`, data: encoder.encode(`此料件尚未上傳 SPEC / Datasheet。\r\nPega 實體料號：${group.partNumber || "尚未編料"}\r\n廠商料號：${group.mpns.join(" / ")}\r\n位號：${group.references.join(" / ")}\r\n`) });
    const groupFailures = failures.filter(failure => group.files.some(file => file.path === failure.path));
    if (groupFailures.length) files.push({ path: `${group.folder}/附件讀取失敗.txt`, data: encoder.encode(groupFailures.map(failure => `${failure.path}\r\n${failure.message}`).join("\r\n\r\n")) });
  }
  files.push({ path: "匯出清單.csv", data: encoder.encode(buildDatasheetManifest(plan, failures)) });
  onProgress?.({ stage: "compressing", completed: 0, total: plan.fileCount, percent: 0 });
  const blob = await archive({ files, format, signal, onProgress: percent => onProgress?.({ stage: "compressing", completed: downloadedCount, total: plan.fileCount, percent }) });
  checkAbort(signal);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).replace(/-/g, "");
  const base = datasheetFileSegment(sourceName.replace(/\.(xlsx?|xlsm|csv)$/i, ""), "BOM");
  return { blob, fileName: `${base}_Datasheets_${date}.${format}`, downloadedCount, failedCount: failures.length, failures };
}
