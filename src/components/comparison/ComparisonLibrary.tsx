import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { BookOpen, FileUp, Search, X, Download, ShieldCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import type { EngineRuntime } from "./runtime";
import type { missingAddressSummary } from "./controlSignals";
import type { LibraryWrite } from "./storage";
import type { InputFile } from "./types";
import { downloadLocal } from "./downloads";
import { DatasheetFiles } from "./DatasheetFiles";
import { filePath } from "./files";
import { DATASHEET_FILE_LIMIT, DATASHEET_COUNT_LIMIT, datasheetName, sortedDatasheets, type DatasheetSession, type DatasheetDraft, type DraftWork } from "./datasheetSelection";

interface Validation { errors: string[]; warnings: string[]; }
export interface LibraryResult extends Validation {
  entries: Record<string, unknown>[];
  yaml: string;
  replacedRuleVersion?: string;
  signed?: { name: string; signed_by: string; signed_date: string };
}
const draftStates = { new: "尚未辨識", ready: "待核對", error: "辨識失敗", signed: "已簽核" };
function emptyDraft(file: File, files: File[]): DraftWork {
  return { name: datasheetName(file, files), mpn: "", draft: null, candidate: "", state: "new", error: "" };
}
function text(value: unknown) { return value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value); }
const warnsOfOverwrite = (warning: string) => warning.startsWith("使用者庫已有同名");
interface ComparisonLibraryProps {
  runtime: EngineRuntime;
  yaml: string;
  entries: Record<string, unknown>[];
  onEntries: (entries: Record<string, unknown>[]) => void;
  onSave: (yaml: string, expected: string) => Promise<LibraryWrite>;
  canEdit: boolean;
  signedBy: string;
  busy: boolean;
  runJob: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  selection: DatasheetSession;
  setSelection: Dispatch<SetStateAction<DatasheetSession>>;
  onFiles: (files: File[]) => void;
  processing: string;
  missing?: ReturnType<typeof missingAddressSummary>;
  missingSource?: string;
}

function readPanel(hasFiles: boolean, hasResult: boolean) {
    const params = new URLSearchParams(window.location.search);
    const page = params.get("libraryPanel");
    if (page === "missing" || page === "import" || page === "current") return page;
    return params.has("librarySearch") || params.has("librarySigned") ? "current" : hasFiles ? "import" : hasResult ? "missing" : "current";
}

export function ComparisonLibrary({
  runtime, yaml, entries, onEntries, onSave, canEdit, signedBy, busy, runJob,
  selection, setSelection, onFiles, processing, missing, missingSource = "",
}: ComparisonLibraryProps) {
  const [editorDraft, setEditor] = useState<string | null>(null);
  const editor = editorDraft ?? yaml;
  const { files: pdfs, activePath, work } = selection;
  const setWork = (update: (previous: DatasheetSession["work"]) => DatasheetSession["work"]) =>
    setSelection(current => ({ ...current, work: update(current.work) }));
  const [workingPath, setWorkingPath] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [batchProgress, setBatchProgress] = useState("");
  const batchPending = useRef(false);
  const pdf = pdfs.find(file => filePath(file) === activePath) ?? null;
  const active = work[activePath] ?? (pdf ? emptyDraft(pdf, pdfs) : null);
  const { draft = null, candidate = "", name = "", mpn = "" } = active ?? {};
  const [who, setWho] = useState(signedBy);
  const [issues, setIssues] = useState<string[]>([]);
  const [message, setMessage] = useState<string | { receipt: string; keptDraft: boolean }>("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const loadGeneration = useRef(0);
  const mounted = useRef(false);
  const initialLoadStarted = useRef(false);
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("librarySearch") ?? "");
  const [verification, setVerification] = useState(() => { const value = new URLSearchParams(window.location.search).get("librarySigned"); return value === "signed" || value === "unsigned" ? value : "all"; });
  const [panel, setPanel] = useState<string>(() => readPanel(!!pdfs.length, !!missing));
  const switchPanel = (value: string) => {
    setPanel(value);
    const url = new URL(window.location.href);
    url.searchParams.set("libraryPanel", value);
    replaceWorkspaceHistory(url);
  };
  const upload = useRef<HTMLInputElement>(null);
  const updateActive = (update: Partial<DraftWork>) => {
    setConfirmed(false);
    setMessage("");
    if (active) setWork(current => ({ ...current, [activePath]: { ...(current[activePath] ?? active), ...update } }));
  };
  const setCandidate = (candidate: string) => updateActive({ candidate, state: "ready" });
  const setName = (name: string) => updateActive({ name, customName: true, parametersChanged: Boolean(draft) });
  const setMpn = (mpn: string) => updateActive({ mpn, parametersChanged: Boolean(draft) });
  const selectFiles = (next: File[]) => {
    if (batchPending.current) return;
    onFiles(next); setConfirmed(false); setIssues([]); setMessage(""); setBatchProgress("");
  };
  const selectDraft = (path: string) => {
    if (batchPending.current) return;
    setSelection(current => ({ ...current, activePath: path }));
    setConfirmed(false); setIssues([]); setMessage("");
  };
  const [checked, setChecked] = useState<(Validation & { draft: DatasheetDraft; candidate: string; yaml: string; runtime: EngineRuntime }) | null>(null);
  const checkOnBlur = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!draft || !canEdit || busy || active?.state !== "ready") return;
    let live = true, started = false;
    const generation = runtime.generation;
    const check = async () => {
      if (started) return;
      started = true;
      let result: Validation;
      try {
        const preview = { entryYaml: candidate, validateOnly: true };
        result = await runtime.request<Validation>("library", { yaml, ...preview });
      } catch (error) {
        result = { errors: [error instanceof Error ? error.message : String(error)], warnings: [] };
      }
      if (live && generation === runtime.generation) setChecked({ ...result, draft, candidate, yaml, runtime });
    };
    const timer = setTimeout(check, 500);
    checkOnBlur.current = () => { clearTimeout(timer); void check(); };
    return () => { live = false; clearTimeout(timer); checkOnBlur.current = null; };
  }, [draft, candidate, yaml, runtime, busy, canEdit, active?.state]);
  const validation = checked && checked.draft === draft && checked.candidate === candidate && checked.yaml === yaml && checked.runtime === runtime ? checked : null;
  const signReasons = [
    !canEdit && "目前只有檢視權限。",
    active?.state === "signed" ? "這份規則已簽核。" : !validation ? "請等候候選規則驗證完成。" : validation.errors.length > 0 && "請先修正上方的規則錯誤。",
    !who.trim() && "請填寫簽核人。",
    !confirmed && active?.state !== "signed" && "請先勾選已對照 PDF 核對。",
  ].filter(Boolean).join("");
  useEffect(() => { const restore = () => { setPanel(readPanel(!!pdfs.length, !!missing)); const params = new URLSearchParams(window.location.search); setQuery(params.get("librarySearch") ?? ""); const value = params.get("librarySigned"); setVerification(value === "signed" || value === "unsigned" ? value : "all"); }; window.addEventListener("popstate", restore); return () => window.removeEventListener("popstate", restore); }, [pdfs.length, missing]);
  useEffect(() => { const url = new URL(window.location.href); if (query) url.searchParams.set("librarySearch", query); else url.searchParams.delete("librarySearch"); if (verification !== "all") url.searchParams.set("librarySigned", verification); else url.searchParams.delete("librarySigned"); if (url.href !== window.location.href) replaceWorkspaceHistory(url); }, [query, verification]);
  const validate = async (sign = false) => {
    if (!canEdit || busy || (sign && signReasons)) return;
    const generation = runtime.generation;
    const path = activePath;
    setMessage(""); setIssues([]);
    const current = () => mounted.current && generation === runtime.generation;
    const dirty = editor !== yaml;
    const result = await runJob(async () => {
      let base = yaml;
      let original: LibraryResult | undefined;
      while (current()) {
        const next = await runtime.request<LibraryResult>("library", sign
          ? { yaml: base, entryYaml: candidate, signedBy: who } : { yaml: editor });
        if (!current()) return;
        setIssues([...next.errors, ...next.warnings]);
        if (next.errors.length) return;
        if (sign && !next.signed) {
          setIssues(["引擎未回傳簽核紀錄，請重新載入位址庫後再簽核。"]);
          return;
        }
        if (original && (!next.replacedRuleVersion || next.replacedRuleVersion !== original.replacedRuleVersion)) {
          setConfirmed(false);
          setIssues(["其他分頁已修改同名規則，請重新核對後再簽核。"]);
          return;
        }
        const write = await onSave(next.yaml, base);
        if (!current()) return;
        if (write.saved === true) return next;
        if (!sign || original) {
          setConfirmed(false);
          setIssues(["位址庫已由其他分頁更新，請重新核對後再儲存。"]);
          return;
        }
        original = next;
        base = write.currentYaml;
      }
    });
    if (!result || !current()) return;
    if (sign) setWork(current => current[path] ? { ...current, [path]: { ...current[path], state: "signed" } } : current);
    if (!sign || !dirty) setEditor(null);
    onEntries(result.entries); setLoadState("ready"); setLoadError(""); setConfirmed(false);
    const receipt = result.signed;
    setMessage(sign && receipt ? { receipt: `已簽核並儲存「${receipt.name}」。簽核人為 ${receipt.signed_by}，日期為 ${receipt.signed_date}。回到「比對檢查」重新執行後生效。`, keptDraft: dirty } : "使用者位址庫已儲存。");
  };
  const load = async () => {
    const generation = ++loadGeneration.current;
    setLoadState("loading"); setLoadError("");
    let failure = "載入未完成，請在目前作業結束後重試";
    const result = await runJob(async () => {
      try { return await runtime.request<LibraryResult>("library", { yaml }); }
      catch (error) { failure = error instanceof Error ? error.message : String(error); throw error; }
    });
    if (!mounted.current || generation !== loadGeneration.current) return;
    if (!result) { setLoadState("error"); setLoadError(failure); return; }
    onEntries(result.entries); setIssues(result.warnings);
    if (result.errors.length) { setLoadState("error"); setLoadError(result.errors.join("；")); return; }
    setLoadState("ready");
  };
  const loadOnMount = useRef(load);
  useEffect(() => {
    mounted.current = true;
    if (!initialLoadStarted.current) { initialLoadStarted.current = true; void loadOnMount.current(); }
    return () => { mounted.current = false; if (batchPending.current) runtime.cancel?.("已離開位址庫，批次辨識已停止"); };
  }, [runtime]);
  const makeDrafts = async (files: File[]) => {
    if (!files.length || batchPending.current || !canEdit) return;
    batchPending.current = true;
    const generation = runtime.generation;
    const current = () => mounted.current && generation === runtime.generation;
    setIssues([]); setMessage("");
    setConfirmed(false);
    let completed = 0, failed = 0, pendingPath = "";
    try {
      await runJob(async () => {
        for (let index = 0; index < files.length; index++) {
          if (!current()) throw new Error("已停止批次辨識");
          const selected = files[index], path = filePath(selected);
          const item = work[path] ?? emptyDraft(selected, pdfs);
          setBatchProgress(`正在辨識 ${index + 1}／${files.length}：${path}`);
          pendingPath = path;
          setWorkingPath(path);
          try {
            if (selected.size > DATASHEET_FILE_LIMIT) throw new Error("Datasheet PDF 不可超過 64 MiB");
            const bytes = await selected.arrayBuffer();
            if (!current()) throw new Error("已停止批次辨識");
            const file: InputFile = { path, bytes };
            const result = await runtime.request<DatasheetDraft>("datasheet", { file, name: item.name, mpn: item.mpn });
            if (!current()) throw new Error("已停止批次辨識");
            setWork(previous => ({ ...previous, [path]: { ...item, parametersChanged: false, draft: result, candidate: result.entry_yaml, state: "ready", error: "" } }));
            completed++;
          } catch (error) {
            if (!current()) throw error;
            setWork(previous => ({ ...previous, [path]: { ...item, state: "error", error: error instanceof Error ? error.message : String(error) } }));
            failed++;
          }
          pendingPath = "";
        }
      });
    } finally {
      batchPending.current = false;
      if (mounted.current) {
        setBatchProgress("");
        setWorkingPath("");
        const interrupted = files.find(file => filePath(file) === pendingPath);
        if (interrupted) setWork(previous => ({ ...previous, [pendingPath]: { ...(previous[pendingPath] ?? emptyDraft(interrupted, pdfs)), state: "error", error: "辨識已中斷，可重試這份 PDF。" } }));
        setMessage(`本批完成 ${completed} 份${failed ? `，${failed} 份失敗` : ""}；候選規則需逐份核對後簽核`);
      }
    }
  };
  const filtered = entries.filter(entry => (!query.trim() || Object.values(entry).map(text).join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && (verification === "all" || (verification === "signed" ? Boolean(entry.verified) : !entry.verified)));
  return <div className="comparison-library">
    <div role="group" aria-label="位址庫分頁" className="ac-library-tabs">
      {Object.entries({ missing: "缺位址表的料", import: "匯入規格書與簽核", current: "目前的庫" }).map(([id, label]) =>
        <Button variant="outline" key={id} aria-pressed={panel === id} title={({ missing: "列出目前這份比對結果裡，位址庫查不到位址的 IC", import: "匯入 IC 規格書，產生位址規則，核對後簽核存進位址庫", current: "瀏覽與搜尋現在位址庫裡的全部規則" } as Record<string, string>)[id]} onClick={() => switchPanel(id)}>{label}</Button>)}
    </div>
    {!missing && panel === "missing" && <p className="comparison-help">請先選擇一份有 I²C 檢查資料的比對結果。</p>}
    {missing && <section hidden={panel !== "missing"} className="comparison-section comparison-library-missing" aria-label="缺位址表的料">
      <div className="comparison-section-heading"><div><h2><FileUp />目前這份結果缺位址表的料</h2>{missingSource && <p>來源：{missingSource}。{missing.rows.length > 0 && "請到「匯入規格書與簽核」匯入這些料的 Datasheet，核對並簽核位址規則後，再執行檢查。"}</p>}</div>{missing.count !== null && <Badge variant="secondary">{missing.count} 顆</Badge>}</div>
      {(missing.rows.length > 0 || missing.missingBusOrder) && missing.message && <p className="comparison-help">{missing.message}</p>}
      <Table className="comparison-library-table comparison-library-missing-table"><TableHeader><TableRow><TableHead>Bus</TableHead><TableHead>RefDes</TableHead><TableHead>Symbol</TableHead><TableHead>BOM</TableHead><TableHead>Strap 狀態</TableHead><TableHead>原因</TableHead></TableRow></TableHeader><TableBody>{missing.rows.map(part => <TableRow key={JSON.stringify([part.bus, part.refdes])}><TableCell>{part.bus || "—"}</TableCell><TableCell><strong>{part.refdes}</strong></TableCell><TableCell>{part.symbol || "—"}</TableCell><TableCell>{part.bom || "—"}</TableCell><TableCell>{part.states || "—"}</TableCell><TableCell>{part.note}</TableCell></TableRow>)}{!missing.rows.length && <TableRow><TableCell colSpan={6} className="comparison-empty-result">{missing.missingBusOrder ? "這份結果沒有可列出的缺料紀錄。" : missing.message}</TableCell></TableRow>}</TableBody></Table>
    </section>}
    <details hidden={panel !== "import"} open className="comparison-section comparison-library-candidates"><summary title="收合或展開規格書選取、候選規則與簽核工具">整批匯入 Datasheet，建立位址規則</summary>
      <p className="comparison-help">這裡與「比對檢查」共用同一批規格書。{processing} 按「批次產生候選規則」後，可逐份核對並簽核。</p>
      <DatasheetFiles value={pdfs} onChange={selectFiles} disabled={!canEdit || busy || batchPending.current} maxTotalBytes={DATASHEET_FILE_LIMIT * DATASHEET_COUNT_LIMIT} inputPrefix="comparison-library-datasheets" />
      <div className="comparison-actions"><Button title="逐份辨識尚未完成的規格書，建立待核對的候選規則。" disabled={!pdfs.some(file => work[filePath(file)]?.state !== "signed" && work[filePath(file)]?.state !== "ready") || !canEdit || busy || batchPending.current} onClick={() => void makeDrafts(pdfs.filter(file => work[filePath(file)]?.state !== "signed" && work[filePath(file)]?.state !== "ready"))}><FileUp />批次產生候選規則</Button><p className="comparison-help">單份辨識失敗可以重試。切換 AutoCheck 分頁會保留草稿，重新整理網頁後會清除草稿。</p></div>
      {batchProgress && <p className="comparison-datasheets-notice" role="status">{batchProgress}</p>}
      {!!pdfs.length && <div className="comparison-datasheet-review-picker"><Label htmlFor="compare-datasheet-review">要核對的 Datasheet</Label><Select value={activePath} onValueChange={selectDraft} disabled={busy || batchPending.current}><SelectTrigger id="compare-datasheet-review" title="選擇要核對的規格書與候選規則。" aria-label="要核對的 Datasheet"><SelectValue /></SelectTrigger><SelectContent>{sortedDatasheets(pdfs).map(file => <SelectItem key={filePath(file)} value={filePath(file)} title={`查看 ${filePath(file)} 的候選規則。`}>{filePath(file)} · {workingPath === filePath(file) ? "辨識中" : draftStates[work[filePath(file)]?.state ?? "new"]}</SelectItem>)}</SelectContent></Select><p className="comparison-help">已選 {pdfs.length} 份 · 待核對 {Object.values(work).filter(item => item.state === "ready").length} 份 · 已簽核 {Object.values(work).filter(item => item.state === "signed").length} 份 · 失敗 {Object.values(work).filter(item => item.state === "error").length} 份</p></div>}
      {pdf && <div className="comparison-datasheet-inputs"><div><Label htmlFor="compare-library-name">這份規則名稱</Label><Input id="compare-library-name" title="設定儲存在位址庫中的規則名稱。" value={name} maxLength={120} disabled={!canEdit || busy} onChange={event => setName(event.target.value)} /></div><div><Label htmlFor="compare-library-mpn">適用 IC 料號規則</Label><Input id="compare-library-mpn" value={mpn} maxLength={300} title="留空會依檔名產生家族料號規則，也可以自行填寫。" placeholder="留空會依檔名自動產生，也可以自行填寫。" disabled={!canEdit || busy} onChange={event => setMpn(event.target.value)} /></div><Button title="依這份 PDF 和目前填寫的名稱、料號規則重新產生候選。" disabled={!canEdit || busy || batchPending.current} onClick={() => void makeDrafts([pdf])}><FileUp />{active?.state === "error" ? "重試這份 PDF" : "產生這份候選規則"}</Button></div>}
      <p className="comparison-help">料號規則會在 symbol VALUE、BOM 主料與替代料的文字裡搜尋。請不要寫得太短，以免抓到別的料。</p>
      {active?.parametersChanged && <p className="comparison-notice" role="status">名稱或料號規則已改，按『產生這份候選規則』才會重新產生；現在的候選內容不會自動更新</p>}
      {active?.error && <p className="comparison-datasheets-error" role="alert">{active.error}</p>}{draft && <>
        {draft.notes.map((note, index) => <p key={index} className="comparison-datasheets-error" role="alert">{note}</p>)}
        <div className="comparison-draft-grid"><div>
          <Label htmlFor="compare-entry-yaml">候選規則 YAML</Label>
          <Textarea id="compare-entry-yaml" title="依 PDF 原文修正候選規則，停止輸入或離開此欄時會自動驗證。" className="comparison-yaml" value={candidate} onChange={event => setCandidate(event.target.value)} onBlur={() => checkOnBlur.current?.()} disabled={!canEdit || busy} aria-invalid={Boolean(validation?.errors.length)} />
          <div aria-live="polite">{validation?.errors.map((issue, index) => <p className="comparison-datasheets-error" key={index}>{issue}</p>)}
            {validation?.warnings.map((issue, index) => <p className="comparison-datasheets-error" key={index}>{warnsOfOverwrite(issue) && "會覆蓋現有規則。"}{issue}</p>)}</div>
          <p className="comparison-help">0 表示 GND，1 表示 VDD，Z 表示浮接。SDA／SCL 表示接自己的訊號。</p>
        </div><div className="comparison-datasheet-text">
          <h3>PDF 原文（第 {draft.pages.join("、") || "?"} 頁，請逐列對照）</h3>
          {draft.pageTexts?.slice(0, 4).map((item, index) => <details key={item.page} open={index === 0}><summary title={`展開或收合規格書第 ${item.page} 頁的文字，用來對照候選規則`}>第 {item.page} 頁</summary><pre>{item.text}</pre></details>)}
          {!draft.pageTexts?.length && <p>未找到可確認的位址表，請核對 PDF 並補齊候選規則。</p>}
        </div></div>
        <div className="comparison-signoff">
          <label><Checkbox title="核對原文、位址與接腳後，勾選以確認這份規則。" checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} disabled={!canEdit || busy} />我已對照 PDF 核對這份位址規則</label>
          <Input title="填寫實際核對這份規則的簽核人。" aria-label="位址規則簽核人" value={who} onChange={event => setWho(event.target.value)} maxLength={120} disabled={!canEdit || busy} />
          <Button title="簽核這份候選規則並寫入使用者位址庫。" disabled={busy || Boolean(signReasons)} aria-describedby="compare-sign-reason" onClick={() => void validate(true)}><ShieldCheck />簽核並儲存</Button>
          <p id="compare-sign-reason" className="comparison-help">{signReasons}</p>
        </div>
      </>}
      {typeof message === "object" && <div className="comparison-good" role="status"><p>{message.receipt}</p>{message.keptDraft && <p>編輯器有尚未儲存的修改，這次簽核沒有套用它。</p>}</div>}
    </details>
    <section hidden={panel !== "current"} className="comparison-section comparison-library-main"><div className="comparison-section-heading"><div><h2><BookOpen />I²C 位址庫</h2><p>比對時先查已簽核的使用者規則，再查內建規則，最後查待核對的使用者規則。</p></div><Button variant="ghost" title="重新讀取目前的內建與使用者位址庫。" onClick={() => void load()} disabled={busy || loadState === "loading"}><RefreshCw />重新整理</Button></div><div className="comparison-filterbar"><label className="comparison-search"><Search /><Input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜尋名稱、料號或出處" aria-label="搜尋位址庫" title="只列出名稱、料號規則、位址或出處含有這段字的規則" /></label><Select value={verification} onValueChange={setVerification}><SelectTrigger aria-label="位址規則驗證狀態" title="只看已簽核驗證，或還待核對的規則"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">全部驗證狀態</SelectItem><SelectItem value="signed">已驗證</SelectItem><SelectItem value="unsigned">待核對</SelectItem></SelectContent></Select></div>{(query || verification !== "all") && <div className="comparison-filter-chips">{query && <Button variant="outline" size="sm" onClick={() => setQuery("")} aria-label="清除位址庫搜尋條件" title="清除這個條件">搜尋：{query}<X /></Button>}{verification !== "all" && <Button variant="outline" size="sm" onClick={() => setVerification("all")} aria-label="清除位址庫驗證條件" title="清除這個條件">狀態：{verification === "signed" ? "已驗證" : "待核對"}<X /></Button>}<Button variant="ghost" size="sm" title="清除搜尋與驗證條件，顯示全部規則" onClick={() => { setQuery(""); setVerification("all"); }}>全部清除</Button></div>}<Table className="comparison-library-table" aria-busy={loadState === "loading"}>
      <TableHeader><TableRow>{["來源", "名稱", "料號規則", "位址", "已驗證", "簽核", "出處"].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{loadState === "error" && <TableRow><TableCell colSpan={7}><div className="comparison-library-load-error" role="alert"><p>{loadError}</p><Button variant="outline" title="再試一次，重新讀取位址庫。" disabled={busy} onClick={() => load()}>重新載入</Button></div></TableCell></TableRow>}
        {filtered.map((entry, index) => <TableRow key={`${text(entry.name)}-${index}`}>
          <TableCell>{text(entry.origin)}</TableCell><TableCell><strong>{text(entry.name)}</strong></TableCell>
          <TableCell>{text(entry.mpn ?? entry.match ?? entry.part_regex)}</TableCell><TableCell>{text(entry.addressText) || "—"}</TableCell>
          <TableCell><Badge className={entry.verified ? "comparison-verification is-signed" : "comparison-verification"}>{entry.verified ? "已驗證" : "待核對"}</Badge></TableCell>
          <TableCell>{[entry.signed_by, entry.signed_date].filter(Boolean).map(text).join(" ")}</TableCell><TableCell>{text(entry.src ?? entry.source)}</TableCell>
        </TableRow>)}{!filtered.length && loadState !== "error" && <TableRow><TableCell colSpan={7} className="comparison-empty-result">{loadState === "loading" ? <div role="status"><span className="comparison-progress-indicator" /><strong>正在載入位址庫…</strong><p>首次使用需下載執行套件，載入後即可搜尋與核對</p></div> : query || verification !== "all" ? "目前篩選條件沒有符合的位址規則" : <div><strong>位址庫目前沒有規則</strong><p>可展開下方工具，匯入 YAML 或核對 Datasheet 後新增</p></div>}</TableCell></TableRow>}</TableBody></Table><div className="comparison-library-footer" role="status">{loadState === "loading" ? "正在讀取內建與使用者位址規則" : `顯示 ${filtered.length} / ${entries.length} 筆位址規則`}</div></section>
    <details hidden={panel !== "current"} className="comparison-section"><summary title="展開直接編輯、匯入或匯出你自己的位址庫 YAML；換電腦時用它搬規則">使用者位址庫 YAML／匯入匯出</summary><p className="comparison-help">可載入原 AutoCheck 的 i2c_devices_user.yaml；內建庫不會被覆寫。</p><Textarea aria-label="使用者位址庫 YAML" title="你自己的位址規則；改完按「驗證並儲存」才會生效" className="comparison-yaml" value={editor} onChange={event => setEditor(event.target.value)} disabled={!canEdit || busy} maxLength={2_000_000} /><input ref={upload} type="file" accept=".yaml,.yml" className="sr-only" onChange={event => { const file = event.target.files?.[0]; if (file) void runJob(async () => { if (file.size > 2 * 1024 * 1024) throw new Error("位址庫不可超過 2 MiB"); setEditor(await file.text()); }); event.target.value = ""; }} /><div className="comparison-actions"><Button variant="outline" disabled={!canEdit || busy} title="讀入一份 i2c_devices_user.yaml 放進上面的編輯框；按「驗證並儲存」才會存" onClick={() => upload.current?.click()}>匯入 YAML</Button><Button variant="outline" title="下載目前已存的使用者位址庫，可在另一台電腦匯入" onClick={() => downloadLocal(yaml || "devices: []\n", "i2c_devices_user.yaml", "text/yaml")}><Download />匯出 YAML</Button><Button disabled={!canEdit || busy} title="檢查編輯框裡的每一筆規則，全部合格才存成使用者位址庫" onClick={() => void validate()}>驗證並儲存</Button></div></details>{!!issues.length && <div className="comparison-notice" role="status">{issues.map((issue, index) => <p key={index}>{issue}</p>)}</div>}{typeof message === "string" && message && <p className="comparison-good" role="status">{message}</p>}
  </div>;
}
