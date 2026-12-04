import type { AdditiveClient, AdditiveQuery } from "./storage";
import { supabase } from "@/integrations/supabase/client";
import { normalizeCircuitPdfRegistry, type CircuitPdfDocument } from "./circuitPdf";
import { CIRCUIT_NO_ANSWER, circuitFailure } from "./circuitPdfFailureWords";

export interface CircuitPdfOfficial { documentId: string; at: string; by: string; byName: string; revision: number; document: CircuitPdfDocument }
// These additive tables are deployed before refreshing generated database types.
type OfficialRow = { document_id: string; document: unknown; updated_at: string; updated_by: string; updated_by_name: string; revision: number };
type OfficialHistoryRow = { document_id: string; document: unknown; revision: number; created_at: string; actor_name: string | null };
const db = supabase as unknown as AdditiveClient<{ circuit_pdf_official: OfficialRow; circuit_pdf_official_history: OfficialHistoryRow }, { circuit_pdf_set_official: OfficialRow }>;

/** `what` says, as a sentence of its own, what did not happen (「官方版本沒有讀到」). */
async function request<Row, Result>(query: AdditiveQuery<Row, Result>, what: string) {
  const signal = AbortSignal.timeout(20_000);
  let answer;
  try { answer = await query.abortSignal(signal); }
  catch (failure) { throw circuitFailure(what, signal.aborted ? CIRCUIT_NO_ANSWER : failure); }
  const { data, error, status } = answer;
  if (error && (status === 409 || error.code === "PT409")) throw new Error("剛剛有別人先換了官方版本，所以你這次的設定沒有存進去。先關掉這個清單再打開，看現在是哪一份，再決定要不要換。");
  if (error) throw circuitFailure(what, signal.aborted ? CIRCUIT_NO_ANSWER : { ...error, status });
  return data;
}
function official(row: OfficialRow): CircuitPdfOfficial | null {
  if (!row) return null;
  const document = normalizeCircuitPdfRegistry({ version: 1, documents: [row.document], pages: {}, positions: {} }).documents[0];
  if (!document || document.id !== row.document_id || document.localOnly) throw new Error("系統裡記的官方版本資料不完整，認不出是哪一份 PDF。請重新設定一次官方版本；設定不了請找管理者。");
  return { documentId: row.document_id, at: row.updated_at, by: row.updated_by, byName: row.updated_by_name, revision: row.revision, document };
}

export async function loadCircuitPdfOfficial(seriesId: string): Promise<CircuitPdfOfficial | null> {
  return official(await request(db.from("circuit_pdf_official").select("document_id,document,updated_at,updated_by,updated_by_name,revision").eq("series_id", seriesId).maybeSingle(), "官方版本沒有讀到"));
}

export async function saveCircuitPdfOfficial(seriesId: string, documentId: string): Promise<CircuitPdfOfficial> {
  const current = await loadCircuitPdfOfficial(seriesId);
  const saved = official(await request(db.rpc("circuit_pdf_set_official", { p_series_id: seriesId, p_document_id: documentId, p_expected_revision: current?.revision ?? 0 }), "官方版本沒有存進去"));
  if (!saved) throw new Error("官方版本送出去了，但系統沒有回覆結果，不確定有沒有存好。請關掉這個清單再打開，看官方版本是不是你剛選的那一份。");
  return saved;
}

/** One time the official version was set: which PDF, by whom and when. The database keeps a row for every change. */
export interface CircuitPdfOfficialChange { revision: number; documentId: string; document: CircuitPdfDocument; at: string; byName: string }

/** Every change of the official version, newest first. */
export async function loadCircuitPdfOfficialHistory(seriesId: string): Promise<CircuitPdfOfficialChange[]> {
  const rows = await request(db.from("circuit_pdf_official_history").select("document_id,document,revision,created_at,actor_name").eq("series_id", seriesId).order("revision", { ascending: false }).limit(200), "官方版本的更換紀錄沒有讀到");
  type HistoryRow = { document_id: string; document: unknown; revision: number; created_at: string; actor_name: string | null };
  return (Array.isArray(rows) ? rows as HistoryRow[] : []).flatMap(row => {
    const document = normalizeCircuitPdfRegistry({ version: 1, documents: [row.document], pages: {}, positions: {} }).documents[0];
    return document && document.id === row.document_id ? [{ revision: Number(row.revision) || 0, documentId: row.document_id, document, at: row.created_at, byName: row.actor_name || "" }] : [];
  });
}
