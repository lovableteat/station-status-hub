import { type ReactNode, useMemo, useRef, useState } from "react";
import { ArrowRight, Crosshair, FileSpreadsheet, FileText, RefreshCw, RotateCcw, Search, TableProperties, TriangleAlert, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { type Circuit, type Plan, type Target, assignment, matchingTargets, planCells, targetLabel } from "./couponModel";
import type { Book } from "./couponWorkbook";
import CouponDrawing from "./CouponDrawing";
import CouponGuide from "./CouponGuide";
import CouponPreview from "./CouponPreview";

type Props = {
  book: Book;
  replace: () => void;
  sheetPicker: ReactNode;
  plan: Plan;
  pdf: PDFDocumentProxy;
  canEdit: boolean;
  reset: () => void;
};
const numberOf = (rows: Circuit[]) => rows.reduce((n, row) => n + row.signals.length, 0);
const description = (row: Circuit) => [row.group, row.layer, row.length && row.length + " in"].filter(Boolean).join(" · ");
const purpose = (row: Circuit) => row.kind === "loss" ? "插入損耗" : row.kind ? "阻抗測試" : "類型待確認";
function TargetPicker({targets, label, value, change, disabled, mixedLabel}: {
  targets: Target[]; label: string; value: string; change: (cell: string) => void; disabled: boolean; mixedLabel?: string;
}) {
  return <select aria-label={label} title="選這組訊號要填進疊構 Excel 的哪一列；選「待指定」就不填" value={value} onChange={e => change(e.target.value)} disabled={disabled} data-assigned={!!value}>
    {value === "mixed" && <option value="mixed" disabled>{mixedLabel || "已分別指定"}</option>}
    <option value="">待指定 · 不填</option>
    {targets.map(t => <option key={t.cell} value={t.cell} disabled={!!t.existing}>
      {targetLabel(t)}{t.hidden ? "（隱藏）" : ""}{t.note ? "（待確認）" : ""}{t.existing ? "（已有值）" : ""}
    </option>)}
  </select>;
}

export default function CouponReview({ book, plan, pdf, canEdit, reset, replace, sheetPicker }: Props) {
  const { rows, targets, excluded } = plan;
  const warnings = useMemo(() => rows.filter(r => r.issues.length > 0), [rows]);
  const groups = useMemo(() => {
    const map = new Map<string,Circuit[]>();
    for (const r of rows) {
      if (r.issues.length) continue;
      if (!map.has(r.group)) map.set(r.group, []);
      map.get(r.group)!.push(r);
    }
    return Array.from(map);
  }, [rows]);
  const [edits, setEdits] = useState<Record<string,string>>({});
  const [row, setRow] = useState(warnings[0] ?? rows[0]);
  const [jump, setJump] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const viewer = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const total = numberOf(rows);
  const targetFor = (r: Circuit) => assignment(r, edits);
  const current = targets.find(t => t.cell === targetFor(row));
  const result = useMemo(() => {
    try { return {cells: planCells(plan, edits), error: ""}; }
    catch (e) { return {cells: new Map<string,string[]>(), error: e instanceof Error ? e.message : "請檢查指定欄位。"}; }
  }, [plan, edits]);
  const assigned = numberOf(rows.filter(targetFor));
  const outstanding = numberOf(warnings.filter(r => !targetFor(r)));
  const needsTarget = total - assigned - outstanding;
  const hidden = targets.filter(t => t.hidden).length;
  const shown = rows.filter(r => {
    if (filter === "issues" ? !r.issues.length : filter === "todo" ? targetFor(r) || r.issues.length : filter && r.group !== filter) return false;
    return [description(r), ...r.refs, ...r.signals.map(s => s.name), targetFor(r)].join(" ").toUpperCase().includes(query.trim().toUpperCase());
  });
  function select(r: Circuit) {
    setRow(r);
    setDrawing(true);
    setJump(n => n+1);
    requestAnimationFrame(() => viewer.current?.scrollIntoView({block:"nearest"}));
  }
  function edit(items: Circuit[], cell: string) {
    setEdits(prev => ({...prev, ...Object.fromEntries(items.map(r => [r.id,cell]))}));
  }
  function narrow(value: string, text: string) {
    setFilter(value); setQuery(text);
    list.current?.scrollTo(0,0);
  }
  const filterName = filter === "todo" ? "待指定" : filter === "issues" ? "異常" : filter;
  return <section aria-label="Coupon 配對結果">
    <header className="cp-overview">
      <div className="cp-heading">
        <FileSpreadsheet />
        <div><h2>{book.source.name}</h2>
          <div className="cp-meta">
            {sheetPicker || <span>{book.sheetName} · Netlist 在 {book.netCol} 欄</span>}
            <strong>讀到 {targets.length} 列規則</strong>
            {!!hidden && <span className="cp-warn">含 {hidden} 列隱藏</span>}
          </div>
        </div>
      </div>
      <div className="cp-actions">
        <Button variant="ghost" disabled={!canEdit} onClick={reset} title="清空本次檔案與指定，重新開始"><RotateCcw />重新選檔</Button>
        <Button variant="outline" className="cp-replace" disabled={!canEdit} onClick={replace} title="沿用 Netlist 和 PDF，依新疊構重新配對"><RefreshCw />更換疊構</Button>
        <CouponPreview book={book} cells={result.cells} assigned={assigned} total={total} canEdit={canEdit && !result.error} />
      </div>
      <div role="status" className="cp-summary">
        <strong>已指定 {assigned} / {total} 條</strong>
        <div className="cp-meter" aria-hidden><i style={{flex:assigned}} /><i style={{flex:needsTarget}} /><i style={{flex:outstanding}} /></div>
        <span className="cp-warn">待指定 {needsTarget}</span><span className={outstanding ? "cp-danger" : ""}>待覆核 {outstanding}</span>
        <span title={excluded.join("、")}>排除 {excluded.length}</span>
      </div>
    </header>
    {result.error && <p role="alert" className="cp-danger">{result.error}</p>}
    <div className="cp-layout">
      <div className="cp-left">
        <section className="cp-panel">
          <div className="cp-bar"><h3>整組指定</h3>
            <button disabled={!Object.keys(edits).length || !canEdit} title={!Object.keys(edits).length ? "目前沒有手動改過的指定" : "丟掉手動改的指定，回到自動配對的建議"} onClick={() => setEdits({})}><RotateCcw />還原建議</button>
          </div>
          {groups.map(([label, group]) => {
            const example = group[0];
            const choices = new Set(group.map(targetFor));
            const dest = choices.size === 1 ? targetFor(example) : "mixed";
            const target = targets.find(t => t.cell === dest);
            const mismatch = target && (target.kind !== example.kind || target.impedance !== example.impedance);
            const candidates = matchingTargets(targets,example);
            const manualOnly = targets.find(t => t.kind === example.kind && t.impedance === example.impedance && (t.hidden || t.note));
            const missing = Array.from(new Set(group.map(r => r.missingLayer).filter(Boolean)));
            const reason = !example.kind || !example.impedance ? "請確認用途與阻抗" :
              !candidates.length && manualOnly ? manualOnly.cell + (manualOnly.hidden ? " 已隱藏，需手動指定" : " 阻抗待確認") :
              !candidates.length ? "缺少同阻抗的" + purpose(example) + "列" :
              candidates.length > 1 ? "有多個符合的欄位" : candidates[0].existing ? "原格已有內容" : "已取消指定";
            return <div key={label} className="cp-group">
              <div><strong>{label}</strong> <span>{numberOf(group)} 條</span>
                <p className={!dest || mismatch || missing.length ? "cp-warn" : ""}>{mismatch ? "已手動跨類或跨阻抗指定" :
                  missing.length ? missing.join("、") + " 未列線寬" : !dest ? reason : purpose(example)}</p>
              </div>
              <ArrowRight />
              <TargetPicker label={label + " 整組指定"} targets={targets} disabled={!canEdit} value={dest}
                mixedLabel={choices.has("") ? "已指定 "+numberOf(group.filter(targetFor))+" / "+numberOf(group)+" 條" : undefined}
                change={cell => { edit(group,cell); setDrawing(false); }} />
            </div>;
          })}
          {!groups.length && <p>所有訊號都需逐筆核對。</p>}
          {warnings.length > 0 && <div className="cp-alerts">
            <strong><TriangleAlert />異常 {warnings.length} 組，整組指定時略過</strong>
            <div>{warnings.map(r => <button key={r.id} aria-pressed={row === r} title="在右邊打開這組訊號，逐筆核對" onClick={() => select(r)}>
              <span>{r.refs.join(" / ") || r.signals[0].name} · {r.issues[0]}</span>
              <b>{targetFor(r) || (r.spot ? "第 " + r.spot.page + " 頁" : "核對")} <Crosshair /></b>
            </button>)}</div>
          </div>}
        </section>
        <div className="cp-panel cp-browser">
          <div className="cp-search"><label><Search /><input type="search" placeholder="搜尋線名、位號、格號" aria-label="搜尋線名、位號、格號" title="只列出線名、位號或格號含有這段字的訊號" value={query} onChange={e => narrow(filter,e.target.value)} /></label>
            <select value={filter} aria-label="篩選訊號" title="只看待指定、異常或某一組的訊號" onChange={e => narrow(e.target.value, query)}>
              <option value="">全部 {rows.length} 組</option>
              <option value="todo">待指定</option><option value="issues">異常</option>
              {Array.from(new Set(rows.map(r => r.group))).map(group => <option key={group}>{group}</option>)}
            </select>
          </div>
          {(query || filter) && <div className="cp-chips">
            {query && <button title="清除這個搜尋條件" onClick={() => narrow(filter,"")}>{query}<X /></button>}
            {filter && <button title="清除這個篩選條件" onClick={() => narrow("",query)}>{filterName}<X /></button>}
            <button title="清除搜尋與篩選，顯示全部訊號" onClick={() => narrow("","")}>全部清除</button>
          </div>}
          <div className="cp-rows" ref={list}>
            {shown.map(r => <button key={r.id} onClick={() => select(r)} aria-pressed={row === r} title={"在右邊核對這組訊號：\n" + r.signals.map(s => s.name).join("\n")}>
              <span>{description(r)}<small>{r.refs.join(" / ") || r.signals[0].name} {r.spot && " · 第 " + r.spot.page + " 頁"}</small></span>
              <strong className={targetFor(r) ? "cp-done" : r.issues.length ? "cp-danger" : "cp-warn"}>{targetFor(r) || (r.issues.length ? "異常" : "待指定")}</strong>
            </button>)}
            {!shown.length && <p>沒有符合的訊號</p>}
          </div>
        </div>
      </div>
      <div ref={viewer} className="cp-panel cp-inspector">
        <div className="cp-mode" role="group" aria-label="核對方式">
          <button aria-pressed={!drawing} title="看每一列疊構規則會填進哪些線名" onClick={() => setDrawing(false)}><TableProperties />Excel 填寫對照</button>
          <button aria-pressed={drawing} title="在原理圖 PDF 上看這組訊號的位置" onClick={() => setDrawing(true)}><FileText />PDF 線路對照</button>
        </div>
        {!drawing ? <CouponGuide plan={plan} edits={edits} cells={result.cells} /> : <>
        <div className="cp-detail">
          <h3>{row.issues.length > 0 && "線名 · "}{description(row)}</h3>
          <strong>{row.refs.join(" / ")}{row.ground && " · " + row.ground}</strong>
        </div>
        <CouponDrawing key={jump} row={row} pdf={pdf} />
        <div className="cp-names">
          {row.issues.length > 0 && <p className="cp-danger"><TriangleAlert />{row.issues.join("。")}</p>}
          {row.missingLayer && <p className="cp-warn">這份疊構的對應規則沒有 {row.missingLayer} 線寬，請核對後再指定。</p>}
          {row.signals.map((s,i) => <div key={i}><code>{s.name}</code>
            <small>{s.pins.map(p => p.ref+"."+p.pin).sort().join(" ↔ ")}</small>
          </div>)}
        </div>
        <div className="cp-choice">
          <div><strong>{row.signals.length === 2 ? "指定這一對" : "指定這組訊號"}</strong>
            <p>{current ? current.code : row.issues.length ? "確認後手動指定，保留原線名" : "尚未指定，不會寫入"}</p></div>
          <TargetPicker label="指定所選訊號" targets={targets} value={targetFor(row)} disabled={!canEdit} change={cell => edit([row],cell)} />
        </div>
        {current && (current.impedance !== row.impedance || current.kind !== row.kind) && <p className="cp-warn">已手動指定到不同測試類型或阻抗。</p>}
        </>}
      </div>
    </div>
    <p className="cp-foot">建議規則採用 Delta-L → 插入損耗、TDR → 阻抗測試，只配對相同阻抗的空格。{excluded.length > 0 && "已排除 " + excluded.join("、") + "。"}</p>
  </section>;
}
