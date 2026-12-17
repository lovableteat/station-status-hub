import type { PDFDocumentProxy } from "pdfjs-dist";
import { readCircuitPageTexts } from "./circuitPdfPageText";
import { withinCircuitLimit } from "./circuitPdfDeadline";
import { applyCircuitPdfContentsTitles, buildCircuitPdfSheetIdentity, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

/** Per-sheet evidence before looking up titles in companion index sheets. */
export async function readCircuitPdfRawSheetIdentities(pdf: PDFDocumentProxy, signal: AbortSignal, onPageError?: (page: number) => void, onPage?: (done: number) => void): Promise<CircuitPdfSheetIdentity[]> {
  const sheets: CircuitPdfSheetIdentity[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    signal.throwIfAborted();
    let identity: CircuitPdfSheetIdentity | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const items = await withinCircuitLimit(readCircuitPageTexts({ pdf, page }, signal, true), 20_000, () => new Error("page did not answer"), signal);
        identity = buildCircuitPdfSheetIdentity(items);
        break;
      } catch { signal.throwIfAborted(); }
    }
    if (!identity) {
      onPageError?.(page);
      identity = {...buildCircuitPdfSheetIdentity([]), textReadFailedPage: page};
    }
    sheets.push(identity);
    if (page % 8 === 0 || page === pdf.numPages) onPage?.(page);
    if (page % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  return sheets;
}

export async function readCircuitPdfSheetIdentities(pdf: PDFDocumentProxy, signal: AbortSignal, onPageError?: (page: number) => void): Promise<CircuitPdfSheetIdentity[]> {
  return applyCircuitPdfContentsTitles(await readCircuitPdfRawSheetIdentities(pdf, signal, onPageError));
}
