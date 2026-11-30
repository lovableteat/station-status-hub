import { pairEvidenceColumns, pairEvidenceValues, type PairEvidenceView } from "./circuitPdfPairEvidence";

/** A separate pre-comparison listing. It reads the current mapping and requires no saved reports. */
export async function buildPairWorkbook(count: number, baselineCount: number, getRow: (page: number) => PairEvidenceView, onProgress?: (done: number) => void) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("配對依據", { views: [{ state: "frozen", ySplit: 1 }] });
  const headers = ["比對版 PDF 頁", "基準版 PDF 頁", ...pairEvidenceColumns];
  const widths = [16, 16, 12, 40, 24, 38, 18, 38, 18, 18, 18];
  sheet.columns = headers.map((header, i) => ({ header, width: widths[i] }));
  sheet.getRow(1).font = { bold: true };
  const matched = new Set<number>();
  for (let page = 1; page <= count; page++) {
    const view = getRow(page);
    sheet.addRow([page, view.official.pdfPage, ...pairEvidenceValues(view)]);
    if (view.official.pdfPage !== null) matched.add(view.official.pdfPage);
    if (page % 200 === 0) { onProgress?.(page); await new Promise(resolve => setTimeout(resolve, 0)); }
  }
  sheet.autoFilter = { from: "A1", to: { row: count + 1, column: headers.length } };
  const baselineOnly = workbook.addWorksheet("僅基準版", { views: [{ state: "frozen", ySplit: 1 }] });
  baselineOnly.columns = [{ header: "基準版 PDF 頁", width: 20 }];
  baselineOnly.getRow(1).font = { bold: true };
  for (let page = 1; page <= baselineCount; page++) if (!matched.has(page)) baselineOnly.addRow([page]);
  onProgress?.(count);
  return workbook.xlsx.writeBuffer();
}
