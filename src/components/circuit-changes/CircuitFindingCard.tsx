import { useEffect, useId, useRef, type CSSProperties } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CircuitPdfAiFinding } from "./circuitPdfAiReview";
import type { CircuitMarkLook } from "./circuitPdfMarkTags";
import { CIRCUIT_SEVERITY, circuitFindingTitle } from "./circuitCheckRules";
import { circuitFindingPair, circuitTextDifference, type CircuitTextPiece } from "./circuitFindingDifference";

const Pieces = ({ pieces }: { pieces: CircuitTextPiece[] }) => <>{pieces.map((piece, index) => piece.changed ? <mark key={index}>{piece.text}</mark> : <span key={index}>{piece.text}</span>)}</>;

/**
 * Everything about one AI mark, opened at once by clicking its box on the drawing (2026-12-02, owner: 「我希望我點一下那個框
 * 就可以看到完整內容，不要每次我滑上去還要等一下子他才會顯示出來」). The two names or values it compares are set one under the
 * other with the characters that differ marked, then what each drawing shows and what to do. 看兩版並判定 opens the review at
 * this item, as the number tag used to.
 */
export function CircuitFindingCard({ finding, look, side, place, style, onOpen, onClose }: {
  finding: CircuitPdfAiFinding; look: CircuitMarkLook; side: "official" | "working";
  /** Where the card sits over the drawing: away from the box that was clicked (`style` sets the top edge when on top). */
  place: "top" | "bottom"; style?: CSSProperties;
  onOpen: () => void; onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null), heading = useId();
  const pair = circuitFindingPair(finding.title), difference = pair ? circuitTextDifference(pair.base, pair.work) : null;
  // The card is read where it opens; the keyboard goes to it so Esc and Tab act on it.
  useEffect(() => { card.current?.focus({ preventScroll: true }); }, [finding.id]);
  const level = CIRCUIT_SEVERITY[look.severity];
  return <section ref={card} className="circuit-finding-card" data-severity={look.severity} data-place={place} style={style} role="dialog" aria-modal="false" aria-labelledby={heading} tabIndex={-1}
    onPointerDown={event => event.stopPropagation()}>
    <header>
      <span className="circuit-finding-card-tag">{look.tag}</span>
      <span className="circuit-severity" data-severity={look.severity}>{level.label}</span>
      <span className="circuit-finding-card-side">點的是{side === "official" ? "基準版" : "比對版"}的框{finding.location ? ` · ${finding.location}` : ""}</span>
      <Button type="button" variant="ghost" className="circuit-finding-card-close" aria-label="關閉這一項的內容" title="關閉（Esc）" onClick={onClose}><X aria-hidden="true" /></Button>
    </header>
    <h4 id={heading}>{circuitFindingTitle(finding.title)}</h4>
    {pair && difference && <dl className="circuit-finding-card-pair" aria-label="兩版不同的地方">
      <div><dt>基準版</dt><dd><Pieces pieces={difference.base} /></dd></div>
      <div><dt>比對版</dt><dd><Pieces pieces={difference.work} /></dd></div>
    </dl>}
    <dl className="circuit-finding-card-evidence">
      <div><dt>基準版</dt><dd>{finding.officialEvidence || "—"}</dd></div>
      <div><dt>比對版</dt><dd>{finding.workingEvidence || "—"}</dd></div>
      {finding.suggestion && <div><dt>怎麼處理</dt><dd>{finding.suggestion}</dd></div>}
    </dl>
    <footer>
      <span>{level.action}</span>
      <Button type="button" data-circuit-tone="view" title="打開 AI 比對，放大並排兩版的這個地方，並在那裡判定" onClick={onOpen}>看兩版並判定</Button>
    </footer>
  </section>;
}
