import type { CircuitPdfSheetMatch } from "./circuitPdfAlign";

export type CircuitPairEvidence = CircuitPdfSheetMatch;

export interface PairSideView {
  label: "基準版" | "比對版";
  title: string | null;
  titleSource: string;
  printedPage: string | null;
  pdfPage: number | null;
}

const reasons: Record<string, string> = {
  "same-file": "兩邊是同一個 PDF 檔，每一頁對同一頁",
  sequence: "這一頁的字與基準版同一位置的頁完全相同，前後的頁也都已配對",
  position: "依頁碼推定：兩份圖頁數相同，認得出來的頁都是同一個頁碼，這一頁的內容本身不足以確認",
  artwork: "主插圖多處線條與圖案吻合，兩版都只對應這一頁",
  "title-and-content": "圖名與圖內元件或訊號相符",
  "title-and-number": "圖名與圖上頁碼相符",
  content: "圖內元件或訊號相符",
  ambiguous: "候選頁不唯一，或圖面線索有衝突，請人工核對",
  insufficient: "可辨識的圖名或圖面內容不足",
  unreadable: "有的頁讀不出來，所以還不能確定這一頁對到哪一頁",
  manual: "使用者指定這一對圖頁",
  conflict: "配對依據互相矛盾，請人工核對",
};

const sourceNames: Record<string, string> = { field: "圖框", contents: "目錄", heading: "頁首" };
const validPage = (value: number | null | undefined) =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;

function pairSide(label: PairSideView["label"], page: number | null, title?: string, printed?: number | string | null, source?: string): PairSideView {
  return {
    label, pdfPage: page,
    title: page && title?.trim() ? title : null,
    printedPage: page && printed != null && String(printed).trim() ? String(printed) : null,
    titleSource: page && title?.trim() && source && Object.prototype.hasOwnProperty.call(sourceNames, source) ? sourceNames[source] : "",
  };
}

export function projectPairEvidence(workingPage: number, officialPage: number | null, evidence?: CircuitPairEvidence | null) {
  const officialPdf = validPage(officialPage);
  const consistent = evidence && validPage(evidence.page) === officialPdf;
  const accepted = consistent ? evidence : null;
  const reasonCode = accepted?.reason ?? "";
  const reasonText = evidence && !consistent ? "配對依據對應到其他頁，請重新確認"
    : !evidence ? "沒有這一對圖頁的配對依據"
    : Object.prototype.hasOwnProperty.call(reasons, reasonCode) ? reasons[reasonCode] : "配對依據未能辨識，請人工核對";
  const candidate = !officialPdf && accepted?.candidateDiagnostic;
  const detail = accepted?.readFailure || accepted?.captionWarning || (candidate && `建議核對基準版第 ${candidate.baselinePage} 頁。${candidate.reason}`);
  return {
    statusText: accepted?.captionWarning ? "已配對 · 圖名待核" : officialPdf ? "已配對" : "未配對", reasonText: detail ? reasonText + "。" + detail : reasonText, reasonCode,
    alternatives: !officialPdf ? (accepted?.candidateAlternatives ?? []).filter(other =>
      other.baselinePage !== accepted?.candidateDiagnostic?.baselinePage).slice(0, 2) : [],
    official: pairSide("基準版", officialPdf, accepted?.baselineTitle, accepted?.baselinePrintedPage, accepted?.baselineTitleSource),
    working: pairSide("比對版", validPage(workingPage), accepted?.title, accepted?.printedPage, accepted?.titleSource),
  };
}

export type PairEvidenceView = ReturnType<typeof projectPairEvidence>;
export const pairEvidenceColumns = [
  "配對狀態", "配對依據", "配對理由碼", "基準版圖名", "基準版圖上頁碼", "比對版圖名", "比對版圖上頁碼", "基準版圖名來源", "比對版圖名來源",
];

/** ExcelJS writes a primitive string as text, including original sheet titles beginning with "=" or "+". */
export function pairEvidenceValues(view: PairEvidenceView): string[] {
  return [view.statusText, view.reasonText, view.reasonCode, view.official.title, view.official.printedPage, view.working.title,
    view.working.printedPage, view.official.titleSource, view.working.titleSource].map(value => value ?? "");
}
