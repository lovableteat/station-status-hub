import { useEffect, useMemo, useState } from "react";
import { circuitPdfAiReviewKey, type CircuitPdfAiFinding, type CircuitPdfAiReviewReport } from "./circuitPdfAiReview";
import { loadCircuitPdfAiPairReviews } from "./pdfAiReviewStorage";
import { sayCircuitFailure } from "./circuitPdfFailureWords";
import { isCircuitReferenceFinding } from "./circuitPdfLocalDiff";
import { allCircuitReportFindings } from "./circuitPdfAiReport";

/** The saved AI review of one working page, as matched to its baseline page on the drawing. */
export interface CircuitPdfAiPageResult {
  report: CircuitPdfAiReviewReport;
  /** Findings still standing (not marked 不採用) that are differences of the page. */
  live: CircuitPdfAiFinding[];
  /** Findings listed that are not an error (title block, a change on every sheet, reference lines): marked in grey, not counted. */
  reference: CircuitPdfAiFinding[];
  pending: number; confirmed: number;
}
export interface CircuitPdfAiResults {
  loading: boolean; error: string; retry: () => void;
  /** Per working page; only pages whose saved review is for the baseline page matched now. */
  pages: ReadonlyMap<number, CircuitPdfAiPageResult>;
}

/**
 * What AI 比對 found on each page of the pair on screen, so the page overview and the drawings can show it without opening
 * the review. Read again whenever `refresh` changes (the review was closed) and when the page match changes.
 */
export function useCircuitPdfAiResults({ open, seriesId, baselineId, workingId, workingPages, comparePageFor, alignmentKey, refresh }: {
  open: boolean; seriesId: string; baselineId?: string; workingId?: string; workingPages: number;
  comparePageFor: (page: number) => number; alignmentKey: string; refresh: number;
}): CircuitPdfAiResults {
  const pair = open && seriesId && baselineId && workingId && baselineId !== workingId ? `${seriesId}|${baselineId}|${workingId}` : "";
  const [loaded, setLoaded] = useState<{ pair: string; reports: CircuitPdfAiReviewReport[] }>({ pair: "", reports: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!pair || !baselineId || !workingId) { setLoading(false); setError(""); return; }
    let current = true;
    setLoading(true); setError("");
    loadCircuitPdfAiPairReviews(seriesId, baselineId, workingId)
      .then(rows => { if (current) setLoaded({ pair, reports: rows.map(row => row.report) }); })
      .catch(failure => { if (current) setError(sayCircuitFailure("已存的比對結果沒有讀到", failure, { again: "把這個視窗關掉再打開一次" })); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [pair, seriesId, baselineId, workingId, refresh, retry]);
  const pages = useMemo(() => {
    const result = new Map<number, CircuitPdfAiPageResult>();
    if (!pair || loaded.pair !== pair || !baselineId || !workingId) return result;
    // The newest review of each page pair is the current one (later manual judgement keeps its id and creation time).
    const latest = new Map<string, CircuitPdfAiReviewReport>();
    for (const report of loaded.reports) { const known = latest.get(report.key); if (!known || report.createdAt > known.createdAt) latest.set(report.key, report); }
    for (let page = 1; page <= workingPages; page++) {
      const officialPage = comparePageFor(page);
      if (!officialPage) continue;
      const report = latest.get(circuitPdfAiReviewKey({ officialVersionId: baselineId, workingVersionId: workingId, officialPage, workingPage: page }));
      if (!report) continue;
      // A redrawn sheet's reference lines (a part drawn on another sheet, other words, the title block) stay listed in the
      // review but are not the page's differences: the overview would turn every redrawn sheet red (2026-11-24).
      // The title block and changes on every sheet are not an error either (2026-11-24 「右下角的我要換成我們公司跟我這個作者，
      // 但他也報錯?」): still marked on the drawing, in grey, but never counted.
      const shown = allCircuitReportFindings(report).filter(item => item.decision !== "dismissed");
      const live = shown.filter(item => !isCircuitReferenceFinding(item)), reference = shown.filter(isCircuitReferenceFinding);
      result.set(page, { report, live, reference, pending: report.findings.filter(item => item.decision === "pending" && !isCircuitReferenceFinding(item)).length, confirmed: live.filter(item => item.decision === "confirmed").length });
    }
    return result;
  // comparePageFor changes together with alignmentKey.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, loaded, workingPages, alignmentKey, baselineId, workingId]);
  return { loading, error, retry: () => setRetry(value => value + 1), pages };
}
