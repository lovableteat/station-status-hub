import type { PDFDocumentProxy } from "pdfjs-dist";
import { readCircuitPageTexts } from "./circuitPdfPageText";
import { applyCircuitPdfContentsTitles, buildCircuitPdfSheetIdentity, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

/** Per-sheet evidence before looking up titles in companion index sheets. */
export async function readCircuitPdfRawSheetIdentities(pdf: PDFDocumentProxy, signal: AbortSignal, onPageError?: (page: number) => void): Promise<CircuitPdfSheetIdentity[]> {
  const sheets: CircuitPdfSheetIdentity[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    signal.throwIfAborted();
    const items = await readCircuitPageTexts({ pdf, page }, signal, true).catch(() => {
      signal.throwIfAborted();
      onPageError?.(page);
      return [];
    });
    sheets.push(buildCircuitPdfSheetIdentity(items));
    if (page % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  return sheets;
}

export async function readCircuitPdfSheetIdentities(pdf: PDFDocumentProxy, signal: AbortSignal, onPageError?: (page: number) => void): Promise<CircuitPdfSheetIdentity[]> {
  return applyCircuitPdfContentsTitles(await readCircuitPdfRawSheetIdentities(pdf, signal, onPageError));
}
