/**
 * Reads two PDF pages for 本機比對: their strings with positions, and both drawings at the same pixel size. Everything
 * happens in the browser; nothing is uploaded. The comparison itself is in circuitPdfLocalDiff.ts.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { CircuitCropRect } from "./circuitPdf";
import { drawCircuitPdfNotes } from "./circuitPdfNotes";
import { readCircuitPageTexts } from "./circuitPdfPageText";
import { chooseCircuitRenumbering, circuitPairReadable, circuitRenumberingCost, compareCircuitNetlists, renumberCircuitNetlist, type CircuitPageNetlist } from "./circuitPdfNetlist";
import { readCircuitPdfNetlistPair } from "./circuitPdfNetlistReader";
import { circuitPartTails, markCircuitPartNames } from "./circuitPdfPartNames";
export { readCircuitPageTexts } from "./circuitPdfPageText";
import {
  circuitInkDifferenceShare, circuitPageNames, circuitRefdesWords, circuitTextChangeBoxes, diffCircuitInkMasks, diffCircuitPageContents, diffCircuitPageTexts, findCircuitTitleBlock, isCircuitPictureSheet, isCircuitLayoutRedrawn, matchCircuitPartValues, REDRAW_STYLE_SHARE, splitCircuitLabels,
  findCircuitNearbyRenumberedParts, findCircuitRenumberedParts, renumberCircuitTexts, type CircuitGraphicRegion, type CircuitLocalPageDiff,
} from "./circuitPdfLocalDiff";

export interface CircuitDiffPageSource { pdf: PDFDocumentProxy; page: number }
type PaintFilter = (index: number) => boolean;
type RenderSource = CircuitDiffPageSource & {
  operationsFilter?: PaintFilter;
  textAreas?: { filter: PaintFilter; boxes: CircuitCropRect[] };
};

/** PDF.js paint operations for selectable text can be excluded without covering a nearby wire with a text rectangle. */
async function drawingFilter(source: CircuitDiffPageSource): Promise<PaintFilter> {
  const [{ OPS }, page] = await Promise.all([import("pdfjs-dist"), source.pdf.getPage(source.page)]);
  const operators = await page.getOperatorList();
  const textPaint = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  // Glyphs which clip subsequent paths and Type 3 glyph programs may paint parts of the drawing itself.
  if (operators.fnArray.some((op, i) => op === OPS.setTextRenderingMode && operators.argsArray[i]?.[0] >= 4)) return () => true;
  return index => !textPaint.has(operators.fnArray[index]) ||
    operators.argsArray[index]?.[0]?.some?.((glyph: { operatorListId?: string } | null) => glyph?.operatorListId);
}
/**
 * Pixels per PDF point of the drawings laid over each other, so a junction dot (about 3.6 pt) is five pixels wide on any
 * sheet size; very large sheets are held to LONG_EDGE_MAX so the comparison still fits in memory.
 */
const DENSITY = 1.5, LONG_EDGE_MAX = 3600;

const hasInk = (pixels: Uint8ClampedArray, offset: number) => pixels[offset] + pixels[offset + 1] + pixels[offset + 2] < 750;
/** Room around a word's box (a fraction of the page) for the edges of its letters. */
const WORD_EDGE = 0.002;
const wholePage = { x: 0, y: 0, width: 1, height: 1 };
/** A region lying within a box, give or take 1 % of the page. */
const inside = (region: CircuitCropRect, box: CircuitCropRect, pad = 0.01) => region.x >= box.x - pad && region.y >= box.y - pad && region.x + region.width <= box.x + box.width + pad && region.y + region.height <= box.y + box.height + pad;

/** Draw both versions onto the same normalized grid, including their confirmation crops if the physical paper sizes differ. */
async function renderPixels(source: CircuitDiffPageSource, box: CircuitCropRect, gridWidth: number, gridHeight: number, signal?: AbortSignal, operationsFilter?: PaintFilter) {
  signal?.throwIfAborted();
  const page = await source.pdf.getPage(source.page);
  const width = Math.max(1, Math.round(box.width * gridWidth)), height = Math.max(1, Math.round(box.height * gridHeight));
  const viewport = page.getViewport({ scale: gridWidth / page.getViewport({ scale: 1 }).width });
  const transform = [1, 0, 0, gridHeight / viewport.height, -box.x * gridWidth, -box.y * gridHeight];
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("這一頁的圖在這台電腦上畫不出來，記憶體可能不夠。請關掉其他分頁或程式後，再比一次這一頁。");
    signal?.throwIfAborted();
    const task = page.render({ canvas, viewport, transform, operationsFilter, background: "#fff" }), cancel = () => task.cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    try { await task.promise; } finally { signal?.removeEventListener("abort", cancel); }
    await drawCircuitPdfNotes(page, context, viewport, transform);
    signal?.throwIfAborted();
    return context.getImageData(0, 0, width, height).data;
  } finally { canvas.width = canvas.height = 0; }
}

async function renderInk(source: RenderSource, box: CircuitCropRect, gridWidth: number, gridHeight: number, signal?: AbortSignal) {
  const width = Math.max(1, Math.round(box.width * gridWidth)), height = Math.max(1, Math.round(box.height * gridHeight));
  const pixels = await renderPixels(source, box, gridWidth, gridHeight, signal, source.operationsFilter);
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) if (hasInk(pixels, 4 * i)) mask[i] = 1;
  // A changed text box still contains real geometry: restore its paths and images from a second render
  // with only normal text paint suppressed. Coordinates are local to this version and this crop.
  if (source.textAreas) {
    const areas = source.textAreas.boxes.map(area => ({
      left: Math.max(0, Math.floor((area.x - box.x) * gridWidth)),
      top: Math.max(0, Math.floor((area.y - box.y) * gridHeight)),
      right: Math.min(width, Math.ceil((area.x + area.width - box.x) * gridWidth)),
      bottom: Math.min(height, Math.ceil((area.y + area.height - box.y) * gridHeight)),
    })).filter(area => area.right > area.left && area.bottom > area.top);
    if (areas.length) {
      const graphics = await renderPixels(source, box, gridWidth, gridHeight, signal, source.textAreas.filter);
      for (const { left, top, right, bottom } of areas) for (let y = top; y < bottom; y++) {
        for (let i = y * width + left; i < y * width + right; i++) mask[i] = Number(hasInk(graphics, 4 * i));
      }
    }
  }
  return { mask, width, height };
}

/**
 * Ink the work crop and the base have that the other lacks within `reach` pixels, under every alignment given. The base is
 * drawn larger (`margin` pixels on each side) so it can be laid at any of the `alignments`: the work pixel (x, y) is
 * the base pixel (x - dx, y - dy). A pixel any alignment explains is not a difference (the content moved, the frame
 * stayed). Base ink counts where the first alignment puts it inside the crop.
 */
export function cropDifference(base: Uint8Array, baseWidth: number, margin: number, work: Uint8Array, width: number, height: number, reach: number, alignments: ReadonlyArray<{ dx: number; dy: number }>, skip?: Uint8Array) {
  const baseHeight = base.length / baseWidth;
  const baseAt = (x: number, y: number) => { const bx = x + margin, by = y + margin; return bx >= 0 && by >= 0 && bx < baseWidth && by < baseHeight ? base[by * baseWidth + bx] : 0; };
  const workAt = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height ? work[y * width + x] : 0;
  const near = (at: (x: number, y: number) => number, x: number, y: number) => { for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (at(x + dx, y + dy)) return true; return false; };
  const unmatched = new Uint8Array(width * height);
  let count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    if (skip?.[index]) continue;
    if (work[index] && !alignments.some(({ dx, dy }) => near(baseAt, x - dx, y - dy))) { unmatched[index] = 1; count++; continue; }
    // The base pixel the first alignment lays here: missing from the work wherever an alignment would put it.
    const first = alignments[0], bx = x - first.dx, by = y - first.dy;
    if (baseAt(bx, by) && !alignments.some(({ dx, dy }) => near(workAt, bx + dx, by + dy))) { unmatched[index] = 1; count++; }
  }
  return { count, unmatched };
}

/**
 * The offset (within `range` pixels) that lays the most of the work ink still unexplained (`left`) on base ink: where this
 * part of the drawing moved to (what did not move must not outvote it, such as a large title beside a moved border).
 */
export function bestAlignment(base: Uint8Array, baseWidth: number, margin: number, work: Uint8Array, width: number, height: number, range: number, left: Uint8Array) {
  const baseHeight = base.length / baseWidth;
  let best = { dx: 0, dy: 0 }, bestHits = -1;
  for (let dy = -range; dy <= range; dy += 2) for (let dx = -range; dx <= range; dx += 2) {
    let hits = 0;
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
      if (!work[y * width + x] || !left[y * width + x]) continue;
      const bx = x - dx + margin, by = y - dy + margin;
      if (bx >= 0 && by >= 0 && bx < baseWidth && by < baseHeight && base[by * baseWidth + bx]) hits++;
    }
    if (hits > bestHits) { bestHits = hits; best = { dx, dy }; }
  }
  return best;
}

/**
 * A box drawn around what is already there (2026-11-25, the real E1.S pair: dashed boxes around a connector, a ground
 * table, a schematic): every pixel that differs lies on the four sides of one rectangle and nothing inside it differs.
 * A new part brings its pins and text along, so it never looks like this.
 */
export function onlyAnOutline(unmatched: Uint8Array, width: number, height: number) {
  let minX = width, minY = height, maxX = -1, maxY = -1, total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (unmatched[y * width + x]) { total++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const boxWidth = maxX - minX + 1, boxHeight = maxY - minY + 1;
  if (total < 40 || boxWidth < 60 || boxHeight < 60) return false;
  // The sides are as thick as the line someone drew (a thick dashed line is a dozen pixels at six pixels per point).
  const band = Math.max(6, Math.round(Math.min(boxWidth, boxHeight) * 0.035)), sides = [0, 0, 0, 0];
  let edge = 0;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    if (!unmatched[y * width + x]) continue;
    const left = x - minX < band, right = maxX - x < band, top = y - minY < band, bottom = maxY - y < band;
    if (left || right || top || bottom) edge++;
    if (left) sides[0]++; if (right) sides[1]++; if (top) sides[2]++; if (bottom) sides[3]++;
  }
  return edge >= total * 0.9 && sides.filter(count => count >= total * 0.05).length >= 3;
}

/**
 * Dashed lines someone drew (2026-11-25, the real E1.S pair: dashed boxes around four connectors stacked in one column):
 * nearly every differing pixel lies on a horizontal or vertical line broken into dashes. A wire is solid, so a new wire
 * never passes for this; text and symbols are not straight lines.
 */
export function onlyDashedLines(unmatched: Uint8Array, width: number, height: number) {
  const rowLine = new Uint8Array(height), columnLine = new Uint8Array(width);
  const dashed = (count: number, runs: number, first: number, last: number) => count >= 20 && runs >= 4 && count / (last - first + 1) <= 0.85;
  for (let y = 0; y < height; y++) {
    let count = 0, runs = 0, first = -1, last = -1, inRun = false;
    for (let x = 0; x < width; x++) { const on = unmatched[y * width + x] === 1; if (on) { count++; if (first < 0) first = x; last = x; if (!inRun) runs++; } inRun = on; }
    if (dashed(count, runs, first, last)) rowLine[y] = 1;
  }
  for (let x = 0; x < width; x++) {
    let count = 0, runs = 0, first = -1, last = -1, inRun = false;
    for (let y = 0; y < height; y++) { const on = unmatched[y * width + x] === 1; if (on) { count++; if (first < 0) first = y; last = y; if (!inRun) runs++; } inRun = on; }
    if (dashed(count, runs, first, last)) columnLine[x] = 1;
  }
  let total = 0, onLines = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { if (!unmatched[y * width + x]) continue; total++; if (rowLine[y] || columnLine[x]) onLines++; }
  return total >= 40 && onLines >= total * 0.85;
}

/** Pixels per point a difference is drawn again at, the largest crop edge, and fewer differing pixels than this are a speck. */
const CONFIRM_DENSITY = 6, CONFIRM_EDGE = 1800, CONFIRM_MIN = 12, CONFIRM_REGIONS = 80;
/** How far (points) a symbol may sit elsewhere and still be the same drawing: well under a pin pitch of 7.2 pt. */
const NUDGE_POINTS = 1.5;
/** The outermost band of the paper, where only the sheet border is drawn. */
const PAPER_EDGE = 0.015;
/**
 * Every difference drawn again, sharp (2026-11-25, the real E1.S pair: identical sheets 47–56 each showed one "line
 * differs" that was a speck of the coarse drawing; at 7000 px wide not one pixel differed). At six pixels per point a
 * junction dot is about 20 px across and a wire two points longer about 12 px, so both stay; a speck of the coarse
 * drawing does not. What stays is told apart: a box drawn around what is already there is a mark ("annotation"); the
 * sheet border, or what either alignment explains when the content moved against its frame, is the "frame".
 */
async function confirmRegions(base: RenderSource, work: RenderSource, regions: CircuitGraphicRegion[], shift: { dx: number; dy: number }, size: { width: number; height: number }, signal?: AbortSignal) {
  const kept: CircuitGraphicRegion[] = [];
  const moved = Boolean(shift.dx || shift.dy);
  for (const [index, region] of regions.entries()) {
    const { box: area } = region;
    if (area.x + area.width <= PAPER_EDGE || area.x >= 1 - PAPER_EDGE || area.y + area.height <= PAPER_EDGE || area.y >= 1 - PAPER_EDGE) { kept.push({ ...region, kind: "frame" }); continue; }
    if (index >= CONFIRM_REGIONS) { kept.push(region); continue; }
    const x = Math.max(0, area.x - 0.004), y = Math.max(0, area.y - 0.004);
    const box = { x, y, width: Math.min(1, area.x + area.width + 0.004) - x, height: Math.min(1, area.y + area.height + 0.004) - y };
    const scale = Math.max(2, Math.min(CONFIRM_DENSITY, CONFIRM_EDGE / (box.width * size.width), CONFIRM_EDGE / (box.height * size.height)));
    const reach = scale >= 4 ? 2 : 1;
    // The base is drawn with room around it so it can be laid where the content moved (and where the frame stayed).
    const content = { dx: Math.round(shift.dx * size.width * scale), dy: Math.round(shift.dy * size.height * scale) };
    const margin = Math.ceil(Math.max(Math.abs(content.dx), Math.abs(content.dy), moved ? 0.012 * Math.max(size.width, size.height) * scale : 0, NUDGE_POINTS * scale)) + reach + 2;
    const workInk = await renderInk(work, box, size.width * scale, size.height * scale, signal);
    const pad = margin / scale;
    const baseInk = await renderInk(base, { x: box.x - pad / size.width, y: box.y - pad / size.height, width: box.width + 2 * pad / size.width, height: box.height + 2 * pad / size.height }, size.width * scale, size.height * scale, signal);
    const lay = (alignments: ReadonlyArray<{ dx: number; dy: number }>, radius = reach) => cropDifference(baseInk.mask, baseInk.width, margin, workInk.mask, workInk.width, workInk.height, radius, alignments);
    const primary = lay([content]);
    if (primary.count < CONFIRM_MIN) {
      // A short new branch may fit entirely within a nearby wire's tolerance. Only discard if the sharp render
      // also agrees at the exact pixels. Keep a surviving difference as a faint location for inspection.
      if (lay([content], 0).count > 0) kept.push({ ...region, faint: true });
      continue;
    }
    let difference = primary;
    if (moved) {
      // The content moved against its frame: what the frame (not moved) explains is the frame. Near the paper's edge, where
      // the frame and the content's own border are, a part that moved a little on its own is tried as well.
      const alignments = [content, { dx: 0, dy: 0 }];
      difference = lay(alignments);
      const edge = Math.min(area.x, area.y, 1 - area.x - area.width, 1 - area.y - area.height) < 0.12;
      if (edge && difference.count >= CONFIRM_MIN) difference = lay([...alignments, bestAlignment(baseInk.mask, baseInk.width, margin, workInk.mask, workInk.width, workInk.height, Math.floor(margin - reach - 2), difference.unmatched)]);
      if (difference.count < CONFIRM_MIN) { kept.push({ ...region, kind: "frame" }); continue; }
    }
    const mark = onlyAnOutline(difference.unmatched, workInk.width, workInk.height) || onlyDashedLines(difference.unmatched, workInk.width, workInk.height);
    if (mark) { kept.push({ ...region, kind: "annotation" }); continue; }
    // The same symbol or line a little off (a library symbol placed 1–2 px elsewhere): one small offset explains every
    // pixel left. Less than a quarter of a pin pitch (7.2 pt), so it cannot reach another pin (2026-11-25, the real E1.S
    // pair: capacitor symbols beside each connector).
    if (region.base && region.work) {
      const nudge = bestAlignment(baseInk.mask, baseInk.width, margin, workInk.mask, workInk.width, workInk.height, Math.min(Math.floor(margin - reach - 2), Math.round(NUDGE_POINTS * scale)), difference.unmatched);
      if ((nudge.dx || nudge.dy) && lay([content, ...(moved ? [{ dx: 0, dy: 0 }] : []), nudge]).count < CONFIRM_MIN) { kept.push({ ...region, kind: "nudged" }); continue; }
    }
    kept.push(region);
  }
  return kept;
}

/** Two opaque pixels (RGBA read as one number) whose colours differ by less than this in every channel look the same. */
const PAINT_CLOSE = 48;
const closePaint = (left: number, right: number) => Math.abs((left & 255) - (right & 255)) < PAINT_CLOSE && Math.abs(((left >>> 8) & 255) - ((right >>> 8) & 255)) < PAINT_CLOSE && Math.abs(((left >>> 16) & 255) - ((right >>> 16) & 255)) < PAINT_CLOSE;
/** At most this many separate spots of paint are listed one by one; more are gathered into a 4 × 4 grid of the page. */
const PAINT_SPOTS_MAX = 16;
/**
 * A spot of fewer differing pixels than this is not listed: a junction dot or the corner of a coloured frame drawn a little
 * differently, which on the user's riser sheet came and went from one comparison to the next (2026-12-02). A colour changed
 * on a line, a symbol or a picture is far larger.
 */
const PAINT_SPOT_MIN = 64;
/**
 * Fewer differing pixels than this on the whole sheet are the renderer's own wobble, and the two pictures are the same:
 * Chrome drawing the very same page again gave one to three pixels of another shade (a page's first drawing, or a line's
 * edge one level off), so one pair was "equal" in one comparison and "different" in the next (2026-12-04, method 28).
 * Lines and symbols are compared by the ink, words by content; a line moved or recoloured differs by far more pixels.
 */
const PAINT_WOBBLE = 12;
/** Room around a difference already found (a fraction of the page): paint right beside it is the same place. */
const COVER_EDGE = 0.004;

/**
 * Check *all* default paint, including font programs, images and RGB changes that leave the binary ink mask unchanged.
 * Every pixel of both pages, as they are, decides whether they are equal. Where they differ, a spot is listed only when
 * nothing else compared that place (owner 2026-12-02: 「你就不要給我重複比對」): not inside a difference already found
 * (`covered`), not on the words (`texts`: compared by content, never as a picture), and not explained by the drawings'
 * common shift, a one-pixel offset or a faint change of colour. `nudged`: the pages differ and nothing is left to list —
 * "words" when some of it lies on the words, else "lines".
 */
async function compareFullPaint(base: CircuitDiffPageSource, work: CircuitDiffPageSource, width: number, height: number, covered: readonly CircuitCropRect[], texts: readonly CircuitCropRect[], shift: { dx: number; dy: number }, signal?: AbortSignal) {
  try {
    const draw = async () => compareCircuitPaint(await renderPixels(base, wholePage, width, height, signal), await renderPixels(work, wholePage, width, height, signal), width, height, covered, texts, shift);
    const first = await draw();
    if (!first.regions.length) return first;
    // A spot the renderer paints one way now and another way the next time (a line in another shade on the user's riser
    // sheet, there in one comparison of four, 2026-12-02) is no difference: both pages are drawn once more, and only the
    // spots found both times are listed.
    const again = await draw();
    const touch = (a: CircuitCropRect, b: CircuitCropRect) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
    const regions = first.regions.filter(region => again.regions.some(other => touch(region.box, other.box)));
    return { fullPaint: { ...first.fullPaint, ...(regions.length || first.fullPaint.state !== "different" ? {} : { nudged: again.fullPaint.nudged ?? "lines" as const }) }, regions };
  } catch {
    signal?.throwIfAborted();
    return { fullPaint: { state: "unavailable" as const, width, height }, regions: [] as CircuitGraphicRegion[] };
  }
}

/** compareFullPaint on two drawn pages (RGBA, `width` × `height`): pure, so it can be checked pixel by pixel. */
export function compareCircuitPaint(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number, covered: readonly CircuitCropRect[], texts: readonly CircuitCropRect[], shift: { dx: number; dy: number }) {
  type PaintResult = NonNullable<CircuitLocalPageDiff["fullPaint"]>;
  const result = (state: PaintResult["state"], regions: CircuitGraphicRegion[] = [], nudged?: PaintResult["nudged"]) => ({ fullPaint: { state, width, height, ...(nudged ? { nudged } : {}) }, regions });
  if (a.length !== width * height * 4 || b.length !== a.length) return result("unavailable");
  const as = new Uint32Array(a.buffer, a.byteOffset, width * height), bs = new Uint32Array(b.buffer, b.byteOffset, width * height);
  const paint = (boxes: readonly CircuitCropRect[]) => {
    const mask = new Uint8Array(as.length);
    for (const box of boxes) {
      const left = Math.max(0, Math.floor(box.x * width)), top = Math.max(0, Math.floor(box.y * height));
      const right = Math.min(width, Math.ceil((box.x + box.width) * width)), bottom = Math.min(height, Math.ceil((box.y + box.height) * height));
      if (left >= right || top >= bottom) continue;
      for (let y = top; y < bottom; y++) mask.fill(1, y * width + left, y * width + right);
    }
    return mask;
  };
  const skip = paint(covered.map(box => ({ x: box.x - COVER_EDGE, y: box.y - COVER_EDGE, width: box.width + 2 * COVER_EDGE, height: box.height + 2 * COVER_EDGE }))), words = paint(texts);
  // Where the reference's pixel lands once the drawings' common shift is taken out (the work pixel (x, y) is the
  // reference pixel (x - dx, y - dy), as for the ink).
  const dx = Math.round(shift.dx * width), dy = Math.round(shift.dy * height);
  const baseAt = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height ? as[y * width + x] : 0xffffffff;
  const workAt = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height ? bs[y * width + x] : 0xffffffff;
  // The same colour within one pixel on the other page: an edge drawn a pixel aside, not a difference.
  const nearby = (pixel: number, at: (x: number, y: number) => number, x: number, y: number) => {
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) if (closePaint(pixel, at(x + ox, y + oy))) return true;
    return false;
  };
  // Spots are gathered on a grid of small tiles (about half a percent of the page each), then joined where they touch.
  const tile = Math.max(8, Math.round(Math.max(width, height) / 200)), columns = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const tiles = new Map<number, { left: number; right: number; top: number; bottom: number; base: boolean; work: boolean; pixels: number }>();
  let differing = 0, baseHasDetail = false, workHasDetail = false, onWords = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0, i = y * width; x < width; x++, i++) {
      if (a[4 * i + 3] !== 255 || b[4 * i + 3] !== 255) return result("unavailable");
      const ai = as[i], bi = bs[i];
      // A uniform page of any color has no visible detail with which to validate the drawing.
      if (ai !== as[0]) baseHasDetail = true;
      if (bi !== bs[0]) workHasDetail = true;
      if (ai !== bi) differing++;
      const bx = x - dx, by = y - dy, aj = baseAt(bx, by);
      if (aj === bi || closePaint(aj, bi)) continue;
      const j = bx >= 0 && by >= 0 && bx < width && by < height ? by * width + bx : -1;
      if (skip[i] || (j >= 0 && skip[j])) continue;
      if (nearby(bi, baseAt, bx, by) && nearby(aj, workAt, x, y)) continue;
      if (words[i] || (j >= 0 && words[j])) { onWords = true; continue; }
      const key = Math.floor(y / tile) * columns + Math.floor(x / tile), spot = tiles.get(key);
      if (spot) { spot.left = Math.min(spot.left, x); spot.right = Math.max(spot.right, x); spot.top = Math.min(spot.top, y); spot.bottom = Math.max(spot.bottom, y); spot.base ||= aj !== 0xffffffff; spot.work ||= bi !== 0xffffffff; spot.pixels++; }
      else tiles.set(key, { left: x, right: x, top: y, bottom: y, base: aj !== 0xffffffff, work: bi !== 0xffffffff, pixels: 1 });
    }
  }
  // Tiles touching (or one tile apart) are one spot.
  const parent = new Map<number, number>([...tiles.keys()].map(key => [key, key]));
  const root = (key: number): number => { let at = key; while (parent.get(at) !== at) at = parent.get(at)!; return at; };
  for (const key of tiles.keys()) {
    const row = Math.floor(key / columns), column = key % columns;
    for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
      const r = row + oy, c = column + ox, other = r * columns + c;
      if ((oy || ox) && r >= 0 && c >= 0 && r < rows && c < columns && tiles.has(other)) { const left = root(key), right = root(other); if (left !== right) parent.set(right, left); }
    }
  }
  const spots = new Map<number, { left: number; right: number; top: number; bottom: number; base: boolean; work: boolean; pixels: number }>();
  for (const [key, part] of tiles) {
    const at = root(key), spot = spots.get(at);
    if (!spot) { spots.set(at, { ...part }); continue; }
    spot.left = Math.min(spot.left, part.left); spot.right = Math.max(spot.right, part.right); spot.top = Math.min(spot.top, part.top); spot.bottom = Math.max(spot.bottom, part.bottom);
    spot.base ||= part.base; spot.work ||= part.work; spot.pixels += part.pixels;
  }
  let found = [...spots.values()].filter(spot => spot.pixels >= PAINT_SPOT_MIN);
  // Very many spots (another export of a picture): gathered into a 4 × 4 grid of the page instead of listed one by one.
  if (found.length > PAINT_SPOTS_MAX) {
    const cells = new Map<number, typeof found[number]>();
    for (const spot of found) {
      const key = Math.min(3, Math.floor((spot.top + spot.bottom) / 2 * 4 / height)) * 4 + Math.min(3, Math.floor((spot.left + spot.right) / 2 * 4 / width)), cell = cells.get(key);
      if (!cell) { cells.set(key, { ...spot }); continue; }
      cell.left = Math.min(cell.left, spot.left); cell.right = Math.max(cell.right, spot.right); cell.top = Math.min(cell.top, spot.top); cell.bottom = Math.max(cell.bottom, spot.bottom);
      cell.base ||= spot.base; cell.work ||= spot.work;
    }
    found = [...cells.values()];
  }
  const residuals = found.map(spot => ({
    paintOnly: true, base: spot.base, work: spot.work,
    box: { x: spot.left / width, y: spot.top / height, width: (spot.right - spot.left + 1) / width, height: (spot.bottom - spot.top + 1) / height },
  }));
  const state = !baseHasDetail || !workHasDetail ? "blank" : differing >= PAINT_WOBBLE ? "different" : "equal";
  return result(state, residuals, state === "different" && !residuals.length ? onWords ? "words" : "lines" : undefined);
}

/** A heavily rearranged page gives no trustworthy one-to-one overlay. Keep all its evidence in up to 4 × 4
 * locations. The two versions keep separate bounds, even when the regions fall in the same grid square. */
function groupUnregistered(regions: readonly CircuitGraphicRegion[]): CircuitGraphicRegion[] {
  const grid = 4;
  const cells = new Map<number, { base?: CircuitCropRect; work?: CircuitCropRect }>();
  const include = (a: CircuitCropRect | undefined, b: CircuitCropRect) => {
    if (!a) return b;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
  };
  for (const region of regions) {
    const { box } = region;
    const col = Math.min(grid - 1, Math.floor((box.x + box.width / 2) * grid));
    const row = Math.min(grid - 1, Math.floor((box.y + box.height / 2) * grid));
    const key = row * grid + col;
    const cell = cells.get(key) ?? {};
    if (region.base) cell.base = include(cell.base, region.baseBox ?? box);
    if (region.work) cell.work = include(cell.work, box);
    cells.set(key, cell);
  }
  return Array.from(cells.values(), cell => ({ box: (cell.work ?? cell.base)!, baseBox: cell.base, base: Boolean(cell.base), work: Boolean(cell.work), unregistered: true }));
}

/** 本機比對 of one page pair: text matched string by string, drawings laid over each other. */
export async function compareCircuitPdfPages(base: CircuitDiffPageSource, work: CircuitDiffPageSource, signal?: AbortSignal): Promise<CircuitLocalPageDiff> {
  signal?.throwIfAborted();
  const [basePage, workPage] = await Promise.all([base.pdf.getPage(base.page), work.pdf.getPage(work.page)]);
  try {
    const baseSize = basePage.getViewport({ scale: 1 }), workSize = workPage.getViewport({ scale: 1 });
    const [basePrinted, workPrintedTexts] = await Promise.all([readCircuitPageTexts(base, signal), readCircuitPageTexts(work, signal)]);
    // A part numbered with a tail (R24_A1B1) is a part, not a line: told from both sheets together, so the two are read alike.
    const partTails = new Set([...circuitPartTails(basePrinted), ...circuitPartTails(workPrintedTexts)]);
    const named = (items: typeof basePrinted) => partTails.size ? items.map(item => ({ ...item, str: markCircuitPartNames(item.str, partTails) })) : items;
    const baseRead = named(basePrinted), workRead = named(workPrintedTexts);
    // Labels typed against each other are one word in the PDF: read apart, each drawing by the Ref Des the other one has.
    const baseTexts = splitCircuitLabels(baseRead, circuitRefdesWords(workRead)), workTexts = splitCircuitLabels(workRead, circuitRefdesWords(baseRead));
    const textComparable = baseTexts.length > 0 && workTexts.length > 0;
    // One version with text and the other without is itself a difference of the whole page, found by the drawings.
    const matched = textComparable ? diffCircuitPageTexts(baseTexts, workTexts) : { changes: [], shift: { dx: 0, dy: 0 }, unchanged: 0, totals: { before: 0, after: 0 } };
    const { changes, shift } = matched;
    const pages = { base: base.page, work: work.page };
    // Where each title block is, so a changed company or author there is listed as not an error (2026-11-24).
    const titleBlock = { base: findCircuitTitleBlock(baseTexts), work: findCircuitTitleBlock(workTexts) };
    const content = textComparable ? diffCircuitPageContents(baseTexts, workTexts) : null;
    // 依腳位比對 (2026-12-01): which pins every line joins on each page, so a line named differently on one side but joining
    // the same pins is not reported, and a pin joined to other pins is. A page whose drawing cannot be read simply has none.
    // Each side read by itself: one drawing that cannot be read keeps the other's crosses and power symbols (ChatGPT review 2026-12-02).
    // ... with one ruler for both pages, so they are read alike (ChatGPT review 2026-12-02).
    const { base: baseNetlist, work: workPrinted } = await readCircuitPdfNetlistPair(base, work, signal, partTails);
    // A part the checked drawing numbers its own way, in the same place (位號改了), is the same part: called by the
    // reference's number from here on, so its pins, value and not-fitted mark are compared like any other part's. Before,
    // only parts both drawings print the same number on were compared: of four copies of one circuit, the first (numbered
    // alike) had its differences listed and the other three (numbered another way) none (owner 2026-12-03).
    // Told three ways, each on what the one before left: the number rewritten in place; the same lines on every pin
    // (the only way on a sheet laid out again); the same kind of part drawn right beside (not on a sheet laid out again).
    const renumbered: NonNullable<CircuitLocalPageDiff["renumbered"]> = [];
    let workNetlist = workPrinted;
    // Pairs are kept by the numbers the drawings print: a later way may tell a part an earlier one had set aside under
    // a number nobody prints.
    const printed = (ref: string) => workNetlist?.pins.find(pin => pin.ref === ref)?.own ?? ref;
    const call = (pairs: ReadonlyArray<{ base: string; work: string }>, by: "place" | "lines" | "near") => {
      if (!pairs.length || !workNetlist) return;
      const named = pairs.map(pair => ({ base: pair.base, work: printed(pair.work), by }));
      workNetlist = renumberCircuitNetlist(workNetlist, new Map(pairs.map(pair => [pair.work, pair.base])));
      renumbered.push(...named);
    };
    const both = () => baseNetlist && workNetlist ? { base: baseNetlist, work: workNetlist } : null;
    // In place first, numbers shifted along included when that explains the sheet no worse than without them: parts
    // joined alike (the decoupling capacitors of four copies of one circuit) cannot be told apart by their lines, and on
    // a real sheet the first copy's were paired with the fourth's.
    const placed = findCircuitRenumberedParts(both(), changes), shifted = findCircuitRenumberedParts(both(), changes, true);
    const costOf = (pairs: ReadonlyArray<{ base: string; work: string }>) => circuitRenumberingCost(baseNetlist!, renumberCircuitNetlist(workPrinted!, new Map(pairs.map(pair => [pair.work, pair.base]))));
    call(shifted.length > placed.length && costOf(shifted) <= costOf(placed) ? shifted : placed, "place");
    if (both() && circuitPairReadable(both()!)) {
      const chosen = chooseCircuitRenumbering(baseNetlist!, workNetlist!);
      renumbered.push(...chosen.pairs.map(pair => ({ base: pair.base, work: printed(pair.work), by: "lines" as const })));
      workNetlist = chosen.work;
    }
    const laidOutAgain = Math.abs(baseSize.width / baseSize.height - workSize.width / workSize.height) > 0.015 || Boolean(textComparable && isCircuitLayoutRedrawn(matched));
    if (!laidOutAgain) call(findCircuitNearbyRenumberedParts(both(), shift), "near");
    const calledBy = new Map<string, string>();
    for (const pin of (workNetlist as CircuitPageNetlist | null)?.pins ?? []) if (pin.own) calledBy.set(pin.own, pin.ref);
    const workLabels = renumberCircuitTexts(workTexts, [...calledBy].map(([work, base]) => ({ base, work })));
    const netlists = baseNetlist && workNetlist ? { base: baseNetlist, work: workNetlist } : null;
    // Kept whenever the drawing was read, so a page read too poorly can say so (判讀有問題).
    const read = baseNetlist ?? workNetlist;
    const connections = netlists ? { netlists, ...(renumbered.length ? { renumbered } : {}), pins: compareCircuitNetlists([netlists.base], [netlists.work]) }
      : { readFailed: true as const, ...(read ? { oneSide: { side: baseNetlist ? "base" as const : "work" as const, netlist: read } } : {}) };
    // Values part by part, whichever way the page is compared (R3410: 2.21KΩ → 100KΩ, 2026-11-25); a part with a cross drawn
    // over it is marked not fitted like one with NOPOP beside it (2026-12-01). Crosses count only when both drawings were
    // read: the crosses of a drawing that could not be read are unknown, not absent (ChatGPT review 2026-12-02).
    const drawn = Boolean(netlists?.base.roles.wire && netlists.base.roles.pin && netlists.work.roles.wire && netlists.work.roles.pin);
    const crossedOn = (side: "base" | "work") => new Map<string, CircuitCropRect>((drawn ? netlists![side].crossed ?? [] : []).map(entry => [entry.ref, entry.box]));
    const crossed = { base: crossedOn("base"), work: crossedOn("work") };
    const { changes: valueChanges, leftovers: valueLeftovers, parts: valueParts } = textComparable ? matchCircuitPartValues(baseTexts, workLabels, crossed, netlists ? { base: netlists.base.parts ?? [], work: netlists.work.parts ?? [] } : undefined,
      netlists?.base.facts && netlists.work.facts && circuitPairReadable(netlists) ? { base: netlists.base.facts, work: netlists.work.facts } : undefined) : { changes: [], leftovers: { base: [], work: [] }, parts: undefined };
    const valueCounts = content ? content.changes.filter(change => change.value) : [];
    const sameShape = Math.abs(baseSize.width / baseSize.height - workSize.width / workSize.height) <= 0.015;
    let redrawn: CircuitLocalPageDiff["redrawn"] = !sameShape || (content && isCircuitLayoutRedrawn(matched)) ? "layout" : undefined;
    // A side with words beside a scanned one is not compared, but its names are still searched across sheets.
    const indexNames = !textComparable && (baseTexts.length || workTexts.length)
      ? { ...(baseTexts.length ? { base: circuitPageNames(baseTexts) } : {}), ...(workTexts.length ? { work: circuitPageNames(workTexts) } : {}) } : null;
    // How many words each drawing has here: one reading far fewer than the other is said once (circuitSparseSide).
    const words = { base: baseTexts.length, work: workTexts.length };
    const pictures = { base: isCircuitPictureSheet(baseTexts, titleBlock.base, netlists?.base), work: isCircuitPictureSheet(workTexts, titleBlock.work, netlists?.work) };
    const common = { textComparable, pages, words, ...(pictures.base || pictures.work ? { pictures } : {}), titleBlock, valueChanges, valueCounts, valueLeftovers, ...(valueParts ? { valueParts } : {}), ...(content ? { contents: content.contents } : {}), ...(indexNames ? { indexNames } : {}), ...connections };
    const longEdge = Math.min(LONG_EDGE_MAX, Math.max(baseSize.width, baseSize.height) * DENSITY), scale = longEdge / Math.max(baseSize.width, baseSize.height);
    const width = Math.max(1, Math.round(baseSize.width * scale)), height = Math.max(1, Math.round(baseSize.height * scale));
    // A very large translation clips the content and makes confirmation crops impractically large.
    const largeShift = Math.abs(shift.dx) > 0.08 || Math.abs(shift.dy) > 0.08;
    if (largeShift && content) redrawn = "layout";
    const drawingShift = largeShift ? { dx: 0, dy: 0 } : shift;
    const offset = { dx: Math.round(drawingShift.dx * width), dy: Math.round(drawingShift.dy * height) };
    let baseDrawing: RenderSource = base, workDrawing: RenderSource = work;
    let filters: PaintFilter[] | undefined;
    const separateText = async (whole: boolean) => {
      filters ??= await Promise.all([drawingFilter(base), drawingFilter(work)]);
      if (whole) {
        baseDrawing = { ...base, operationsFilter: filters[0] };
        workDrawing = { ...work, operationsFilter: filters[1] };
      } else {
        const boxes = circuitTextChangeBoxes(changes.map(change => ({ ...change, before: change.before && { ...change.before, x: change.before.x + drawingShift.dx, y: change.before.y + drawingShift.dy } })));
        baseDrawing = { ...base, textAreas: { filter: filters[0], boxes: boxes.map(box => ({ ...box, x: box.x - drawingShift.dx, y: box.y - drawingShift.dy })) } };
        workDrawing = { ...work, textAreas: { filter: filters[1], boxes } };
      }
    };
    const lay = async () => {
      const { mask: baseMask } = await renderInk(baseDrawing, wholePage, width, height, signal);
      const { mask: workMask } = await renderInk(workDrawing, wholePage, width, height, signal);
      signal?.throwIfAborted();
      return {
        share: circuitInkDifferenceShare(baseMask, workMask, width, height, offset),
        regions: diffCircuitInkMasks(baseMask, workMask, width, height, offset),
      };
    };
    if (textComparable && (redrawn || changes.length)) await separateText(Boolean(redrawn));
    let overlay = await lay();
    if (!redrawn && content && overlay.share > REDRAW_STYLE_SHARE) {
      redrawn = "style";
      await separateText(true);
      overlay = await lay();
    }
    let regions = overlay.regions;
    // A wholesale redraw cannot be registered from labels alone. Give the caller the incomplete-graphics status
    // instead of flooding the report with unrelated locations on the two versions.
    if (!sameShape || (redrawn && overlay.share > REDRAW_STYLE_SHARE && regions.length > 16)) regions = groupUnregistered(regions);
    else if (regions.length) {
      regions = await confirmRegions(baseDrawing, workDrawing, regions, drawingShift, workSize, signal);
    }
    // The reference's box of every region, moved back by the drawings' shift: also where only the checked drawing has ink,
    // so the reference is boxed (and cropped in the report) at the same place of its own sheet (ChatGPT review 2026-12-02).
    if (offset.dx || offset.dy) regions = regions.map(region => {
      if (region.kind === "frame") return region;
      const source = region.baseBox ?? region.box;
      const left = source.x - offset.dx / width, top = source.y - offset.dy / height;
      const x = Math.max(0, left), y = Math.max(0, top);
      return { ...region, baseBox: { x, y, width: Math.min(1, left + source.width) - x, height: Math.min(1, top + source.height) - y } };
    });
    // The ink of a cross drawn over a part is that part's not-fitted mark, listed by the part: here only a mark.
    const crossBoxes = valueChanges.filter(change => change.crossed).map(change => ({ side: change.crossed!, box: (change.crossed === "work" ? change.workItem : change.baseItem)! }));
    if (crossBoxes.length) regions = regions.map(region => !region.kind && crossBoxes.some(({ side, box }) => region[side] && inside(side === "work" ? region.box : region.baseBox ?? region.box, box)) ? { ...region, kind: "annotation" as const } : region);
    // 216 dpi on ordinary sheets, capped by the actual long-edge resolution on very large sheets. Compare the
    // raw page coordinates, without text filters, thresholding, translation, crop confirmation or skipped pixels.
    const paintScale = Math.min(3, LONG_EDGE_MAX / Math.max(baseSize.width, baseSize.height));
    const known = [...circuitTextChangeBoxes(changes), ...regions.flatMap(region => [region.box, ...(region.baseBox ? [region.baseBox] : [])])];
    // Every word of both pages: compared by content above, so never again as a picture (owner 2026-12-02).
    const wordBoxes = [...baseTexts, ...workTexts].map(item => ({ x: item.x - WORD_EDGE, y: item.y - WORD_EDGE, width: item.width + 2 * WORD_EDGE, height: item.height + 2 * WORD_EDGE }));
    const paint = await compareFullPaint(base, work, Math.max(1, Math.round(baseSize.width * paintScale)), Math.max(1, Math.round(baseSize.height * paintScale)), known, wordBoxes, drawingShift, signal);
    // Text-shaped pins and custom glyphs may be painted by a font. Graphics-only findings are positive evidence,
    // but absence of a finding on a redrawn page cannot establish that every wire and symbol matches.
    return { ...common, fullPaint: paint.fullPaint, graphicsComparable: !redrawn && paint.fullPaint.state !== "blank" && paint.fullPaint.state !== "unavailable",
      textChanges: redrawn === "layout" ? changes.filter(change => change.checkPlacement) : changes, regions: [...regions, ...paint.regions],
      sizeChanged: !sameShape, ...(redrawn ? { redrawn, contentChanges: content?.changes ?? [] } : {}) };
  } finally {
    // Release what the pages keep after drawing, or a few hundred sheets stay in memory.
    basePage.cleanup(); workPage.cleanup();
  }
}
