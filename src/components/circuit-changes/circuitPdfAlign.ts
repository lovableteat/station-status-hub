import { matchCircuitArtwork } from "./circuitPdfArtworkMatch";
import { circuitMemoryEvidence, isCircuitMemoryPackagePin, isCircuitMemoryPackageWord, isGenericCircuitMemorySignal } from "./circuitPdfMemoryScope";
import { createCircuitSenseMatcher, isCircuitSenseResistor, needsVoltageSenseProof } from "./circuitPdfSensePair";
import { circuitRailBank, identifyCircuitRailBanks, isRailBankPair } from "./circuitPdfRailBanks";
import { applyCircuitPdfContentsTitles, circuitPdfPageTokens, circuitSheetTitleKey, titleKeysEquivalent, type CircuitPdfSheetIdentity, type CircuitSheetTitleSource } from "./circuitPdfSheetIdentity";
import { circuitTokenType } from "./circuitPdfLocalDiff";
export { circuitPdfPageTokens, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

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

export type CircuitPdfSheetMatchReason = "same-file" | "sequence" | "position" | "artwork" | "title-and-content" | "title-and-number" | "content" | "ambiguous" | "insufficient" | "manual" | "conflict" | "unreadable";
export interface CircuitPdfCandidateDiagnostic {
  baselinePage: number;
  reason: string;
  /** Relative amount of matching evidence, not a probability. */
  score: number;
  margin?: number;
}

export interface CircuitPdfSheetMatch {
  readFailure?: string;
  captionWarning?: string;
  candidateDiagnostic?: CircuitPdfCandidateDiagnostic;
  candidateAlternatives?: CircuitPdfCandidateDiagnostic[];
  page: number | null;
  reason: CircuitPdfSheetMatchReason;
  title: string;
  printedPage: number | null;
  baselineTitle: string;
  baselinePrintedPage: number | null;
  titleSource?: CircuitSheetTitleSource;
  baselineTitleSource?: CircuitSheetTitleSource;
}
const noSheetMetadata = (tokens: readonly string[]): CircuitPdfSheetIdentity => ({ tokens: [...tokens], title: "", printedPage: null, printedTotal: null, isIndex: false });
const genericSheetName = /^(?:(?:MAIN |SYSTEM |BOARD )?(?:POWER(?: SUPPL(?:Y|IES))?|BLOCK DIAGRAM|OVERVIEW|CONNECTORS?|SCHEMATIC|CONTROL|NOTES|COVER(?: PAGE)?|DEBUG|TEST POINTS?|POWER TREE)|供電|電源|方塊圖|說明)$/i;
// Parts and named nets are independent circuit evidence. Grid coordinates, bare numbers and default power symbols are not.
const circuitIdentifier = (token: string) => (/^[A-Z][A-Z\d_.#/+-]*$/.test(token) || /^\d+(?:\.\d+)?V\d*_[A-Z][A-Z\d_]*$/.test(token)) && /\d|_/.test(token) &&
  !/^(?:[A-Z]{1,2}\d{1,2}|(?:A|V|G)?(?:GND|VCC|VDD)(?:_?\d+)?)$/.test(token);

function titleCandidates(page: CircuitPdfSheetIdentity) {
  const candidates = page.titleAlternatives?.length ? page.titleAlternatives : page.title ? [{ text: page.title, source: page.titleSource ?? "field" }] : [];
  const hasNamedField = candidates.some(candidate => candidate.source !== "heading");
  // A circuit can mention a sibling channel in a prominent heading. Its actual sheet
  // name or verified catalog label takes precedence over subheadings and chip names.
  return candidates.filter(candidate=>!hasNamedField || candidate.source!=="heading").flatMap(candidate => {
    const key = circuitSheetTitleKey(candidate.text);
    if (key.length < 3) return [];
    const values = [{...candidate,key}];
    // A section prefix from a contents table is weaker than the complete title and must be corroborated.
    if (candidate.source === "contents" && /^[A-Z]{2,8}:(?=.{5})/.test(key)) values.push({...candidate,key:key.slice(key.indexOf(":")+1)});
    return values;
  });
}

/** Named device/channel families in a sheet title. DDR4/DDR5 describe a generation; the channel is its C0/C1 or CH0/CH1. */
function titleInstances(title: string) {
  const roles = new Map<string,Set<string>>();
  const family = title.match(/\b(DDR|SD|PCIE|USB)\d*\b/)?.[1] ?? "";
  for (const match of title.matchAll(/\b(CPU|GPU|SOC|CHANNEL|BANK|PORT|SOCKET|DIE|PART|CH|SD|C)[ -]*(\d+|[A-D])\b/g)) {
    const role = /^(?:CHANNEL|CH|C)$/.test(match[1]) && family ? family : match[1];
    const values = roles.get(role) ?? new Set<string>();
    values.add(match[2]); roles.set(role,values);
  }
  return roles;
}

function titlesConflict(left: string, right: string) {
  if (!left || !right || left===right) return false;
  const skeleton = (key: string) => key.replace(/\d+/g, "@").replace(/[+\-#]/g, "~");
  if (skeleton(left) === skeleton(right)) return true;
  const other = titleInstances(right);
  for (const [name, instances] of titleInstances(left)) {
    const theirs = other.get(name);
    if (theirs && (theirs.size !== instances.size || [...instances].some(value=>!theirs.has(value)))) return true;
  }
  return false;
}

/** Electronic instance labels are positive evidence even when a sibling page has been dropped from an extract. */
function drawingInstances(tokens: readonly string[]) {
  const groups = new Map<string, Set<string>>();
  for (const token of tokens) {
    const unit = /^(U\d+)([A-Z])$/.exec(token);
    const channel = /^(DDR|PCIE|SERDES|SD|CPU|GPU)[_-]?(?:CH[_-]?)?([0-9]+|[A-D])[_-][A-Z]/.exec(token);
    const instance = unit ?? channel;
    if (!instance) continue;
    const values = groups.get(instance[1]) ?? new Set<string>();
    groups.set(instance[1], values.add(instance[2]));
  }
  return groups;
}

function contradictoryInstances(left: Map<string, Set<string>>, right: Map<string, Set<string>>) {
  for (const [family, ours] of left) {
    const theirs = right.get(family);
    if (theirs && [...ours].every(value => !theirs.has(value))) return true;
  }
  return false;
}

/** A scoped ref such as C11_C0 supports the named CPU0 instance on the other edition.
 * Bare sequential references (U301, R311...) can all be reused by a newly inserted drawing. */
function namedRefInstance(left: string, right: string) {
  const compactLeft = left.replace(/\s/g, ""), compactRight = right.replace(/\s/g, "");
  for (const [name, suffix] of [["CPU", "C"], ["GPU", "G"], ["SOC", "S"]]) {
    if (!compactLeft.includes(name) || !compactRight.includes(name)) continue;
    const ids = new Set([...(compactLeft + " " + compactRight).matchAll(new RegExp(name + "(\\d+)", "g"))].map(match=>match[1]));
    if (ids.size === 1) return suffix + [...ids][0];
  }
  return null;
}

/** Detect an explicit hierarchical instance, or a consistent family of named nets, that contradicts the sheet caption.
 * A capacitor C1 and a printed revision C1 are not channel evidence. */
function drawingContradictsTitle(title: string, tokens: readonly string[]) {
  for (const [family, expected] of titleInstances(title)) {
    if (!["CPU","GPU","DDR","SD","USB","PCIE","CHANNEL","BANK","PORT"].includes(family)) continue;
    let found=0, unlike=0;
    const hierarchical = new RegExp(`/(?:${family})[_/-]?(?:CH|C)?(\\d+)/`,"i");
    const network = new RegExp(`^(?:${family})[_-]?(?:CH|C)?(\\d+)[_.:/-][A-Z]`,"i");
    for (const token of tokens) {
      const path=hierarchical.exec(token);
      if(path && !expected.has(path[1])) return true;
      const net=network.exec(token);
      if(net){ found++; if (!expected.has(net[1])) unlike++; }
    }
    if(found>=3 && unlike/found>=.9) return true;
  }
  return false;
}

/**
 * Return only unique mutual matches. Sheet order and page numbers are not evidence of a match.
 * Compare one working sheet at a time; memory for scores grows with the baseline page count,
 * including when the uploaded file is at the 3,000-page limit.
 */
export function alignCircuitPdfPages(base: readonly (readonly string[])[], work: readonly (readonly string[])[]): Array<number | null> | null {
  if (!base.length || !work.length) return null;
  const mapped = matchCircuitPdfSheets(base.map(noSheetMetadata), work.map(noSheetMetadata)).map(pair => pair.page);
  return mapped.some(page => page !== null) ? mapped : null;
}

/**
 * The same PDF file on both sides, byte for byte: every sheet is its own counterpart, whatever is or is not printed on it.
 * matchCircuitPdfSheets has only the words of two drawings to go by, and a title with a page number is not a sheet identity
 * there (between two different files such a sheet may be another drawing under a copied title block). Between a file and
 * itself it cannot be, and there those sheets were left 基準版頁碼待確認 on a pair that was plainly the same (2026-12-04:
 * 9 of 54 sheets of a real drawing compared with itself: block diagrams drawn as lines, a POWER SEQUENCE chart, sheets
 * named BLANK). Between different files pairCircuitPdfSheetsInSequence now pairs such a sheet by its place when it reads
 * the same; this covers what that cannot (a sheet with no words, a title block that disagrees with its own heading) and
 * needs no reading of the second copy. The caller establishes that the files are the same; the words are only shown.
 */
export function pairIdenticalCircuitPdfSheets(sheets: readonly CircuitPdfSheetIdentity[]): CircuitPdfSheetMatch[] {
  return applyCircuitPdfContentsTitles(sheets).map((sheet, index) => ({ page: index + 1, reason: "same-file", title: sheet.title, titleSource: sheet.titleSource,
    printedPage: sheet.printedPage, baselineTitle: sheet.title, baselineTitleSource: sheet.titleSource, baselinePrintedPage: sheet.printedPage }));
}

/**
 * A sheet left without a reference page that reads word for word like the reference sheet at the same place in the
 * sequence, between sheets that are already paired: a block diagram, a blank sheet, a notes sheet. Its title and sheet
 * number alone are not a sheet identity (a title block is often copied, and matchCircuitPdfSheets keeps to that); its
 * place between two paired neighbours, with the very same words on both sides, is. 2026-12-04: over 27 pairs of
 * successive revisions of real drawings, the block diagram on page 2 was left 基準版頁碼待確認 in 26, with the same
 * picture, title, sheet number and words in both revisions.
 *
 * The place is counted from the paired sheet before the run and from the one after it (or from the first and the last
 * sheet of both drawings, never from those alone): both counts must give the same reference pages. A sheet the other
 * rules hold back for a contradiction (`incompatible`: a title block that disagrees with its own heading, look-alike
 * rail banks, …) stays for a person, and so does a sheet with no words.
 */
export function pairCircuitPdfSheetsInSequence(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[],
  matches: readonly CircuitPdfSheetMatch[], incompatible: (base: CircuitPdfSheetIdentity, work: CircuitPdfSheetIdentity) => boolean): CircuitPdfSheetMatch[] {
  if (matches.length !== working.length || matches.some(match => match.readFailure)) return [...matches];
  const claimed = new Set(matches.flatMap(match => match.page ?? []));
  const words = (sheet: CircuitPdfSheetIdentity) => [...sheet.tokens].sort().join("\u0001");
  const result = [...matches];
  for (let start = 0; start < matches.length; start++) {
    if (matches[start].page !== null) continue;
    let end = start;
    while (end + 1 < matches.length && matches[end + 1].page === null) end++;
    const before = start - 1, after = end + 1;
    const first = before >= 0 ? matches[before].page! + 1 : 1;
    const last = after < matches.length ? matches[after].page! - 1 : baseline.length;
    if ((before >= 0 || after < matches.length) && last - first === end - start) {
      for (let index = start; index <= end; index++) {
        const page = first + index - start, base = baseline[page - 1], work = working[index];
        if (!base || claimed.has(page) || !work.tokens.length || work.tokens.length !== base.tokens.length) continue;
        const title = circuitSheetTitleKey(work.title);
        if (title !== circuitSheetTitleKey(base.title) || work.printedPage !== base.printedPage || (!title && work.printedPage === null)) continue;
        if (words(work) !== words(base) || incompatible(base, work)) continue;
        claimed.add(page);
        result[index] = { page, reason: "sequence", title: matches[index].title, titleSource: matches[index].titleSource, printedPage: work.printedPage,
          baselineTitle: base.title, baselineTitleSource: base.titleSource, baselinePrintedPage: base.printedPage };
      }
    }
    start = end;
  }
  return result;
}

/**
 * The sheets left over in two drawings of as many sheets that match one to one wherever they could be told: the user's CPU
 * module has the 374 sheets of its reference, 261 were paired by content, every one of them with the same sheet number, and
 * the other 113 (block diagrams pasted as pictures, section covers, capacitor fields, sheets whose title was reworded)
 * stayed 待指定頁碼 and were not compared at all (2026-12-17). With that many witnesses and not one against, the place is the
 * sheet's identity; a drawing with a sheet put in and another taken out has witnesses against in between. Said as what it
 * is (依頁碼推定), with a note where the two sheets' titles or parts do not agree, and as easy to change by hand as any other.
 */
export function pairCircuitPdfSheetsByPosition(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[],
  matches: readonly CircuitPdfSheetMatch[], incompatible: (base: CircuitPdfSheetIdentity, work: CircuitPdfSheetIdentity) => boolean): CircuitPdfSheetMatch[] {
  const paired = matches.filter(match => match.page !== null).length;
  if (baseline.length !== working.length || matches.length !== working.length || paired < 10 || paired < matches.length * 0.5 || paired === matches.length) return [...matches];
  if (matches.some((match, index) => match.readFailure || (match.page !== null && match.page !== index + 1))) return [...matches];
  return matches.map((match, index) => {
    if (match.page !== null) return match;
    const base = baseline[index], work = working[index], candidate = match.candidateDiagnostic;
    // Two sheets with parts or line names of their own and hardly one in common are two drawings, whatever their place: a
    // sheet drawn anew is for a person to confirm.
    const names = (sheet: CircuitPdfSheetIdentity) => new Set(sheet.tokens.filter(circuitIdentifier)), theirs = names(base), mine = [...names(work)];
    if (theirs.size >= 2 && mine.length >= 2 && mine.filter(name => theirs.has(name)).length < Math.min(theirs.size, mine.length) * 0.1) return match;
    const doubt = candidate && candidate.baselinePage !== index + 1 && candidate.score >= 0.5 ? `內容也有點像基準版第 ${candidate.baselinePage} 頁`
      : base.tokens.length && work.tokens.length && incompatible(base, work) ? "兩版的圖名或零件不太一樣" : "";
    return { page: index + 1, reason: "position", ...(doubt ? { captionWarning: `${doubt}，請看一下是不是同一頁` } : {}),
      title: match.title, titleSource: match.titleSource, printedPage: match.printedPage,
      baselineTitle: base.title, baselineTitleSource: base.titleSource, baselinePrintedPage: base.printedPage };
  });
}

export function matchCircuitPdfSheets(baseInput: readonly CircuitPdfSheetIdentity[], workInput: readonly CircuitPdfSheetIdentity[]): CircuitPdfSheetMatch[] {
  const failedPages = (sheets: readonly CircuitPdfSheetIdentity[]) => sheets.flatMap(sheet => sheet.textReadFailedPage ?? []);
  const badBase = failedPages(baseInput), badWork = failedPages(workInput);
  // A few sheets of a long drawing that could not be read do not keep the others from being matched (2026-12-17); they stay
  // open themselves. In a short drawing one unread sheet can be the owner of any match.
  const few = badBase.length + badWork.length <= Math.min(baseInput.length, workInput.length) * 0.03;
  if ((badBase.length || badWork.length) && !few) {
    const sides = [badBase.length && `基準版 PDF 第 ${badBase.join("、")} 頁`, badWork.length && `比對版 PDF 第 ${badWork.join("、")} 頁`].filter(Boolean);
    const readFailure = `${sides.join("與")}的文字讀了兩次都沒有讀出來，所以這次沒有配對。請把圖面關掉再打開一次。`;
    // A missing baseline may be the real match; a missing working page may own the apparent match in reverse.
    return workInput.map(sheet => ({page: null, reason: "unreadable", readFailure, title: sheet.title, titleSource: sheet.titleSource,
      printedPage: sheet.printedPage, baselineTitle: "", baselinePrintedPage: null}));
  }
  const baseline = applyCircuitPdfContentsTitles(baseInput), working = applyCircuitPdfContentsTitles(workInput);
  const bodyWords = (sheet: CircuitPdfSheetIdentity) => {
    const captions = new Set(titleCandidates(sheet).flatMap(title => [title.key,...title.key.split(" ")]));
    return sheet.tokens.filter(token => !isGenericCircuitMemorySignal(token) && !captions.has(circuitSheetTitleKey(token)));
  };
  const base = baseline.map(bodyWords), work = working.map(bodyWords);
  const baseGrids = base.map(page => page.some(isCircuitMemoryPackagePin));
  const sense = createCircuitSenseMatcher(baseline, working);
  const memory = circuitMemoryEvidence(baseline, working);
  const baseBanks = baseline.map(circuitRailBank), workBanks = working.map(circuitRailBank);
  const { pages: verifiedBanks, rejection: rejectedBankReason } = identifyCircuitRailBanks(baseBanks, workBanks);
  const frequency = (pages: readonly (readonly string[])[]) => {
    const counts = new Map<string, number>();
    for (const page of pages) for (const token of page) counts.set(token, (counts.get(token) ?? 0) + 1);
    return counts;
  };
  const baseFrequency = frequency(base);
  const readableBase = base.filter(page => page.length).length;
  const weight = (token: string) => {
    if (token.length < 2 || /^\d+$/.test(token) || /^(?:DNP|DNI|DNF|NOFIT|CADENCE|ORCAD|ALLEGRO|REVISION|GND|AGND|DGND|PGND|NC|VREF|VSS|VCC|VDDQ?|[+-]?\d+V\d*)$/.test(token)) return 0;
    const count = baseFrequency.get(token) ?? 0;
    // A working page must prefer the same baseline before and after extracting it into a separate PDF.
    // Only the baseline corpus determines term weights. Unseen terms still reduce the working page's coverage.
    if (count > Math.max(2, readableBase * 0.35)) return 0;
    return 1 + Math.log((1 + readableBase) / (1 + count));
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
  const baseTitles = baseline.map(titleCandidates), workTitles = working.map(titleCandidates);
  const baseTitleCount = frequency(baseTitles.map(row=>[...new Set(row.map(t=>t.key))]));
  const distinctiveTitle = (key: string) => (baseTitleCount.get(key) ?? 0) <= Math.max(1, baseline.length*.25);
  const titleIndex = new Map<string, number[]>();
  baseTitles.forEach((titles, index) => { for (const title of titles) {
    if (!distinctiveTitle(title.key)) continue;
    const entries = titleIndex.get(title.key) ?? [];
    entries.push(index); titleIndex.set(title.key,entries);
  }});
  const baseIdentifiers = base.map((tokens, i)=>new Set(tokens.filter(token =>
    !isCircuitMemoryPackageWord(token, baseGrids[i]) && circuitIdentifier(token))));
  const baseInstances = base.map(drawingInstances);
  const refdes = (token:string) => /^[URCQLDJFK]\d{2,6}(?:_[A-Z]\d+)?$/.test(token) || isCircuitSenseResistor(token);
  const refOwners = new Map<string,number[]>();
  const baseRefs=base.map((tokens, i)=>new Set(tokens.filter(token => !isCircuitMemoryPackageWord(token, baseGrids[i]) && refdes(token))));
  baseRefs.forEach((refs,i)=>{ for(const ref of refs) {
    const owners=refOwners.get(ref) ?? [];owners.push(i);refOwners.set(ref,owners);
  }});
  const internallyMislabelled = (sheet: CircuitPdfSheetIdentity) => {
    const field = sheet.titleAlternatives?.find(t => t.source === "field")?.text;
    const headings = sheet.titleAlternatives?.filter(t => t.source === "heading") ?? [];
    const other = field && headings.find(h => titlesConflict(circuitSheetTitleKey(field), circuitSheetTitleKey(h.text)));
    return field && other ? `圖框「${field}」與頁首「${other.text}」標示不同，請核對頁首註記` : "";
  };
  const hardConflict = (sheet: CircuitPdfSheetIdentity) => (sheet.titleConflict && !sheet.contentsDisagreesWithField) ||
    drawingContradictsTitle(circuitSheetTitleKey(sheet.title),sheet.tokens);
  const conflictingBase = baseline.map(hardConflict);
  const wrongBaseHeading = baseline.map(internallyMislabelled);

  const rank = () => ({ index: -1, score: 0, runnerUp: 0, reason: "insufficient" as CircuitPdfSheetMatchReason, titleKey:"", sharedTokens:0, disputed:false, conflictingBody:false });
  const consider = (best: ReturnType<typeof rank>, i: number, score: number, reason: CircuitPdfSheetMatchReason, titleKey:string, sharedTokens: number) => {
    if (score > best.score) { best.runnerUp = best.score; best.score = score; best.index = i; best.reason=reason; best.titleKey=titleKey; best.sharedTokens=sharedTokens; }
    else if (score > best.runnerUp) best.runnerUp = score;
  };
  const baseBest = base.map(rank);
  // Keep just the leading alternatives per working sheet, including candidates rejected before scoring.
  const diagnostics: CircuitPdfCandidateDiagnostic[][] = work.map(() => []);
  // Rank circuit evidence separately for a review hint. A reused caption can otherwise
  // drown out an almost identical drawing even after the automatic match has abstained.
  const drawingHints = work.map(() => ({ page: -1, score: 0, next: 0, evidence: false }));
  const workBest = work.map((page, j) => {
    const best = rank(), scores = new Float64Array(base.length);
    const baseCoverage = new Float64Array(base.length), workCoverage = new Float64Array(base.length);
    const common = new Uint32Array(base.length), labelled = new Uint8Array(base.length);
    const commonNets = new Uint32Array(base.length);
    const workGrid = page.some(isCircuitMemoryPackagePin);
    const distinctWords = page.filter(token => !isCircuitMemoryPackageWord(token, workGrid));
    const workIdentifiers = [...new Set(distinctWords.filter(circuitIdentifier))];
    const workInstances = drawingInstances(page);
    const workRefs = [...new Set(distinctWords.filter(refdes))];
    const commonNonPackage = new Uint32Array(base.length);
    const refVotes = new Map<number,number>();
    for(const ref of workRefs) {const owners=refOwners.get(ref);if(owners?.length===1) refVotes.set(owners[0],(refVotes.get(owners[0])??0)+1);}
    const dominantRefSheet = [...refVotes].find(([,count])=>count>=2 && count/workRefs.length>.66)?.[0];
    const loneChipOwner = workRefs.length===1 && /^U\d{2,}$/.test(workRefs[0]) && refOwners.get(workRefs[0])?.length===1
      ? refOwners.get(workRefs[0])![0] : undefined;
    const workingConflict = hardConflict(working[j]);
    const wrongWorkHeading = internallyMislabelled(working[j]);
    const sameTitles = new Map<number, string>();
    for (const title of workTitles[j]) for (const i of titleIndex.get(title.key) ?? []) if (!sameTitles.has(i)) sameTitles.set(i,title.key);
    const workField = workTitles[j].find(title => title.source !== "heading" && distinctiveTitle(title.key));

    for (const [token, value] of vector(page)) {
      const namedNet = !refdes(token) && circuitTokenType(token) === "net";
      for (const [i, other] of index.get(token) ?? []) {
        scores[i] += value * other;
        baseCoverage[i] += other * other; workCoverage[i] += value * value; common[i]++;
        if (!isCircuitMemoryPackageWord(token, workGrid || baseGrids[i])) {
          commonNonPackage[i]++;
          if (namedNet) commonNets[i]++;
        }
        if (!/^[A-Z]\d{1,2}$/.test(token) && token.length >= 3) labelled[i] = 1;
      }
    }
    // A separately extracted leaf may carry an outdated index with no observable neighbours.
    // When the circuits themselves are indistinguishable, that unchecked index cannot break the tie.
    let catalogCannotSeparate = false;
    if (working[j].titleSource === "contents" && !working[j].contentsCheckedAroundPage) {
      let highest = 0, next = 0;
      for (let i=0;i<base.length;i++) {
        if (common[i]<2 || baseline[i].isIndex!==working[j].isIndex || Boolean(baseline[i].referenceOnly)!==Boolean(working[j].referenceOnly)) continue;
        const evidence = Math.sqrt(baseCoverage[i]*workCoverage[i]);
        if (evidence>highest) { next=highest; highest=evidence; }
        else if (evidence>next) next=evidence;
      }
      catalogCannotSeparate = next>=.35 && next>=highest*.90;
    }
    // Both pages must identify the other: a small shared block can be most of one page but a small fragment of its neighbour.
    // A handful of grid/pin labels such as F5, F6 alone cannot identify a schematic sheet.
    for (let i = 0; i < scores.length; i++) {
      const titleKey = sameTitles.get(i) ?? "";
      const body = common[i] >= 2 && Boolean(labelled[i]);
      if (!titleKey && !body) continue;
      const textScore = Math.sqrt(Math.max(0, baseCoverage[i] * workCoverage[i]));
      sense.observe(i, j, textScore);
      const strength = (titleKey ? 1 : 0) + textScore;
      if (body && !baseline[i].isIndex && !working[j].isIndex &&
          Boolean(baseline[i].referenceOnly) === Boolean(working[j].referenceOnly)) {
        const hint = drawingHints[j];
        if (textScore > hint.score) {
          hint.next = hint.score; hint.score = textScore; hint.page = i;
          hint.evidence = commonNets[i] >= 2 && (refVotes.get(i) ?? 0) >= 4 &&
            !contradictoryInstances(workInstances, baseInstances[i]) &&
            !memory.rejection(i, j) &&
            working[j].printedPage !== null && baseline[i].printedPage === working[j].printedPage;
        } else hint.next = Math.max(hint.next, textScore);
      }
      const remember = (reason: string) => {
        const list = diagnostics[j];
        if (list.length >= 3 && strength <= list[2].score) return;
        list.push({ baselinePage: i + 1, reason, score: strength });
        list.sort((a, b) => b.score - a.score || a.baselinePage - b.baselinePage);
        if (list.length > 3) list.pop();
      };
      if (catalogCannotSeparate) { best.disputed=true; remember("只有未經鄰頁核實的目錄圖名，至少兩張基準圖的正文都相近"); continue; }
      const memoryRejection = memory.rejection(i, j);
      if (memoryRejection) { best.disputed = true; remember(memoryRejection); continue; }
      const memoryDispute = memory.work[j].conflict ? memory.work[j] : memory.base[i].conflict ? memory.base[i] : null;
      if (memoryDispute) {
        best.disputed = true;
        remember(memoryDispute.dispute);
        continue;
      }
      if (common[i] > 0 && !commonNonPackage[i]) {
        best.disputed = true; remember("兩頁只有相同的封裝腳名或球位，缺少可核對的板上元件或網名"); continue;
      }
      if (workingConflict) { best.disputed = true; remember("比對版圖名與圖面標示衝突"); continue; }
      if (baseline[i].isIndex !== working[j].isIndex) { remember("一側為目錄，另一側為圖紙"); continue; }
      if (Boolean(baseline[i].referenceOnly) !== Boolean(working[j].referenceOnly)) {
        best.disputed = true; remember("一側為參照說明，另一側有實際線路"); continue;
      }
      if (conflictingBase[i]) { best.disputed = true; remember("基準版圖名與圖面標示衝突"); continue; }
      if (contradictoryInstances(workInstances, baseInstances[i])) { best.disputed = true; remember("兩頁的晶片單元或網路通道不同"); continue; }
      const baseField = baseTitles[i].find(title => title.source !== "heading" && distinctiveTitle(title.key));
      if (workField && baseField && titlesConflict(workField.key, baseField.key)) { best.disputed = true; remember("兩頁圖名標示不同的通道或單元"); continue; }
      let workScore = 0.7 * workCoverage[i] + 0.3 * scores[i], baseScore = 0.7 * baseCoverage[i] + 0.3 * scores[i];
      let reason: CircuitPdfSheetMatchReason = "content";
      if (wrongWorkHeading || wrongBaseHeading[i]) {
        // A contents entry can prepend a section (e.g. "PFM: ..."). Require agreement
        // with the title printed on each drawing independently of the catalogue's wording.
        const printedNameMatches = (sheet: CircuitPdfSheetIdentity) => {
          const titles = sheet.titleAlternatives?.length ? sheet.titleAlternatives : [{text: sheet.title, source: sheet.titleSource}];
          const fields = titles.filter(t => t.source === "field");
          return (fields.length ? fields : titles.filter(t => t.source === "heading"))
            .some(t => titleKeysEquivalent(t.text, titleKey));
        };
        const anchored = titleKey && printedNameMatches(baseline[i]) && printedNameMatches(working[j]) &&
          commonNets[i] >= 3 && Math.min(workScore, baseScore) >= .59 &&
          workRefs.filter(ref => baseRefs[i].has(ref) && refOwners.get(ref)?.length === 1).length >= 4;
        if (!anchored) { best.disputed = true; remember("同頁圖框與頁首標示不同通道，獨立位號或功能訊號不足"); continue; }
      }
      const contentsConflict = Boolean(baseline[i].contentsDisagreesWithField || working[j].contentsDisagreesWithField);
      if (isRailBankPair(baseBanks[i], workBanks[j])) {
        if (verifiedBanks[j] !== i) {
          best.disputed = true;
          remember(rejectedBankReason(i, j));
          continue;
        }
        // Count neither the copied title block nor the printed page a second time.
        // Both rail captions and a mutually unique bank of exact native references were verified.
        remember("與其他候選比較");
        consider(best, i, 3 + workScore, "title-and-content", titleKey, common[i]);
        consider(baseBest[i], j, 3 + baseScore, "title-and-content", titleKey, common[i]);
        continue;
      }
      const senseRejection = sense.compare(i, j);
      if (senseRejection !== undefined) {
        if (senseRejection) { best.disputed = true; remember(senseRejection); continue; }
        remember("與其他候選比較");
        consider(best, i, workScore + .8, "title-and-content", titleKey, common[i]);
        consider(baseBest[i], j, baseScore + .8, "title-and-content", titleKey, common[i]);
        continue;
      }
      if (contentsConflict) {
        const bothPrintedTitles = titleKey && baseField?.source === "field" && workField?.source === "field" &&
          baseField.key === titleKey && workField.key === titleKey;
        const sharedIdentifiers = workIdentifiers.filter(id=>baseIdentifiers[i].has(id)).length;
        const sharedRefs = workRefs.filter(ref=>baseRefs[i].has(ref));
        const instanceRefs = sharedRefs.filter(ref=>/_[A-Z]\d+$/.test(ref)).length;
        // On a shortened redraw a copied index can name CLOCK on a sheet holding an entire
        // decoupling bank. The other edition must independently corroborate the actual title
        // or the disputed name, with circuitry spread beyond one shared symbol.
        const sameEditionNames = baseline[i].title && working[j].title && baseline[i].titleSource !== "heading" &&
          working[j].titleSource !== "heading" && titleKeysEquivalent(baseline[i].title,working[j].title);
        const supportingTitle = titleKey || sameEditionNames || Boolean(working[j].disputedContentsTitle && baseField &&
          titleKeysEquivalent(working[j].disputedContentsTitle!,baseField.text)) ||
          Boolean(baseline[i].disputedContentsTitle && workField && titleKeysEquivalent(baseline[i].disputedContentsTitle!,workField.text));
        const corroboratedDrawing = supportingTitle && sharedIdentifiers>=6 && sharedRefs.length>=3 && workScore>=.60 && baseScore>=.60 &&
          (commonNets[i]>=2 || instanceRefs>=12);
        if (!(bothPrintedTitles && sharedIdentifiers>=2 && workScore>=.3 && baseScore>=.3) && !corroboratedDrawing) {
          best.disputed = true; remember("目錄與圖框矛盾，缺少雙方一致的圖框與正文線索"); continue;
        }
      }
      if (!titleKey && workField && baseField) {
        const scope = commonNets[i] < 2 ? namedRefInstance(workField.key, baseField.key) : null;
        const sharedScopedRefs = scope ? workRefs.filter(ref=>ref.endsWith("_" + scope) && baseRefs[i].has(ref)).length : 0;
        // Suppliers may reannotate a replacement circuit with exactly the same U/R/C numbers.
        // A renamed sheet needs corroborating named nets or repeated refs explicitly identifying its named device.
        if (common[i] < 3 || (commonNets[i] < 2 && sharedScopedRefs < 3)) {
          best.disputed = true; remember("圖名不同，沒有足夠的共用功能訊號或具實例標記的位號"); continue;
        }
      }
      if (titleKey) {
        const samePrinted = baseline[i].printedPage !== null && baseline[i].printedPage === working[j].printedPage;
        const uniqueTitle = baseTitleCount.get(titleKey) === 1;
        const sameTotal = baseline[i].printedTotal !== null && baseline[i].printedTotal === working[j].printedTotal;
        const matchBaseTitle = baseTitles[i].find(t=>t.key===titleKey), matchWorkTitle = workTitles[j].find(t=>t.key===titleKey);
        const rangeTitle = matchBaseTitle?.range || matchWorkTitle?.range;
        const clearName = /[\p{L}].*[ \d/+-].*[\p{L}\d]|[\p{Script=Han}]{3}/u.test(titleKey) || (titleKey.length >= 4 && /[A-Z].*\d/i.test(titleKey));
        // A lone printed page number is never an anchor. Repeated titles need evidence within the circuit itself.
        const named = clearName && !genericSheetName.test(titleKey);
        // A numbered sibling can inherit another channel's name and nets while still carrying its original unique IC.
        const siblingChip = loneChipOwner !== undefined && loneChipOwner !== i &&
          titlesConflict(circuitSheetTitleKey(baseline[loneChipOwner].title), circuitSheetTitleKey(baseline[i].title)) &&
          [...baseRefs[i]].some(ref=>/^U\d{2,}$/.test(ref));
        if ((siblingChip || (dominantRefSheet !== undefined && dominantRefSheet !== i)) && workRefs.every(ref=>!baseRefs[i].has(ref))) {
          best.conflictingBody=true; remember("獨有的晶片或位號指向另一張基準圖"); continue;
        }
        if (uniqueTitle && !rangeTitle && matchBaseTitle?.source !== "heading" && matchWorkTitle?.source !== "heading" &&
          workIdentifiers.length >= 2 && baseIdentifiers[i].size >= 2 && !workIdentifiers.some(id=>baseIdentifiers[i].has(id))) {
          // A copied title block can name one sheet while the drawing actually matches a different sheet. Neither is a safe guess.
          best.conflictingBody=true; remember("圖名相同，但雙方的元件與訊號互不相符"); continue;
        }
        const sharedIdentifier = workIdentifiers.some(id => baseIdentifiers[i].has(id) && weight(id)>0);
        const differentTotals = baseline[i].printedTotal !== null && working[j].printedTotal !== null && !sameTotal;
        if (!contentsConflict && named && samePrinted && !differentTotals && uniqueTitle && !rangeTitle && sharedIdentifier &&
            matchBaseTitle?.source === "field" && matchWorkTitle?.source === "field") {
          workScore += 1.3; baseScore += 1.3; reason = "title-and-number";
        } else if (!genericSheetName.test(titleKey) && ((body && (uniqueTitle || (baseScore>=.30 && workScore>=.30))) || (common[i] === 1 && sharedIdentifier && uniqueTitle && clearName && workScore > .06 && baseScore > .06))) {
          const bonus = uniqueTitle ? 1 : .45 + (samePrinted && sameTotal ? .3 : 0);
          workScore += bonus; baseScore += bonus; reason = "title-and-content";
        } else if (!body) { best.disputed = true; remember("圖名相近，缺少能分辨本圖的正文證據"); continue; }
      }
      if (body || reason !== "content") {
        remember("與其他候選比較");
        consider(best, i, workScore, reason, titleKey, common[i]);
        consider(baseBest[i], j, baseScore, reason, titleKey, common[i]);
      }
    }
    if (verifiedBanks[j] !== null && verifiedBanks[j] === best.index) best.conflictingBody = false;
    return best;
  });
  const distinct = (best: ReturnType<typeof rank>) => {
    // Two or three surviving labels can describe different sections of two candidate drawings. When that is
    // all the evidence, a small advantage in label rarity is insufficient to choose one whole sheet.
    const margin = best.reason === "content" && best.sharedTokens <= 3 ? .25 : .13;
    return best.score >= .30 && best.score - best.runnerUp >= Math.max(.055, best.score * margin);
  };
  const matched: CircuitPdfSheetMatch[] = workBest.map((best, j) => {
    const i = best.index;
    // A detached sheet may carry a copied caption and no contents page. The other drawing
    // must identify itself independently in the electrical nets as well as its components.
    let bodyExplainsCaption = false;
    let copiedCaptionCandidate = false;
    if (i >= 0 && best.conflictingBody && best.reason === "content" &&
        working[j].titleSource === "field" && baseline[i].titleSource === "field" &&
        working[j].printedPage !== null && working[j].printedPage === baseline[i].printedPage &&
        best.score >= .45 && baseBest[i].score >= .45) {
      const words = circuitSheetTitleKey(baseline[i].title).split(/[^A-Z0-9]+/)
        .filter(word => word.length >= 3 && !/^(?:POWER|SUPPLY|BLOCK|BOARD|SIGNAL|CONTROL|CIRCUIT|SHEET|MODULE|VDD|GND)$/.test(word));
      const refs = work[j].filter(ref => refOwners.get(ref)?.length === 1 && baseRefs[i].has(ref));
      const nets = work[j].filter(token => baseIdentifiers[i].has(token) && circuitTokenType(token) === "net" && !refdes(token));
      const related = nets.filter(net => words.some(word => net.split(/[^A-Z0-9]+/).includes(word)));
      const printedKey = circuitSheetTitleKey(working[j].title);
      const printedCompetitors = titleIndex.get(printedKey) ?? [];
      // A functional net can also occur on a distant controller sheet. It must distinguish this
      // circuit from every drawing named by the copied field, alongside globally exclusive parts.
      copiedCaptionCandidate = refs.length >= 6 && nets.length >= 3 && related.length >= 2 &&
        printedCompetitors.length > 0 && printedCompetitors.every(other =>
          other !== i && baseline[other].printedPage !== working[j].printedPage &&
          related.every(net => !baseIdentifiers[other].has(net)));
      // With only the disputed leaf the drawing could also be a new circuit copied onto A.
      // The sheet named by that caption must itself have a separate, established counterpart.
      const engineering = (tokens: readonly string[]) => new Set(tokens.filter(token =>
        refdes(token) || (token.includes("_") && circuitTokenType(token) === "net") && circuitIdentifier(token)));
      const captioned = new Set(printedCompetitors.flatMap(other => [...engineering(base[other])]));
      const drawn = engineering(base[i]), observed = engineering(work[j]);
      const distinctiveDrawn = [...drawn].filter(token => !captioned.has(token));
      const distinctiveObserved = [...observed].filter(token => !(drawn.has(token) && captioned.has(token)));
      const sharedDrawn = distinctiveDrawn.filter(token => observed.has(token)).length;
      const uniqueCaption = [...captioned].filter(token => !drawn.has(token));
      const sharedCaption = uniqueCaption.filter(token => observed.has(token)).length;
      bodyExplainsCaption = copiedCaptionCandidate && best.score >= .68 && baseBest[i].score >= .68 &&
        sharedDrawn >= .80 * distinctiveDrawn.length &&
        sharedDrawn >= .70 * distinctiveObserved.length && sharedCaption <= .10 * uniqueCaption.length &&
        sharedDrawn >= 4 * sharedCaption && best.runnerUp < .8 * best.score &&
        baseBest[i].runnerUp < .8 * baseBest[i].score && printedCompetitors.every(other => {
        const owner = baseBest[other].index;
        if (owner < 0 || owner === j) return false;
        const original = workBest[owner];
        return original.index === other && original.reason !== "content" && !original.conflictingBody &&
          original.sharedTokens >= 4 && distinct(original) && distinct(baseBest[other]);
      });
    }
    const verified = i >= 0 && sense.separated(i, j) && (!best.conflictingBody || bodyExplainsCaption) && distinct(best) &&
      baseBest[i].index === j && distinct(baseBest[i]);
    const workLabel = workTitles[j].find(t=>t.key===best.titleKey), baseLabel = verified ? baseTitles[i].find(t=>t.key===best.titleKey) : undefined;
    const title = workLabel?.text ?? working[j].title;
    const candidates = !verified ? diagnostics[j].map(candidate => {
      if (candidate.reason !== "與其他候選比較") return candidate;
      const reason = candidate.baselinePage !== i + 1 ? "其他基準頁也有相近的圖名或線路"
        : !sense.separated(i, j) ? "感測電路與其他頁的相似度接近，無法雙向確認"
        : best.conflictingBody ? "圖名與其他頁的元件線索衝突"
        : !distinct(best) ? "工作頁的證據或與次名的分差不足"
        : "基準頁另有相似的工作頁，無法雙向確認";
      return { ...candidate, reason, ...(candidate.baselinePage === i + 1 ? { margin: best.score - best.runnerUp } : {}) };
    }) : [];
    if (!verified && copiedCaptionCandidate) {
      const likely = diagnostics[j].find(c => c.baselinePage === i + 1);
      const other = candidates.filter(c => c.baselinePage !== i + 1);
      candidates.splice(0, candidates.length, {baselinePage: i + 1, score: likely?.score ?? best.score,
        reason: `圖框寫「${working[j].title}」，位號與訊號較符合「${baseline[i].title}」。請同時核對圖框所指的原頁`}, ...other.slice(0, 2));
    }
    const hint = drawingHints[j];
    if (!verified && !copiedCaptionCandidate && hint.evidence && hint.score >= .5 && hint.score - hint.next >= .14 &&
        candidates[0] && candidates[0].baselinePage !== hint.page + 1) {
      const original = candidates.find(c => c.baselinePage === hint.page + 1);
      const other = candidates.filter(c => c.baselinePage !== hint.page + 1);
      const caption = baseline[hint.page].title;
      const example = work[j].filter(ref => refOwners.get(ref)?.length === 1 && baseRefs[hint.page].has(ref)).slice(0, 2).join("、");
      const caution = original?.reason && original.reason !== "其他基準頁也有相近的圖名或線路" ? original.reason : "請與圖框線索交叉核對";
      candidates.splice(0, candidates.length, {baselinePage: hint.page + 1, score: hint.score,
        reason: `多個獨有位號與訊號指向此頁${caption ? `「${caption}」` : ""}（例如 ${example}）。${caution}`}, ...other.slice(0, 2));
    }
    const memoryHint = !verified && memory.hint(j);
    if (memoryHint) {
      const other = candidates.filter(c => c.baselinePage !== memoryHint.baselinePage);
      candidates.splice(0, candidates.length, memoryHint, ...other.slice(0,2));
    }
    const captionNotes: string[] = [];
    if (verified) {
      if (wrongBaseHeading[i]) captionNotes.push("基準版" + wrongBaseHeading[i]);
      const workWarning = internallyMislabelled(working[j]);
      if (workWarning) captionNotes.push("比對版" + workWarning);
      const alternative = working[j].disputedContentsTitle || (bodyExplainsCaption ? baseline[i].title : undefined);
      if (alternative && baseTitles[i].some(t => t.key === circuitSheetTitleKey(alternative)) &&
          circuitSheetTitleKey(working[j].title) !== circuitSheetTitleKey(alternative)) {
        captionNotes.push(`比對版圖框寫「${working[j].title}」，圖內線路對應基準版「${alternative}」，請核對圖框`);
      }
    }
    return { ...(captionNotes.length ? { captionWarning: captionNotes.join("。") } : {}),
      ...(candidates.length ? { candidateDiagnostic: candidates[0], candidateAlternatives: candidates.slice(1) } : {}),
      page: verified ? i+1 : null, reason: verified ? best.reason : best.score >= .30 || best.disputed || best.conflictingBody ? "ambiguous" : "insufficient",
      title, printedPage: working[j].printedPage,
      titleSource: workLabel?.source ?? working[j].titleSource,
      baselineTitle: verified ? baseLabel?.text ?? baseline[i].title : "",
      baselineTitleSource: verified ? baseLabel?.source ?? baseline[i].titleSource : undefined,
      baselinePrintedPage: verified ? baseline[i].printedPage : null };
  });
  const acceptedBySheet = new Map(working.map((sheet,j) => [sheet, matched[j].page === null ? undefined : baseline[matched[j].page!-1]] as const));
  const incompatible = (left: CircuitPdfSheetIdentity, right: CircuitPdfSheetIdentity) => {
    if (memory.conflictsWithArtwork(left, right)) return true;
    if (needsVoltageSenseProof(left, right)) return acceptedBySheet.get(right) !== left;
    // Similar or copied capacitor arrays can look identical on unrelated rails. The
    // independent native references and rail name take precedence over image similarity.
    if (isRailBankPair(circuitRailBank(left), circuitRailBank(right))) return true;
    if (internallyMislabelled(left) || internallyMislabelled(right) || hardConflict(left) || hardConflict(right) || contradictoryInstances(drawingInstances(left.tokens), drawingInstances(right.tokens))) return true;
    const leftKey = circuitSheetTitleKey(left.title), rightKey = circuitSheetTitleKey(right.title);
    if (titlesConflict(leftKey, rightKey)) return true;
    const leftField = left.titleAlternatives?.find(t => t.source === "field")?.text ?? (left.titleSource === "field" ? left.title : "");
    const rightField = right.titleAlternatives?.find(t => t.source === "field")?.text ?? (right.titleSource === "field" ? right.title : "");
    if (leftField && rightField && circuitSheetTitleKey(leftField) !== circuitSheetTitleKey(rightField)) return true;
    const identifiers = (sheet: CircuitPdfSheetIdentity) => sheet.tokens.filter(t =>
      circuitIdentifier(t) && !/^(?:NO_STUFF|NV_PN)$/.test(t));
    const l = new Set(identifiers(left)), r = identifiers(right);
    return l.size >= 2 && r.length >= 2 && r.every(t => !l.has(t));
  };
  const unread = new Set(badWork);
  return pairCircuitPdfSheetsByPosition(baseline, working, pairCircuitPdfSheetsInSequence(baseline, working, matchCircuitArtwork(baseline, working, matched, incompatible), incompatible), incompatible)
    .map((match, index) => !unread.has(index + 1) ? match : { ...match, captionWarning: match.page ? "比對版這一頁的文字讀了兩次都沒有讀出來，請看一下是不是同一頁" : undefined,
      ...(match.page ? {} : { reason: "unreadable" as const, readFailure: `比對版 PDF 第 ${index + 1} 頁的文字讀了兩次都沒有讀出來，其他頁照常配對。` }) });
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
export function resolveCircuitPagePairs(workingCount: number, baselineCount: number, auto: ReadonlyArray<number | null> | null, pins: readonly CircuitAlignPin[], pinScope: "page" | "range" = "range"): CircuitComparePage[] {
  const pinsByPage = new Map(pins.map(pin => [pin.from, [pin]]));
  const pairs = Array.from({ length: workingCount }, (_, i) => resolveCircuitComparePage(i + 1, baselineCount, auto, pinScope === "page" ? pinsByPage.get(i + 1) ?? [] : pins));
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
