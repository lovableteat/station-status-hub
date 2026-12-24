/**
 * Pair runner, the page side. Loaded by run.cjs in a headless browser from a small Vite server.
 *
 * It runs the product's own schematic PDF comparison on two local PDFs, the way the 「AI 比對新舊版」 window runs a whole
 * document (全部頁面比對 / 指定頁面 with 用 AI 複查 switched off): the pages are paired by the product's matcher, every pair
 * is compared by compareCircuitPdfPages, the cross-page pieces are built from all pages together, and each page gets the
 * report the product would store. Nothing of the reading or comparing is written here: every step is an import from
 * src/components/circuit-changes/. What this file adds is only measuring and output (JSON, pictures, a compact trace).
 *
 * Where the product does a step inside a React hook or component, the same pure functions are called here in the same
 * order; each such place is marked 「as in …」 with the file it mirrors.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { circuitPdfPageSize, openCircuitPdf, renderCircuitPdfPage } from "../../../src/components/circuit-changes/pdfRender";
import { circuitAlignOffsets, matchCircuitPdfSheets, pairIdenticalCircuitPdfSheets, resolveCircuitPagePairs, unpairedCircuitBaselinePages, type CircuitComparePage, type CircuitPdfSheetMatch } from "../../../src/components/circuit-changes/circuitPdfAlign";
import { readCircuitPdfRawSheetIdentities } from "../../../src/components/circuit-changes/circuitPdfSheetReader";
import { readCircuitPdfSheetImageEvidence, type CircuitPdfSheetImageEvidence } from "../../../src/components/circuit-changes/circuitPdfSheetImages";
import type { CircuitPdfSheetIdentity } from "../../../src/components/circuit-changes/circuitPdfSheetIdentity";
import { buildCircuitPdfAiBatchPages, isCircuitPageInRun, planCircuitPdfAiBatchRun, type CircuitPdfAiBatchPage } from "../../../src/components/circuit-changes/circuitPdfAiBatchReview";
import { compareCircuitPdfPages, readCircuitPageTexts } from "../../../src/components/circuit-changes/circuitPdfLocalDiffReader";
import {
  circuitPageNames, circuitRefdesWords, circuitSideIndexed, circuitTokenType, diffCircuitPageTexts, findCircuitCommonChanges, indexCircuitPageContents, isCircuitReferenceFinding,
  splitCircuitLabels, summarizeCircuitLocalDiff, type CircuitCommonChanges, type CircuitContentIndex, type CircuitLocalPageDiff, type CircuitLocalSummary,
} from "../../../src/components/circuit-changes/circuitPdfLocalDiff";
import { checkCircuitSheetLinks, circuitReadingProblems, compareCircuitLineNames, type CircuitPageNetlist } from "../../../src/components/circuit-changes/circuitPdfNetlist";
import { buildCircuitLocalReport, CIRCUIT_LOCAL_METHOD, circuitLocalReviewSettled, isCircuitReportIdentical, type CircuitPdfAiReviewReport } from "../../../src/components/circuit-changes/circuitPdfAiReview";
import { allCircuitReportFindings, describeCircuitAiPage } from "../../../src/components/circuit-changes/circuitPdfAiReport";
import { CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_SEVERITY, circuitFindingRule, circuitFindingSeverity, circuitNeedsFix, describeCircuitCheckRule } from "../../../src/components/circuit-changes/circuitCheckRules";
import { circuitMarkLook, circuitMarkTagWidth, placeCircuitMarkTags } from "../../../src/components/circuit-changes/circuitPdfMarkTags";
import { withinCircuitLimit } from "../../../src/components/circuit-changes/circuitPdfDeadline";
import { sayCircuitFailure } from "../../../src/components/circuit-changes/circuitPdfFailureWords";
import { projectPairEvidence } from "../../../src/components/circuit-changes/circuitPdfPairEvidence";
import { circuitPartTails, markCircuitPartNames } from "../../../src/components/circuit-changes/circuitPdfPartNames";

type Side = "base" | "work";
interface Box { x: number; y: number; width: number; height: number }
interface Doc { id: Side; name: string; pdf: PDFDocumentProxy; digest: string; pages: number }

/** As in CircuitPdfAiReviewDialog.tsx: how long one page may take to be read and compared. */
const PAGE_LIMIT = 90_000;
const USER = "pairs-rig";

const rig: {
  base: Doc | null; work: Doc | null; sameFile: boolean;
  matches: CircuitPdfSheetMatch[]; pairs: CircuitComparePage[];
  /** 本機比對 of each working page, in the order the pages were read (as localRef in the dialog). */
  local: Map<number, CircuitLocalPageDiff>;
  unreadable: Map<number, string>;
  compareMs: Map<number, number>;
  restored: Set<number>;
} = { base: null, work: null, sameFile: false, matches: [], pairs: [], local: new Map(), unreadable: new Map(), compareMs: new Map(), restored: new Set() };

const docs = () => { if (!rig.base || !rig.work) throw new Error("open() has not been called"); return { base: rig.base, work: rig.work }; };
const round = (value: number, digits = 4) => { const scale = 10 ** digits; return Math.round(value * scale) / scale; };
const boxList = (box: Box | null | undefined) => box ? [round(box.x), round(box.y), round(box.width), round(box.height)] : null;
/** Places as fractions of the page, five decimals (as buildCircuitPageDiagnostics writes them). */
const compactJson = (value: unknown) => JSON.stringify(value, (_key, entry) => typeof entry === "number" && !Number.isInteger(entry) ? Number(entry.toFixed(5)) : entry);

async function put(name: string, body: Blob | string) {
  const response = await fetch(`/__pairs/sink?name=${encodeURIComponent(name)}`, { method: "POST", body });
  if (!response.ok) throw new Error(`could not write ${name}: ${response.status}`);
}

/** As localPdfDigest in useCircuitPdfs.ts. */
async function digestOf(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** As openWithDigest in useCircuitPdfs.ts: each listed version is opened by itself, also when both are one file. */
async function openDoc(id: Side, url: string, name: string): Promise<Doc> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not read the ${id} PDF: ${response.status}`);
  const bytes = await response.arrayBuffer();
  const [pdf, digest] = await Promise.all([openCircuitPdf(bytes), digestOf(bytes).catch(() => "")]);
  return { id, name, pdf, digest, pages: pdf.numPages };
}

async function open(input: { baseUrl: string; workUrl: string; baseName: string; workName: string }) {
  const started = performance.now();
  rig.base = await openDoc("base", input.baseUrl, input.baseName);
  rig.work = await openDoc("work", input.workUrl, input.workName);
  rig.local = new Map(); rig.unreadable = new Map(); rig.compareMs = new Map(); rig.restored = new Set(); rig.matches = []; rig.pairs = [];
  const { base, work } = docs();
  rig.sameFile = Boolean(work.digest) && work.digest === base.digest && work.pages === base.pages;
  const pdfjs = await import("pdfjs-dist");
  return { basePages: base.pages, workPages: work.pages, sameFile: rig.sameFile, ms: Math.round(performance.now() - started),
    method: CIRCUIT_LOCAL_METHOD, rulesVersion: CIRCUIT_CHECK_RULES_VERSION, pdfjs: pdfjs.version, userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio };
}

/** As withArtwork in useCircuitPdfs.ts (not exported there). */
const withArtwork = (raw: CircuitPdfSheetIdentity[], images: CircuitPdfSheetImageEvidence[]) => ({ images, raw: raw.map((sheet, index) => {
  const page = images[index];
  const artwork = page?.page === index + 1 && page.state === "read" && page.images.length === 1 ? page.images[0].signature : undefined;
  return artwork ? { ...sheet, artwork } : sheet;
}) });
/** As sheetArtwork in useCircuitPdfs.ts, without its caches. */
async function sheetArtwork(pdf: PDFDocumentProxy, raw: CircuitPdfSheetIdentity[], signal: AbortSignal) {
  let images: CircuitPdfSheetImageEvidence[];
  try { images = await readCircuitPdfSheetImageEvidence(pdf, raw, signal); }
  catch { images = raw.map((_, index) => ({ page: index + 1, state: "unavailable" as const, images: [] })); }
  return withArtwork(raw, images);
}

/**
 * Page pairing, as the alignment effect of useCircuitPdfs.ts: the words of every sheet of both PDFs, the pictures of the
 * sparse sheets, then the matcher (or, for one file listed twice, every sheet with itself), and no pins set by hand.
 * Nothing is taken from the sheet cache of the browser: both PDFs are read from the start.
 */
async function pair() {
  const { base, work } = docs(), signal = new AbortController().signal, started = performance.now();
  const failed = { base: [] as number[], work: [] as number[] };
  const [baseText, workText] = rig.sameFile
    ? await readCircuitPdfRawSheetIdentities(work.pdf, signal, page => failed.work.push(page)).then(sheets => [sheets, sheets] as const)
    : await Promise.all([readCircuitPdfRawSheetIdentities(base.pdf, signal, page => failed.base.push(page)), readCircuitPdfRawSheetIdentities(work.pdf, signal, page => failed.work.push(page))]);
  const baseArt = await sheetArtwork(base.pdf, baseText, signal);
  const workArt = rig.sameFile ? baseArt : await sheetArtwork(work.pdf, workText, signal);
  const matches = rig.sameFile ? pairIdenticalCircuitPdfSheets(workArt.raw) : matchCircuitPdfSheets(baseArt.raw, workArt.raw);
  const autoOffsets = circuitAlignOffsets(matches.map(item => item.page));
  const pairs = resolveCircuitPagePairs(work.pages, base.pages, autoOffsets, [], "page");
  rig.matches = matches; rig.pairs = pairs;
  // Only for one file against itself: what the matcher would say if the two were not known to be one file.
  const matcher = rig.sameFile ? matchCircuitPdfSheets(baseArt.raw, workArt.raw).map((item, index) => ({ page: index + 1, to: item.page, reason: item.reason })).filter(item => item.to !== item.page) : null;
  const rows = pairs.map((pairing, index) => {
    const match = matches[index], view = projectPairEvidence(index + 1, pairing.page || null, match);
    return { workPage: index + 1, basePage: pairing.page || 0, source: pairing.source, conflict: Boolean(pairing.conflict), reason: match?.reason ?? "", reasonText: view.reasonText, status: view.statusText,
      title: match?.title ?? "", baselineTitle: match?.baselineTitle ?? "", printedPage: match?.printedPage ?? null, baselinePrintedPage: match?.baselinePrintedPage ?? null,
      candidate: match?.candidateDiagnostic ?? null, alternatives: match?.candidateAlternatives ?? [], captionWarning: match?.captionWarning ?? "", readFailure: match?.readFailure ?? "" };
  });
  return { rows, unpairedBase: unpairedCircuitBaselinePages(base.pages, pairs.map(item => item.page || null)), textReadFailed: failed, matcherSelfCheck: matcher,
    artwork: { base: baseArt.images.filter(item => item.state === "read").length, work: workArt.images.filter(item => item.state === "read").length }, ms: Math.round(performance.now() - started) };
}

/** As comparePageFor in useCircuitPdfs.ts. */
const officialPageFor = (workPage: number) => rig.pairs[workPage - 1]?.page || 0;
const pairKey = (basePage: number, workPage: number) => `w${String(workPage).padStart(3, "0")}-b${String(basePage).padStart(3, "0")}`;

// ---- trace: what the reader read on each drawing, compact ---------------------------------------------------------

function traceNetlist(netlist: CircuitPageNetlist) {
  const lineNames = new Map(netlist.names.map(entry => [entry.net, entry.names]));
  const lines = new Map<number, string[]>();
  for (const pin of netlist.pins) lines.set(pin.net, [...(lines.get(pin.net) ?? []), `${pin.ref}${pin.copy ? `#${pin.copy}` : ""}.${pin.pin}`]);
  return {
    page: netlist.page, roles: netlist.roles, stats: netlist.stats, readingProblems: circuitReadingProblems(netlist), picture: netlist.picture ?? 0,
    // Every part drawn with a Ref Des: [ref, own number when called by the other drawing's, copy, pins drawn, box].
    parts: (netlist.drawn ?? []).map(part => [part.ref, part.own ?? "", part.copy ?? 0, part.pins, boxList(part.box)]),
    // Body outlines of parts of three pins or more.
    bodies: (netlist.parts ?? []).map(part => [part.ref, part.own ?? "", boxList(part.box)]),
    // [ref, pin, line, x, y, flags]: g guessed number, a anchored, n a number stands near, x no-connect mark, cN copy N, =OWN the drawing's own number.
    pins: netlist.pins.map(pin => [pin.ref, pin.pin, pin.net, round(pin.box.x + pin.box.width / 2), round(pin.box.y + pin.box.height / 2),
      `${pin.guessed ? "g" : ""}${pin.anchored ? "a" : ""}${pin.numberNear ? "n" : ""}${pin.noConnect ? "x" : ""}${pin.copy ? `c${pin.copy}` : ""}${pin.own ? `=${pin.own}` : ""}`]),
    // Every line with pins on it: its number, the names printed on it, the pins it joins.
    lines: [...lines].sort((a, b) => a[0] - b[0]).map(([net, pins]) => ({ net, names: lineNames.get(net) ?? [], pins })),
    // Names printed on a line that joins no pin read.
    namedLinesWithoutPins: netlist.names.filter(entry => !lines.has(entry.net)).map(entry => ({ net: entry.net, names: entry.names })),
    roundPower: (netlist.roundPower ?? []).map(mark => ({ name: mark.name, box: boxList(mark.box) })),
    crossed: (netlist.crossed ?? []).map(entry => ({ ref: entry.ref, own: entry.own ?? "", box: boxList(entry.box) })),
    // What is printed at each part: its value and a not-fitted mark.
    facts: Object.entries(netlist.facts ?? {}).map(([ref, fact]) => ({ ref, value: fact.value?.text ?? "", valueKey: fact.value?.key ?? "", notFitted: fact.notFitted?.text ?? "" })),
    offPage: (netlist.offPage ?? []).map(entry => ({ name: entry.name, pages: entry.pages, box: boxList(entry.box) })),
    looseRefs: netlist.looseRefs ?? [], typeWords: netlist.typeWords ?? [], pinWords: (netlist.pinWords ?? []).length, partWords: (netlist.partWords ?? []).length,
  };
}

function traceOf(diff: CircuitLocalPageDiff, sizes: { base: { width: number; height: number }; work: { width: number; height: number } }) {
  const text = (item: { str: string; x: number; y: number } | undefined) => item ? [item.str, round(item.x), round(item.y)] : null;
  const one = diff.oneSide;
  const netlists = { base: diff.netlists?.base ?? (one?.side === "base" ? one.netlist : undefined), work: diff.netlists?.work ?? (one?.side === "work" ? one.netlist : undefined) };
  return {
    kind: "pairs-rig-trace", pages: diff.pages, sizes,
    page: { textComparable: diff.textComparable, words: diff.words ?? null, pictures: diff.pictures ?? null, graphicsComparable: diff.graphicsComparable, sizeChanged: diff.sizeChanged, redrawn: diff.redrawn ?? "",
      fullPaint: diff.fullPaint ?? null, titleBlock: { base: boxList(diff.titleBlock?.base), work: boxList(diff.titleBlock?.work) }, readFailed: Boolean(diff.readFailed), oneSide: one?.side ?? "" },
    renumbered: diff.renumbered ?? [],
    sides: { base: netlists.base ? traceNetlist(netlists.base) : null, work: netlists.work ? traceNetlist(netlists.work) : null },
    textChanges: diff.textChanges.map(change => ({ kind: change.kind, before: text(change.before), after: text(change.after), ...(change.checkPlacement ? { checkPlacement: change.checkPlacement } : {}) })),
    regions: diff.regions.map(region => ({ box: boxList(region.box), baseBox: boxList(region.baseBox), base: region.base, work: region.work, ...(region.faint ? { faint: true } : {}), ...(region.unregistered ? { unregistered: true } : {}), ...(region.paintOnly ? { paintOnly: true } : {}), ...(region.kind ? { kind: region.kind } : {}) })),
    valueChanges: (diff.valueChanges ?? []).map(change => ({ ...change, baseItem: text(change.baseItem), workItem: text(change.workItem) })),
    valueLeftovers: { base: (diff.valueLeftovers?.base ?? []).map(entry => [entry.key, ...(text(entry.item) ?? [])]), work: (diff.valueLeftovers?.work ?? []).map(entry => [entry.key, ...(text(entry.item) ?? [])]) },
    valueCounts: (diff.valueCounts ?? []).map(change => ({ side: change.side, token: change.token, count: change.count })),
    contentChanges: (diff.contentChanges ?? []).map(change => ({ side: change.side, token: change.token, type: change.type, count: change.count, at: text(change.item), ...(change.frame ? { frame: true } : {}), ...(change.alias ? { alias: change.alias } : {}), ...(change.value ? { value: true } : {}) })),
    pinComparison: diff.pins ? { compared: diff.pins.compared, onlyBase: diff.pins.onlyBase, onlyWork: diff.pins.onlyWork, differences: diff.pins.differences, pairs: diff.pins.pairs,
      noConnect: diff.pins.noConnect ?? [], polar: diff.pins.polar ?? null, duplicates: diff.pins.duplicates ?? null } : null,
  };
}

async function writeTrace(workPage: number) {
  const diff = rig.local.get(workPage), { base, work } = docs();
  if (!diff?.pages) return false;
  const sizes = { base: await circuitPdfPageSize(base.pdf, diff.pages.base), work: await circuitPdfPageSize(work.pdf, diff.pages.work) };
  await put(`${pairKey(diff.pages.base, workPage)}/trace.json`, compactJson(traceOf(diff, sizes)));
  return true;
}

// ---- one page pair --------------------------------------------------------------------------------------------------

/** 本機比對 of one working page with its reference page, as the loop over `todo` in analyseBatch. */
async function compare(input: { workPage: number; trace: boolean; cache: boolean }) {
  const { base, work } = docs(), basePage = officialPageFor(input.workPage), signal = new AbortController().signal;
  if (!basePage) throw new Error(`working page ${input.workPage} has no reference page`);
  const started = performance.now();
  try {
    const diff = await withinCircuitLimit(compareCircuitPdfPages({ pdf: base.pdf, page: basePage }, { pdf: work.pdf, page: input.workPage }, signal), PAGE_LIMIT, () => new Error(`等了 ${PAGE_LIMIT / 1000} 秒還沒有讀完這一頁`), signal);
    const ms = Math.round(performance.now() - started);
    // Written before anything summarises the page: a summary notes on the diff what it left out.
    if (input.cache) await put(`cache/diff-${pairKey(basePage, input.workPage)}.json`, JSON.stringify({ ms, diff }));
    rig.local.set(input.workPage, diff); rig.compareMs.set(input.workPage, ms);
    if (input.trace) await writeTrace(input.workPage);
    return { ok: true, ms, basePage };
  } catch (failure) {
    const ms = Math.round(performance.now() - started);
    rig.unreadable.set(input.workPage, sayCircuitFailure(`比對版第 ${input.workPage} 頁在這台電腦上沒有讀出來`, failure, { again: "" }));
    rig.compareMs.set(input.workPage, ms);
    return { ok: false, ms, basePage, error: String((failure as Error)?.stack ?? failure) };
  }
}

/** A page compared by an earlier run of this tool that was interrupted: its reading is taken back as it was written. */
async function restore(input: { workPage: number; json: string; trace: boolean }) {
  const kept = JSON.parse(input.json) as { ms: number; diff: CircuitLocalPageDiff };
  rig.local.set(input.workPage, kept.diff); rig.compareMs.set(input.workPage, kept.ms); rig.restored.add(input.workPage);
  if (input.trace) await writeTrace(input.workPage);
  return { ok: true, ms: kept.ms, basePage: officialPageFor(input.workPage) };
}

// ---- the whole document ---------------------------------------------------------------------------------------------

/** The kind of a finding: its title with every name and number replaced, so findings of one kind count together. */
function titleShape(title: string) {
  return title
    .replace(/「[^」]*」/g, "「…」")
    .replace(/[A-Za-z0-9_#+\-./~^$*=%Ωµ±]+/g, token => {
      if (/^[+-]?\d+(?:[.,]\d+)?%?$/.test(token)) return "<n>";
      const type = circuitTokenType(token);
      if (type === "refdes") return "<位號>";
      if (type === "net") return "<線名>";
      return /\d/.test(token) || /^[A-Z_#]{2,}$/.test(token) ? "<字>" : token;
    })
    .replace(/(<位號>|<線名>|<字>|<n>)(?:\s*[、,，／/]\s*(?:<位號>|<線名>|<字>|<n>))+/g, "$1…")
    .replace(/\s+/g, " ").trim();
}

function findingRows(report: CircuitPdfAiReviewReport) {
  return allCircuitReportFindings(report).map((finding, index) => {
    const severity = circuitFindingSeverity(finding, report), rule = circuitFindingRule(finding);
    return { n: index + 1, id: finding.id, listed: index < report.findings.length, title: finding.title, shape: titleShape(finding.title), rule, ruleName: describeCircuitCheckRule(rule),
      severity, severityLabel: CIRCUIT_SEVERITY[severity].label, needsFix: circuitNeedsFix(severity, finding), reference: isCircuitReferenceFinding(finding), tag: circuitMarkLook(finding, report).tag,
      category: finding.category, priority: finding.priority, certainty: finding.certainty ?? "", location: finding.location, officialEvidence: finding.officialEvidence, workingEvidence: finding.workingEvidence,
      suggestion: finding.suggestion, officialBox: finding.officialBox ?? null, workingBox: finding.workingBox ?? null };
  });
}

/**
 * Everything after the pages are read, as analyseBatch does it with 用 AI 複查 off: what all pages say together (changes
 * on every sheet, line names, where every name is, off-page links), then every page's summary and stored report, and the
 * result the overview shows for it. `selected`: a run of chosen pages (指定頁面); absent: 全部頁面比對.
 */
async function finish(input: { selected?: number[] }) {
  const { base, work } = docs(), signal = new AbortController().signal, started = performance.now();
  const officialCount = base.pages, workingCount = work.pages;
  const fullPlan = buildCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor);
  const pages: CircuitPdfAiBatchPage[] = planCircuitPdfAiBatchRun([], fullPlan, input.selected);
  const diffs = [...rig.local.values()];
  const common: CircuitCommonChanges | null = diffs.length >= 4 ? findCircuitCommonChanges(diffs.map(diff => diff.textChanges)) : null;
  const names = compareCircuitLineNames(diffs);
  const index = indexCircuitPageContents(diffs), read = { base: new Set<number>(), work: new Set<number>() };
  for (const diff of diffs) for (const side of ["base", "work"] as const) if (circuitSideIndexed(diff, side)) read[side].add(diff.pages![side]);
  const alone = { base: unpairedCircuitBaselinePages(officialCount, fullPlan.map(page => page.officialPage)), work: fullPlan.filter(page => page.officialPage === null).map(page => page.workingPage) };
  const aloneRead = { base: [] as number[], work: [] as number[] };
  if (diffs.length >= fullPlan.filter(page => page.officialPage !== null).length) {
    for (const side of ["base", "work"] as const) for (const page of alone[side].slice(0, 60)) {
      try {
        const texts = await withinCircuitLimit(readCircuitPageTexts({ pdf: (side === "base" ? base : work).pdf, page }, signal), 20_000, () => new Error("page did not answer"), signal);
        if (!texts.length) continue;
        for (const name of circuitPageNames(texts)) (index[side] as Map<string, number[]>).set(name, [...(index[side].get(name) ?? []), page]);
        read[side].add(page); aloneRead[side].push(page);
      } catch { /* as in the dialog: a sheet that cannot be read is left out of the index */ }
    }
  }
  const partial = { base: read.base.size < officialCount, work: read.work.size < workingCount };
  const cross: CircuitContentIndex = { ...index, names, links: checkCircuitSheetLinks(diffs, names), partial };
  const crossMs = Math.round(performance.now() - started);

  const rows = [];
  for (const page of pages) {
    const match = rig.matches[page.workingPage - 1], pairing = rig.pairs[page.workingPage - 1];
    const pairedBy = { source: pairing?.source ?? "", reason: match?.reason ?? "", reasonText: projectPairEvidence(page.workingPage, page.officialPage, match).reasonText, title: match?.title ?? "", baselineTitle: match?.baselineTitle ?? "",
      printedPage: match?.printedPage ?? null, baselinePrintedPage: match?.baselinePrintedPage ?? null, captionWarning: match?.captionWarning ?? "", candidate: match?.candidateDiagnostic ?? null };
    if (page.officialPage === null || !isCircuitPageInRun(page)) {
      const view = describeCircuitAiPage({ workingPage: page.workingPage, officialPage: page.officialPage });
      rows.push({ basePage: page.officialPage, workPage: page.workingPage, inRun: isCircuitPageInRun(page) && page.officialPage !== null, pairedBy, result: view.label, outcome: view.outcome, action: view.action });
      continue;
    }
    const diff = rig.local.get(page.workingPage), ms = rig.compareMs.get(page.workingPage) ?? 0, fromCache = rig.restored.has(page.workingPage);
    const reportStarted = performance.now();
    let report: CircuitPdfAiReviewReport | undefined, summary: CircuitLocalSummary | undefined, settled = false, error = "", failureKind = "";
    if (!diff) { failureKind = "no-ai"; error = rig.unreadable.get(page.workingPage) ?? "這一頁在這台電腦上讀不出來，所以還沒有比。"; }
    else try {
      summary = summarizeCircuitLocalDiff(diff, common, 40, cross);
      settled = circuitLocalReviewSettled(diff, summary);
      report = buildCircuitLocalReport({ official: { id: base.id, name: base.name, page: page.officialPage }, working: { id: work.id, name: work.name, page: page.workingPage }, userName: USER, diff, common, cross });
    } catch (failure) { report = undefined; failureKind = "local-report"; error = sayCircuitFailure("這一頁讀到了，但結果沒有整理出來", failure, { again: "再比一次這一頁" }) + ` [${String((failure as Error)?.stack ?? failure).slice(0, 600)}]`; }
    const view = describeCircuitAiPage({ workingPage: page.workingPage, officialPage: page.officialPage, report, ...(error ? { error, failureKind } : {}) });
    const one = diff?.oneSide, failed = ["這一頁的圖讀不出來"];
    const readingProblems = !diff ? null : diff.readFailed ? { base: one?.side === "base" ? circuitReadingProblems(one.netlist) : failed, work: one?.side === "work" ? circuitReadingProblems(one.netlist) : failed }
      : diff.netlists ? { base: circuitReadingProblems(diff.netlists.base), work: circuitReadingProblems(diff.netlists.work) } : null;
    const stats = (side: Side) => diff?.netlists?.[side]?.stats ?? (one?.side === side ? one.netlist.stats : null);
    rows.push({
      basePage: page.officialPage, workPage: page.workingPage, inRun: true, pairedBy,
      result: page.officialPage !== null && !report && error ? `比對失敗（${view.action}）` : view.label, outcome: view.outcome, action: view.action, top: view.top, fix: view.fix, poor: view.poor,
      identical: report ? isCircuitReportIdentical(report) : false, passed: report?.local?.passed === true, localIdentical: report?.local?.identical ?? false,
      wouldAskAi: Boolean(report) && !settled, error, failureKind,
      counts: { severity: view.counts, local: summary ? summary.counts : null, listed: report?.findings.length ?? 0, additional: report?.additionalLocalFindings?.length ?? 0, omitted: summary?.omitted ?? 0, common: summary?.common ?? 0, own: summary?.own ?? 0 },
      hidden: summary?.hidden ?? 0, leftOut: diff?.leftOut ?? 0,
      page: diff ? { textComparable: diff.textComparable, words: diff.words ?? null, graphicsComparable: diff.graphicsComparable, sizeChanged: diff.sizeChanged, redrawn: diff.redrawn ?? "", fullPaint: diff.fullPaint?.state ?? "", nudged: diff.fullPaint?.nudged ?? "",
        pictures: diff.pictures ?? null, picture: summary?.picture ?? "", wiringUnread: Boolean(summary?.wiringUnread), renumbered: diff.renumbered?.length ?? 0, textChanges: diff.textChanges.length, regions: diff.regions.length,
        pinsCompared: diff.pins?.compared ?? null, pinDifferences: diff.pins?.differences.length ?? null, stats: { base: stats("base"), work: stats("work") } } : null,
      readingProblems, summaryText: report?.summary ?? "", checks: report?.checks ?? [],
      findings: report ? findingRows(report) : [],
      // What the summary held when no report could be made of it (the page then shows as failed and lists nothing).
      summaryCounts: summary ? { listed: summary.findings.length, additional: summary.additionalFindings.length, omitted: summary.omitted } : null,
      notStored: !report && summary ? [...summary.findings, ...summary.additionalFindings].map((finding, index) => ({ n: index + 1, title: finding.title, shape: titleShape(finding.title), rule: circuitFindingRule(finding),
        reference: isCircuitReferenceFinding(finding), category: finding.category, priority: finding.priority, location: finding.location, officialEvidence: finding.officialEvidence, workingEvidence: finding.workingEvidence,
        officialBox: finding.officialBox ?? null, workingBox: finding.workingBox ?? null })) : [],
      ms, reportMs: Math.round(performance.now() - reportStarted), fromCache,
    });
  }
  return {
    pairs: rows.filter(row => row.inRun), notInRun: rows.filter(row => !row.inRun && row.basePage !== null).map(row => row.workPage),
    unpairedBasePages: alone.base, unpairedWorkPages: rows.filter(row => row.basePage === null),
    cross: { pagesRead: diffs.length, commonChanges: common ? { pages: common.pages, spots: common.spots.size, examples: common.examples } : null,
      lineNames: { renamedBase: Object.keys(names.renamed.base).length, renamedWork: Object.keys(names.renamed.work).length, conflicts: Object.keys(names.conflicts).length, unverified: Object.keys(names.unverified).length },
      sheetLinks: (cross.links ?? []).length, duplicates: { base: index.duplicates?.base.length ?? 0, work: index.duplicates?.work.length ?? 0 }, board: Boolean(index.board), unnumbered: index.unnumbered ?? null,
      partial, unpairedRead: aloneRead, ms: crossMs },
  };
}

// ---- pictures -------------------------------------------------------------------------------------------------------

interface ShotFinding { n: number; id: string; tag: string; severity: string; needsFix: boolean; officialBox: Box | null; workingBox: Box | null }
const OVERLAY_WIDTH = 2200, BIG_WIDTH = 8800, BIG_PIXELS = 58_000_000, CROP_MAX = 1800, CAPTION = 34;
const RED = "#e11d48", GREY = "#64748b", AMBER = "#d97706";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The page drawn by the product's own renderer (notes typed onto the PDF included), large enough to cut every crop from. */
async function renderBig(doc: Doc, pageNumber: number) {
  const size = await circuitPdfPageSize(doc.pdf, pageNumber);
  let scale = Math.min(BIG_WIDTH / size.width, Math.sqrt(BIG_PIXELS / (size.width * size.height)));
  let last: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const canvas = document.createElement("canvas");
    try {
      const drawn = await renderCircuitPdfPage(doc.pdf, pageNumber, canvas, scale, undefined, BIG_PIXELS * 1.02);
      if (drawn && canvas.width > 1) return { canvas, size };
    } catch (failure) { last = failure; }
    canvas.width = canvas.height = 0; scale *= 0.7;
  }
  throw new Error(`page ${pageNumber} of the ${doc.id} PDF could not be drawn: ${String(last)}`);
}

/** Every word pdf.js gives for the page, placed by its own numbers (not through the product's reader). */
async function rawWords(doc: Doc, pageNumber: number) {
  const page = await doc.pdf.getPage(pageNumber), viewport = page.getViewport({ scale: 1 }), content = await page.getTextContent();
  const words: Array<{ s: string; x: number; y: number; w: number; h: number }> = [];
  for (const item of content.items) {
    if (!("str" in item) || !item.str.trim()) continue;
    const [a, b, c, d, e, f] = item.transform as number[];
    const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1;
    const run = [a / along * item.width, b / along * item.width], rise = [c / up * item.height, d / up * item.height];
    const corners = [[e, f], [e + run[0], f + run[1]], [e + rise[0], f + rise[1]], [e + run[0] + rise[0], f + run[1] + rise[1]]].map(([x, y]) => viewport.convertToViewportPoint(x, y));
    const xs = corners.map(point => point[0] / viewport.width), ys = corners.map(point => point[1] / viewport.height);
    const left = Math.min(...xs), top = Math.min(...ys);
    words.push({ s: item.str, x: round(left, 5), y: round(top, 5), w: round(Math.max(...xs) - left, 5), h: round(Math.max(...ys) - top, 5) });
  }
  return words;
}

/**
 * How far the checked drawing's words sit from the reference's, as compareCircuitPdfPages works it out before it lays the
 * drawings over each other (the same functions in the same order; the product does not hand the number out). A shift past
 * 8 % of the page is not used there either.
 */
async function textShift(basePage: number, workPage: number) {
  const { base, work } = docs();
  const [basePrinted, workPrinted] = await Promise.all([readCircuitPageTexts({ pdf: base.pdf, page: basePage }), readCircuitPageTexts({ pdf: work.pdf, page: workPage })]);
  const partTails = new Set([...circuitPartTails(basePrinted), ...circuitPartTails(workPrinted)]);
  const named = (items: typeof basePrinted) => partTails.size ? items.map(item => ({ ...item, str: markCircuitPartNames(item.str, partTails) })) : items;
  const baseRead = named(basePrinted), workRead = named(workPrinted);
  const baseTexts = splitCircuitLabels(baseRead, circuitRefdesWords(workRead)), workTexts = splitCircuitLabels(workRead, circuitRefdesWords(baseRead));
  if (!baseTexts.length || !workTexts.length) return { dx: 0, dy: 0, used: false };
  const { shift } = diffCircuitPageTexts(baseTexts, workTexts);
  return { dx: round(shift.dx, 5), dy: round(shift.dy, 5), used: Math.abs(shift.dx) <= 0.08 && Math.abs(shift.dy) <= 0.08 && Boolean(shift.dx || shift.dy) };
}

/** The place around a box: a margin of two box sizes, at least 8 % and at most 12 % of the page width, kept inside the page. */
function regionAround(box: Box, size: { width: number; height: number }): Box {
  const aspect = size.width / size.height;
  const marginX = clamp(2 * box.width, 0.08, 0.12), marginY = clamp(2 * box.height / aspect, 0.08, 0.12) * aspect;
  const width = Math.min(1, box.width + 2 * marginX), height = Math.min(1, box.height + 2 * marginY);
  return { x: clamp(box.x + box.width / 2 - width / 2, 0, 1 - width), y: clamp(box.y + box.height / 2 - height / 2, 0, 1 - height), width, height };
}

const pngOf = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("the picture could not be made")), "image/png"));

/** The whole page with every finding's box and number, drawn as circuitPdfMarks.css draws them on the review drawing. */
async function drawOverlay(big: HTMLCanvasElement, size: { width: number; height: number }, side: Side, findings: readonly ShotFinding[]) {
  const canvas = document.createElement("canvas");
  canvas.width = OVERLAY_WIDTH; canvas.height = Math.round(OVERLAY_WIDTH * size.height / size.width);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
  context.drawImage(big, 0, 0, canvas.width, canvas.height);
  // The review draws the page 1600 CSS pixels along its longer edge; boxes and tags are sized in those pixels.
  const cssScale = 1600 / Math.max(size.width, size.height), cssWidth = size.width * cssScale, cssHeight = size.height * cssScale, k = canvas.width / cssWidth;
  const marks = findings.flatMap(finding => { const rect = side === "base" ? finding.officialBox : finding.workingBox; return rect ? [{ id: finding.id, rect, tag: finding.tag, finding }] : []; });
  const offsets = placeCircuitMarkTags(marks, cssWidth, cssHeight);
  for (const mark of marks) {
    const { rect, finding } = mark, colour = finding.needsFix ? RED : GREY;
    const width = Math.max(rect.width * cssWidth + 8, 18) * k, height = Math.max(rect.height * cssHeight + 8, 18) * k;
    const left = (rect.x + rect.width / 2) * canvas.width - width / 2, top = (rect.y + rect.height / 2) * canvas.height - height / 2;
    const line = (finding.severity === "critical" ? 3 : finding.severity === "reference" && !finding.needsFix ? 1.5 : 2) * k;
    context.setLineDash([]); context.lineWidth = line + 3 * k; context.strokeStyle = "#ffffffd9"; context.strokeRect(left, top, width, height);
    context.setLineDash(!finding.needsFix && (finding.severity === "judge" || finding.severity === "reference") ? [6 * k, 4 * k] : []);
    context.lineWidth = line; context.strokeStyle = colour; context.strokeRect(left, top, width, height);
    if (finding.needsFix) { context.fillStyle = "#e11d4814"; context.fillRect(left, top, width, height); }
  }
  context.setLineDash([]);
  for (const mark of marks) {
    const { rect, finding } = mark, offset = offsets.get(mark.id) ?? { dx: 0, dy: 0 };
    const width = circuitMarkTagWidth(mark.tag) * k, height = 18 * k;
    const left = (rect.x * cssWidth - 5 + offset.dx) * k, top = (rect.y * cssHeight - 6 - 18 + offset.dy) * k;
    context.fillStyle = finding.needsFix ? RED : GREY; context.fillRect(left, top, width, height);
    context.fillStyle = "#fff"; context.font = `bold ${12 * k}px sans-serif`; context.textBaseline = "middle"; context.textAlign = "center";
    context.fillText(mark.tag, left + width / 2, top + height / 2 + k);
  }
  const blob = await pngOf(canvas);
  canvas.width = canvas.height = 0;
  return blob;
}

/** One finding's place cut from the large drawing, its box outlined, with a line of words above saying what it shows. */
async function drawCrop(big: HTMLCanvasElement, region: Box, box: Box, own: boolean, colour: string, caption: string) {
  const sx = Math.round(region.x * big.width), sy = Math.round(region.y * big.height), sw = Math.max(1, Math.round(region.width * big.width)), sh = Math.max(1, Math.round(region.height * big.height));
  const scale = Math.min(1, CROP_MAX / sw), width = Math.round(sw * scale), height = Math.round(sh * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height + CAPTION;
  const context = canvas.getContext("2d")!;
  context.fillStyle = own ? "#f1f5f9" : "#fef3c7"; context.fillRect(0, 0, width, CAPTION);
  context.fillStyle = "#111827"; context.font = "bold 20px sans-serif"; context.textBaseline = "middle"; context.fillText(caption, 8, CAPTION / 2 + 1, width - 16);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
  context.drawImage(big, sx, sy, sw, sh, 0, CAPTION, width, height);
  const left = (box.x - region.x) / region.width * width, top = CAPTION + (box.y - region.y) / region.height * height, w = box.width / region.width * width, h = box.height / region.height * height;
  context.lineWidth = 6; context.strokeStyle = "#ffffffcc"; context.setLineDash([]); context.strokeRect(left - 3, top - 3, w + 6, h + 6);
  context.lineWidth = 3; context.strokeStyle = own ? colour : AMBER; context.setLineDash(own ? [] : [10, 7]); context.strokeRect(left - 3, top - 3, w + 6, h + 6);
  const blob = await pngOf(canvas);
  canvas.width = canvas.height = 0;
  return { blob, width, height: height + CAPTION };
}

/**
 * The pictures and the printed words of one page pair: an overlay of each whole page, and per finding the place on both
 * drawings. A finding boxed on one drawing only is cut at the same place of the other (moved by the text shift when the
 * comparison used one), and that picture says it has no box of its own.
 */
async function shots(input: { basePage: number; workPage: number; findings: ShotFinding[] }) {
  const { base, work } = docs(), started = performance.now(), dir = pairKey(input.basePage, input.workPage);
  const shift = await textShift(input.basePage, input.workPage);
  const moved = (box: Box, towards: Side): Box => !shift.used ? box : towards === "work" ? { ...box, x: box.x + shift.dx, y: box.y + shift.dy } : { ...box, x: box.x - shift.dx, y: box.y - shift.dy };
  const inPage = (box: Box): Box => { const x = clamp(box.x, 0, 1), y = clamp(box.y, 0, 1); return { x, y, width: clamp(box.x + box.width, x, 1) - x, height: clamp(box.y + box.height, y, 1) - y }; };
  const near: Array<Record<string, unknown>> = input.findings.map(finding => ({ n: finding.n, id: finding.id }));
  let files = 0;
  for (const side of ["base", "work"] as const) {
    const doc = side === "base" ? base : work, pageNumber = side === "base" ? input.basePage : input.workPage;
    const [{ canvas: big, size }, words] = [await renderBig(doc, pageNumber), await rawWords(doc, pageNumber)];
    try {
      await put(`${dir}/overlay-${side}.png`, await drawOverlay(big, size, side, input.findings)); files++;
      for (const [index, finding] of input.findings.entries()) {
        const own = side === "base" ? finding.officialBox : finding.workingBox, other = side === "base" ? finding.workingBox : finding.officialBox;
        const box = own ?? (other ? inPage(moved(other, side)) : null);
        if (!box) { near[index][side] = { box: null, own: false, region: null, words: [] }; continue; }
        const region = regionAround(box, size);
        const caption = `${finding.tag} ${side} p${pageNumber}${own ? "" : `  NO BOX ON THIS SIDE - same place as the other drawing${shift.used ? `, moved by the text shift (${shift.dx}, ${shift.dy})` : ""}`}`;
        const picture = await drawCrop(big, region, box, Boolean(own), finding.needsFix ? RED : GREY, caption);
        await put(`${dir}/f${finding.n}-${side}.png`, picture.blob); files++;
        const inside = (word: { x: number; y: number; w: number; h: number }, area: Box, edge: number) => { const cx = word.x + word.w / 2, cy = word.y + word.h / 2; return cx >= area.x - edge && cx <= area.x + area.width + edge && cy >= area.y - edge && cy <= area.y + area.height + edge; };
        near[index][side] = { page: pageNumber, box: boxList(box), own: Boolean(own), region: boxList(region), picture: { file: `f${finding.n}-${side}.png`, width: picture.width, height: picture.height },
          // Every word printed in the picture: s, x, y (top left, fractions of the page), in: its middle lies inside the box.
          words: words.filter(word => inside(word, region, 0)).map(word => ({ s: word.s, x: word.x, y: word.y, in: inside(word, box, 0.002) })) };
      }
    } finally { big.width = big.height = 0; }
  }
  await put(`${dir}/near.json`, compactJson({ kind: "pairs-rig-near", basePage: input.basePage, workPage: input.workPage, textShift: shift, findings: near }));
  return { files: files + 1, ms: Math.round(performance.now() - started), textShift: shift };
}

const api = { open, pair, compare, restore, finish, shots };
declare global { interface Window { pairsRig: typeof api } }
window.pairsRig = api;
