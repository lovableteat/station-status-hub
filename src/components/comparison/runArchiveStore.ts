import { archiveRecord, archiveReview, readArchivedRun, summaryColumns, type RunSummary } from "./runArchive";
import { parseReportManifest, reportManifest, uploadReports } from "./runReportFiles";
import { runToken } from "./filters";
import { readSession, type RunListItem } from "./storage";
import type { ComparisonSession } from "./types";

// Local-only browsers can open their history without initializing a cloud client.
async function archiveClient() {
  const { supabase } = await import("@/integrations/supabase/client");
  return supabase.schema("workspace");
}
export async function listArchivedRuns(owner: string) {
  const client = await archiveClient();
  const rows: RunSummary[] = [];
  for (;;) {
    let query = client.from("comparison_runs").select(summaryColumns).eq("owner_id", owner).order("run_id", { ascending: false }).limit(200);
    if (rows.length) query = query.lt("run_id", rows.at(-1)!.run_id);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 200) return rows;
  }
}

export async function openArchivedRun(owner: string, code: string) {
  const client = await archiveClient();
  const { data, error } = await client.from("comparison_runs").select("*").eq("owner_id", owner).eq("run_code", code).single();
  if (error) throw error;
  return { session: readArchivedRun(data), files: parseReportManifest(data.files), ready: data.reports_ready, runId: data.run_id };
}

// IndexedDB holds the durable queue (the original snapshots). The receipt is
// disposable: after a lost acknowledgement, retry the same run, never insert a copy.
const receipts = new Map<string, string>();
const receiptKey = (owner: string, item: ComparisonSession) => `autocheck.saved.${owner}.${runToken(item.id)}`;
function receipt(owner: string, item: ComparisonSession) {
  const key = receiptKey(owner, item);
  try { return localStorage.getItem(key) ?? receipts.get(key); } catch { return receipts.get(key); }
}
export function needsArchive(owner: string, item: ComparisonSession) {
  const time = receipt(owner, item);
  return !time || time < item.savedAt;
}

export async function saveArchivedRun(owner: string, item: RunListItem, onReports: () => void) {
  const code = runToken(item.id);
  const client = await archiveClient();
  const runs = () => client.from("comparison_runs");
  if (receipt(owner, item)) {
    // A reply must never send the previous PDF or overwrite the original result.
    const { error } = await runs().update(archiveReview(item)).eq("owner_id", owner)
      .eq("run_code", code).eq("run_id", JSON.parse(item.id)[3]).select("run_code").single();
    if (error) throw error;
  } else {
    const full = item.deferredReports ? await readSession(owner, item.id) : item;
    if (!full) throw new Error("本機報表已不存在。");
    const files = reportManifest(full);
    const row = archiveRecord(owner, full, files);
    const { data, error } = await runs().upsert(row, { onConflict: "owner_id,run_code" }).select("reports_ready").single();
    if (error) throw error;
    if (!data.reports_ready) {
      if (files.length) {
        onReports();
        await uploadReports(owner, row.run_id, full);
      }
      const ready = await runs().update({ reports_ready: true }).eq("owner_id", owner)
        .eq("run_code", code).eq("run_id", row.run_id).select("run_code").single();
      if (ready.error) throw ready.error;
    }
  }
  const key = receiptKey(owner, item);
  if (needsArchive(owner, item)) {
    receipts.set(key, item.savedAt);
    try { localStorage.setItem(key, item.savedAt); } catch { /* Retried idempotently on the next visit. */ }
  }
}
