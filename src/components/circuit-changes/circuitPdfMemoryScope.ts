import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

// A C prefix on a native memory net identifies the processor. Bare capacitor references,
// footprint suffixes, package balls and unscoped DDR pin names carry no such information.
function memoryNet(token: string) {
  const match = /^C(0|[1-9]\d?)_((?:SOCAMM|DDR|LPDDR|DIMM)\d*(?:_[A-Z0-9]+)+)$/.exec(token);
  if (!match) return;
  const signal = /^.+?_(DQ(?:S|M|B)?|CA|CK(?:E)?|CLK|ADDR|COMP|CS|ALERT|RESET|PARITY)(?=\d|_|$)/.exec(match[2]);
  if (!signal) return;
  return {
    cpu: match[1],
    family: signal[1],
    net: token.replace(/_(?:P|N|POS|NEG)$/, ""),
  };
}

const labelsOf = (sheet: CircuitPdfSheetIdentity) =>
  sheet.titleAlternatives?.length ? sheet.titleAlternatives : [{ text: sheet.title, source: sheet.titleSource }];
const captionKey = (text: string) => text.toUpperCase().replace(/[_\s]+/g, " ").trim();
const memoryTitle = (text: string) => /\b(?:SOCAMM|DDR|LPDDR|DIMM)\d*\b|\bMEMORY\b/.test(text);

function memoryScope(sheet: CircuitPdfSheetIdentity, headingCounts: Map<string, number>) {
  const labels = labelsOf(sheet);
  const fields = labels.filter(t => t.source === "field").map(t => captionKey(t.text)).filter(memoryTitle);
  const headings = labels.filter(t => t.source === "heading").map(t => captionKey(t.text))
    .filter(title => memoryTitle(title) && headingCounts.get(title) === 1);
  // A repeated chapter header and a copied table of contents cannot identify this drawing.
  const physicalTitles = fields.length ? fields : headings;
  const printedCpus = new Set<string>();
  for (const title of physicalTitles) {
    for (const match of title.matchAll(/\bCPU\s*#?\s*(\d{1,2})(?![A-Z0-9])/g)) printedCpus.add(match[1]);
  }

  const nets = new Set<string>();
  const groups = new Map<string, { nets: Set<string>; families: Set<string> }>();
  let functionalCount = 0;
  for (const token of new Set(sheet.tokens)) {
    if (token.includes("_")) functionalCount++;
    const item = memoryNet(token);
    if (!item) continue;
    nets.add(item.net);
    const group = groups.get(item.cpu) ?? { nets: new Set<string>(), families: new Set<string>() };
    group.nets.add(item.net);
    group.families.add(item.family);
    groups.set(item.cpu, group);
  }

  // Data bits on different banks are still just one signal family, and the P/N
  // prints of a differential signal are just one net for this identity check.
  const sustained = [...groups].filter(([, group]) =>
    group.nets.size >= 5 && group.families.size >= 2 &&
    (physicalTitles.length > 0 || (group.nets.size >= 8 && group.nets.size >= .20 * functionalCount)));
  const majority = sustained.length === 1 ? sustained[0] : null;
  // A single incidental opposite-CPU alert must neither assign a CPU nor erase a coherent group.
  const minor = majority ? nets.size - majority[1].nets.size : 0;
  const weakMinority = majority && [...groups].every(([cpu, group]) =>
    cpu === majority[0] || group.families.size < 2 || group.nets.size < 3);
  const dominant = majority && (minor <= 1 || (weakMinority && majority[1].nets.size >= .80 * nets.size));
  const bodyCpu = dominant && printedCpus.size <= 1 ? majority[0] : null;
  const mixed = sustained.length > 1 || (majority !== null && !dominant) || printedCpus.size > 1;
  const printedCpu = printedCpus.size === 1 ? [...printedCpus][0] : null;
  const conflict = bodyCpu !== null && printedCpu !== null && bodyCpu !== printedCpu;
  return { nets, printedCpu, bodyCpu, mixed, conflict };
}
type Scope = ReturnType<typeof memoryScope>;

function scopes(sheets: readonly CircuitPdfSheetIdentity[]) {
  const occurrences = new Map<string, number>();
  for (const sheet of sheets) {
    const headings = new Set(labelsOf(sheet).filter(t => t.source === "heading").map(t => captionKey(t.text)));
    for (const heading of headings) occurrences.set(heading, (occurrences.get(heading) ?? 0) + 1);
  }
  return sheets.map(sheet => memoryScope(sheet, occurrences));
}

function incompatible(a: Scope, b: Scope) {
  if (a.mixed !== b.mixed) {
    const single = a.mixed ? b : a;
    if (single.bodyCpu !== null || single.printedCpu !== null) return true;
  }
  if (a.bodyCpu === null && b.bodyCpu === null) return false;
  const left = a.bodyCpu ?? a.printedCpu;
  const right = b.bodyCpu ?? b.printedCpu;
  return left !== null && right !== null && left !== right;
}

interface Ranked { index: number; best: number; second: number }
const blank = (): Ranked => ({ index: -1, best: 0, second: 0 });
function consider(rank: Ranked, index: number, count: number) {
  if (count > rank.best) {
    rank.second = rank.best;
    rank.best = count;
    rank.index = index;
  } else {
    rank.second = Math.max(rank.second, count);
  }
}
const decisive = (rank: Ranked) => rank.best >= 8 && rank.best - rank.second >= Math.max(4, rank.best * .20);

// Suggestions can point to the physical circuit, but never certify a drawing with a disputed CPU.
function reviewHints(base: Scope[], work: Scope[]) {
  if (!work.some(sheet => sheet.conflict)) return () => null;
  const owners = new Map<string, number[]>();
  base.forEach((sheet, i) => {
    for (const net of sheet.nets) {
      const pages = owners.get(net) ?? [];
      pages.push(i);
      owners.set(net, pages);
    }
  });
  const forward = work.map(blank);
  const reverse = base.map(blank);
  const baselineCoverage = base.map(() => 0);
  const workCoverage = work.map(() => 0);
  for (const pages of owners.values()) {
    if (pages.length <= 4) for (const i of pages) baselineCoverage[i]++;
  }
  work.forEach((sheet, j) => {
    const counts = new Map<number, number>();
    for (const net of sheet.nets) {
      const pages = owners.get(net);
      if (!pages || pages.length > 4) continue;
      workCoverage[j]++;
      for (const i of pages) counts.set(i, (counts.get(i) ?? 0) + 1);
    }
    for (const [i, count] of counts) {
      consider(forward[j], i, count);
      consider(reverse[i], j, count);
    }
  });
  return (j: number) => {
    const w = work[j], candidate = forward[j], i = candidate.index;
    if (!w.conflict || i < 0 || base[i].conflict || base[i].bodyCpu !== w.bodyCpu) return null;
    if (reverse[i].index !== j || !decisive(candidate) || !decisive(reverse[i])) return null;
    const score = candidate.best / Math.max(workCoverage[j], baselineCoverage[i], 1);
    if (score < .45) return null;
    const terms = [...w.nets].filter(net => base[i].nets.has(net) && owners.get(net)!.length <= 4);
    if (new Set(terms.map(net => memoryNet(net)?.family)).size < 2) return null;
    return {
      baselinePage: i + 1,
      score,
      reason: `比對版圖名標示 CPU${w.printedCpu}，圖內有 ${candidate.best} 個 CPU${w.bodyCpu} 記憶體訊號與此頁相符（例如 ${terms.slice(0,2).join("、")}）。請核對處理器與圖框`,
    };
  };
}

export function circuitMemoryEvidence(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[]) {
  const base = scopes(baseline), work = scopes(working);
  const bySheet = new Map([...baseline.map((s, i) => [s, base[i]] as const), ...working.map((s, j) => [s, work[j]] as const)]);
  return {
    base,
    work,
    hint: reviewHints(base, work),
    incompatible: (i: number, j: number) => incompatible(base[i], work[j]),
    conflictsWithArtwork(a: CircuitPdfSheetIdentity, b: CircuitPdfSheetIdentity) {
      const left = bySheet.get(a)!, right = bySheet.get(b)!;
      return left.conflict || right.conflict || incompatible(left, right);
    },
  };
}
