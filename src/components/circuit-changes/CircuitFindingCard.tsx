import { useEffect, useId, useRef, type CSSProperties } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CircuitPdfAiFinding } from "./circuitPdfAiReview";
import type { CircuitMarkLook } from "./circuitPdfMarkTags";
import { CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER, circuitFindingTitle } from "./circuitCheckRules";
import { circuitFindingPair, circuitTextDifference, type CircuitTextPiece } from "./circuitFindingDifference";

const Pieces = ({ pieces }: { pieces: CircuitTextPiece[] }) => <>{pieces.map((piece, index) => piece.changed ? <mark key={index}>{piece.text}</mark> : <span key={index}>{piece.text}</span>)}</>;

export interface CircuitFindingCardItem { finding: CircuitPdfAiFinding; look: CircuitMarkLook }

/** What one finding says: the two names or values it compares with the differing characters marked, what each drawing shows, what to do. */
function FindingBody({ finding }: { finding: CircuitPdfAiFinding }) {
  const pair = circuitFindingPair(finding.title), difference = pair ? circuitTextDifference(pair.base, pair.work) : null;
  return <>
    {pair && difference && <dl className="circuit-finding-card-pair" aria-label="兩版不同的地方">
      <div><dt>基準版</dt><dd><Pieces pieces={difference.base} /></dd></div>
      <div><dt>比對版</dt><dd><Pieces pieces={difference.work} /></dd></div>
    </dl>}
    <dl className="circuit-finding-card-evidence">
      <div><dt>基準版</dt><dd>{finding.officialEvidence || "—"}</dd></div>
      <div><dt>比對版</dt><dd>{finding.workingEvidence || "—"}</dd></div>
      {finding.suggestion && <div><dt>怎麼處理</dt><dd>{finding.suggestion}</dd></div>}
    </dl>
  </>;
}

/**
 * Everything about an AI mark, opened at once by clicking its box on the drawing (2026-12-02, owner: 「我希望我點一下那個框
 * 就可以看到完整內容，不要每次我滑上去還要等一下子他才會顯示出來」). The two names or values it compares are set one under the
 * other with the characters that differ marked, then what each drawing shows and what to do. 看兩版並判定 opens the review at
 * that item, as the number tag used to. A box that gathers several marks of one place (groupCircuitMarks, the same day: 「框
 * 一個大的，然後把所有內容貼進去」) lists every one of them, most serious first, each with its own 看兩版並判定.
 */
export function CircuitFindingCard({ items, side, place, style, onOpen, onClose }: {
  items: readonly CircuitFindingCardItem[]; side: "official" | "working";
  /** Where the card sits over the drawing: away from the box that was clicked (`style` sets the top edge when on top). */
  place: "top" | "bottom"; style?: CSSProperties;
  /** Opens the review at one finding. */
  onOpen: (id: string) => void; onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null), heading = useId();
  const sorted = [...items].sort((left, right) => CIRCUIT_SEVERITY_ORDER.indexOf(left.look.severity) - CIRCUIT_SEVERITY_ORDER.indexOf(right.look.severity));
  const top = sorted[0], many = sorted.length > 1, level = CIRCUIT_SEVERITY[top.look.severity];
  const key = sorted.map(item => item.finding.id).join("+");
  // The card is read where it opens; the keyboard goes to it so Esc and Tab act on it.
  useEffect(() => { card.current?.focus({ preventScroll: true }); }, [key]);
  const where = top.finding.location ? ` · ${top.finding.location}` : "";
  return <section ref={card} className="circuit-finding-card" data-severity={top.look.severity} data-place={place} data-count={many ? sorted.length : undefined} style={style} role="dialog" aria-modal="false" aria-labelledby={heading} tabIndex={-1}
    onPointerDown={event => event.stopPropagation()}>
    <header>
      <span className="circuit-finding-card-tag">{many ? `${sorted.length} 項` : top.look.tag}</span>
      {!many && <span className="circuit-severity" data-severity={top.look.severity}>{level.label}</span>}
      <span className="circuit-finding-card-side">點的是{side === "official" ? "基準版" : "比對版"}的框{many ? " · 同一處的項目合成一個框" : where}</span>
      <Button type="button" variant="ghost" className="circuit-finding-card-close" aria-label={many ? "關閉這一處的內容" : "關閉這一項的內容"} title="關閉（Esc）" onClick={onClose}><X aria-hidden="true" /></Button>
    </header>
    {many ? <>
      <h4 id={heading}>這一處有 {sorted.length} 項（{sorted.map(item => item.look.tag).join("、")}）</h4>
      <ol className="circuit-finding-card-list">
        {sorted.map(({ finding, look }) => <li key={finding.id} className="circuit-finding-card-item" data-severity={look.severity}>
          <div className="circuit-finding-card-item-head">
            <span className="circuit-finding-card-tag">{look.tag}</span>
            <span className="circuit-severity" data-severity={look.severity}>{CIRCUIT_SEVERITY[look.severity].label}</span>
          </div>
          <h5>{circuitFindingTitle(finding.title)}</h5>
          <FindingBody finding={finding} />
          <footer>
            <span>{CIRCUIT_SEVERITY[look.severity].action}</span>
            <Button type="button" data-circuit-tone="view" title={`打開 AI 比對，放大並排兩版的 ${finding.id}，並在那裡判定`} onClick={() => onOpen(finding.id)}>看兩版並判定</Button>
          </footer>
        </li>)}
      </ol>
    </> : <>
      <h4 id={heading}>{circuitFindingTitle(top.finding.title)}</h4>
      <FindingBody finding={top.finding} />
      <footer>
        <span>{level.action}</span>
        <Button type="button" data-circuit-tone="view" title="打開 AI 比對，放大並排兩版的這個地方，並在那裡判定" onClick={() => onOpen(top.finding.id)}>看兩版並判定</Button>
      </footer>
    </>}
  </section>;
}
