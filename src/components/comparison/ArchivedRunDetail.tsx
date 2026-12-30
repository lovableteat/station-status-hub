import { useState, type ReactNode } from "react";
import { CircuitAuditPanel } from "./CircuitAuditPanel";
import { findingSeverityLabels, readFindings, statusLabels, type Finding } from "./filters";
import { ruleName } from "./ruleNames";
import type { ComparisonSession, TrackRow } from "./types";

const pageSize = 20;
const fields = { disp: "處置", owner: "負責人", target_rev: "預計版次", note: "備註", filled: "填寫日期" };

function Section<T>({ title, rows, render, expanded = false }: {
  title: string; rows: readonly T[]; render: (row: T) => ReactNode; expanded?: boolean;
}) {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(expanded);
  if (!rows.length) return null;
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, pages - 1);
  const start = current * pageSize;
  return <details className="rounded-lg border px-3" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-3 font-semibold">{title} · {rows.length} 筆</summary>
    {open && <>
      {pages > 1 && <select aria-label={`${title}頁碼`} className="mb-1 h-10 max-w-full rounded-md border bg-background px-2"
        value={current} onChange={event => setPage(Number(event.target.value))}>
        {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>
          第 {i + 1}／{pages} 頁（{i * pageSize + 1}–{Math.min(rows.length, (i + 1) * pageSize)}）
        </option>)}
      </select>}
      <ol className="divide-y border-t">{rows.slice(start, start + pageSize).map((row, i) =>
        <li key={start + i} className="space-y-1 whitespace-pre-wrap py-2">{render(row)}</li>)}</ol>
    </>}
  </details>;
}

function attributes(row: Record<string, unknown>) {
  return Object.entries(row).filter(([, value]) => typeof value === "number" || (typeof value === "string" && value.trim()))
    .map(([label, value]) => `${label} ${value}`).join(" · ");
}

export function ArchivedRunDetail({ session }: { session: ComparisonSession }) {
  const { result, replies, history } = session;
  const single = result.mode === "single";
  const control = result.ctrlPull;
  const check = result.engineNotes?.ctrlPull;
  const alerts = [...new Set([...result.warnings, ...result.inputIssues.map(([level, message]) => `${level} · ${message}`)])];
  const issue = (row: TrackRow | Finding) => {
    const reply = replies[row.key];
    const refs = "refdesAll" in row ? row.refdesAll ?? row.refdes : row.refdes;
    const rule = ruleName(row.rule, result.ruleNames);
    return <>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <strong className={row.severity === "ERROR" ? "text-destructive" : row.severity === "WARN" ? "text-amber-500" : "text-primary"}>
          {findingSeverityLabels[row.severity] || row.severity}
        </strong>
        <span>{statusLabels[row.status] || row.status}</span>
        <b>{row.wording?.title || row.title}</b>
      </div>
      <p>{row.wording?.detail || row.detail}</p>
      <p className="text-muted-foreground">{[rule, rule !== row.rule && row.rule, row.page != null && `第 ${row.page} 頁`, row.page_title,
        refs?.join("、"), row.pins?.join("、"), row.nets?.join("、"), row.key].filter(Boolean).join(" · ")}</p>
      {reply && Object.values(reply).some(Boolean) && <p className="border-l-2 border-primary pl-2">
        回覆 · {[reply.disp, reply.owner, reply.target_rev, reply.filled, reply.note].filter(Boolean).join(" · ")}
      </p>}
    </>;
  };
  return <div key={session.id} className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
    <p className="font-semibold">{single ? "單板檢查" : `A 版 ${result.meta.a.label} → B 版`} {result.meta.b.label}</p>
    {result.partial && <p className="ac-warning">這次只產生部分結果，請先核對讀檔提醒。</p>}
    {!!result.scope?.notChecked.length && <p className="ac-warning">未檢查項目 · {result.scope.notChecked.join("、")}</p>}
    <CircuitAuditPanel key={session.id} result={result} />
    <Section title="讀檔提醒" rows={alerts} render={message => message} expanded={!!result.partial} />
    {control ? <div className="space-y-2">
      <p>控制訊號 {control.tables.all.length} 筆 · 待確認 {control.tables.warn.length} 筆 · 無法判定 {control.tables.unknown.length} 筆</p>
      <Section title="上下拉待確認" rows={control.tables.warn} render={attributes} expanded={single} />
      <Section title="無法判定" rows={control.tables.unknown} render={attributes} />
      <Section title="全部控制訊號" rows={control.tables.all} render={attributes} />
    </div> : single && <p className="ac-warning">控制訊號檢查 · {check && "reason" in check ? check.reason : check?.status === "disabled" ? "未啟用" : "沒有檢查紀錄"}</p>}
    {!single && !result.rows.length && <p>這次沒有列入追蹤的項目。</p>}
    <Section title="追蹤項目與回覆" rows={result.rows} render={issue} expanded />
    <Section title="規則篩除的項目" rows={result.heldRows ?? []} render={issue} />
    <Section title="檢查明細" rows={readFindings(result.findings, result.findingWording)} render={issue} expanded={!result.rows.length} />
    <Section title="回覆歷程" rows={history} render={change =>
      <><p>{change.key} · {fields[change.field]} · {change.at}</p><p>途徑 {change.via || "未記錄"} · 電腦 {change.host || "未記錄"}</p><p>{change.old || "空白"} → {change.value || "空白"}</p></>} />
    <Section title="結果摘要" rows={result.overview} render={attributes} />
  </div>;
}
