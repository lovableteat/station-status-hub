import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { circuitPdfAiReviewKey, type CircuitPdfAiFinding, type CircuitPdfAiReviewReport } from "./circuitPdfAiReview";
import { CircuitAiReviewConflict, loadCircuitPdfAiPairReviews, loadCircuitPdfAiReviews, saveCircuitPdfAiReview, type SavedCircuitPdfAiReview } from "./pdfAiReviewStorage";
import { sayCircuitFailure } from "./circuitPdfFailureWords";
import { isCircuitReferenceFinding } from "./circuitPdfLocalDiff";
import { allCircuitReportFindings } from "./circuitPdfAiReport";

/** The saved AI review of one working page, as matched to its baseline page on the drawing. */
export interface CircuitPdfAiPageResult {
  report: CircuitPdfAiReviewReport;
  /** Differences of the page still standing (not judged 只是資訊). */
  live: CircuitPdfAiFinding[];
  /** Findings listed that are not an error (title block, a change on every sheet, reference lines): marked in grey, not counted. */
  reference: CircuitPdfAiFinding[];
  /** Differences a person judged 只是資訊: still boxed on the drawing, in green (looked at), never counted. */
  seen: CircuitPdfAiFinding[];
  pending: number; confirmed: number;
}
/** What a person decides about one finding on its card: one of the three answers, what they wrote, or both. */
export interface CircuitFindingJudgement { decision?: CircuitPdfAiFinding["decision"]; reviewNote?: string }
export interface CircuitPdfAiResults {
  loading: boolean; error: string; retry: () => void;
  /** Per working page; only pages whose saved review is for the baseline page matched now. */
  pages: ReadonlyMap<number, CircuitPdfAiPageResult>;
  /**
   * Saves the judgement of one finding of a saved result, with who and when. Absent for an account that may only look.
   * Rejects with the sentence to show.
   */
  judge?: (reportId: string, findingId: string, judgement: CircuitFindingJudgement) => Promise<void>;
  /** The last judgement that could not be saved, for when its card is closed already; "" once one is saved. */
  judgeFailure?: string;
}

export const CIRCUIT_NOTE_MAX = 2000;
/**
 * One finding of a saved result with a judgement put on it: who and when go with it and the result's own time moves on.
 * Nothing else of the result changes, and the findings beyond the summary (F41 and up) are never judged here.
 */
export function judgeCircuitFinding(report: CircuitPdfAiReviewReport, findingId: string, judgement: CircuitFindingJudgement, userName: string, stamp: string): CircuitPdfAiReviewReport {
  const patch = { ...(judgement.decision ? { decision: judgement.decision } : {}), ...(typeof judgement.reviewNote === "string" ? { reviewNote: judgement.reviewNote.trim().slice(0, CIRCUIT_NOTE_MAX) } : {}) };
  return { ...report, updatedAt: stamp, findings: report.findings.map(item => item.id === findingId ? { ...item, ...patch, reviewedBy: userName, reviewedAt: stamp } : item) };
}

const MOVED = "這一頁的比對結果已經換成新的，所以這次的判定沒有存進去。請關掉這張卡片，再點一次圖上的框。";
const OUTSIDE = "這一項在摘要以外，只能查看，不能判定。";
const CHANGED = "這一頁的比對結果剛剛被別人改過，所以你這次的判定沒有存進去，也沒有蓋掉別人的。畫面正在換成最新的；看過之後再按一次。";

/**
 * What AI 比對 found on each page of the pair on screen, so the page overview and the drawings can show it without opening
 * the review. Read again whenever `refresh` changes (the review was closed) and when the page match changes.
 *
 * A finding is judged right on its card (owner 2026-12-04: 「我想要點下去就可以直接跳出那些框我就直接寫內容就好」): `judge`
 * saves one finding's answer and note into the saved result, one save after another, and the drawing shows it at once.
 */
export function useCircuitPdfAiResults({ open, seriesId, baselineId, workingId, workingPages, comparePageFor, alignmentKey, refresh, canEdit = false, userName = "" }: {
  open: boolean; seriesId: string; baselineId?: string; workingId?: string; workingPages: number;
  comparePageFor: (page: number) => number; alignmentKey: string; refresh: number;
  /** Whether this account may judge findings, and the name written beside its judgements. */
  canEdit?: boolean; userName?: string;
}): CircuitPdfAiResults {
  const pair = open && seriesId && baselineId && workingId && baselineId !== workingId ? `${seriesId}|${baselineId}|${workingId}` : "";
  const [loaded, setLoaded] = useState<{ pair: string; rows: SavedCircuitPdfAiReview[] }>({ pair: "", rows: [] });
  // The rows as they are this instant: a judgement saved straight after another needs the revision the first one got,
  // and state only arrives a render later.
  const rowsRef = useRef(loaded);
  const put = useCallback((next: { pair: string; rows: SavedCircuitPdfAiReview[] }) => { rowsRef.current = next; setLoaded(next); }, []);
  const pairRef = useRef(pair); pairRef.current = pair;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!pair || !baselineId || !workingId) { setLoading(false); setError(""); return; }
    let current = true;
    setLoading(true); setError("");
    loadCircuitPdfAiPairReviews(seriesId, baselineId, workingId)
      .then(rows => { if (current) put({ pair, rows }); })
      .catch(failure => { if (current) setError(sayCircuitFailure("已存的比對結果沒有讀到", failure, { again: "把這個視窗關掉再打開一次" })); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [pair, seriesId, baselineId, workingId, refresh, retry, put]);
  const pages = useMemo(() => {
    const result = new Map<number, CircuitPdfAiPageResult>();
    if (!pair || loaded.pair !== pair || !baselineId || !workingId) return result;
    // The newest review of each page pair is the current one (later manual judgement keeps its id and creation time).
    const latest = new Map<string, CircuitPdfAiReviewReport>();
    for (const { report } of loaded.rows) { const known = latest.get(report.key); if (!known || report.createdAt > known.createdAt) latest.set(report.key, report); }
    for (let page = 1; page <= workingPages; page++) {
      const officialPage = comparePageFor(page);
      if (!officialPage) continue;
      const report = latest.get(circuitPdfAiReviewKey({ officialVersionId: baselineId, workingVersionId: workingId, officialPage, workingPage: page }));
      if (!report) continue;
      // A redrawn sheet's reference lines (a part drawn on another sheet, other words, the title block) stay listed in the
      // review but are not the page's differences: the overview would turn every redrawn sheet red (2026-11-24).
      // The title block and changes on every sheet are not an error either (2026-11-24 「右下角的我要換成我們公司跟我這個作者，
      // 但他也報錯?」): still marked on the drawing, in grey, but never counted.
      // A difference judged 只是資訊 stays on the drawing, in green: looked at, nothing to fix (owner 2026-12-04: 「那個框框就在
      // 我的圖面上就變成綠色代表我已經看過」). Not counted either.
      const all = allCircuitReportFindings(report);
      const reference = all.filter(isCircuitReferenceFinding), differences = all.filter(item => !isCircuitReferenceFinding(item));
      const live = differences.filter(item => item.decision !== "dismissed"), seen = differences.filter(item => item.decision === "dismissed");
      result.set(page, { report, live, reference, seen, pending: report.findings.filter(item => item.decision === "pending" && !isCircuitReferenceFinding(item)).length, confirmed: live.filter(item => item.decision === "confirmed").length });
    }
    return result;
  // comparePageFor changes together with alignmentKey.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, loaded, workingPages, alignmentKey, baselineId, workingId]);

  // One save after another: two judgements of one page made quickly would otherwise both carry the same revision.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [judgeFailure, setJudgeFailure] = useState("");
  useEffect(() => { setJudgeFailure(""); }, [pair]);
  const judge = useCallback((reportId: string, findingId: string, judgement: CircuitFindingJudgement) => {
    const scope = pairRef.current;
    const replace = (saved: SavedCircuitPdfAiReview) => { const now = rowsRef.current; if (now.pair === scope) put({ pair: scope, rows: now.rows.map(row => row.report.id === saved.report.id ? saved : row) }); };
    const work = async () => {
      const row = scope && rowsRef.current.pair === scope ? rowsRef.current.rows.find(item => item.report.id === reportId) : undefined;
      if (!row || pairRef.current !== scope) throw new Error(MOVED);
      const before = row.report.findings.find(item => item.id === findingId);
      if (!before) throw new Error(OUTSIDE);
      const stamp = new Date().toISOString();
      try { replace(await saveCircuitPdfAiReview(seriesId, judgeCircuitFinding(row.report, findingId, judgement, userName, stamp), row.revision)); }
      catch (failure) {
        if (!(failure instanceof CircuitAiReviewConflict)) throw failure;
        // The page's result was saved again meanwhile: somebody judged another finding of it, usually, or an earlier save
        // of ours got through although its answer never arrived. The stored result is read and this judgement is put on
        // it, so their work stays. Only when somebody else judged this very finding is theirs shown and nothing saved.
        let fresh: SavedCircuitPdfAiReview | undefined;
        try { fresh = (await loadCircuitPdfAiReviews(seriesId, row.report.key)).find(item => item.report.id === reportId); }
        catch { setRetry(value => value + 1); throw new Error(CHANGED); }
        const theirs = fresh?.report.findings.find(item => item.id === findingId);
        if (!fresh || !theirs) { setRetry(value => value + 1); throw new Error(MOVED); }
        const untouched = theirs.decision === before.decision && theirs.reviewNote === before.reviewNote && theirs.reviewedAt === before.reviewedAt;
        if (!untouched && theirs.reviewedBy !== userName) {
          replace(fresh);
          throw new Error(`${theirs.reviewedBy || "別人"}剛剛也判定了 ${findingId}，所以你這次的沒有存進去，也沒有蓋掉他的。現在看到的判定是他的；看過之後還要改，再按一次。`);
        }
        try { replace(await saveCircuitPdfAiReview(seriesId, judgeCircuitFinding(fresh.report, findingId, judgement, userName, stamp), fresh.revision)); }
        catch (again) { if (!(again instanceof CircuitAiReviewConflict)) throw again; setRetry(value => value + 1); throw new Error(CHANGED); }
      }
    };
    const run = queue.current.then(work, work);
    queue.current = run.catch(() => undefined);
    return run.then(() => { if (pairRef.current === scope) setJudgeFailure(""); }, failure => {
      const message = sayCircuitFailure(`${findingId} 的判定沒有存進系統`, failure, { kept: "你寫的內容還留在這一項的卡片上。", again: "再按一次" });
      if (pairRef.current === scope) setJudgeFailure(message);
      throw new Error(message);
    });
  }, [seriesId, userName, put]);
  return { loading, error, retry: () => setRetry(value => value + 1), pages, judge: canEdit ? judge : undefined, judgeFailure };
}
