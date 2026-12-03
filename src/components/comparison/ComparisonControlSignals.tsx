import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ClipboardCheck, Download, ExternalLink, Search, ShieldAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsCompactLayout } from "@/hooks/use-mobile";
import { MobileRecordCard } from "@/components/layout/mobile";
import { replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import {
  CONTROL_COLUMNS, CONTROL_INTRO, CONTROL_FILTERED_EMPTY, CONTROL_STATES, CONTROL_STATUS_LABELS, CONTROL_VIEWS, CONTROL_VIEW_NOTES,
  controlBreakdown, controlCounts, controlEmptyText, controlFilterFields, controlFilterKeys, controlLeftOut, filterControlRows, incompleteGpioList, missingControlNote, missingSchematicNote, readControlFilters,
  type ControlFilters,
} from "./controlSignals";
import { describePdfAnnotation, readPdfLocations } from "./reviewTools";
import type { Artifact, ComparisonSession, ControlSignalRow } from "./types";

const PAGE_SIZE = 50;
const wideColumns = new Set(["請確認", "備註", "原因", "node 內 net", "上件上拉", "上件下拉", "本板上下拉", "IC 連接端點"]);
const text = (value: unknown) => value === undefined || value === null ? "" : String(value);

export function ControlSignalsStart({ disabled, onSingle }: { disabled: boolean; onSingle: () => void }) {
  return <section className="comparison-section comparison-start-empty">
    <ShieldAlert /><h2>控制訊號 PU／PD 審查</h2><p>{CONTROL_INTRO}</p>
    <Button disabled={disabled} title="選擇一張板子的資料，檢查控制訊號的上下拉。" onClick={onSingle}>開始單板檢查</Button>
  </section>;
}

/** 控制訊號 PU／PD 審查: the 2026-12-02 desktop page, for a single board or for side B of a comparison. */
export function ComparisonControlSignals({ session, pdfUrl, busy, canEdit, onDownload, onReview, onSingle, onRerun }: {
  session: ComparisonSession; pdfUrl?: string; busy: boolean; canEdit: boolean;
  onDownload: (artifact: Artifact) => void; onReview: (key: string) => void; onSingle: () => void; onRerun: () => void;
}) {
  const data = session.result.ctrlPull;
  const compact = useIsCompactLayout();
  const [filters, setFilters] = useState<ControlFilters>(() => readControlFilters(window.location.search));
  const [page, setPage] = useState(0);
  useEffect(() => {
    const restore = () => setFilters(readControlFilters(window.location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    const values: Record<keyof ControlFilters, string> = { view: filters.view === "warn" ? "" : filters.view, query: filters.query, state: filters.state === "all" ? "" : filters.state, status: filters.status === "all" ? "" : filters.status };
    for (const [key, param] of Object.entries(controlFilterKeys)) {
      const value = values[key as keyof ControlFilters];
      if (value) url.searchParams.set(param, value); else url.searchParams.delete(param);
    }
    if (url.href !== window.location.href) replaceWorkspaceHistory(url);
  }, [filters]);
  useEffect(() => { setPage(0); }, [filters, session.id]);
  const locations = useMemo(() => readPdfLocations(session.result.artifacts, "b"), [session.result.artifacts]);
  const reviewKeys = useMemo(() => new Set(session.result.rows.map(row => row.key)), [session.result.rows]);
  const set = <K extends keyof ControlFilters>(key: K, value: ControlFilters[K]) => setFilters(current => ({ ...current, [key]: value }));

  const anotherBoard = <Button variant="outline" disabled={!canEdit || busy} title="開啟單板檢查，選擇下一張板子的資料。" onClick={onSingle}>檢查另一張板子</Button>;
  if (!data) {
    return <section className="comparison-section comparison-start-empty comparison-control-missing">
      <ShieldAlert />
      <div className="comparison-section-heading"><h2>這份結果沒有控制訊號 PU／PD 資料</h2>{anotherBoard}</div>
      <p>{missingControlNote(session.result.engineNotes?.ctrlPull)}</p>
      <div className="comparison-control-missing-actions">{session.result.mode !== "single" && <Button disabled={!canEdit || busy} title="回到比對檢查，重新選 A／B 資料再比對一次；同名比對的回覆會保留" onClick={onRerun}>回比對檢查重新比對</Button>}</div>
    </section>;
  }

  const single = data.single;
  const counts = controlCounts(data);
  const fields = controlFilterFields(filters.view, single);
  const columns = CONTROL_COLUMNS[filters.view];
  const source = data.tables[filters.view];
  const rows = filterControlRows(source, filters, single);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const chips = [
    { key: "query" as const, field: "搜尋", label: filters.query, on: Boolean(filters.query), fallback: "" },
    { key: "state" as const, field: "上下拉狀態", label: filters.state, on: fields.state && filters.state !== "all", fallback: "all" },
    { key: "status" as const, field: "版本狀態", label: CONTROL_STATUS_LABELS[filters.status] ?? filters.status, on: fields.status && filters.status !== "all", fallback: "all" },
  ].filter(chip => chip.on);
  const clear = () => setFilters(current => ({ ...current, query: "", state: "all", status: "all" }));
  const emptyText = chips.length ? CONTROL_FILTERED_EMPTY : controlEmptyText(data, filters.view);
  const workbook = session.result.artifacts.find(artifact => artifact.key === (single ? "ctrl_pull" : "xlsx"));
  const annotated = session.result.artifacts.find(artifact => artifact.key === "schematic");
  const schematicNote = missingSchematicNote(data, Boolean(annotated));
  const leftOut = controlLeftOut(data.coverage);
  const showStatus = !single && (filters.view === "warn" || filters.view === "all");
  const locationFor = (row: ControlSignalRow) => locations.get(text(row._key));
  const hasLocationNote = (row: ControlSignalRow) => Boolean(row._key && (annotated || locationFor(row)));
  const cellText = (row: ControlSignalRow, column: string) => {
    const value = text(row[column]);
    if (filters.view === "warn" && column === "備註" && !row._key) {
      return [value, "只列在表裡：已由其他規則報告"].filter(Boolean).join("。");
    }
    return value;
  };
  const canReview = (row: ControlSignalRow) => !single && reviewKeys.has(text(row._key));
  const statusBadge = (row: ControlSignalRow) => text(row._status) && CONTROL_STATUS_LABELS[text(row._status)]
    ? <span className={`comparison-row-status is-${text(row._status).toLowerCase()}`}>{CONTROL_STATUS_LABELS[text(row._status)]}</span> : <span className="comparison-control-none">—</span>;
  const rowKey = (row: ControlSignalRow, index: number) => `${filters.view}:${text(row._key) || text(row.Net)}:${index}`;
  const actions = (row: ControlSignalRow) => {
    const location = locationFor(row);
    const target = pdfUrl && location?.page;
    const pdfNote = describePdfAnnotation(location, [text(row.Net)]);
    return <>
      {target && <Button asChild variant="outline" size="sm"><a href={`${pdfUrl}#page=${target}`} target="_blank" rel="noopener noreferrer" title={`另開標註線路圖第 ${target} 頁。${pdfNote}`} aria-label={`看圖 ${text(row.Net)}`}><ExternalLink />看圖</a></Button>}
      {canReview(row) && <Button variant="outline" size="sm" title="到審查追蹤填這一筆的處置、負責人與備註" aria-label={`審查 ${text(row.Net)}`} onClick={() => onReview(text(row._key))}><ClipboardCheck />審查</Button>}
      {hasLocationNote(row) && <small>{pdfNote}</small>}
    </>;
  };
  const hasActions = filters.view === "warn" || pageRows.some(row => hasLocationNote(row) || canReview(row));

  return <section className="comparison-results comparison-control" aria-label="控制訊號 PU／PD 審查">
    <div className="comparison-section-heading">
      <div><h2>控制訊號 PU／PD 審查</h2><p>{single ? `單板：${data.label}` : `比對 ${session.result.meta.a.label} → ${session.result.meta.b.label} 的 B 版：${data.label}`} · 產生 {data.generated}</p></div>
      <div className="comparison-control-downloads">
        {anotherBoard}
        {workbook && <Button variant="outline" disabled={busy} title={single ? "下載 ctrl_pull 表：全部訊號一張、待確認（N1）一張" : "下載含目前已儲存回覆的 Excel 追蹤表。控制訊號列在「控制訊號 PU_PD」分頁。"} onClick={() => onDownload(workbook)}><Download />{single ? "下載控制訊號表" : "下載 Excel 追蹤表"}</Button>}
        {single && annotated && <Button variant="outline" disabled={busy} title="將這張板子的標註線路圖 PDF 存到裝置上。" onClick={() => onDownload(annotated)}><Download />下載標註線路圖</Button>}
        {annotated && pdfUrl && <Button asChild variant="outline"><a href={pdfUrl} target="_blank" rel="noopener noreferrer" title={single ? "另開這張板子的待確認訊號標註線路圖。" : "另開這次比對的標註線路圖"}><ExternalLink />開啟標註線路圖</a></Button>}
      </div>
    </div>
    <p className="comparison-control-intro">{data.intro}</p>
    <div className="comparison-control-metrics" role="group" aria-label="控制訊號統計">
      <span><strong>{counts.checked}</strong>已檢查訊號（node）</span>
      <span data-tone={counts.warn ? "warn" : "ok"}><strong>{counts.warn}</strong>待確認 WARN</span>
      <span><strong>{counts.unknown}</strong>無法判定</span>
      <span><strong>{counts.gpio}</strong>GPIO 列出{incompleteGpioList(data) && "（部分）"}</span>
    </div>
    <p className="comparison-control-breakdown">{controlBreakdown(data.coverage)}</p>
    {single && annotated && <p className="comparison-control-breakdown">標註線路圖：待確認 {data.annotated.rows ?? 0} 列，已框 {data.annotated.boxed ?? 0} 處。</p>}
    {schematicNote && <p className="comparison-control-breakdown">{schematicNote}</p>}
    {!single && <p className="comparison-notice comparison-control-scope"><span>這裡顯示 B 版的控制訊號。有追蹤 Key 的列可以直接到「審查追蹤」填寫處置。</span></p>}
    <div className="comparison-review-modes comparison-control-views" role="group" aria-label="控制訊號清單">
      {CONTROL_VIEWS.map(view => <Button key={view.key} variant={filters.view === view.key ? "secondary" : "outline"} aria-pressed={filters.view === view.key} title={view.title} onClick={() => set("view", view.key)}>{view.label}（{counts[view.key]}）</Button>)}
    </div>
    {rows.length > 0 && <p className="comparison-control-note">{filters.view === "gpio" && incompleteGpioList(data) ? "這份結果只保存了部分 GPIO 訊號。" : CONTROL_VIEW_NOTES[filters.view]}</p>}
    <div className="comparison-filterbar">
      <label className="comparison-search"><Search /><Input value={filters.query} onChange={event => set("query", event.target.value)} placeholder="搜尋 Net、RefDes、connector 或備註" aria-label="搜尋控制訊號" maxLength={200} /></label>
      {fields.state && <Select value={filters.state} onValueChange={value => set("state", value)}><SelectTrigger aria-label="上下拉狀態"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">全部上下拉狀態</SelectItem>{CONTROL_STATES.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select>}
      {fields.status && <Select value={filters.status} onValueChange={value => set("status", value)}><SelectTrigger aria-label="版本狀態"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">全部版本狀態</SelectItem><SelectItem value="NEW">新增問題</SelectItem><SelectItem value="EXISTING">既有問題</SelectItem></SelectContent></Select>}
    </div>
    {!!chips.length && <div className="comparison-filter-chips">{chips.map(chip => <Button key={chip.key} variant="outline" size="sm" aria-label={`清除${chip.field}條件`} onClick={() => set(chip.key, chip.fallback)}>{chip.field}：{chip.label}<X /></Button>)}<Button variant="ghost" size="sm" onClick={clear}>全部清除</Button></div>}
    {compact && rows.length > 0
      ? <div className="comparison-result-cards" data-testid="comparison-control-cards">{pageRows.map((row, index) => <MobileRecordCard key={rowKey(row, index)} testId="comparison-control-card" title={text(row.Net)} titleAttr={text(row.Net)}
          subtitle={[text(row["#"]), text(row["狀態"]), text(row["分級"]), text(row["頁"]) && `頁 ${text(row["頁"])}`].filter(Boolean).join(" · ") || undefined}
          badges={showStatus && text(row._status) ? statusBadge(row) : undefined}
          meta={columns.filter(column => !["#", "Net", "狀態", "分級", "頁"].includes(column) && cellText(row, column)).map(column => ({ key: column, label: column, value: cellText(row, column), wide: wideColumns.has(column) || text(row[column]).length > 24 }))}
        >{(hasLocationNote(row) || canReview(row)) && <div className="mobile-record-card__actions comparison-control-actions">{actions(row)}</div>}</MobileRecordCard>)}</div>
      : <Table className="comparison-control-table" data-view={filters.view}>
          <TableHeader><TableRow>{columns.map(column => <TableHead key={column} data-wide={wideColumns.has(column) || undefined}>{column}</TableHead>)}{showStatus && <TableHead>版本狀態</TableHead>}{hasActions && <TableHead data-actions>操作</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {pageRows.map((row, index) => <TableRow key={rowKey(row, index)} data-state={text(row["狀態"]).split(" (")[0] || undefined}>
              {columns.map(column => <TableCell key={column} data-column={column} data-wide={wideColumns.has(column) || undefined}>{column === "Net" ? <strong>{text(row[column])}</strong> : cellText(row, column) || <span className="comparison-control-none">—</span>}</TableCell>)}
              {showStatus && <TableCell>{statusBadge(row)}</TableCell>}
              {hasActions && <TableCell data-actions><div className="comparison-control-actions">{actions(row)}</div></TableCell>}
            </TableRow>)}
            {!rows.length && <TableRow><TableCell colSpan={columns.length + (showStatus ? 1 : 0) + (hasActions ? 1 : 0)} className="comparison-empty-result">{emptyText}</TableCell></TableRow>}
          </TableBody>
        </Table>}
    <footer className="comparison-results-footer"><span>顯示 {rows.length}／{source.length} 筆 · 每頁 {PAGE_SIZE} 筆 · 第 {currentPage + 1}／{pageCount} 頁</span><div><Button variant="ghost" size="icon" aria-label="上一頁控制訊號" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft /></Button><Button variant="ghost" size="icon" aria-label="下一頁控制訊號" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight /></Button></div></footer>
    {(leftOut.near.length > 0 || leftOut.rails.length > 0) && <details className="comparison-control-extra"><summary title="名稱差一點命中、或被判為電源而沒有分類的 net；點標題展開">沒有分類的 net · 差一點命中 {leftOut.near.length} 條、判為電源 {leftOut.rails.length} 條</summary>
      {leftOut.near.length > 0 && <p><b>差一點命中（只列，不分類；要納入請把字樣加進規則設定 netrules.ctrl_pull.tokens）</b>{leftOut.near.join("、")}</p>}
      {leftOut.rails.length > 0 && <p><b>名稱命中但被判為電源，未分類</b>{leftOut.rails.join("、")}</p>}
    </details>}
    <details open className="comparison-control-extra comparison-control-limits"><summary title="工具做不到的判斷寫在這裡；點標題可以收合或再展開">已知極限（工具看不到的）</summary><ul>{data.limits.map((limit, index) => <li key={index}>{limit}</li>)}</ul></details>
  </section>;
}
