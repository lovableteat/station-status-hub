import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { ArrowLeftRight, Check, ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, Loader2, Search, SlidersHorizontal, TriangleAlert, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { NV_BOM_FIELDS, readNvBomFile, type NvBomField, type NvBomFile, type NvBomMapping } from "./nvBomCompare";
import { BOM_COMPARE_VERDICTS, bomCompareSourceList, bomCompareVerdictLabel, compareBoms, filterBomCompareRows, type BomCompareFilter, type BomCompareResult, type BomCompareRow } from "./bomCompare";
import { findNvBomTable, looksLikeOwnBom, readNvBomItems, readNvBomLayoutAt, readOwnBomFile, rememberNvBomLayout, type NvBomTableGuess, type OwnBom } from "./bomCompareSources";
import { exportBomComparison } from "./bomCompareExport";
import { BOM_COMPARE_NOTE_LIMIT, BOM_COMPARE_REVIEW_FILTERS, bomCompareMarkKey, countBomCompareReview, filterBomCompareByReview, readBomCompareMarks, setBomCompareMark, writeBomCompareMarks,
  type BomCompareMark, type BomCompareMarks, type BomCompareReviewFilter } from "./bomCompareReview";
import "./bomCompare.css";

type NvSource = { file: NvBomFile; sheet: number; mapping: NvBomMapping; basis: NvBomTableGuess["basis"] | "manual" | "none" };
type Side = "own" | "nv";
interface Session { own: OwnBom | null; nv: NvSource | null; filter: BomCompareFilter; review: BomCompareReviewFilter; open: string; marks: BomCompareMarks }
type MarkPatch = Partial<Pick<BomCompareMark, "ok" | "note">>;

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
const BASIS: Record<NvSource["basis"], string> = {
  remembered: "照你上次調過的欄位讀", header: "照表頭名稱讀", content: "表頭名稱認不全，位號欄是看內容找到的，請確認", manual: "照你調的欄位讀", none: "",
};
/** What is being compared stays in memory while the page is open, so closing the window does not throw it away. */
let lastSession: Session | null = null;

const columnLetter = (column: number) => { let name = ""; for (let value = column; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + (value - 1) % 26) + name; return name; };
const count = (value: number) => value.toLocaleString();
const shown = (refs: string[], limit: number) => refs.length > limit ? `${refs.slice(0, limit).join("、")}…` : refs.join("、");

function FileSlot({ side, name, detail, reading, error, onFiles, children }: {
  side: Side; name?: string; detail?: string; reading: boolean; error: string; onFiles: (files: File[]) => void; children?: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const title = side === "own" ? "我的 BOM" : "NV 的 BOM";
  const kind = side === "own" ? "OrCAD 匯出的 .BOM 文字檔，一列一個位號" : "NV 給的 Excel（XLSX、XLS、XLSM）或 CSV";
  const drop = (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); setDragging(false); onFiles([...event.dataTransfer.files]); };
  return <section className="bc-slot" data-side={side} data-filled={name ? "" : undefined} data-dragging={dragging ? "" : undefined} aria-label={title}
    onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
    <div className="bc-slot-head">
      {side === "own" ? <FileText aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
      <div className="bc-slot-name"><strong>{title}</strong><span title={name ?? kind}>{reading ? "讀取中…" : name ?? kind}</span></div>
      {detail && !reading && <span className="bc-slot-count">{detail}</span>}
      <Button type="button" variant="outline" size="sm" disabled={reading} onClick={() => input.current?.click()}
        title={side === "own" ? "選 OrCAD 匯出的 BOM 文字檔；也可以直接把檔案拖進這一格" : "選 NV 給的 BOM Excel；也可以直接把檔案拖進這一格"}>
        {reading ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}{name ? "換一份" : "選擇檔案"}
      </Button>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={`選擇${title}`} accept={side === "own" ? ".bom,.txt,.tsv,.csv" : ".xlsx,.xls,.xlsm,.csv"}
        onChange={event => { onFiles([...(event.target.files ?? [])]); event.target.value = ""; }} />
    </div>
    {error && <p className="bc-error" role="alert">{error}</p>}
    {children}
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

function Verdict({ row }: { row: BomCompareRow }) {
  return <span className="bc-verdict" data-verdict={row.verdict}>{bomCompareVerdictLabel(row.verdict)}</span>;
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
function NoteInput({ value, label, onCommit }: { value: string; label: string; onCommit: (note: string) => void }) {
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
  return <TooltipPrimitive.Root open={peek && !editing} onOpenChange={next => setPeek(next && cut())}>
    <TooltipPrimitive.Trigger asChild>
      <input ref={field} className="bc-note" value={draft} maxLength={BOM_COMPARE_NOTE_LIMIT} placeholder="留言" aria-label={label}
        title={draft ? undefined : "想記下來的話寫這裡，例如「已和 NV 確認，下一版會改」。打完就存，不用按儲存；匯出 Excel 也會帶出去"}
        onFocus={() => { focused.current = true; setEditing(true); }}
        onChange={event => { const note = event.target.value; setDraft(note); pending.current = note; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 600); }}
        onBlur={() => { focused.current = false; setEditing(false); flush(); }}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
    </TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content side="left" align="center" sideOffset={8} collisionPadding={12} className="bc-refs-card bc-note-card" data-testid="bom-compare-note-card">
        <strong>留言</strong><p>{draft}</p>
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>;
}

/**
 * The tick says 「看過了，這一組沒問題」; the note is free text. Neither opens or closes the row they sit in.
 * The tick is the last thing in the row, so the note can widen to its left while it is typed in and never cover it.
 */
function ReviewCell({ row, mark, onMark }: { row: BomCompareRow; mark?: BomCompareMark; onMark: (patch: MarkPatch) => void }) {
  const name = shown(row.refs, 3);
  return <div className="bc-review" onClick={event => event.stopPropagation()}>
    <NoteInput value={mark?.note ?? ""} label={`${name} 的留言`} onCommit={note => onMark({ note })} />
    <label className="bc-ok" title={mark?.ok ? "已打勾：看過、沒問題。再按一次取消" : "看過這一組、確定沒問題就打勾。記在這台電腦，同一組內容沒變的話下次再比還在"}>
      <input type="checkbox" checked={mark?.ok ?? false} aria-label={`${name} 看過沒問題`} onChange={event => onMark({ ok: event.target.checked })} />
      <span aria-hidden="true"><Check /></span>
    </label>
  </div>;
}

function RowDetail({ row }: { row: BomCompareRow }) {
  return <div className="bc-detail">
    <p className="bc-detail-refs"><strong>位號（{count(row.refs.length)}）</strong>{row.refs.join("、")}</p>
    {row.differences.length > 0 && <table className="bc-detail-diff"><thead><tr><th scope="col">不同的項目</th><th scope="col">我的 BOM</th><th scope="col">NV 的 BOM</th></tr></thead>
      <tbody>{row.differences.map(difference => <tr key={difference.label}><th scope="row">{difference.label}</th><td>{difference.own}</td><td>{difference.nv}</td></tr>)}</tbody></table>}
    {row.note && <p className="bc-detail-note"><TriangleAlert aria-hidden="true" />{row.note}</p>}
    <div className="bc-detail-sides">
      <dl><dt>我的 BOM</dt>{row.own ? <>
        <dd><span>料號</span>{row.own.partNumber || "（沒寫）"}</dd><dd><span>品名</span>{row.own.name || "（沒寫）"}</dd>
        <dd><span>Description</span>{row.own.description || "（沒寫）"}</dd><dd><span>安裝方式</span>{row.own.mount || "（沒寫）"}</dd>
        {row.own.notFitted && <dd><span>上件</span>不上件（Optional = {row.own.optional}）</dd>}
      </> : <dd className="bc-absent">沒有這個位號</dd>}</dl>
      <dl><dt>NV 的 BOM{row.nv && <small>Excel 第 {row.nv.row} 列</small>}</dt>{row.nv ? <>
        <dd><span>料號</span>{row.nv.partNumber || "（沒寫）"}</dd><dd><span>描述</span>{row.nv.description || "（沒寫）"}</dd>
        <dd><span>安裝方式</span>{row.nv.mount || "（沒寫）"}</dd>{row.nv.notFitted && <dd><span>上件</span>不上件</dd>}
        <dd><span>廠商料號</span><ul>{row.nv.sources.filter(source => source.mpn || source.manufacturer).map((source, index) => <li key={index} data-match={row.mpnMatch && source.mpn === row.mpnMatch ? "" : undefined}>
          {[source.manufacturer, source.mpn].filter(Boolean).join(" ")}{source.alternate && <small>替代料</small>}{row.mpnMatch && source.mpn === row.mpnMatch && <small>對到這一個</small>}</li>)}
          {!row.nv.sources.some(source => source.mpn || source.manufacturer) && <li>（沒寫）</li>}</ul></dd>
      </> : <dd className="bc-absent">沒有這個位號</dd>}</dl>
    </div>
    {row.compared.length > 0 && <p className="bc-detail-compared">兩邊都有寫、比過的項目：{row.compared.join("、")}</p>}
  </div>;
}

export default function BomCompareDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const compact = useIsCompactLayout();
  const [own, setOwn] = useState<OwnBom | null>(() => lastSession?.own ?? null);
  const [nv, setNv] = useState<NvSource | null>(() => lastSession?.nv ?? null);
  const [reading, setReading] = useState<Record<Side, boolean>>({ own: false, nv: false });
  const [errors, setErrors] = useState<Record<Side, string>>({ own: "", nv: "" });
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [filter, setFilter] = useState<BomCompareFilter>(() => lastSession?.filter ?? EMPTY_FILTER);
  const [review, setReview] = useState<BomCompareReviewFilter>(() => lastSession?.review ?? "all");
  const [marks, setMarks] = useState<BomCompareMarks>(() => lastSession?.marks ?? readBomCompareMarks());
  const [kept, setKept] = useState(true);
  const [opened, setOpened] = useState(() => lastSession?.open ?? "");
  const [limit, setLimit] = useState(PAGE);
  const [notesOpen, setNotesOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState("");
  const request = useRef<Record<Side, number>>({ own: 0, nv: 0 });
  useEffect(() => { lastSession = { own, nv, filter, review, open: opened, marks }; }, [own, nv, filter, review, opened, marks]);
  useEffect(() => { setLimit(PAGE); }, [filter, review]);
  useEffect(() => { setKept(writeBomCompareMarks(marks)); }, [marks]);
  const mark = (row: BomCompareRow, patch: MarkPatch) => setMarks(current => setBomCompareMark(current, bomCompareMarkKey(row), patch));

  async function take(side: Side, file: File) {
    const token = ++request.current[side];
    setReading(current => ({ ...current, [side]: true })); setErrors(current => ({ ...current, [side]: "" })); setExported("");
    try {
      if (side === "own") { const bom = await readOwnBomFile(file); if (token === request.current.own) { setOwn(bom); setOpened(""); } }
      else {
        if (await looksLikeOwnBom(file)) throw new Error(`「${file.name}」是 OrCAD 匯出的 BOM。我的 BOM 請放左邊那一格；這一格放 NV 給的 Excel。`);
        const read = await readNvBomFile(file), found = findNvBomTable(read);
        if (token !== request.current.nv) return;
        setNv({ file: read, sheet: found?.sheet ?? 0, mapping: found?.mapping ?? { ...BLANK }, basis: found?.basis ?? "none" });
        // A table the reader is not sure of opens its columns at once, so nothing is compared on a guess unseen.
        setLayoutOpen(!found || found.basis === "content"); setOpened("");
      }
    } catch (failure) {
      if (token === request.current[side]) setErrors(current => ({ ...current, [side]: failure instanceof Error ? failure.message : "這份檔案讀不出來，請確認檔案沒有損壞後再選一次。" }));
    } finally {
      if (token === request.current[side]) setReading(current => ({ ...current, [side]: false }));
    }
  }
  /** A file dropped on a slot goes there; files dropped anywhere else are told apart by what they are. */
  async function accept(files: File[], side?: Side) {
    if (!files.length) return;
    if (side) { if (files.length > 1) setErrors(current => ({ ...current, [side]: "這一格只放一份檔案；兩份一起拖的話，請拖到視窗空白處，會自動分開。" })); else await take(side, files[0]); return; }
    const sides = await Promise.all(files.slice(0, 2).map(async file => (await looksLikeOwnBom(file)) ? "own" as const : "nv" as const));
    if (files.length > 2 || sides.length === 2 && sides[0] === sides[1]) {
      setErrors(current => ({ ...current, [sides[0]]: files.length > 2 ? "一次只比兩份：一份我的 BOM、一份 NV 的 BOM。" : sides[0] === "own" ? "這兩份都是 OrCAD 的 BOM。NV 的那一份要是 Excel 或 CSV。" : "這兩份都不是 OrCAD 的 BOM 文字檔。我的那一份請放 OrCAD 匯出的 .BOM。" }));
      return;
    }
    await Promise.all(files.slice(0, 2).map((file, index) => take(sides[index], file)));
  }

  const sheet = nv?.file.sheets[nv.sheet];
  const compared = useMemo<{ result?: BomCompareResult; error?: string }>(() => {
    if (!own || !nv || !sheet || !nv.mapping.refs) return {};
    try { return { result: compareBoms(own, readNvBomItems(sheet, nv.mapping)) }; }
    catch (failure) { return { error: failure instanceof Error ? failure.message : "NV 的 BOM 讀不出位號，請調整欄位。" }; }
  }, [own, nv, sheet]);
  const result = compared.result;
  const rows = useMemo(() => result ? filterBomCompareByReview(filterBomCompareRows(result.rows, filter), marks, review) : [], [result, filter, marks, review]);
  const progress = useMemo(() => countBomCompareReview(result?.rows ?? [], marks), [result, marks]);
  const toLook = result ? result.rows.length - result.counts.same.rows : 0;
  const header = sheet?.rows[(nv?.mapping.headerRow ?? 1) - 1] ?? [];
  const nvColumns = nv ? NV_FIELDS.filter(field => nv.mapping[field.key]).map(field => [field.label, `${columnLetter(nv.mapping[field.key]!)} 欄「${header[nv.mapping[field.key]! - 1]?.trim() || "表頭空白"}」`] as [string, string]) : [];
  const nvLayoutError = nv && !nv.mapping.refs ? "這份 NV BOM 的表頭我認不出哪一欄是位號。請在下面指出「位號」是哪一欄。" : compared.error ?? "";
  const filtering = Boolean(filter.query.trim()) || filter.verdict !== "all" || review !== "all";
  const reviewTotals = { open: progress.open, ok: progress.ok, noted: progress.noted };
  const verdictOptions = [{ key: "all" as const, label: "全部", total: result?.rows.length ?? 0, hint: "每一組都列出來，不一樣的排前面" },
    { key: "different" as const, label: "要看的", total: toLook, hint: "相同以外的全部：有不同、只有一邊有、或系統判斷不了" },
    ...BOM_COMPARE_VERDICTS.map(entry => ({ key: entry.key, label: entry.label, total: result?.counts[entry.key].rows ?? 0, hint: entry.hint }))];
  const verdictName = (key: BomCompareFilter["verdict"]) => verdictOptions.find(option => option.key === key)!.label;

  function closeLayout() {
    if (nv && sheet && nv.basis === "manual" && nv.mapping.refs) rememberNvBomLayout(sheet, nv.mapping);
    setLayoutOpen(false);
  }
  async function download() {
    if (!result || !own || !nv || !sheet || exporting) return;
    setExporting(true); setExported("");
    try {
      await exportBomComparison(result, { ownName: own.name, nvName: nv.file.name, nvSheet: sheet.name, nvHeaderRow: nv.mapping.headerRow, nvColumns }, marks);
      setExported("Excel 已下載：全部結果（含你的打勾與留言）、逐位號、NV 沒有位號的項目與讀檔資訊各一張工作表。");
    } catch { setExported("Excel 沒有產生成功，請再按一次；結果仍在畫面上。"); }
    finally { setExporting(false); }
  }

  const filterBar = result && <div className="bc-filter" role="search" aria-label="篩選比對結果">
    <label className="bc-search"><Search aria-hidden="true" /><Input value={filter.query} placeholder="搜尋位號、料號、品名、廠商料號" aria-label="搜尋比對結果" title="多個字用空白隔開，要全部符合；位號、兩邊的料號、品名、描述、廠商料號都會找"
      onChange={event => setFilter(current => ({ ...current, query: event.target.value }))} /></label>
    <div className="bc-tabrow">
    <div className="bc-tabs" role="group" aria-label="依結果篩選">
      {verdictOptions.map(option => <button key={option.key} type="button" data-verdict={option.key} aria-pressed={filter.verdict === option.key} title={option.hint}
        onClick={() => setFilter(current => ({ ...current, verdict: option.key }))}>{option.label}<span>{count(option.total)}</span></button>)}
    </div>
    <div className="bc-tabs bc-review-tabs" role="group" aria-label="依打勾與留言篩選">
      {BOM_COMPARE_REVIEW_FILTERS.map(option => <button key={option.key} type="button" data-review={option.key} aria-pressed={review === option.key} title={`${option.hint}；再按一次回到全部`}
        onClick={() => setReview(current => current === option.key ? "all" : option.key)}>{option.label}<span>{count(reviewTotals[option.key])}</span></button>)}
    </div>
    </div>
    {filtering && <div className="bc-chips" aria-label="作用中的篩選條件">
      {filter.query.trim() && <button type="button" className="bc-chip" title="清除搜尋文字" onClick={() => setFilter(current => ({ ...current, query: "" }))}>搜尋：{filter.query.trim()}<X aria-hidden="true" /></button>}
      {filter.verdict !== "all" && <button type="button" className="bc-chip" title="清除結果篩選，回到全部" onClick={() => setFilter(current => ({ ...current, verdict: "all" }))}>結果：{verdictName(filter.verdict)}<X aria-hidden="true" /></button>}
      {review !== "all" && <button type="button" className="bc-chip" title="清除打勾／留言篩選，回到全部" onClick={() => setReview("all")}>打勾：{BOM_COMPARE_REVIEW_FILTERS.find(option => option.key === review)!.label}<X aria-hidden="true" /></button>}
      <button type="button" className="bc-link" title="清除搜尋、結果篩選與打勾篩選" onClick={() => { setFilter(EMPTY_FILTER); setReview("all"); }}>全部清除</button>
      <span className="bc-chips-count">符合 {count(rows.length)} 組</span>
    </div>}
  </div>;

  const visible = rows.slice(0, limit);
  const toggle = (id: string) => setOpened(current => current === id ? "" : id);
  const more = rows.length > limit && <button type="button" className="bc-more" title="一次多列出 200 組" onClick={() => setLimit(current => current + PAGE)}>再顯示 {count(Math.min(PAGE, rows.length - limit))} 組（還有 {count(rows.length - limit)} 組）</button>;
  const table = result && (compact
    ? <div className="bc-cards">
        {visible.map(row => <article key={row.id} className="bc-card" data-verdict={row.verdict} data-open={opened === row.id ? "" : undefined} data-ok={marks[bomCompareMarkKey(row)]?.ok ? "" : undefined}>
          <button type="button" className="bc-card-head" aria-expanded={opened === row.id} title="看這一組的完整資料" onClick={() => toggle(row.id)}>
            <span className="bc-card-top"><Verdict row={row} /><strong>{shown(row.refs, 3)}</strong><em>{count(row.refs.length)} 個</em><ChevronDown aria-hidden="true" /></span>
            <span className="bc-card-line"><b>我</b>{row.own ? row.own.name || row.own.partNumber : "沒有這個位號"}</span>
            <span className="bc-card-line"><b>NV</b>{row.nv ? row.nv.description || row.nv.partNumber : "沒有這個位號"}</span>
            <span className="bc-card-summary">{row.summary}</span>
          </button>
          <div className="bc-card-review"><ReviewCell row={row} mark={marks[bomCompareMarkKey(row)]} onMark={patch => mark(row, patch)} /></div>
          {opened === row.id && <RowDetail row={row} />}
        </article>)}
        {!rows.length && <p className="bc-empty">目前篩選條件沒有符合的比對結果</p>}
        {more}
      </div>
    : <div className="bc-table-wrap">
        <table className="bc-table">
          <thead><tr><th scope="col">結果</th><th scope="col">位號</th><th scope="col" className="bc-num">數量</th><th scope="col">差在哪</th><th scope="col">我的料號</th><th scope="col">我的品名</th><th scope="col">NV 料號</th><th scope="col">NV 描述</th>
            <th scope="col" title="想記下來的話寫在留言；看過、確定沒問題就在最右邊打勾。都記在這台電腦，匯出 Excel 也會帶出去">留言／看過沒問題</th></tr></thead>
          <tbody>
            {visible.map(row => [
              <tr key={row.id} data-verdict={row.verdict} data-open={opened === row.id ? "" : undefined} data-ok={marks[bomCompareMarkKey(row)]?.ok ? "" : undefined} onClick={() => toggle(row.id)}>
                <td><button type="button" className="bc-row-toggle" aria-expanded={opened === row.id} title="看這一組的完整資料：全部位號、NV 的每一個廠商料號、比過哪些項目"
                  onClick={event => { event.stopPropagation(); toggle(row.id); }}><ChevronRight aria-hidden="true" /><Verdict row={row} /></button></td>
                <td><RefsCell row={row} opened={opened === row.id} /></td>
                <td className="bc-num">{count(row.refs.length)}</td>
                <td title={[row.summary, row.note].filter(Boolean).join("｜")}>{row.note && <TriangleAlert className="bc-note-mark" aria-label="另有提示" />}{row.summary}</td>
                <td title={row.own?.partNumber}>{row.own?.partNumber ?? "—"}</td>
                <td title={row.own ? [row.own.name, row.own.description].filter(Boolean).join("｜") : undefined}>{row.own ? row.own.name || "（沒寫）" : "—"}</td>
                <td title={row.nv?.partNumber}>{row.nv?.partNumber ?? "—"}</td>
                <td title={row.nv ? [row.nv.description, bomCompareSourceList(row.nv.sources, 20)].filter(Boolean).join("｜") : undefined}>{row.nv ? row.nv.description || "（沒寫）" : "—"}</td>
                <td className="bc-review-cell" onClick={event => event.stopPropagation()}><ReviewCell row={row} mark={marks[bomCompareMarkKey(row)]} onMark={patch => mark(row, patch)} /></td>
              </tr>,
              opened === row.id && <tr key={`${row.id}:detail`} className="bc-detail-row"><td colSpan={9}><RowDetail row={row} /></td></tr>,
            ])}
            {!rows.length && <tr className="bc-empty-row"><td colSpan={9}>目前篩選條件沒有符合的比對結果</td></tr>}
          </tbody>
        </table>
        {more}
      </div>);

  const exportButton = result && <Button type="button" variant="outline" size="sm" className="bc-export" disabled={exporting} onClick={() => void download()}
    title="把全部結果存成 Excel（不受畫面篩選影響）：比對結果、逐位號、NV 沒有位號的項目、讀檔資訊">
    {exporting ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{exporting ? "產生中…" : "匯出 Excel"}</Button>;

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent hideCloseButton className="bom-compare-dialog" data-testid="bom-compare" data-ready={own && nv ? "" : undefined}
      onEscapeKeyDown={event => {
        // Esc in a note leaves the note; it does not throw the whole window away.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.matches(".bc-note")) { event.preventDefault(); active.blur(); }
      }}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void accept([...event.dataTransfer.files]); }}>
      <header className="bc-head">
        {compact && <Button type="button" variant="ghost" className="bc-back" onClick={() => onOpenChange(false)} title="關閉 BOM COMPARE，回到料號申請；比對結果會留到你離開這一頁"><ChevronLeft aria-hidden="true" />返回料號申請</Button>}
        <div><DialogTitle><ArrowLeftRight aria-hidden="true" />BOM COMPARE</DialogTitle>
          <DialogDescription>把我的 BOM 和 NV 給的 BOM 逐個位號對一次。檔案只在這台電腦的瀏覽器裡讀，不會上傳。</DialogDescription></div>
        {!compact && <Button type="button" variant="ghost" size="icon" className="bc-close" aria-label="關閉 BOM COMPARE" title="關閉（Esc）；比對結果會留到你離開這一頁" onClick={() => onOpenChange(false)}><X /></Button>}
      </header>
      <div className="bc-body">
        <div className="bc-slots">
          <FileSlot side="own" name={own?.name} detail={own ? `${count(own.parts.length)} 個位號` : undefined} reading={reading.own} error={errors.own} onFiles={files => void accept(files, "own")} />
          <FileSlot side="nv" name={nv?.file.name} detail={result ? `${count(result.refs.nv)} 個位號` : undefined} reading={reading.nv} error={errors.nv || (layoutOpen ? "" : nvLayoutError)} onFiles={files => void accept(files, "nv")}>
            {nv && sheet && !layoutOpen && <p className="bc-read">
              <span>{nv.mapping.refs ? <>讀「{sheet.name}」第 {nv.mapping.headerRow} 列表頭：{nvColumns.map(([label, heading]) => `${label}＝${heading}`).join("、")}。{BASIS[nv.basis]}</> : "還不知道位號在哪一欄"}</span>
              <button type="button" className="bc-link" onClick={() => setLayoutOpen(true)} title="NV 換了表格格式、或讀錯欄位時，在這裡指出每一欄是什麼"><SlidersHorizontal aria-hidden="true" />調整欄位</button>
            </p>}
            {nv && layoutOpen && <>{nvLayoutError && <p className="bc-error" role="alert">{nvLayoutError}</p>}<LayoutEditor source={nv} onChange={setNv} onDone={closeLayout} /></>}
          </FileSlot>
        </div>
        {!result && <p className="bc-wait" role="status">
          {reading.own || reading.nv ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />讀取檔案…</>
            : !own && !nv ? compact ? "選好上面兩份檔案，就會自動比對。" : "把兩份檔案放進上面兩格（也可以兩份一起拖進這個視窗），放好就會自動比對。"
            : !own ? "還差我的 BOM：放 OrCAD 匯出的 .BOM 文字檔。" : !nv ? "還差 NV 的 BOM：放 NV 給的 Excel。" : "NV 的 BOM 還讀不出位號，請先在上面調整欄位。"}
        </p>}
        {result && <section className="bc-result" aria-label="比對結果">
          <div className="bc-summary">
            <p><strong data-tone={toLook ? "look" : "ok"}>{count(toLook)}</strong> 組要看，{count(result.counts.same.rows)} 組相同。
              {progress.ok > 0 && <em className="bc-progress" data-done={toLook > 0 && progress.okToLook === toLook ? "" : undefined}>{toLook > 0 && progress.okToLook === toLook ? `要看的 ${count(toLook)} 組都打勾了。` : `已打勾 ${count(progress.okToLook)} 組，還有 ${count(toLook - progress.okToLook)} 組沒打勾。`}</em>}
              <span>位號：兩邊都有 {count(result.refs.both)} 個；我的 BOM 共 {count(result.refs.own)} 個，NV 共 {count(result.refs.nv)} 個。</span></p>
            {(result.warnings.length > 0 || result.unplaced.length > 0) && <button type="button" className="bc-link" aria-expanded={notesOpen} onClick={() => setNotesOpen(current => !current)}
              title="讀檔時發現的事：重複位號、數量對不上、NV 沒有位號的項目">{notesOpen ? "收起" : "讀檔提醒"} {count(result.warnings.length + (result.unplaced.length ? 1 : 0))}</button>}
            {!compact && exportButton}
          </div>
          {notesOpen && <ul className="bc-notes">
            {result.warnings.map(note => <li key={note}>{note}</li>)}
            {result.unplaced.length > 0 && <li>NV 有 {count(result.unplaced.length)} 筆沒有位號（螺絲、標籤、空板這類），不能用位號比，沒有列在結果裡：{result.unplaced.slice(0, 6).map(item => item.description || item.partNumber).join("、")}{result.unplaced.length > 6 ? "…" : ""}。匯出的 Excel 有完整清單。</li>}
          </ul>}
          {exported && <p className="bc-flash" role="status">{exported}</p>}
          {!kept && Object.keys(marks).length > 0 && <p className="bc-flash" data-tone="warn" role="status">這個瀏覽器現在不讓網站存資料，打勾和留言只留到你離開這一頁。要留下來請按「匯出 Excel」。</p>}
          {filterBar}
          <TooltipPrimitive.Provider delayDuration={80} skipDelayDuration={0} disableHoverableContent>{table}</TooltipPrimitive.Provider>
        </section>}
      </div>
      {compact && result && <footer className="bc-foot">{exportButton}</footer>}
    </DialogContent>
  </Dialog>;
}
