import type { PairEvidenceView, PairSideView } from "./circuitPdfPairEvidence";
import "./circuitPdfPairEvidence.css";

export function CircuitPdfPairEvidence({ value }: { value: PairEvidenceView }) {
  return <div role="group" aria-label="本頁配對依據" className="circuit-pair-evidence">
    <p className="circuit-pair-reason"><strong data-paired={Boolean(value.official.pdfPage)}>{value.statusText}</strong><span>{value.reasonText}</span></p>
    {value.alternatives.length > 0 && <ul aria-label="其他需要核對的基準頁" className="circuit-pair-alternatives">
      {value.alternatives.map(other => <li key={other.baselinePage}><strong>另核對基準第 {other.baselinePage} 頁</strong> · {other.reason}</li>)}
    </ul>}
    <div className="circuit-pair-sides"><Side side={value.official} /><Side side={value.working} /></div>
  </div>;
}

function Side({ side }: { side: PairSideView }) {
  return <section className="circuit-pair-side" aria-label={side.label}>
    <h4>{side.label}</h4>
    {side.pdfPage === null ? <p>尚未確認對應頁</p> : <dl>
      <dt>圖名</dt><dd>{side.title ?? "未辨識"}{side.titleSource && <small>（{side.titleSource}）</small>}</dd>
      <dt>圖上頁碼</dt><dd>{side.printedPage ?? "未辨識"}</dd>
      <dt>PDF 實體頁</dt><dd>{side.pdfPage}</dd>
    </dl>}
  </section>;
}
