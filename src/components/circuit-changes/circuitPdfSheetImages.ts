import { summarizeCircuitArtwork, type CircuitPdfArtworkSignature } from "./circuitPdfArtworkMatch";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { CircuitCropRect } from "./circuitPdf";
import { circuitTokenType } from "./circuitPdfLocalDiff";
import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

export interface CircuitPdfSheetImage {
  signature?: CircuitPdfArtworkSignature;
  width: number;
  height: number;
  box: CircuitCropRect;
  kind: "gray" | "rgb" | "rgba" | "mask" | "unknown";
  /** SHA-256 of row-major native RGBA8 bytes. Compare together with the two native dimensions. */
  sha256: string | null;
}
export interface CircuitPdfSheetImageEvidence {
  page: number;
  state: "skipped" | "read" | "unavailable";
  images: CircuitPdfSheetImage[];
}
interface NativeImage {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
  bitmap?: ImageBitmap;
}

const illustrationName = /TOPOLOG|DIAGRAM|BLOCK|MAPPING|GUIDE|ROUTING|架構|方塊|拓[樸扑]|示意|接線/i;

function inspectArtwork(sheet?: CircuitPdfSheetIdentity) {
  if (!sheet || sheet.isIndex || sheet.referenceOnly) return false;
  const limit = !sheet.title || illustrationName.test(sheet.title) ? 24 : 6;
  let anchors = 0;
  for (const token of sheet.tokens) {
    if (/^[A-Z]\d{1,2}$/.test(token)) continue; // Printed grid coordinates.
    const type = circuitTokenType(token);
    if ((type === "net" || type === "refdes") && ++anchors > limit) return false;
  }
  return sheet.tokens.length <= 320;
}

type Matrix = readonly number[];
const identityMatrix: Matrix = [1, 0, 0, 1, 0, 0];
function multiply([a,b,c,d,e,f]: Matrix, [g,h,i,j,k,l]: Matrix): Matrix {
  return [a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j, a*k+c*l+e, b*k+d*l+f];
}

function imageBox(page: PDFPageProxy, [a,b,c,d,e,f]: Matrix): CircuitCropRect | null {
  const view = page.getViewport({scale: 1});
  const points = [[e,f], [a+e,b+f], [c+e,d+f], [a+c+e,b+d+f]].map(([x,y])=>view.convertToViewportPoint(x,y));
  const xs = points.map(point=>point[0] / view.width), ys = points.map(point=>point[1] / view.height);
  const x = Math.max(0,Math.min(...xs)), y = Math.max(0,Math.min(...ys));
  const width = Math.min(1,Math.max(...xs))-x, height = Math.min(1,Math.max(...ys))-y;
  // Title-block logos, bullet icons and tiny inlined runs are not standalone drawing illustrations.
  return width >= .18 && height >= .12 && width * height >= .07 ? {x,y,width,height} : null;
}

// Bound memory per native artwork. Larger images retain their dimensions and placement with unavailable digest.
const MAX_NATIVE_PIXELS = 8 * 1024 * 1024;
/**
 * A picture above the bound is never fingerprinted. That is a property of the drawing, the same on every reading, and
 * not a picture that failed to decode this once: a sheet carrying one has still been read as far as it can be.
 */
export const circuitArtworkTooLarge = (width: number, height: number) => width * height > MAX_NATIVE_PIXELS;
/**
 * Whether nothing of a sheet's pictures is still to read, so what was read may be kept and used again. A drawing with one
 * large picture (a 5239 × 3188 block diagram on a 166-page board, live site 2026-12-04) used to count as unread for good:
 * it was read from the start on every opening, 13 s each time.
 */
export const settledCircuitSheetImages = (page: CircuitPdfSheetImageEvidence) => page.state !== "unavailable" &&
  page.images.every(image => image.kind === "mask" || image.sha256 !== null || circuitArtworkTooLarge(image.width, image.height));
function canonicalPixels(image: NativeImage): Uint8Array | null {
  const {width,height,data,kind} = image, pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels <= 0 || pixels > MAX_NATIVE_PIXELS) return null;
  if (data && kind === 3 && data.byteLength === pixels*4) return new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
  if (data && ((kind === 2 && data.byteLength === pixels*3) || (kind === 1 && data.byteLength === height*Math.ceil(width/8)))) {
    const rgba = new Uint8Array(4*pixels), stride = Math.ceil(width/8);
    for (let y=0,i=0;y<height;y++) for (let x=0;x<width;x++,i++) {
      if (kind === 2) {
        rgba[i*4] = data[i*3]; rgba[i*4+1] = data[i*3+1]; rgba[i*4+2] = data[i*3+2];
      } else {
        const color = data[y*stride+(x>>3)] & (128>>(x&7)) ? 255 : 0;
        rgba[i*4] = rgba[i*4+1] = rgba[i*4+2] = color;
      }
      rgba[i*4+3] = 255;
    }
    return rgba;
  }
  if (!image.bitmap) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  try {
    const context = canvas.getContext("2d",{willReadFrequently:true});
    if (!context) return null;
    context.drawImage(image.bitmap,0,0);
    const bytes = context.getImageData(0,0,width,height).data;
    return new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  } finally { canvas.width = canvas.height = 0; }
}

async function artworkEvidence(image: NativeImage, dominant: boolean): Promise<{sha256: string | null; signature?: CircuitPdfArtworkSignature}> {
  try {
    const bytes = canonicalPixels(image);
    if (!bytes) return { sha256: null };
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
    const sha256 = Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
    return { sha256, ...(dominant ? { signature: summarizeCircuitArtwork(bytes, image.width, image.height, sha256) } : {}) };
  } catch { return {sha256:null}; }
}

async function readArtwork(page: PDFPageProxy, ops: typeof import("pdfjs-dist").OPS, signal?: AbortSignal) {
  const {fnArray,argsArray} = await page.getOperatorList();
  const stack: Matrix[] = [], images: CircuitPdfSheetImage[] = [], cached = new WeakMap<object, Awaited<ReturnType<typeof artworkEvidence>>>();
  let matrix = identityMatrix, annotation = false;
  for (let i=0;i<fnArray.length;i++) {
    signal?.throwIfAborted();
    const op = fnArray[i], args = argsArray[i] ?? [];
    if (op === ops.beginAnnotation) annotation = true;
    if (op === ops.endAnnotation) annotation = false;
    if (annotation) continue;
    if (op === ops.save || op === ops.paintFormXObjectBegin) stack.push(matrix);
    if (op === ops.transform) matrix = multiply(matrix,args);
    if (op === ops.paintFormXObjectBegin && args[0]?.length === 6) matrix = multiply(matrix,args[0]);
    if (op === ops.restore || op === ops.paintFormXObjectEnd) matrix = stack.pop() ?? identityMatrix;
    if (op !== ops.paintImageXObject && op !== ops.paintInlineImageXObject && op !== ops.paintImageMaskXObject) continue;
    const box = imageBox(page,matrix);
    if (!box) continue;
    const id = typeof args[0] === "string" ? args[0] : null;
    const objects = id?.startsWith("g_") ? page.commonObjs : page.objs;
    const image = (id ? (objects.has(id) ? objects.get(id) : null) : args[0]) as NativeImage | null;
    const width = image?.width ?? args[1], height = image?.height ?? args[2];
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 32 || height < 32) continue;
    const mask = op === ops.paintImageMaskXObject;
    const kind = mask ? "mask" : image?.kind === 1 ? "gray" : image?.kind === 2 ? "rgb" : image?.kind === 3 || image?.bitmap ? "rgba" : "unknown";
    // An image mask is coloured by its surrounding graphics state; its bits do not describe an RGB illustration.
    const dominant = box.width * box.height >= .24 && box.width >= .35 && box.height >= .33;
    if (image && !mask && (!cached.has(image) || (dominant && !cached.get(image)?.signature))) cached.set(image,await artworkEvidence(image,dominant));
    signal?.throwIfAborted();
    const evidence = image && !mask ? cached.get(image) : undefined;
    images.push({width,height,kind,box,sha256:evidence?.sha256 ?? null, ...(dominant && evidence?.signature ? {signature:evidence.signature} : {})});
  }
  return images;
}

/** Inspect sparse drawing pages. Each image is released after extracting its compact signature. */
export async function readCircuitPdfSheetImageEvidence(pdf: PDFDocumentProxy, identities: readonly CircuitPdfSheetIdentity[], signal?: AbortSignal): Promise<CircuitPdfSheetImageEvidence[]> {
  signal?.throwIfAborted();
  const { OPS } = await import("pdfjs-dist");
  const result: CircuitPdfSheetImageEvidence[] = [];
  for (let number=1;number<=pdf.numPages;number++) {
    signal?.throwIfAborted();
    if (!inspectArtwork(identities[number-1])) {
      result.push({page:number,state:"skipped",images:[]});
      continue;
    }
    try {
      const page = await pdf.getPage(number);
      const images = await readArtwork(page,OPS,signal);
      result.push({page:number,state:"read",images});
    } catch {
      signal?.throwIfAborted();
      result.push({page:number,state:"unavailable",images:[]});
    }
  }
  signal?.throwIfAborted();
  return result;
}
