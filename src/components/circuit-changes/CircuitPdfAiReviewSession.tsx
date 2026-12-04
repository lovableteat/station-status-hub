import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CircuitPdfAiReview } from "./CircuitPdfAiReviewDialog";
import { circuitPdfAiReviewKey, type CircuitPdfAiReviewReport } from "./circuitPdfAiReview";
import { CircuitAiReviewConflict, loadCircuitPdfAiPairReviews, loadCircuitPdfAiReviews, saveCircuitPdfAiReview, type SavedCircuitPdfAiReview } from "./pdfAiReviewStorage";
import type { CircuitPdfModel } from "./useCircuitPdfs";
import { sayCircuitFailure } from "./circuitPdfFailureWords";

const STALE = "比到一半，選的 PDF、頁碼或你的權限變了，這次的結果對不上現在的畫面，所以沒有採用。請把 AI 比對關掉再打開一次。";

export function CircuitPdfAiReviewSession({ open, onOpenChange, seriesId, userId, userName, canEdit, pdfs, focusFinding }: {
  open: boolean; onOpenChange: (open: boolean) => void; seriesId: string; userId: string; userName: string; canEdit: boolean; pdfs: CircuitPdfModel;
  /** A finding chosen on the drawing, opened unfolded in the review. */
  focusFinding?: string;
}) {
  const baseline = pdfs.compare && pdfs.comparePdf ? { id: pdfs.compare.id, name: pdfs.compare.name, page: pdfs.comparePage, pdf: pdfs.comparePdf } : null;
  const working = pdfs.active && pdfs.activePdf ? { id: pdfs.active.id, name: pdfs.active.name, page: pdfs.page, pdf: pdfs.activePdf } : null;
  const validSources = Boolean(baseline && working && baseline.id !== working.id);
  const key = validSources && baseline && working && baseline.page > 0 ? circuitPdfAiReviewKey({ officialVersionId: baseline.id, workingVersionId: working.id, officialPage: baseline.page, workingPage: working.page }) : "";
  const officialOffset = pdfs.compareOffset;
  // The drawing matches every page by content and the user's pins; without that (older callers) one offset applies to all.
  const matchedPageFor = pdfs.comparePageFor;
  const mappingKey = pdfs.alignmentKey ?? String(officialOffset);
  const readOnly = !canEdit || Boolean(pdfs.localIdentityWarning);
  const scope = `${open}:${seriesId}:${userId}:${readOnly}:${baseline?.id}:${working?.id}:${working?.page}:${key}:${mappingKey}`;
  const current = useRef(scope); current.current = scope;
  const [loaded, setLoaded] = useState("");
  const [rows, setRows] = useState<SavedCircuitPdfAiReview[]>([]);
  const rowsRef = useRef<SavedCircuitPdfAiReview[]>([]);
  const loadedPages = useRef(new Set<string>());
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !validSources) return;
    let active = true; setError(""); setLoaded(""); rowsRef.current = []; setRows([]); loadedPages.current.clear();
    if (!key) { setLoaded(scope); return; }
    void loadCircuitPdfAiReviews(seriesId, key).then(value => { if (active && current.current === scope) { rowsRef.current = value; setRows(value); loadedPages.current.add(key); setLoaded(scope); } })
      .catch(failure => { if (active && current.current === scope) setError(sayCircuitFailure("這兩個版本已存的比對結果沒有讀到", failure, { again: "按「重試讀取」" })); });
    return () => { active = false; };
  }, [open, key, scope, validSources, seriesId, retry]);

  const pageKey = (page: number) => {
    const officialPage = matchedPageFor ? matchedPageFor(page) : page + officialOffset;
    if (!baseline || !working || !Number.isInteger(page) || page < 1 || page > working.pdf.numPages || officialPage < 1 || officialPage > baseline.pdf.numPages) throw new Error("這一頁還沒有對到基準版的哪一頁，所以沒辦法比。請先在圖面上方的「基準版頁碼」填好頁碼。");
    return circuitPdfAiReviewKey({ officialVersionId: baseline.id, workingVersionId: working.id, officialPage, workingPage: page });
  };
  const savePage = async (report: CircuitPdfAiReviewReport) => {
    if (readOnly || current.current !== scope || report.key !== pageKey(report.workingPage)) throw new Error(STALE);
    const previous = rowsRef.current.find(row => row.report.id === report.id);
    let value: SavedCircuitPdfAiReview;
    try { value = await saveCircuitPdfAiReview(seriesId, report, previous?.revision ?? 0); }
    catch (failure) {
      // A new result refused as "already changed" was stored by an earlier attempt whose reply never arrived (a dropped
      // connection): the stored record with the same id is that result, not somebody else's.
      if (!(failure instanceof CircuitAiReviewConflict) || previous) throw failure;
      const stored = (await loadCircuitPdfAiReviews(seriesId, report.key)).find(row => row.report.id === report.id);
      if (!stored) throw failure;
      value = stored;
    }
    if (current.current !== scope) return;
    const next = (previous ? rowsRef.current.map(row => row.report.id === report.id ? value : row) : [value, ...rowsRef.current])
      .sort((a, b) => b.report.createdAt.localeCompare(a.report.createdAt));
    rowsRef.current = next; setRows(next);
  };
  const save = async (report: CircuitPdfAiReviewReport) => {
    if (report.key !== key) throw new Error(STALE);
    await savePage(report);
  };
  const loadPage = async (page: number) => {
    if (current.current !== scope) throw new Error(STALE);
    const target = pageKey(page);
    if (loadedPages.current.has(target)) return;
    const value = await loadCircuitPdfAiReviews(seriesId, target);
    if (current.current !== scope) throw new Error(STALE);
    const next = [...rowsRef.current.filter(row => row.report.key !== target), ...value].sort((a, b) => b.report.createdAt.localeCompare(a.report.createdAt));
    rowsRef.current = next; setRows(next); loadedPages.current.add(target);
  };
  // Every saved result of the pair: a batch skips the pages it holds, and the report covers them all.
  const loadAll = async () => {
    if (current.current !== scope || !baseline || !working) throw new Error(STALE);
    const value = await loadCircuitPdfAiPairReviews(seriesId, baseline.id, working.id);
    if (current.current !== scope) throw new Error(STALE);
    const ids = new Set(value.map(row => row.report.id));
    const next = [...rowsRef.current.filter(row => !ids.has(row.report.id)), ...value].sort((a, b) => b.report.createdAt.localeCompare(a.report.createdAt));
    rowsRef.current = next; setRows(next);
    for (const row of value) loadedPages.current.add(row.report.key);
    return next.map(row => row.report);
  };
  if (!open) return null;
  if (validSources && pdfs.alignment?.aligning) return <Dialog open onOpenChange={onOpenChange}><DialogContent><DialogTitle>AI 比對新舊版</DialogTitle><DialogDescription role="status">正在讀取兩份 PDF，依圖面內容配對頁面…</DialogDescription></DialogContent></Dialog>;
  if (!validSources || loaded !== scope) return <Dialog open onOpenChange={onOpenChange}><DialogContent><DialogTitle>AI 比對新舊版</DialogTitle><DialogDescription>{!validSources ? "AI 比對要兩份不同的 PDF。請先在圖面上方選好比對版和基準版。" : error || "正在讀取這兩個版本的初審紀錄…"}</DialogDescription>{error && <Button type="button" onClick={() => setRetry(value => value + 1)}>重試讀取</Button>}</DialogContent></Dialog>;
  return <CircuitPdfAiReview open onOpenChange={onOpenChange} official={baseline} working={working} userName={userName} disabled={readOnly} historyOnlyReason={pdfs.localIdentityWarning}
    savedReport={rows.find(row => row.report.key === key)?.report} previousReports={rows.map(row => row.report)} onSave={save} focusFinding={focusFinding}
    allPages={{ officialOffset, officialPageFor: matchedPageFor, matchFor: pdfs.matchFor, mappingKey, onLoadPage: loadPage, onSave: savePage, onLoadAll: loadAll }} />;
}
