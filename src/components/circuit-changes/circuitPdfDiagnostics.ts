import { CIRCUIT_LOCAL_METHOD, type CircuitPdfReviewPage } from "./circuitPdfAiReview";
import { summarizeCircuitLocalDiff } from "./circuitPdfLocalDiff";
import { compareCircuitPdfPages, readCircuitPageTexts } from "./circuitPdfLocalDiffReader";

/**
 * 判讀資料 (2026-12-02, owner: 「上面如果有把它框起來他是有問題的…但是呢下面卻同樣的設計你卻沒有把它標出來，我比較頭痛的是這個」):
 * the PDFs of a board stay on the computer they were uploaded from, so a miss could not be traced from anywhere else. This
 * is everything the comparison read on one page pair — every word of both pages with its place, the parts, values, pins and
 * line names it made of them, and what it listed — as one file to hand to whoever looks for the cause. It holds the page's
 * part and line names, so it is made only when asked for and saved on this computer; nothing is uploaded.
 */
export async function buildCircuitPageDiagnostics(official: CircuitPdfReviewPage, working: CircuitPdfReviewPage, signal?: AbortSignal): Promise<{ name: string; blob: Blob }> {
  const [baseTexts, workTexts] = await Promise.all([readCircuitPageTexts({ pdf: official.pdf, page: official.page }, signal), readCircuitPageTexts({ pdf: working.pdf, page: working.page }, signal)]);
  const diff = await compareCircuitPdfPages({ pdf: official.pdf, page: official.page }, { pdf: working.pdf, page: working.page }, signal);
  const summary = summarizeCircuitLocalDiff(diff, null, 1000, null);
  const data = {
    kind: "circuit-page-diagnostics", version: 1, method: CIRCUIT_LOCAL_METHOD, madeAt: new Date().toISOString(),
    official: { name: official.name, page: official.page }, working: { name: working.name, page: working.page },
    texts: { base: baseTexts, work: workTexts },
    diff,
    summary: { counts: summary.counts, hidden: summary.hidden ?? 0, passed: summary.passed ?? false, picture: summary.picture ?? null,
      findings: [...summary.findings, ...summary.additionalFindings].map(finding => ({ title: finding.title, category: finding.category, certainty: finding.certainty, location: finding.location,
        officialEvidence: finding.officialEvidence, workingEvidence: finding.workingEvidence, officialBox: finding.officialBox, workingBox: finding.workingBox })) },
  };
  // Places as fractions of the page, five decimals: enough to find a word again, a third of the size.
  const json = JSON.stringify(data, (_key, value) => typeof value === "number" && !Number.isInteger(value) ? Number(value.toFixed(5)) : value);
  return { name: `判讀資料-基準第${official.page}頁-比對第${working.page}頁.json`, blob: new Blob([json], { type: "application/json" }) };
}
