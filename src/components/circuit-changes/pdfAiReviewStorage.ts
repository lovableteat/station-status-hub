import type { AdditiveClient, AdditiveQuery } from "./storage";
import { supabase } from "@/integrations/supabase/client";
import { circuitPdfAiReviewKey, normalizeCircuitPdfAiReviewReport, type CircuitPdfAiFinding, type CircuitPdfAiReviewReport } from "./circuitPdfAiReview";
import { AiRequestFailure } from "../api-management/aiRequestRecovery";
import { circuitFailure } from "./circuitPdfFailureWords";

export interface SavedCircuitPdfAiReview { report: CircuitPdfAiReviewReport; revision: number }
type ReviewRow = { report: unknown; revision: number };
const db = supabase as unknown as AdditiveClient<{ circuit_pdf_ai_reviews: ReviewRow }, { circuit_pdf_save_ai_review: ReviewRow }>;
/** Somebody (or an earlier attempt of ours whose reply was lost) already stored another revision of this record. */
export class CircuitAiReviewConflict extends Error { constructor(message: string) { super(message); this.name = "CircuitAiReviewConflict"; } }
/** The request never reached the database (offline, a dropped connection, no answer in time): worth waiting for, not a rejected result. */
const UNREACHED = "現在連不上系統，這一頁的結果沒有存進去。它還留在這個視窗，連線恢復後再存一次。";
const READ = "已存的比對結果沒有讀到", UNREAD = "現在連不上系統，已存的比對結果沒有讀到。存在系統裡的結果都還在，連線恢復後再讀一次。";
const UNREACHABLE = /failed to fetch|networkerror|network request failed|load failed|timed? ?out|timeout|aborted|err_internet|err_network/i;
/** `what` says, as a sentence of its own, what did not happen (「已存的比對結果沒有讀到」). */
async function request<Row, Result>(query: AdditiveQuery<Row, Result>, what: string) {
  let answer;
  const unreached = what === READ ? UNREAD : UNREACHED;
  try { answer = await query.abortSignal(AbortSignal.timeout(20_000)); }
  catch { throw new AiRequestFailure(unreached, "network"); }
  const { data, error, status } = answer;
  if (error && (status === 0 || UNREACHABLE.test(error.message ?? ""))) throw new AiRequestFailure(unreached, "network");
  if (error && (status === 409 || error.code === "PT409")) throw new CircuitAiReviewConflict("這一頁的比對結果剛剛被別人改過，所以你這次的沒有存進去，也沒有蓋掉別人的。請關掉 AI 比對再打開，看過最新的內容再改。");
  if (error) throw circuitFailure(what, { ...error, status });
  return data;
}
// Extra local candidates are immutable. Use a deterministic string table so repeated advice, evidence and positions
// do not consume the RPC's 2 MB budget on dense sheets. The editable findings retain the original SQL contract.
const candidateTextKeys = ["category", "priority", "certainty", "title", "location", "officialEvidence", "workingEvidence", "suggestion"] as const;
type CandidateWireRow = [number[], CircuitPdfAiFinding["officialBox"], CircuitPdfAiFinding["workingBox"]];
function encodeReport(report: CircuitPdfAiReviewReport) {
  const { additionalLocalFindings, ...summary } = report;
  if (!additionalLocalFindings?.length) return report;
  const texts: string[] = [], indices = new Map<string, number>();
  function indexOf(value: string) {
    const index = indices.get(value);
    if (index !== undefined) return index;
    indices.set(value, texts.length);
    return texts.push(value) - 1;
  }
  const rows: CandidateWireRow[] = additionalLocalFindings.map(finding => [
    candidateTextKeys.map(key => indexOf(finding[key] ?? "")), finding.officialBox ?? null, finding.workingBox ?? null,
  ]);
  return { ...summary, localCandidateTableV1: { texts, rows } };
}

function decodeReport(value: unknown) {
  if (!value || typeof value !== "object" || !("localCandidateTableV1" in value)) return value;
  const { localCandidateTableV1: table, ...summary } = value;
  if ("additionalLocalFindings" in summary || !table || typeof table !== "object" || !("texts" in table) || !("rows" in table) ||
    !Array.isArray(table.texts) || !Array.isArray(table.rows) || !table.texts.every(text => typeof text === "string")) return null;
  const texts = table.texts;
  const additionalLocalFindings = [];
  for (const row of table.rows) {
    if (!Array.isArray(row) || row.length !== 3 || !Array.isArray(row[0]) || row[0].length !== candidateTextKeys.length ||
      !row[0].every(index => Number.isInteger(index) && index >= 0 && index < texts.length)) return null;
    additionalLocalFindings.push({ ...Object.fromEntries(candidateTextKeys.map((key, index) => [key, texts[row[0][index]]])),
      id: `F${41 + additionalLocalFindings.length}`, officialBox: row[1], workingBox: row[2], decision: "pending", reviewNote: "", reviewedBy: "", reviewedAt: "" });
  }
  return { ...summary, additionalLocalFindings };
}

const HALF = "已存的比對結果只讀到一半，系統回來的內容少了一段。請再讀一次。";
function saved(row: ReviewRow): SavedCircuitPdfAiReview {
  const report = normalizeCircuitPdfAiReviewReport(decodeReport(row?.report));
  if (!report || !Number.isInteger(row.revision) || row.revision < 1) throw new Error("系統裡存的一筆比對結果內容不完整，讀不出來。請把那一頁重新比對一次；一直這樣請找管理者。");
  return { report, revision: row.revision };
}
/** The rows that can be read. One damaged record is left out, its page then reads 還沒比對; it used to take every page with it. */
function readable(rows: readonly ReviewRow[]): SavedCircuitPdfAiReview[] {
  const found: SavedCircuitPdfAiReview[] = []; let failure: unknown;
  for (const row of rows) { try { found.push(saved(row)); } catch (error) { failure = error; console.warn("線路比對：系統裡有一筆比對結果讀不出來，已略過"); } }
  if (failure && !found.length) throw failure;
  return found;
}
export async function loadCircuitPdfAiReviews(seriesId: string, targetKey: string): Promise<SavedCircuitPdfAiReview[]> {
  const rows: SavedCircuitPdfAiReview[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await request(db.from("circuit_pdf_ai_reviews").select("report,revision").eq("series_id", seriesId).eq("target_key", targetKey).order("created_at", { ascending: false }).order("id").range(offset, offset + 99), READ);
    if (!Array.isArray(page)) throw new Error(HALF);
    rows.push(...readable(page));
    if (page.length < 100) return rows;
  }
}
/**
 * The newest saved review of every page of one baseline / working pair. The list is read first without the reports: a pair
 * of 374 sheets compared five times was 50 MB of results to show one fifth of them (2026-12-17).
 */
export async function loadCircuitPdfAiPairReviews(seriesId: string, officialVersionId: string, workingVersionId: string): Promise<SavedCircuitPdfAiReview[]> {
  const prefix = circuitPdfAiReviewKey({ officialVersionId, workingVersionId, officialPage: 1, workingPage: 1 }).replace(/1:1$/, "");
  const pattern = prefix.replace(/[\\%_]/g, character => `\\${character}`) + "%";
  const newest = new Map<string, string>();
  for (let offset = 0; ; offset += 1000) {
    const page = await request(db.from("circuit_pdf_ai_reviews").select("id,target_key").eq("series_id", seriesId).like("target_key", pattern).order("created_at", { ascending: false }).order("id").range(offset, offset + 999), READ) as unknown as Array<{ id: string; target_key: string }> | null;
    if (!Array.isArray(page)) throw new Error(HALF);
    for (const row of page) if (row?.target_key?.startsWith(prefix) && !newest.has(row.target_key)) newest.set(row.target_key, row.id);
    if (page.length < 1000) break;
  }
  const ids = [...newest.values()], parts = Array.from({ length: Math.ceil(ids.length / 40) }, (_, index) => ids.slice(index * 40, index * 40 + 40));
  const raw: ReviewRow[][] = new Array(parts.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, parts.length) }, async () => {
    while (next < parts.length) {
      const at = next++, page = await request(db.from("circuit_pdf_ai_reviews").select("report,revision").eq("series_id", seriesId).in("id", parts[at]), READ);
      if (!Array.isArray(page)) throw new Error(HALF);
      raw[at] = page;
    }
  }));
  const all = raw.flat();
  return all.length ? readable(all).filter(row => row.report.key.startsWith(prefix)) : [];
}
export async function saveCircuitPdfAiReview(seriesId: string, report: CircuitPdfAiReviewReport, expectedRevision: number): Promise<SavedCircuitPdfAiReview> {
  if (!normalizeCircuitPdfAiReviewReport(report)) throw new Error(`比對版第 ${report.workingPage} 頁的結果少了該有的內容，所以沒有存進系統。請重新比對這一頁。`);
  const wire = encodeReport(report);
  if (report.additionalLocalFindings?.length) {
    // PostgreSQL includes one space after each separator in jsonb::text. Leave quoted evidence unchanged.
    const json = JSON.stringify(wire).replace(/"(?:\\.|[^"\\])*"|[,:]/g, token => token.length === 1 ? token + " " : token);
    if (new TextEncoder().encode(json).byteLength > 2_000_000) {
      throw new Error(`比對版第 ${report.workingPage} 頁找到 ${report.findings.length + report.additionalLocalFindings.length} 項，內容太多，超過系統一頁能存的 2 MB，所以沒有存進系統。這一頁的結果還留在這個視窗，關掉之前請先按「下載報告」。`);
    }
  }
  try { return saved(await request(db.rpc("circuit_pdf_save_ai_review", { p_series_id: seriesId, p_report: wire, p_expected_revision: expectedRevision }), `比對版第 ${report.workingPage} 頁的結果還沒存進系統`)); }
  catch (failure) {
    if (!(failure instanceof CircuitAiReviewConflict)) throw failure;
    // An earlier try of this very save may have got through though its answer was lost: the same judgements stored are ours.
    const same = (row: CircuitPdfAiReviewReport) => JSON.stringify(row.findings.map(item => [item.id, item.decision, item.reviewNote, item.reviewedBy])) === JSON.stringify(report.findings.map(item => [item.id, item.decision, item.reviewNote, item.reviewedBy]));
    const stored = await loadCircuitPdfAiReviews(seriesId, report.key).then(rows => rows.find(row => row.report.id === report.id), () => undefined);
    if (stored && stored.report.summary === report.summary && same(stored.report)) return stored;
    throw failure;
  }
}
