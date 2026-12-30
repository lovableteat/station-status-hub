import { recoverableLazy } from "@/components/common/recoverableLazy";
import { CircuitAuditPanel } from "./CircuitAuditPanel";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { GitCompareArrows, Play, Square, Download, Check, CheckCircle2, Info, TriangleAlert, FileText, ChevronDown, FilePlus2, X, FolderOpen } from "lucide-react";
import { useUser } from "@/components/auth/UserContext";
import { usePermissions } from "@/hooks/usePermissions";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { useWorkspaceMutationScope } from "@/hooks/useWorkspaceMutationScope";
import { ComparisonShell } from "./ComparisonShell";
import { ComparisonRules } from "./ComparisonRules";
import { ComparisonHistory } from "./ComparisonHistory";
import { useComparisonHistory } from "./useComparisonHistory";
import { useComparisonRules } from "./useRuleProfile";
import { ComparisonBom, BomReviewLink } from "./ComparisonBom";
import { useBomWorkspace } from "./useBomWorkspace";
import { ComparisonRun } from "./ComparisonRun";
import type { RunProgress } from "./runPresentation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/sonner";
import { ComparisonEngineVersion } from "./ComparisonEngineVersion";
import { ComparisonInputs, type RevisionInput } from "./ComparisonInputs";
import { SkuBothNote, type SkuSideState } from "./ComparisonSkuPicker";
import { DnpGrowthDialog } from "./DnpGrowthDialog";
import { dnpWarnings, type DnpWarning } from "./dnpGrowth";
import { ComparisonResults } from "./ComparisonResults";
import { ComparisonLibrary } from "./ComparisonLibrary";
import { DatasheetFiles } from "./DatasheetFiles";
import { downloadLocal } from "./downloads";
import { ComparisonCharts } from "./ComparisonCharts";
import { ComparisonControlSignals, ControlSignalsStart } from "./ComparisonControlSignals";
import { missingAddressSummary } from "./controlSignals";
import { createRuntime, type EngineRuntime } from "./runtime";
import { powerSwitches, type RuleOptions } from "./rulePool";
import { OPTIONAL_PURPOSE, OPTIONS_LINE_HINT, PROFILE_HINT, TO_COMPARE_HINT, reportPurpose } from "./comparisonHints";
import { engineHost, readEngineSettings, writeEngineSettings, type EngineSettings } from "./engineSettings";
import { EngineSettingsControl } from "./EngineSettingsControl";
import { NETLIST_ROLES, chosenFile, revisionBasis, inspectRevision, readRevision, validateRevision, selectedRevisionFiles, revisionProgress, sameRevisionSources, formatBytes, filePath, comparisonNames, revisionChoices, classifyRevision, checkSchematicPdf, mixedCompletePaths } from "./files";
import { isFileDrag } from "@/lib/droppedFiles";
import { ensureBackupCapacity, exportBackup, importBackup, recordedSourcePaths } from "./backup";
import { listSessions, readSession, saveSession, readLibrary, saveLibrary, runListItem, type RunListItem } from "./storage";
import { useComparisonFilters } from "./useComparisonFilters";
import { runToken } from "./filters";
import { saveArchivedRun } from "./runArchiveStore";
import { annotationFailureNotice, dsnPropertyBreakdown, dsnScopeNotice, changedRunSources, diagramSourceLabel, latestChartTabs, omitsUnavailableDrawing, pdfFontNotice, selectedNetlistFolder, singleRunMessages } from "./runPresentation";
import { ComparisonFeedback } from "./feedback/ComparisonFeedback";
import { ComparisonGuide } from "./ComparisonGuide";
import { ComparisonFailureNotice, type ComparisonFailureState } from "./ComparisonFailureNotice";
import { buildFailureLog, cleanLogText, clipLogText, filesNamedIn, previewInputFile, previewSheetRows, settlePreviews, shouldRecordFailure, summarizeEngineError, type FailureLog, type InputFilePreview } from "./failureLog";
import { flushFailureQueue, queueFailureRecord, sendFailureRecord, type FailureFlushResult, type FailureRecord } from "./failureLogStore";
import { createSupabaseFeedbackAdapter } from "./feedback/supabaseAdapter";
import { mergeDatasheetFiles, selectDatasheets, type DatasheetSession } from "./datasheetSelection";
import { checkRunFiles, inputPrefix, inputSize, readEngineFile } from "./inputBytes";
import type { Artifact, ComparisonResult, ComparisonSession, InputFile } from "./types";
import "./comparison.css";
import "./comparisonLegend.css";
import { legacyDiagramPages } from "./diagramViews";
import { saveLiveReview, selectLiveSession } from "./liveVariants";
import { boardCandidate, checkedReview, earlierReplies, prepareReview, resolveReview, reviewRun, reviewVersions, ReviewConflict, type ReviewBase } from "./reviewBoard";
import type { RuleEvaluation } from "./rulePool";
import { useLiveReview } from "./useLiveReview";
import { allRows } from "./reviewScope";
import { reviewCounts, previousReplyContext, relinkReplies, byCheckTime, checkTimeLabel, createReviewQueue, newRunId, type ReplyPatches } from "./reviewTools";

const ComparisonCoupon = recoverableLazy(() => import("./coupon/CouponWorkspace"));
const ComparisonDiagramEditor = recoverableLazy(() => import("./ComparisonDiagramWorkspace"));
/** How a saved result is listed. An automatic name already is the version pair (or the board), so it is not said twice. */
function sessionTitle(item: ComparisonSession): string {
  const single = item.result.mode === "single";
  const versions = single ? `單板 ${item.result.meta.b.label}` : `${item.result.meta.a.label} → ${item.result.meta.b.label}`;
  const automatic = single ? item.result.meta.b.label : versions;
  const name = item.projectName === automatic ? versions : `${item.projectName} · ${versions}`;
  return `${name}${item.result.partial ? " · 部分結果" : ""} · ${checkTimeLabel(item.result.meta.generated)} · ${runToken(item.id)}`;
}

function preserveCompleteResult(next: ComparisonSession, previous?: ComparisonSession): ComparisonSession {
  if (!previous) return next;
  const changed = changedRunSources(previous.result.source, next.result.source);
  const reduced = next.result.scope?.kind === "dsn" && !previous.result.scope;
  const currentKeys = new Set(next.result.artifacts.map(item => item.key));
  const missing = changed.length ? [] : previous.result.artifacts.filter(item => !currentKeys.has(item.key) && !omitsUnavailableDrawing(next.result, item.key));
  if (!changed.length && !reduced && !next.result.partial && !missing.length) return next;
  const suffix = `（${changed.length ? "來源變更" : reduced && !next.result.partial && !missing.length ? "只用 DSN" : "部分結果"} ${crypto.randomUUID().slice(0, 8)}）`;
  const projectName = next.projectName.slice(0, 120 - suffix.length) + suffix;
  const missingWarning = missing.length ? [`上次有、本次未產出的報表：${missing.map(item => item.name).join("、")}`] : [];
  const warnings = [...new Set([...next.result.warnings, ...changed, ...missingWarning])];
  return { ...next, projectName, id: newRunId(projectName, next.result.meta.a.label, next.result.meta.b.label),
    ...(changed.length ? { replies: {}, history: [], lastReviewKey: undefined } : {}),
    result: { ...next.result, partial: next.result.partial || !!missing.length, warnings } };
}
// Shown at 匯出備份 for an older result that recorded absolute source folders; the backup itself is never rewritten.
const SOURCE_PATH_REMINDER = "這份結果是舊版產生的，裡面記錄了當時的來源資料夾路徑，備份會原樣保留；要交給別人之前，請用同樣的檔案重新比對一次再匯出，新產生的結果不含資料夾路徑。";
// A page reload starts a new set. Editing replies or importing a backup never marks a run as new.
const generatedOnPage = new Map<string, string>();
const runIdentity = (account: string, id: string) => JSON.stringify([account, id]);
const feedbackTabNames = {
  diagram: "圖表編輯器", control: "控制訊號 PU／PD", coupon: "COUPON_NETLIST 自動填入",
  rules: "Rule pool", bom: "BOM 對照", nobom: "兩版 BOM 都沒有",
};
function initialChartSide(item: ComparisonSession, tab: string): "a" | "b" {
  if (item.result.source) return "b";
  const keys = tab === "power" ? ["ptree_html"] : tab === "i2c" ? ["i2c_html", "i2c_block_html"] : [];
  const has = (suffix: string) => item.result.artifacts.some(file => keys.some(key => file.key === key + suffix));
  return !has("") && has("_a") ? "a" : "b";
}
function preferredSession(items: ComparisonSession[], tab: string) {
  if (tab === "review") return items.find(item => item.result.mode !== "single" && (item.result.rows.length || item.result.heldRows?.length)) ?? items[0];
  if (latestChartTabs.includes(tab)) {
    const sorted = [...items].sort(byCheckTime);
    const keys = tab === "power" ? ["ptree_html"] : ["i2c_html", "i2c_block_html"];
    return sorted.find(item => item.result.source || item.result.artifacts.some(file => keys.includes(file.key.replace(/_a$/, "")))) ?? sorted[0];
  }
  return items[0];
}
type DiagramSource = { accountId: string; sessionId: string; kind: "power" | "i2c"; revision: "a" | "b" };
type OptionalKey = "config" | "railMap" | "railDomain" | "i2cDeclared" | "powerLibrary";
const optionalInputs: Array<{ key: OptionalKey; label: string; accept: string }> = [{ key: "railMap", label: "Net 電壓對照 CSV", accept: ".csv" }, { key: "railDomain", label: "電源域 CSV", accept: ".csv" }, { key: "i2cDeclared", label: "I²C Block Diagram 對照 CSV", accept: ".csv" }, { key: "powerLibrary", label: "自訂 Power 庫 YAML", accept: ".yaml,.yml" }, { key: "config", label: "規則設定 YAML", accept: ".yaml,.yml" }];
const blankRevision = (): RevisionInput => ({ files: [], selected: {} });
/** This computer's storage, or null where the browser blocks it. */
const localStore = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
/** A workbook larger than this is recorded without its first rows: reading it happens on the page itself. */
const FAILURE_SHEET_LIMIT = 8 * 1024 * 1024;
/** Looking at the failed file may not hold up the notice: after this long the record goes out without the file's first lines. */
const FAILURE_PREVIEW_MS = 5000;

// Optional inputs use the same picker language as the A/B panels instead of a bare native file control.
/** The Power part of the options line: both kinds of Power rows reviewed, one of them, or all listed as INFO (engine 0.5.4). */
function PowerLine({ options }: { options?: Partial<RuleOptions> }) {
  const [part, net] = powerSwitches(options);
  return <>Power 料{part && net ? "列入" : part || net ? "部分列入" : "降為 INFO"}</>;
}
function OptionalFileField({ id, label, purpose, accept, file, disabled, onChange }: { id: string; label: string; purpose: string; accept: string; file: File | undefined; disabled: boolean; onChange: (file: File | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="comparison-optional-field">
    <div className="comparison-optional-picker" data-has-file={Boolean(file)}>
      <input id={id} ref={input} type="file" accept={accept} aria-label={label} className="sr-only" tabIndex={-1} disabled={disabled} onChange={event => onChange(event.target.files?.[0])} />
      <Button type="button" variant="outline" size="sm" title={`${label}：${purpose}${file ? "。按一下換一份" : ""}`} disabled={disabled} onClick={() => input.current?.click()}><FilePlus2 />{label.replace("Block Diagram ", "").replace("電壓對照", "電壓")}</Button>
      {file && <span className="comparison-optional-file" title={file.name}>{file.name} · {formatBytes(file.size)}</span>}
      {file && <Button type="button" variant="ghost" size="icon" disabled={disabled} title={`移除本次選取的${label}。`} aria-label={`移除${label}`} onClick={() => { if (input.current) input.current.value = ""; onChange(undefined); }}><X /></Button>}
    </div>
  </div>;
}

export default function ComparisonWorkspace() {
  const compact = useIsCompactLayout();
  const [editing, setEditing] = useState(false);
  const [started, setStarted] = useState<number | null>(null);
  const [duration, setDuration] = useState<number>();
  const { user, sessionMode } = useUser();
  const { canEditModule, canViewModule } = usePermissions();
  const canEdit = canEditModule("ai-chat");
  const accountId = user?.userId ?? "";
  const scope = useWorkspaceMutationScope(accountId || null, canEdit);
  const canRecordFailures = sessionMode === "authenticated" && Boolean(accountId) && canViewModule("ai-chat");
  const [archiveChoice, setArchiveChoice] = useState<{ owner: string; enabled: boolean }>();
  const archivePreference = "autocheck.cloud." + accountId;
  const archiveRuns = canRecordFailures && canEdit && (archiveChoice?.owner === accountId
    ? archiveChoice.enabled : localStore()?.getItem(archivePreference) !== "off");
  const { filters, update, clear, openReview, openLibraryImport, selectRun, runId, reviewMode, changeReviewMode, commit } = useComparisonFilters();
  const requestedTab = useRef(filters.tab);
  requestedTab.current = filters.tab;
  const requestedRun = useRef(runId);
  requestedRun.current = runId;
  const [a, setA] = useState<RevisionInput>(blankRevision);
  const [b, setB] = useState<RevisionInput>(blankRevision);
  const [mode, setMode] = useState<"compare" | "single">("compare");
  const [singleInput, setSingleInput] = useState<RevisionInput>(blankRevision);
  const [singleLabel, setSingleLabel] = useState("");
  const [chartSide, setChartSide] = useState<"a" | "b">("b");
  const [aLabel, setALabel] = useState("EVT");
  const [bLabel, setBLabel] = useState("DVT");
  const [projectName, setProjectName] = useState("");
  // 上件組合（SKU） of each panel, reported by the panel: kept out of RevisionInput and every saved shape.
  const [skuSides, setSkuSides] = useState<{ A?: SkuSideState; B?: SkuSideState; single?: SkuSideState }>({});
  const names = comparisonNames(mode, aLabel, bLabel, singleLabel, projectName, singleInput.files);
  const sourceALabel = aLabel.trim() || "A";
  const sourceBLabel = bLabel.trim() || "B";
  const [optional, setOptional] = useState<Partial<Record<OptionalKey, File>>>({});
  const applicableOptions = mode === "single" ? optionalInputs.filter(option => option.key !== "railDomain") : optionalInputs;
  const [sheetSession, setSheetSession] = useState<DatasheetSession>({ files: [], activePath: "", work: {} });
  const datasheets = sheetSession.files;
  const setDatasheets = useCallback((files: File[]) => setSheetSession(previous => selectDatasheets(previous, files)), []);
  const [sessions, setSessions] = useState<ComparisonSession[]>([]);
  const [session, setSession] = useState<ComparisonSession | null>(null);
  // Only detection: an older result that recorded absolute source folders gets a reminder at 匯出備份.
  const sourcePathsRecorded = useMemo(() => !!session && recordedSourcePaths(session), [session]);
  // Counts finished comparisons, so the report list shows open again after each of them (see the list below).
  const [reportRuns, setReportRuns] = useState(0);
  const sessionRef = useRef<ComparisonSession | null>(null);
  const [libraryYaml, setLibraryYaml] = useState("devices: []\n");
  const [libraryEntries, setLibraryEntries] = useState<Record<string, unknown>[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [restoring, setRestoring] = useState(true);
  const [restoredAccountId, setRestoredAccountId] = useState("");
  const [diagramSource, setDiagramSource] = useState<DiagramSource | null>(null);
  const [progress, setProgress] = useState<RunProgress>("");
  const [error, setError] = useState("");
  // 失敗紀錄: a failed job is explained on the page and recorded in the backend (意見收集), so an administrator can
  // see every failure without asking the user for the log.
  const [failure, setFailure] = useState<ComparisonFailureState | null>(null);
  const jobFiles = useRef<Array<{ side: string; path: string; size: number; bytes?: InputFile["bytes"] }>>([]);
  // "input" while the page is still checking what was picked: those messages are prompts, not failures.
  const jobStage = useRef<"input" | "work">("work");
  const failureSink = useMemo(() => createSupabaseFeedbackAdapter(), []);
  const failureFlush = useRef<Promise<unknown>>(Promise.resolve());
  // What became of the records of this page load: a record can be sent by a flush that was already under way.
  const failureOutcome = useRef({ sent: new Set<string>(), dropped: new Map<string, string>() });
  const [notice, setNotice] = useState<{ message: string; tone: "info" | "success"; shownInToast?: boolean } | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [engine, setEngine] = useState<EngineSettings>(() => readEngineSettings());
  const datasheetProcessing = engine.mode === "server"
    ? `執行比對或辨識時，所選的 PDF 會送到設定的伺服器 ${engineHost(engine.url)} 處理。`
    : "所選的 PDF 只在這台電腦的瀏覽器處理。";
  const runtimeRef = useRef<EngineRuntime>(createRuntime(engine));
  const epoch = useRef(0);
  const opening = useRef("");
  const importInput = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const [mutations] = useState(createReviewQueue);
  const allArtifacts = session?.result.artifacts;
  const setCurrent = useCallback((next: ComparisonSession | null) => { sessionRef.current = next; setSession(next); }, []);
  const clearRevisionSources = useCallback(() => {
    setA(blankRevision()); setB(blankRevision()); setSingleInput(blankRevision()); setOptional({}); setDatasheets([]);
  }, [setDatasheets]);
  const invalidateRuntime = useCallback(() => { ++epoch.current; runtimeRef.current.cancel(); }, []);
  // Switching where the engine runs replaces the runtime; the page code above it is the same for both.
  const changeEngine = (next: EngineSettings) => {
    if (busyRef.current) return;
    runtimeRef.current.cancel(); runtimeRef.current = createRuntime(next); writeEngineSettings(next); setEngine(next); setError(""); setFailure(null);
    setNotice({ tone: "info", message: next.mode === "server" ? `之後的比對會送到 ${engineHost(next.url)} 處理` : "之後的比對在這台電腦的瀏覽器處理" });
  };

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    opening.current = "";
    runtimeRef.current.cancel(); busyRef.current = false; setBusy(false); setProgress(""); setError(""); setFailure(null); setNotice(null);
    setCurrent(null); setSessions([]); setLibraryEntries([]); setLibraryYaml("devices: []\n"); setA(blankRevision()); setB(blankRevision()); setOptional({}); setDatasheets([]); setProjectName(""); setRestoring(true); setRestoredAccountId(accountId); setDiagramSource(null);
    setMode("compare"); setSingleInput(blankRevision()); setSingleLabel(""); setALabel("EVT"); setBLabel("DVT"); setChartSide("b"); setEditing(false); setStarted(null); setDuration(undefined);
    if (!accountId) { setRestoring(false); return; }
    void Promise.all([listSessions(accountId, true), readLibrary(accountId)]).then(async ([stored, yaml]) => {
      if (epoch.current !== currentEpoch) return;
      setSessions(stored); setLibraryYaml(yaml || "devices: []\n");
      const linked = requestedRun.current ? stored.find(item => runToken(item.id) === requestedRun.current || item.result.bomLookup?.run_id === requestedRun.current) : undefined;
      const entry: RunListItem | undefined = linked ?? (!requestedRun.current ? preferredSession(stored, requestedTab.current)
        : latestChartTabs.includes(requestedTab.current) ? stored[0] : undefined);
      const initial = entry?.deferredReports ? await readSession(accountId, entry.id) : entry;
      if (epoch.current !== currentEpoch) return;
      if (requestedRun.current && !initial) setError("這個瀏覽器找不到連結中的比對。請從上方「開啟比對結果」查詢私人雲端，或匯入原備份。");
      if (initial) { setChartSide(initialChartSide(initial, requestedTab.current)); setCurrent(initial); setProjectName(initial.projectName); setALabel(initial.result.meta.a.label); setBLabel(initial.result.meta.b.label); setLibraryEntries(initial.result.library); setMode(initial.result.mode === "single" ? "single" : "compare"); setSingleLabel(initial.result.mode === "single" ? initial.result.meta.b.label : ""); }
    }).catch(error => { if (epoch.current === currentEpoch) setError(error instanceof Error ? error.message : String(error)); }).finally(() => { if (epoch.current === currentEpoch) setRestoring(false); });
    return invalidateRuntime;
  }, [accountId, canEdit, setCurrent, invalidateRuntime, setDatasheets]);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const artifact of allArtifacts ?? []) if (artifact.mime === "application/pdf") next[artifact.key] = URL.createObjectURL(new Blob([artifact.bytes], { type: "application/pdf" }));
    setUrls(next);
    return () => Object.values(next).forEach(url => URL.revokeObjectURL(url));
  }, [allArtifacts]);

  // Records waiting on this computer go out one after the other, never two sends at once.
  const flushFailures = useCallback((account: string): Promise<FailureFlushResult | null> => {
    const next = failureFlush.current.then(async () => {
      const store = localStore();
      if (!store) return null;
      const result = await flushFailureQueue(failureSink, store, account);
      result.sent.forEach(id => failureOutcome.current.sent.add(id));
      setFailure(current => !current || current.record === "saved" ? current
        : result.sent.includes(current.id) ? { ...current, record: "saved", recordNote: undefined }
          : result.dropped.some(item => item.id === current.id) ? { ...current, record: "rejected", recordNote: result.reasons[current.id] } : current);
      for (const item of result.dropped) {
        failureOutcome.current.dropped.set(item.id, item.reason);
        // Nobody may be looking at the failure this belonged to any more; the reason at least stays in the console.
        console.warn(`比對失敗紀錄 ${item.id.slice(0, 8)} 沒有送進後台，已放棄：${item.reason}`);
      }
      return result;
    }).catch(() => null);
    failureFlush.current = next;
    return next;
  }, [failureSink]);
  useEffect(() => {
    if (!canRecordFailures) return;
    const send = () => void flushFailures(accountId);
    send();
    window.addEventListener("online", send);
    return () => window.removeEventListener("online", send);
  }, [accountId, canRecordFailures, flushFailures]);
  const reportFailure = async (job: string, message: string, currentEpoch: number) => {
    const files = jobFiles.current, reason = summarizeEngineError(message).reason, bom = /\bBOM\b|csv/i.test(reason);
    const found: InputFilePreview[] = [];
    const look = async () => {
      const named = filesNamedIn(reason, files);
      const targets = named.length ? named : /new-line character seen in unquoted field|line contains NUL|csv\.Error/.test(message) ? files.filter(file => file.bytes && /\.csv$/i.test(file.path)).slice(0, 2) : [];
      for (const file of targets) {
        if (!file.bytes) continue;
        try {
          const bytes = await inputPrefix(file.bytes, file.size <= FAILURE_SHEET_LIMIT ? file.size : 64 * 1024);
          let preview = previewInputFile(bytes, file, bom);
          if (preview.spreadsheet && file.size <= FAILURE_SHEET_LIMIT) {
            const XLSX = await import("xlsx");
            // Only the first sheet and its first rows: the engine reads the first sheet, and the header is at its top.
            const book = XLSX.read(bytes, { type: "array", sheets: 0, sheetRows: 80 }), sheet = book.Sheets[book.SheetNames[0]];
            // From A1, empty top rows and columns included: the engine counts rows from the top of the sheet, not from
            // where the used cells begin.
            const used = sheet?.["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
            const rows = used ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "", blankrows: true, range: { s: { r: 0, c: 0 }, e: used.e } }) : [];
            preview = previewSheetRows(rows, preview, bom);
          }
          found.push(preview);
        } catch { /* The record is still worth having without the file's first lines. */ }
      }
    };
    await Promise.race([look(), new Promise<void>(resolve => setTimeout(resolve, FAILURE_PREVIEW_MS))]);
    if (currentEpoch !== epoch.current) return;
    const previews = settlePreviews([...found]);
    const log = failureLogFor(job, message, files, previews);
    const id = crypto.randomUUID();
    if (!canRecordFailures) { setFailure({ id, log, record: "off" }); return; }
    setFailure({ id, log, record: "sending" });
    sendFailureLog(id, log, (state, recordNote) => setFailure(current => current?.id === id ? { ...current, record: state, recordNote } : current));
  };
  const failureLogFor = (job: string, message: string, files: ReadonlyArray<{ side: string; path: string; size: number }>, previews: InputFilePreview[]) =>
    buildFailureLog({ job, message, at: new Date(), engine: engine.mode === "server" ? `伺服器 ${engineHost(engine.url)}` : "這台電腦的瀏覽器", projectName: feedbackProjectName,
      labels: mode === "single" ? `單板 ${names.b}` : `A=${names.a} → B=${names.b}`, files: files.map(({ side, path, size }) => ({ side, path, size })), previews });
  const sendFailureLog = (id: string, log: FailureLog, settle: (state: ComparisonFailureState["record"], recordNote?: string) => void = () => {}) => {
    const single = mode === "single", text = (value: string, limit: number) => clipLogText(cleanLogText(value).trim(), limit, "");
    const record: FailureRecord = { id, reporterId: accountId, title: log.title, description: log.description, tab: feedbackTab, projectName: text(feedbackProjectName, 120),
      context: { browser: text(navigator.userAgent, 400), width: window.innerWidth, height: window.innerHeight, revisionA: text(single ? "" : names.a, 80), revisionB: text(names.b, 80) }, at: Date.now(), tries: 0 };
    const store = localStore();
    // Kept on this computer first, so a closed tab or a dropped connection does not lose it.
    if (store && queueFailureRecord(store, record)) void flushFailures(accountId).then(result => {
      // Asked of everything this page load has sent: a flush that was already running may have taken this record along.
      const { sent, dropped } = failureOutcome.current;
      if (sent.has(id)) settle("saved");
      else if (dropped.has(id)) settle("rejected", dropped.get(id));
      else settle("queued", result?.reasons[id]);
    });
    else void sendFailureRecord(failureSink, record).then(() => settle("saved"), caught => settle("rejected", caught instanceof Error ? caught.message : String(caught)));
  };
  const stillCheckingInput = () => jobStage.current === "input";
  /** `job` names what is being done (「比對」…); a job without a name only records an engine crash, not a message meant for the user. */
  const runJob = async <T,>(work: () => Promise<T>, job = ""): Promise<T | undefined> => {
    if (busyRef.current) return undefined;
    const currentEpoch = epoch.current;
    busyRef.current = true; setBusy(true); setError(""); setFailure(null); setNotice(null); setProgress("準備處理資料…");
    jobFiles.current = []; jobStage.current = "work";
    try { const result = await work(); return currentEpoch === epoch.current ? result : undefined; }
    catch (error) {
      if (currentEpoch !== epoch.current) return undefined;
      const message = error instanceof Error ? error.message : String(error);
      if (message === "已取消執行") setNotice({ tone: "info", message: job === "比對" || job === "單板檢查" ? "已取消執行，已保留選取的檔案。確認來源後可以再次開始。" : message });
      else if (stillCheckingInput() || !shouldRecordFailure(message) || !(job || summarizeEngineError(message).traceback)) setError(message);
      else { setProgress("正在整理失敗紀錄…"); await reportFailure(job || "位址庫", message, currentEpoch).catch(() => { if (currentEpoch === epoch.current) setError(message); }); }
      return undefined;
    }
    finally { jobFiles.current = []; if (currentEpoch === epoch.current) { busyRef.current = false; setBusy(false); setProgress(""); } }
  };
  const showProgress = (message: string, detail?: RunProgress) => setProgress(detail ?? message);
  const rememberSession = (next: ComparisonSession) => {
    const listed = runListItem(next);
    setSessions(current => [...current.filter(item => item.id !== next.id), listed].sort(byCheckTime));
  };
  const persist = async (next: ComparisonSession, token: ReturnType<typeof scope.capture>, importing = false, previous?: ComparisonSession) => {
    scope.assertCurrent(token);
    const selectedId = sessionRef.current?.id;
    const saved = await saveSession(token.accountId, next, importing ? undefined : (_, source) => {
      scope.assertCurrent(token);
      const prior = source ?? previous;
      if (next.result.engine051 && next.result.mode !== "single") {
        const prepared = prepareReview(next, prior, sessions.some(item => boardCandidate(item, next)));
        return prepared.reviewState?.pending ? prepared : preserveCompleteResult(prepared, prior);
      }
      return prior ? preserveCompleteResult({ ...next, replies: relinkReplies(prior.replies, next.result.replyAliases), history: prior.history, lastReviewKey: prior.lastReviewKey }, prior) : next;
    }, { newRun: true, syncRun: !importing && archiveRuns });
    scope.assertCurrent(token);
    if (sessionRef.current?.id === selectedId) setCurrent(saved);
    rememberSession(saved);
    return saved;
  };
  const readOption = (file: File) => readEngineFile(file, file.name);
  const activeB = mode === "single" ? singleInput : b;
  const aChoices = useMemo(() => revisionChoices(a), [a]);
  const bChoices = useMemo(() => optional.i2cDeclared
    ? { ...revisionChoices(activeB), i2c_declared: "" } : revisionChoices(activeB), [activeB, optional.i2cDeclared]);
  const aBasis = revisionBasis(inspectRevision(a.files), aChoices);
  const bBasis = revisionBasis(inspectRevision(activeB.files), bChoices);
  const dsnRun = mode === "compare" && (aBasis === "dsn" || bBasis === "dsn");
  const inputErrors = useMemo(() => {
    const problems = (value: RevisionInput, choices: RevisionInput["selected"], side: string) => {
      const inventory = inspectRevision(value.files);
      const fullSideDsn = dsnRun && revisionBasis(inventory, choices) === "netlist" && chosenFile(inventory, "dsn", choices);
      const noDsn = !chosenFile(inventory, "dsn", choices);
      // Neither a Netlist nor a DSN yet: one line that names both ways forward, not one line per missing file.
      const noNetlist = !NETLIST_ROLES.some(role => inventory.roles[role].length);
      const bare = mode === "compare" && noDsn && noNetlist;
      // A single board with a DSN and no Netlist: the same, one line that says where a DSN can be used.
      const dsnOnlyBoard = mode === "single" && noNetlist && !noDsn;
      const required = bare || dsnOnlyBoard ? [] : mode === "single" ? NETLIST_ROLES : fullSideDsn ? NETLIST_ROLES.concat("dsn") : undefined;
      const errors = validateRevision(inventory, choices, required, engine.mode === "server" && !value.classification);
      if (dsnOnlyBoard) errors.unshift("單板檢查要 Netlist 三份才能畫 Power Tree、I²C Map 和審查控制訊號；只有 DSN 時請改用「A／B 版本比對」");
      if (dsnRun && noDsn) errors.unshift("另一版只有 DSN，這一版也要放 DSN 設計原檔才能比；或補上另一版的 Netlist 三份");
      else if (bare) errors.unshift("還沒放 Netlist 三份（pstxnet、pstxprt、pstchip）；沒有 Netlist 時，放 DSN 設計原檔也可以只比零件與屬性");
      if (value.classifying || engine.mode === "browser" && value.files.length && !value.classification && !value.classificationError) errors.push("正在依桌面版規則選檔，請等候選檔完成。");
      else if (engine.mode === "browser" && value.classificationError) errors.push(value.classificationError);
      return errors.map(message => `${side}：${message}`);
    };
    const errorsB = problems(activeB, bChoices, mode === "single" ? "單板" : "B");
    return mode === "single" ? errorsB : [...problems(a, aChoices, "A"), ...errorsB];
  }, [a, aChoices, activeB, bChoices, dsnRun, engine.mode, mode]);
  // Same label rules start() enforces, surfaced before the click so the hint
  // never says the run is ready when it will fail.
  const labelError = names.error;
  const rules = useComparisonRules(runtimeRef.current, optional.config, filters.tab === "compare" && (!session || editing) && mode === "compare" && !restoring);
  const ruleBlocker = mode === "compare" ? rules.blocker : "";
  const blockers = [...inputErrors, labelError, ruleBlocker].filter(Boolean);
  // The setup bar is a checklist: each step shows its own state and the first open one is the next action.
  const slotProgress = useMemo(() => ({ a: revisionProgress(a), b: revisionProgress(b), single: revisionProgress(singleInput, NETLIST_ROLES) }), [a, b, singleInput]);
  const sideSteps = (mode === "single"
    ? [{ key: "single", side: "B", label: "單板資料", folder: "這張板子的資料夾", prefix: "單板：", files: singleInput.files.length, ...slotProgress.single }]
    : [{ key: "a", side: "A", label: "舊版 A", folder: "舊版 A 的資料夾", prefix: "A：", files: a.files.length, ...slotProgress.a }, { key: "b", side: "B", label: "新版 B", folder: "新版 B 的資料夾", prefix: "B：", files: b.files.length, ...slotProgress.b }]
  ).map((step, index) => {
    const errors = inputErrors.filter(message => message.startsWith(step.prefix)).map(message => message.slice(step.prefix.length));
    return { ...step, dsn: mode === "compare" && (step.key === "a" ? aBasis : bBasis) === "dsn", no: index + 1, errors, done: errors.length === 0 && (step.ready === step.total || engine.mode === "server") };
  });
  const openSide = sideSteps.find(step => !step.done);
  const nextStep = openSide?.key ?? (labelError ? "label" : "run");
  const runTitle = busy ? "處理中" : !canEdit ? "唯讀" : ruleBlocker ? "請確認設定組" : nextStep === "run" ? "資料已齊" : "下一步";
  const runHint = busy ? "正在解析工程資料" : !canEdit ? "這個帳號只能檢視，不能執行比對"
    : ruleBlocker || labelError ? ruleBlocker || labelError
    : openSide ? (openSide.files ? `${openSide.label}：${openSide.errors[0] ?? "還有檔案沒放齊"}${openSide.errors.length > 1 ? `，還有 ${openSide.errors.length - 1} 項` : ""}` : `把${openSide.folder}拖到檔案表，或逐份選擇檔案`)
    : engine.mode === "server" && (!activeB.classification || mode === "compare" && !a.classification) ? "開始後會將候選檔送到設定的伺服器自動選檔，並保留手動選擇。"
    : dsnRun ? "只比零件與屬性" : mode === "single" ? "可開始單板檢查" : "可開始比對";
  // Picking one folder for both sides compares a board with itself; say so before the run instead of after.
  const identical = useMemo(() => mode === "compare" && a.files.length > 0 && b.files.length > 0 && sameRevisionSources(a, b), [a, b, mode]);
  // 開始比對 is never a dead grey button for missing input: pressing it says what is missing and goes there.
  const [blockedMessage, setBlockedMessage] = useState("");
  const blockerText = blockers.join("；");
  useEffect(() => { setBlockedMessage(""); }, [blockerText]);
  const focusPanel = (side: string) => {
    const panel = workspace.current?.querySelector<HTMLElement>(`.comparison-input-panel[data-side="${side}"]`);
    panel?.scrollIntoView({ block: "nearest" });
    panel?.querySelector<HTMLElement>(".comparison-folder-action")?.focus({ preventScroll: true });
  };
  // A file dropped beside a panel would otherwise make the browser open it and throw away everything picked so far.
  const guardFileDrag = (event: DragEvent<HTMLElement>) => {
    if (!isFileDrag(event.dataTransfer) || event.defaultPrevented) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  };
  type MixedSources = { paths: string[]; filesA: File[]; filesB: File[] };
  const [mixedSources, setMixedSources] = useState<MixedSources | null>(null);
  // Consent is for one pending job only. Replacing even a same-named File, a SKU or the active profile invalidates it.
  const dnpSource = useMemo(() => ({
    accountId, canEdit, mode, aFiles: a.files, bFiles: b.files, selectedA: a.selected, selectedB: b.selected,
    config: optional.config, profile: rules.editorProfile,
  }), [accountId, canEdit, mode, a.files, b.files, a.selected, b.selected, optional.config, rules.editorProfile]);
  const dnpInputs = useMemo(() => ({ source: dnpSource, skuA: skuSides.A?.send, skuB: skuSides.B?.send }),
    [dnpSource, skuSides.A?.send, skuSides.B?.send]);
  const latestDnpInputs = useRef(dnpInputs);
  latestDnpInputs.current = dnpInputs;
  const [dnpPrompt, setDnpPrompt] = useState<{ inputs: typeof dnpInputs; warnings: DnpWarning[]; resolve: (ok: boolean) => void }>();
  useEffect(() => {
    if (dnpPrompt && dnpPrompt.inputs !== dnpInputs) setDnpPrompt(undefined);
    return () => dnpPrompt?.resolve(false);
  }, [dnpPrompt, dnpInputs]);
  const explainBlocked = () => {
    // One short line that fits a phone; the full reasons stay in the hover text and on each side's step.
    const brief = (text: string) => text.startsWith("還沒放 Netlist 三份") ? "還沒放 Netlist 三份（沒有 Netlist 可只放 DSN）" : text;
    const open = sideSteps.filter(step => !step.done).map(step => ({ label: step.label, why: brief(step.errors[0] ?? "還有檔案沒放齊") + (step.errors.length > 1 ? `，還有 ${step.errors.length - 1} 項` : "") }));
    const sides = open.length > 1 && open.every(step => step.why === open[0].why) ? `${open.map(step => step.label).join("、")}：${open[0].why}` : open.map(step => `${step.label}：${step.why}`).join("；");
    setBlockedMessage("還不能開始。" + ([sides, labelError, ruleBlocker].filter(Boolean).join("；") || blockerText));
    const side = inputErrors[0]?.startsWith("A：") ? "A" : inputErrors.length ? "B" : openSide?.side;
    if (side) focusPanel(side);
  };
  const start = async (confirmed?: MixedSources) => {
    if (busyRef.current || ruleBlocker) return;
    const currentEpoch = epoch.current;
    await runJob(async () => {
      jobStage.current = "input";
      const token = scope.capture();
      const runtime = runtimeRef.current;
      const generation = runtime.generation;
      const checkSource = () => {
        scope.assertCurrent(token);
        if (runtime !== runtimeRef.current || runtime.generation !== generation) throw new Error("已取消執行，請確認目前來源再開始。");
      };
      const name = names.name;
      if (names.error) throw new Error(names.error);
      if (inputErrors.length) throw new Error(inputErrors.join("\n"));
      const selectedSource = async (value: RevisionInput, setValue: typeof setA, side: string) => {
        if (engine.mode !== "server" || value.classification) return value;
        showProgress(`正在依桌面版規則選擇${side}的工程檔…`);
        try {
          const classification = await classifyRevision(runtime, value.files);
          checkSource();
          setValue(latest => latest.files === value.files ? { ...latest, classification, classificationError: undefined } : latest);
          return { ...value, classification };
        } catch (error) { throw new Error(`${side}：${error instanceof Error ? error.message : String(error)}`); }
      };
      const runAChoices = mode === "single" ? {} : revisionChoices(await selectedSource(a, setA, "A"));
      const runBChoices = revisionChoices(await selectedSource(activeB, mode === "single" ? setSingleInput : setB, mode === "single" ? "單板" : "B"));
      const selectedB = optional.i2cDeclared ? { ...runBChoices, i2c_declared: "" } : runBChoices;
      checkSource();
      const useDsn = mode === "compare" && (revisionBasis(inspectRevision(a.files), runAChoices) === "dsn" || revisionBasis(inspectRevision(activeB.files), selectedB) === "dsn");
      const mixedPaths = useDsn ? [] : [
        ...(mode === "compare" ? mixedCompletePaths(a.files, runAChoices).map(path => "A · " + path) : []),
        ...mixedCompletePaths(activeB.files, selectedB).map(path => (mode === "single" ? "單板" : "B") + " · " + path),
      ];
      if (mixedPaths.length && (confirmed?.filesA !== a.files || confirmed.filesB !== activeB.files || confirmed.paths.join("\n") !== mixedPaths.join("\n"))) {
        setMixedSources({ paths: mixedPaths, filesA: a.files, filesB: activeB.files });
        return;
      }
      // Bound the entire worker payload before reading any large file buffers.
      if (datasheets.length) mergeDatasheetFiles([], datasheets);
      const chosenOptions = applicableOptions.flatMap(({ key }) => {
        const file = optional[key];
        return file ? [{ key, file }] : [];
      });
      const runFiles = [...(mode === "single" ? [] : selectedRevisionFiles(inspectRevision(a.files), runAChoices)), ...selectedRevisionFiles(inspectRevision(activeB.files), selectedB, mode === "single" ? NETLIST_ROLES : undefined), ...chosenOptions.map(option => option.file), ...datasheets];
      checkRunFiles(runFiles);
      const [aFiles, bFiles] = await Promise.all([mode === "single" ? Promise.resolve([]) : readRevision(inspectRevision(a.files), runAChoices), readRevision(inspectRevision(activeB.files), selectedB, mode === "single" ? NETLIST_ROLES : undefined)]);
      await checkSchematicPdf(aFiles, "A");
      await checkSchematicPdf(bFiles, mode === "single" ? "單板" : "B");
      jobFiles.current = [...aFiles.map(file => ({ side: "A", path: file.path, size: inputSize(file.bytes), bytes: file.bytes })), ...bFiles.map(file => ({ side: mode === "single" ? "單板" : "B", path: file.path, size: inputSize(file.bytes), bytes: file.bytes })),
        ...chosenOptions.map(({ file }) => ({ side: "選用", path: file.name, size: file.size })), ...datasheets.map(file => ({ side: "Datasheet", path: filePath(file), size: file.size }))];
      const options: Record<string, unknown> = { library: libraryYaml || "devices: []\n", ...(mode === "compare" ? rules.options : {}) };
      for (const { key, file } of chosenOptions) options[key] = await readOption(file);
      options.datasheets = await Promise.all(datasheets.map(file => readEngineFile(file, filePath(file))));
      scope.assertCurrent(token);
      checkSource();
      // Automatic reruns may restore a remembered SKU while reading the files. Freeze that choice for both requests.
      const inputs = latestDnpInputs.current;
      const skuA = mode === "single" ? undefined : inputs.skuA;
      const skuB = mode === "single" ? skuSides.single?.send ?? null : inputs.skuB;
      if (mode === "compare" && rules.customDnp) {
        if (inputs.source !== dnpSource) throw new Error("來源或上件設定已變更，請核對後重新開始。");
        showProgress("正在核對 A、B 版的不上件數量…");
        const warnings = await dnpWarnings(runtime, [
          { side: "A", label: names.a, files: a.files, selected: runAChoices, inputs: aFiles, choice: skuA },
          { side: "B", label: names.b, files: b.files, selected: selectedB, inputs: bFiles, choice: skuB ?? undefined },
        ], useDsn, rules.options, optional.config);
        checkSource();
        if (latestDnpInputs.current !== inputs) throw new Error("來源或上件設定已變更，請核對後重新開始。");
        if (warnings.length) {
          const agreed = await new Promise<boolean>(resolve => setDnpPrompt({ inputs, warnings, resolve }));
          if (!agreed || latestDnpInputs.current !== inputs) return;
          checkSource();
        }
      }
      const startTime = Date.now();
      setStarted(startTime);
      // From here on a message is a failure of the job, not a prompt about what was picked.
      jobStage.current = "work";
      await mutations.settled();
      const old = sessions.find(item => item.projectName === name && (item.result.mode === "single") === (mode === "single")
        && item.result.meta.a.label === names.a && item.result.meta.b.label === names.b);
      checkSource();
      const pickedSource = { a: selectedNetlistFolder(aFiles, useDsn), b: selectedNetlistFolder(bFiles, useDsn) };
      const previous = changedRunSources(old?.result.source, pickedSource).length ? undefined : old;
      if (mode === "compare" && rules.skipFile) rules.skipNext(false);
      const result = await runtimeRef.current.request<ComparisonResult>(mode === "single" ? "single" : "run", { structuredProgress: true, a: aFiles, b: bFiles, aLabel: names.a, bLabel: names.b, options, ...(skuA !== undefined && { skuA }), ...(skuB !== undefined && { skuB }) }, showProgress);
      checkSource();
      await mutations.settled();
      checkSource();
      // Keep the new output available for a backup even if local storage is unavailable.
      // The write transaction merges the latest stored replies before committing the run.
      const sameLabels = sessions.find(item => (item.result.mode === "single") === (mode === "single")
        && item.result.meta.a.label === names.a && item.result.meta.b.label === names.b && item.result.source);
      result.warnings = [...new Set([...result.warnings, ...changedRunSources(sameLabels?.result.source, result.source)])];
      const id = newRunId(name, names.a, names.b);
      const next: ComparisonSession = { version: 1, projectName: name, id, result, replies: relinkReplies(previous?.replies ?? {}, result.replyAliases), history: [...(previous?.history ?? [])], ...(previous?.lastReviewKey ? { lastReviewKey: previous.lastReviewKey } : {}), savedAt: new Date().toISOString(), ...(libraryYaml.length <= 2 * 1024 * 1024 && new TextEncoder().encode(libraryYaml).length <= 2 * 1024 * 1024 ? { libraryYaml } : {}) };
      // A full local quota or the ZIP limit must not prevent a private archive.
      const saveWithoutLocalCopy = async (item: ComparisonSession) => {
        if (!archiveRuns) return "";
        checkSource();
        let detailsSaved = false;
        try {
          showProgress("本機無法完整儲存，正在保留雲端紀錄…");
          await saveArchivedRun(token.accountId, item, () => { detailsSaved = true; });
          return `私人雲端已存，編號 ${runToken(item.id)}。`;
        } catch {
          return detailsSaved ? `雲端只存了明細，編號 ${runToken(item.id)}。請另存報表。` : "雲端也未能完成儲存。";
        }
      };
      try { await ensureBackupCapacity(next); }
      catch (error) {
        const archived = await saveWithoutLocalCopy(next);
        throw new Error(`這份結果無法完整保存。${error instanceof Error ? error.message : String(error)}。原有結果已保留。${archived}`);
      }
      checkSource();
      try {
        const saved = await persist(next, token, false, old);
        generatedOnPage.set(runIdentity(token.accountId, saved.id), result.meta.generated);
        void history.remember(saved, { a, b: activeB, optional, datasheets }, runAChoices, selectedB)
          .catch(() => { if (currentEpoch === epoch.current) setError("結果已保存，但無法記住這次選檔。"); });
        selectRun(saved.id);
        if (saved.id !== next.id) setProjectName(saved.projectName);
        setLibraryEntries(result.library); setReportRuns(count => count + 1);
        setChartSide("b");
        setEditing(false); setDuration(Math.round((Date.now() - startTime) / 1000));
        update("tab", "compare");
        const waiting = result.ctrlPull?.tables.warn.length;
        const message = `${mode === "single" ? "單板檢查完成" : "比對完成"}，本機已存 · 編號 ${runToken(saved.id)}${archiveRuns ? " · 可在上方查看雲端進度" : ""}${waiting ? `。控制訊號 PU／PD 有 ${waiting} 筆待確認，在「控制訊號」分頁` : ""}`;
        if (saved.result.partial) {
          const reason = saved.result.warnings.find(message => message.includes("無法標註") && !message.startsWith("A 版"))
            ?? saved.result.warnings.find(message => message.includes("無法標註"))
            ?? saved.result.warnings.at(-1) ?? "部分報表未產生。";
          const destination = saved.id === next.id ? `已儲存「${saved.projectName}」的可用報表。`
            : `原有的「${name}」已保留，本次可用的報表另存為「${saved.projectName}」。`;
          // A drawing that could not be annotated is recorded like a failed run, so the cause can be looked up later.
          const recorded = canRecordFailures && reason.includes("無法標註");
          if (recorded) sendFailureLog(crypto.randomUUID(), failureLogFor("線路圖標註", reason, jobFiles.current, []));
          const sentence = /[。！？]$/.test(reason) ? reason : `${reason}。`;
          setNotice({ tone: "info", message: `本次輸出未完整。${sentence}${destination}${recorded ? "這次的原因也記到後台的失敗紀錄。" : ""}` });
        } else {
          if (mode !== "single" || !saved.result.source) setNotice({ tone: "success", message, shownInToast: compact });
          if (compact) toast.success(message);
        }
        return saved;
      }
      catch (error) {
        scope.assertCurrent(token);
        const available = next.result.engine051 ? prepareReview(next, old, sessions.some(item => boardCandidate(item, next))) : preserveCompleteResult(next, old);
        setCurrent(available); selectRun(available.id); setEditing(false); setDuration(undefined); update("tab", "compare"); setLibraryEntries(result.library); setReportRuns(count => count + 1);
        const archived = await saveWithoutLocalCopy(available);
        throw new Error(`結果已產生，但本機儲存失敗。${archived}請立即匯出備份。${error instanceof Error ? error.message : String(error)}`);
      }
    }, mode === "single" ? "單板檢查" : "比對");
    if (currentEpoch === epoch.current) setStarted(null);
  };
  const mutateCurrent = async (change: (current: ComparisonSession, source?: ComparisonSession) => ComparisonSession, sourceId?: string) => {
    const token = scope.capture();
    if (!session) throw new Error("找不到目前比對");
    return mutations.write(async () => {
      scope.assertCurrent(token);
      let cells = 0;
      let conflict: ReviewConflict | undefined;
      const stored = await saveSession(token.accountId, session, (latest, source) => {
        scope.assertCurrent(token);
        if (reviewRun(latest) !== reviewRun(session)) throw new Error("比對已更新，請先複製草稿再重新整理。");
        let next: ComparisonSession;
        try { next = change(latest, source); }
        catch (error) {
          if (!(error instanceof ReviewConflict)) throw error;
          conflict = error;
          return latest;
        }
        cells = next.history.length - latest.history.length;
        return next;
      }, sourceId);
      scope.assertCurrent(token);
      // Keep the mounted PDF and its last visible page when only review data changed.
      const next = stored.result.meta.generated === session.result.meta.generated ? { ...stored, result: session.result } : stored;
      if (sessionRef.current?.id === next.id) setCurrent(next);
      rememberSession(next);
      if (conflict) throw conflict;
      return cells;
    });
  };
  const saveReplies = (patches: ReplyPatches, base?: ReviewBase, via?: string) => mutateCurrent(current =>
    saveLiveReview(current, displayed!, latest =>
      checkedReview(latest, displayed!, patches, base ?? reviewVersions(displayed!, Object.keys(patches)), via)));
  const decideReview = (from?: ComparisonSession) => mutateCurrent((current, source) =>
    resolveReview(current, session!, from, source), from?.id);
  // Every write stores the whole result again, so the place is written once the user stays on an item.
  const rememberTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(rememberTimer.current), []);
  const rememberReview = (key: string) => new Promise<void>((resolve, reject) => {
    const id = sessionRef.current?.id;
    clearTimeout(rememberTimer.current);
    rememberTimer.current = setTimeout(() => {
      if (sessionRef.current?.id !== id) resolve();
      else storeReviewPlace(key).then(resolve, reject);
    }, 600);
  });
  const storeReviewPlace = async (key: string) => { await mutateCurrent(current => current.lastReviewKey === key || !allRows(current.result).some(row => row.key === key) ? current : { ...current, lastReviewKey: key }); };
  const snapshotForDownload = async (selected: ComparisonSession) => {
    const generation = epoch.current;
    await mutations.settled();
    let stored: ComparisonSession | undefined;
    let readError: unknown;
    try { stored = await readSession(accountId, selected.id); }
    catch (error) { readError = error; }
    if (generation !== epoch.current || sessionRef.current?.id !== selected.id) throw new Error("已切換比對，請重新選擇要下載的結果。");
    const current = sessionRef.current;
    if (stored && reviewRun(stored) !== reviewRun(current)) throw new Error("比對已更新，請重新整理再匯出。");
    const snapshot = stored ? { ...stored, result: current.result } : current;
    return { snapshot, readError };
  };
  const tracker = async (current: ComparisonSession) => {
    const template = current.result.artifacts.find(artifact => artifact.key === "xlsx");
    if (!template) throw new Error("這份結果沒有 Excel 範本，請重新執行比對");
    if (rules.loading || rules.error) throw new Error(rules.error || "正在讀取設定組，請稍後再下載。");
    const info = current.result.engine051;
    // The current set and the rows the compare itself held back go along: the copy marks the rows today's settings take off the
    // list (欄「目前設定適用」), as the desktop's download does and as the review list of this page shows them, also for a result
    // of an earlier engine. An engine from before this ignores the three extra fields.
    const file = info?.ruleFile;
    const historical = !!file?.catalog || !!rules.activeFile;
    const ruleProfile = historical ? (await rules.request<RuleEvaluation>({ action: "evaluate",
      profile: rules.editorProfile, catalog: file?.catalog ?? [], tunes: file?.tunes ?? [] })).appliedProfile : rules.profile;
    if (ruleProfile === undefined || (!historical && rules.blocker)) throw new Error(rules.blocker || "無法核對比對當時的規則，請確認引擎版本。");
    const selected = selectLiveSession(current, ruleProfile);
    const follow = { ruleProfile, isAdmin: rules.isAdmin, heldRows: current.result.heldRows ?? [], earlierReplies: earlierReplies(selected) };
    const levels = { switches: rules.switches, engine051: info, generated: current.result.meta.generated, ...follow };
    return runtimeRef.current.request<Artifact>("tracker", { template: template.bytes, ...levels, replies: selected.replies, ...previousReplyContext(selected), rows: current.result.rows, aLabel: current.result.meta.a.label, bLabel: current.result.meta.b.label }, showProgress);
  };
  const exportSession = async () => {
    const current = sessionRef.current;
    if (!current) return;
    await runJob(async () => {
      const { snapshot, readError } = await snapshotForDownload(current);
      downloadLocal(await exportBackup(snapshot), `${snapshot.projectName}_${snapshot.result.meta.a.label}_vs_${snapshot.result.meta.b.label}.autocheck.zip`, "application/zip");
      const exported = readError ? "本機儲存暫時無法讀取。已匯出目前畫面載入的比對結果、回覆與報表。" : "備份已匯出，包含比對結果、審查回覆與原始報表";
      // The backup is never rewritten; an older result that recorded its source folders only gets a reminder.
      setNotice(recordedSourcePaths(snapshot) ? { tone: "info", message: `${exported.replace(/。?$/, "。")}${SOURCE_PATH_REMINDER}` }
        : { tone: readError ? "info" : "success", message: exported });
      return true;
    }, "匯出備份");
  };
  const showSession = useCallback((entry: RunListItem) => {
    const activate = (current: ComparisonSession) => {
      runtimeRef.current.cancel();
      clearRevisionSources();
      setEditing(false); setDuration(undefined); setFailure(null); setError(""); setCurrent(current); setMode(current.result.mode === "single" ? "single" : "compare");
      setSingleLabel(current.result.mode === "single" ? current.result.meta.b.label : ""); setChartSide(initialChartSide(current, requestedTab.current));
      setProjectName(current.projectName); setALabel(current.result.meta.a.label); setBLabel(current.result.meta.b.label);
      setLibraryEntries(current.result.library); setNotice(null);
    };
    if (!entry.deferredReports) { opening.current = ""; activate(entry); return; }
    if (opening.current === entry.id) return;
    const generation = epoch.current;
    opening.current = entry.id;
    busyRef.current = true; setBusy(true); setProgress("正在開啟這次的報表…");
    void readSession(accountId, entry.id).then(current => {
      if (generation !== epoch.current) return;
      if (!current) throw new Error("找不到這次的報表。");
      activate(current);
    }).catch(() => {
      if (generation === epoch.current) setError("讀取本機報表失敗，請重新開啟或查看私人雲端。");
    }).finally(() => {
      if (generation !== epoch.current) return;
      opening.current = ""; busyRef.current = false; setBusy(false); setProgress("");
    });
  }, [accountId, setCurrent, clearRevisionSources]);
  const chooseSession = (id: string) => {
    const current = sessions.find(item => item.id === id);
    if (current) { selectRun(id); showSession(current); }
  };
  useEffect(() => {
    // compareRun is a code of the result's id, never the id itself (it holds the comparison's name).
    if (busyRef.current) return;
    if (!restoring && !runId && sessionRef.current && ["review", "power", "i2c"].includes(filters.tab)) {
      const preferred = preferredSession([sessionRef.current, ...sessions], filters.tab);
      if (preferred && preferred.id !== sessionRef.current.id) showSession(preferred);
    }
    if (!restoring && runId && runId !== sessionRef.current?.result.bomLookup?.run_id && (!sessionRef.current || runId !== runToken(sessionRef.current.id))) {
      const requested = sessions.find(item => runToken(item.id) === runId || item.result.bomLookup?.run_id === runId);
      if (requested) showSession(requested);
      else if (latestChartTabs.includes(filters.tab) && sessions.length) {
        const latest = sessions[0];
        selectRun(latest.id);
        showSession(latest);
        setError("");
      }
      else if (sessionRef.current) {
        runtimeRef.current.cancel(); clearRevisionSources();
        setCurrent(null);
        setError("這個瀏覽器找不到連結中的比對。請從上方「開啟比對結果」查詢私人雲端，或匯入原備份。");
      }
    }
  }, [runId, sessions, showSession, restoring, setCurrent, clearRevisionSources, filters.tab, selectRun]);
  const importSession = async (file: File) => {
    await runJob(async () => {
      jobFiles.current = [{ side: "備份", path: file.name, size: file.size }];
      const token = scope.capture(); const restored = await importBackup(file); scope.assertCurrent(token);
      if (sessions.some(item => item.id === restored.id)) {
        const suffix = `（匯入 ${Date.now()}）`;
        restored.projectName = `${restored.projectName.slice(0, 120 - suffix.length)}${suffix}`;
        restored.id = newRunId(restored.projectName, restored.result.meta.a.label, restored.result.meta.b.label);
      }
      await persist(restored, token, true); selectRun(restored.id); showSession(restored); setNotice({ tone: "success", message: "備份已匯入；同名比對保留為另一份，原資料未被覆寫" }); return true;
    }, "匯入備份");
  };
  const saveUserLibrary = async (yaml: string, expected: string) => {
    const token = scope.capture();
    const outcome = await saveLibrary(token.accountId, yaml, expected);
    scope.assertCurrent(token);
    setLibraryYaml(outcome.saved === true ? yaml : outcome.currentYaml);
    return outcome;
  };
  const editorSession = restoredAccountId === accountId ? session : null;
  const liveReview = useLiveReview(editorSession, rules);
  const displayed = liveReview?.session ?? editorSession;
  const counts = useMemo(() => displayed ? reviewCounts(displayed) : null, [displayed]);
  const propertyBreakdown = useMemo(() => displayed?.result.scope?.kind === "dsn" ? dsnPropertyBreakdown(displayed.result.rows) : [], [displayed?.result]);
  const sourcePdfB = session && (session.result.hasSchematicPdfB ?? session.result.ctrlPull?.hasPdf);
  const schematic = session?.result.artifacts.find(artifact => artifact.key === "schematic");
  const chartPdfKey = chartSide === "a" && session?.result.mode !== "single" ? "schematic_a" : "schematic";
  const chartSchematic = session?.result.artifacts.find(artifact => artifact.key === chartPdfKey);
  const unmatchedReplies = useMemo(() => {
    const keys = new Set(session ? allRows(session.result).map(row => row.key) : []);
    return Object.keys(session?.replies ?? {}).filter(key => !keys.has(key));
  }, [session]);
  const chartResult = session?.result;
  const legacyPages = useMemo(() => chartPdfKey === "schematic_a" && chartSchematic
    ? legacyDiagramPages(chartResult?.artifacts.find(item => item.key === "annotations_a"), chartResult?.powerTreeA, chartResult?.i2cMapA)
    : undefined, [chartPdfKey, chartSchematic, chartResult]);
  const chartBanner = ((chartSide === "a" ? session?.result.powerTreeA : session?.result.powerTree)?.bom_check as { banner?: string } | undefined)?.banner;
  const downloadArtifact = (artifact: Artifact) => {
    if (artifact.key !== "xlsx") { downloadLocal(artifact.bytes, artifact.name, artifact.mime); return; }
    if (session) void runJob(async () => {
      const { snapshot, readError } = await snapshotForDownload(session);
      if (readError) throw readError;
      const updated = await tracker(snapshot);
      downloadLocal(updated.bytes, updated.name, updated.mime);
      return true;
    }, "下載 Excel 追蹤表");
  };
  const { model: bom, error: bomError } = useBomWorkspace(editorSession?.result, liveReview
    ? { ...rules, profile: liveReview.profile ?? null, loading: liveReview.loading, error: liveReview.error } : rules);
  const exportBom = bom ? () => void runJob(() => runtimeRef.current.request<Artifact>("bom_export", bom.payload, showProgress), "下載 BOM 對照 Excel")
    .then(file => { if (file) downloadLocal(file.bytes, file.name, file.mime); }) : undefined;
  const editorSource = diagramSource?.accountId === accountId && diagramSource.sessionId === editorSession?.id ? diagramSource : undefined;
  const editorInitialSource = useMemo(() => editorSource ? { kind: editorSource.kind, revision: editorSource.revision } : undefined, [editorSource]);
  const consumeDiagramSource = useCallback(() => setDiagramSource(current => current === editorSource ? null : current), [editorSource]);
  const captureDiagramPersistence = useCallback(() => { const token = scope.capture(); return () => scope.assertCurrent(token); }, [scope]);
  const editChart = (kind: "power" | "i2c") => {
    if (!canEdit || !accountId || !editorSession || busy) return;
    setDiagramSource({ accountId, sessionId: editorSession.id, kind, revision: editorSession.result.mode === "single" ? "b" : chartSide });
    update("tab", "diagram");
  };
  // The feedback API keeps its established tab contract; identify the newer
  // pages in its existing project context without changing the cloud format.
  const couponOpen = filters.tab === "coupon";
  const [couponAccount, setCouponAccount] = useState("");
  useEffect(() => {
    if (couponOpen || couponAccount !== accountId) setCouponAccount(couponOpen ? accountId : "");
  }, [accountId, couponAccount, couponOpen]);
  const feedbackPage = filters.tab in feedbackTabNames ? feedbackTabNames[filters.tab as keyof typeof feedbackTabNames] : "";
  const feedbackTab = feedbackPage ? "compare" : filters.tab as Exclude<typeof filters.tab, keyof typeof feedbackTabNames>;
  const feedbackProjectName = feedbackPage ? [names.name.slice(0, 117 - feedbackPage.length), feedbackPage].filter(Boolean).join(" · ") : names.name.slice(0, 120);
  const focusOptions = useRef(false);
  const setup = () => { setEditing(true); setNotice(null); update("tab", "compare"); };
  const startSingle = (source?: "a" | "b") => {
    if (source) {
      setSingleInput(source === "a" ? a : b);
      setSingleLabel(source === "a" ? sourceALabel : sourceBLabel);
    }
    setMode("single"); setup();
  };
  const newComparison = () => {
    selectRun(""); setCurrent(null); setMode("compare"); clearRevisionSources(); setSingleLabel("");
    setALabel("EVT"); setBLabel("DVT"); setProjectName(""); setError(""); setFailure(null); setDuration(undefined); setup();
  };
  const inSetup = filters.tab === "compare" && (!session || editing) && started === null;
  const repeatTarget = useMemo(() => sessions.filter(item => item.result.mode !== "single").sort(byCheckTime)[0], [sessions]);
  // Rule pool describes and re-runs the comparison that is open, or the latest one when none is.
  const ruleTarget = session && session.result.mode !== "single" ? session : repeatTarget;
  const history = useComparisonHistory({ rules, target: ruleTarget, inSetup, busy,
    waiting: engine.mode === "browser" && [a, activeB].some(v => v.files.length && !v.classification && !v.classificationError),
    blocked: !!inputErrors.length || !!labelError || !canEdit, start: () => void start(),
    message: message => setNotice({ tone: "info", message }),
    apply: (record, sources) => {
      setMode(record.mode); setProjectName(record.projectName ?? ""); setOptional(sources.optional); setDatasheets(sources.datasheets);
      if (record.mode === "single") { setSingleLabel(record.bLabel); setSingleInput(sources.b); }
      else { setALabel(record.aLabel); setBLabel(record.bLabel); setA(sources.a); setB(sources.b); }
      setup();
    },
  });
  const overview = filters.tab === "compare" && session && !editing && started === null;
  const navigate = (tab: typeof filters.tab) => {
    if (tab !== filters.tab) setNotice(null);
    update("tab", tab);
  };
  useEffect(() => {
    workspace.current?.querySelector(".ac-page")?.scrollTo(0, 0);
    if (inSetup && focusOptions.current) {
      focusOptions.current = false;
      const options = workspace.current?.querySelector<HTMLDetailsElement>(".comparison-optional");
      if (options) {
        options.open = true;
        options.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
        const page = options.closest(".ac-page");
        if (page) page.scrollTop += options.getBoundingClientRect().top - page.getBoundingClientRect().top - 8;
      }
    }
  }, [filters.tab, editing, started, session?.id, inSetup]);
  const reviewControlRow = (key: string) => { if (session) openReview("key", key, session.id); };
  const missingAddresses = useMemo(() => missingAddressSummary(session?.result), [session]);
  // Desktop ui_nav keeps the last single-board run's messages next to the drawing; here they come from the saved result.
  const singleMessages = session?.result.mode === "single" && session.result.source ? singleRunMessages(session.result) : undefined;
  // The DSN scope notice already shows the first input issue.
  const listedIssues = !session ? [] : session.result.scope?.kind === "dsn" ? session.result.inputIssues.slice(1) : session.result.inputIssues;
  const pdfFont = session ? pdfFontNotice(session.result) : undefined;
  const singleControlLink = session?.result.mode === "single" && <Button variant="outline"
    title="查看這張板子的控制訊號 PU／PD 檢查結果。" onClick={() => update("tab", "control")}>
    {session.result.ctrlPull ? `控制訊號 PU／PD · 待確認 ${session.result.ctrlPull.tables.warn.length} 筆` : "控制訊號 PU／PD · 查看檢查狀態"}
  </Button>;

  const chartSource = <div className="comparison-chart-source"><div>{session?.result.mode === "single" && <strong>單板 · {session.result.meta.b.label}</strong>}{session && !session.result.scope && session.result.mode !== "single" && <><Button variant={chartSide === "a" ? "secondary" : "outline"} aria-pressed={chartSide === "a"} title={`顯示舊版 A（${session.result.meta.a.label}）的圖`} onClick={() => setChartSide("a")}>A · {session.result.meta.a.label}</Button><Button variant={chartSide === "b" ? "secondary" : "outline"} aria-pressed={chartSide === "b"} title={`顯示新版 B（${session.result.meta.b.label}）的圖`} onClick={() => setChartSide("b")}>B · {session.result.meta.b.label}</Button></>}</div>
        <div>{singleControlLink}<Button variant="outline" disabled={!canEdit || busy} title="選擇一張板子來畫圖，並檢查控制訊號 PU／PD。" onClick={() => startSingle()}>只畫單板圖</Button>
        {sessions.some(item => item.result.mode === "single") && <select aria-label="最近畫過的板子" title="打開之前只畫單板圖的結果" value="" disabled={busy} onChange={event => chooseSession(event.target.value)}>
          <option disabled value="">最近畫過的板子</option>{sessions.filter(item => item.result.mode === "single").sort(byCheckTime).map(item => <option key={item.id} value={item.id}>{sessionTitle(item)}</option>)}
        </select>}</div>
      </div>;
  const runActions = <div className="comparison-run-actions" data-ready={canEdit && !busy && !ruleBlocker && nextStep === "run"}>
    <ol className="comparison-steps" aria-label="比對步驟">{sideSteps.map(step => <li key={step.key} data-state={step.done ? "done" : nextStep === step.key ? "next" : "todo"}><button type="button" title={step.done && step.dsn ? `${step.label} 只放了 DSN：會比零件與屬性` : step.done ? `${step.label} 的必要檔案已齊` : step.errors.join("；") || `前往${step.label}`} onClick={() => focusPanel(step.side)}><span className="comparison-step-no">{step.done ? <Check /> : step.no}</span><span>{step.label}</span><strong>{step.done ? (step.dsn ? "只用 DSN" : "已齊") : `${step.ready}／${step.total}`}</strong></button></li>)}</ol>
    <div className="comparison-run-status"><strong>{runTitle}</strong><p id="comparison-run-hint" role="status" data-blocked={!!blockedMessage || undefined} title={blockerText || runHint}>{blockedMessage || runHint}</p></div>
    <div className="comparison-project-name"><Label htmlFor="comparison-project">比對名稱（選填）</Label><Input id="comparison-project" placeholder={names.suggested} title="每次執行都會另存一筆結果，同名也不會覆蓋。" value={projectName} maxLength={120} disabled={!canEdit || busy} onChange={event => setProjectName(event.target.value)} />
      {canRecordFailures && canEdit && <label className="mt-1 flex cursor-pointer items-center gap-1 text-xs" title="新比對的明細、異常、版本、回覆及產生的 PDF 和 Excel 存到本站私人雲端。原始工程檔和舊紀錄不會加入。">
        <input type="checkbox" checked={archiveRuns} disabled={busy} onChange={event => {
          const enabled = event.target.checked;
          setArchiveChoice({ owner: accountId, enabled });
          try { localStore()?.setItem(archivePreference, enabled ? "on" : "off"); } catch { /* applies to this page */ }
        }} />私人雲端保存結果與 PDF、Excel
      </label>}
    </div>
    <div className="ac-settings"><span title={engine.mode === "server" ? "檔案會送到設定的比對伺服器處理" : "檔案只在這台電腦的瀏覽器裡處理，不會上傳"}>{engine.mode === "server" ? "伺服器處理 · " + engineHost(engine.url) : "本機處理"}</span>
      {mode === "compare" && <><Button variant="ghost" title={PROFILE_HINT} onClick={() => navigate("rules")}>規則：{rules.name}{rules.dirty && "（未儲存）"} · 變更</Button>
        <span title={OPTIONS_LINE_HINT}><PowerLine options={rules.profile?.options} /> · 測試點{rules.switches.tp_review ? "列入" : "收起一般提醒"} · Coupon {rules.switches.coupon_review ? "列入" : "收起一般提醒"}</span>
        {rules.activeFile && <><span>規則檔 {rules.activeFile.version} · {rules.activeFile.rules} 條</span>
          <label className="rf-skip" title="只跳過這一次，下次比對會自動帶回規則檔">
          <input type="checkbox" checked={rules.skipFile} disabled={busy || !canEdit} onChange={e => rules.skipNext(e.target.checked)} />
          這次不帶規則檔</label></>}
        {!!rules.waitingFor?.length && <Button variant="ghost" className="rp-confirm" onClick={() => navigate("rules")}>
          有 {rules.waitingFor.length} 項變更待確認，仍保留原檢查</Button>}</>}</div>
    <Button size="lg" variant={blockers.length && !busy ? "outline" : "default"} data-blocked={blockers.length > 0 || undefined} title={!canEdit ? "這個帳號只能檢視，不能執行比對" : busy ? "正在處理，完成或取消後才能再開始" : blockers.length ? "還缺：" + blockerText : dsnRun ? "以兩版 DSN 比對零件增減與屬性變更。" : "依照本次選取的工程檔執行檢查。"} data-testid="comparison-run" aria-describedby="comparison-run-hint" pending={busy} disabled={!canEdit} onClick={() => { if (blockers.length) explainBlocked(); else void start(); }}>{!busy && <Play aria-hidden="true" />}{busy ? "處理中…" : mode === "single" ? "開始單板檢查" : session ? "重新比對" : "開始比對"}</Button>
  </div>;

  return <div ref={workspace} className="comparison-workspace" data-comparison-workspace="true" onDragOver={guardFileDrag} onDrop={guardFileDrag}>
    {dnpPrompt && dnpPrompt.inputs === dnpInputs && <DnpGrowthDialog warnings={dnpPrompt.warnings}
      finish={ok => { dnpPrompt.resolve(ok); setDnpPrompt(undefined); }} />}
    <Dialog open={Boolean(mixedSources)} onOpenChange={open => { if (!open) setMixedSources(null); }}><DialogContent>
      <DialogHeader><DialogTitle>確認跨資料夾的三份 Netlist</DialogTitle><DialogDescription>這些資料夾各有一整組三檔。請核對本次要一起使用的來源路徑。</DialogDescription></DialogHeader>
      <ul>{mixedSources?.paths.map(path => <li className="comparison-source-path" key={path}>{path}</li>)}</ul>
      <div className="comparison-engine-footer"><Button variant="outline" title="返回檢查來源" onClick={() => setMixedSources(null)}>返回選檔</Button><Button title="使用上列三條路徑開始檢查" onClick={() => { if (mixedSources) void start(mixedSources); setMixedSources(null); }}>確認來源並開始</Button></div>
    </DialogContent></Dialog>
    <ComparisonShell tab={filters.tab} navigate={navigate} compact={compact} canEdit={canEdit} busy={busy}
      owner={canRecordFailures && restoredAccountId === accountId ? accountId : undefined}
      session={displayed} sessions={restoredAccountId === accountId ? sessions : []} title={sessionTitle} choose={chooseSession} counts={counts}
      bomCount={bom?.review.odd.size} noBomCount={bom?.counts.all} onBomExport={exportBom}
      bomLink={bom && filters.tab === "review" && <BomReviewLink session={displayed} model={bom} filters={filters} commit={commit} />}
      running={started !== null ? progress : undefined} profileName={rules.name} profileDirty={rules.dirty}
      onNew={newComparison} onImport={() => importInput.current?.click()} onExport={() => void exportSession()}
      backupNote={sourcePathsRecorded ? SOURCE_PATH_REMINDER : undefined} onDownload={downloadArtifact}
      feedback={<ComparisonFeedback tab={feedbackTab} projectName={feedbackProjectName} revisionA={names.a} revisionB={names.b} />}
      tools={<><ComparisonEngineVersion /><ComparisonGuide processing={datasheetProcessing} />
        {canEdit ? <EngineSettingsControl settings={engine} canRecordFailures={canRecordFailures} onChange={changeEngine} disabled={busy} /> : <Badge variant="outline">唯讀</Badge>}</>}>
    <input ref={importInput} type="file" accept=".zip" className="sr-only" aria-label="匯入 AutoCheck 備份" onChange={event => { const file = event.target.files?.[0]; if (file) void importSession(file); event.target.value = ""; }} />
    {couponOpen && <p className="comparison-help">本機分析 · 自動填入 COUPON_NETLIST 不會改變 Rule pool 的 Coupon 開關。</p>}
    {accountId && (couponOpen || couponAccount === accountId) && <div hidden={!couponOpen} className="min-w-0">
      <Suspense fallback={<p role="status">正在載入 COUPON_NETLIST…</p>}>
        <ComparisonCoupon key={accountId} canEdit={canEdit} />
      </Suspense>
    </div>}
    {!couponOpen && <>
    {error && <div className="comparison-alert" role="alert"><TriangleAlert /><p>{error}</p><Button variant="ghost" size="icon" aria-label="關閉錯誤訊息" title="收起這則錯誤訊息" onClick={() => setError("")}>×</Button></div>}
    {failure && <ComparisonFailureNotice failure={failure} onClose={() => setFailure(null)} />}
    {notice && !(compact && notice.shownInToast) && <div className="comparison-notice" data-tone={notice.tone} role="status">{notice.tone === "success" ? <CheckCircle2 aria-hidden="true" /> : <Info aria-hidden="true" />}<p>{notice.message}</p></div>}
    {started !== null && <ComparisonRun hidden={filters.tab !== "compare"} name={names.name} single={mode === "single"} progress={progress} started={started} cancel={() => runtimeRef.current.cancel()} />}
    {busy && started === null && !dnpPrompt && <div className="comparison-progress"><div role="status"><span className="comparison-progress-indicator" aria-hidden="true" /><p>{(typeof progress === "string" ? progress : progress.message) || "正在處理…"}</p></div><Button variant="outline" title="停止目前的處理，已選的檔案會保留" onClick={() => runtimeRef.current.cancel()}><Square aria-hidden="true" />取消</Button></div>}
    {restoring ? <div className="comparison-loading" role="status"><span className="comparison-progress-indicator" aria-hidden="true" />正在讀取本機比對紀錄…</div> : <>
      {inSetup && <section className="comparison-run-settings">
        <div className="comparison-setup-heading">
          <h2 className="sr-only">{mode === "single" ? "單板檢查" : "A / B 版本比對"}</h2>
          <div className="comparison-mode-switch" role="group" aria-label="AutoCheck 執行模式"><Button variant={mode === "compare" ? "secondary" : "outline"} aria-pressed={mode === "compare"} disabled={busy} title="選取兩版 Netlist 執行完整檢查，或選兩版 DSN 比零件與屬性" onClick={() => setMode("compare")}>A／B 版本比對</Button><Button variant={mode === "single" ? "secondary" : "outline"} aria-pressed={mode === "single"} disabled={busy} title="只解析一張板子：畫 Power Tree、I²C Map，並列出控制訊號有沒有上件的上下拉" onClick={() => setMode("single")}>單板檢查</Button></div>
          <ComparisonHistory rules={rules} history={history} disabled={busy || !canEdit} />
          {session && <Button variant="outline" title="不換檔，回到目前這份比對結果的總覽" onClick={() => setEditing(false)}>返回完成總覽</Button>}
        </div>
        {dsnRun && <p className="comparison-input-warning" role="status"><TriangleAlert />{aBasis === "dsn" && bBasis === "dsn" ? "這次沒有 Netlist" : `${aBasis === "dsn" ? "舊版 A" : "新版 B"} 沒有 Netlist`}：只會比兩版 DSN 裡的零件與屬性，線路連接、Power Tree、I²C、控制訊號不會檢查。{(aBasis === "netlist" || bBasis === "netlist") && "另一版的 Netlist 這次不會用到。"}</p>}
        {identical && <p className="comparison-input-warning" role="status"><TriangleAlert />{dsnRun ? "A、B 的 DSN 看起來是同一份；零件不會有差異。" : "A、B 的 Netlist 三份看起來是同一份；連線與零件不會有差異，只會比出 BOM 等其他檔案的不同。請確認沒有選到同一個資料夾。"}</p>}
        {mode === "compare" ? <><div className="comparison-revision-grid"><ComparisonInputs runtime={runtimeRef.current} engineMode={engine.mode} canClassify={canEdit} side="A" step={1} label={aLabel} onLabel={setALabel} value={a} onChange={setA} disabled={!canEdit || busy} skuOptions={{ config: optional.config, ruleProfile: rules.options.ruleProfile, isAdmin: rules.options.isAdmin }} onSku={state => setSkuSides(sides => ({ ...sides, A: state }))} /><ComparisonInputs runtime={runtimeRef.current} engineMode={engine.mode} canClassify={canEdit} side="B" step={2} declaredOverride={optional.i2cDeclared} label={bLabel} onLabel={setBLabel} value={b} onChange={setB} disabled={!canEdit || busy} skuOptions={{ config: optional.config, ruleProfile: rules.options.ruleProfile, isAdmin: rules.options.isAdmin }} onSku={state => setSkuSides(sides => ({ ...sides, B: state }))} /></div><SkuBothNote a={skuSides.A} b={skuSides.B} /></> : <><div className="comparison-single-sources"><span>可另選資料夾，或沿用本次已選來源：</span><Button variant="outline" disabled={!canEdit || busy || !a.files.length} title="把 A 版的檔案與版本名稱帶入單板檢查。" onClick={() => { setSingleInput(a); setSingleLabel(sourceALabel); }}>沿用 A · {sourceALabel}</Button><Button variant="outline" disabled={!canEdit || busy || !b.files.length} title="把 B 版的檔案與版本名稱帶入單板檢查。" onClick={() => { setSingleInput(b); setSingleLabel(sourceBLabel); }}>沿用 B · {sourceBLabel}</Button></div><ComparisonInputs runtime={runtimeRef.current} engineMode={engine.mode} canClassify={canEdit} side="B" step={1} declaredOverride={optional.i2cDeclared} label={singleLabel} onLabel={setSingleLabel} value={singleInput} onChange={setSingleInput} disabled={!canEdit || busy} single skuOptions={{ config: optional.config }} onSku={state => setSkuSides(sides => ({ ...sides, single: state }))} /></>}
        <details open className="comparison-optional"><summary title="這裡的 IC Datasheet 與進階設定都是選用的，不放也能比對；點標題可以收合或再展開">選用設定<ChevronDown /></summary><div className="comparison-optional-grid">{applicableOptions.map(option => <OptionalFileField key={option.key} id={`comparison-option-${option.key}`} label={option.label} purpose={OPTIONAL_PURPOSE[option.key]} accept={option.accept} file={optional[option.key]} disabled={!canEdit || busy} onChange={file => setOptional(current => ({ ...current, [option.key]: file }))} />)}<details className="comparison-datasheets-run"><summary title="選 IC 規格書 PDF，讓 I²C 檢查認得資料庫裡沒有的位址；位址庫已有的料不用放">IC Datasheet · {datasheets.length} 份</summary><div className="flex items-center gap-2"><Label>IC Datasheet 規格書 PDF（選用）</Label><Button type="button" variant="ghost" size="sm" title="前往位址庫，核對或補上 IC Datasheet 的位址規則。" onClick={openLibraryImport}>前往位址庫</Button></div><p className="comparison-help">{datasheetProcessing} 這批規格書與「位址庫」共用。</p><DatasheetFiles value={datasheets} onChange={setDatasheets} disabled={!canEdit || busy} inputPrefix="comparison-run-datasheets" /></details></div><p>已保存的使用者位址庫會自動套用；可在「位址庫」核對與管理。</p></details>
        {runActions}
      </section>}
      {filters.tab === "rules" && <ComparisonRules key={accountId} rules={rules} session={ruleTarget} canEdit={canEdit} busy={busy} rerun={history.rerun} setup={() => { focusOptions.current = true; setup(); }} />}
      {(filters.tab === "bom" || filters.tab === "nobom") && <ComparisonBom key={filters.tab} tab={filters.tab} model={bom} error={bomError}
        session={session} config={optional.config} compact={compact} busy={busy} commit={commit} onReview={reviewControlRow} onExport={exportBom}
        onRerun={canEdit ? () => history.rerun(false) : undefined} onSetup={() => { setMode("compare"); setup(); }} urls={urls} />}
      {(filters.tab === "power" || filters.tab === "i2c") && (!session || session.result.scope) && chartSource}
      {session && <>
        {overview && counts && <div className="ac-overview">
          <div className="ac-row"><h2>完成總覽</h2><span className="ac-muted">{session.result.mode === "single" ? "單板 " + session.result.meta.b.label : session.result.meta.a.label + " → " + session.result.meta.b.label} · 引擎 {session.result.meta.tool_version}{session.result.meta.rules_version && " · 規則 " + session.result.meta.rules_version}{duration !== undefined && " · 用時 " + duration + " 秒"}</span>
            <Button variant="outline" disabled={busy} title={busy ? "比對處理中，完成後才能換檔" : "回到選檔畫面，換掉其中一版或幾份檔案後再比對一次；這份結果與回覆會保留"} onClick={setup}><FolderOpen />更換來源檔，重新比對</Button></div>
          {(liveReview?.loading || liveReview?.error) && <p role="status">{liveReview.name}，暫時顯示比對當時的結果。</p>}
          <div className="ac-kpis">{(session.result.mode === "single" ? [
            ["已檢查訊號", session.result.ctrlPull?.tables.all?.length], ["待確認", session.result.ctrlPull?.tables.warn.length],
            ["無法判定", session.result.ctrlPull?.tables.unknown?.length], ["輸出檔案", session.result.artifacts.length],
          ] : session.result.scope ? [
            ["A 版零件", session.result.scope.parts.a], ["B 版零件", session.result.scope.parts.b], ["A → B 變更", counts.changes], ["已回覆", counts.answered],
          ] : [
            ["新增 ERROR", counts.newErrors], ["新增 WARN", counts.newWarnings], ["A → B 變更", counts.changes], ["電容未判定（缺電壓）", counts.unresolved],
          ]).map(([label, value]) => <div key={label} data-metric={label}><span>{label}</span><b>{value ?? "—"}</b></div>)}</div>
          {session.result.mode !== "single" && !session.result.engine051 && <p className="ac-muted">舊版結果保留原有報表、回覆與歷程。新版查料功能重新比對後可用。</p>}
          <CircuitAuditPanel key={session.id} result={session.result} onReview={session.result.mode === "single" ? undefined : reviewControlRow} />
          <div className="ac-next">
            {session.result.mode !== "single" ? <>
              <div><b>開始審查</b><p>{counts.needReply - counts.needReplyFilled} 筆待回覆 · 共 {counts.total} 列</p><Button title="到審查追蹤逐筆看問題、對照線路圖並填回覆" onClick={() => navigate("review")}>前往審查追蹤</Button></div>
              <div><b>查看 BOM 異常</b><p>{bom ? bom.review.odd.size + " 顆異常零件" : "核對兩版料號與規格"}</p><Button variant="outline" title="到 BOM 對照逐顆核對兩版的料號與規格" onClick={() => navigate("bom")}>BOM 對照</Button></div>
              <div><b>確認未列入 BOM 的零件</b><p>{bom ? bom.counts.all + " 顆未列入" : "核對圖面上件標示"}</p><Button variant="outline" title="到「兩版 BOM 都沒有」看線路圖上有、BOM 沒列的零件" onClick={() => navigate("nobom")}>查看零件</Button></div>
            </> : <>
              <div><b>電源上下游</b><Button title="看這張板子的電源樹狀圖" onClick={() => navigate("power")}>Power Tree</Button></div>
              <div><b>匯流排與位址</b><Button variant="outline" title="看每條 I²C 匯流排接了哪些裝置與位址" onClick={() => navigate("i2c")}>I²C Map</Button></div>
            </>}
            <div><b>控制訊號上下拉</b><p>{session.result.ctrlPull ? session.result.ctrlPull.tables.warn.length + " 條待確認" : "這次沒有控制訊號資料"}</p><Button variant="outline" title="看控制訊號有沒有上件的上下拉" onClick={() => navigate("control")}>控制訊號</Button></div>
          </div>
        </div>}
        {session.result.scope?.kind === "dsn" && (overview || ["review", "control", "power", "i2c"].includes(filters.tab)) && <p className="comparison-notice" data-tone="warning" role="status"><TriangleAlert />{dsnScopeNotice(session.result)}</p>}
        {overview && <div className="ac-reminders">
        {!session.result.wordingMode && <p className="comparison-help">這份結果由舊版引擎產生，說明與細節顯示工具原文。</p>}
        {pdfFont && <p className={pdfFont.kind === "notice" ? "comparison-notice comparison-pdf-font" : "comparison-help comparison-pdf-font"} role="status">{pdfFont.text}</p>}
        {session.result.warnings.filter(message => message.includes("這個標籤上次用的是另一個資料夾")).map(message => <p key={message} className="comparison-notice" role="status">{message}</p>)}
        {singleMessages && <section className="comparison-section comparison-single-run" aria-label="單板檢查訊息">
          <p><strong>{singleMessages.ok}</strong></p>
          <p>{singleMessages.summary}</p>
          {singleMessages.issues.map(([level, message], index) => <div key={`issue:${index}`} className="comparison-input-issue"><Badge className={`comparison-severity is-${level.toLowerCase()}`}>{level}</Badge><span>{message}</span></div>)}
          {singleMessages.bomNotice && <p className="comparison-input-warning">{singleMessages.bomNotice}</p>}
          {singleMessages.warnings.map((message, index) => <p key={`warning:${index}`} className="comparison-input-warning">{message}</p>)}
        </section>}
        </div>}
        {/* A DSN run lists one row per part whose properties differ; a library update can touch thousands of parts with
            one property. Say which properties the rows come from, and let one click keep only that property's rows. */}
        {overview && !!propertyBreakdown.length && <div className="comparison-help comparison-dsn-properties">
          <span>零件屬性變更，各屬性改了幾顆（按一下只看這一種）：</span>
          {propertyBreakdown.slice(0, 12).map(([name, count]) => <Button key={name} variant="outline" size="sm" aria-pressed={filters.query === name}
            title={filters.query === name ? `取消只看「${name}」，顯示全部結果。` : `只看「${name}」有變更的零件；條件會出現在下方的篩選列，可以單獨清除。`}
            onClick={() => update("query", filters.query === name ? "" : name)}>{name} {count.toLocaleString()} 顆</Button>)}
          {propertyBreakdown.length > 12 && <span>另有 {propertyBreakdown.length - 12} 種屬性，可在搜尋欄輸入屬性名稱。</span>}
        </div>}
        {(overview || filters.tab === "review") && session.result.mode !== "single" &&
          (session.result.engine051?.ruleFile?.file || session.result.engine051?.ruleFileSkip || rules.activeFile) &&
          <p className="comparison-help">
            {session.result.engine051?.ruleFileSkip ? "這次比對已略過規則檔。" : session.result.engine051?.ruleFile?.file
              ? "這次比對使用規則檔 " + session.result.engine051.ruleFile.file.version + "。" : "這次比對沒有使用規則檔。"}
            {session.result.engine051?.ruleFile?.file?.file_sha256 !== rules.activeFile?.file_sha256
              && (rules.activeFile ? "目前已選用 " + rules.activeFile.version + "，重新比對後才會套用。" : "目前已停用規則檔，重新比對後才會生效。")}
          </p>}
        {session.result.mode === "single" && filters.tab === "review" && <p className="comparison-notice comparison-single-notice"><span>這份是單板結果：Power Tree、I²C Map 與控制訊號 PU／PD 審查各在自己的分頁。單板的發現與追蹤列會隨結果備份。</span>{singleControlLink}</p>}
        {overview && session.result.mode !== "single" && !schematic && <p className="comparison-help">{sourcePdfB === undefined ? "這份舊結果沒有保存 B 版原始 PDF 的選檔資訊。請重新選檔比對，才能確認標註結果。" : sourcePdfB
          ? annotationFailureNotice(session.result.warnings, "B")
          : "B 資料夾沒有線路圖 PDF，這次沒有產生框選標註檔。把 OrCAD 匯出的 PDF 放進 B 資料夾再跑即可。"}</p>}
        {!!unmatchedReplies.length && filters.tab === "review" && <details className="ac-unmatched"><summary>這幾筆舊回覆沒有對到列（{unmatchedReplies.length} 筆）</summary><ul>{unmatchedReplies.map(key => <li key={key}>{key} · {Object.values(session.replies[key]).filter(Boolean).join(" · ")}</li>)}</ul><p>回覆保留在備份與含回覆 Excel，可依追蹤 Key 核對。</p></details>}
        <div className={overview ? "ac-output" : "contents"}>
        {overview && !singleMessages && !!listedIssues.length && <details key={`issues:${session.id}:${reportRuns}`} className="comparison-input-issues" open><summary title="查看所有輸入提醒，點擊可以收合或再展開。">輸入完整性 · {listedIssues.length} 項提醒</summary>{listedIssues.map(([level, message], index) => <div key={index} className="comparison-input-issue"><Badge className={`comparison-severity is-${level.toLowerCase()}`}>{level}</Badge><span>{message}</span></div>)}</details>}
        {(overview || filters.tab === "review") && session.result.mode !== "single" && <><ComparisonResults key={`${accountId}:${session.id}`} session={displayed} liveReview={liveReview} sessions={sessions} onDecide={decideReview} onRerun={() => history.rerun(false)} filters={filters} update={update} clear={clear} reviewMode={reviewMode} changeReviewMode={changeReviewMode} canEdit={canEdit} onReviewKey={key => openReview("key", key, session.id)} onReviewGroup={id => openReview("group", id, session.id)} previousRun={generatedOnPage.get(runIdentity(accountId, session.id)) !== session.result.meta.generated} onSaveReplies={saveReplies} onRemember={rememberReview} review={filters.tab === "review"} pdfUrl={urls.schematic} pdfUrlA={urls.schematic_a} busy={busy} /></>}
        {filters.tab === "control" && <ComparisonControlSignals key={`${accountId}:${session.id}`} session={session} pdfUrl={urls.schematic} busy={busy} canEdit={canEdit} onDownload={downloadArtifact} onReview={reviewControlRow} onSingle={() => startSingle()} onCheckSide={side => startSingle(side)} onRerun={() => { setMode("compare"); setup(); }} />}
        {(filters.tab === "power" || filters.tab === "i2c") && (session.result.scope?.kind === "dsn" ? <p className="comparison-help">這次沒有 Netlist，{filters.tab === "power" ? "Power Tree" : "I²C Map"} 沒有檢查。</p> : <ComparisonCharts sourceTools={chartSource} key={filters.tab} kind={filters.tab} sourceLabel={diagramSourceLabel(session.result)}
          artifact={session.result.artifacts.find(artifact => artifact.key === `${filters.tab === "power" ? "ptree_html" : "i2c_html"}${chartSide === "a" && session.result.mode !== "single" ? "_a" : ""}`)}
          blockArtifact={filters.tab === "i2c" ? session.result.artifacts.find(artifact => artifact.key === `i2c_block_html${chartSide === "a" && session.result.mode !== "single" ? "_a" : ""}`) : undefined}
          drawioArtifact={session.result.artifacts.find(artifact => artifact.key === `${filters.tab === "power" ? "power" : "i2c"}_drawio_${session.result.mode === "single" ? "b" : chartSide}`)}
          pdfUrl={urls[chartPdfKey]} schematic={chartSchematic} schematicName={chartSchematic?.name} legacyPages={legacyPages}
          bomBanner={typeof chartBanner === "string" ? chartBanner : undefined} canEdit={canEdit && !busy} onEdit={editChart} />)}
        {/* Open by default (2026-11-19, a colleague: 「Default設定不要縮排, 大家會找不到」): folded, people did not find the Excel
            tracker and the other reports. It can still be folded by hand; another result, a finished comparison (also one
            that replaces a result of the same name) and coming back to the result pages show it open again. Saving a reply
            does not: the key must not follow savedAt. */}
        {overview && <details key={`reports:${session.id}:${reportRuns}`} open className="comparison-section comparison-reports"><summary title="這次比對產出的報表都在這裡，Excel 追蹤表也在裡面；點標題可以收合或再展開"><FileText />報表與完整資料 · {session.result.artifacts.length} 份</summary><div className="comparison-report-list">{session.result.artifacts.map(artifact => <div key={artifact.key}><div><strong>{artifact.name}</strong>{reportPurpose(artifact.name) && <small>{reportPurpose(artifact.name)}</small>}</div>{artifact.key === "xlsx" && <Button variant="outline" disabled={busy} title="下載這份比對保存的原始 Excel 追蹤表。" onClick={() => downloadLocal(artifact.bytes, artifact.name, artifact.mime)}><Download />下載原始檔</Button>}<Button variant="outline" disabled={busy} title={artifact.key === "xlsx" ? "把目前已儲存的回覆寫進 Excel 副本並下載。副本跟著目前的設定組：不列入審查的列會留著，嚴重度寫「不適用」" : `下載 ${artifact.name}${reportPurpose(artifact.name) && "：" + reportPurpose(artifact.name)}`} onClick={() => downloadArtifact(artifact)}><Download />{artifact.key === "xlsx" ? "下載含回覆" : "下載"}</Button>{artifact.mime === "application/pdf" && <Button asChild variant="ghost"><a href={urls[artifact.key]} target="_blank" rel="noopener noreferrer" title="在新分頁直接看這份 PDF，不用先下載">開啟</a></Button>}<small className="comparison-report-size" title="檔案大小">{formatBytes(artifact.bytes.byteLength)}</small></div>)}</div>{!!session.result.warnings.length && <details open className="comparison-report-hints"><summary title="引擎略過或沒有完成的部分寫在這裡；點標題可以收合">解析與輸出提示 · {session.result.warnings.length}</summary>{session.result.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details>}</details>}
        </div>
      </>}
      {!session && filters.tab === "control" && <ControlSignalsStart disabled={!canEdit || busy} onSingle={() => startSingle()} />}
      {!session && ["review", "power", "i2c"].includes(filters.tab) && <section className="comparison-section comparison-start-empty"><GitCompareArrows /><h2>先建立一份比對</h2><p>選擇 A／B 資料後執行檢查，結果會出現在審查表與圖表中。也可以匯入之前的備份。{filters.tab !== "review" && "只想看一張板子的圖，按上方的「只畫單板圖」。"}</p><Button title={TO_COMPARE_HINT} onClick={() => update("tab", "compare")}>前往比對檢查</Button></section>}
      {filters.tab === "library" && <ComparisonLibrary key={accountId} selection={sheetSession} setSelection={setSheetSession} onFiles={setDatasheets} processing={datasheetProcessing} missing={missingAddresses} missingSource={session ? `${session.projectName} · ${session.result.mode === "single" ? `單板 ${session.result.meta.b.label}` : `${session.result.meta.a.label} → ${session.result.meta.b.label}`}` : ""} runtime={runtimeRef.current} yaml={libraryYaml} entries={libraryEntries} onEntries={setLibraryEntries} onSave={saveUserLibrary} canEdit={canEdit} signedBy={user?.displayName ?? ""} busy={busy} runJob={runJob} />}
    </>}
    </>}
    {/* Keep the same account's draft mounted while permission changes refresh comparison records. */}
    {filters.tab === "diagram" && (accountId ? <Suspense fallback={<div className="comparison-loading" role="status"><span className="comparison-progress-indicator" aria-hidden="true" />正在載入圖表編輯器…</div>}><ComparisonDiagramEditor key={accountId} accountId={accountId} session={editorSession} canEdit={canEdit && !busy} pdfUrl={editorSession ? urls.schematic : undefined} initialSource={editorInitialSource} onSourceConsumed={consumeDiagramSource} capturePersistence={captureDiagramPersistence} /></Suspense> : <section className="comparison-section"><p>請先登入後使用圖表編輯器。</p></section>)}
    </ComparisonShell>
  </div>;
}
