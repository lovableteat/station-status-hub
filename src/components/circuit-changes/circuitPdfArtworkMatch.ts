import type { CircuitPdfSheetMatch } from "./circuitPdfAlign";
import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

/** Local densities of ink and edges in a single embedded illustration, excluding the page frame. */
export interface CircuitPdfArtworkSignature {
  width: number;
  height: number;
  sha256: string;
  ink: Uint8Array;
  edges: Uint8Array;
}

const columns = 72, rows = 54;

/** Extract the internal drawing independently of its placement on the paper. Blank or simple art has no usable signature. */
export function summarizeCircuitArtwork(rgba: Uint8Array, width: number, height: number, sha256: string): CircuitPdfArtworkSignature | undefined {
  if (!sha256 || width < 180 || height < 100 || rgba.length !== width * height * 4) return;
  const ink = new Float64Array(columns * rows), edge = new Float64Array(ink.length), samples = new Uint32Array(ink.length);
  const stride = Math.max(1, Math.floor(Math.sqrt(width * height / 600_000)));
  const tone = (p: number) => {
    const amount = (255 - Math.min(rgba[p], rgba[p + 1], rgba[p + 2])) * rgba[p + 3] / 255;
    return amount < 15 ? 0 : amount;
  };
  for (let y = stride; y < height - stride; y += stride) {
    const row = Math.floor(y * rows / height) * columns;
    for (let x = stride; x < width - stride; x += stride) {
      const i = row + Math.floor(x * columns / width), offset = (y * width + x) * 4;
      const current = tone(offset);
      ink[i] += current;
      edge[i] += (Math.abs(current - tone(offset - stride * 4)) + Math.abs(current - tone(offset - stride * width * 4))) / 2;
      samples[i]++;
    }
  }
  const densities = (values: Float64Array) => Uint8Array.from(values, (n, i) => Math.round(n / Math.max(1, samples[i])));
  const lines = densities(edge);
  const sectors = new Set<number>();
  let detailed = 0;
  lines.forEach((v,i) => {
    if (v < 5) return;
    detailed++;
    sectors.add(Math.floor(Math.floor(i / columns) / 9) * 8 + Math.floor((i % columns) / 9));
  });
  if (detailed < 110 || sectors.size < 14) return;
  return { width, height, sha256, ink: densities(ink), edges: lines };
}

function overlap(a: Uint8Array, b: Uint8Array) {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) { intersection += Math.min(a[i], b[i]); union += Math.max(a[i], b[i]); }
  return union ? intersection / union : 0;
}

function similarity(a: CircuitPdfArtworkSignature, b: CircuitPdfArtworkSignature) {
  if (a.width === b.width && a.height === b.height && a.sha256 === b.sha256) return 1;
  return .45 * overlap(a.ink, b.ink) + .55 * overlap(a.edges, b.edges);
}

/** Existing text assignments own their baseline. A single dominant illustration must agree across many interior regions
 * and identify one page in both directions, ahead of competing graphics. Page order and printed numbers do not vote. */
export function matchCircuitArtwork(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[], textual: CircuitPdfSheetMatch[], incompatible: (a: CircuitPdfSheetIdentity, b: CircuitPdfSheetIdentity) => boolean): CircuitPdfSheetMatch[] {
  const base = baseline.flatMap((sheet, i) => sheet.artwork && !sheet.referenceOnly && !sheet.isIndex ? [{ i, art: sheet.artwork }] : []);
  const work = working.flatMap((sheet, i) => sheet.artwork && !sheet.referenceOnly && !sheet.isIndex ? [{ i, art: sheet.artwork }] : []);
  if (!base.length || !work.length) return textual;
  const rank = () => ({ best: -1, score: 0, second: 0 });
  const forward = work.map(rank), reverse = base.map(rank);
  const record = (r: ReturnType<typeof rank>, i: number, score: number) => {
    if (score > r.score) { r.second = r.score; r.score = score; r.best = i; }
    else r.second = Math.max(r.second, score);
  };
  work.forEach(({ art }, j) => base.forEach(({ art: other }, i) => {
    const s = similarity(art, other);
    record(forward[j], i, s); record(reverse[i], j, s);
  }));
  const result = textual.map((row,j): CircuitPdfSheetMatch => {
    // A few labels over a reused illustration travel with the illustration. Their text alone cannot establish page identity.
    if (row.page === null || row.reason !== "content" || !working[j].artwork || !baseline[row.page-1]?.artwork) return row;
    return { ...row, page:null, reason:"ambiguous", baselineTitle:"", baselinePrintedPage:null, baselineTitleSource:undefined,
      candidateDiagnostic:{baselinePage:row.page,reason:"主插圖內的共用標示缺少獨立圖名佐證",score:0} };
  });
  const reserved = new Set(result.map(row => row.page));
  work.forEach(({ i: j, art }, k) => {
    const r = forward[k];
    if (result[j].page !== null || r.best < 0 || r.score < .65) return;
    const { i, art: other } = base[r.best], opposing = reverse[r.best];
    const candidate = i + 1;
    const conflict = incompatible(baseline[i], working[j]);
    const exactSize = art.width === other.width && art.height === other.height;
    const aspect = (art.width / art.height) / (other.width / other.height);
    const threshold = exactSize ? .93 : .975;
    const caption = (sheet: CircuitPdfSheetIdentity) => sheet.title.trim().toUpperCase().replace(/[_\s]+/g, " ");
    const name = caption(working[j]);
    const specific = name.length >= 4 && !/^(?:(?:FIG(?:URE)?|PAGE|SHEET|圖|頁|第)\s*#?\s*\d+\s*[頁圖]?|OVERVIEW|POWER|BLOCK DIAGRAM|SCHEMATIC|UNTITLED)$/iu.test(name);
    const confirmedCaption = specific && name === caption(baseline[i])
      && (working[j].titleSource !== "contents" || baseline[i].titleSource !== "contents");
    const samePrintedPage = working[j].printedPage !== null && working[j].printedPage === baseline[i].printedPage;
    const captionUnique = confirmedCaption && baseline.filter(sheet => caption(sheet) === name).length === 1;
    const independent = confirmedCaption && (captionUnique || samePrintedPage);
    const comparable = aspect >= .95 && aspect <= 1.05 && independent;
    const decisive = comparable && r.score >= threshold && r.score - r.second >= .10 && opposing.best === k && opposing.score - opposing.second >= .10;
    if (reserved.has(candidate) || !decisive || conflict) {
      const hint = { baselinePage: candidate, score: r.score, margin: r.score - r.second, reason: conflict ? "主插圖相近，但圖名或線路線索矛盾" : !independent ? "主插圖相近，缺少獨立且可確認的圖名" : "主插圖相近，尚未達到唯一配對條件" };
      const original = result[j].candidateDiagnostic;
      result[j] = { ...result[j], candidateDiagnostic: hint, candidateAlternatives: [original, ...(result[j].candidateAlternatives ?? [])].filter(x => x && x.baselinePage !== candidate).slice(0,2) as NonNullable<CircuitPdfSheetMatch["candidateAlternatives"]> };
      return;
    }
    const left = baseline[i], right = working[j];
    result[j] = { page: candidate, reason: "artwork", title: right.title, titleSource: right.titleSource, printedPage: right.printedPage,
      baselineTitle: left.title, baselineTitleSource: left.titleSource, baselinePrintedPage: left.printedPage };
  });
  return result;
}
