import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CircuitPdfPairEvidence } from "./CircuitPdfPairEvidenceView";
import { CircuitPdfSubsetPreview } from "./CircuitPdfSubsetPreview";
import type { CircuitPairEvidence, PairEvidenceView } from "./circuitPdfPairEvidence";
import type { CircuitPdfSheetClue } from "./circuitPdfSheetClues";
import { sayCircuitFailure } from "./circuitPdfFailureWords";

interface PairPreviewProps {
  workingCount: number;
  currentPage: number;
  baselineCount: number;
  aligning: boolean;
  getRow: (page: number) => PairEvidenceView;
  matchSubset?: (pages: readonly number[]) => CircuitPairEvidence[];
  loadSheetClues?: (signal: AbortSignal) => Promise<CircuitPdfSheetClue[]>;
}

const clampPage = (value: number, count: number) => Math.min(Math.max(1, Math.trunc(value) || 1), Math.max(1, count));

export function CircuitPdfPairPreview({ workingCount, currentPage, baselineCount, aligning, getRow, matchSubset, loadSheetClues }: PairPreviewProps) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(currentPage);
  const [draft, setDraft] = useState(String(currentPage));
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const exportController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; exportController.current?.abort(); }; }, []);

  function go(value: number) {
    const next = clampPage(value, workingCount); setPage(next); setDraft(String(next));
  }
  function toggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const next = event.currentTarget.open;
    if (next && !open) go(currentPage);
    setOpen(next);
  }
  async function download() {
    if (busy.current || aligning || workingCount < 1) return;
    const controller = new AbortController();
    exportController.current = controller;
    busy.current = true; setProgress(-1); setNotice(""); setError("");
    try {
      const { buildPairWorkbook } = await import("./circuitPdfPairWorkbook");
      const clues = await loadSheetClues?.(controller.signal);
      if (controller.signal.aborted) return;
      setProgress(0);
      const buffer = await buildPairWorkbook(workingCount, baselineCount, getRow, done => { if (mounted.current) setProgress(done); }, clues);
      if (!mounted.current) return;
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "圖頁配對清單.xlsx"; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`已下載全部 ${workingCount} 頁的配對清單。`);
    } catch (cause) {
      if (mounted.current) setError(sayCircuitFailure("配對清單沒有做出來", cause, { again: "再按一次下載" }));
    } finally { busy.current = false; exportController.current = null; if (mounted.current) setProgress(null); }
  }
  return <details className="circuit-pair-preview" onToggle={toggle}>
    <summary>配對依據 <small>比對版 {workingCount} 頁 · 基準版 {baselineCount} 頁</small></summary>
    {open && <div className="circuit-pair-preview-body">
      {aligning ? <p role="status">正在辨認圖名與圖內內容…</p> : <>
        <div className="circuit-pair-controls">
          <nav aria-label="配對依據換頁">
            <Button type="button" variant="outline" aria-label="上一個配對頁" disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeft /></Button>
            <label>比對版 PDF 頁 <input aria-label="預覽比對版 PDF 頁" type="number" min={1} max={workingCount} inputMode="numeric" value={draft}
              onChange={event => setDraft(event.target.value)} onBlur={() => go(Number(draft) || page)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); go(Number(draft) || page); } }} /></label>
            <Button type="button" variant="outline" aria-label="下一個配對頁" disabled={page >= workingCount} onClick={() => go(page + 1)}><ChevronRight /></Button>
          </nav>
          <Button type="button" variant="outline" disabled={progress !== null} aria-busy={progress !== null} onClick={() => void download()}>
            <Download />{progress === -1 ? "正在整理圖頁線索…" : progress !== null ? `製作中 ${progress}／${workingCount}` : "下載配對清單"}
          </Button>
        </div>
        <CircuitPdfPairEvidence value={getRow(page)} />
        {matchSubset && <CircuitPdfSubsetPreview workingCount={workingCount} matchSubset={matchSubset} />}
        {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
      </>}
    </div>}
  </details>;
}
