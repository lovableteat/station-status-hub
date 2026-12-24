/**
 * Mutation benchmark, the page side. Loaded by run.cjs in a headless browser from a small Vite server.
 *
 * A real page is compared with a copy of itself in which exactly one thing was changed on purpose (inject.ts makes the
 * copy, targets.ts chooses the change and writes down the truth). Everything that compares and reports is the product's
 * own: compareCircuitPdfPages for the page pair, then what all pages of the document say together and each page's stored
 * report, in the order the 「AI 比對新舊版」 window does it for 全部頁面比對 with 用 AI 複查 switched off (the same calls,
 * in the same order, as CircuitPdfAiReviewDialog.tsx analyseBatch; that function lives in a component and cannot be
 * imported). What the product then lists that it did not list for the unchanged document is the outcome of the change.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openCircuitPdf } from "../../../src/components/circuit-changes/pdfRender";
import { compareCircuitPdfPages } from "../../../src/components/circuit-changes/circuitPdfLocalDiffReader";
import { circuitSideIndexed, circuitTokenType, findCircuitCommonChanges, indexCircuitPageContents, isCircuitReferenceFinding, summarizeCircuitLocalDiff, type CircuitCommonChanges, type CircuitContentIndex, type CircuitLocalPageDiff } from "../../../src/components/circuit-changes/circuitPdfLocalDiff";
import { checkCircuitSheetLinks, circuitReadingProblems, compareCircuitLineNames } from "../../../src/components/circuit-changes/circuitPdfNetlist";
import { buildCircuitLocalReport, CIRCUIT_LOCAL_METHOD, isCircuitReportIdentical, type CircuitPdfAiReviewReport } from "../../../src/components/circuit-changes/circuitPdfAiReview";
import { allCircuitReportFindings, describeCircuitAiPage } from "../../../src/components/circuit-changes/circuitPdfAiReport";
import { CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_SEVERITY, circuitFindingRule, circuitFindingSeverity, circuitNeedsFix, describeCircuitCheckRule } from "../../../src/components/circuit-changes/circuitCheckRules";
import { withinCircuitLimit } from "../../../src/components/circuit-changes/circuitPdfDeadline";
import { plainCircuitNames } from "../../../src/components/circuit-changes/circuitPdfPartNames";
import { buildInjection, mutatedPdf, passThrough, scanPage, unionBox, type Box, type RawPage } from "./inject";
import { planPage, type DocContext, type Kind, type PlannedMutation } from "./targets";

/** As in CircuitPdfAiReviewDialog.tsx: how long one page may take to be read and compared. */
const PAGE_LIMIT = 90_000;
const USER = "mutation-rig";

interface FindingRow {
  page: number; n: number; listed: boolean; title: string; rule: string; ruleName: string; severity: string; severityLabel: string; needsFix: boolean; reference: boolean;
  category: string; priority: string; certainty: string; location: string; officialEvidence: string; workingEvidence: string; suggestion: string; officialBox: Box | null; workingBox: Box | null;
}
interface PageRow {
  page: number; label: string; outcome: string; action: string; fix: boolean; identical: boolean; passed: boolean; hidden: number; listed: number; additional: number; error: string;
  findings: FindingRow[];
}
interface Doc {
  id: string; name: string; base: PDFDocumentProxy; work: PDFDocumentProxy; pages: number;
  diffs: Array<CircuitLocalPageDiff | null>; rows: PageRow[]; keys: Array<Set<string>>; context: DocContext | null; raws: Map<number, Promise<RawPage>>; baseline: Promise<BaselinePage[]> | null;
}
interface BaselinePage { page: number; ms: number; error: string; label: string; findings: number; needsFix: number; parts: number; pins: number; texts: number; segments: number; pinsCompared: number | null; problems: { base: string[]; work: string[] } | null; redrawn: string }

const docs = new Map<string, Doc>();
const docOf = (id: string) => { const doc = docs.get(id); if (!doc) throw new Error(`document ${id} is not open`); return doc; };
const round = (value: number, digits = 5) => { const scale = 10 ** digits; return Math.round(value * scale) / scale; };
const roundBox = (box: Box | null | undefined): Box | null => box ? { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) } : null;

async function put(name: string, body: Blob | string) {
  const response = await fetch(`/__mut/sink?name=${encodeURIComponent(name)}`, { method: "POST", body });
  if (!response.ok) throw new Error(`could not write ${name}: ${response.status}`);
}

/** Each drawing is opened by itself, as the window opens two listed versions (also when both are one file). */
async function open(input: { docs: Array<{ id: string; url: string; name: string }> }) {
  const opened = [];
  for (const entry of input.docs) {
    if (docs.has(entry.id)) { opened.push({ id: entry.id, pages: docOf(entry.id).pages }); continue; }
    const response = await fetch(entry.url);
    if (!response.ok) throw new Error(`could not read the PDF of ${entry.id}: ${response.status}`);
    const bytes = await response.arrayBuffer();
    const base = await openCircuitPdf(bytes), work = await openCircuitPdf(bytes);
    docs.set(entry.id, { id: entry.id, name: entry.name, base, work, pages: base.numPages, diffs: [], rows: [], keys: [], context: null, raws: new Map(), baseline: null });
    opened.push({ id: entry.id, pages: base.numPages });
  }
  const pdfjs = await import("pdfjs-dist");
  return { docs: opened, method: CIRCUIT_LOCAL_METHOD, rulesVersion: CIRCUIT_CHECK_RULES_VERSION, pdfjs: pdfjs.version, userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio };
}

const comparePage = (doc: Doc, page: number, work: PDFDocumentProxy) => {
  const signal = new AbortController().signal;
  return withinCircuitLimit(compareCircuitPdfPages({ pdf: doc.base, page }, { pdf: work, page }, signal), PAGE_LIMIT, () => new Error(`等了 ${PAGE_LIMIT / 1000} 秒還沒有讀完這一頁`), signal);
};

function findingRows(page: number, report: CircuitPdfAiReviewReport): FindingRow[] {
  return allCircuitReportFindings(report).map((finding, index) => {
    const severity = circuitFindingSeverity(finding, report), rule = circuitFindingRule(finding);
    return { page, n: index + 1, listed: index < report.findings.length, title: finding.title, rule, ruleName: describeCircuitCheckRule(rule), severity, severityLabel: CIRCUIT_SEVERITY[severity].label,
      needsFix: circuitNeedsFix(severity, finding), reference: isCircuitReferenceFinding(finding), category: finding.category, priority: finding.priority, certainty: finding.certainty ?? "", location: finding.location,
      officialEvidence: finding.officialEvidence, workingEvidence: finding.workingEvidence, suggestion: finding.suggestion, officialBox: roundBox(finding.officialBox), workingBox: roundBox(finding.workingBox) };
  });
}
const findingKey = (finding: FindingRow) => `${finding.title}|${JSON.stringify(finding.officialBox)}|${JSON.stringify(finding.workingBox)}|${finding.location}`;

/**
 * Everything after the pages are read, as analyseBatch does it for a whole document with 用 AI 複查 off: what all pages say
 * together (changes on every sheet, line names, where every name is, off-page links, the whole board's pins), then every
 * page's summary, its stored report and the result the overview shows for it. Page n is paired with page n.
 */
function finishDoc(doc: Doc, diffs: ReadonlyArray<CircuitLocalPageDiff | null>): PageRow[] {
  const read = diffs.filter((diff): diff is CircuitLocalPageDiff => diff !== null);
  const common: CircuitCommonChanges | null = read.length >= 4 ? findCircuitCommonChanges(read.map(diff => diff.textChanges)) : null;
  const names = compareCircuitLineNames(read), index = indexCircuitPageContents(read), indexed = { base: new Set<number>(), work: new Set<number>() };
  for (const diff of read) for (const side of ["base", "work"] as const) if (circuitSideIndexed(diff, side)) indexed[side].add(diff.pages![side]);
  const cross: CircuitContentIndex = { ...index, names, links: checkCircuitSheetLinks(read, names), partial: { base: indexed.base.size < doc.pages, work: indexed.work.size < doc.pages } };
  return diffs.map((diff, at) => {
    const page = at + 1;
    let report: CircuitPdfAiReviewReport | undefined, hidden = 0, passed = false, error = "", failureKind = "";
    if (!diff) { failureKind = "no-ai"; error = "這一頁在這台電腦上沒有讀出來"; }
    else try {
      const summary = summarizeCircuitLocalDiff(diff, common, 40, cross);
      hidden = summary.hidden ?? 0;
      report = buildCircuitLocalReport({ official: { id: "base", name: doc.name, page }, working: { id: "work", name: doc.name, page }, userName: USER, diff, common, cross });
      passed = report.local?.passed === true;
    } catch (failure) { report = undefined; failureKind = "local-report"; error = String((failure as Error)?.message ?? failure).slice(0, 300); }
    const view = describeCircuitAiPage({ workingPage: page, officialPage: page, report, ...(error ? { error, failureKind } : {}) });
    return { page, label: !report && error ? `比對失敗（${view.action}）` : view.label, outcome: view.outcome, action: view.action, fix: Boolean(view.fix), identical: report ? isCircuitReportIdentical(report) : false, passed, hidden,
      listed: report?.findings.length ?? 0, additional: report?.additionalLocalFindings?.length ?? 0, error, findings: report ? findingRows(page, report) : [] };
  });
}

/** The words a document uses, from what the reader read on every page: for an unused Ref Des, a line name's other pages, a value in the drawing's own notation. */
function docContext(doc: Doc): DocContext {
  const netlists = doc.diffs.map(diff => diff?.netlists?.work ?? (diff?.oneSide?.side === "work" ? diff.oneSide.netlist : null) ?? null);
  const refWords = new Set<string>(), namePages = new Map<string, number[]>(), values = { R: new Map<string, string>(), C: new Map<string, string>() };
  const seen = (name: string, page: number) => { const pages = namePages.get(name); if (!pages) namePages.set(name, [page]); else if (!pages.includes(page)) pages.push(page); };
  doc.diffs.forEach((diff, at) => {
    const netlist = netlists[at], page = at + 1;
    for (const word of diff?.contents?.work ?? []) { const text = plainCircuitNames(word), type = circuitTokenType(text); if (type === "refdes") refWords.add(text); else if (type === "net") seen(text, page); }
    if (!netlist) return;
    for (const part of netlist.drawn ?? []) refWords.add(plainCircuitNames(part.ref));
    for (const ref of [...(netlist.looseRefs ?? []), ...(netlist.typeWords ?? []), ...(netlist.pinWords ?? [])]) refWords.add(plainCircuitNames(ref));
    for (const entry of netlist.names) for (const name of entry.names) seen(plainCircuitNames(name), page);
    for (const entry of netlist.offPage ?? []) seen(plainCircuitNames(entry.name), page);
    for (const fact of Object.values(netlist.facts ?? {})) {
      const kind = fact.value?.key.startsWith("R:") ? "R" : fact.value?.key.startsWith("C:") ? "C" : null;
      if (kind && fact.value && !values[kind].has(fact.value.key)) values[kind].set(fact.value.key, plainCircuitNames(fact.value.text));
    }
  });
  return { id: doc.id, name: doc.name, base: doc.base, work: doc.work, pages: doc.pages, netlists, refWords, namePages, values };
}

/**
 * The unchanged document: every page compared with itself, the checked side through the wrapper with nothing changed.
 * What the product lists for it is taken off every later result.
 */
function baseline(input: { doc: string }): Promise<BaselinePage[]> {
  const doc = docOf(input.doc);
  doc.baseline ??= (async () => {
    const pages: Array<{ ms: number; error: string }> = [];
    for (let page = 1; page <= doc.pages; page++) {
      const started = performance.now();
      try { doc.diffs[page - 1] = await comparePage(doc, page, passThrough(doc.work, page)); pages.push({ ms: Math.round(performance.now() - started), error: "" }); }
      catch (failure) { doc.diffs[page - 1] = null; pages.push({ ms: Math.round(performance.now() - started), error: String((failure as Error)?.message ?? failure).slice(0, 300) }); }
    }
    doc.rows = finishDoc(doc, doc.diffs);
    doc.keys = doc.rows.map(row => new Set(row.findings.map(findingKey)));
    doc.context = docContext(doc);
    return doc.rows.map((row, at) => {
      const diff = doc.diffs[at], netlist = diff?.netlists?.work, stats = netlist?.stats;
      return { page: row.page, ms: pages[at].ms, error: pages[at].error || row.error, label: row.label, findings: row.findings.length, needsFix: row.findings.filter(finding => finding.needsFix).length,
        parts: stats?.parts ?? 0, pins: stats?.pins ?? 0, texts: stats?.texts ?? diff?.words?.work ?? 0, segments: stats?.segments ?? 0, pinsCompared: diff?.pins?.compared ?? null,
        problems: diff?.netlists ? { base: circuitReadingProblems(diff.netlists.base), work: circuitReadingProblems(diff.netlists.work) } : null, redrawn: diff?.redrawn ?? "" };
    });
  })();
  return doc.baseline;
}

/**
 * Proof that the wrapper changes nothing by itself: the page compared with itself without the wrapper reads exactly as it
 * does through the wrapper, and summarising the unchanged document twice lists the same things.
 */
async function proof(input: { doc: string; pages: number[] }) {
  const doc = docOf(input.doc);
  await baseline({ doc: input.doc });
  const again = finishDoc(doc, doc.diffs), stable = again.every((row, at) => JSON.stringify(row.findings.map(findingKey)) === JSON.stringify(doc.rows[at].findings.map(findingKey)));
  const pages = [];
  for (const page of input.pages) {
    const bare = await comparePage(doc, page, doc.work), again = await comparePage(doc, page, passThrough(doc.work, page)), kept = doc.diffs[page - 1] as unknown as Record<string, unknown> | null;
    const plainRead = JSON.stringify(bare), wrapped = JSON.stringify(kept), once = JSON.stringify(again);
    // Which parts of the reading differ, when it does: a page that does not read the same twice differs without the wrapper too.
    const differs = (other: unknown) => [...new Set([...Object.keys(kept ?? {}), ...Object.keys((other ?? {}) as object)])].filter(key => JSON.stringify(kept?.[key]) !== JSON.stringify((other as Record<string, unknown> | null)?.[key]));
    const twice = JSON.stringify(await comparePage(doc, page, doc.work));
    pages.push({ page, sameAsUnwrapped: plainRead === wrapped, sameWhenRepeated: once === wrapped, unwrappedSameTwice: twice === plainRead, differsFromUnwrapped: plainRead === wrapped ? [] : differs(bare), differsWhenRepeated: once === wrapped ? [] : differs(again), bytes: wrapped.length, baselineFindings: doc.rows[page - 1].findings.length, baselineTitles: doc.rows[page - 1].findings.map(finding => finding.title), label: doc.rows[page - 1].label });
  }
  return { summaryStable: stable, pages };
}

async function plan(input: { doc: string; page: number; kinds: Kind[]; per: number; seed: string }) {
  const doc = docOf(input.doc);
  await baseline({ doc: input.doc });
  const started = performance.now(), planned = await planPage(doc.context!, input.page, input.kinds, input.per, input.seed), raw = await rawOf(doc, input.page);
  return { ...planned, size: { width: raw.width, height: raw.height }, ms: Math.round(performance.now() - started) };
}

const rawOf = (doc: Doc, page: number) => { let raw = doc.raws.get(page); if (!raw) { raw = scanPage(doc.work, page); doc.raws.set(page, raw); } return raw; };
const grown = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by });
const touches = (a: Box, b: Box) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

/** How far the change got inside the comparison, before anything is summarised: what the reading of the pair holds at the place of the change. */
function stagesOf(diff: CircuitLocalPageDiff, mutation: PlannedMutation) {
  const { truth } = mutation, places = [...truth.boxes, ...truth.baseBoxes].map(box => grown(box, 0.004));
  const at = (box: Box | null | undefined) => Boolean(box && places.some(place => touches(place, box)));
  const tokens = [...truth.refs, ...truth.names].filter(Boolean).map(token => new RegExp(`(?<![A-Za-z0-9_])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`));
  const mentions = (value: unknown) => { const text = JSON.stringify(plainCircuitNames(value)) ?? ""; return tokens.some(token => token.test(text)); };
  const refs = new Set(truth.refs);
  const sideRead = (side: "base" | "work") => { const netlist = diff.netlists?.[side]; return netlist ? truth.refs.map(ref => `${ref}:${netlist.pins.filter(pin => plainCircuitNames(pin.own ?? pin.ref) === ref || plainCircuitNames(pin.ref) === ref).length}`) : null; };
  return {
    readFailed: Boolean(diff.readFailed), redrawn: diff.redrawn ?? "", textComparable: diff.textComparable, fullPaint: diff.fullPaint?.state ?? "", nudged: diff.fullPaint?.nudged ?? "",
    pinsCompared: diff.pins?.compared ?? null,
    textChangesTotal: diff.textChanges.length,
    textChanges: diff.textChanges.filter(change => at(change.before) || at(change.after)).map(change => `${change.kind}:${change.before?.str ?? ""}→${change.after?.str ?? ""}${change.checkPlacement ? ` (${change.checkPlacement})` : ""}`),
    valueChanges: (diff.valueChanges ?? []).filter(mentions).map(change => JSON.stringify(plainCircuitNames(change)).slice(0, 300)),
    valueChangesTotal: diff.valueChanges?.length ?? 0,
    valueLeftovers: (diff.valueLeftovers?.base.length ?? 0) + (diff.valueLeftovers?.work.length ?? 0),
    pinDifferencesTotal: diff.pins?.differences.length ?? null,
    pinDifferences: (diff.pins?.differences ?? []).filter(difference => refs.has(plainCircuitNames(difference.ref)) || at(difference.work.box) || at(difference.base.box))
      .map(difference => `${plainCircuitNames(difference.ref)}.${difference.pin}${difference.moved ? " moved" : ""}${difference.guessed ? " guessed" : ""}${difference.exchanged ? " exchanged" : ""}: ${difference.base.names.join("/")}[${difference.base.with.length}] → ${difference.work.names.join("/")}[${difference.work.with.length}]`).slice(0, 12),
    linePairs: (diff.pins?.pairs ?? []).filter(mentions).map(pair => `${pair.base.join("/")} ↔ ${pair.work.join("/")} (${pair.pins})`).slice(0, 8),
    onlyBase: diff.pins?.onlyBase ?? null, onlyWork: diff.pins?.onlyWork ?? null,
    noConnect: (diff.pins?.noConnect ?? []).filter(entry => refs.has(plainCircuitNames(entry.ref))).length,
    renumbered: (diff.renumbered ?? []).filter(mentions).map(entry => `${plainCircuitNames(entry.base)}→${plainCircuitNames(entry.work)} (${entry.by})`),
    renumberedTotal: diff.renumbered?.length ?? 0,
    regionsTotal: diff.regions.length,
    regions: diff.regions.filter(region => at(region.box) || at(region.baseBox)).map(region => `${region.kind ?? "plain"}${region.faint ? " faint" : ""}${region.paintOnly ? " paint" : ""}${region.unregistered ? " unregistered" : ""} ${region.base ? "B" : ""}${region.work ? "W" : ""}`),
    pinsRead: { base: sideRead("base"), work: sideRead("work") },
    contentChanges: (diff.contentChanges ?? []).filter(mentions).map(change => `${change.side}:${change.token}`).slice(0, 8),
  };
}

const pageView = (row: PageRow) => ({ label: row.label, outcome: row.outcome, action: row.action, fix: row.fix, identical: row.identical, passed: row.passed, hidden: row.hidden, listed: row.listed, additional: row.additional, error: row.error,
  findings: row.findings.length, needsFix: row.findings.filter(finding => finding.needsFix).length });

/** One change: the page compared with its changed copy, the whole document summarised again, and what is listed now that was not before. */
async function run(input: { doc: string; mutation: PlannedMutation }) {
  const doc = docOf(input.doc), { mutation } = input, page = mutation.page;
  await baseline({ doc: input.doc });
  const started = performance.now();
  const raw = await rawOf(doc, page), work = mutatedPdf(doc.work, buildInjection(raw, mutation.spec));
  let diff: CircuitLocalPageDiff;
  try { diff = await comparePage(doc, page, work); }
  catch (failure) { return { id: mutation.id, error: String((failure as Error)?.stack ?? failure).slice(0, 800), ms: { compare: Math.round(performance.now() - started), finish: 0 } }; }
  const compared = performance.now();
  const stages = stagesOf(diff, mutation);
  const diffs = doc.diffs.slice();
  diffs[page - 1] = diff;
  const rows = finishDoc(doc, diffs), fresh: FindingRow[] = [], gone: Array<{ page: number; title: string; severity: string }> = [];
  rows.forEach((row, at) => {
    const now = new Set(row.findings.map(findingKey));
    for (const finding of row.findings) if (!doc.keys[at].has(findingKey(finding))) fresh.push(finding);
    for (const finding of doc.rows[at].findings) if (!now.has(findingKey(finding))) gone.push({ page: finding.page, title: finding.title, severity: finding.severity });
  });
  const changedPages = rows.filter((row, at) => row.label !== doc.rows[at].label || row.findings.length !== doc.rows[at].findings.length).map(row => row.page);
  return { id: mutation.id, error: "", ms: { compare: Math.round(compared - started), finish: Math.round(performance.now() - compared) },
    before: pageView(doc.rows[page - 1]), after: pageView(rows[page - 1]), findings: fresh, gone, changedPages, stages };
}

// ---- pictures -------------------------------------------------------------------------------------------------------

const BLUE = "#2563eb", RED = "#e11d48", GREY = "#64748b";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

async function renderRegion(pdf: PDFDocumentProxy, pageNumber: number, region: Box, pixelsPerPoint: number) {
  const page = await pdf.getPage(pageNumber), viewport = page.getViewport({ scale: pixelsPerPoint });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.width * viewport.width)); canvas.height = Math.max(1, Math.round(region.height * viewport.height));
  await page.render({ canvas, viewport, transform: [1, 0, 0, 1, -region.x * viewport.width, -region.y * viewport.height], background: "#fff" } as unknown as Parameters<typeof page.render>[0]).promise;
  return canvas;
}

interface Mark { side: "base" | "work"; box: Box; tag: string; needsFix: boolean }
/**
 * One picture of one change: the place on the reference (left) and on the changed copy (right), the truth outlined in
 * blue, every box the product reported for the change in red (grey when it is not something to fix), and what it said.
 */
async function shots(input: { doc: string; mutation: PlannedMutation; marks: Mark[]; name: string; status: string; lines: string[] }) {
  const doc = docOf(input.doc), { mutation } = input, page = mutation.page;
  const raw = await rawOf(doc, page), size = { width: raw.width, height: raw.height }, aspect = size.width / size.height;
  const truth = unionBox([...mutation.truth.boxes, ...mutation.truth.baseBoxes]);
  const marginX = clamp(1.2 * Math.max(truth.width, truth.height / aspect), 0.05, 0.1), marginY = marginX * aspect;
  const width = Math.min(1, truth.width + 2 * marginX), height = Math.min(1, truth.height + 2 * marginY);
  const region = { x: clamp(truth.x + truth.width / 2 - width / 2, 0, 1 - width), y: clamp(truth.y + truth.height / 2 - height / 2, 0, 1 - height), width, height };
  const scale = clamp(820 / (region.width * size.width), 1.5, 9);
  const left = await renderRegion(doc.base, page, region, scale), right = await renderRegion(mutatedPdf(doc.work, buildInjection(raw, mutation.spec)), page, region, scale);
  const gap = 14, head = 52, line = 22, foot = 10 + line * Math.max(1, input.lines.length);
  const canvas = document.createElement("canvas");
  canvas.width = left.width + right.width + gap; canvas.height = head + Math.max(left.height, right.height) + foot;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#f8fafc"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#0f172a"; context.textBaseline = "middle"; context.font = "bold 17px sans-serif";
  context.fillText(`${mutation.id}  [${mutation.kind}]  ${input.status}`, 8, 14, canvas.width - 16);
  context.font = "14px sans-serif"; context.fillStyle = "#334155";
  context.fillText(`基準版（原圖）第 ${page} 頁`, 8, 38, left.width - 16); context.fillText(`比對版（改過一處）第 ${page} 頁  藍框＝真正改的地方  紅／灰框＝程式回報的框`, left.width + gap + 8, 38, right.width - 16);
  // A removed part is outlined once, as a whole (its first box); its words and body are not outlined one by one.
  const outlined = (boxes: Box[]) => mutation.kind === "k" ? boxes.slice(0, 1) : boxes;
  const sides = [{ side: "base" as const, picture: left, x: 0, truth: outlined(mutation.truth.baseBoxes) }, { side: "work" as const, picture: right, x: left.width + gap, truth: outlined(mutation.truth.boxes) }];
  let outside = 0;
  for (const { side, picture, x, truth: boxes } of sides) {
    context.drawImage(picture, x, head);
    context.save();
    context.beginPath(); context.rect(x, head, picture.width, picture.height); context.clip();
    const place = (box: Box) => ({ left: x + (box.x - region.x) / region.width * picture.width, top: head + (box.y - region.y) / region.height * picture.height, width: box.width / region.width * picture.width, height: box.height / region.height * picture.height });
    for (const mark of input.marks.filter(entry => entry.side === side)) {
      const spot = place(mark.box), colour = mark.needsFix ? RED : GREY;
      if (!touches(mark.box, region)) { outside++; continue; }
      context.setLineDash(mark.needsFix ? [] : [7, 5]); context.lineWidth = 5; context.strokeStyle = "#ffffffcc"; context.strokeRect(spot.left - 4, spot.top - 4, spot.width + 8, spot.height + 8);
      context.lineWidth = 2.5; context.strokeStyle = colour; context.strokeRect(spot.left - 4, spot.top - 4, spot.width + 8, spot.height + 8);
      context.setLineDash([]); context.font = "bold 13px sans-serif";
      const tagWidth = context.measureText(mark.tag).width + 8, tagX = clamp(spot.left - 4, x, x + picture.width - tagWidth), tagY = clamp(spot.top - 22, head, head + picture.height - 18);
      context.fillStyle = colour; context.fillRect(tagX, tagY, tagWidth, 18); context.fillStyle = "#fff"; context.fillText(mark.tag, tagX + 4, tagY + 10);
    }
    for (const box of boxes) {
      const spot = place(box);
      context.setLineDash([]); context.lineWidth = 5; context.strokeStyle = "#ffffffcc"; context.strokeRect(spot.left - 11, spot.top - 11, spot.width + 22, spot.height + 22);
      context.lineWidth = 2.5; context.strokeStyle = BLUE; context.strokeRect(spot.left - 11, spot.top - 11, spot.width + 22, spot.height + 22);
    }
    context.restore();
  }
  context.font = "14px sans-serif"; context.fillStyle = "#0f172a";
  const lines = input.lines.length ? input.lines : ["（沒有任何新的回報）"];
  lines.forEach((text, at) => context.fillText(text + (at === 0 && outside ? `  （另有 ${outside} 個框在這張圖的範圍外）` : ""), 8, head + Math.max(left.height, right.height) + 10 + line * at + line / 2, canvas.width - 16));
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error("the picture could not be made")), "image/png"));
  await put(input.name, blob);
  for (const used of [left, right, canvas]) used.width = used.height = 0;
  return { width: left.width + right.width + gap, region: roundBox(region) };
}

const api = { open, baseline, proof, plan, run, shots };
declare global { interface Window { mutationRig: typeof api } }
window.mutationRig = api;
