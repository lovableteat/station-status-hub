import { isSafeRelativePath } from "./files.ts";
import type { ComparisonSession } from "./types.ts";

const BUCKET = "comparison-run-reports";
const PART_SIZE = 4 * 1024 * 1024;
const MAX_BYTES = 256 * 1024 * 1024;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;

type ReportFile = { key: string; name: string; mime: string; size: number; parts: number; index: number };

// Only AutoCheck outputs. Clean schematic copies and input files never qualify.
function generatedReport({ key, name, mime }: Pick<ReportFile, "key" | "name" | "mime">) {
  return isSafeRelativePath(name) && !name.includes("/") && (
    (["pdf", "schematic", "schematic_a"].includes(key) && mime === "application/pdf" && /\.pdf$/i.test(name))
    || (["xlsx", "ctrl_pull"].includes(key) && mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && /\.xlsx$/i.test(name))
  );
}

export function reportManifest(session: ComparisonSession): ReportFile[] {
  let total = 0;
  return session.result.artifacts.filter(generatedReport).map(({ key, name, mime, bytes }, index) => {
    const size = bytes.byteLength;
    total += size;
    if (!size || total > MAX_BYTES || index >= 999) throw new Error("比對報表空白或超過備份容量。");
    return { key, name, mime, size, parts: Math.ceil(size / PART_SIZE), index };
  });
}

function validReport(file: ReportFile) {
  return file && generatedReport(file)
    && Number.isInteger(file.index) && file.index >= 0 && file.index < 999
    && Number.isInteger(file.size) && file.size > 0 && file.size <= MAX_BYTES
    && file.parts === Math.ceil(file.size / PART_SIZE);
}

export function parseReportManifest(value: unknown): ReturnType<typeof reportManifest> {
  if (!Array.isArray(value) || value.length > 999) throw new Error("比對報表清單無效。");
  const keys = new Set<string>();
  let total = 0;
  return value.map((file: ReportFile, index) => {
    if (!validReport(file) || file.index !== index || keys.has(file.key) || total + file.size > MAX_BYTES) {
      throw new Error("比對報表清單內容不完整。");
    }
    keys.add(file.key);
    total += file.size;
    return file;
  });
}

function reportPath(ownerId: string, runId: string, file: ReportFile) {
  if (!UUID.test(ownerId) || !UUID.test(runId) || !validReport(file)) throw new Error("比對報表資料不完整。");
  return ownerId + "/" + runId + "/" + file.index + "/";
}

async function reportBucket() {
  const { supabase } = await import("@/integrations/supabase/client");
  return supabase.storage.from(BUCKET);
}

export async function uploadReports(ownerId: string, runId: string, session: ComparisonSession): Promise<void> {
  const files = reportManifest(session);
  if (!files.length) return;
  const bucket = await reportBucket();
  for (const file of files) {
    const prefix = reportPath(ownerId, runId, file);
    const bytes = session.result.artifacts.find(item => item.key === file.key)!.bytes;
    for (let part = 0; part < file.parts; part++) {
      const path = prefix + part;
      const chunk = new Uint8Array(bytes, part * PART_SIZE, Math.min(PART_SIZE, file.size - part * PART_SIZE));
      const { error } = await bucket.upload(path, chunk, { contentType: "application/octet-stream", upsert: false, cacheControl: "0" });
      if (!error) continue;
      // The previous attempt may have finished storing this part before going offline.
      if (error.status === 409 || ["409", "Duplicate", "ResourceAlreadyExists"].includes(error.statusCode)
          || /already exists/i.test(error.message)) {
        const { data } = await bucket.download(path);
        if (data?.size === chunk.length) {
          const saved = new Uint8Array(await data.arrayBuffer());
          if (chunk.every((byte, i) => byte === saved[i])) continue;
        }
      }
      throw new Error("無法儲存報表「" + file.name + "」第 " + (part + 1) + " 段。");
    }
  }
}

export async function downloadReport(ownerId: string, runId: string, file: ReportFile): Promise<Blob> {
  const prefix = reportPath(ownerId, runId, file);
  const bucket = await reportBucket();
  const chunks: Blob[] = [];
  for (let part = 0; part < file.parts; part++) {
    const { data, error } = await bucket.download(prefix + part);
    if (error || data?.size !== Math.min(PART_SIZE, file.size - part * PART_SIZE)) {
      throw new Error("報表「" + file.name + "」尚未同步完成或下載失敗，請稍後再試。");
    }
    chunks.push(data);
  }
  return new Blob(chunks, { type: file.mime });
}
