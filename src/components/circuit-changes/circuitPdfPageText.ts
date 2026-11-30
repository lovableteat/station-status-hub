import type { PDFDocumentProxy } from "pdfjs-dist";
import type { CircuitDiffText } from "./circuitPdfLocalDiff";

/** Normalized visible-page text bounds in displayed coordinates, including the PDF CropBox and rotation. */
export async function readCircuitPageTexts({ pdf, page: number }: { pdf: PDFDocumentProxy; page: number }, signal?: AbortSignal, includeUnpositioned = false): Promise<CircuitDiffText[]> {
  signal?.throwIfAborted();
  const page = await pdf.getPage(number);
  signal?.throwIfAborted();
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  signal?.throwIfAborted();
  const items: CircuitDiffText[] = [];
  for (const item of content.items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const [a, b, c, d, e, f] = item.transform ?? [];
    const along = Math.hypot(a, b), up = Math.hypot(c, d);
    if (!along || !up || ![along, up, e, f, item.width, item.height].every(Number.isFinite) || (includeUnpositioned && (!item.width || !item.height))) {
      if (includeUnpositioned) items.push({ str: item.str, x: 0, y: 0, width: 0, height: 0 });
      continue;
    }
    const ux = a / along * item.width, uy = b / along * item.width, vx = c / up * item.height, vy = d / up * item.height;
    const corners = [[e, f], [e + ux, f + uy], [e + vx, f + vy], [e + ux + vx, f + uy + vy]].map(([x, y]) => viewport.convertToViewportPoint(x, y));
    const xs = corners.map(p => p[0] / viewport.width), ys = corners.map(p => p[1] / viewport.height);
    const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
    if (includeUnpositioned) {
      if (right <= 0 || bottom <= 0 || left >= 1 || top >= 1) continue;
      const x = Math.max(0, left), y = Math.max(0, top);
      items.push({ str: item.str, x, y, width: Math.min(1, right) - x, height: Math.min(1, bottom) - y });
    } else items.push({ str: item.str, x: left, y: top, width: right - left, height: bottom - top });
  }
  return items;
}
