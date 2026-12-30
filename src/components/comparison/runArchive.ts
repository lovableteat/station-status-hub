import { runToken } from "./filters.ts";
import { reviewCounts } from "./reviewTools.ts";
import { parseSessionSnapshot } from "./storage.ts";
import type { ComparisonSession } from "./types.ts";
import type { Database, Json } from "@/integrations/supabase/types";

type Run = Database["workspace"]["Tables"]["comparison_runs"]["Row"];
export type RunSummary = Omit<Run, "owner_id" | "report" | "review" | "files">;
export const summaryColumns = "run_code,run_id,project_name,label_a,label_b,mode,generated,created_at,saved_at,issue_count,partial,reports_ready";

export function archiveReview({ replies, variantReplies, history, reviewState, savedAt }: ComparisonSession) {
  return { review: { replies, history, reviewState, ...(variantReplies && { variantReplies }) } as unknown as Json, saved_at: savedAt };
}

// Keep the queryable comparison separate from files and mutable review history.
// Do not serialize the user's library, source directories, binaries or personal profile.
export function archiveRecord(owner: string, session: ComparisonSession, files: Json) {
  const { result, id, projectName } = session;
  const { meta, mode = "compare", ctrlPull } = result;
  const runId = JSON.parse(id)[3];
  if (!runId) throw new Error("舊版比對僅存於本機。");
  const report = {
    meta: { ...meta, a: { label: meta.a.label, sources: [] }, b: { label: meta.b.label, sources: [] } },
    mode, partial: result.partial, scope: result.scope, engineNotes: result.engineNotes, ruleNames: result.ruleNames,
    findings: result.findings, findingWording: result.findingWording, rows: result.rows, heldRows: result.heldRows,
    overview: result.overview, capRows: result.capRows, railTodo: result.railTodo, railDomain: result.railDomain,
    powerTree: result.powerTree, powerTreeA: result.powerTreeA, i2cMap: result.i2cMap, i2cMapA: result.i2cMapA,
    circuitAudit: result.circuitAudit, ctrlPull, i2cMissing: result.i2cMissing, bomCheck: result.bomCheck, rootcause: result.rootcause,
    inputIssues: result.inputIssues, warnings: result.warnings,
  };
  return {
    owner_id: owner, run_code: runToken(id), run_id: runId as string,
    project_name: projectName, label_a: meta.a.label, label_b: meta.b.label, mode,
    generated: meta.generated, partial: !!result.partial,
    issue_count: mode === "single" ? ctrlPull?.tables.warn.length ?? 0 : reviewCounts(session).needReply,
    report: report as unknown as Json, files, ...archiveReview(session),
  };
}

export function readArchivedRun(row: Run): ComparisonSession {
  const id = JSON.stringify([row.project_name, row.label_a, row.label_b, row.run_id]);
  if (runToken(id) !== row.run_code || !row.report || typeof row.report !== "object" ||
      !row.review || typeof row.review !== "object") throw new Error("比對紀錄與編號不符。");
  const snapshot = parseSessionSnapshot({
    ...row.review, version: 1, projectName: row.project_name, id, savedAt: new Date(row.saved_at).toISOString(),
    result: { ...row.report, artifacts: [], library: [] },
  });
  if (snapshot.result.mode !== row.mode || snapshot.result.meta.generated !== row.generated) throw new Error("比對版本與紀錄不符。");
  return snapshot;
}
