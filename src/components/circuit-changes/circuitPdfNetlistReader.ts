/**
 * Reads what circuitPdfNetlist.ts needs from one PDF page: every straight stroke with its colour, junction dots, and the
 * page text with the colour it is printed in (依腳位比對, 2026-12-01). Everything stays in the browser.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { circuitPartTails, markCircuitPartNames } from "./circuitPdfPartNames";
import { readCircuitPageNetlist, shareCircuitPageScale, type CircuitPageNetlist, type CircuitVectorDot, type CircuitVectorPage, type CircuitVectorSegment, type CircuitVectorText } from "./circuitPdfNetlist";

type Matrix = [number, number, number, number, number, number];
const multiply = (m: Matrix, n: readonly number[]): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: readonly number[], x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const identity: Matrix = [1, 0, 0, 1, 0, 0];
const hex = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#000000";

function toSegment(px: number, py: number, s: { x1: number; y1: number; x2: number; y2: number }) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / length2)) : 0;
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

/** A word as the page draws it: from where to where along its baseline, in points of the displayed page. */
type DrawnWord = { x1: number; y1: number; x2: number; y2: number; text: string };

/** A gap inside one drawing command this wide, in letter heights, sets two words apart (the text layer writes a space from a tenth on). */
const WORD_GAP = 0.2;

/**
 * The text layer joins words drawn one by one along a line into one string ("C54_A1B1 C59_A1B1 C64_A1B1" over five
 * columns of capacitors, on the user's reference CPU module, 2026-12-17): one string, its middle by the third column, so none
 * of the five parts had a number. Each is put back where it was drawn, when every word of the string is shaped like a Ref
 * Des and is a drawing command of its own (or a piece of one, set apart by a gap), in order.
 */
function splitByDrawing(text: CircuitVectorText, runs: ReadonlyArray<DrawnWord & { words?: readonly DrawnWord[] }>): CircuitVectorText[] | null {
  const words = text.str.split(/\s+/);
  // The same for a line's name with the sheet it goes to printed right behind it ("QA_BUS_CLK 6", "QA_BUS_CLK 3,4"): a
  // name long enough to reach the number is joined with it, is no name any more, and its line had none — on two revisions
  // of the user's riser only, so pins joined the same way in every revision read as going nowhere in those (2026-12-24).
  // A line name is words joined by _ (or carries # or +); the number is drawn as a piece of its own, by a command of its
  // own or after a gap in the name's.
  const paged = words.length === 2 && /^[A-Za-z0-9][A-Za-z0-9_+\-#./]{2,}$/.test(words[0]) && /[_#+]/.test(words[0]) && /^\d{1,3}(?:,\d{1,3})*$/.test(words[1]);
  if (words.length < 2 || text.rotated || !(paged || words.every(word => /^[A-Z]{1,4}\d{1,5}[A-Z]?(?:_[A-Z0-9]+)*$/.test(word)))) return null;
  const own = runs.flatMap(run => run.words ?? [run]).filter(run => Math.abs(run.y1 - text.y1) <= text.size * 0.6 && run.x1 >= text.x0 - 1 && run.x2 <= text.x1 + 1 && run.x2 > run.x1).sort((a, b) => a.x1 - b.x1);
  const found: typeof own = [];
  for (const run of own) if (found.length < words.length && run.text === words[found.length]) found.push(run);
  return found.length !== words.length ? null : found.map(run => ({ ...text, str: run.text, x0: run.x1, x1: run.x2 }));
}

/**
 * A string of the text layer as the page draws it: the drawing command that starts where the string starts, when it has
 * the same letters and nowhere leaves a fifth of the letter height between two of them (`kern`, in letter heights). Its
 * own spaces are the real ones; any other the text layer made up.
 */
export function circuitWordAsDrawn(str: string, origin: readonly [number, number], runs: ReadonlyArray<{ x1: number; y1: number; text: string; kern: number }>): string {
  if (!/\s/.test(str)) return str;
  const letters = str.replace(/\s+/g, "");
  return runs.find(run => run.kern < WORD_GAP && run.text !== str && Math.hypot(run.x1 - origin[0], run.y1 - origin[1]) <= 1 && run.text.replace(/\s+/g, "") === letters)?.text ?? str;
}

/** The strokes, dots and coloured text of one page, in points from the top left of the displayed page. */
export async function readCircuitVectorPage(pdf: PDFDocumentProxy, pageNumber: number, signal?: AbortSignal): Promise<CircuitVectorPage> {
  const [{ OPS }, page] = await Promise.all([import("pdfjs-dist"), pdf.getPage(pageNumber)]);
  signal?.throwIfAborted();
  const viewport = page.getViewport({ scale: 1 });
  const view = viewport.transform as unknown as Matrix;
  const list = await page.getOperatorList();
  signal?.throwIfAborted();
  const segments: CircuitVectorSegment[] = [], dots: CircuitVectorDot[] = [], rings: CircuitVectorDot[] = [], drawn = new Set<string>();
  // (`kern`: the most room the command leaves between two of its letters, in letter heights.)
  // (`words`: the pieces of a command that leaves a gap between two of them, each where it is drawn.)
  const runs: Array<DrawnWord & { colour: string; kern: number; words?: DrawnWord[] }> = [];
  type State = { ctm: Matrix; stroke: string; fill: string; width: number; dashed: boolean };
  let state: State = { ctm: identity, stroke: "#000000", fill: "#000000", width: 1, dashed: false };
  const stack: State[] = [];
  let fontSize = 0, textMatrix: Matrix = identity, lineMatrix: Matrix = identity, leading = 0, annotation = false;
  const fill = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const stroke = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const pictureOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup]), pictures: NonNullable<CircuitVectorPage["pictures"]> = [];
  const textOps = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  for (let index = 0; index < list.fnArray.length; index++) {
    const fn = list.fnArray[index], args = list.argsArray[index] ?? [];
    if (fn === OPS.beginAnnotation) { annotation = true; continue; }
    if (fn === OPS.endAnnotation) { annotation = false; continue; }
    if (annotation) continue;
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) { stack.push({ ...state }); if (fn === OPS.paintFormXObjectBegin && args[0]?.length === 6) state.ctm = multiply(state.ctm, args[0]); }
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (fn === OPS.transform) state.ctm = multiply(state.ctm, args);
    else if (pictureOps.has(fn)) {
      // A picture fills the unit square of the space it is painted in.
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(multiply(view, state.ctm), x, y)), xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
      pictures.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    }
    else if (fn === OPS.setStrokeRGBColor) state.stroke = hex(args[0]);
    else if (fn === OPS.setFillRGBColor) state.fill = hex(args[0]);
    else if (fn === OPS.setLineWidth) state.width = Number(args[0]) || 0;
    else if (fn === OPS.setDash) state.dashed = Array.isArray(args[0]) && args[0].length > 0 && args[0].some((value: number) => value > 0);
    else if (fn === OPS.beginText) { textMatrix = identity; lineMatrix = identity; }
    else if (fn === OPS.setFont) fontSize = Number(args[1]) || 0;
    else if (fn === OPS.setLeading) leading = Number(args[0]) || 0;
    else if (fn === OPS.setTextMatrix) { const m = (args.length === 6 ? args : Array.from(args[0] ?? identity)) as Matrix; textMatrix = [...m] as Matrix; lineMatrix = [...m] as Matrix; }
    else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
      if (fn === OPS.setLeadingMoveText) leading = -Number(args[1]) || 0;
      lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]); textMatrix = [...lineMatrix] as Matrix;
    } else if (fn === OPS.nextLine) { lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, 0, -leading]); textMatrix = [...lineMatrix] as Matrix; }
    else if (textOps.has(fn)) {
      if (fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) { lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, 0, -leading]); textMatrix = [...lineMatrix] as Matrix; }
      const glyphs: unknown[] = fn === OPS.nextLineSetSpacingShowText ? args[2] ?? [] : args[0] ?? [];
      let advance = 0, text = "", kern = 0, from = 0, piece = "";
      const pieces: Array<{ from: number; to: number; text: string }> = [];
      const close = () => { if (piece.trim()) pieces.push({ from, to: advance, text: piece.trim() }); piece = ""; };
      for (const glyph of glyphs) {
        if (typeof glyph === "number") { if (-glyph / 1000 >= WORD_GAP) close(); advance -= glyph * fontSize / 1000; if (text) kern = Math.max(kern, -glyph / 1000); }
        else if (glyph && typeof glyph === "object") {
          const g = glyph as { unicode?: string; width?: number };
          if (!piece) from = advance;
          text += g.unicode ?? ""; piece += g.unicode ?? ""; advance += (g.width ?? 0) * fontSize / 1000;
        }
      }
      close();
      // One drawing command can hold several strings; it only tells the colour of the text along its baseline.
      if (text.trim()) {
        const m = multiply(state.ctm, textMatrix), at = (along: number) => apply(view, ...apply(m, along, 0));
        const [x1, y1] = at(0), [x2, y2] = at(advance);
        const words = pieces.length > 1 ? pieces.map(part => { const [px1, py1] = at(part.from), [px2, py2] = at(part.to); return { x1: px1, y1: py1, x2: px2, y2: py2, text: part.text }; }) : undefined;
        runs.push({ colour: state.fill, x1, y1, x2, y2, text: text.trim(), kern, ...(words ? { words } : {}) });
      }
      textMatrix = multiply(textMatrix, [1, 0, 0, 1, advance, 0]);
    } else if (fn === OPS.constructPath) {
      const paint = args[0], data: ArrayLike<number> | undefined = args[1]?.[0];
      if (!data || (!fill.has(paint) && !stroke.has(paint))) continue;
      const subs: Array<Array<[number, number]>> = [];
      let sub: Array<[number, number]> = [], curves = 0, i = 0;
      // How far the curves reach, by the middle of each: a circle of two halves has both ends of both on one line (the power
      // symbols of the user's reference CPU module, 2026-12-17). Unseen as a circle, no rail of it had a name.
      const bulges: Array<[number, number]> = [];
      const at = (x: number, y: number) => apply(view, ...apply(state.ctm, x, y));
      while (i < data.length) {
        const op = data[i++];
        if (op === 0) { if (sub.length) subs.push(sub); sub = [at(data[i], data[i + 1])]; i += 2; }
        else if (op === 1) { sub.push(at(data[i], data[i + 1])); i += 2; }
        else if (op === 2) {
          const from = sub.at(-1), one = at(data[i], data[i + 1]), two = at(data[i + 2], data[i + 3]), to = at(data[i + 4], data[i + 5]);
          curves++; i += 6;
          // Followed in four steps where it bulges: pins end on the curve (the hollow back of an OR gate), not on its chord.
          if (from) for (const t of [0.25, 0.5, 0.75]) {
            const u = 1 - t, point = [0, 1].map(k => u * u * u * from[k] + 3 * u * u * t * one[k] + 3 * u * t * t * two[k] + t * t * t * to[k]) as [number, number];
            if (t === 0.5) bulges.push(point);
            if (Math.hypot(to[0] - from[0], to[1] - from[1]) > 3 || Math.hypot(from[0] - to[0], from[1] - to[1]) < 0.05) sub.push(point);
          }
          sub.push(to);
        }
        else if (op === 3) { curves++; sub.push(at(data[i + 2], data[i + 3])); i += 4; }
        else if (op === 4) { if (sub.length) sub.push(sub[0]); }
        else break;
      }
      if (sub.length) subs.push(sub);
      const points = subs.flat();
      if (!points.length) continue;
      // Bounds by a loop: a path of 150,000 points overflowed Math.max(...points) (ChatGPT review, 2026-12-02).
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of [...points, ...bulges]) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      const w = maxX - minX, h = maxY - minY;
      // A junction dot: a small filled round shape.
      if (fill.has(paint) && (curves > 0 || points.length >= 8) && Math.max(w, h) <= 6 && Math.min(w, h) >= Math.max(w, h) * 0.6) {
        dots.push({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, size: Math.max(w, h), colour: state.fill });
        continue;
      }
      // A small circle only outlined: the round power symbol the reference uses (the user's company draws a triangle).
      if (!fill.has(paint) && stroke.has(paint) && !state.dashed && curves > 0 && Math.max(w, h) >= 1.5 && Math.max(w, h) <= 9 && Math.min(w, h) >= Math.max(w, h) * 0.7) {
        rings.push({ x: (minX + maxX) / 2, y: (minY + maxY) / 2, size: Math.max(w, h), colour: state.stroke });
      }
      if (!stroke.has(paint) || state.dashed) continue;
      const scale = Math.hypot(state.ctm[0], state.ctm[1]) || 1, path = index;
      for (const line of subs) for (let k = 1; k < line.length; k++) {
        const [x1, y1] = line[k - 1], [x2, y2] = line[k];
        if (Math.hypot(x2 - x1, y2 - y1) < 0.05) continue;
        // The same stroke drawn there and back (the reference CPU module prints every line twice, 2026-12-01) is one stroke.
        const from = `${x1.toFixed(2)},${y1.toFixed(2)}`, to = `${x2.toFixed(2)},${y2.toFixed(2)}`;
        const key = `${state.stroke}|${(state.width * scale).toFixed(2)}|${from < to ? from + to : to + from}`;
        if (drawn.has(key)) continue;
        drawn.add(key);
        segments.push({ x1, y1, x2, y2, colour: state.stroke, width: state.width * scale, path, ...(curves ? { curved: true } : {}) });
      }
    }
  }
  // The strings and their boxes come from the text layer; the colour from the drawing command they lie on. A word printed
  // twice on one spot is one word: the reference CPU module prints its ball numbers twice, and the spare copy of D3 named
  // the power symbol on that ball's line (2026-12-02).
  const texts: CircuitVectorText[] = [], printed = new Set<string>();
  for (const item of (await page.getTextContent()).items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const [a, b, c, d, e, f] = item.transform;
    const along = Math.hypot(a, b), up = Math.hypot(c, d);
    if (!along || !up) continue;
    const ux = a / along * item.width, uy = b / along * item.width, vx = c / up * item.height, vy = d / up * item.height;
    const corners = [[e, f], [e + ux, f + uy], [e + vx, f + vy], [e + ux + vx, f + uy + vy]].map(([x, y]) => apply(view, x, y));
    const origin = apply(view, e, f);
    let colour = "#000000", nearest = 2.5;
    for (const run of runs) { const gap = toSegment(origin[0], origin[1], run); if (gap < nearest) { nearest = gap; colour = run.colour; } }
    const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
    // The text layer writes a space wherever the drawing leaves a little room between two letters, and a tenth of the
    // letter height is enough: one font's W is followed by just that, so a part numbered SWD0 came out as "SW D0", was no
    // Ref Des, and the part had no number and none of its pins was compared (the user's own boards, 2026-12-24). The
    // drawing command spells the word as it is drawn: when the one that starts where the string starts has the same
    // letters and never leaves a fifth of the letter height between two of them, its own spaces are the real ones.
    const str = circuitWordAsDrawn(item.str.trim(), origin, runs);
    const spot = `${str}@${Math.min(...xs).toFixed(1)},${Math.min(...ys).toFixed(1)},${Math.max(...xs).toFixed(1)},${Math.max(...ys).toFixed(1)}`;
    if (printed.has(spot)) continue;
    printed.add(spot);
    const word: CircuitVectorText = { str, colour, size: up, rotated: Math.abs(b) > Math.abs(a), x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    texts.push(...(splitByDrawing(word, runs) ?? [word]));
  }
  return { width: viewport.width, height: viewport.height, segments, dots, rings, texts, ...(pictures.length ? { pictures } : {}) };
}

/** The connections one page of a PDF draws (see readCircuitPageNetlist). */
export async function readCircuitPdfNetlist(pdf: PDFDocumentProxy, pageNumber: number, signal?: AbortSignal): Promise<CircuitPageNetlist> {
  const [page] = nameCircuitPageParts([await readCircuitVectorPage(pdf, pageNumber, signal)]);
  return readCircuitPageNetlist(page!, pageNumber);
}

/** Pages with their tailed Ref Des (R24_A1B1) marked: by the tails given, or by those the pages themselves show, taken together. */
export function nameCircuitPageParts(pages: ReadonlyArray<CircuitVectorPage | null>, partTails?: ReadonlySet<string>) {
  const tails = partTails ?? new Set(pages.flatMap(page => page ? [...circuitPartTails(page.texts.map(text => ({ str: text.str, x: text.x0, y: text.y0, width: text.x1 - text.x0, height: text.y1 - text.y0 })))] : []));
  return tails.size ? pages.map(page => page && { ...page, texts: page.texts.map(text => ({ ...text, str: markCircuitPartNames(text.str, tails) })) }) : [...pages];
}

/**
 * The two pages of a compared pair, read with one ruler (shareCircuitPageScale): each side's reading, or null when that
 * side could not be read. Cancelling still stops it.
 */
export async function readCircuitPdfNetlistPair(base: { pdf: PDFDocumentProxy; page: number }, work: { pdf: PDFDocumentProxy; page: number }, signal?: AbortSignal, partTails?: ReadonlySet<string>) {
  const read0 = (await Promise.allSettled([readCircuitVectorPage(base.pdf, base.page, signal), readCircuitVectorPage(work.pdf, work.page, signal)]))
    .map(result => result.status === "fulfilled" ? result.value : null);
  signal?.throwIfAborted();
  const pages = nameCircuitPageParts(read0, partTails);
  shareCircuitPageScale(pages.filter((page): page is CircuitVectorPage => page !== null));
  const read = (page: CircuitVectorPage | null, pageNumber: number) => { if (!page) return null; try { return readCircuitPageNetlist(page, pageNumber); } catch { return null; } };
  return { base: read(pages[0], base.page), work: read(pages[1], work.page) };
}
