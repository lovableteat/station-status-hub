import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { CircuitPdfPairEvidence } from "./CircuitPdfPairEvidenceView";
import { projectPairEvidence, type CircuitPairEvidence } from "./circuitPdfPairEvidence";
import { MAX_SUBSET_PAGES, parseSubsetPages } from "./circuitPdfSubsetInput";
import { sayCircuitFailure } from "./circuitPdfFailureWords";

export function CircuitPdfSubsetPreview({ workingCount, matchSubset }: {
  workingCount: number; matchSubset: (pages: readonly number[]) => CircuitPairEvidence[];
}) {
  const uid = useId(), sequence = useRef(0);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [results, setResults] = useState<Array<{ page: number; match: CircuitPairEvidence }>>([]);
  useEffect(() => () => { sequence.current++; }, []);

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = ++sequence.current, parsed = parseSubsetPages(input, workingCount);
    setResults([]); setError(parsed.error ?? "");
    if (!parsed.pages) { setBusy(false); return; }
    const pages = parsed.pages;
    setBusy(true);
    try {
      // Paint the progress state before matching this subset against the entire baseline in the browser.
      await new Promise(resolve => setTimeout(resolve, 0));
      if (sequence.current !== request) return;
      const matches = matchSubset(pages);
      if (matches.length !== pages.length) throw new Error("查出來的頁數和你填的對不起來，這是程式的問題，不是你填錯。請再按一次「預覽抽頁配對」；還是一樣請找管理者。");
      setResults(pages.map((page, i) => ({ page, match: matches[i] })));
    } catch (cause) { if (sequence.current === request) setError(sayCircuitFailure("這幾頁對到哪裡沒有查出來", cause, { again: "再按一次「預覽抽頁配對」" })); }
    finally { if (sequence.current === request) setBusy(false); }
  }

  return <section className="circuit-pair-subset" aria-label="抽頁預覽">
    <form onSubmit={event => void preview(event)} noValidate>
      <label htmlFor={uid}>抽頁預覽 <small>只用指定的工作頁重新配對。這次預覽會略過手動指定，正式配對與歷史紀錄保留。</small></label>
      <div className="circuit-pair-controls"><input id={uid} aria-label="抽頁預覽頁碼" aria-invalid={Boolean(error)} aria-describedby={`${uid}-tip`}
        placeholder="例如 13,2,7" value={input} onChange={event => { sequence.current++; setInput(event.target.value); setError(""); setResults([]); setBusy(false); }} />
        <Button type="submit" variant="outline" disabled={busy} aria-busy={busy}>{busy ? "正在抽頁配對…" : "預覽抽頁配對"}</Button></div>
      <small id={`${uid}-tip`}>依輸入順序，最多 {MAX_SUBSET_PAGES} 頁。</small>
    </form>
    {error && <p role="alert">{error}</p>}
    {results.length > 0 && <><p role="status">抽頁預覽完成，共 {results.length} 頁。</p>
      <ol>{results.map(({ page, match }) => <li key={page} aria-label={`抽頁：比對版 PDF 第 ${page} 頁`}>
        <CircuitPdfPairEvidence value={projectPairEvidence(page, match.page, match)} /></li>)}</ol>
    </>}
  </section>;
}
