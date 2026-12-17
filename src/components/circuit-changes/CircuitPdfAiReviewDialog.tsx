import { unpairedCircuitBaselinePages } from "./circuitPdfAlign";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpenCheck, Check, Clock3, Copy, Download, Files, LoaderCircle, RotateCcw, Sparkles, WifiOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { loadSpecFillModels, type SpecFillModel } from "../material-requests/materialSpecFillService";
import { buildCircuitLocalReport, circuitLocalReviewSettled, hasOldCircuitLocalEvidence, CIRCUIT_AI_CATEGORY_LABELS, circuitPdfAiReviewKey, isCircuitLocalReportOutdated, isCircuitReportIdentical, runCircuitPdfAiReview, type CircuitPdfAiFinding, type CircuitPdfAiReviewReport, type CircuitPdfReviewPage } from "./circuitPdfAiReview";
import { buildCircuitPdfAiBatchPages, CIRCUIT_PDF_AI_BATCH_CONCURRENCY, CircuitPdfAiBatchStop, isCircuitPageInRun, parseCircuitPdfAiPageSelection, planCircuitPdfAiBatchRun, restoreCircuitPdfAiBatchPages, runCircuitPdfAiBatchReview, type CircuitPdfAiBatchPage, type CircuitPdfAiBatchPolicy, type CircuitPdfAiBatchWait } from "./circuitPdfAiBatchReview";
import { CIRCUIT_DECISION_HINTS, CIRCUIT_DECISION_LABELS, CIRCUIT_DECISION_ORDER, CIRCUIT_RUN_LABELS, CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER, circuitCheckRule, circuitFailureKind, circuitFindingAnswer, circuitFindingRule, circuitFindingSeverity, circuitFindingText, circuitNeedsFix, describeCircuitCheckRule, explainCircuitAiFailure, type CircuitSeverity } from "./circuitCheckRules";
import { CIRCUIT_NO_ANSWER, sayCircuitFailure } from "./circuitPdfFailureWords";
import { CircuitCheckRulesView } from "./CircuitCheckRulesView";
import { withinCircuitLimit } from "./circuitPdfDeadline";
import { readCircuitPageTexts } from "./circuitPdfPageText";
import { circuitPageNames, circuitSideIndexed, findCircuitCommonChanges, indexCircuitPageContents, summarizeCircuitLocalDiff, type CircuitCommonChanges, type CircuitContentIndex, type CircuitLocalPageDiff } from "./circuitPdfLocalDiff";
import { compareCircuitPdfPages } from "./circuitPdfLocalDiffReader";
import { checkCircuitSheetLinks, compareCircuitLineNames } from "./circuitPdfNetlist";
import { describeCircuitAiPage, type CircuitAiReportPage } from "./circuitPdfAiReport";
// Type only: the export itself (with ExcelJS) is loaded when a report is made.
import type { CircuitReportExportStage } from "./circuitPdfAiReportExport";
import { CircuitPdfAiAnnotations } from "./CircuitPdfAiAnnotations";
import { CircuitFindingCrops } from "./CircuitFindingCrops";
import { CircuitPdfAiZoomViewer } from "./CircuitPdfAiZoomViewer";
import { CircuitPdfAdditionalCandidates } from "./CircuitPdfAdditionalCandidates";
import { CircuitPdfPairEvidence } from "./CircuitPdfPairEvidenceView";
import { projectPairEvidence, type CircuitPairEvidence } from "./circuitPdfPairEvidence";
import "./circuitPdfAiReview.css";

export interface CircuitPdfAiReviewProps {
  open: boolean; onOpenChange: (open: boolean) => void;
  official: CircuitPdfReviewPage | null; working: CircuitPdfReviewPage | null;
  userName: string; disabled?: boolean; savedReport?: CircuitPdfAiReviewReport | null;
  historyOnlyReason?: string;
  previousReports?: CircuitPdfAiReviewReport[];
  onSave: (report: CircuitPdfAiReviewReport) => Promise<void>;
  /** A finding chosen on the drawing: it opens unfolded once this page's result is shown. */
  focusFinding?: string;
  /** Retry waits and the stop-loss limit of a batch; the defaults are for real use, tests shorten the waits. */
  batchPolicy?: CircuitPdfAiBatchPolicy;
  allPages?: {
    officialOffset: number;
    /** The baseline page for each working page as matched on the drawing (0: none); replaces the single offset. */
    officialPageFor?: (workingPage: number) => number;
    matchFor?: (workingPage: number) => CircuitPairEvidence | null | undefined;
    /** Changes when any page's match changes. */
    mappingKey?: string;
    onLoadPage: (workingPage: number) => Promise<void>;
    onSave: (report: CircuitPdfAiReviewReport) => Promise<void>;
    /** Every saved result of this pair: pages already compared are not compared again, and the report covers them all. */
    onLoadAll?: () => Promise<CircuitPdfAiReviewReport[]>;
  };
}
const checkLabels = { "possible-issue": "有待核對項目", "no-visible-issue": "未見明顯差異", unverifiable: "證據不足" };
const batchLabels = { pending: "還沒比對", checking: "本機比對中", analysing: "AI 複查中", saving: "儲存中", complete: "已儲存", failed: "比對失敗", unsaved: "比好了，還沒存", unmatched: "沒有比對：官方版沒有對應的頁" };
/** 「2、5–8、11」 for a list of pages. */
function pageRanges(pages: readonly number[]) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b), parts: string[] = [];
  for (let index = 0; index < sorted.length; index++) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    parts.push(end > index + 1 ? `${sorted[index]}–${sorted[end]}` : end === index + 1 ? `${sorted[index]}、${sorted[end]}` : `${sorted[index]}`);
    index = end;
  }
  return parts.join("、");
}
/** A page of the run whose comparison failed this time while it still shows an earlier result. */
const failedOverEarlier = (page: CircuitPdfAiBatchPage) => page.status === "complete" && Boolean(page.error) && isCircuitPageInRun(page);
const pageFailed = (page: CircuitPdfAiBatchPage) => page.status === "failed" || failedOverEarlier(page);
/** Where the result of a page came from in the run on screen (2026-12-02 「我沒有辦法分辨我這一次比對的出來的結果到底是有沒有比」). */
function runLabel(page: CircuitPdfAiBatchPage, ran: boolean) {
  if (failedOverEarlier(page)) return "這次比對失敗，顯示先前結果";
  if (!ran) return page.report ? "先前比對" : "";
  if (page.inRun === false) return page.report ? CIRCUIT_RUN_LABELS.earlier : CIRCUIT_RUN_LABELS.none;
  if (page.status === "complete" && page.report) return page.fresh ? CIRCUIT_RUN_LABELS.fresh : CIRCUIT_RUN_LABELS.reused;
  return "";
}

/** A page that failed, in plain words: what happened, what was read, whether to act and how (owner 2026-12-02). */
function FailureNote({ page, localRead }: { page: CircuitPdfAiBatchPage; localRead: boolean }) {
  const failure = explainCircuitAiFailure({ kind: page.failureKind, message: page.error, localRead });
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copy = () => {
    const details = JSON.stringify({ 比對版頁: page.workingPage, 官方版頁: page.officialPage, 原因: failure.kind, 系統訊息: failure.detail, 時間: new Date().toISOString() }, null, 2);
    const write = navigator.clipboard?.writeText(details) ?? Promise.reject(new Error("no clipboard"));
    void write.then(() => { setCopied("done"); window.setTimeout(() => setCopied("idle"), 2000); }, () => setCopied("failed"));
  };
  return <section className="circuit-pdf-ai-failure" role="alert" data-action={failure.action} aria-label={`比對版第 ${page.workingPage} 頁比對失敗`}>
    <h4>比對版第 {page.workingPage} 頁：{failure.title}</h4>
    <dl>
      <div><dt>要不要處理</dt><dd><b>{failure.action}</b></dd></div>
      <div><dt>為什麼</dt><dd>{failure.why}</dd></div>
      <div><dt>程式讀到了什麼</dt><dd>{failedOverEarlier(page) ? "這次比對沒有成功，下面顯示的是這一頁先前存的比對結果。" : failure.read}</dd></div>
    </dl>
    <ol>{failure.steps.map(step => <li key={step}>{step}</li>)}</ol>
    {failure.detail && <p className="circuit-pdf-ai-failure-detail"><span>系統訊息：{failure.detail}</span><Button type="button" variant="outline" size="sm" title="把這一頁的失敗原因複製下來，貼給管理者" onClick={copy}>{copied === "done" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied === "done" ? "已複製" : "複製錯誤細節"}</Button>
      {copied === "failed" && <small role="status">這台電腦不允許網頁複製，請直接選取上面的系統訊息複製。</small>}</p>}
  </section>;
}

/** How long one page may take to be read and compared: the densest sheets measured take under ten seconds. */
const PAGE_LIMIT = 90_000;

function ReviewCountdown({ deadline, retryAt, batch = false }: { deadline: number | null; retryAt: number | null; batch?: boolean }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (deadline === null && retryAt === null) return;
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline, retryAt]);
  const remaining = deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));
  const retrySeconds = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
  const label = retrySeconds ? "AI 服務暫停重送" : batch ? "整批預估剩餘時間" : "AI 回應剩餘時間";
  const format = (seconds: number) => {
    const minutes = Math.floor(seconds / 60);
    const rest = String(seconds % 60).padStart(2, "0");
    return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
  };
  return <div className="circuit-pdf-ai-countdown" role="timer" aria-label={label}>
    <Clock3 aria-hidden="true" /><span>{batch ? label : "AI 等候上限"}</span>
    <strong>{retrySeconds ? `${retrySeconds} 秒後繼續` : remaining === null ? (batch ? "完成首組頁面後估算" : "準備 PDF 頁面中") :
      remaining === 0 ? (batch ? "仍在比對，重新估算中" : "等待回應結束") : format(remaining)}</strong>
  </div>;
}

/** What the batch is waiting for and for how long, so a pause is never silent. */
function WaitNote({ wait }: { wait: CircuitPdfAiBatchWait }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [wait]);
  const seconds = Math.max(0, Math.ceil((wait.until - now) / 1000));
  return <p className="circuit-pdf-ai-wait" role="status" data-kind={wait.kind}>
    {wait.kind === "network" ? <WifiOff aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
    <span>{wait.kind === "network" ? `網路或系統連線中斷，${seconds} 秒後自動再試。已完成的頁面都已儲存，沒有頁面被算成失敗。`
      : wait.kind === "provider" ? `AI 服務忙碌，${seconds} 秒後自動繼續。`
        : `第 ${wait.page} 頁這次沒有成功，${seconds} 秒後自動重試。`}</span>
  </p>;
}

export function CircuitPdfAiReview({ open, onOpenChange, official: sourceOfficial, working: sourceWorking, userName, disabled = false, historyOnlyReason, savedReport, previousReports = [], onSave, allPages, focusFinding, batchPolicy }: CircuitPdfAiReviewProps) {
  const [reviewPage, setReviewPage] = useState(sourceWorking?.page ?? 1);
  const sourceKey = sourceOfficial && sourceWorking ? circuitPdfAiReviewKey({ officialVersionId: sourceOfficial.id, workingVersionId: sourceWorking.id, officialPage: sourceOfficial.page, workingPage: sourceWorking.page }) : "";
  const officialOffset = allPages?.officialOffset ?? ((sourceOfficial?.page ?? 1) - (sourceWorking?.page ?? 1));
  const working = sourceWorking ? { ...sourceWorking, page: reviewPage } : null;
  const matchedPageFor = allPages?.officialPageFor;
  const officialPageFor = useCallback((page: number) => matchedPageFor ? matchedPageFor(page) : page + officialOffset, [matchedPageFor, officialOffset]);
  const mappingKey = allPages?.mappingKey ?? String(officialOffset);
  const officialPage = officialPageFor(reviewPage);
  const official = sourceOfficial && officialPage >= 1 && officialPage <= sourceOfficial.pdf.numPages ? { ...sourceOfficial, page: officialPage } : null;
  const key = official && working ? circuitPdfAiReviewKey({ officialVersionId: official.id, workingVersionId: working.id, officialPage: official.page, workingPage: working.page }) : "";
  const current = useRef(key); current.current = key;
  const [models, setModels] = useState<SpecFillModel[]>([]), [modelId, setModelId] = useState("");
  const [loadingModels, setLoadingModels] = useState(false), [analysing, setAnalysing] = useState(false), [saving, setSaving] = useState(false);
  const [result, setResult] = useState<CircuitPdfAiReviewReport | null>(null), [dirty, setDirty] = useState(false), [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [historyId, setHistoryId] = useState("");
  const [batch, setBatch] = useState<CircuitPdfAiBatchPage[]>([]), [batchRunning, setBatchRunning] = useState(false), [batchStopped, setBatchStopped] = useState(false);
  const [batchScope, setBatchScope] = useState<"all" | "selected">("all");
  const [phase, setPhase] = useState<"loading" | "local" | "ai" | null>(null);
  const [localProgress, setLocalProgress] = useState({ done: 0, total: 0 });
  const [wait, setWait] = useState<CircuitPdfAiBatchWait | null>(null);
  /** Why the batch stopped by itself (止損, or a connection that did not come back). */
  const [stop, setStop] = useState<{ reason: CircuitPdfAiBatchStop["reason"]; message: string } | null>(null);
  const [tokens, setTokens] = useState({ input: 0, output: 0 });
  /** 用 AI 複查差異與待核對頁: off compares in the browser only and spends nothing. */
  const [useAi, setUseAi] = useState(true);
  /** Compare again pages that already have a saved result. */
  const [redo, setRedo] = useState(false);
  const [exporting, setExporting] = useState<{ done: number; total: number; stage?: CircuitReportExportStage } | null>(null);
  const [pageInput, setPageInput] = useState("");
  /** The run started in this window: which pages it covers (the rest keep their earlier results). */
  const [lastRun, setLastRun] = useState<{ scope: "all" | "selected"; pages: number[] } | null>(null);
  /** 只看 one severity in this page's findings (null: all). */
  const [severityFilter, setSeverityFilter] = useState<CircuitSeverity | null>(null);
  /** 檢查規則: the rules page in place of the results, opened at a rule when one was chosen. */
  const [rules, setRules] = useState<{ open: boolean; focus?: string }>({ open: false });
  // 下載判讀資料: everything the comparison read on the page on screen, saved as a file to hand to whoever traces a miss.
  const [diagnosing, setDiagnosing] = useState(false);
  // The finding whose spot is open large on both drawings (pressed from its pictures in the list).
  const [largeFinding, setLargeFinding] = useState<string | null>(null);
  /** 只比對這一頁 failed on a page no list row stands for yet: its explanation (ChatGPT review 2026-12-02). */
  const [singleFailure, setSingleFailure] = useState<CircuitPdfAiBatchPage | null>(null);
  const singleFailureRef = useRef(singleFailure); singleFailureRef.current = singleFailure;
  // Kept in the ref at once: a stored list arriving before the next render still finds it (ChatGPT review, round 4).
  const recordSingleFailure = (value: CircuitPdfAiBatchPage | null) => { singleFailureRef.current = value; setSingleFailure(value); };
  const selectionId = useId();
  const batchRef = useRef(batch);
  /** 本機比對 of each working page for the pair and page matching on screen, kept so a resumed run does not read a page twice. */
  const localRef = useRef(new Map<number, CircuitLocalPageDiff>());
  const relistedRef = useRef(new Set<number>());
  /** The stored results were looked up for the batch on screen (false after a failed or stopped look-up). */
  const savedChecked = useRef(false);
  /** The warning that a running comparison would be lost was shown once: the next press closes. */
  const leaving = useRef(false);
  const exportRequest = useRef<AbortController | null>(null);
  const commonRef = useRef<CircuitCommonChanges | null>(null);
  // Which sheets of each PDF hold every Ref Des and net name, from the last batch: a part a redraw put on another sheet is not "missing".
  const crossRef = useRef<CircuitContentIndex | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null), changed = useRef(dirty); changed.current = dirty;
  const active = useRef(open); active.current = open;
  const model = models.find(item => item.id === modelId), busy = analysing || saving || batchRunning || loadingPage || Boolean(exporting);
  const validPair = Boolean(official && working && official.id !== working.id);
  const validSources = Boolean(sourceOfficial && sourceWorking && sourceOfficial.id !== sourceWorking.id);
  const workingCount = sourceWorking?.pdf.numPages ?? 0;
  const officialCount = sourceOfficial?.pdf.numPages ?? 0;
  const pageSelection = useMemo(() => parseCircuitPdfAiPageSelection(pageInput, workingCount), [pageInput, workingCount]);
  const selectedPlan = useMemo(() => pageSelection.pages ? buildCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor, pageSelection.pages) : [], [pageSelection, officialCount, workingCount, officialPageFor]);
  const coverage = useMemo(() => {
    const plan = buildCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor);
    return {
      paired: plan.filter(row => row.officialPage !== null).length,
      working: plan.filter(row => row.officialPage === null).map(row => row.workingPage),
      baseline: unpairedCircuitBaselinePages(officialCount, plan.map(row => row.officialPage)),
    };
  }, [officialCount, workingCount, officialPageFor]);
  const selectedUnmatched = selectedPlan.filter(page => page.officialPage === null).length;
  const batchLabel = batchScope === "selected" ? "指定頁面" : "全部頁面";
  const stopBatchLabel = batchScope === "selected" ? "停止指定比對" : "停止全部比對";
  const savedCurrent = key === sourceKey ? savedReport : previousReports.find(item => item.key === key);
  const latestSaved = useRef(savedCurrent); latestSaved.current = savedCurrent;
  const completeCount = batch.filter(item => item.status === "complete").length;
  const unmatchedCount = batch.filter(item => item.status === "unmatched").length;
  const unsavedCount = batch.filter(item => item.status === "unsaved").length;
  const failedCount = batch.filter(item => item.status === "failed").length;
  // What every page turned out to be, once per render (the chips, the status line and the run summary read it).
  const views = useMemo(() => new Map(batch.map(item => [item.workingPage, item.status === "complete" && item.report ? describeCircuitAiPage(item) : item.status === "failed" ? describeCircuitAiPage({ ...item, report: undefined }) : null])), [batch]);
  const outcomeCount = (outcome: string) => batch.filter(item => views.get(item.workingPage)?.outcome === outcome && item.status === "complete").length;
  const levelPages = (level: CircuitSeverity) => batch.filter(item => item.status === "complete" && views.get(item.workingPage)?.top === level).length;
  const identicalCount = outcomeCount("identical"), cleanCount = outcomeCount("clean"), commonCount = outcomeCount("common"), unverifiedCount = outcomeCount("unverified");
  const notComparedCount = batch.filter(item => item.status === "pending").length;
  const analysingPages = batch.filter(item => item.status === "analysing").map(item => item.workingPage);
  const savingPages = batch.filter(item => item.status === "saving").map(item => item.workingPage);
  const savingReview = saving || savingPages.length > 0;
  // Only the run's own pages: a page a run of chosen pages left is not unfinished work of that run.
  const unfinished = batch.some(item => isCircuitPageInRun(item) && !["complete", "unmatched"].includes(item.status));
  const canResumeDirty = dirty && result === batch.find(item => item.status === "unsaved" && item.report?.key === key)?.report;
  // Without an AI service the pages are still compared in the browser; a model is only needed to explain the differences.
  const cannotStartBatch = !validSources || !allPages || loadingModels || disabled || busy || dirty || unsavedCount > 0 || Boolean(historyId);

  useEffect(() => {
    setReviewPage(sourceWorking?.page ?? 1); setBatch([]); batchRef.current = []; setBatchRunning(false); setBatchStopped(false); setLoadingPage(false); setDeadline(null); setRetryAt(null);
    setPageInput(""); setBatchScope("all"); setPhase(null); setWait(null); setStop(null); setNotice(""); setTokens({ input: 0, output: 0 }); setLastRun(null); setRules({ open: false });
    localRef.current = new Map(); commonRef.current = null; crossRef.current = null; relistedRef.current.clear(); savedChecked.current = false;
    return () => { request.current?.abort(); exportRequest.current?.abort(); };
  }, [sourceKey, mappingKey, open]);

  // What is already stored for this pair shows as soon as the window opens, on any computer (2026-11-23 「我在另一個電腦
  // 比對完成，為何換一個電腦看不到了」: the list started empty until 全部頁面比對 was pressed again). The run itself still looks
  // the results up again before comparing, so nothing is compared or paid for twice.
  const [savedLoad, setSavedLoad] = useState<{ state: "idle" | "loading" | "failed"; attempt: number }>({ state: "idle", attempt: 0 });
  useEffect(() => {
    if (!open || !validSources || !allPages?.onLoadAll || batchRef.current.length || !sourceOfficial || !sourceWorking) return;
    let present = true;
    const officialId = sourceOfficial.id, workingId = sourceWorking.id;
    setSavedLoad(value => ({ ...value, state: "loading" }));
    allPages.onLoadAll().then(reports => {
      if (!present) return;
      setSavedLoad(value => ({ ...value, state: "idle" }));
      const pages = restoreCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor, reports,
        (officialPage, workingPage) => circuitPdfAiReviewKey({ officialVersionId: officialId, workingVersionId: workingId, officialPage, workingPage }));
      // A run started before the stored results arrived: the pages it left still get what is stored (ChatGPT review 2026-12-02).
      if (batchRef.current.length) {
        const stored = new Map(pages.filter(page => page.report).map(page => [page.workingPage, page]));
        const next = batchRef.current.map(page => { const found = page.inRun === false && !page.report && page.status === "pending" ? stored.get(page.workingPage) : undefined; return found && found.officialPage === page.officialPage ? { ...page, status: "complete" as const, report: found.report } : page; });
        if (next.some((page, index) => page !== batchRef.current[index])) { batchRef.current = next; setBatch(next); }
        return;
      }
      if (pages.some(page => page.status === "complete")) {
        // A single page that failed before the list arrived keeps saying so on its row (ChatGPT review 2026-12-02, round 3).
        const failure = singleFailureRef.current;
        const listed = failure ? pages.map(page => page.workingPage === failure.workingPage && page.officialPage === failure.officialPage
          ? { ...page, error: failure.error, failureKind: failure.failureKind, fresh: false, inRun: true, status: page.report ? page.status : "failed" as const } : page) : pages;
        batchRef.current = listed; setBatch(listed);
        if (failure) recordSingleFailure(null);
      }
      const outdated = pages.filter(page => page.status === "complete" && page.report && isCircuitLocalReportOutdated(page.report)).length;
      if (outdated) setNotice(`有 ${outdated} 頁使用舊版比對。按「全部頁面比對」可用新版在本機重新核對。先前的 AI 結果、人工判讀與備註保留在歷次紀錄。`);
    }).catch(() => { if (present) setSavedLoad(value => ({ ...value, state: "failed" })); });
    return () => { present = false; };
  // officialPageFor changes together with mappingKey.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceKey, mappingKey, validSources, officialCount, workingCount, savedLoad.attempt]);

  useEffect(() => {
    request.current?.abort(); request.current = null; setAnalysing(false); setDirty(false); setError(""); setHistoryId(""); setSeverityFilter(null); recordSingleFailure(null);
    const unsaved = batchRef.current.find(item => item.report?.key === key && item.status === "unsaved");
    setResult(unsaved?.report ?? (savedCurrent?.key === key ? savedCurrent : null)); setDirty(Boolean(unsaved));
  }, [key, open]); // The report belongs to the exact immutable version pair and page mapping.
  useEffect(() => {
    const unsaved = batchRef.current.some(item => item.status === "unsaved" && item.report?.key === key);
    if (!changed.current && !request.current && !historyId && !unsaved) setResult(savedCurrent?.key === key ? savedCurrent : null);
  }, [savedCurrent, key, historyId]);
  useEffect(() => {
    if (!open || disabled) { request.current?.abort(); return; }
    let present = true; setLoadingModels(true);
    void loadSpecFillModels({ imagesOnly: true }).then(items => { if (present) { setModels(items); setModelId(previous => items.some(item => item.id === previous) ? previous : items[0]?.id ?? ""); } })
      .catch(failure => { if (present) setError(sayCircuitFailure("可以用的 AI 服務沒有讀到", failure, { kept: "本機比對不受影響，不選 AI 也可以比。", again: "把這個視窗關掉再打開一次" })); }).finally(() => { if (present) setLoadingModels(false); });
    return () => { present = false; request.current?.abort(); };
  }, [open, disabled]);

  const focused = useRef("");
  useEffect(() => { if (!open) focused.current = ""; }, [open]);
  const openFinding = useCallback((id: string, block: ScrollLogicalPosition = "nearest") => {
    const finding = document.getElementById(`${selectionId}-${id}`);
    if (!(finding instanceof HTMLDetailsElement)) return false;
    finding.open = true;
    finding.scrollIntoView({ block });
    finding.querySelector("summary")?.focus({ preventScroll: true });
    return true;
  }, [selectionId]);
  useEffect(() => {
    if (!open || !focusFinding || !result || focused.current === `${result.id}:${focusFinding}`) return;
    if (openFinding(focusFinding, "start")) focused.current = `${result.id}:${focusFinding}`;
  }, [open, focusFinding, result, openFinding]);

  function updateBatch(page: CircuitPdfAiBatchPage) {
    const next = batchRef.current.map(item => item.workingPage === page.workingPage ? page : item);
    batchRef.current = next; setBatch(next);
  }
  const count = (report: CircuitPdfAiReviewReport) => { if (report.usage) setTokens(value => ({ input: value.input + report.usage!.input, output: value.output + report.usage!.output })); };
  const pageSource = (page: number, mapped: number) => ({ official: { ...sourceOfficial!, page: mapped }, working: { ...sourceWorking!, page } });

  /** `fresh`: the report was just compared (only比對這一頁), not a judgement saved on an earlier one. */
  async function persist(report: CircuitPdfAiReviewReport, fresh = false) {
    const captured = key; setSaving(true); setError("");
    try {
      await (report.key === sourceKey ? onSave(report) : allPages!.onSave(report));
      if (active.current && current.current === captured) {
        setDirty(false);
        const page = batchRef.current.find(item => item.workingPage === report.workingPage && item.officialPage === report.officialPage);
        if (page) updateBatch({ ...page, report, status: "complete", error: undefined, failureKind: undefined, ...(fresh ? { fresh: true } : {}) });
      }
    }
    catch (failure) { if (active.current && current.current === captured) setError(sayCircuitFailure("這一頁的結果還沒存進系統", failure, { kept: "內容還留在這個視窗。", again: "再按一次「儲存判定」" })); }
    finally { if (active.current && current.current === captured) setSaving(false); }
  }

  async function analyseBatch(scope: "all" | "selected" | "resume") {
    const resume = scope === "resume";
    if (!sourceOfficial || !sourceWorking || !validSources || !allPages || loadingModels || disabled || busy || request.current || (dirty && !(resume && canResumeDirty)) || (!resume && unsavedCount > 0) || historyId) return;
    if (scope === "selected" && (!selectedPlan.length || selectedUnmatched === selectedPlan.length)) return;
    const controller = new AbortController(), captured = key, signal = controller.signal;
    const live = () => request.current === controller && active.current && current.current === captured;
    const targetKey = (page: CircuitPdfAiBatchPage) => circuitPdfAiReviewKey({ officialVersionId: sourceOfficial.id, workingVersionId: sourceWorking.id, officialPage: page.officialPage!, workingPage: page.workingPage });
    request.current = controller;
    if (!resume) setBatchScope(scope);
    leaving.current = false;
    setBatchRunning(true); setBatchStopped(false); setError(""); setNotice(""); setStop(null); setDeadline(null); setRetryAt(null); setWait(null);
    const fullPlan = buildCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor);
    // A run of chosen pages leaves every other page as it was (2026-12-02: 「之前比對的紀錄其他的頁面會直接消失」).
    let pages: CircuitPdfAiBatchPage[] = resume
      ? batchRef.current.map(page => page.status === "checking" || page.status === "analysing" ? { ...page, status: "pending" as const } : page)
      : planCircuitPdfAiBatchRun(batchRef.current, fullPlan, scope === "selected" ? selectedPlan.map(page => page.workingPage) : undefined);
    batchRef.current = pages; setBatch(pages);
    if (!resume || !lastRun) setLastRun({ scope: resume ? "all" : scope, pages: pages.filter(page => isCircuitPageInRun(page) && page.officialPage !== null).map(page => page.workingPage) });
    if (!resume) savedChecked.current = false;
    let aiModel = useAi ? model : undefined;
    const relisted = relistedRef.current;
    if (!resume) relisted.clear();
    try {
      // Pages compared before keep their result: an interrupted run only does what is left, and nothing is paid for twice.
      // A run resumed after this look-up failed or was stopped does it now.
      // 比對過的頁也重新比對 compares the run's pages again, but the pages outside it still show what is stored.
      if (!savedChecked.current && allPages.onLoadAll) {
        setPhase("loading");
        const latest = new Map<string, CircuitPdfAiReviewReport>();
        let stored: CircuitPdfAiReviewReport[] = [], lookedUp = true;
        try { stored = await withinCircuitLimit(allPages.onLoadAll(), 120_000, () => CIRCUIT_NO_ANSWER, signal); }
        catch (failure) {
          if (!live() || signal.aborted) return;
          // The pages are compared all the same, in this browser only: without knowing what is stored, no page is paid for twice.
          lookedUp = false; aiModel = undefined;
          setNotice(`${sayCircuitFailure("已存的比對結果沒有讀到", failure, { again: "" })}這次先全部用本機比對（不使用 AI），比好一樣會存進系統。`);
        }
        for (const report of stored) { const known = latest.get(report.key); if (!known || report.createdAt > known.createdAt) latest.set(report.key, report); }
        if (!live() || signal.aborted) return;
        // A page with an answer in hand (stored or waiting to be stored) keeps it.
        // A page listed by an older 本機比對 that nobody judged is compared again (free, no AI), so it is listed the current way.
        pages = pages.map(page => {
          if (page.officialPage === null || page.status === "unsaved") return page;
          const stored = latest.get(targetKey(page));
          // A page outside the run shows its earlier result as it is.
          if (!isCircuitPageInRun(page)) return page.report || !stored ? page : { ...page, status: "complete" as const, report: stored, error: undefined, failureKind: undefined };
          if (redo) return page;
          const report = page.report ?? stored;
          if (report && isCircuitLocalReportOutdated(report)) {
            relisted.add(page.workingPage);
            return { ...page, status: "pending" as const, report: undefined, error: undefined, failureKind: undefined };
          }
          return report && !isCircuitLocalReportOutdated(report) ? { ...page, status: "complete" as const, report, error: undefined, failureKind: undefined } : page;
        });
        batchRef.current = pages; setBatch(pages);
        savedChecked.current = lookedUp;
      }
      // 本機比對: every page left is read in the browser first. No AI, no tokens, works without a connection.
      const todo = pages.filter(page => isCircuitPageInRun(page) && (page.status === "pending" || page.status === "failed"));
      const unreadable = new Map<number, string>();
      setPhase("local"); setLocalProgress({ done: 0, total: todo.length });
      let done = 0;
      for (const page of todo) {
        if (signal.aborted || !live()) break;
        if (!localRef.current.has(page.workingPage)) {
          updateBatch({ ...page, status: "checking", error: undefined, failureKind: undefined, report: undefined });
          // A page that does not answer is left after its time, and 停止 does not wait for it.
          try { localRef.current.set(page.workingPage, await withinCircuitLimit(compareCircuitPdfPages({ pdf: sourceOfficial.pdf, page: page.officialPage! }, { pdf: sourceWorking.pdf, page: page.workingPage }, signal), PAGE_LIMIT, () => new Error(`等了 ${PAGE_LIMIT / 1000} 秒還沒有讀完這一頁`), signal)); }
          catch (failure) { if (!signal.aborted) unreadable.set(page.workingPage, sayCircuitFailure(`比對版第 ${page.workingPage} 頁在這台電腦上沒有讀出來`, failure, { again: "" })); }
          if (!live()) return;
          updateBatch({ ...page, status: "pending", error: undefined, failureKind: undefined, report: undefined });
        }
        setLocalProgress({ done: ++done, total: todo.length });
        // Let the window repaint between pages.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (signal.aborted || !live()) return;
      const diffs = [...localRef.current.values()];
      const common = diffs.length >= 4 ? findCircuitCommonChanges(diffs.map(diff => diff.textChanges)) : null;
      commonRef.current = common;
      // The line names of every page read together: a plain rename, or a name that sends a line elsewhere (依腳位比對).
      const names = compareCircuitLineNames(diffs);
      // Pages of each PDF not read with words in this window (pages not chosen, a scanned sheet, pages paired with nothing,
      // such as a reference twice as long as the redraw): a part or line name not found may be on one of them (C1 / N6).
      // Per PDF, since a name only the redraw has is looked for in the reference and the other way round.
      // Sheets paired with nothing are read for their words here, so one such sheet does not leave every other page in doubt.
      const index = indexCircuitPageContents(diffs), read = { base: new Set<number>(), work: new Set<number>() };
      for (const diff of diffs) for (const side of ["base", "work"] as const) if (circuitSideIndexed(diff, side)) read[side].add(diff.pages![side]);
      if (diffs.length >= fullPlan.filter(page => page.officialPage !== null).length) {
        const alone = { base: unpairedCircuitBaselinePages(officialCount, fullPlan.map(page => page.officialPage)), work: fullPlan.filter(page => page.officialPage === null).map(page => page.workingPage) };
        for (const side of ["base", "work"] as const) for (const page of alone[side].slice(0, 60)) {
          try {
            const texts = await withinCircuitLimit(readCircuitPageTexts({ pdf: (side === "base" ? sourceOfficial : sourceWorking).pdf, page }, signal), 20_000, () => new Error("page did not answer"), signal);
            if (!texts.length) continue;
            for (const name of circuitPageNames(texts)) (index[side] as Map<string, number[]>).set(name, [...(index[side].get(name) ?? []), page]);
            read[side].add(page);
          } catch { if (signal.aborted) return; }
        }
      }
      if (!live()) return;
      const partial = { base: read.base.size < officialCount, work: read.work.size < workingCount };
      const cross = { ...index, names, links: checkCircuitSheetLinks(diffs, names), partial };
      crossRef.current = cross;
      pages = batchRef.current.map(page => {
        if (!isCircuitPageInRun(page) || (page.status !== "pending" && page.status !== "failed")) return page;
        // A result that was made but could not be saved is saved again as it is (the explanation promises no AI).
        if (page.status === "failed" && page.failureKind === "save" && page.report) return { ...page, status: "unsaved" as const, error: undefined, failureKind: undefined };
        const diff = localRef.current.get(page.workingPage);
        if (!diff) return aiModel && !relisted.has(page.workingPage) ? { ...page, status: "pending" as const, error: undefined, failureKind: undefined }
          : { ...page, status: "failed" as const, failureKind: aiModel ? "local-read" as const : "no-ai" as const, error: unreadable.get(page.workingPage) ?? "這一頁在這台電腦上讀不出來，所以還沒有比。" };
        try {
          const summary = summarizeCircuitLocalDiff(diff, common, 40, cross);
          const settled = circuitLocalReviewSettled(diff, summary);
          if (aiModel && !settled && !relisted.has(page.workingPage)) return { ...page, status: "pending" as const, error: undefined, failureKind: undefined };
          const report = buildCircuitLocalReport({ ...pageSource(page.workingPage, page.officialPage!), userName, diff, common, cross });
          return { ...page, status: "unsaved" as const, error: undefined, failureKind: undefined, report };
        } catch (failure) {
          // Keep the valid PDF evidence for this page's retry and let the other reports enter the save queue.
          const error = sayCircuitFailure("這一頁讀到了，但結果沒有整理出來", failure, { again: "再比一次這一頁" });
          return { ...page, report: undefined, status: "failed" as const, failureKind: "local-report" as const, error };
        }
      });
      batchRef.current = pages; setBatch(pages);
      setPhase("ai");
      let remainingPages = pages.filter(page => page.status === "pending").length;
      const startedAt = new Map<number, number>();
      const recentPageTimes: number[] = [];
      await runCircuitPdfAiBatchReview({ pages: pages.filter(page => isCircuitPageInRun(page) && page.status !== "failed"), signal, ...(batchPolicy ? { policy: batchPolicy } : {}),
        analyse: async (page, attemptNumber) => {
          const diff = localRef.current.get(page.workingPage);
          const report = await runCircuitPdfAiReview({ ...pageSource(page.workingPage, page.officialPage!), model: aiModel!, userName, signal, attemptNumber, local: diff ? { diff, common: commonRef.current, cross: crossRef.current } : undefined });
          if (live()) count(report);
          return report;
        },
        save: report => allPages.onSave(report),
        onCooldown: retryTime => { if (live()) setRetryAt(performance.now() + Math.max(0, retryTime - Date.now())); },
        onWait: value => { if (live()) setWait(value); },
        onUpdate: page => {
          if (!live()) return;
          updateBatch(page);
          const now = performance.now();
          if (page.status === "analysing" && !startedAt.has(page.workingPage)) startedAt.set(page.workingPage, now);
          const start = startedAt.get(page.workingPage);
          if (start !== undefined && (page.status === "complete" || page.status === "unsaved" || page.status === "failed")) {
            remainingPages--;
            startedAt.delete(page.workingPage);
            if (page.status !== "failed") {
              recentPageTimes.push(now - start);
              if (recentPageTimes.length > 5) recentPageTimes.shift();
            }
            if (recentPageTimes.length && remainingPages > 0) {
              const average = recentPageTimes.reduce((sum, ms) => sum + ms, 0) / recentPageTimes.length;
              setDeadline(now + average * Math.ceil(remainingPages / CIRCUIT_PDF_AI_BATCH_CONCURRENCY));
            }
          }
          if (page.report?.key === captured && (page.status === "complete" || page.status === "unsaved")) { setResult(page.report); setDirty(page.status === "unsaved"); }
        },
      });
    } catch (failure) {
      if (active.current && current.current === captured && !signal.aborted) {
        if (failure instanceof CircuitPdfAiBatchStop) setStop({ reason: failure.reason, message: failure.message });
        setError(sayCircuitFailure("比對停下來了", failure, { kept: "已經比完的頁都還在。", again: "按「繼續未完成頁面」接著比" }));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (active.current && current.current === captured) {
          // A page settled in the browser but not stored yet costs nothing to do again, so it never blocks closing.
          let shown = false;
          const next = batchRef.current.map(page => {
            if (page.status === "checking") return { ...page, status: "pending" as const };
            if (page.status !== "unsaved" || page.report?.source !== "local") return page;
            if (page.report.key === captured) shown = true;
            // One whose saving failed keeps saying so, with its result: 繼續未完成頁面 saves it as it is (no new comparison, no
            // AI), and the report can include it. One the run was stopped before saving is simply still to do (ChatGPT
            // review 2026-12-02).
            return page.error ? { ...page, status: "failed" as const, failureKind: "save" as const } : { ...page, status: "pending" as const, report: undefined, error: undefined };
          });
          batchRef.current = next; setBatch(next);
          if (shown) { setResult(latestSaved.current?.key === captured ? latestSaved.current : null); setDirty(false); }
          setBatchRunning(false); setBatchStopped(signal.aborted); setDeadline(null); setRetryAt(null); setWait(null); setPhase(null);
        }
      }
    }
  }
  const resumeRef = useRef<() => void>(() => {}); resumeRef.current = () => void analyseBatch("resume");
  // A batch paused because the connection was gone goes on by itself when the browser is back online.
  useEffect(() => {
    if (stop?.reason !== "network" || batchRunning) return;
    const resume = () => resumeRef.current();
    window.addEventListener("online", resume);
    return () => window.removeEventListener("online", resume);
  }, [stop, batchRunning]);

  async function selectPage(page: CircuitPdfAiBatchPage) {
    if (busy || page.officialPage === null) return;
    if (dirty) { setError("這一頁的判定改了還沒儲存。先按「儲存判定」或「恢復已儲存」，再看別頁。"); return; }
    const captured = key; setLoadingPage(true); setError("");
    try { await allPages?.onLoadPage(page.workingPage); if (active.current && current.current === captured) setReviewPage(page.workingPage); }
    catch (failure) { if (active.current && current.current === captured) setError(sayCircuitFailure("這一頁已存的比對結果沒有讀到", failure, { again: "再點一次這一頁" })); }
    finally { if (active.current) setLoadingPage(false); }
  }
  function discardUnsaved() {
    const next = batchRef.current.map(item => item.status === "unsaved" ? { ...item, status: "failed" as const, report: undefined, error: "已捨棄未儲存結果", failureKind: "discarded" as const } : item);
    batchRef.current = next; setBatch(next); setResult(latestSaved.current?.key === key ? latestSaved.current : null); setDirty(false); setError("");
  }
  async function analyse() {
    if (!official || !working || disabled || busy || dirty || !validPair || historyId) return;
    const controller = new AbortController(), captured = key; request.current = controller; setAnalysing(true); setError(""); setNotice(""); setDeadline(null); recordSingleFailure(null);
    // This page is the run now; every other page keeps its earlier result, marked as not part of it.
    if (batchRef.current.length) {
      const next = batchRef.current.map(item => ({ ...item, inRun: item.workingPage === working.page, fresh: item.workingPage === working.page ? item.fresh : false }));
      batchRef.current = next; setBatch(next); setLastRun({ scope: "selected", pages: [working.page] });
    }
    // Compared alone, a part or line name not found on this page may be on a page not read with it (C1 / N6).
    const cross = crossRef.current ?? { base: new Map<string, number[]>(), work: new Map<string, number[]>(), partial: true };
    try {
      // The same order as a batch: read both pages in the browser, and ask the AI only when they really differ.
      let diff: CircuitLocalPageDiff | undefined;
      // What was read is kept like a batch's: a later run does not read the page again, and a failure can say it was read.
      try { diff = await withinCircuitLimit(compareCircuitPdfPages({ pdf: official.pdf, page: official.page }, { pdf: working.pdf, page: working.page }, controller.signal), PAGE_LIMIT, () => new Error(`等了 ${PAGE_LIMIT / 1000} 秒還沒有讀完這一頁`), controller.signal); localRef.current.set(working.page, diff); }
      catch (failure) { if (controller.signal.aborted) return; if (!model || !useAi) throw Object.assign(new Error(sayCircuitFailure("這一頁在這台電腦上沒有讀出來", failure, { again: "" })), { kind: "no-ai" }); }
      if (!active.current || current.current !== captured || controller.signal.aborted) return;
      const summary = diff ? summarizeCircuitLocalDiff(diff, commonRef.current, 40, cross) : null;
      const settled = Boolean(diff && summary && circuitLocalReviewSettled(diff, summary));
      const report = diff && (settled || !model || !useAi)
        ? buildCircuitLocalReport({ official, working, userName, diff, common: commonRef.current, cross })
        : await runCircuitPdfAiReview({ official, working, model: model!, userName, signal: controller.signal, local: diff ? { diff, common: commonRef.current, cross } : undefined,
          onRequestStart: timeoutMs => { if (request.current === controller && !controller.signal.aborted) setDeadline(performance.now() + timeoutMs); } });
      if (!active.current || current.current !== captured || controller.signal.aborted) return;
      count(report);
      setResult(report); setDirty(true); setAnalysing(false); request.current = null;
      await persist(report, true);
    } catch (failure) {
      if (active.current && current.current === captured && !controller.signal.aborted) {
        // Said once, in plain words, by the page itself: beside the earlier result its list row still shows, or on its own
        // when no list row stands for it yet (ChatGPT review 2026-12-02).
        const message = sayCircuitFailure("這一頁沒有比成功", failure, { kept: "這一頁原本的結果沒有被動到。", again: "再按一次「只比對這一頁」" });
        const kind = failure && typeof failure === "object" && "kind" in failure && typeof failure.kind === "string" ? failure.kind : undefined;
        const page = batchRef.current.find(item => item.workingPage === working.page);
        const failed = { failureKind: circuitFailureKind(kind, message), error: message, fresh: false };
        if (page) updateBatch({ ...page, ...failed, status: page.report ? page.status : "failed", inRun: true });
        else recordSingleFailure({ workingPage: working.page, officialPage: official.page, status: "failed", ...failed });
      }
    } finally { if (request.current === controller) { request.current = null; if (active.current && current.current === captured) setAnalysing(false); } }
  }

  /** 下載報告: every page of the pair as it stands now, compared in this window or earlier. */
  async function downloadDiagnostics() {
    if (!official || !working || !validPair || diagnosing) return;
    setDiagnosing(true); setError(""); setNotice("");
    try {
      const { buildCircuitPageDiagnostics } = await import("./circuitPdfDiagnostics");
      const { name, blob } = await buildCircuitPageDiagnostics(official, working);
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      if (active.current) setNotice(`已下載「${name}」。裡面是這一頁兩版讀到的字、零件、腳位與比對結果；程式漏框或框錯時，把這個檔案交給查問題的人。`);
    } catch (failure) { if (active.current) setError(sayCircuitFailure("判讀資料沒有做出來", failure, { again: "再按一次「下載判讀資料」" })); }
    finally { if (active.current) setDiagnosing(false); }
  }
  async function exportReport() {
    if (!sourceOfficial || !sourceWorking || !validSources || busy || historyOnlyReason) return;
    const captured = key, controller = new AbortController(); exportRequest.current = controller; setExporting({ done: 0, total: 0 }); setError(""); setNotice("");
    try {
      const latest = new Map<string, CircuitPdfAiReviewReport>();
      const keep = (report: CircuitPdfAiReviewReport | undefined) => { if (!report) return; const known = latest.get(report.key); if (!known || report.createdAt > known.createdAt) latest.set(report.key, report); };
      // Without a connection the report is made from what this window already holds, and says so.
      // Why the stored results could not be read, said as it is (a record it cannot read is not a dropped connection).
      let offline = "";
      try { for (const report of allPages?.onLoadAll ? await allPages.onLoadAll() : previousReports) keep(report); }
      catch (failure) { offline = sayCircuitFailure("已存的比對結果沒有讀到", failure, { again: "" }); for (const report of previousReports) keep(report); }
      if (controller.signal.aborted) return;
      for (const page of batchRef.current) keep(page.report);
      const pages: CircuitAiReportPage[] = Array.from({ length: workingCount }, (_, index) => {
        const workingPage = index + 1, mapped = officialPageFor(workingPage), matched = Number.isInteger(mapped) && mapped >= 1 && mapped <= officialCount;
        const row = batchRef.current.find(item => item.workingPage === workingPage) ?? (singleFailure?.workingPage === workingPage ? singleFailure : undefined);
        return { workingPage, officialPage: matched ? mapped : null, pairing: allPages?.matchFor?.(workingPage), error: row && (pageFailed(row) || row.status === "unsaved") ? row.error : undefined, failureKind: row && (pageFailed(row) || row.status === "unsaved") && row.error ? row.failureKind ?? "save" : undefined,
          report: matched ? latest.get(circuitPdfAiReviewKey({ officialVersionId: sourceOfficial.id, workingVersionId: sourceWorking.id, officialPage: mapped, workingPage })) : undefined };
      });
      const { exportCircuitPdfAiReport } = await import("./circuitPdfAiReportExport");
      const done = await exportCircuitPdfAiReport({ official: sourceOfficial, working: sourceWorking, pages, userName, signal: controller.signal,
        note: [stop?.message, offline && `這份報告只包含這次視窗裡看得到的結果：${offline}`].filter(Boolean).join(" ") || undefined,
        onProgress: (drawn, total, stage) => { if (active.current && !controller.signal.aborted) setExporting({ done: drawn, total, stage }); } });
      if (active.current && current.current === captured) setNotice(`報告已下載：${done.fileName}（問題清單 ${done.findings} 項、參考 ${done.references} 項，每一項都截取官方版本與自己畫的那一塊，共 ${done.crops} 張；那一版沒有可以框的位置時截圖欄會寫明${done.unavailable ? `；${done.unavailable} 張畫不出來，截圖欄寫明是哪一版第幾頁，請到網站查看` : ""}）${offline ? ` 這份報告只包含這次視窗裡看得到的結果：${offline}` : ""}`);
    } catch (failure) {
      if (active.current && current.current === captured && !controller.signal.aborted) setError(sayCircuitFailure("報告沒有做出來", failure, { again: "再按一次「下載報告」" }));
    } finally { if (exportRequest.current === controller) exportRequest.current = null; if (active.current) setExporting(null); }
  }

  function editFinding(id: string, patch: Partial<CircuitPdfAiFinding>) {
    if (!result || disabled || busy || historyId) return;
    const stamp = new Date().toISOString();
    setResult({ ...result, updatedAt: stamp, findings: result.findings.map(item => item.id === id ? { ...item, ...patch, reviewedBy: userName, reviewedAt: stamp } : item) }); setDirty(true);
  }
  function close(next: boolean) {
    if (next) return;
    if (savingReview || batchRef.current.some(page => page.status === "saving")) { setError("正在把比好的結果存進系統，存好就可以關。"); return; }
    // Results are stored once every page is read (a part is looked for on all of them): said before they are lost.
    if (batchRunning && phase === "local" && localProgress.done > 0 && !leaving.current) {
      leaving.current = true;
      setError(`已經讀了 ${localProgress.done}／${localProgress.total} 頁，全部讀完才會開始存進系統。現在關掉，這 ${localProgress.done} 頁要重新讀（不花 AI 費用）。確定要關就再按一次。`);
      return;
    }
    if (dirty) { setError("這一頁的判定改了還沒儲存，現在關掉會不見。先按「儲存判定」或「恢復已儲存」，再關。"); return; }
    if (unsavedCount) { setError(`有 ${unsavedCount} 頁比好了但還沒存進系統，現在關掉會不見。先按「繼續未完成頁面」把它們存好，或按「捨棄未儲存結果」，再關。`); return; }
    request.current?.abort(); exportRequest.current?.abort(); onOpenChange(false);
  }

  const batchTitle = batchRunning
    ? phase === "loading" ? "正在讀取已經比對過的頁面…" : phase === "local" ? `本機比對中 ${localProgress.done}／${localProgress.total} 頁（不使用 AI）` : `${batchLabel}比對中`
    : stop ? "比對已自動停止" : batchStopped ? `已${stopBatchLabel}` : unfinished ? "部分頁面還沒完成" : `${batchLabel}比對已結束`;
  const ran = Boolean(lastRun);
  const chipLabel = (item: CircuitPdfAiBatchPage) => {
    const view = views.get(item.workingPage);
    if (item.status === "complete" && view) return view.label;
    if (item.status === "failed" && view) return `比對失敗（${view.action}）`;
    return batchLabels[item.status];
  };
  const pageRow = batch.find(item => item.workingPage === reviewPage);
  const failedHere = pageRow && pageRow.error && (pageFailed(pageRow) || pageRow.status === "unsaved") ? pageRow : null;
  // 這次比對: the pages of the run started in this window and what each turned out to be.
  const runPages = lastRun ? batch.filter(item => lastRun.pages.includes(item.workingPage)) : [];
  const runStats = {
    fresh: runPages.filter(item => item.status === "complete" && item.fresh).length,
    reused: runPages.filter(item => item.status === "complete" && !item.fresh && !item.error).length,
    failed: runPages.filter(pageFailed).length,
    left: runPages.filter(item => item.status !== "complete" && item.status !== "failed").length,
  };
  const runLevel = (item: CircuitPdfAiBatchPage) => pageFailed(item) ? 4 : item.status === "complete" ? (views.get(item.workingPage)?.top ? CIRCUIT_SEVERITY_ORDER.indexOf(views.get(item.workingPage)!.top!) : views.get(item.workingPage)?.outcome === "unverified" ? 3 : -1) : -1;
  const runAttention = runPages.filter(item => runLevel(item) >= 0).sort((left, right) => runLevel(left) - runLevel(right) || left.workingPage - right.workingPage);
  const runClean = runPages.filter(item => item.status === "complete" && ["identical", "clean", "common"].includes(views.get(item.workingPage)?.outcome ?? "")).length;
  const otherPages = lastRun?.scope === "selected" ? batch.filter(item => !lastRun.pages.includes(item.workingPage) && item.officialPage !== null).length : 0;
  // This page's findings, most serious first, and the one level picked to look at.
  const resultView = result ? describeCircuitAiPage({ workingPage: result.workingPage, officialPage: result.officialPage, report: result }) : null;
  const resultRun = result && pageRow?.report?.id === result.id ? runLabel(pageRow, ran) : "";
  const levelOf = (item: CircuitPdfAiFinding) => circuitFindingSeverity(item, result);
  const sortedFindings = result ? [...result.findings].map((item, index) => ({ item, index, level: levelOf(item) })).sort((left, right) => CIRCUIT_SEVERITY_ORDER.indexOf(left.level) - CIRCUIT_SEVERITY_ORDER.indexOf(right.level) || left.index - right.index) : [];
  // Every item of the page by level, those judged 不是錯誤 too, so each one can still be found and judged again.
  const levelCounts = result ? Object.fromEntries(CIRCUIT_SEVERITY_ORDER.map(level => [level, sortedFindings.filter(entry => entry.level === level).length])) as Record<CircuitSeverity, number> : null;
  const shownFindings = sortedFindings.filter(entry => !severityFilter || entry.level === severityFilter);

  return <Dialog open={open} onOpenChange={close}><DialogContent hideCloseButton className="circuit-pdf-ai-dialog" data-testid="circuit-pdf-ai-review" onInteractOutside={event => event.preventDefault()}>
    <header className="circuit-pdf-ai-heading"><div><DialogTitle><Sparkles aria-hidden="true" />AI 比對新舊版</DialogTitle><DialogDescription>{historyOnlyReason || "先在本機配對圖紙並照檢查規則比對內容。可選擇用 AI 複查差異與無法確認的頁面。每頁自動儲存，完成後可下載報告。"}</DialogDescription></div><Button title="關閉 AI 比對；還沒儲存的判定要先儲存" type="button" variant="ghost" aria-label="關閉 AI 比對" disabled={savingReview} onClick={() => close(false)}><X aria-hidden="true" /></Button></header>
    <section className="circuit-pdf-ai-targets" aria-label="本次比對來源"><p><strong>基準版</strong><span title={sourceOfficial?.name}>{sourceOfficial?.name ?? "尚未設定"}</span><b>{official ? `第 ${official.page} 頁` : "無對應頁"}</b></p><p><strong>比對版</strong><span title={working?.name}>{working?.name ?? "尚未選擇"}</span><b>第 {working?.page ?? "—"} 頁</b></p></section>
    <div className="circuit-pdf-ai-toolbar">
      <label>AI 服務<select title="選擇複查差異與待核對頁面的 AI 服務" aria-label="AI 初審服務" value={modelId} disabled={disabled || busy || loadingModels} onChange={event => setModelId(event.target.value)}><option value="">{loadingModels ? "讀取 AI 服務中…" : models.length ? "選擇 AI 服務" : "沒有 AI 服務（只做本機比對）"}</option>{models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <Button title="比對目前這一頁，依所選設定複查差異與疑點；其他頁保留先前的結果" type="button" variant="outline" disabled={!validPair || disabled || busy || dirty || Boolean(historyId)} onClick={() => void analyse()}><Sparkles aria-hidden="true" />{result ? "重新比對這一頁" : "只比對這一頁"}</Button>
      <Button title="依已確認的頁面配對逐頁核對，沿用目前版本的已儲存結果" type="button" variant="outline" disabled={cannotStartBatch || !coverage.paired} onClick={() => void analyseBatch("all")}><Files aria-hidden="true" />全部頁面比對</Button>
      <Button title={historyOnlyReason || "把目前所有頁的比對結果做成 Excel 報告：總覽、問題清單（每一項都截取兩版的那一塊；那一版沒有可框的位置時寫明；附覆檢欄位）、各頁結果、參考（也附截圖）、欄位說明、檢查規則"} type="button" variant="outline" data-circuit-tone="done" disabled={!validSources || busy || Boolean(historyOnlyReason)} aria-busy={Boolean(exporting)} onClick={() => void exportReport()}>{exporting ? <LoaderCircle className="circuit-pdf-ai-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{exporting ? (exporting.stage === "file" ? "製作報告：寫入 Excel…" : exporting.total ? `製作報告：截圖 ${exporting.done}／${exporting.total} 頁` : "製作報告…") : "下載報告"}</Button>
      <Button title="看比對照哪些規則檢查、每種顏色代表什麼、各頁結果與失敗時怎麼處理" type="button" variant="outline" aria-pressed={rules.open} onClick={() => setRules(value => ({ open: !value.open }))}><BookOpenCheck aria-hidden="true" />檢查規則</Button>
      <Button title="把目前這一頁兩版讀到的字、零件、腳位與比對結果存成一個檔案。程式漏框（例如上面框了、下面同樣的設計沒框）或框錯時，把這個檔案交給查問題的人；檔案裡有這一頁的零件與線名，只傳給要查的人" type="button" variant="outline" data-testid="circuit-pdf-diagnostics" disabled={!validPair || diagnosing} aria-busy={diagnosing || undefined} onClick={() => void downloadDiagnostics()}>{diagnosing ? <LoaderCircle className="circuit-pdf-ai-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{diagnosing ? "整理判讀資料…" : "下載判讀資料"}</Button>
      {(analysing || batchRunning) && <Button title="停止比對；已完成的頁面會保留" type="button" variant="outline" onClick={() => request.current?.abort()}>{batchRunning ? stopBatchLabel : "取消比對"}</Button>}
      {previousReports.some(item => item.key === key && item.id !== savedCurrent?.id) && <label className="circuit-pdf-ai-history">歷次比對<select title="查看這一對圖紙先前儲存的比對結果、判定與備註" aria-label="歷次 AI 初審" value={historyId} disabled={busy} onChange={event => { if (dirty) { setError("請先儲存判定，再切換比對紀錄。"); return; } const id = event.target.value; setHistoryId(id); setError(""); if (id) setResult(previousReports.find(item => item.id === id && item.key === key) ?? null); }}><option value="">目前結果</option>{previousReports.filter(item => item.key === key && item.id !== savedCurrent?.id).map(item => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString("zh-TW")} · {item.generatedBy} · {item.modelLabel}</option>)}</select></label>}
    </div>
    <main className="circuit-pdf-ai-body">
      {rules.open ? <CircuitCheckRulesView focus={rules.focus} onBack={() => setRules({ open: false })} /> : <>
      {working && validSources && <CircuitPdfPairEvidence value={projectPairEvidence(working.page, official?.page ?? null, allPages?.matchFor?.(working.page))} />}
      {allPages && validSources && <div className="circuit-pdf-ai-options" role="group" aria-label="比對方式">
        <label title="勾選後，差異頁及無法可靠比對圖形的頁面會交給所選 AI；取消可只用本機比對"><input type="checkbox" checked={useAi} disabled={disabled || busy} onChange={event => setUseAi(event.target.checked)} /><span>用 AI 複查差異與待核對頁<small>{model ? "只傳差異頁或無法確認的頁面" : "目前沒有可用的 AI 服務，只做本機比對"}</small></span></label>
        <label title="預設不打勾：比對過、已經有結果的頁沿用，不再花 AI 費用；中斷後再按一次只做還沒比對的頁。打勾：全部重新比對；同時勾「用 AI 複查差異與待核對頁」時，有差異或沒辦法確認的頁會再送 AI（會再花費用），兩版相同的頁不送"><input type="checkbox" checked={redo} disabled={disabled || busy} onChange={event => setRedo(event.target.checked)} /><span>比對過的頁也重新比對<small>{!redo ? "不打勾：已有結果的頁沿用，不再花 AI 費用" : useAi && model ? "已勾：全部重新比對，有差異的頁再送 AI（會再花費用）" : "已勾：全部重新比對（只用本機，不花錢）"}</small></span></label>
      </div>}
      {allPages && validSources && <form className="circuit-pdf-ai-selection" onSubmit={event => { event.preventDefault(); void analyseBatch("selected"); }}>
        <label htmlFor={selectionId}>指定比對頁碼</label>
        <Input id={selectionId} value={pageInput} placeholder="例如 2, 5–8, 11" autoComplete="off" spellCheck={false}
          aria-describedby={`${selectionId}-hint`} aria-invalid={Boolean(pageSelection.error)} disabled={disabled || busy || Boolean(historyId)}
          onChange={event => setPageInput(event.target.value)} />
        <Button data-circuit-tone="ai" data-fill="solid" type="submit" disabled={cannotStartBatch || selectedPlan.length === selectedUnmatched}><Sparkles aria-hidden="true" />比對指定頁面</Button>
        <p id={`${selectionId}-hint`} aria-live="polite" data-invalid={Boolean(pageSelection.error)}>
          {pageSelection.error ?? (selectedPlan.length ? `已選 ${selectedPlan.length} 頁，可比對 ${selectedPlan.length - selectedUnmatched} 頁${selectedUnmatched ? `；${selectedUnmatched} 頁沒有基準版對應，會略過` : ""}。其他頁保留先前的結果。` : `輸入比對版頁碼（1–${workingCount}），用逗號分隔，可混合單頁與範圍；其他頁保留先前的結果。`)}
        </p>
      </form>}
      {(analysing || (batchRunning && phase === "ai" && analysingPages.length > 0)) && <ReviewCountdown deadline={deadline} retryAt={retryAt} batch={batchRunning} />}
      {lastRun && runPages.length > 0 && <section className="circuit-pdf-ai-run" aria-label="這次比對的結果" data-running={batchRunning || analysing}>
        <header>
          <h3>這次比對：{lastRun.scope === "all" ? `全部頁面（${runPages.length} 頁）` : `第 ${pageRanges(lastRun.pages)} 頁（${runPages.length} 頁）`}</h3>
          <p role="status">{[runStats.fresh && `新比對 ${runStats.fresh} 頁`, runStats.reused && `沿用先前結果 ${runStats.reused} 頁`, runStats.failed && `失敗 ${runStats.failed} 頁`, runStats.left && (batchRunning || analysing ? `比對中 ${runStats.left} 頁` : `還沒完成 ${runStats.left} 頁`)].filter(Boolean).join("・") || "準備中"}</p>
        </header>
        <p className="circuit-pdf-ai-run-levels">{CIRCUIT_SEVERITY_ORDER.filter(level => level !== "reference").map(level => [level, runPages.filter(item => item.status === "complete" && views.get(item.workingPage)?.top === level).length] as const).filter(([, count]) => count > 0).map(([level, count]) => <span key={level} className="circuit-severity" data-severity={level}>{CIRCUIT_SEVERITY[level].short} {count} 頁</span>)}{runClean > 0 && <span className="circuit-pdf-ai-run-clean"><Check aria-hidden="true" />沒有差異 {runClean} 頁</span>}</p>
        {runAttention.length > 0 && <ul className="circuit-pdf-ai-run-list" aria-label="這次比對要處理的頁">{runAttention.slice(0, 12).map(item => {
          const view = views.get(item.workingPage);
          const failure = pageFailed(item) ? explainCircuitAiFailure({ kind: item.failureKind, message: item.error }) : null;
          return <li key={item.workingPage} data-severity={failure ? "failed" : view?.top ?? "judge"} data-fix={(!failure && view?.fix) || undefined}><button type="button" disabled={busy || item.officialPage === null} title={`打開比對版第 ${item.workingPage} 頁的結果`} onClick={() => void selectPage(item)}>
            <b>第 {item.workingPage} 頁</b><span>{failure ? `${item.status === "failed" ? "比對失敗" : "這次比對失敗"}：${failure.title}` : chipLabel(item)}</span><small>{failure ? `要不要處理：${failure.action}（點開看原因與怎麼處理）` : view?.action}</small></button></li>;
        })}{runAttention.length > 12 && <li className="circuit-pdf-ai-run-more">另外 {runAttention.length - 12} 頁，請看下方各頁結果</li>}</ul>}
        {!batchRunning && !analysing && !runAttention.length && !runStats.left && <p className="circuit-pdf-ai-run-done"><Check aria-hidden="true" />這次比對的頁都沒有要處理的地方。</p>}
        {otherPages > 0 && <p className="circuit-pdf-ai-run-others">其他 {otherPages} 頁維持先前的結果（這次沒有選），在下方各頁結果標著「{CIRCUIT_RUN_LABELS.earlier}」。</p>}
      </section>}
      {allPages && <div className="circuit-pdf-ai-batch-hint"><p>{matchedPageFor ? "指定與全部比對沿用圖面上每一頁的基準版對應頁（依內容自動對齊，可在圖面的基準版頁碼修改）。" : `指定與全部比對沿用目前基準版的對應頁${officialOffset ? `（偏移 ${officialOffset > 0 ? "+" : ""}${officialOffset} 頁）` : ""}。`}最多同時送 {CIRCUIT_PDF_AI_BATCH_CONCURRENCY} 頁給 AI，每頁完成後個別儲存；失敗會自動重試，網路中斷會等待恢復。</p><label>查看頁面<select title="切換要查看哪一頁的比對結果" aria-label="查看初審頁面" value={reviewPage} disabled={busy} onChange={event => {
        const page = Number(event.target.value), mapped = officialPageFor(page);
        void selectPage({ workingPage: page, officialPage: mapped, status: "pending" });
      }}>{Array.from({ length: sourceWorking?.pdf.numPages ?? 0 }, (_, index) => {
        const page = index + 1, mapped = officialPageFor(page), matched = mapped > 0 && mapped <= (sourceOfficial?.pdf.numPages ?? 0);
        return <option key={page} value={page} disabled={!matched}>比對版 {page} · {matched ? `基準版 ${mapped}` : "無對應頁"}</option>;
      })}</select></label></div>}
      {allPages && validSources && (coverage.working.length > 0 || coverage.baseline.length > 0) && <details className="circuit-pdf-ai-batch-note">
        <summary>已配對 {coverage.paired} 組 · 基準版 {coverage.baseline.length}／{officialCount} 頁、比對版 {coverage.working.length}／{workingCount} 頁未配對</summary>
        {coverage.baseline.length > 0 && <p>未配對的基準版頁碼：{coverage.baseline.join("、")}</p>}
        {coverage.working.length > 0 && <p>未配對的比對版頁碼：{coverage.working.join("、")}</p>}
      </details>}
      {batch.length > 0 && <section className="circuit-pdf-ai-batch" aria-label={`${batchLabel}比對進度`} data-stopped={Boolean(stop)}>
        <header><div><h3>{batchTitle}</h3><p role="status">{[`已比對 ${completeCount}／${batch.length - unmatchedCount} 頁`,
          identicalCount && `兩版相同 ${identicalCount}`, cleanCount && `沒有差異 ${cleanCount}`, commonCount && `只有參考 ${commonCount}`,
          ...CIRCUIT_SEVERITY_ORDER.filter(level => level !== "reference").map(level => levelPages(level) && `${CIRCUIT_SEVERITY[level].short} ${levelPages(level)} 頁`),
          unverifiedCount && `有地方沒辦法確認 ${unverifiedCount}`, failedCount && `失敗 ${failedCount}`, unsavedCount && `比好了還沒存 ${unsavedCount}`,
          !batchRunning && notComparedCount && `還沒比對 ${notComparedCount}`, unmatchedCount && `沒有比對 ${unmatchedCount}`,
          analysingPages.length > 0 && `正在比對第 ${analysingPages.join("、")} 頁`, savingPages.length > 0 && savingPages.length <= 6 && `正在儲存第 ${savingPages.join("、")} 頁`,
          tokens.input + tokens.output > 0 && `本次 AI 用量約 ${(tokens.input + tokens.output).toLocaleString()} tokens`].filter(Boolean).join(" · ")}</p></div>
          {!batchRunning && unfinished && <Button title="接著比對還沒完成的頁面；已完成的不會重做" type="button" variant="outline" disabled={disabled || busy || dirty && !canResumeDirty || Boolean(historyId)} onClick={() => void analyseBatch("resume")}>繼續未完成頁面</Button>}
          {!batchRunning && unsavedCount > 0 && <Button title="放棄還沒儲存的頁面結果" type="button" variant="ghost" disabled={busy} onClick={discardUnsaved}>捨棄未儲存結果</Button>}
        </header>
        <progress aria-label="已儲存頁面進度" value={completeCount} max={Math.max(1, batch.length - unmatchedCount)} />
        {wait && batchRunning && <WaitNote wait={wait} />}
        {stop && !batchRunning && <p className="circuit-pdf-ai-stop" role="alert">{stop.message}{stop.reason === "network" && " 瀏覽器偵測到網路恢復時會自動繼續。"}</p>}
        <div className="circuit-pdf-ai-batch-pages" role="group" aria-label="各頁比對結果">{batch.map(item => {
          const view = views.get(item.workingPage), run = runLabel(item, ran), label = chipLabel(item);
          return <button key={item.workingPage} type="button" aria-label={`查看比對版第 ${item.workingPage} 頁：${label}${run ? `（${run}）` : ""}`} aria-pressed={reviewPage === item.workingPage} disabled={busy || item.officialPage === null}
            data-status={item.status} data-outcome={item.status === "complete" && view ? view.outcome : undefined} data-severity={item.status === "complete" ? view?.top ?? undefined : undefined} data-fix={(item.status === "complete" && view?.fix) || undefined} data-run={item.inRun === false ? "earlier" : failedOverEarlier(item) ? "failed" : item.fresh ? "fresh" : undefined}
            title={item.error || (view ? `${view.label}：${view.action}` : undefined) || item.report?.summary} onClick={() => void selectPage(item)}>
            <span>比對版 {item.workingPage}<small>{item.officialPage === null ? "無基準版對應頁" : `基準版 ${item.officialPage}`}</small></span><strong>{label}</strong>{run && <em>{run}</em>}</button>;
        })}</div>
        {unmatchedCount > 0 && <p className="circuit-pdf-ai-batch-note">沒有基準版對應的頁不比對，也不算沒有差異。若這些是移位的頁面，請回圖面調整基準版對應頁後再比對。</p>}
        {failedHere && <FailureNote key={`${failedHere.workingPage}:${failedHere.error}`} page={failedHere} localRead={localRef.current.has(failedHere.workingPage)} />}
      </section>}
      <p className="circuit-pdf-ai-limits">照「檢查規則」比對看得到的接線、線名與零件腳位；嚴重度由程式依規則判定，正式判定由你確認。</p>
      {!validPair && <p role="status" className="circuit-pdf-ai-message">{validSources ? "目前這一頁沒有基準版對應頁。仍可指定其他頁面或比對全部，沒有對應的頁面會另外列出。" : "請先在圖面區選擇兩份不同的 PDF 和對應頁碼。"}</p>}
      {disabled && <p className="circuit-pdf-ai-message">目前只能查看已儲存的結果；執行比對與儲存判定需要料號申請編輯權限。</p>}
      {historyId && <p className="circuit-pdf-ai-message">正在查看歷次比對，內容唯讀。請在「歷次比對」選回「目前結果」，再比對或判定。</p>}
      {error && error !== stop?.message && <p role="alert" className="circuit-pdf-ai-error">{error}</p>}
      {!batch.length && singleFailure && singleFailure.workingPage === reviewPage && <FailureNote key={`${singleFailure.workingPage}:${singleFailure.error}`} page={singleFailure} localRead={localRef.current.has(singleFailure.workingPage)} />}
      {notice && <p role="status" className="circuit-pdf-ai-notice"><Check aria-hidden="true" />{notice}</p>}
      {analysing && <p role="status" className="circuit-pdf-ai-progress"><LoaderCircle aria-hidden="true" />正在核對這一頁的文字與圖形…</p>}
      {!result && !batch.length && !analysing && !batchRunning && validPair && (savedLoad.state === "loading"
        ? <div className="circuit-pdf-ai-empty" role="status"><LoaderCircle className="circuit-pdf-ai-spin" aria-hidden="true" /><h3>正在讀取已存的比對結果…</h3><p>在任何一台電腦比對過的頁都存在系統裡，讀完就會列出來。</p></div>
        : savedLoad.state === "failed"
          ? <div className="circuit-pdf-ai-empty" role="alert"><WifiOff aria-hidden="true" /><h3>已存的比對結果讀不到</h3><p>可能是網路中斷；結果都還在系統裡。<Button type="button" variant="outline" size="sm" title="重新讀取這兩個版本已存的比對結果" onClick={() => setSavedLoad(value => ({ state: "idle", attempt: value.attempt + 1 }))}><RotateCcw aria-hidden="true" />重新讀取</Button></p></div>
          : <div className="circuit-pdf-ai-empty"><Sparkles aria-hidden="true" /><h3>還沒有比對結果</h3><p>這兩個版本還沒有人比對過（每台電腦比對的結果都會存在系統裡，這裡會直接列出）。按「全部頁面比對」：相同頁直接完成；若已勾選 AI，會複查差異與無法確認的頁面。全部讀完後逐頁儲存，中斷後再按一次只會接著做還沒比對的頁；完成後按「下載報告」。比對照哪些規則，按「檢查規則」查看。</p></div>)}
      {result && <section className="circuit-pdf-ai-results" aria-label="本頁比對結果"><header><h3>比對版第 {result.workingPage} 頁 · 基準版第 {result.officialPage} 頁{resultView && <span className="circuit-pdf-ai-result-label" data-severity={resultView.top ?? undefined} data-fix={resultView.fix || undefined} data-outcome={resultView.outcome}>{resultView.label}</span>}{resultRun && <em className="circuit-pdf-ai-run-tag">{resultRun}</em>}</h3>{resultView && resultView.outcome !== "identical" && <p className="circuit-pdf-ai-result-action"><strong>要不要處理：</strong>{resultView.action}</p>}{hasOldCircuitLocalEvidence(result) && <p role="status">這是舊版比對結果，部分圖形或名稱可能漏列。可重新比對這一頁，原判定保留在歷次紀錄。</p>}<p className="circuit-pdf-ai-result-summary">{result.summary}</p>{!historyId && previousReports.some(item => item.key === result.key && item.id !== result.id && hasOldCircuitLocalEvidence(item)) && <p>舊版 AI 發現與判定可從「歷次比對」查看。此次結果需獨立核對。</p>}<small>{result.generatedBy} · {new Date(result.createdAt).toLocaleString("zh-TW")} · {result.modelLabel}{result.usage ? ` · ${(result.usage.input + result.usage.output).toLocaleString()} tokens` : ""}</small></header>
        <CircuitPdfAdditionalCandidates key={`${result.id}:${focusFinding ?? ""}`} report={result} focusFinding={focusFinding}
          official={result.key === key ? official : null} working={result.key === key ? working : null} />
        <dl className="circuit-pdf-ai-checks">{result.checks.map(item => <div key={item.category} data-state={item.state}><dt>{CIRCUIT_AI_CATEGORY_LABELS[item.category]}<strong>{checkLabels[item.state]}</strong></dt><dd>{item.note}</dd></div>)}</dl>
        {result.key === key && official && working && <CircuitPdfAiAnnotations report={result} official={official} working={working} onFinding={id => { if (!openFinding(id)) { setSeverityFilter(null); window.setTimeout(() => openFinding(id), 0); } }} />}
        <div className="circuit-pdf-ai-findings-head"><h3>這一頁的項目 <span>{result.findings.filter(item => item.decision === "pending" && levelOf(item) !== "reference").length} 項{CIRCUIT_DECISION_LABELS.pending}／共 {result.findings.length} 項</span></h3></div>
        {levelCounts && result.findings.length > 0 && <div className="circuit-pdf-ai-severity-filters" role="group" aria-label="只看一種嚴重度">
          {CIRCUIT_SEVERITY_ORDER.map(level => <button key={level} type="button" className="circuit-severity-filter" data-severity={level} aria-pressed={severityFilter === level} disabled={!levelCounts[level]}
            title={levelCounts[level] ? `只看${CIRCUIT_SEVERITY[level].label}的項目：${CIRCUIT_SEVERITY[level].action}` : `這一頁沒有${CIRCUIT_SEVERITY[level].label}的項目`} onClick={() => setSeverityFilter(value => value === level ? null : level)}>{CIRCUIT_SEVERITY[level].label}<strong>{levelCounts[level]}</strong></button>)}
        </div>}
        {severityFilter && <p className="circuit-pdf-ai-active-filters"><span className="circuit-pdf-ai-filter-chip">嚴重度：{CIRCUIT_SEVERITY[severityFilter].label}<button type="button" aria-label={`清除條件 嚴重度：${CIRCUIT_SEVERITY[severityFilter].label}`} title="清除這個條件，顯示這一頁全部的項目" onClick={() => setSeverityFilter(null)}><X aria-hidden="true" /></button></span><button type="button" className="circuit-pdf-ai-clear-filters" title="清除全部條件，顯示這一頁全部的項目" onClick={() => setSeverityFilter(null)}>全部清除</button></p>}
        {!result.findings.length && <p className="circuit-pdf-ai-message">{isCircuitReportIdentical(result) ? "兩版這一頁相同，沒有需要核對的項目。" : "沒有列出具體可見疑點，仍需你核對圖面與比對限制後，另行完成正式 Review。"}</p>}
        {result.findings.length > 0 && !shownFindings.length && <p className="circuit-pdf-ai-message">目前篩選條件沒有符合的項目</p>}
        {shownFindings.map(({ item, level }) => {
          const ruleId = circuitFindingRule(item), rule = circuitCheckRule(ruleId), look = CIRCUIT_SEVERITY[level];
          return <details key={item.id} id={`${selectionId}-${item.id}`} className="circuit-pdf-ai-finding" data-severity={level} data-fix={circuitNeedsFix(level, item) || undefined} data-seen={item.decision === "dismissed" || undefined}><summary><span className="circuit-severity" data-severity={level}>{look.symbol && <b aria-hidden="true">{look.symbol}</b>}{look.label}</span><small className="circuit-pdf-ai-rule-tag">{describeCircuitCheckRule(ruleId)}</small><b title={item.title}>{item.id} · {circuitFindingText(item.title)}</b><small data-decision={item.decision}>{level === "reference" && item.decision === "pending" ? "不用判定" : CIRCUIT_DECISION_LABELS[item.decision]}</small>
            {result.key === key && official && working && <CircuitFindingCrops finding={item} official={official} working={working} onOpen={() => setLargeFinding(item.id)} />}</summary>
            <div className="circuit-pdf-ai-finding-content">
              <p className="circuit-pdf-ai-finding-rule"><strong>{describeCircuitCheckRule(ruleId)}</strong>{rule.what}<button type="button" className="circuit-pdf-ai-link" title={`打開檢查規則，看 ${ruleId} 怎麼查、什麼時候算哪個嚴重度`} onClick={() => setRules({ open: true, focus: ruleId })}>看這條規則怎麼查</button></p>
              <p><strong>{look.label}</strong>{look.action}</p>
              <p><strong>位置</strong>{item.location}</p>
              <div className="circuit-pdf-ai-evidence"><p><strong>基準版畫的</strong>{item.officialEvidence}</p><p><strong>比對版畫的</strong>{item.workingEvidence}</p></div>
              <p><strong>建議怎麼處理</strong>{item.suggestion}</p>
              {item.category === "connectivity" && <p className="circuit-pdf-ai-message">PDF 僅供核對圖面上看得到的接線。</p>}
              <div className="circuit-pdf-ai-decisions" role="group" aria-label={`${item.id} 判定`}>{CIRCUIT_DECISION_ORDER.map(decision => <button key={decision} type="button" title={CIRCUIT_DECISION_HINTS[decision]} disabled={disabled || busy || Boolean(historyId)} aria-pressed={circuitFindingAnswer(item) === decision} data-decision={decision} onClick={() => editFinding(item.id, { decision })}>{CIRCUIT_DECISION_LABELS[decision]}</button>)}</div>
              <label className="circuit-pdf-ai-note">判定備註<Textarea aria-label={`${item.id} 判定備註`} value={item.reviewNote} maxLength={2000} disabled={disabled || busy || Boolean(historyId)} onChange={event => editFinding(item.id, { reviewNote: event.target.value })} placeholder="例如：圖面交叉處沒有接點，兩條線未連接。" /></label>
              {item.reviewedAt && <small>{item.reviewedBy} · {new Date(item.reviewedAt).toLocaleString("zh-TW")}</small>}
            </div></details>;
        })}
      </section>}
      </>}
    </main>
    {largeFinding && result && result.key === key && official && working && <CircuitPdfAiZoomViewer open onOpenChange={open => { if (!open) setLargeFinding(null); }} report={result} official={official} working={working} startFinding={largeFinding} />}
    <footer className="circuit-pdf-ai-footer"><span role="status">{saving ? "正在儲存比對結果…" : batchRunning ? "可停止比對，已儲存頁面會保留" : dirty ? "有還沒儲存的判定" : result ? "已儲存；正式 Review 仍由你確認" : "請選擇比對範圍"}</span><div>{dirty && <Button type="button" variant="ghost" title="放棄這頁還沒儲存的判定，回到上次儲存的結果" disabled={busy} onClick={() => { const page = batchRef.current.find(item => item.report?.key === key && item.status === "unsaved"); if (page) updateBatch({ ...page, status: "failed", report: undefined, error: "已捨棄未儲存結果", failureKind: "discarded" }); setResult(savedCurrent?.key === key ? savedCurrent : null); setDirty(false); setError(""); }}><RotateCcw aria-hidden="true" />恢復已儲存</Button>}{result && <Button data-circuit-tone="add" data-fill="solid" type="button" title="儲存你對這一頁的判定，留下時間與操作者" disabled={!dirty || disabled || busy} onClick={() => void persist(result)}><Check aria-hidden="true" />儲存判定</Button>}<Button data-circuit-tone="view" title="關閉 AI 比對，回到圖面" type="button" variant="outline" disabled={savingReview} onClick={() => close(false)}>返回圖面</Button></div></footer>
  </DialogContent></Dialog>;
}
