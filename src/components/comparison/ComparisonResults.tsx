import { useEffect, useMemo, useRef, useState } from "react";
import { getReviewDevice, setReviewDevice } from "./reviewDevice";
import { Search, X, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { FILTER_HINTS } from "./comparisonHints";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { MobileRecordCard } from "@/components/layout/mobile";
import { filterFindings, filterTrackingRows, findingRefdes, findingSeverityLabels, findingStatusLabels, readFindings, severityOptions, statusLabels, type ComparisonFilters, type FilterKey, type Finding, type ReviewMode } from "./filters";
import type { ComparisonSession, TrackRow } from "./types";
import { ComparisonBatchReview, LoweredMark, ToolOriginal } from "./ComparisonReviewTools";
import { ruleName as displayRuleName } from "./ruleNames";
import { GpComparison } from "./GpComparison";
import { checkTimeLabel, DISPOSITIONS, readPdfLocations, resumableKey, rootCauseView } from "./reviewTools";
import { PreviousReply, ReviewDecision } from "./ReviewDecisions";
import { conditionMoved, undetermined, undeterminedCounts } from "./reviewRuleFile";
import { ReviewBench } from "./ReviewBench";
import { ReviewJump } from "./ReviewList";
import type { LiveReview } from "./useLiveReview";
import type { SaveReview } from "./reviewBoard";
import { pushWorkspaceHistory } from "@/lib/workspaceHistory";
import { runToken } from "./filters";
import "./reviewBench.css";
import { FINDING_TAG_GUIDE, findingFilterEmptyText, installAlerts } from "./runPresentation";

const categoryLabels: Record<string, string> = Object.assign(Object.create(null), { PART: "元件", BOM: "BOM 差異", CONN: "連線差異", DRC: "DRC", CAPV: "電容耐壓", BOMCHK: "BOM 檢查", NETRULE: "線路規則", NAMING: "命名規則", I2C: "I²C" });
const fieldLabels = { disp: "處置", owner: "負責人", target_rev: "預計版次", note: "備註", filled: "填寫日期" };
const findingColumns = ["標籤", "嚴重度", "狀態", "頁", "說明", "RefDes", "規則"];
const reviewColumns = ["項次", "嚴重度", "狀態", "規則與說明（工具）", "RefDes / Net", "頁", "A／B 定位", "處置／負責人", "追蹤 Key", "操作"];
const findingStatuses = ["NEW", "CHANGE", "EXISTING"];
const dispositionLabel = (value: string) => ({ filled: "已填", unfilled: "未填", none: "舊網址的處置條件沒有交集" })[value] ?? value;
const emptyText = "目前篩選條件沒有符合的比對結果";
type Option = { value: string; label: string };
const option = (value: string, label = value): Option => ({ value, label });
type FilterControl = { short?: boolean; /** Inside the phone sheet only a modal popover can be scrolled by touch. */ modal?: boolean; label: string; value: string; onChange: (value: string) => void; options: Option[] };
function FilterSelect({ short, label, value, onChange, options }: FilterControl) {
  const currentOptions = options.some(item => item.value === value) ? options : [...options, option(value, label === "處置篩選" ? dispositionLabel(value) : value)];
  return <Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label} title={FILTER_HINTS[label] ?? `只看選取的${label}`}>{short ? <span>{label.replace("線路圖", "").replace("篩選", "")}</span> : <SelectValue />}</SelectTrigger>
    <SelectContent>{currentOptions.map(item => <SelectItem className="comparison-filter-option" key={item.value} value={item.value} title={`依「${item.label}」顯示結果。`}>{item.label}</SelectItem>)}</SelectContent></Select>;
}
function FilterMulti({ short, modal, label, value, onChange, options }: FilterControl) {
  const emptyIsNone = label === "嚴重度" || label === "狀態";
  const selected = value === "all" ? (emptyIsNone ? options.map(item => item.value) : []) : value === "none" ? [] : value.split(",");
  return <Popover modal={modal}><PopoverTrigger asChild><Button variant="outline" className="comparison-filter-multi" aria-label={label} title={FILTER_HINTS[label] ?? `只看選取的${label}，可以複選`}>
    {short ? label : value !== "all" && selected.length ? `${label} · ${selected.map(item => options.find(o => o.value === item)?.label ?? item).join("、")}` : value === "none" ? `未選取任何${label}` : `全部${label}`}<ChevronDown aria-hidden="true" />
  </Button></PopoverTrigger><PopoverContent className="comparison-multi-filter" align="start"><strong>{label}（可多選）</strong>
    <Button variant="ghost" size="sm" title={`清掉${label}的勾選，顯示全部${label}`} onClick={() => onChange("all")}>全部清除</Button>
    {options.map(item => <label key={item.value} title={`勾選：清單包含「${item.label}」。取消勾選：不列出`}><input type="checkbox" title={`勾選：清單包含「${item.label}」。取消勾選：不列出`} checked={selected.includes(item.value)} onChange={event => {
      const next = event.target.checked ? [...selected, item.value] : selected.filter(value => value !== item.value);
      onChange(next.join(",") || (emptyIsNone ? "none" : "all"));
    }} />{item.label}</label>)}</PopoverContent></Popover>;
}

function FindingPills({ label, value, onChange, options }: FilterControl) {
  const picked = value === "all" ? options.map(item => item.value) : value === "none" ? [] : value.split(",");
  return <div className="comparison-finding-pills" role="group" aria-label={label}>
    <span>{label}</span>
    {options.map(item => {
      const pressed = picked.includes(item.value);
      return <Button key={item.value} variant={pressed ? "secondary" : "outline"} size="sm" aria-pressed={pressed}
        title={pressed ? `目前列出「${item.label.replace(/\s*\(\d+\)$/, "")}」；按一下改成不列出` : `目前不列出「${item.label.replace(/\s*\(\d+\)$/, "")}」；按一下加回清單`}
        onClick={() => {
          const next = pressed ? picked.filter(part => part !== item.value) : [...picked, item.value];
          onChange(!next.length ? "none" : next.length === options.length ? "all" : next.join(","));
        }}>{item.label}</Button>;
    })}
  </div>;
}

interface ResultsProps {
  session: ComparisonSession;
  filters: ComparisonFilters;
  update: (key: FilterKey, value: string) => void;
  clear: () => void;
  onReviewKey: (key: string) => void;
  onReviewGroup: (id: string) => void;
  onSaveReplies: SaveReview;
  liveReview?: LiveReview;
  sessions?: ComparisonSession[];
  onDecide?: (source?: ComparisonSession) => Promise<number>;
  onRerun?: () => void;
  onRemember: (key: string) => Promise<void>;
  pdfUrl?: string;
  pdfUrlA?: string;
  busy: boolean;
  canEdit: boolean;
  review?: boolean;
  reviewMode?: ReviewMode;
  changeReviewMode?: (mode: ReviewMode) => void;
  previousRun?: boolean;
}

/** Moving to another item builds the list again, mostly with the same rows. The old array then spares a long list its rendering. */
function useSameRows(rows: TrackRow[]) {
  const [kept, setKept] = useState(rows);
  if (kept === rows || (kept.length === rows.length && kept.every((row, i) => row === rows[i]))) return kept;
  setKept(rows);
  return rows;
}

function ReviewDeviceName() {
  const [name, setName] = useState(getReviewDevice);
  const [message, setMessage] = useState("");
  return <form className="ac-row my-2" onSubmit={event => {
    event.preventDefault();
    try {
      setName(setReviewDevice(name));
      setMessage("已儲存，之後的修改會用這個名稱。");
    } catch (error) { setMessage(error instanceof Error ? error.message : "無法儲存名稱。"); }
  }}>
    <label className="flex items-center gap-2">這台電腦
      <Input value={name} maxLength={64} className="w-44" onChange={event => { setMessage(""); setName(event.target.value); }}
        title="網頁無法讀取電腦名稱。可以填入實際名稱，之後會和回覆一起記錄。" />
    </label>
    <Button type="submit" variant="outline" disabled={!name.trim()} title="儲存在這個瀏覽器，保留先前的修改紀錄">儲存名稱</Button>
    <span role="status">{message || "預設使用瀏覽器代號。可改填電腦名稱，隨新回覆一起記錄。"}</span>
  </form>;
}

export function ComparisonResults({ session, liveReview, sessions, onDecide, onRerun, filters, update, clear, onReviewGroup, onReviewKey, canEdit, pdfUrl, pdfUrlA, busy, review = false, reviewMode: controlledMode, changeReviewMode, previousRun, onSaveReplies, onRemember }: ResultsProps) {
  const compact = useIsCompactLayout();
  const { ruleNames, rows: tracking } = session.result;
  const ruleName = (code: string) => displayRuleName(code, ruleNames);
  const ruleText = (code: string) => ruleName(code) === code ? code : `${ruleName(code)} · ${code}`;
  const [mobileView, setMobileView] = useState<"cards" | "table">("cards");
  const [page, setPage] = useState(0);
  const [findingIndex, setFindingIndex] = useState<number>();
  const findingDetail = useRef<HTMLElement>(null);
  const [localMode, setLocalMode] = useState<ReviewMode>("side");
  const reviewMode = controlledMode ?? localMode;
  const setReviewMode = changeReviewMode ?? setLocalMode;
  const [visitedReview, setVisitedReview] = useState(review);
  useEffect(() => { if (review) setVisitedReview(true); }, [review]);
  const [foldByMode, setFoldByMode] = useState({ side: !filters.group, batch: true });
  const foldKey = reviewMode === "batch" ? "batch" : "side";
  const fold = foldByMode[foldKey];
  const [reviewKey, setReviewKey] = useState(filters.key || session.lastReviewKey || "");
  const reviewAnchor = useRef<HTMLDivElement>(null);
  const locationsA = useMemo(() => readPdfLocations(session.result.artifacts, "a"), [session.result.artifacts]);
  const locationsB = useMemo(() => readPdfLocations(session.result.artifacts, "b"), [session.result.artifacts]);
  const findings = useMemo(() => readFindings(session.result.findings, session.result.findingWording), [session.result.findings, session.result.findingWording]);
  const findingCounts = useMemo(() => {
    const severity = new Map<string, number>(), status = new Map<string, number>();
    for (const row of findings) {
      severity.set(row.severity, (severity.get(row.severity) ?? 0) + 1);
      status.set(row.status, (status.get(row.status) ?? 0) + 1);
    }
    return { severity, status };
  }, [findings]);
  const source = review ? tracking : findings;
  const group = filters.group;
  const matches = useMemo(() => review ? filterTrackingRows(tracking, session.replies, filters, reviewMode) : [], [review, tracking, session.replies, filters, reviewMode]);
  useEffect(() => { if (filters.key) setReviewKey(filters.key); }, [filters.key]);
  const wanted = reviewKey;
  const powerOnly = filters.power === "ERROR" || filters.power === "WARN";
  const rows = useSameRows(useMemo(() => powerOnly ? matches : rootCauseView(tracking, matches, fold, locationsB, reviewMode === "side" || filters.key ? wanted : undefined), [tracking, matches, fold, locationsB, reviewMode, filters.key, wanted, powerOnly]));
  const matchKeys = useMemo(() => new Set(matches.map(row => row.key)), [matches]);
  const visible = useMemo(() => review ? rows : filterFindings(findings, filters, ruleNames), [review, rows, findings, filters, ruleNames]);
  useEffect(() => { setPage(0); setFindingIndex(undefined); }, [filters, session.result.meta.generated]);
  useEffect(() => { setFoldByMode(last => ({ ...last, side: !group })); }, [group]);
  const all = liveReview?.all ?? tracking;
  const total = tracking.length + (liveReview?.hidden ?? 0);
  const numbers = useMemo(() => new Map(all.map((row, i) => [row.key, i + 1])), [all]);
  const [pendingJump, setPendingJump] = useState("");
  const [jumpError, setJumpError] = useState("");
  const locked = !!session.reviewState?.pending;
  const pick = (key: string, reset = false) => {
    setJumpError(""); setPendingJump("");
    if (!tracking.some(row => row.key === key)) { setJumpError("目前設定未列入這一筆，請先確認規則設定。"); return false; }
    if (!reset && !matchKeys.has(key) && !rows.some(row => row.key === key)) { setPendingJump(key); return false; }
    if (reset) clear();
    setReviewKey(key);
    if (canEdit && !locked) void onRemember(key).catch(error => setJumpError(String(error)));
  };
  const onBom = (ref: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("comparisonTab", "bom");
    url.searchParams.set("bomRun", runToken(session.id));
    url.searchParams.set("bomSide", "b");
    url.searchParams.set("bomRef", ref);
    pushWorkspaceHistory(url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  const currentKey = (rows.find(row => row.key === wanted) ?? rows[0])?.key;
  const owners = [...new Set(Object.values(session.replies).map(reply => reply.owner).filter(Boolean))].sort();
  const categories = [...new Set(source.map(row => row.category))].sort();
  const rules = [...new Set(source.map(row => row.rule))].sort();
  const pages = [...new Set(source.map(row => String(row.page ?? "unknown")))].sort((a, b) => Number(a) - Number(b));
  const active: { key: FilterKey; field: string; label: string; next: string }[] = [];
  const addChip = (key: FilterKey, field: string, format = (s: string) => s, multiple = false) => {
    const value = filters[key];
    const freeText = ["query", "key", "group"].includes(key);
    if (!value || (!freeText && value === "all")) return;
    const values = multiple ? value.split(",") : [value];
    for (const item of values) active.push({ key, field, label: format(item), next: freeText ? "" : values.filter(s => s !== item).join(",") || (item !== "none" && (key === "status" || key === "severity") ? "none" : "all") });
  };
  addChip("query", "搜尋");
  addChip("status", "狀態", s => (!review && findingStatusLabels[s]) || statusLabels[s] || s, true);
  if (review) addChip("owner", "負責人", s => s === "unassigned" ? "未指派" : s);
  addChip("severity", "嚴重度", s => s === "none" ? "未選取任何嚴重度" : !review && findingSeverityLabels[s] ? `${s} ${findingSeverityLabels[s]}` : s, true);
  addChip("category", "類別", s => categoryLabels[s] ?? s);
  addChip("rule", "規則", ruleName, true);
  addChip("page", "頁碼", s => s === "unknown" ? "未知頁" : s);
  if (review) {
    addChip("power", "電源件原等級");
    addChip("undetermined", "另列", () => "無法判定");
    addChip("disposition", "處置", dispositionLabel);
    addChip("key", "追蹤 Key");
    addChip("group", "發現");
  }
  const openInReview = (row: TrackRow) => {
    setReviewKey(row.key);
    setReviewMode("side");
    if (reviewMode === "batch") onReviewKey(row.key);
    if (canEdit) void onRemember(row.key).catch(() => {});
    requestAnimationFrame(() => reviewAnchor.current?.scrollIntoView({ block: "start" }));
  };
  const pageCount = Math.max(1, Math.ceil(visible.length / 50));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = visible.slice(currentPage * 50, (currentPage + 1) * 50);
  const showCards = compact && mobileView === "cards";
  const columns = review ? reviewColumns : findingColumns;
  const selectedFinding = pageRows.find((row): row is Finding => "id" in row && row.index === findingIndex);
  const openFinding = (row: Finding) => {
    setFindingIndex(row.index);
    requestAnimationFrame(() => findingDetail.current?.focus());
  };
  const badges = (row: typeof pageRows[number]) => [
    <Badge key="severity" className={`comparison-severity is-${row.severity.toLowerCase()}`}>{row.severity}{!review && findingSeverityLabels[row.severity] && ` ${findingSeverityLabels[row.severity]}`}</Badge>,
    <span key="status" title={row.status} className={`comparison-row-status is-${row.status.toLowerCase()}`}>{(review ? statusLabels : findingStatusLabels)[row.status] ?? row.status}</span>,
    ...("dgReason" in row && row.dgReason ? [<LoweredMark key="lowered" row={row} />] : []),
  ];
  const tag = (row: Finding) => row.wording?.tag ? <Badge key="tag" variant="outline" className="comparison-action-tag">{row.wording.tag}</Badge> : null;
  const reviewTitle = (id: string) => `前往審查追蹤，查看發現 ${id} 的追蹤列。`;
  const parentLabel = (row: TrackRow) => row.parent && numbers.has(row.parent) ? `同根因 → #${numbers.get(row.parent)}` : "";
  const childrenLabel = (row: TrackRow) => row.children?.length ? `含 ${row.children.length} 筆子項 ${row.children.map(key => `#${numbers.get(key) ?? "?"}`).join(" ")}` : "";

  const side = review && reviewMode === "side";
  const chips = !!active.length && <div className="comparison-filter-chips">{active.map(chip => <Button key={`${chip.key}:${chip.next}:${chip.label}`} variant="outline" size="sm" title={`移除「${chip.field}：${chip.label}」並更新結果。`} aria-label={`清除${chip.field}條件${["status", "severity", "rule"].includes(chip.key) ? "：" + chip.label : ""}`} onClick={() => update(chip.key, chip.next)}>{chip.field}：{chip.label}<X /></Button>)}<Button variant="ghost" size="sm" title="清除所有篩選條件並顯示全部結果。" onClick={clear}>全部清除</Button></div>;
  const context = <div className="rv-context">
    <span className="whitespace-nowrap">顯示 {visible.length}／{total} 筆</span>
    {liveReview && <span>{liveReview.name} · 設定隱藏 {liveReview.hidden} 筆{!!liveReview.power?.rows && `（Power 料 ${liveReview.power.rows}${liveReview.power.errors ? `，含 ERROR ${liveReview.power.errors}` : ""}）`}</span>}
    {previousRun && <details className="ac-previous"><summary title="展開看這份結果是什麼時候比對的">歷次結果</summary><p>這是 {checkTimeLabel(session.result.meta.generated)} 的結果。要看最新的結果，請重新比對。接續時只會沿用內容相同的回覆。</p></details>}
  </div>;
  const unknown = useMemo(() => undeterminedCounts(tracking, session.result.engine051?.ruleFile?.catalog), [tracking, session.result.engine051]);
  const moved = useMemo(() => session.reviewState?.previous ? tracking.filter(r => !session.replies[r.key]
    && conditionMoved(r, session.reviewState?.previous?.[r.key])).length : 0, [session.reviewState, tracking, session.replies]);
  const infoVisible = filters.severity === "all" || filters.severity.split(",").includes("INFO");
  const includeUnknown = filters.undetermined === "show";
  const notices = review && <>
    {locked && onDecide && <ReviewDecision session={session} sessions={sessions ?? []} decide={onDecide} disabled={busy || !canEdit} />}
    {installAlerts(session.result).map(text => <p className="rv-alert" key={text}>{text}</p>)}
    {(liveReview?.loading || liveReview?.error) && <p className="rv-alert" role="status">{liveReview.error || liveReview.name + " 核對中"} 暫時顯示比對當時的清單。</p>}
    {filters.key && all.some(row => row.key === filters.key) && !tracking.some(row => row.key === filters.key) && <p role="status" className="rv-alert">目前設定未列入這一筆，請到 Rule pool 確認規則設定。</p>}
    {liveReview?.changed && <div className="rv-alert">清單依目前設定顯示，原始 Excel 和 PDF 使用比對當時的設定。{liveReview.waiting && `「${liveReview.waiting}」重新比對後才會反映。`}<Button variant="link" title="用同一批檔案重新比對，讓目前的規則設定完整反映" onClick={onRerun}>重新比對</Button></div>}
    {pendingJump && <div className="rv-alert">#{numbers.get(pendingJump)} 被篩選隱藏。
      <Button variant="outline" title="清掉所有篩選條件，再跳到這一筆" onClick={() => pick(pendingJump, true)}>清除篩選再跳轉</Button>
      <Button variant="ghost" title="不跳轉，保留目前的篩選" onClick={() => setPendingJump("")}>取消</Button></div>}
    {jumpError && <p className="rv-alert" role="alert">{jumpError}</p>}
    {!!moved && <p className="rv-alert">SKU 欄或 BOM 來源已變，{moved} 筆需要重新確認。原本的內容保留在各筆的「先前回覆」。</p>}
    {(!!liveReview?.lowered || powerOnly) && <div className="rv-drill">
      {liveReview && <span className="sr-only">Power 件降為 INFO {liveReview.lowered} 筆（原 ERROR {liveReview.loweredFrom.ERROR}、原 WARN {liveReview.loweredFrom.WARN}）</span>}
      <span title="到 Rule pool 的「比對選項」打開 Power 料即可依原本的等級審查">電源件降為 INFO，免回覆</span>
      {(["ERROR", "WARN"] as const).map(level => <Button variant="link" key={level} disabled={!liveReview?.loweredFrom[level]}
        aria-pressed={filters.power === level} title={`只看原本是 ${level} 的電源件`} onClick={() => update("power", level)}>
        原 {level} {liveReview?.loweredFrom[level] ?? 0} 筆</Button>)}
      {powerOnly && <Button variant="link" title="還原查看電源件前的篩選條件" onClick={() => update("power", "restore")}>回到原本的清單</Button>}
    </div>}
    {!!unknown.total && <div className="rv-drill">
      <span title="規則檔檢查時資料不足，無法判定的結果固定列為 INFO，回覆可選填。">
        {unknown.total} 筆無法判定{unknown.total !== unknown.entries && `（缺 BOM 的合併後共 ${unknown.entries} 列）`}
        {!!unknown.bad && `，其中 ${unknown.bad} 筆屬於 ERROR 規則`}。不計入已填或未填。{(includeUnknown || infoVisible) && "仍套用其他篩選。"}
      </span>
      {(includeUnknown || !infoVisible) && <Button variant="link" title="保留目前嚴重度篩選，另外顯示無法判定的列"
        aria-pressed={includeUnknown} onClick={() => update("undetermined", includeUnknown ? "all" : "show")}>
        {includeUnknown ? "收起無法判定" : "顯示無法判定"}</Button>}
    </div>}
  </>;
  const phone = side && compact;
  const foldToggle = <label title="勾選：同一個原因的子項收在父項底下，清單比較短。不勾：每一筆都列出"><input type="checkbox" title="勾選：同一個原因的子項收在父項底下，清單比較短。不勾：每一筆都列出" checked={fold} onChange={event => setFoldByMode({ ...foldByMode, [foldKey]: event.target.checked })} />摺疊同根因子項</label>;
  const filterbar = <div className="comparison-filterbar">
      <label className="comparison-search"><Search /><Input value={filters.query} title="只列出位號、Net、規則或說明含有這段字的項目" onChange={event => update("query", event.target.value)} placeholder="搜尋 RefDes、Net、規則或說明" aria-label="搜尋比對結果" /></label>
      {review ? <FilterMulti short={side} modal={phone} label="狀態" value={filters.status} onChange={v => update("status", v)} options={["NEW", "EXISTING", "CHANGE"].map(v => option(v, statusLabels[v]))} />
        : <FindingPills label="狀態" value={filters.status} onChange={v => update("status", v)} options={findingStatuses.map(v => option(v, `${findingStatusLabels[v]} ${v} (${findingCounts.status.get(v) ?? 0})`))} />}
      {review && <FilterSelect short={side} label="負責人" value={filters.owner} onChange={v => update("owner", v)} options={[option("all", "全部負責人"), option("unassigned", "未指派"), ...owners.map(v => option(v))]} />}
      {review ? <FilterMulti short={side} modal={phone} label="嚴重度" value={filters.severity} onChange={v => update("severity", v)} options={severityOptions.map(v => option(v))} />
        : <FindingPills label="嚴重度" value={filters.severity} onChange={v => update("severity", v)} options={severityOptions.map(v => option(v, `${v} ${findingSeverityLabels[v]} (${findingCounts.severity.get(v) ?? 0})`))} />}
      <FilterSelect short={side} label="類別" value={filters.category} onChange={v => update("category", v)} options={[option("all", "全部類別"), ...categories.map(v => option(v, categoryLabels[v] ?? v))]} />
      <FilterMulti short={side} modal={phone} label="檢查規則" value={filters.rule} onChange={v => update("rule", v)} options={rules.map(v => option(v, ruleText(v)))} />
      <FilterSelect short={side} label="線路圖頁碼" value={filters.page} onChange={v => update("page", v)} options={[option("all", "全部頁碼"), ...pages.map(v => option(v, v === "unknown" ? "未知頁" : `第 ${v} 頁`))]} />
      {review && <FilterSelect short={side} label="處置篩選" value={filters.disposition} onChange={v => update("disposition", v)} options={[option("all", "全部處置"), option("unfilled", "未填"), option("filled", "已填"), ...DISPOSITIONS.map(v => option(v))]} />}
    </div>;
  const conditions = active.map(chip => `${chip.field}：${chip.label}`).join("、");
  return <section className="comparison-results" data-side-review={side} aria-label={review ? "審查追蹤" : "檢查結果"}>
    {!side && <>
    <div className="comparison-section-heading">
      {!review && <h2>檢查結果</h2>}
      {review && previousRun && <details className="ac-previous"><summary title="展開看這份結果是什麼時候比對的">歷次結果</summary><p>這是 {checkTimeLabel(session.result.meta.generated)} 的結果。「看圖」開啟的也是這次檢查留下的標註圖。要看最新的結果，請重新比對。接續時只會沿用內容相同的回覆。</p></details>}
      <Badge variant="secondary">{visible.length} / {source.length} 筆</Badge>
      {compact && <div className="comparison-results-view" role="group" aria-label="結果呈現方式">{([["cards", "卡片"], ["table", "表格"]] as const).map(([key, title]) => <Button key={key} size="sm" title={key === "cards" ? "一筆一張卡片，手機上比較好讀" : "用表格一列一筆顯示，可以左右捲動看全部欄位"} variant={mobileView === key ? "secondary" : "outline"} aria-pressed={mobileView === key} onClick={() => setMobileView(key)}>{title}</Button>)}</div>}
    </div>
    </>}
    {!side && review && !session.result.artifacts.some(file => file.key === "schematic") && <p className="comparison-notice" role="status">這次比對沒有 B 版標註線路圖。仍可查看可用的 A 圖及填寫回覆。</p>}
    {!review && <details className="comparison-finding-guide"><summary title="展開看【請修改】【請確認】【備查】三種標籤各代表什麼">標籤說明</summary>{FINDING_TAG_GUIDE}</details>}
    <div className={side ? "rv-controls" : "rv-normal"}>
    {review && <div className="comparison-review-modes" role="group" aria-label="審查操作方式">{([["side", "並排瀏覽", "左邊清單、右邊兩版線路圖，一次看一筆並填回覆"], ["batch", "批次填寫", "一張大表一次填很多筆的處置、負責人與備註"], ["list", "結果清單", "只看清單，不開線路圖"]] as const).map(([key, title, hint]) => <Button key={key} title={hint} variant={reviewMode === key ? "secondary" : "outline"} aria-pressed={reviewMode === key} onClick={() => setReviewMode(key)}>{title}</Button>)}{!phone && foldToggle}</div>}
    {!phone && filterbar}
    {side && !phone && <ReviewJump all={all} pick={pick} />}
    </div>
    {!side && review && liveReview && <div className="rv-context">{liveReview.name} · 設定隱藏 {liveReview.hidden} 筆</div>}
    {!side && chips}
    {!side && notices}
    {(review || visitedReview) && <>
      <div ref={reviewAnchor} className="comparison-review-anchor" hidden={!review || reviewMode !== "side"}><ReviewBench notices={side ? notices : null} controls={phone && <>{filterbar}{foldToggle}</>}
        overview={<>顯示 {visible.length}／{total} 筆{conditions && ` · ${conditions}`}</>} original={liveReview?.original ?? session.result} all={all} numbers={numbers} pick={pick} compact={compact} onBom={onBom} chips={<>{context}{chips}</>} session={session} rows={rows} onReviewKey={onReviewKey} selectedKey={wanted} resumeKey={resumableKey(matches, session.lastReviewKey) || resumableKey(rows, session.lastReviewKey)} onSelect={setReviewKey} locationsA={locationsA} locationsB={locationsB} urls={{ a: pdfUrlA, b: pdfUrl }} canEdit={canEdit && !locked} busy={busy} onSave={onSaveReplies} onRemember={onRemember} /></div>
      <div hidden={!review || reviewMode !== "batch"}><ComparisonBatchReview session={session} rows={rows} folded={fold} matchKeys={matchKeys} canEdit={canEdit && !locked} busy={busy} onSave={onSaveReplies} onOpen={openInReview} /></div>
    </>}
    <div hidden={review && reviewMode !== "list"}>
      {showCards && <div className="comparison-result-cards" data-testid="comparison-result-cards">{pageRows.map(row => {
        const finding = "id" in row;
        const refs = finding ? findingRefdes(row.refdes) : row.refdes.join(", ");
        const text = row.wording ?? row;
        const refMeta = { key: "refdes", label: "RefDes", value: refs || "—", mono: true, wide: refs.length > 24 };
        const pageMeta = { key: "page", label: "頁", value: row.page ?? "—" };
        return <MobileRecordCard key={finding ? row.index : row.key} testId="comparison-result-card" title={text.title} titleAttr={text.title}
          onOpen={finding ? () => openFinding(row) : undefined} openLabel="查看細節" selected={finding ? selectedFinding?.index === row.index : undefined}
          subtitle={finding ? ruleName(row.rule) : [`#${numbers.get(row.key)}`, ruleName(row.rule), childrenLabel(row), parentLabel(row)].filter(Boolean).join(" · ")}
          badges={finding ? [tag(row), ...badges(row)] : badges(row)} meta={finding ? [pageMeta, refMeta]
            : [{ key: "key", label: "追蹤 Key", value: row.key, wide: true, mono: true }, refMeta, { key: "net", label: "Net", value: row.nets.join(", ") || "—", mono: true }, pageMeta,
              { key: "locate", label: "A／B 定位", value: `A ${locationsA.get(row.key)?.page ?? "—"} · B ${locationsB.get(row.key)?.page ?? "—"}` },
              { key: "reply", label: "處置／負責人", value: `${session.replies[row.key]?.disp || (undetermined(row) ? "選填" : "未填")} · ${session.replies[row.key]?.owner || "未指派"}` }]}
          actions={[finding ? { key: "review", label: "審查", title: reviewTitle(row.id), tone: "primary", onClick: () => onReviewGroup(row.id) }
            : { key: "inspect", label: "檢視", title: "在並排瀏覽中檢視並回覆這筆項目。", tone: "primary", onClick: () => openInReview(row) }]}>
          {!finding && <div className="comparison-card-original"><p>{text.detail}</p><PreviousReply session={session} row={row} />{row.wording && <ToolOriginal row={row} />}</div>}
        </MobileRecordCard>;
      })}</div>}
      {(!showCards || !pageRows.length) && <Table className="comparison-result-table" data-view={review ? "tracking" : "findings"}><TableHeader><TableRow>{columns.map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{pageRows.map(row => {
        const [severity, status] = badges(row);
        if ("id" in row) return <TableRow key={row.index} data-severity={row.severity} data-current={selectedFinding?.index === row.index} onClick={() => openFinding(row)}>
          <TableCell>{tag(row) || "—"}</TableCell><TableCell>{severity}</TableCell><TableCell>{status}</TableCell><TableCell>{row.page ?? "—"}</TableCell>
          <TableCell><button className="comparison-finding-title" type="button" title="在下方展開這筆結果的細節" aria-expanded={selectedFinding?.index === row.index}>{(row.wording ?? row).title}</button></TableCell>
          <TableCell>{findingRefdes(row.refdes) || "—"}</TableCell><TableCell title={row.rule}>{ruleName(row.rule)}</TableCell>
        </TableRow>;
        return <TableRow key={row.key} data-severity={row.severity} data-current={row.key === currentKey}>
          <TableCell>#{numbers.get(row.key)}</TableCell><TableCell>{severity}</TableCell><TableCell>{status}</TableCell>
          <TableCell>{parentLabel(row) && <small className="comparison-rootcause">{parentLabel(row)}</small>}<LoweredMark row={row} /><strong>{(row.wording ?? row).title}</strong><small title={row.rule}>{ruleText(row.rule)}{childrenLabel(row) && ` · ${childrenLabel(row)}`}</small><p className="comparison-tool-detail">{(row.wording ?? row).detail}</p>{row.wording && <ToolOriginal row={row} />}</TableCell>
          <TableCell>{row.refdes.join(", ") || "—"}<small>{row.nets.join(", ") || "—"}</small></TableCell><TableCell>{row.page ?? "—"}</TableCell>
          <TableCell>A {locationsA.get(row.key)?.page ?? "—"}<small>B {locationsB.get(row.key)?.page ?? "—"}</small></TableCell>
          <TableCell>{session.replies[row.key]?.disp || (undetermined(row) ? "選填" : "未填")}<small>{session.replies[row.key]?.owner || "未指派"}</small><PreviousReply session={session} row={row} /></TableCell>
          <TableCell className="comparison-tracking-key">{row.key}</TableCell><TableCell><Button variant="outline" size="sm" title="在並排瀏覽中檢視並回覆這筆項目。" aria-label={`檢視 ${row.key}`} onClick={() => openInReview(row)}>檢視</Button></TableCell></TableRow>;
      })}{!pageRows.length && <TableRow><TableCell colSpan={columns.length} className="comparison-empty-result">
        {review || findings.length ? <p>{emptyText}</p> : <p>{findingFilterEmptyText(0, findingCounts.severity, findingCounts.status)}</p>}
        {!review && findings.length > 0 && <p>{findingFilterEmptyText(findings.length, findingCounts.severity, findingCounts.status)}</p>}
      </TableCell></TableRow>}</TableBody></Table>}
      <footer className="comparison-results-footer"><span>每頁 50 筆 · 第 {currentPage + 1} / {pageCount} 頁</span><div><Button variant="ghost" size="icon" title="顯示上一頁結果。" aria-label="上一頁結果" disabled={currentPage === 0} onClick={() => { setFindingIndex(undefined); setPage(currentPage - 1); }}><ChevronLeft /></Button><Button variant="ghost" size="icon" title="顯示下一頁結果。" aria-label="下一頁結果" disabled={currentPage + 1 >= pageCount} onClick={() => { setFindingIndex(undefined); setPage(currentPage + 1); }}><ChevronRight /></Button></div></footer>
    </div>
    {selectedFinding && <section key={selectedFinding.index} ref={findingDetail} tabIndex={-1} className="comparison-finding-detail" aria-label="檢查結果細節">
      <h3>{selectedFinding.wording?.tag && `【${selectedFinding.wording.tag}】`}{(selectedFinding.wording ?? selectedFinding).title}</h3>
      <div className="comparison-finding-meta">{badges(selectedFinding)}<span>第 {selectedFinding.page ?? "?"} 頁 · {ruleName(selectedFinding.rule)}</span></div>
      <GpComparison detail={(selectedFinding.wording ?? selectedFinding).detail || "（沒有細節）"} />
      <ToolOriginal row={selectedFinding} findingId={selectedFinding.id} />
      <Button variant="outline" size="sm" title={reviewTitle(selectedFinding.id)} onClick={() => onReviewGroup(selectedFinding.id)}>審查</Button>
    </section>}
    {review && <details className="comparison-history" hidden={side}><summary title="展開看最近 200 筆回覆修改：什麼時候把哪一欄從什麼改成什麼">全部修改紀錄（最近 200 筆）</summary>
      {canEdit && <ReviewDeviceName />}
      {compact && session.history.length ? <div className="comparison-result-cards">
        {session.history.slice(-200).reverse().map((change, index) => (
          <MobileRecordCard key={`${change.at}-${index}`} title={`#${numbers.get(change.key) ?? "舊項目"} · ${fieldLabels[change.field]}`}
            subtitle={new Date(change.at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
            meta={[
              { key: "key", label: "追蹤 Key", value: change.key, mono: true, wide: true },
              { key: "old", label: "原值", value: change.old || "空白" },
              { key: "new", label: "新值", value: change.value || "空白" },
              { key: "via", label: "途徑", value: change.via || "未記錄" },
              { key: "host", label: "電腦", value: change.host || "未記錄" },
            ]} />
        ))}
      </div> : session.history.length ? <Table><TableHeader><TableRow>{["時間", "項次", "追蹤 Key", "欄位", "原值", "新值", "途徑", "電腦"].map(name => <TableHead key={name}>{name}</TableHead>)}</TableRow></TableHeader><TableBody>
        {session.history.slice(-200).reverse().map((change, index) => <TableRow key={`${change.at}-${index}`}><TableCell><time dateTime={change.at}>{new Date(change.at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</time></TableCell><TableCell>#{numbers.get(change.key) ?? "舊項目"}</TableCell><TableCell>{change.key}</TableCell><TableCell>{fieldLabels[change.field]}</TableCell><TableCell>{change.old || "空白"}</TableCell><TableCell>{change.value || "空白"}</TableCell>
          <TableCell>{change.via || "未記錄"}</TableCell><TableCell>{change.host || "未記錄"}</TableCell></TableRow>)}
      </TableBody></Table> : <p>還沒有修改紀錄</p>}</details>}
  </section>;
}
