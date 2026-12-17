import { supabase } from "@/integrations/supabase/client";
import { normalizeCircuitPdfRegistry, type CircuitPdfRegistry } from "./circuitPdf";
import { withinCircuitLimit } from "./circuitPdfDeadline";
import { CIRCUIT_NO_ANSWER, circuitFailure } from "./circuitPdfFailureWords";

/**
 * Schematic PDFs reuse two stores that already serve 料號申請, so no new table, bucket or policy is needed:
 * - the PDF files go to the material SPEC bucket (料號申請 view to read, edit to upload or remove; PDF allowed, 50 MB per file);
 * - the per-board version list and page progress is one shared row of ui_table_preferences, like 頁數進度.
 */
// The preference table predates the generated schema types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export const CIRCUIT_PDF_BUCKET = "material-spec-documents";
const PREFERENCE_TABLE = "ui_table_preferences";
const registryKey = (seriesId: string) => `circuit-change-pdfs:${seriesId}`;

/** `what` says, as a sentence of its own, what did not happen: it opens the message a person reads when the wait runs out. */
async function withDeadline<T>(work: (signal: AbortSignal) => PromiseLike<T>, what: string, milliseconds = 20_000): Promise<T> {
  // The wait ends by itself when the time is up: the file store takes no signal, and its limit of five minutes never came.
  const controller = new AbortController();
  try { return await withinCircuitLimit(work(controller.signal), milliseconds, () => { controller.abort(); return CIRCUIT_NO_ANSWER; }); }
  catch (error) { throw circuitFailure(what, controller.signal.aborted ? CIRCUIT_NO_ANSWER : error); }
}

type Row = { column_order?: unknown; updated_at?: string } | null;
async function readRow(seriesId: string) {
  const { data, error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).select("column_order, updated_at").eq("table_key", registryKey(seriesId)).abortSignal(signal).maybeSingle(), "PDF 清單沒有讀到") as { data: Row; error: { message?: string } | null };
  if (error) throw circuitFailure("PDF 清單沒有讀到", error);
  return { registry: normalizeCircuitPdfRegistry(data?.column_order), updatedAt: data?.updated_at || "" };
}

export async function loadCircuitPdfRegistry(seriesId: string): Promise<CircuitPdfRegistry> {
  return (await readRow(seriesId)).registry;
}

/**
 * Writes `change(latest)` only if nobody saved since it was read; otherwise reads again and merges again. Two colleagues
 * marking pages at the same moment therefore both keep their marks, instead of the later write replacing the earlier one.
 */
const SAVE = "PDF 清單和進度還沒存進系統";
export async function saveCircuitPdfRegistry(seriesId: string, change: (latest: CircuitPdfRegistry) => CircuitPdfRegistry): Promise<CircuitPdfRegistry> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { registry, updatedAt } = await readRow(seriesId);
    const next = change(registry);
    if (!updatedAt) {
      const { error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).insert({ table_key: registryKey(seriesId), column_order: next }).abortSignal(signal), SAVE) as { error: { code?: string; message?: string } | null };
      if (!error) return next;
      if (error.code === "23505") continue;
      throw circuitFailure(SAVE, error);
    }
    const { data, error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).update({ column_order: next, updated_at: new Date().toISOString() })
      .eq("table_key", registryKey(seriesId)).eq("updated_at", updatedAt).select("table_key").abortSignal(signal), SAVE) as { data: unknown[] | null; error: { message?: string } | null };
    if (error) throw circuitFailure(SAVE, error);
    if (Array.isArray(data) && data.length) return next;
  }
  throw new Error("同一時間有好幾個人在更新這份 PDF 清單，這次沒有存進去。你的變更還留在畫面上，下一次儲存時會一起送出。");
}

async function folderFor(seriesId: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seriesId)));
  return Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Stores the PDF under circuit-pdf/<board>/<id>.pdf; the bucket accepts three-part paths ending in .pdf. */
export async function uploadCircuitPdf(seriesId: string, documentId: string, file: File): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) throw new Error(`「${file.name}」沒有傳上去：程式替它編的號碼不對，不是檔案的問題。請再上傳一次；還是不行請找管理者。`);
  const path = `circuit-pdf/${await folderFor(seriesId)}/${documentId}.pdf`;
  const { error } = await withDeadline(() => supabase.storage.from(CIRCUIT_PDF_BUCKET).upload(path, file, { contentType: "application/pdf", upsert: false }), `「${file.name}」沒有傳上去`, 10 * 60_000);
  if (error) throw circuitFailure(`「${file.name}」沒有傳上去`, error, { again: "再上傳一次" });
  return path;
}

export async function downloadCircuitPdf(path: string): Promise<ArrayBuffer> {
  const { data, error } = await withDeadline(() => supabase.storage.from(CIRCUIT_PDF_BUCKET).download(path), "檔案沒有下載下來", 5 * 60_000);
  if (error || !data) throw circuitFailure("檔案沒有下載下來", error);
  return data.arrayBuffer();
}

export async function removeCircuitPdfFile(path: string): Promise<void> {
  if (!path) return;
  const { error } = await supabase.storage.from(CIRCUIT_PDF_BUCKET).remove([path]);
  if (error) throw circuitFailure("系統裡的這個 PDF 檔沒有刪掉", error);
}
