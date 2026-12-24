/**
 * 本機比對 (2026-11-19): what differs between a baseline page and the page being compared, found in the browser without
 * any AI request. Two schematic versions share most of their sheets, so sending every pair to a model spent minutes and
 * tokens on pages that are the same. Here the text of both pages is matched string by string and the drawings point by
 * point; only pages that really differ are worth an AI explanation, and identical pages are settled at once, offline.
 *
 * Pure functions: the page reading and drawing is in circuitPdfLocalDiffReader.ts.
 */
import type { CircuitCropRect } from "./circuitPdf";
import { PART_TAIL, plainCircuitNames } from "./circuitPdfPartNames";
import { compareCircuitBoards, type CircuitBoard } from "./circuitPdfBoard";
import { circuitBusPartners, circuitEitherWay, circuitLinePairKey, circuitPairPartners, circuitPairReadable, circuitPinsNotJudged, circuitReadingProblems, compareCircuitLineNames, findCircuitDuplicateParts, isCircuitPlaceholderRef, type CircuitDuplicatePart, type CircuitLineNames, type CircuitNoConnectDifference, type CircuitPageNetlist, type CircuitPinComparison, type CircuitPinDifference, type CircuitPinRead, type CircuitSheetLinkNote } from "./circuitPdfNetlist";

export type CircuitDiffCategory = "connectivity" | "net-name" | "label-name";
/** One string of a page; the box is its top-left corner and size as fractions of the page (0–1). */
export interface CircuitDiffText { str: string; x: number; y: number; width: number; height: number; referenceRuns?: string[] }
export type CircuitTextChangeKind = "changed" | "removed" | "added" | "moved";
export interface CircuitTextChange { kind: CircuitTextChangeKind; before?: CircuitDiffText; after?: CircuitDiffText; checkPlacement?: "swap" | "terminal" | "inferred-ref" }
/**
 * An area whose drawing differs and that no text change explains. `base` / `work`: that version has ink the other lacks.
 * `faint`: the difference is within one pixel of existing lines (a junction dot on a crossing, a line a little longer);
 * it is still a difference and is always reported.
 */
/**
 * `kind` (2026-11-25, the real E1.S pair): "annotation" when what differs is coloured ink on an otherwise grey sheet (a
 * dashed box or note someone drew), "frame" when it is something that did not move while the rest of the sheet did (the
 * border and title block of a sheet whose content was shifted). Neither is a change of the circuit.
 */
export interface CircuitGraphicRegion { box: CircuitCropRect; baseBox?: CircuitCropRect; base: boolean; work: boolean; faint?: boolean; unregistered?: boolean; paintOnly?: boolean; kind?: "annotation" | "frame" | "nudged" }
export interface CircuitLocalPageDiff {
  /**
   * Exact opaque RGB reading of both complete unshifted, unfiltered pages at this inspection resolution. `nudged`: they
   * differ, but no spot is left beyond the differences already found: what differs lies on the words, compared by content
   * ("words"), or is a pixel's offset or a faint colour change of the lines ("lines").
   */
  fullPaint?: { state: "equal" | "different" | "blank" | "unavailable"; width: number; height: number; nudged?: "words" | "lines" };
  /**
   * The text changes that only changed place (contentOnlyText, filled when a page is summarised): the words are compared by
   * content, so they are not differences; where they were and are tells which drawing differences moved with them.
   */
  movedText?: CircuitTextChange[];
  /** Construction words (0402, X7R) and specks taken out when the page is summarised: how many, so a page left with nothing listed is known to pass. */
  leftOut?: number;
  /** Both pages have selectable text, so the strings were matched one by one. */
  textComparable: boolean;
  /** How many words (strings) each drawing has on the page; absent on diffs made before 2026-12-02. */
  words?: { base: number; work: number };
  /** The sheets that are a pasted picture: hardly a word beside the title block, and a picture (isCircuitPictureSheet). */
  pictures?: { base: boolean; work: boolean };
  /** Both pages were drawn at the same size and compared point by point. */
  graphicsComparable: boolean;
  textChanges: CircuitTextChange[];
  regions: CircuitGraphicRegion[];
  /** The two pages have different proportions (another sheet size), so the drawings were not laid over each other. */
  sizeChanged: boolean;
  /**
   * The same circuit drawn differently (2026-11-24, 公版 vs one's own drawing: 「600多項不同每頁都這樣子」): "layout" when
   * most strings sit somewhere else (redrawn, another layout), "style" when the strings stay but most lines differ (another
   * line width, colour or PDF printer). Such pages are compared by content: which Ref Des and net names each side has.
   */
  redrawn?: "layout" | "style";
  /** Ref Des, net names and other words one side has more often than the other (filled for redrawn pages). */
  contentChanges?: CircuitContentChange[];
  /** Parts on both sides whose value label differs (R3410: 2.21KΩ → 100KΩ), whichever way the page was compared. */
  valueChanges?: CircuitValueChange[];
  /** Values printed more often on one side (how many parts carry each), whichever way the page was compared. */
  valueCounts?: CircuitContentChange[];
  /** The value labels and not-fitted marks of each side that no part explains (matchCircuitPartValues), with where they are. */
  valueLeftovers?: CircuitValueLeftovers;
  /** The value read for each part on each side (absent on diffs made before 2026-12-02): a pair's other part is checked by it. */
  valueParts?: CircuitValueParts;
  /** Page numbers compared, for looking up a Ref Des or net that moved to another sheet. */
  pages?: { base: number; work: number };
  /** The Ref Des and net names of each side, for the same look-up across sheets. */
  contents?: { base: string[]; work: string[] };
  /**
   * The names of a side that has words when the other side has none (a scanned sheet beside a drawn one): not compared,
   * but searched across sheets like `contents`, so that side counts as read (ChatGPT review 2026-12-02, round 4).
   */
  indexNames?: { base?: string[]; work?: string[] };
  /** Where each side's title block is (findCircuitTitleBlock); absent: only the far corner counts. */
  titleBlock?: { base: CircuitCropRect | null; work: CircuitCropRect | null };
  /**
   * 依腳位比對 (2026-12-01): which pins every line of each page joins (circuitPdfNetlist.ts), and the two compared on this
   * page pair. A batch reads the line names of all its pages together into `CircuitContentIndex.names`.
   */
  netlists?: { base: CircuitPageNetlist; work: CircuitPageNetlist };
  /**
   * Parts that are one part under two numbers, and how that was told: the number rewritten in place, the same lines on
   * every pin (a sheet laid out again), or the same kind of part drawn right beside where the other drawing has it. In
   * `netlists.work` such a part is called by the reference's number (`own` keeps the checked drawing's).
   */
  renumbered?: Array<{ base: string; work: string; by: "place" | "lines" | "near" }>;
  pins?: CircuitPinComparison;
  /** The drawing of this page pair could not be read at all (listed as 判讀有問題). */
  readFailed?: boolean;
  /**
   * With `readFailed`: the one side whose drawing was read, kept so its not-fitted crosses and power symbols still count
   * and the finding names the side that failed (ChatGPT review 2026-12-02). No pin comparison without both.
   */
  oneSide?: { side: "base" | "work"; netlist: CircuitPageNetlist };
}
/** Value labels and not-fitted marks left without an explanation on each side: `key` as circuitLabelKey writes it. */
export interface CircuitValueLeftovers { base: Array<{ key: string; item: CircuitDiffText }>; work: Array<{ key: string; item: CircuitDiffText }> }
/** The value each side's labels give a Ref Des (`key` as circuitLabelKey writes it); a part with no label read is absent. */
export interface CircuitValueParts { base: Record<string, string>; work: Record<string, string> }
export type CircuitContentType = "refdes" | "net" | "other";
/** One word one side has more often than the other; `item` is where it is on the side that has it. */
export interface CircuitContentChange {
  side: "base" | "work"; token: string; type: CircuitContentType; count: number; item?: CircuitDiffText;
  /** Every occurrence the other side lacks is in the frame (title block, border): not part of the circuit. */
  frame?: boolean;
  /**
   * How the other side writes the same name (U4401 for U4401A, VSS for VSS_1, OE3# for ^OE3#): not a difference, listed
   * once for reference. `token` is then how this side writes it.
   */
  alias?: string;
  /** A value (resistance, capacitance, not fitted) drawn more often on this side: `count` more parts carry it. */
  value?: boolean;
}

const SAME = 0.004;      // the same string within 0.4 % of the page is the same text
const MOVED_MAX = 0.08;  // farther than 8 % it is one text removed and another added, not a move
const PAIR = 0.02;       // a removed and an added string this close are one renamed text
/** One line of clean text: PDF strings can hold control characters and broken surrogate pairs, which the database refuses. */
const collapse = (value: string) => value.replace(/\p{Cc}/gu, " ").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd").replace(/\s+/g, " ").trim();
const center = (item: CircuitDiffText) => ({ x: item.x + item.width / 2, y: item.y + item.height / 2 });
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0; };

/**
 * A whole sheet nudged by the export (another margin) must not make every string "moved": strings that occur once on both
 * pages vote for one common shift, used only when most of them agree.
 */
function commonShift(before: readonly CircuitDiffText[], after: readonly CircuitDiffText[]) {
  const count = (items: readonly CircuitDiffText[]) => { const map = new Map<string, CircuitDiffText[]>(); for (const item of items) map.set(item.str, [...(map.get(item.str) ?? []), item]); return map; };
  const b = count(before), a = count(after);
  const dx: number[] = [], dy: number[] = [];
  for (const [str, items] of b) {
    const other = a.get(str);
    if (items.length !== 1 || other?.length !== 1) continue;
    const from = center(items[0]), to = center(other[0]);
    dx.push(to.x - from.x); dy.push(to.y - from.y);
  }
  if (dx.length < 8) return { dx: 0, dy: 0 };
  const mx = median(dx), my = median(dy);
  if (Math.hypot(mx, my) < 0.0015) return { dx: 0, dy: 0 };
  const agree = dx.filter((value, index) => Math.hypot(value - mx, dy[index] - my) <= 0.003).length;
  return agree >= dx.length * 0.6 ? { dx: mx, dy: my } : { dx: 0, dy: 0 };
}

/** Check physical slots before matching identical names elsewhere: two exchanged pin numbers are still the same set
 * of words. Require a unique opposite reading at both slots after correcting the global shift. */
function swappedLabels(before: CircuitDiffText[], after: CircuitDiffText[], shift: { dx: number; dy: number }): CircuitTextChange[] {
  const eligible = (item: CircuitDiffText) => /^[\w.+#/[\]-]+$/.test(item.str) && /\d|_/.test(item.str);
  const bucket = (x: number, y: number) => `${x},${y}`;
  const targets = new Map<string, CircuitDiffText[]>();
  for (const next of after.filter(eligible)) {
    const key = bucket(Math.floor(next.x / SAME), Math.floor(next.y / SAME));
    const list = targets.get(key);
    if (list) list.push(next); else targets.set(key, [next]);
  }
  const candidates: Array<{ old: CircuitDiffText; next: CircuitDiffText }> = [];
  const claims = new Map<CircuitDiffText, number>();
  for (const old of before.filter(eligible)) {
    const x = old.x + shift.dx, y = old.y + shift.dy, bx = Math.floor(x / SAME), by = Math.floor(y / SAME);
    const nearby: CircuitDiffText[] = [];
    for (let i = bx - 1; i <= bx + 1; i++) for (let j = by - 1; j <= by + 1; j++) {
      for (const next of targets.get(bucket(i, j)) ?? []) {
        const tolerance = Math.min(SAME / 2, old.height / 5, next.height / 5);
        if (Math.hypot(next.x - x, next.y - y) <= tolerance) nearby.push(next);
      }
    }
    if (nearby.length !== 1) continue;
    const next = nearby[0];
    claims.set(next, (claims.get(next) ?? 0) + 1);
    if (old.str !== next.str) candidates.push({ old, next });
  }
  const unique = candidates.filter(({next}) => claims.get(next) === 1);
  const swaps = new Set(unique.map(({old,next}) => `${old.str} ${next.str}`));
  return unique.filter(({old,next}) => swaps.has(`${next.str} ${old.str}`)).map(({old,next}) =>
    ({ kind:"changed", before:old, after:next, checkPlacement:"swap" }));
}

/**
 * The same words cut into other pieces: 「CPU0 12V」「INPUT SENSE」 in one PDF and four texts of one word in the next (two
 * exports of the user's own drawing at two paper sizes: 8,695 lines for reference and 142 to look at, 2026-12-17). Pieces
 * of both drawings that together hold the very same words, as often, are no difference. A piece with a number of a part, a
 * value or a not-fitted mark in it is kept out (CPU0 is no such number): there the words together are what says whose value it is.
 */
function dropSameWords(removed: CircuitDiffText[], added: CircuitDiffText[]): [CircuitDiffText[], CircuitDiffText[]] {
  const known = new Map<CircuitDiffText, string[]>();
  const wordsOf = (item: CircuitDiffText) => { let words = known.get(item); if (!words) { words = item.str.split(" ").filter(Boolean); known.set(item, words); } return words; };
  const plain = (item: CircuitDiffText) => {
    if (item.referenceRuns) return false;
    const words = wordsOf(item);
    return words.length > 3 || words.every(word => (circuitTokenType(word.replace(/[,.:;]$/, "")) !== "refdes" || /^[A-Z]{3,}\d$/.test(word)) && !isValueKey(circuitLabelKey(word)));
  };
  const sides = [removed, added].map(list => new Set(list.filter(plain)));
  if (!sides[0].size || !sides[1].size || ![...sides[0], ...sides[1]].some(item => item.str.includes(" "))) return [[], []];
  // `over`: how many more of a word the first drawing's pieces hold than the second's.
  const over = new Map<string, number>();
  for (const [at, side] of sides.entries()) for (const item of side) for (const word of wordsOf(item)) over.set(word, (over.get(word) ?? 0) + (at ? -1 : 1));
  for (;;) {
    // A piece with a word too many on its side stays a difference, the one that fits worst first.
    // (All that fit equally badly go in one round, each looked at again before it goes: the densest sheets leave 2,000.)
    const shareOf = (at: number, item: CircuitDiffText) => { const words = wordsOf(item); let many = 0; for (const word of words) if ((over.get(word) ?? 0) * (at ? -1 : 1) > 0) many++; return many / words.length; };
    let worst = 0;
    for (const [at, side] of sides.entries()) for (const item of side) worst = Math.max(worst, shareOf(at, item));
    if (!worst) break;
    for (const [at, side] of sides.entries()) for (const item of side) {
      if (shareOf(at, item) < worst) continue;
      side.delete(item);
      for (const word of wordsOf(item)) over.set(word, (over.get(word) ?? 0) - (at ? -1 : 1));
    }
  }
  for (const [at, list] of [removed, added].entries()) { const same = sides[at]; if (same.size) list.splice(0, list.length, ...list.filter(item => !same.has(item))); }
  return [[...sides[0]], [...sides[1]]];
}

/**
 * Matches the strings of two pages: the same string at the same place is unchanged; the rest is changed, removed, added or
 * moved. `unchanged` / `totals` say how much of the page stayed in place (low on a redrawn sheet).
 */
export function diffCircuitPageTexts(beforeItems: readonly CircuitDiffText[], afterItems: readonly CircuitDiffText[]): { changes: CircuitTextChange[]; shift: { dx: number; dy: number }; unchanged: number; totals: { before: number; after: number } } {
  const clean = (items: readonly CircuitDiffText[]) => items.map(item => ({ ...item, str: collapse(item.str) })).filter(item => item.str);
  let before = clean(beforeItems), after = clean(afterItems);
  // A drawing that prints no part-number lines (a redraw that shows values) is not missing the other side's.
  const numbered = (items: readonly CircuitDiffText[]) => items.some(item => CIRCUIT_PART_NUMBER_LINE.test(item.str));
  if (numbered(before) !== numbered(after)) { before = before.filter(item => !CIRCUIT_PART_NUMBER_LINE.test(item.str)); after = after.filter(item => !CIRCUIT_PART_NUMBER_LINE.test(item.str)); }
  const shift = commonShift(before, after);
  const position = (item: CircuitDiffText, shifted: boolean) => { const point = center(item); return shifted ? { x: point.x + shift.dx, y: point.y + shift.dy } : point; };
  // The same value or part written another way (10KR2F-2-GP and 10KOhm) is the same text (circuitLabelKey).
  const group = (items: CircuitDiffText[]) => { const map = new Map<string, CircuitDiffText[]>(); for (const item of items) { const key = textKey(item.str), list = map.get(key); if (list) list.push(item); else map.set(key, [item]); } return map; };
  const changes = swappedLabels(before, after, shift);
  const oldSlots = new Set(changes.map(change => change.before)), newSlots = new Set(changes.map(change => change.after));
  const b = group(before.filter(item => !oldSlots.has(item))), a = group(after.filter(item => !newSlots.has(item)));
  const removed: CircuitDiffText[] = [], added: CircuitDiffText[] = [];
  for (const str of new Set([...b.keys(), ...a.keys()])) {
    const olds = b.get(str) ?? [], news = a.get(str) ?? [];
    const usedOld = new Set<number>(), usedNew = new Set<number>();
    if (olds.length && news.length) {
      const pairs: Array<{ o: number; n: number; d: number }> = [];
      for (let o = 0; o < olds.length; o++) { const from = position(olds[o], true); for (let n = 0; n < news.length; n++) { const to = position(news[n], false); const d = Math.hypot(to.x - from.x, to.y - from.y); if (d <= MOVED_MAX) pairs.push({ o, n, d }); } }
      pairs.sort((left, right) => left.d - right.d);
      for (const pair of pairs) {
        if (usedOld.has(pair.o) || usedNew.has(pair.n)) continue;
        usedOld.add(pair.o); usedNew.add(pair.n);
        if (olds[pair.o].referenceRuns || news[pair.n].referenceRuns) {
          changes.push({ kind: "changed", before: olds[pair.o], after: news[pair.n], checkPlacement: "inferred-ref" });
          continue;
        }
        const terminal = /^\d+$/.test(str) && !inFrame(center(olds[pair.o])) && !inFrame(center(news[pair.n]));
        if (pair.d > (terminal ? Math.min(SAME, olds[pair.o].height / 2) : SAME)) {
          changes.push({ kind: "moved", before: olds[pair.o], after: news[pair.n], ...(terminal ? { checkPlacement: "terminal" as const } : {}) });
        }
      }
    }
    olds.forEach((item, index) => { if (!usedOld.has(index)) removed.push(item); });
    news.forEach((item, index) => { if (!usedNew.has(index)) added.push(item); });
  }
  // Kept as words that only changed place: never listed, and the drawing under them is known to be these words.
  const [cutBefore, cutAfter] = dropSameWords(removed, added);
  for (let index = 0; cutBefore.length && cutAfter.length && index < Math.max(cutBefore.length, cutAfter.length); index++)
    changes.push({ kind: "moved", before: cutBefore[Math.min(index, cutBefore.length - 1)], after: cutAfter[Math.min(index, cutAfter.length - 1)] });
  // A string removed and another added at the same spot is one text that was rewritten (a net renamed, a value changed).
  // A longer or shorter name keeps the end it is anchored at, so the nearest of start, middle and end decides.
  const anchors = (item: CircuitDiffText, shifted: boolean) => { const dx = shifted ? shift.dx : 0, dy = shifted ? shift.dy : 0; return [[item.x + dx, item.y + dy], [item.x + item.width / 2 + dx, item.y + item.height / 2 + dy], [item.x + item.width + dx, item.y + item.height + dy]]; };
  const pairs: Array<{ r: number; a: number; d: number }> = [];
  const landed = added.map(item => anchors(item, false));
  for (let r = 0; r < removed.length; r++) { const from = anchors(removed[r], true); for (let n = 0; n < added.length; n++) { const to = landed[n]; if (to[0][1] - from[2][1] > PAIR || from[0][1] - to[2][1] > PAIR) continue; const d = Math.min(...from.map((point, index) => Math.hypot(to[index][0] - point[0], to[index][1] - point[1]))); if (d <= PAIR) pairs.push({ r, a: n, d }); } }
  pairs.sort((left, right) => left.d - right.d);
  const usedRemoved = new Set<number>(), usedAdded = new Set<number>();
  for (const pair of pairs) {
    if (usedRemoved.has(pair.r) || usedAdded.has(pair.a)) continue;
    usedRemoved.add(pair.r); usedAdded.add(pair.a);
    // The same part with an ordering suffix on one side is the same text.
    if (!samePart(removed[pair.r].str, added[pair.a].str)) changes.push({ kind: "changed", before: removed[pair.r], after: added[pair.a] });
  }
  removed.forEach((item, index) => { if (!usedRemoved.has(index)) changes.push({ kind: "removed", before: item }); });
  added.forEach((item, index) => { if (!usedAdded.has(index)) changes.push({ kind: "added", after: item }); });
  for (const change of changes) if (!change.checkPlacement && (change.before?.referenceRuns || change.after?.referenceRuns)) change.checkPlacement = "inferred-ref";
  const where = (change: CircuitTextChange) => center((change.after ?? change.before)!);
  changes.sort((left, right) => { const l = where(left), r = where(right); return Math.abs(l.y - r.y) > 0.01 ? l.y - r.y : l.x - r.x; });
  const unchanged = after.length - new Set(changes.flatMap(change => change.after && !cutAfter.includes(change.after) ? [change.after] : [])).size;
  return { changes, shift, unchanged, totals: { before: before.length, after: after.length } };
}

/** Fewer strings than this and a page is too sparse to tell a redraw from an edit by its text. */
const REDRAW_MIN_STRINGS = 20;
/** Under this share of strings still in place, the sheet was redrawn (or laid out again). */
const REDRAW_LAYOUT_SHARE = 0.5;
/** Over this share of ink differing, the lines themselves are drawn differently (width, colour, PDF printer). */
export const REDRAW_STYLE_SHARE = 0.3;
/**
 * A redrawn sheet: most of its strings sit somewhere else. Strings matched by place, so a redraw makes almost every one
 * "moved" and every line "changed", which says nothing about the circuit (2026-11-24: 600+ differences on every page).
 */
export function isCircuitLayoutRedrawn(result: { unchanged: number; totals: { before: number; after: number } }) {
  const fewer = Math.min(result.totals.before, result.totals.after);
  return fewer >= REDRAW_MIN_STRINGS && result.unchanged / fewer < REDRAW_LAYOUT_SHARE;
}

/**
 * A Ref Des: letters and a number, a section letter behind it (U5A), or the tail of a circuit drawn several times over
 * (R24_A1B1, marked while the sheet is read: circuitPdfPartNames). A chip of fifty sections numbers them instead of
 * lettering them (G1-26 is section 26 of G1, on the user's CPU module, 2026-12-17).
 */
// A connector named for what it plugs into is a Ref Des too: J and up to six letters more (JDEMO1, JQAPORT2). Read as a
// word, the connector had no number, and one of its mounting pins' words (MNT1) named it (2026-12-24).
const REFDES = new RegExp(`^[A-Z]{1,4}\\d{1,5}[A-Z]?(?:${PART_TAIL}[A-Z0-9]+)*$|^[A-Z]{1,2}\\d{1,4}-\\d{1,3}$|^J[A-Z]{4,6}\\d{1,3}$`);
/** The section of a part drawn in pieces: U4401B, U51A_B3, G1-26. */
const SECTION = new RegExp(`^([A-Z]{1,4}\\d{1,5})(?:[A-Z]|-\\d{1,3})((?:${PART_TAIL}[A-Z0-9]+)*)$`);
const NET = /_|^[+-]?\d+(?:\.\d+)?V\d*$|^P\d+V\d*|^V(?:CC|DD|SS|IN|OUT)|^GND|^\+/;
/**
 * Letters that look like a Ref Des with a number but are pin names, buses or standards (GPIO0–GPIO15 on an IC, VDD1,
 * PCIE5, I2C). On the real E1.S redraw, GPIO0–GPIO15 were listed as 16 missing parts (2026-11-24).
 */
const NOT_REFDES = new Set(["PAD", "GPIO", "GPI", "GPO", "ADC", "DAC", "AIN", "AOUT", "PWM", "PIO", "MIO", "IO", "PIN", "TXD", "RXD", "SDA", "SCL", "CLK", "DQ", "DQS", "VDD", "VCC", "VSS", "VIO", "AVDD", "DVDD", "GND", "NC", "LANE", "PORT", "GEN", "DDR", "USB", "PCIE", "SATA", "HDMI", "SPI", "SMB", "BANK", "EP", "LX", "I",
  // Package names printed under a part (QFN32 under U8 on the reference CPU module sheet, 2026-12-01).
  "QFN", "DFN", "SON", "WSON", "VSON", "UQFN", "VQFN", "WQFN", "XQFN", "SOT", "SOP", "SOIC", "SSOP", "TSSOP", "MSOP", "TSOP", "QFP", "LQFP", "TQFP", "BGA", "FBGA", "LGA", "WLCSP", "CSP", "DIP", "PLCC", "SOD", "DPAK", "SC", "WDFN", "UDFN", "TDFN", "XDFN", "VDFN", "USON", "LFPAK", "TPC", "MSEL", "ADDR", "IMON", "PHASE"]);
/** Capacitor dielectrics printed beside the value (X7R, X5R, X6S, C0G, NP0): never a Ref Des (X7R read as X7, 2026-12-01). */
const DIELECTRIC = /^(X[5-8][A-Z]|Y5V|Z5U|C0G|NP0)$/;
/** Package sizes printed beside a resistor's or capacitor's value (0402, 0603). */
const PACKAGE_SIZE = /^(01005|0201|0402|0603|0805|1206|1210|1806|1812|2010|2220|2512)$/;
/**
 * A word that says how a resistor or capacitor is built, never what it is: its package size (0402), dielectric (X7R, C0G,
 * also written COG / NPO) or tolerance (1%). Left out of every comparison (owner 2026-12-02: 「如果某個零件他可能是電容或是
 * 電阻不用去檢查他那個0402或者是x7r這種東西你要檢查的是他的location以及他的電阻電容值以及他是N I或者是正常的就這樣就好」).
 * A bare voltage stays compared: 5V or 3.3V can be the name of a rail. A footprint name built on a package size
 * (a test pad's footprint such as tp_c0805_…, printed on the user's riser sheet; cross-check with another AI, 2026-12-02)
 * is a construction word too.
 */
// The size beside an underscore: a Ref Des such as R2010 or C1206 is never one.
const FOOTPRINT = /(?:^|_)[A-Z]{0,3}(?:01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)_|_[A-Z]{0,3}(?:01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)$/;
// A resistor's power rating (1/16W, 0.1W): how it is built, like its package.
const POWER_RATING = /^(?:\d+\/\d+|\d+(?:\.\d+)?)W$/;
const singleAttribute = (text: string) => PACKAGE_SIZE.test(text) || DIELECTRIC.test(text) || /^(COG|NPO)$/.test(text) || /^±?\d+(?:\.\d+)?%$/.test(text) || POWER_RATING.test(text) || FOOTPRINT.test(text);
export const isCircuitPartAttribute = (word: string) => {
  const text = word.trim().toUpperCase().replace(/\+\/-|\+-/g, "±");
  if (circuitTokenType(text) === "refdes") return false;
  // Several of them joined by slashes (X6S/+/-20%, X7R/10%) are construction words too; a value among them (22UF/16V) is not.
  return singleAttribute(text) || (text.includes("/") && text.split("/").every(piece => piece !== "" && singleAttribute(piece)));
};
/**
 * A maker's part number printed under a part (three or four letters and four or five digits, such as a sensor's type):
 * read as Ref Des, the same type under six sensors made six parts of one name across a board (2026-12-02).
 */
const PART_NUMBER = /^[A-Z]{3,4}\d{4,5}[A-Z]?$/;
/** Three or four letters that number parts, whatever the length of the number (LED1001, CON1201: a missing one was a word for reference). */
const LONG_REFDES = /^(LED|CON|CONN|TPM|FAN|XTAL|OSC|TVS|ESD|EMI|JTAG|HDR|BAT|RLY|MOS|FET)\d{4}[A-Z]?$/;
/**
 * Pin and part names that look like net names, as one library or another writes them (the real E1.S redraw, 2026-11-24):
 * a pin with two functions (GND/PG, A0/NC, OE3#/SMB_CLK), a pin with a note (VDD(I2C-bus)), a pin number in front
 * (9_THM), no-connect pins (NC#35, NC_1), the exposed pad (THERMAL_PAD; E-Pad_1 … E-Pad_17 on the user's 0001.pdf were
 * listed as 17 new nets, 2026-11-25) and a part body with its pin count (WAFER_HD_2P).
 */
const PIN_NAME = /[/()]|^\d+_|^NC([#_.]?\d+)?$|^(THERMAL|EXPOSED)_?PAD|^E-?PAD(_\d+)?$|_\d+P$/;
/** What a word on a sheet is: a reference designator (location), a net name, or another word (value, pin name, note). */
export function circuitTokenType(token: string): CircuitContentType | null {
  const word = token.trim().toUpperCase();
  if (word.length < 2 || !/[A-Z]/.test(word) || /^\d+(?:\.\d+)?$/.test(word)) return null;
  if (REFDES.test(word) && !NOT_REFDES.has(word.match(/^[A-Z]+/)![0]) && !DIELECTRIC.test(word) && (!PART_NUMBER.test(word) || LONG_REFDES.test(word))) return "refdes";
  // A word ending in a comma, semicolon or colon is a word of a sentence (a note: 「… pull-up to VCCB,」 read as a line name
  // in the cross-check with another AI, 2026-12-02); no name ends that way.
  if (/[,;:]$/.test(word)) return "other";
  // An arrow makes a note of where something goes (GPIO7_X-->I2C_…, TX-->BOARD, as on the user's riser sheet), never a name.
  if (/-{1,2}>|<-{1,2}/.test(word)) return "other";
  return NET.test(word) && !PIN_NAME.test(word) ? "net" : "other";
}

/**
 * A word as a name to compare, written one way for both versions (2026-11-24, the real E1.S redraw): a part drawn in
 * sections is one part (U4401A and U4401B are U4401), and the pull-up / pull-down marks some datasheets put before a pin
 * name are left off (^OE3#/SMB_CLK is OE3#/SMB_CLK, vZOUT_SEL is ZOUT_SEL).
 */
export function circuitNameKey(word: string): { key: string; type: CircuitContentType } | null {
  const bare = word.trim().replace(/^\^+/, "").replace(/^v(?=[A-Z^])/, "").replace(/^\^+/, "");
  const type = circuitTokenType(bare);
  if (!type) return null;
  if (type === "other") return { key: circuitLabelKey(bare).toUpperCase(), type };
  const key = bare.toUpperCase();
  return { key: type === "refdes" ? key.replace(SECTION, "$1$2") : key, type };
}

/** An internal part-number line printed under a part (032-0793-000, 078.10622.M039): compared only when both drawings print them. */
export const CIRCUIT_PART_NUMBER_LINE = /^\d{3}-\d{4}-\d{3}$|^\d{2,3}\.[0-9A-Z]{4,5}\.[0-9A-Z]{2,4}$/;
const FARAD: Record<string, number> = { P: 1, N: 1e3, U: 1e6, "µ": 1e6 };
const decimal = (text: string) => Number(text.replace(/^D/, "0.").replace(/D/, "."));
const precise = (value: number) => Number(value.toPrecision(6));
const ohms = (text: string) => {
  if (text.startsWith("D")) return decimal(text);
  const unit = /[KM]/.exec(text)?.[0];
  if (!unit) return Number(text);
  const [whole, fraction] = text.split(unit);
  return Number(`${whole}.${fraction || 0}`) * (unit === "K" ? 1e3 : 1e6);
};
/**
 * A value or part label written one way (2026-11-25, the real E1.S redraw): the reference prints part codes, a redraw
 * often prints the value. 10KR2F-2-GP and 10KOhm are both a 10 kΩ resistor, SCD1U16V2KX-1 and 0.1uF/16V a 0.1 µF / 16 V
 * capacitor, NOPOP and NI a part not fitted, XTAL-24MHZ-289-GP and 24MHZ a 24 MHz crystal, TS3USB221RSER-GP-U1 and
 * TS3USB221RSER the same part. Anything else comes back as written.
 */
export function circuitLabelKey(word: string): string {
  const text = word.trim();
  let match = /^(D\d+|\d+[KM]\d*|\d+)R\d[A-Z](?:-|$)/.exec(text);
  if (match) return `R:${precise(ohms(match[1]))}`;
  // (with the tolerance typed against it, 100KOHM1%, as one reference board prints some of its resistors: read as no
  // value, a change of such a resistor was a changed word for reference only; 2026-12-03)
  match = /^(\d+(?:\.\d+)?)([kKmM]?)(?:ohm|OHM|Ohm|Ω)(?:[_/]?(?:\+\/-)?\d+(?:\.\d+)?%)?$/.exec(text);
  if (match) return `R:${precise(Number(match[1]) * ({ k: 1e3, K: 1e3, M: 1e6, m: 1e-3 }[match[2]] ?? 1))}`;
  // A resistance without its unit, as the reference CPU module and many others print it (10k, 4.7K, 1M, 4K7, 2R2, 0R): read
  // as no value, 10k changed to 100k was a changed word for reference only (2026-12-17).
  match = /^(\d+(?:\.\d+)?)([kKM])$/.exec(text) ?? /^(\d+(?:\.\d+)?)(R)$/.exec(text);
  if (match) return `R:${precise(Number(match[1]) * ({ k: 1e3, K: 1e3, M: 1e6 }[match[2]] ?? 1))}`;
  match = /^(\d+)([kKMR])(\d{1,2})$/.exec(text);
  if (match) return `R:${precise(Number(`${match[1]}.${match[3]}`) * ({ k: 1e3, K: 1e3, M: 1e6 }[match[2]] ?? 1))}`;
  // A capacitor by its capacitance alone: its voltage rating, like its package and dielectric, is not compared (owner
  // 2026-12-02: 「你要檢查的是他的location以及他的電阻電容值以及他是N I或者是正常的就這樣就好」).
  // (SC1KP50V2KX is 1 K pF, a 1000 pF capacitor: read as no value it was listed against the redraw's 1000PF/50V on the
  // E1.S sheets, 2026-12-02.)
  match = /^SC(D?\d+(?:D\d+)?)(K?)([UPN])(\d+(?:D\d+)?)V\d[A-Z]{1,2}(?:-|$)/.exec(text);
  if (match) return `C:${precise(decimal(match[1]) * (match[2] ? 1e3 : 1) * FARAD[match[3]])}`;
  // (with its rating, dielectric or size behind it: 10UF/6.3V/X5R; and without the F: 0.1u)
  match = /^(\d+(?:\.\d+)?)([uUpPnNµ])(?:F(?:\/[^/\s]+)*|)$/.exec(text);
  if (match) return `C:${precise(Number(match[1]) * FARAD[match[2] === "µ" ? "µ" : match[2].toUpperCase()])}`;
  match = /^(\d+(?:\.\d+)?)([nNuUµmM])H(?:\/[^/\s]+)*$/.exec(text);
  if (match) return `L:${precise(Number(match[1]) * ({ N: 1, U: 1e3, "µ": 1e3, M: 1e6 }[match[2] === "µ" ? "µ" : match[2].toUpperCase()] ?? 1))}`;
  // (the reference CPU module writes NO STUFF beside a crossed-out part, 2026-12-01)
  if (/^(NOPOP|NI|DNP|DNI|NO[ _-]?STUFF)$/i.test(text)) return "DNP";
  match = /(?:^|-)(\d+(?:\.\d+)?)MHZ(?:-|$)/i.exec(text);
  if (match) return `F:${Number(match[1])}MHZ`;
  if (/-GP(?:-U\d*)?$|-HF$/.test(text)) return text.toUpperCase().replace(/(?:-\d+)?-GP(?:-U\d*)?$|-HF$/, "");
  return text;
}
/** A string with every value or part label written one way (see circuitLabelKey); names keep their case. */
const textKey = (text: string) => text.split(" ").map(circuitLabelKey).join(" ");
/** The same part number with an ordering suffix on one side (PCA6408AHKX and PCA6408AHK, 74LVC1G07GW-125 and 74LVC1G07GW). */
const samePart = (left: string, right: string) => {
  const a = textKey(left).toUpperCase(), b = textKey(right).toUpperCase(), [short, long] = a.length <= b.length ? [a, b] : [b, a];
  // Only suppress ordering variants identified on the source drawings. Sharing a prefix is not
  // evidence of equivalence (e.g. GPIO12 vs GPIO123 or a different unit of the same IC).
  return (short === "PCA6408AHK" && long === "PCA6408AHKX") || (short === "74LVC1G07GW" && long === "74LVC1G07GW-125");
};
/** How a value key reads: R:4700 is 4.7KΩ, C:100000 is 0.1µF (C:100000/16V, written before 2026-12-02, is 0.1µF/16V). */
export function describeCircuitValue(key: string): string {
  const number = (value: number) => String(precise(value));
  if (key === "DNP") return "不上件（NOPOP／NI）";
  let match = /^R:(.+)$/.exec(key);
  if (match) { const value = Number(match[1]); return value >= 1e6 ? `${number(value / 1e6)}MΩ` : value >= 1e3 ? `${number(value / 1e3)}KΩ` : value < 1 && value > 0 ? `${number(value * 1e3)}mΩ` : `${number(value)}Ω`; }
  match = /^C:([^/]+)(?:\/(.+))?$/.exec(key);
  if (match) { const value = Number(match[1]); return `${value >= 1e5 ? `${number(value / 1e6)}µF` : value >= 1e3 ? `${number(value / 1e3)}nF` : `${number(value)}pF`}${match[2] ? `/${match[2]}` : ""}`; }
  match = /^L:(.+)$/.exec(key);
  if (match) { const value = Number(match[1]); return value >= 1e6 ? `${number(value / 1e6)}mH` : value >= 1e3 ? `${number(value / 1e3)}µH` : `${number(value)}nH`; }
  match = /^F:(.+)$/.exec(key);
  return match ? match[1] : key;
}
const isValueKey = (key: string) => /^(R:|C:|F:|L:)|^DNP$/.test(key);

const NOT_FITTED_TAIL = /^(.+?)(NOPOP|DNP|DNI|NI)$/i;
const readsAsValue = (word: string) => /^(R:|C:|F:)/.test(circuitLabelKey(word));
/** The Ref Des a sheet prints, in capitals (see circuitTokenType). */
export const circuitRefdesWords = (items: readonly CircuitDiffText[]): Set<string> => new Set(items.flatMap(item => collapse(item.str).split(" ")).map(word => word.toUpperCase()).filter(word => circuitTokenType(word) === "refdes"));

/** Some PDF fonts emit separate adjacent text runs for letters and digits of the same part.
 * Rejoin only a complete reference independently printed on the other sheet. A space, a
 * different baseline or an already valid known reference can separate two distinct labels. */
function joinReferenceRuns(items: readonly CircuitDiffText[], known: ReadonlySet<string>): readonly CircuitDiffText[] {
  if (!known.size) return items;
  const prefixes = new Set<string>();
  for (const ref of known) for (let length = 1; length < ref.length; length++) prefixes.add(ref.slice(0, length));
  const result: CircuitDiffText[] = [];
  for (let index = 0; index < items.length; index++) {
    const first = items[index];
    let word = first.str.toUpperCase(), previous = first, top = first.y, bottom = first.y + first.height;
    if (circuitTokenType(word) === "refdes" || known.has(word)) { result.push(first); continue; }
    const matches: Array<{ joined: CircuitDiffText; end: number }> = [];
    for (let next = index + 1; next < items.length && prefixes.has(word); next++) {
      const part = items[next];
      if (!part.str || !part.width || !part.height || !previous.width || !previous.height) break;
      const advance = Math.min(previous.width / previous.str.length, part.width / part.str.length);
      const gap = part.x - (previous.x + previous.width);
      if (Math.abs(gap) > advance * 0.22 || Math.abs(part.y - first.y) > first.height * 0.15 || Math.abs(part.height - first.height) > first.height * 0.15) break;
      word += part.str.toUpperCase();
      previous = part;
      top = Math.min(top, part.y);
      bottom = Math.max(bottom, part.y + part.height);
      if (known.has(word)) {
        matches.push({ joined: { str: word, x: first.x, y: top, width: part.x + part.width - first.x, height: bottom - top }, end: next });
      }
    }
    if (matches.length === 1) {
      result.push({ ...matches[0].joined, referenceRuns: items.slice(index, matches[0].end + 1).map(part => part.str) });
      index = matches[0].end;
    } else result.push(first);
  }
  return result;
}
/**
 * Labels typed right against each other come out of the PDF as one word (2026-11-25, the user's 0001.pdf: 「4.7KohmNI」,
 * 「0ohmNI」, and 「X450150MHZ」 for X4501 with 50MHZ; R3629 was listed as fitted on one side only and X4501 as a missing
 * part). A value with a not-fitted mark behind it is read as the two, and a Ref Des the other drawing has (`known`) with a
 * value behind it as the two. Each piece gets its share of the box, so both are marked where they are.
 */
export function splitCircuitLabels(items: readonly CircuitDiffText[], known: ReadonlySet<string> = new Set()): CircuitDiffText[] {
  const cut = (word: string): string[] | null => {
    const tail = NOT_FITTED_TAIL.exec(word);
    if (tail && readsAsValue(tail[1])) return [tail[1], tail[2]];
    if (known.has(word.toUpperCase())) return null;
    for (let at = 2; at < word.length - 1; at++) if (known.has(word.slice(0, at).toUpperCase()) && readsAsValue(word.slice(at))) return [word.slice(0, at), word.slice(at)];
    return null;
  };
  return joinReferenceRuns(items, known).flatMap(item => {
    const words = collapse(item.str).split(" ");
    if (!words.some(word => cut(word))) return [item];
    // Every word its own piece of the box, along its longer side.
    const pieces = words.flatMap(word => cut(word) ?? [word]), total = pieces.reduce((sum, piece) => sum + piece.length, 0), wide = item.width >= item.height;
    let done = 0;
    return pieces.map(piece => {
      const from = done / total, share = piece.length / total;
      done += piece.length;
      return wide ? { ...item, str: piece, x: item.x + item.width * from, width: item.width * share } : { ...item, str: piece, y: item.y + item.height * from, height: item.height * share };
    });
  });
}

/** A part whose value label differs between the two drawings: what each side prints next to the same Ref Des. */
export interface CircuitValueChange {
  refdes: string; before: string[]; after: string[]; baseItem?: CircuitDiffText; workItem?: CircuitDiffText;
  /** Fitted or not changed: the side that marks the part(s) not fitted (`refdes` may name two parts a mark lies between). */
  fitted?: "base" | "work";
  /** That side marks it with a cross drawn over the part, not a word (2026-12-01). */
  crossed?: "base" | "work";
  /**
   * Not a change that counts: both sides mark a part not fitted here, each mark nearest another Ref Des (`refdes` names
   * both), so it is most likely the same part. Listed for reference with both marks shown, never a finding of its own.
   */
  unsure?: boolean;
  /** The value changed on a part neither drawing fits: to know, nothing on the board changes. */
  unfitted?: boolean;
  /** Written in a note (C5 22nF -> 2.8mS), not at a part: neither reading has a part of that number. */
  note?: boolean;
}
/** Which Ref Des a value can belong to: a resistance to a resistor, a capacitance to a capacitor, a frequency to a crystal. */
const VALUE_PART: Record<string, RegExp> = { R: /^(P?R|RN|RA|RP|RS|RT|PR)\d/, C: /^(P?C|EC|CE|PC)\d/, L: /^(P?L|FB)\d/, F: /^(X|Y|OSC)\d/, D: /^[A-Z]{1,4}\d/ };
/** How near (page fractions, box to box) a value label must be to the Ref Des it belongs to: labels sit right beside their part. */
const VALUE_REACH = 0.015;
/** How much being out of line with a Ref Des counts against a label, next to the gap between them. */
const OUT_OF_LINE = 3;
/** A not-fitted mark this near a value label belongs to that value's part (the redraw prints NI right under the value). */
const MARK_BY_VALUE = 0.012;
/**
 * How far a label is from a Ref Des: the gap between the two boxes, and that gap plus how far they are out of line. A
 * label belongs to the Ref Des of its own row or column (2026-11-25, the real E1.S pair, sheet 22: the redraw stacks four
 * pull-ups 0.65 % apart with each value in the same row 2.7 % to the right; by the gap alone every value was as near to
 * the next resistor, so three of the four 9.1K → 4.7K were counted but never marked, while sheet 21 marked all four:
 * 「明明上一頁同一的地方有標但下一頁卻沒掃出來」).
 */
function labelDistance(a: CircuitDiffText, b: CircuitDiffText) {
  const gx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width)), gy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
  // In line: starts, middles or ends level (a value left-aligned, centred or right-aligned under its Ref Des).
  const off = (a0: number, a1: number, b0: number, b1: number) => Math.min(Math.abs(a0 - b0), Math.abs((a0 + a1) / 2 - (b0 + b1) / 2), Math.abs(a1 - b1));
  const gap = Math.hypot(gx, gy), out = gx > gy ? off(a.y, a.y + a.height, b.y, b.y + b.height) : off(a.x, a.x + a.width, b.x, b.x + b.width);
  return { gap, out, cost: gap + OUT_OF_LINE * out };
}

/** Every row given a column of its own at the least total cost (rows ≤ columns): the Hungarian method. */
function assignLeastCost(cost: ReadonlyArray<ReadonlyArray<number>>): number[] {
  const rows = cost.length, columns = cost[0]?.length ?? 0;
  const u = new Float64Array(rows + 1), v = new Float64Array(columns + 1), owner = new Int32Array(columns + 1), way = new Int32Array(columns + 1);
  for (let row = 1; row <= rows; row++) {
    owner[0] = row;
    let column = 0;
    const least = new Float64Array(columns + 1).fill(Infinity), used = new Uint8Array(columns + 1);
    do {
      used[column] = 1;
      const current = owner[column];
      let delta = Infinity, next = 0;
      for (let j = 1; j <= columns; j++) {
        if (used[j]) continue;
        const reduced = cost[current - 1][j - 1] - u[current] - v[j];
        if (reduced < least[j]) { least[j] = reduced; way[j] = column; }
        if (least[j] < delta) { delta = least[j]; next = j; }
      }
      for (let j = 0; j <= columns; j++) { if (used[j]) { u[owner[j]] += delta; v[j] -= delta; } else least[j] -= delta; }
      column = next;
    } while (owner[column] !== 0);
    do { const previous = way[column]; owner[column] = owner[previous]; column = previous; } while (column);
  }
  const assigned = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= columns; j++) if (owner[j]) assigned[owner[j] - 1] = j - 1;
  return assigned;
}

interface LabelEdge { part: number; cost: number; usable: boolean }
/** The labels of one kind on one sheet: the parts around each (`usable`: within reach), what each label says, each part's Ref Des. */
interface LabelSide { seen: LabelEdge[][]; keys: string[]; refdes: string[] }
interface LabelMatch { owner: number[]; tight: boolean[]; cost: number[]; swayed: boolean[] }
/**
 * Gives each label of both sheets a part, in four steps (2026-11-25, the real E1.S pair):
 * 1. Every label that is clearly one part's own: its least-cost part by a clear margin, within reach, and no other label
 *    as near to that part (`tight`).
 * 2. Labels not settled yet go to parts the other sheet clearly gives the same label, as many as possible: most parts did
 *    not change, and the two drawings place labels differently (the reference prints NOPOP under a choke, 5.5 % below
 *    its Ref Des and nearer to the resistor and to the next choke under it; the redraw prints NI right under the Ref
 *    Des). `swayed` when another part left is clearly nearer.
 * 3. Two labels not settled yet, one on each sheet, that say the same and can both be the same part's, are that part's.
 * 4. The rest, group by group, so that as many as possible get a part within reach at the least total cost: a stack of
 *    parts with their labels pairs up one to one, and a label left over when its neighbours are settled goes to the
 *    part left over.
 */
function matchLabelSides(base: LabelSide, work: LabelSide): { base: LabelMatch; work: LabelMatch } {
  const sides = [base, work];
  const state = sides.map(side => ({ owner: side.seen.map(() => -1), tight: side.seen.map(() => false), cost: side.seen.map(() => 0), swayed: side.seen.map(() => false), taken: side.refdes.map(() => false) }));
  const give = (s: number, label: number, edge: LabelEdge) => { state[s].owner[label] = edge.part; state[s].cost[label] = edge.cost; state[s].taken[edge.part] = true; };
  const nearestLeft = (s: number, label: number) => Math.min(Infinity, ...sides[s].seen[label].filter(edge => !state[s].taken[edge.part]).map(edge => edge.cost));
  // A label may stay without a part (UNMATCHED) rather than take one that is not among its choices (FORBIDDEN).
  const UNMATCHED = 1, FORBIDDEN = 1000;
  /** As many of these labels as possible each given one of its `choices`, at the least total cost; labels that share a part are settled together. */
  const settle = (s: number, choices: LabelEdge[][], then?: (label: number, edge: LabelEdge) => void) => {
    const parent = choices.map((_, index) => index);
    const root = (index: number) => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
    const first = new Map<number, number>();
    choices.forEach((edges, label) => { for (const edge of edges) { const known = first.get(edge.part); if (known === undefined) first.set(edge.part, label); else parent[root(label)] = root(known); } });
    const groups = new Map<number, number[]>();
    choices.forEach((edges, label) => { if (!edges.length) return; const key = root(label), list = groups.get(key); if (list) list.push(label); else groups.set(key, [label]); });
    for (const labels of groups.values()) {
      const parts = [...new Set(labels.flatMap(label => choices[label].map(edge => edge.part)))], column = new Map(parts.map((part, index) => [part, index]));
      const matrix = labels.map(label => { const row = new Array<number>(parts.length + labels.length).fill(FORBIDDEN); for (const edge of choices[label]) row[column.get(edge.part)!] = edge.cost; return row.fill(UNMATCHED, parts.length); });
      assignLeastCost(matrix).forEach((chosen, index) => {
        if (chosen < 0 || chosen >= parts.length || matrix[index][chosen] >= UNMATCHED) return;
        const edge = { part: parts[chosen], cost: matrix[index][chosen], usable: true };
        then?.(labels[index], edge); give(s, labels[index], edge);
      });
    }
  };
  sides.forEach((side, s) => {
    const least = side.refdes.map(() => Infinity), rivals = side.refdes.map(() => 0);
    for (const edges of side.seen) for (const edge of edges) {
      if (edge.cost < least[edge.part] - 1e-9) { least[edge.part] = edge.cost; rivals[edge.part] = 1; }
      else if (Math.abs(edge.cost - least[edge.part]) <= 1e-9) rivals[edge.part]++;
    }
    side.seen.forEach((edges, label) => {
      const sorted = [...edges].sort((left, right) => left.cost - right.cost), first = sorted[0], second = sorted[1];
      if (!first?.usable || (second && second.cost < Math.max(first.cost * 1.5, first.cost + 0.003))) return;
      if (first.cost > least[first.part] + 1e-9 || rivals[first.part] > 1) return;
      give(s, label, first); state[s].tight[label] = true;
    });
  });
  sides.forEach((side, s) => {
    const other = sides[1 - s], theirs = state[1 - s], clear = new Set<string>();
    theirs.owner.forEach((part, label) => { if (part >= 0 && theirs.tight[label]) clear.add(`${other.refdes[part]}|${other.keys[label]}`); });
    const choices = side.seen.map((edges, label) => state[s].owner[label] >= 0 ? [] : edges.filter(edge => !state[s].taken[edge.part] && clear.has(`${side.refdes[edge.part]}|${side.keys[label]}`)));
    const nearest = side.seen.map((_, label) => nearestLeft(s, label));
    settle(s, choices, (label, edge) => { state[s].swayed[label] = edge.cost > Math.max(nearest[label] * 1.5, nearest[label] + 0.003); });
  });
  const open = (s: number) => sides[s].seen.map((edges, label) => state[s].owner[label] >= 0 ? [] : edges.filter(edge => edge.usable && !state[s].taken[edge.part]));
  const theirs = new Map<string, Array<{ label: number; edge: LabelEdge }>>();
  open(1).forEach((edges, label) => { for (const edge of edges) { const key = `${work.refdes[edge.part]}|${work.keys[label]}`, list = theirs.get(key); if (list) list.push({ label, edge }); else theirs.set(key, [{ label, edge }]); } });
  const pairs = open(0).flatMap((edges, label) => edges.flatMap(edge => (theirs.get(`${base.refdes[edge.part]}|${base.keys[label]}`) ?? []).map(other => ({ label, edge, other, cost: edge.cost + other.edge.cost }))))
    .sort((left, right) => left.cost - right.cost);
  for (const pair of pairs) {
    if (state[0].owner[pair.label] >= 0 || state[1].owner[pair.other.label] >= 0 || state[0].taken[pair.edge.part] || state[1].taken[pair.other.edge.part]) continue;
    const near = [nearestLeft(0, pair.label), nearestLeft(1, pair.other.label)];
    state[0].swayed[pair.label] = pair.edge.cost > Math.max(near[0] * 1.5, near[0] + 0.003); state[1].swayed[pair.other.label] = pair.other.edge.cost > Math.max(near[1] * 1.5, near[1] + 0.003);
    give(0, pair.label, pair.edge); give(1, pair.other.label, pair.other.edge);
  }
  sides.forEach((_, s) => settle(s, open(s)));
  return { base: state[0], work: state[1] };
}

interface PartLabel { key: string; item: CircuitDiffText }
interface HeldLabel { key: string; item: CircuitDiffText; tight: boolean; swayed: boolean; cost: number; label: number; near: string[] }
/** How far around a label a part is looked at at all (page fractions). */
const LABEL_SIGHT = 0.08;
/** The parts, value labels and not-fitted marks of one sheet, with the parts around each label. */
/**
 * "NO STUFF" is one not-fitted mark though it holds a space, whether it comes as one text item or as "NO" and "STUFF"
 * side by side: split into words, it was never seen as a mark (ChatGPT review, 2026-12-02).
 */
function joinNoStuff(items: readonly CircuitDiffText[]): CircuitDiffText[] {
  const used = new Set<number>(), out: CircuitDiffText[] = [];
  const sameLine = (a: CircuitDiffText, b: CircuitDiffText) => Math.abs(b.y + b.height - a.y - a.height) <= a.height * 0.3;
  const follows = (a: CircuitDiffText, b: CircuitDiffText) => b.x >= a.x + a.width - a.height * 0.2 && b.x - a.x - a.width <= a.height * 1.2;
  // A word of a sentence: letters only, three or more, not a Ref Des (1%, 0402 and R990 are no sentence).
  const plain = (word: string) => /^[A-Z][A-Z:.,]{2,}$/i.test(word) && circuitTokenType(word.replace(/[:.,]$/, "")) !== "refdes";
  // Words that make a note by themselves (CHECK NOSTUFF beside a part: ChatGPT review 2026-12-02).
  const noteWord = (word: string) => /^(NOTE|NOTES|CHECK|PLEASE|SEE|REFER|IF|WHEN|OPTION|OPTIONAL|TBD|REMOVE|ADD)[:.,]?$/i.test(word);
  // Two plain words with the mark (NOTE NO STUFF REQUIRED, ChatGPT review 2026-12-02) make a note, not a not-fitted mark;
  // one beside it (COMMON) does not, unless it is a note word.
  const inNote = (first: CircuitDiffText, last: CircuitDiffText, skip: ReadonlySet<number>, own: readonly string[]) => {
    const words = [...own, ...items.filter((other, at) => !skip.has(at) && sameLine(first, other) && (follows(other, first) || follows(last, other))).flatMap(other => collapse(other.str).split(" "))];
    return words.filter(plain).length >= 2 || words.some(noteWord);
  };
  const box = (a: CircuitDiffText, b: CircuitDiffText) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; };
  items.forEach((item, index) => {
    if (used.has(index)) return;
    const text = collapse(item.str), joined = text.replace(/\bNO[ _-]?STUFF\b/gi, "NOSTUFF");
    if (/\bNOSTUFF\b/i.test(joined)) {
      // Written as one word inside a note too (NOTE NOSTUFF REQUIRED): a note is split back into plain words.
      const others = joined.split(" ").filter(word => word.toUpperCase() !== "NOSTUFF");
      out.push(inNote(item, item, new Set([index]), others) ? { ...item, str: joined.replace(/\bNOSTUFF\b/gi, "NO STUFF") } : joined === text ? item : { ...item, str: joined });
      return;
    }
    // "NO" ending one text and "STUFF" starting the next: as one item ("NO" / "STUFF"), after the Ref Des ("R990 NO" /
    // "STUFF"), or before a value ("NO" / "STUFF COMMON").
    const words = text.split(" ");
    if (/^no$/i.test(words[words.length - 1])) {
      const next = items.findIndex((other, at) => !used.has(at) && at !== index && /^stuff(\s|$)/i.test(collapse(other.str)) && sameLine(item, other) && follows(item, other));
      const tail = next >= 0 ? collapse(items[next].str).split(" ").slice(1) : [];
      if (next >= 0 && !inNote(item, items[next], new Set([index, next]), [...words.slice(0, -1), ...tail])) {
        used.add(next);
        out.push({ ...item, str: [...words.slice(0, -1), "NOSTUFF", ...tail].join(" "), ...box(item, items[next]) });
        return;
      }
    }
    out.push(item);
  });
  return out;
}

function readPartLabels(items: readonly CircuitDiffText[]) {
  const parts: Array<{ refdes: string; item: CircuitDiffText }> = [], values: PartLabel[] = [], marks: PartLabel[] = [];
  for (const item of joinNoStuff(items)) for (const word of collapse(item.str).split(" ")) {
    const name = circuitNameKey(word);
    if (!name) continue;
    if (name.type === "refdes") parts.push({ refdes: name.key, item });
    else if (name.key === "DNP") marks.push({ key: name.key, item });
    else if (isValueKey(name.key)) values.push({ key: name.key, item });
  }
  // A bead's or choke's impedance printed in ohms beside it (120ohm by a bead where the reference prints the maker's part
  // code) is no resistor's value: left in, every such label was counted as a resistor value only one drawing has (eleven
  // on one E1.S sheet, 2026-12-02). An ohm label nearer a bead or coil than any resistor is that part's.
  const nearestOf = (label: PartLabel, kind: RegExp) => Math.min(Infinity, ...parts.filter(part => kind.test(part.refdes)).map(part => labelDistance(part.item, label.item)).filter(distance => distance.gap < LABEL_SIGHT).map(distance => distance.cost));
  for (let index = values.length - 1; index >= 0; index--) {
    if (values[index].key.startsWith("R:") && nearestOf(values[index], /^(L|FB|BD|EMI)\d/) < nearestOf(values[index], VALUE_PART.R)) values.splice(index, 1);
  }
  const around = (label: PartLabel) => parts.flatMap((part, index) => {
    if (!(VALUE_PART[label.key[0]] ?? VALUE_PART.D).test(part.refdes)) return [];
    const distance = labelDistance(part.item, label.item);
    return distance.gap < LABEL_SIGHT ? [{ part: index, ...distance }] : [];
  });
  const valueAround = values.map(around), markAround = marks.map(around);
  // How far this drawing prints labels from their parts, measured on the sheet (2026-11-25: the reference prints them
  // 0.8 % away, the redraw 3–5 % away on some sheets): two and a half times the usual gap, and room beyond the farthest
  // ordinary one (sheet 21 of the real E1.S pair: sixteen pull-ups with their values 2.66–2.80 % away, a reach of 2.79 %
  // from the usual gap alone kept three and dropped one), within 1.5–6 % of the page. Not-fitted marks have their own
  // place (the redraw prints NI under the value, 4–5 % from the part): measured apart.
  const usual = (lists: typeof valueAround, times: number) => {
    const gaps = lists.map(list => Math.min(Infinity, ...list.map(edge => edge.gap))).filter(gap => gap < LABEL_SIGHT).sort((left, right) => left - right);
    return Math.max((gaps[Math.floor(gaps.length / 2)] ?? 0.006) * times, (gaps[Math.floor(gaps.length * 0.9)] ?? 0) * 1.3);
  };
  const reach = Math.min(0.06, Math.max(VALUE_REACH, usual(valueAround, 2.5))), markReach = Math.min(0.07, Math.max(VALUE_REACH, usual(markAround, 1.6)));
  const refdes = parts.map(part => part.refdes);
  // Where this drawing prints a not-fitted mark: after its Ref Des (under it, or right of it in the same row) or before it,
  // learned from the marks that clearly belong to one part. A mark on the other side of a Ref Des counts as twice as far, and a
  // mark exactly in line with a Ref Des on the usual side is that part's even far away, when no other is nearer (sheet 36
  // of the real E1.S pair: the reference prints NOPOP under a choke, 5.5 % below its Ref Des, in line with it; the
  // resistor under the choke is 1.4 % away and was named instead of the choke, on four of seven parts).
  const after = (part: CircuitDiffText, mark: CircuitDiffText) => { const down = center(mark).y - center(part).y; return down > 0.003 || (down >= -0.003 && center(mark).x > center(part).x); };
  const beside = markAround.flatMap((list, index) => {
    const [first, second] = [...list].sort((left, right) => left.cost - right.cost);
    return first && first.gap < markReach && (!second || second.cost >= Math.max(first.cost * 1.5, first.cost + 0.003)) ? [after(parts[first.part].item, marks[index].item)] : [];
  });
  // With too few marks to learn from, after is taken unless one says otherwise: a Ref Des is the first label of its part
  // (sheet 35: its only mark is the NOPOP under a choke, 1.4 % above the resistor that was named instead).
  const afterShare = beside.filter(Boolean).length / (beside.length || 1), habit = beside.length < 3 ? (beside.every(Boolean) ? "after" : "") : afterShare >= 0.8 ? "after" : afterShare <= 0.2 ? "before" : "";
  const against = (part: CircuitDiffText, mark: CircuitDiffText) => habit !== "" && after(part, mark) !== (habit === "after");
  const valueSide: LabelSide = { seen: valueAround.map(list => list.map(edge => ({ part: edge.part, cost: edge.cost, usable: edge.gap < reach }))), keys: values.map(value => value.key), refdes };
  /** The marks, once the values have their parts: a mark right beside a value may be that value's part's (the redraw prints NI under the value). */
  const markSide = (valueOwner: readonly number[]): LabelSide => ({ keys: marks.map(mark => mark.key), refdes, seen: marks.map((mark, index) => {
    const edges = new Map<number, LabelEdge>();
    const inLine = habit ? markAround[index].filter(edge => edge.gap >= markReach && edge.out < 0.0008 && !against(parts[edge.part].item, mark.item)).sort((left, right) => left.gap - right.gap)[0] : undefined;
    for (const edge of markAround[index]) edges.set(edge.part, { part: edge.part, cost: edge.cost * (against(parts[edge.part].item, mark.item) ? 2 : 1), usable: edge.gap < markReach || edge === inLine });
    values.forEach((value, v) => {
      const part = valueOwner[v];
      if (part < 0) return;
      const distance = labelDistance(value.item, mark.item), known = edges.get(part);
      if (distance.gap < MARK_BY_VALUE && (!known || distance.cost < known.cost || !known.usable)) edges.set(part, { part, cost: known ? Math.min(distance.cost, known.cost) : distance.cost, usable: true });
    });
    return [...edges.values()];
  }) });
  const named = new Map<string, CircuitDiffText>();
  for (const part of parts) if (!named.has(part.refdes)) named.set(part.refdes, part.item);
  /** What each Ref Des carries (a part drawn in sections is one part: its nearest label), and the Ref Des of each label. */
  const held = (labels: readonly PartLabel[], side: LabelSide, match: LabelMatch) => {
    const map = new Map<string, HeldLabel>(), owners = labels.map((_, index) => match.owner[index] < 0 ? "" : refdes[match.owner[index]]);
    labels.forEach((label, index) => {
      const known = map.get(owners[index]);
      if (!owners[index] || (known && known.cost <= match.cost[index])) return;
      map.set(owners[index], { key: label.key, item: label.item, tight: match.tight[index], swayed: match.swayed[index], cost: match.cost[index], label: index, near: [...new Set(side.seen[index].filter(edge => edge.usable).map(edge => refdes[edge.part]))] });
    });
    return { map, owners };
  };
  return { named, values, marks, valueSide, markSide, held };
}

/**
 * The values and not-fitted marks of the parts on two sheets, part by part (2026-11-25, the real E1.S pair: four
 * resistors 2.21KΩ → 100KΩ, two capacitors 25 V → 16 V, four pull-ups 9.1K → 4.7K, whatever the sheet or block was
 * redrawn). Each label (written one way, see circuitLabelKey) is given to a Ref Des of a matching kind on its own sheet
 * (matchLabelSides); a part whose label differs between the sides is a change, marked on both drawings.
 *
 * A change both sides pair clearly is certain. One that needed the looser pairing must be borne out by the sheet: for a
 * value, one side has to print that value more often and the other the new one (two labels the pairing crossed are not two
 * changes); for a mark, the other side's nearest mark must not be one that could be this part's (then the two are listed
 * together for reference, `unsure`). `leftovers` are the labels nothing above explains; valueCountFindings lists them.
 */
export function matchCircuitPartValues(beforeItems: readonly CircuitDiffText[], afterItems: readonly CircuitDiffText[],
  crossed?: { base: ReadonlyMap<string, CircuitCropRect>; work: ReadonlyMap<string, CircuitCropRect> },
  symbols?: { base: ReadonlyArray<{ ref: string; box: CircuitCropRect }>; work: ReadonlyArray<{ ref: string; box: CircuitCropRect }> },
  facts?: { base: PartFacts; work: PartFacts }): { changes: CircuitValueChange[]; leftovers: CircuitValueLeftovers; parts: CircuitValueParts } {
  const sheets = [readPartLabels(beforeItems), readPartLabels(afterItems)], changes: CircuitValueChange[] = [];
  const valueMatch = matchLabelSides(sheets[0].valueSide, sheets[1].valueSide);
  const markSides = [sheets[0].markSide(valueMatch.base.owner), sheets[1].markSide(valueMatch.work.owner)], markMatch = matchLabelSides(markSides[0], markSides[1]);
  const read = (index: number, value: LabelMatch, mark: LabelMatch) => ({ named: sheets[index].named, values: sheets[index].values, marks: sheets[index].marks,
    value: sheets[index].held(sheets[index].values, sheets[index].valueSide, value), mark: sheets[index].held(sheets[index].marks, markSides[index], mark) });
  const base = read(0, valueMatch.base, markMatch.base), work = read(1, valueMatch.work, markMatch.work);
  const sides = [["base", base, work], ["work", work, base]] as const;
  // Labels that need no explaining: those of parts only one side has (that part is listed by name), and those of parts
  // that carry the same on both sides.
  const settled = { base: { value: new Set<number>(), mark: new Set<number>() }, work: { value: new Set<number>(), mark: new Set<number>() } };
  for (const [side, own, other] of sides) for (const kind of ["value", "mark"] as const) own[kind].owners.forEach((refdes, index) => {
    if (!refdes) return;
    const theirs = other[kind].map.get(refdes);
    if (!other.named.has(refdes) || (theirs && theirs.key === (kind === "value" ? own.values : own.marks)[index].key)) settled[side][kind].add(index);
  });
  // Values: how many more of each one side prints among the labels still open.
  const net = new Map<string, number>();
  base.values.forEach((label, index) => { if (!settled.base.value.has(index)) net.set(label.key, (net.get(label.key) ?? 0) + 1); });
  work.values.forEach((label, index) => { if (!settled.work.value.has(index)) net.set(label.key, (net.get(label.key) ?? 0) - 1); });
  const candidates = [...base.value.map].flatMap(([refdes, old]) => { const now = work.value.map.get(refdes); return now && now.key !== old.key ? [{ refdes, old, now, tight: old.tight && now.tight, cost: old.cost + now.cost }] : []; });
  const take = (candidate: (typeof candidates)[number]) => {
    net.set(candidate.old.key, (net.get(candidate.old.key) ?? 0) - 1); net.set(candidate.now.key, (net.get(candidate.now.key) ?? 0) + 1);
    settled.base.value.add(candidate.old.label); settled.work.value.add(candidate.now.label);
    changes.push({ refdes: candidate.refdes, before: [candidate.old.key], after: [candidate.now.key], baseItem: candidate.old.item, workItem: candidate.now.item });
  };
  for (const candidate of candidates) if (candidate.tight) take(candidate);
  for (const candidate of candidates.filter(entry => !entry.tight).sort((left, right) => left.cost - right.cost)) if ((net.get(candidate.old.key) ?? 0) > 0 && (net.get(candidate.now.key) ?? 0) < 0) take(candidate);
  // Fitted or not: a mark on a part one side, none on the same part the other side. A cross drawn over the part is a mark
  // too (the user's company's way, where the reference writes NOPOP), so a word on one side and a cross on the other agree.
  const struck = (side: "base" | "work", refdes: string) => crossed?.[side].has(refdes) ?? false;
  const otherSide = (side: "base" | "work") => side === "base" ? "work" : "base";
  for (const [side, own, other] of sides) for (const [refdes, held] of own.mark.map) if (other.named.has(refdes) && !other.mark.map.has(refdes) && struck(otherSide(side), refdes)) settled[side].mark.add(held.label);
  const lone = sides.flatMap(([side, own, other]) => [...own.mark.map].filter(([refdes]) => other.named.has(refdes) && !other.mark.map.has(refdes) && !struck(otherSide(side), refdes)).map(([refdes, held]) => ({ side, refdes, held })));
  const paired = new Set<(typeof lone)[number]>();
  for (const left of lone.filter(entry => entry.side === "base")) {
    // The other side's lone mark could be this part's (or this one that part's): the same part marked, placed differently.
    const right = lone.find(entry => entry.side === "work" && !paired.has(entry) && !(left.held.tight && entry.held.tight) && (left.held.near.includes(entry.refdes) || entry.held.near.includes(left.refdes)));
    if (!right) continue;
    paired.add(left); paired.add(right);
    settled.base.mark.add(left.held.label); settled.work.mark.add(right.held.label);
    changes.push({ refdes: left.refdes === right.refdes ? left.refdes : `${left.refdes} 或 ${right.refdes}`, before: ["DNP"], after: ["DNP"], fitted: "base", unsure: true, baseItem: left.held.item, workItem: right.held.item });
  }
  for (const entry of lone) {
    if (paired.has(entry)) continue;
    settled[entry.side].mark.add(entry.held.label);
    const there = (entry.side === "base" ? work : base).named.get(entry.refdes);
    changes.push({ refdes: entry.refdes, before: entry.side === "base" ? ["DNP"] : [], after: entry.side === "work" ? ["DNP"] : [], fitted: entry.side,
      ...(entry.side === "base" ? { baseItem: entry.held.item, workItem: there } : { workItem: entry.held.item, baseItem: there }) });
  }
  // A part crossed out on one side only, with no word on either side: fitted on one side, not on the other.
  for (const [side, own, other] of sides) for (const [refdes, box] of crossed?.[side] ?? []) {
    if (own.mark.map.has(refdes) || !other.named.has(refdes) || other.mark.map.has(refdes) || struck(otherSide(side), refdes)) continue;
    // The other drawing prints a not-fitted word at this part's symbol (3 % of the page at most, and nearer to it than to
    // any other part's symbol): not fitted there too, whichever number the word was given to. A round mounting hole has
    // its NI under the symbol, nearer the next hole's number than its own; one revision of the user's riser board also
    // crossed the hole's middle, and the hole was listed as fitted in the other revision (2026-12-02).
    const said = (name: "base" | "work", sheet: typeof base) => {
      const list = symbols?.[name] ?? [], part = list.find(entry => entry.ref === refdes);
      const away = (item: CircuitDiffText, box: CircuitCropRect) => Math.hypot(Math.max(0, box.x - (item.x + item.width), item.x - (box.x + box.width)), Math.max(0, box.y - (item.y + item.height), item.y - (box.y + box.height)));
      return Boolean(part) && sheet.marks.some(mark => { const gap = away(mark.item, part!.box); return gap < 0.03 && !list.some(entry => entry !== part && away(mark.item, entry.box) < gap); });
    };
    if (said(otherSide(side), other)) continue;
    const cross: CircuitDiffText = { str: "X", x: box.x, y: box.y, width: box.width, height: box.height };
    changes.push({ refdes, before: side === "base" ? ["DNP"] : [], after: side === "work" ? ["DNP"] : [], fitted: side, crossed: side,
      ...(side === "base" ? { baseItem: cross, workItem: other.named.get(refdes) } : { workItem: cross, baseItem: other.named.get(refdes) }) });
  }
  // Marked on both sides, one of the marks given to the part only because the other side marks it there: for a look.
  for (const [refdes, old] of base.mark.map) { const now = work.mark.map.get(refdes); if (now && (old.swayed || now.swayed)) changes.push({ refdes, before: ["DNP"], after: ["DNP"], fitted: "base", unsure: true, baseItem: old.item, workItem: now.item }); }
  // Every mark of a part listed above is explained by it (a part drawn in sections may carry two).
  for (const [side, own] of sides) own.mark.owners.forEach((refdes, index) => { if (refdes && lone.some(entry => entry.side === side && entry.refdes === refdes)) settled[side].mark.add(index); });
  const open = (side: "base" | "work", own: typeof base) => [...own.values.filter((_, index) => !settled[side].value.has(index)), ...own.marks.filter((_, index) => !settled[side].mark.has(index))].map(label => ({ key: label.key, item: label.item }));
  changes.sort((left, right) => left.refdes.localeCompare(right.refdes, undefined, { numeric: true }));
  const values = (own: typeof base) => Object.fromEntries([...own.value.map].filter(([refdes]) => refdes).map(([refdes, held]) => [refdes, held.key]));
  const told = { changes, leftovers: { base: open("base", base), work: open("work", work) }, parts: { base: values(base), work: values(work) } };
  return facts ? settleByFacts(told, facts) : told;
}
type PartFacts = NonNullable<CircuitPageNetlist["facts"]>;
/**
 * The marks of one drawing can be read as standing at the very parts the other marks: in rows of resistors 3.9 pt apart
 * each NI touches two of them, and read one row off they were a part fitted here and one fitted there (2026-12-17). Asked
 * only when as many parts are marked on both sides; every mark must be one that could as well be the other part's.
 */
function marksAgree(facts: { base: PartFacts; work: PartFacts }, read: (ref: string) => boolean): boolean {
  const marked = (side: "base" | "work") => Object.keys(facts[side]).filter(ref => read(ref) && facts[side][ref].notFitted);
  const base = marked("base"), work = marked("work");
  if (!base.length || base.length !== work.length || base.every(ref => facts.work[ref].notFitted)) return false;
  const fits = (own: "base" | "work", mine: readonly string[], wanted: readonly string[]) => {
    const taker = new Map<string, string>();
    const place = (ref: string, seen: Set<string>): boolean => {
      const mark = facts[own][ref].notFitted!;
      return wanted.some(target => {
        if (seen.has(target) || (target !== ref && !mark.near?.includes(target))) return false;
        seen.add(target);
        const holder = taker.get(target);
        if (holder !== undefined && !place(holder, seen)) return false;
        taker.set(target, ref);
        return true;
      });
    };
    return mine.every(ref => place(ref, new Set()));
  };
  return fits("work", work, base) || fits("base", base, work);
}
/**
 * What the reading found at each part (CircuitPageNetlist.facts) goes before what the words alone suggest: a part read in
 * both drawings has the value and the fitted mark printed at it. The words decide only for parts one reading has not.
 */
function settleByFacts(told: { changes: CircuitValueChange[]; leftovers: CircuitValueLeftovers; parts: CircuitValueParts }, facts: { base: PartFacts; work: PartFacts }) {
  const read = (ref: string) => facts.base[ref] !== undefined && facts.work[ref] !== undefined;
  const item = (fact: { text: string; box: CircuitCropRect }): CircuitDiffText => ({ str: fact.text, ...fact.box });
  // (Two parts a mark lies between are named together: 「R1 或 R2」.)
  // A number written short in a note (R16 NO STUFF, where the sheet's parts are R16_A1B3) is no part of its own.
  const whole = new Set(Object.keys(facts.base).concat(Object.keys(facts.work)).filter(ref => ref.includes(PART_TAIL)).map(ref => ref.slice(0, ref.indexOf(PART_TAIL))));
  const changes = told.changes.filter(change => {
    const refs = change.refdes.split(" 或 ");
    if (refs.some(ref => whole.has(ref) && !facts.base[ref] && !facts.work[ref])) return false;
    // Nor is one named in a sentence of the other drawing (「combine together because of U14 & U16」), with no such part there.
    const there = change.fitted === "base" ? change.workItem : change.baseItem;
    if (change.fitted && there && collapse(there.str).split(" ").length >= 4 && refs.some(ref => !facts[change.fitted === "base" ? "work" : "base"][ref])) return false;
    if (!refs.every(read)) return true;
    // The value of a part the reading found no value at, in one drawing or both, is still what the words say.
    return !change.fitted && !change.unsure && refs.some(ref => !facts.base[ref].value || !facts.work[ref].value);
  }).map(change => !change.fitted && !facts.base[change.refdes] && !facts.work[change.refdes] ? { ...change, note: true } : change);
  const alike = marksAgree(facts, read);
  for (const ref of Object.keys(facts.base)) {
    if (!read(ref)) continue;
    const mine = facts.base[ref], theirs = facts.work[ref];
    if (!alike && Boolean(mine.notFitted) !== Boolean(theirs.notFitted)) {
      const side = mine.notFitted ? "base" as const : "work" as const, mark = (mine.notFitted ?? theirs.notFitted)!, other = side === "base" ? theirs : mine;
      const there = other.value ? item(other.value) : undefined;
      changes.push({ refdes: ref, before: side === "base" ? ["DNP"] : [], after: side === "work" ? ["DNP"] : [], fitted: side, ...(mark.text === "X" ? { crossed: side } : {}),
        ...(side === "base" ? { baseItem: item(mark), ...(there ? { workItem: there } : {}) } : { workItem: item(mark), ...(there ? { baseItem: there } : {}) }) });
    }
    if (mine.value && theirs.value && mine.value.key !== theirs.value.key)
      changes.push({ refdes: ref, before: [mine.value.key], after: [theirs.value.key], baseItem: item(mine.value), workItem: item(theirs.value), ...(mine.notFitted && theirs.notFitted ? { unfitted: true } : {}) });
  }
  changes.sort((left, right) => left.refdes.localeCompare(right.refdes, undefined, { numeric: true }));
  // Labels a part has are explained; where nearly every resistor and capacitor has its value, those left over are printed in
  // notes and tables, not at parts.
  const leftovers = (side: "base" | "work") => {
    const valued = Object.entries(facts[side]).filter(([ref]) => /^P?[RC]\d/.test(ref)), known = valued.filter(([, fact]) => fact.value).length;
    if (valued.length >= 4 && known >= valued.length * 0.95) return [];
    const boxes = Object.values(facts[side]).flatMap(fact => [fact.value?.box, fact.notFitted?.box]).filter((box): box is CircuitCropRect => Boolean(box));
    return told.leftovers[side].filter(({ item: label }) => !boxes.some(box => Math.abs(box.x + box.width / 2 - label.x - label.width / 2) < 0.002 && Math.abs(box.y + box.height / 2 - label.y - label.height / 2) < 0.002));
  };
  const values = (side: "base" | "work") => ({ ...told.parts[side], ...Object.fromEntries(Object.entries(facts[side]).flatMap(([ref, fact]) => fact.value ? [[ref, fact.value.key]] : [])) });
  return { changes, leftovers: { base: leftovers("base"), work: leftovers("work") }, parts: { base: values("base"), work: values("work") } };
}
/** The part-by-part changes alone (see matchCircuitPartValues). */
export const diffCircuitPartValues = (beforeItems: readonly CircuitDiffText[], afterItems: readonly CircuitDiffText[]): CircuitValueChange[] => matchCircuitPartValues(beforeItems, afterItems).changes;

/**
 * The values no part-by-part change explains (see matchCircuitPartValues), from the labels left over on each side: a clean
 * swap of one value for another, as many labels each way, is a change of those parts and counted, each pair marked where
 * its labels are; a not-fitted mark with no part is counted and marked where it is. Anything else (a part code not read as
 * a value, a label missing on one side) is listed to check: label by label, each boxed where it is, when a value has open
 * labels on one side only and there are few (LOOSE_MAX), else one line per kind of value. `listed` are labels a text finding of the page already
 * shows. A page read before 2026-11-25 has no leftovers: its counts (valueCounts) less its part-by-part changes are used.
 */
/** Up to this many value labels no part explains are listed one by one; more stay one line per kind of value. */
const LOOSE_MAX = 8;
function valueCountFindings(diff: CircuitLocalPageDiff, listed: (item: CircuitDiffText) => boolean = () => false): Array<CircuitLocalFinding & { rank: number; own: boolean }> {
  const left = new Map<string, number>();
  const add = (key: string, by: number) => left.set(key, (left.get(key) ?? 0) + by);
  const open = { base: (diff.valueLeftovers?.base ?? []).filter(label => !listed(label.item)), work: (diff.valueLeftovers?.work ?? []).filter(label => !listed(label.item)) };
  if (diff.valueLeftovers) { for (const label of open.base) add(label.key, 1); for (const label of open.work) add(label.key, -1); }
  else {
    for (const change of diff.valueCounts ?? []) add(change.token, change.side === "base" ? change.count : -change.count);
    // Each part-by-part change already says one part each way (a guess does not: it only names parts below).
    for (const change of diff.valueChanges ?? []) { if (change.unsure) continue; for (const key of change.before) add(key, -1); for (const key of change.after) add(key, 1); }
  }
  const guesses = (side: "base" | "work") => diff.valueLeftovers ? [] : [...new Set((diff.valueChanges ?? []).filter(change => change.unsure && change.fitted === side).map(change => change.refdes))];
  const kinds: Record<string, string> = { R: "電阻", C: "電容", F: "晶振", D: "不上件標示" };
  const findings: Array<CircuitLocalFinding & { rank: number; own: boolean }> = [];
  const byPlace = (labels: Array<{ key: string; item: CircuitDiffText }>) => [...labels].sort((a, b) => Math.abs(a.item.y - b.item.y) > 0.01 ? a.item.y - b.item.y : a.item.x - b.item.x);
  for (const [kind, words] of Object.entries(kinds)) {
    const entries = [...left].filter(([key, count]) => key[0] === kind && count !== 0);
    if (!entries.length) continue;
    const base = entries.filter(([, count]) => count > 0), work = entries.filter(([, count]) => count < 0);
    const item = (key: string, side: "base" | "work") => open[side].find(label => label.key === key)?.item ?? (diff.valueCounts ?? []).find(change => change.token === key && change.side === side)?.item;
    if (kind === "D") {
      // Not-fitted marks: one per part, so how many more one side prints is how many parts differ, sure even when which
      // ones is not (2026-11-25, the real E1.S pair: every page where the counts differed had that many parts changed).
      const total = entries.reduce((sum, [, count]) => sum + count, 0);
      if (!total) continue;
      const side = total > 0 ? "base" : "work", count = Math.abs(total), maybe = guesses(side), label = side === "base" ? "基準版" : "比對版";
      const marks = byPlace(open[side].filter(mark => mark.key === "DNP"));
      if (marks.length === count && !open[side === "base" ? "work" : "base"].some(mark => mark.key === "DNP")) {
        // Each mark is shown where it is, one finding per mark.
        for (const mark of marks) findings.push({ rank: 0, own: true, category: "label-name", priority: "high", certainty: "unclear",
          title: clip(`1 顆零件的上件狀態不一樣：${label}這裡多 1 個不上件標示（NOPOP／NI），旁邊對不到零件編號`, 280), location: describeCircuitDiffPlace(mark.item),
          officialEvidence: side === "base" ? `基準版這裡標了不上件（${mark.item.str}）` : "基準版沒有對應的不上件標示", workingEvidence: side === "work" ? `比對版這裡標了不上件（${mark.item.str}）` : "比對版沒有對應的不上件標示",
          suggestion: `${label}這裡多標了一個不上件（NOPOP／NI），另一版對應的零件沒有標，裝不裝會不一樣。請看框起來的標示旁邊是哪一顆零件。`, officialBox: side === "base" ? textBox(mark.item) : null, workingBox: side === "work" ? textBox(mark.item) : null });
        continue;
      }
      findings.push({ rank: 0, own: true, category: "label-name", priority: "high", certainty: "unclear",
        title: clip(`${count} 顆零件的上件狀態不一樣：${label}多 ${count} 個不上件標示（NOPOP／NI）${maybe.length ? `，可能是 ${maybe.slice(0, 6).join("、")}` : ""}`, 280), location: marks[0] ? describeCircuitDiffPlace(marks[0].item) : "這一頁的零件標示",
        officialEvidence: side === "base" ? `基準版這一頁多 ${count} 個不上件標示` : "基準版這一頁的不上件標示比較少", workingEvidence: side === "work" ? `比對版這一頁多 ${count} 個不上件標示` : "比對版這一頁的不上件標示比較少",
        suggestion: `${label}這一頁多標了 ${count} 個不上件（NOPOP／NI），另一版對應的零件沒有標，裝不裝會不一樣。${maybe.length ? `最可能是 ${maybe.slice(0, 6).join("、")}，` : ""}請在圖上核對。`,
        officialBox: side === "base" && marks[0] ? textBox(marks[0].item) : null, workingBox: side === "work" && marks[0] ? textBox(marks[0].item) : null });
      continue;
    }
    if (base.length === 1 && work.length === 1 && base[0][1] === -work[0][1]) {
      const count = base[0][1], from = describeCircuitValue(base[0][0]), to = describeCircuitValue(work[0][0]);
      const olds = byPlace(open.base.filter(label => label.key === base[0][0])), news = byPlace(open.work.filter(label => label.key === work[0][0]));
      if (olds.length === count && news.length === count) {
        // Every label of the swap is shown where it is: one finding per pair, in the order they lie on the sheet.
        olds.forEach((old, index) => findings.push({ rank: 0, own: true, category: "label-name", priority: "high", certainty: "suspected",
          title: clip(`1 顆${words}的數值不一樣：${from} → ${to}（旁邊對不到零件編號）`, 280), location: describeCircuitDiffPlace(news[index].item),
          officialEvidence: `基準版這裡標 ${from}（${old.item.str}）`, workingEvidence: `比對版這裡標 ${to}（${news[index].item.str}）`,
          suggestion: `兩版這一頁剛好有 ${count} 個 ${from} 換成 ${to}，但標示旁邊對不到零件編號。請看框起來的標示是哪一顆零件。`, officialBox: textBox(old.item), workingBox: textBox(news[index].item) }));
        continue;
      }
      findings.push({ rank: 0, own: true, category: "label-name", priority: "high", certainty: "suspected",
        title: clip(`${count} 顆${words}的數值不一樣：${from} → ${to}（標示離零件編號太遠，沒有逐顆對到）`, 280), location: "這一頁的零件標示",
        officialEvidence: `基準版這一頁多 ${count} 個 ${from}`, workingEvidence: `比對版這一頁多 ${count} 個 ${to}`,
        suggestion: `兩版這一頁剛好有 ${count} 個 ${from} 換成 ${to}，但標示離零件編號太遠，沒辦法確定是哪幾顆。請在圖上找 ${to} 的零件核對。`, officialBox: textBox(item(base[0][0], "base")), workingBox: textBox(item(work[0][0], "work")) });
      continue;
    }
    // A value only one side has open labels of: each of those labels is listed and boxed where it is, so two parts changed
    // together are both shown (2026-12-02, page 26: two resistors 0Ω → 51Ω, only the first label was boxed). A value both
    // sides have open labels of (which ones match is unknown) stays in one line.
    const loose = (side: "base" | "work", list: typeof entries) => list.flatMap(([key]) => open[side === "base" ? "work" : "base"].some(label => label.key === key) ? [] : byPlace(open[side].filter(label => label.key === key)).map(label => ({ side, ...label })));
    const singles = [...loose("base", base), ...loose("work", work)];
    let rest = { base, work };
    if (singles.length && singles.length <= LOOSE_MAX) {
      for (const single of singles) {
        const label = single.side === "base" ? "基準版" : "比對版", value = describeCircuitValue(single.key);
        findings.push({ rank: 2, own: true, category: "label-name", priority: "medium", certainty: "unclear",
          title: clip(`1 顆${words}的數值不一樣：${label}這裡標 ${value}，另一版沒有對到同樣的數值（旁邊對不到零件編號）`, 280), location: describeCircuitDiffPlace(single.item),
          officialEvidence: single.side === "base" ? `基準版這裡標 ${value}（${single.item.str}）` : `基準版沒有對到 ${value}`, workingEvidence: single.side === "work" ? `比對版這裡標 ${value}（${single.item.str}）` : `比對版沒有對到 ${value}`,
          suggestion: `${label}這裡的 ${value} 在另一版沒有對到同樣數值的零件（可能是數值改了、料號寫法沒換算成數值，或標示離零件編號太遠）。請看框起來的標示是哪一顆零件，再到另一版核對同一顆。`,
          officialBox: single.side === "base" ? textBox(single.item) : null, workingBox: single.side === "work" ? textBox(single.item) : null });
      }
      const done = new Set(singles.map(single => `${single.side}:${single.key}`));
      rest = { base: base.filter(([key]) => !done.has(`base:${key}`)), work: work.filter(([key]) => !done.has(`work:${key}`)) };
      if (!rest.base.length && !rest.work.length) continue;
    }
    const side = (list: typeof entries) => list.map(([key, count]) => `${describeCircuitValue(key)} 多 ${Math.abs(count)} 個`).join("、");
    findings.push({ rank: 2, own: true, category: "label-name", priority: "medium", certainty: "unclear",
      title: clip(`${words}的標示數量不一樣（沒有對到同一個零件編號）：${rest.base.length ? `基準版 ${side(rest.base)}` : "基準版沒有多的"}；${rest.work.length ? `比對版 ${side(rest.work)}` : "比對版沒有多的"}`, 280), location: "這一頁的零件標示",
      officialEvidence: rest.base.length ? `基準版這一頁 ${side(rest.base)}` : "基準版沒有多出來的數值", workingEvidence: rest.work.length ? `比對版這一頁 ${side(rest.work)}` : "比對版沒有多出來的數值",
      suggestion: "這些數值在兩版的數量不一樣，但沒有對到同一個零件編號（可能是料號寫法沒換算成數值，例如磁珠、共模電感，或標示離零件太遠）。請按數值核對對應位號。", officialBox: rest.base.length ? textBox(item(rest.base[0][0], "base")) : null, workingBox: rest.work.length ? textBox(item(rest.work[0][0], "work")) : null });
  }
  // The same part marked not fitted on both sides, the marks placed differently: one line for a look, never counted.
  const placed = diff.valueLeftovers ? (diff.valueChanges ?? []).filter(change => change.unsure && change.fitted && change.baseItem && change.workItem) : [];
  if (placed.length) findings.push({ rank: 7, own: false, category: "label-name", priority: "low", certainty: "unclear",
    title: clip(`${CIRCUIT_FOR_REFERENCE}${placed.length} 個不上件標示（NOPOP／NI）放的位置和另一版不一樣，應該是同一顆：${placed.slice(0, 8).map(change => change.refdes).join("、")}`, 280), location: describeCircuitDiffPlace(placed[0].workItem!),
    officialEvidence: clip(`基準版的標示：${placed.map(change => `${change.refdes}（${describeCircuitDiffPlace(change.baseItem!)}）`).join("、")}`, 1900), workingEvidence: clip(`比對版的標示：${placed.map(change => `${change.refdes}（${describeCircuitDiffPlace(change.workItem!)}）`).join("、")}`, 1900),
    suggestion: "兩版在這些零件旁邊各有一個不上件標示，只是放的位置不同（離別的零件編號比較近）。看一眼標的是不是同一顆就好。", officialBox: textBox(placed[0].baseItem), workingBox: textBox(placed[0].workItem) });
  return findings;
}
/**
 * A test point is a bare pad: no part is fitted there, so a not-fitted word (or a cross) that only one drawing puts at it
 * changes nothing on the board. On the owner's E1.S pair the checked drawing's library prints NI beside every test pad
 * and the reference's does not: 146 of the 267 findings still standing were that, each a box of 必須檢查, and seven pages
 * were red for nothing else (2026-12-04: 「為什麼一大堆都被莫名其妙框起來點進去根本都沒有問題」). Such marks are one line a
 * page, for reference. A test point's value and its pins are compared like any other part's.
 */
const TEST_POINT = new RegExp(`^(TP|VS|NT)\\d+[A-Z]?(?:${PART_TAIL}[A-Z0-9]+)*$`, "i");
const testPointMark = (change: CircuitValueChange) => Boolean(change.fitted) && !change.unsure && TEST_POINT.test(change.refdes);
/** The not-fitted marks only one drawing puts on test points: one line a page, for reference, never counted. */
function testPointMarkFinding(changes: readonly CircuitValueChange[]): (CircuitLocalFinding & { rank: number }) | null {
  const marks = changes.filter(testPointMark).sort((left, right) => left.refdes.localeCompare(right.refdes, undefined, { numeric: true }));
  if (!marks.length) return null;
  const said = (side: "base" | "work") => {
    const list = marks.filter(change => change.fitted === side).map(change => `${change.refdes}${change.crossed === side ? "（打叉）" : ""}`);
    return `${side === "base" ? "基準版" : "比對版"}：${list.length ? `${list.join("、")} 標了不上件` : "這些測試點都沒有標不上件"}`;
  };
  const first = marks[0], place = first.workItem ?? first.baseItem;
  return { rank: 7, category: "label-name", priority: "low", certainty: "unclear",
    title: clip(`${CIRCUIT_FOR_REFERENCE}${marks.length} 個測試點的不上件標示（NOPOP／NI）只有一版有（測試點沒有零件要上，不列為問題）：${marks.slice(0, 8).map(change => change.refdes).join("、")}${marks.length > 8 ? " 等" : ""}`, 280),
    location: place ? describeCircuitDiffPlace(place) : "這一頁", officialEvidence: clip(said("base"), 1900), workingEvidence: clip(said("work"), 1900),
    suggestion: "測試點只是板子上的一個焊墊，沒有零件要上，所以有沒有標不上件，做出來的板子都一樣（2026-12-04 起不列為問題）。這一行只是把讀到的不同留著備查。",
    officialBox: textBox(first.baseItem), workingBox: textBox(first.workItem) };
}
/** The findings of value changes: one per part, most telling (a value, not only fitted or not) first. */
function valueFindings(changes: readonly CircuitValueChange[]): Array<CircuitLocalFinding & { rank: number }> {
  const words = (keys: readonly string[]) => keys.map(describeCircuitValue).join("、");
  // How a side marks the part not fitted: a word beside it, or a cross drawn over it (2026-12-01).
  const marked = (change: CircuitValueChange, side: "base" | "work") => change.crossed === side ? `${change.refdes} 上面打了叉（不上件）` : `${change.refdes} 旁邊標了不上件`;
  const how = (change: CircuitValueChange) => change.crossed ? "在零件上打叉（不上件）" : "標不上件（NOPOP／NI）";
  return changes.filter(change => !change.unsure && !testPointMark(change)).map(change => ({ rank: change.unfitted || change.note ? 3 : 0, category: "label-name" as const, priority: change.unfitted || change.note ? "medium" as const : "high" as const, certainty: change.unfitted || change.note ? "unclear" as const : "suspected" as const,
    title: clip(change.note ? `備註裡寫的 ${change.refdes} 數值不一樣：${words(change.before)} → ${words(change.after)}` : change.unfitted ? `${change.refdes} 的數值不一樣（兩版都不上件）：${words(change.before)} → ${words(change.after)}` : change.fitted ? `${change.refdes} 的上件狀態不一樣：${change.fitted === "base" ? `基準版${how(change)}，比對版沒有標` : `比對版${how(change)}，基準版沒有標`}` : `${change.refdes} 的數值不一樣：${words(change.before)} → ${words(change.after)}`, 280),
    location: change.workItem ? describeCircuitDiffPlace(change.workItem) : change.baseItem ? describeCircuitDiffPlace(change.baseItem) : "這一頁",
    officialEvidence: change.fitted ? (change.fitted === "base" ? marked(change, "base") : `${change.refdes} 沒有不上件的標示（沒有 NOPOP／NI，也沒有打叉）`) : `${change.refdes}：${words(change.before)}（${change.baseItem?.str ?? ""}）`,
    workingEvidence: change.fitted ? (change.fitted === "work" ? marked(change, "work") : `${change.refdes} 沒有不上件的標示（沒有 NOPOP／NI，也沒有打叉）`) : `${change.refdes}：${words(change.after)}（${change.workItem?.str ?? ""}）`,
    suggestion: change.fitted ? "一邊標了這顆零件不上件，另一邊同樣的零件旁邊沒有標，裝不裝會不一樣。請確認哪一版才對。" : "同一顆零件兩版標的數值不一樣（料號和數值兩種寫法已經換算成同一種再比）。請確認是故意改的值，還是標錯了。",
    officialBox: textBox(change.baseItem), workingBox: textBox(change.workItem) }));
}

/**
 * The other part of a pair (2026-12-02, a sheet of the user's: the series resistors on SCL and on SDA both 0Ω → 51Ω, only the SDA one found; owner:
 * 「正常來講你查到了這一個另外一側應該也會有一個也是有問題的」). The two lines of a two-wire bus (SCL / SDA, MOSI / MISO,
 * TX / RX) or of a differential pair (_P / _N) carry the same parts, so a two-pin part whose value changed has a counterpart:
 * the same kind of part on the pair's other line wherever this one is on a line of the pair, and on the same named line
 * (a rail) wherever this one is on a named line outside the pair (a pull-up's counterpart is the other pull-up, not the
 * series resistor). Unless it is listed changed itself, the counterpart is listed to check (需要判斷) with what each side
 * read for it: not read, read the same (the pair no longer alike), or read different without being sure of it.
 */
function pairValueFindings(diff: CircuitLocalPageDiff): Array<CircuitLocalFinding & { rank: number; own: boolean }> {
  const parts = diff.valueParts, netlists = diff.netlists;
  if (!parts || !netlists || !circuitPairReadable(netlists)) return [];
  const changes = (diff.valueChanges ?? []).filter(change => !change.fitted && !change.unsure && change.before.length === 1 && change.after.length === 1 && circuitEitherWay(change.refdes));
  if (!changes.length) return [];
  const changed = new Set(changes.map(change => change.refdes));
  const kind = (ref: string) => /^[A-Z]+/.exec(ref)?.[0];
  const read = (netlist: CircuitPageNetlist) => {
    const pins = new Map<string, CircuitPinRead[]>(), on = new Map<number, Set<string>>(), names = new Map<number, string[]>(), named = new Map<string, number>();
    for (const pin of netlist.pins ?? []) { pins.set(pin.ref, [...(pins.get(pin.ref) ?? []), pin]); on.set(pin.net, (on.get(pin.net) ?? new Set<string>()).add(pin.ref)); }
    for (const entry of netlist.names ?? []) { names.set(entry.net, entry.names); for (const name of entry.names) named.set(name, entry.net); }
    // The pair's other line: one of this line's names written as its partner.
    const mirror = (net: number) => {
      const lines = new Map<number, [string, string]>();
      for (const name of names.get(net) ?? []) for (const partner of [...circuitBusPartners(name), ...circuitPairPartners(name)]) {
        const other = named.get(partner);
        if (other !== undefined && other !== net && !lines.has(other)) lines.set(other, [name, partner]);
      }
      return lines;
    };
    /** The counterparts of a two-pin part, with the two names that make the pair; loose: only its pair lines must fit. */
    const counterparts = (ref: string) => {
      const own = pins.get(ref) ?? [];
      if (own.length !== 2) return [];
      const wants = own.map(pin => ({ net: pin.net, mirror: mirror(pin.net), named: Boolean(names.get(pin.net)?.length) }));
      const lines = wants.flatMap(want => [...want.mirror.values()])[0];
      if (!lines) return [];
      const fits = (want: (typeof wants)[number], pin: CircuitPinRead, loose: boolean) => want.mirror.size ? want.mirror.has(pin.net) : loose || !want.named || pin.net === want.net;
      const near = [...new Set(wants.flatMap(want => [...want.mirror.keys()].flatMap(net => [...(on.get(net) ?? [])])))]
        .filter(other => other !== ref && kind(other) === kind(ref) && circuitEitherWay(other) && pins.get(other)?.length === 2);
      const pick = (loose: boolean) => near.filter(other => { const theirs = pins.get(other)!; return (fits(wants[0], theirs[0], loose) && fits(wants[1], theirs[1], loose)) || (fits(wants[0], theirs[1], loose) && fits(wants[1], theirs[0], loose)); });
      // A line outside the pair named differently on the other line (a connector pin's own name): the one part that sits on
      // the pair's other line the same way, if only one does.
      const strict = pick(false), loose = strict.length ? strict : pick(true);
      return (strict.length ? strict : loose.length === 1 ? loose : []).map(other => ({ ref: other, lines }));
    };
    const box = (ref: string) => { const bounds = boundsOf((pins.get(ref) ?? []).map(pin => pin.box)); return bounds && pad(bounds, 0.004); };
    return { counterparts, box };
  };
  const sides = { base: read(netlists.base), work: read(netlists.work) };
  const findings: Array<CircuitLocalFinding & { rank: number; own: boolean }> = [], listed = new Set<string>();
  for (const change of changes) {
    const found = new Map<string, [string, string]>();
    for (const entry of [...sides.base.counterparts(change.refdes), ...sides.work.counterparts(change.refdes)]) if (!found.has(entry.ref)) found.set(entry.ref, entry.lines);
    for (const [other, [line, partner]] of found) {
      // Changed itself: listed by itself. Listed once, with the first part of its pair that changed.
      if (changed.has(other) || listed.has(other)) continue;
      listed.add(other);
      const from = describeCircuitValue(change.before[0]), to = describeCircuitValue(change.after[0]);
      const before = parts.base[other], after = parts.work[other];
      const said = (key: string | undefined) => key ? describeCircuitValue(key) : "";
      const state = before && after && before === after ? `兩版都讀到 ${said(before)}` : `${before ? `基準版讀到 ${said(before)}` : "基準版沒有讀到數值"}、${after ? `比對版讀到 ${said(after)}` : "比對版沒有讀到數值"}`;
      const evidence = (key: string | undefined, name: string, value: string) => `${name}：${change.refdes} 是 ${value}；${other} ${key ? `讀到 ${said(key)}` : "旁邊沒有讀到數值"}`;
      const officialBox = sides.base.box(other), workingBox = sides.work.box(other);
      findings.push({ rank: 2, own: true, category: "label-name", priority: "medium", certainty: "unclear",
        title: clip(`${other} 的數值要和同一組的 ${change.refdes} 一起核對：${change.refdes} ${from} → ${to}，${other} ${state}`, 280),
        location: describeCircuitDiffPlace((workingBox ?? officialBox) ?? { x: 0, y: 0, width: 1, height: 1 }),
        officialEvidence: evidence(before, "基準版", from), workingEvidence: evidence(after, "比對版", to),
        suggestion: `${other} 和 ${change.refdes} 是同一組線上的同一種零件（${line} 和 ${partner}），通常會一起改。${change.refdes} 已經列出數值不一樣；請看框起來的 ${other} 在兩版標的數值，確認是不是也該一起改。`,
        officialBox, workingBox });
    }
  }
  return findings;
}

/**
 * The words of a page, each marked when it sits in the frame (title block, border). Frame words still count, so a word
 * drawn just inside the frame on one sheet and just outside it on the other is not a difference.
 */
function pageTokens(items: readonly CircuitDiffText[]) {
  const tokens: Array<{ token: string; raw: string; type: CircuitContentType; item: CircuitDiffText; frame: boolean }> = [];
  for (const item of items) {
    const frame = inFrame(center(item));
    for (const word of collapse(item.str).split(" ")) {
      const name = circuitNameKey(word);
      if (name) tokens.push({ token: name.key, raw: word.toUpperCase(), type: name.type, item, frame });
    }
  }
  return tokens;
}

/**
 * Compares two sheets by what is on them, not where: every Ref Des, net name and other word only one side has. How often
 * a name is drawn does not count (a redraw puts a GND or a net label down as often as it likes). On a redrawn sheet this
 * is what can be trusted: a missing part or a renamed net, wherever it was drawn.
 */
export function diffCircuitPageContents(beforeItems: readonly CircuitDiffText[], afterItems: readonly CircuitDiffText[]) {
  const before = pageTokens(beforeItems), after = pageTokens(afterItems);
  type Token = (typeof before)[number];
  const group = (tokens: readonly Token[]) => { const map = new Map<string, Token[]>(); for (const entry of tokens) map.set(entry.token, [...(map.get(entry.token) ?? []), entry]); return map; };
  const b = group(before), a = group(after);
  // A pin name written with a number on one side (GND_1, VSS_2: a symbol's repeated pins in one library) and bare on
  // the other is the same name.
  const numbered = new Map<string, string>();
  for (const [own, other] of [[b, a], [a, b]] as const) for (const key of own.keys()) {
    const bare = /^(GND|VSS)_\d+$/.exec(key)?.[1];
    if (bare && !other.has(key) && other.has(bare)) numbered.set(key, bare);
  }
  // Where it is: one in the drawing if there is one, so a frame copy never hides a real one.
  const where = (entries: readonly Token[]) => { const inDrawing = entries.find(entry => !entry.frame); return { item: (inDrawing ?? entries[0]).item, ...(inDrawing ? {} : { frame: true as const }) }; };
  const spellings = (entries: readonly Token[]) => [...new Set(entries.map(entry => entry.raw))];
  const changes: CircuitContentChange[] = [];
  for (const token of new Set([...b.keys(), ...a.keys()])) {
    const olds = b.get(token), news = a.get(token);
    if (isValueKey(token)) {
      // A value is on one label per part: how many parts carry it is what counts (four 9.1K resistors that became 4.7K).
      const difference = (olds?.length ?? 0) - (news?.length ?? 0);
      if (difference) changes.push({ side: difference > 0 ? "base" : "work", token, type: "other", count: Math.abs(difference), value: true, ...where((difference > 0 ? olds : news)!) });
      continue;
    }
    if (olds && news) {
      // Both have it, written differently (U4401 and U4401A, OE3# and ^OE3#): the same name, listed once for reference.
      const left = spellings(olds), right = spellings(news);
      const isUnit = (raw: string) => raw !== token && raw.startsWith(token) && REFDES.test(raw);
      if (olds[0].type === "refdes" && left.some(isUnit) && right.some(isUnit)) {
        // Both drawings explicitly label symbol units. Sharing U42A cannot account for a missing U42B.
        for (const [entries, side, other] of [[olds, "base", right], [news, "work", left]] as const) {
          for (const unit of spellings(entries).filter(isUnit)) {
            if (!other.includes(unit)) changes.push({ side, token: unit, type: "refdes", count: 1, ...where(entries.filter(entry => entry.raw === unit)) });
          }
        }
        continue;
      }
      if (olds[0].type !== "other" && news.some(entry => !entry.frame) && !left.some(word => right.includes(word))) changes.push({ side: "work", token: right.join("、"), type: news[0].type, count: 1, alias: left.join("、"), ...where(news) });
      continue;
    }
    const entries = (olds ?? news)!, side = olds ? "base" as const : "work" as const, other = olds ? a : b;
    const bare = numbered.get(token);
    if (bare) { changes.push({ side, token, type: entries[0].type, count: 1, alias: bare, ...where(entries) }); continue; }
    // The bare name whose numbered forms only the other side has (VSS here, VSS_1 and VSS_2 there): already listed above.
    if ([...numbered].some(([variant, name]) => name === token && other.has(variant))) continue;
    changes.push({ side, token, type: entries[0].type, count: 1, ...where(entries) });
  }
  const rank = { refdes: 0, net: 1, other: 2 };
  changes.sort((left, right) => rank[left.type] - rank[right.type] || left.token.localeCompare(right.token));
  return { changes, contents: { base: pageNames(before), work: pageNames(after) } };
}
/** The Ref Des and net names of one side's tokens, as the cross-sheet index keeps them. */
function pageNames(tokens: ReturnType<typeof pageTokens>) {
  return [...new Set(tokens.filter(entry => entry.type !== "other" && !entry.frame).flatMap(entry =>
    entry.type === "refdes" && entry.raw !== entry.token ? [entry.token, entry.raw] : [entry.token]))];
}
/** The names of one side's words, for a side read alone (its partner has no words). */
export const circuitPageNames = (items: readonly CircuitDiffText[]) => pageNames(pageTokens(items));

/** Which sheets of each PDF hold every Ref Des and net name, from the pages a batch compared. */
export interface CircuitContentIndex {
  base: ReadonlyMap<string, number[]>; work: ReadonlyMap<string, number[]>;
  /** The line names of every page of the batch read together (compareCircuitLineNames): plain renames and wrong names. */
  names?: CircuitLineNames | null;
  /** The checked drawing's off-page connectors followed to the sheets they name (checkCircuitSheetLinks). */
  links?: CircuitSheetLinkNote[] | null;
  /**
   * Pages not read with words with these (a run of chosen pages, one page alone, a scanned sheet, pages of one PDF paired
   * with nothing): a part or line name not found may be on one of them, so it is said with that doubt (線路比對檢查規範
   * C1 / N6, 2026-12-02). Per PDF: `base` true means some reference pages were not read, so a name only the checked drawing
   * has cannot be proven absent from the reference; `work` the other way round. true: both.
   */
  partial?: boolean | { base: boolean; work: boolean };
  /**
   * Ref Des each PDF gives to more than one part, over every page of the batch read well enough (findCircuitDuplicateParts):
   * two parts of one number on different sheets are found only here.
   */
  duplicates?: { base: CircuitDuplicatePart[]; work: CircuitDuplicatePart[] };
  /** Every sheet read with its pins joined into one board per drawing, and the two compared (compareCircuitBoards). */
  board?: CircuitBoard | null;
  /** Share of each drawing's two-pin resistors and capacitors printed without pin numbers, over the batch (missingPinNumberFindings). */
  unnumbered?: { base: number | null; work: number | null };
}
/** The other PDF than `side` had pages not read with words: a name only `side` has may be on one of them. */
const unreadAcross = (cross: CircuitContentIndex | null | undefined, side: "base" | "work") => {
  const partial = cross?.partial;
  return partial === true || (typeof partial === "object" && Boolean(side === "base" ? partial.work : partial.base));
};
/**
 * A label rewritten in place that both drawings read as the Ref Des of that very part: a location that changed, said as
 * 位號改了 (線路比對檢查規範 C1, 必須馬上修正). The part's pins must be read around the label (within its pins' extent and
 * a margin), so a ball name inside a BGA that a capacitor elsewhere on the sheet also bears is not taken for that
 * capacitor, and the two names must be two parts (U4401A → U4401B is one part drawn in sections). A part-like word that
 * no part's pins surround may be a pin or ball name (A1, B12) and stays 字改了 (ChatGPT review 2026-12-02).
 */
const REF_LABEL_MARGIN = 0.05;
function partRefPair(diff: Pick<CircuitLocalPageDiff, "netlists">, before: CircuitDiffText, after: CircuitDiffText) {
  const ref = (side: "base" | "work", item: CircuitDiffText) => {
    const words = collapse(item.str).split(" ");
    if (words.length !== 1) return null;
    const name = circuitNameKey(words[0]);
    if (name?.type !== "refdes") return null;
    // By the number the drawing prints (`own` where the comparison calls the part by the other drawing's number).
    const named = (pin: { ref: string; own?: string }) => { const printed = pin.own ?? pin.ref; return printed === name.key || printed === words[0].toUpperCase(); };
    const all = diff.netlists?.[side].pins ?? [], pins = all.filter(named);
    const area = boundsOf(pins.map(pin => pin.box)), point = center(item);
    const around = area && point.x >= area.x - REF_LABEL_MARGIN && point.x <= area.x + area.width + REF_LABEL_MARGIN && point.y >= area.y - REF_LABEL_MARGIN && point.y <= area.y + area.height + REF_LABEL_MARGIN;
    if (!around) return null;
    // And the part nearest the label is that part (a Ref Des belongs to its nearest symbol, as the reader reads it): a
    // name printed inside or beside another part is not this part's (ChatGPT review 2026-12-02, round 3).
    const distance = (box: CircuitCropRect) => Math.hypot(box.x + box.width / 2 - point.x, box.y + box.height / 2 - point.y);
    const nearest = all.reduce<{ pin: (typeof all)[number]; far: number } | null>((best, pin) => { const far = distance(pin.box); return !best || far < best.far ? { pin, far } : best; }, null);
    return nearest && named(nearest.pin) ? name.key : null;
  };
  const from = ref("base", before), to = ref("work", after);
  return from && to && from !== to ? { base: from, work: to } : null;
}
const partRefRewrite = (diff: CircuitLocalPageDiff, before: CircuitDiffText, after: CircuitDiffText) => Boolean(partRefPair(diff, before, after));
const refLetters = (ref: string) => ref.match(/^[A-Z]+/)?.[0] ?? ref;
/**
 * The parts of a page pair that are one part under two numbers: the number was rewritten in place and both drawings read
 * it as the Ref Des of the part right there (the proof of 位號改了), the two are the same kind of part (the same letters,
 * as many pins drawn), and neither number is used by another part of the other drawing (two numbers exchanged are not
 * renumbered parts; C3 says whether the parts swapped). `shifted`: also where the other drawing prints that number on
 * another part (numbers shifted along a row of like parts: C35 → C41 here, C41 → C47 further down); the caller keeps
 * those only when they explain the sheet no worse. Such a part is compared pin by pin, value by value and mark by
 * mark under the reference's number (owner 2026-12-03: 「唯獨他的location不同就會第一組的有被抓到，但是第二組以後的都沒有抓到」).
 */
export function findCircuitRenumberedParts(netlists: { base: CircuitPageNetlist; work: CircuitPageNetlist } | null | undefined, changes: readonly CircuitTextChange[], shifted = false): Array<{ base: string; work: string }> {
  if (!netlists || !circuitPairReadable(netlists)) return [];
  const drawn = (side: "base" | "work") => { const count = new Map<string, number>(); for (const pin of netlists[side].pins ?? []) count.set(pin.ref, (count.get(pin.ref) ?? 0) + 1); return count; };
  const inBase = drawn("base"), inWork = drawn("work"), pairs: Array<{ base: string; work: string }> = [];
  for (const change of changes) {
    if (change.kind !== "changed" || change.checkPlacement || !change.before || !change.after) continue;
    const pair = partRefPair({ netlists }, change.before, change.after);
    if (!pair || (!shifted && (inWork.has(pair.base) || inBase.has(pair.work)))) continue;
    if (refLetters(pair.base) !== refLetters(pair.work) || inBase.get(pair.base) !== inWork.get(pair.work)) continue;
    pairs.push(pair);
  }
  // One part each way: a number in two pairs proves nothing.
  const times = (key: "base" | "work", value: string) => pairs.filter(pair => pair[key] === value).length;
  return pairs.filter(pair => times("base", pair.base) === 1 && times("work", pair.work) === 1);
}
/**
 * A part only the reference has and a part only the checked drawing has that are the same kind (the same letters, as many
 * pins drawn) and drawn nearer each other than 3 % of the page, each the other's nearest such part and no other within
 * twice that: the part moved a little and was renumbered (a capacitor moved to the next pin's row, on a sheet not laid
 * out again). `shift`: how far the checked drawing's content sits from the reference's.
 */
export function findCircuitNearbyRenumberedParts(netlists: { base: CircuitPageNetlist; work: CircuitPageNetlist } | null | undefined, shift: { dx: number; dy: number } = { dx: 0, dy: 0 }): Array<{ base: string; work: string }> {
  if (!netlists || !circuitPairReadable(netlists)) return [];
  // A drawing has a number when it draws a part of it, whether or not a pin of that part was numbered: a transistor whose
  // three pins print no number has no pin read on either drawing, and was taken for a part only one drawing has, paired
  // with itself and listed in red as 「位號改了：Q7 → Q7」 (123 such lines over 39 changed pages, 2026-12-24).
  const numbers = (side: "base" | "work") => new Set([...(netlists[side].pins ?? []).map(pin => pin.ref), ...(netlists[side].drawn ?? []).map(part => part.ref)]);
  const inBase = numbers("base"), inWork = numbers("work");
  const once = (list: NonNullable<CircuitPageNetlist["drawn"]>) => list.filter(part => !part.own && list.filter(other => other.ref === part.ref).length === 1);
  const mine = once(netlists.base.drawn ?? []).filter(part => !inWork.has(part.ref)), theirs = once(netlists.work.drawn ?? []).filter(part => !inBase.has(part.ref));
  const centre = (box: CircuitCropRect, moved: boolean) => ({ x: box.x + box.width / 2 + (moved ? shift.dx : 0), y: box.y + box.height / 2 + (moved ? shift.dy : 0) });
  const far = (a: (typeof mine)[number], b: (typeof theirs)[number]) => { const p = centre(a.box, true), q = centre(b.box, false); return Math.hypot(p.x - q.x, p.y - q.y); };
  const alike = (a: (typeof mine)[number], b: (typeof theirs)[number]) => refLetters(a.ref) === refLetters(b.ref) && a.pins === b.pins;
  const nearest = <T,>(list: readonly T[], distance: (entry: T) => number) => [...list].map(entry => ({ entry, far: distance(entry) })).sort((a, b) => a.far - b.far);
  const pairs: Array<{ base: string; work: string }> = [];
  for (const part of mine) {
    const [first, second] = nearest(theirs.filter(other => alike(part, other)), other => far(part, other));
    if (!first || first.far > 0.03 || (second && second.far < first.far * 2 + 0.01)) continue;
    const [back, rival] = nearest(mine.filter(other => alike(other, first.entry)), other => far(other, first.entry));
    if (back.entry !== part || (rival && rival.far < back.far * 2 + 0.01)) continue;
    pairs.push({ base: part.ref, work: first.entry.ref });
  }
  return pairs;
}
/** The words of the checked drawing with its renumbered parts' numbers written as the reference's, for pairing values and marks with parts. */
export function renumberCircuitTexts<T extends CircuitDiffText>(items: readonly T[], pairs: ReadonlyArray<{ base: string; work: string }>): T[] {
  if (!pairs.length) return [...items];
  const names = new Map(pairs.map(pair => [pair.work, pair.base]));
  return items.map(item => {
    const word = collapse(item.str).toUpperCase(), key = / /.test(word) ? null : circuitNameKey(word);
    const to = key?.type === "refdes" ? names.get(key.key) : undefined;
    // A part drawn in sections keeps its section letter (U102A → U2A).
    return to ? { ...item, str: `${to}${word.slice(key!.key.length)}` } : item;
  });
}
/**
 * Findings about a part the checked drawing numbers its own way say both numbers: the comparison calls the part by the
 * reference's number, and the user looks for their own on their drawing.
 */
export function nameCircuitRenumberedFindings(diff: Pick<CircuitLocalPageDiff, "netlists" | "renumbered">, listed: readonly CircuitLocalFinding[]): CircuitLocalFinding[] {
  const own = new Map<string, string>(), unmatched = new Map<string, string>();
  for (const pin of diff.netlists?.work.pins ?? []) if (pin.own) (isCircuitPlaceholderRef(pin.ref) ? unmatched : own).set(pin.ref, pin.own);
  if (!own.size && !unmatched.size) return [...listed];
  const findings = [...listed];
  const drawnBox = (side: "base" | "work", ref: string) => { const part = (diff.netlists?.[side].drawn ?? []).find(entry => entry.ref === ref); return part ? pad(part.box, 0.01) : null; };
  // The renumbering itself is one finding per part, 位號改了, however the words alone had put it: two parts each only one
  // drawing has (told by their lines or their place: the words could not know), a word changed in place that was not
  // proven a part's number by the pins around it, or nothing at all (a number both drawings print, on other parts: the
  // numbers shifted along, on real revisions of the user's riser board, 2026-12-03).
  const titled = (pattern: RegExp) => findings.findIndex(finding => pattern.test(finding.title));
  for (const pair of diff.renumbered ?? []) {
    if (titled(new RegExp(`^位號改了：${pair.base} → ${pair.work}$`)) >= 0) continue;
    const rewritten = titled(new RegExp(`^字改了：${pair.base} → ${pair.work}$`));
    if (rewritten >= 0) { findings[rewritten] = { ...findings[rewritten], title: `位號改了：${pair.base} → ${pair.work}`, priority: "high", certainty: "suspected", suggestion: PART_REF_NOTE }; continue; }
    const gone = titled(new RegExp(`^(?:本頁只在基準版讀到的零件編號：|比對版少了：)${pair.base}$`)), came = titled(new RegExp(`^(?:本頁只在比對版讀到的零件編號：|比對版多了：)${pair.work}$`));
    const old = gone >= 0 ? findings[gone] : undefined, now = came >= 0 ? findings[came] : undefined;
    const told = pair.by === "near" ? "兩版這顆零件種類與腳數相同、畫在幾乎同一個位置，只有位號不同；接法不同的腳另外列出。" : pair.by === "place" ? "同一個位置的零件編號改了。" : "兩版這顆零件接的線對得起來（照腳位比過），只有位號不同；接法不同的腳另外列出。";
    const officialBox = old?.officialBox ?? drawnBox("base", pair.base), workingBox = now?.workingBox ?? drawnBox("work", pair.base);
    const merged: CircuitLocalFinding = { category: "label-name", priority: "high", certainty: "suspected", title: clip(`位號改了：${pair.base} → ${pair.work}`, 280),
      location: (now ?? old)?.location ?? ((workingBox ?? officialBox) ? describeCircuitDiffPlace((workingBox ?? officialBox)!) : "這一頁"),
      officialEvidence: clip(pair.base, 1900), workingEvidence: clip(`${pair.work}。${told}`, 1900),
      suggestion: "位號要和官方版本一樣；不是故意改的就要改回來。這顆零件已經當成同一顆，接法、數值與上件狀態都照樣比對。", officialBox, workingBox };
    if (gone >= 0) { findings[gone] = merged; if (came >= 0) findings.splice(came, 1); }
    else if (came >= 0) findings[came] = merged;
    else findings.push(merged);
  }
  // A number both drawings print on parts that are not one part, where the other drawing's part could not be told: said,
  // since neither the words (the same on both) nor the pins (nothing to compare with) would.
  const calledWork = new Set((diff.netlists?.work.pins ?? []).map(pin => pin.ref)), printedWork = new Set((diff.netlists?.work.pins ?? []).map(pin => pin.own ?? pin.ref));
  const lost = [...new Set((diff.netlists?.base.pins ?? []).map(pin => pin.ref))].filter(ref => !calledWork.has(ref) && printedWork.has(ref));
  const unmatchedNote = "這個位號兩版都有，但接的線對不起來，是不同的零件（位號可能整串往後挪了）；另一版對應的是哪一顆認不出來，這顆零件的接法、數值沒有比對，請人工核對。";
  for (const ref of lost) { const box = drawnBox("base", ref); findings.push({ category: "label-name", priority: "medium", certainty: "unclear", title: clip(`位號對不上：基準版的 ${ref} 在比對版對不到同一顆零件`, 280), location: box ? describeCircuitDiffPlace(box) : "這一頁",
    officialEvidence: `基準版的 ${ref}。`, workingEvidence: `比對版也有 ${ref}，但接在別的線上，是另一顆零件。`, suggestion: unmatchedNote, officialBox: box, workingBox: null }); }
  for (const [ref, printed] of unmatched) { const box = drawnBox("work", ref); findings.push({ category: "label-name", priority: "medium", certainty: "unclear", title: clip(`位號對不上：比對版的 ${printed} 在基準版對不到同一顆零件`, 280), location: box ? describeCircuitDiffPlace(box) : "這一頁",
    officialEvidence: `基準版的 ${printed} 接在別的線上，已經對到比對版的另一顆零件。`, workingEvidence: `比對版的 ${printed}。`, suggestion: unmatchedNote, officialBox: null, workingBox: box }); }
  // Other findings about a renumbered part say both numbers. Not those about a number as a word (only one drawing has it,
  // it is on another sheet, it changed), nor one that already says the checked drawing's number.
  const aboutTheWord = /(?:^|：)(?:位號改了|位號重複|位號對不上|字改了|比對版少了|比對版多了|同一位置的標示互換)：|^本頁只在.{3}讀到的|^這一頁只有(?:基準版|比對版)有 |^本頁未對到 /;
  const token = (ref: string) => new RegExp(`(^|[^A-Z0-9_])${ref}(?![A-Z0-9_])`);
  return findings.map(finding => {
    if (aboutTheWord.test(finding.title)) return finding;
    let title = finding.title;
    // A number nobody prints never shows: the part's own number, marked as the checked drawing's.
    for (const [ref, printed] of unmatched) title = title.replace(new RegExp(`(^|[^A-Z0-9_])${ref}(?![A-Z0-9_])`, "g"), `$1${printed}（比對版的）`);
    const said = [...own].filter(([ref, mine]) => token(ref).test(title) && !token(mine).test(title));
    if (!said.length) return title === finding.title ? finding : { ...finding, title: clip(title, 280) };
    for (const [ref, mine] of said) title = title.replace(token(ref), `$1${ref}（比對版${mine}）`);
    return { ...finding, title: clip(title, 280), workingEvidence: clip(`${finding.workingEvidence} ${said.map(([ref, mine]) => `比對版把 ${ref} 編成 ${mine}（同一顆零件）。`).join("")}`, 1900) };
  });
}
const PART_REF_NOTE = "同一個位置的零件編號改了（兩版這裡都是零件，腳接在這個編號上）。位號要和官方版本一樣；不是故意改的就要改回來。";
const PARTIAL_NOTE = "（其他頁這次沒有一起比對，可能畫在別頁）";
/** A line followed across the pages read, with pages of either PDF not read. */
const PARTIAL_LINK = "（其他頁這次沒有一起比對，可能在別頁接起來）";
const PARTIAL_HINT = "其他頁這次沒有一起比對，所以沒有到別頁找。按「全部頁面比對」可以一起查，或打開另一版找找看。";
export function indexCircuitPageContents(diffs: readonly CircuitLocalPageDiff[]): CircuitContentIndex {
  const base = new Map<string, number[]>(), work = new Map<string, number[]>();
  for (const diff of diffs) {
    if (!diff.pages) continue;
    // (A ball number or a pin's name shaped like a Ref Des names no part, so it is on no sheet either.)
    const pinWords = { base: new Set(diff.netlists?.base.pinWords ?? []), work: new Set(diff.netlists?.work.pinWords ?? []) };
    for (const token of diff.contents?.base ?? diff.indexNames?.base ?? []) if (!pinWords.base.has(token)) base.set(token, [...(base.get(token) ?? []), diff.pages.base]);
    for (const token of diff.contents?.work ?? diff.indexNames?.work ?? []) if (!pinWords.work.has(token)) work.set(token, [...(work.get(token) ?? []), diff.pages.work]);
  }
  const sheets = (side: "base" | "work") => diffs.map(diff => circuitSideNetlist(diff, side)).filter((netlist): netlist is CircuitPageNetlist => Boolean(netlist));
  const duplicates = { base: findCircuitDuplicateParts(sheets("base")), work: findCircuitDuplicateParts(sheets("work")) };
  const board = compareCircuitBoards(sheets("base"), sheets("work"));
  const share = (side: "base" | "work") => {
    const all = sheets(side).flatMap(sheet => passivePins(sheet)), without = all.filter(([, pins]) => pins.some(pin => pin.guessed)).length;
    return all.length >= 20 ? without / all.length : null;
  };
  return { base, work, ...(duplicates.base.length || duplicates.work.length ? { duplicates } : {}), ...(board ? { board } : {}), unnumbered: { base: share("base"), work: share("work") } };
}
/** One drawing's reading of a page (compared, or read alone), when it was read well enough to tell its parts apart. */
const circuitSideNetlist = (diff: CircuitLocalPageDiff, side: "base" | "work") => {
  const netlist = diff.netlists?.[side] ?? (diff.oneSide?.side === side ? diff.oneSide.netlist : undefined);
  return netlist && !circuitReadingProblems(netlist).length ? netlist : undefined;
};
/** Whether a side of a page was searched for names (compared, or read alone beside a scanned sheet). */
export const circuitSideIndexed = (diff: CircuitLocalPageDiff, side: "base" | "work") => Boolean(diff.pages && (diff.contents || diff.indexNames?.[side]));

/** Share of the ink of two drawings that differs (lines moved by a rounding step tolerated). */
export function circuitInkDifferenceShare(base: Uint8Array, work: Uint8Array, width: number, height: number, shift: { dx: number; dy: number } = { dx: 0, dy: 0 }) {
  if (base.length !== width * height || work.length !== width * height || !width || !height) return 0;
  const at = (x: number, y: number) => { const sx = x - shift.dx, sy = y - shift.dy; return sx >= 0 && sx < width && sy >= 0 && sy < height ? base[sy * width + sx] : 0; };
  const near = (mask: (x: number, y: number) => number, x: number, y: number) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (mask(x + dx, y + dy)) return true; return false; };
  const workAt = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height ? work[y * width + x] : 0;
  let ink = 0, differs = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const b = at(x, y), w = work[y * width + x];
    if (!b && !w) continue;
    ink++;
    if (b && !w ? !near(workAt, x, y) : w && !b ? !near(at, x, y) : false) differs++;
  }
  return ink ? differs / ink : 0;
}

/** Grows ink by one pixel in every direction, so lines that only moved by a rounding step do not count as changed. */
function dilate(mask: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= height) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < width) out[yy * width + xx] = 1; } }
  }
  return out;
}

const CELL = 8;
/**
 * Lays two drawings of the same pixel size over each other (1 = ink) and returns the areas where they differ, as
 * fractions of the page. `shift` moves the baseline by whole pixels first (see commonShift); `ignore` are the boxes of
 * changed text, whose letters are already reported as text changes.
 *
 * A page that differs must never come out the same (2026-11-19 review): lines that only moved by a rounding step are
 * tolerated first. Elsewhere on the same sheet, exact differences inside the tolerance (a junction dot on a crossing,
 * a wire a few pixels longer) remain separate candidates for a sharper render.
 */
export function diffCircuitInkMasks(base: Uint8Array, work: Uint8Array, width: number, height: number, shift: { dx: number; dy: number } = { dx: 0, dy: 0 }, ignore: readonly CircuitCropRect[] = []): CircuitGraphicRegion[] {
  if (base.length !== width * height || work.length !== width * height || !width || !height) return [];
  let source = base;
  if (shift.dx || shift.dy) {
    source = new Uint8Array(base.length);
    for (let y = 0; y < height; y++) { const sy = y - shift.dy; if (sy < 0 || sy >= height) continue; for (let x = 0; x < width; x++) { const sx = x - shift.dx; if (sx >= 0 && sx < width) source[y * width + x] = base[sy * width + sx]; } }
  }
  const skip = ignore.length ? new Uint8Array(base.length) : null;
  if (skip) for (const box of ignore) {
    const x0 = Math.max(0, Math.floor(box.x * width)), x1 = Math.min(width, Math.ceil((box.x + box.width) * width)), y0 = Math.max(0, Math.floor(box.y * height)), y1 = Math.min(height, Math.ceil((box.y + box.height) * height));
    for (let y = y0; y < y1; y++) skip.fill(1, y * width + x0, y * width + x1);
  }
  const baseWide = dilate(source, width, height), workWide = dilate(work, width, height);
  const columns = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const covered = new Uint8Array(columns * rows);
  const collect = (exact: boolean) => {
    const onlyBase = new Uint16Array(columns * rows), onlyWork = new Uint16Array(columns * rows);
    let any = false;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (source[index] === work[index] || skip?.[index]) continue;
      const cell = Math.floor(y / CELL) * columns + Math.floor(x / CELL);
      if (exact && covered[cell]) continue;
      if (source[index] && (exact || !workWide[index])) { onlyBase[cell]++; any = true; }
      else if (work[index] && (exact || !baseWide[index])) { onlyWork[cell]++; any = true; }
    }
    if (!any) return [];
    // Cells one apart belong to the same change (a dashed line, the strokes of one symbol).
    const seen = new Uint8Array(columns * rows);
    const regions: CircuitGraphicRegion[] = [];
    for (let start = 0; start < seen.length; start++) {
      if (!(onlyBase[start] + onlyWork[start]) || seen[start]) continue;
      let minX = columns, minY = rows, maxX = -1, maxY = -1, pixelsBase = 0, pixelsWork = 0;
      const stack = [start]; seen[start] = 1;
      while (stack.length) {
        const cell = stack.pop()!, cx = cell % columns, cy = Math.floor(cell / columns);
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
        pixelsBase += onlyBase[cell]; pixelsWork += onlyWork[cell];
        for (let dy = -2; dy <= 2; dy++) { const ny = cy + dy; if (ny < 0 || ny >= rows) continue; for (let dx = -2; dx <= 2; dx++) { const nx = cx + dx; if (nx < 0 || nx >= columns) continue; const next = ny * columns + nx; if (onlyBase[next] + onlyWork[next] && !seen[next]) { seen[next] = 1; stack.push(next); } } }
      }
      const x = minX * CELL / width, y = minY * CELL / height;
      if (!exact) for (let row = minY; row <= maxY; row++) covered.fill(1, row * columns + minX, row * columns + maxX + 1);
      regions.push({ box: { x, y, width: Math.min(1 - x, (maxX - minX + 1) * CELL / width), height: Math.min(1 - y, (maxY - minY + 1) * CELL / height) }, base: pixelsBase > 0, work: pixelsWork > 0, ...(exact ? { faint: true } : {}) });
    }
    return regions;
  };
  const regions = [...collect(false), ...collect(true)];
  regions.sort((left, right) => Math.abs(left.box.y - right.box.y) > 0.01 ? left.box.y - right.box.y : left.box.x - right.box.x);
  return regions;
}

/** The box grown by `by` (up and down by `byY`) and kept inside the page; null when nothing of it is on the page (text placed off the sheet). */
const pad = (box: CircuitCropRect, by: number, byY = by): CircuitCropRect | null => {
  const x = Math.min(Math.max(box.x - by, 0), 1), y = Math.min(Math.max(box.y - byY, 0), 1);
  const right = Math.min(Math.max(box.x + box.width + by, 0), 1), bottom = Math.min(Math.max(box.y + box.height + byY, 0), 1);
  return right - x > 0.0005 && bottom - y > 0.0005 && x < 0.9995 && y < 0.9995 ? { x, y, width: right - x, height: bottom - y } : null;
};

/**
 * The letters of changed text, to leave out of the drawing comparison: they are already reported as text changes.
 * Only these boxes are left out, so a wire redrawn beside a renamed label is still found.
 */
export function circuitTextChangeBoxes(changes: readonly CircuitTextChange[]): CircuitCropRect[] {
  return changes.flatMap(change => [change.before, change.after]).filter((item): item is CircuitDiffText => Boolean(item)).map(item => pad(item, 0.006)).filter((box): box is CircuitCropRect => Boolean(box));
}

/**
 * True only when the two drawings were laid over each other and are pixel for pixel the same, with no text change.
 * A page whose drawings could not be compared (another sheet size) is never "identical".
 */
// A round power symbol is as right as a triangle since 2026-12-04, so it no longer keeps a page from being "the same".
export const isCircuitPageIdentical = (diff: CircuitLocalPageDiff) => diff.fullPaint?.state === "equal" && !diff.redrawn && diff.graphicsComparable && !diff.sizeChanged && !diff.textChanges.length && !diff.regions.length && !diff.valueChanges?.length && !diff.valueCounts?.length && !diff.contentChanges?.length;

/** Where on the sheet, in words a person reads: "右上（橫 82%、直 14%）". */
export function describeCircuitDiffPlace(box: CircuitCropRect) {
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const column = x < 1 / 3 ? "左" : x > 2 / 3 ? "右" : "", row = y < 1 / 3 ? "上" : y > 2 / 3 ? "下" : "";
  const zone = column && row ? `${column}${row}` : column ? `${column}側` : row ? `${row}方` : "中央";
  return `${zone}（橫 ${Math.round(x * 100)}%、直 ${Math.round(y * 100)}%）`;
}

const REFERENCE = /^(?:[A-Z]{1,4}\d{1,5}[A-Z]?|\d{1,4}|[A-Z]{1,2}\d{1,2}|\d+(?:\.\d+)?\s?(?:[pnuµmkKMR]|[kKM]?[ΩRFHVAW]|ohm|uF|nF|pF|uH|nH|mA|%)[A-Za-z%]*)$/;
/** A guess used only to sort a text change under Net 名稱 or 元件／接腳名稱: reference designators, pin numbers and values are labels. */
export const classifyCircuitDiffText = (value: string): CircuitDiffCategory => REFERENCE.test(collapse(value)) ? "label-name" : "net-name";

/**
 * The same spot of the sheet frame changing on many sheets is the title block (date, revision, sheet count), not a
 * circuit change. Only the frame counts: the same place inside the drawing changing on several sheets is a real change
 * on each of them (a repeated channel, a renamed rail).
 */
const inFrame = (point: { x: number; y: number }) => point.x < 0.06 || point.x > 0.94 || point.y < 0.09 || point.y > 0.88;
const spot = (change: CircuitTextChange) => { const point = center((change.after ?? change.before)!); return inFrame(point) ? `${Math.round(point.x * 40)}:${Math.round(point.y * 40)}` : ""; };
export interface CircuitCommonChanges { spots: ReadonlySet<string>; pages: number; examples: string[] }
export function findCircuitCommonChanges(pages: ReadonlyArray<readonly CircuitTextChange[]>): CircuitCommonChanges {
  const counts = new Map<string, number>(), samples = new Map<string, string>();
  for (const changes of pages) for (const key of new Set(changes.map(spot))) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  // At least five sheets and half of those compared: a rename on a few sheets is never "every sheet".
  const limit = Math.max(5, Math.ceil(pages.length * 0.5));
  const spots = new Set([...counts].filter(([, count]) => count >= limit).map(([key]) => key));
  for (const changes of pages) for (const change of changes) {
    const key = spot(change);
    if (spots.has(key) && !samples.has(key)) samples.set(key, describeCircuitTextChange(change));
  }
  return { spots, pages: spots.size ? Math.max(...[...spots].map(key => counts.get(key) ?? 0)) : 0, examples: [...samples.values()].slice(0, 3) };
}
export const isCircuitCommonChange = (change: CircuitTextChange, common: CircuitCommonChanges | null | undefined) => { const key = spot(change); return Boolean(key && common?.spots.has(key)); };

export function describeCircuitTextChange(change: CircuitTextChange) {
  if (change.kind === "changed") return `「${change.before!.str}」改成「${change.after!.str}」`;
  if (change.kind === "removed") return `少了「${change.before!.str}」`;
  if (change.kind === "added") return `多了「${change.after!.str}」`;
  return `「${change.after!.str}」換了位置`;
}

export interface CircuitLocalFinding {
  category: CircuitDiffCategory; priority: "high" | "medium" | "low"; certainty: "suspected" | "unclear";
  title: string; location: string; officialEvidence: string; workingEvidence: string; suggestion: string;
  officialBox: CircuitCropRect | null; workingBox: CircuitCropRect | null;
}
export interface CircuitLocalSummary {
  findings: CircuitLocalFinding[];
  /** Remaining evidence, in drawing order within each priority; never sent to the model. */
  additionalFindings: CircuitLocalFinding[];
  /** Number of candidates outside the primary review list. */
  omitted: number;
  /** Findings that are the same frame spot changing on many sheets (title block); listed last, never hidden. */
  common: number;
  /** Findings that are this page's own differences: only these are worth an AI explanation. */
  own: number;
  counts: { changed: number; removed: number; added: number; moved: number; graphic: number };
  /**
   * Differences left out because they are not compared (owner 2026-12-02: 「如果他只是位置不一樣，不用顯示就當作他是過關，還有
   * 如果他只是線條不太一樣，你也不用再報」): words that only changed place, lines the pins verified, lines a point off, the frame
   * a shifted sheet left behind, construction words and specks.
   */
  hidden?: number;
  /** The two pages do not paint the same pixels, yet nothing is listed and what differs is all of a kind left out: the page passes. */
  passed?: boolean;
  /** The drawing that has this page as a picture (far fewer words read than the other): its words were not compared. */
  picture?: "base" | "work";
  /**
   * A sheet drawn again on which no pins could be read: its parts, line names and values were compared by content, its wiring
   * was not. Such a page never says 兩版相同; an AI service, when chosen, looks at its wiring.
   */
  wiringUnread?: boolean;
}

const boundsOf = (boxes: readonly CircuitCropRect[]): CircuitCropRect | null => {
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
  return { x: left, y: top, width: Math.max(...boxes.map(box => box.x + box.width)) - left, height: Math.max(...boxes.map(box => box.y + box.height)) - top };
};
const overlapOf = (a: CircuitCropRect, b: CircuitCropRect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const itemBox = (item: CircuitDiffText): CircuitCropRect => ({ x: item.x, y: item.y, width: item.width, height: item.height });

const clip = (value: string, max = 180) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
/**
 * How far the box of a word stands off it, as a share of the page: to the sides, and up and down. Names are printed in
 * lists one line under the other, a line taking about 0.9 % of the page height: with 0.4 % up and down as well (as it was
 * until 2026-12-24) the box of one name ran through the middle of the names above and below it, and which of the three
 * was meant had to be read from the title (owner: 「圈出來的東西也不夠準確」). 0.15 % clears the underline of the word's own
 * letters and stops short of the letters of the next line.
 */
const WORD_PAD = 0.004, WORD_PAD_Y = 0.0015;
const textBox = (item: CircuitDiffText | undefined) => item ? pad({ x: item.x, y: item.y, width: Math.max(item.width, 0.006), height: Math.max(item.height, 0.006) }, WORD_PAD, WORD_PAD_Y) : null;
/** The same box for a name the drawing's reading placed (CircuitLinePair.label). */
const nameBox = (rect: CircuitCropRect | undefined) => rect ? pad({ x: rect.x, y: rect.y, width: Math.max(rect.width, 0.006), height: Math.max(rect.height, 0.006) }, WORD_PAD, WORD_PAD_Y) : null;
const COMMON_NOTE = "很多頁的同一個地方都這樣改（通常是標題欄的日期、版次或頁數），不是線路，看一次就好。";

/**
 * Plain words (2026-11-24 「報錯的說明不夠人性化，要國小生都看得懂才對」): every finding says what is different and what to do
 * in everyday words. Findings that are not an error (the title block, a change on every sheet) start with 不算錯：, those
 * only worth a look start with 參考：; neither counts as a difference of the page (isCircuitReferenceFinding).
 */
export const CIRCUIT_NOT_AN_ERROR = "不算錯：";
export const CIRCUIT_FOR_REFERENCE = "參考：";
// How reports made before 2026-11-24 started the same kinds of finding.
const OLD_REFERENCE = /^(多頁共通：|圖框／標題欄文字不同|其他文字不同|零件位號換頁：|網路名稱換頁：)/;
// What stopped being a finding on 2026-12-04 and still stands in the reports saved before (a saved report keeps its bytes,
// so it is read this way instead): a round power symbol, and pins 1 and 2 of a resistor or capacitor joined elsewhere,
// also under two Ref Des (「C2（比對版C102） 第 2 腳接的地方不一樣」), and a not-fitted mark only one drawing puts on a test
// point (TEST_POINT). A new comparison does not write these any more.
const RETIRED = /^(?:電源符號不是公司標準的三角形：|P?[RC]\d+[A-Z]?(?:（比對版[^）]+）)? (?:(?:第 [12](?:、[12])? 腳|兩端|有一端)接的地方不一樣|兩版接到的地方都不一樣)|TP\d+[A-Z]?(?:（比對版[^）]+）)? 的上件狀態不一樣：)/;
export const isCircuitReferenceFinding = (finding: { title: string }) => finding.title.startsWith(CIRCUIT_NOT_AN_ERROR) || finding.title.startsWith(CIRCUIT_FOR_REFERENCE) || OLD_REFERENCE.test(finding.title) || RETIRED.test(finding.title);
const TITLE_BLOCK_NOTE = "這些字在右下角的標題欄或圖框（公司、作者、日期、版次），不是線路。換成你們公司或你的名字是正常的，不用改。";
/**
 * The title block (company, author, date, revision): changing it to one's own company and name is expected (2026-11-24
 * 「右下角的我要換成我們公司跟我這個作者，但他也報錯?」). It is found by its field names in the lower right (Title, Size,
 * Document Number, Rev, Date, Sheet … or 標題、圖號、版本、日期、作者 …): the box from the leftmost and highest of them to the
 * page corner, with room above for the company lines. Only that box: on a real sheet the circuit runs right up to it (the
 * E1.S MCU1 sheet has parts at 75 % across and 93 % down; its title block starts at 85 % / 94 %). Without field names, only
 * the far corner counts.
 */
const TITLE_FIELD = /^(?:(?:title|size|document(?: number| no\.?)?|doc\.? ?no\.?|rev(?:ision)?|date:?|sheet|drawn(?: by)?|designed(?: by)?|designer|engineer|checked(?: by)?|approved(?: by)?|author|company|project|page)\b|標題|圖名|圖號|品名|名稱|版本|版次|日期|頁次|設計|繪圖|製圖|審核|核准|作者|公司)/i;
export function findCircuitTitleBlock(items: readonly CircuitDiffText[]): CircuitCropRect | null {
  const fields = items.filter(item => { const point = center(item); return point.x > 0.55 && point.y > 0.75 && TITLE_FIELD.test(collapse(item.str)); });
  if (fields.length < 2) return null;
  const x = Math.max(0, Math.min(...fields.map(item => item.x)) - 0.02), y = Math.max(0, Math.min(...fields.map(item => item.y)) - 0.04);
  return { x, y, width: 1 - x, height: 1 - y };
}
const FALLBACK_TITLE_BLOCK: CircuitCropRect = { x: 0.8, y: 0.9, width: 0.2, height: 0.1 };
const inside = (box: CircuitCropRect, point: { x: number; y: number }) => point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;

const TYPE_WORDS: Record<CircuitContentType, string> = { refdes: "零件編號", net: "線路名稱", other: "其他字" };
/** A part or net name only one side has: what to call it and what to check, for the side that has it. */
function onlyOnOneSide(side: "base" | "work", type: CircuitContentType, token: string, count: number) {
  const words = TYPE_WORDS[type], times = count > 1 ? `（多 ${count} 個）` : "";
  const here = side === "base" ? "基準版" : "比對版", there = side === "base" ? "比對版" : "基準版";
  return {
    title: `本頁只在${here}讀到的${words}：${token}${times}`,
    suggestion: `請對照框內的 ${token} 和${there}對應位置的圖面，確認${words}是否相同。如果文字已轉成圖形，也要看圖核對。`,
  };
}
/** Another sheet contains the same text. It could label a different instance or pin. */
function onAnotherSheet(side: "base" | "work", token: string, pages: readonly number[]) {
  // (Said as 「本頁未對到 X，另一版第 N 頁有同名標示」 until 2026-12-02: which drawing had X here was left to guess.)
  const here = side === "base" ? "基準版" : "比對版", there = side === "base" ? "比對版" : "基準版", list = pages.slice(0, 3).join("、");
  return { title: `這一頁只有${here}有 ${token}，${there}第 ${list} 頁才有同名標示`,
    suggestion: `${here}這一頁印了 ${token}，${there}同一頁沒有，要到第 ${list} 頁才有同名的。整段畫到別頁就沒問題；名字或編號打成別頁那一個就是錯的。請核對框內的 ${token} 接到哪裡，和${there}第 ${list} 頁的是不是同一個。` };
}
/**
 * 依腳位比對 (2026-12-01, owner: 「零件對那條線的名稱跟公版的不一樣他會大量的報錯，我想要把它直接改成他的 PIN 腳位來比對」): what the
 * pins of this page pair say. Lines are matched by the part pins on them, page by page; the batch's line names
 * (compareCircuitLineNames) tell a plain rename (one line that is not an error) from a name that sends the line somewhere
 * else (a finding). A line name only one side has is not listed by itself when the pins explain it.
 */
function pinView(diff: CircuitLocalPageDiff, cross?: CircuitContentIndex | null) {
  // A page read too poorly is compared by its words as before, and flagged (readingFinding).
  if (!diff.pins || !circuitPairReadable(diff.netlists)) return null;
  // What the whole board says goes before what one pair of sheets says (compareCircuitBoards): a pin joined the same over
  // all sheets is no difference here, and one drawn on a sheet this one is not paired with is compared here.
  const board = cross?.board, onPage = diff.pins.differences;
  const pins = !board ? diff.pins : { ...diff.pins, differences: [...onPage.filter(entry => !board.agreed.has(`${entry.ref}.${entry.pin}`)),
    ...(board.differences.get(diff.pages?.work ?? -1) ?? []).filter(entry => entry.base.page !== diff.pages?.base && !onPage.some(other => other.ref === entry.ref && other.pin === entry.pin))] };
  const names = cross?.names ?? compareCircuitLineNames([diff]);
  // Each pair of names on this page: proven not the same line (conflict), unprovable either way (doubt), or a rename.
  const all = pins.pairs.map(pair => { const key = circuitLinePairKey(pair); return { pair, conflict: names.conflicts[key] ?? null, doubt: names.unverified?.[key] ?? null }; });
  const here = all.filter(entry => !entry.doubt), doubts = all.filter(entry => entry.doubt);
  // Each rename keeps where one of its pins is in each drawing, for a box when its name is not found among the words.
  const renames = new Map<string, { base: string[]; work: string[]; box?: { base: CircuitCropRect; work: CircuitCropRect }; label?: { base?: CircuitCropRect; work?: CircuitCropRect } }>();
  for (const { pair, conflict } of here) if (!conflict) renames.set(circuitLinePairKey(pair), { base: pair.base, work: pair.work, box: pair.box, label: pair.label });
  // A name renamed on other sheets, with the other drawing's name for it printed on this page too.
  const renamedHere = (side: "base" | "work", token: string) => {
    const counterpart = names.renamed[side][token]?.split("／");
    if (!counterpart?.some(name => diff.contents?.[side === "base" ? "work" : "base"]?.includes(name))) return false;
    const pair = side === "base" ? { base: [token], work: counterpart } : { base: counterpart, work: [token] };
    // The same pair found by this page's pins keeps its pin.
    if (!renames.has(circuitLinePairKey(pair))) renames.set(circuitLinePairKey(pair), pair);
    return true;
  };
  return {
    pins, here, doubts, renames, polar: board?.polar ?? diff.pins.polar,
    /** Every line name each drawing prints on the pages read (for saying when a new name is another line's in the other drawing). */
    vocabulary: { base: new Set(names.vocabulary?.base ?? []), work: new Set(names.vocabulary?.work ?? []) },
    /** The token names a line the pins pair with a differently named line: a rename, or a wrong name with its own finding. */
    explained: (side: "base" | "work", token: string) => here.some(entry => entry.pair[side].includes(token)) || renamedHere(side, token),
    /** The two names are one line under two names (or a wrong name with its own finding). */
    samePair: (baseToken: string, workToken: string) => here.some(entry => entry.pair.base.includes(baseToken) && entry.pair.work.includes(workToken))
      || (Boolean(names.renamed.base[baseToken]?.split("／").includes(workToken)) && renamedHere("base", baseToken)),
  };
}
type PinView = NonNullable<ReturnType<typeof pinView>>;
const pinList = (pins: readonly string[]) => `${pins.slice(0, 8).join("、")}${pins.length > 8 ? ` 等 ${pins.length} 支腳` : ""}`;
/**
 * Pin numbers in a title, at most twelve: a BGA with 200 pins joined elsewhere made a title cut off before it said what the
 * finding is (ChatGPT review 2026-12-02); the evidence still lists them all.
 */
const pinPhrase = (pins: readonly string[]) => pins.length > 12 ? `第 ${pins.slice(0, 12).join("、")} 等 ${pins.length} 支腳` : `第 ${pins.join("、")} 腳`;
/**
 * The word is the number of a part drawn right there: that side's reading has a pin of this part within 6 % of the page
 * of the word. (The sheet's title may name a part too — 「MCU1 SIGNAL」 — with the part itself far up the sheet.)
 */
const partOnSheet = (diff: CircuitLocalPageDiff, side: "base" | "work", ref: string, item: CircuitDiffText) => {
  const x = item.x + item.width / 2, y = item.y + item.height / 2;
  return (diff.netlists?.[side].pins ?? []).some(pin => pin.ref === ref && Math.hypot(pin.box.x + pin.box.width / 2 - x, pin.box.y + pin.box.height / 2 - y) <= 0.06);
};
/** The parts of this page with pins joined elsewhere in the two drawings: one finding per part, its pins boxed. */
function pinDifferenceFindings(view: PinView, diff: CircuitLocalPageDiff): CircuitLocalFinding[] {
  // A part drawn with other pins in the two drawings (a four-terminal shunt with sense pins T1 / T2 in the reference, a
  // two-pin resistor in the redraw, 2026-12-01): every part around it reads as joined elsewhere. Said once, by that part.
  const pinSets = (side: "base" | "work") => { const sets = new Map<string, Set<string>>(); for (const pin of diff.netlists?.[side].pins ?? []) sets.set(pin.ref, (sets.get(pin.ref) ?? new Set()).add(pin.pin)); return sets; };
  const basePins = pinSets("base"), workPins = pinSets("work");
  const redrawn = new Set([...basePins].filter(([ref, pins]) => { const other = workPins.get(ref); return other && pins.size >= 2 && other.size >= 2 && ([...pins].some(pin => !other.has(pin)) || [...other].some(pin => !pins.has(pin))); }).map(([ref]) => ref));
  // Only where one of the pins that part has in one drawing alone is on the line in question: a rail named as another
  // rail beside a chip drawn with five more pads was put down to the chip's symbol, every capacitor on the rail with it
  // (the user's E1.S sheet, 2026-12-02).
  const alone = (key: string, side: "base" | "work") => { const [ref, pin] = key.split("."); return redrawn.has(ref) && !(side === "base" ? workPins : basePins).get(ref)?.has(pin); };
  const rootOf = (entry: CircuitPinDifference) => (entry.base.with.find(key => alone(key, "base")) ?? entry.work.with.find(key => alone(key, "work")))?.split(".")[0];
  const around = new Map<string, CircuitPinDifference[]>(), byPart = new Map<string, CircuitPinDifference[]>();
  // The part's own pins too where their numbers were guessed (printed 1/3 in one drawing, unnumbered in the other): which
  // pin is which is unsure. Pins numbered in both drawings and joined differently are a difference of their own.
  const guessedPart = (ref: string) => (["base", "work"] as const).some(side => (diff.netlists?.[side].pins ?? []).some(item => item.ref === ref && item.guessed));
  for (const entry of view.pins.differences) {
    const root = rootOf(entry) ?? (redrawn.has(entry.ref) && guessedPart(entry.ref) ? entry.ref : undefined);
    // A resistor or capacitor whose own two pins are the only thing in question is not a finding by itself (see below).
    if (root && !entry.exchanged && !(root === entry.ref && circuitPinsNotJudged(entry.ref, [entry]))) around.set(root, [...(around.get(root) ?? []), entry]);
    else byPart.set(entry.ref, [...(byPart.get(entry.ref) ?? []), entry]);
  }
  const shown = (pins: Set<string> | undefined) => [...(pins ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join("、");
  const redrawnFindings = [...around].map(([ref, entries]) => {
    const parts = [...new Set(entries.map(entry => entry.ref).filter(other => other !== ref))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const box = (side: "base" | "work") => { const bounds = boundsOf(entries.map(entry => entry[side].box)); return bounds && pad(bounds, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    // Pin numbers guessed on either side (a resistor printed 1/3 in one drawing, unnumbered and guessed 1/2 in the other):
    // the pins may be the same (ChatGPT review 2026-12-02).
    const guessed = (["base", "work"] as const).some(side => (diff.netlists?.[side].pins ?? []).some(item => item.ref === ref && item.guessed));
    return { category: "connectivity" as const, priority: guessed ? "medium" as const : "high" as const, certainty: guessed ? "unclear" as const : "suspected" as const,
      title: clip(`${ref} 兩版畫的腳不一樣，旁邊的接法跟著不同${parts.length ? `（${pinList(parts)}）` : ""}${guessed ? "（有腳號是推測的，待確認）" : ""}`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(`基準版的 ${ref} 有這些腳：${shown(basePins.get(ref))}。`, 1900),
      workingEvidence: clip(`比對版的 ${ref} 有這些腳：${shown(workPins.get(ref))}。${parts.length ? `所以接在它旁邊的 ${pinList(parts)} 接法也不同。` : ""}`, 1900),
      suggestion: `${ref} 在兩版用了不同的符號（腳的名稱或數量不同，例如四腳的量測電阻畫成兩腳）。請確認這是故意的，並核對它旁邊的接線。`,
      officialBox, workingBox };
  });
  // A pin only one drawing has, joined to something there, on a part both drawings have: only the pins both have are
  // compared, so nothing else lists it (ChatGPT review, 2026-12-02). Unsure when the other page has pins whose number
  // was not read (the pin may be there unnumbered).
  // One finding per part, listing the pins each drawing has alone (four capacitors drawn with other pins made sixteen lines).
  // A part numbered another way in each drawing (a board connector: 1A / 1B in the reference, 1_1 / 1_2 in the redraw, on
  // the E1.S sheets, 2026-12-02) has no pin number in common, so no pin of it is compared above. It is compared by its
  // lines instead: each line must carry as many of its pins in both drawings. Which line is which: the line the pins both
  // drawings have agree on (parts of three pins or more), else a line of the same name, else what the two-pin parts say
  // (a resistor may be numbered the other way round).
  const sorted = (list: readonly string[]) => [...list].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const renumberedFindings: CircuitLocalFinding[] = [], renumbered = new Set<string>();
  if (diff.netlists) {
    // Pieces of a line carrying one name are one line (a ground drawn at six pins of a connector is one ground): each
    // drawing's lines are numbered by their first piece.
    const joined = (side: CircuitPageNetlist): CircuitPageNetlist => {
      const first = new Map<string, number>(), root = new Map<number, number>();
      const find = (net: number): number => { const up = root.get(net); return up === undefined || up === net ? net : find(up); };
      for (const entry of side.names ?? []) for (const name of entry.names) { const known = first.get(name); if (known === undefined) first.set(name, entry.net); else { const a = find(known), b = find(entry.net); if (a !== b) root.set(Math.max(a, b), Math.min(a, b)); } }
      const names = new Map<number, Set<string>>();
      for (const entry of side.names ?? []) { const net = find(entry.net), set = names.get(net) ?? new Set<string>(); for (const name of entry.names) set.add(name); names.set(net, set); }
      return { ...side, pins: (side.pins ?? []).map(pin => ({ ...pin, net: find(pin.net) })), names: [...names].map(([net, set]) => ({ net, names: [...set].sort() })) };
    };
    const base = joined(diff.netlists.base), work = joined(diff.netlists.work), workPin = new Map((work.pins ?? []).map(pin => [`${pin.ref}.${pin.pin}`, pin]));
    const differing = new Set(view.pins.differences.map(entry => `${entry.ref}.${entry.pin}`));
    const votes = [new Map<number, Map<number, number>>(), new Map<number, Map<number, number>>()];
    for (const pin of base.pins ?? []) {
      const other = workPin.get(`${pin.ref}.${pin.pin}`);
      if (!other || differing.has(`${pin.ref}.${pin.pin}`)) continue;
      const row = votes[(basePins.get(pin.ref)?.size ?? 0) >= 3 ? 0 : 1], line = row.get(pin.net) ?? new Map<number, number>();
      line.set(other.net, (line.get(other.net) ?? 0) + 1); row.set(pin.net, line);
    }
    const namesAt = (side: typeof base) => new Map((side.names ?? []).map(entry => [entry.net, entry.names]));
    const baseNames = namesAt(base), workNames = namesAt(work), workByName = new Map<string, number>();
    for (const [net, names] of workNames) for (const name of names) if (!workByName.has(name)) workByName.set(name, net);
    const workLine = (net: number) => {
      const voted = (row: Map<number, Map<number, number>>) => { const line = row.get(net); return line ? [...line].sort((a, b) => b[1] - a[1])[0][0] : undefined; };
      const sure = voted(votes[0]);
      if (sure !== undefined) return sure;
      // A name before the two-pin parts: a pull-up numbered the other way round in one drawing has its pin 1 on the rail
      // there, and sent a signal's line to the rail (the user's E1.S sheet, 2026-12-02).
      for (const name of baseNames.get(net) ?? []) { const hit = workByName.get(name); if (hit !== undefined) return hit; }
      return voted(votes[1]);
    };
    const mates = (side: typeof base, net: number, ref: string) => (side.pins ?? []).filter(item => item.net === net && item.ref !== ref).map(item => `${item.ref}.${item.pin}`);
    for (const [ref, mine] of basePins) {
      const theirs = workPins.get(ref);
      if (!theirs || mine.size < 3 || theirs.size < 3 || [...mine].some(pin => theirs.has(pin))) continue;
      renumbered.add(ref);
      // One group per line: "w…" a line of the checked drawing, "b…" a line of the reference with no line to match, "-" joined to nothing.
      const groups = new Map<string, { base: typeof base.pins; work: typeof work.pins; label: string }>();
      const group = (key: string, label: string) => { let entry = groups.get(key); if (!entry) { entry = { base: [], work: [], label }; groups.set(key, entry); } return entry; };
      const label = (names: readonly string[] | undefined, others: string[]) => names?.length ? names.join("／") : others.length ? `沒有名字的線（和 ${pinList(sorted(others))} 接在一起）` : "沒有接任何東西";
      for (const pin of (base.pins ?? []).filter(item => item.ref === ref)) {
        const others = mates(base, pin.net, ref), names = baseNames.get(pin.net), line = workLine(pin.net);
        if (!others.length && !names?.length) group("-", "沒有接任何東西").base.push(pin);
        else if (line === undefined) group(`b${pin.net}`, label(names, others)).base.push(pin);
        else group(`w${line}`, label(workNames.get(line) ?? names, mates(work, line, ref))).base.push(pin);
      }
      for (const pin of (work.pins ?? []).filter(item => item.ref === ref)) {
        const others = mates(work, pin.net, ref), names = workNames.get(pin.net);
        if (!others.length && !names?.length) group("-", "沒有接任何東西").work.push(pin);
        else group(`w${pin.net}`, label(names, others)).work.push(pin);
      }
      const off = [...groups.values()].filter(entry => entry.base.length !== entry.work.length);
      const numbers = (list: Array<{ pin: string }>) => sorted(list.map(item => item.pin)), sample = (pins: Set<string>) => sorted([...pins]).slice(0, 3).join("、");
      const box = (list: Array<{ box: CircuitCropRect }>) => { const bounds = boundsOf(list.map(item => item.box)); return bounds && pad(bounds, 0.004); };
      const all = { base: (base.pins ?? []).filter(item => item.ref === ref), work: (work.pins ?? []).filter(item => item.ref === ref) };
      const how = `基準版 ${sample(mine)}…，比對版 ${sample(theirs)}…`;
      if (!off.length) {
        const officialBox = box(all.base), workingBox = box(all.work);
        renumberedFindings.push({ category: "connectivity", priority: "low", certainty: "unclear",
          title: clip(`${CIRCUIT_FOR_REFERENCE}${ref} 兩版的腳號寫法不同（${how}），改用接的線對照：${all.base.length} 支腳接的線都一樣`, 280),
          location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
          officialEvidence: clip(`基準版：${[...groups.values()].map(entry => `${entry.label}＝第 ${numbers(entry.base).join("、")} 腳`).join("；")}。`, 1900),
          workingEvidence: clip(`比對版：${[...groups.values()].map(entry => `${entry.label}＝第 ${numbers(entry.work).join("、")} 腳`).join("；")}。`, 1900),
          suggestion: `${ref} 在兩版用不同的腳號，沒辦法一支一支對。程式改成看每一條線上接了幾支這顆的腳，兩版都一樣。哪一支腳對哪一支腳（例如 A 排是不是第 1 排）請對照零件規格書。`,
          officialBox, workingBox });
        continue;
      }
      const officialBox = box(off.flatMap(entry => entry.base).length ? off.flatMap(entry => entry.base) : all.base), workingBox = box(off.flatMap(entry => entry.work).length ? off.flatMap(entry => entry.work) : all.work);
      const said = (side: "base" | "work") => off.map(entry => `${entry.label}：${entry[side].length ? `第 ${numbers(entry[side]).join("、")} 腳（${entry[side].length} 支）` : "沒有這顆的腳"}`).join("；");
      renumberedFindings.push({ category: "connectivity", priority: "medium", certainty: "unclear",
        title: clip(`${ref} 兩版的腳號寫法不同（${how}），改用接的線對照，有 ${off.length} 條線接的腳數不一樣（待確認）`, 280),
        location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
        officialEvidence: clip(`基準版：${said("base")}。`, 1900), workingEvidence: clip(`比對版：${said("work")}。`, 1900),
        suggestion: `${ref} 在兩版用不同的腳號，沒辦法一支一支對。程式改成看每一條線上接了幾支這顆的腳，上面這幾條線兩版接的支數不同。請打開兩版核對這幾條線。`,
        officialBox, workingBox });
    }
  }
  type Lonely = { pins: string[]; where: string[]; boxes: CircuitCropRect[]; unsure: boolean; halfRead?: boolean };
  const lonelyByPart = new Map<string, { base?: Lonely; work?: Lonely }>();
  for (const [side, other] of [["base", "work"], ["work", "base"]] as const) {
    const own = diff.netlists?.[side], far = diff.netlists?.[other];
    if (!own || !far) continue;
    const farPins = side === "base" ? workPins : basePins;
    for (const pin of own.pins ?? []) {
      const theirs = farPins.get(pin.ref);
      if (!theirs || theirs.has(pin.pin) || around.has(pin.ref) || renumbered.has(pin.ref)) continue;
      // Joined to any other pin of that drawing (also of a part only it has: ChatGPT review 2026-12-02).
      const mates = (own.pins ?? []).filter(item => item.net === pin.net && item !== pin).map(item => `${item.ref}.${item.pin}`);
      const names = (own.names ?? []).find(entry => entry.net === pin.net)?.names ?? [];
      if (!mates.length && !names.length) continue;
      // Unsure too when the other drawing's pins of this part were numbered by guess (an unnumbered pin 3 read as 1 or 2).
      const unsure = (far.stats?.unnumberedPins ?? 0) > 0 || (far.pins ?? []).some(item => item.ref === pin.ref && item.guessed);
      // A resistor or capacitor has two pins: the other drawing reading one of them is a gap in that reading (a plate's pin
      // taken for a wire on the all-black reference, 26 capacitors of one sheet), not a pin it left out.
      const halfRead = circuitEitherWay(pin.ref) && (own.pins ?? []).filter(item => item.ref === pin.ref).length === 2 && (far.pins ?? []).filter(item => item.ref === pin.ref).length === 1;
      const entry = lonelyByPart.get(pin.ref) ?? {}, mine = entry[side] ?? { pins: [], where: [], boxes: [], unsure: false };
      mine.pins.push(pin.pin); mine.boxes.push(pin.box); mine.unsure ||= unsure || halfRead; mine.halfRead ||= halfRead;
      mine.where.push(`第 ${pin.pin} 腳${mates.length ? `和 ${pinList(mates)} 接在一起` : `接到線名 ${names.join("、")}`}`);
      entry[side] = mine; lonelyByPart.set(pin.ref, entry);
    }
  }
  // Never a finding (owner 2026-12-02: 「他只是零件長的不同，腳位對的你也判不出來」): a part drawn with another symbol has other
  // pins, and a pin one reading missed is a gap in that reading (26 such lines on the E1.S sheets, none of them a
  // difference: circles on negated pins, gates drawn apart, a chip drawn with five more pads). The pins both drawings have
  // are compared one by one; these are said in one line a page, for reference.
  const pins = (list?: Lonely) => list ? pinPhrase([...list.pins].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) : "";
  const gaps = [...lonelyByPart].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const lonelyFindings: CircuitLocalFinding[] = [];
  if (gaps.length) {
    const said = (side: "base" | "work") => gaps.filter(([, entry]) => entry[side]).map(([ref, entry]) => `${ref} ${pins(entry[side])}（${entry[side]!.where.join("；")}）`).join("；") || "—";
    const box = (side: "base" | "work") => { const [ref, entry] = gaps[0], mine = entry[side]?.boxes, all = (diff.netlists?.[side].pins ?? []).filter(item => item.ref === ref).map(item => item.box); const bounds = boundsOf(mine?.length ? mine : all); return bounds && pad(bounds, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    lonelyFindings.push({ category: "connectivity", priority: "low", certainty: "unclear",
      title: clip(`${CIRCUIT_FOR_REFERENCE}${gaps.length} 顆零件兩版讀到的腳不一樣多（符號畫法不同，或有腳沒讀到），只比兩版都有的腳：${gaps.slice(0, 8).map(([ref]) => ref).join("、")}${gaps.length > 8 ? " 等" : ""}`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(`只有基準版讀到的腳：${said("base")}。`, 1900), workingEvidence: clip(`只有比對版讀到的腳：${said("work")}。`, 1900),
      suggestion: "同一顆零件在兩版用的符號不同（腳的數量或腳號不同），或其中一版有腳沒讀到，就會出現。兩版都有的腳已經逐支比過，接法不同會另外列出來；這些腳沒有東西可以比，不算差異。需要時打開兩版看這幾顆的這幾支腳。",
      officialBox, workingBox });
  }
  // One line named or joined differently moves every pin on it: a rail carrying another rail's name listed the twelve
  // parts on it one by one (the user's E1.S sheet, 2026-12-02), the cause said nowhere. Three parts or more whose
  // differing pins are all on one line of the reference and one line of the checked drawing (both named) are one finding
  // about that line; a part with a pin differing elsewhere too stays listed by itself.
  const lineKey = (entry: CircuitPinDifference) => entry.base.names.length && entry.work.names.length ? `${entry.base.names.join("、")}→${entry.work.names.join("、")}` : "";
  const onLine = new Map<string, string[]>();
  for (const [ref, entries] of byPart) { const key = lineKey(entries[0]); if (key && entries.every(entry => lineKey(entry) === key)) onLine.set(key, [...(onLine.get(key) ?? []), ref]); }
  const lineFindings: CircuitLocalFinding[] = [];
  for (const [, refs] of onLine) {
    if (refs.length < 3) continue;
    const entries = refs.flatMap(ref => byPart.get(ref)!), first = entries[0];
    for (const ref of refs) byPart.delete(ref);
    const names = (side: "base" | "work") => first[side].names.join("、"), parts = sorted(refs);
    const pinsOf = (side: "base" | "work") => sorted(entries.map(entry => `${entry.ref}.${side === "work" ? entry.work.pin ?? entry.pin : entry.pin}`));
    const others = (side: "base" | "work") => { const own = new Set(pinsOf(side)); return sorted([...new Set(entries.flatMap(entry => entry[side].with))].filter(key => !own.has(key))); };
    const said = (side: "base" | "work") => `${side === "base" ? "基準版" : "比對版"}：這條線叫 ${names(side)}，接了 ${pinList(pinsOf(side))}${others(side).length ? `，同一條線上還有 ${pinList(others(side))}` : ""}。`;
    const box = (side: "base" | "work") => { const boxes = entries.map(entry => entry[side].box), bounds = boundsOf(boxes), near = bounds && (bounds.width > PIN_BOX_MAX || bounds.height > PIN_BOX_MAX) ? boundsOf(boxes.slice(0, 1)) : bounds; return near && pad(near, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    lineFindings.push({ category: "connectivity", priority: "high", certainty: "suspected",
      title: clip(`${parts.length} 顆零件接在同一條線上，這條線兩版不一樣：基準版 ${names("base")}，比對版 ${names("work")}（${pinList(parts)}）`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(said("base"), 1900), workingEvidence: clip(said("work"), 1900),
      suggestion: "這幾顆零件的這些腳在兩版各接在一條線上，但兩版的這條線不是同一條：多半是這條線的線名標成別條線的名字，或兩條線被接在一起。先核對這條線的線名（兩版的名字不同處），改對以後這幾顆零件會一起恢復。",
      officialBox, workingBox });
  }
  // Where each differing pin of a part is joined in one drawing, in words.
  const sayPins = (entries: readonly CircuitPinDifference[], side: "base" | "work") => {
    const sheet = entries[0][side].page, elsewhere = diff.pages && sheet !== diff.pages[side] && entries.every(entry => entry[side].page === sheet) ? `（畫在第 ${sheet} 頁）` : "";
    const guessed = entries.some(entry => entry.guessed);
    // Each drawing's own pin number: a part numbered the other way round is pin 1 in one and pin 2 in the other (ChatGPT review 2026-12-02).
    const pinName = (entry: CircuitPinDifference) => guessed ? "一端" : `第 ${side === "work" ? entry.work.pin ?? entry.pin : entry.pin} 腳`;
    return entries.map(entry => {
      const part = entry[side], named = part.names.length ? `，線名 ${part.names.join("、")}` : "";
      return `${pinName(entry)}${part.with.length ? `和 ${pinList(part.with)} 接在一起${named}` : part.names.length ? `只接到線名 ${part.names.join("、")}，沒有接到兩版都有的零件` : "沒有接到別的零件"}`;
    }).join("；") + elsewhere;
  };
  // Resistors and capacitors are checked by Ref Des, value and fitted-or-not (V1); where their pins 1 and 2 go is not a
  // finding (owner 2026-12-04: 「電阻電容的一二腳不用看，不然你給我報一大堆錯」: 17 items on their E1.S board, each one a page's
  // 必須馬上修正). What was read is kept in one line a page, for reference, so nothing is hidden from whoever wants to look.
  const quiet = [...byPart].filter(([ref, entries]) => circuitPinsNotJudged(ref, entries)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const quietFindings: CircuitLocalFinding[] = [];
  if (quiet.length) {
    for (const [ref] of quiet) byPart.delete(ref);
    const said = (side: "base" | "work") => quiet.map(([ref, entries]) => `${ref} ${sayPins(entries, side)}`).join("。");
    const box = (side: "base" | "work") => { const bounds = boundsOf(quiet[0][1].map(entry => entry[side].box)); return bounds && pad(bounds, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    quietFindings.push({ category: "connectivity", priority: "low", certainty: "unclear",
      title: clip(`${CIRCUIT_FOR_REFERENCE}${quiet.length} 顆電阻、電容的腳接的地方和基準版不一樣（有線沒讀出來，不能確定）：${quiet.slice(0, 8).map(([ref]) => ref).join("、")}${quiet.length > 8 ? " 等" : ""}`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(`基準版：${said("base")}。`, 1900), workingEvidence: clip(`比對版：${said("work")}。`, 1900),
      suggestion: "電阻、電容哪一端叫第 1 腳不列為問題（2026-12-04 起）；有一端確定接到別條線時會另外列成一項。這一行是其中一版沒讀出線名或另一端、沒辦法確定的，留著備查；需要時打開兩版看這幾顆。",
      officialBox, workingBox });
  }
  // Diodes and LEDs with pins 1 and 2 on each other's lines. Where the drawing numbers most of them that way it is its
  // library's habit (cathode 1 in one, anode 1 in the other): to be settled once against the footprint, not part by part.
  const exchanged = [...byPart].filter(([, entries]) => entries.every(entry => entry.exchanged)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const habit = (view.polar?.exchanged.length ?? 0) >= 3 && view.polar!.exchanged.length > view.polar!.straight.length * 2;
  const exchangedFindings = exchanged.map(([ref, entries]): CircuitLocalFinding => {
    byPart.delete(ref);
    const box = (side: "base" | "work") => { const bounds = boundsOf(entries.map(entry => entry[side].box)); return bounds && pad(bounds, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    return { category: "connectivity", priority: habit ? "medium" : "high", certainty: habit ? "unclear" : "suspected",
      title: `${ref} 的第 1、2 腳和基準版相反${habit ? "（比對版的二極體大多這樣編號）" : ""}`,
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(`基準版：${sayPins(entries, "base")}`, 1900), workingEvidence: clip(`比對版：${sayPins(entries, "work")}`, 1900),
      suggestion: habit
        ? `${ref} 接到的兩條線和基準版一樣，只是第 1、2 腳互換。比對版有 ${view.polar!.exchanged.length} 顆二極體／LED 都這樣，應該是零件庫的編號習慣不同（一邊陰極是 1，一邊陽極是 1）。請核對一次：零件庫的第 1 腳是陰極還是陽極、和 footprint 是否一致；確認過一顆，其他同型號的就不用再看。`
        : `${ref} 有方向性，第 1、2 腳互換等於裝反。請看三角形的方向和陰極那一端接到哪條線，再核對零件庫的腳位和 footprint。`,
      officialBox, workingBox };
  });
  return [...redrawnFindings, ...renumberedFindings, ...lonelyFindings, ...lineFindings, ...quietFindings, ...exchangedFindings, ...[...byPart].map(([ref, entries]) => {
    // No pin of the part where the other drawing has it: most likely another part carries this number there.
    const every = !(view.pins.agreeing[ref] > 0) && entries.length > 1, guessed = entries.some(entry => entry.guessed);
    const describe = (side: "base" | "work") => sayPins(entries, side);
    // The pins that differ, not the part they are on: four pins on four sections of one chip made a box over a third of
    // the sheet, tinted, hiding everything under it (owner 2026-12-02: 「這都哪裡不一樣了」). Pins far apart: the first one.
    const box = (side: "base" | "work") => { const boxes = entries.map(entry => entry[side].box), bounds = boundsOf(boxes), near = bounds && (bounds.width > PIN_BOX_MAX || bounds.height > PIN_BOX_MAX) ? boundsOf(boxes.slice(0, 1)) : bounds; return near && pad(near, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    const which = guessed ? (entries.length > 1 ? "兩端" : "有一端") : pinPhrase(entries.map(entry => entry.pin));
    // A resistor or capacitor with an end on another line, both lines known (its ends have no order: no pin number in the
    // title). Other words than before 2026-12-04, whose reports are read as for reference (RETIRED).
    const wired = /^P?[RC]\d/.test(ref) && entries.some(entry => entry.moved) && entries.every(entry => entry.guessed || entry.pin === "1" || entry.pin === "2");
    const called = (side: "base" | "work") => entries.map(entry => entry[side].names.join("、") || "沒有線名的線").join("／");
    const lines = wired && entries.some(entry => entry.base.names.length || entry.work.names.length) ? `基準版 ${called("base")}，比對版 ${called("work")}` : "";
    return { category: "connectivity" as const, priority: "high" as const, certainty: "suspected" as const,
      title: clip(wired ? `${ref} ${entries.length > 1 ? "兩端" : "有一端"}接到別條線${lines ? `：${lines}` : ""}` : every ? `${ref} 兩版接到的地方都不一樣（可能是零件編號換了）` : `${ref} ${which}接的地方不一樣`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(`基準版：${describe("base")}`, 1900), workingEvidence: clip(`比對版：${describe("work")}`, 1900),
      suggestion: wired ? `電阻、電容哪一端叫第 1 腳沒有關係，兩端各接到哪條線要一樣。${ref} ${entries.length > 1 ? "的兩端" : "有一端"}在兩版接到的不是同一條線（例如上拉畫成下拉、電源接到別組電壓）。請放大兩邊的框核對。` : every
        ? `${ref} 的每一支腳在兩版接到的地方都不同：比對版的 ${ref} 可能是另一顆零件（編號換了），或整顆接錯。請放大兩邊的框核對零件編號和接線。`
        : "線名可以和基準版不一樣，但同一顆零件的同一支腳，應該接到同樣的零件腳位。請放大兩邊的框，看這支腳接到哪裡。",
      officialBox, workingBox };
  })];
}
/** Lines of this page whose names send them somewhere else than the reference (SCL and SDA swapped): one finding each. */
const pinLabel = (key: string) => { const [ref, pin] = key.split("."); return `${ref} 第 ${pin} 腳`; };
/**
 * Lines of this page whose names send them somewhere else than the reference. Proven ones (a pin at the other end of the
 * line lands on another line in one drawing) are errors, with that pin as evidence; names that only look wrong, with no
 * pin at the other end to tell, are listed for reference (owner: 「不要一大堆疑似的答案」).
 */
function lineNameConflictFindings(view: PinView, words: readonly RenamedWord[], partial = false): CircuitLocalFinding[] {
  const proven = view.here.flatMap(({ pair, conflict }) => conflict ? [{ pair, conflict, proven: true }] : []);
  const unproven = view.doubts.flatMap(({ pair, doubt }) => doubt && doubt.kind !== "far-end" ? [{ pair, conflict: doubt, proven: false }] : []);
  const listed: CircuitLocalFinding[] = [...proven, ...unproven].map(({ pair, conflict, proven: sure }) => {
    const base = pair.base.join("、"), work = pair.work.join("、"), far = conflict.evidence;
    // Where the name was rewritten, the name is what is wrong and it is boxed where each drawing prints it: the word the
    // page's differences show rewritten, else where the reading found that name on the line when the other drawing does
    // not print it at that place (CircuitLinePair.label). Where both drawings print the same names at the same places,
    // the names were not touched: pins were moved from one line to the other, and a pin of the line is boxed, as it is
    // when the page prints no name of it (the names differ on another sheet). Until 2026-12-24 the box was always on a
    // pin of the line, wherever on the sheet that was: 50 of the 54 boxes of a 1,063-change benchmark that missed the
    // change were names rewritten.
    const at = lineNameBoxes(pair, words), label = { base: at.base ?? nameBox(pair.label?.base), work: at.work ?? nameBox(pair.label?.work) };
    const officialBox = label.base ?? pair.box.base, workingBox = label.work ?? pair.box.work;
    const boxed = label.base && label.work ? "框起來的是兩版印這條線線名的地方。" : label.base || label.work
      ? `框起來的是印這條線線名的地方；${label.base ? "比對版" : "基準版"}這一頁那個線名沒有改（或沒有印），框的是這條線的一支腳。` : "這一頁兩版印的線名沒有不同（或沒有印這條線的線名），框起來的是這條線的一支腳。";
    const end = !far ? "" : far.on === "base"
      ? `跨頁追到另一端：第 ${far.page} 頁的 ${pinLabel(far.pin)}，基準版接在這條線（${base}）上；比對版的這條線（${work}）沒有接到它，它接在 ${far.elsewhere.join("、")}。`
      : `跨頁追到另一端：第 ${far.page} 頁的 ${pinLabel(far.pin)}，比對版接在這條線（${work}）上；基準版的這條線（${base}）沒有接到它，它接在 ${far.elsewhere.join("、")}。`;
    const prefix = sure ? "" : CIRCUIT_FOR_REFERENCE, tail = sure ? "" : "另一端沒有讀到可以比的腳，無法確定是不是接錯。";
    const shared = {
      category: "connectivity" as const, certainty: sure ? "suspected" as const : "unclear" as const, location: describeCircuitDiffPlace(workingBox),
      officialEvidence: clip(`這一頁上，這條線接的零件腳位兩版一樣（${pair.pins} 支），基準版叫 ${base}。`, 1900), officialBox, workingBox,
    };
    // PCIe / USB / SPI / I2C basic checks: two lines of one bus swapped (owner 2026-12-01).
    if (conflict.kind === "polarity") return { ...shared, priority: sure ? "high" as const : "low" as const,
      title: clip(`${prefix}差動對正負${sure ? "接反" : "可能接反"}：基準版 ${conflict.base}，比對版 ${conflict.name}`, 280),
      workingEvidence: clip(`基準版的 ${conflict.base} 是一對差動線（P／N）中的一條；比對版接到同樣腳位的這條線叫 ${conflict.name}，是另一極。${end}${tail}`, 1900),
      suggestion: `差動對（PCIe、USB、時脈等）的 P 和 N 不能對調。請核對這條線和它的另一半接到的腳位與名字。${boxed}` };
    if (conflict.kind === "role") return { ...shared, priority: sure ? "high" as const : "low" as const,
      title: clip(`${prefix}${conflict.bus} 訊號${sure ? "接反" : "可能接反"}：基準版 ${conflict.base}，比對版 ${conflict.name}`, 280),
      workingEvidence: clip(`接到同樣腳位的線，基準版叫 ${conflict.base}，比對版叫 ${conflict.name}，是同一組訊號裡的另一條。${end}${tail}`, 1900),
      suggestion: `例如 I2C 的 SCL／SDA、SPI 的 MOSI／MISO 或 CLK／CS 對調，板子會不能通訊。請核對這條線接到的腳位和名字。${boxed}` };
    // Joined by the name alone: the other drawing's line of that name is elsewhere (its pages), never on this line.
    const joined = conflict.joins ? `（${conflict.joins.side === "base" ? "基準版" : "比對版"}第 ${conflict.joins.pages.join("、")} 頁）；線名一樣的線會接在一起，所以${conflict.joins.side === "base" ? "比對版" : "基準版"}把這兩條線接成了一條` : "";
    const why = conflict.kind === "work-name-elsewhere" ? `比對版這條線叫 ${work}，但基準版的 ${conflict.name} 是另一條線${joined}`
      : conflict.kind === "base-name-elsewhere" ? `基準版這條線叫 ${base}，但比對版的 ${conflict.name} 是另一條線${joined}`
      : conflict.kind === "unsteady" ? `${conflict.name} 在不同頁對到不同的名字（${conflict.others.join("、")}）`
      : `這條線在比對版叫 ${work}`;
    return { ...shared, priority: sure ? "high" as const : "low" as const,
      title: clip(`${prefix}線名對不上：基準版 ${base}，比對版 ${work}`, 280),
      workingEvidence: clip(`${why}。${end || (conflict.joins ? "" : "線名會把線接到別頁，所以跨頁以後兩版可能接到不同的地方。")}${tail}`, 1900),
      suggestion: `請核對這條線跨頁接到哪裡：比對版的線名是不是用錯了，或和另一條線對調了（例如 SCL 和 SDA）。${boxed}` };
  });
  // Proven on the pages read; with pages of either PDF not read, a line could still be joined there: to judge, said so
  // (線路比對檢查規範 principle for cross-page conclusions; cross-check with another AI, 2026-12-02).
  return listed.map((finding, index) => index < proven.length && partial ? { ...finding, certainty: "unclear" as const, title: clip(`${finding.title}${PARTIAL_LINK}`, 280),
    workingEvidence: clip(`${finding.workingEvidence}這是照這次讀過的頁追的；另外的頁沒有一起比對，那些頁也可能把兩條線接起來。`, 1900) } : finding);
}
/** A word of the page the pins explained as a renamed line's name: rewritten in place (both sides), or on one side. */
type RenamedWord = { base?: CircuitDiffText; work?: CircuitDiffText };
/**
 * Where one line's names are printed in each drawing, among the words the pins explained (`words`, never a word another
 * finding lists: ChatGPT review 2026-12-02): the name rewritten in place boxes both drawings; otherwise each drawing's
 * first name, top to bottom. Null for a drawing that prints none of them among those words.
 */
function lineNameBoxes(line: { base: Iterable<string>; work: Iterable<string> }, words: readonly RenamedWord[]): { base: CircuitCropRect | null; work: CircuitCropRect | null } {
  const names = { base: new Set(line.base), work: new Set(line.work) };
  const named = (side: "base" | "work", item?: CircuitDiffText) => { const key = lineName(item?.str); return key !== null && names[side].has(key); };
  const reading = (left: CircuitDiffText, right: CircuitDiffText) => Math.abs(left.y - right.y) > 0.01 ? left.y - right.y : left.x - right.x;
  const both = words.find(word => named("base", word.base) && named("work", word.work));
  const first = (side: "base" | "work") => words.map(word => word[side]).filter((item): item is CircuitDiffText => named(side, item)).sort(reading)[0];
  return { base: textBox(both?.base ?? first("base")), work: textBox(both?.work ?? first("work")) };
}
const RENAMED_LINE = `${CIRCUIT_NOT_AN_ERROR}線名和基準版不一樣、但接到同樣腳位的線 `;
const PART_WORDS = /^不算錯：\S+ 零件裡印的字和另一版不同 /;
/**
 * Reference items the pins themselves explain (a renamed line, the words printed inside a part): however many there are,
 * they leave nothing for anyone to look at, so they never make a page unfinished or send it to an AI.
 */
export const isCircuitPinExplainedFinding = (finding: { title: string }) => finding.title.startsWith(RENAMED_LINE) || PART_WORDS.test(finding.title)
  || (finding.title.startsWith(CIRCUIT_FOR_REFERENCE) && (finding.title.endsWith(PIN_CHECKED) || finding.title.endsWith(SPARSE_PAGE)));
/**
 * The lines of this page both drawings have under different names: not an error, one finding each (2026-12-02, owner:
 * 「截圖最多300項我覺得不行必須全部因為N V要看全部」). They were one line for the whole page with nothing to box, so the
 * report could show none of them. Each is boxed where its name is printed in each drawing, taken only from the words this
 * rename explained (`words`, never a word another finding lists: ChatGPT review 2026-12-02), or at one of its pins.
 */
function renamedLinesFindings(view: PinView, words: readonly RenamedWord[]): CircuitLocalFinding[] {
  // Pairs found from either side for one line (a name renamed on other sheets, its alias printed here) are one line.
  const lines: Array<{ base: Set<string>; work: Set<string>; box?: { base: CircuitCropRect; work: CircuitCropRect }; label?: { base?: CircuitCropRect; work?: CircuitCropRect } }> = [];
  for (const pair of view.renames.values()) {
    const same = lines.filter(line => pair.base.some(name => line.base.has(name)) || pair.work.some(name => line.work.has(name)));
    const into = same[0] ?? { base: new Set<string>(), work: new Set<string>() };
    for (const other of same.slice(1)) { other.base.forEach(name => into.base.add(name)); other.work.forEach(name => into.work.add(name)); into.box ??= other.box; into.label ??= other.label; lines.splice(lines.indexOf(other), 1); }
    pair.base.forEach(name => into.base.add(name)); pair.work.forEach(name => into.work.add(name)); into.box ??= pair.box; into.label ??= pair.label;
    if (!same.length) lines.push(into);
  }
  return lines.map(line => {
    const base = [...line.base].sort(), work = [...line.work].sort(), text = (names: string[]) => names.join("／");
    // The rename rewritten in place boxes both drawings; otherwise each drawing's first name, top to bottom.
    const at = lineNameBoxes(line, words), officialBox = at.base ?? nameBox(line.label?.base) ?? line.box?.base ?? null, workingBox = at.work ?? nameBox(line.label?.work) ?? line.box?.work ?? null;
    const place = workingBox ?? officialBox;
    // A new name the reference gives another line: the pins agree at both ends, so it stays a rename, said plainly.
    const reused = work.filter(name => view.vocabulary.base.has(name));
    return { category: "net-name" as const, priority: "low" as const, certainty: "unclear" as const, location: place ? describeCircuitDiffPlace(place) : "這一頁",
      title: clip(`${RENAMED_LINE}${text(base)} → ${text(work)}`, 280),
      officialEvidence: clip(`基準版這條線叫 ${text(base)}`, 1900), workingEvidence: clip(`比對版接到同樣零件腳位的線叫 ${text(work)}`, 1900),
      suggestion: reused.length
        ? `已經用零件的腳位一支一支比過：這條線接到的零件和腳位兩版都一樣，所以列為改名；但比對版的 ${reused.join("、")} 在基準版是另一條線的名字，可能是兩條線的名字對調了，請確認。框起來的是兩版印這個線名的地方；找不到線名時，框的是這條線的一支腳。`
        : "已經用零件的腳位一支一支比過：這條線接到的零件和腳位兩版都一樣，只是名字不同，而且比對版的名字沒有用在基準版別的線上，所以不算錯。框起來的是兩版印這個線名的地方；找不到線名時，框的是這條線的一支腳。",
      officialBox, workingBox };
  });
}
/**
 * The part whose body outline holds a word in one drawing (the smallest, for a part drawn inside a block), unless the word
 * is a Ref Des of that drawing: words printed inside a part are its pin names, never a Ref Des, line name or text
 * difference of the page (2026-12-02, owner: 「為什麼他會去看零件內部寫什麼？他不是應該看pin角而已嗎？」 — INA1 and OUTY1
 * inside a buffer read as part numbers only the redraw has).
 */
function partHolding(diff: CircuitLocalPageDiff) {
  const refs = { base: new Set((diff.netlists?.base.pins ?? []).map(pin => pin.ref)), work: new Set((diff.netlists?.work.pins ?? []).map(pin => pin.ref)) };
  // A word either drawing reads as a line's name on this page is that line's, wherever it is printed.
  const lineNames = new Set([...(diff.netlists?.base.names ?? []), ...(diff.netlists?.work.names ?? [])].flatMap(entry => entry.names));
  return (side: "base" | "work", item: CircuitDiffText | undefined) => {
    const parts = diff.netlists?.[side].parts;
    if (!item || !parts?.length) return null;
    const words = collapse(item.str).split(" ");
    if (words.some(word => { const name = circuitNameKey(word); return Boolean(name) && ((name!.type === "refdes" && refs[side].has(name!.key)) || lineNames.has(name!.key)); })) return null;
    const cx = item.x + item.width / 2, cy = item.y + item.height / 2;
    let best: { ref: string; area: number } | null = null;
    for (const part of parts) {
      const { x, y, width, height } = part.box;
      if (cx < x || cx > x + width || cy < y || cy > y + height) continue;
      if (!best || width * height < best.area) best = { ref: part.ref, area: width * height };
    }
    return best?.ref ?? null;
  };
}
/**
 * A sheet pasted as a picture (a block diagram, a table, a page of the reference not redrawn): a picture over a twentieth of
 * the sheet or more, no part with pins, and hardly a word outside the title block. A sheet left empty has no picture and is
 * compared: what the other drawing has there is missing.
 */
export function isCircuitPictureSheet(items: readonly CircuitDiffText[], zone: CircuitCropRect | null | undefined, netlist: Pick<CircuitPageNetlist, "picture" | "pins"> | undefined): boolean {
  if (!netlist?.picture || (netlist.pins?.length ?? 0) >= 4) return false;
  const inZone = (item: CircuitDiffText) => Boolean(zone && center(item).x >= zone.x && center(item).y >= zone.y);
  return items.filter(item => collapse(item.str).length > 1 && !inZone(item)).length <= 12;
}
/** At least this many words on the page before a drawing reading a third of them or fewer counts as mostly unread. */
const SPARSE_MIN = 15;
/**
 * The drawing that reads far fewer words on this page than the other (a third or fewer, the other reading 15 or more): a
 * block diagram pasted as a picture, words turned into outlines (2026-12-02, owner: 「我不要那麼多大量要我自己判讀的」 — the
 * redraw's PWR SEQUENCE sheet listed every block name of the reference as missing). Said once (判讀有問題); the other
 * drawing's words are not each listed as missing.
 */
export function circuitSparseSide(diff: Pick<CircuitLocalPageDiff, "words" | "textComparable" | "pictures" | "netlists">): "base" | "work" | null {
  const words = diff.words;
  // (The words of the title block and the frame are no reading of the sheet: 35 of them hid that a page of mounting holes was
  // a picture, and all eighteen holes were 只在基準版讀到; 2026-12-17.)
  if (diff.pictures?.work) return "work";
  if (diff.pictures?.base) return "base";
  if (!words) return null;
  const few = words.base <= words.work ? "base" : "work", many = few === "base" ? "work" : "base";
  // A drawing whose parts were read is no picture, however many of them are gone (30 parts, 22 of them missing).
  if ((diff.netlists?.[few].pins.length ?? 0) >= 4) return null;
  return words[many] >= SPARSE_MIN && words[few] * 3 <= words[many] ? few : null;
}
/**
 * The type of a chip rewritten as another of its family (TPS51200 → TPS51206): no pin says so, and it is another part. The
 * same type with another ending (package, reel) is none.
 */
function partTypeChange(change: CircuitTextChange) {
  if (change.kind !== "changed") return false;
  const core = (item?: CircuitDiffText) => /^([A-Z]{2,}\d{3,})[A-Z0-9-]*$/.exec(collapse(item?.str ?? "").toUpperCase())?.[1] ?? "";
  const before = core(change.before), after = core(change.after);
  return Boolean(before && after && before !== after && before.length === after.length && before.slice(0, 4) === after.slice(0, 4) && before.length >= 7 && circuitTokenType(before) !== "refdes");
}
/** Ends the title of a word or drawing difference the pins decided (pinsDecide): for reference, nothing to judge. */
const PIN_CHECKED = "（接法照腳位比過）";
/**
 * Ended the title of a drawing difference on a page one drawing of which reads few words, in reports made before method 19;
 * such differences are no longer listed (the page is said once by 判讀有問題).
 */
const SPARSE_PAGE = "（這一頁有一版的字讀不到）";
const PIN_CHECKED_WORDS = "這段字不是位號，也不是任何一條線的線名（例如料號、備註）。這一頁兩版都照零件腳位讀得出來，接法已經一支一支比過，這段字不影響接法，列出來讓你知道，不用判定。";
/**
 * 以接法為準 (2026-12-02, owner: 「我不要那麼多大量要我自己判讀的…找找看有沒有什麼特別的方式」; schematics are compared as
 * netlists, not as pictures): on a page whose pins both drawings read, every pin of the parts both have is compared one by
 * one, so a word that is neither a Ref Des nor a line name, or a drawing difference, changes no connection there. Beside a
 * pin of a part only one drawing has (compared by nothing) a drawing difference stays to check. Null when the pins could
 * not decide (the page was read too poorly).
 */
function pinsDecide(diff: CircuitLocalPageDiff, view: PinView | null) {
  // The pins decide only where pins were compared: a page with no part read in both drawings proves nothing about its
  // wiring (a line and a box, no pin: the reading checks pass with nothing to read).
  if (!view || !diff.netlists || (view.pins.compared ?? 0) < 2) return null;
  const basePins = diff.netlists.base.pins ?? [], workPins = diff.netlists.work.pins ?? [];
  const refs = { base: new Set(basePins.map(pin => pin.ref)), work: new Set(workPins.map(pin => pin.ref)) };
  const loose = { base: basePins.filter(pin => !refs.work.has(pin.ref)).map(pin => pin.box), work: workPins.filter(pin => !refs.base.has(pin.ref)).map(pin => pin.box) };
  const touches = (box: CircuitCropRect, pins: readonly CircuitCropRect[]) => pins.some(pin => box.x <= pin.x + pin.width && pin.x <= box.x + box.width && box.y <= pin.y + pin.height && pin.y <= box.y + box.height);
  // A part's own label (its value, part number, package), as the reader found it printed with the Ref Des.
  const labels = new Set([...(diff.netlists.base.partWords ?? []), ...(diff.netlists.work.partWords ?? [])].map(word => circuitNameKey(word)?.key).filter((key): key is string => Boolean(key)));
  // A Ref Des, a line name either drawing reads, or a word shaped like a line name that is no part's label (a name the
  // reader did not hang on a line is still a name: PCIE_RX_P beside a wire end).
  const circuitWord = (item?: CircuitDiffText) => Boolean(item) && collapse(item!.str).split(" ").some(word => {
    const name = circuitNameKey(word);
    return Boolean(name) && (name!.type === "refdes" || view.vocabulary.base.has(name!.key) || view.vocabulary.work.has(name!.key) || (name!.type === "net" && !labels.has(name!.key)));
  });
  return {
    /** A drawing difference away from every pin of a part only one drawing has. */
    drawing: (baseBox: CircuitCropRect | null | undefined, workBox: CircuitCropRect | null | undefined) => !(baseBox && touches(baseBox, loose.base)) && !(workBox && touches(workBox, loose.work)),
    /** A rewritten, removed or added string with no Ref Des and no line name of either drawing in it. */
    word: (change: CircuitTextChange) => change.kind !== "moved" && !circuitWord(change.before) && !circuitWord(change.after),
  };
}
/** A finding turned into a reference line: listed and boxed as before, nothing to judge, never counted. */
const quieted = <T extends CircuitLocalFinding>(finding: T, ending: string, suggestion: string): T =>
  ({ ...finding, priority: "low", certainty: "unclear", title: `${CIRCUIT_FOR_REFERENCE}${clip(finding.title, 280 - CIRCUIT_FOR_REFERENCE.length - ending.length)}${ending}`, suggestion });
/** One reference line per part for the words printed inside it that differ (its pin names), boxed at the part in both drawings. */
function partWordsFindings(groups: ReadonlyMap<string, { base: string[]; work: string[] }>, diff: CircuitLocalPageDiff, compared: boolean): CircuitLocalFinding[] {
  return [...groups].map(([ref, words]) => {
    const box = (side: "base" | "work") => { const part = diff.netlists?.[side].parts?.find(entry => entry.ref === ref); return part ? pad(part.box, 0.004) : null; };
    const list = (items: string[]) => [...new Set(items)].slice(0, 40).join("、"), officialBox = box("base"), workingBox = box("work"), place = workingBox ?? officialBox;
    return { category: "label-name" as const, priority: "low" as const, certainty: "unclear" as const, location: place ? describeCircuitDiffPlace(place) : "這一頁",
      title: clip(`${CIRCUIT_NOT_AN_ERROR}${ref} 零件裡印的字和另一版不同 ${words.base.length + words.work.length} 處（腳名稱等）`, 280),
      officialEvidence: clip(words.base.length ? `基準版的 ${ref} 裡印的：${list(words.base)}` : `基準版的 ${ref} 裡沒有另一版沒有的字`, 1900),
      workingEvidence: clip(words.work.length ? `比對版的 ${ref} 裡印的：${list(words.work)}` : `比對版的 ${ref} 裡沒有另一版沒有的字`, 1900),
      suggestion: compared
        ? "零件框裡印的是腳的名稱（不同圖庫寫法不同，例如 IN_A1 和 INA1）。接法是照腳號一支一支比的，有接錯會另外列出；這裡不算錯，要確認符號選對時再看。"
        : "零件框裡印的是腳的名稱（不同圖庫寫法不同，例如 IN_A1 和 INA1），不當成位號或線名。這一頁讀圖有問題，接法要人工核對（見「判讀有問題」那一項）。",
      officialBox, workingBox };
  });
}
/**
 * Pins of a part both drawings have, joined to nothing in either, with a no-connect mark (a small cross on the pin's end)
 * in one drawing only: one finding per part, its pins boxed in both (2026-12-02, owner: 「像是E9官方版應該打叉但我忘了，
 * 這個要檢查出來」 — both pins open, the pins alone could not tell them apart).
 */
function noConnectFindings(view: PinView): CircuitLocalFinding[] {
  const byPart = new Map<string, CircuitNoConnectDifference[]>();
  for (const entry of view.pins.noConnect ?? []) byPart.set(entry.ref, [...(byPart.get(entry.ref) ?? []), entry]);
  return [...byPart].map(([ref, entries]) => {
    const marked = (side: "base" | "work") => entries.filter(entry => entry.marked === side).map(entry => entry.pin);
    const inBase = marked("base"), inWork = marked("work");
    const said = [inBase.length ? `${pinPhrase(inBase)}基準版打叉（不接）、比對版沒有` : "", inWork.length ? `${pinPhrase(inWork)}比對版打叉（不接）、基準版沒有` : ""].filter(Boolean).join("；");
    const evidence = (side: "base" | "work") => {
      const name = side === "base" ? "基準版" : "比對版", mine = side === "base" ? inBase : inWork, theirs = side === "base" ? inWork : inBase;
      return `${[mine.length ? `${name}的 ${ref} ${pinPhrase(mine)}末端打了叉（不接）` : "", theirs.length ? `${name}的 ${ref} ${pinPhrase(theirs)}沒有打叉，也沒有接線` : ""].filter(Boolean).join("；")}。`;
    };
    const box = (side: "base" | "work") => { const bounds = boundsOf(entries.map(entry => entry[side].box)); return bounds && pad(bounds, 0.004); };
    const officialBox = box("base"), workingBox = box("work");
    return { category: "connectivity" as const, priority: "medium" as const, certainty: "suspected" as const,
      title: clip(`${ref} 的不接標記（X）不一樣：${said}`, 280), location: describeCircuitDiffPlace((workingBox ?? officialBox)!),
      officialEvidence: clip(evidence("base"), 1900), workingEvidence: clip(evidence("work"), 1900),
      suggestion: "腳的末端打叉（No Connect）表示這支腳刻意不接。一版打叉、另一版這支腳沒有打叉也沒有接線，可能是漏標，也可能是漏接：確定不接就補上叉；應該要接，就把線補上。",
      officialBox, workingBox };
  });
}
/** Every finding the pins add to a page: parts re-wired, line names that do not fit, no-connect marks, and the renamed lines (one each). */
/** The pins of one finding are boxed together only when they sit this near (a share of the page); otherwise the first. */
const PIN_BOX_MAX = 0.08;
function pinFindings(view: PinView, diff: CircuitLocalPageDiff, words: readonly RenamedWord[], partial = false) {
  return { own: [...lineNameConflictFindings(view, words, partial), ...pinDifferenceFindings(view, diff), ...noConnectFindings(view)], renamed: renamedLinesFindings(view, words) };
}
/**
 * A whole string that is one line name (P3V3_STBY), for looking it up among the lines the pins paired: keyed as the drawing
 * reader keys line names, which also takes a word printed in the name colour (CLK, SYNC), so only a Ref Des is left out.
 */
const lineName = (value: string | undefined) => { if (!value) return null; const words = collapse(value).split(" "); if (words.length !== 1) return null; const name = circuitNameKey(words[0]); return name && name.type !== "refdes" ? name.key : null; };

/**
 * Two pin numbers exchanged at the same pins (a resistor numbered the other way round), where both drawings read each
 * number as a pin of one and the same part: which pin is joined to what is then the pin comparison's to say (C2 lists a
 * pin joined elsewhere; a two-pin part is turned whichever way agrees). Listed besides, every such part was a line to
 * judge with nothing wrong (E1.S, 2026-12-02). Numbers not read as pins stay listed: nothing else looks at them.
 */
const pinNumberSwap = (change: CircuitTextChange, diff: CircuitLocalPageDiff) => {
  if (change.checkPlacement !== "swap" || !change.before || !change.after || !circuitPairReadable(diff.netlists)) return false;
  const pinAt = (side: "base" | "work", item: CircuitDiffText) => {
    const number = collapse(item.str), x = item.x + item.width / 2, y = item.y + item.height / 2, near = 0.008;
    if (!PIN_NUMBER_WORD.test(number)) return undefined;
    return (diff.netlists?.[side].pins ?? []).find(pin => pin.pin === number && x >= pin.box.x - near && x <= pin.box.x + pin.box.width + near && y >= pin.box.y - near && y <= pin.box.y + pin.box.height + near);
  };
  const before = pinAt("base", change.before), after = pinAt("work", change.after);
  return Boolean(before && after && before.ref === after.ref);
};
const PIN_NUMBER_WORD = /^[A-Z]{0,2}\d{1,3}$/;
/** The words themselves do not establish which line a label belongs to. Preserve both positions for inspection. */
function labelPlacementFinding(change: CircuitTextChange): CircuitLocalFinding {
  if (change.checkPlacement === "inferred-ref") {
    const candidate = change.after?.referenceRuns ? change.after : change.before!;
    const evidence = (item?: CircuitDiffText) => !item ? "此位置未對到相同標示" : item.referenceRuns ? `PDF 分成 ${item.referenceRuns.join("、")}，合讀可能是 ${item.str}` : `PDF 標示 ${item.str}`;
    return { category: "label-name", priority: "medium", certainty: "unclear", title: clip(`分段文字可能是 ${candidate.str}，請核對零件編號`, 280),
      location: describeCircuitDiffPlace(candidate), officialEvidence: clip(evidence(change.before), 1900), workingEvidence: clip(evidence(change.after), 1900),
      suggestion: "請查看框內字元是否屬於同一個零件編號，或分別標示零件與接腳。", officialBox: textBox(change.before), workingBox: textBox(change.after) };
  }
  // Two labels exchanged at the same places (pin numbers 1 and 2 of a part): what is printed at each place changed.
  const old = change.before!, next = change.after!;
  return { category: "label-name", priority: "medium", certainty: "unclear",
    title: clip(`同一位置的標示互換：${old.str} → ${next.str}`, 280),
    location: describeCircuitDiffPlace(next), officialEvidence: clip(`${old.str}（${describeCircuitDiffPlace(old)}）`, 1900),
    workingEvidence: clip(`${next.str}（${describeCircuitDiffPlace(next)}）`, 1900),
    suggestion: "請比較兩個框旁的線段與接腳，確認標示對應的位置。", officialBox: textBox(old), workingBox: textBox(next) };
}
/**
 * A redrawn sheet as findings: the Ref Des and net names only one side has, each named, with where it is on that side.
 * Same-name hits on other sheets are candidates for manual review. Other words (values, pin
 * names, notes, which a redraw changes freely) are one line with examples, so they never bury the parts and nets.
 */
function keepCircuitFindingCategories<T extends CircuitLocalFinding>(findings: readonly T[], limit: number, pinned: readonly T[] = []): T[] {
  const kept = findings.slice(0, limit);
  if (kept.length === findings.length) return kept;
  const required = new Set<T>(pinned);
  for (const category of ["connectivity", "net-name", "label-name"] as const) {
    const items = findings.filter(item => item.category === category);
    const representative = items.find(item => !isCircuitReferenceFinding(item)) ?? items[0];
    if (representative) required.add(representative);
  }
  for (const item of required) {
    if (kept.includes(item)) continue;
    for (let index = kept.length - 1; index >= 0; index--) {
      if (!required.has(kept[index])) { kept[index] = item; break; }
    }
  }
  return kept;
}

/**
 * What the reading of a page says its words are (2026-12-17). A word shaped like a Ref Des is a part only when the reader
 * found it on one, or printed for one it could not find: ball A47, the 「R121 FOR EXT R/R」 of a note and the package SC70 are
 * none. A word shaped like a line name is one only on a line: the reference CPU module prints ratings (16V), packages
 * (SMD_12X10), net classes and part numbers by the hundred, 7,667 "names only one drawing has" on that board. And a name
 * that is on a line says nothing the pins of that line have not said: they were compared one by one over the whole board.
 */
function onLine(diff: CircuitLocalPageDiff, side: "base" | "work", token: string) { return Boolean(diff.netlists?.[side].names.some(entry => entry.names.includes(token))); }
function wordRoles(diff: CircuitLocalPageDiff, view: PinView | null, cross?: CircuitContentIndex | null) {
  const read = (side: "base" | "work") => {
    const netlist = circuitSideNetlist(diff, side);
    if (!netlist?.drawn?.length && !netlist?.pins.length) return null;
    return { parts: new Set([...(netlist.drawn ?? []).map(part => part.ref), ...netlist.pins.flatMap(pin => [pin.ref, pin.own ?? pin.ref]), ...(netlist.looseRefs ?? [])]),
      lines: new Set([...netlist.names.flatMap(entry => entry.names), ...(netlist.offPage ?? []).map(entry => entry.name), ...(netlist.roundPower ?? []).map(entry => entry.name)]) };
  };
  const sides = { base: read("base"), work: read("work") };
  const keyOf = (token: string) => circuitNameKey(token)?.key ?? token;
  // A block diagram, a table, a page of notes: neither drawing has a part with pins there.
  const empty = (side: "base" | "work") => { const netlist = diff.netlists?.[side]; return Boolean(netlist) && !circuitReadingProblems(netlist!).length && netlist!.pins.length < 4; };
  const diagram = !view && !diff.readFailed && empty("base") && empty("work") || Boolean(view && diff.netlists && diff.netlists.base.pins.length < 4 && diff.netlists.work.pins.length < 4 && cross?.board);
  return {
    diagram,
    noPart: (change: CircuitContentChange) => change.type === "refdes" && !sides[change.side] && Boolean(diff.netlists?.[change.side].pinWords?.includes(change.token)) || change.type === "refdes" && Boolean(sides[change.side]) && !sides[change.side]!.parts.has(keyOf(change.token)) && (!NO_PIN_PART.test(change.token) || Boolean(diff.netlists?.[change.side].pinWords?.includes(change.token))),
    noLine: (change: CircuitContentChange) => change.type === "net" && Boolean(sides[change.side]) && !sides[change.side]!.lines.has(change.token),
    settled: (change: CircuitContentChange) => diagram ? Boolean(cross?.board) : change.type !== "refdes" && Boolean(view && cross?.board),
  };
}
/** Things with a number and no pins: mounting holes, fiducials, labels, screws. */
const NO_PIN_PART = /^(H|MH|HOLE|FID|FD|MK|LOGO|LB|LBL|PCB|PPID|SPR|STD|NUT|SCREW|BRKT|HS|MEC)\d/;

function summarizeRedrawn(diff: CircuitLocalPageDiff, limit: number, cross?: CircuitContentIndex | null): CircuitLocalSummary {
  const counts = { changed: 0, removed: 0, added: 0, moved: 0, graphic: 0 };
  let hidden = 0;
  const findings: Array<CircuitLocalFinding & { rank: number; own: boolean }> = [];
  const others: CircuitContentChange[] = [], frames: CircuitContentChange[] = [], aliases: CircuitContentChange[] = [], values: CircuitContentChange[] = [];
  const view = pinView(diff, cross);
  const holding = partHolding(diff), partWords = new Map<string, { base: string[]; work: string[] }>(), renamedWords: RenamedWord[] = [];
  // A drawing reading far fewer words than the other: that one finding (判讀有問題) stands for the other's words.
  const sparse = circuitSparseSide(diff), decide = pinsDecide(diff, view);
  // Pin numbers exchanged at the same pins, a Ref Des split across text runs (a pin number that only moved is not compared).
  for (const change of diff.textChanges.filter(change => change.checkPlacement && !pinNumberSwap(change, diff))) {
    counts[change.kind]++;
    findings.push({ ...labelPlacementFinding(change), rank: 1, own: true });
  }
  // Words that only look like a part or a line (wordRoles), names the pins have settled, and parts drawn on another sheet.
  const roles = wordRoles(diff, view, cross), aside: CircuitContentChange[] = [], elsewhere: Array<CircuitContentChange & { pages: number[] }> = [];
  for (const change of diff.contentChanges ?? []) {
    if (change.value) continue;
    // A part drawn inside the title block's zone is a part: its number is on the pins the reading found there. A pull-up
    // drawn low on the user's E1.S sheet, renumbered, went with the company name and the date as 「標題欄的字」 and its new
    // number was listed nowhere (found by the AI service's second look, 2026-12-03).
    if (change.frame && !(change.type === "refdes" && partOnSheet(diff, change.side, change.token, change.item)) && !(change.type === "net" && onLine(diff, change.side, change.token))) { frames.push(change); continue; }
    if (sparse && change.side !== sparse) continue;
    // Printed inside a part (its pin names): the part's own, compared by its pins.
    const part = holding(change.side, change.item);
    if (part) { const words = partWords.get(part) ?? { base: [], work: [] }; words[change.side].push(change.token); partWords.set(part, words); continue; }
    if (roles.noPart(change)) { others.push(change); continue; }
    if (change.alias) { aliases.push(change); continue; }
    if (change.type === "other" && !(view && change.item && view.explained(change.side, change.token))) { others.push(change); continue; }
    // A line name only this side has, for a line the other side names differently (same pins): listed by the renamed line.
    if (change.type !== "refdes" && view?.explained(change.side, change.token)) { if (change.item) renamedWords.push(change.side === "base" ? { base: change.item } : { work: change.item }); continue; }
    if (roles.noLine(change)) { others.push(change); continue; }
    if (roles.settled(change)) { aside.push(change); continue; }
    // (The sheets a part's pins were read on count too: a part drawn low on its sheet, level with the title block, is not
    // among that sheet's words; six parts of two exchanged sheets were 只在基準版讀到, 2026-12-17.)
    const far = change.side === "base" ? "work" as const : "base" as const, drawnOn = change.type === "refdes" ? cross?.board?.parts[far].get(circuitNameKey(change.token)?.key ?? change.token) ?? [] : [];
    const otherPages = [...new Set([...(cross?.[far]?.get(change.token) ?? []), ...drawnOn])].filter(page => page !== diff.pages?.[far]).sort((left, right) => left - right);
    if (change.type === "refdes" && otherPages.length && cross?.board?.same.has(circuitNameKey(change.token)?.key ?? change.token)) { elsewhere.push({ ...change, pages: otherPages }); continue; }
    const box = textBox(change.item), place = change.item ? describeCircuitDiffPlace(change.item) : "這一頁";
    const category: CircuitDiffCategory = change.type === "refdes" ? "label-name" : "net-name";
    if (otherPages.length) {
      const moved = onAnotherSheet(change.side, change.token, otherPages);
      counts.changed++;
      findings.push({ rank: 2, own: true, category, priority: "medium", certainty: "unclear", title: clip(moved.title, 280), location: place,
        officialEvidence: change.side === "base" ? `${change.token}（${place}）` : `基準版在第 ${otherPages.slice(0, 3).join("、")} 頁`, workingEvidence: change.side === "work" ? `${change.token}（${place}）` : `比對版在第 ${otherPages.slice(0, 3).join("、")} 頁`,
        suggestion: moved.suggestion, officialBox: change.side === "base" ? box : null, workingBox: change.side === "work" ? box : null });
      continue;
    }
    if (change.side === "base") counts.removed += change.count; else counts.added += change.count;
    const words = onlyOnOneSide(change.side, change.type, change.token, change.count), partial = unreadAcross(cross, change.side);
    findings.push({ rank: change.type === "refdes" ? 0 : 1, own: true, category, priority: change.type === "refdes" ? "high" : "medium", certainty: partial ? "unclear" : "suspected",
      title: clip(`${words.title}${partial ? PARTIAL_NOTE : ""}`, 280), location: place,
      officialEvidence: change.side === "base" ? `${change.token}（${place}）` : `基準版這一頁的可讀文字未找到 ${change.token}`,
      workingEvidence: change.side === "work" ? `${change.token}（${place}）` : `比對版這一頁的可讀文字未找到 ${change.token}`,
      suggestion: partial ? `${words.suggestion}${PARTIAL_HINT}` : words.suggestion, officialBox: change.side === "base" ? box : null, workingBox: change.side === "work" ? box : null });
  }
  // A sheet drawn again has every line somewhere else: it is compared by its content (parts, line names, values and, where
  // read, every pin), never by where its lines are (owner 2026-12-02: 「即使是整頁重畫，也不可能完全不能比…你還是要能比呀」).
  hidden += diff.regions.filter(region => !region.kind).length;
  if (others.length) {
    const sample = others.slice(0, 8).map(change => `${change.token}（只在${change.side === "base" ? "基準版" : "比對版"}）`).join("、");
    findings.push({ rank: 7, own: false, category: "label-name", priority: "low", certainty: "unclear", title: clip(`${CIRCUIT_FOR_REFERENCE}其他字不一樣 ${others.length} 個（數值、腳位名稱或備註）`, 280), location: "整頁",
      officialEvidence: clip(others.filter(change => change.side === "base").map(change => change.token).join("、") || "—", 1900),
      workingEvidence: clip(others.filter(change => change.side === "work").map(change => change.token).join("、") || "—", 1900),
      suggestion: `重畫的時候常會改寫數值、腳位名稱或備註，例如：${sample}。需要時再一個一個看。`, officialBox: null, workingBox: null });
  }
  const listed2 = (list: readonly CircuitContentChange[], side: "base" | "work") => clip(list.filter(change => change.side === side).map(change => change.token).join("、") || "—", 1900);
  if (aside.length) findings.push({ rank: 7, own: false, category: "net-name", priority: "low", certainty: "unclear", location: "整頁",
    title: clip(`${CIRCUIT_FOR_REFERENCE}${roles.diagram ? `這一頁是方塊圖、表格或說明，沒有零件的腳可以比；只有一版寫的名稱` : "只有一版寫的線名"} ${aside.length} 個（${aside.slice(0, 6).map(change => change.token).join("、")}${aside.length > 6 ? "…" : ""}）`, 280),
    officialEvidence: listed2(aside, "base"), workingEvidence: listed2(aside, "work"),
    suggestion: roles.diagram ? "這一頁兩版都沒有可以逐腳比對的零件，列出來讓你對照文字；電路接得對不對，看有零件的那幾頁。" : "線名可以和另一版不同，也可以只有一版寫。這些線上的零件腳位已經逐支比過，接到別的地方的腳會另外列出來，所以這裡不用判定。", officialBox: null, workingBox: null });
  if (elsewhere.length) findings.push({ rank: 7, own: false, category: "label-name", priority: "low", certainty: "unclear", location: "整頁",
    title: clip(`${CIRCUIT_NOT_AN_ERROR}${elsewhere.length} 顆零件兩版畫在不同頁，接線整塊板比過都一樣（${elsewhere.slice(0, 6).map(change => change.token).join("、")}${elsewhere.length > 6 ? "…" : ""}）`, 280),
    officialEvidence: clip(elsewhere.map(change => `${change.token}：${change.side === "base" ? "這一頁" : `第 ${change.pages.join("、")} 頁`}`).join("；"), 1900),
    workingEvidence: clip(elsewhere.map(change => `${change.token}：${change.side === "work" ? "這一頁" : `第 ${change.pages.join("、")} 頁`}`).join("；"), 1900),
    suggestion: "零件畫在哪一頁不影響電路。這幾顆的每一支腳在整塊板上接到的地方兩版都相同。", officialBox: null, workingBox: null });
  // Values part by part first (R3410: 2.21KΩ → 100KΩ); what no part explains stays as a count per kind of value.
  for (const finding of valueFindings(diff.valueChanges ?? [])) { counts.changed++; findings.push({ ...finding, own: true }); }
  const pads = testPointMarkFinding(diff.valueChanges ?? []);
  if (pads) findings.push({ ...pads, own: false });
  for (const finding of pairValueFindings(diff)) { counts.changed++; findings.push(finding); }
  for (const finding of valueCountFindings(diff)) { if (finding.own) counts.changed++; findings.push(finding); }
  if (aliases.length) {
    // The same part or name written another way by the other drawing or its library: listed so it can be checked, never
    // counted (2026-11-24: U4401 against U4401A / U4401B, GND against GND_1…GND_7, OE3# against ^OE3# on the real E1.S).
    const pairs = aliases.map(change => change.side === "base" ? { base: change.token, work: change.alias! } : { base: change.alias!, work: change.token });
    findings.push({ rank: 7, own: false, category: "label-name", priority: "low", certainty: "unclear", title: clip(`${CIRCUIT_NOT_AN_ERROR}寫法不一樣、其實是同一個的名字 ${aliases.length} 個（拆成幾部分畫的零件、腳位名稱的寫法）`, 280), location: "整頁",
      officialEvidence: clip(pairs.map(pair => pair.base).join("；"), 1900), workingEvidence: clip(pairs.map(pair => pair.work).join("；"), 1900),
      suggestion: `例如：${pairs.slice(0, 8).map(pair => `${pair.base} ↔ ${pair.work}`).join("、")}（左邊是基準版、右邊是比對版的寫法）。同一個零件拆成幾部分畫（A、B），或圖庫把重複的腳位加上 _1、_2、在腳位名稱前加 ^ 或 v，都是同一個東西，不算錯。`, officialBox: null, workingBox: null });
  }
  if (frames.length) {
    // The frame of a redrawn sheet (title block, company, drawer, date) differs by nature: one line, listed, never hidden.
    findings.push({ rank: 8, own: false, category: "label-name", priority: "low", certainty: "unclear", title: clip(`${CIRCUIT_NOT_AN_ERROR}標題欄或圖框的字不一樣 ${frames.length} 個（公司、作者、日期等）`, 280), location: "圖框與標題欄",
      officialEvidence: clip(frames.filter(change => change.side === "base").map(change => change.token).join("、") || "—", 1900),
      workingEvidence: clip(frames.filter(change => change.side === "work").map(change => change.token).join("、") || "—", 1900),
      suggestion: TITLE_BLOCK_NOTE, officialBox: null, workingBox: null });
  }
  if (view) {
    const pinned = pinFindings(view, diff, renamedWords, unreadAcross(cross, "base") || unreadAcross(cross, "work"));
    for (const finding of pinned.own) { counts.changed++; findings.push({ ...finding, rank: 0, own: true }); }
    for (const finding of pinned.renamed) findings.push({ ...finding, rank: 7, own: false });
  }
  for (const finding of partWordsFindings(partWords, diff, Boolean(view))) findings.push({ ...finding, rank: 7, own: false });
  findings.sort((left, right) => left.rank - right.rank);
  const listed = divideCircuitFindings(findings.map(({ rank: _rank, own: _own, ...finding }) => finding), limit);
  return { ...listed, common: 0,
    own: findings.filter(item => item.own).length, counts, ...(hidden ? { hidden } : {}), ...(decide || sparse ? {} : { wiringUnread: true }) };
}

/**
 * The differences of one page as findings a person can check, most telling first; at most `limit`. A redrawn page is
 * summarised by content (summarizeRedrawn); `cross` tells which sheets of each PDF hold every Ref Des and net name. The
 * words of every page are compared by content, never by where they sit (contentOnlyText).
 */
export const summarizeCircuitLocalDiff = (read: CircuitLocalPageDiff, common?: CircuitCommonChanges | null, limit = 40, cross?: CircuitContentIndex | null): CircuitLocalSummary =>
  // Part numbers with a tail are written as the sheet prints them (circuitPdfPartNames).
  plainCircuitNames(summarizeNamedPage(read, common, limit, cross));
function summarizeNamedPage(read: CircuitLocalPageDiff, common?: CircuitCommonChanges | null, limit = 40, cross?: CircuitContentIndex | null): CircuitLocalSummary {
  const summary = summarizeLocalPage(read, common, limit, cross);
  // Untouched where no part is called by the other drawing's number (nearly every page).
  if (!(read.netlists?.work.pins ?? []).some(pin => pin.own)) return summary;
  // Named over the whole list (a pair of findings may sit on either side of the first 40), then cut where it was.
  const all = nameCircuitRenumberedFindings(read, [...summary.findings, ...summary.additionalFindings]), shown = Math.max(summary.findings.length, Math.min(limit, all.length));
  const counted = (list: readonly CircuitLocalFinding[]) => list.filter(finding => !isCircuitReferenceFinding(finding)).length;
  // `omitted` is how many lie past the summary, counted on the list as cut here. Left as it was before the naming (which
  // adds one finding per renumbered part and joins others), the report no longer agreed with itself and was refused when
  // stored: 4 of 8 pages of two real revisions ended as 「比對失敗：結果少了該有的內容」 with all their findings lost
  // (2026-12-24).
  const findings = all.slice(0, shown), additionalFindings = all.slice(shown);
  return { ...summary, passed: undefined, own: Math.max(0, summary.own + counted(all) - counted([...summary.findings, ...summary.additionalFindings])), findings, additionalFindings, omitted: additionalFindings.length };
}
function summarizeLocalPage(read: CircuitLocalPageDiff, common?: CircuitCommonChanges | null, limit = 40, cross?: CircuitContentIndex | null): CircuitLocalSummary {
  const diff = withoutPartAttributes(read);
  // One drawing has this page as a picture (its words cannot be read): its words are not compared and nothing is listed for
  // it (owner 2026-12-02: 「你只需要直接用AI讀取內容不就好了…要不然就乾脆不要你也不用顯示」); an AI service, when chosen, reads it.
  const picture = circuitSparseSide(diff);
  const first = summarizeComparedPage(diff, common, limit, cross);
  // Lines that could not be told by their pins were not compared, alike as both readings failed: the page does not pass as
  // 內容相同 (two lines of a chip without pin numbers exchanged, 2026-12-17).
  const unread = !picture && Boolean(diff.netlists) && diff.fullPaint?.state !== "equal" && !circuitPairReadable(diff.netlists);
  const compared = unread ? { ...first, wiringUnread: true } : first, hidden = (compared.hidden ?? 0) + (diff.leftOut ?? 0) + (picture ? 1 : 0);
  const summary: CircuitLocalSummary = { ...compared, ...(hidden ? { hidden } : {}), ...(picture ? { picture } : {}) };
  // Checks of the drawing being checked that do not depend on what changed: differential pairs with a half missing, and its
  // off-page connectors followed to the sheets they name (2026-12-01); and a Ref Des more than one of its parts carries
  // (2026-12-03).
  // The shape of a power symbol is not one of them any more. From 2026-12-01 a round one on the drawing being checked was a
  // finding (the company's symbol being the black triangle); on 2026-12-04 the owner: 「電源符號我們這邊也有人用圓形，你幫我
  // 把它改成這樣子也算對」. Triangle or round, both are right, and nothing is listed. The reader still tells the two apart
  // (roundPower in the page's reading), since a symbol's name is read from it either way.
  const reading = [...readingFinding(diff), ...unnumberedPinsFinding(diff)], numbers = missingPinNumberFindings(diff, cross);
  const standard = [...duplicatePartFindings(diff, cross), ...numbers.filter(finding => !isCircuitReferenceFinding(finding)), ...reading.filter(finding => !isCircuitReferenceFinding(finding)), ...(circuitPairReadable(diff.netlists) ? pairFindings(diff, cross?.names ?? (diff.pins ? compareCircuitLineNames([diff]) : null)) : [])];
  const linked = [...sheetLinkFindings(diff, cross), ...numbers.filter(isCircuitReferenceFinding), ...reading.filter(isCircuitReferenceFinding)];
  if (!standard.length && !linked.length) return passedPage(diff, summary);
  // Listed first, whatever the reference draws there: the company standard applies to the drawing being checked.
  const own = summary.findings.filter(finding => !isCircuitReferenceFinding(finding)), references = summary.findings.filter(isCircuitReferenceFinding);
  const listed = divideCircuitFindings([...standard, ...own, ...linked, ...references], limit, [...standard.slice(0, 1), ...linked.slice(0, 1)]);
  return { ...summary, own: summary.own + standard.length, findings: listed.findings,
    additionalFindings: [...listed.additionalFindings, ...summary.additionalFindings], omitted: summary.omitted + listed.omitted };
}

/**
 * 過關 (owner 2026-12-02: 「如果他只是位置不一樣，不用顯示就當作他是過關，還有如果他只是線條不太一樣，你也不用再報」): the two pages
 * do not paint the same pixels, nothing is listed, and what differs is all of a kind that is not compared (words that only
 * changed place, lines the pins verified or a point off, construction words, specks). A sheet drawn again passes when its
 * content is the same and its pins were compared one by one; with no pins read its wiring stays open (wiringUnread). Another
 * sheet size keeps saying what could not be compared.
 */
function passedPage(diff: CircuitLocalPageDiff, summary: CircuitLocalSummary): CircuitLocalSummary {
  // A sheet drawn again never paints the same pixels: compared by content, that alone explains them.
  const byContent = Boolean(diff.redrawn && diff.contentChanges && !summary.wiringUnread);
  const explained = (summary.hidden ?? 0) > 0 || Boolean(diff.fullPaint?.nudged) || byContent;
  // Laid over each other in place, or drawn again and compared by content and by pins, or one side a picture.
  const inPlace = (diff.graphicsComparable && !diff.redrawn && !diff.sizeChanged) || byContent || Boolean(summary.picture);
  return inPlace && explained && diff.fullPaint?.state === "different" && !summary.findings.length && !summary.additionalFindings.length ? { ...summary, passed: true } : summary;
}

/**
 * A page with every difference that is only a construction word of a resistor or capacitor taken out (isCircuitPartAttribute:
 * 0402, X7R, 1%): a word like that added, removed or moved, and a label rewritten with nothing else changed (0.1uF/16V 0402
 * X7R against SCD1U16V2KX-3GP is the same 0.1 µF). Ref Des, values and not-fitted marks are compared as before.
 */
function withoutPartAttributes(diff: CircuitLocalPageDiff): CircuitLocalPageDiff {
  const words = (item?: CircuitDiffText) => item ? collapse(item.str).split(" ").filter(word => word && !isCircuitPartAttribute(word)).map(circuitLabelKey) : [];
  const onlyAttributes = (change: CircuitTextChange) => {
    // A label whose place is in question (a swap, a Ref Des split across text runs) is a placement check, always kept.
    if (change.checkPlacement) return false;
    const before = words(change.before), after = words(change.after);
    return (!before.length && !after.length) || (change.kind === "changed" && before.length > 0 && before.join(" ") === after.join(" "));
  };
  const { changes: textChanges, moved: movedText } = contentOnlyText(repairMovedWords(diff.textChanges.filter(change => !onlyAttributes(change))));
  const contentChanges = diff.contentChanges?.filter(change => !isCircuitPartAttribute(change.token));
  // A speck under about a point each way is the renderer's, not a drawing difference (nine such boxes, some half a point
  // across, on one page of the user's riser sheet in the cross-check with another AI, 2026-12-02).
  const regions = diff.regions.filter(region => Math.max(region.box.width, region.box.height) >= SPECK);
  const leftOut = diff.textChanges.filter(onlyAttributes).length + (diff.regions.length - regions.length) + ((diff.contentChanges?.length ?? 0) - (contentChanges?.length ?? 0));
  return textChanges.length === diff.textChanges.length && textChanges.every((change, index) => change === diff.textChanges[index]) && contentChanges?.length === diff.contentChanges?.length && regions.length === diff.regions.length
    ? diff : { ...diff, textChanges, regions, ...(movedText.length ? { movedText } : {}), ...(contentChanges ? { contentChanges } : {}), ...(leftOut ? { leftOut } : {}) };
}

/**
 * 文字只比內容 (owner 2026-12-02: 「文字比對你只需要比對他寫的對不對？不需要給我去比他的位置」): the words of a page are compared
 * as a bag. A string is a difference only when one drawing prints it more often than the other (a value or part written
 * another way counts as the same, circuitLabelKey); a word that moved, however far, and a rewrite that only traded places
 * with words the other drawing also prints are not differences. What stays keeps where it is, for boxing. Pin numbers
 * exchanged at the same pins and a Ref Des split across text runs are checks of their own and stay; a pin number that only
 * moved does not. `moved`: the changes left out, every one of whose strings only changed place.
 */
function contentOnlyText(changes: readonly CircuitTextChange[]): { changes: CircuitTextChange[]; moved: CircuitTextChange[] } {
  const own = (change: CircuitTextChange) => change.checkPlacement === "swap" || change.checkPlacement === "inferred-ref";
  const key = (item: CircuitDiffText) => textKey(collapse(item.str));
  // How many more times the reference prints each string than the checked drawing (negative: fewer times).
  const surplus = new Map<string, number>();
  for (const change of changes) {
    if (own(change)) continue;
    if (change.before) surplus.set(key(change.before), (surplus.get(key(change.before)) ?? 0) + 1);
    if (change.after) surplus.set(key(change.after), (surplus.get(key(change.after)) ?? 0) - 1);
  }
  // One string of the side given (+1 the reference, -1 the checked drawing) that the other side does not print as often.
  const take = (item: CircuitDiffText | undefined, side: 1 | -1) => {
    if (!item) return false;
    const at = key(item), left = surplus.get(at) ?? 0;
    if (left * side <= 0) return false;
    surplus.set(at, left - side);
    return true;
  };
  // Rewrites first: a string rewritten in place stays one rewrite when both of its strings really differ.
  const rank = (change: CircuitTextChange) => change.kind === "changed" ? 0 : change.kind === "moved" ? 2 : 1;
  const decided = new Map<CircuitTextChange, CircuitTextChange | null>();
  const moved: CircuitTextChange[] = [];
  for (const change of [...changes].sort((left, right) => rank(left) - rank(right))) {
    if (own(change)) { decided.set(change, change); continue; }
    const before = change.kind !== "moved" && take(change.before, 1), after = change.kind !== "moved" && take(change.after, -1);
    // What only changed place, of this change (its strings that the other side prints as often).
    const gone = change.before && !before ? change.before : undefined, come = change.after && !after ? change.after : undefined;
    if (gone || come) moved.push({ kind: "moved", ...(gone ? { before: gone } : {}), ...(come ? { after: come } : {}) });
    // A rewrite of which only one string differs is that string removed or added; a string kept as it was stays the same object.
    decided.set(change, before && after ? change : before ? (change.after ? { kind: "removed", before: change.before } : change) : after ? (change.before ? { kind: "added", after: change.after } : change) : null);
  }
  const kept = changes.flatMap(change => { const one = decided.get(change); return one ? [one] : []; });
  // The same words printed as one string by one drawing and as two by the other are the same content: the reference
  // prints three test pads as "TP1 PAD28-GP" in one string and the user's drawing prints the number and the part number
  // apart, which listed each pad as removed and added (E1.S, 2026-12-02). Strings only one side has are matched word by word.
  const wordsOf = (item: CircuitDiffText) => collapse(item.str).split(" ").filter(Boolean).map(word => textKey(word));
  const oneSided = kept.filter(change => !own(change) && (change.kind === "removed" || change.kind === "added"));
  const bag = (side: "before" | "after") => { const count = new Map<string, number>(); for (const change of oneSided) if (change[side]) for (const word of wordsOf(change[side]!)) count.set(word, (count.get(word) ?? 0) + 1); return count; };
  const baseWords = bag("before"), workWords = bag("after"), shared = new Map<string, number>();
  for (const [word, count] of baseWords) { const both = Math.min(count, workWords.get(word) ?? 0); if (both > 0) shared.set(word, both); }
  if (!shared.size) return { changes: kept, moved };
  const same = new Set<CircuitTextChange>();
  for (const side of ["before", "after"] as const) {
    const left = new Map(shared);
    // Strings of several words first: they are the ones the other side prints apart.
    for (const change of oneSided.filter(item => item[side]).sort((a, b) => wordsOf(b[side]!).length - wordsOf(a[side]!).length)) {
      const words = wordsOf(change[side]!), need = new Map<string, number>();
      for (const word of words) need.set(word, (need.get(word) ?? 0) + 1);
      if (![...need].every(([word, count]) => (left.get(word) ?? 0) >= count)) continue;
      for (const [word, count] of need) left.set(word, left.get(word)! - count);
      same.add(change);
    }
  }
  for (const change of same) moved.push({ kind: "moved", ...(change.before ? { before: change.before } : {}), ...(change.after ? { after: change.after } : {}) });
  return { changes: kept.filter(change => !same.has(change)), moved };
}
/** A drawing difference smaller than this each way (a fraction of the page, about a point) is not listed. */
const SPECK = 0.0015;

/**
 * The off-page name a sheet number is printed beside, on one baseline (as readOffPage finds them): 「4」 left of
 * CON_…_OUT on the user's riser sheet. Null for any other text.
 */
function sheetNumberOf(diff: CircuitLocalPageDiff, side: "base" | "work", item?: CircuitDiffText) {
  if (!item || !/^\d{1,3}(?:,\d{1,3})*$/.test(collapse(item.str))) return null;
  const bottom = item.y + item.height;
  return (diff.netlists?.[side].offPage ?? []).find(entry => Math.abs(entry.box.y + entry.box.height - bottom) <= Math.max(item.height, entry.box.height) * 0.6
    && Math.max(entry.box.x - (item.x + item.width), item.x - (entry.box.x + entry.box.width)) <= 0.05)?.name ?? null;
}
/** How far from a pin a number may sit and still be that pin's number (a fraction of the page: about 8 points). */
const PIN_NUMBER_REACH = 0.012;
/**
 * A number rewritten in place that is a sheet number: printed beside an off-page name, or (where the reader found no such
 * name, as on the user's riser sheet) far from every pin of both drawings, which a pin number never is. With the name
 * when known. Undefined for anything else; never without both drawings' pins.
 */
function sheetNumberChange(diff: CircuitLocalPageDiff, change: CircuitTextChange): { name: string; old: boolean } | undefined {
  if (change.checkPlacement || !diff.netlists) return undefined;
  // Printed by one drawing only: the user's newer export prints after each off-page name the sheets it is on (57,59,109),
  // the older one none (560 lines on one sheet, 2026-12-17). A list of sheets, or one number beside an off-page name.
  if (change.kind === "added" || change.kind === "removed") {
    const item = (change.after ?? change.before)!, side = change.after ? "work" as const : "base" as const, name = sheetNumberOf(diff, side, item);
    return name || /^\d{1,3}(?:,\d{1,3})+$/.test(collapse(item.str)) ? { name: name ?? "", old: false } : undefined;
  }
  if (change.kind !== "changed") return undefined;
  const named = sheetNumberOf(diff, "base", change.before) && sheetNumberOf(diff, "work", change.after);
  if (named) return { name: named, old: true };
  const number = (item?: CircuitDiffText) => Boolean(item) && /^\d{1,3}(?:,\d{1,3})*$/.test(collapse(item!.str));
  // On one line; sideways a little, as a number printed before a name that got longer moves with it.
  if (!number(change.before) || !number(change.after) || Math.abs(change.after!.y - change.before!.y) > SAME || Math.abs(change.after!.x - change.before!.x) > 0.03) return undefined;
  const pinNear = (side: "base" | "work", item: CircuitDiffText) => { const middle = center(item); return (diff.netlists![side].pins ?? []).find(pin => Math.max(pin.box.x - middle.x, middle.x - (pin.box.x + pin.box.width), 0) <= PIN_NUMBER_REACH && Math.max(pin.box.y - middle.y, middle.y - (pin.box.y + pin.box.height), 0) <= PIN_NUMBER_REACH); };
  if (pinNear("work", change.after!) || pinNear("base", change.after!)) return undefined;
  const oldPin = pinNear("base", change.before!);
  if (!oldPin) return { name: "", old: true };
  // The old number was a pin number of a part the checked drawing no longer has (listed by that part): only the new sheet number is said.
  return (diff.netlists.work.pins ?? []).some(pin => pin.ref === oldPin.ref) ? undefined : { name: "", old: false };
}
/**
 * The sheet numbers beside off-page names that changed, as one reference line for the page with each name (cross-check
 * with another AI, 2026-12-02: thirteen 「3 → 8」 lines, and six to check on a page whose pins could not be read). Where a
 * name leads is checked by N5 on the sheet it names; a renamed name stays its own finding.
 */
function sheetNumbersFinding(changes: ReadonlyArray<{ change: CircuitTextChange; name: string; old: boolean }>): (CircuitLocalFinding & { rank: number }) | null {
  if (!changes.length) return null;
  const said = changes.map(({ change, name, old }) => `${name ? `${name}：` : ""}${!change.after ? "少了 " : old ? `${collapse(change.before!.str)} → ` : "新的 "}${collapse((change.after ?? change.before)!.str)}`);
  const before = changes.filter(({ change }) => change.before), after = changes.filter(({ change }) => change.after);
  return { rank: 6, category: "net-name", priority: "low", certainty: "unclear", location: "跨頁符號",
    title: clip(`${CIRCUIT_FOR_REFERENCE}${changes.length} 個跨頁符號旁的頁碼改了（${said.slice(0, 4).join("、")}${said.length > 4 ? "…" : ""}）`, 280),
    officialEvidence: clip(before.map(({ change }) => `${collapse(change.before!.str)}（${describeCircuitDiffPlace(change.before!)}）`).join("、") || "基準版這些跨頁符號旁沒有印頁碼", 1900),
    workingEvidence: clip(said.join("、"), 1900),
    suggestion: "跨頁符號旁的頁碼是說這條線接到第幾頁。頁碼改了不是這一頁的接線改了；那一頁找不找得到同一個線名，由跨頁符號的檢查（N5）在那一頁看。",
    officialBox: before.length ? boundsOf(before.map(({ change }) => itemBox(change.before!))) : null, workingBox: after.length ? boundsOf(after.map(({ change }) => itemBox(change.after!))) : null };
}
/** Several plain words with no Ref Des, line name or value in them: a caption or note printed on the sheet. */
const noteWords = (item?: CircuitDiffText) => {
  if (!item) return false;
  const words = collapse(item.str).split(" ").filter(Boolean);
  return words.length >= 2 && words.every(word => { const name = circuitNameKey(word); return (!name || name.type === "other") && !isValueKey(circuitLabelKey(word)); });
};
/**
 * One part or line name gone from (or new in) two places of the page, a test point's number and its wire label: one
 * finding, the one that says where else it was looked for, the other place added to its evidence (cross-check with another
 * AI, 2026-12-02: TP62 listed twice). Two plain ones of one name become one as well.
 */
function mergeOneSideNames<T extends CircuitLocalFinding>(findings: T[], counts: { removed: number; added: number }): T[] {
  const key = (finding: T) => {
    const plain = /^比對版(少|多)了：([^（\s]+)(?:（[^）]*）)?$/.exec(finding.title);
    if (plain && circuitNameKey(plain[2]) && circuitNameKey(plain[2])!.type !== "other") return { id: `${plain[1] === "少" ? "base" : "work"}:${plain[2]}`, plain: true, side: plain[1] === "少" ? "base" : "work" };
    const searched = /^本頁只在(基準版|比對版)讀到的(?:零件編號|線路名稱)：([^（\s]+)/.exec(finding.title);
    return searched ? { id: `${searched[1] === "基準版" ? "base" : "work"}:${searched[2]}`, plain: false, side: searched[1] === "基準版" ? "base" : "work" } : null;
  };
  const groups = new Map<string, T[]>();
  for (const finding of findings) { const id = key(finding)?.id; if (id) groups.set(id, [...(groups.get(id) ?? []), finding]); }
  const dropped = new Set<T>(), replaced = new Map<T, T>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = list.find(finding => !key(finding)!.plain) ?? list[0], side = key(keep)!.side;
    const others = list.filter(finding => finding !== keep);
    const field = side === "base" ? "officialEvidence" : "workingEvidence";
    replaced.set(keep, { ...keep, [field]: clip(`${keep[field]}；同一個名字另一處：${others.map(finding => finding.location).join("、")}`, 1900) });
    for (const finding of others) { dropped.add(finding); if (key(finding)!.plain) counts[side === "base" ? "removed" : "added"] = Math.max(0, counts[side === "base" ? "removed" : "added"] - 1); }
  }
  return findings.filter(finding => !dropped.has(finding)).map(finding => replaced.get(finding) ?? finding);
}

/**
 * A word the page both loses and gains is a word that moved, however far (cross-check with another AI on the user's riser
 * sheet, 2026-12-02): a test point's wire label carried 15 % across the sheet was read as gone, its old place paired with a
 * sheet number that happened to be there («TP61 → 8») and its new place listed as a new part on a page that still has it.
 * Such words are paired as moved; the words their old partners leave are paired again with each other when close (a line
 * renamed in place), else listed alone. Placement checks stay as they are.
 */
function repairMovedWords(changes: readonly CircuitTextChange[]): CircuitTextChange[] {
  type Atom = { item: CircuitDiffText; side: "before" | "after"; from: CircuitTextChange; taken?: boolean };
  const atoms: Atom[] = [];
  for (const change of changes) {
    if (change.checkPlacement || change.kind === "moved") continue;
    if (change.before) atoms.push({ item: change.before, side: "before", from: change });
    if (change.after) atoms.push({ item: change.after, side: "after", from: change });
  }
  const text = (atom: Atom) => collapse(atom.item.str);
  const gone = atoms.filter(atom => atom.side === "before"), come = atoms.filter(atom => atom.side === "after");
  // Only names (a Ref Des or a line name): a lone number or common word may well appear twice for other reasons.
  const named = (atom: Atom) => { const words = text(atom).split(" "); return words.length === 1 && Boolean(circuitNameKey(words[0])) && circuitNameKey(words[0])!.type !== "other"; };
  const pairs = gone.flatMap(left => come.filter(right => text(right) === text(left) && named(left)).map(right => ({ left, right, d: Math.hypot(right.item.x - left.item.x, right.item.y - left.item.y) }))).sort((a, b) => a.d - b.d);
  const moved: CircuitTextChange[] = [];
  for (const { left, right } of pairs) { if (left.taken || right.taken) continue; left.taken = right.taken = true; moved.push({ kind: "moved", before: left.item, after: right.item }); }
  // A name never turns into a bare number (a pin or sheet number): such a pair was two strings that happened to be close.
  const number = (atom: Atom) => /^\d{1,3}(?:,\d{1,3})*$/.test(text(atom));
  // What a string is. A Ref Des never turns into a line name either (a test point's label replaced by an off-page line's
  // name: two facts, the part gone and the line new; cross-check with another AI, 2026-12-02).
  const kind = (atom: Atom) => number(atom) ? "number" : named(atom) ? circuitNameKey(text(atom))!.type : "other";
  const mixed = new Set(changes.filter(change => change.kind === "changed" && !change.checkPlacement).filter(change => {
    const [before, after] = [atoms.find(atom => atom.from === change && atom.side === "before"), atoms.find(atom => atom.from === change && atom.side === "after")];
    return before && after && kind(before) !== kind(after) && kind(before) !== "other" && kind(after) !== "other";
  }));
  if (!moved.length && !mixed.size) return [...changes];
  const touched = new Set([...atoms.filter(atom => atom.taken).map(atom => atom.from), ...mixed]);
  const kept = changes.filter(change => !touched.has(change));
  // What is left: a rewritten pair again when close and alike (a name with a name, a number with a number), else alone.
  const left = atoms.filter(atom => !atom.taken && touched.has(atom.from) && atom.side === "before"), right = atoms.filter(atom => !atom.taken && touched.has(atom.from) && atom.side === "after");
  const near = left.flatMap(a => right.filter(b => kind(a) === kind(b)).map(b => ({ a, b, d: Math.hypot(b.item.x - a.item.x, b.item.y - a.item.y) }))).filter(pair => pair.d <= PAIR).sort((x, y) => x.d - y.d);
  const rest: CircuitTextChange[] = [];
  for (const { a, b } of near) {
    if (a.taken || b.taken) continue;
    a.taken = b.taken = true;
    // The same string again: it moved, or (in the same place) it never changed.
    if (text(a) === text(b)) { if (Math.hypot(b.item.x - a.item.x, b.item.y - a.item.y) > SAME) rest.push({ kind: "moved", before: a.item, after: b.item }); }
    else rest.push({ kind: "changed", before: a.item, after: b.item });
  }
  for (const atom of [...left, ...right]) if (!atom.taken) rest.push(atom.side === "before" ? { kind: "removed", before: atom.item } : { kind: "added", after: atom.item });
  return [...kept, ...moved, ...rest];
}

/**
 * 判讀有問題 (owner 2026-12-01: 「某一頁讀出來的品質不夠好（例如很多零件找不到編號）直接飆出來寫說判讀有問題」): a page whose
 * drawing could not be read well enough says so plainly, with why, instead of being compared by guesses. A page whose two
 * versions paint the same pixels needs no reading.
 */
function readingFinding(diff: CircuitLocalPageDiff): CircuitLocalFinding[] {
  const samePaint = diff.fullPaint?.state === "equal" && !diff.textChanges.length && !diff.regions.length && !diff.contentChanges?.length;
  if (samePaint) return [];
  const failed = ["這一頁的圖讀不出來"], one = diff.oneSide;
  const problems = diff.readFailed ? { base: one?.side === "base" ? circuitReadingProblems(one.netlist) : failed, work: one?.side === "work" ? circuitReadingProblems(one.netlist) : failed }
    : diff.netlists ? { base: circuitReadingProblems(diff.netlists.base), work: circuitReadingProblems(diff.netlists.work) } : null;
  if (!problems || (!problems.base.length && !problems.work.length)) return [];
  const said = (list: string[]) => list.length ? list.join("、") : "讀得到";
  // Both drawings read just as incompletely (a connector's routing sheet, a sheet of mounting holes: the same numbers no
  // part takes, in both): that is how the sheet is drawn, not a difference between the two, so it is said for reference and
  // the page is not one to judge (sixteen such pages showed as 需要判斷 on the user's E1.S board, 2026-12-02).
  if (!diff.readFailed && problems.base.length && problems.base.join("、") === problems.work.join("、")) return [{ category: "connectivity", priority: "low", certainty: "unclear", location: "整頁",
    title: clip(`${CIRCUIT_FOR_REFERENCE}兩版這一頁都一樣讀不出零件腳位（${said(problems.base)}），接線沒有用腳位比`, 280),
    officialEvidence: clip(`基準版：${said(problems.base)}。`, 1900), workingEvidence: clip(`比對版：${said(problems.work)}。`, 1900),
    suggestion: "兩版在這一頁讀不到的地方一樣多，是這一頁的畫法（例如連接器的走線示意、螺絲孔），不是兩版的差異。零件編號、線名與數值照樣比過；接線沒有用腳位逐支比。",
    officialBox: null, workingBox: null }];
  return [{ category: "connectivity", priority: "high", certainty: "unclear", location: "整頁",
    title: clip(`判讀有問題：${[problems.base.length ? `基準版${said(problems.base)}` : "", problems.work.length ? `比對版${said(problems.work)}` : ""].filter(Boolean).join("；")}`, 280),
    officialEvidence: clip(`基準版：${said(problems.base)}。`, 1900), workingEvidence: clip(`比對版：${said(problems.work)}。`, 1900),
    suggestion: "這一頁的圖讀得不夠完整，所以沒有用零件腳位比對接線，只比了文字和圖形。請人工核對這一頁的接線。",
    officialBox: null, workingBox: null }];
}

/** The parts with pins whose number was not read: nothing says where those pins go, so they are named. One line a page. */
function unnumberedPinsFinding(diff: CircuitLocalPageDiff): CircuitLocalFinding[] {
  if (!diff.netlists || diff.fullPaint?.state === "equal" || !circuitPairReadable(diff.netlists)) return [];
  const missing = (side: "base" | "work") => {
    const netlist = diff.netlists![side], read = new Map<string, number>();
    for (const pin of netlist.pins ?? []) { const key = `${pin.own ?? pin.ref}#${pin.copy ?? 0}`; read.set(key, (read.get(key) ?? 0) + 1); }
    return (netlist.drawn ?? []).flatMap(part => { const gone = part.pins - (read.get(`${part.own ?? part.ref}#${part.copy ?? 0}`) ?? 0); return part.pins >= 2 && gone > 0 ? [{ ref: part.own ?? part.ref, gone, box: part.box }] : []; });
  };
  const base = missing("base"), work = missing("work"), refs = [...new Set([...work, ...base].map(part => part.ref))];
  if (!refs.length) return [];
  const said = (list: typeof base) => list.map(part => `${part.ref}（${part.gone} 支）`).join("、") || "都讀到了";
  return [{ category: "connectivity", priority: "low", certainty: "unclear", location: describeCircuitDiffPlace((work[0] ?? base[0]).box),
    title: clip(`${CIRCUIT_FOR_REFERENCE}${refs.length} 顆零件有腳沒讀到腳號，這些腳的接線沒有比：${refs.slice(0, 8).join("、")}${refs.length > 8 ? " 等" : ""}`, 280),
    officialEvidence: clip(`基準版沒讀到腳號的：${said(base)}。`, 1900), workingEvidence: clip(`比對版沒讀到腳號的：${said(work)}。`, 1900),
    suggestion: "腳旁邊沒有印腳號，或印得太遠，程式分不出是第幾腳。這幾顆其他的腳照樣比過；這幾支腳請看一次接線。",
    officialBox: base[0]?.box ?? null, workingBox: work[0]?.box ?? null }];
}

/**
 * Differential pairs (PCIe, USB, clocks; owner 2026-12-01: 「你的 PCIE 或者是 SPI 之類的，你也要能夠做基本的檢查」): a line of a
 * pair the reference draws together on this sheet needs its other half somewhere in the checked drawing.
 */
function pairFindings(diff: CircuitLocalPageDiff, names: CircuitLineNames | null): CircuitLocalFinding[] {
  const base = diff.netlists?.base, work = diff.netlists?.work;
  if (!base || !work || !names) return [];
  const onBase = new Set(base.names.flatMap(entry => entry.names)), workAll = new Set(names.vocabulary.work), baseAll = new Set(names.vocabulary.base);
  const findings: CircuitLocalFinding[] = [], seen = new Set<string>();
  for (const entry of work.names) for (const name of entry.names) {
    const partners = circuitPairPartners(name);
    if (!partners.length || seen.has(name) || partners.some(partner => workAll.has(partner))) continue;
    // The reference's line for it: the same name, or the name it was plainly renamed from, drawn here with its other half.
    // (the line the pins pair it with on this page counts too, proven or not: it says which reference line it stands for)
    const local = diff.pins?.pairs.find(pair => pair.work.includes(name))?.base.find(other => circuitPairPartners(other).length);
    const counterpart = baseAll.has(name) ? name : local ?? names.renamed.work[name]?.split("／").find(other => circuitPairPartners(other).length);
    const half = counterpart && onBase.has(counterpart) ? circuitPairPartners(counterpart).find(other => onBase.has(other)) : undefined;
    if (!counterpart || !half) continue;
    // The other half drawn under another name, or none: its pins are joined the same way in the checked drawing, so the
    // line is there (renamed lines are listed on their own; ChatGPT review, 2026-12-02).
    // Every pin of that half the checked drawing has must agree and sit on one line apart from this one: two pins drawn
    // but cut apart do not make the half (ChatGPT review 2026-12-02).
    const halfNet = base.names.find(item => item.names.includes(half))?.net;
    const key = (item: { ref: string; pin: string }) => `${item.ref}.${item.pin}`;
    const differing = new Set((diff.pins?.differences ?? []).map(key)), workNet = new Map(work.pins.map(item => [key(item), item.net]));
    // Pieces of one line drawn apart under one name are one line; a resistor numbered the other way round says nothing
    // about which line its pin 1 is on (the comparison turned it), so the half's other pins decide (ChatGPT review 2026-12-02).
    // Joined through any shared name, however many pieces (X, Y and X/Y are one line: ChatGPT review 2026-12-02), on both sides.
    const joinedByName = (list: ReadonlyArray<{ net: number; names: string[] }>) => {
      const parent = new Map<number, number>(), firstNamed = new Map<string, number>();
      const find = (net: number): number => { let at = net; while (parent.has(at) && parent.get(at) !== at) at = parent.get(at)!; return at; };
      for (const item of list) for (const named of item.names) { const first = firstNamed.get(named); if (first === undefined) firstNamed.set(named, item.net); else { const a = find(first), b = find(item.net); if (a !== b) parent.set(b, a); } }
      return (net: number | undefined) => net === undefined ? -1 : find(net);
    };
    const lineOf = joinedByName(work.names), baseLineOf = joinedByName(base.names);
    const halfPins = halfNet === undefined ? [] : base.pins.filter(item => baseLineOf(item.net) === baseLineOf(halfNet) && workNet.has(key(item)));
    const fixedPins = halfPins.filter(item => !circuitEitherWay(item.ref));
    const halfNets = new Set((fixedPins.length ? fixedPins : halfPins).map(item => lineOf(workNet.get(key(item)))));
    if (halfPins.length && !halfPins.some(item => differing.has(key(item))) && halfNets.size === 1 && !halfNets.has(lineOf(entry.net))) continue;
    seen.add(name);
    const pin = work.pins.find(item => item.net === entry.net);
    findings.push({ category: "connectivity", priority: "high", certainty: "suspected",
      title: clip(`差動對少一條：比對版有 ${name}，找不到 ${partners.join(" 或 ")}`, 280), location: pin ? describeCircuitDiffPlace(pin.box) : "這一頁",
      officialEvidence: clip(`基準版這一頁 ${counterpart} 和 ${half} 是一對，兩條都有。`, 1900),
      workingEvidence: clip(`比對版有 ${name}，但比對過的每一頁都沒有讀到 ${partners.join(" 或 ")}。`, 1900),
      suggestion: "差動對（PCIe、USB、時脈等）要兩條一起畫。請確認另一條有沒有漏畫，或名字打錯。", officialBox: null, workingBox: pin?.box ?? null });
  }
  return findings;
}

/**
 * 跨頁符號 (owner 2026-12-01: 「跨頁符號他如果對應的那個頁面有問題你也要查得出來」): this sheet's off-page connectors followed to
 * the sheets they name (checkCircuitSheetLinks). Listed here for reference; what is wrong is counted on the sheet it is on.
 */
function sheetLinkFindings(diff: CircuitLocalPageDiff, cross?: CircuitContentIndex | null): CircuitLocalFinding[] {
  const page = diff.netlists?.work.page ?? diff.pages?.work;
  const notes = (cross?.links ?? []).filter(note => note.page === page);
  const shared = { category: "connectivity" as const, priority: "medium" as const, certainty: "suspected" as const, officialEvidence: "這一項看的是比對版自己的跨頁符號，連到的那一頁也一起檢查。", officialBox: null };
  const one = (note: (typeof notes)[number]): CircuitLocalFinding => ({ ...shared, location: describeCircuitDiffPlace(note.box),
    ...(note.kind === "missing" ? {
      title: clip(`${CIRCUIT_FOR_REFERENCE}跨頁符號 ${note.name} 寫著接到第 ${note.other} 頁，但第 ${note.other} 頁找不到 ${note.name}`, 280),
      workingEvidence: clip(`第 ${page} 頁的跨頁符號 ${note.name} 標示接到第 ${note.other} 頁；第 ${note.other} 頁上沒有讀到這個線名。`, 1900),
      suggestion: `請打開第 ${note.other} 頁，看 ${note.name} 有沒有畫、名字有沒有打錯；或跨頁符號旁的頁碼要更新。`,
    } : {
      title: clip(`${CIRCUIT_FOR_REFERENCE}跨頁線 ${note.name} 接到的第 ${note.other} 頁有問題：${note.problems[0]}${note.problems.length > 1 ? ` 等 ${note.problems.length} 項` : ""}`, 280),
      workingEvidence: clip(`這一頁的 ${note.name} 經過跨頁符號接到第 ${note.other} 頁；第 ${note.other} 頁上這條線：${note.problems.join("；")}。`, 1900),
      suggestion: `問題在第 ${note.other} 頁（那一頁會列出來），這一頁的 ${note.name} 也接在同一條線上，請兩頁一起看。`,
    }),
    workingBox: note.box });
  // One line for each kind on a page: a sheet of off-page connectors made a line for every one of them (146 such lines over
  // the user's 56 E1.S sheets, 22 on one, 2026-12-02). They are for reference and point at other sheets, so no box each.
  const many = (kind: "missing" | "problem", list: typeof notes): CircuitLocalFinding => {
    const sample = list.slice(0, 6).map(note => kind === "missing" ? `${note.name}→第 ${note.other} 頁` : `${note.name}→第 ${note.other} 頁：${note.problems[0]}`).join("、");
    const rest = list.length > 6 ? ` 等 ${list.length} 個` : "";
    return { ...shared, location: "整頁", workingBox: null,
      title: clip(kind === "missing" ? `${CIRCUIT_FOR_REFERENCE}跨頁符號 ${list.length} 個寫的頁碼，在那一頁找不到同名的線（${sample}${rest}）` : `${CIRCUIT_FOR_REFERENCE}跨頁線 ${list.length} 條接到的頁有問題（${sample}${rest}）`, 280),
      workingEvidence: clip(list.map(note => kind === "missing" ? `${note.name}：標示接到第 ${note.other} 頁，那一頁沒有讀到這個線名` : `${note.name}：第 ${note.other} 頁上這條線 ${note.problems.join("；")}`).join("。"), 1900),
      suggestion: kind === "missing" ? "兩版的頁序不同，或跨頁符號旁的頁碼還沒更新時會出現。需要時打開那幾頁，看線名有沒有畫、名字有沒有打錯。" : "問題在連到的那幾頁（那幾頁會各自列出來），這一頁的線接在同一條線上，請一起看。" };
  };
  return (["missing", "problem"] as const).flatMap(kind => { const list = notes.filter(note => note.kind === kind); return list.length > 1 ? [many(kind, list)] : list.map(one); });
}

/** The resistors and capacitors of a sheet read with their two pins (two parts under one number are two). */
function passivePins(netlist: CircuitPageNetlist): Array<[string, CircuitPinRead[]]> {
  const parts = new Map<string, CircuitPinRead[]>();
  for (const pin of netlist.pins ?? []) if (/^P?[RC]\d/.test(pin.own ?? pin.ref)) { const key = `${pin.own ?? pin.ref}#${pin.copy ?? 0}`, list = parts.get(key); if (list) list.push(pin); else parts.set(key, [pin]); }
  return [...parts].filter(([, pins]) => pins.length === 2);
}
/**
 * 電阻、電容的第 1、2 腳 (owner 2026-12-17: 「電阻電容一定有1.2腳，沒有顯示就是拉錯來源，要報出錯」): every resistor and capacitor of
 * the company's library prints 1 and 2 by its pins. One without them in the drawing being checked came from another
 * library or was pasted from the reference (fourteen of the 6,591 on the user's CPU module, thirteen of them on one
 * sheet). One finding per part, boxed; a 1 or a 2 standing by that went to no pin leaves it to judge, and so does a sheet
 * where four in five have none (exported without pin numbers, or the reference's own sheet): said once there. Whether the
 * reference prints them is its own affair: one line for reference, and only where it prints most of them.
 */
function missingPinNumberFindings(diff: CircuitLocalPageDiff, cross?: CircuitContentIndex | null): CircuitLocalFinding[] {
  const read = (side: "base" | "work") => {
    const netlist = circuitSideNetlist(diff, side);
    if (!netlist) return null;
    const whole = passivePins(netlist), missing = whole.filter(([, pins]) => pins.some(pin => pin.guessed))
      .map(([key, pins]) => ({ ref: key.split("#")[0], pins, near: pins.some(pin => pin.numberNear), box: pad(boundsOf(pins.map(pin => pin.box))!, 0.006) }))
      .sort((left, right) => left.ref.localeCompare(right.ref, undefined, { numeric: true }));
    return { total: whole.length, missing };
  };
  const work = read("work"), base = read("base"), found: CircuitLocalFinding[] = [];
  // Over the whole drawing: one that prints them nowhere is drawn that way (the reference checked against its next
  // version: every one of its 6,596), and one that prints them elsewhere leaves a sheet without any in no doubt.
  const habit = cross?.unnumbered?.work ?? null;
  if (work?.missing.length && habit !== null && habit > 0.8) {
    found.push({ category: "label-name", priority: "low", certainty: "unclear", location: "整頁", title: `${CIRCUIT_FOR_REFERENCE}比對版整份圖的電阻、電容都不印第 1、2 腳，這一頁沒有逐顆檢查`,
      officialEvidence: "這一項只看比對版。", workingEvidence: `比對版這次讀到的電阻、電容有 ${Math.round(habit * 100)}% 沒有印腳號。`,
      suggestion: "自己公司的圖應該要有：請確認匯出 PDF 的設定有沒有關掉腳號，重新匯出再比對一次。比對的是官方的圖就不用處理。", officialBox: null, workingBox: null });
    work.missing.length = 0;
  }
  const reference = (ref: string) => {
    const pins = (diff.netlists?.base.pins ?? []).filter(pin => pin.ref === ref);
    return { box: pins.length ? pad(boundsOf(pins.map(pin => pin.box))!, 0.006) : null, text: pins.length ? `基準版這一頁有 ${ref}（基準版的圖${pins.some(pin => pin.guessed) ? "不印" : "有印"}電阻電容的腳號，這一項只看比對版）。` : `基準版這一頁沒有讀到 ${ref}（這一項只看比對版）。` };
  };
  const FIX = "公司零件庫的電阻、電容都有第 1、2 腳。沒有的話，多半是從別的零件庫拉進來，或是從官方的圖貼過來的。請刪掉這顆，改放公司零件庫的零件，再補上位號、數值與接線。";
  if (work?.missing.length && (work.total >= 8 && work.missing.length >= work.total * 0.8 || habit === null && work.missing.length === work.total)) {
    const first = work.missing[0];
    found.push({ category: "label-name", priority: habit === null ? "medium" : "high", certainty: habit === null ? "unclear" : "suspected", location: describeCircuitDiffPlace(first.box),
      title: clip(`這一頁 ${work.missing.length} 顆電阻、電容都沒有第 1、2 腳：${work.missing.slice(0, 8).map(part => part.ref).join("、")}${work.missing.length > 8 ? " 等" : ""}`, 280),
      officialEvidence: "這一項只看比對版。", workingEvidence: clip(`比對版這一頁讀到 ${work.total} 顆兩腳的電阻、電容，${work.missing.length} 顆旁邊沒有印腳號：${work.missing.map(part => part.ref).join("、")}。`, 1900),
      suggestion: `${habit === null ? "這一頁的電阻電容都沒有，可能是匯出 PDF 時關掉了腳號，或這一頁還是官方的圖。先確認匯出設定；設定沒錯就是零件來源不對。" : "這份圖其他頁的電阻電容都有腳號，只有這一頁沒有：這一頁的零件來源不對，或還是官方的圖。"}${FIX}`, officialBox: null, workingBox: first.box });
  } else for (const part of work?.missing ?? []) {
    const numbers = part.pins.filter(pin => !pin.guessed).map(pin => pin.pin), official = reference(part.pins[0].ref);
    const what = numbers.length ? `只有第 ${numbers[0]} 腳，沒有第 ${numbers[0] === "1" ? "2" : "1"} 腳` : "沒有第 1、2 腳";
    found.push({ category: "label-name", priority: part.near ? "medium" : "high", certainty: part.near ? "unclear" : "suspected", location: describeCircuitDiffPlace(part.box),
      title: part.near ? `${part.ref} ${what}（旁邊有腳號，但離得太遠，不確定是不是它的）` : `${part.ref} ${what}，可能拉錯零件來源`,
      officialEvidence: official.text, workingEvidence: numbers.length ? `比對版的 ${part.ref} 只有一支腳旁邊印了腳號（${numbers[0]}），另一支沒有。` : `比對版的 ${part.ref} 兩支腳旁邊都沒有印腳號。`,
      suggestion: part.near ? `請放大看 ${part.ref} 兩支腳旁邊有沒有印 1 和 2：有就判定「只是資訊」。沒有的話：${FIX}` : FIX, officialBox: official.box, workingBox: part.box });
  }
  if (base?.missing.length && base.missing.length < base.total * 0.5) {
    const first = base.missing[0];
    found.push({ category: "label-name", priority: "low", certainty: "unclear", location: describeCircuitDiffPlace(first.box),
      title: clip(`${CIRCUIT_FOR_REFERENCE}基準版有 ${base.missing.length} 顆電阻、電容沒有印第 1、2 腳：${base.missing.slice(0, 8).map(part => part.ref).join("、")}${base.missing.length > 8 ? " 等" : ""}`, 280),
      officialEvidence: clip(`基準版這一頁讀到 ${base.total} 顆兩腳的電阻、電容，這幾顆旁邊沒有印腳號：${base.missing.map(part => part.ref).join("、")}。`, 1900), workingEvidence: "這一項只看基準版。",
      suggestion: "官方版本的畫法，不用改。列出來是因為同一頁其他的電阻電容都有印。", officialBox: first.box, workingBox: null });
  }
  return found;
}

/**
 * 位號重複 (owner 2026-12-03: 「為什麼他會有重複的名稱，但是你抓不到這個是嚴重問題必須處理」; 「兩個零件都是用同一個location」): a Ref
 * Des more than one part of a drawing carries, whatever the other drawing draws there. Before, the first part read stood
 * for all of them, the others were dropped without a word, and four test points all numbered TP1 on a sheet of the user's
 * own riser board passed. On each page that has one of the parts: one finding per part, each boxed where it is, so the
 * drawing shows them all (parts close enough for one box are one finding); a page with more than eight such Ref Des says
 * them in one. In the drawing being checked it is to fix at once, whether or not the reference draws the same (two parts
 * of one number make no netlist either way); in the reference alone it is to judge.
 */
function duplicatePartFindings(diff: CircuitLocalPageDiff, cross?: CircuitContentIndex | null): CircuitLocalFinding[] {
  const sides = (["base", "work"] as const).map(side => {
    const netlist = circuitSideNetlist(diff, side);
    // A batch knows every page of each PDF; a page compared alone knows itself.
    const all = netlist ? cross?.duplicates?.[side] ?? findCircuitDuplicateParts([netlist]) : [];
    return { side, netlist, found: new Map(all.filter(part => part.copies.some(copy => copy.page === netlist!.page)).map(part => [part.ref, part])) };
  });
  const [base, work] = sides, refs = [...new Set([...work.found.keys(), ...base.found.keys()])];
  if (!refs.length) return [];
  const nameOf = (side: "base" | "work") => side === "base" ? "基準版" : "比對版";
  const pinsOf = (copy: CircuitDuplicatePart["copies"][number]) => copy.pins.length ? `腳 ${copy.pins.slice(0, 6).join("、")}${copy.pins.length > 6 ? ` 等 ${copy.pins.length} 支` : ""}` : `${copy.drawn} 支腳，沒有讀到腳號`;
  const here = (entry: (typeof sides)[number], part: CircuitDuplicatePart) => part.copies.filter(copy => copy.page === entry.netlist!.page);
  const pagesOf = (part: CircuitDuplicatePart) => [...new Set(part.copies.map(copy => copy.page))].sort((a, b) => a - b);
  // A box takes in the part and the number printed by it. Parts near one another share one box; otherwise each has its own.
  const near = (boxes: readonly CircuitCropRect[]) => { const bounds = boundsOf(boxes); return Boolean(bounds && bounds.width <= PIN_BOX_MAX && bounds.height <= PIN_BOX_MAX); };
  const boxOf = (boxes: readonly CircuitCropRect[], at = 0) => { const bounds = boundsOf(boxes); return bounds && (near(boxes) ? pad(bounds, 0.01) : pad(boxes[Math.min(at, boxes.length - 1)], 0.01)); };
  const evidence = (entry: (typeof sides)[number], ref: string) => {
    const name = nameOf(entry.side), part = entry.found.get(ref);
    if (!entry.netlist) return `${name}這一頁沒有讀到零件腳位，無法確認。`;
    if (part) return `${name}有 ${part.copies.length} 顆零件都標成 ${ref}：${part.copies.map(copy => `第 ${copy.page} 頁${describeCircuitDiffPlace(copy.box)}（${pinsOf(copy)}）`).join("；")}。`;
    const own = (entry.netlist.drawn ?? []).filter(drawn => drawn.ref === ref);
    return own.length ? `${name}這一頁的 ${ref} 沒有重複（${describeCircuitDiffPlace(own[0].box)}）。` : `${name}這一頁沒有 ${ref}。`;
  };
  const sideBox = (entry: (typeof sides)[number], ref: string, at = 0) => {
    const part = entry.found.get(ref);
    if (part) return boxOf(here(entry, part).map(copy => copy.box), at);
    const own = (entry.netlist?.drawn ?? []).filter(drawn => drawn.ref === ref).map(drawn => drawn.box);
    return own.length ? boxOf(own, at) : null;
  };
  /** The findings of one Ref Des: one for the page, or one per part drawn apart on it (each with its own box). */
  const forRef = (ref: string): CircuitLocalFinding[] => {
    const part = (work.found.get(ref) ?? base.found.get(ref))!, entry = work.found.has(ref) ? work : base, mine = here(entry, part);
    if (mine.length < 2 || near(mine.map(copy => copy.box))) return [one(ref)];
    return mine.map((_copy, index) => one(ref, index, mine.length));
  };
  const one = (ref: string, at = 0, apart = 0): CircuitLocalFinding => {
    const mine = work.found.get(ref), theirs = base.found.get(ref), part = (mine ?? theirs)!, both = Boolean(mine && theirs);
    const pages = pagesOf(part), across = pages.length > 1 ? `（第 ${pages.join("、")} 頁）` : "";
    const who = mine ? "比對版" : "基準版";
    // Parts of one number on one page cannot be told apart: their pins were left out of the comparison.
    const uncompared = sides.some(entry => { const found = entry.found.get(ref); return Boolean(found && here(entry, found).length > 1); });
    const officialBox = sideBox(base, ref, at), workingBox = sideBox(work, ref, at);
    return { category: "label-name", priority: mine ? "high" : "medium", certainty: mine ? "suspected" : "unclear",
      title: clip(`位號重複：${who}有 ${part.copies.length} 顆零件都標成 ${ref}${across}${both ? "，基準版也一樣" : ""}${apart ? `（這一頁的第 ${at + 1} 顆，共 ${apart} 顆）` : ""}`, 280),
      location: describeCircuitDiffPlace((workingBox ?? officialBox ?? part.copies[0].box)),
      officialEvidence: clip(evidence(base, ref), 1900), workingEvidence: clip(evidence(work, ref), 1900),
      suggestion: `${mine ? "一個位號只能給一顆零件（複製零件後沒有重新編號最常見）。請把多出來的零件改成沒有用過的位號，再比對一次。" : "基準版自己把一個位號給了不只一顆零件；請對照比對版對應的零件，確認各自的位號。"}${both ? "基準版也是這樣畫的，但比對版照樣要改。" : ""}${uncompared ? "同一頁裡位號相同的這幾顆零件分不出哪一顆是哪一顆，這次沒有比對它們的接法。" : ""}`,
      officialBox, workingBox };
  };
  if (refs.length <= 8) return refs.flatMap(forRef);
  // A page full of them (a block pasted and never numbered again) is one finding naming them all.
  const mine = refs.filter(ref => work.found.has(ref)), listed = mine.length ? mine : refs, who = mine.length ? "比對版" : "基準版", entry = mine.length ? work : base;
  const first = one(listed[0]);
  return [{ ...first, priority: mine.length ? "high" : "medium", certainty: mine.length ? "suspected" : "unclear",
    title: clip(`位號重複：${who}這一頁有 ${listed.length} 個位號各標在不只一顆零件上：${listed.slice(0, 8).join("、")}${listed.length > 8 ? " 等" : ""}`, 280),
    officialEvidence: clip(listed.map(ref => evidence(base, ref)).join(""), 1900),
    workingEvidence: clip(listed.map(ref => evidence(work, ref)).join(""), 1900),
    suggestion: `${mine.length ? "一個位號只能給一顆零件（複製一整塊線路後沒有重新編號最常見）。請把這一頁重新編號，再比對一次。" : "基準版這一頁有許多位號重複；請對照比對版對應的零件，確認各自的位號。"}同一頁裡位號相同的零件分不出哪一顆是哪一顆，這次沒有比對它們的接法。框的是 ${listed[0]}，其餘寫在說明裡。`,
    location: describeCircuitDiffPlace((first.workingBox ?? first.officialBox ?? entry.found.get(listed[0])!.copies[0].box)) }];
}

function summarizeComparedPage(diff: CircuitLocalPageDiff, common: CircuitCommonChanges | null | undefined, limit: number, cross?: CircuitContentIndex | null): CircuitLocalSummary {
  const residual = diff.regions.filter(region => region.paintOnly);
  if (residual.length) {
    const summary = summarizeDrawingChanges({ ...diff, regions: diff.regions.filter(region => !region.paintOnly) }, common, limit, cross);
    const decide = pinsDecide(diff, pinView(diff, cross)), sparse = circuitSparseSide(diff);
    // One look per place (owner 2026-12-02: 「你就不要給我重複比對」): where a line, a word or a part is already listed, the
    // same spot's paint is not listed again as 「框內影像不同」; on a page one drawing has as a picture of its words, the page
    // is looked at once as a whole (判讀有問題).
    const listedBoxes = [...summary.findings, ...summary.additionalFindings].flatMap(finding => [finding.officialBox, finding.workingBox]).filter((box): box is CircuitCropRect => Boolean(box));
    const listedHere = (region: CircuitGraphicRegion) => [region.box, region.baseBox].some(box => box && listedBoxes.some(other => overlapOf(pad(box, 0.003), other) > 0));
    const fresh = sparse ? [] : residual.filter(region => !listedHere(region));
    const pictured = sparse ? residual.length : 0;
    const shown: CircuitLocalFinding[] = fresh.map(region => ({
      category: "connectivity", priority: "medium", certainty: "unclear", title: "框內影像不同，請核對符號、線條與顏色",
      location: describeCircuitDiffPlace(region.box), officialEvidence: "此區與比對版的影像不同", workingEvidence: "此區與基準版的影像不同",
      suggestion: "放大框內筆畫，確認是否改了符號、接點或標示。", officialBox: region.baseBox ?? region.box, workingBox: region.box,
    }));
    // Where the pins were compared one by one, or the sheet was drawn again and compared by content, paint that differs is not listed.
    // Paint that differs is never a finding by itself either (see summarizeDrawingChanges).
    const appearance: typeof shown = [];
    const hidden = (summary.hidden ?? 0) + shown.length - appearance.length + pictured;
    const own = summary.findings.filter(finding => !isCircuitReferenceFinding(finding));
    const references = summary.findings.filter(isCircuitReferenceFinding);
    // Reserve room for the first visual warning even when text changes fill the list.
    const offset = Math.min(own.length, Math.max(0, limit - 1));
    const findings = [...own.slice(0, offset), ...appearance, ...own.slice(offset), ...references];
    const listed = divideCircuitFindings(findings, limit, appearance.slice(0, 1));
    return { ...summary, counts: { ...summary.counts, graphic: summary.counts.graphic + appearance.length }, ...(hidden ? { hidden } : {}),
      own: summary.own + appearance.length, findings: listed.findings,
      additionalFindings: [...listed.additionalFindings, ...summary.additionalFindings], omitted: summary.omitted + listed.omitted };
  }
  return summarizeDrawingChanges(diff, common, limit, cross);
}

function summarizeDrawingChanges(diff: CircuitLocalPageDiff, common: CircuitCommonChanges | null | undefined, limit: number, cross?: CircuitContentIndex | null): CircuitLocalSummary {
  if (diff.redrawn && diff.contentChanges) return summarizeRedrawn(diff, limit, cross);
  const view = pinView(diff, cross);
  // A line name rewritten, removed or added in place, for a line the other side names differently (the same pins).
  const renamedChange = (change: CircuitTextChange) => {
    if (!view) return false;
    const before = lineName(change.before?.str), after = lineName(change.after?.str);
    if (change.kind === "changed") return Boolean(before && after && view.samePair(before, after));
    if (change.kind === "removed") return Boolean(before && view.explained("base", before));
    if (change.kind === "added") return Boolean(after && view.explained("work", after));
    return false;
  };
  // The title block first: one line that is not an error, whatever changed there (company, author, date, logo).
  const zones = { base: diff.titleBlock?.base ?? diff.titleBlock?.work ?? FALLBACK_TITLE_BLOCK, work: diff.titleBlock?.work ?? diff.titleBlock?.base ?? FALLBACK_TITLE_BLOCK };
  // (Not a part's number where the reading found that part's pins: see partOnSheet.)
  const partWord = (side: "base" | "work", item?: CircuitDiffText) => Boolean(item) && collapse(item!.str).split(" ").some(word => { const name = circuitNameKey(word); return name?.type === "refdes" && partOnSheet(diff, side, name.key, item!); });
  const titled = (change: CircuitTextChange) => (!change.before || inside(zones.base, center(change.before))) && (!change.after || inside(zones.work, center(change.after)))
    && !partWord("base", change.before) && !partWord("work", change.after)
    // Nor a line's name printed low on the sheet or by its edge, where the off-page names stand.
    && !(change.before && onLine(diff, "base", collapse(change.before.str))) && !(change.after && onLine(diff, "work", collapse(change.after.str)));
  const titleChanges = diff.textChanges.filter(titled);
  const titleRegions = diff.regions.filter(region => { const middle = { x: region.box.x + region.box.width / 2, y: region.box.y + region.box.height / 2 }; return (region.base && inside(zones.base, middle)) || (region.work && inside(zones.work, middle)); });
  // Coloured marks someone drew and a frame the content moved against are not the circuit (2026-11-25, the real E1.S pair).
  const marks = diff.regions.filter(region => !titleRegions.includes(region) && region.kind === "annotation");
  const frameRegions = diff.regions.filter(region => !titleRegions.includes(region) && region.kind === "frame");
  const nudged = diff.regions.filter(region => !titleRegions.includes(region) && region.kind === "nudged");
  // Sheet numbers beside off-page names, and captions or notes of plain words: one reference line each kind, not compared one by one.
  const sheetNumbers = diff.textChanges.filter(change => !titleChanges.includes(change)).flatMap(change => { const sheet = sheetNumberChange(diff, change); return sheet ? [{ change, ...sheet }] : []; });
  // A note the PDF stores word by word is one phrase per line (notePhrases), compared with the other notes.
  const phrased = notePhrases(diff.textChanges.filter(change => !titleChanges.includes(change)));
  const notes = [...diff.textChanges.filter(change => !change.checkPlacement && change.kind !== "moved" && !titleChanges.includes(change) && !phrased.words.has(change) && (change.before ? noteWords(change.before) : true) && (change.after ? noteWords(change.after) : true)), ...phrased.phrases];
  // A line name both pages print, one of them more often (a power label drawn once more): no line only one side has.
  const extraPrints = new Map<string, { name: string; side: "base" | "work"; items: CircuitDiffText[] }>(), printedMore = new Set<CircuitTextChange>();
  for (const change of diff.textChanges) {
    if (change.checkPlacement || change.kind === "changed" || change.kind === "moved" || titleChanges.includes(change) || isCircuitCommonChange(change, common)) continue;
    const item = (change.before ?? change.after)!, words = collapse(item.str).split(" "), name = words.length === 1 ? circuitNameKey(words[0]) : null;
    const side = change.before ? "base" as const : "work" as const, other = side === "base" ? diff.contents?.work : diff.contents?.base;
    if (!name || name.type !== "net" || !other?.includes(name.key)) continue;
    const entry = extraPrints.get(`${side}:${name.key}`) ?? { name: words[0], side, items: [] };
    entry.items.push(item); extraPrints.set(`${side}:${name.key}`, entry); printedMore.add(change);
  }
  const apart = new Set<CircuitTextChange>([...sheetNumbers.map(entry => entry.change), ...notes, ...phrased.words, ...printedMore]);
  const textChanges = diff.textChanges.filter(change => !titleChanges.includes(change) && !apart.has(change)), regions = diff.regions.filter(region => !titleRegions.includes(region) && !region.kind);
  const counts = { changed: 0, removed: 0, added: 0, moved: 0, graphic: regions.length };
  // A value label or not-fitted mark that a part-by-part change already shows (the same label, at the same place) is said
  // once, by that part. Only that label: the same value changed on a part nobody could name keeps its own finding
  // (2026-11-25: one named 9.1K → 4.7K hid the other three of sheet 22).
  const sameLabel = (left?: CircuitDiffText, right?: CircuitDiffText) => Boolean(left && right) && Math.abs(left!.x - right!.x) < 1e-6 && Math.abs(left!.y - right!.y) < 1e-6 && collapse(left!.str) === collapse(right!.str);
  // A part's number rewritten in place is never one of those: the not-fitted finding of a renumbered part points at the
  // reference's number, and took the 位號改了 of that part with it (2026-12-03).
  const explainedText = (change: CircuitTextChange) => change.kind !== "moved" && !(change.kind === "changed" && change.before && change.after && partRefRewrite(diff, change.before, change.after))
    && (diff.valueChanges ?? []).some(value => sameLabel(change.before, value.baseItem) || sameLabel(change.after, value.workItem));
  // The words are compared by content (contentOnlyText): every string left here differs, wherever it sits. A block of the
  // sheet whose words moved is no longer one 「這一塊整個搬走或重畫了」 line: where words sit is not compared (owner
  // 2026-12-02); its lines that differ are drawing differences like any other.
  const placement = textChanges.filter(change => change.checkPlacement);
  const grouping = { rest: textChanges.filter(change => !change.checkPlacement && change.kind !== "moved" && !explainedText(change)), regions };
  const order: Record<CircuitTextChangeKind, number> = { changed: 0, removed: 1, added: 2, moved: 4 };
  // A pin name shown on one side only (IO, GND, K, A on a diode another library draws with its pin names): part of a symbol
  // drawn another way, whose lines are listed as a drawing difference; never a difference of its own (2026-11-25).
  const pinNames = grouping.rest.filter(change => (change.kind === "added" || change.kind === "removed") && !isCircuitCommonChange(change, common) && PIN_WORD.test(collapse((change.after ?? change.before)!.str)));
  // The words a renamed line explains: where its names are printed, for boxing that line (renamedLinesFindings).
  const renamedWords: RenamedWord[] = grouping.rest.filter(change => renamedChange(change)).map(change => ({ base: change.before, work: change.after }));
  // Words printed inside a part (its pin names, IN_A1 against INA1): the part's own, compared by its pins; one line per part.
  const holding = partHolding(diff), partWords = new Map<string, { base: string[]; work: string[] }>(), inPart = new Set<CircuitTextChange>();
  for (const change of grouping.rest) {
    if (pinNames.includes(change) || renamedChange(change)) continue;
    const base = change.before ? holding("base", change.before) : null, work = change.after ? holding("work", change.after) : null;
    if ((change.before && !base) || (change.after && !work)) continue;
    const words = partWords.get((base ?? work)!) ?? { base: [], work: [] };
    if (change.before) words.base.push(collapse(change.before.str));
    if (change.after) words.work.push(collapse(change.after.str));
    partWords.set((base ?? work)!, words);
    inPart.add(change);
  }
  // A drawing reading far fewer words than the other: that one finding (判讀有問題) stands for the other's words.
  const sparse = circuitSparseSide(diff), unread = (change: CircuitTextChange) => sparse !== null && change.kind === (sparse === "work" ? "removed" : "added");
  const decide = pinsDecide(diff, view);
  const listedChanges = grouping.rest.filter(change => !pinNames.includes(change) && !renamedChange(change) && !inPart.has(change) && !unread(change));
  const quiet = new Set(listedChanges.filter(change => decide && !isCircuitCommonChange(change, common) && decide.word(change) && !partTypeChange(change)));
  const findings: Array<CircuitLocalFinding & { rank: number; shared: boolean }> = listedChanges.map(change => {
    const shared = isCircuitCommonChange(change, common);
    if (!shared && !quiet.has(change)) counts[change.kind]++;
    const text = (change.after ?? change.before)!.str, category = classifyCircuitDiffText(text);
    const place = describeCircuitDiffPlace((change.after ?? change.before)!);
    // A change shared by many sheets is listed last and marked, never left out.
    const rank = shared ? 5 : order[change.kind];
    // The same frame spot changing on many sheets: not an error, said once per change in plain words.
    const title = (words: string) => clip(shared ? `${CIRCUIT_NOT_AN_ERROR}很多頁的同一個地方都改了（${describeCircuitTextChange(change)}）` : words, 280);
    if (change.kind === "changed") {
      const part = !shared && partRefRewrite(diff, change.before!, change.after!);
      return { rank, shared, category, priority: shared ? "low" as const : "high" as const, certainty: shared ? "unclear" as const : "suspected" as const, title: title(`${part ? "位號改了" : "字改了"}：${change.before!.str} → ${change.after!.str}`), location: place,
        officialEvidence: clip(change.before!.str, 1900), workingEvidence: clip(change.after!.str, 1900), suggestion: shared ? COMMON_NOTE : part ? PART_REF_NOTE : "同一個位置的字改了。是你要改的嗎？不是的話，就是改錯了。", officialBox: textBox(change.before), workingBox: textBox(change.after) };
    }
    // A part or line name only one side prints here, while the other PDF has pages not read: it may be on one of them.
    const single = (item?: CircuitDiffText) => { const words = item ? collapse(item.str).split(" ") : []; const name = words.length === 1 ? circuitNameKey(words[0]) : null; return Boolean(name && name.type !== "other"); };
    if (!shared && single(change.before ?? change.after) && unreadAcross(cross, change.before ? "base" : "work")) {
      const name = collapse((change.before ?? change.after)!.str);
      return { rank, shared, category, priority: "medium" as const, certainty: "unclear" as const, title: clip(`${change.before ? "比對版少了" : "比對版多了"}：${name}${PARTIAL_NOTE}`, 280), location: place,
        officialEvidence: change.before ? clip(name, 1900) : "基準版這裡沒有這段字", workingEvidence: change.after ? clip(name, 1900) : "比對版這裡沒有這段字",
        suggestion: `${change.before ? "基準版這裡有、比對版這一頁沒有" : "比對版這一頁多了"}這個名字；另一份 PDF 有頁這次沒有一起比對，可能畫在那些頁。用「全部頁面比對」再確認。`,
        officialBox: change.before ? textBox(change.before) : null, workingBox: change.after ? textBox(change.after) : null };
    }
    if (change.kind === "removed") return { rank, shared, category, priority: shared ? "low" as const : "medium" as const, certainty: shared ? "unclear" as const : "suspected" as const, title: title(`比對版少了：${change.before!.str}`), location: place,
      officialEvidence: clip(change.before!.str, 1900), workingEvidence: "比對版這裡沒有這段字", suggestion: shared ? COMMON_NOTE : "基準版這裡有這段字，比對版拿掉了。是故意拿掉的嗎？不是的話，就是漏畫了。", officialBox: textBox(change.before), workingBox: null };
    // What is left is a string only the checked drawing prints (the words are compared by content, never by place).
    return { rank, shared, category, priority: shared ? "low" as const : "medium" as const, certainty: shared ? "unclear" as const : "suspected" as const, title: title(`比對版多了：${change.after!.str}`), location: place,
      officialEvidence: "基準版這裡沒有這段字", workingEvidence: clip(change.after!.str, 1900), suggestion: shared ? COMMON_NOTE : "比對版多了這段字。確認字寫對。", officialBox: null, workingBox: textBox(change.after) };
  }).map((finding, index) => quiet.has(listedChanges[index]) ? { ...quieted(finding, PIN_CHECKED, PIN_CHECKED_WORDS), rank: 6, shared: true } : finding);
  for (const finding of valueFindings(diff.valueChanges ?? [])) { counts.changed++; findings.push({ ...finding, shared: false }); }
  const pads = testPointMarkFinding(diff.valueChanges ?? []);
  if (pads) findings.push({ ...pads, shared: true });
  for (const { own: _own, ...finding } of pairValueFindings(diff)) { counts.changed++; findings.push({ ...finding, shared: false }); }
  // A label a text finding above already shows (rewritten, removed or added in place) is not counted a second time.
  const shown = grouping.rest.filter(change => !pinNames.includes(change)).flatMap(change => [change.before, change.after]);
  for (const { own, ...finding } of valueCountFindings(diff, item => shown.some(other => sameLabel(other, item)))) { if (own) counts.changed++; findings.push({ ...finding, shared: !own }); }
  for (const change of placement.filter(entry => !pinNumberSwap(entry, diff))) {
    counts[change.kind]++;
    findings.push({ ...labelPlacementFinding(change), rank: 1, shared: false });
  }
  const pinWords = pinNamesFinding(pinNames);
  if (pinWords) findings.push({ ...pinWords, shared: true });
  for (const entry of extraPrints.values()) findings.push({ ...extraPrintFinding(entry), rank: 6, shared: true });
  // Words that only changed place, lines a point off and the frame a shifted sheet left behind are not listed at all.
  counts.moved += movedWords(diff).length;
  let hidden = (diff.movedText?.length ?? 0) + nudged.length + frameRegions.length;
  if (marks.length) {
    const box = boundsOf(marks.map(region => region.box));
    findings.push({ rank: 6, shared: true, category: "connectivity", priority: "low", certainty: "unclear", location: box ? describeCircuitDiffPlace(box) : "這一頁",
      title: clip(`${CIRCUIT_NOT_AN_ERROR}${marks.some(region => region.work) ? "比對版" : "基準版"}多了彩色的框線或註記 ${marks.length} 處（不是線路）`, 280),
      officialEvidence: marks.some(region => region.base) ? "基準版這裡有彩色的框線或註記" : "基準版這裡沒有", workingEvidence: marks.some(region => region.work) ? "比對版這裡有彩色的框線或註記（例如虛線框）" : "比對版這裡沒有",
      suggestion: "不一樣的只有彩色的線（通常是有人畫上去的虛線框或標記），電路本身的線都一樣。", officialBox: box && pad(box, 0.004), workingBox: box && pad(box, 0.004) });
  }
  // The lines of a block whose words moved together are that block's, moved or redrawn with it: left out with its words.
  const blocks = movedBlocks(diff.movedText ?? []), blockLines = blocks.map(() => [] as CircuitGraphicRegion[]);
  const looseRegions = grouping.regions.filter(region => { const at = blocks.findIndex(block => inBlock(block, region)); if (at < 0) return true; blockLines[at].push(region); return false; });
  for (const blockLine of blockLines) hidden += blockLine.length;
  // Drawing differences side by side are one place to look at, said once with how many spots it has.
  const clusters: Array<{ box: CircuitCropRect; regions: CircuitGraphicRegion[] }> = [];
  for (const region of looseRegions) {
    const grown = { x: region.box.x - 0.03, y: region.box.y - 0.03, width: region.box.width + 0.06, height: region.box.height + 0.06 };
    const touching = clusters.filter(cluster => cluster.box.x <= grown.x + grown.width && grown.x <= cluster.box.x + cluster.box.width && cluster.box.y <= grown.y + grown.height && grown.y <= cluster.box.y + cluster.box.height);
    const merged = { box: boundsOf([region.box, ...touching.map(cluster => cluster.box)])!, regions: [region, ...touching.flatMap(cluster => cluster.regions)] };
    for (const cluster of touching) clusters.splice(clusters.indexOf(cluster), 1);
    clusters.push(merged);
  }
  counts.graphic = 0;
  for (const { box: bounds, regions: members } of clusters) {
    const region = { box: bounds, base: members.some(member => member.base), work: members.some(member => member.work), faint: members.every(member => member.faint) };
    // Lines and symbols drawn another way are never a finding by themselves (owner 2026-12-02: 「如果他只是線條不太一樣，你也不用
    // 再報」, then, shown such boxes on an index page, a power map and a connector drawing whose content was the same:
    // 「這都哪裡不一樣了」). What a line difference means is found by what it changes: a part, a name, a value, a pin's line.
    hidden += members.length;
  }
  if (titleChanges.length || titleRegions.length) {
    const words = (side: "before" | "after") => [...new Set(titleChanges.flatMap(change => change[side] ? [change[side]!.str] : []))];
    const box = (side: "before" | "after", ink: "base" | "work") => { const bounds = boundsOf([...titleChanges.flatMap(change => change[side] ? [itemBox(change[side]!)] : []), ...titleRegions.filter(region => region[ink]).map(region => region.box)]); return bounds && pad(bounds, 0.004); };
    const before = words("before"), after = words("after"), logo = titleRegions.length ? "（標誌或線也不一樣）" : "";
    findings.push({ rank: 5, shared: true, category: "label-name", priority: "low", certainty: "unclear", location: "右下角標題欄",
      title: clip(`${CIRCUIT_NOT_AN_ERROR}標題欄不一樣（公司、作者、日期等 ${titleChanges.length + titleRegions.length} 處）`, 280),
      officialEvidence: clip(`${before.length ? `基準版寫：${before.slice(0, 20).join("、")}` : "基準版這裡沒有不同的字"}${logo}`, 1900),
      workingEvidence: clip(`${after.length ? `比對版寫：${after.slice(0, 20).join("、")}` : "比對版這裡沒有不同的字"}${logo}`, 1900),
      suggestion: TITLE_BLOCK_NOTE, officialBox: box("before", "base"), workingBox: box("after", "work") });
  }
  if (view) {
    const pinned = pinFindings(view, diff, renamedWords, unreadAcross(cross, "base") || unreadAcross(cross, "work"));
    for (const finding of pinned.own) { counts.changed++; findings.push({ ...finding, rank: 0, shared: false }); }
    for (const finding of pinned.renamed) findings.push({ ...finding, rank: 6, shared: true });
  }
  for (const finding of partWordsFindings(partWords, diff, Boolean(view))) findings.push({ ...finding, rank: 6, shared: true });
  const sheets = sheetNumbersFinding(sheetNumbers);
  if (sheets) findings.push({ ...sheets, shared: true });
  const captions = notesFinding(notes);
  if (captions) findings.push({ ...captions, shared: true });
  const merged = mergeOneSideNames(findings, counts);
  merged.sort((left, right) => left.rank - right.rank);
  const listed = divideCircuitFindings(merged.map(({ rank: _rank, shared: _shared, ...finding }) => finding), limit);
  return { ...listed,
    common: merged.filter(item => item.shared).length, own: merged.filter(item => !item.shared).length, counts, ...(hidden ? { hidden } : {}) };
}

/**
 * Pin names printed on one side only (IO, GND, K on a diode another library draws with its pin names): one reference line
 * for the page, with the names. They belong to a symbol drawn another way, whose lines are compared as a drawing.
 */
function pinNamesFinding(changes: readonly CircuitTextChange[]): (CircuitLocalFinding & { rank: number }) | null {
  if (!changes.length) return null;
  const said = changes.map(change => change.before ? `${collapse(change.before.str)}（只在基準版）` : `${collapse(change.after!.str)}（只在比對版）`);
  return { rank: 6, category: "label-name", priority: "low", certainty: "unclear", location: "整頁",
    title: clip(`${CIRCUIT_FOR_REFERENCE}符號上的腳位名稱或腳號只在一邊印 ${changes.length} 個（${said.slice(0, 6).join("、")}${said.length > 6 ? "…" : ""}）`, 280),
    officialEvidence: clip(changes.filter(change => change.before).map(change => collapse(change.before!.str)).join("、") || "—", 1900),
    workingEvidence: clip(changes.filter(change => change.after).map(change => collapse(change.after!.str)).join("、") || "—", 1900),
    suggestion: "這些是零件符號上印的腳位名稱或腳號（IO、GND、K、1 這類），兩版用的符號寫法不同，不影響接線；符號的線畫得不一樣會另外列出。", officialBox: null, workingBox: null };
}

/** The strings of the checked drawing that only changed place. */
const movedWords = (diff: CircuitLocalPageDiff) => (diff.movedText ?? []).flatMap(change => change.after ? [collapse(change.after.str)] : []);

/** Strings of one block lie this close (fraction of the page): a block moved or redrawn chains through its own strings. */
const AREA_LINK = 0.04;
/** At least this many strings of a block moved together: the block was moved or redrawn, its lines with it. */
const AREA_MIN = 8;
/**
 * The blocks of a page whose words moved together (2026-11-24, the user's MCU1 sheet: one redrawn MCU1G block put 40 marks
 * on top of each other): words that only changed place, chained within AREA_LINK of each other through where they were and
 * where they are, AREA_MIN or more. Boxed on each side where its words are there.
 */
function movedBlocks(moved: readonly CircuitTextChange[]): Array<{ base: CircuitCropRect | null; work: CircuitCropRect | null }> {
  const points = moved.map(change => [change.before, change.after].filter((item): item is CircuitDiffText => Boolean(item)).map(center));
  const parent = moved.map((_, index) => index);
  const root = (index: number) => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
  for (let i = 0; i < moved.length; i++) for (let j = i + 1; j < moved.length; j++) {
    if (root(i) !== root(j) && points[i].some(p => points[j].some(q => Math.hypot(p.x - q.x, p.y - q.y) <= AREA_LINK))) parent[root(i)] = root(j);
  }
  const groups = new Map<number, CircuitTextChange[]>();
  moved.forEach((change, index) => { const key = root(index); groups.set(key, [...(groups.get(key) ?? []), change]); });
  const side = (items: Array<CircuitDiffText | undefined>) => { const box = boundsOf(items.filter((item): item is CircuitDiffText => Boolean(item)).map(itemBox)); return box && pad(box, 0.01); };
  return [...groups.values()].filter(group => group.length >= AREA_MIN).map(group => ({ base: side(group.map(change => change.before)), work: side(group.map(change => change.after)) }));
}
/**
 * A drawing difference centred in a block whose words moved, or lying a quarter or more in it (the block's area from where
 * it was to where it is): the block's own lines, moved or redrawn with it.
 */
const inBlock = (block: { base: CircuitCropRect | null; work: CircuitCropRect | null }, region: CircuitGraphicRegion) => {
  const area = boundsOf([block.base, block.work].filter((box): box is CircuitCropRect => Boolean(box)));
  if (!area) return false;
  return [region.box, region.baseBox].some(box => box && (inside(area, { x: box.x + box.width / 2, y: box.y + box.height / 2 }) || overlapOf(area, box) >= 0.25 * box.width * box.height));
};
/** A pin name or number printed on a symbol (IO, GND, K, A, 12): part of a symbol, never a word of a note. */
const PIN_WORD = /^(IO\d*|GND|NC|VCC|VDD|VSS|K|A|G|S|D|B|C|E|IN|OUT|EN|PG|FB|SW|LX|BST|VIN|VOUT|[1-9]\d?)$/;
/**
 * Single plain words of one side (no Ref Des, line name or value) that sit next to each other on one line: a caption or note
 * the PDF stores word by word (a note of eleven words listed as eleven 「比對版多了」 on the user's riser sheet, 2026-12-02).
 * Two or more together are one phrase, compared with the other notes; a word alone stays a word.
 */
function notePhrases(changes: readonly CircuitTextChange[]): { words: Set<CircuitTextChange>; phrases: CircuitTextChange[] } {
  const plain = (item?: CircuitDiffText) => {
    const words = item ? collapse(item.str).split(" ") : [];
    if (words.length !== 1 || !words[0]) return false;
    const name = circuitNameKey(words[0]);
    // A word of a sentence has a letter in it and is no pin name or number of a symbol.
    return (!name || name.type === "other") && !isValueKey(circuitLabelKey(words[0])) && !PIN_WORD.test(words[0]) && /\p{L}/u.test(words[0]);
  };
  const words = new Set<CircuitTextChange>(), phrases: CircuitTextChange[] = [];
  for (const side of ["before", "after"] as const) {
    const items = changes.filter(change => !change.checkPlacement && change.kind === (side === "before" ? "removed" : "added") && plain(change[side]));
    const parent = items.map((_, index) => index);
    const root = (index: number) => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i][side]!, b = items[j][side]!, height = Math.max(a.height, b.height, 0.004);
      const oneLine = Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= height * 0.6, gap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
      if (oneLine && gap <= height * 2.5 && root(i) !== root(j)) parent[root(i)] = root(j);
    }
    const groups = new Map<number, CircuitTextChange[]>();
    items.forEach((change, index) => { const key = root(index); groups.set(key, [...(groups.get(key) ?? []), change]); });
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const parts = group.map(change => change[side]!).sort((left, right) => left.x - right.x), box = boundsOf(parts.map(itemBox))!;
      const phrase: CircuitDiffText = { str: parts.map(part => collapse(part.str)).join(" "), ...box };
      phrases.push(side === "before" ? { kind: "removed", before: phrase } : { kind: "added", after: phrase });
      for (const change of group) words.add(change);
    }
  }
  return { words, phrases };
}

/** A line name both pages print, one of them more often: one reference line, boxed where the extra prints are. */
function extraPrintFinding(entry: { name: string; side: "base" | "work"; items: CircuitDiffText[] }): CircuitLocalFinding {
  const box = boundsOf(entry.items.map(itemBox)), here = entry.side === "base" ? "基準版" : "比對版";
  const said = entry.items.map(item => describeCircuitDiffPlace(item)).join("、");
  return { category: "net-name", priority: "low", certainty: "unclear", location: describeCircuitDiffPlace(entry.items[0]),
    title: clip(`${CIRCUIT_FOR_REFERENCE}${entry.name} 這一頁兩版都有，${here}多印 ${entry.items.length} 次`, 280),
    officialEvidence: entry.side === "base" ? clip(`${entry.name} 多印在：${said}`, 1900) : `基準版這一頁也有 ${entry.name}`,
    workingEvidence: entry.side === "work" ? clip(`${entry.name} 多印在：${said}`, 1900) : `比對版這一頁也有 ${entry.name}`,
    suggestion: "兩版這一頁都有這個線名，只是一版多印了幾次（例如多畫一個電源符號或線名）。名字一樣的線本來就接在一起；接法另外照腳位比。",
    officialBox: entry.side === "base" && box ? pad(box, 0.004) : null, workingBox: entry.side === "work" && box ? pad(box, 0.004) : null };
}

/** Captions and notes of plain words added, removed or rewritten: one reference line for the page, each with its words. */
function notesFinding(changes: readonly CircuitTextChange[]): (CircuitLocalFinding & { rank: number }) | null {
  if (!changes.length) return null;
  const said = changes.map(change => change.kind === "changed" ? `${collapse(change.before!.str)} → ${collapse(change.after!.str)}` : change.before ? `${collapse(change.before.str)}（只在基準版）` : `${collapse(change.after!.str)}（只在比對版）`);
  const side = (pick: (change: CircuitTextChange) => CircuitDiffText | undefined) => changes.flatMap(change => { const item = pick(change); return item ? [itemBox(item)] : []; });
  return { rank: 6, category: "label-name", priority: "low", certainty: "unclear", location: "說明文字",
    title: clip(`${CIRCUIT_FOR_REFERENCE}說明文字不一樣 ${changes.length} 段（${said.slice(0, 3).join("、")}${said.length > 3 ? "…" : ""}）`, 280),
    officialEvidence: clip(changes.filter(change => change.before).map(change => collapse(change.before!.str)).join("、") || "—", 1900),
    workingEvidence: clip(changes.filter(change => change.after).map(change => collapse(change.after!.str)).join("、") || "—", 1900),
    suggestion: "圖上的標題或備註（沒有零件編號、線名或數值的字）改了，不影響接線。需要時再看一下內容。",
    officialBox: boundsOf(side(change => change.before)), workingBox: boundsOf(side(change => change.after)) };
}

function divideCircuitFindings(all: CircuitLocalFinding[], limit: number, pinned: CircuitLocalFinding[] = []) {
  const findings = keepCircuitFindingCategories(all, limit, pinned);
  const selected = new Set(findings);
  const additionalFindings = all.filter(finding => !selected.has(finding));
  return { findings, additionalFindings, omitted: additionalFindings.length };
}

/**
 * The few areas of a page worth showing a model enlarged: every difference with room around it, neighbours merged.
 * At most `max` areas; `dropped` counts differences outside them.
 */
export function circuitDiffWindows(boxes: readonly CircuitCropRect[], max = 4): { windows: CircuitCropRect[]; dropped: number } {
  const windows: Array<{ box: CircuitCropRect; count: number }> = [];
  for (const source of boxes) {
    const size = (length: number) => Math.min(1, Math.max(0.24, length + 0.12));
    const width = size(source.width), height = size(source.height);
    const x = Math.min(1 - width, Math.max(0, source.x + source.width / 2 - width / 2)), y = Math.min(1 - height, Math.max(0, source.y + source.height / 2 - height / 2));
    let merged = { box: { x, y, width, height }, count: 1 };
    for (let index = windows.length - 1; index >= 0; index--) {
      const other = windows[index].box, box = merged.box;
      if (box.x > other.x + other.width || other.x > box.x + box.width || box.y > other.y + other.height || other.y > box.y + box.height) continue;
      const left = Math.min(box.x, other.x), top = Math.min(box.y, other.y);
      merged = { box: { x: left, y: top, width: Math.max(box.x + box.width, other.x + other.width) - left, height: Math.max(box.y + box.height, other.y + other.height) - top }, count: merged.count + windows[index].count };
      windows.splice(index, 1);
      index = windows.length;
    }
    windows.push(merged);
  }
  windows.sort((left, right) => right.count - left.count);
  const kept = windows.slice(0, max);
  return { windows: kept.map(item => item.box).sort((left, right) => Math.abs(left.y - right.y) > 0.01 ? left.y - right.y : left.x - right.x), dropped: windows.slice(max).reduce((sum, item) => sum + item.count, 0) };
}
