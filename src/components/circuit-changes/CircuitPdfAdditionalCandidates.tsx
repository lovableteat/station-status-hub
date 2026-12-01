import { useEffect, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CircuitPdfAiFinding, CircuitPdfAiReviewReport, CircuitPdfReviewPage } from "./circuitPdfAiReview";
import { CircuitPdfAiZoomViewer } from "./CircuitPdfAiZoomViewer";
import { CIRCUIT_SEVERITY, circuitFindingRule, circuitFindingSeverity, circuitFindingText, describeCircuitCheckRule } from "./circuitCheckRules";
import "./circuitPdfMarks.css";

const PAGE_SIZE = 10;

export function CircuitPdfAdditionalCandidates({ report, official, working, focusFinding }: {
  report: CircuitPdfAiReviewReport;
  official: CircuitPdfReviewPage | null;
  working: CircuitPdfReviewPage | null;
  focusFinding?: string;
}) {
  const findings = report.additionalLocalFindings ?? [];
  const initialIndex = focusFinding ? findings.findIndex(item => item.id === focusFinding) : -1;
  const initial = findings[initialIndex];
  const [page, setPage] = useState(Math.max(0, Math.floor(initialIndex / PAGE_SIZE)));
  const [selected, setSelected] = useState<CircuitPdfAiFinding | null>(
    initial && (initial.officialBox || initial.workingBox) ? initial : null
  );
  const row = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (initial && !selected) row.current?.scrollIntoView({ block: "nearest" });
  }, [initial, selected]);
  const missing = Math.max(0, (report.local?.omitted ?? 0) - findings.length);
  if (!findings.length && !missing) return null;
  if (!findings.length) return <p className="circuit-pdf-ai-message">舊報告還有 {missing} 項候選只存了數量。重新比對這一頁即可查看明細。</p>;
  const pageCount = Math.ceil(findings.length / PAGE_SIZE);
  const visible = findings.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return <details className="circuit-pdf-candidates" open={initialIndex >= 0}>
    <summary>完整清單 · 其餘 <strong>{findings.length} 項候選</strong></summary>
    <p>這些位置由本機比對標出，超過這一頁摘要的 40 項，網站上只能查看、不能判定；嚴重度照檢查規則判定。可查看兩版證據，並在原圖上定位。</p>
    {missing > 0 && <p>另有 {missing} 項未儲存明細，可重新比對這一頁。</p>}
    <nav aria-label="候選位置分頁">
      <Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>上一頁</Button>
      <select value={page} aria-label="選擇候選編號範圍" onChange={event => setPage(Number(event.target.value))}>
        {Array.from({ length: pageCount }, (_, index) => <option key={index} value={index}>{findings[index * PAGE_SIZE].id}–{findings[Math.min((index + 1) * PAGE_SIZE, findings.length) - 1].id}</option>)}
      </select>
      <Button type="button" variant="outline" disabled={page === pageCount - 1} onClick={() => setPage(page + 1)}>下一頁</Button>
    </nav>
    <ul>{visible.map(item => <li key={item.id}>
      <details ref={item.id === focusFinding ? row : undefined} open={item.id === focusFinding}>
        <summary><span className="circuit-severity" data-severity={circuitFindingSeverity(item, report)}>{CIRCUIT_SEVERITY[circuitFindingSeverity(item, report)].short}</span> <b>{item.id}</b> {circuitFindingText(item.title)} <small>{describeCircuitCheckRule(circuitFindingRule(item))}</small></summary>
        <p>{item.location}</p>
        <div className="circuit-pdf-ai-evidence"><p><strong>基準版</strong> {item.officialEvidence}</p><p><strong>比對版</strong> {item.workingEvidence}</p></div>
        <p>{item.suggestion}</p>
      </details>
      {(item.officialBox || item.workingBox) && official && working
        ? <Button type="button" variant="outline" aria-label={`在原圖定位 ${item.id}`} onClick={() => setSelected(item)}><LocateFixed aria-hidden="true" />定位</Button>
        : <small>{item.officialBox || item.workingBox ? "原圖未載入" : "無精確座標"}</small>}
    </li>)}</ul>
    {selected && official && working && <CircuitPdfAiZoomViewer open onOpenChange={open => { if (!open) setSelected(null); }}
      report={{ ...report, findings: [selected] }} official={official} working={working} startFinding={selected.id} />}
  </details>;
}
