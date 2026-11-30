/** Match schematic pages by their distinguishing text, independently of PDF page order. */
/** "From working page `from` on, the baseline page is `from + offset`." */
export interface CircuitAlignPin { from: number; offset: number }
export type CircuitAlignSource = "same" | "auto" | "pin" | "unmatched";
export interface CircuitComparePage {
  /** The baseline page to show, 0 when there is none. */
  page: number;
  /** Baseline page minus working page; null when no counterpart has been verified. */
  offset: number | null;
  /** same: the same page number; auto: matched by content; pin: set by the user; unmatched: a sheet whose counterpart could not be verified. */
  source: CircuitAlignSource;
  conflict?: boolean;
}

const NOISE = /^[\p{P}\p{S}]+$/u;

/** The distinct words of one page, upper-cased, without punctuation-only marks. */
export function circuitPdfPageTokens(strings: readonly string[]): string[] {
  const tokens = new Set<string>();
  for (const value of strings) for (const raw of String(value).split(/\s+/)) {
    const token = raw.trim().toUpperCase();
    if (token && !NOISE.test(token)) tokens.add(token);
  }
  return [...tokens];
}

/**
 * Return only unique mutual matches. Sheet order and page numbers are not evidence of a match.
 * Compare one working sheet at a time; memory for scores grows with the baseline page count,
 * including when the uploaded file is at the 3,000-page limit.
 */
export function alignCircuitPdfPages(base: readonly (readonly string[])[], work: readonly (readonly string[])[]): Array<number | null> | null {
  if (!base.length || !work.length) return null;
  const frequency = (pages: readonly (readonly string[])[]) => {
    const counts = new Map<string, number>();
    for (const page of pages) for (const token of page) counts.set(token, (counts.get(token) ?? 0) + 1);
    return counts;
  };
  const baseFrequency = frequency(base), workFrequency = frequency(work);
  const readableBase = base.filter(page => page.length).length, readableWork = work.filter(page => page.length).length;
  const total = readableBase + readableWork;
  const weight = (token: string) => {
    if (token.length < 2 || /^\d+$/.test(token)) return 0;
    const a = baseFrequency.get(token) ?? 0, b = workFrequency.get(token) ?? 0;
    // Repeated title blocks, borders and sheet numbering can otherwise pair unrelated sheets.
    if (a > Math.max(2, readableBase * 0.35) || b > Math.max(2, readableWork * 0.35)) return 0;
    return 1 + Math.log(total / (a + b));
  };
  const vector = (page: readonly string[]) => {
    const values = new Map<string, number>();
    let norm = 0;
    for (const token of page) {
      const value = weight(token);
      if (!value) continue;
      values.set(token, value); norm += value * value;
    }
    norm = Math.sqrt(norm);
    for (const [token, value] of values) values.set(token, value / norm);
    return values;
  };
  const index = new Map<string, Array<[number, number]>>();
  base.forEach((page, i) => {
    for (const [token, value] of vector(page)) {
      let postings = index.get(token);
      if (!postings) index.set(token, postings = []);
      postings.push([i, value]);
    }
  });
  const rank = () => ({ index: -1, score: 0, runnerUp: 0 });
  const consider = (best: ReturnType<typeof rank>, i: number, score: number) => {
    if (score > best.score) { best.runnerUp = best.score; best.score = score; best.index = i; }
    else if (score > best.runnerUp) best.runnerUp = score;
  };
  const baseBest = base.map(rank);
  const workBest = work.map((page, j) => {
    const best = rank(), scores = new Float64Array(base.length);
    const baseCoverage = new Float64Array(base.length), workCoverage = new Float64Array(base.length);
    const common = new Uint32Array(base.length), labelled = new Uint8Array(base.length);
    for (const [token, value] of vector(page)) for (const [i, other] of index.get(token) ?? []) {
      scores[i] += value * other;
      baseCoverage[i] += other * other; workCoverage[i] += value * value; common[i]++;
      if (!/^[A-Z]\d{1,2}$/.test(token) && token.length >= 3) labelled[i] = 1;
    }
    // Both pages must identify the other: a small shared block can be most of one page but a small fragment of its neighbour.
    // A handful of grid/pin labels such as F5, F6 alone cannot identify a schematic sheet.
    for (let i = 0; i < scores.length; i++) if (common[i] >= 2 && labelled[i]) {
      consider(best, i, 0.7 * workCoverage[i] + 0.3 * scores[i]);
      consider(baseBest[i], j, 0.7 * baseCoverage[i] + 0.3 * scores[i]);
    }
    return best;
  });
  const distinct = (best: ReturnType<typeof rank>) => best.score >= 0.30 && best.score - best.runnerUp >= Math.max(0.055, best.score * 0.13);
  const matches = workBest.map((best, j) => distinct(best) && baseBest[best.index].index === j && distinct(baseBest[best.index]) ? best.index + 1 : null);
  return matches.some(page => page !== null) ? matches : null;
}

/** Per working page (index page − 1): baseline page minus working page, or null for a sheet whose counterpart could not be verified. */
export function circuitAlignOffsets(map: ReadonlyArray<number | null>): Array<number | null> {
  return map.map((value, index) => value === null ? null : value - (index + 1));
}

const pinFor = (pins: readonly CircuitAlignPin[], page: number) => {
  let found: CircuitAlignPin | null = null;
  for (const pin of pins) if (pin.from <= page && (!found || pin.from > found.from)) found = pin;
  return found;
};

/** The baseline page for a working page, from the automatic offsets (null: no verified counterpart) and the user's pins. */
export function resolveCircuitComparePage(page: number, comparePages: number, auto: ReadonlyArray<number | null> | null, pins: readonly CircuitAlignPin[]): CircuitComparePage {
  const autoAt = (target: number): number | null => auto && target >= 1 && target <= auto.length ? auto[target - 1] : null;
  const pin = pinFor(pins, page);
  let usePin = Boolean(pin);
  if (pin && auto) for (let target = pin.from + 1; target <= page; target++) if (autoAt(target) !== autoAt(target - 1)) { usePin = false; break; }
  const offset = usePin && pin ? pin.offset : autoAt(page);
  const source: CircuitAlignSource = usePin ? "pin" : offset === null ? "unmatched" : offset !== 0 ? "auto" : "same";
  const target = offset === null ? 0 : page + offset;
  return { page: target >= 1 && target <= comparePages ? target : 0, offset, source };
}

/** A baseline sheet is used at most once. An explicit pin owns its sheet ahead of a range pin, then an automatic match.
 * Equal-priority conflicting pins require a person to correct the mapping. */
export function resolveCircuitPagePairs(workingCount: number, baselineCount: number, auto: ReadonlyArray<number | null> | null, pins: readonly CircuitAlignPin[]): CircuitComparePage[] {
  const pairs = Array.from({ length: workingCount }, (_, i) => resolveCircuitComparePage(i + 1, baselineCount, auto, pins));
  if (!pins.length) return pairs; // automatic matches are already one-to-one
  const groups = new Map<number, number[]>(), explicit = new Set(pins.map(pin => pin.from - 1));
  pairs.forEach((pair, i) => {
    if (!pair.page) return;
    let group = groups.get(pair.page);
    if (!group) groups.set(pair.page, group = []);
    group.push(i);
  });
  const priority = (index: number) => explicit.has(index) ? 2 : pairs[index].source === "pin" ? 1 : 0;
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const best = Math.max(...indexes.map(priority)), preferred = indexes.filter(i => priority(i) === best);
    for (const i of indexes) if (preferred.length !== 1 || preferred[0] !== i) {
      pairs[i] = { page: 0, offset: null, source: pairs[i].source === "pin" ? "pin" : "unmatched", conflict: true };
    }
  }
  return pairs;
}

/** Pins with "from page `from` on, use `offset`" added (replacing a pin on the same page). */
export function setCircuitAlignPin(pins: readonly CircuitAlignPin[], from: number, offset: number): CircuitAlignPin[] {
  return [...pins.filter(pin => pin.from !== from), { from, offset }].sort((a, b) => a.from - b.from);
}

/** Pins without the one that decides `page`. */
export function clearCircuitAlignPin(pins: readonly CircuitAlignPin[], page: number): CircuitAlignPin[] {
  const pin = pinFor(pins, page);
  return pin ? pins.filter(item => item !== pin) : [...pins];
}

/** The same pins seen from the other side, after the two versions swap places. */
export function invertCircuitAlignPins(pins: readonly CircuitAlignPin[]): CircuitAlignPin[] {
  return pins.map(pin => ({ from: pin.from + pin.offset, offset: -pin.offset })).filter(pin => pin.from >= 1).sort((a, b) => a.from - b.from);
}

/** Pins read back from storage: whole numbers only, at most one per page. */
export function normalizeCircuitAlignPins(value: unknown): CircuitAlignPin[] {
  if (!Array.isArray(value)) return [];
  const pins = value.filter((pin): pin is CircuitAlignPin => Boolean(pin) && Number.isInteger(pin.from) && pin.from >= 1 && Number.isInteger(pin.offset) && Math.abs(pin.offset) < 10000);
  return pins.reduce<CircuitAlignPin[]>((all, pin) => setCircuitAlignPin(all, pin.from, pin.offset), []).slice(0, 500);
}

/** The words of every page of a PDF, one page at a time so drawing pages are not held up; stops when `signal` aborts. */
export async function readCircuitPdfPageTokens(pdf: { numPages: number; getPage: (page: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }> }> }, signal: AbortSignal): Promise<string[][]> {
  const pages: string[][] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    try {
      const content = await (await pdf.getPage(number)).getTextContent();
      pages.push(circuitPdfPageTokens(content.items.map(item => typeof (item as { str?: unknown }).str === "string" ? (item as { str: string }).str : "")));
    } catch (error) {
      if (signal.aborted) throw error;
      pages.push([]); // One unreadable sheet leaves its neighbours available for matching.
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return pages;
}

/** Baseline sheets left outside a working-to-baseline comparison, shown on screen and in the export. */
export function unpairedCircuitBaselinePages(officialCount: number, paired: ReadonlyArray<number | null>) {
  const used = new Set(paired);
  return Array.from({ length: officialCount }, (_, index) => index + 1).filter(page => !used.has(page));
}
