import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { circuitCropOutputSize, type CircuitCropRect } from "./circuitPdf";
import { drawCircuitPdfNotes } from "./circuitPdfNotes";
import type { CircuitPdfInkStroke } from "./circuitPdfInk";

/**
 * Pictures in the PDF (a company logo in the title block) decoded by pdf.js itself and handed over as plain pixels, not as
 * browser image bitmaps (2026-12-04, method 28). Drawn from a bitmap, the same page came out with other pixels each time
 * Chrome drew it (up to 64 levels off, on lines all over the sheet, not only on the logo; four to six different pictures
 * of one page in six drawings), so one comparison found a speck in the title block and the next did not, and the page's
 * findings changed from run to run. Drawn from plain pixels, repeated drawings of these pages are the same.
 */
export const CIRCUIT_PDF_REPRODUCIBLE_IMAGES = { isOffscreenCanvasSupported: false, isImageDecoderSupported: false } as const;

/** Fonts, CMaps and wasm come from this site's own assets, so opening a PDF never sends it or asks another service for anything. */
export async function openCircuitPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  const [pdfjs, resources, { default: workerSrc }] = await Promise.all([import("pdfjs-dist"), import("../comparison/pdfResources"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  // pdf.js takes ownership of the buffer it is given; a copy keeps the cached bytes usable for the next opening.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), isEvalSupported: false, useSystemFonts: false, useWorkerFetch: false,
    CMapReaderFactory: resources.LocalCMapReaderFactory, StandardFontDataFactory: resources.LocalStandardFontDataFactory, WasmFactory: resources.LocalWasmFactory,
    ...CIRCUIT_PDF_REPRODUCIBLE_IMAGES });
  try { return await task.promise; }
  catch (error) {
    void task.destroy().catch(() => {});
    const name = (error as { name?: string })?.name;
    throw new Error(name === "PasswordException" ? "這份 PDF 設了密碼，這裡打不開。請另存一份沒有密碼的 PDF 再上傳。"
      : "這份 PDF 打不開，檔案本身可能壞了。先用電腦上的 PDF 閱讀器確認打得開，再重新上傳一次。");
  }
}

export async function isPdfFile(file: File) {
  if (!file.size) return false;
  return /%PDF-\d\.\d/.test(new TextDecoder("ascii").decode(await file.slice(0, 1024).arrayBuffer()));
}

/** Page size in PDF points (1/72 inch), rotation applied. */
export async function circuitPdfPageSize(pdf: PDFDocumentProxy, pageNumber: number) {
  const viewport = (await pdf.getPage(pageNumber)).getViewport({ scale: 1 });
  return { width: viewport.width, height: viewport.height };
}

/**
 * Draws one page at `scale` CSS pixels per point. The canvas is sharpened for the screen's pixel ratio, within a pixel budget
 * so a large sheet zoomed in cannot exceed what the browser can allocate. Rendering is cancelled when `signal` aborts.
 */
/** Pixels one whole-page drawing may use; past it the page is drawn coarser and useSharpPdfRegion sharpens what is on screen. */
export const CIRCUIT_PDF_RENDER_BUDGET = 24_000_000;
/** Device pixels per CSS pixel a whole page of this size is drawn at. */
export function circuitPdfRenderRatio(width: number, height: number, budget = CIRCUIT_PDF_RENDER_BUDGET) {
  return Math.min(window.devicePixelRatio || 1, Math.sqrt(budget / Math.max(1, width * height)), 3);
}

export async function renderCircuitPdfPage(pdf: PDFDocumentProxy, pageNumber: number, canvas: HTMLCanvasElement, scale: number, signal?: AbortSignal, budget = CIRCUIT_PDF_RENDER_BUDGET) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const ratio = circuitPdfRenderRatio(viewport.width, viewport.height, budget);
  const width = Math.max(1, Math.floor(viewport.width * ratio)), height = Math.max(1, Math.floor(viewport.height * ratio));
  // Drawn off screen first, so the page on screen is replaced in one step instead of flashing white.
  const buffer = document.createElement("canvas");
  buffer.width = width; buffer.height = height;
  const task: RenderTask = page.render({ canvas: buffer, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
  const cancel = () => task.cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  try { await task.promise; }
  finally { signal?.removeEventListener("abort", cancel); }
  if (signal?.aborted) return null;
  await drawCircuitPdfNotes(page, buffer.getContext("2d"), viewport, [ratio, 0, 0, ratio, 0, 0]);
  if (signal?.aborted) return null;
  canvas.width = width; canvas.height = height;
  canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`;
  canvas.getContext("2d")?.drawImage(buffer, 0, 0);
  return { width: viewport.width, height: viewport.height };
}

/**
 * One part of a page at the given zoom, at the screen's full sharpness, into `canvas` placed over that part of the sheet
 * (CSS pixels of the zoomed page). Returns false when cancelled.
 */
export async function renderCircuitPdfRegion(pdf: PDFDocumentProxy, pageNumber: number, canvas: HTMLCanvasElement, scale: number, region: { x: number; y: number; width: number; height: number }, signal?: AbortSignal) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.ceil(region.width * ratio)), height = Math.max(1, Math.ceil(region.height * ratio));
  const buffer = document.createElement("canvas");
  buffer.width = width; buffer.height = height;
  const task: RenderTask = page.render({ canvas: buffer, viewport, transform: [ratio, 0, 0, ratio, -region.x * ratio, -region.y * ratio] });
  const cancel = () => task.cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  try { await task.promise; }
  catch (failure) { if (signal?.aborted) return false; throw failure; }
  finally { signal?.removeEventListener("abort", cancel); }
  if (signal?.aborted) return false;
  await drawCircuitPdfNotes(page, buffer.getContext("2d"), viewport, [ratio, 0, 0, ratio, -region.x * ratio, -region.y * ratio]);
  if (signal?.aborted) return false;
  canvas.width = width; canvas.height = height;
  Object.assign(canvas.style, { left: `${region.x}px`, top: `${region.y}px`, width: `${region.width}px`, height: `${region.height}px` });
  canvas.getContext("2d")?.drawImage(buffer, 0, 0);
  return true;
}

/** Renders only the cropped area, from the PDF itself rather than the screen, so the picture stays sharp at any zoom. */
export async function cropCircuitPdfPage(pdf: PDFDocumentProxy, pageNumber: number, rect: CircuitCropRect, longEdge = 2400, strokes: CircuitPdfInkStroke[] = []): Promise<{ blob: Blob; width: number; height: number }> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const output = circuitCropOutputSize(base.width, base.height, rect, longEdge);
  const viewport = page.getViewport({ scale: output.scale });
  const canvas = document.createElement("canvas");
  canvas.width = output.width; canvas.height = output.height;
  await page.render({ canvas, viewport, transform: [1, 0, 0, 1, -rect.x * viewport.width, -rect.y * viewport.height] }).promise;
  const context = canvas.getContext("2d");
  await drawCircuitPdfNotes(page, context, viewport, [1, 0, 0, 1, -rect.x * viewport.width, -rect.y * viewport.height]);
  if (context) for (const stroke of strokes) {
    if (stroke.removedAt || !stroke.points.length) continue;
    context.strokeStyle = stroke.color; context.fillStyle = stroke.color; context.lineWidth = stroke.width * viewport.width; context.lineCap = "round"; context.lineJoin = "round";
    const points = stroke.points.map(point => ({ x: (point.x - rect.x) * viewport.width, y: (point.y - rect.y) * viewport.height }));
    context.beginPath();
    if (points.every(point => point.x === points[0].x && point.y === points[0].y)) {
      context.arc(points[0].x, points[0].y, context.lineWidth / 2, 0, Math.PI * 2); context.fill();
    } else { context.moveTo(points[0].x, points[0].y); for (const point of points.slice(1)) context.lineTo(point.x, point.y); context.stroke(); }
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("這張截圖沒有做出來，原因還不清楚。請再按一次；還是不行，把框的範圍縮小一點再試。");
  return { blob, width: output.width, height: output.height };
}
