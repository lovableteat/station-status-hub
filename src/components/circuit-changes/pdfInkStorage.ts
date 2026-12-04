import { supabase } from "@/integrations/supabase/client";
import { CIRCUIT_PDF_MAX_PAGES } from "./circuitPdf";
import { normalizeCircuitPdfInk, type CircuitPdfInkStroke } from "./circuitPdfInk";
import { CIRCUIT_NO_ANSWER, circuitFailure } from "./circuitPdfFailureWords";

// The shared preference table predates the generated schema types, as in pdfStorage.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const PREFERENCE_TABLE = "ui_table_preferences";
const pageKey = (seriesId: string, documentId: string, page: number) => `circuit-pdf-ink:${seriesId}:${documentId}:${page}`;
type Row = { column_order?: unknown; updated_at?: string } | null;
type DatabaseError = { code?: string; message?: string } | null;

function validatePage(seriesId: string, documentId: string, page: number) {
  if (typeof seriesId !== "string" || !seriesId.trim() || typeof documentId !== "string" || !documentId.trim()) throw new Error("畫筆不知道要記在哪一份 PDF 上，這是程式的問題，不是你畫錯。請關掉圖面再打開；還是一樣請找管理者。");
  if (!Number.isInteger(page) || page < 1 || page > CIRCUIT_PDF_MAX_PAGES) throw new Error("畫筆不知道要記在哪一頁，這是程式的問題，不是你畫錯。請換到別頁再回來；還是一樣請找管理者。");
}

/** `what` says, as a sentence of its own, what did not happen. */
async function withDeadline<T>(work: (signal: AbortSignal) => PromiseLike<T>, what: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const result = await work(controller.signal);
    if (controller.signal.aborted) throw new Error("aborted");
    return result;
  } catch (error) {
    throw circuitFailure(what, controller.signal.aborted ? CIRCUIT_NO_ANSWER : error);
  } finally { clearTimeout(timer); }
}

const READ = "這一頁的畫筆沒有讀到", SAVE = "畫筆還沒存進系統";
async function readRow(seriesId: string, documentId: string, page: number) {
  const { data, error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).select("column_order, updated_at")
    .eq("table_key", pageKey(seriesId, documentId, page)).abortSignal(signal).maybeSingle(), READ) as { data: Row; error: DatabaseError };
  if (error) throw circuitFailure(READ, error);
  return { strokes: normalizeCircuitPdfInk(data?.column_order, documentId, page), updatedAt: data?.updated_at || "" };
}

export async function loadCircuitPdfInk(seriesId: string, documentId: string, page: number): Promise<CircuitPdfInkStroke[]> {
  validatePage(seriesId, documentId, page);
  return (await readRow(seriesId, documentId, page)).strokes;
}

/** Re-evaluate the change against the latest page after every insert/CAS conflict. */
export async function saveCircuitPdfInk(seriesId: string, documentId: string, page: number, change: (latest: CircuitPdfInkStroke[]) => CircuitPdfInkStroke[]): Promise<CircuitPdfInkStroke[]> {
  validatePage(seriesId, documentId, page);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { strokes, updatedAt } = await readRow(seriesId, documentId, page);
    const changed = change(strokes), next = normalizeCircuitPdfInk(changed, documentId, page);
    if (!Array.isArray(changed) || next.length !== changed.length) throw new Error("有幾筆畫筆的資料不完整，所以這次沒有存進系統。請把剛畫的擦掉重畫一次。");
    const column_order = { version: 1, strokes: next };
    if (!updatedAt) {
      const { error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).insert({ table_key: pageKey(seriesId, documentId, page), column_order }).abortSignal(signal), SAVE) as { error: DatabaseError };
      if (!error) return next;
      if (error.code === "23505") continue;
      throw circuitFailure(SAVE, error);
    }
    const updated_at = new Date(Math.max(Date.now(), (Date.parse(updatedAt) || 0) + 1)).toISOString();
    const { data, error } = await withDeadline(signal => db.from(PREFERENCE_TABLE).update({ column_order, updated_at })
      .eq("table_key", pageKey(seriesId, documentId, page)).eq("updated_at", updatedAt).select("table_key").abortSignal(signal), SAVE) as { data: unknown[] | null; error: DatabaseError };
    if (error) throw circuitFailure(SAVE, error);
    if (Array.isArray(data) && data.length) return next;
  }
  throw new Error("同一時間有好幾個人在這一頁畫筆，這次沒有存進去。你畫的都還留在這台電腦上，按這則訊息右邊的重試鈕再存一次。");
}
