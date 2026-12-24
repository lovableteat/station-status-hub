/**
 * 依腳位比對 (2026-12-01, owner: 「如果今天我的零件他對那條線的名稱跟公版的不一樣他會大量的報錯，我想要把它直接改成他的 PIN
 * 腳位 1.2.3 來比對」): which part pins every line of a vector schematic joins, read from the drawing itself (wires, junction
 * dots, pins, pin numbers, Ref Des and the names printed on lines), so two drawings are compared by connection instead of by
 * the names printed on the lines. A line named differently in one drawing that still joins the same pins is the same
 * connection, listed once as not an error; only pins whose partners differ are differences.
 *
 * Pure functions on what circuitPdfNetlistReader.ts reads from a PDF page. Coordinates are PDF points with the origin at
 * the top left of the displayed page.
 */
import type { CircuitCropRect } from "./circuitPdf";
import { circuitLabelKey, circuitNameKey, circuitTokenType } from "./circuitPdfLocalDiff";

export interface CircuitVectorSegment { x1: number; y1: number; x2: number; y2: number; colour: string; width: number; path: number; curved?: boolean }
export interface CircuitVectorDot { x: number; y: number; size: number; colour: string }
export interface CircuitVectorText { str: string; colour: string; size: number; rotated: boolean; x0: number; y0: number; x1: number; y1: number }
/** `rings`: small circles only outlined (round power symbols). */
export interface CircuitVectorPage { width: number; height: number; segments: CircuitVectorSegment[]; dots: CircuitVectorDot[]; rings?: CircuitVectorDot[]; texts: CircuitVectorText[];
  /** Where pictures (pasted bitmaps) are painted. */
  pictures?: Array<{ x0: number; y0: number; x1: number; y1: number }> }

/** Which colour draws what on a sheet, found from how the strokes meet (no colour is assumed). */
export interface CircuitInkRoles { wire: string | null; pin: string | null; body: string | null; name: string | null }

/**
 * One pin of a named part: `net` is the page's own line number; `box` is the pin on the page (fractions). `guessed`: the
 * number was not printed (a two-pin part drawn without numbers); `anchored`: the other pin's number was printed, so
 * this one is fixed too.
 */
/** `noConnect`: the pin's free end carries a no-connect mark (a small cross), so it is left unconnected on purpose. */
/**
 * `copy`: the page draws more than one part carrying this Ref Des, and this pin belongs to the second (1), third (2)…
 * one; absent on the first. Without it two parts of one number were one part to everything that reads pins.
 * `own`: the number this drawing itself prints on the part, when `ref` is the other drawing's number for the same part
 * (renumberCircuitNetlist): the part is then compared pin by pin under one name.
 */
/** `guessed`: no number printed by this pin; `numberNear`: though a 1 or a 2 that went to no pin stands within 12 pt of it. */
export interface CircuitPinRead { ref: string; pin: string; net: number; box: CircuitCropRect; guessed?: boolean; anchored?: boolean; numberNear?: boolean; noConnect?: boolean; copy?: number; own?: string }
/** What one page joins: every pin read with the line it is on, and the names printed on each line. */
export interface CircuitPageNetlist {
  page: number;
  roles: CircuitInkRoles;
  pins: CircuitPinRead[];
  /**
   * Names printed on each line of the page (only lines that have one). `at`: where each of them is printed on that line,
   * in the order of `names` (the first place in reading order; null for a name no word of the page gave), so a finding
   * about a line's name can box the name. Left out when none is known.
   */
  names: Array<{ net: number; names: string[]; at?: Array<CircuitCropRect | null> }>;
  /** How much of the drawing could be read: parts found, pins without a number, parts without a Ref Des. */
  stats: { wires: number; pins: number; parts: number; unnamedParts: number; unnumberedPins: number; dots: number;
    /** For telling a reading problem: strokes and words on the page, Ref Des printed, and how many went to a part. */
    segments?: number; texts?: number; refWords?: number; refsRead?: number;
    /** Pins of parts of two pins or more that have no number: nothing of such a part is compared (left out when none). */
    namelessPins?: number };
  /** Round power symbols on the page (a small circle on a stem at the end of a line, its name beside it). */
  roundPower?: CircuitPowerMark[];
  /**
   * The body outline of each named part of three pins or more: words printed inside it are the part's own (its pin names),
   * never a Ref Des, line name or text difference of the page (2026-12-02, owner: 「為什麼他會去看零件內部寫什麼？他不是應該看pin角而已嗎？」).
   */
  parts?: Array<{ ref: string; box: CircuitCropRect; own?: string }>;
  /** The words printed with a part's Ref Des (its value, part number, package, notes): a part's own label, never a line name. */
  partWords?: string[];
  /** Parts with a cross drawn over them (not fitted, the user's company's way), with where the cross is. */
  crossed?: Array<{ ref: string; box: CircuitCropRect; own?: string }>;
  /** Off-page connectors: a line name with the sheet numbers printed beside it ("3,5"), and where the name is. */
  offPage?: Array<{ name: string; pages: number[]; box: CircuitCropRect }>;
  /**
   * Every part drawn with a Ref Des: where it is (body and pins) and how many pins it draws, one entry per part drawn, so
   * two parts carrying one Ref Des are two entries (`copy` as on their pins). findCircuitDuplicateParts reads it.
   */
  drawn?: Array<{ ref: string; copy?: number; box: CircuitCropRect; pins: number; own?: string }>;
  /**
   * Words shaped like a Ref Des that this page prints as the type of several parts (TPD30T beside each test point's own
   * number): never a part's number, on this page or, printed once, on another page of the same PDF.
   */
  typeWords?: string[];
  /**
   * Words shaped like a Ref Des that are the numbers or names of pins (ball A47 of a connector, the balls a note lists beside
   * a capacitor: 「BALL: CV31」): the part's own, never a part that one drawing has and the other has not (2026-12-17: 985
   * such "missing parts" on the user's CPU module, its two board connectors drawn over other sheets than the reference's).
   */
  pinWords?: string[];
  /** Ref Des printed for a part, with no part found for them. */
  looseRefs?: string[];
  /** Share of the sheet its largest pasted picture covers (from a twentieth up). */
  picture?: number;
  /**
   * What is printed at each part: its value (as circuitLabelKey writes it) and a not-fitted mark, given to the part by the
   * column of words under its number or by the symbol they stand at, with where each is (2026-12-17).
   */
  facts?: Record<string, { value?: { key: string; text: string; box: CircuitCropRect }; notFitted?: { text: string; box: CircuitCropRect; near?: string[] } }>;
}
/** A power symbol drawn as a circle, the reference's style; the user's company standard is the triangle (2026-12-01). */
export interface CircuitPowerMark { name: string; box: CircuitCropRect; textColour: string }

const TOL = 0.6;          // two ends this close (points) meet; a junction dot is about 3.6 pt across
const PIN_MAX = 40;       // a pin is at most this long (points); OrCAD draws them 0.1–0.3 inch
const NAME_ALONG = 4;     // a name printed along a line sits this close to it
const NAME_END = 22;      // a name at the free end of a line (off-page connector, power symbol) sits this close
const NAME_IN_LINE = 45;  // ... and one printed exactly in line with that end may sit this far (a long off-page mark between them: 28 pt)
const REF_REACH = 40;     // a Ref Des belongs to the nearest symbol this close
const PLATE_GAP = 3.5;    // the plates of one capacitor sit this close (1–3 pt measured); separate parts sit 5 pt or more apart
const NAME_SHARE = 0.6;   // a text colour is the name colour when this share of its words beside lines are shaped like line names
const POWER_NAME = 12;    // the name of a round power symbol is printed this close to its circle (2–5 pt measured)
const CROSS_MIN = 6;      // strokes of a not-fitted cross are at least this long (7–14 pt measured; no-connect marks 4.6 pt)
const NC_MIN = 2;         // strokes of a no-connect mark on a pin's free end: at least this long, shorter than CROSS_MIN
const NC_AT = 1.5;        // the middle of a no-connect mark sits this close to the pin's free end
const SHEET_LIST = /^\d{1,3}(?:\s*[,，]\s*\d{1,3})*$/;   // the sheet numbers beside an off-page name: "4", "3,5", "1,51"
const SHEET_GAP = 15;     // they are printed this close to the name (points)
const GRID_PLACE = /^\d{1,3}(?:\.\d)?[A-Z]$/;   // the place an off-page name points to on the user's sheets: 19.3H, 15.2H
// (1A / 14B and 1_1 / 14_2: the two rows of a board connector, as the reference and the redraw number them.)
const PIN_NUMBER = /^(?:[A-Z]{0,3}\d{1,4}|\d{1,3}[A-Z]|\d{1,3}_\d{1,2})$/;
const ROW_PIN_NUMBER = /^\d{1,3}[A-Z]$|^\d{1,3}_\d{1,2}$/;
// Parts whose two pins differ (diodes, LEDs, Zener and TVS diodes): their pin order is never guessed.
const POLARISED = /^(D|LED|ZD|VD|TVS|CR)\d/;
// Ref Des of parts with a handful of pins at most (resistors, capacitors, inductors, beads, diodes, fuses, test points).
const FEW_PINS = /^(R|C|L|FB|D|LED|ZD|F|TP|PR|PC|PL)\d/;
// Things given a Ref Des but drawn without pins: mounting holes, fiducials, labels, logos, the board itself.
const PINLESS = /^(H|MH|HOLE|FID|FD|MK|LOGO|LB|LBL|PCB|PPID|SPR|STD|NUT|SCREW|BRKT|HS)\d/;
// Two letters and more a part is numbered with on one board or another.
const USUAL_PREFIX = /^(FB|RN|RT|RS|TP|SW|CN|IC|LED|ZD|VD|TVS|CR|CE|EC|TC|BD|BT|PCB|P[RCLQUDJF]|MH|FID|FD|HS|JP|NT|VS|XTAL|OSC|MOS|SP|BZ|DS|ANT|MK|LB|LBL|CON|USB|HDR|TB|VR|EMI|ESD|NTC|PTC)$/;
// A package size printed beside a resistor or capacitor (0402, 0603, 1206), never its pin number (2026-12-01).
const PACKAGE_SIZE = /^(0\d{2,4}|1206|1210|1812|2010|2512)$/;

/**
 * The page's ruler: the usual size of its lettering (2026-12-02, owner: 「有的人放的距離特別遠有的人放的距離特別近導致判讀
 * 失敗」). On every drawing read so far (14 PDFs of 7 boards) the median text is 2.3–4.9 pt, line names 1.7–5.9 pt, chip pins
 * 1.9–19 pt apart and short pins 3.6–4.8 pt long: lettering, pin pitch and pin length do not grow together, and a name sits
 * about 1 pt from its line at every size. So nothing scales inside that range: `reach` widens the windows (NAME_ALONG among
 * them) only on a page lettered larger than any seen (median text above 4.9 pt, a drawing printed larger), and `snug`
 * narrows how near two strokes of an outline must be to join only on one lettered smaller than 3 pt (two test points 1 pt
 * apart drawn at 0.6 times read as one part). Every page read so far reads as before; every reading case reads the same
 * drawn at 0.5 to 3 times its size (circuitPdfReadingCases).
 */
const pageScales = new WeakMap<CircuitVectorPage, { reach: number; snug: number }>();
/**
 * The two pages of a pair read with one ruler: the wider reach and the narrower join of the two, so lettering changed on
 * one side only (a note printed larger) never reads the same drawing two ways (ChatGPT review 2026-12-02). Call before
 * reading either page.
 */
export function shareCircuitPageScale(pages: readonly CircuitVectorPage[]) {
  const scales = pages.map(pageScale), shared = { reach: Math.max(...scales.map(scale => scale.reach)), snug: Math.min(...scales.map(scale => scale.snug)) };
  for (const page of pages) pageScales.set(page, shared);
}
function pageScale(page: CircuitVectorPage) {
  let scale = pageScales.get(page);
  if (scale) return scale;
  const sizes = page.texts.map(text => text.size).sort((a, b) => a - b), ruler = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 4;
  scale = { reach: Math.min(3, Math.max(1, ruler / 4.9)), snug: Math.max(0.4, Math.min(1, ruler / 3)) };
  pageScales.set(page, scale);
  return scale;
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
/**
 * How far a word is from a pin as that pin's number, or null when it does not stand where a pin's number stands: beside
 * the pin within its length, on the outer half when it is at an end.
 */
function pinNumberGap(item: { s: CircuitVectorSegment; inner: readonly [number, number]; outer: readonly [number, number] }, text: CircuitVectorText): number | null {
  const cx = (text.x0 + text.x1) / 2, cy = (text.y0 + text.y1) / 2, near = toSegment(cx, cy, item.s), { t } = near;
  let gap = near.gap;
  const horizontal = Math.abs(item.s.y1 - item.s.y2) < 0.05;
  if (horizontal === !text.rotated) {
    // OrCAD prints a pin number on top of its pin: the pin just past the number's baseline is its pin. Two pins 3.9 pt
    // apart on the user's U8A put 14 nearer to the pin above it than to its own (2026-12-01).
    const at = horizontal ? item.s.y1 : item.s.x1, [top, baseline] = horizontal ? [text.y0, text.y1] : [text.x0, text.x1];
    const [from, to] = horizontal ? [Math.min(item.s.x1, item.s.x2), Math.max(item.s.x1, item.s.x2)] : [Math.min(item.s.y1, item.s.y2), Math.max(item.s.y1, item.s.y2)];
    const along = horizontal ? cx : cy, beyond = Math.max(0, from - along, along - to);
    gap = (at >= baseline - 1 ? Math.abs(at - baseline) : at <= top + 0.5 ? top - at + 2 : Infinity) + beyond;
  }
  if (gap > Math.max(6, text.size * 1.6)) return null;
  // Along the pin, between its ends (t measured from (x1, y1)); a little past the outer end is still the pin's number.
  const fromInner = dist(cx, cy, item.inner[0], item.inner[1]), fromOuter = dist(cx, cy, item.outer[0], item.outer[1]);
  if ((t <= 0.02 || t >= 0.98) && fromInner < fromOuter) return null;
  return gap;
}
/**
 * How far over a pin a word stands, or null when it is not printed squarely on it: written the way the pin runs, over the
 * pin for two fifths of its width or more (a letter centred on the end of a short pin is half over it), its baseline just
 * over the line. A pin number of letters (MNT1, G) is only taken there: every one of the 1,771 of a real schematic stood
 * so, 0.8 pt over its pin, while the number of the part next door stands over that part's body, past the pin's end.
 */
function onPinGap(item: { s: CircuitVectorSegment; inner: readonly [number, number]; outer: readonly [number, number] }, text: CircuitVectorText): number | null {
  const horizontal = Math.abs(item.s.y1 - item.s.y2) < 0.05;
  if (horizontal === text.rotated) return null;
  const [from, to, baseline, line, a, b] = horizontal ? [text.x0, text.x1, text.y1, item.s.y1, item.inner[0], item.outer[0]] : [text.y0, text.y1, text.x1, item.s.x1, item.inner[1], item.outer[1]];
  const over = line - baseline, shared = Math.min(to, Math.max(a, b)) - Math.max(from, Math.min(a, b));
  return shared >= 0.4 * Math.min(to - from, Math.abs(a - b)) - 0.01 && shared > 0 && over >= -1 && over <= Math.max(1.5, text.size * 0.6) ? Math.abs(over) : null;
}
function toSegment(px: number, py: number, s: { x1: number; y1: number; x2: number; y2: number }) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / length2)) : 0;
  return { gap: Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy)), t };
}
const length = (s: CircuitVectorSegment) => dist(s.x1, s.y1, s.x2, s.y2);
/**
 * A word as a line name, written the way the rest of the comparison writes names (^OE3# is OE3#): any word shaped like
 * one (P3V3, I2C_SCL), or a plain word printed in the sheet's name colour (SCL), but never a Ref Des, a value (0Ohm is
 * R:0) or a short word of the title block ("of" in Sheet 3 of 9 on the user's own sheets, 2026-12-01).
 */
function lineNameOf(text: CircuitVectorText, roles: CircuitInkRoles) {
  // One word: a note such as "TEST_EN: Test mode enable, connect to GND" is not a name, though it holds one.
  if (!/^[^\s,:;]+$/.test(text.str.trim())) return null;
  // A maker's part number as these companies write it (CTRL77-1-GP: the reference's own legend reads "GP = Green Part")
  // is a part's label wherever it is printed: under a chip's section it sat by the unconnected pins there and named
  // them, so four pins of one chip read as joined on the user's E1.S sheets (2026-12-02).
  if (/-GP$/i.test(text.str.trim())) return null;
  // Nor is a maker's part number without that ending (an analogue switch's, an ESD diode's): printed under a part by
  // the end of its ground pin's line, or past a diode's far pin, it named those lines, in black like the names on the
  // user's sheets (E1.S, 2026-12-02). A line name is words joined by _ (or carries # / +); a part number is one run of
  // letters and digits, long, with digits in two places or more, or with dashes.
  if (PART_NUMBER_WORD(text.str.trim())) return null;
  const name = circuitNameKey(text.str.trim());
  // Net classes printed along lines (50OHM_NETCLASS1, SENSITIVE_NETCLASS, COMMON on the reference CPU module) are
  // properties of a line, not its name: taken for names they joined unrelated lines (2026-12-01).
  if (!name || name.type === "refdes" || NET_CLASS.test(name.key) || PART_PROPERTY.test(name.key)) return null;
  if (name.type === "net") return name.key;
  return text.colour === roles.name && name.key.length >= 3 && /^[A-Z][A-Z0-9_#+./-]*$/.test(name.key) && name.key !== "DNP" ? name.key : null;
}
const PART_NUMBER_WORD = (word: string) => !/[_#+/]/.test(word) && !RAIL.test(word.toUpperCase()) && /[A-Za-z]/.test(word) && /\d/.test(word)
  && (word.length >= 12 || (word.length >= 9 && (word.match(/\d+/g)?.length ?? 0) >= 2) || (/-/.test(word) && word.replace(/-/g, "").length >= 8));
const NET_CLASS = /NETCLASS|^COMMON$|^\d+OHM(_|$)|^DIFF_?\d+OHM/;
/**
 * Part properties printed beside a part, never a line's name: a rating with its value (MAX_CURRENT=1A, V_GS=20V) and
 * a package (SOT23_3P); the reference CPU module prints them by its transistors (2026-12-01).
 */
const PART_PROPERTY = /=|^SHORT_PIN|^(QFN|DFN|SON|WSON|VSON|UQFN|VQFN|WQFN|XQFN|SOT|SOP|SOIC|SSOP|TSSOP|MSOP|TSOP|QFP|LQFP|TQFP|BGA|FBGA|LGA|WLCSP|CSP|DIP|PLCC|SOD|DPAK)\d/;
/**
 * The direction printed inside an off-page connector (IN, OUT, BI): at the end of every such line, read as a name it
 * made one line of all the reference CPU module's sense lines (2026-12-02).
 */
const PORT_TYPE = /^(IN|OUT|BI|IO|I\/O|INOUT|BIDIR|PASSIVE|TRI)$/;
/** Power and ground names belong to the power symbol at the end of a line, not to a line they happen to sit on. */
const RAIL = /^(A|D|P|S|C)?GND(_|$)|^[+-]?\d+(\.\d+)?V\d*$|^P\d+V\d*|^V(CC|DD|SS|IN)(_|$)/;
/** How far a point is from a text's box (0 inside it). */
const textGap = (text: CircuitVectorText, x: number, y: number) => Math.hypot(Math.max(0, text.x0 - x, x - text.x1), Math.max(0, text.y0 - y, y - text.y1));
const axial = (s: CircuitVectorSegment) => Math.abs(s.x1 - s.x2) < 0.05 || Math.abs(s.y1 - s.y2) < 0.05;

class Union {
  private parent = new Map<string, string>();
  find(key: string): string {
    if (!this.parent.has(key)) this.parent.set(key, key);
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    for (let node = key; this.parent.get(node) !== root;) { const next = this.parent.get(node)!; this.parent.set(node, root); node = next; }
    return root;
  }
  join(a: string, b: string) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.parent.set(ra, rb); }
}

/** Segments bucketed on a coarse grid, so "what touches this point" does not scan the whole sheet. */
class SegmentGrid {
  private cells = new Map<string, number[]>();
  constructor(private readonly items: readonly CircuitVectorSegment[], private readonly cell = 12) {
    items.forEach((s, index) => {
      const x0 = Math.floor((Math.min(s.x1, s.x2) - TOL) / cell), x1 = Math.floor((Math.max(s.x1, s.x2) + TOL) / cell);
      const y0 = Math.floor((Math.min(s.y1, s.y2) - TOL) / cell), y1 = Math.floor((Math.max(s.y1, s.y2) + TOL) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const key = `${x},${y}`; const list = this.cells.get(key); if (list) list.push(index); else this.cells.set(key, [index]); }
    });
  }
  /** Indexes of segments that pass within `reach` of the point. */
  near(px: number, py: number, reach = TOL): number[] {
    const found = new Set<number>();
    const x0 = Math.floor((px - reach) / this.cell), x1 = Math.floor((px + reach) / this.cell), y0 = Math.floor((py - reach) / this.cell), y1 = Math.floor((py + reach) / this.cell);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const index of this.cells.get(`${x},${y}`) ?? []) {
      if (!found.has(index) && toSegment(px, py, this.items[index]).gap <= reach) found.add(index);
    }
    return [...found];
  }
}

const tally = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

/** Inks given to the strokes of a one-colour drawing once they are told apart by the order they are drawn in. */
const WIRE_INK = "#wire", PART_INK = "#part";
const separated = new WeakMap<CircuitVectorPage, CircuitVectorPage>();
/**
 * A drawing printed in one colour (the reference CPU module schematic draws wires, pins, outlines and words all black,
 * 2026-12-01) is read by the order it is drawn in: OrCAD prints every wire of a sheet in one run, before the frame and the
 * parts (sheet 20: strokes 0–217 of 1,267 are the wires). The run is the strokes from the first to the last one a junction
 * dot sits on, stretched over neighbouring straight strokes of the wires' width; its strokes are the wires, every other
 * stroke is part artwork (outlines and pins). A run holding a curve, or many slanted strokes, is not trusted: the sheet then
 * stays unread rather than read wrong.
 *
 * A sheet without a junction dot (a connector or a memory channel with a line on every pin and nothing joined: 52 sheets of
 * that module, every DDR channel among them) has no dot to start from, and none of its wires were read (2026-12-17).
 * There the run is the sheet's first one, and it is the wires when most of its strokes end on the end of a short stroke
 * of the rest: a pin.
 */
function separateByOrder(page: CircuitVectorPage): CircuitVectorPage {
  const cached = separated.get(page);
  if (cached) return cached;
  let result = page;
  const straight = page.segments.filter(s => !s.curved);
  const colours = new Map<string, number>();
  for (const s of straight) tally(colours, s.colour);
  const top = [...colours].sort((a, b) => b[1] - a[1])[0];
  const recolour = (run: ReadonlySet<number>) => {
    result = { ...page, segments: page.segments.map(s => ({ ...s, colour: run.has(s.path) ? WIRE_INK : PART_INK })) };
    // The recoloured copy keeps the ruler its page was given (shared with the other page of a pair: ChatGPT review 2026-12-02).
    const scale = pageScales.get(page);
    if (scale) pageScales.set(result, scale);
  };
  if (top && top[1] >= straight.length * 0.9 && page.dots.length < 2) {
    const run = firstRun(page);
    if (run) recolour(run);
  } else if (top && top[1] >= straight.length * 0.9) {
    const grid = new SegmentGrid(straight), dotted: CircuitVectorSegment[] = [];
    for (const dot of page.dots) for (const index of grid.near(dot.x, dot.y, TOL + dot.size / 2)) dotted.push(straight[index]);
    if (dotted.length >= 2) {
      const widths = new Map<string, number>();
      for (const s of dotted) tally(widths, s.width.toFixed(2));
      const wireWidth = [...widths].sort((a, b) => b[1] - a[1])[0][0];
      const byPath = new Map<number, CircuitVectorSegment[]>();
      for (const s of page.segments) byPath.set(s.path, [...(byPath.get(s.path) ?? []), s]);
      const paths = [...byPath.keys()].sort((a, b) => a - b);
      const wireLike = (path: number) => byPath.get(path)!.every(s => !s.curved && axial(s) && s.width.toFixed(2) === wireWidth);
      let low = Infinity, high = -Infinity;
      for (const s of dotted) { if (s.path < low) low = s.path; if (s.path > high) high = s.path; }
      let first = paths.indexOf(low), last = paths.indexOf(high);
      while (first > 0 && wireLike(paths[first - 1])) first--;
      while (last < paths.length - 1 && wireLike(paths[last + 1])) last++;
      const run = new Set(paths.slice(first, last + 1));
      // A slanted stroke among them is a wire when it is as wide as the wires and goes from the end of one to the end of
      // another; else it is a note's leader line (from 「MCU NEED PROBE…」 to the part it speaks of, on that module's sheet of
      // level shifters). One such stroke, and no line of the sheet was read (2026-12-17).
      const inRun = page.segments.filter(s => run.has(s.path)), runGrid = new SegmentGrid(inRun);
      const meets = (s: CircuitVectorSegment, x: number, y: number) => runGrid.near(x, y).some(index => { const other = inRun[index]; return other !== s && (dist(other.x1, other.y1, x, y) <= TOL || dist(other.x2, other.y2, x, y) <= TOL); });
      const corner = (s: CircuitVectorSegment) => s.width.toFixed(2) === wireWidth && meets(s, s.x1, s.y1) && meets(s, s.x2, s.y2);
      const slanted = inRun.filter(s => !s.curved && !axial(s));
      if (inRun.every(s => !s.curved) && slanted.length <= inRun.length / 5) {
        for (const s of slanted) if (!corner(s)) run.delete(s.path);
        recolour(run);
      }
    }
  }
  separated.set(page, result);
  return result;
}
/** The strokes a one-colour sheet without junction dots draws first, when they are its wires (see separateByOrder). */
function firstRun(page: CircuitVectorPage): Set<number> | null {
  const byPath = new Map<number, CircuitVectorSegment[]>();
  for (const s of page.segments) { const list = byPath.get(s.path); if (list) list.push(s); else byPath.set(s.path, [s]); }
  const paths = [...byPath.keys()].sort((a, b) => a - b), width = byPath.get(paths[0])?.[0].width.toFixed(2);
  const run = new Set<number>();
  for (const path of paths) { if (!byPath.get(path)!.every(s => !s.curved && axial(s) && s.width.toFixed(2) === width)) break; run.add(path); }
  const wires = [...run].flatMap(path => byPath.get(path)!), reach = pageScale(page).reach;
  if (wires.length < 8) return null;
  const short = page.segments.filter(s => !run.has(s.path) && !s.curved && axial(s) && length(s) >= 1.5 && length(s) <= PIN_MAX * reach), grid = new SegmentGrid(short);
  const onPin = (x: number, y: number) => grid.near(x, y).some(index => dist(short[index].x1, short[index].y1, x, y) <= TOL || dist(short[index].x2, short[index].y2, x, y) <= TOL);
  return wires.filter(s => onPin(s.x1, s.y1) || onPin(s.x2, s.y2)).length >= wires.length / 2 ? run : null;
}
const best = (map: ReadonlyMap<string, number>, minimum: number) => { let top: string | null = null, score = minimum - 1; for (const [key, value] of map) if (value > score) { top = key; score = value; } return top; };

/**
 * The colour of each kind of stroke, from how strokes meet. Wires are what junction dots sit on (or, on a sheet without
 * dots, the colour whose strokes chain end to end the most); pins are short straight strokes with one end on a wire; the
 * symbol body is what the other end of the pins touches; line names are the text colour printed along wires.
 */
export function circuitInkRoles(drawing: CircuitVectorPage): CircuitInkRoles {
  const page = separateByOrder(drawing);
  const byColour = new Map<string, CircuitVectorSegment[]>();
  for (const segment of page.segments) if (!segment.curved) byColour.set(segment.colour, [...(byColour.get(segment.colour) ?? []), segment]);
  const grids = new Map([...byColour].map(([colour, list]) => [colour, new SegmentGrid(list)]));
  // Dots in an ink of their own first (red on blue wires): a transistor's symbol has dots in its own ink where its inner
  // strokes meet, and on a sheet of eight dual transistors those outnumbered the junctions: the symbols were read as the
  // wiring and the wires as a part, so eight resistors had the wrong pins (2026-12-17).
  const dotHits = new Map<string, number>(), ownInk = new Map<string, number>();
  for (const dot of page.dots) for (const [colour, grid] of grids) if (grid.near(dot.x, dot.y, TOL + dot.size / 2).length >= 2) { tally(ownInk, colour); if (dot.colour !== colour) tally(dotHits, colour); }
  let wire = best(dotHits, 2) ?? best(ownInk, 2);
  if (!wire) {
    // No junction dots: wires and pins are the strokes whose ends meet the ends of strokes of another colour (a wire ends
    // on a pin; a symbol's corners meet only its own outline). Of those two, wires are the longer strokes.
    const contacts = new Map<string, number>();
    for (const [colour, list] of byColour) for (const s of list) {
      if (!axial(s)) continue;
      for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) if ([...grids].some(([other, grid]) => other !== colour && grid.near(x, y).some(i => { const o = byColour.get(other)![i]; return dist(o.x1, o.y1, x, y) <= TOL || dist(o.x2, o.y2, x, y) <= TOL; }))) tally(contacts, colour);
    }
    const median = (colour: string) => { const lengths = byColour.get(colour)!.map(length).sort((a, b) => a - b); return lengths[Math.floor(lengths.length / 2)] ?? 0; };
    wire = [...contacts].filter(([, count]) => count >= 4).sort((a, b) => median(b[0]) - median(a[0]))[0]?.[0] ?? null;
  }
  if (!wire) return { wire: null, pin: null, body: null, name: null };
  const wireGrid = grids.get(wire)!;
  const pinHits = new Map<string, number>(), pinMax = PIN_MAX * pageScale(page).reach;
  for (const [colour, list] of byColour) {
    if (colour === wire) continue;
    for (const s of list) {
      if (!axial(s) || length(s) < 1.5 || length(s) > pinMax) continue;
      const ends = [wireGrid.near(s.x1, s.y1).length > 0, wireGrid.near(s.x2, s.y2).length > 0];
      if (ends[0] !== ends[1]) tally(pinHits, colour);
    }
  }
  const pin = best(pinHits, 3);
  let body: string | null = null;
  if (pin) {
    const bodyHits = new Map<string, number>();
    for (const s of byColour.get(pin)!) {
      if (!axial(s) || length(s) > pinMax) continue;
      const inner = wireGrid.near(s.x1, s.y1).length ? [s.x2, s.y2] : wireGrid.near(s.x2, s.y2).length ? [s.x1, s.y1] : null;
      if (!inner) continue;
      for (const [colour, grid] of grids) if (colour !== wire && grid.near(inner[0], inner[1]).some(index => byColour.get(colour)![index] !== s)) tally(bodyHits, colour);
    }
    body = best(bodyHits, 2) ?? pin;
  }
  if (!pin) return { wire, pin: null, body: null, name: null };
  return { wire, pin, body, name: nameColour(page, structureOf(page, { wire, pin, body })) };
}

type Pin = { index: number; s: CircuitVectorSegment; outer: [number, number]; inner: [number, number]; key: string; number: string; shape: string | null; numberAt?: number };
type Box = { x0: number; y0: number; x1: number; y1: number };
/** `centre`: the middle of the circle of a test point drawn as a circle on a pin. */
type PartSymbol = Box & { pins: Pin[]; ref: string; outline: Box; centre?: [number, number]; byPlace?: boolean };
/** A part's number as the name it is compared by: a Ref Des, or the name of its own printed in a Ref Des's place. */
const partName = (symbol: PartSymbol) => !symbol.ref ? null : symbol.byPlace ? { type: "refdes" as const, key: symbol.ref.trim().toUpperCase() } : circuitNameKey(symbol.ref);
/** Everything read from a page before its line names: lines, pins with their numbers, parts with their Ref Des. */
interface PageStructure {
  wires: CircuitVectorSegment[]; wireGrid: SegmentGrid; nets: Union; pins: Pin[]; symbols: Map<string, PartSymbol>;
  usedTexts: Set<number>; takenRefs: Set<number>; freeEnds: Array<{ x: number; y: number; wire: number }>; outlines: Box[];
  /** Small circles drawn on the page (round power symbols, test pads). */
  rings: CircuitVectorDot[];
  /** Where lines meet the page's ground symbols. */
  grounds: Array<[number, number]>;
  /** Triangle power symbols: the point (apex) and the middle of the side the line comes to (foot). */
  triangles: Array<{ apex: [number, number]; foot: [number, number] }>;
  /** The name of each power symbol (triangle or round), with the line it names. */
  symbolNames: Map<CircuitVectorText, string>;
  /** The round power symbols among them: the circle and its name. */
  roundSymbols: Array<{ ring: NonNullable<CircuitVectorPage["rings"]>[number]; word: CircuitVectorText }>;
  /** Words printed with a Ref Des (the part's value, package and notes). */
  partLabels: Set<number>;
  /** ... and the Ref Des (its place among the words) each of them was printed with. */
  labelOwner: Map<number, number>;
  /** Words shaped like a Ref Des that are not pin numbers: each should name a part. */
  refWords: number;
  /** Words shaped like a Ref Des that are the type of several parts of the page (see where they are found). */
  typeWords: string[];
  /** Words shaped like a Ref Des that number or name pins (see CircuitPageNetlist.pinWords). */
  pinWords: string[];
  /** Ref Des printed for a part, with no part found for them. */
  looseRefs: string[];
  /** Crosses drawn over a part (two slanted strokes crossing in their middles): where each is. */
  crosses: Box[];
  /** Pins with a no-connect mark (a small cross) on their free end: left unconnected on purpose. */
  noConnect: Set<Pin>;
  /** The page's ruler (pageScale). */
  scale: { reach: number; snug: number };
}

/**
 * Crosses drawn over parts: the user's company marks a part not fitted with a red X over it, often with no word at all,
 * where the reference writes NOPOP (2026-12-01, owner: 「零件直接打叉你應該也要能夠比得出來，我在 TPM 跟 FIO 上面都有發現你沒有做到」).
 * Two slanted strokes of one colour crossing each other between 20 % and 80 % of their length, about as long as each
 * other. A no-connect mark on a pin is a cross too, but smaller (4.6 pt strokes on the user's sheets, against 7–14 pt):
 * found with `min` NC_MIN and `max` CROSS_MIN.
 */
function findCrosses(segments: readonly CircuitVectorSegment[], reach = 1, min = CROSS_MIN, max = Infinity) {
  const slanted = segments.filter(s => !s.curved && Math.abs(s.x1 - s.x2) > 0.3 && Math.abs(s.y1 - s.y2) > 0.3 && length(s) >= min * reach && length(s) < max * reach);
  const used = new Set<CircuitVectorSegment>(), crosses: Box[] = [];
  for (let a = 0; a < slanted.length; a++) for (let b = a + 1; b < slanted.length; b++) {
    const p = slanted[a], q = slanted[b];
    if (p.colour !== q.colour || used.has(p) || used.has(q)) continue;
    const lp = length(p), lq = length(q);
    if (Math.max(lp, lq) > Math.min(lp, lq) * 1.6) continue;
    // Both arms are drawn with one pen: a heavy cross over an amplifier crosses the thin sides of its triangle too, and taken
    // for arms of the cross those sides were gone, with the supply pins that end on them (2026-12-17).
    if (Math.abs(p.width - q.width) > 0.1 * Math.max(p.width, q.width)) continue;
    const d = (q.y2 - q.y1) * (p.x2 - p.x1) - (q.x2 - q.x1) * (p.y2 - p.y1);
    if (Math.abs(d) < 1e-6) continue;
    const along = ((q.x2 - q.x1) * (p.y1 - q.y1) - (q.y2 - q.y1) * (p.x1 - q.x1)) / d, across = ((p.x2 - p.x1) * (p.y1 - q.y1) - (p.y2 - p.y1) * (p.x1 - q.x1)) / d;
    if (along < 0.2 || along > 0.8 || across < 0.2 || across > 0.8) continue;
    // A stroke of a hatching (two or more strokes of its ink running the same way beside it) crossed by a stroke that
    // runs alone is no cross: the slanted lead of a pin crossing the hatching of a round mounting hole read as that hole
    // crossed out, in one drawing of the user's riser board and not in the other (2026-12-02). A row of crosses (no-connect
    // marks on pins 3.6 pt apart) has as many strokes each way: both arms have neighbours, and each is a cross.
    const hatched = (s: CircuitVectorSegment) => {
      const size = length(s), mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
      let beside = 0;
      for (const t of slanted) {
        if (t === s || t.colour !== s.colour) continue;
        const other = length(t), turn = Math.abs((s.x2 - s.x1) * (t.y2 - t.y1) - (s.y2 - s.y1) * (t.x2 - t.x1)) / (size * other);
        if (turn < 0.05 && dist(mx, my, (t.x1 + t.x2) / 2, (t.y1 + t.y2) / 2) <= Math.max(size, other) * 1.2 && ++beside >= 2) return true;
      }
      return false;
    };
    if (hatched(p) !== hatched(q)) continue;
    used.add(p); used.add(q);
    crosses.push({ x0: Math.min(p.x1, p.x2, q.x1, q.x2), y0: Math.min(p.y1, p.y2, q.y1, q.y2), x1: Math.max(p.x1, p.x2, q.x1, q.x2), y1: Math.max(p.y1, p.y2, q.y1, q.y2) });
  }
  return { crosses, strokes: used };
}
const structures = new WeakMap<CircuitVectorPage, { key: string; value: PageStructure }>();
/** Read once per page and set of colours: circuitInkRoles needs it to find the name colour, and the netlist again. */
function structureOf(page: CircuitVectorPage, roles: { wire: string; pin: string; body: string | null }) {
  const key = `${roles.wire}|${roles.pin}|${roles.body}`, cached = structures.get(page);
  if (cached?.key === key) return cached.value;
  const value = readStructure(page, roles);
  structures.set(page, { key, value });
  return value;
}

/**
 * Wires meeting end to end are one line, a junction dot joins every wire through it, a crossing without a dot does not
 * join. A pin's free end on a wire puts it on that line; two pins whose free ends meet are joined. Pin numbers are the
 * short labels beside each pin; Ref Des the label nearest each symbol.
 */
function readStructure(page: CircuitVectorPage, roles: { wire: string; pin: string; body: string | null }): PageStructure {
  const scale = pageScale(page), { reach } = scale;
  // A cross over a part is a mark, never a wire, pin or outline (drawn in the wire colour it would join two lines).
  const { crosses, strokes } = findCrosses(page.segments, reach);
  const drawn = page.segments.filter(segment => !strokes.has(segment));
  const straight = drawn.filter(segment => !segment.curved);
  const wires = straight.filter(segment => segment.colour === roles.wire);
  const pinColour = straight.filter(segment => segment.colour === roles.pin);
  const wireGrid = new SegmentGrid(wires);
  // Parts not fitted are drawn in another ink on some sheets (light green, pins in the usual pin ink, on the E1.S reference
  // and its redraw: seven resistors of one sheet read as numbers with no part, 2026-12-02). An ink is an outline's too
  // when two pins or more run from a line's end to a stroke of it.
  const alsoBody = new Set<string>();
  if (roles.body && roles.pin !== roles.body && roles.pin !== roles.wire) {
    const others = straight.filter(segment => segment.colour !== roles.wire && segment.colour !== roles.pin && segment.colour !== roles.body && segment.colour !== "#000000");
    const otherGrid = new SegmentGrid(others), seen = new Map<string, number>();
    for (const s of pinColour) {
      if (!axial(s) || length(s) < 1.5 || length(s) > PIN_MAX * reach) continue;
      const ends: Array<[number, number]> = [[s.x1, s.y1], [s.x2, s.y2]], onWire = ends.map(([x, y]) => wireGrid.near(x, y).length > 0);
      if (onWire[0] === onWire[1]) continue;
      const [x, y] = ends[onWire[0] ? 1 : 0];
      for (const colour of new Set(otherGrid.near(x, y).map(index => others[index].colour))) seen.set(colour, (seen.get(colour) ?? 0) + 1);
    }
    for (const [colour, count] of seen) if (count >= 2) alsoBody.add(colour);
  }
  // Symbol outlines include their arcs (the curved plate of a polarised capacitor, a transistor's circle).
  const body = drawn.filter(segment => segment.colour === roles.body || alsoBody.has(segment.colour));
  const bodyGrid = new SegmentGrid(body);
  const nets = new Union();
  // Wires meeting end to end, and wires through one junction dot.
  wires.forEach((s, a) => { for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) for (const b of wireGrid.near(x, y)) {
    if (b === a) continue;
    const other = wires[b], end = dist(x, y, other.x1, other.y1) <= TOL || dist(x, y, other.x2, other.y2) <= TOL;
    if (end) nets.join(wireKey(a), wireKey(b));
  } });
  for (const dot of page.dots) { const through = wireGrid.near(dot.x, dot.y, TOL + dot.size / 2); for (const index of through.slice(1)) nets.join(wireKey(through[0]), wireKey(index)); }
  // A wire ending on the middle of another one: joined only where a dot marks it (OrCAD draws one at every such joint).
  // Pins: short straight strokes of the pin colour with one end on a symbol body and the other free.
  const shapes = new Union();
  const joinReach = TOL * scale.snug;
  const bodyPaths = new Map<number, number[]>();
  body.forEach((s, index) => bodyPaths.set(s.path, [...(bodyPaths.get(s.path) ?? []), index]));
  // A symbol's circle: one path of arcs closing on itself, up to eight times the sheet's usual lettering in radius (a
  // transistor's is about two, a mounting hole's about five; a ring drawn round a whole block is no symbol).
  const letterSizes = page.texts.map(text => text.size).sort((a, b) => a - b), lettering = letterSizes.length ? letterSizes[Math.floor(letterSizes.length / 2)] : 4;
  const circles: Array<{ arcs: number[]; cx: number; cy: number; radius: number }> = [], circleOf = new Map<number, number>();
  for (const indexes of bodyPaths.values()) {
    const arcs = indexes.filter(index => body[index].curved);
    if (arcs.length < 3 || arcs.length !== indexes.length) continue;
    const ends = arcs.flatMap(index => [[body[index].x1, body[index].y1], [body[index].x2, body[index].y2]]);
    const cx = ends.reduce((sum, [x]) => sum + x, 0) / ends.length, cy = ends.reduce((sum, [, y]) => sum + y, 0) / ends.length;
    const radii = ends.map(([x, y]) => dist(x, y, cx, cy)), radius = radii.reduce((sum, r) => sum + r, 0) / radii.length;
    if (radius < 0.8 * scale.snug || radius > 8 * lettering || radii.some(r => Math.abs(r - radius) > 0.1 * radius)) continue;
    for (const index of arcs) circleOf.set(index, circles.length);
    circles.push({ arcs, cx, cy, radius });
  }
  // Two circles are two parts however near they are drawn: two test pads stacked 0.1 pt apart read as one part of two
  // pins, and the second pad's number was left over (the reference's E1.S sheet, 2026-12-02).
  const apartCircles = (one: number, two: number) => circleOf.has(one) && circleOf.has(two) && circleOf.get(one) !== circleOf.get(two);
  body.forEach((s, a) => { for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) for (const b of bodyGrid.near(x, y, joinReach)) if (b !== a && !apartCircles(a, b)) shapes.join(`b${a}`, `b${b}`); });
  for (const indexes of bodyPaths.values()) for (const index of indexes.slice(1)) shapes.join(`b${indexes[0]}`, `b${index}`);
  // A transistor's gate is drawn apart from its channel, inside the symbol's circle and touching no other stroke: the gate
  // with its pin read as a part of its own without a number, and the transistor as having no gate pin (both halves of the
  // dual transistors on the user's E1.S sheets, 2026-12-02). Every stroke with an end inside a symbol's circle is a piece
  // of that symbol.
  for (const circle of circles) {
    for (const index of bodyGrid.near(circle.cx, circle.cy, circle.radius + 0.3)) {
      const s = body[index];
      if (apartCircles(circle.arcs[0], index)) continue;
      if (dist(s.x1, s.y1, circle.cx, circle.cy) <= circle.radius + 0.3 || dist(s.x2, s.y2, circle.cx, circle.cy) <= circle.radius + 0.3) shapes.join(`b${circle.arcs[0]}`, `b${index}`);
    }
  }
  const pins: Pin[] = [];
  const groundPoints = groundSymbols(page, roles.wire, reach);
  const onGround = ([x, y]: readonly [number, number]) => groundPoints.some(([gx, gy]) => dist(x, y, gx, gy) <= TOL);
  pinColour.forEach((s, index) => {
    if (!axial(s) || length(s) < 1.5 || length(s) > PIN_MAX * reach) return;
    const ends: Array<[number, number]> = [[s.x1, s.y1], [s.x2, s.y2]];
    const onWire = ends.map(([x, y]) => wireGrid.near(x, y).length > 0);
    // When pins and bodies share a colour, a pin's own stroke is not its body.
    const onBody = ends.map(([x, y]) => bodyGrid.near(x, y).filter(b => body[b] !== s));
    // A pin whose free end is the ground symbol itself, no line between (the ground pin of every buffer of the reference CPU
    // module, the lower plate of its bulk capacitors, 2026-12-17): where parts and symbols are drawn in one ink, both of its
    // ends are on something drawn, and it was no pin.
    const grounded = !onWire[0] && !onWire[1] && onBody[0].length && onBody[1].length ? ends.findIndex(onGround) : -1;
    if (grounded >= 0 && !onGround(ends[1 - grounded])) {
      const own = onBody[1 - grounded].filter(b => !(axial(body[b]) && onGround([(body[b].x1 + body[b].x2) / 2, (body[b].y1 + body[b].y2) / 2])));
      if (own.length) pins.push({ index, s, outer: ends[grounded], inner: ends[1 - grounded], key: `p${index}`, number: "", shape: shapes.find(`b${own[0]}`) });
      return;
    }
    // A pin drawn on into its part, to the contact of a switch or the winding of a choke: the part is what it goes into.
    if (onWire[0] !== onWire[1] && roles.pin === roles.body) {
      const from = onWire[0] ? 0 : 1;
      if (!onBody[1 - from].length) {
        const [ox, oy] = ends[from], [ix, iy] = ends[1 - from];
        const crossed = bodyGrid.near((ox + ix) / 2, (oy + iy) / 2, length(s) / 2).map(b => {
          const t = body[b];
          if (t === s || t.curved || !axial(t) || (Math.abs(t.x1 - t.x2) < 0.05) === (Math.abs(ox - ix) < 0.05)) return null;
          const at: [number, number] = Math.abs(t.x1 - t.x2) < 0.05 ? [t.x1, oy] : [ox, t.y1];
          return toSegment(at[0], at[1], t).gap <= 0.1 && toSegment(at[0], at[1], s).gap <= 0.1 && dist(at[0], at[1], ox, oy) > 1 ? { b, away: dist(at[0], at[1], ox, oy) } : null;
        }).filter((hit): hit is { b: number; away: number } => hit !== null).sort((p, q) => p.away - q.away)[0];
        if (crossed) { pins.push({ index, s, outer: ends[from], inner: ends[1 - from], key: `p${index}`, number: "", shape: shapes.find(`b${crossed.b}`) }); return; }
      }
    }
    const outerIndex = onWire[0] && !onWire[1] ? 0 : onWire[1] && !onWire[0] ? 1 : onBody[0].length && !onBody[1].length ? 1 : onBody[1].length && !onBody[0].length ? 0 : -1;
    if (outerIndex < 0) return;
    if (roles.pin === roles.body && !onBody[1 - outerIndex].length) return;
    const innerHits = onBody[1 - outerIndex];
    const shape = innerHits.length ? shapes.find(`b${innerHits[0]}`) : null;
    pins.push({ index, s, outer: ends[outerIndex], inner: ends[1 - outerIndex], key: `p${index}`, number: "", shape });
  });
  // Where pins and parts share one ink, a short stroke of a part with one end on it and the other free looks like a pin left
  // open: the plate of a transistor's gate, the mark inside a Schmitt trigger. A stroke another pin runs up against is part
  // of the part, and so is one lying within the outline of a part that has lines on its pins (2026-12-17).
  if (roles.pin === roles.body) {
    const wired = pins.filter(item => wireGrid.near(item.outer[0], item.outer[1]).length > 0), open = new Set(pins.filter(item => item.shape && !wired.includes(item) && !onGround(item.outer)));
    if (open.size && wired.length) {
      const boxes = new Map<string, Box>();
      for (const item of wired) if (item.shape && !boxes.has(item.shape)) boxes.set(item.shape, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
      const strokes = new Set(pins.map(item => item.s));
      body.forEach((s, index) => { const box = strokes.has(s) ? undefined : boxes.get(shapes.find(`b${index}`)); if (box) { grow(box, s.x1, s.y1); grow(box, s.x2, s.y2); } });
      const within = (item: Pin, box: Box) => [item.outer, item.inner].every(([x, y]) => x > box.x0 - 0.1 && x < box.x1 + 0.1 && y > box.y0 - 0.1 && y < box.y1 + 0.1);
      const plate = (item: Pin) => wired.some(other => other !== item && toSegment(other.inner[0], other.inner[1], item.s).gap <= TOL && dist(other.inner[0], other.inner[1], item.outer[0], item.outer[1]) > 0.1);
      const drop = new Set([...open].filter(item => plate(item) || [...boxes.values()].some(box => box.x1 - box.x0 < page.width / 2 && within(item, box))));
      if (drop.size) for (let at = pins.length - 1; at >= 0; at--) if (drop.has(pins[at])) pins.splice(at, 1);
    }
    // The windings of a dual choke are two pieces in one box, their pins drawn on through its sides: one part (2026-12-17).
    // (So is a crystal between its plates, or a switch at its contacts, in a box that has other pins on its sides.)
    const around = new Map<string, Box>(), boxOf = new Map<number, Box>(), pinStroke = new Set(pins.map(item => item.s));
    body.forEach((s, index) => { const shape = shapes.find(`b${index}`); if (pinStroke.has(s) || s.curved || !axial(s)) return; const box = around.get(shape) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; grow(box, s.x1, s.y1); grow(box, s.x2, s.y2); around.set(shape, box); boxOf.set(index, box); });
    for (const item of pins) {
      if (!item.shape) continue;
      const [ox, oy] = item.outer, [ix, iy] = item.inner;
      const side = bodyGrid.near((ox + ix) / 2, (oy + iy) / 2, length(item.s) / 2).find(b => {
        const t = body[b], upright = Math.abs(t.x1 - t.x2) < 0.05, box = boxOf.get(b);
        if (!box || t.curved || !axial(t) || upright === (Math.abs(ox - ix) < 0.05) || length(t) < 8 || box.x1 - box.x0 > page.width / 3 || box.x1 - box.x0 < 8 || box.y1 - box.y0 < 8) return false;
        const at: [number, number] = upright ? [t.x1, oy] : [ox, t.y1];
        return toSegment(at[0], at[1], t).gap <= 0.1 && toSegment(at[0], at[1], item.s).gap <= 0.1 && ix > box.x0 && ix < box.x1 && iy > box.y0 && iy < box.y1;
      });
      if (side !== undefined) shapes.join(`b${side}`, item.shape);
    }
    for (const item of pins) if (item.shape) item.shape = shapes.find(item.shape);
  }
  // A pin ending on a symbol's circle ends on the curve, between the ends of its arcs: only the one pin of a round
  // mounting hole drawn to an arc's end was the hole's, the other eight belonged to no part (the user's riser board,
  // 2026-12-02).
  // ... or on the square that holds the circle, heading into it: the hole's pins all stop on one upright line, the
  // outer ones 1.6 pt short of the curve.
  for (const item of pins) {
    if (item.shape) continue;
    const [x, y] = item.inner, dx = x - item.outer[0], dy = y - item.outer[1];
    const circle = circles.find(({ cx, cy, radius }) => {
      if (Math.abs(dist(x, y, cx, cy) - radius) <= TOL) return true;
      // (A test point's small circle hung below its pin has that pin, and the next one's, at the very corner of its square:
      // which of the two is its own is told further on.)
      const side = radius < lettering ? radius * 0.8 : radius;
      if (Math.abs(dx) > Math.abs(dy)) return Math.abs(y - cy) <= side && Math.abs(x - (dx > 0 ? cx - radius : cx + radius)) <= TOL;
      return Math.abs(x - cx) <= side && Math.abs(y - (dy > 0 ? cy - radius : cy + radius)) <= TOL;
    });
    if (circle) item.shape = shapes.find(`b${circle.arcs[0]}`);
  }
  // A negated pin (OE#, RESET#, MR#) is drawn with a small circle between the pin and the part: the pin's stroke ends on
  // the circle, not on the body, so the pin belonged to no part and was dropped. Every such pin of the reference's E1.S
  // sheets read as "only the other drawing has this pin" (a switch's pin 6, a reset chip's pins 1 and 3, the enables of
  // four clock buffers; 2026-12-02). The body just past the circle is the pin's part. The circle is an outline, or a disc
  // filled white with an outline (the reference's library, stored as a filled circle like a junction dot).
  // (Circles that belong to a pin, so that none of them is taken for a power symbol.)
  const pinCircles: Array<[number, number]> = [];
  for (const item of pins) {
    if (item.shape) continue;
    const dx = item.inner[0] - item.outer[0], dy = item.inner[1] - item.outer[1], size = Math.hypot(dx, dy) || 1, ux = dx / size, uy = dy / size;
    // (A junction dot is a filled circle too: it lies on its lines, a pin's circle on none.)
    const onLine = (dot: { x: number; y: number; size: number }) => wireGrid.near(dot.x, dot.y, dot.size).some(index => toSegment(dot.x, dot.y, wires[index]).gap <= dot.size / 2);
    const bubble = [...(page.rings ?? []), ...page.dots.filter(dot => !onLine(dot))].find(ring => ring.size <= 4 * reach && dist(item.inner[0] + ux * ring.size / 2, item.inner[1] + uy * ring.size / 2, ring.x, ring.y) <= TOL + 0.5 * reach);
    if (!bubble) continue;
    const hits = bodyGrid.near(item.inner[0] + ux * bubble.size, item.inner[1] + uy * bubble.size, TOL + 0.4 * reach);
    if (hits.length) { item.shape = shapes.find(`b${hits[0]}`); pinCircles.push([bubble.x, bubble.y]); }
  }
  // ... and the circle may be all there is of the pin: a line ends on one side of it and the part begins on the other (the
  // strobes of every memory sheet of the reference CPU module: 53 pins a sheet belonged to no part, 2026-12-17).
  {
    const taken = new SegmentGrid(pins.map(item => item.s));
    (page.rings ?? []).forEach(({ x: cx, y: cy, size }, at) => {
      if (size > 7 * reach) return;
      for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ex = cx - ux * size / 2, ey = cy - uy * size / 2, fx = cx + ux * size / 2, fy = cy + uy * size / 2;
        const ended = wireGrid.near(ex, ey).some(index => { const s = wires[index]; return (dist(s.x1, s.y1, ex, ey) <= TOL || dist(s.x2, s.y2, ex, ey) <= TOL) && Math.abs(uy ? s.x1 - s.x2 : s.y1 - s.y2) < 0.05; });
        if (!ended || wireGrid.near(fx, fy).length || taken.near(ex, ey).length) continue;
        const behind = bodyGrid.near(fx, fy).filter(index => !body[index].curved);
        if (!behind.length) continue;
        pinCircles.push([cx, cy]);
        pins.push({ index: -100000 - at, s: { x1: ex, y1: ey, x2: fx, y2: fy, colour: roles.pin, width: 0, path: -1 }, outer: [ex, ey], inner: [fx, fy], key: `o${at}`, number: "", shape: shapes.find(`b${behind[0]}`) });
        return;
      }
    });
  }
  // A test point drawn as a small circle straight on the end of a line, its Ref Des beside it (TP30 on the user's CPU
  // module sheet, 2026-12-01): a part of one pin. A circle whose nearest word is a line name is a power symbol instead.
  const ringEnds = wires.flatMap(s => [[s.x1, s.y1], [s.x2, s.y2]] as Array<[number, number]>);
  // The pin each circle belongs to. The user's library hangs the circle below its pin's end, 1.9 pt off, and stacks test
  // points 3.8 pt apart: a circle sits exactly as near to the next point's pin as to its own, and 88 test points of their
  // CPU module read with the lines of two neighbours exchanged (2026-12-17). One library draws them all alike, so the
  // place of the circle from the pin that most pairs of the sheet share goes first, the nearest pin after that.
  const stems = new Map<number, Pin>();
  {
    const pairs = (page.rings ?? []).flatMap((ring, index) => ringEnds.some(([x, y]) => dist(x, y, ring.x, ring.y) <= ring.size / 2 + 1.5 * reach) ? []
      : pins.filter(item => !item.shape && dist(item.inner[0], item.inner[1], ring.x, ring.y) <= ring.size / 2 + 2.5 * reach)
        .map(item => ({ index, item, gap: dist(item.inner[0], item.inner[1], ring.x, ring.y), way: `${Math.round((ring.x - item.inner[0]) * 2)},${Math.round((ring.y - item.inner[1]) * 2)}` })));
    const usual = new Map<string, number>(), given = new Set<Pin>();
    for (const pair of pairs) tally(usual, pair.way);
    for (const pair of pairs.sort((a, b) => usual.get(b.way)! - usual.get(a.way)! || a.gap - b.gap)) if (!stems.has(pair.index) && !given.has(pair.item)) { stems.set(pair.index, pair.item); given.add(pair.item); }
  }
  (page.rings ?? []).forEach((ring, index) => {
    const end = ringEnds.find(([x, y]) => dist(x, y, ring.x, ring.y) <= ring.size / 2 + 1.5 * reach);
    // The user's library draws a test point as a pin and a circle, the pin stopping 0.7 pt short of the circle (on
    // their CPU module, 2026-12-02): that pin is the test point's.
    const stem = end ? undefined : stems.get(index);
    if (!end && !stem) return;
    let nearest: CircuitVectorText | null = null, gap = 14 * reach;
    for (const text of page.texts) { const away = textGap(text, ring.x, ring.y); if (away < gap && circuitNameKey(text.str.trim())) { gap = away; nearest = text; } }
    if (!nearest || circuitTokenType(nearest.str) !== "refdes") return;
    if (stem) { stem.shape = `ring${index}`; return; }
    if (!end) return;
    const s: CircuitVectorSegment = { x1: end[0], y1: end[1], x2: ring.x, y2: ring.y, colour: roles.pin, width: 0, path: -1 };
    pins.push({ index: -1 - index, s, outer: end, inner: [ring.x, ring.y], key: `t${index}`, number: "", shape: `ring${index}` });
  });
  // A capacitor's two plates do not touch, so each plate with its pin reads as a part of one pin (the user's own sheets,
  // 2026-12-01: 30 of 101 parts on a page without a Ref Des, all second plates). Small shapes this close are one part;
  // separate parts sit at least a pin length apart.
  const sizes = new Map<string, Box & { pins: number }>();
  // A shape's size is its own strokes, not its pin's (pins and outlines share one ink on some sheets).
  const pinStrokes = new Set(pins.map(item => item.s));
  const measure = () => {
    sizes.clear();
    for (const item of pins) if (item.shape) { const entry = sizes.get(item.shape) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pins: 0 }; entry.pins++; sizes.set(item.shape, entry); }
    body.forEach((s, index) => { const entry = pinStrokes.has(s) ? undefined : sizes.get(shapes.find(`b${index}`)); if (entry) { grow(entry, s.x1, s.y1); grow(entry, s.x2, s.y2); } });
  };
  measure();
  // Each plate carries one pin; two resistors side by side carry two each and stay two parts (ChatGPT review 2026-12-01).
  // The two halves of one part (a capacitor's plates, the two boxes of the user's virtual short) have their pins pointing
  // away from each other; two test points stacked 1 pt apart on the reference CPU module both point the same way and read
  // as one part joining their lines (2026-12-02).
  const small = [...sizes].filter(([, entry]) => entry.pins === 1);
  const heading = new Map<string, { dx: number; dy: number; x: number; y: number }>();
  for (const item of pins) if (item.shape && sizes.get(item.shape)?.pins === 1) { const dx = item.outer[0] - item.inner[0], dy = item.outer[1] - item.inner[1], length = Math.hypot(dx, dy) || 1; heading.set(item.shape, { dx: dx / length, dy: dy / length, x: item.inner[0], y: item.inner[1] }); }
  // ... and the second half lies on the far side of the first from its pin, on that pin's axis: two test points stacked
  // with their pins one left and one right are two parts (ChatGPT review, 2026-12-02).
  const apart = (a: string, b: string) => {
    const one = heading.get(a), two = heading.get(b);
    if (!one || !two || one.dx * two.dx + one.dy * two.dy >= -0.9) return false;
    const ex = two.x - one.x, ey = two.y - one.y, across = Math.abs(ex * one.dy - ey * one.dx);
    // On the pin axis within 1.5 pt: two square test points 3 pt off the axis are two parts however big (ChatGPT review 2026-12-02).
    return ex * one.dx + ey * one.dy < 0 && across <= 1.5 * reach;
  };
  // Each half pairs once: a plate that could pair with two others (one plate left, two offset 1 pt up and down on the
  // right) stays apart rather than making one part of three (ChatGPT review 2026-12-02).
  // Another half a little farther (up to half the gap again) still makes it unclear which is the partner.
  const partners = new Map<string, Array<{ other: string; gap: number }>>(), plateGap = PLATE_GAP * reach;
  for (let a = 0; a < small.length; a++) for (let b = a + 1; b < small.length; b++) {
    const gap = boxGap(small[a][1], small[b][1]);
    if (gap > plateGap * 1.5 || !apart(small[a][0], small[b][0])) continue;
    partners.set(small[a][0], [...(partners.get(small[a][0]) ?? []), { other: small[b][0], gap }]); partners.set(small[b][0], [...(partners.get(small[b][0]) ?? []), { other: small[a][0], gap }]);
  }
  for (const [one, list] of partners) if (list.length === 1 && list[0].gap <= plateGap && partners.get(list[0].other)?.length === 1 && one < list[0].other) shapes.join(one, list[0].other);
  // A transistor's gate drawn apart from its channel with no circle round them (the reference CPU module): a plate across
  // its one pin, the pieces of the channel right behind it. Read apart, the gate was a part of its own and the transistor
  // had no gate (2026-12-17). Only what has two pins or more is joined to: two plates are a capacitor, settled above.
  {
    const paired = new Set([...partners].filter(([one, list]) => list.length === 1 && partners.get(list[0].other)?.length === 1).map(([one]) => one));
    for (const [one, entry] of small) {
      const way = heading.get(one);
      if (!way || paired.has(one) || !(entry.x1 >= entry.x0)) continue;
      const flat = Math.abs(way.dx) > Math.abs(way.dy), thick = flat ? entry.x1 - entry.x0 : entry.y1 - entry.y0;
      if (thick > 0.5) continue;
      const behind = [...sizes].filter(([other, box]) => other !== one && box.pins >= 2 && boxGap(entry, box) <= plateGap
        && (flat ? (way.dx < 0 ? box.x0 >= entry.x1 - 0.1 : box.x1 <= entry.x0 + 0.1) && Math.min(entry.y1, box.y1) - Math.max(entry.y0, box.y0) >= (entry.y1 - entry.y0) / 2
          : (way.dy < 0 ? box.y0 >= entry.y1 - 0.1 : box.y1 <= entry.y0 + 0.1) && Math.min(entry.x1, box.x1) - Math.max(entry.x0, box.x0) >= (entry.x1 - entry.x0) / 2));
      if (behind.length === 1) shapes.join(one, behind[0][0]);
    }
  }
  for (const item of pins) if (item.shape) item.shape = shapes.find(item.shape);
  splitStackedPlates(pins, body, shapes, plateGap * 1.5);
  for (const item of pins) for (const wire of wireGrid.near(item.outer[0], item.outer[1])) nets.join(item.key, wireKey(wire));
  for (let a = 0; a < pins.length; a++) for (let b = a + 1; b < pins.length; b++) {
    if (dist(pins[a].outer[0], pins[a].outer[1], pins[b].outer[0], pins[b].outer[1]) <= TOL) nets.join(pins[a].key, pins[b].key);
  }
  // Pin numbers: a short label beside the pin, within its length (a pin name inside the symbol lies past the inner end).
  const lettered = (word: string) => circuitTokenType(word) === "refdes";
  const numberTexts = page.texts.map((text, index) => ({ text, index })).filter(({ text }) => PIN_NUMBER.test(text.str) && !PACKAGE_SIZE.test(text.str) && text.size < 9 * reach).map(entry => ({ ...entry, likeRef: lettered(entry.text.str) }))
    // (Nor the terminal labels inside a four-terminal shunt, T1 and T2 at a third of the size of its pin numbers.)
    .filter(({ text, likeRef }, _at, all) => !likeRef || !/^T[12]$/.test(text.str) || text.size >= 0.5 * (all.map(other => other.text.size).sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0));
  const candidates: Array<{ gap: number; pin: Pin; text: number }> = [];
  const groundStubs = new Set(pins.filter(item => onGround(item.inner)));
  // A word shaped like a Ref Des (R98) printed beside a resistor's pin is its Ref Des, not a pin number: only a part with
  // more pins can have lettered pin numbers, and those have at most two digits (BGA A12, AF34; the reference CPU module
  // sheet printed every resistor's Ref Des along its pin, 2026-12-01).
  const pinCount = new Map<string, number>();
  for (const item of pins) if (item.shape) pinCount.set(item.shape, (pinCount.get(item.shape) ?? 0) + 1);
  for (const item of pins) for (const { text, index, likeRef } of numberTexts) {
    // The stub of a ground symbol has no number; the one beside it is that of the pin the symbol hangs from.
    if (groundStubs.has(item)) continue;
    if (likeRef && (!/^[A-Z]{1,2}\d{1,2}$/.test(text.str) || (pinCount.get(item.shape ?? "") ?? 0) < 3)) continue;
    // A number with a row letter or a row number is a connector's (four pins or more): 1A beside a fuse is its rating.
    // Read as no number, a 28-pin connector left a fifth of the sheet's pins unnumbered, and the whole sheet was not
    // compared by pins (E1.S, 2026-12-02).
    if (ROW_PIN_NUMBER.test(text.str) && (pinCount.get(item.shape ?? "") ?? 0) < 4) continue;
    const gap = pinNumberGap(item, text);
    if (gap !== null) candidates.push({ gap, pin: item, text: index });
  }
  candidates.sort((a, b) => a.gap - b.gap);
  const usedTexts = new Set<number>();
  for (const candidate of candidates) { if (candidate.pin.number || usedTexts.has(candidate.text)) continue; candidate.pin.number = page.texts[candidate.text].str; candidate.pin.numberAt = candidate.text; usedTexts.add(candidate.text); }
  // A ball grid of a hundred columns and more numbers balls with three digits (DF100 beside DF87 and DF88, on the user's CPU
  // module, 2026-12-17). Shaped like a Ref Des, such a word is a pin number when the part has that row's letters on another pin;
  // left over, it named the processor itself, and the same "number" on two sheets was listed as two parts of one number.
  {
    const rows = new Map<string, Set<string>>();
    for (const item of pins) { const row = /^([A-Z]{1,2})\d{1,3}$/.exec(item.number)?.[1]; if (row && item.shape && (pinCount.get(item.shape) ?? 0) >= 20) rows.set(item.shape, (rows.get(item.shape) ?? new Set()).add(row)); }
    if (rows.size) {
      const balls = numberTexts.filter(({ text, index, likeRef }) => likeRef && !usedTexts.has(index) && /^[A-Z]{1,2}\d{3}$/.test(text.str));
      for (const item of pins) {
        const own = item.number ? undefined : rows.get(item.shape ?? "");
        if (!own) continue;
        const horizontal = Math.abs(item.s.y1 - item.s.y2) < 0.05;
        const at = balls.filter(({ text, index }) => !usedTexts.has(index) && own.has(text.str.replace(/\d+$/, "")) && horizontal === !text.rotated)
          .flatMap(entry => {
            // On top of the pin or of the line past its free end, like every pin number: its baseline just over them.
            const { text } = entry, [baseline, from, to] = horizontal ? [text.y1, text.x0, text.x1] : [text.x1, text.y0, text.y1];
            const [over, end, inner] = horizontal ? [item.s.y1 - baseline, item.outer[0], item.inner[0]] : [item.s.x1 - baseline, item.outer[1], item.inner[1]];
            const beyond = Math.max(0, from - Math.max(end, inner), Math.min(end, inner) - to);
            return over >= -1 && over <= text.size * 0.6 && beyond <= text.size ? [{ ...entry, gap: Math.abs(over) + beyond }] : [];
          }).sort((a, b) => a.gap - b.gap)[0];
        if (at) { item.number = at.text.str; item.numberAt = at.index; usedTexts.add(at.index); }
      }
    }
  }
  // A part that numbers some of its pins with letters and a number in a series of its own: the mounting pins of a connector
  // (MNT1, MNT2…), the power pins of a board connector (PWR1_1 … PWR2_6). Shaped like a Ref Des or a line name,
  // such a word is a pin number when it stands where a pin number stands (on top of its pin, within the pin's length), the
  // pin has no other number, the part has three pins or more, and another pin of the same part carries a word of the same
  // letters. Left unread, 2,091 of the 7,619 pins of a real 56-sheet schematic had no number (checked against its netlist),
  // and the word named the connector instead of its own number: eight connectors "all numbered MNT1", listed in red as one
  // number on several parts, on a drawing compared with itself (2026-12-24).
  {
    // (Also the contacts of a power connector numbered by block and place, X-K3_1 … X-K3_6 and Y-K8 … Y-K14: 172 of the 230
    // pins of one sheet of the user's own board, 2026-12-24.) A series is the word without the number it ends in.
    const SERIES = /^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)*$/, seriesOf = (word: string) => /\d$/.test(word) && SERIES.test(word) ? word.replace(/\d+$/, "") : null;
    const words = page.texts.map((text, index) => ({ text, index })).filter(({ text, index }) => !usedTexts.has(index) && text.size < 9 * reach && seriesOf(text.str) !== null && !PACKAGE_SIZE.test(text.str));
    const open = words.length >= 2 ? pins.filter(item => !item.number && item.shape && (pinCount.get(item.shape) ?? 0) >= 3 && !groundStubs.has(item)) : [];
    const found: Array<{ gap: number; pin: Pin; text: number; series: string }> = [];
    for (const item of open) {
      for (const { text, index } of words) {
        const gap = onPinGap(item, text);
        if (gap === null) continue;
        found.push({ gap, pin: item, text: index, series: `${item.shape}|${seriesOf(text.str)}` });
      }
    }
    found.sort((a, b) => a.gap - b.gap);
    const taken = new Map<Pin, (typeof found)[number]>(), spoken = new Set<number>(), members = new Map<string, number>();
    for (const entry of found) { if (taken.has(entry.pin) || spoken.has(entry.text)) continue; taken.set(entry.pin, entry); spoken.add(entry.text); tally(members, entry.series); }
    for (const [item, entry] of taken) {
      if ((members.get(entry.series) ?? 0) < 2) continue;
      item.number = page.texts[entry.text].str; item.numberAt = entry.text; usedTexts.add(entry.text);
    }
  }
  // A transistor or a diode whose pins carry letters instead of numbers (G, D, S; B, C, E; A, K), each printed where a pin
  // number is printed: those are its pin numbers when every pin of the part has one and together they are one of those
  // sets. 110 pins of 38 transistors and diodes of a real schematic had no number at all, so nothing of them was compared
  // (2026-12-24).
  {
    const SETS = ["DGS", "BCE", "AK", "AC"];
    const letters = page.texts.map((text, index) => ({ text, index })).filter(({ text, index }) => !usedTexts.has(index) && text.size < 9 * reach && /^[A-EGKS]$/.test(text.str));
    const groups = new Map<string, Pin[]>();
    if (letters.length >= 2) for (const item of pins) if (item.shape && !groundStubs.has(item)) groups.set(item.shape, [...(groups.get(item.shape) ?? []), item]);
    for (const list of groups.values()) {
      if (list.length < 2 || list.length > 3 || list.some(item => item.number)) continue;
      const found: Array<{ gap: number; pin: Pin; text: number }> = [];
      for (const item of list) for (const { text, index } of letters) { if (usedTexts.has(index)) continue; const gap = onPinGap(item, text); if (gap !== null) found.push({ gap, pin: item, text: index }); }
      found.sort((a, b) => a.gap - b.gap);
      const taken = new Map<Pin, number>(), spoken = new Set<number>();
      for (const entry of found) { if (taken.has(entry.pin) || spoken.has(entry.text)) continue; taken.set(entry.pin, entry.text); spoken.add(entry.text); }
      if (taken.size !== list.length || !SETS.includes([...taken.values()].map(index => page.texts[index].str).sort().join(""))) continue;
      for (const [item, index] of taken) { item.number = page.texts[index].str; item.numberAt = index; usedTexts.add(index); }
    }
  }
  // Two parts drawn touching read as one shape: two test pads one over the other, each with its pin 1, on the reference
  // E1.S sheets; one pad took both numbers' pins and the other pad's Ref Des was left over (2026-12-02). No part has the
  // same pin number twice, so pins of one shape all numbered alike and all leaving it the same way are one part each
  // (a resistor's two ends leave it opposite ways: a stray 1 by its other end is settled further on, case 44).
  {
    const groups = new Map<string, Pin[]>();
    for (const item of pins) if (item.shape) groups.set(item.shape, [...(groups.get(item.shape) ?? []), item]);
    const heading = (item: Pin) => { const dx = item.outer[0] - item.inner[0], dy = item.outer[1] - item.inner[1], size = Math.hypot(dx, dy) || 1; return [dx / size, dy / size] as const; };
    for (const [shape, list] of groups) {
      if (list.length < 2 || list.length > 4 || !list[0].number || list.some(item => item.number !== list[0].number)) continue;
      const [hx, hy] = heading(list[0]);
      if (!list.every(item => { const [x, y] = heading(item); return x * hx + y * hy > 0.95; })) continue;
      list.forEach((item, k) => { item.shape = `${shape}~n${k}`; });
    }
  }
  // Ref Des: each label goes to the nearest symbol (its body and pins), nearest pairs first.
  const symbols = new Map<string, PartSymbol>();
  for (const item of pins) {
    if (!item.shape) continue;
    const symbol = symbols.get(item.shape) ?? { pins: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, ref: "", outline: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity } };
    symbol.pins.push(item);
    symbols.set(item.shape, symbol);
  }
  body.forEach((s, index) => {
    const symbol = symbols.get(shapes.find(`b${index}`));
    if (!symbol) return;
    for (const box of [symbol, symbol.outline]) { grow(box, s.x1, s.y1); grow(box, s.x2, s.y2); }
  });
  // The sheet's own frame is no part, whatever short strokes of the title block end on it: read as one it held every word of
  // the sheet, and each Ref Des was a pin name of it.
  for (const [shape, { outline }] of symbols) if (outline.x1 - outline.x0 > page.width * 0.85 && outline.y1 - outline.y0 > page.height * 0.85) { for (const item of symbols.get(shape)!.pins) item.shape = null; symbols.delete(shape); }
  for (const symbol of symbols.values()) for (const item of symbol.pins) for (const [x, y] of [item.outer, item.inner]) grow(symbol, x, y);
  for (const [shape, symbol] of symbols) { const ring = /^ring(\d+)$/.exec(shape); if (ring) { const { x, y } = page.rings![Number(ring[1])]; symbol.centre = [x, y]; } }
  // A word shaped like a Ref Des at under half the size of the sheet's Ref Des is a label inside a symbol: the T1 / T2
  // terminals of a four-terminal shunt, printed at 1.4 pt among 4.1 pt numbers on the reference CPU module (2026-12-02).
  // The word past the point of a power triangle is the rail's name though shaped like a Ref Des (a rail called by two
  // letters and four digits on the user's E1.S sheet read as no name at all, 2026-12-02): never a part's number.
  const triangles = powerTriangles(page, roles.wire, reach), { names: symbolNames, round: roundSymbols } = powerSymbolNames(page, triangles, wires, wireGrid, reach, roles.body, usedTexts, pinCircles);
  const refShaped = page.texts.map((text, index) => ({ text, index })).filter(({ text, index }) => !usedTexts.has(index) && !symbolNames.has(text) && circuitTokenType(text.str) === "refdes");
  // (Of an even number the smaller of the middle two: a connector's number printed once by the part and once, three times as
  // large, as the sheet's title made the title the usual size, and the connector had no number; 2026-12-17.)
  // Nor above the usual size of the sheet's lettering: five words of a legend shaped like a Ref Des (the names of five
  // card slots, at 7.6 pt) beside three connector numbers at 3.2 pt made 7.6 pt the usual size, the three numbers were
  // dropped as too small, and none of the sheet's 320 pins was read, without a word (2026-12-24).
  const refSize = Math.min(refShaped.map(({ text }) => text.size).sort((a, b) => a - b)[Math.floor((refShaped.length - 1) / 2)] ?? 0, lettering);
  // A type or package word shaped like a Ref Des, printed with each part's own number (TPD30T beside TP11, TP12, TP13…
  // down a column of test points on a reference board, or under each number on another sheet of it), is those
  // parts' value: as a Ref Des it named whichever part was left over, one "number" then stood on several parts, and the
  // parts' own numbers moved one place along the column (2026-12-03, found when parts sharing a Ref Des began to be
  // listed). Such a word is printed more than once; most prints stand at a part (the nearest one) that a number printed
  // once on the page also stands at, within a letter height and a half; and no other number of the page starts with its
  // letters (a Ref Des runs in a series, TP1, TP2…; a type word does not). Two parts given one Ref Des by mistake each
  // stand alone at their part, and stay numbers; so does the number of a connector drawn in thirteen sections, each with
  // test points beside its pins (the test points' numbers stand at the test points, not at the connector).
  const sized = refShaped.filter(({ text }) => text.size >= refSize * 0.5);
  const refKeyOf = (text: CircuitVectorText) => circuitNameKey(text.str.trim())?.key ?? text.str.trim().toUpperCase();
  const printedTimes = new Map<string, number>();
  for (const { text } of sized) tally(printedTimes, refKeyOf(text));
  const lettersOf = (key: string) => key.match(/^[A-Z]+/)?.[0] ?? key;
  const series = new Map<string, number>();
  for (const key of printedTimes.keys()) tally(series, lettersOf(key));
  const typeWords = new Set<string>();
  const repeated = [...printedTimes].filter(([key, times]) => times >= 2 && series.get(lettersOf(key)) === 1);
  if (repeated.length) {
    // A word inside a part of three pins or more is one of its pin names (A12, B7 of a card connector), not a number
    // standing at it: with those counted, the connector's own number, printed on each of its thirteen sections, read as a
    // type word on every revision of the user's riser sheet.
    const pinName = (word: CircuitVectorText) => { const [cx, cy] = centre(word); return [...symbols.values()].some(({ pins: own, outline: box }) => own.length >= 3 && cx > box.x0 + 1 && cx < box.x1 - 1 && cy > box.y0 + 1 && cy < box.y1 - 1); };
    const once = sized.filter(({ text }) => printedTimes.get(refKeyOf(text)) === 1 && !pinName(text)).map(({ text }) => text);
    // The part a word stands at: the nearest one. A number printed once stands at the same part when that part is its
    // nearest too, or within half a point of its nearest (two test points drawn corner to corner).
    const nearestGap = new Map<CircuitVectorText, number>();
    const gapOf = (word: CircuitVectorText) => { let gap = nearestGap.get(word); if (gap === undefined) { gap = Infinity; for (const symbol of symbols.values()) gap = Math.min(gap, boxGap(word, symbol)); nearestGap.set(word, gap); } return gap; };
    const withOwnNumber = (text: CircuitVectorText) => {
      let nearest: PartSymbol | null = null, gap = REF_REACH * reach;
      for (const symbol of symbols.values()) { const away = boxGap(text, symbol); if (away < gap) { gap = away; nearest = symbol; } }
      return nearest !== null && once.some(other => { const away = boxGap(other, nearest!); return away <= other.size * 1.5 && away <= gapOf(other) + 0.5 * reach && boxGap(other, text) <= Math.max(other.size, text.size) * 6; });
    };
    for (const [key, times] of repeated) {
      const beside = sized.filter(({ text }) => refKeyOf(text) === key && withOwnNumber(text)).length;
      if (beside >= Math.max(2, Math.ceil(times * 0.6))) typeWords.add(key);
    }
  }
  // Nor is a word under a 「BALL:」 heading, nor one set far smaller than the sheet's numbers: T1 and T2 at the sense pins
  // inside a shunt, 1.4 pt where the numbers are 5.7 (the reference CPU module, 2026-12-17).
  const ballHeads = page.texts.filter(text => /^BALLS?:?$/i.test(text.str.trim())), refSizes = sized.map(({ text }) => text.size).sort((a, b) => a - b), usualSize = refSizes[Math.floor(refSizes.length * 0.8)] ?? 0;
  const underHeading = (text: CircuitVectorText) => ballHeads.some(head => text.y0 >= head.y0 - 1 && text.y0 - head.y1 <= text.size * 1.5 && text.x0 <= head.x1 + text.size * 3 && text.x1 >= head.x0 - text.size);
  const refTexts = sized.filter(({ text }) => !typeWords.has(refKeyOf(text)) && !underHeading(text)
    && !(text.size < usualSize * 0.4 && /^[A-Z]{1,2}\d{1,2}$/i.test(text.str.trim()) && (printedTimes.get(refKeyOf(text)) ?? 0) >= 2));
  // Each Ref Des with the words printed under or over it (value, package, NO STUFF), up to a line's name sitting on a
  // wire: OrCAD sets the whole block against its part. A column of sensors, each number over a four-line block, put the
  // next sensor's number nearer the box than its own (on the reference CPU module, 2026-12-02).
  const refIndexes = new Set(refTexts.map(({ index }) => index));
  const onWire = (text: CircuitVectorText) => { const [cx] = centre(text); return wireGrid.near(cx, text.y1 + 0.75 * reach, 1.5 * reach).some(index => { const s = wires[index]; return Math.abs(s.y1 - s.y2) < 0.05 && s.y1 >= text.y1 - 0.5 && cx >= Math.min(s.x1, s.x2) && cx <= Math.max(s.x1, s.x2); }); };
  const blocks = new Map<number, Box>();
  for (const { text, index } of refTexts) {
    const block = { x0: text.x0, y0: text.y0, x1: text.x1, y1: text.y1 };
    if (!text.rotated) for (const downward of [true, false]) {
      let current = text;
      for (let step = 0; step < 4; step++) {
        const next = page.texts.find((other, at) => other.colour === text.colour && !other.rotated
          && (downward ? other.y0 >= current.y1 - 1 && other.y0 - current.y1 <= Math.max(2, current.size * 0.9) : current.y0 >= other.y1 - 1 && current.y0 - other.y1 <= Math.max(2, other.size * 0.9))
          && Math.min(current.x1, other.x1) - Math.max(current.x0, other.x0) > -Math.max(2, current.size) && !refIndexes.has(at) && !usedTexts.has(at) && other !== current && !onWire(other));
        if (!next) break;
        grow(block, next.x0, next.y0); grow(block, next.x1, next.y1); current = next;
      }
    }
    blocks.set(index, block);
  }
  // A ground symbol is a stub and some bars in the ink of the parts, read as a part of one pin on a sheet of one colour: it
  // takes no number (the one at the end of a row of capacitors took the last one's, 2026-12-17).
  const groundShapes = new Set([...symbols].filter(([, symbol]) => symbol.pins.length === 1 && groundPoints.some(([x, y]) => dist(x, y, symbol.pins[0].inner[0], symbol.pins[0].inner[1]) <= TOL || dist(x, y, symbol.pins[0].outer[0], symbol.pins[0].outer[1]) <= TOL)).map(([shape]) => shape));
  const owners = assignRefs(page.texts, refTexts, symbols, blocks, reach, groundShapes);
  // A part numbered with a name of its own (a connector called J_DEMO_0, a lamp called FAULT_LED1: letters, underscores,
  // a number at the end) has no word shaped like a Ref Des beside it. Left without a number it was not compared at all
  // (184 of the 230 pins of one sheet of the user's own board, without a word of warning), and its name and its value,
  // free words then, named the lines next to them. Such a part takes the one name printed where its number would be:
  // straight over its body, in the size and colour of the sheet's part numbers, once on the sheet, on no line
  // (2026-12-24).
  {
    const colours = new Map<string, number>(), printed = new Map<string, number>();
    for (const index of owners.keys()) tally(colours, page.texts[index].colour);
    for (const text of page.texts) tally(printed, text.str.trim().toUpperCase());
    const usual = [...colours].sort((a, b) => b[1] - a[1])[0]?.[0], sizes = [...owners.keys()].map(index => page.texts[index].size).sort((a, b) => a - b), usualSize = sizes[Math.floor((sizes.length - 1) / 2)];
    const candidates = page.texts.map((text, index) => ({ text, index })).filter(({ text, index }) => {
      const word = text.str.trim().toUpperCase();
      return !text.rotated && !usedTexts.has(index) && !owners.has(index) && !symbolNames.has(text) && word.length >= 4 && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(word) && /\d$/.test(word) && !RAIL.test(word)
        && printed.get(word) === 1 && (usual === undefined || text.colour === usual) && (usualSize === undefined ? text.size < 9 * reach : text.size >= usualSize * 0.8 && text.size <= usualSize * 1.25) && !onWire(text);
    });
    const over = (text: CircuitVectorText, symbol: PartSymbol) => {
      const body = symbol.outline.x1 > symbol.outline.x0 && symbol.outline.y1 > symbol.outline.y0 ? symbol.outline : symbol, gap = body.y0 - text.y1;
      return gap >= -0.3 * text.size && gap <= 1.5 * text.size && Math.min(text.x1, symbol.x1) - Math.max(text.x0, symbol.x0) >= 0.3 * Math.min(text.x1 - text.x0, symbol.x1 - symbol.x0);
    };
    const claims = new Map<number, string[]>();
    for (const [shape, symbol] of symbols) {
      if (symbol.ref || symbol.pins.length < 2 || groundShapes.has(shape)) continue;
      const found = candidates.filter(({ text }) => over(text, symbol));
      if (found.length === 1) claims.set(found[0].index, [...(claims.get(found[0].index) ?? []), shape]);
    }
    for (const [index, shapes] of claims) {
      if (shapes.length !== 1) continue;
      const symbol = symbols.get(shapes[0])!;
      symbol.ref = page.texts[index].str; symbol.byPlace = true; owners.set(index, shapes[0]);
    }
  }
  const takenRefs = new Set(owners.keys());
  const takenWords = new Set([...takenRefs].map(index => page.texts[index].str.trim().toUpperCase()));
  // Free wire ends (off-page connectors, power symbols), for the names printed there.
  const freeEnds: Array<{ x: number; y: number; wire: number }> = [];
  // Only a pin of a part with a Ref Des closes a line's end: the stem of a ground or power symbol drawn in one ink with
  // the parts reads as a pin too, and the name under the symbol belongs to that line (AGND under the reference's caps).
  const partPins = pins.filter(item => item.shape && symbols.get(item.shape)?.ref);
  wires.forEach((s, index) => { for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) if (wireGrid.near(x, y).length === 1 && !partPins.some(item => dist(item.outer[0], item.outer[1], x, y) <= TOL)) freeEnds.push({ x, y, wire: index }); });
  // The words printed with a Ref Des (value, package, notes: one under another, or beside it on its line) belong to the
  // part and are never line names: SHORT_PIN under VB5 named four lines of the user's CPU module sheet as one (2026-12-01).
  // A power name just past the end of a line is its power symbol's, though it lines up under a part's words: the GND of a
  // ground symbol under a capacitor's NO STUFF on the reference CPU module (2026-12-02).
  const partLabels = new Set<number>(), labelOwner = new Map<number, number>();
  // A rating in the middle of a capacitor's column (16V between 0.1uF and 10%) is the capacitor's, though a line ends
  // near it (2026-12-02).
  const powerWords = new Map<number, boolean>();
  const sandwiched = (index: number) => { const text = page.texts[index]; return [true, false].every(downward => page.texts.some((other, at) => at !== index && other.colour === text.colour && (downward ? stacked(text, other) : stacked(other, text)))); };
  const atPowerSymbol = (index: number) => {
    let power = powerWords.get(index);
    if (power === undefined) { const text = page.texts[index]; power = RAIL.test(text.str.trim().toUpperCase()) && freeEnds.some(end => endGap(text, end, wires, 10 * reach) <= 10 * reach) && !sandwiched(index); powerWords.set(index, power); }
    return power;
  };
  const free = (index: number) => !usedTexts.has(index) && !takenRefs.has(index) && !partLabels.has(index) && !atPowerSymbol(index);
  // The words of one part are never parted by a line other than the part's own: a line's name printed on the line just
  // above a resistor's number is the line's (a filter line's name over R53 on the reference CPU module; R51's
  // own line runs between its number and its package and does not part them, 2026-12-01).
  // A wire is the part's own line when it touches one of the part's pins itself, not when it merely runs at a pin's
  // height (a far line at the same height read as the part's: ChatGPT review, 2026-12-02), nor when it only reaches the
  // part through a stub (the line R53 hangs from keeps its name: case 20).
  const ownLine = (wire: number, symbol: PartSymbol | undefined) => Boolean(symbol?.pins.some(item => toSegment(item.outer[0], item.outer[1], wires[wire]).gap <= TOL));
  const parted = (upper: CircuitVectorText, lower: CircuitVectorText, symbol: PartSymbol | undefined) => {
    const xa = Math.max(upper.x0, lower.x0) - 1, xb = Math.min(upper.x1, lower.x1) + 1, cx = (xa + xb) / 2, cy = (upper.y1 + lower.y0) / 2;
    return wireGrid.near(cx, cy, Math.max(Math.abs(xb - xa) / 2, Math.abs(lower.y0 - upper.y1) / 2) + 1).some(index => {
      const s = wires[index];
      if (Math.abs(s.y1 - s.y2) >= 0.05 || s.y1 < upper.y1 - 0.6 || s.y1 > lower.y0 + 0.6 || Math.max(s.x1, s.x2) < xa || Math.min(s.x1, s.x2) > xb) return false;
      return !ownLine(index, symbol);
    });
  };
  // A word sitting on a line other than the part's own is that line's name, though it lines up under the part's words:
  // an off-page name on a sensor's data line just under a capacitor's NO STUFF on the reference CPU module (2026-12-02).
  const onForeignWire = (text: CircuitVectorText, symbol: PartSymbol | undefined) => {
    const [cx] = centre(text);
    return wireGrid.near(cx, text.y1 + 0.75 * reach, 1.5 * reach).some(index => {
      const s = wires[index];
      return Math.abs(s.y1 - s.y2) < 0.05 && s.y1 >= text.y1 - 0.5 && cx >= Math.min(s.x1, s.x2) && cx <= Math.max(s.x1, s.x2) && !ownLine(index, symbol);
    });
  };
  // (Lines set tight run into each other a little: 10uF starts 1.3 above the foot of the number over it, left edge on left edge.)
  // Two words that only come near each other end to end, the upper one sitting on a line, are not one part's words,
  // though the line is the part's own: a line's name of 16 letters ran up to 2.8 pt short of the number of the resistor
  // the line goes into, printed under the line beside the resistor's pin, and was taken for the resistor's word; the
  // line had no name (the benchmark on the user's riser board, 2026-12-24; no sheet read here prints one so: case 97).
  const stacked = (upper: CircuitVectorText, lower: CircuitVectorText, symbol?: PartSymbol) => !upper.rotated && !lower.rotated && lower.y0 >= upper.y1 - (Math.abs(lower.x0 - upper.x0) <= 1 ? Math.max(1, upper.size * 0.4) : 1) && lower.y0 - upper.y1 <= Math.max(2, upper.size * 0.9)
    && Math.min(upper.x1, lower.x1) - Math.max(upper.x0, lower.x0) > -Math.max(2, upper.size) && !parted(upper, lower, symbol) && !onForeignWire(lower, symbol)
    && !(Math.min(upper.x1, lower.x1) < Math.max(upper.x0, lower.x0) && onForeignWire(upper, undefined));
  const besideRef = (ref: CircuitVectorText, text: CircuitVectorText) => !ref.rotated && !text.rotated && Math.abs(ref.y1 - text.y1) <= Math.max(1, ref.size * 0.3)
    && Math.max(text.x0 - ref.x1, ref.x0 - text.x1) >= -0.5 && Math.max(text.x0 - ref.x1, ref.x0 - text.x1) <= Math.max(3, ref.size * 1.5);
  // Of several words under one another the one lined up best is the column's (left edges, middles or right edges), and a
  // word lined up with another Ref Des is that one's: the reference CPU module prints numbers so long that each runs over
  // the next two columns of a row of capacitors, and 10uF went to the neighbour (2026-12-17).
  const offset = (a: CircuitVectorText, b: CircuitVectorText) => Math.min(Math.abs(a.x0 - b.x0), Math.abs(a.x1 - b.x1), Math.abs(a.x0 + a.x1 - b.x0 - b.x1) / 2);
  const heads = [...owners.keys()].map(index => page.texts[index]);
  const inColumn = (current: CircuitVectorText, downward: boolean, colour: string, symbol: PartSymbol | undefined) => {
    let best = -1, least = Infinity;
    page.texts.forEach((text, index) => {
      if (!free(index) || text.colour !== colour || !(downward ? stacked(current, text, symbol) : stacked(text, current, symbol))) return;
      const off = offset(current, text);
      if (off >= least) return;
      if (off > 2 && heads.some(head => head !== current && head.colour === colour && Math.abs(head.x0 - text.x0) <= 1 && (head.y0 < text.y0 && text.y0 - head.y1 <= head.size * 6 || (!downward && stacked(text, head))))) return;
      best = index; least = off;
    });
    return best;
  };
  // Printed in the Ref Des's own colour: a column of off-page names in red under a black Ref Des is not the part's.
  for (const [ref, shape] of owners) {
    const colour = page.texts[ref].colour, symbol = symbols.get(shape);
    for (const downward of [true, false]) {
      let current = page.texts[ref];
      for (let step = 0; step < 3; step++) {
        const next = inColumn(current, downward, colour, symbol);
        if (next < 0) break;
        partLabels.add(next); labelOwner.set(next, ref); current = page.texts[next];
      }
    }
    const beside: number[] = [];
    // A word shaped like a line name and sitting on a line is that line's name, the part's own line too: the alias of the
    // line into a series resistor is printed right before the resistor's number, on the line the resistor is on, and in the
    // same black as the number on the user's sheets; taken for the resistor's value it left that end of both resistors of
    // a USB pair without a name (E1.S, 2026-12-02).
    const lineName = (word: CircuitVectorText) => { const name = circuitNameKey(word.str.trim()); return name?.type === "net" && !PART_PROPERTY.test(name.key) && !/-GP$/i.test(word.str.trim()) && onWire(word); };
    page.texts.forEach((text, index) => { if (free(index) && text.colour === colour && besideRef(page.texts[ref], text) && !onForeignWire(text, symbol) && !lineName(text)) { partLabels.add(index); labelOwner.set(index, ref); beside.push(index); } });
    // The value OrCAD prints under the lower left corner of the body is the part's too, wherever its number was moved to:
    // the type of two connectors, each under its corner while the connector's name sat in the middle over it, named the
    // line of the pin beside it on both and joined the two lines by that name (the user's own board, 2026-12-24).
    if (symbol && symbol.pins.length >= 3 && symbol.outline.x1 > symbol.outline.x0) page.texts.forEach((text, index) => {
      if (!free(index) || partLabels.has(index) || text.rotated || text.colour !== colour) return;
      const gap = text.y0 - symbol.outline.y1;
      if (Math.abs(text.x0 - symbol.outline.x0) <= 1.5 * reach && gap >= -0.5 * reach && gap <= 0.6 * text.size && !lineName(text)) { partLabels.add(index); labelOwner.set(index, ref); beside.push(index); }
    });
    // The value printed beside the number heads a column of its own: 0.1uF over 16V, 10%, X7R and NO STUFF on the
    // reference CPU module, where 16V on the line under it joined four lines (2026-12-01).
    for (const head of beside) {
      let current = page.texts[head];
      for (let step = 0; step < 4; step++) {
        const next = inColumn(current, true, colour, symbol);
        if (next < 0) break;
        partLabels.add(next); labelOwner.set(next, ref); current = page.texts[next];
      }
    }
  }
  // A voltage printed straight under a capacitance in one column (0.1uF over 16V) is that capacitor's rating, whichever
  // part its number went to: 16V named lines next to rows of decoupling capacitors on the reference CPU module (2026-12-02).
  page.texts.forEach((text, index) => {
    if (usedTexts.has(index) || takenRefs.has(index) || partLabels.has(index) || !/^\d+(\.\d+)?V$/i.test(text.str.trim())) return;
    // In one column: lined up on the left, or centred under it (half the shorter word overlapping: ChatGPT review 2026-12-02).
    const column = (upper: CircuitVectorText) => Math.abs(upper.x0 - text.x0) <= 2 || Math.min(upper.x1, text.x1) - Math.max(upper.x0, text.x0) >= Math.min(upper.x1 - upper.x0, text.x1 - text.x0) * 0.5;
    const above = page.texts.findIndex(upper => upper.colour === text.colour && /^\d+(\.\d+)?[pnuµ]F$/i.test(upper.str.trim()) && column(upper) && upper.y1 <= text.y0 + 1 && text.y0 - upper.y1 <= 2);
    if (above < 0) return;
    // Under a part's own capacitance it is that part's rating even beside another line's end (ChatGPT review 2026-12-02).
    if (partLabels.has(above)) { partLabels.add(index); return; }
    if (!free(index)) return;
    // Under a capacitance that is a part's label (the column under its Ref Des) a voltage is its rating wherever it sits:
    // 12V under 0.1uF, a passing line just under it (ChatGPT review 2026-12-02). Under a capacitance no part took, a
    // capacitor's usual rating (6.3V, 10V, 16V … 100V) is still a rating; another voltage (5V, a rail's name) sitting on a
    // line that is no nearby part's own names that line.
    const rating = /^(2\.5|4|6\.3|10|16|25|35|50|63|100|160|200|250|400|450|500|630)V$/i.test(text.str.trim());
    if (!rating && onWire(text) && ![...symbols.values()].some(symbol => symbol.pins.length === 2 && boxGap(text, symbol) <= 8 * reach && !onForeignWire(text, symbol))) return;
    partLabels.add(index);
  });
  // Inside the outline of a named part with several pins (an IC, a connector) words are its pin names, not line names.
  const outlines = [...symbols.values()].filter(symbol => symbol.ref && symbol.pins.length >= 3).map(symbol => symbol.outline);
  // Ref Des printed for parts: words shaped like one, outside the outline of a part with many pins and away from its pins
  // (ball names such as AB12 around a BGA are pin labels: 316 of them on one CPU module sheet, 2026-12-01).
  const pinGrid = new SegmentGrid(pins.map(item => item.s));
  // Not counted: the title block (paper size A3 in its corner), one word printed twice on one spot, and things drawn
  // without pins (mounting holes H1, fiducials, labels, the board itself).
  // Nor a word that is one of the pin names printed inside a part of the sheet (A0, A1, A2 of a sensor, printed again as
  // the heads of its address table: three "numbers with no part" of eight made each of the four sensor sheets of the
  // user's E1.S board 「判讀有問題」, and none of them was compared by pins; 2026-12-03).
  const pinNameWords = new Set(page.texts.filter(text => { const [cx, cy] = centre(text); return outlines.some(box => cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1); }).map(text => text.str.trim().toUpperCase()));
  const seenRefs = new Set<string>();
  // Balls of a ball grid named in notes (「BALL: CV31」 beside each decoupling capacitor of the reference CPU module): words
  // under such a heading, and, three or more on a sheet, words of letters no part is numbered with. Read as numbers without
  // a part they made the sheet 「判讀有問題」, and each was a part only the reference has (2026-12-17).
  const takenLetters = new Set([...takenWords].map(word => word.match(/^[A-Z]+/)?.[0] ?? ""));
  const unplaced = refTexts.filter(({ index }) => !takenRefs.has(index));
  const strange = unplaced.filter(({ text }) => { const letters = text.str.trim().toUpperCase().match(/^[A-Z]+/)?.[0] ?? ""; return letters.length >= 2 && !takenLetters.has(letters) && !USUAL_PREFIX.test(letters); });
  const balls = new Set([...sized.filter(({ text }) => underHeading(text)), ...(strange.length >= 3 ? strange : [])].map(({ text }) => text.str.trim().toUpperCase()));
  const printedRefs = refTexts.filter(({ text, index }) => {
    if (takenRefs.has(index)) return true;
    if (balls.has(text.str.trim().toUpperCase())) return false;
    if (pinNameWords.has(text.str.trim().toUpperCase())) return false;
    const [cx, cy] = centre(text), spot = `${text.str}@${cx.toFixed(0)},${cy.toFixed(0)}`;
    if (seenRefs.has(spot)) return false;
    seenRefs.add(spot);
    if ((cx > page.width * 0.7 && cy > page.height * 0.82) || PINLESS.test(text.str.trim().toUpperCase())) return false;
    return !outlines.some(box => cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1) && !pinGrid.near(cx, cy, Math.max(6, text.size * 1.6)).length;
  // A Ref Des printed again where another print of it went to a part is a label of it (a line named after its test point,
  // TP61 on the wire beside the connector pin and TP61 at the test point's circle, on the user's riser sheet): never a part
  // missing its number. Eight such labels made that page 「判讀有問題」 (cross-check with another AI, 2026-12-02).
  }).filter(({ text, index }) => takenRefs.has(index) || !takenWords.has(text.str.trim().toUpperCase()))
  // ... and a word no part took, printed at two places or more, is a label of a line (LED1, LED2 and LED3 at both ends of
  // three lines across the sheet): a part's number is printed once. Six such words of 52 made one sheet of the user's
  // E1.S board 「判讀有問題」 in both drawings, and it was not compared by pins (2026-12-03).
  .filter(({ text, index }, _at, list) => takenRefs.has(index) || list.filter(other => !takenRefs.has(other.index) && other.text.str.trim().toUpperCase() === text.str.trim().toUpperCase()).length < 2);
  // No-connect marks: a small cross centred on a pin's free end says the pin stays unconnected on purpose (2026-12-02,
  // owner: 「像是E9官方版應該打叉但我忘了，這個要檢查出來」). Each mark goes to the nearest pin end it sits on. A larger cross
  // on a pin's end (a sheet printing its marks bigger) counts too; readCrossedParts never takes such a one for not fitted.
  const noConnect = new Set<Pin>();
  for (const mark of [...crosses, ...findCrosses(drawn, reach, NC_MIN, CROSS_MIN).crosses]) {
    const cx = (mark.x0 + mark.x1) / 2, cy = (mark.y0 + mark.y1) / 2;
    let nearest: Pin | null = null, best = NC_AT * reach;
    for (const index of pinGrid.near(cx, cy, NC_AT * reach + 1)) { const item = pins[index], gap = dist(item.outer[0], item.outer[1], cx, cy); if (gap <= best) { best = gap; nearest = item; } }
    if (nearest) noConnect.add(nearest);
  }
  return { wires, wireGrid, nets, pins, symbols, usedTexts, takenRefs, partLabels, labelOwner, freeEnds, outlines, rings: page.rings ?? [], grounds: groundPoints, triangles, symbolNames, roundSymbols, crosses, noConnect, refWords: printedRefs.length, typeWords: [...typeWords].sort(),
    looseRefs: [...new Set(printedRefs.filter(({ index }) => !takenRefs.has(index)).map(({ text }) => circuitNameKey(text.str.trim())?.key ?? ""))].filter(Boolean).sort(),
    pinWords: [...new Set([...[...usedTexts].map(index => page.texts[index].str.trim().toUpperCase()), ...pinNameWords, ...balls])].filter(word => circuitTokenType(word) === "refdes" && !takenWords.has(word)).sort(), scale };
}

/**
 * Capacitors stacked so close that their plates run into each other (C8 over C9 on the user's riser sheet, 3.8 pt apart;
 * found in the cross-check with another AI, 2026-12-02): each column of plates joins into one shape with every pin on one
 * side, read as an upright part. No part has all its pins leaving one side of a thin plate. Two such columns facing each
 * other within a plate gap, pin for pin at the same heights, are the capacitors, one per row: their pins are paired across.
 */
function splitStackedPlates(pins: Pin[], body: readonly CircuitVectorSegment[], shapes: Union, gapReach: number) {
  const groups = new Map<string, Pin[]>();
  for (const item of pins) if (item.shape) groups.set(item.shape, [...(groups.get(item.shape) ?? []), item]);
  const extent = new Map<string, Box>();
  body.forEach((s, index) => { const shape = shapes.find(`b${index}`); if (!groups.has(shape)) return; const box = extent.get(shape) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; grow(box, s.x1, s.y1); grow(box, s.x2, s.y2); extent.set(shape, box); });
  const heading = (item: Pin) => { const dx = item.outer[0] - item.inner[0], dy = item.outer[1] - item.inner[1], size = Math.hypot(dx, dy) || 1; return [dx / size, dy / size] as const; };
  // Measured against the pins' own length, so the same drawing printed larger or smaller reads the same.
  const columns = [...groups].flatMap(([shape, list]) => {
    if (list.length < 2) return [];
    const [hx, hy] = heading(list[0]);
    if (!list.every(item => { const [x, y] = heading(item); return x * hx + y * hy > 0.95; })) return [];
    const pin = list.map(item => length(item.s)).sort((a, b) => a - b)[Math.floor(list.length / 2)];
    // A plate: every inner end on one line across the pins' heading, and the body no thicker than a stroke or two.
    const along = list.map(item => item.inner[0] * hx + item.inner[1] * hy), box = extent.get(shape);
    const thickness = box ? Math.abs((box.x1 - box.x0) * hx) + Math.abs((box.y1 - box.y0) * hy) : 0;
    if (Math.max(...along) - Math.min(...along) > 0.2 * pin || thickness > 0.4 * pin) return [];
    const across = (item: Pin) => item.inner[0] * -hy + item.inner[1] * hx;
    const sorted = [...list].sort((a, b) => across(a) - across(b));
    if (sorted.some((item, k) => k > 0 && across(item) - across(sorted[k - 1]) < 0.2 * pin)) return [];
    return [{ shape, sorted, hx, hy, pin }];
  });
  const used = new Set<string>();
  for (const one of columns) for (const two of columns) {
    if (one === two || used.has(one.shape) || used.has(two.shape) || one.sorted.length !== two.sorted.length) continue;
    if (one.hx * two.hx + one.hy * two.hy > -0.95) continue;
    // The other column lies behind this one's pins, within a plate gap, and its pins sit at the same heights.
    const behind = (two.sorted[0].inner[0] - one.sorted[0].inner[0]) * one.hx + (two.sorted[0].inner[1] - one.sorted[0].inner[1]) * one.hy;
    if (behind >= 0 || -behind > gapReach) continue;
    const across = (item: Pin) => item.inner[0] * -one.hy + item.inner[1] * one.hx;
    const theirs = [...two.sorted].sort((a, b) => across(a) - across(b));
    if (!one.sorted.every((item, k) => Math.abs(across(item) - across(theirs[k])) <= 0.2 * Math.min(one.pin, two.pin))) continue;
    one.sorted.forEach((item, k) => { item.shape = `${one.shape}~${k}`; theirs[k].shape = `${one.shape}~${k}`; });
    used.add(one.shape); used.add(two.shape);
  }
}

const wireKey = (index: number) => `w${index}`;
const grow = (box: Box, x: number, y: number) => { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); };
const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
const centre = (text: CircuitVectorText) => [(text.x0 + text.x1) / 2, (text.y0 + text.y1) / 2] as const;
const insideOutline = (text: CircuitVectorText, structure: PageStructure) => { const [cx, cy] = centre(text); return structure.outlines.some(box => cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1); };

/** The pairing of rows to columns of a square table of costs with the smallest total (the Hungarian method): column of each row. */
function leastTotal(cost: number[][]): number[] {
  const n = cost.length, u = new Array<number>(n + 1).fill(0), v = new Array<number>(n + 1).fill(0), match = new Array<number>(n + 1).fill(0), way = new Array<number>(n + 1).fill(0);
  for (let row = 1; row <= n; row++) {
    match[0] = row;
    let column = 0;
    const least = new Array<number>(n + 1).fill(Infinity), used = new Array<boolean>(n + 1).fill(false);
    do {
      used[column] = true;
      const at = match[column];
      let delta = Infinity, next = 0;
      for (let other = 1; other <= n; other++) {
        if (used[other]) continue;
        const reduced = cost[at - 1][other - 1] - u[at] - v[other];
        if (reduced < least[other]) { least[other] = reduced; way[other] = column; }
        if (least[other] < delta) { delta = least[other]; next = other; }
      }
      for (let other = 0; other <= n; other++) { if (used[other]) { u[match[other]] += delta; v[other] -= delta; } else least[other] -= delta; }
      column = next;
    } while (match[column] !== 0);
    do { const previous = way[column]; match[column] = match[previous]; column = previous; } while (column);
  }
  const result = new Array<number>(n).fill(0);
  for (let column = 1; column <= n; column++) result[match[column] - 1] = column - 1;
  return result;
}

/** Where a label sits from a part: beside it (left, right), over or under it, or on it. */
function sideOf(text: Box, box: Box) {
  const dx = Math.max(box.x0 - text.x1, text.x0 - box.x1), dy = Math.max(box.y0 - text.y1, text.y0 - box.y1);
  if (dx <= 0 && dy <= 0) return "on";
  if (dx >= dy) return text.x0 >= box.x1 - 0.5 ? "right" : "left";
  return text.y0 >= box.y1 - 0.5 ? "below" : "above";
}

/**
 * Ref Des: each label goes to the nearest symbol (its body and pins), nearest pairs first. In a dense row a label sits
 * between its own part and the next one, nearly as close to both: the reference CPU module prints each strap resistor's
 * number on its right, 2.90 pt from it and 2.71 pt from the next resistor, and nearest-first moved the whole row one
 * place (2026-12-01). Two things settle such near ties: the side this sheet prints labels on, learned from the labels
 * that are clearly one part's; and a part left without a label takes one back along the row when that frees a label for
 * the part at the row's end.
 */
function assignRefs(texts: CircuitVectorText[], refTexts: Array<{ text: CircuitVectorText; index: number }>, symbols: Map<string, PartSymbol>, blocks?: ReadonlyMap<number, Box>, reach = 1, skip: ReadonlySet<string> = new Set()) {
  type Pair = { gap: number; ref: number; shape: string; side: string; kind: string; score: number };
  const kindOf = (symbol: PartSymbol) => symbol.pins.length > 2 ? "many" : symbol.y1 - symbol.y0 > symbol.x1 - symbol.x0 ? "upright" : "flat";
  const byRef = new Map<number, Pair[]>();
  // A word inside a part with many pins is one of its pin labels, for that part and for its neighbours alike: F16 named a
  // 79-pin connector instead of J74D, and the address pin A0 of a sensor named the ground symbol beside it, which then
  // hid that line's GND (both on the reference CPU module, 2026-12-01).
  // (Inside by a fifth of its own height, 1 pt at most: a pin name of a transistor pair (a letter and a digit), 3.2 pt
  // high with its middle 0.83 pt under the outline's top edge, was not "inside" at a flat 1 pt, touched the part and named
  // it, over the part's own number printed 2.2 pt outside; 2026-12-24.)
  const inside = (cx: number, cy: number, edge: number) => [...symbols.values()].some(({ pins, outline: box }) => pins.length >= 3 && cx > box.x0 + edge && cx < box.x1 - edge && cy > box.y0 + edge && cy < box.y1 - edge);
  const within: number[] = [];
  for (const { text, index } of refTexts) {
    const [cx, cy] = centre(text);
    if (inside(cx, cy, Math.min(reach, text.size * 0.2))) { within.push(index); continue; }
    for (const [shape, symbol] of symbols) {
      if (skip.has(shape)) continue;
      // A resistor, capacitor or test point number never names a part with many pins (TP70 named a 238-pin connector).
      if (symbol.pins.length > 4 && FEW_PINS.test(text.str.trim().toUpperCase())) continue;
      // A chip's whole block counts (its number over its type and package); for a resistor or capacitor only its number
      // does, as its words run down beside the next part (a capacitor took the resistor beside it when they counted,
      // 2026-12-02).
      const chip = symbol.pins.length >= 3 && !FEW_PINS.test(text.str.trim().toUpperCase());
      let gap = boxGap(chip ? blocks?.get(index) ?? text : text, symbol);
      // A word beside a part starts (or ends) next to it. A long number (C14_A1, C15_2A1_A1B1) in a row of capacitors
      // runs on over the next one, 0 pt from it: every capacitor of 60 sheets of that module had its left neighbour's
      // number (2026-12-17). Across a part standing up, a word is as far from it as its nearer end is.
      if (!chip && !text.rotated && gap < 1 && symbol.pins.length <= 2 && symbol.y1 - symbol.y0 > symbol.x1 - symbol.x0) {
        const middle = (symbol.x0 + symbol.x1) / 2, across = Math.min(middle - text.x0, text.x1 - middle);
        // (One that stops short of the middle, C1_B7 ending 2.3 pt into the next capacitor, is no nearer than the middle.)
        if (across > 0) gap = Math.max(gap, across + (symbol.x1 - symbol.x0) / 2);
        else if (Math.min(text.x1 - symbol.x0, symbol.x1 - text.x0) > 1) gap = Math.max(gap, (symbol.x1 - symbol.x0) / 2);
      }
      if (gap > REF_REACH * reach) continue;
      const list = byRef.get(index) ?? [];
      list.push({ gap, ref: index, shape, side: sideOf(text, symbol), kind: kindOf(symbol), score: gap });
      byRef.set(index, list);
    }
  }
  // A resistor standing up has its pin numbers on one side and its number on the other: in the user's dense rows each
  // number sat 0.8 pt from the next resistor's pin-number side and 2.7 pt from its own resistor (2026-12-02). This comes
  // first, as such rows would otherwise teach the sheet's habit the wrong side.
  const numberSide = new Map<string, string>();
  for (const [shape, symbol] of symbols) {
    if (symbol.pins.length !== 2 || symbol.y1 - symbol.y0 <= symbol.x1 - symbol.x0) continue;
    const sides = new Set(symbol.pins.filter(item => item.numberAt !== undefined).map(item => { const [cx] = centre(texts[item.numberAt!]), mid = (symbol.x0 + symbol.x1) / 2; return cx < mid - 0.5 ? "left" : cx > mid + 0.5 ? "right" : ""; }));
    if (sides.size === 1 && !sides.has("")) numberSide.set(shape, [...sides][0]);
  }
  const pairs = [...byRef.values()].flat();
  // Only on a sheet that does print them that way, judged from labels with no other part within 10 pt: some sheets print
  // pin numbers and number on one side (ChatGPT review, 2026-12-02).
  // The labels of the same row decide for that row; a row without such a label follows the sheet only when at least three
  // labels and four in five agree, so one far resistor printed the other way round does not turn a dense row (ChatGPT
  // review, 2026-12-02).
  const evidence: Array<{ y0: number; y1: number; opposite: boolean }> = [];
  // The side clear labels sit on, row by row, whether or not their part prints pin numbers (ChatGPT review 2026-12-02).
  const sideEvidence: Array<{ y0: number; y1: number; side: string; kind: string }> = [];
  for (const list of byRef.values()) {
    const near = list.filter(pair => pair.gap <= 10 * reach);
    if (near.length !== 1 || (near[0].side !== "left" && near[0].side !== "right")) continue;
    const symbol = symbols.get(near[0].shape)!, side = numberSide.get(near[0].shape);
    sideEvidence.push({ y0: symbol.y0, y1: symbol.y1, side: near[0].side, kind: near[0].kind });
    if (side) evidence.push({ y0: symbol.y0, y1: symbol.y1, opposite: near[0].side !== side });
  }
  const opposite = evidence.filter(entry => entry.opposite).length, sheetWide = opposite >= 3 && opposite >= evidence.length * 0.8;
  const facing = (shape: string) => {
    const symbol = symbols.get(shape)!, row = evidence.filter(entry => entry.y0 < symbol.y1 && symbol.y0 < entry.y1);
    return row.length ? row.every(entry => entry.opposite) : sheetWide;
  };
  for (const pair of pairs) if (numberSide.get(pair.shape) === pair.side && facing(pair.shape)) pair.score = pair.gap * 4;
  // The sheet's habit: the side of each kind of part (upright, lying, many pins) its clear labels are printed on.
  const habit = new Map<string, Map<string, number>>();
  for (const list of byRef.values()) {
    list.sort((a, b) => a.score - b.score);
    const [first, second] = list;
    if (second && second.score < first.score * 1.5 + 1) continue;
    const sides = habit.get(first.kind) ?? new Map<string, number>();
    sides.set(first.side, (sides.get(first.side) ?? 0) + 1);
    habit.set(first.kind, sides);
  }
  const usual = new Map<string, string>(), strict = new Set<string>();
  for (const [kind, sides] of habit) {
    const total = [...sides.values()].reduce((sum, n) => sum + n, 0), [side, n] = [...sides].sort((a, b) => b[1] - a[1])[0];
    if (n >= 3 && n >= total * 0.6) usual.set(kind, side);
    // Five clear labels on one side of their parts and hardly any on the other.
    if ((side === "left" || side === "right") && n >= 5 && n >= 4 * (sides.get(side === "left" ? "right" : "left") ?? 0)) strict.add(kind);
    // Chips drawn one under another with the part number printed under each: the words under the upper chip touch the lower
    // one's number, which then stood 0 pt under the upper chip and 1 pt over its own (three sensors on each of two sheets of
    // the reference CPU module, 2026-12-17). Where the sheet's clear numbers stand over their chips, so do these.
    if (kind === "many" && (side === "above" || side === "below") && n >= 3 && n >= 4 * (sides.get(side === "above" ? "below" : "above") ?? 0)) strict.add(kind);
  }
  // A row with clear labels of its own goes by their side; the sheet's habit only where a row has none (ChatGPT review
  // 2026-12-02: one label on the pin-number side in a dense row, three the other way in other rows).
  const rowSide = (shape: string, kind: string) => {
    const symbol = symbols.get(shape)!, row = sideEvidence.filter(entry => entry.kind === kind && entry.y0 < symbol.y1 && symbol.y0 < entry.y1);
    const left = row.filter(entry => entry.side === "left").length, right = row.length - left;
    return left > right ? "left" : right > left ? "right" : undefined;
  };
  // On a sheet that prints nearly every number on one side of its parts, a number is another part's when it stands on the
  // other side of this one: the end of a long number comes nearer the next part than its start is to its own.
  for (const pair of pairs) { const side = rowSide(pair.shape, pair.kind) ?? usual.get(pair.kind); if (side) pair.score = pair.side === side ? pair.score * 0.9 : pair.score * 1.1 + (strict.has(pair.kind) && side === usual.get(pair.kind) ? texts[pair.ref].size : 0); }
  // A number beside a lying part is printed on the same text line as that part's pin numbers. In a stack of resistors
  // 3.9 pt apart each number overlaps its own row and the row above, equally near both, and the order the PDF drew them
  // decided: R9 and R10 swapped on one revision of the user's riser sheet and not on the next, the same text in both
  // (cross-check with another AI, 2026-12-02). Off that line by a pin number's height adds a fifth of a point: only ties move.
  // A number printed over the part's first pin overlaps its own row and the next one just the same (rows 3.6 pt apart on
  // the user's E1.S sheets: two rows of series resistors read with their numbers exchanged, 2026-12-02), so "on" counts too.
  // (A test point's number stands beside its circle, not beside the pin number over its pin.)
  const printedLine = (shape: string) => { const symbol = symbols.get(shape)!; return symbol.centre ? [symbol.centre[1]] : symbol.pins.filter(item => item.numberAt !== undefined).map(item => centre(texts[item.numberAt!])[1]); };
  for (const pair of pairs) {
    if (pair.kind !== "flat" || (pair.side !== "left" && pair.side !== "right" && pair.side !== "on")) continue;
    const numbers = printedLine(pair.shape);
    if (!numbers.length) continue;
    const line = numbers.reduce((sum, y) => sum + y, 0) / numbers.length;
    pair.score += 0.05 * Math.abs(centre(texts[pair.ref])[1] - line);
  }
  // Where the rows are closer than a line of text, that tie-break is not enough: in two columns of resistors 3.6 pt apart
  // with two test points between them (letters 3.2 pt), each number of the right column sat left of its resistor, over the
  // pin-2 end of the left column and touching that row's outline (0 pt from it, 4.8 pt from its own resistor), and three
  // rows, the test points and the left column all read one place off (a reference board, 2026-12-04). A number
  // standing beside a lying part on the line of that part's pin numbers (within 0.4 of its letter height) is that part's
  // over any part whose pin numbers are more than a whole letter height off its line: those are set two letter heights back.
  const lineGap = (pair: Pair) => {
    const numbers = printedLine(pair.shape);
    return numbers.length ? Math.abs(centre(texts[pair.ref])[1] - numbers.reduce((sum, y) => sum + y, 0) / numbers.length) : undefined;
  };
  for (const list of byRef.values()) {
    const text = texts[list[0].ref], size = text.size;
    if (text.rotated || !(size > 0)) continue;
    const gaps = list.map(lineGap);
    if (!list.some((pair, at) => pair.kind === "flat" && (pair.side === "left" || pair.side === "right") && gaps[at] !== undefined && gaps[at]! <= 0.4 * size)) continue;
    list.forEach((pair, at) => { if (pair.kind === "flat" && gaps[at] !== undefined && gaps[at]! > size) pair.score += 2 * size; });
  }
  // A chip's number (U…, IC…) names a part of three pins or more when one is within reach: printed in large letters between
  // a chip and the capacitor over it, 0.2 pt from the capacitor and 0.8 pt from its own chip, it named the capacitor, and
  // the chip was left without a number (eight reset chips on the reference's E1.S sheet, 2026-12-02).
  // (So does a transistor's: a capacitor's number under a power transistor of five pins took it, 2026-12-17.)
  const chipNumber = (ref: number) => /^(U|IC|Q)\d/.test(texts[ref].str.trim().toUpperCase());
  for (const list of byRef.values()) {
    if (!chipNumber(list[0].ref) || !list.some(pair => symbols.get(pair.shape)!.pins.length >= 3)) continue;
    for (const pair of list) if (symbols.get(pair.shape)!.pins.length < 3) pair.score = pair.score * 3 + 2 * reach;
  }
  // A resistor's or capacitor's number beside a part of three pins or more is most often the neighbour's.
  for (const pair of pairs) if (symbols.get(pair.shape)!.pins.length >= 3 && /^P?[RC]\d/.test(texts[pair.ref].str.trim().toUpperCase())) pair.score = pair.score * 2 + texts[pair.ref].size;
  pairs.sort((a, b) => a.score - b.score);
  const owner = new Map<number, string>(), label = new Map<string, number>();
  for (const pair of pairs) { if (label.has(pair.shape) || owner.has(pair.ref)) continue; label.set(pair.shape, pair.ref); owner.set(pair.ref, pair.shape); }
  // A part left without a label takes one back along a row of near ties, when the move ends at a label left over.
  const byShape = new Map<string, Pair[]>();
  for (const pair of pairs) { const list = byShape.get(pair.shape) ?? []; list.push(pair); byShape.set(pair.shape, list); }
  const scoreOf = (ref: number, shape: string) => byRef.get(ref)!.find(pair => pair.shape === shape)!.score;
  const near = (score: number, than: number) => score <= than * 1.25 + 0.5;
  const take = (shape: string, seen: Set<string>): boolean => {
    seen.add(shape);
    for (const pair of byShape.get(shape) ?? []) {
      const held = owner.get(pair.ref);
      if (held === undefined) { if (!near(pair.score, Math.min(...byRef.get(pair.ref)!.map(other => other.score)))) continue; }
      else if (seen.has(held) || !near(pair.score, scoreOf(pair.ref, held)) || !take(held, seen)) continue;
      label.set(shape, pair.ref); owner.set(pair.ref, shape);
      return true;
    }
    return false;
  };
  for (const shape of symbols.keys()) if (!label.has(shape) && byShape.has(shape)) take(shape, new Set());
  // Nearest-first settles each label alone, and one near tie taken wrongly moves every label after it. Among labels and
  // parts nearly as near to one another, the pairing with the smallest total distance is the one drawn: in a stack of
  // series resistors 3.6 pt apart one resistor sat 0.4 pt to the right of the others, its number 0.4 pt nearer to the row
  // above than that row's own number, and two test points one over the other had their numbers hanging under their lines,
  // each as near to the other's line as to its own; both read exchanged on the user's E1.S sheets (2026-12-02). Only labels
  // and parts already paired are re-paired among themselves, and only where another pairing is nearly as near.
  {
    const rival = (ref: number) => { const own = scoreOf(ref, owner.get(ref)!); return byRef.get(ref)!.filter(pair => label.get(pair.shape) !== undefined && pair.score <= own * 1.5 + 2); };
    const group = new Map<number, number>(), find = (ref: number): number => { const up = group.get(ref) ?? ref; if (up === ref) return ref; const root = find(up); group.set(ref, root); return root; };
    for (const ref of owner.keys()) for (const pair of rival(ref)) { const other = label.get(pair.shape)!; if (other !== ref) group.set(find(ref), find(other)); }
    const clusters = new Map<number, number[]>();
    for (const ref of owner.keys()) { const root = find(ref); clusters.set(root, [...(clusters.get(root) ?? []), ref]); }
    for (const refs of clusters.values()) {
      if (refs.length < 2 || refs.length > 60) continue;
      const shapesOf = refs.map(ref => owner.get(ref)!);
      const cost = refs.map(ref => shapesOf.map(shape => byRef.get(ref)!.find(pair => pair.shape === shape)?.score ?? 1e6));
      const now = refs.reduce((sum, _ref, at) => sum + cost[at][at], 0), best = leastTotal(cost);
      if (best.reduce((sum, column, row) => sum + cost[row][column], 0) > now - 0.05) continue;
      refs.forEach((ref, row) => { const shape = shapesOf[best[row]]; label.set(shape, ref); owner.set(ref, shape); });
    }
  }
  // A part of three or four pins left without a number takes the one word shaped like a Ref Des printed inside its own
  // outline: a transistor's number set in the corner of its symbol, beside the circle, was passed over as a pin label and
  // the transistor had no number (four on one sheet of a real schematic, 2026-12-24). A chip's pin labels are several.
  for (const [shape, symbol] of symbols) {
    if (label.has(shape) || skip.has(shape) || symbol.pins.length < 3 || symbol.pins.length > 4) continue;
    const box = symbol.outline, own = within.filter(index => { const [cx, cy] = centre(texts[index]); return cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1; });
    if (own.length === 1 && !owner.has(own[0])) { label.set(shape, own[0]); owner.set(own[0], shape); }
  }
  for (const [shape, ref] of label) symbols.get(shape)!.ref = texts[ref].str;
  return owner;
}

/**
 * How far a name is from the end of a line, as the power symbol or off-page connector there prints it: past the end or
 * beside it. A name back along the line is another end's: down the reference CPU module's column of power symbols each
 * name sits over its own symbol, 4.8 pt from it and 9.7 pt from the end of the line above, and nearest-first gave every
 * name to the symbol above it (2026-12-02).
 */
function endGap(text: CircuitVectorText, end: { x: number; y: number; wire: number }, wires: readonly CircuitVectorSegment[], behind = 10) {
  const s = wires[end.wire], [ox, oy] = Math.hypot(s.x1 - end.x, s.y1 - end.y) < Math.hypot(s.x2 - end.x, s.y2 - end.y) ? [s.x2, s.y2] : [s.x1, s.y1];
  const length = Math.hypot(end.x - ox, end.y - oy) || 1, ux = (end.x - ox) / length, uy = (end.y - oy) / length;
  const px = Math.max(text.x0, Math.min(text.x1, end.x)), py = Math.max(text.y0, Math.min(text.y1, end.y));
  const gap = textGap(text, end.x, end.y);
  return (px - end.x) * ux + (py - end.y) * uy < -1 ? gap + behind : gap;
}

/**
 * The line a name printed here belongs to: a wire it runs along (just above or beside it, within its span), a wire's free
 * end (off-page connectors, power symbols), or a pin's free end with no wire (a power symbol placed straight on a pin).
 */
function nameTarget(text: CircuitVectorText, structure: PageStructure, how?: { end: boolean; ends?: Array<{ at: number; gap: number; wire: number }>; fallback?: string }): string | null {
  const { wires, wireGrid, freeEnds, pins } = structure, reach = structure.scale.reach;
  const [cx, cy] = centre(text), half = (text.rotated ? text.x1 - text.x0 : text.y1 - text.y0) / 2;
  let target: string | null = null, nearest = Infinity;
  // The name of a power symbol (see powerSymbolNames) names the symbol's line, whatever else is near: on the reference's
  // E1.S sheets a rail's name, left of its round symbol, lay under another line's name and 20 pt from that line's end,
  // and joined the two lines (2026-12-02).
  const symbolLine = structure.symbolNames.get(text);
  if (symbolLine) return symbolLine;
  // A GND or P3V3 printed under its symbol names the line the symbol ends: a GND 4 pt above MON_CH1_P on the user's CPU
  // module sheet named that line (2026-12-01). The end of a line near it comes first.
  // The line ends a name may be printed at, nearest first (one end prints one name: see readCircuitPageNetlist). The
  // windows follow the page's ruler (pageScale); NAME_ALONG does not.
  // The end of a line on a ground symbol takes no name but a ground's: a rail's name over its round symbol sat nearer the
  // ground symbol of the pull-down beside it than its own, and named that ground (the reference's reset sheet, 2026-12-02).
  const grounded = /GND/i.test(text.str) ? () => false : (end: { x: number; y: number }) => structure.grounds.some(([x, y]) => dist(x, y, end.x, end.y) <= TOL);
  const endOptions = (limit: number) => freeEnds.map((end, at) => ({ at, gap: endGap(text, end, wires, 10 * reach), wire: end.wire })).filter(option => option.gap <= limit * reach && !grounded(freeEnds[option.at])).sort((a, b) => a.gap - b.gap);
  const byEnd = (options: Array<{ at: number; gap: number; wire: number }>) => { if (how) { how.end = true; how.ends = options; } return wireKey(options[0].wire); };
  // A name is printed beside its line, never across it, and OrCAD puts it on top of the line (the line just past its
  // baseline): with two lines 5 pt apart the lower line's name touches the upper line (the user's riser sheet, SCL_R /
  // SDA_R, 2026-12-01). A line past the baseline wins; one past the top of the letters only when there is none.
  let below: { gap: number; wire: number } | null = null, above: { gap: number; wire: number } | null = null;
  const alongReach = NAME_ALONG * reach;
  for (const wire of wireGrid.near(cx, cy, alongReach + half)) {
    const s = wires[wire], horizontal = Math.abs(s.y1 - s.y2) < 0.05;
    if (horizontal === text.rotated) continue;
    const along = horizontal ? cx >= Math.min(s.x1, s.x2) - 1 && cx <= Math.max(s.x1, s.x2) + 1 : cy >= Math.min(s.y1, s.y2) - 1 && cy <= Math.max(s.y1, s.y2) + 1;
    if (!along) continue;
    const at = horizontal ? s.y1 : s.x1, [top, baseline] = horizontal ? [text.y0, text.y1] : [text.x0, text.x1];
    if (at >= baseline - 1) { const gap = at - baseline; if (gap <= alongReach && (!below || gap < below.gap)) below = { gap, wire }; }
    else if (at <= top + 0.5) { const gap = top - at; if (gap <= alongReach && (!above || gap < above.gap)) above = { gap, wire }; }
  }
  const beside = below ?? above;
  // A name printed in line with the end of a wire — the wire would run through the middle of its letters — is the name
  // of the off-page connector or port there, whatever line passes under it: with lines 3.6 pt apart the next line down ran
  // under each connector's name and took it, on both of the user's E1.S drawings (2026-12-02). A nearer end of another
  // line does not take it either: a signal's name in line with its own end 11 pt away sat 2 pt over the end of a rail
  // whose round symbol was right under it, and named the rail. (The rail's own name is settled above, by its symbol: over
  // a round symbol it is in line with other lines' ends too.)
  {
    // (Up to NAME_IN_LINE away for a name with no line under or over it: on four sensor sheets of the user's E1.S board
    // the off-page marks are long, the names sit 28 pt from their lines' ends, and SCL, SDA and ALERT read as lines without
    // a name in both drawings. A name sitting on a line keeps the usual reach: with the longer one a write-protect name on
    // its own line was given to an address line ending 30 pt away, in one drawing only; 2026-12-03.)
    const inLine = endOptions(beside ? NAME_END : NAME_IN_LINE).filter(option => {
      const end = freeEnds[option.at], s = wires[option.wire], horizontal = Math.abs(s.y1 - s.y2) < 0.05;
      if (horizontal === text.rotated) return false;
      // (Level with the middle of the letters themselves as well: capitals stand 0.7 of the font's height on the baseline,
      // and the word's box is the font's whole height, so its middle is above theirs. An off-page name set a little
      // higher against its line than its neighbours — the line through the lower half of its letters, 1.1 pt under the
      // middle of the box — was not in line with its own end, went to the end of the next line but one, 0.2 pt nearer,
      // and its own line had no name: one revision of the user's own board, 2026-12-24.)
      const letters = (horizontal ? text.y1 : text.x1) - 0.35 * text.size;
      const off = Math.min(horizontal ? Math.abs(end.y - cy) : Math.abs(end.x - cx), Math.abs((horizontal ? end.y : end.x) - letters));
      // Past the end, on the side the line does not come from. A name printed along its own line right by the line's start
      // is level with the line above it too (names 5.7 pt tall on lines 4.8 pt apart): taken for past that line's end, every
      // name of a stack went one line up, on the reference CPU module's strap sheets and its controller (2026-12-17).
      const from = horizontal ? (Math.abs(s.x1 - end.x) < Math.abs(s.x2 - end.x) ? s.x2 : s.x1) - end.x : (Math.abs(s.y1 - end.y) < Math.abs(s.y2 - end.y) ? s.y2 : s.y1) - end.y;
      const past = horizontal ? (from <= 0 && end.x <= text.x0 + 0.5) || (from >= 0 && end.x >= text.x1 - 0.5) : (from <= 0 && end.y <= text.y0 + 0.5) || (from >= 0 && end.y >= text.y1 - 0.5);
      return off <= Math.max(0.6, half * 0.4) && past;
    });
    if (inLine.length) { const at = byEnd(inLine); if (how && beside) how.fallback = wireKey(beside.wire); return at; }
  }
  // A power name goes to a line end first; one that loses every end keeps the line it is printed along (5V hanging 2 pt
  // under a line whose nearby end a nearer name took: ChatGPT review 2026-12-02).
  if (RAIL.test(text.str.trim().toUpperCase())) {
    const options = endOptions(NAME_END);
    if (options.length) { const at = byEnd(options); if (how && beside) how.fallback = wireKey(beside.wire); return at; }
  }
  if (beside) { nearest = beside.gap; target = wireKey(beside.wire); }
  // A name hanging under a line, not sitting on it, is the name of a line end right by it: a round power symbol's
  // standby rail name printed just under a signal passing over the symbol named that signal on the user's sheet (2026-12-02).
  if (!below && above) {
    const options = endOptions(8), along = target;
    if (options.length) { nearest = options[0].gap; target = byEnd(options); if (how && along) how.fallback = along; }
  }
  if (!target) {
    const options = endOptions(NAME_END);
    if (options.length) { nearest = options[0].gap; target = byEnd(options); }
  }
  if (!target) for (const item of pins) {
    const gap = textGap(text, item.outer[0], item.outer[1]);
    if (gap <= 16 * reach && gap < nearest && !wireGrid.near(item.outer[0], item.outer[1]).length) { nearest = gap; target = item.key; }
  }
  return target;
}

/** Names set far smaller than the numbers of a sheet, each printed at several places: the pins inside a symbol (T1 and T2 of a shunt), on a sheet too bare to be read by its lines. */
function tinyPinWords(page: CircuitVectorPage) {
  const words = page.texts.filter(text => /^[A-Z]{1,3}\d{1,5}$/.test(text.str.trim())), sizes = words.map(text => text.size).sort((a, b) => a - b), usual = sizes[Math.floor(sizes.length * 0.8)] ?? 0;
  const tiny = words.filter(text => text.size < usual * 0.4 && /^[A-Z]{1,2}\d{1,2}$/.test(text.str.trim())).map(text => text.str.trim());
  const pinWords = [...new Set(tiny.filter((word, index) => tiny.indexOf(word) !== index))].sort();
  return pinWords.length ? { pinWords } : {};
}
function pictureShare(page: CircuitVectorPage) {
  const share = Math.max(0, ...(page.pictures ?? []).map(box => Math.max(0, Math.min(box.x1, page.width) - Math.max(box.x0, 0)) * Math.max(0, Math.min(box.y1, page.height) - Math.max(box.y0, 0)) / (page.width * page.height)));
  return share >= 0.05 ? { picture: Math.round(share * 100) / 100 } : {};
}

/**
 * The words along the sides of a sheet block: a closed box with words in it and no line of the sheet, the block of a
 * sub-sheet with its ports. A port's name is the sub-sheet's own (the same 1V8_EN on every copy of the block), not the name
 * of the line drawn to it, which is printed outside: read as one it joined the good signals of two copies into one line and
 * gave an enable the name of another supply's (the reference CPU module, 2026-12-17).
 */
function blockPorts(page: CircuitVectorPage, structure: PageStructure): Set<number> {
  const ports = new Set<number>(), flat: Array<{ x0: number; x1: number; y: number }> = [], upright: Array<{ y0: number; y1: number; x: number }> = [], near = (a: number, b: number) => Math.abs(a - b) <= 0.6;
  for (const s of page.segments) {
    if (Math.abs(s.y1 - s.y2) < 0.05 && Math.abs(s.x1 - s.x2) > 25) flat.push({ x0: Math.min(s.x1, s.x2), x1: Math.max(s.x1, s.x2), y: s.y1 });
    else if (Math.abs(s.x1 - s.x2) < 0.05 && Math.abs(s.y1 - s.y2) > 10) upright.push({ y0: Math.min(s.y1, s.y2), y1: Math.max(s.y1, s.y2), x: s.x1 });
  }
  // A box by its two upright sides of one height, closed over and under by a line from the one to the other.
  for (const [index, left] of upright.entries()) for (const right of upright) {
    if (right.x - left.x < 25 || !near(left.y0, right.y0) || !near(left.y1, right.y1) || upright.findIndex(other => near(other.x, left.x) && near(other.y0, left.y0) && near(other.y1, left.y1)) !== index) continue;
    const closed = (y: number) => flat.some(side => near(side.y, y) && near(side.x0, left.x) && near(side.x1, right.x));
    if (!closed(left.y0) || !closed(left.y1)) continue;
    const inside = (x: number, y: number) => x > left.x + 1 && x < right.x - 1 && y > left.y0 + 1 && y < left.y1 - 1;
    if (structure.wires.some(s => inside(s.x1, s.y1) && inside(s.x2, s.y2)) || structure.pins.some(item => item.shape && inside(...item.outer))) continue;
    page.texts.forEach((text, at) => { if (inside(...centre(text)) && (text.x0 - left.x <= text.size * 1.2 || right.x - text.x1 <= text.size * 1.2)) ports.add(at); });
  }
  return ports;
}

/**
 * The text colour of line names: the colour printed at lines whose words are mostly shaped like line names. Words used as
 * pin numbers or Ref Des, and pin names inside a part, do not count. The reference prints every line name in red; the
 * user's own sheets print net aliases in black among values and pin numbers, off-page names in red and pin names in blue
 * (2026-12-01), so only red is a name colour there and black words count only when shaped like a line name.
 */
function nameColour(page: CircuitVectorPage, structure: PageStructure): string | null {
  const words = new Map<string, { net: number; all: number }>();
  for (const [index, text] of page.texts.entries()) {
    if (structure.usedTexts.has(index) || structure.takenRefs.has(index) || structure.partLabels.has(index)) continue;
    const type = circuitNameKey(text.str)?.type;
    if (!type || insideOutline(text, structure) || !nameTarget(text, structure)) continue;
    const entry = words.get(text.colour) ?? { net: 0, all: 0 };
    entry.all++;
    if (type === "net") entry.net++;
    words.set(text.colour, entry);
  }
  return [...words].filter(([, entry]) => entry.net >= 2 && entry.net >= entry.all * NAME_SHARE).sort((a, b) => b[1].net - a[1].net)[0]?.[0] ?? null;
}

/**
 * The triangle power symbols of a page (the user's company standard): two slanted strokes of one length meeting at a
 * point, their other ends level with each other and joined by a third. The line comes to the middle of that third side.
 */
function powerTriangles(page: CircuitVectorPage, wireColour: string, reach: number): Array<{ apex: [number, number]; foot: [number, number] }> {
  // Every measure is a share of the side's own length, so the symbol reads the same drawn at any size.
  const strokes = page.segments.filter(segment => segment.colour !== wireColour && !segment.curved && length(segment) <= 8 * reach);
  const slanted = strokes.filter(segment => { const size = length(segment); return size >= 1.2 && Math.abs(segment.x1 - segment.x2) > 0.1 * size && Math.abs(segment.y1 - segment.y2) > 0.1 * size; });
  const found: Array<{ apex: [number, number]; foot: [number, number] }> = [];
  let everything: SegmentGrid | null = null;
  // Only strokes with an end by one of the other's ends can meet in a point: a sheet with 600 slanted strokes (the marks of
  // its off-page connectors) has 180,000 pairs otherwise.
  const cell = 0.8 * reach, ends = new Map<string, number[]>(), at = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  slanted.forEach((s, index) => { for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) { const key = at(x, y), list = ends.get(key); if (list) list.push(index); else ends.set(key, [index]); } });
  const meeting = (index: number) => {
    const s = slanted[index], others = new Set<number>();
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) for (const dx of [-cell, 0, cell]) for (const dy of [-cell, 0, cell]) for (const other of ends.get(at(x + dx, y + dy)) ?? []) if (other > index) others.add(other);
    return [...others].sort((a, b) => a - b).map(other => slanted[other]);
  };
  for (const [index, one] of slanted.entries()) for (const two of meeting(index)) {
    const size = length(one), near = 0.1 * size;
    if (Math.abs(size - length(two)) > near) continue;
    for (const [a, b] of [[[one.x1, one.y1], [one.x2, one.y2]], [[one.x2, one.y2], [one.x1, one.y1]]] as Array<[[number, number], [number, number]]>) {
      for (const [c, d] of [[[two.x1, two.y1], [two.x2, two.y2]], [[two.x2, two.y2], [two.x1, two.y1]]] as Array<[[number, number], [number, number]]>) {
        // a and c meet at the point; b and d are the ends of the opposite side, level with each other up-down or sideways.
        if (dist(a[0], a[1], c[0], c[1]) > near) continue;
        const level = Math.abs(b[1] - d[1]) <= near && Math.abs((b[0] + d[0]) / 2 - a[0]) <= near, upright = Math.abs(b[0] - d[0]) <= near && Math.abs((b[1] + d[1]) / 2 - a[1]) <= near;
        if (!(level || upright) || dist(b[0], b[1], d[0], d[1]) < 0.3 * size) continue;
        // Nothing else comes to the point: a diode's bar crosses it, a buffer's output leaves it.
        const same = (s: CircuitVectorSegment, t: CircuitVectorSegment) => (dist(s.x1, s.y1, t.x1, t.y1) < 0.03 * size && dist(s.x2, s.y2, t.x2, t.y2) < 0.03 * size) || (dist(s.x1, s.y1, t.x2, t.y2) < 0.03 * size && dist(s.x2, s.y2, t.x1, t.y1) < 0.03 * size);
        if ((everything ??= new SegmentGrid(page.segments)).near(a[0], a[1], near).some(other => !same(page.segments[other], one) && !same(page.segments[other], two))) continue;
        // The third side is drawn: the two strokes of an off-page mark («) have none, and the name printed beside such a
        // mark belongs to another line (E1.S, 2026-12-02: a switch's output name went to its select line).
        const shut = strokes.some(side => (dist(side.x1, side.y1, b[0], b[1]) <= near && dist(side.x2, side.y2, d[0], d[1]) <= near) || (dist(side.x1, side.y1, d[0], d[1]) <= near && dist(side.x2, side.y2, b[0], b[1]) <= near));
        if (shut) found.push({ apex: [a[0], a[1]], foot: [(b[0] + d[0]) / 2, (b[1] + d[1]) / 2] });
      }
    }
  }
  return found;
}

/**
 * The name of each power symbol and the line it names. A triangle (the user's company standard) or a small circle (the
 * reference's) stands on its line; its name is the nearest word past it, in line with it, on the side away from the line.
 * Only that word: on the user's E1.S sheets a signal's name 8 pt over a triangle was taken with the rail's own name 3 pt
 * over it, and two signals were joined to the rail (2026-12-02). The symbol may stand on a corner where two pieces of a
 * rail meet (joined by a short stem in another ink), with no free end of a line under it. A circle drawn in the ink of
 * the parts is a test pad when the word nearest it is a Ref Des; in any other ink it is a power symbol whatever its name
 * looks like (the reference's rail called by two letters and four digits, 2026-12-02), and where every stroke is one ink
 * the Ref Des tells.
 */
function powerSymbolNames(page: CircuitVectorPage, triangles: ReadonlyArray<{ apex: [number, number]; foot: [number, number] }>, wires: readonly CircuitVectorSegment[], wireGrid: SegmentGrid, reach: number, bodyColour: string | null, usedTexts: ReadonlySet<number>, pinCircles: ReadonlyArray<readonly [number, number]>) {
  const names = new Map<CircuitVectorText, string>(), round: Array<{ ring: NonNullable<CircuitVectorPage["rings"]>[number]; word: CircuitVectorText }> = [];
  // The nearest end of a line to a point, within a reach; failing that (`through`), a line drawn through the point.
  const lineAt = (x: number, y: number, within: number, through = 0) => {
    let meets: { wire: number; x: number; y: number; gap: number } | null = null;
    for (const index of wireGrid.near(x, y, within)) {
      const s = wires[index];
      for (const [ex, ey] of [[s.x1, s.y1], [s.x2, s.y2]]) { const gap = dist(ex, ey, x, y); if (gap <= within && (!meets || gap < meets.gap)) meets = { wire: index, x: ex, y: ey, gap }; }
    }
    if (!meets && through) for (const index of wireGrid.near(x, y, through)) {
      const gap = toSegment(x, y, wires[index]).gap;
      if (gap <= through && (!meets || gap < meets.gap)) meets = { wire: index, x, y, gap };
    }
    return meets;
  };
  // The nearest word past the tip, going the way given (from the line to the tip).
  const wordPast = (tip: [number, number], way: [number, number]) => {
    let best: CircuitVectorText | null = null, nearest = POWER_NAME * reach;
    const upright = Math.abs(way[1]) >= Math.abs(way[0]);
    for (const word of page.texts) {
      const gap = textGap(word, tip[0], tip[1]);
      if (gap >= nearest || !circuitNameKey(word.str.trim())) continue;
      const past = upright ? tip[0] >= word.x0 - 0.6 * reach && tip[0] <= word.x1 + 0.6 * reach && (way[1] < 0 ? word.y1 <= tip[1] + reach : word.y0 >= tip[1] - reach)
        : tip[1] >= word.y0 - 0.6 * reach && tip[1] <= word.y1 + 0.6 * reach && (way[0] < 0 ? word.x1 <= tip[0] + reach : word.x0 >= tip[0] - reach);
      if (past) { best = word; nearest = gap; }
    }
    return best;
  };
  for (const triangle of triangles) {
    const [ax, ay] = triangle.apex, [fx, fy] = triangle.foot, meets = lineAt(fx, fy, 2 * reach, 1.2 * reach);
    if (!meets) continue;
    const word = wordPast([ax, ay], [ax - fx, ay - fy]);
    if (word) names.set(word, wireKey(meets.wire));
  }
  for (const ring of page.rings ?? []) {
    if (pinCircles.some(([x, y]) => dist(x, y, ring.x, ring.y) <= TOL)) continue;
    const meets = lineAt(ring.x, ring.y, ring.size * 1.6 + 1.5);
    if (!meets) continue;
    // Its nearest word of any kind tells a test pad (a Ref Des) from a power symbol, where the ink does not.
    const partInk = !bodyColour || ring.colour === bodyColour;
    let any: CircuitVectorText | null = null, nearest = 14 * reach;
    for (const [index, word] of page.texts.entries()) { const gap = textGap(word, ring.x, ring.y); if (gap < nearest && !usedTexts.has(index) && circuitNameKey(word.str.trim())) { any = word; nearest = gap; } }
    if (partInk && any && circuitTokenType(any.str.trim()) === "refdes") continue;
    const word = wordPast([ring.x, ring.y], [ring.x - meets.x, ring.y - meets.y]);
    if (!word || (partInk && circuitTokenType(word.str.trim()) === "refdes")) continue;
    names.set(word, wireKey(meets.wire)); round.push({ ring, word });
  }
  return { names, round };
}

/**
 * Where lines meet the ground symbols of a page: three or more straight bars, each shorter than the one before, stacked
 * on one axis (not drawn in the wire colour). The line meets the widest bar at its middle, or the far end of a short stem
 * drawn from there (the reference draws a 2 pt stem, then bars 3.6, 2.2 and 0.8 pt wide; the user's library four bars
 * from 7.2 pt wide straight on the line). The symbol may hang from a corner where lines meet, not only from a free end.
 */
function groundSymbols(page: CircuitVectorPage, wireColour: string, reach: number): Array<[number, number]> {
  const strokes = page.segments.filter(segment => segment.colour !== wireColour && !segment.curved && length(segment) <= 12 * reach && length(segment) > 0);
  const points: Array<[number, number]> = [];
  for (const flat of [true, false]) {
    // Bars lying flat are stacked up or down; bars standing are stacked left or right.
    const bars = strokes.filter(segment => flat ? Math.abs(segment.y1 - segment.y2) < 0.05 : Math.abs(segment.x1 - segment.x2) < 0.05)
      .map(segment => ({ mid: flat ? (segment.x1 + segment.x2) / 2 : (segment.y1 + segment.y2) / 2, at: flat ? segment.y1 : segment.x1, size: length(segment) }));
    const stems = strokes.filter(segment => flat ? Math.abs(segment.x1 - segment.x2) < 0.05 : Math.abs(segment.y1 - segment.y2) < 0.05);
    for (const widest of bars) {
      // Every measure is a share of the widest bar, so the symbol reads the same drawn at any size.
      const size = widest.size;
      if (size < 1.5) continue;
      for (const way of [1, -1]) {
        let last = widest, count = 1;
        for (;;) {
          const next = bars.filter(bar => Math.abs(bar.mid - widest.mid) <= 0.17 * size && (bar.at - last.at) * way > 0.04 * size && (bar.at - last.at) * way < 0.6 * size && bar.size < last.size - 0.05 * size)
            .sort((a, b) => (a.at - b.at) * way)[0];
          if (!next) break;
          last = next; count++;
        }
        if (count < 3) continue;
        const tip: [number, number] = flat ? [widest.mid, widest.at] : [widest.at, widest.mid];
        points.push(tip);
        // A stem from the widest bar back towards the line.
        for (const stem of stems) {
          const ends: Array<[number, number]> = [[stem.x1, stem.y1], [stem.x2, stem.y2]];
          const on = ends.findIndex(([x, y]) => dist(x, y, tip[0], tip[1]) <= 0.15 * size);
          if (on >= 0 && length(stem) <= 1.2 * size) points.push(ends[1 - on]);
        }
      }
    }
  }
  return points;
}

/**
 * Names set side by side can be stored as one string of the PDF: two power symbols next to each other on the user's E1.S
 * sheet had their names in one string ("RAIL_A RAIL_B"), which is no name at all (a name is one word), so neither rail
 * was named and every part on them read as wired differently (2026-12-02). A string whose every word is shaped like a
 * line name is those names, each placed by its share of the string's letters.
 */
function splitNameStrings(page: CircuitVectorPage): CircuitVectorPage {
  let split = false;
  const texts = page.texts.flatMap(text => {
    const whole = text.str.trim(), words = whole.split(/ +/);
    if (text.rotated || words.length < 2 || words.length > 4 || !words.every(word => circuitNameKey(word)?.type === "net")) return [text];
    split = true;
    const width = text.x1 - text.x0;
    let from = 0;
    return words.map(word => { const start = whole.indexOf(word, from); from = start + word.length; return { ...text, str: word, x0: text.x0 + width * start / whole.length, x1: text.x0 + width * (start + word.length) / whole.length }; });
  });
  return split ? { ...page, texts } : page;
}

/**
 * The connections of one page: every pin of a named part with the line it is on, and the names printed on each line. A
 * part drawn in sections (U5A, U5B) is one part.
 */
export function readCircuitPageNetlist(drawing: CircuitVectorPage, pageNumber: number, roles: CircuitInkRoles = circuitInkRoles(drawing)): CircuitPageNetlist {
  const page = splitNameStrings(separateByOrder(drawing));
  const empty: CircuitPageNetlist = { page: pageNumber, roles, pins: [], names: [], ...pictureShare(page), ...tinyPinWords(page), stats: { wires: 0, pins: 0, parts: 0, unnamedParts: 0, unnumberedPins: 0, dots: page.dots.length, segments: page.segments.length, texts: page.texts.length } };
  if (!roles.wire || !roles.pin) return empty;
  const structure = structureOf(page, { wire: roles.wire, pin: roles.pin, body: roles.body });
  const { nets, symbols, usedTexts, takenRefs } = structure;
  // The colour of pin names on this sheet: the words inside parts with many pins, when that is not the colour of the Ref
  // Des (the user's sheets print pin names blue and Ref Des another blue or black; the reference prints all black). A pin
  // name printed past its part's outline is still a pin name: GNDBALL_0001 by a BGA's ground balls sat on the line of a
  // GND symbol on the user's CPU module (2026-12-01).
  const inside = new Map<string, number>(), refColours = new Map<string, number>();
  page.texts.forEach((text, index) => { if (takenRefs.has(index)) tally(refColours, text.colour); else if (!usedTexts.has(index) && insideOutline(text, structure)) tally(inside, text.colour); });
  const [insideColour, insideCount] = [...inside].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const pinNameColour = insideCount >= 8 && insideCount >= [...inside.values()].reduce((sum, n) => sum + n, 0) * 0.6
    && insideColour !== [...refColours].sort((a, b) => b[1] - a[1])[0]?.[0] ? insideColour : null;
  // ... and only by a part with many pins (within two and a half pin lengths of its outline): a line name printed in the
  // same colour elsewhere stays (ChatGPT review, 2026-12-02).
  const pinLengths = structure.pins.map(item => dist(item.outer[0], item.outer[1], item.inner[0], item.inner[1])).sort((a, b) => a - b);
  const chipReach = Math.max(20 * structure.scale.reach, 2.5 * (pinLengths[Math.floor(pinLengths.length / 2)] ?? 8));
  const nearChip = (text: CircuitVectorText) => structure.outlines.some(box => boxGap(text, box) <= chipReach);
  // A word of a sentence or a title has another word of its size right beside it on its baseline (LAYOUT NOTE: PLEASE
  // MINIMIZE THE STUB ON THIS SIGNAL; CPU1 CORE over a block of the user's sheets, 2026-12-01); a line's name stands
  // alone, the sheet numbers and grid places printed after it aside. Two names side by side (GND GND, P3V3 P1V8 under
  // their power symbols) are no sentence: one of the two words is a plain word.
  const onBaseline = new Map<number, number[]>();
  page.texts.forEach((text, index) => { const key = Math.round(text.rotated ? text.x1 : text.y1), list = onBaseline.get(key); if (list) list.push(index); else onBaseline.set(key, [index]); });
  const inPhrase = (index: number) => {
    const text = page.texts[index], base = text.rotated ? text.x1 : text.y1, key = Math.round(base), own = text.str.trim().toUpperCase();
    const named = circuitTokenType(own) === "net";
    for (const near of [key - 1, key, key + 1]) for (const other of onBaseline.get(near) ?? []) {
      const word = page.texts[other], str = word.str.trim();
      // A part's own words (COMMON under a capacitor right beside the GND of the symbol under it) make no sentence.
      if (usedTexts.has(other) || takenRefs.has(other) || structure.partLabels.has(other)) continue;
      // Nor does a maker's part number: a resistor's, printed past its far pin and right before the name of the line there,
      // made a "sentence" of the two and the line lost its name on the reference's E1.S sheet (2026-12-02).
      if (/-GP$/i.test(str)) continue;
      if (other === index || word.rotated !== text.rotated || Math.abs((word.rotated ? word.x1 : word.y1) - base) > text.size * 0.3 || Math.abs(word.size - text.size) > text.size * 0.15) continue;
      if (!/[A-Za-z]/.test(str) || SHEET_LIST.test(str) || GRID_PLACE.test(str) || str.toUpperCase() === own || (named && circuitTokenType(str) === "net")) continue;
      const gap = text.rotated ? Math.max(word.y0 - text.y1, text.y0 - word.y1) : Math.max(word.x0 - text.x1, text.x0 - word.x1);
      if (gap >= -0.5 && gap <= text.size * 0.8) return true;
    }
    return false;
  };
  // Lines joining a pin, and the length of wire on each line (worked out once, when a port word asks).
  let pinRootSet: Set<string> | null = null, lengthByRoot: Map<string, number> | null = null;
  const pinRoots = () => pinRootSet ??= new Set(structure.pins.filter(item => item.shape).map(item => nets.find(item.key)));
  const wireLength = () => { if (!lengthByRoot) { lengthByRoot = new Map(); structure.wires.forEach((s, index) => { const root = nets.find(wireKey(index)); lengthByRoot!.set(root, (lengthByRoot!.get(root) ?? 0) + length(s)); }); } return lengthByRoot; };
  type Found = { name: string; root: string | null; end: boolean; size: number; rail?: boolean; ends?: Array<{ at: number; gap: number; wire: number }>; fallback?: string; byOwnEnd?: boolean; port?: boolean; word?: CircuitVectorText };
  const candidates: Found[] = [], ports = blockPorts(page, structure);
  // Sheets that print the load along a supply (5V, then 0.01A or 3A, on the line into each driver of the reference CPU
  // module) say how much it carries there, not what it is called: "5V" joined eleven supplies into one line (2026-12-17).
  const loads = page.texts.some(text => /^\d+(?:\.\d+)?m?A$/.test(text.str.trim()));
  for (const [index, text] of page.texts.entries()) {
    if (usedTexts.has(index) || takenRefs.has(index) || structure.partLabels.has(index) || (text.colour === pinNameColour && nearChip(text))) continue;
    if (ports.has(index)) continue;
    if (loads && /^\d+(?:\.\d+)?V$/.test(text.str.trim()) && !structure.symbolNames.has(text)) continue;
    // (The word past a power triangle's point is a name though shaped like a Ref Des.)
    const railWord = structure.symbolNames.has(text) ? circuitNameKey(text.str.trim()) : null;
    const name = lineNameOf(text, roles) ?? (railWord?.type === "refdes" ? railWord.key : null);
    if (!name || insideOutline(text, structure) || inPhrase(index)) continue;
    const how: { end: boolean; ends?: Array<{ at: number; gap: number; wire: number }>; fallback?: string } = { end: false }, target = nameTarget(text, structure, how);
    // The direction printed in an off-page connector sits at its own line's end, or inside the connector's outline drawn in
    // wire ink (short pieces joining no pin: the all-black reference draws its ports so, an OUT mid-line on its sheet
    // 89); the same word along a line is its name, whatever other real line ends there are near it (ChatGPT review 2026-12-02).
    if (PORT_TYPE.test(name) && target) {
      const ends = structure.freeEnds.filter(end => textGap(text, end.x, end.y) <= 12 * structure.scale.reach);
      const outline = (root: string) => !pinRoots().has(root) && (wireLength().get(root) ?? 0) < 6 * text.size;
      // Beside its own line's end or a port outline: the connector's word. Taken by a line end it is decided once the ends
      // are shared out (below): one it wins is the connector's, even 16 pt past it; one a nearer name took sends it back
      // to the line it is printed along (ChatGPT review 2026-12-02).
      if (ends.some(end => { const root = nets.find(wireKey(end.wire)); return root === nets.find(target) || outline(root); })) continue;
    }
    // Printed right by a free end of the line it names (6 pt), though taken along the line.
    const byOwnEnd = Boolean(target) && structure.freeEnds.some(end => nets.find(wireKey(end.wire)) === nets.find(target!) && textGap(text, end.x, end.y) <= 6 * structure.scale.reach);
    if (target) candidates.push({ name, root: nets.find(target), end: how.end, size: text.size, rail: structure.symbolNames.has(text), ends: how.ends, fallback: how.fallback, byOwnEnd, port: PORT_TYPE.test(name), word: text });
  }
  // A title over a block of the sheet is printed far bigger than the line names (12V_MAIN at 3 times their size on the
  // reference CPU module, 2026-12-01): it names no line. Power names printed smaller than the rest stay (0V, GND). Titles
  // go first, so they take no line end from a name (ChatGPT review, 2026-12-02).
  const sizes = candidates.map(item => item.size).sort((a, b) => a - b), usualSize = sizes[Math.floor(sizes.length / 2)];
  // (The name at a power symbol is that symbol's, however large: the reference CPU module prints its rails at 5.7 pt among
  // line names of 3.4 pt, and every rail of those sheets was left without a name, 2026-12-17.)
  const found = candidates.filter(item => item.rail || !(sizes.length >= 8 && item.size > usualSize * 1.6));
  // One name to a line end, as a power symbol or an off-page connector prints one: the nearest pairs first, so an
  // off-page name 14 pt past its own arrow and 9 pt from the stem of a ground symbol takes its own end once the
  // symbol's GND has the stem (the user's sheet, 2026-12-02). A name that loses every end it could take names no line
  // (it no longer stays on the end it lost: ChatGPT review), unless it was hanging under a line, which it then names.
  // Real names first: a connector's direction word only takes an end no name wants (it is dropped there anyway).
  const endPairs = found.flatMap((item, index) => (item.ends ?? []).map(option => ({ index, ...option }))).sort((a, b) => Number(Boolean(found[a.index].port)) - Number(Boolean(found[b.index].port)) || a.gap - b.gap);
  const holder = new Map<number, number>(), placedAt = new Map<number, { at: number; wire: number }>();
  for (const pair of endPairs) {
    if (holder.has(pair.at) || placedAt.has(pair.index)) continue;
    holder.set(pair.at, pair.index); placedAt.set(pair.index, pair);
  }
  // A name left without an end takes one back from a name that has another end to go to, so a name with other ends near
  // cannot keep another's only end (ChatGPT review, 2026-12-02).
  const takeBack = (index: number, seen: Set<number>): boolean => {
    for (const option of found[index].ends ?? []) {
      const held = holder.get(option.at);
      // A real name takes an end from a direction word outright.
      if (held !== undefined && !(found[held].port && !found[index].port) && (seen.has(held) || (seen.add(held), !takeBack(held, seen)))) continue;
      if (held !== undefined && found[held].port && !found[index].port) placedAt.delete(held);
      holder.set(option.at, index); placedAt.set(index, option);
      return true;
    }
    return false;
  };
  found.forEach((item, index) => { if (item.ends?.length && !placedAt.has(index)) takeBack(index, new Set([index])); });
  // Two names that both stand nearer, taken together, each at the other's end change places: with two off-page names on
  // lines 4 pt apart the lower one hung 4.4 pt under the upper line's end and 4.6 pt past its own, took the upper, and left
  // the lower end to a name 11 pt away: one pair's N read as another pair's P (the user's CPU module, 2026-12-17).
  for (let round = 0, swapped = true; swapped && round < 5; round++) {
    swapped = false;
    for (const [a, atA] of placedAt) for (const other of found[a].ends ?? []) {
      const b = holder.get(other.at);
      if (b === undefined || b === a || other.at === placedAt.get(a)!.at) continue;
      const back = found[b].ends?.find(option => option.at === placedAt.get(a)!.at), now = found[a].ends!.find(option => option.at === placedAt.get(a)!.at), theirs = found[b].ends!.find(option => option.at === other.at);
      if (!back || !now || !theirs || other.gap + back.gap > now.gap + theirs.gap - structure.scale.reach) continue;
      holder.set(other.at, a); holder.set(back.at, b); placedAt.set(a, other); placedAt.set(b, back);
      swapped = true;
      break;
    }
  }
  const placed = new Set(placedAt.keys());
  // A connector's direction word that won a line end is the connector's, not the line's name.
  for (const [index, option] of placedAt) found[index].root = found[index].port ? null : nets.find(wireKey(option.wire));
  found.forEach((item, index) => {
    if (!item.ends?.length || placed.has(index)) return;
    if (item.fallback) { item.root = nets.find(item.fallback); item.end = false; } else item.root = null;
  });
  // (`printed`: the words that gave a line each of its names, for boxing the name itself.)
  const named = new Map<string, Set<string>>(), atEnd = new Set<string>(), byOwnEnd = new Set<string>(), printed = new Map<string, CircuitVectorText[]>();
  for (const { name, root, end, byOwnEnd: near, word } of found) {
    if (!root) continue;
    const set = named.get(root) ?? new Set<string>();
    set.add(name);
    named.set(root, set);
    if (word) printed.set(`${root} ${name}`, [...(printed.get(`${root} ${name}`) ?? []), word]);
    if (end) atEnd.add(`${root} ${name}`);
    if (end || near) byOwnEnd.add(`${root} ${name}`);
  }
  // A word printed by every part of a kind (a value such as VIRTUAL_SHORT or a connector's type, a rating such as 16V) lands on
  // the line beside each of them, and read as a name it made one line of lines that carry names of their own: 20 lines
  // on the reference CPU module, 49 on the user's (2026-12-01). A line's name never joins lines named otherwise. A name
  // at the end of a line (a power symbol, an off-page connector) is the line's for sure and stays.
  const linesOf = new Map<string, string[]>();
  for (const [root, set] of named) for (const name of set) linesOf.set(name, [...(linesOf.get(name) ?? []), root]);
  for (const [name, roots] of linesOf) {
    if (roots.length < 2) continue;
    const others = new Set<string>();
    const alsoNamed = roots.filter(root => { const rest = [...named.get(root)!].filter(other => other !== name); rest.forEach(other => others.add(other)); return rest.length > 0; });
    if (others.size >= 2 && alsoNamed.length >= roots.length / 2) for (const root of roots) if (!byOwnEnd.has(`${root} ${name}`)) named.get(root)!.delete(name);
  }
  // A line read with three names or more carries a table, a legend or a part's pin names, not its own names: eleven power
  // names on one rule of a table, and a controller's pin names with notes on its lines, on the reference CPU module's
  // VR sheets (2026-12-01). Such a line keeps the one name printed at its end if it has one, else none.
  // A line joining two parts' pins or more is a real line and keeps them (sense lines drawn onto a rail; ChatGPT review).
  const partPinsOn = new Map<string, number>();
  for (const item of structure.pins) if (item.shape && symbols.get(item.shape)?.ref) { const root = nets.find(item.key); partPinsOn.set(root, (partPinsOn.get(root) ?? 0) + 1); }
  const linesNamed = new Map<string, number>();
  for (const set of named.values()) for (const name of set) linesNamed.set(name, (linesNamed.get(name) ?? 0) + 1);
  for (const [root, set] of named) {
    if (set.size < 3) continue;
    // A real line keeps its names, but one that also names other lines of this page joins them only when printed at this
    // line's end: a note among two real names was the only name of two other lines (ChatGPT review 2026-12-02).
    // Printed at the line's end (taken by it, or along the line right by its free end: ChatGPT review 2026-12-02) it stays.
    if ((partPinsOn.get(root) ?? 0) >= 2) { for (const name of [...set]) if ((linesNamed.get(name) ?? 0) > 1 && !byOwnEnd.has(`${root} ${name}`)) set.delete(name); continue; }
    const ends = [...set].filter(name => byOwnEnd.has(`${root} ${name}`));
    if (ends.length === 1) named.set(root, new Set(ends)); else named.delete(root);
  }
  for (const [root, set] of named) if (!set.size) named.delete(root);
  // Numbers for the lines, in reading order, and every pin of a named part.
  const ids = new Map<string, number>();
  const idOf = (root: string) => { let id = ids.get(root); if (id === undefined) { id = ids.size; ids.set(root, id); } return id; };
  const box = (s: CircuitVectorSegment): CircuitCropRect => {
    const x0 = Math.min(s.x1, s.x2) - 2, y0 = Math.min(s.y1, s.y2) - 2, x1 = Math.max(s.x1, s.x2) + 2, y1 = Math.max(s.y1, s.y2) + 2;
    return { x: Math.max(0, x0 / page.width), y: Math.max(0, y0 / page.height), width: (x1 - x0) / page.width, height: (y1 - y0) / page.height };
  };
  const read: CircuitPinRead[] = [];
  const parts: NonNullable<CircuitPageNetlist["parts"]> = [];
  let unnamedParts = 0, unnumberedPins = 0, namelessPins = 0;
  const drawn: NonNullable<CircuitPageNetlist["drawn"]> = [], copies = new Map<string, number>();
  const freeNumbers = page.texts.filter((text, index) => !usedTexts.has(index) && /^[12]$/.test(text.str.trim()));
  const numberNear = (item: Pin) => freeNumbers.some(text => Math.min(textGap(text, item.outer[0], item.outer[1]), textGap(text, item.inner[0], item.inner[1])) <= 12 * structure.scale.reach);
  for (const symbol of symbols.values()) {
    const name = partName(symbol);
    if (!name || name.type !== "refdes") { unnamedParts++; if (symbol.pins.length >= 2) namelessPins += symbol.pins.length; continue; }
    // Two parts carrying one Ref Des stay two parts (owner 2026-12-03: 「兩個零件都是用同一個location」 was not caught:
    // the second one's pins silently replaced nothing and were never compared).
    const copy = copies.get(name.key) ?? 0;
    copies.set(name.key, copy + 1);
    if (symbol.x1 > symbol.x0 || symbol.y1 > symbol.y0) drawn.push({ ref: name.key, ...(copy ? { copy } : {}), pins: symbol.pins.length,
      box: { x: Math.max(0, (symbol.x0 - 2) / page.width), y: Math.max(0, (symbol.y0 - 2) / page.height), width: (symbol.x1 - symbol.x0 + 4) / page.width, height: (symbol.y1 - symbol.y0 + 4) / page.height } });
    // Parts that print pin names inside (three pins or more, as the pin-name colour is learned): a resistor's body holds none.
    const { outline } = symbol;
    if (symbol.pins.length >= 3 && outline.x1 > outline.x0 && outline.y1 > outline.y0)
      parts.push({ ref: name.key, box: { x: Math.max(0, outline.x0 / page.width), y: Math.max(0, outline.y0 / page.height), width: (outline.x1 - outline.x0) / page.width, height: (outline.y1 - outline.y0) / page.height } });
    // A two-pin part drawn without pin numbers (resistors, capacitors): its pins are 1 and 2 in no particular order. A
    // number printed on one pin fixes both (only the other is a guess); a diode's pins are never guessed, since which way
    // round it sits is the point (ChatGPT review 2026-12-01: a reversed diode read as the same).
    // A resistor's or capacitor's two pins are 1 and 2: another number by one of them is a neighbour's (pin 5 of a
    // transistor whose gate is drawn as a wire gave a resistor a pin 5 on the user's E1.S sheet, 2026-12-02), read as none.
    const plainTwo = symbol.pins.length === 2 && circuitEitherWay(name.key);
    // The same number on both pins of a two-pin part belongs to neither for sure (a real 1 and a neighbour's 1: ChatGPT
    // review 2026-12-02). Parts with more pins keep theirs: the reference repeats numbers across a connector's rows, and
    // dropping them left 36 pins of one sheet unnumbered.
    const twin = symbol.pins.length === 2 && Boolean(symbol.pins[0].number) && symbol.pins[0].number === symbol.pins[1].number;
    const numberOf = (item: Pin) => (plainTwo && item.number && item.number !== "1" && item.number !== "2") || twin ? "" : item.number;
    const unnumbered = symbol.pins.filter(item => !numberOf(item));
    const guessable = symbol.pins.length === 2 && unnumbered.length > 0 && !POLARISED.test(name.key);
    const have = symbol.pins.map(numberOf).find(Boolean);
    for (const item of symbol.pins) {
      // A part of one pin (a test point) has pin 1.
      const own = numberOf(item), number = own || (symbol.pins.length === 1 ? "1" : guessable ? (have ? (have === "1" ? "2" : "1") : String(unnumbered.indexOf(item) + 1)) : "");
      if (!number) { unnumberedPins++; continue; }
      read.push({ ref: name.key, pin: number, net: idOf(nets.find(item.key)), box: box(item.s), ...(guessable && !own ? { guessed: true } : {}), ...(guessable && have && !own ? { anchored: true } : {}), ...(guessable && !own && freeNumbers.length && numberNear(item) ? { numberNear: true } : {}),
        ...(structure.noConnect.has(item) ? { noConnect: true } : {}), ...(copy ? { copy } : {}) });
    }
  }
  // A ground symbol printed with no word (bars of shrinking width across the end of a line) is ground all the same: the
  // reference prints GND under each, the user's library prints nothing, so six pull-downs each on its own ground symbol
  // read as joined in one drawing and apart in the other (E1.S, 2026-12-02). A line ending on one, with no name, is GND.
  for (const [x, y] of structure.grounds) {
    for (const index of structure.wireGrid.near(x, y, TOL)) {
      const s = structure.wires[index];
      if (dist(s.x1, s.y1, x, y) > TOL && dist(s.x2, s.y2, x, y) > TOL) continue;
      const root = nets.find(wireKey(index)), set = named.get(root) ?? new Set<string>();
      if (![...set].some(name => /GND/.test(name))) { set.add("GND"); named.set(root, set); }
    }
  }
  for (const item of structure.pins) if (structure.grounds.some(([x, y]) => dist(x, y, item.outer[0], item.outer[1]) <= TOL)) {
    const root = nets.find(item.key), set = named.get(root) ?? new Set<string>();
    if (![...set].some(name => /GND/.test(name))) { set.add("GND"); named.set(root, set); }
  }
  // A sheet of decoupling capacitors says its one line in the heading (57 capacitors between C1_VDDP, in letters nine times
  // the size of the rest, and ground, on the reference CPU module): no name stands at the line, and the same 57 on another
  // supply in the redraw said nothing (2026-12-17). Only where one unnamed line holds nearly all that is not ground, eight
  // pins or more, and one heading is shaped like a line name.
  {
    const joins = new Map<string, number>();
    for (const item of structure.pins) if (item.shape && symbols.get(item.shape)?.ref) { const root = nets.find(item.key); if (![...(named.get(root) ?? [])].some(name => /GND/.test(name))) joins.set(root, (joins.get(root) ?? 0) + 1); }
    const [first] = [...joins].sort((a, b) => b[1] - a[1]), all = [...joins.values()].reduce((sum, n) => sum + n, 0);
    if (first && first[1] >= 8 && first[1] >= all * 0.8 && !named.get(first[0])?.size) {
      const letters = page.texts.map(text => text.size).sort((a, b) => a - b), usual = letters[Math.floor(letters.length / 2)] ?? 0;
      const headings = new Set(page.texts.filter(text => text.size >= usual * 3 && !text.rotated && circuitNameKey(text.str.trim())?.type === "net").flatMap(text => lineNameOf(text, roles) ?? (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(text.str.trim()) ? text.str.trim() : [])));
      if (headings.size === 1) named.set(first[0], headings);
    }
  }
  // Where each name stands: the first word that gave it, top to bottom and left to right.
  const reading = (a: CircuitVectorText, b: CircuitVectorText) => Math.abs(a.y0 - b.y0) > 2 * structure.scale.reach ? a.y0 - b.y0 : a.x0 - b.x0;
  const labelAt = (root: string, name: string): CircuitCropRect | null => {
    const word = [...(printed.get(`${root} ${name}`) ?? [])].sort(reading)[0];
    return word ? { x: Math.max(0, word.x0 / page.width), y: Math.max(0, word.y0 / page.height), width: (word.x1 - word.x0) / page.width, height: (word.y1 - word.y0) / page.height } : null;
  };
  const names = [...named].map(([root, set]) => { const list = [...set].sort(), at = list.map(name => labelAt(root, name)); return { net: idOf(root), names: list, ...(at.some(Boolean) ? { at } : {}) }; });
  const roundPower = readRoundPower(page, structure, roles), crossed = readCrossedParts(page, structure), offPage = readOffPage(page, structure, roles), facts = readPartFacts(page, structure, crossed);
  const partWords = [...new Set([...structure.partLabels].flatMap(index => page.texts[index]?.str.trim().split(/\s+/) ?? []).filter(Boolean))];
  return { page: pageNumber, roles, pins: read, names, stats: { wires: structure.wires.length, pins: structure.pins.length, parts: symbols.size, unnamedParts, unnumberedPins, ...(namelessPins ? { namelessPins } : {}), dots: page.dots.length,
      segments: page.segments.length, texts: page.texts.length, refWords: structure.refWords, refsRead: takenRefs.size },
    ...(roundPower.length ? { roundPower } : {}), ...(crossed.length ? { crossed } : {}), ...(offPage.length ? { offPage } : {}), ...(parts.length ? { parts } : {}), ...(partWords.length ? { partWords } : {}),
    ...(drawn.length ? { drawn } : {}), ...(structure.typeWords.length ? { typeWords: structure.typeWords } : {}), ...(structure.pinWords.length ? { pinWords: structure.pinWords } : {}), ...(structure.looseRefs.length ? { looseRefs: structure.looseRefs } : {}), ...pictureShare(page), facts };
}

/**
 * Off-page connectors: the sheet numbers OrCAD prints beside the name ("3,5" or "1,51", in the name's colour, on its
 * baseline, before or after it; the user's E1.S and riser sheets 2026-12-01), so the sheets a line goes on to can be
 * checked together (owner: 「跨頁符號他如果對應的那個頁面有問題你也要查得出來…包含相關的頁面要一次檢查」).
 */
function readOffPage(page: CircuitVectorPage, structure: PageStructure, roles: CircuitInkRoles) {
  const found = new Map<string, { name: string; pages: number[]; box: CircuitCropRect }>();
  page.texts.forEach((numbers, index) => {
    if (structure.usedTexts.has(index) || !SHEET_LIST.test(numbers.str.trim())) return;
    let best: { text: CircuitVectorText; gap: number } | null = null;
    for (const [other, text] of page.texts.entries()) {
      if (other === index || structure.usedTexts.has(other) || structure.takenRefs.has(other) || structure.partLabels.has(other) || text.colour !== numbers.colour || text.rotated !== numbers.rotated) continue;
      // On one baseline, side by side. Looked at first: which line a word names takes far longer to tell, and it was told
      // for every pair of words (a memory sheet with the sheet numbers beside each of 160 names took four seconds, the
      // window standing still; 2026-12-17).
      const [baseA, baseB] = numbers.rotated ? [numbers.x1, text.x1] : [numbers.y1, text.y1];
      if (Math.abs(baseA - baseB) > Math.max(1, numbers.size * 0.3)) continue;
      const gap = numbers.rotated ? Math.max(text.y0 - numbers.y1, numbers.y0 - text.y1) : Math.max(text.x0 - numbers.x1, numbers.x0 - text.x1);
      if (gap < -0.5 || gap > SHEET_GAP * structure.scale.reach || (best && best.gap <= gap)) continue;
      // A connector's direction word (OUT 5,6) names no line, so it links no sheets (ChatGPT review 2026-12-02).
      const key = lineNameOf(text, roles);
      if (!key || PORT_TYPE.test(key) || !nameTarget(text, structure)) continue;
      best = { text, gap };
    }
    if (!best || insideOutline(best.text, structure)) return;
    const key = lineNameOf(best.text, roles)!, pages = numbers.str.split(/[,，\s]+/).map(Number).filter(value => Number.isInteger(value) && value > 0);
    const text = best.text, entry = found.get(key);
    if (entry) { for (const value of pages) if (!entry.pages.includes(value)) entry.pages.push(value); return; }
    found.set(key, { name: key, pages, box: { x: Math.max(0, (text.x0 - 1) / page.width), y: Math.max(0, (text.y0 - 1) / page.height), width: (text.x1 - text.x0 + 2) / page.width, height: (text.y1 - text.y0 + 2) / page.height } });
  });
  return [...found.values()].map(entry => ({ ...entry, pages: entry.pages.sort((a, b) => a - b) }));
}

/**
 * The value and the not-fitted mark of each part (see CircuitPageNetlist.facts). Told from the words alone, a mark went to
 * the nearest Ref Des: in a row of resistors whose words run down between them that is the neighbour's as often as not,
 * and 86 parts of the user's CPU module were 「上件狀態不一樣」 of which four were. A word in the column under a number is that
 * part's; any other stands at the symbol nearest to it, one value and one mark to a part, nearest first.
 */
function readPartFacts(page: CircuitVectorPage, structure: PageStructure, crossed: ReadonlyArray<{ ref: string; box: CircuitCropRect }>) {
  const facts: NonNullable<CircuitPageNetlist["facts"]> = {}, refAt = new Map<number, string>();
  const keyOf = (ref: string) => circuitNameKey(ref)?.key ?? ref;
  for (const index of structure.takenRefs) refAt.set(index, keyOf(page.texts[index].str));
  const named = [...structure.symbols.values()].filter(symbol => symbol.ref).map(symbol => ({ ref: keyOf(symbol.ref), symbol }));
  const place = (text: CircuitVectorText): CircuitCropRect => ({ x: Math.max(0, text.x0 / page.width), y: Math.max(0, text.y0 / page.height), width: (text.x1 - text.x0) / page.width, height: (text.y1 - text.y0) / page.height });
  type Kind = "value" | "status";
  type Pair = { index: number; ref: string; kind: Kind; key: string; cost: number; gap: number; firm: boolean; habit: string; dx: number; dy: number };
  const pairs: Pair[] = [], reach = structure.scale.reach;
  // A part says whether it is fitted in one place, whichever it says: COMMON, CHANGED or NO STUFF at the foot of its column.
  const kindOf = (word: string): { kind: Kind; key: string } | null => {
    const key = circuitLabelKey(word);
    return key === "DNP" || /^(COMMON|CHANGED)$/.test(word) ? { kind: "status", key } : /^(R|C|L):/.test(key) ? { kind: "value", key } : null;
  };
  // Where nothing says COMMON, only the parts left out carry a word (NI), over the part or beside its number: each belongs
  // to the number or the part it stands at, a crossed-out one before any other, the one under it before the one over it.
  const everySaid = page.texts.filter(text => /^(COMMON|CHANGED)$/.test(text.str.trim())).length >= Math.max(1, named.length * 0.25), struck = new Set(crossed.map(entry => entry.ref));
  const numbers = new Map<string, CircuitVectorText[]>();
  page.texts.forEach((text, index) => {
    if (structure.usedTexts.has(index)) return;
    const ref = refAt.get(index) ?? (circuitNameKey(text.str.trim())?.type === "refdes" ? keyOf(text.str.trim()) : ""), list = numbers.get(ref);
    if (ref) { if (list) list.push(text); else numbers.set(ref, [text]); }
  });
  const isLying = (symbol: PartSymbol | undefined) => { const [one, two] = symbol?.pins ?? []; return symbol?.pins.length === 2 && Math.abs(one.outer[0] - two.outer[0]) > Math.abs(one.outer[1] - two.outer[1]) * 1.5; };
  // The parts each such word could as well be printed for (compared with the other drawing's marks before anything is said).
  const couldBe = new Map<number, string[]>();
  const markCost = (mark: CircuitVectorText, ref: string, symbol?: PartSymbol) => {
    const [mx, my] = centre(mark);
    // (A lying part has its number beside it, so a word under that number is not in its column; and in rows 7.8 pt apart
    // the word over one resistor touches the resistor above it.)
    const lying = isLying(symbol);
    const at = (box: Box, number: boolean) => {
      const gap = boxGap(mark, box), cy = (box.y0 + box.y1) / 2;
      const inLine = number && !mark.rotated && ((!lying && Math.abs(mark.x0 - box.x0) <= 1) || (my > box.y0 && my < box.y1));
      const under = !inLine && my > cy + (lying ? -0.5 : 0.5) * mark.size && mx > box.x0 - mark.size && mx < box.x1 + mark.size;
      return gap * (inLine ? 0.4 : 1) + (under ? mark.size * (lying ? 4 : 1.5) : 0);
    };
    return Math.min(...(numbers.get(ref) ?? []).map(box => at(box, true)), symbol ? at(symbol, false) : Infinity) * (struck.has(ref) ? 0.3 : 1);
  };
  page.texts.forEach((text, index) => {
    if (structure.usedTexts.has(index) || structure.takenRefs.has(index)) return;
    const label = kindOf(text.str.trim());
    if (!label) return;
    const { kind, key } = label;
    const fits = (ref: string) => kind === "status" || (key[0] === "R" ? /^(P?R|RS|RN|RT|VR)\d/ : key[0] === "C" ? /^(P?C|CE|EC|TC)\d/ : /^(P?L|FB)\d/).test(ref);
    if (kind === "status" && !everySaid) {
      const place = { index, kind, key, gap: 0, firm: false, habit: "", dx: 0, dy: 0 };
      for (const { ref, symbol } of named) {
        const cost = markCost(text, ref, symbol), lying = isLying(symbol);
        if (cost <= text.size * 1.5) couldBe.set(index, [...(couldBe.get(index) ?? []), ref]);
        if (cost <= 16 * reach) pairs.push({ ...place, ref, cost, gap: cost, ...(lying ? { habit: `mark|${/^[A-Z]+/.exec(ref)?.[0]}|${text.rotated}`, dx: text.x0 - (symbol.x0 + symbol.x1) / 2, dy: text.y1 - (symbol.y0 + symbol.y1) / 2 } : {}) });
      }
      for (const ref of numbers.keys()) if (!named.some(part => part.ref === ref)) { const cost = markCost(text, ref); if (cost <= 16 * reach) pairs.push({ ...place, ref, cost }); }
      return;
    }
    const owner = structure.labelOwner.get(index), own = owner === undefined ? undefined : refAt.get(owner);
    for (const { ref, symbol } of named) {
      if (!fits(ref)) continue;
      const gap = boxGap(text, symbol);
      if (gap > 16 * reach && ref !== own) continue;
      const [one, two] = symbol.pins, flat = symbol.pins.length === 2 && Math.abs(one.outer[0] - two.outer[0]) > Math.abs(one.outer[1] - two.outer[1]);
      pairs.push({ index, ref, kind, key, gap, firm: ref === own && Math.abs(page.texts[owner!].x0 - text.x0) <= 1, cost: ref === own ? 0.001 * textGap(page.texts[owner!], (text.x0 + text.x1) / 2, (text.y0 + text.y1) / 2) : 1 + gap,
        habit: symbol.pins.length === 2 ? `${kind}|${/^[A-Z]+/.exec(ref)?.[0]}|${flat}|${text.rotated}` : "", dx: text.x0 - (symbol.x0 + symbol.x1) / 2, dy: text.y1 - (symbol.y0 + symbol.y1) / 2 });
    }
  });
  const used = new Set<number>(), told = new Map<string, Set<Kind>>();
  const open = (pair: Pair) => !used.has(pair.index) && !told.get(pair.ref)?.has(pair.kind);
  const give = (pair: Pair) => {
    if (!open(pair)) return;
    const entry = facts[pair.ref] ??= {}, text = page.texts[pair.index], word = text.str.trim(), known = told.get(pair.ref);
    used.add(pair.index);
    if (known) known.add(pair.kind); else told.set(pair.ref, new Set([pair.kind]));
    if (pair.kind === "value") entry.value = { key: pair.key, text: word, box: place(text) }; else if (pair.key === "DNP") entry.notFitted = { text: word, box: place(text), ...((couldBe.get(pair.index)?.length ?? 0) > 1 || couldBe.get(pair.index)?.some(ref => ref !== pair.ref) ? { near: couldBe.get(pair.index) } : {}) };
  };
  // A word under the number, left edge on left edge, is in no doubt.
  for (const pair of pairs.filter(entry => entry.firm).sort((a, b) => a.cost - b.cost)) give(pair);
  // A library prints a part's words in one place beside its symbol, so the place most parts of a kind have a word at is
  // where theirs are: in rows of resistors set close the next row's word is often the nearer one (33 false differences of
  // value and 57 of 上件狀態 on the user's CPU module, 2026-12-17). Told again for what is left, until no three agree.
  const habits = new Map<string, Pair[]>();
  for (const pair of pairs) if (pair.habit && open(pair)) { const list = habits.get(pair.habit); if (list) list.push(pair); else habits.set(pair.habit, [pair]); }
  for (const [habit, list] of habits) for (let left = list; left.length >= 3;) {
    const cells = new Map<string, number>(), cell = (pair: Pair, x = 0, y = 0) => `${Math.round(pair.dx) + x},${Math.round(pair.dy) + y}`;
    for (const pair of left) cells.set(cell(pair), (cells.get(cell(pair)) ?? 0) + 1);
    let best: Pair | null = null, most = 0;
    for (const pair of left) {
      let votes = 0;
      for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) votes += cells.get(cell(pair, x, y)) ?? 0;
      if (votes > most || (votes === most && best && pair.gap < best.gap - 0.01)) { best = pair; most = votes; }
    }
    if (!best || most < 3) break;
    const { dx, dy } = best;
    // Words over every few parts only (NI): one place must hold for more of them than any other does.
    if (habit.startsWith("mark|") && left.some(pair => Math.hypot(pair.dx - dx, pair.dy - dy) > 2.5 && [-1, 0, 1].reduce((sum, x) => sum + [-1, 0, 1].reduce((part, y) => part + (cells.get(cell(pair, x, y)) ?? 0), 0), 0) >= most)) break;
    const agreed = left.filter(pair => Math.abs(pair.dx - dx) <= 1.6 && Math.abs(pair.dy - dy) <= 1.6).sort((a, b) => Math.hypot(a.dx - dx, a.dy - dy) - Math.hypot(b.dx - dx, b.dy - dy));
    agreed.forEach(give);
    left = left.filter(open);
  }
  for (const pair of pairs.filter(open).sort((a, b) => a.cost - b.cost)) give(pair);
  for (const { ref, box } of crossed) { const entry = facts[ref] ??= {}; entry.notFitted ??= { text: "X", box }; }
  for (const { ref } of named) facts[ref] ??= {};
  return facts;
}

/** The part each cross is drawn over: the smallest named part whose outline and pins hold its middle. */
function readCrossedParts(page: CircuitVectorPage, structure: PageStructure) {
  const crossed: Array<{ ref: string; box: CircuitCropRect }> = [];
  for (const cross of structure.crosses) {
    const cx = (cross.x0 + cross.x1) / 2, cy = (cross.y0 + cross.y1) / 2;
    // A no-connect mark sits on the free end of a pin.
    if (structure.pins.some(item => dist(item.outer[0], item.outer[1], cx, cy) <= 1.5)) continue;
    let under: { ref: string; area: number } | null = null;
    for (const symbol of structure.symbols.values()) {
      const name = partName(symbol);
      if (name?.type !== "refdes" || cx < symbol.x0 - 2 || cx > symbol.x1 + 2 || cy < symbol.y0 - 2 || cy > symbol.y1 + 2) continue;
      // Over the part itself where it has pins on two sides: the mark a company prints beside a part (a cross under a
      // round mounting hole, by its not-fitted word) lies in the corner between the hole and its pins, inside the box
      // that holds both; a hair nearer in one drawing, it read as a part crossed out in that drawing only (2026-12-02).
      const sides = new Set(symbol.pins.map(item => Math.abs(item.outer[0] - item.inner[0]) > Math.abs(item.outer[1] - item.inner[1]) ? (item.outer[0] < item.inner[0] ? "l" : "r") : (item.outer[1] < item.inner[1] ? "u" : "d")));
      const body = symbol.outline;
      if (sides.size >= 2 && symbol.pins.length >= 3 && (cx < body.x0 - 1 || cx > body.x1 + 1 || cy < body.y0 - 1 || cy > body.y1 + 1)) continue;
      const area = (symbol.x1 - symbol.x0) * (symbol.y1 - symbol.y0);
      if (!under || area < under.area) under = { ref: name.key, area };
    }
    if (under && !crossed.some(entry => entry.ref === under!.ref)) crossed.push({ ref: under.ref,
      box: { x: Math.max(0, cross.x0 / page.width), y: Math.max(0, cross.y0 / page.height), width: (cross.x1 - cross.x0) / page.width, height: (cross.y1 - cross.y0) / page.height } });
  }
  return crossed;
}

/**
 * Round power symbols: a small circle on a short stem whose foot is the end of a line, with the power name printed beside
 * it (OrCAD's VCC_CIRCLE; measured on the user's own sheets 2026-12-01: circles 2.3–3 pt, the line ends 1.2 × the circle
 * away, the name 2–5 pt off, in line with the stem on the side away from the line). Which circles are power symbols is
 * decided once, in powerSymbolNames: a test pad's circle with a line's name printed by it was boxed as a round power
 * symbol on the user's E1.S sheets (2026-12-02).
 */
function readRoundPower(page: CircuitVectorPage, structure: PageStructure, roles: CircuitInkRoles): CircuitPowerMark[] {
  const marks: CircuitPowerMark[] = [];
  for (const { ring, word: label } of structure.roundSymbols) {
    const name = lineNameOf(label, roles) ?? circuitNameKey(label.str.trim())?.key;
    if (!name) continue;
    const x0 = Math.min(ring.x - ring.size / 2, label.x0) - 2, y0 = Math.min(ring.y - ring.size / 2, label.y0) - 2;
    const x1 = Math.max(ring.x + ring.size / 2, label.x1) + 2, y1 = Math.max(ring.y + ring.size / 2, label.y1) + 2;
    marks.push({ name, textColour: label.colour,
      box: { x: Math.max(0, x0 / page.width), y: Math.max(0, y0 / page.height), width: (x1 - x0) / page.width, height: (y1 - y0) / page.height } });
  }
  return marks;
}

/** A pin connected one way in one drawing and another way in the other. `with` lists the other pins on its line. */
export interface CircuitPinDifference {
  ref: string; pin: string;
  /** The part is drawn without pin numbers, so which end is pin 1 is a guess. */
  guessed?: boolean;
  /** Both lines are known in both drawings, and the pin went from the one to the other (not a line read by one side only). */
  moved?: boolean;
  /** A two-pin part that does not work either way round (a diode, an LED), with its pins 1 and 2 on each other's lines. */
  exchanged?: boolean;
  base: { names: string[]; with: string[]; page: number; box: CircuitCropRect };
  /** `pin`: the checked drawing's own number for the pin on the compared line, when the part is numbered the other way round. */
  work: { names: string[]; with: string[]; page: number; box: CircuitCropRect; pin?: string };
}
/** One line both drawings have (the same pins) printed with names that have nothing in common, and where one of its pins is. */
/**
 * `box`: a pin of the line in each drawing. `label`: where each drawing prints one of the names it alone gives the line, on
 * the page of that pin, when the other drawing does not print that name at the same place (a name both print where it was
 * has not been touched: what differs then is which pins are on the line, and the pin is what to look at).
 */
export interface CircuitLinePair { base: string[]; work: string[]; pins: number; box: { base: CircuitCropRect; work: CircuitCropRect }; label?: { base?: CircuitCropRect; work?: CircuitCropRect } }
/**
 * A pin of a part both drawings have, joined to nothing in either, with a no-connect mark in one drawing only (`marked`):
 * a mark forgotten, or a pin meant to be wired (2026-12-02, owner: 「像是E9官方版應該打叉但我忘了，這個要檢查出來」).
 */
export interface CircuitNoConnectDifference { ref: string; pin: string; marked: "base" | "work"; base: { page: number; box: CircuitCropRect }; work: { page: number; box: CircuitCropRect } }
/** Two drawings compared pin by pin. */
export interface CircuitPinComparison {
  /** Pins of parts both drawings have, compared. */
  compared: number;
  differences: CircuitPinDifference[];
  /** For each part, how many of its compared pins are on the same line in both drawings (one re-wired pin, or every pin). */
  agreeing: Record<string, number>;
  /** Diodes and LEDs of two pins: numbered the same way in both drawings, or with 1 and 2 exchanged. */
  polar?: { straight: string[]; exchanged: string[] };
  /** Lines both drawings have whose names differ entirely; compareCircuitLineNames tells a plain rename from a wrong name. */
  pairs: CircuitLinePair[];
  /** Parts each side drew that the other side did not (their pins cannot be compared). */
  onlyBase: number; onlyWork: number;
  /** Pins joined to nothing in either drawing whose no-connect mark only one drawing has. A pin joined in one drawing only is a difference above instead. */
  noConnect?: CircuitNoConnectDifference[];
  /** Ref Des each drawing gives to more than one part on these pages (findCircuitDuplicateParts): those parts are not compared. */
  duplicates?: { base: CircuitDuplicatePart[]; work: CircuitDuplicatePart[] };
}

/** (`labels`: where each page prints each of the line's names.) */
type SideNet = { root: string; names: Set<string>; pins: Set<string>; pages: Set<number>; labels: Array<{ name: string; page: number; box: CircuitCropRect }> };
/** A part of exactly two pins on both sides that is not a diode: it works either way round. */
function circuitTurnable(ref: string, base: ReadonlyMap<string, { ref: string }>, work: ReadonlyMap<string, { ref: string }>) {
  if (!EITHER_WAY.test(ref) || POLARISED.test(ref)) return false;
  return pinsPerPart(base).get(ref) === 2 && pinsPerPart(work).get(ref) === 2;
}
// Resistors, capacitors, inductors, beads, fuses and thermistors (not electrolytic capacitors, CE / EC / TC), and the
// virtual shorts, net ties and jumpers that join two lines (VS4 drawn the other way round on the user's CPU module,
// 2026-12-01).
const EITHER_WAY = /^(P?R|P?C|P?L|FB|F|RT|TH|NTC|PTC|BD|EMI|VS|NT|JP)\d/;
/** Parts of two ends, however many pins a library gives them. */
const TWO_ENDED = /^(P?R|RS|RSH|SH|P?C|P?L|FB|RT)\d/;
/** A part that works either way round (its pin numbers say nothing about which end is which). */
export const circuitEitherWay = (ref: string) => EITHER_WAY.test(ref) && !POLARISED.test(ref);
/**
 * A resistor or capacitor whose pins joined elsewhere are only pin 1, pin 2 or an unnumbered end. These are compared by
 * Ref Des, value and fitted-or-not (rule V1) and where their two pins go is not a finding (owner 2026-12-04: 「電阻電容的
 * 一二腳不用看，不然你給我報一大堆錯」; seventeen such items on one of their boards, every one listed as 必須馬上修正). A line
 * that several parts sit on and that differs between the drawings is still said, as one finding about the line.
 *
 * Which end is called 1 is what that was about, and it is still not looked at: the part is turned to agree. An end that
 * went from one line to another, both known in both drawings (`moved`), is another thing: a resistor hung on one supply instead
 * of another on the user's CPU module and was one of 1,100 lines for reference (2026-12-17). That is a finding.
 */
export const circuitPinsNotJudged = (ref: string, differences: ReadonlyArray<{ pin: string; guessed?: boolean; moved?: boolean }>) =>
  /^P?[RC]\d/.test(ref) && differences.every(entry => !entry.moved && (entry.guessed || entry.pin === "1" || entry.pin === "2"));
const partCounts = new WeakMap<object, Map<string, number>>();
/** How many pins of each part a side read (counted once per map). */
function pinsPerPart(pins: ReadonlyMap<string, { ref: string }>) {
  let counts = partCounts.get(pins);
  if (!counts) { counts = new Map(); for (const pin of pins.values()) counts.set(pin.ref, (counts.get(pin.ref) ?? 0) + 1); partCounts.set(pins, counts); }
  return counts;
}
/** One part drawn: its page, where it is, the pin numbers read on it and how many pins it draws. */
export interface CircuitPartCopy { page: number; box: CircuitCropRect; pins: string[]; drawn: number }
/** A Ref Des that more than one part of one drawing carries. */
export interface CircuitDuplicatePart { ref: string; copies: CircuitPartCopy[] }
/**
 * Ref Des carried by more than one part of a drawing (owner 2026-12-03: 「為什麼他會有重複的名稱，但是你抓不到這個是嚴重問題
 * 必須處理」; a part copied and pasted keeps its number until the design is numbered again). Two drawn parts of one number
 * are two parts when they show the same pins: at least three in five of the pin numbers of the one with fewer, and both
 * pins of a two-pin part. One part drawn in sections shows other pins in each (a connector over two sheets, the gates of
 * a chip; the power pins both sections of an amplifier repeat are under that share), and is not listed. Parts with no pin
 * number read (a diode drawn without numbers) are compared by how many pins they draw.
 */
export function findCircuitDuplicateParts(pages: readonly CircuitPageNetlist[]): CircuitDuplicatePart[] {
  const byRef = new Map<string, CircuitPartCopy[]>(), seen = new Set<number>();
  // A type word of one page names no part on any page of the drawing (where it is printed once the page alone cannot tell).
  const typeWords = new Set(pages.flatMap(page => page.typeWords ?? []));
  for (const page of pages) {
    if (seen.has(page.page)) continue;
    seen.add(page.page);
    const numbers = new Map<string, Set<string>>(), boxes = new Map<string, CircuitCropRect[]>(), keyOf = (ref: string, copy?: number) => `${ref}#${copy ?? 0}`;
    for (const pin of page.pins ?? []) {
      const key = keyOf(pin.own ?? pin.ref, pin.copy);
      if (!numbers.has(key)) { numbers.set(key, new Set()); boxes.set(key, []); }
      numbers.get(key)!.add(pin.pin); boxes.get(key)!.push(pin.box);
    }
    // A reading made by hand (tests, older data) lists no parts: each is then the pins read for it.
    const listed = page.drawn ?? [...numbers.keys()].map(key => {
      const at = key.lastIndexOf("#"), list = boxes.get(key)!;
      const x0 = Math.min(...list.map(box => box.x)), y0 = Math.min(...list.map(box => box.y)), x1 = Math.max(...list.map(box => box.x + box.width)), y1 = Math.max(...list.map(box => box.y + box.height));
      return { ref: key.slice(0, at), copy: Number(key.slice(at + 1)) || undefined, box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, pins: numbers.get(key)!.size };
    });
    for (const part of listed) {
      const printed = (part as { own?: string }).own ?? part.ref;
      if (typeWords.has(printed)) continue;
      const list = byRef.get(printed) ?? [];
      list.push({ page: page.page, box: part.box, pins: [...(numbers.get(keyOf(printed, part.copy)) ?? [])], drawn: part.pins });
      byRef.set(printed, list);
    }
  }
  const same = (a: CircuitPartCopy, b: CircuitPartCopy) => {
    const fewer = Math.min(a.pins.length, b.pins.length);
    if (!fewer) return a.drawn === b.drawn;
    const other = new Set(b.pins);
    return a.pins.filter(pin => other.has(pin)).length >= Math.max(1, Math.ceil(fewer * 0.6));
  };
  const found: CircuitDuplicatePart[] = [];
  for (const [ref, copies] of byRef) {
    if (copies.length < 2) continue;
    const twice = new Set<CircuitPartCopy>();
    for (let i = 0; i < copies.length; i++) for (let j = i + 1; j < copies.length; j++) if (same(copies[i], copies[j])) { twice.add(copies[i]); twice.add(copies[j]); }
    if (twice.size) found.push({ ref, copies: copies.filter(copy => twice.has(copy)) });
  }
  return found.sort((left, right) => left.ref.localeCompare(right.ref, undefined, { numeric: true }));
}

const PLACEHOLDER_FROM = 900000;
/** A number given to a part only so that it shares none (renumberCircuitNetlist): never printed, never shown as such. */
export const isCircuitPlaceholderRef = (ref: string) => /^[A-Z]+9\d{5}$/.test(ref);
/**
 * A drawing's reading with some of its parts called by the other drawing's numbers (`names`: the number it prints → the
 * number to call it by; `own` keeps the printed one). Owner 2026-12-03: 「同一組相同的電路…唯獨他的location不同就會第一組的
 * 有被抓到，但是第二組以後的都沒有抓到」 — parts were compared only where both drawings print the same Ref Des, so a part the
 * checked drawing numbers its own way was compared with nothing: its wiring, value and not-fitted mark went unchecked.
 */
export function renumberCircuitNetlist(netlist: CircuitPageNetlist, names: ReadonlyMap<string, string>): CircuitPageNetlist {
  if (!names.size) return netlist;
  // A part of this drawing whose number another part is now called by, and that was told to be no part itself (the
  // reference's part of that number is another one), goes by a number nobody prints: left under its own it would be two
  // parts of one number, and the reference's part would be compared with the wrong one again.
  const targets = new Set(names.values()), spare = new Map<string, string>();
  for (const pin of netlist.pins) {
    if (!targets.has(pin.ref) || names.has(pin.ref) || spare.has(pin.ref)) continue;
    spare.set(pin.ref, `${pin.ref.match(/^[A-Z]+/)?.[0] ?? "X"}${PLACEHOLDER_FROM + spare.size}`);
  }
  const rename = <T extends { ref: string; own?: string }>(entry: T): T => {
    const to = names.get(entry.ref) ?? spare.get(entry.ref), printed = entry.own ?? entry.ref;
    if (!to) return entry;
    if (to === printed) { const { own: _own, ...rest } = entry; return { ...rest, ref: to } as T; }
    return { ...entry, ref: to, own: printed };
  };
  return { ...netlist, pins: netlist.pins.map(rename), ...(netlist.drawn ? { drawn: netlist.drawn.map(rename) } : {}), ...(netlist.parts ? { parts: netlist.parts.map(rename) } : {}),
    ...(netlist.crossed ? { crossed: netlist.crossed.map(rename) } : {}),
    ...(netlist.facts ? { facts: Object.fromEntries(Object.entries(netlist.facts).map(([ref, fact]) => [names.get(ref) ?? spare.get(ref) ?? ref,
      fact.notFitted?.near ? { ...fact, notFitted: { ...fact.notFitted, near: fact.notFitted.near.map(near => names.get(near) ?? spare.get(near) ?? near) } } : fact])) } : {}) };
}

/** `piece`: the line as drawn at this pin, before lines of one name are joined. */
type SidePin = { key: string; ref: string; pin: string; root: string; piece: string; page: number; box: CircuitCropRect; guessed: boolean; noConnect: boolean };
/** One drawing's lines across the pages given: lines of different pages carrying one name are one line. */
/** Two places on paired pages are one place when this close (share of the page): a name moved by one grid step (0.1 in) is not. */
const SAME_SPOT = 0.003;
/** Where every line name is printed, by page and name. */
function printedLabels(side: { nets: ReadonlyMap<string, SideNet> }) {
  const places = new Map<string, CircuitCropRect[]>();
  for (const net of side.nets.values()) for (const entry of net.labels) { const key = `${entry.page} ${entry.name}`; places.set(key, [...(places.get(key) ?? []), entry.box]); }
  return places;
}
function joinSide(pages: readonly CircuitPageNetlist[]) {
  const union = new Union();
  const local = (page: CircuitPageNetlist, net: number) => `${page.page}:${net}`;
  for (const page of pages) for (const { net, names } of page.names ?? []) for (const name of names) union.join(local(page, net), `name:${name}`);
  // Parts sharing one Ref Des cannot be told apart by it: none of them is compared pin by pin (before, the first one read
  // stood for all and the others were dropped without a word), and the duplicate is a finding of its own.
  const duplicates = findCircuitDuplicateParts(pages), twice = new Set(duplicates.map(part => part.ref));
  // `repeats`: every pin of a number a part prints more than once (two ground pins both called 2), the first one included.
  const pins = new Map<string, SidePin>(), repeats = new Map<string, SidePin[]>();
  for (const page of pages) for (const pin of page.pins ?? []) {
    if (twice.has(pin.own ?? pin.ref)) continue;
    const key = `${pin.ref}.${pin.pin}`, read: SidePin = { key, ref: pin.ref, pin: pin.pin, root: union.find(local(page, pin.net)), piece: local(page, pin.net), page: page.page, box: pin.box, guessed: Boolean(pin.guessed) && !pin.anchored, noConnect: Boolean(pin.noConnect) }, first = pins.get(key);
    if (!first) pins.set(key, read); else repeats.set(key, [...(repeats.get(key) ?? [first]), read]);
  }
  const nets = new Map<string, SideNet>();
  const netOf = (root: string) => { let net = nets.get(root); if (!net) { net = { root, names: new Set(), pins: new Set(), pages: new Set(), labels: [] }; nets.set(root, net); } return net; };
  for (const page of pages) for (const { net, names, at } of page.names ?? []) {
    const entry = netOf(union.find(local(page, net)));
    names.forEach((name, index) => { entry.names.add(name); const box = at?.[index]; if (box) entry.labels.push({ name, page: page.page, box }); });
    entry.pages.add(page.page);
  }
  for (const pin of pins.values()) { const entry = netOf(pin.root); entry.pins.add(pin.key); entry.pages.add(pin.page); }
  const byName = new Map<string, string>();
  for (const net of nets.values()) for (const name of net.names) byName.set(name, net.root);
  return { pins, repeats, nets, byName, duplicates };
}

/**
 * Parts each drawing numbers its own way, recognised by what they are joined to (a sheet laid out again has no place in
 * common to go by; and a drawing whose numbers were shifted along — the reference's R76, R77, R78 printed as R77, R78,
 * R79, on two revisions of the user's own riser board, 2026-12-03 — prints the reference's numbers on other parts, so a
 * number both drawings print is a lead, not a proof).
 *
 * Lines are the same line when they carry the same name; every part recognised makes the lines of its other pins known.
 * 1. A part both drawings number alike is that part when none of its pins is on another known line and its pins say so
 *    (two on the same known lines, or one on a line that tells parts apart: six pins at most, so not ground or a rail).
 * 2. A part left (only one drawing prints its number, or the other drawing's part of that number is joined otherwise) and
 *    a part left in the other drawing are one part when they are the same kind (the same letters, the same pin numbers; a
 *    resistor or capacitor either way round), every pin on a known line is on the same line in both, with the same
 *    evidence as in 1, and no other part left fits either of them.
 * 3. When neither finds more: parts numbered alike with a pin on the same known line and none on another (a capacitor
 *    known only by its ground) are taken as that part, and 1–2 go on.
 * 4. Then parts only one drawing prints the number of, joined differently: one is the other when each pin is on the same
 *    line or on a line that in both drawings goes to the same neighbouring part (a capacitor on pin 4 of its chip
 *    instead of pin 3), one pin at least on the same line, no part of any number fits either of them pin for pin, and no
 *    other fits; a part of four pins or more when half its pins are on the same lines (a chip with two pins exchanged).
 * Returned: the pairs whose numbers differ. Parts numbered alike that nothing else claimed stay compared under their
 * number, as before.
 *
 * `trust`: what is taken on trust to begin with. "lines": the line names, as above. "numbers": the Ref Des both
 * drawings print (lines are then the same line by the pins of those parts, a line name only where that says nothing),
 * and only parts whose number one drawing alone prints are looked for. Neither holds on every sheet: one revision of the
 * user's riser board shifted its part numbers along, the next renamed its lines along (a name moved to the neighbouring
 * line). chooseCircuitRenumbering tries both and keeps what explains the sheet best. (Owner 2026-12-03: 「同一組相同的電路…唯獨他的location不同就會第一組的有被抓到，但是第二組以後的都沒有抓到」.)
 */
export function matchCircuitPartsByLines(basePages: readonly CircuitPageNetlist[], workPages: readonly CircuitPageNetlist[], trust: "lines" | "numbers" = "lines"): Array<{ base: string; work: string }> {
  const base = joinSide(basePages), work = joinSide(workPages);
  const partsOf = (side: ReturnType<typeof joinSide>) => { const parts = new Map<string, SidePin[]>(); for (const pin of side.pins.values()) parts.set(pin.ref, [...(parts.get(pin.ref) ?? []), pin]); return parts; };
  const baseParts = partsOf(base), workParts = partsOf(work);
  // Nothing to tell when every number is printed by both drawings on parts joined alike: found below at no cost.
  const forward = new Map<string, string>(), backward = new Map<string, string>();
  const know = (b: string, w: string) => { if (forward.has(b) || backward.has(w)) return false; forward.set(b, w); backward.set(w, b); return true; };
  if (trust === "numbers") {
    // By the pins of the parts numbered alike first (lines that are each other's best match), names after.
    const votes = new Map<string, Map<string, number>>(), back = new Map<string, Map<string, number>>();
    for (const pin of base.pins.values()) {
      const other = work.pins.get(pin.key);
      if (!other || pin.guessed || other.guessed || circuitTurnable(pin.ref, base.pins, work.pins)) continue;
      const row = votes.get(pin.root) ?? new Map<string, number>(); tally(row, other.root); votes.set(pin.root, row);
      const column = back.get(other.root) ?? new Map<string, number>(); tally(column, pin.root); back.set(other.root, column);
    }
    const top = (row: Map<string, number> | undefined) => row ? [...row].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;
    for (const [b, row] of votes) { const w = top(row); if (w && top(back.get(w)) === b) know(b, w); }
  }
  for (const [name, b] of base.byName) { const w = work.byName.get(name); if (w) know(b, w); }
  const letters = (ref: string) => ref.match(/^[A-Z]+/)?.[0] ?? ref;
  const telling = (b: string, w: string) => (base.nets.get(b)?.pins.size ?? 0) <= 6 && (work.nets.get(w)?.pins.size ?? 0) <= 6;
  /** The ways the pins of two parts can be the same pins: by number, and both ways round for a part that works either way. */
  const orders = (b: string, w: string) => {
    const mine = baseParts.get(b)!, theirs = workParts.get(w)!, list: Array<Array<[SidePin, SidePin]>> = [];
    if (letters(b) !== letters(w) || mine.length !== theirs.length) return list;
    const byNumber = mine.map(pin => [pin, theirs.find(other => other.pin === pin.pin)] as const);
    if (byNumber.every(pair => pair[1])) list.push(byNumber as unknown as Array<[SidePin, SidePin]>);
    if (mine.length === 2 && circuitEitherWay(b) && circuitEitherWay(w)) list.push([[mine[0], theirs[1]], [mine[1], theirs[0]]], [[mine[0], theirs[0]], [mine[1], theirs[1]]]);
    return list;
  };
  /** How a reference part fits a checked part with no pin on another known line: pins on the same known line, and the lines still open. */
  const fit = (b: string, w: string) => {
    let best: { agree: number; tells: boolean; open: Array<[string, string]>; pins: number } | null = null;
    for (const order of orders(b, w)) {
      let agree = 0, tells = false, clash = false;
      const open: Array<[string, string]> = [];
      for (const [pin, other] of order) {
        const known = forward.get(pin.root), from = backward.get(other.root);
        if (known === other.root) { agree++; tells ||= telling(pin.root, other.root); }
        else if (known !== undefined || from !== undefined) { clash = true; break; }
        else open.push([pin.root, other.root]);
      }
      if (!clash && (!best || agree > best.agree)) best = { agree, tells, open, pins: order.length };
    }
    return best;
  };
  const sure = (found: NonNullable<ReturnType<typeof fit>>) => found.agree >= 2 || (found.agree >= 1 && found.tells) || (found.agree >= 1 && found.agree === found.pins);
  const learn = (found: NonNullable<ReturnType<typeof fit>>) => {
    if (found.open.some(([from, to]) => (forward.has(from) && forward.get(from) !== to) || (backward.has(to) && backward.get(to) !== from))) return false;
    for (const [from, to] of found.open) know(from, to);
    return true;
  };
  const kept = new Set<string>(), takenBase = new Set<string>(), takenWork = new Set<string>(), pairs: Array<{ base: string; work: string }> = [];
  const alike = [...baseParts.keys()].filter(ref => workParts.has(ref));
  // Trusting the numbers, every part numbered alike is that part, whatever its lines say (their lines teach where they can).
  if (trust === "numbers") for (const ref of alike) { kept.add(ref); const found = fit(ref, ref); if (found) learn(found); }
  const keep = (weak: boolean) => {
    let made = 0;
    for (const ref of alike) {
      if (kept.has(ref) || takenBase.has(ref) || takenWork.has(ref)) continue;
      const found = fit(ref, ref);
      if (!found || !(weak ? found.agree >= 1 : sure(found)) || !learn(found)) continue;
      kept.add(ref); made++;
    }
    return made;
  };
  /** Left to be told by its lines: not kept, not paired, and either alone with its number or contradicted under it. */
  const left = (ref: string, theirs: ReadonlyMap<string, SidePin[]>, taken: ReadonlySet<string>) => !kept.has(ref) && !taken.has(ref) && (!theirs.has(ref) || fit(ref, ref) === null);
  const cross = () => {
    const leftBase = [...baseParts.keys()].filter(ref => left(ref, workParts, takenBase)), leftWork = [...workParts.keys()].filter(ref => left(ref, baseParts, takenWork));
    const fits = new Map<string, string[]>(), fitted = new Map<string, string[]>(), how = new Map<string, NonNullable<ReturnType<typeof fit>>>();
    for (const b of leftBase) for (const w of leftWork) {
      if (b === w) continue;
      const found = fit(b, w);
      if (!found || !sure(found)) continue;
      fits.set(b, [...(fits.get(b) ?? []), w]); fitted.set(w, [...(fitted.get(w) ?? []), b]); how.set(`${b}>${w}`, found);
    }
    let made = 0;
    for (const [b, list] of fits) {
      if (list.length !== 1 || fitted.get(list[0])!.length !== 1 || takenBase.has(b) || takenWork.has(list[0])) continue;
      if (!learn(how.get(`${b}>${list[0]}`)!)) continue;
      pairs.push({ base: b, work: list[0] }); takenBase.add(b); takenWork.add(list[0]); made++;
    }
    return made;
  };
  for (let round = 0; round < 200; round++) {
    if (keep(false) + cross() > 0) continue;
    if (keep(true) === 0) break;
  }
  // 4. Parts only one drawing prints the number of, joined differently. In rounds: each pair is a neighbour for the next.
  const baseOnly = [...baseParts.keys()].filter(ref => !workParts.has(ref)), workOnly = [...workParts.keys()].filter(ref => !baseParts.has(ref));
  const called = new Map(pairs.map(pair => [pair.work, pair.base]));
  const neighbours = (side: ReturnType<typeof joinSide>, root: string, self: string, name: (ref: string) => string | undefined) => {
    const net = side.nets.get(root), refs = new Set<string>();
    if (!net || net.pins.size > 6) return refs;
    for (const key of net.pins) { const ref = side.pins.get(key)!.ref, known = ref === self ? undefined : name(ref); if (known) refs.add(known); }
    return refs;
  };
  const baseName = (ref: string) => kept.has(ref) || takenBase.has(ref) ? ref : undefined;
  const workName = (ref: string) => kept.has(ref) ? ref : called.get(ref);
  const pinForPin = (found: ReturnType<typeof fit>) => Boolean(found && found.agree === found.pins);
  const twin = (ref: string, own: boolean) => own ? [...workParts.keys()].some(other => pinForPin(fit(ref, other))) : [...baseParts.keys()].some(other => pinForPin(fit(other, ref)));
  const moved = (b: string, w: string) => orders(b, w).some(order => {
    let agree = 0, beside = 0, told = false;
    for (const [pin, other] of order) {
      if (forward.get(pin.root) === other.root) { agree++; told ||= telling(pin.root, other.root); continue; }
      const here = neighbours(base, pin.root, b, baseName), there = neighbours(work, other.root, w, workName);
      if ([...here].some(ref => there.has(ref))) { beside++; told = true; }
    }
    return told && ((agree >= 1 && agree + beside === order.length) || (order.length >= 4 && agree >= 2 && agree * 2 >= order.length));
  });
  for (let round = 0; round < 50; round++) {
    const leftBase = baseOnly.filter(ref => !takenBase.has(ref) && !twin(ref, true)), leftWork = workOnly.filter(ref => !takenWork.has(ref) && !twin(ref, false));
    const movedFits = new Map(leftBase.map(b => [b, leftWork.filter(w => moved(b, w))] as const));
    let made = 0;
    for (const [b, list] of movedFits) {
      if (list.length !== 1 || [...movedFits].filter(([, others]) => others.includes(list[0])).length !== 1) continue;
      pairs.push({ base: b, work: list[0] }); takenBase.add(b); takenWork.add(list[0]); called.set(list[0], b); made++;
    }
    if (!made) break;
  }
  return pairs.sort((left, right) => left.base.localeCompare(right.base, undefined, { numeric: true }));
}

/**
 * What a reading of the two drawings leaves unexplained: two for each pin joined differently, one for each pin of a part
 * the other drawing has no part for (not compared at all).
 */
export function circuitRenumberingCost(base: CircuitPageNetlist, work: CircuitPageNetlist) {
  const compared = compareCircuitNetlists([base], [work]);
  const refs = (netlist: CircuitPageNetlist) => new Set(netlist.pins.map(pin => pin.ref));
  const inBase = refs(base), inWork = refs(work);
  const alone = base.pins.filter(pin => !inWork.has(pin.ref)).length + work.pins.filter(pin => !inBase.has(pin.ref)).length;
  return compared.differences.length * 2 + alone;
}
/**
 * The checked drawing with its parts called by the reference's numbers, the way that explains the page best: as printed,
 * with the parts only one drawing prints the number of told by their lines (trusting the numbers both print), or with
 * every part told by its lines (trusting the line names). The one that leaves the least unexplained is kept; as printed,
 * or the less far-reaching one, when nothing is gained. Returns the pairs taken and the drawing so called.
 */
export function chooseCircuitRenumbering(base: CircuitPageNetlist, work: CircuitPageNetlist): { pairs: Array<{ base: string; work: string }>; work: CircuitPageNetlist } {
  let best = { pairs: [] as Array<{ base: string; work: string }>, work, cost: circuitRenumberingCost(base, work) };
  const call = (pairs: ReadonlyArray<{ base: string; work: string }>) => renumberCircuitNetlist(work, new Map(pairs.map(pair => [pair.work, pair.base])));
  for (const trust of ["numbers", "lines"] as const) {
    let pairs = matchCircuitPartsByLines([base], [work], trust);
    // A pair the comparison itself does not bear out is given up: called by that number, not one of the part's pins is on
    // the line it is on in the reference (the lines were told by names that had moved, on a sheet of the user's riser
    // board where numbers and names both changed, 2026-12-03). A part with one pin joined elsewhere keeps its pair.
    for (let round = 0; round < 10 && pairs.length; round++) {
      const compared = compareCircuitNetlists([base], [call(pairs)]);
      const unproven = new Set(pairs.filter(pair => !(compared.agreeing[pair.base] > 0) && compared.differences.some(entry => entry.ref === pair.base)).map(pair => pair.base));
      if (!unproven.size) break;
      pairs = pairs.filter(pair => !unproven.has(pair.base));
    }
    if (!pairs.length) continue;
    const called = call(pairs), cost = circuitRenumberingCost(base, called);
    if (cost < best.cost) best = { pairs, work: called, cost };
  }
  return { pairs: best.pairs, work: best.work };
}

/**
 * Both drawings compared by connection (in the batch: one page pair at a time, so a name not read on one sheet cannot split
 * a line). Every pin both sides read (same part, same pin number) votes for which line of one side is which line of the
 * other; lines that are each other's best match are the same line, whatever they are called. A pin on a line that is not
 * its line's match is a difference. Two-pin parts drawn without pin numbers are turned whichever way agrees with the rest.
 */
export function compareCircuitNetlists(basePages: readonly CircuitPageNetlist[], workPages: readonly CircuitPageNetlist[], agreed?: Set<string>): CircuitPinComparison {
  const base = joinSide(basePages), work = joinSide(workPages);
  const baseRefs = new Set([...base.pins.values()].map(pin => pin.ref)), workRefs = new Set([...work.pins.values()].map(pin => pin.ref));
  // A four-terminal shunt drawn with its sense pins in one drawing and as a plain resistor in the other: pin 2 is a sense
  // pin there and the far end here, so its numbers say nothing (the user's CPU module, 2026-12-17). Nor do they where one
  // end of a resistor was not read: the one left is called 1, whichever it is. Not compared by number.
  const drawnApart = (ref: string) => { if (!TWO_ENDED.test(ref)) return false; const mine = pinsPerPart(base.pins).get(ref) ?? 0, theirs = pinsPerPart(work.pins).get(ref) ?? 0; return mine !== theirs && mine > 0 && theirs > 0 && Math.min(mine, theirs) <= 2; };
  const shared = [...base.pins.values()].filter(pin => workRefs.has(pin.ref) && work.pins.has(pin.key) && !drawnApart(pin.ref));
  const votes = new Map<string, Map<string, number>>(), back = new Map<string, Map<string, number>>();
  const vote = (b: string, w: string) => { const row = votes.get(b) ?? new Map<string, number>(); tally(row, w); votes.set(b, row); const column = back.get(w) ?? new Map<string, number>(); tally(column, b); back.set(w, column); };
  // A resistor, capacitor or inductor works either way round: whichever pin is called 1, it is turned to agree with the
  // rest (the user's CPU module numbers some passives the other way from the reference, 2026-12-01). Diodes are not.
  // (A diode or an LED is turned too, to find its lines: the user's library calls the anode 1 where the reference calls the
  // cathode 1. That it had to be turned is said below.)
  const polarised = (ref: string) => /^(D|DS|LED|CR|ZD|TVS|LD)\d/.test(ref) && pinsPerPart(base.pins).get(ref) === 2 && pinsPerPart(work.pins).get(ref) === 2;
  const turnable = (pin: SidePin) => pin.guessed || work.pins.get(pin.key)!.guessed || polarised(pin.ref) || circuitTurnable(pin.ref, base.pins, work.pins);
  for (const pin of shared) if (!turnable(pin)) vote(pin.root, work.pins.get(pin.key)!.root);
  // Two-pin parts without pin numbers: keep the order that puts both pins on lines that already match, else swap.
  const firstPick = (row: Map<string, number> | undefined) => row ? [...row].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;
  const parts = new Map<string, SidePin[]>();
  for (const pin of shared) if (turnable(pin)) parts.set(pin.ref, [...(parts.get(pin.ref) ?? []), pin]);
  // Each part is turned the way that agrees with the fixed pins, with lines of the same name, and with the other turnable
  // parts: a row of pull-ups on one rail all numbered the other way round turn together, since only that puts all of them
  // on one line (the user's CPU module strap resistors, 98 of them listed before, 2026-12-01).
  const workRoot = new Map<string, string>(), soft = new Map<string, Map<string, number>>();
  const lean = (b: string, w: string, by: number) => { const row = soft.get(b) ?? new Map<string, number>(); row.set(w, (row.get(w) ?? 0) + by); soft.set(b, row); };
  const twoPin = [...parts.values()].filter(list => list.length === 2);
  for (const list of parts.values()) if (list.length !== 2) for (const pin of list) workRoot.set(pin.key, work.pins.get(pin.key)!.root);
  for (const [a, b] of twoPin) { const wa = work.pins.get(a.key)!.root, wb = work.pins.get(b.key)!.root; lean(a.root, wa, 0.5); lean(b.root, wb, 0.5); lean(a.root, wb, 0.5); lean(b.root, wa, 0.5); }
  const named = (b: string, w: string) => { const left = base.nets.get(b)?.names, right = work.nets.get(w)?.names; return left && right && [...left].some(name => right.has(name)) ? 3 : 0; };
  const score = (b: string, w: string) => (votes.get(b)?.get(w) ?? 0) + (soft.get(b)?.get(w) ?? 0) + named(b, w);
  for (const [a, b] of twoPin) {
    const wa = work.pins.get(a.key)!.root, wb = work.pins.get(b.key)!.root;
    const straight = score(a.root, wa) + score(b.root, wb), swapped = score(a.root, wb) + score(b.root, wa);
    const [ra, rb] = swapped > straight ? [wb, wa] : [wa, wb];
    workRoot.set(a.key, ra); workRoot.set(b.key, rb);
    vote(a.root, ra); vote(b.root, rb);
  }
  const workOf = (pin: SidePin) => workRoot.get(pin.key) ?? work.pins.get(pin.key)!.root;
  // Lines that are each other's best match are one line.
  const match = new Map<string, string>();
  for (const [b, row] of votes) {
    const w = firstPick(row);
    if (w && firstPick(back.get(w)) === b) match.set(b, w);
  }
  const differences: CircuitPinDifference[] = [];
  const agreeing: Record<string, number> = {}, taken = new Set(match.values());
  const agree = (pin: SidePin) => { agreeing[pin.ref] = (agreeing[pin.ref] ?? 0) + 1; agreed?.add(pin.key); };
  // Which parts a piece of a line joins as it is drawn (a resistor's or capacitor's either end counts as that part).
  const piecesOf = (side: ReturnType<typeof joinSide>) => { const pieces = new Map<string, Set<string>>(); for (const pin of side.pins.values()) { const set = pieces.get(pin.piece) ?? new Set<string>(); set.add(circuitEitherWay(pin.ref) ? pin.ref : pin.key); pieces.set(pin.piece, set); } return pieces; };
  let pieces: { base: Map<string, Set<string>>; work: Map<string, Set<string>> } | null = null;
  const drawnAlike = (pin: SidePin, other: SidePin) => {
    pieces ??= { base: piecesOf(base), work: piecesOf(work) };
    const mine = [...pieces.base.get(pin.piece)!], theirs = pieces.work.get(other.piece)!;
    return mine.length >= 2 && mine.length === theirs.size && mine.every(key => theirs.has(key));
  };
  const partners = (net: SideNet | undefined, self: string, refs: ReadonlySet<string>) => net ? [...net.pins].filter(key => key !== self && refs.has(key.split(".")[0])).sort() : [];
  // The pins each drawing has on one piece of line as it is drawn, before lines of one name are joined; the checked
  // drawing's by the pin each was compared with (a part turned round: its other pin). `at`: that piece, by pin.
  let together: { base: Map<string, SidePin[]>; work: Map<string, SidePin[]>; at: Map<string, string> } | null = null;
  const drawnTogether = () => {
    if (together) return together;
    together = { base: new Map(), work: new Map(), at: new Map() };
    const ofPart = new Map<string, SidePin[]>();
    for (const other of work.pins.values()) ofPart.set(other.ref, [...(ofPart.get(other.ref) ?? []), other]);
    for (const pin of shared) {
      const w = workOf(pin), own = work.pins.get(pin.key)!, there = own.root === w ? own : ofPart.get(pin.ref)!.find(other => other.root === w) ?? own;
      together.at.set(pin.key, there.piece);
      together.base.set(pin.piece, [...(together.base.get(pin.piece) ?? []), pin]);
      together.work.set(there.piece, [...(together.work.get(there.piece) ?? []), pin]);
    }
    return together;
  };
  /**
   * Drawn onto one piece of line with a pin of another line of the other drawing, and this drawing's line carries that
   * other line's name as well as the pin's own: two named lines joined into one, or one line cut in two, by the lines
   * themselves, both names left standing. Not lines that are one only by a name they both carry: a name whose own line
   * was taken away is read onto the line beside it, and says nothing true about either. Nor a line whose other name is
   * gone: that is a line renamed into another, said by its name (the user's riser revisions made one supply of two, and
   * every pin drawn with the other supply's would have been listed on top of that).
   */
  const tied = (pin: SidePin, w: string, baseNet: SideNet, workNet: SideNet) => {
    const { base: inBase, work: inWork, at } = drawnTogether();
    const shares = (names: ReadonlySet<string> | undefined, line: SideNet) => [...names ?? []].some(name => line.names.has(name));
    return (inWork.get(at.get(pin.key)!) ?? []).some(other => other.root !== pin.root && shares(base.nets.get(other.root)?.names, workNet))
      || (inBase.get(pin.piece) ?? []).some(other => workOf(other) !== w && shares(work.nets.get(workOf(other))?.names, baseNet));
  };
  // A line with no name and nothing but this pin on it: the pin goes nowhere. (`cut`: the pins listed for that.)
  const bare = (net: SideNet | undefined) => !net || (!net.names.size && net.pins.size <= 1), cut = new Set<string>();
  for (const pin of shared) {
    const w = workOf(pin);
    const baseNet = base.nets.get(pin.root), workNet = work.nets.get(w);
    // On a line with a name in one drawing, and going nowhere in the other: the name was all that joined the pin to
    // anything (the rest of the line is on other sheets), so the two are not one line for having the same pin on them. The
    // lines were matched by that one pin, the pin passed as joined the same, and a pin cut off from its line went unsaid
    // (the wire from a pin to its off-page mark taken away: 15 of 114 such changes of the benchmark, 2026-12-24).
    const cutOff = Boolean(baseNet && workNet) && ((baseNet!.names.size > 0 && bare(workNet)) || (workNet!.names.size > 0 && bare(baseNet)));
    if (match.get(pin.root) === w && !cutOff) { agree(pin); continue; }
    const workPin = work.pins.get(pin.key)!;
    // A name first, as the netlist check does (AutoCheck, 2026-12-17): two lines carrying one name are one line, whatever
    // else each drawing was read to join to it. (A supply split over two pieces in one drawing, one piece named.)
    // Not a pin drawn onto one piece of line with a pin of another line whose name this line carries too (`tied`): there
    // the lines themselves were joined, or one was cut in two, and each pin still has its own name on its line.
    // (2026-12-24: a wire's end taken to the neighbouring line with both names left standing, two lines shorted together,
    // agreed pin by pin and the page read as nothing changed: 2 of 108 such changes of the benchmark.)
    if (baseNet && workNet && [...baseNet.names].some(name => workNet.names.has(name)) && !tied(pin, w, baseNet, workNet)) { agree(pin); continue; }
    // A line one drawing was read to give no name, drawn to the very same pins: the same line, and the name is what differs.
    if (baseNet && workNet && !baseNet.names.size !== !workNet.names.size && drawnAlike(pin, w === workPin.root ? workPin : [...work.pins.values()].find(other => other.ref === pin.ref && other.root === w) ?? workPin)) { agree(pin); continue; }
    // A part turned round has its other pin on this line in the checked drawing: that pin is this one, not a neighbour.
    const turned = w !== workPin.root;
    const baseWith = partners(baseNet, pin.key, workRefs), workWith = partners(workNet, pin.key, baseRefs).filter(key => !turned || key.split(".")[0] !== pin.ref);
    // A pin alone on both sides (not connected anywhere either way) is joined the same; its no-connect mark is compared below.
    if (!baseWith.length && !workWith.length && !baseNet?.names.size && !workNet?.names.size) { agree(pin); continue; }
    // Turned round, the checked drawing's pin on the compared line is the part's other pin: that one is boxed (ChatGPT review 2026-12-02).
    const shown = turned ? shared.map(other => work.pins.get(other.key)!).find(other => other.ref === pin.ref && other.key !== pin.key && other.root === w) ?? workPin : workPin;
    const known = (names: Iterable<string> | undefined, side: ReturnType<typeof joinSide>) => [...names ?? []].some(name => side.byName.has(name));
    // From one line to another, both of them lines for certain: matched with a line of the other drawing, carrying a name
    // the other drawing prints, or carrying a name and holding another pin as well. (The last since 2026-12-24. A line
    // renamed to the name of another line is joined to it, and its own name is then nowhere in the checked drawing: where
    // it held only resistors and capacitors the change was left to the line that says their wires may not have been read
    // — 11 of 102 such renamings of the benchmark, none of them listed as must-fix. A name on a line of this one pin is
    // not enough: a pin whose wire was not read takes a word near it for a name.) Never a pin that now goes nowhere: that
    // is not a move to another line, and for a resistor or capacitor it may be a wire that was not read.
    const certain = (net: SideNet | undefined) => Boolean(net && net.names.size > 0 && net.pins.size > 1);
    const moved = !cutOff && (match.has(pin.root) || known(baseNet?.names, work) || certain(baseNet)) && (taken.has(w) || known(workNet?.names, base) || certain(workNet));
    if (cutOff) cut.add(pin.key);
    differences.push({ ref: pin.ref, pin: pin.pin, ...(pin.guessed || workPin.guessed ? { guessed: true } : {}), ...(moved ? { moved: true } : {}),
      base: { names: [...(baseNet?.names ?? [])].sort(), with: baseWith, page: pin.page, box: pin.box },
      work: { names: [...(workNet?.names ?? [])].sort(), with: workWith, page: shown.page, box: shown.box, ...(shown !== workPin ? { pin: shown.pin } : {}) } });
  }
  // A diode with its two pins on each other's lines: the same part joined to the same lines, numbered the other way round
  // (cathode 1 in the one library, anode 1 in the other). Said as that, not as a part joined to other parts. One that had
  // to be turned and has an end on another line as well is listed by that end.
  const polar = { straight: [] as string[], exchanged: [] as string[] };
  for (const [a, b] of twoPin) {
    if (!polarised(a.ref) || a.guessed || work.pins.get(a.key)!.guessed) continue;
    const wa = work.pins.get(a.key)!, wb = work.pins.get(b.key)!;
    if (a.root === b.root || wa.root === wb.root || workOf(a) === wa.root) { polar.straight.push(a.ref); continue; }
    polar.exchanged.push(a.ref);
    if (differences.some(entry => entry.ref === a.ref)) continue;
    delete agreeing[a.ref];
    for (const [pin, other] of [[a, wa], [b, wb]] as const) {
      agreed?.delete(pin.key);
      const baseNet = base.nets.get(pin.root), workNet = work.nets.get(other.root);
      differences.push({ ref: pin.ref, pin: pin.pin, exchanged: true,
        base: { names: [...(baseNet?.names ?? [])].sort(), with: partners(baseNet, pin.key, workRefs), page: pin.page, box: pin.box },
        work: { names: [...(workNet?.names ?? [])].sort(), with: partners(workNet, other.key, baseRefs), page: other.page, box: other.box } });
    }
  }
  // A number printed at several pins of one part: each line of the reference needs as many of them in the checked drawing.
  // Only the first was compared, and the second with its line cut read 內容相同 (2026-12-17).
  const sameLine = (b: string, w: string) => match.get(b) === w || Boolean(named(b, w));
  for (const [key, mine] of base.repeats) {
    const theirs = work.repeats.get(key), { ref, pin } = mine[0];
    if (!theirs || theirs.length !== mine.length || differences.some(entry => entry.ref === ref && entry.pin === pin)) continue;
    const left = [...theirs];
    const lost = mine.filter(item => { const at = left.findIndex(other => sameLine(item.root, other.root)); if (at < 0) return match.has(item.root); left.splice(at, 1); return false; });
    if (!lost.length || !left.length) continue;
    const baseNet = base.nets.get(lost[0].root), workNet = work.nets.get(left[0].root);
    agreed?.delete(key);
    differences.push({ ref, pin, base: { names: [...(baseNet?.names ?? [])].sort(), with: partners(baseNet, key, workRefs), page: lost[0].page, box: lost[0].box },
      work: { names: [...(workNet?.names ?? [])].sort(), with: partners(workNet, key, baseRefs), page: left[0].page, box: left[0].box } });
  }
  const pairs: CircuitLinePair[] = [];
  let printed: { base: Map<string, CircuitCropRect[]>; work: Map<string, CircuitCropRect[]> } | null = null;
  for (const [b, w] of match) {
    const baseNet = base.nets.get(b)!, workNet = work.nets.get(w)!;
    // The names each side alone gives the line: all of them, or, for a line that keeps one name and changes another, the
    // changed ones (a 12 V rail renamed to another rail's name beside a label both keep, on the user's riser sheet; the
    // shared label hid it from this check until the cross-check with another AI, 2026-12-02).
    const baseOnly = new Set([...baseNet.names].filter(name => !workNet.names.has(name))), workOnly = new Set([...workNet.names].filter(name => !baseNet.names.has(name)));
    if (!baseOnly.size || !workOnly.size) continue;
    const common = shared.filter(pin => pin.root === b && workOf(pin) === w);
    // Only a part read the same on both sides vouches for a line's names (R9 and R10 swapped read as a P line named N).
    // One with pins that go nowhere in one drawing still is: a connector whose spare pins were wired up in a later
    // revision is the same connector, and the lines its other pins are on were renamed all the same (nine such lines of
    // the user's riser revisions lost their finding when the pins were first listed, 2026-12-24).
    if (!common.some(pin => !differences.some(entry => entry.ref === pin.ref && !cut.has(`${entry.ref}.${entry.pin}`)))) continue;
    // Where the line is in each drawing: a pin of it in both. A part turned round has its other pin on this line in the
    // checked drawing, so that one is taken (ChatGPT review 2026-12-02: R1's same number boxed another line).
    const anchor = common.find(pin => work.pins.get(pin.key)!.root === w) ?? common[0];
    const workAnchor = work.pins.get(anchor.key)!.root === w ? work.pins.get(anchor.key)! : [...work.pins.values()].find(other => other.ref === anchor.ref && other.root === w) ?? work.pins.get(anchor.key)!;
    // And where the names that differ are printed, on the page of that pin: what is wrong with a line's name is boxed there.
    // Not a name the other drawing prints at the same place: that name was not rewritten, the pins under it were moved to
    // another line (two pin numbers of a chip exchanged, a wire's end taken to the next line), and boxed at the name the
    // mark left the change (11 of 83 exchanged pin numbers of the benchmark, 2026-12-24).
    const labelOf = (net: SideNet, only: Set<string>, page: number, other: Map<string, CircuitCropRect[]>, otherPage: number) => net.labels
      .filter(entry => only.has(entry.name) && entry.page === page && !(other.get(`${otherPage} ${entry.name}`) ?? []).some(box => Math.abs(box.x - entry.box.x) <= SAME_SPOT && Math.abs(box.y - entry.box.y) <= SAME_SPOT))
      .sort((left, right) => Math.abs(left.box.y - right.box.y) > 0.01 ? left.box.y - right.box.y : left.box.x - right.box.x)[0]?.box;
    printed ??= { base: printedLabels(base), work: printedLabels(work) };
    const baseLabel = labelOf(baseNet, baseOnly, anchor.page, printed.work, workAnchor.page), workLabel = labelOf(workNet, workOnly, workAnchor.page, printed.base, anchor.page);
    pairs.push({ base: [...baseOnly].sort(), work: [...workOnly].sort(), pins: common.length, box: { base: anchor.box, work: workAnchor.box },
      ...(baseLabel || workLabel ? { label: { ...(baseLabel ? { base: baseLabel } : {}), ...(workLabel ? { work: workLabel } : {}) } } : {}) });
  }
  pairs.sort((left, right) => right.pins - left.pins || left.base.join().localeCompare(right.base.join()));
  differences.sort((left, right) => left.ref.localeCompare(right.ref, undefined, { numeric: true }) || left.pin.localeCompare(right.pin, undefined, { numeric: true }));
  // A pin joined to nothing on either side, marked no-connect on one side only: the mark was forgotten, or the pin is meant
  // to be wired. A pin joined on one side is a difference above already; a part turned round is not compared pin by pin.
  // A mark only the checked drawing has counts only where the reference marks pins at all: a reference that draws no
  // no-connect marks would otherwise list every one the redraw has.
  const lone = (net: SideNet | undefined, self: string) => !net || (net.names.size === 0 && [...net.pins].every(key => key === self));
  const referenceMarks = [...base.pins.values()].some(pin => pin.noConnect);
  const noConnect: CircuitNoConnectDifference[] = [];
  for (const pin of shared) {
    const workPin = work.pins.get(pin.key)!;
    if (pin.noConnect === workPin.noConnect || (!pin.noConnect && !referenceMarks)) continue;
    if (workOf(pin) !== workPin.root || differences.some(entry => entry.ref === pin.ref && entry.pin === pin.pin)) continue;
    if (!lone(base.nets.get(pin.root), pin.key) || !lone(work.nets.get(workPin.root), pin.key)) continue;
    noConnect.push({ ref: pin.ref, pin: pin.pin, marked: pin.noConnect ? "base" : "work", base: { page: pin.page, box: pin.box }, work: { page: workPin.page, box: workPin.box } });
  }
  noConnect.sort((left, right) => left.ref.localeCompare(right.ref, undefined, { numeric: true }) || left.pin.localeCompare(right.pin, undefined, { numeric: true }));
  return { compared: shared.length, differences, agreeing, pairs, noConnect, ...(polar.straight.length || polar.exchanged.length ? { polar } : {}),
    ...(base.duplicates.length || work.duplicates.length ? { duplicates: { base: base.duplicates, work: work.duplicates } } : {}),
    onlyBase: [...baseRefs].filter(ref => !workRefs.has(ref)).length, onlyWork: [...workRefs].filter(ref => !baseRefs.has(ref)).length };
}

/** Why a pair of names cannot be a plain rename. */
export type CircuitNameConflict = (
  /** The checked drawing's name is, in the reference, the name of another line. */
  | { kind: "work-name-elsewhere"; name: string }
  /** The reference's name is, in the checked drawing, the name of another line. */
  | { kind: "base-name-elsewhere"; name: string }
  /** One name is paired with different names on different pages. */
  | { kind: "unsteady"; name: string; side: "base" | "work"; others: string[] }
  /** One line of a differential pair (P / N) is named as the other line of the pair. */
  | { kind: "polarity"; name: string; base: string }
  /** A bus signal named as another signal of the same bus (I2C SCL / SDA, SPI MOSI / MISO, TX / RX). */
  | { kind: "role"; name: string; base: string; bus: string; strict: boolean }
  /** Nothing in the names: the line followed to its other end lands on other pins. */
  | { kind: "far-end"; name: string }
) & {
  evidence?: CircuitFarEnd;
  /**
   * The name is, in the other drawing, the name of a line that drawing keeps apart from this one (on these pages, no line of
   * it carries both): lines of one name are one line, so the two are joined. Proven by the names alone.
   */
  joins?: { side: "base" | "work"; pages: number[] };
};
/** A pin at the other end of a line that one drawing puts on this line and the other drawing on another line. */
export interface CircuitFarEnd { pin: string; page: number; on: "base" | "work"; elsewhere: string[] }
/** What the line names of every compared page say together. */
export interface CircuitLineNames {
  /** Each name of a renamed line, per side, with the other drawing's name for it ("／" between several). */
  renamed: { base: Record<string, string>; work: Record<string, string> };
  /** Name pairs (`base names↔work names`) that are not the same line: proven at the other end, or by the names alone. */
  conflicts: Record<string, CircuitNameConflict>;
  /** Name pairs that look wrong but have no pins at the other end to prove it either way: neither a rename nor an error. */
  unverified: Record<string, CircuitNameConflict>;
  /** Every line name read on each side of the batch. */
  vocabulary: { base: string[]; work: string[] };
}
export const circuitLinePairKey = (pair: Pick<CircuitLinePair, "base" | "work">) => `${pair.base.join("／")}↔${pair.work.join("／")}`;

/** The other line of a differential pair, as the name would be written: PCIE_TX0_P ↔ _N, USB_DP ↔ _DM / _DN, CLK+ ↔ CLK-. */
export function circuitPairPartners(name: string): string[] {
  let match = /^(.+)_(DP|DM|DN)$/.exec(name);
  if (match) return match[2] === "DP" ? [`${match[1]}_DM`, `${match[1]}_DN`] : [`${match[1]}_DP`];
  match = /^(.+)_(P|N)(\d{0,2})$/.exec(name);
  if (match) return [`${match[1]}_${match[2] === "P" ? "N" : "P"}${match[3]}`];
  match = /^(.+?)([+-])$/.exec(name);
  return match ? [`${match[1]}${match[2] === "+" ? "-" : "+"}`] : [];
}
/** The two lines of a two-wire bus: what sits on one (a series resistor, a pull-up) normally sits on the other too. */
const BUS_PAIRS: ReadonlyArray<[string, string]> = [["SCL", "SDA"], ["CLK", "DATA"], ["CLK", "DAT"], ["MOSI", "MISO"], ["SDI", "SDO"], ["SI", "SO"], ["TXD", "RXD"], ["TX", "RX"]];
/**
 * The other line of a two-wire bus, as the name would be written (one word of the name swapped, its number kept): SMB_SCL ↔
 * SMB_SDA, I2C1_SCL0 ↔ I2C1_SDA0, SPI_MOSI ↔ SPI_MISO, UART_TX ↔ UART_RX (2026-12-02, a sheet of the user's: the series
 * resistors on SCL and on SDA both 0Ω → 51Ω, only one of them found).
 */
export function circuitBusPartners(name: string): string[] {
  const parts = name.split(/([_\s.]+)/), found = new Set<string>();
  parts.forEach((part, index) => {
    const word = /^([A-Za-z]+)(\d*)$/.exec(part);
    if (!word) return;
    const upper = word[1].toUpperCase(), lower = word[1] !== upper;
    for (const [one, other] of BUS_PAIRS) for (const [from, to] of [[one, other], [other, one]]) {
      if (upper === from) found.add([...parts.slice(0, index), `${lower ? to.toLowerCase() : to}${word[2]}`, ...parts.slice(index + 1)].join(""));
    }
  });
  found.delete(name);
  return [...found];
}
const polarity = (name: string) => /_(P|DP)\d{0,2}$|\+$/.test(name) ? "+" : /_(N|DN|DM)\d{0,2}$|-$/.test(name) ? "-" : null;
/** Signals of one bus that must not be swapped; `strict` false when a name may be given from the other chip's side. */
const BUSES: Array<{ bus: string; roles: [string[], string[]]; strict: boolean }> = [
  { bus: "I2C", roles: [["SCL"], ["SDA"]], strict: true },
  { bus: "SPI", roles: [["MOSI"], ["MISO"]], strict: true },
  { bus: "SPI", roles: [["SI"], ["SO"]], strict: true },
  { bus: "SPI", roles: [["SDI"], ["SDO"]], strict: true },
  { bus: "SPI", roles: [["SCK", "SCLK"], ["CS", "CSN", "SS", "CSB"]], strict: true },
  { bus: "收發", roles: [["TX", "TXD", "PET"], ["RX", "RXD", "PER"]], strict: false },
];
const roleTokens = (name: string) => name.split(/[_\s.]+/).map(token => token.replace(/^(PET|PER)[PN]?\d*$/, "$1").replace(/\d+$/, ""));
const roleOf = (name: string, roles: [string[], string[]]) => { const tokens = roleTokens(name); const hits = roles.map(list => list.some(role => tokens.includes(role))); return hits[0] === hits[1] ? -1 : hits[0] ? 0 : 1; };
/**
 * A pair of names that swaps two lines of one bus (PCIe, USB, SPI, I2C basic checks, owner 2026-12-01: 「你的 PCIE 或者是
 * SPI 之類的，你也要能夠做基本的檢查」): P named N on a pair the reference really draws as a pair, or SCL named SDA.
 */
function busSwap(pair: Pick<CircuitLinePair, "base" | "work">, reference: ReadonlySet<string>): CircuitNameConflict | null {
  // A line carrying three names or more is lines joined into one (sense lines drawn onto a rail on the user's sheet,
  // 2026-12-02): which of its names is the swapped one cannot be told.
  if (pair.base.length >= 3 || pair.work.length >= 3) return null;
  for (const base of pair.base) {
    const sign = polarity(base);
    if (!sign || !circuitPairPartners(base).some(partner => reference.has(partner))) continue;
    const other = pair.work.find(name => polarity(name) && polarity(name) !== sign);
    if (other && !pair.work.some(name => polarity(name) === sign)) return { kind: "polarity", name: other, base };
  }
  for (const { bus, roles, strict } of BUSES) {
    const base = pair.base.find(name => roleOf(name, roles) >= 0);
    if (!base) continue;
    const role = roleOf(base, roles), other = pair.work.find(name => roleOf(name, roles) === 1 - role);
    if (other && !pair.work.some(name => roleOf(name, roles) === role)) return { kind: "role", name: other, base, bus, strict };
  }
  return null;
}

/**
 * 依腳位比對 across the batch (2026-12-01): a line both drawings have under names with nothing in common is a plain rename
 * only when the checked drawing's name is not the name of another line in the reference (nor the reference's name of
 * another line in the checked drawing), each name is paired with the same name on every page, and it does not swap two
 * lines of a bus. Otherwise the names say the line goes somewhere else on other sheets: SCL and SDA swapped on a
 * connector read as two "renames" on one page (the user's own two revisions of a riser board).
 */
export function compareCircuitLineNames(diffs: ReadonlyArray<{ netlists?: { base: CircuitPageNetlist; work: CircuitPageNetlist }; pins?: CircuitPinComparison }>): CircuitLineNames {
  const vocabulary = { base: new Set<string>(), work: new Set<string>() };
  const seen = { base: new Set<number>(), work: new Set<number>() };
  for (const diff of diffs) for (const side of ["base", "work"] as const) {
    const netlist = diff.netlists?.[side];
    if (!netlist || seen[side].has(netlist.page)) continue;
    seen[side].add(netlist.page);
    for (const entry of netlist.names) for (const name of entry.names) vocabulary[side].add(name);
  }
  // A page read too poorly to trust its pins says nothing about names (it is flagged on its own).
  const pairs = diffs.flatMap(diff => circuitPairReadable(diff.netlists) ? diff.pins?.pairs ?? [] : []);
  const partnersOf = { base: new Map<string, string[][]>(), work: new Map<string, string[][]>() };
  for (const pair of pairs) {
    for (const name of pair.base) partnersOf.base.set(name, [...(partnersOf.base.get(name) ?? []), pair.work]);
    for (const name of pair.work) partnersOf.work.set(name, [...(partnersOf.work.get(name) ?? []), pair.base]);
  }
  // A name is steady when one name of the other drawing is with it on every page.
  const unsteady = (side: "base" | "work", name: string) => { const sets = partnersOf[side].get(name) ?? []; return sets.length > 1 && !sets[0].some(other => sets.every(set => set.includes(other))); };
  // Every readable page joined into one design per side (lines of different sheets carrying one name are one line), so a
  // pair of names is followed to the other end of its line (owner 2026-12-01: 「如果他的 TX RX 對調你要直接查到另外一端去」).
  const sheetsOf = (side: "base" | "work") => {
    const sheets = new Map<number, CircuitPageNetlist>();
    for (const diff of diffs) { const netlist = diff.netlists?.[side]; if (netlist && circuitPairReadable(diff.netlists) && !sheets.has(netlist.page)) sheets.set(netlist.page, netlist); }
    return [...sheets.values()];
  };
  const design = { base: joinSide(sheetsOf("base")), work: joinSide(sheetsOf("work")) };
  /** Pins (numbered, on both sides) the two lines share at their ends, and the first one either side puts on another line. */
  const follow = (pair: CircuitLinePair) => {
    const gb = pair.base.map(name => design.base.byName.get(name)).find(Boolean), gw = pair.work.map(name => design.work.byName.get(name)).find(Boolean);
    let support = 0, against: CircuitFarEnd | null = null;
    if (!gb || !gw) return { support, against };
    // A part that works either way round counts when either of its pins is on the line, and never as evidence against.
    const twin = (key: string) => key.replace(/\.(1|2)$/, (_, pin) => `.${pin === "1" ? "2" : "1"}`);
    for (const key of design.base.nets.get(gb)?.pins ?? []) {
      const ours = design.base.pins.get(key)!, theirs = design.work.pins.get(key);
      if (!theirs || ours.guessed || theirs.guessed) continue;
      const turn = circuitTurnable(ours.ref, design.base.pins, design.work.pins);
      if (theirs.root === gw || (turn && design.work.pins.get(twin(key))?.root === gw)) { support++; continue; }
      const names = [...(design.work.nets.get(theirs.root)?.names ?? [])].sort();
      if (!turn && names.length && !against) against = { pin: key, page: theirs.page, on: "base", elsewhere: names };
    }
    for (const key of design.work.nets.get(gw)?.pins ?? []) {
      const theirs = design.work.pins.get(key)!, ours = design.base.pins.get(key);
      if (!ours || ours.guessed || theirs.guessed || ours.root === gb) continue;
      const turn = circuitTurnable(ours.ref, design.base.pins, design.work.pins);
      if (turn) continue;
      const names = [...(design.base.nets.get(ours.root)?.names ?? [])].sort();
      if (names.length && !against) against = { pin: key, page: ours.page, on: "work", elsewhere: names };
    }
    return { support, against };
  };
  const renamed: CircuitLineNames["renamed"] = { base: {}, work: {} }, conflicts: Record<string, CircuitNameConflict> = {}, unverified: Record<string, CircuitNameConflict> = {};
  for (const pair of pairs) {
    const key = circuitLinePairKey(pair);
    const workElsewhere = pair.work.find(name => vocabulary.base.has(name)), baseElsewhere = pair.base.find(name => vocabulary.work.has(name));
    const shaky = pair.base.find(name => unsteady("base", name)), shakyWork = pair.work.find(name => unsteady("work", name));
    const suspicion: CircuitNameConflict | null = busSwap(pair, vocabulary.base)
      ?? (workElsewhere ? { kind: "work-name-elsewhere", name: workElsewhere }
      : baseElsewhere ? { kind: "base-name-elsewhere", name: baseElsewhere }
      : shaky ? { kind: "unsteady", name: shaky, side: "base", others: [...new Set(partnersOf.base.get(shaky)!.flat())].sort() }
      : shakyWork ? { kind: "unsteady", name: shakyWork, side: "work", others: [...new Set(partnersOf.work.get(shakyWork)!.flat())].sort() } : null);
    const { support, against } = follow(pair);
    // Proven at the other end: one drawing puts a pin of this line on another named line.
    if (against) { conflicts[key] = { ...(suspicion ?? { kind: "far-end", name: pair.work[0] }), evidence: against }; continue; }
    // A name the other drawing gives to another line joins the two, however well this line's own pins agree (a 12 V rail
    // renamed to another rail's name on the user's riser sheet, graded a rename until the cross-check with another AI,
    // 2026-12-02): when that other line keeps the name in both drawings (a pin on a line of that name in both), the drawing
    // that also gives it to this line makes them one. Names swapped round consistently keep no such pin: a rename.
    if (suspicion && (suspicion.kind === "work-name-elsewhere" || suspicion.kind === "base-name-elsewhere")) {
      const side = suspicion.kind === "work-name-elsewhere" ? "base" : "work", own = side === "base" ? pair.base : pair.work;
      const together = diffs.some(diff => diff.netlists?.[side].names.some(entry => entry.names.includes(suspicion.name) && own.some(name => entry.names.includes(name))));
      const kept = diffs.some(diff => {
        const lists = diff.netlists;
        if (!lists) return false;
        const named = (netlist: CircuitPageNetlist) => new Set(netlist.names.filter(entry => entry.names.includes(suspicion.name)).map(entry => entry.net));
        const inBase = named(lists.base), inWork = named(lists.work);
        if (!inBase.size || !inWork.size) return false;
        const workPins = new Map(lists.work.pins.map(pin => [`${pin.ref}.${pin.pin}`, pin.net]));
        return lists.base.pins.some(pin => inBase.has(pin.net) && inWork.has(workPins.get(`${pin.ref}.${pin.pin}`) ?? -1));
      });
      if (!together && kept) {
        const pages = [...new Set(diffs.flatMap(diff => diff.netlists?.[side].names.some(entry => entry.names.includes(suspicion.name)) ? [diff.netlists![side].page] : []))].sort((a, b) => a - b);
        conflicts[key] = { ...suspicion, joins: { side, pages } };
        continue;
      }
    }
    // The other end agrees (two pins or more on the same line in both): only the names differ, even TX named RX from the
    // other chip's side. With one pin and nothing further to follow, neither a rename nor an error can be said.
    if (support < 2 && (suspicion || pair.pins < 2)) { unverified[key] = suspicion ?? { kind: "far-end", name: pair.work[0] }; continue; }
    for (const name of pair.base) renamed.base[name] = pair.work.join("／");
    for (const name of pair.work) renamed.work[name] = pair.base.join("／");
  }
  // A name renamed on one page and in conflict on another is not a plain rename anywhere.
  for (const key of [...Object.keys(conflicts), ...Object.keys(unverified)]) {
    const [baseNames, workNames] = key.split("↔").map(part => part.split("／"));
    for (const name of baseNames) delete renamed.base[name];
    for (const name of workNames) delete renamed.work[name];
  }
  return { renamed, conflicts, unverified, vocabulary: { base: [...vocabulary.base].sort(), work: [...vocabulary.work].sort() } };
}

/** One cross-page note for a sheet of the checked drawing: its off-page connector names a sheet, and what is wrong there. */
export interface CircuitSheetLinkNote {
  /** The sheet the note belongs on, the sheet its off-page connector names, and the line. */
  page: number; other: number; name: string;
  /** "missing": the named sheet does not have the line; "problem": it has it, with findings on it. */
  kind: "missing" | "problem";
  problems: string[];
  box: CircuitCropRect;
}

/**
 * 跨頁符號 (2026-12-01, owner: 「跨頁符號他如果對應的那個頁面有問題你也要查得出來，你不能只專做查詢一個頁面，包含相關的頁面要一次
 * 檢查」): every off-page connector of the checked drawing is followed to the sheets it names. A named sheet without the
 * line is a broken link (only when the drawing's sheet numbers prove to be this PDF's page numbers: most links must land on
 * a sheet that has their line); a named sheet whose findings involve the line is noted on this sheet too.
 */
export function checkCircuitSheetLinks(diffs: ReadonlyArray<{ netlists?: { base: CircuitPageNetlist; work: CircuitPageNetlist }; pins?: CircuitPinComparison; contents?: { base: string[]; work: string[] }; pages?: { base: number; work: number } }>, names: CircuitLineNames): CircuitSheetLinkNote[] {
  type Sheet = { words: Set<string>; drawn: boolean; links: NonNullable<CircuitPageNetlist["offPage"]>; problems: Map<string, string[]> };
  const sheets = new Map<number, Sheet>();
  // The sheet numbers printed beside off-page names follow the reference's order of sheets, which the drawing being checked
  // was copied from; its own PDF may hold the sheets in another order (four sheets in reverse on the user's E1.S file, so
  // every link to them looked for the name on the wrong sheet, 2026-12-02). A sheet number is the page it is paired with.
  const bySheet = new Map<number, number>();
  for (const diff of diffs) if (diff.netlists?.work && diff.pages && !bySheet.has(diff.pages.base)) bySheet.set(diff.pages.base, diff.netlists.work.page);
  const pageOf = (sheet: number) => bySheet.get(sheet) ?? sheet;
  for (const diff of diffs) {
    const work = diff.netlists?.work;
    if (!work || sheets.has(work.page)) continue;
    const problems = new Map<string, string[]>();
    const add = (name: string, text: string) => { const list = problems.get(name) ?? []; if (!list.includes(text)) list.push(text); problems.set(name, list); };
    const byPart = new Map<string, CircuitPinDifference[]>();
    const readable = circuitPairReadable(diff.netlists);
    for (const entry of readable ? diff.pins?.differences ?? [] : []) byPart.set(entry.ref, [...(byPart.get(entry.ref) ?? []), entry]);
    for (const [ref, entries] of byPart) {
      // Not a problem of that sheet either (circuitPinsNotJudged), so nothing to say about it on this one.
      if (circuitPinsNotJudged(ref, entries) || entries.every(entry => entry.exchanged)) continue;
      const text = `${ref} ${entries.some(entry => entry.guessed) ? "有一端" : `第 ${entries.map(entry => entry.pin).join("、")} 腳`}接的地方不一樣`;
      // Under the line's name on either side: a pin that left the line has no name in the checked drawing any more.
      for (const entry of entries) for (const name of [...entry.work.names, ...entry.base.names]) add(name, text);
    }
    for (const pair of readable ? diff.pins?.pairs ?? [] : []) if (names.conflicts[circuitLinePairKey(pair)]) for (const name of pair.work) add(name, `線名對不上（基準版叫 ${pair.base.join("、")}）`);
    sheets.set(work.page, { words: new Set([...work.names.flatMap(entry => entry.names), ...(diff.contents?.work ?? [])]), drawn: Boolean(work.roles.wire && work.pins.length), links: work.offPage ?? [], problems });
  }
  // Only links to drawn sheets of the batch can be followed (a cover or notes sheet has no lines to find).
  const followed = [...sheets].flatMap(([page, sheet]) => sheet.links.flatMap(link => link.pages.filter(other => pageOf(other) !== page && sheets.get(pageOf(other))?.drawn).map(other => ({ page, other, link }))));
  const landed = followed.filter(({ other, link }) => sheets.get(pageOf(other))!.words.has(link.name)).length;
  const trusted = followed.length >= 3 && landed >= followed.length * 0.7;
  const notes: CircuitSheetLinkNote[] = [];
  for (const { page, other, link } of followed) {
    const target = sheets.get(pageOf(other))!;
    if (!target.words.has(link.name)) { if (trusted) notes.push({ page, other, name: link.name, kind: "missing", problems: [], box: link.box }); continue; }
    const problems = target.problems.get(link.name);
    if (problems?.length) notes.push({ page, other, name: link.name, kind: "problem", problems, box: link.box });
  }
  return notes;
}

/**
 * What kept a page from being read well enough to compare by pins (owner 2026-12-01: 「某一頁讀出來的品質不夠好（例如很多
 * 零件找不到編號）直接飆出來寫說判讀有問題」): a drawn sheet (lines with junction dots) whose wires or pins could not be told
 * apart, Ref Des printed but given to no part, pins without a number. Empty: read well enough.
 */
export function circuitReadingProblems(netlist: CircuitPageNetlist): string[] {
  const problems: string[] = [];
  const stats: Partial<CircuitPageNetlist["stats"]> = netlist.stats ?? {}, roles: Partial<CircuitInkRoles> = netlist.roles ?? {};
  const drawn = (stats.segments ?? 0) >= 150 && (stats.texts ?? 0) >= 40 && (stats.dots ?? 0) >= 3;
  if (drawn && !roles.wire) problems.push("分不出哪些是導線");
  else if (drawn && !roles.pin) problems.push("分不出哪些是零件的腳");
  const printed = stats.refWords ?? 0, missing = printed - (stats.refsRead ?? 0);
  if (missing >= 3 && missing > printed * 0.2) problems.push(`${missing} 個零件編號對不到零件（共 ${printed} 個）`);
  const unnumbered = stats.unnumberedPins ?? 0, total = (netlist.pins?.length ?? 0) + unnumbered;
  if (unnumbered >= 5 && unnumbered > total * 0.2) problems.push(`${unnumbered} 支腳讀不到腳號（共 ${total} 支）`);
  // Whole parts without a number: none of their pins is compared, and until 2026-12-24 nothing said so. All 320 pins of one
  // sheet of a real schematic, and 184 of 230 on one of the user's own (two connectors named in words), were passed over
  // while the page read as checked.
  const nameless = stats.namelessPins ?? 0, drawnPins = stats.pins ?? 0;
  if (nameless >= 5 && nameless > drawnPins * 0.2) problems.push(`${nameless} 支腳的零件讀不到編號（共 ${drawnPins} 支）`);
  return problems;
}
/** Both pages of a pair read well enough to compare by pins. */
export const circuitPairReadable = (netlists: { base: CircuitPageNetlist; work: CircuitPageNetlist } | undefined) =>
  Boolean(netlists) && !circuitReadingProblems(netlists!.base).length && !circuitReadingProblems(netlists!.work).length;
