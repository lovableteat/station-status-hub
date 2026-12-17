import type { PDFPageProxy } from "pdfjs-dist";

/**
 * Text typed onto a PDF by a reader program that stored no picture of it (a FreeText annotation without an appearance).
 * pdf.js draws one only with the browser's bitmap support, which is switched off so that a page is painted the same every
 * time (CIRCUIT_PDF_REPRODUCIBLE_IMAGES): such notes were on no drawing, and a sheet with one and a sheet without read
 * the same (since 2026-12-04). They are drawn here, after the page.
 */
interface BareNote { text: string; rect: [number, number, number, number]; size: number }
async function bareNotes(page: PDFPageProxy): Promise<BareNote[]> {
  // (A page that gives no list of its annotations has none to draw.)
  const list = await page.getAnnotations?.({ intent: "display" }).catch(() => []) ?? [];
  return (list as Array<Record<string, unknown>>).flatMap(item => {
    const text = (item.contentsObj as { str?: string } | undefined)?.str?.trim() ?? "", rect = item.rect as number[] | undefined;
    if (item.subtype !== "FreeText" || item.hasAppearance || item.hidden || !text || rect?.length !== 4) return [];
    const size = Number((item.defaultAppearanceData as { fontSize?: number } | undefined)?.fontSize) || 10;
    return [{ text, rect: rect as BareNote["rect"], size }];
  });
}
/** Draws them onto a page painted with `viewport`, after which `transform` was applied (both as given to page.render). */
export async function drawCircuitPdfNotes(page: PDFPageProxy, context: CanvasRenderingContext2D | null, viewport: { convertToViewportRectangle: (rect: number[]) => number[]; scale: number }, transform: readonly number[] = [1, 0, 0, 1, 0, 0]) {
  const notes = await bareNotes(page);
  if (!context || !notes.length) return;
  context.save();
  context.setTransform(transform[0], transform[1], transform[2], transform[3], transform[4], transform[5]);
  context.fillStyle = "#000"; context.textBaseline = "top";
  for (const note of notes) {
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(note.rect), size = note.size * viewport.scale;
    context.font = `${size}px sans-serif`;
    note.text.split(/\r\n?|\n/).forEach((line, index) => context.fillText(line, Math.min(x1, x2) + 2 * viewport.scale, Math.min(y1, y2) + 2 * viewport.scale + index * size * 1.2, Math.abs(x2 - x1)));
  }
  context.restore();
}
