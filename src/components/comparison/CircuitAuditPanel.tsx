import { useState } from "react";
import { ChevronLeft, ChevronRight, ScanSearch, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ComparisonResult, TrackRow } from "./types";
import type { CircuitDecision, ResistorRisk } from "./circuitAudit";
import { CircuitDrawing } from "./CircuitDrawing";
import "./circuitAudit.css";

const level = { likely: "高度疑似有問題", review: "需要確認", unlikely: "可能誤報", unknown: "資料不足" };
const fmt = (n: number) => String(Number(n.toPrecision(4)));

function priorCaption(x: ResistorRisk) {
  if (x.previousSymbolOhms != null && x.previousBomOhms != null && x.previousSymbolOhms !== x.previousBomOhms)
    return x.ref + " 圖面 " + x.previousSymbolOhms + " Ω · BOM " + x.previousBomOhms + " Ω";
  return x.previousOhms != null ? x.ref + " " + x.previousOhms + " Ω" : x.ref;
}

function RiskExplanation({ item }: { item: ResistorRisk }) {
  const { volts: [v1, v2], watts, rating, ohms, voltageSource, source } = item;
  return <>
    <h3><span className="ca-critical">預估超額 {Number(((watts / rating - 1) * 100).toPrecision(3))}%</span>
      {item.ref} 約 {fmt(watts)} W，額定 {fmt(rating)} W</h3>
    <p>若兩端持續在 {v1} V 和 {v2} V，這顆 {ohms} Ω 電阻會超過額定功率。</p>
    <div className="ca-formula">({v1} V − {v2 < 0 ? "(" + v2 + " V)" : v2 + " V"})² ÷ {ohms} Ω ≈ {fmt(watts)} W</div>
    <p>額定功率來自{source}。兩端電壓依據為{[...new Set(voltageSource)].join("、")}。</p>
    {item.previousSymbolOhms != null && item.previousBomOhms != null && item.previousSymbolOhms !== item.previousBomOhms &&
      <p>舊圖標示 {item.previousSymbolOhms} Ω，舊版{item.previousChangeTo ? "更料後的 " : " "}BOM 列 {item.previousBomOhms} Ω。請依實裝料確認。</p>}
    <p className="ca-action">請核對實裝料、量測兩端穩態壓差。壓差超過約 {fmt(Math.sqrt(ohms * rating))} V 就超過額定，還需考慮高溫降額。</p>
  </>;
}

function Decision({ item }: { item: CircuitDecision }) {
  return <>
    <h3><span data-level={item.level}>{level[item.level]}</span>{item.summary}</h3>
    <p>{item.reason}</p>
    {item.peers.length > 0 && <ul className="ca-peers">{item.peers.map((p, i) => <li key={i}>{p}</li>)}</ul>}
    <p className="ca-action">{item.action}</p>
  </>;
}

function Detail({ result, start, close, onReview }: {
  result: ComparisonResult; start: number; close: () => void; onReview?: (key: string) => void;
}) {
  const [index, setIndex] = useState(start);
  const { errors, power, notes } = result.circuitAudit!;
  const risks = power?.risks ?? [];
  const total = errors.length + risks.length;
  const entry: ResistorRisk | CircuitDecision | undefined = index < errors.length ? errors[index] : risks[index - errors.length];
  const single = result.mode === "single";
  const page = entry && "page" in entry && entry.page;
  return <DialogContent className="ca-dialog">
    <div className="ca-title">
      <DialogTitle>線路與功率分析</DialogTitle>
      <DialogDescription>含原始等級為 ERROR 的項目。接線以網表為準，圖上線名只供核對。</DialogDescription>
    </div>
    {entry && <div className="ca-step">
      <Button size="icon" variant="outline" aria-label="上一筆分析" disabled={!index} onClick={() => setIndex(index - 1)}><ChevronLeft /></Button>
      <select aria-label="選擇分析項目" value={index} onChange={event => setIndex(Number(event.target.value))}>
        {errors.map((x, i) => <option key={i} value={i}>{i+1} / {total} {x.ref || x.rule} · {level[x.level]} {x.summary}</option>)}
        {risks.map((x, i) => <option key={i + errors.length} value={i + errors.length}>{i + errors.length + 1} / {total} {x.ref} · 功率可能超額 {fmt(x.watts)} W / {fmt(x.rating)} W</option>)}
      </select>
      <Button size="icon" variant="outline" aria-label="下一筆分析" disabled={index >= total-1} onClick={() => setIndex(index + 1)}><ChevronRight /></Button>
    </div>}
    <div className="ca-scroll" key={index}>
      {entry && <>
        {"key" in entry ? <Decision item={entry} /> : <RiskExplanation item={entry} />}
        <div className="ca-drawings">
          {!single && <CircuitDrawing result={result} evidence={entry.a} side="a" caption={"key" in entry ? entry.before :
            priorCaption(entry)} />}
          <CircuitDrawing result={result} evidence={entry.b} side="b" caption={"key" in entry ? entry.after :
            entry.nets.join(" ↔ ") + (page ? " 圖紙第 " + page + " 頁" : "")} />
        </div>
        {"key" in entry && onReview && result.rows.some(r => r.key === entry.key) &&
          <Button variant="outline" onClick={() => { close(); onReview(entry.key); }}>前往這筆審查</Button>}
      </>}
      {notes.map((s, i) => <p key={i} className="ca-warning">{s}</p>)}
      {power && <details className="ca-coverage" open={!entry}>
        <summary>電阻功率檢查範圍 已估算 {power.checked} / {power.total} 顆</summary>
        <p>只計算有明確阻值、額定功率和兩端直流電壓的電阻。未計算的項目不代表通過。</p>
        <ul>{Object.entries(power.skipped).map(([label, n]) => <li key={label}>{label} {n} 顆</li>)}</ul>
      </details>}
    </div>
  </DialogContent>;
}

export function CircuitAuditPanel({ result, row, onReview }: {
  result: ComparisonResult; row?: TrackRow; onReview?: (key: string) => void;
}) {
  const [start, setStart] = useState<number>();
  const audit = result.circuitAudit;
  if (!audit) return row ? null : <p className="ac-muted">這份結果沒有線路與功率分析。請用新版引擎重新比對。</p>;
  const { errors, power, notes } = audit;
  const n = errors.length, risks = power?.risks ?? [];
  const index = row ? errors.findIndex(d => d.key === row.key) : -1;
  const item = errors[index];
  const riskIndex = row ? risks.findIndex(r => row.refdes.includes(r.ref)) : -1;
  if (row && !item && riskIndex < 0) return null;
  const risk = risks[riskIndex];
  return <div className={row ? "ca-inline" : "ca-summary"}>
    {row ? <>
      {item && <Button variant="ghost" onClick={() => setStart(index)}><span data-level={item.level}>{level[item.level]}</span>{item.summary} 看分析</Button>}
      {risk && <Button variant="ghost" onClick={() => setStart(n + riskIndex)}><Zap />{risk.ref} 預估 {fmt(risk.watts)} W，超過額定 {fmt(risk.rating)} W</Button>}
    </> : <>
      <div><b>線路與功率分析</b><small>{power ? "電阻已估算 " + power.checked + " / " + power.total + " 顆" : "無法估算電阻功率"}</small></div>
      {n > 0 && <Button variant="outline" onClick={() => setStart(0)}><ScanSearch />ERROR 分析 {n} 筆</Button>}
      {risks.length > 0 && <Button variant="outline" className="ca-critical" onClick={() => setStart(n)}><Zap />功率可能超額 {risks.length} 顆 · {risks[0].ref}{risks.length > 1 && " 等"}</Button>}
      {!risks.length && <Button variant="outline" onClick={() => setStart(n)}>{power?.checked ? "已估算項目未超額" : "查看未計算原因"}</Button>}
      {notes.length > 0 && <span className="ca-warning">{notes.join(" ")}</span>}
    </>}
    <Dialog open={start !== undefined} onOpenChange={open => { if (!open) setStart(undefined); }}>
      {start !== undefined && <Detail result={result} start={start} close={() => setStart(undefined)} onReview={onReview} />}
    </Dialog>
  </div>;
}
