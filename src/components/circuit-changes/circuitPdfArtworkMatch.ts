import type { CircuitPdfSheetMatch } from "./circuitPdfAlign";
import { titleKeysEquivalent, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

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

const caption = (sheet: CircuitPdfSheetIdentity) => sheet.title.trim().toUpperCase().replace(/[_\s]+/g, " ");
const sizeKey = (art: CircuitPdfArtworkSignature) => art.width + "×" + art.height;
function counts(keys: string[]) {
  const result = new Map<string, number>();
  for (const key of keys) result.set(key, (result.get(key) ?? 0) + 1);
  return result;
}

/** A physical file may be a fragment, even if it contains many drawings. Determine completeness from what is printed. */
function editionEvidence(pages: readonly CircuitPdfSheetIdentity[]): (sheet: CircuitPdfSheetIdentity) => boolean {
  const total = pages.length;
  const printed = new Set(pages.map(sheet => sheet.printedPage));
  if (total < 2 || printed.size !== total || pages.some(sheet => sheet.printedPage === null ||
      sheet.printedPage < 1 || sheet.printedPage > total || (sheet.printedTotal !== null && sheet.printedTotal !== total))) return () => false;
  if (pages.every(sheet => sheet.printedTotal === total)) return () => true;
  // Some complete CAD books have only page numbers. Check their own printed directory spans the physical
  // book, and that it agrees with multiple independently printed drawing titles. A list in a fragment is insufficient.
  const entries = pages.flatMap(sheet => sheet.isIndex ? sheet.contentsEntries ?? [] : []);
  if (!entries.length || entries.some(entry => entry.first < 1 || entry.last > total)) return () => false;
  const listed = new Set<number>();
  for (const entry of entries) for (let p = entry.first; p <= entry.last; p++) listed.add(p);
  const first = Math.min(...listed);
  // A front cover or contents pages can precede the first listed drawing.
  if (first > 3 || !pages.every(sheet => sheet.isIndex || sheet.printedPage! < first || listed.has(sheet.printedPage!))) return () => false;
  const directAgreement = (sheet: CircuitPdfSheetIdentity) => !sheet.titleConflict && sheet.titleSource === "field" &&
    sheet.titleAlternatives?.some(label => label.source === "contents" && !label.range && titleKeysEquivalent(label.text, sheet.title));
  if (pages.filter(directAgreement).length < 3) return () => false;
  return sheet => !sheet.titleConflict && (Boolean(directAgreement(sheet)) || Boolean(sheet.contentsCheckedAroundPage &&
    sheet.titleAlternatives?.some(label => label.source === "contents" && titleKeysEquivalent(label.text, sheet.title))));
}

/** A copied directory cannot establish provenance. Neighbouring, independently matched circuits can anchor a local section. */
function anchoredSection(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[],
  textual: readonly CircuitPdfSheetMatch[], i: number, j: number) {
  const printed = working[j].printedPage;
  if (printed === null || baseline[i].printedPage !== printed) return false;
  const anchor = (delta: number) => {
    const b = baseline[i + delta], w = working[j + delta];
    if (!b || !w || b.artwork || w.artwork || b.isIndex || w.isIndex || b.titleConflict || w.titleConflict ||
        b.referenceOnly || w.referenceOnly || b.printedPage !== printed + delta || w.printedPage !== printed + delta ||
        textual[j + delta]?.page !== i + delta + 1) return false;
    const other = new Set(b.tokens);
    const shared = [...new Set(w.tokens.filter(token => other.has(token)))];
    const refs = shared.filter(token => /^(?:C|D|F|J|L|Q|R|U)\d{2,6}(?:_[A-Z]\d+)?$/.test(token));
    const signals = shared.filter(token => /^[A-Z][A-Z0-9]*_[A-Z0-9_+#-]{3,}$/.test(token) &&
      !/^(?:NV_PN|NO_STUFF|SHEET_TITLE|DOC_NO|PART_NUMBER|PROJECT_NAME)$/.test(token));
    return refs.length >= 1 && signals.length >= 2;
  };
  if (anchor(-1) && anchor(1)) return true;
  if (printed === 1 && i === 0 && j === 0) return anchor(1) && anchor(2);
  return printed === working[j].printedTotal && printed === baseline[i].printedTotal &&
    j === working.length - 1 && i === baseline.length - 1 && anchor(-1) && anchor(-2);
}

/** Existing text assignments own their baseline. A single dominant illustration must agree across many interior regions
 * and identify one page in both directions, ahead of competing graphics. PDF page order is never evidence. */
export function matchCircuitArtwork(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[], textual: CircuitPdfSheetMatch[], incompatible: (a: CircuitPdfSheetIdentity, b: CircuitPdfSheetIdentity) => boolean): CircuitPdfSheetMatch[] {
  const base = baseline.flatMap((sheet, i) => sheet.artwork && !sheet.referenceOnly && !sheet.isIndex ? [{ i, art: sheet.artwork }] : []);
  const work = working.flatMap((sheet, i) => sheet.artwork && !sheet.referenceOnly && !sheet.isIndex ? [{ i, art: sheet.artwork }] : []);
  if (!base.length || !work.length) return textual;
  const baselineNames = counts(baseline.map(caption)), workingNames = counts(working.map(caption));
  const baselineSizes = counts(base.map(({art}) => sizeKey(art))), workingSizes = counts(work.map(({art}) => sizeKey(art)));
  const establishedWorkEdition = editionEvidence(working);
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
    const left = row.page === null ? undefined : baseline[row.page-1]?.artwork, right = working[j].artwork;
    if (row.page === null || !left || !right) return row;
    return { ...row, page:null, reason:"ambiguous", baselineTitle:"", baselinePrintedPage:null, baselineTitleSource:undefined,
      candidateDiagnostic:{baselinePage:row.page,reason:"文字線索相符，仍需核對兩頁的主插圖",score:similarity(left,right)} };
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
    const exactPixels = exactSize && art.sha256 === other.sha256;
    const name = caption(working[j]);
    const specific = name.length >= 4 && !/^(?:(?:FIG(?:URE)?|PAGE|SHEET|圖|頁|第)\s*#?\s*\d+\s*[頁圖]?|OVERVIEW|POWER|BLOCK DIAGRAM|SCHEMATIC|UNTITLED)$/iu.test(name);
    const confirmedCaption = specific && name === caption(baseline[i])
      && (working[j].titleSource !== "contents" || baseline[i].titleSource !== "contents");
    const samePrintedPage = working[j].printedPage !== null && working[j].printedPage === baseline[i].printedPage;
    const captionUnique = confirmedCaption && baselineNames.get(name) === 1;
    const independent = confirmedCaption && (captionUnique || samePrintedPage);
    // A fragment may omit the original sibling that owns this figure and title, regardless of extra unrelated pages.
    const unverifiedScope = !exactPixels && !establishedWorkEdition(working[j]) && !anchoredSection(baseline,working,textual,i,j);
    const comparable = aspect >= .95 && aspect <= 1.05 && independent && !unverifiedScope;
    const margin = Math.min(r.score - r.second, opposing.score - opposing.second);
    const onlySize = exactSize && baselineSizes.get(sizeKey(art)) === 1 && workingSizes.get(sizeKey(art)) === 1;
    // Re-encoding can lower the image score. Allow a modest drop only with corroborating printed identity,
    // mutually distinct competitors and a native size occurring once on each side.
    const compatibleTotals = working[j].printedTotal === null || baseline[i].printedTotal === null || working[j].printedTotal === baseline[i].printedTotal;
    const corroborated = compatibleTotals && baseline.length > 1 && captionUnique && workingNames.get(name) === 1 &&
      samePrintedPage && onlySize && margin >= .20 && !baseline[i].titleConflict && !working[j].titleConflict;
    const threshold = corroborated ? .90 : exactSize ? .93 : .975;
    const decisive = comparable && r.score >= threshold && opposing.best === k && margin >= .10;
    if (reserved.has(candidate) || !decisive || conflict) {
      const hint = { baselinePage: candidate, score: r.score, margin: r.score - r.second, reason: conflict ? "主插圖相近，但圖名或線路線索矛盾" :
        unverifiedScope ? "主插圖有變動，無法由原冊頁碼、目錄或相鄰電路確認來源" :
        !independent ? "主插圖相近，缺少獨立且可確認的圖名" : "主插圖相近，尚未達到唯一配對條件" };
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
