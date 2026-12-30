import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { ArrowLeftRight, Check, ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, History, Loader2, Search, SlidersHorizontal, TriangleAlert, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { NV_BOM_FIELDS, readNvBomFile, type NvBomField, type NvBomFile, type NvBomMapping } from "./nvBomCompare";
import { bomCompareVerdicts, bomCompareSourceList, bomCompareVerdictLabel, compareBoms, filterBomCompareRows, type BomCompareFilter, type BomCompareResult, type BomCompareRow } from "./bomCompare";
import { findNvBomTable, individualNvSources, looksLikeOwnBom, readNvBomItems, readNvBomLayoutAt, readOwnBomFile as readOrcadFile, rememberNvBomLayout, type NvBomRead, type NvBomTableGuess, type OwnBom } from "./bomCompareSources";
import { Bom69PairPreview } from "./Bom69PairPreview";
import { Bom69MappingEditor } from "./Bom69MappingEditor";
import { guessManual69, readManual69, type Manual69, compareModes, compareBoardId, find69Table, require69Table, parse69Bom, read69BomFile, read69Right, type CompanyGroup, type CompareMode } from "./bomCompare69";
import { summarize69, topicLabels, type Topic, type Overview } from "./bom69Overview";
import { resolve69Groups } from "./bom69Decision";
import { useLineChecks } from "./useLineChecks";
import { useBomCompareArchive } from "./useBomCompareArchive";
import { LineChecks, LookupControls } from "./BomLineChecks";
import type { Finding } from "./bomManufacturerEvidence";
import { primaryDescription } from "./bomCompareExplanation";
import { auditLabels, type CompanyAudit, type SourceMatch } from "./bomCompare69Audit";
import { exportBomComparison, exportBomComparisonNv } from "./bomCompareExport";
import { BOM_COMPARE_NOTE_LIMIT, BOM_COMPARE_REVIEW_FILTERS, bomCompareMarkKey, countBomCompareReview, filterBomCompareByReview, readBomCompareMarks, setBomCompareMark, writeBomCompareMarks,
  type BomCompareMark, type BomCompareMarks, type BomCompareReviewFilter } from "./bomCompareReview";
import { applyBomCompareMarkPatches, bomCompareFileHash, bomCompareRunLabel as runLabel, bomCompareRunRecord, bomCompareRunTime, bomCompareStamp, findBomCompareFile, findBomCompareRun as findPair, sameBomCompareCounts,
  sameBomCompareLayout, sayBomCompareStoreFailure, type BomCompareMarkPatch, type BomCompareRun, type BomCompareStore, type BomCompareStoredFile } from "./bomCompareBoard";
import { bomCompareDelta, bomCompareDeltaExportRows, bomCompareDeltaLines, bomCompareDeltaSummary, bomCompareRowChange, bomCompareSince, type BomCompareSnapshot } from "./bomCompareDelta";
import { bomCompareStore } from "./bomCompareStorage";
import "./bomCompare.css";
import "./bom69Overview.css";
import { classify69, type Bucket69 } from "./bom69Queue";
import { check69Scope } from "./bom69Scope";
import { Bom69Workbench } from "./Bom69Workbench";
import "./bom69Workbench.css";

const queueLabels = { diff: "有差異", review: "待確認", single: "單邊位號", pass: "PASS" };

type ResultsFilter = BomCompareFilter & { queue?: Bucket69; topic?: Topic };

type NvSource = { scope?: string; file: NvBomFile; sheet: number; mapping: NvBomMapping; basis: NvBomTableGuess["basis"] | "manual" | "saved" | "none" };
type Side = "own" | "nv";
/** A file on screen, for saving: what it holds, the file itself when it was just chosen, where it is kept once the board has it. */
interface Held { book?: NvBomFile; manual?: Manual69; hash: string; file?: File; stored?: BomCompareStoredFile }
/**
 * What a board's window holds while the page is open, so closing the window throws nothing away and a save that is still
 * on its way when the window closes is finished and seen by the next one.
 */
interface Session {
  own: OwnBom | null; nv: NvSource | null; filter: ResultsFilter; review: BomCompareReviewFilter; open: string; marks: BomCompareMarks;
  /** Only the groups the comparison before did not have. */
  changed: boolean;
  runs: BomCompareRun[]; runId: string; held: Record<Side, Held | null>;
  /** Ticks and notes the board does not have yet. */
  queue: BomCompareMarkPatch[]; flight: Promise<unknown> | null; saves: Promise<unknown>;
  /** Files this window has read, by what they hold, and comparisons worked out from them: setting one against the one before fetches nothing twice. */
  files: { books69: Map<string, NvBomFile>; own: Map<string, OwnBom>; nv: Map<string, NvBomFile> }; snaps: Map<string, BomCompareSnapshot>;
}
type MarkPatch = Partial<Pick<BomCompareMark, "ok" | "note">>;
export interface BomCompareDialogProps {
  open: boolean; onOpenChange: (open: boolean) => void;
  /** The board these comparisons belong to. Without one nothing is kept beyond this page. */
  board?: { id: string; name: string };
  /** Who is saving, ticking and writing notes. */
  userName?: string;
  accountId?: string;
  /** 料號申請 edit rights. Without them the board's comparisons can be opened and exported, nothing more. */
  canEdit?: boolean;
  store?: BomCompareStore;
}

const PAGE = 200;
const EMPTY_FILTER: BomCompareFilter = { query: "", verdict: "all" };
const BLANK: NvBomMapping = { headerRow: 1, partNumber: null, mpn: null, manufacturer: null, description: null, qty: null, refs: null };
/** The six things the comparison reads from the NV table, the reference designator first: nothing works without it. */
const NV_FIELDS: Array<{ key: NvBomField; label: string; hint: string }> = [
  { key: "refs", label: "位號", hint: "R1、C12 這種零件位置；沒有這一欄就不能比" },
  { key: "partNumber", label: "NV 料號", hint: "NV 或代工廠自己的料號" },
  { key: "description", label: "描述", hint: "寫著容值、阻值、耐壓、尺寸的那一欄" },
  { key: "manufacturer", label: "廠商", hint: "製造商名稱，可以一格寫好幾家" },
  { key: "mpn", label: "廠商料號", hint: "製造商的料號（MPN），可以一格寫好幾個" },
  { key: "qty", label: "數量", hint: "用來檢查 NV 自己的數量和位號個數有沒有對上" },
];
/** Said in the reading line when no column was taken for NV's own part numbers, which would leave them blank everywhere. */
const NV_PART_NUMBER_MISSING = "沒找到 NV 料號那一欄：結果和匯出的 NV Part Number 會是空的。請按「調整 NV 欄位」指出料號在哪一欄。";
const BASIS: Record<NvSource["basis"], string> = {
  remembered: "照你上次調過的欄位讀", header: "照表頭名稱讀", content: "表頭名稱認不全，位號欄是看內容找到的，請確認", manual: "照你調的欄位讀", saved: "照這一次比對存下來的欄位讀", none: "",
};
/** One per board, by the board's id; "" is the window opened without a board. */
const sessions = new Map<string, Session>();
const lastMode = new Map<string, CompareMode>();
const modeSessions = { "orcad-nv": sessions, "69-nv": new Map<string, Session>(), "69-69": new Map<string, Session>() };
const newSession = (boardId: string): Session => ({ own: null, nv: null, filter: EMPTY_FILTER, review: "all", open: "", marks: boardId ? {} : readBomCompareMarks(), changed: false,
  runs: [], runId: "", held: { own: null, nv: null }, queue: [], flight: null, saves: Promise.resolve(), files: { books69: new Map(), own: new Map(), nv: new Map() }, snaps: new Map() });

const columnLetter = (column: number) => { let name = ""; for (let value = column; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + (value - 1) % 26) + name; return name; };
const count = (value: number) => value.toLocaleString();
const shown = (refs: string[], limit: number) => refs.length > limit ? `${refs.slice(0, limit).join("、")}…` : refs.join("、");

function FileSlot({ side, mode, name, detail, reading, error, kept, onFiles }: {
  mode: CompareMode;
  side: Side; name?: string; detail?: string; reading: boolean; error: string; kept: boolean; onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const title = side === "own" ? compareModes[mode].left : compareModes[mode].right;
  const orcad = side === "own" && mode === "orcad-nv";
  const kind = orcad ? "OrCAD 匯出的 .BOM 文字檔，一列一個位號" :
    side === "own" || mode === "69-69" ? "拖入公司 Excel，依插件位置比對，含 -S- 替代料" : "NV 給的 Excel（XLSX、XLS、XLSM）或 CSV";
  const drop = (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); setDragging(false); onFiles([...event.dataTransfer.files]); };
  return <section className="bc-slot" data-side={side} data-filled={name ? "" : undefined} data-dragging={dragging ? "" : undefined} aria-label={title}
    onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
    <div className="bc-slot-head">
      {orcad ? <FileText aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
      <div className="bc-slot-name"><strong>{title}</strong><span title={name ?? kind}>{reading ? "讀取中…" : name ?? kind}</span></div>
      {detail && !reading && <span className="bc-slot-count">{detail}</span>}
      <Button type="button" variant="outline" size="sm" disabled={reading} onClick={() => input.current?.click()}
        title={`${kind}${kept && name ? "。更換檔案會保留先前的比對紀錄" : ""}`}>
        {reading ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}{name ? "換一份" : "選擇檔案"}
      </Button>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={`選擇${title}`} accept={orcad ? ".bom,.txt,.tsv,.csv" : ".xlsx,.xls,.xlsm,.csv"}
        onChange={event => { onFiles([...(event.target.files ?? [])]); event.target.value = ""; }} />
    </div>
    {error && <p className="bc-error" role="alert">{error}</p>}
  </section>;
}

function LayoutEditor({ source, onChange, onDone }: { source: NvSource; onChange: (next: NvSource) => void; onDone: () => void }) {
  const sheet = source.file.sheets[source.sheet];
  const header = sheet.rows[source.mapping.headerRow - 1] ?? [];
  const width = Math.max(header.length, ...sheet.rows.slice(source.mapping.headerRow, source.mapping.headerRow + 20).map(row => row.length));
  const set = (key: NvBomField, column: number | null) => {
    const mapping = { ...source.mapping, [key]: column };
    // One column is one kind of data: taking it for something else frees it here.
    if (column) for (const field of NV_BOM_FIELDS) if (field.key !== key && mapping[field.key] === column) mapping[field.key] = null;
    onChange({ ...source, mapping, basis: "manual" });
  };
  return <div className="bc-layout" role="group" aria-label="NV BOM 欄位對應">
    <p className="bc-layout-lead">指出 NV 這份表格的每一欄是什麼。只有「位號」一定要有；其他欄有幾個就比幾個。</p>
    <div className="bc-layout-grid">
      {source.file.sheets.length > 1 && <label>工作表
        <select value={source.sheet} title="BOM 表格在哪一個工作表" onChange={event => {
          const index = Number(event.target.value), found = findNvBomTable({ ...source.file, sheets: [source.file.sheets[index]] });
          onChange({ ...source, sheet: index, mapping: found?.mapping ?? { ...BLANK }, basis: found?.basis ?? "none" });
        }}>{source.file.sheets.map((entry, index) => <option key={entry.name} value={index}>{entry.name}</option>)}</select>
      </label>}
      <label>表頭在第幾列
        <input type="number" min={1} max={Math.max(1, sheet.rows.length - 1)} value={source.mapping.headerRow} title="寫著欄位名稱的那一列；換了列，下面的欄位會重新辨認"
          onChange={event => onChange({ ...source, mapping: readNvBomLayoutAt(sheet, Math.max(1, Math.min(sheet.rows.length - 1, Number(event.target.value) || 1))), basis: "manual" })} />
      </label>
      {NV_FIELDS.map(field => <label key={field.key} data-required={field.key === "refs" ? "" : undefined}><span>{field.label}{field.key === "refs" && <em>必要</em>}</span>
        <select value={source.mapping[field.key] ?? ""} title={field.hint} aria-invalid={field.key === "refs" && !source.mapping.refs ? true : undefined}
          onChange={event => set(field.key, event.target.value ? Number(event.target.value) : null)}>
          <option value="">{field.key === "refs" ? "還沒選" : "這份沒有這一欄"}</option>
          {Array.from({ length: width }, (_, index) => <option key={index} value={index + 1}>{columnLetter(index + 1)} · {header[index]?.trim() || "（表頭空白）"}</option>)}
        </select>
      </label>)}
    </div>
    <div className="bc-layout-foot">
      <span>調過的欄位會記在這台電腦，下次同樣表頭的檔案會自動照這樣讀。</span>
      <Button type="button" size="sm" onClick={onDone} disabled={!source.mapping.refs} title="收起欄位對應，回到比對結果"><Check aria-hidden="true" />完成</Button>
    </div>
  </div>;
}

function Verdict({ row, overview }: { row: BomCompareRow; overview?: Overview }) {
  return <span className="bc-verdict" data-verdict={overview?.tone ?? row.verdict}>{overview?.label ?? bomCompareVerdictLabel(row.verdict, row.mode)}</span>;
}

function Description({ row, overview }: { row: BomCompareRow; overview?: Overview }) {
  if (overview) return <span className="b69-answer"><span>{overview.text}</span>{overview.detail && <small>{overview.detail}</small>}</span>;
  const text = primaryDescription(row);
  return <span title={text}>{text}</span>;
}

function MatchList({ hits, other = false }: { hits: SourceMatch[]; other?: boolean }) {
  if (!hits.length) return null;
  return <>
      <h4>{other ? "在哪些位號找到" : "這個位號有這些料，廠牌和完整料號都跟 NV 一樣"}（{count(hits.length)} 筆）</h4>
      <ul>{hits.map(({ line, parent, source, caution }) => <li key={line.line}>
        <div><b>{line.partNumber || "未填 PEGA 料號"}</b><small>69 第 {line.line} 列 · {parent.line === line.line ? "主料" : "替代料"}</small></div>
        <div>{source.manufacturer} {source.mpn}<small>NV 第 {source.row} 列 · {source.partNumber || "未填料號"}</small></div>
        {other && <div>列在 {shown(parent.refs, 2)}<small>主料 {parent.partNumber || "未填"} · 69 第 {parent.line} 列</small>
          {parent.refs.length > 2 && <details><summary>看全部 {parent.refs.length} 個位號</summary>{parent.refs.join("、")}</details>}</div>}
        <div className={caution ? "bc-source-note" : undefined}>{other && <small>原位號的承認狀態</small>}{line.approval || "沒填是否已核准"}
          {caution && caution !== "沒填是否已核准" && <small>{caution}</small>}</div>
      </li>)}</ul>
  </>;
}

function SourceDetail({ audit }: { audit: CompanyAudit }) {
  return <section className="bc-source-detail" data-audit={audit.kind} aria-label="料源分析">
    <p><strong>{auditLabels[audit.kind]}</strong>{audit.reason}</p>
    <p><strong>接下來怎麼做</strong>{audit.action}</p>
    {audit.note && <p className="bc-source-note">{audit.note}</p>}
    <MatchList hits={audit.matches} />
    <MatchList hits={audit.candidates} other />
  </section>;
}

/**
 * The cell shows as many references as fit; the pointer on it lists every one at once (2026-12-05: 「我的位號一定能全部看到，
 * 滑鼠移動上去應該就能看得到」). The card stays while the pointer is on it, so a long list can be scrolled and copied.
 */
function RefsCell({ row, opened }: { row: BomCompareRow; opened: boolean }) {
  // An opened row lists every reference right under it; a card on top of that would only cover it.
  if (opened) return <span className="bc-refs" data-testid="bom-compare-refs">{shown(row.refs, 12)}</span>;
  return <HoverCard openDelay={80} closeDelay={160}>
    <HoverCardTrigger asChild><span className="bc-refs" data-testid="bom-compare-refs">{shown(row.refs, 12)}</span></HoverCardTrigger>
    <HoverCardContent align="start" side="bottom" sideOffset={4} collisionPadding={12} className="bc-refs-card" data-testid="bom-compare-refs-card"
      onClick={event => event.stopPropagation()}>
      <strong>位號（{count(row.refs.length)} 個）</strong>
      <p>{row.refs.join("、")}</p>
    </HoverCardContent>
  </HoverCard>;
}

/**
 * A note is typed here and kept by itself: no save button. What is being typed is never replaced from outside.
 * One line in the table; a note longer than the field shows whole when the pointer is on it, and the field widens while it is typed in.
 */
function NoteInput({ value, label, who, readOnly, onCommit }: { value: string; label: string; who: string; readOnly: boolean; onCommit: (note: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const [peek, setPeek] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<number>();
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const flush = () => { window.clearTimeout(timer.current); if (pending.current !== null) { const note = pending.current; pending.current = null; commit.current(note); } };
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  // A row that leaves the list while its note is half a second from being kept still keeps it.
  useEffect(() => flush, []);
  // A note that fits is already all there; only a cut one needs the card.
  const cut = () => Boolean(field.current && field.current.scrollWidth > field.current.clientWidth + 1);
  return <TooltipPrimitive.Root open={peek && !editing} onOpenChange={next => setPeek(next && Boolean(draft) && (cut() || Boolean(who)))}>
    <TooltipPrimitive.Trigger asChild>
      <input ref={field} className="bc-note" value={draft} maxLength={BOM_COMPARE_NOTE_LIMIT} placeholder={readOnly ? "沒有留言" : "留言"} aria-label={label} readOnly={readOnly}
        title={draft ? undefined : readOnly ? "這個帳號只能看；寫留言需要料號申請的編輯權限" : "想記下來的話寫這裡，例如「已和 NV 確認，下一版會改」。打完就存，不用按儲存；匯出 Excel 也會帶出去"}
        onFocus={() => { focused.current = true; setEditing(true); }}
        onChange={event => { const note = event.target.value; setDraft(note); pending.current = note; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 600); }}
        onBlur={() => { focused.current = false; setEditing(false); flush(); }}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
    </TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content side="left" align="center" sideOffset={8} collisionPadding={12} className="bc-refs-card bc-note-card" data-testid="bom-compare-note-card">
        <strong>留言</strong><p>{draft}</p>{who && <small>{who}</small>}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>;
}

/**
 * The tick says 「看過了，這一組沒問題」; the note is free text. Neither opens or closes the row they sit in.
 * The tick is the last thing in the row, so the note can widen to its left while it is typed in and never cover it.
 */
function ReviewCell({ row, mark, shared, readOnly, onMark }: { row: BomCompareRow; mark?: BomCompareMark; shared: boolean; readOnly: boolean; onMark: (patch: MarkPatch) => void }) {
  const name = shown(row.refs, 3);
  // On a board the tick and the note are everyone's: say whose this one is.
  const who = mark?.by ? [mark.by, bomCompareRunTime(mark.at)].join("　") : "";
  const tick = readOnly ? mark?.ok ? `已打勾：看過、沒問題${who ? `（${who}）` : ""}` : "還沒打勾。這個帳號只能看；打勾需要料號申請的編輯權限"
    : mark?.ok ? `已打勾：看過、沒問題${who ? `（${who}）` : ""}。再按一次取消`
    : shared ? "看過這一組、確定沒問題就打勾。跟著這個板子存，換一台電腦、同事打開都看得到；同一組內容沒變的話下次再比還在"
    : "看過這一組、確定沒問題就打勾。記在這台電腦，同一組內容沒變的話下次再比還在";
  return <div className="bc-review" data-readonly={readOnly ? "" : undefined} onClick={event => event.stopPropagation()}>
    <NoteInput value={mark?.note ?? ""} label={`${name} 的留言`} who={who} readOnly={readOnly} onCommit={note => onMark({ note })} />
    <label className="bc-ok" title={tick}>
      <input type="checkbox" checked={mark?.ok ?? false} disabled={readOnly} aria-label={`${name} 看過沒問題`} onChange={event => onMark({ ok: event.target.checked })} />
      <span aria-hidden="true"><Check /></span>
    </label>
  </div>;
}

function CompanyDetail({ label, group, audit }: { label: string; group?: CompanyGroup; audit?: CompanyAudit }) {
  return <dl><dt>{label}{group && <small>Excel 第 {group.line} 列</small>}</dt>
    {!group ? <dd className="bc-absent">沒有這個位號</dd> : <>
      <dd><span>主件料號</span>{group.partNumber || "—"}</dd>
      <dd><span>品名</span>{group.name || "—"}</dd>
      <dd><span>規格</span>{group.description || "—"}</dd>
      <dd><span>用量</span>{[group.qty, group.mount, group.notFitted ? "不上件" : "", group.approval].filter(Boolean).join(" · ") || "—"}</dd>
      <dd><span>替代料 ({group.alternates.length})</span>{group.alternates.length ? <ul>{group.alternates.map(alt =>
        <li key={alt.line} data-match={audit?.matches.some(m => m.line.line === alt.line) ? "" : undefined}>
          <strong>{alt.partNumber}</strong> · {alt.description || alt.name} {audit && alt.name && alt.description && <>· {alt.name} </>}<small>第 {alt.line} 列 {alt.approval}</small>
        </li>)}</ul> : "無"}</dd>
    </>}
  </dl>;
}

function RowDetail({ row, lines, since }: { row: BomCompareRow; lines?: Finding[]; since?: string }) {
  const { left, right } = compareModes[row.mode ?? "orcad-nv"];
  const originals = (
    <div className="bc-detail-sides">
      {row.mode ? <CompanyDetail label={left} group={row.companyA} audit={row.audit} /> : <dl><dt>我的 BOM</dt>{row.own ? <>
        <dd><span>料號</span>{row.own.partNumber || "（沒寫）"}</dd><dd><span>品名</span>{row.own.name || "（沒寫）"}</dd>
        <dd><span>Description</span>{row.own.description || "（沒寫）"}</dd><dd><span>安裝方式</span>{row.own.mount || "（沒寫）"}</dd>
        {row.own.notFitted && <dd><span>上件</span>不上件（Optional = {row.own.optional}）</dd>}
      </> : <dd className="bc-absent">沒有這個位號</dd>}</dl>}
      {row.mode === "69-69" ? <CompanyDetail label={right} group={row.companyB} /> : <dl><dt>NV 的 BOM{row.nv && <small>Excel 第 {row.group69?.winner?.nvSource?.row ?? row.nv.row} 列</small>}</dt>{row.nv ? <>
        <dd><span>料號</span>{row.nv.partNumber || "（沒寫）"}</dd><dd><span>描述</span>{row.nv.description || "（沒寫）"}</dd>
        <dd><span>安裝方式</span>{row.nv.mount || "（沒寫）"}</dd>{row.nv.notFitted && <dd><span>上件</span>不上件</dd>}
        <dd><span>廠商料號</span><ul>{individualNvSources(row.nv.sources).filter(source => source.mpn || source.manufacturer).map((source, index) => {
          const winner = row.group69?.winner;
          const matched = winner ? winner.nvSource?.row === source.row && winner.nvSource.mpn === source.mpn : row.mpnMatch && source.mpn === row.mpnMatch;
          return <li key={index} data-match={matched ? "" : undefined}>
            {[source.manufacturer, source.mpn].filter(Boolean).join(" ")}{source.alternate && <small>替代料</small>}{matched && <small>{winner ? (winner.main ? "主料符合" : "替代料符合") : row.mpn === "near" ? "請確認料號結尾" : "主料的廠商料號"}</small>}</li>;
        })}
          {!row.nv.sources.some(source => source.mpn || source.manufacturer) && <li>（沒寫）</li>}</ul></dd>
      </> : <dd className="bc-absent">沒有這個位號</dd>}</dl>}
    </div>
  );
  return <div className="bc-detail">
    {!lines && row.mode !== "69-69" && <p className="bc-expanded-description">{primaryDescription(row)}</p>}
    <p className="bc-detail-refs"><strong>位號（{count(row.refs.length)}）</strong>{row.refs.join("、")}</p>
    {!lines && row.differences.length > 0 && <table className="bc-detail-diff"><thead><tr><th scope="col">不同的項目</th><th scope="col">{left}</th><th scope="col">{right}</th></tr></thead>
      <tbody>{row.differences.map(difference => <tr key={difference.label}><th scope="row">{difference.label}</th><td>{difference.own}</td><td>{difference.nv}</td></tr>)}</tbody></table>}
    {row.note && <p className="bc-detail-note"><TriangleAlert aria-hidden="true" />{row.note}</p>}
    {lines && <LineChecks lines={lines} winnerLine={row.group69?.winner?.line.line} />}
    {lines ? <div className="b69-more">
      {row.audit && <details><summary>核對建議{row.audit.candidates.length > 0 && "及其他位號的 PEGA 料號"}</summary><SourceDetail audit={row.audit} /></details>}
      <details><summary>查看兩份 BOM 原文</summary>{!row.group69?.winner && <p>{primaryDescription(row)}</p>}{originals}</details>
      {since && <span>{since}</span>}
    </div> : <>{row.audit && <SourceDetail audit={row.audit} />}{originals}</>}
    {!lines && row.compared.length > 0 && <p className="bc-detail-compared">已比對 {row.compared.join("、")}</p>}
  </div>;
}

export default function BomCompareDialog(props: BomCompareDialogProps) {
  const id = props.board?.id ?? "";
  const [mode, setMode] = useState<CompareMode>(() => lastMode.get(id) ?? "orcad-nv");
  return <BomCompareSession key={mode} {...props} mode={mode} onMode={next => { lastMode.set(id, next); setMode(next); }} />;
}

function BomCompareSession({ open, onOpenChange, board, userName = "", accountId = "", canEdit = true, store = bomCompareStore, mode, onMode }:
  BomCompareDialogProps & { mode: CompareMode; onMode: (mode: CompareMode) => void }) {
  const compact = useIsCompactLayout();
  const boardId = compareBoardId(board?.id ?? "", mode);
  const sessions = modeSessions[mode];
  const labels = compareModes[mode];
  const company = mode !== "orcad-nv", both69 = mode === "69-69";
  const readOwnBomFile = company ? read69BomFile : readOrcadFile;
  const bomCompareRunLabel = (entry: BomCompareRun, index: number, previous?: BomCompareRun) => runLabel(entry, index, previous, mode);
  const rightTable = (file: NvBomFile) => {
    if (both69) return require69Table(file);
    if (company && find69Table(file)) throw new Error("這份是公司 69 BOM。要比較兩份公司檔，請切換到「69 BOM ↔ 69 BOM」。");
    return findNvBomTable(file);
  };
  const [session] = useState<Session>(() => sessions.get(boardId) ?? newSession(boardId));
  const [own, setOwn] = useState<OwnBom | null>(session.own);
  const [nv, setNv] = useState<NvSource | null>(session.nv);
  const [reading, setReading] = useState<Record<Side, boolean>>({ own: false, nv: false });
  const [errors, setErrors] = useState<Record<Side, string>>({ own: "", nv: "" });
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [filter, setFilter] = useState<ResultsFilter>(session.filter);
  const [filesOpen, setFilesOpen] = useState(false);
  const [review, setReview] = useState<BomCompareReviewFilter>(session.review);
  const [changedOnly, setChangedOnly] = useState(session.changed);
  // The comparisons before the one on screen, newest first, read again to tell which groups were there already.
  const [history, setHistory] = useState<{ key: string; snaps: BomCompareSnapshot[]; loading: boolean; error?: string } | null>(null);
  const [historyTry, setHistoryTry] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deltaOpen, setDeltaOpen] = useState(false);
  const [marks, setMarks] = useState<BomCompareMarks>(session.marks);
  const [kept, setKept] = useState(true);
  const [opened, setOpened] = useState(session.open);
  // The board's record: being read, there, or out of reach (then the window works as it does without a board).
  const [record, setRecord] = useState<"loading" | "ready" | "off">(boardId ? "loading" : "off");
  const [recordError, setRecordError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [runs, setRuns] = useState<BomCompareRun[]>(session.runs);
  const [runId, setRunId] = useState(session.runId);
  const [restoring, setRestoring] = useState("");
  const [openError, setOpenError] = useState<{ text: string; run: BomCompareRun } | null>(null);
  const [saving, setSaving] = useState<"" | "saving" | "saved" | "failed">("");
  const [saveError, setSaveError] = useState("");
  const [saveTry, setSaveTry] = useState(0);
  const [markError, setMarkError] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [notesOpen, setNotesOpen] = useState(false);
  const [exporting, setExporting] = useState<false | "all" | "nv">(false);
  const [exported, setExported] = useState("");
  const request = useRef<Record<Side, number>>({ own: 0, nv: 0 });
  const live = useRef(true);
  const flushTimer = useRef<number>();
  /** The pair and layout last handed to the board, so one comparison is saved once. */
  const tried = useRef("");
  // What is on screen now, for work that finishes later.
  const now = useRef({ marks, runs, record, own, nv });
  now.current = { marks, runs, record, own, nv };
  useEffect(() => { Object.assign(session, { own, nv, filter, review, changed: changedOnly, open: opened, marks, runs, runId }); sessions.set(boardId, session); }, [sessions, session, boardId, own, nv, filter, review, changedOnly, opened, marks, runs, runId]);
  useEffect(() => { setLimit(PAGE); }, [filter, review, changedOnly]);
  const shared = Boolean(boardId) && record !== "off";
  const canMark = shared ? canEdit : true;
  const showMarks = (next: BomCompareMarks) => { now.current.marks = next; setMarks(next); };

  /**
   * Ticks and notes go to the board a moment after the last one, on the freshest copy, so a colleague's are kept.
   * Until the board has them this computer holds them too (see mark), so nothing is lost when the page closes first.
   */
  async function flushMarks() {
    window.clearTimeout(flushTimer.current);
    if (session.flight || !session.queue.length || !boardId || now.current.record !== "ready" || !canEdit) return;
    const sending = session.queue.splice(0);
    session.flight = store.saveMarks(boardId, sending).then(saved => {
      const local = readBomCompareMarks(), had = Object.keys(local).length;
      for (const entry of sending) if (local[entry.key] && local[entry.key].at <= entry.at) delete local[entry.key];
      if (Object.keys(local).length !== had) writeBomCompareMarks(local);
      session.marks = applyBomCompareMarkPatches(saved, session.queue);
      if (live.current) { showMarks(session.marks); setMarkError(""); }
      return true;
    }, failure => {
      session.queue.unshift(...sending);
      if (live.current) setMarkError(sayBomCompareStoreFailure(failure, "把打勾和留言存進這個板子"));
      return false;
    }).then(done => { session.flight = null; if (done && session.queue.length) void flushMarks(); });
    await session.flight;
  }
  function mark(row: BomCompareRow, patch: MarkPatch) {
    if (!canMark) return;
    const key = bomCompareMarkKey(row), at = new Date();
    const next = setBomCompareMark(now.current.marks, key, patch, at, shared ? userName : "");
    showMarks(next);
    const local = readBomCompareMarks(), made = next[key];
    // A tick taken back on a board is kept here as taken back until the board has it; without a board it is simply gone.
    if (made) local[key] = { ok: made.ok, note: made.note, at: made.at }; else if (shared) local[key] = { ok: false, note: "", at: at.toISOString() }; else delete local[key];
    const stored = writeBomCompareMarks(local);
    if (!shared) { setKept(stored); return; }
    session.queue.push({ key, patch, at: at.toISOString(), by: userName });
    window.clearTimeout(flushTimer.current); flushTimer.current = window.setTimeout(() => void flushMarks(), 700);
  }
  useEffect(() => {
    live.current = true;
    // What was ticked in the last moment still goes to the board after the window is closed.
    return () => { live.current = false; void flushMarks(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the life of the window
  }, []);

  /**
   * The two files of a comparison the board keeps, read: from what this window already read when it has them (the
   * same content is the same file), fetched otherwise. Nothing is chosen by hand.
   */
  async function readRun(entry: BomCompareRun) {
    // The readers tell the kind of file by its name: the files get back the names they were chosen with.
    const ownOf = async () => {
      if (mode === "69-nv") {
        const book = session.files.books69.get(entry.own.hash) ?? await readNvBomFile(new File([await store.getFile(entry.own)], entry.own.name));
        session.files.books69.set(entry.own.hash, book);
        return entry.layout?.own69 ? readManual69(book, entry.layout.own69) : parse69Bom(book);
      }
      return session.files.own.get(entry.own.hash) ?? readOwnBomFile(new File([await store.getFile(entry.own)], entry.own.name));
    };
    const nvOf = async () => session.files.nv.get(entry.nv.hash) ?? readNvBomFile(new File([await store.getFile(entry.nv)], entry.nv.name));
    const [bom, read] = await Promise.all([ownOf(), nvOf()]);
    session.files.own.set(entry.own.hash, bom); session.files.nv.set(entry.nv.hash, read);
    const layout = entry.layout && read.sheets[entry.layout.sheet] ? entry.layout : null, found = layout ? null : rightTable(read);
    return { bom: { ...bom, name: entry.own.name }, read: { ...read, name: entry.nv.name }, layout, found };
  }
  const snapKey = (entry: BomCompareRun) => `${entry.id}|${JSON.stringify(entry.layout)}`;
  /** A kept comparison worked out again without showing it, to set the one on screen against it. */
  async function snapshotOf(entry: BomCompareRun): Promise<BomCompareSnapshot> {
    const kept = session.snaps.get(snapKey(entry));
    if (kept) return kept;
    const { bom, read, layout, found } = await readRun(entry);
    const mapping = layout?.mapping ?? found?.mapping, sheetOf = read.sheets[layout?.sheet ?? found?.sheet ?? 0];
    if (!mapping?.refs || !sheetOf) throw new Error(labels.right + " 讀不出位號");
    const items = both69 ? read69Right(sheetOf, mapping.headerRow) : readNvBomItems(sheetOf, mapping, mode === "69-nv" ? { scope: layout?.scope } : undefined), snap = { own: bom, nv: items, result: resolve69Groups(compareBoms(bom, items, read.sheets)) };
    session.snaps.set(snapKey(entry), snap);
    return snap;
  }

  /** Opens a comparison the board keeps: its two files are read again, nothing has to be uploaded. */
  async function openRun(entry: BomCompareRun) {
    const token = { own: ++request.current.own, nv: ++request.current.nv };
    const mine = () => token.own === request.current.own && token.nv === request.current.nv;
    setRestoring(entry.id); setOpenError(null); setErrors({ own: "", nv: "" }); setReading({ own: false, nv: false }); setExported("");
    try {
      const { bom, read, layout, found } = await readRun(entry);
      if (!mine()) return;
      session.held = { own: { hash: entry.own.hash, stored: entry.own, book: session.files.books69.get(entry.own.hash), manual: layout?.own69 }, nv: { hash: entry.nv.hash, stored: entry.nv } };
      setOwn(bom);
      setNv(layout ? { file: read, sheet: layout.sheet, mapping: layout.mapping, scope: layout.scope, basis: "saved" } : { file: read, sheet: found?.sheet ?? 0, mapping: found?.mapping ?? { ...BLANK }, basis: found?.basis ?? "none" });
      setRunId(entry.id); setSaving(""); setLayoutOpen(!layout && (!found || found.basis === "content")); setOpened(""); setLimit(PAGE);
    } catch (failure) {
      if (mine()) setOpenError({ text: sayBomCompareStoreFailure(failure, `打開 ${bomCompareRunTime(entry.createdAt)} 那一次比對`), run: entry });
    } finally { setRestoring(current => current === entry.id ? "" : current); }
  }

  useEffect(() => {
    if (!boardId) return;
    let current = true;
    setRecord("loading"); setRecordError("");
    // Ticks of the window that was just closed may still be on their way: they are read back, not raced.
    Promise.resolve(session.flight).then(() => store.load(boardId)).then(stored => {
      if (!current) return;
      setRuns(stored.runs); now.current.runs = stored.runs;
      showMarks(applyBomCompareMarkPatches(stored.marks, session.queue));
      now.current.record = "ready"; setRecord("ready");
      if (session.queue.length) void flushMarks();
      // Nothing chosen yet: the board's last comparison opens by itself, so nothing has to be uploaded again.
      if (!now.current.own && !now.current.nv && !request.current.own && !request.current.nv && stored.runs.length) void openRun(stored.runs[stored.runs.length - 1]);
    }, failure => {
      if (!current) return;
      now.current.record = "off"; setRecord("off"); setRecordError(sayBomCompareStoreFailure(failure, "讀這個板子的比對紀錄"));
      // What this computer holds is what there is to show.
      showMarks({ ...now.current.marks, ...readBomCompareMarks() });
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the board again only for another board or 「再讀一次」
  }, [boardId, store, attempt]);

  async function take(side: Side | "auto", file: File, second?: File) {
    const targets: Side[] = side === "auto" ? ["own", "nv"] : [side];
    const tokens = targets.map(target => ++request.current[target]);
    const current = (target: Side, index: number) => request.current[target] === tokens[index];
    const busy = (value: boolean) => {
      const changes = Object.fromEntries(targets.filter(current).map(target => [target, value]));
      setReading(previous => ({ ...previous, ...changes }));
    };
    busy(true);
    setErrors(previous => side === "auto" ? { own: "", nv: "" } : { ...previous, [side]: "" });
    setExported(""); setOpenError(null);
    try {
      const files = second ? [file, second] : [file];
      const books = side === "auto" && !both69 ? await Promise.all(files.map(readNvBomFile)) : [];
      const sides: Side[] = files.map((_, index) => {
        if (side !== "auto") return side;
        if (both69) return index || (!second && own && !nv) ? "nv" : "own";
        return find69Table(books[index]) ? "own" : "nv";
      });
      if (second && mode === "69-nv" && sides[0] === "nv" && sides[1] === "nv") {
        const hinted = books.map(raw => guessManual69(raw));
        const match = hinted.map((item,i) => !!item.pn && !!item.refs && /pega|69\s*bom/i.test(books[i].sheets[item.sheet]?.rows[item.headerRow - 1]?.[item.pn - 1] ?? ""));
        if (match[0] !== match[1]) sides[match[0] ? 0 : 1] = "own";
        else throw new Error("無法分辨兩份檔案。請分別放到 69 和 NV 的選檔區，再按「手動調整比對」。");
      }
      if (second && sides[0] === sides[1]) throw new Error("請放入一份公司 69 BOM 和一份 NV BOM。兩份公司檔請切換到「69 BOM ↔ 69 BOM」。");
      const apply = await Promise.all(files.map((input, index) => prepare(sides[index], input, books[index])));
      if (!live.current || !targets.every(current)) return;
      apply.forEach(commit => commit());
      if (mode === "69-nv") {
        setFilter(EMPTY_FILTER); setReview("all"); setChangedOnly(false); setLimit(PAGE);
      }
      setOpened(""); setRunId(""); setSaving("");
    } catch (failure) {
      if (live.current && targets.every(current)) setErrors(previous => ({ ...previous, [side === "auto" ? "own" : side]:
        failure instanceof Error ? failure.message : "這份檔案讀不出來，請確認檔案沒有損壞後再選一次。" }));
    } finally {
      if (live.current) busy(false);
    }
  }

  // Stage both sides before applying a two-file drop. A failed read must never save a new A against the previous B.
  async function prepare(side: Side, file: File, book?: NvBomFile) {
    if (side === "own") {
      async function readLeft(): Promise<{ bom: OwnBom | null; raw?: NvBomFile }> {
        if (mode !== "69-nv") return { bom: book ? parse69Bom(book) : await readOwnBomFile(file) };
        const raw = book ?? await readNvBomFile(file);
        try { return { raw, bom: parse69Bom(raw) }; }
        catch {
          // Keep a readable workbook even with unfamiliar headings. No result is saved until the user maps it.
          if (!raw.sheets.length) throw new Error("69 BOM 中找不到工作表。");
          return { raw, bom: null };
        }
      }
      const [{ bom, raw }, hash] = await Promise.all([readLeft(), bomCompareFileHash(file)]);
      return () => {
        if (raw) session.files.books69.set(hash, raw);
        if (bom) session.files.own.set(hash, bom);
        session.held.own = { hash, file, book: raw }; tried.current = "";
        setOwn(bom);
        if (raw && nv && (!nv.mapping.refs || nv.basis === "content")) setLayoutOpen(true);
        if (!bom) setErrors(current => ({ ...current, own: "尚未讀到 69 位號。選好兩份檔案後，請按「手動調整比對」。" }));
      };
    }
    if (await looksLikeOwnBom(file)) throw new Error(company ? "這份是 OrCAD 的 BOM，請切換到「OrCAD ↔ NV」。" : `「${file.name}」是 OrCAD 匯出的 BOM。我的 BOM 請放左邊那一格；這一格放 NV 給的 Excel。`);
    const [read, hash] = await Promise.all([book ?? readNvBomFile(file), bomCompareFileHash(file)]);
    const found = rightTable(read);
    if (both69 && found) read69Right(read.sheets[found.sheet], found.mapping.headerRow);
    return () => {
      session.files.nv.set(hash, read);
      session.held.nv = { hash, file }; tried.current = "";
      setNv({ file: read, sheet: found?.sheet ?? 0, mapping: found?.mapping ?? { ...BLANK }, basis: found?.basis ?? "none" });
      setLayoutOpen(mode !== "69-nv" ? !found || found.basis === "content" : !!session.held.own?.book && (!found || found.basis === "content"));
    };
  }

  /** A file dropped on a slot goes there. For two company files, the first is A and the second is B. */
  async function accept(files: File[], side?: Side) {
    if (!files.length) return;
    if (company && (!side || files.length > 1)) {
      if (files.length > 2) setErrors(current => ({ ...current, own: "一次只能比對兩份檔案。" }));
      else await take("auto", files[0], files[1]);
      return;
    }
    if (side) { if (files.length > 1) setErrors(current => ({ ...current, [side]: "這一格只放一份檔案；兩份一起拖的話，請拖到視窗空白處，會自動分開。" })); else await take(side, files[0]); return; }
    const sides = await Promise.all(files.slice(0, 2).map(async file => (await looksLikeOwnBom(file)) ? "own" as const : "nv" as const));
    if (files.length > 2 || sides.length === 2 && sides[0] === sides[1]) {
      setErrors(current => ({ ...current, [sides[0]]: files.length > 2 ? "一次只比兩份：一份我的 BOM、一份 NV 的 BOM。" : sides[0] === "own" ? "這兩份都是 OrCAD 的 BOM。NV 的那一份要是 Excel 或 CSV。" : "這兩份都不是 OrCAD 的 BOM 文字檔。我的那一份請放 OrCAD 匯出的 .BOM。" }));
      return;
    }
    await Promise.all(files.slice(0, 2).map((file, index) => take(sides[index], file)));
  }

  const ownBook = mode === "69-nv" ? session.held.own?.book : undefined;
  const own69 = mode === "69-nv" ? session.held.own?.manual : undefined;
  const editorLayout = useMemo(() => layoutOpen && ownBook ? own69 ?? guessManual69(ownBook) : undefined, [layoutOpen, ownBook, own69]);
  const editing69 = !!(editorLayout && nv);
  const sheet = nv?.file.sheets[nv.sheet];
  const [accepted, setAccepted] = useState<ReturnType<typeof check69Scope>>();
  const input = useMemo<{ nvRead?: NvBomRead; check?: ReturnType<typeof check69Scope>; error?: string }>(() => {
    if (!nv || !sheet || !nv.mapping.refs || (!own && !both69)) return {};
    try {
      const nvRead = both69 ? read69Right(sheet, nv.mapping.headerRow) : readNvBomItems(sheet, nv.mapping, mode === "69-nv" ? { scope: nv.scope } : undefined);
      const check = mode === "69-nv" && own ? check69Scope(own, nvRead, nv.file.name + " " + sheet.name, board?.name) : undefined;
      return { nvRead, check };
    } catch (failure) { return { error: failure instanceof Error ? failure.message : "NV 的 BOM 讀不出位號，請調整欄位。" }; }
  }, [own, nv, sheet, both69, mode, board?.name]);
  const check = input.check;
  const blocked = !!check?.warning && check !== accepted;
  const scopes = input.nvRead?.aml?.scopes;
  const scopeName = scopes?.find(entry => entry.id === nv?.scope)?.name;
  const compared = useMemo<{ result?: BomCompareResult; nvRead?: NvBomRead; error?: string }>(() => {
    if (blocked || !input.nvRead || !own || !nv) return input;
    try {
      return { result: compareBoms(own, input.nvRead, nv.file.sheets), nvRead: input.nvRead };
    } catch (failure) { return { error: failure instanceof Error ? failure.message : "NV 的 BOM 讀不出位號，請調整欄位。" }; }
  }, [blocked, input, own, nv]);
  const checks = useLineChecks(compared.result, accountId, open && !layoutOpen && !reading.own && !reading.nv && !restoring);
  const { findings } = checks;
  const result = useMemo(() => compared.result && resolve69Groups(compared.result, findings), [compared.result, findings]);
  const overview = useMemo(() => result?.audit ? summarize69(result.rows, findings) : null, [result, findings]);
  const analysis = useMemo(() => {
    if (!result || !overview) return null;
    const counts = { diff: 0, review: 0, single: 0, pass: 0 };
    const byId = new Map(result.rows.map(row => {
      const answer = classify69(row, findings.get(row.id) ?? [], overview.summaries.get(row.id)!);
      counts[answer.bucket]++;
      return [row.id, answer] as const;
    }));
    return { counts, byId };
  }, [overview, findings, result]);
  const summaryOf = (row: BomCompareRow) => overview?.summaries.get(row.id);
  const rightCount = result?.refs.nv ?? compared.nvRead?.items.reduce((total, item) => total + item.refs.length, 0);
  const runNumber = (id: string) => runs.findIndex(entry => entry.id === id) + 1;
  const shownRun = runs.find(entry => entry.id === runId);

  // The comparisons before the one on screen, newest first: before the kept one that is open, all of them for one not kept yet.
  const earlier = useMemo(() => {
    if (!result) return [];
    const at = shownRun ? runs.indexOf(shownRun) : runs.length;
    return runs.slice(0, Math.max(0, at)).reverse();
  }, [result, runs, shownRun]);
  const historyKey = earlier.map(snapKey).join(",");
  const baseRun = earlier[0];
  useEffect(() => {
    if (!result || !earlier.length) { setHistory(null); return; }
    let current = true;
    setHistory(previous => previous?.key === historyKey && previous.snaps.length && !previous.error ? previous : { key: historyKey, snaps: [], loading: true });
    void (async () => {
      const snaps: BomCompareSnapshot[] = [];
      let alive = new Set(result.rows.map(bomCompareMarkKey));
      for (const entry of earlier) {
        let snap: BomCompareSnapshot;
        try { snap = await snapshotOf(entry); }
        catch (failure) {
          if (current) setHistory({ key: historyKey, snaps, loading: false, error: sayBomCompareStoreFailure(failure, `讀第 ${runNumber(entry.id)} 次比對來對照`) });
          return;
        }
        if (!current) return;
        snaps.push(snap);
        const had = new Set(snap.result.rows.map(bomCompareMarkKey));
        alive = new Set([...alive].filter(key => had.has(key)));
        // Further back only matters to groups that have been there without a gap so far.
        if (!alive.size) break;
        setHistory({ key: historyKey, snaps: [...snaps], loading: true });
      }
      if (current) setHistory({ key: historyKey, snaps, loading: false });
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the comparisons before are named by historyKey; files come from the session's cache
  }, [historyKey, historyTry, result]);
  const historyNow = history?.key === historyKey ? history : null;
  /** Group fingerprint → the first comparison it has been in exactly so; a group left out is new this time. */
  const since = useMemo(() => result && historyNow?.snaps.length
    ? bomCompareSince(result.rows.map(bomCompareMarkKey), historyNow.snaps.map((snap, index) => ({ number: runNumber(earlier[index].id), keys: new Set(snap.result.rows.map(bomCompareMarkKey)) })))
    : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runNumber reads runs, which earlier follows
  [result, historyNow, earlier]);
  const delta = useMemo(() => historyNow?.snaps[0] && result && own && compared.nvRead ? bomCompareDelta(historyNow.snaps[0], { own, nv: compared.nvRead, result }) : null,
    [historyNow, result, own, compared.nvRead]);
  const replaced = baseRun ? { own: (shownRun?.own.hash ?? session.held.own?.hash) !== baseRun.own.hash, nv: (shownRun?.nv.hash ?? session.held.nv?.hash) !== baseRun.nv.hash } : { own: false, nv: false };
  const newRows = useMemo(() => since && result ? result.rows.filter(row => !since.has(bomCompareMarkKey(row))) : [], [since, result]);
  const newToLook = newRows.filter(row => row.verdict !== "same").length;
  const changedOn = changedOnly && Boolean(since);

  const rows = useMemo(() => {
    if (!result) return [];
    const reviewed = filterBomCompareByReview(filterBomCompareRows(result.rows, filter), marks, review);
    const picked = overview && analysis ? reviewed.filter(row => {
      const entry = overview.summaries.get(row.id)!;
      return (!filter.queue || analysis.byId.get(row.id)?.bucket === filter.queue) && (!filter.topic || entry.topics.includes(filter.topic));
    }).sort((a, b) => {
      const order = { diff: 0, review: 1, single: 2, pass: 3 };
      return order[analysis.byId.get(a.id)!.bucket] - order[analysis.byId.get(b.id)!.bucket];
    }) : reviewed;
    return changedOn && since ? picked.filter(row => !since.has(bomCompareMarkKey(row))) : picked;
  }, [result, filter, marks, review, changedOn, since, overview, analysis]);
  const progress = useMemo(() => countBomCompareReview(result?.rows ?? [], marks), [result, marks]);
  const toLook = result ? result.rows.length - result.counts.same.rows : 0;
  const header = sheet?.rows[(nv?.mapping.headerRow ?? 1) - 1] ?? [];
  const nvColumns = nv && !both69 ? NV_FIELDS.filter(field => nv.mapping[field.key]).map(field => [field.label, `${columnLetter(nv.mapping[field.key]!)} 欄「${header[nv.mapping[field.key]! - 1]?.trim() || "表頭空白"}」`] as [string, string]) : [];
  const nvLayoutError = nv && !nv.mapping.refs ? "這份 NV BOM 的表頭我認不出哪一欄是位號。請在下面指出「位號」是哪一欄。" : compared.error ?? "";
  const audit = result?.audit;
  const filtering = Boolean(filter.query.trim() || filter.queue || filter.topic) || filter.verdict !== "all" || review !== "all" || changedOn;
  const reviewTotals = { open: progress.open, ok: progress.ok, noted: progress.noted };
  const verdictOptions = [{ key: "all" as const, label: "全部", total: result?.rows.length ?? 0, hint: "每一組都列出來，不一樣的排前面" },
    { key: "different" as const, label: "要看的", total: toLook, hint: "相同以外的全部：有不同、只有一邊有、或系統判斷不了" },
    ...bomCompareVerdicts(mode).map(entry => ({ key: entry.key, label: entry.label, total: result?.counts[entry.key].rows ?? 0, hint: entry.hint }))];
  const verdictName = (key: BomCompareFilter["verdict"]) => verdictOptions.find(option => option.key === key)!.label;
  /** 「第 N 次就有」 or 「這次才有」 for a group, with why; nothing before the comparison before has been read. */
  const sinceOf = (row: BomCompareRow) => {
    if (!since || !baseRun) return null;
    const at = since.get(bomCompareMarkKey(row));
    if (at) return { fresh: false, label: `第 ${at} 次就有`, hint: `從第 ${at} 次比對起這一組就一模一樣（位號、兩邊的料、差在哪都沒變），不是這次新出現的；打勾和留言跟著它。看過沒問題的話不用再處理` };
    return { fresh: true, label: "這次才有", hint: `第 ${runNumber(baseRun.id)} 次沒有這一組，要看：\n${delta ? bomCompareRowChange(row, delta) : ""}` };
  };
  const sinceTag = (row: BomCompareRow) => {
    const found = sinceOf(row);
    if (overview) return null;
    return found && <span className="bc-since" data-fresh={found.fresh ? "" : undefined} title={found.hint} data-testid="bom-compare-since">{found.label}</span>;
  };
  const oldRows = (result?.rows.length ?? 0) - newRows.length;
  const newSentence = !since ? "" : overview ? `這次新增 ${count(newRows.length)} 組，${count(oldRows)} 組以前就有。` : !newRows.length
    ? "這次沒有新的組：每一組以前就有，列表上都標著「第幾次就有」，打勾和留言也都跟著。"
    : `這次才有 ${count(newRows.length)} 組${newToLook !== newRows.length ? `（要看的 ${count(newToLook)} 組）` : ""}，列表上標「這次才有」${oldRows ? `；其他 ${count(oldRows)} 組以前就有，標著「第幾次就有」，打勾和留言跟著，看過沒問題的不用再處理` : ""}。`;

  // A comparison on screen is saved with the board by itself: the two files (only the ones the board does not hold
  // yet), how the NV table was read, and who compared when. The same two files are one comparison, however often chosen.
  const savable = record === "ready" && canEdit && Boolean(result) && !layoutOpen && !reading.own && !reading.nv && !restoring;
  // Record the original comparison immediately, then the final evidence once
  // lookups finish. An individual search update must not archive the whole BOM.
  const includeEvidence = !checks.pending && Boolean(checks.done || checks.error);
  const archiveRun = savable && shownRun && nv && shownRun.own.hash === session.held.own?.hash
    && shownRun.nv.hash === session.held.nv?.hash && sameBomCompareLayout(shownRun.layout, { sheet: nv.sheet, mapping: nv.mapping, ...(nv.scope && { scope: nv.scope }), ...(own69 && { own69 }) })
    ? shownRun : undefined;
  const archive = useBomCompareArchive({
    store: savable ? store.archive : undefined, board, mode, runs, active: archiveRun,
    result: includeEvidence ? result : compared.result, findings: includeEvidence ? findings : undefined,
    historyBusy: Boolean(earlier.length && (!historyNow || historyNow.loading)), readHistory: snapshotOf,
  });
  useEffect(() => {
    const ownHeld = session.held.own, nvHeld = session.held.nv;
    if (!savable || !result || !nv || !ownHeld || !nvHeld) return;
    const layout = { sheet: nv.sheet, mapping: nv.mapping, ...(nv.scope && { scope: nv.scope }), ...(own69 && { own69 }) };
    // Re-reading the same files with a different 69/NV layout or sub-board must keep both runs.
    const findBomCompareRun = mode !== "69-nv" ? findPair : (entries: BomCompareRun[], left: string, right: string) =>
      findPair(entries.filter(entry => sameBomCompareLayout(entry.layout, layout)), left, right);
    const counts = { toLook: result.rows.length - result.counts.same.rows, same: result.counts.same.rows, ownRefs: result.refs.own, nvRefs: result.refs.nv };
    const signature = [ownHeld.hash, nvHeld.hash, JSON.stringify(layout), JSON.stringify(counts)].join("|");
    if (tried.current === signature) return;
    tried.current = signature;
    const twin = findBomCompareRun(runs, ownHeld.hash, nvHeld.hash);
    if (twin && sameBomCompareLayout(twin.layout, layout) && sameBomCompareCounts(twin.counts, counts)) { setRunId(twin.id); setSaving("saved"); return; }
    setSaving("saving"); setSaveError("");
    // One save after another, also across a window closed and opened again, so two never write the list at once.
    session.saves = session.saves.then(async () => {
      try {
        const put = async (side: Side, held: Held) => held.stored ?? findBomCompareFile(session.runs, side, held.hash) ?? await store.putFile(boardId, side, held.file!, held.hash);
        ownHeld.stored = await put("own", ownHeld);
        nvHeld.stored = await put("nv", nvHeld);
        const done = await store.saveRun(boardId, latest => {
          const same = findBomCompareRun(latest, ownHeld.hash, nvHeld.hash);
          return same ? { ...same, layout, counts } : { id: bomCompareStamp(), createdAt: new Date().toISOString(), by: userName, own: ownHeld.stored!, nv: nvHeld.stored!, layout, counts };
        });
        session.runs = done.runs;
        // The live effect observes this same job and exposes errors with a retry.
        void archive.save(done.run, done.runs, twin ? "recalculated" : "comparison").catch(() => undefined);
        if (!live.current) return;
        setRuns(done.runs);
        if (tried.current === signature) { setRunId(done.run.id); setSaving("saved"); }
      } catch (failure) {
        if (live.current && tried.current === signature) { setSaving("failed"); setSaveError(sayBomCompareStoreFailure(failure, "把這次比對存進這個板子")); }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs and the session are read when the save starts
  }, [savable, result, nv, saveTry]);

  // Ticks and notes made on this computer before the board kept them (or while it could not be reached) move to the
  // board the first time their group is on screen there; newer ones on the board are left alone.
  useEffect(() => {
    if (record !== "ready" || !canEdit || !result) return;
    const local = readBomCompareMarks();
    const moving = [...new Set(result.rows.map(bomCompareMarkKey))].filter(key => local[key] && local[key].at > (now.current.marks[key]?.at ?? "") && !session.queue.some(entry => entry.key === key));
    if (!moving.length) return;
    const patches = moving.map(key => ({ key, patch: { ok: local[key].ok, note: local[key].note }, at: local[key].at, by: userName }));
    session.queue.push(...patches);
    showMarks(applyBomCompareMarkPatches(now.current.marks, patches));
    void flushMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per result on a board that can be written
  }, [record, canEdit, result]);

  function closeLayout() {
    if (mode !== "69-nv" && nv && sheet && nv.basis === "manual" && nv.mapping.refs) rememberNvBomLayout(sheet, nv.mapping);
    setLayoutOpen(false);
  }
  async function download() {
    if (!result || !own || !nv || !sheet || exporting) return;
    setExporting("all"); setExported("");
    try {
      const against = delta && baseRun ? {
        against: `第 ${runNumber(baseRun.id)} 次（${bomCompareRunTime(baseRun.createdAt)}）`,
        summary: [bomCompareDeltaSummary(delta, replaced), newSentence].join(""),
        rows: bomCompareDeltaExportRows(delta),
        since: (row: BomCompareRow) => { const found = sinceOf(row); return found ? found.fresh ? `這次才有：${bomCompareRowChange(row, delta)}` : found.label : ""; },
      } : undefined;
      await exportBomComparison(result, { ownName: own.name, nvName: nv.file.name, nvSheet: scopeName ? sheet.name + " · 子板 " + scopeName : sheet.name, nvHeaderRow: nv.mapping.headerRow, nvColumns,
        lineChecks: findings, boardName: board?.name, runRecord: shownRun ? bomCompareRunRecord(shownRun, runNumber(shownRun.id)) : undefined, delta: against }, marks);
      setExported(both69 ? "已匯出 69 BOM 比對結果、逐位號明細、讀檔資訊及留言。" :
        audit ? "已匯出目前結果及留言。請看「逐顆查證」核對主料、替代料和原廠資料。" :
        `Excel 已下載：全部結果（含打勾與留言${against ? "、每一組是第幾次就有" : ""}）、逐位號、NV 沒有位號的項目${against?.rows.length ? "、和上次的差異" : ""}與讀檔資訊各一張工作表。`);
    } catch { setExported("Excel 沒有產生成功，請再按一次；結果仍在畫面上。"); }
    finally { setExporting(false); }
  }
  /** NV's own layout (2026-12-07): the parts the two BOMs differ on, in the columns NV asked for. */
  async function downloadNv() {
    if (!result || exporting) return;
    setExporting("nv"); setExported("");
    try {
      const rows = await exportBomComparisonNv(result, board?.name);
      setExported(rows ? `NV 格式已下載：${count(rows)} 組差異料（結果不是「相同」的每一組一列），欄位照 NV 要的 NV Part Number 到 Location；第一列的黃色格子留給你填 NV BOM 版本。` : "NV 格式已下載：這次沒有差異料，只有表頭；第一列的黃色格子留給你填 NV BOM 版本。");
    } catch { setExported("NV 格式沒有產生成功，請再按一次；結果仍在畫面上。"); }
    finally { setExporting(false); }
  }

  const filterBar = result && <div className="bc-filter" role="search" aria-label="篩選比對結果">
    <label className="bc-search"><Search aria-hidden="true" /><Input value={filter.query} placeholder={audit ? "位號、PEGA 料號、廠商料號" : "搜尋位號、料號、品名、廠商料號"} aria-label="搜尋比對結果" title={audit ? "也能查其他位號列的 PEGA 料號。輸入 NV 81 或 69 88 可查原始列。" : "多個字用空白隔開，要全部符合；位號、兩邊的料號、品名、描述、廠商料號都會找"}
      onChange={event => setFilter(current => ({ ...current, query: event.target.value }))} /></label>
    {overview && analysis ? <>
      <div className="b69-queues" role="group" aria-label="依整組比對結果篩選">
        <button type="button" data-queue="all" aria-pressed={!filter.queue} onClick={() => setFilter(current => ({ ...current, queue: undefined }))}>全部 <span>{count(result.rows.length)}</span></button>
        {(Object.keys(queueLabels) as Bucket69[]).map(key => <button key={key} type="button" data-queue={key} aria-pressed={(filter.queue ?? "all") === key}
          onClick={() => setFilter(current => ({ ...current, queue: current.queue === key ? undefined : key }))}>
          {queueLabels[key]} <span>{count(analysis.counts[key])}</span>
        </button>)}
      </div>
      <div className="b69-options">
        <select aria-label="比對項目" value={filter.topic ?? ""} onChange={event => {
          const topic = event.currentTarget.value as Topic | "";
          setFilter(current => ({ ...current, topic: topic || undefined }));
        }}>
          <option value="">所有項目</option>
          {(Object.keys(topicLabels) as Topic[]).map(key => <option key={key} value={key}>{topicLabels[key]}（{count(overview.topics.get(key) ?? 0)}）</option>)}
        </select>
        <select aria-label="核對進度" value={review} onChange={event => setReview(event.target.value as BomCompareReviewFilter)}>
          <option value="all">核對進度</option>
          {BOM_COMPARE_REVIEW_FILTERS.map(option => <option key={option.key} value={option.key}>{option.label}（{count(reviewTotals[option.key])}）</option>)}
        </select>
        {since && baseRun && <label><input type="checkbox" checked={changedOnly} onChange={event => setChangedOnly(event.target.checked)} />這次才有</label>}
      </div>
    </> : <div className="bc-tabrow">
    <div className="bc-tabs" role="group" aria-label="依結果篩選">
      {verdictOptions.map(option => <button key={option.key} type="button" data-verdict={option.key} aria-pressed={filter.verdict === option.key} title={option.hint}
        onClick={() => setFilter(current => ({ ...current, verdict: option.key }))}>{option.label}<span>{count(option.total)}</span></button>)}
    </div>
    <div className="bc-tabs bc-review-tabs" role="group" aria-label="依打勾與留言篩選">
      {BOM_COMPARE_REVIEW_FILTERS.map(option => <button key={option.key} type="button" data-review={option.key} aria-pressed={review === option.key} title={`${option.hint}；再按一次回到全部`}
        onClick={() => setReview(current => current === option.key ? "all" : option.key)}>{option.label}<span>{count(reviewTotals[option.key])}</span></button>)}
    </div>
    {since && baseRun && <div className="bc-tabs bc-delta-tabs" role="group" aria-label="和上一次比對比較">
      <button type="button" data-delta="new" aria-pressed={changedOnly} data-testid="bom-compare-new-only"
        title={`只列出第 ${runNumber(baseRun.id)} 次沒有、這次才有的組（新的位號、換了料、結果變了）；以前就有的都標著「第幾次就有」。再按一次回到全部`}
        onClick={() => setChangedOnly(current => !current)}>這次才有<span>{count(newRows.length)}</span></button>
    </div>}
    </div>}
    {filtering && <div className="bc-chips" aria-label="作用中的篩選條件">
      {filter.queue && <button type="button" className="bc-chip" onClick={() => setFilter(current => ({ ...current, queue: undefined }))}>結果：{queueLabels[filter.queue]}<X aria-hidden="true" /></button>}
      {filter.topic && <button type="button" className="bc-chip" onClick={() => setFilter(current => ({ ...current, topic: undefined }))}>項目：{topicLabels[filter.topic]}<X aria-hidden="true" /></button>}
      {filter.query.trim() && <button type="button" className="bc-chip" title="清除搜尋文字" onClick={() => setFilter(current => ({ ...current, query: "" }))}>搜尋：{filter.query.trim()}<X aria-hidden="true" /></button>}
      {filter.verdict !== "all" && <button type="button" className="bc-chip" title="清除結果篩選，回到全部" onClick={() => setFilter(current => ({ ...current, verdict: "all" }))}>結果：{verdictName(filter.verdict)}<X aria-hidden="true" /></button>}
      {review !== "all" && <button type="button" className="bc-chip" title="清除打勾／留言篩選，回到全部" onClick={() => setReview("all")}>打勾：{BOM_COMPARE_REVIEW_FILTERS.find(option => option.key === review)!.label}<X aria-hidden="true" /></button>}
      {changedOn && <button type="button" className="bc-chip" title="清除「這次才有」，以前就有的組也列出來" onClick={() => setChangedOnly(false)}>和上次比：這次才有的<X aria-hidden="true" /></button>}
      <button type="button" className="bc-link" title="清除搜尋、結果篩選、打勾篩選與「這次才有」" onClick={() => { setFilter(EMPTY_FILTER); setReview("all"); setChangedOnly(false); }}>全部清除</button>
      <span className="bc-chips-count" role="status">符合 {count(rows.length)} 組{audit && ` · ${count(rows.reduce((n, r) => n + r.refs.length, 0))} 個位號`}</span>
    </div>}
  </div>;

  const visible = rows.slice(0, limit);
  const toggle = (id: string) => setOpened(current => current === id ? "" : id);
  const more = rows.length > limit && <button type="button" className="bc-more" title="一次多列出 200 組" onClick={() => setLimit(current => current + PAGE)}>再顯示 {count(Math.min(PAGE, rows.length - limit))} 組（還有 {count(rows.length - limit)} 組）</button>;
  const table = result && !overview && (compact
    ? <div className="bc-cards">
        {visible.map(row => <article key={row.id} className="bc-card" data-verdict={summaryOf(row)?.tone ?? row.verdict} data-open={opened === row.id ? "" : undefined} data-ok={marks[bomCompareMarkKey(row)]?.ok ? "" : undefined}>
          <button type="button" className="bc-card-head" aria-expanded={opened === row.id} title="看這一組的完整資料" onClick={() => toggle(row.id)}>
            <span className="bc-card-top"><Verdict row={row} overview={summaryOf(row)} />{sinceTag(row)}<strong>{shown(row.refs, 3)}</strong><em>{count(row.refs.length)} 個</em><ChevronDown aria-hidden="true" /></span>
            {overview ? <span className="b69-numbers">69 主料 {row.own?.partNumber || "—"} · NV {row.nv?.partNumber || "—"}</span> : <><span className="bc-card-line"><b>{labels.a}</b>{row.own ? row.own.name || row.own.partNumber : "沒有這個位號"}</span>
            <span className="bc-card-line"><b>{labels.b}</b>{row.nv ? row.nv.description || row.nv.partNumber : "沒有這個位號"}</span></>}
            <span className="bc-card-summary"><Description row={row} overview={summaryOf(row)} /></span>
          </button>
          <div className="bc-card-review"><ReviewCell row={row} mark={marks[bomCompareMarkKey(row)]} shared={shared} readOnly={!canMark} onMark={patch => mark(row, patch)} /></div>
          {opened === row.id && <RowDetail row={row} lines={findings.get(row.id)} since={overview ? sinceOf(row)?.label : undefined} />}
        </article>)}
        {!rows.length && <p className="bc-empty">目前篩選條件沒有符合的比對結果</p>}
        {more}
      </div>
    : <div className="bc-table-wrap">
        <table className="bc-table">
          <thead><tr><th scope="col">{audit ? "核對結果" : "結果"}</th><th scope="col">位號</th><th scope="col" className="bc-num">{overview ? "位號數" : "數量"}</th><th scope="col">差在哪</th><th scope="col" colSpan={overview ? 2 : 1}>{overview ? "69 主料號" : company ? labels.a + " 料號" : "我的料號"}</th>
            {!overview && <th scope="col">{company ? labels.a + " 品名" : "我的品名"}</th>}
            <th scope="col" colSpan={overview ? 2 : 1}>{labels.b} 料號</th>{!overview && <th scope="col">{both69 ? "B 品名" : "NV 描述"}</th>}
            <th scope="col" title={`想記下來的話寫在留言；看過、確定沒問題就在最右邊打勾。${shared ? "都跟著這個板子存，換一台電腦、同事打開都看得到" : "都記在這台電腦"}，匯出 Excel 也會帶出去`}>留言／看過沒問題</th></tr></thead>
          <tbody>
            {visible.map(row => [
              <tr key={row.id} data-verdict={summaryOf(row)?.tone ?? row.verdict} data-open={opened === row.id ? "" : undefined} data-ok={marks[bomCompareMarkKey(row)]?.ok ? "" : undefined} onClick={() => toggle(row.id)}>
                <td><button type="button" className="bc-row-toggle" aria-expanded={opened === row.id} title={company ? "展開全部位號、主料、替代料及原始列號" : "看這一組的完整資料：全部位號、NV 的每一個廠商料號、比過哪些項目"}
                  onClick={event => { event.stopPropagation(); toggle(row.id); }}><ChevronRight aria-hidden="true" /><Verdict row={row} overview={summaryOf(row)} /></button></td>
                <td><RefsCell row={row} opened={opened === row.id} /></td>
                <td className="bc-num">{count(row.refs.length)}</td>
                <td className="bc-difference">{sinceTag(row)}{row.note && <TriangleAlert className="bc-note-mark" aria-label="另有提示" />}<Description row={row} overview={summaryOf(row)} /></td>
                <td colSpan={overview ? 2 : 1} title={overview ? [row.own?.partNumber, row.own?.name].filter(Boolean).join(" · ") : row.own?.partNumber}>{row.own?.partNumber ?? "—"}</td>
                {!overview && <td title={row.own ? [row.own.name, row.own.description].filter(Boolean).join("｜") : undefined}>{row.own ? row.own.name || "（沒寫）" : "—"}</td>}
                <td colSpan={overview ? 2 : 1} title={overview ? [row.nv?.partNumber, row.nv?.description].filter(Boolean).join(" · ") : row.nv?.partNumber}>{row.nv?.partNumber ?? "—"}</td>
                {!overview && <td title={row.nv ? [row.nv.description, row.companyB?.description || bomCompareSourceList(row.nv.sources, 20)].filter(Boolean).join("｜") : undefined}>{row.nv ? row.nv.description || "（沒寫）" : "—"}</td>}
                <td className="bc-review-cell" onClick={event => event.stopPropagation()}><ReviewCell row={row} mark={marks[bomCompareMarkKey(row)]} shared={shared} readOnly={!canMark} onMark={patch => mark(row, patch)} /></td>
              </tr>,
              opened === row.id && <tr key={`${row.id}:detail`} className="bc-detail-row"><td colSpan={9}><RowDetail row={row} lines={findings.get(row.id)} since={overview ? sinceOf(row)?.label : undefined} /></td></tr>,
            ])}
            {!rows.length && <tr className="bc-empty-row"><td colSpan={9}>目前篩選條件沒有符合的比對結果</td></tr>}
          </tbody>
        </table>
        {more}
      </div>);

  const exportButton = result && <><Button type="button" variant="outline" size="sm" className="bc-export" disabled={!!exporting} aria-busy={exporting === "all"} onClick={() => void download()}
    title={both69 ? "匯出全部結果，包含兩版主料、替代料、用量及原始列號" :
      audit ? "匯出全部結果、逐位號、料源明細與讀檔資訊，包含這個位號的替代料，以及別的位號列的 PEGA 料號" :
      `把全部結果存成 Excel（不受畫面篩選影響）：比對結果、逐位號、NV 沒有位號的項目、讀檔資訊${baseRun ? `；另有每一組是第幾次就有，和「和上次的差異」逐位號列出和第 ${runNumber(baseRun.id)} 次差在哪` : ""}`}>
    {exporting === "all" ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{exporting === "all" ? "產生中…" : "匯出 Excel"}</Button>
    {!both69 && <Button type="button" variant="outline" size="sm" className="bc-export" data-kind="nv" disabled={!!exporting} aria-busy={exporting === "nv"} onClick={() => void downloadNv()}
      title="照 NV 要的格式匯出差異料：第一列留一格填 NV BOM 版本；結果不是「相同」的每一組一列，欄位 NV Part Number、NV Part Description、Manufacturer、Manufacturer Part Number（NV，綠色表頭）、Pega Part Description、Manufacturer、Manufacturer Part Number、Location（我們，橘色表頭）；用 Pega 虛擬料號、沒有單一廠商的料填 Pega 料號">
      {exporting === "nv" ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{exporting === "nv" ? "產生中…" : "匯出 NV 格式"}</Button>}</>;

  type Status = { tone: "busy" | "ok" | "warn" | "info"; text: string; action?: { label: string; hint: string; run: () => void } };
  const status: Status | null = !board ? null
    : record === "loading" ? result ? { tone: "busy", text: "讀取這個板子的比對紀錄…" } : null
    : record === "off" ? { tone: "warn", text: `${recordError}現在先照這台電腦的方式比，結果不會存進板子。`, action: { label: "再讀一次", hint: "再向系統讀一次這個板子的比對紀錄", run: () => setAttempt(value => value + 1) } }
    : restoring ? result ? { tone: "busy", text: "打開存在這個板子的那一次比對…" } : null
    : openError ? { tone: "warn", text: openError.text, action: { label: "再開一次", hint: "再向系統拿一次那一次比對的兩份檔案", run: () => void openRun(openError.run) } }
    : saving === "saving" ? { tone: "busy", text: "把這次比對存進這個板子…" }
    : saving === "failed" ? { tone: "warn", text: `${saveError}結果還在畫面上，也可以先匯出 Excel。`, action: { label: "再存一次", hint: "再把這次比對存進這個板子一次", run: () => { tried.current = ""; setSaveTry(value => value + 1); } } }
    : markError ? { tone: "warn", text: `${markError}這台電腦先幫你記著，不會不見。`, action: { label: "再存一次", hint: "再把打勾和留言存進這個板子一次", run: () => void flushMarks() } }
    : !canEdit ? { tone: "info", text: result && !shownRun ? "這個帳號只能看：這次比對不會存進板子，打勾和留言也不能改。要存需要料號申請的編輯權限。" : "這個帳號只能看：可以打開以前的比對、匯出 Excel；要存新的比對、打勾或留言，需要料號申請的編輯權限。" }
    : store.archive && archiveRun && archive.error ? { tone: "warn", text: archive.error, action: { label: "重試同步", hint: "只補存缺少的明細，不必再上傳檔案", run: archive.retry } }
    : store.archive && archiveRun && archive.state === "saving" ? { tone: "busy", text: "正在儲存比對明細…" }
    : store.archive && archiveRun && archive.filling ? { tone: "busy", text: "正在補存舊紀錄明細…" }
    : shownRun ? { tone: "ok", text: store.archive && archiveRun ? "原檔及明細已存至雲端" : "已存在這個板子" }
    : !runs.length && !result ? { tone: "info", text: "這個板子還沒比過。放進兩份檔案，比完會自動存起來，下次打開就在。" }
    : null;
  const boardBar = board && <div className="bc-board" data-testid="bom-compare-board">
    <strong className="bc-board-name" title={`${board.name}：比對紀錄、打勾和留言都跟著這個板子，每個板子各自一份`}>{board.name}</strong>
    <label className="bc-runs"><span>比對紀錄</span>
      <select value={shownRun ? runId : ""} disabled={record !== "ready" || !runs.length || Boolean(restoring)} data-testid="bom-compare-runs"
        title="這個板子比過的每一次都在這裡，最新的在最上面。選一次就打開當時的兩份檔案和結果，不用重新上傳"
        onChange={event => { const entry = runs.find(candidate => candidate.id === event.target.value); if (entry) void openRun(entry); }}>
        {!shownRun && <option value="">{record === "loading" ? "讀取中…" : !runs.length ? "還沒有紀錄" : result ? "這一次（還沒存）" : "選一次來看"}</option>}
        {[...runs].reverse().map(entry => <option key={entry.id} value={entry.id}>{bomCompareRunLabel(entry, runNumber(entry.id), runs[runs.indexOf(entry) - 1])}</option>)}
      </select>
    </label>
    {status && <p className="bc-board-status" data-tone={status.tone} role="status" title={status.tone === "ok" ? "這次比對的兩份檔案和結果都在這個板子裡，下次打開就在，不用再上傳" : undefined}>
      {status.tone === "busy" && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}{status.tone === "ok" && <Check aria-hidden="true" />}{status.tone === "warn" && <TriangleAlert aria-hidden="true" />}
      <span>{status.text}</span>
      {status.action && <button type="button" className="bc-link" title={status.action.hint} onClick={status.action.run}>{status.action.label}</button>}
    </p>}
  </div>;
  const scopePicker = nv && scopes?.length ? <label className="b69-scope">NV 範圍
    <select value={nv.scope ?? ""} title={scopeName ?? "全部子板"} onChange={event => {
      setNv({ ...nv, scope: event.currentTarget.value || undefined });
      setRunId(""); setSaving(""); tried.current = "";
      setOpened(""); setLimit(PAGE); setExported(""); setFilter(EMPTY_FILTER); setReview("all"); setChangedOnly(false);
    }}>
      <option value="">全部子板</option>
      {scopes.map(entry => <option key={entry.id} value={entry.id}>{entry.name}（{count(entry.refs)} 個位號，第 {entry.row} 列）</option>)}
    </select>
  </label> : null;
  const adjustButton = mode === "69-nv" && ownBook && nv &&
    <button type="button" className="b69-files b69-adjust" disabled={!!restoring || reading.own || reading.nv}
      onClick={() => setLayoutOpen(true)}><SlidersHorizontal aria-hidden="true" />手動調整比對</button>;
  const showFiles = !overview || filesOpen || layoutOpen || reading.own || reading.nv || !!restoring;
  const fileWarning = errors.own || errors.nv || (status?.tone === "warn" ? status.text : "");
  const fetching = !result && (Boolean(restoring) || record === "loading" && !own && !nv);

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent hideCloseButton className="bom-compare-dialog" data-testid="bom-compare" data-compare69={mode === "69-nv" ? "" : undefined} data-compact-results={overview ? "" : undefined} data-ready={own && nv ? "" : undefined}
      onOpenAutoFocus={event => {
        const selected = (event.target as HTMLElement).querySelector<HTMLButtonElement>('.bc-modes button[aria-pressed="true"]');
        if (selected) { event.preventDefault(); selected.focus(); }
      }}
      onEscapeKeyDown={event => {
        // Esc in a note leaves the note; it does not throw the whole window away.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.matches(".bc-note")) { event.preventDefault(); active.blur(); }
        else if (editing69) { event.preventDefault(); setLayoutOpen(false); }
        else if (compact && overview && opened) { event.preventDefault(); setOpened(""); }
      }}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!editing69) void accept([...event.dataTransfer.files]); }}>
      <header className="bc-head">
        {compact && <Button type="button" variant="ghost" className="bc-back" onClick={() => onOpenChange(false)} title={board ? "關閉 BOM COMPARE，回到料號申請；這個板子的比對紀錄都留著" : "關閉 BOM COMPARE，回到料號申請；比對結果會留到你離開這一頁"}><ChevronLeft aria-hidden="true" />返回料號申請</Button>}
        <div><DialogTitle><ArrowLeftRight aria-hidden="true" />BOM COMPARE{overview && board && <span className="b69-board" title={board.name}>{board.name}</span>}</DialogTitle>
          <DialogDescription>{company ? <>{both69 ? "以 A 為基準，查看 B 新增、移除或更換的主料與替代料。" : "同一位號的主料或任一替代料完整符合 NV，整組就 PASS。"}{board ? "各模式分開保留比對紀錄。" : "檔案只在本機讀取。"}</> : board ? "把我的 BOM 和 NV 給的 BOM 逐個位號對一次。兩份檔案和結果存在這個板子，下次打開就在，不用再上傳。" : "把我的 BOM 和 NV 給的 BOM 逐個位號對一次。檔案只在這台電腦的瀏覽器裡讀，不會上傳。"}</DialogDescription></div>
        <div className="bc-modes" role="group" aria-label="比對方式">
          {(Object.keys(compareModes) as CompareMode[]).map(id => <button type="button" key={id} aria-pressed={mode === id}
            onClick={() => onMode(id)}>{compareModes[id].title}</button>)}
        </div>
        {!compact && <Button type="button" variant="ghost" size="icon" className="bc-close" aria-label="關閉 BOM COMPARE" title={board ? "關閉（Esc）；這個板子的比對紀錄都留著" : "關閉（Esc）；比對結果會留到你離開這一頁"} onClick={() => onOpenChange(false)}><X /></Button>}
      </header>
      <div className="bc-body" data-editing69={editing69 ? "" : undefined}>
        {editorLayout && ownBook && nv ? <Bom69MappingEditor ownBook={ownBook} nvBook={nv.file} ownLayout={editorLayout}
          nvLayout={nv} allowUnchanged={!own} onCancel={() => setLayoutOpen(false)}
          onApply={(left, right) => {
            const parsed = readManual69(ownBook, left);
            if (!session.held.own) return;
            session.held.own.manual = left;
            setOwn(parsed); setNv({ file: nv.file, ...right, basis: "manual" });
            setLayoutOpen(false); setFilesOpen(false); setErrors({ own: "", nv: "" }); setExported("");
            setOpened(""); setLimit(PAGE); setFilter(EMPTY_FILTER); setReview("all"); setChangedOnly(false);
            setRunId(""); setSaving(""); tried.current = "";
          }} /> : <>
        {overview && <div className="b69-tools">
          <button type="button" className="b69-files" aria-expanded={showFiles} aria-controls="b69-files" onClick={() => {
            if (layoutOpen) closeLayout();
            setFilesOpen(!showFiles);
          }}>
            <History aria-hidden="true" />{showFiles ? "收起" : board ? "檔案與紀錄" : "比對檔案"}<ChevronDown aria-hidden="true" />
          </button>
          <div className="b69-pair">
            <span title={own?.name}><b>69</b>{own?.name}</span><span title={nv?.file.name}><b>{result?.aml ? "NV 多階 AML" : "NV"}</b>{nv?.file.name}</span>
          </div>
          {scopePicker}
          {adjustButton}
          {board && !showFiles && <span className="b69-state" role="status">{shownRun && "第 " + runNumber(shownRun.id) + " 次 · "}{status?.tone === "ok" ? store.archive && archiveRun ? "明細已儲存" : "已儲存" : status?.tone === "info" ? "唯讀" : status?.tone === "warn" ? "請檢查" : status?.text}</span>}
          {!compact && exportButton}
        </div>}
        {!showFiles && fileWarning && <p className="bc-error" role="alert">{fileWarning}
          {status?.action && <button type="button" className="bc-link" title={status.action.hint} onClick={status.action.run}>{status.action.label}</button>}
        </p>}
        <div id={overview ? "b69-files" : undefined} className={overview ? "b69-files-panel" : "contents"} hidden={!showFiles}>
        {boardBar}
        <div className="bc-slots">
          <FileSlot mode={mode} side="own" name={own?.name ?? ownBook?.name} detail={own ? `${count(own.parts.length)} 個位號` : undefined} reading={reading.own} error={errors.own} kept={shared && canEdit} onFiles={files => void accept(files, "own")} />
          <FileSlot mode={mode} side="nv" name={nv?.file.name} detail={rightCount !== undefined ? `${result?.aml ? "多階 AML · " : ""}${count(rightCount)} 個位號` : undefined} reading={reading.nv} error={errors.nv || (layoutOpen ? "" : nvLayoutError)} kept={shared && canEdit} onFiles={files => void accept(files, "nv")} />
        </div>
        {(own?.company || compared.nvRead?.company) && <div className="bc-company-info">
          {[own?.company, compared.nvRead?.company].map((info, index) => info && <span key={index}>
            <strong>{both69 ? index ? labels.b : labels.a : "公司檔"}</strong> {info.root && info.root + " · "}{count(info.mains)} 組主料 · {count(info.alternates)} 筆替代料
          </span>)}
        </div>}
        {!both69 && nv && sheet && !layoutOpen && <p className="bc-read">
          {result?.aml ? <span title={sheet.name + " · " + nvColumns.map(([label, heading]) => label + " " + heading).join("、")}>
            <strong>NV 多階 BOM（AML）</strong> · {count(result.aml.rows)} 列依位號合併，略過 {count(result.aml.skipped)} 列子組件與文件 · 第 {nv.mapping.headerRow} 列表頭 · {nvColumns.map(([label, heading]) => label + " " + heading.split(" ")[0]).join("、")}
          </span> : <span>{nv.mapping.refs ? <>NV 工作表「{sheet.name}」第 {nv.mapping.headerRow} 列表頭：{nvColumns.map(([label, heading]) => `${label}＝${heading}`).join("、")}。{BASIS[nv.basis]}</> : "NV 工作表的位號欄尚未指定"}</span>}
          {mode === "69-nv" && ownBook ? !overview && !blocked && adjustButton : <button type="button" className="bc-link" onClick={() => setLayoutOpen(true)} title="NV 換了表格格式、或讀錯欄位時，在這裡指出每一欄是什麼"><SlidersHorizontal aria-hidden="true" />調整 NV 欄位</button>}
        </p>}
        </div>
        {!both69 && nv && sheet && !layoutOpen && nv.mapping.refs && !nv.mapping.partNumber && <p className="bc-read-missing" role="status">{NV_PART_NUMBER_MISSING}</p>}
        {!both69 && nv && layoutOpen && <>{nvLayoutError && <p className="bc-error" role="alert">{nvLayoutError}</p>}<LayoutEditor source={nv} onChange={next => setNv(next.sheet === nv.sheet && next.mapping.headerRow === nv.mapping.headerRow ? next : { ...next, scope: undefined })} onDone={closeLayout} /></>}
        {blocked && check && !layoutOpen && !restoring && !reading.own && !reading.nv && <section className="b69-gate" role="alert">
          <h3><TriangleAlert aria-hidden="true" />{check.warning}</h3>
          <p>先確認兩份檔案是同一張板子，再檢查位號欄。只在一邊出現的位號會分開列出。</p>
          {own && input.nvRead && <Bom69PairPreview own={own.parts.map(p => p.ref)} nv={input.nvRead.items.flatMap(p => p.refs)} />}
          {(!nv?.mapping.mpn || !nv.mapping.manufacturer) && <p>目前未指定 NV 的{!nv?.mapping.manufacturer && !nv?.mapping.mpn ? "廠牌和廠商料號" : !nv?.mapping.mpn ? "廠商料號" : "廠牌"}欄，無法判定哪顆料符合 NV。</p>}
          <div className="b69-gate-actions">{scopePicker}{adjustButton}
            <button type="button" onClick={() => setAccepted(check)}>仍要比對</button></div>
        </section>}
        {!result && !blocked && <p className="bc-wait" role="status">
          {fetching ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />{restoring ? "打開這個板子上次的比對，不用重新上傳…" : "讀取這個板子的比對紀錄…"}</>
            : reading.own || reading.nv ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />讀取檔案…</>
            : !own && !nv && both69 ? "請將舊版放入 A、新版放入 B。兩份一起拖入時，第一份為 A，第二份為 B。"
            : !own && !nv ? compact ? "選好上面兩份檔案，就會自動比對。" : "把兩份檔案放進上面兩格（也可以兩份一起拖進這個視窗），放好就會自動比對。"
            : both69 ? !own ? "請選擇 69 BOM A 作為基準。" : !nv ? "請選擇新版 69 BOM B。" : "請確認兩份檔案的插件位置。"
            : ownBook && !own ? nv ? "請手動指定 69 的位號和 PEGA 料號欄。" : "請選擇 NV BOM，再設定 69 欄位。" : company && !own ? "請選擇公司的 69 BOM Excel。" : !own ? "還差我的 BOM：放 OrCAD 匯出的 .BOM 文字檔。" : !nv ? "還差 NV 的 BOM：放 NV 給的 Excel。" : "NV 的 BOM 還讀不出位號，請先在上面調整欄位。"}
        </p>}
        {result && <section className="bc-result" aria-label="比對結果">
          <div className="bc-summary">
            {overview ? <>
              <span className="b69-count"><strong>{count(result.rows.length)}</strong> 組用料<progress aria-label="已核對組數" value={progress.ok} max={result.rows.length || 1} /><span>已核對 {count(progress.ok)} 組</span></span>
              <span className="b69-coverage" data-warn={check?.warning ? "" : undefined} title={check?.warning || undefined}>共同位號 {count(result.refs.both)} · 69 共 {count(result.refs.own)} · NV 共 {count(result.refs.nv)}</span>
              {(!nv?.mapping.mpn || !nv?.mapping.manufacturer) && <span className="b69-missing">NV 未指定{!nv?.mapping.mpn ? "廠商料號" : "廠牌"}欄，無法確認型號</span>}
              <LookupControls checks={checks} />
            </> : <p><strong data-tone={toLook ? "look" : "ok"}>{count(toLook)}</strong> 組要看，{count(result.counts.same.rows)} 組相同。
              {progress.ok > 0 && <em className="bc-progress" data-done={toLook > 0 && progress.okToLook === toLook ? "" : undefined}>{toLook > 0 && progress.okToLook === toLook ? `要看的 ${count(toLook)} 組都打勾了。` : `已打勾 ${count(progress.okToLook)} 組，還有 ${count(toLook - progress.okToLook)} 組沒打勾。`}</em>}
              <span>位號：兩邊都有 {count(result.refs.both)} 個；{labels.left} 共 {count(result.refs.own)} 個，{company ? labels.right : "NV"} 共 {count(result.refs.nv)} 個。</span></p>}
            {(result.warnings.length > 0 || result.unplaced.length > 0) && <button type="button" className="bc-link" aria-expanded={notesOpen} onClick={() => setNotesOpen(current => !current)}
              title={both69 ? "重複位號、用量或替代料異常" : "讀檔時發現的事：重複位號、數量對不上、NV 沒有位號的項目"}>{notesOpen ? "收起" : "讀檔提醒"} {count(result.warnings.length + (result.unplaced.length ? 1 : 0))}</button>}
            {overview && baseRun && <button type="button" className="bc-link b69-history" aria-expanded={historyOpen} onClick={() => setHistoryOpen(value => !value)}><History aria-hidden="true" />{historyOpen ? "收起上次差異" : "和上次比"}</button>}
            {!overview && !compact && exportButton}
          </div>
          {(!overview || historyOpen) && baseRun && <div className="bc-delta" data-testid="bom-compare-delta">
            <History aria-hidden="true" />
            <p role="status"><strong>和第 {runNumber(baseRun.id)} 次比（{bomCompareRunTime(baseRun.createdAt)}）</strong>
              {delta ? <span>{bomCompareDeltaSummary(delta, replaced)}{newSentence}</span>
                : historyNow?.error ? <span className="bc-delta-error">{historyNow.error}</span>
                : <span className="bc-delta-busy"><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />正在讀第 {runNumber(baseRun.id)} 次的兩份檔案來對照…</span>}
              {delta && historyNow?.error && <span className="bc-delta-error">更早的比對沒讀到，「第幾次就有」只往前算到讀到的那一次。{historyNow.error}</span>}
            </p>
            {historyNow?.error && <button type="button" className="bc-link" title="再讀一次以前的比對來對照" onClick={() => setHistoryTry(value => value + 1)}>再對照一次</button>}
            {delta && !delta.same && <button type="button" className="bc-link" aria-expanded={deltaOpen} data-testid="bom-compare-delta-toggle" title="列出每一個少了、多了、換了料、比對結果變了的位號"
              onClick={() => setDeltaOpen(current => !current)}>{deltaOpen ? "收起" : "看是哪些位號"}</button>}
          </div>}
          {(!overview || historyOpen) && deltaOpen && delta && !delta.same && <ul className="bc-delta-list" data-testid="bom-compare-delta-list">
            {bomCompareDeltaLines(delta).map(line => <li key={line.key}><strong>{line.label}（{count(line.total)} 個）</strong>
              <ul>{line.groups.map(group => <li key={group.text}><span>{group.refs.join("、")}</span>{group.text}</li>)}</ul></li>)}
          </ul>}
          {notesOpen && <ul className="bc-notes">
            {result.warnings.map(note => <li key={note}>{note}</li>)}
            {result.unplaced.length > 0 && <li>NV 有 {count(result.unplaced.length)} 筆沒有位號（螺絲、標籤、空板這類），不能用位號比，沒有列在結果裡：{result.unplaced.slice(0, 6).map(item => item.description || item.partNumber).join("、")}{result.unplaced.length > 6 ? "…" : ""}。匯出的 Excel 有完整清單。</li>}
          </ul>}
          {exported && <p className="bc-flash" role="status">{exported}</p>}
          {!shared && !kept && Object.keys(marks).length > 0 && <p className="bc-flash" data-tone="warn" role="status">這個瀏覽器現在不讓網站存資料，打勾和留言只留到你離開這一頁。要留下來請按「匯出 Excel」。</p>}
          {overview && analysis ? <TooltipPrimitive.Provider delayDuration={80} skipDelayDuration={0} disableHoverableContent>
            <Bom69Workbench rows={rows} answers={analysis.byId} findings={findings} compact={compact} opened={opened}
              onSelect={setOpened} marks={marks} canMark={canMark} onMark={mark} filterBar={filterBar}
              limit={limit} onGrow={() => setLimit(current => current + PAGE)} more={more}
              renderDetail={row => <RowDetail row={row} lines={findings.get(row.id)} since={sinceOf(row)?.label} />}
              renderReview={row => <ReviewCell key={row.id} row={row} mark={marks[bomCompareMarkKey(row)]} shared={shared} readOnly={!canMark} onMark={patch => mark(row, patch)} />} />
          </TooltipPrimitive.Provider> : <>
            {filterBar}
            <TooltipPrimitive.Provider delayDuration={80} skipDelayDuration={0} disableHoverableContent>{table}</TooltipPrimitive.Provider>
          </>}
        </section>}
        </>}
      </div>
      {compact && result && !editing69 && <footer className="bc-foot">{exportButton}</footer>}
    </DialogContent>
  </Dialog>;
}
