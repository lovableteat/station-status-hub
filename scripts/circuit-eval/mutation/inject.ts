/**
 * Mutation benchmark, the injection: one page of a PDF with exactly one thing changed on purpose, handed to the product
 * as if it were another PDF.
 *
 * The product reads a page three ways (circuitPdfPageText.ts, circuitPdfNetlistReader.ts, circuitPdfLocalDiffReader.ts):
 * its words from page.getTextContent(), its strokes and the colour of its words from page.getOperatorList(), and its
 * pixels from page.render(). mutatedPdf() wraps a pdf.js document so the chosen page answers all three with the same
 * change: the text layer and the operator list are altered copies, and the drawing is the real page painted without the
 * commands that were taken out, with what was put in painted over it. Every other page, and everything else the product
 * asks of the page, is the real thing.
 *
 * Nothing of the product's reading or comparing is done here. scanPage() only finds WHERE things are in the page's
 * commands (which command prints which word, which command strokes which line), so a change can be made to them; it
 * follows the transforms of the page the way any PDF reader must.
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export interface Box { x: number; y: number; width: number; height: number }
export type Matrix = [number, number, number, number, number, number];

const identity: Matrix = [1, 0, 0, 1, 0, 0];
const multiply = (m: readonly number[], n: readonly number[]): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: readonly number[], x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const invert = (m: readonly number[]): Matrix => {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
};
const hex = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#000000";

/** One path-painting command: where it paints (points from the top left of the displayed page) and how. */
export interface RawPath {
  op: number; stroke: boolean; fill: boolean; x0: number; y0: number; x1: number; y1: number;
  /** Its two ends when the command strokes one straight segment and nothing else. */
  single: { x1: number; y1: number; x2: number; y2: number } | null;
  colour: string; width: number; dashed: boolean;
  /** From page points back to the numbers this command is written in. */
  toUser: Matrix;
}
/** One text-showing command: its string, its baseline (page points) and its ink. */
export interface RawRun { op: number; text: string; x1: number; y1: number; x2: number; y2: number; colour: string; font: string; units: number; chars: number }
/** One item of the text layer with a string: its box (fractions of the page) and the command that prints it. */
export interface RawItem {
  index: number; str: string; box: Box;
  /** Baseline start, the direction it runs in and the direction its letters stand up in (page points, unit vectors). */
  ox: number; oy: number; ux: number; uy: number; vx: number; vy: number;
  width: number; height: number;
  /** The one command that prints exactly this string here; null when there is none or more than one. */
  op: number | null;
  /** The same string is printed on the same spot more than once. */
  twin: boolean;
}
export interface RawPage {
  page: number; width: number; height: number; view: Matrix; ops: number; endCtm: Matrix;
  paths: RawPath[]; pathAt: Map<number, RawPath>; runs: RawRun[]; runAt: Map<number, RawRun>; items: RawItem[]; itemAt: Map<number, RawItem>;
  /** Advance widths (thousandths of the font size) of every letter each font prints on this page. */
  glyphs: Map<string, Map<string, number>>;
}

interface OperatorList { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }
interface TextItem { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean }
interface Glyph { unicode?: string; width?: number }

/** Where every word and every painted path of the page is, in the page's own commands. */
export async function scanPage(pdf: PDFDocumentProxy, pageNumber: number): Promise<RawPage> {
  const [{ OPS }, page] = await Promise.all([import("pdfjs-dist"), pdf.getPage(pageNumber)]);
  const viewport = page.getViewport({ scale: 1 }), view = viewport.transform as unknown as Matrix;
  const list = await page.getOperatorList() as unknown as OperatorList;
  type State = { ctm: Matrix; stroke: string; fill: string; width: number; dashed: boolean };
  let state: State = { ctm: identity, stroke: "#000000", fill: "#000000", width: 1, dashed: false };
  const stack: State[] = [];
  let font = "", fontSize = 0, textMatrix: Matrix = identity, lineMatrix: Matrix = identity, leading = 0, annotation = false;
  const fills = new Set<number>([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const strokes = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const textOps = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  const paths: RawPath[] = [], runs: RawRun[] = [], glyphs = new Map<string, Map<string, number>>();
  for (let index = 0; index < list.fnArray.length; index++) {
    const fn = list.fnArray[index], args = (list.argsArray[index] ?? []) as unknown[];
    if (fn === OPS.beginAnnotation) { annotation = true; continue; }
    if (fn === OPS.endAnnotation) { annotation = false; continue; }
    if (annotation) continue;
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) { stack.push({ ...state }); if (fn === OPS.paintFormXObjectBegin && (args[0] as number[] | undefined)?.length === 6) state.ctm = multiply(state.ctm, args[0] as number[]); }
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (fn === OPS.transform) state.ctm = multiply(state.ctm, args as number[]);
    else if (fn === OPS.setStrokeRGBColor) state.stroke = hex(args[0]);
    else if (fn === OPS.setFillRGBColor) state.fill = hex(args[0]);
    else if (fn === OPS.setLineWidth) state.width = Number(args[0]) || 0;
    else if (fn === OPS.setDash) state.dashed = Array.isArray(args[0]) && args[0].length > 0 && args[0].some((value: number) => value > 0);
    else if (fn === OPS.beginText) { textMatrix = identity; lineMatrix = identity; }
    else if (fn === OPS.setFont) { font = String(args[0] ?? ""); fontSize = Number(args[1]) || 0; }
    else if (fn === OPS.setLeading) leading = Number(args[0]) || 0;
    else if (fn === OPS.setTextMatrix) { const m = (args.length === 6 ? args : Array.from((args[0] ?? identity) as ArrayLike<number>)) as Matrix; textMatrix = [...m] as Matrix; lineMatrix = [...m] as Matrix; }
    else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
      if (fn === OPS.setLeadingMoveText) leading = -Number(args[1]) || 0;
      lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]); textMatrix = [...lineMatrix] as Matrix;
    } else if (fn === OPS.nextLine) { lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, 0, -leading]); textMatrix = [...lineMatrix] as Matrix; }
    else if (textOps.has(fn)) {
      if (fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) { lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, 0, -leading]); textMatrix = [...lineMatrix] as Matrix; }
      const shown = (fn === OPS.nextLineSetSpacingShowText ? args[2] ?? [] : args[0] ?? []) as Array<Glyph | number | null>;
      let advance = 0, text = "", units = 0, chars = 0;
      const widths = glyphs.get(font) ?? new Map<string, number>();
      glyphs.set(font, widths);
      for (const glyph of shown) {
        if (typeof glyph === "number") advance -= glyph * fontSize / 1000;
        else if (glyph && typeof glyph === "object") {
          text += glyph.unicode ?? ""; advance += (glyph.width ?? 0) * fontSize / 1000; units += glyph.width ?? 0; chars++;
          if (glyph.unicode && glyph.unicode.length === 1 && glyph.width) widths.set(glyph.unicode, glyph.width);
        }
      }
      if (text.trim() && fn === OPS.showText) {
        const m = multiply(state.ctm, textMatrix);
        const [x1, y1] = apply(view, ...apply(m, 0, 0)), [x2, y2] = apply(view, ...apply(m, advance, 0));
        runs.push({ op: index, text: text.trim(), x1, y1, x2, y2, colour: state.fill, font, units, chars });
      }
      textMatrix = multiply(textMatrix, [1, 0, 0, 1, advance, 0]);
    } else if (fn === OPS.constructPath) {
      const paint = args[0] as number, data = (args[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!data || (!fills.has(paint) && !strokes.has(paint))) continue;
      const total = multiply(view, state.ctm);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, i = 0, moves = 0, lines = 0, other = 0;
      const ends: Array<[number, number]> = [];
      const see = (x: number, y: number) => { const point = apply(total, x, y); if (point[0] < minX) minX = point[0]; if (point[0] > maxX) maxX = point[0]; if (point[1] < minY) minY = point[1]; if (point[1] > maxY) maxY = point[1]; return point; };
      while (i < data.length) {
        const op = data[i++];
        if (op === 0) { moves++; ends.push(see(data[i], data[i + 1])); i += 2; }
        else if (op === 1) { lines++; ends.push(see(data[i], data[i + 1])); i += 2; }
        else if (op === 2) { other++; see(data[i], data[i + 1]); see(data[i + 2], data[i + 3]); see(data[i + 4], data[i + 5]); i += 6; }
        else if (op === 3) { other++; see(data[i], data[i + 1]); see(data[i + 2], data[i + 3]); i += 4; }
        else if (op === 4) other++;
        else break;
      }
      if (minX === Infinity) continue;
      const single = moves === 1 && lines === 1 && !other && strokes.has(paint) && !fills.has(paint) ? { x1: ends[0][0], y1: ends[0][1], x2: ends[1][0], y2: ends[1][1] } : null;
      paths.push({ op: index, stroke: strokes.has(paint), fill: fills.has(paint), x0: minX, y0: minY, x1: maxX, y1: maxY, single, colour: state.stroke,
        width: state.width * (Math.hypot(state.ctm[0], state.ctm[1]) || 1), dashed: state.dashed, toUser: invert(total) });
    }
  }
  const content = await page.getTextContent();
  const items: RawItem[] = [];
  (content.items as unknown as TextItem[]).forEach((item, index) => {
    if (typeof item.str !== "string" || !item.str.trim()) return;
    const [a, b, c, d, e, f] = item.transform;
    const along = Math.hypot(a, b), up = Math.hypot(c, d);
    if (!along || !up || ![along, up, e, f, item.width, item.height].every(Number.isFinite)) return;
    const [ox, oy] = apply(view, e, f);
    const linear = (x: number, y: number): [number, number] => [view[0] * x + view[2] * y, view[1] * x + view[3] * y];
    const [ux, uy] = linear(a / along, b / along), [vx, vy] = linear(c / up, d / up);
    const word: RawItem = { index, str: item.str, box: { x: 0, y: 0, width: 0, height: 0 }, ox, oy, ux, uy, vx, vy, width: item.width, height: item.height, op: null, twin: false };
    word.box = itemBox({ width: viewport.width, height: viewport.height }, word, item.width);
    items.push(word);
  });
  for (const item of items) {
    const text = item.str.trim();
    const same = runs.filter(run => run.text === text && Math.hypot(run.x1 - item.ox, run.y1 - item.oy) <= 1.5);
    item.op = same.length === 1 ? same[0].op : null;
    item.twin = items.some(other => other !== item && other.str.trim() === text && Math.abs(other.box.x - item.box.x) < 0.0006 && Math.abs(other.box.y - item.box.y) < 0.0006);
  }
  return { page: pageNumber, width: viewport.width, height: viewport.height, view, ops: list.fnArray.length, endCtm: state.ctm, paths, pathAt: new Map(paths.map(path => [path.op, path])),
    runs, runAt: new Map(runs.map(run => [run.op, run])), items, itemAt: new Map(items.map(item => [item.index, item])), glyphs };
}

/** The box of a word (fractions of the page) were it `width` points long: as the product's text reader places it. */
export function itemBox(size: { width: number; height: number }, item: Pick<RawItem, "ox" | "oy" | "ux" | "uy" | "vx" | "vy" | "height">, width: number): Box {
  const corners = [[0, 0], [width, 0], [0, item.height], [width, item.height]].map(([along, up]) => [item.ox + item.ux * along + item.vx * up, item.oy + item.uy * along + item.vy * up]);
  const xs = corners.map(point => point[0] / size.width), ys = corners.map(point => point[1] / size.height);
  const left = Math.min(...xs), top = Math.min(...ys);
  return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/**
 * One change to one page. Words are named by their index in the text layer, paths by the index of their command.
 * `textAdds`: a word in the lettering of the word `like`, starting (dx, dy) points from where `like` starts.
 * `pathEdits`: a command stroking one straight segment, made to stroke another one (page points).
 */
export interface MutationSpec {
  textEdits: Array<{ item: number; str: string }>;
  textRemovals: number[];
  textAdds: Array<{ like: number; str: string; dx: number; dy: number }>;
  pathRemovals: number[];
  pathEdits: Array<{ op: number; x1: number; y1: number; x2: number; y2: number }>;
}
export const emptySpec = (): MutationSpec => ({ textEdits: [], textRemovals: [], textAdds: [], pathRemovals: [], pathEdits: [] });

const unitsOf = (raw: RawPage, run: RawRun, text: string) => {
  const widths = raw.glyphs.get(run.font), mean = run.chars ? run.units / run.chars : 500;
  let total = 0;
  for (const letter of text) total += widths?.get(letter) ?? mean;
  return total;
};
/** How long (points) the word of `item` is once it reads `text`: by the widths its own font gives each letter on this page. */
export function editedWidth(raw: RawPage, item: RawItem, text: string) {
  const run = item.op === null ? undefined : raw.runAt.get(item.op), before = run ? unitsOf(raw, run, item.str.trim()) : 0;
  return run && before > 0 ? item.width * unitsOf(raw, run, text) / before : item.width * text.length / Math.max(1, item.str.trim().length);
}
/** The box the word of `item` has once it reads `text`. */
export const editedBox = (raw: RawPage, item: RawItem, text: string) => itemBox(raw, item, editedWidth(raw, item, text));
/** The box of a word added in the lettering of `like`, (dx, dy) points from it. */
export const addedBox = (raw: RawPage, like: RawItem, text: string, dx: number, dy: number) => itemBox(raw, { ...like, ox: like.ox + dx, oy: like.oy + dy }, editedWidth(raw, like, text));

type Paint = { op: number; kind: "text"; str: string; ox: number; oy: number; ux: number; uy: number; width: number; size: number; colour: string; font: string }
  | { op: number; kind: "line"; x1: number; y1: number; x2: number; y2: number; width: number; colour: string };
export interface Injection { raw: RawPage; spec: MutationSpec; skip: Set<number>; paint: Paint[]; added: number[] }

/** Commands appended for one added word: save, transform, fill colour, begin, font, matrix, show, end, restore. */
const ADD_BLOCK = 9, ADD_SHOW = 6;

/** What must not be painted of the real page, and what is painted over it, for one change. */
export function buildInjection(raw: RawPage, spec: MutationSpec): Injection {
  const skip = new Set<number>(), paint: Paint[] = [], added: number[] = [];
  const itemOf = (index: number) => { const item = raw.itemAt.get(index); if (!item || item.op === null) throw new Error(`text item ${index} has no drawing command of its own`); return item as RawItem & { op: number }; };
  for (const edit of spec.textEdits) {
    const item = itemOf(edit.item);
    skip.add(item.op);
    paint.push({ op: item.op, kind: "text", str: edit.str, ox: item.ox, oy: item.oy, ux: item.ux, uy: item.uy, width: editedWidth(raw, item, edit.str), size: item.height, colour: raw.runAt.get(item.op)!.colour, font: raw.runAt.get(item.op)!.font });
  }
  for (const index of spec.textRemovals) skip.add(itemOf(index).op);
  spec.textAdds.forEach((add, at) => {
    const like = itemOf(add.like), op = raw.ops + at * ADD_BLOCK + ADD_SHOW;
    added.push(op);
    paint.push({ op, kind: "text", str: add.str, ox: like.ox + add.dx, oy: like.oy + add.dy, ux: like.ux, uy: like.uy, width: editedWidth(raw, like, add.str), size: like.height, colour: raw.runAt.get(like.op)!.colour, font: raw.runAt.get(like.op)!.font });
  });
  for (const op of spec.pathRemovals) { if (!raw.pathAt.has(op)) throw new Error(`command ${op} paints no path`); skip.add(op); }
  for (const edit of spec.pathEdits) {
    const path = raw.pathAt.get(edit.op);
    if (!path?.single) throw new Error(`command ${edit.op} is not one straight stroke`);
    skip.add(edit.op);
    paint.push({ op: edit.op, kind: "line", x1: edit.x1, y1: edit.y1, x2: edit.x2, y2: edit.y2, width: path.width, colour: path.colour });
  }
  return { raw, spec, skip, paint, added };
}

/** The page's text layer with the change made. */
function mutatedItems(injection: Injection, items: readonly TextItem[]): TextItem[] {
  const { raw, spec } = injection, edits = new Map(spec.textEdits.map(edit => [edit.item, edit.str])), removed = new Set(spec.textRemovals), out: TextItem[] = [];
  items.forEach((item, index) => {
    if (removed.has(index)) return;
    const text = edits.get(index);
    out.push(text === undefined ? item : { ...item, str: text, width: editedWidth(raw, raw.itemAt.get(index)!, text) });
  });
  for (const add of spec.textAdds) {
    const like = items[add.like], linear = invert([raw.view[0], raw.view[1], raw.view[2], raw.view[3], 0, 0]);
    const transform = [...like.transform];
    transform[4] += linear[0] * add.dx + linear[2] * add.dy; transform[5] += linear[1] * add.dx + linear[3] * add.dy;
    out.push({ ...like, str: add.str, width: editedWidth(raw, raw.itemAt.get(add.like)!, add.str), transform, hasEOL: false });
  }
  return out;
}

/** The page's operator list with the change made. No command moves: a filter built on it fits the real page's drawing. */
async function mutatedOperators(injection: Injection, list: OperatorList): Promise<OperatorList> {
  const { OPS } = await import("pdfjs-dist");
  const { raw, spec } = injection, fnArray = Array.from(list.fnArray), argsArray = Array.from(list.argsArray);
  const lettering = (item: RawItem, text: string) => {
    const run = raw.runAt.get(item.op!)!, widths = raw.glyphs.get(run.font), mean = run.chars ? run.units / run.chars : 500;
    return [...text].map(letter => ({ unicode: letter, fontChar: letter, width: widths?.get(letter) ?? mean, isSpace: letter === " " }));
  };
  for (const edit of spec.textEdits) { const item = raw.itemAt.get(edit.item)!; argsArray[item.op!] = [lettering(item, edit.str)]; }
  for (const index of spec.textRemovals) argsArray[raw.itemAt.get(index)!.op!] = [[]];
  for (const op of spec.pathRemovals) { const args = argsArray[op] as unknown[]; argsArray[op] = [args[0], [new Float32Array(0)], args[2]]; }
  for (const edit of spec.pathEdits) {
    const args = argsArray[edit.op] as unknown[], path = raw.pathAt.get(edit.op)!;
    const from = apply(path.toUser, edit.x1, edit.y1), to = apply(path.toUser, edit.x2, edit.y2);
    argsArray[edit.op] = [args[0], [new Float32Array([0, from[0], from[1], 1, to[0], to[1]])], new Float32Array([Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])])];
  }
  for (const add of spec.textAdds) {
    const like = raw.itemAt.get(add.like)!, run = raw.runAt.get(like.op!)!, width = editedWidth(raw, like, add.str);
    // Text space laid on the page: x along the word's baseline, one unit one point, from where the word starts.
    const place: Matrix = [like.ux, like.uy, -like.uy, like.ux, like.ox + add.dx, like.oy + add.dy];
    const push = (fn: number, args: unknown) => { fnArray.push(fn); argsArray.push(args); };
    push(OPS.save, null);
    push(OPS.transform, multiply(invert(multiply(raw.view, raw.endCtm)), place));
    push(OPS.setFillRGBColor, [run.colour]);
    push(OPS.beginText, null);
    push(OPS.setFont, [run.font, 1]);
    push(OPS.setTextMatrix, [[1, 0, 0, 1, 0, 0]]);
    push(OPS.showText, [[{ unicode: add.str, fontChar: add.str, width: width * 1000, isSpace: false }]]);
    push(OPS.endText, null);
    push(OPS.restore, null);
  }
  return { ...list, fnArray, argsArray };
}

interface RenderParameters { canvas?: HTMLCanvasElement | null; canvasContext?: CanvasRenderingContext2D; viewport: { scale: number }; transform?: number[]; operationsFilter?: (index: number) => boolean; [key: string]: unknown }

/** What was put in, painted over the page pdf.js drew: only what the caller's own filter lets through, like any other command. */
interface LoadedFont { loadedName?: string; fallbackName?: string; systemFontInfo?: { css?: string }; bold?: boolean; black?: boolean; italic?: boolean }
/** The lettering pdf.js itself paints a font with (its canvas setFont), so a changed word looks like the words around it. */
function letteringOf(page: PDFPageProxy, name: string, size: number) {
  try {
    const stores = page as unknown as Record<"commonObjs" | "objs", { has(name: string): boolean; get(name: string): LoadedFont }>;
    const store = name.startsWith("g_") ? stores.commonObjs : stores.objs, font = store.has(name) ? store.get(name) : null;
    if (font) return `${font.italic ? "italic" : "normal"} ${font.black ? "900" : font.bold ? "bold" : "normal"} ${size}px ${font.systemFontInfo?.css || `"${font.loadedName || "sans-serif"}", ${font.fallbackName || "sans-serif"}`}`;
  } catch { /* the font is not loaded yet: plain lettering */ }
  return `${size}px Arial, Helvetica, sans-serif`;
}

function paintOver(page: PDFPageProxy, injection: Injection, parameters: RenderParameters, allowed: ((index: number) => boolean) | undefined) {
  const context = parameters.canvasContext ?? parameters.canvas?.getContext("2d");
  if (!context) return;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  const transform = parameters.transform;
  if (transform) context.transform(transform[0], transform[1], transform[2], transform[3], transform[4], transform[5]);
  context.scale(parameters.viewport.scale, parameters.viewport.scale);
  for (const item of injection.paint) {
    if (allowed && !allowed(item.op)) continue;
    if (item.kind === "line") {
      context.beginPath(); context.lineWidth = item.width; context.lineCap = "round"; context.strokeStyle = item.colour; context.setLineDash([]);
      context.moveTo(item.x1, item.y1); context.lineTo(item.x2, item.y2); context.stroke();
    } else {
      context.save();
      context.translate(item.ox, item.oy); context.rotate(Math.atan2(item.uy, item.ux));
      context.font = letteringOf(page, item.font, item.size); context.textBaseline = "alphabetic"; context.fillStyle = item.colour;
      const measured = context.measureText(item.str).width || 1;
      // Never wider than the text layer says the word is: the product does not compare words as pixels inside their boxes.
      context.scale(item.width / measured, 1);
      context.fillText(item.str, 0, 0);
      context.restore();
    }
  }
  context.restore();
}

function mutatedPage(page: PDFPageProxy, injection: Injection): PDFPageProxy {
  let operators: Promise<OperatorList> | null = null, texts: Promise<unknown> | null = null;
  return new Proxy(page, { get(target, property) {
    if (property === "getOperatorList") return () => (operators ??= (target.getOperatorList() as unknown as Promise<OperatorList>).then(list => mutatedOperators(injection, list)));
    if (property === "getTextContent") return () => (texts ??= target.getTextContent().then(content => ({ ...content, items: mutatedItems(injection, content.items as unknown as TextItem[]) })));
    if (property === "render") return (parameters: RenderParameters) => {
      const allowed = parameters.operationsFilter;
      const task = target.render({ ...parameters, operationsFilter: (index: number) => !injection.skip.has(index) && (allowed ? allowed(index) : true) } as unknown as Parameters<PDFPageProxy["render"]>[0]);
      return { promise: task.promise.then(() => paintOver(target, injection, parameters, allowed)), cancel: (delay?: number) => task.cancel(delay) };
    };
    const value = Reflect.get(target, property, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

/** The document with one page changed. Everything else is the real document. */
export function mutatedPdf(pdf: PDFDocumentProxy, injection: Injection): PDFDocumentProxy {
  let changed: Promise<PDFPageProxy> | null = null;
  return new Proxy(pdf, { get(target, property) {
    if (property === "getPage") return (pageNumber: number) => pageNumber === injection.raw.page ? (changed ??= target.getPage(pageNumber).then(page => mutatedPage(page, injection))) : target.getPage(pageNumber);
    const value = Reflect.get(target, property, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

/** The document with one page wrapped and nothing changed: what an unchanged page looks like to the product through the wrapper. */
export const passThrough = (pdf: PDFDocumentProxy, pageNumber: number) => mutatedPdf(pdf, { raw: { page: pageNumber } as RawPage, spec: emptySpec(), skip: new Set(), paint: [], added: [] });

/** A box around some boxes. */
export function unionBox(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x, height: Math.max(...boxes.map(box => box.y + box.height)) - y };
}
