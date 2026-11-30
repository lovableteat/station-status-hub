import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

const genericNet = /^C(0|[1-9]\d?)_MEM_(?:[A-Z0-9]+_)*?(DQS?|CA)(?=\d|_|$)[A-Z0-9_]*$/;
export const isGenericCircuitMemorySignal = (token: string) => genericNet.test(token);

// These are silicon-side pin labels. Neither a pin nor its adjacent BGA ball
// identifies the board routing attached to it. Recognise the pin map before
// discarding short coordinates that elsewhere may really be component references.
export const isCircuitMemoryPackagePin = (token: string) => /^DDR_XM\d+_B\d+D\d+(?:_[A-Z0-9]+)*$/.test(token);
export const isCircuitMemoryPackageWord = (token: string, grid: boolean) =>
  isCircuitMemoryPackagePin(token) || (grid && /^[A-HJ-NPRT-WY]{1,3}\d{1,3}$/.test(token));

function memoryBinding(token: string) {
  // JEDEC also labels the two wires of a clock or a data strobe true/complement.
  // Only those functional names give a terminal T or C a differential meaning.
  return token.replace(/_(?:P|N|POS|NEG)$/, "").replace(/(_(?:DQS|CK|CLK)\d*(?:_\d+)*)_[TC]$/, "$1");
}

interface Signals { nets: Set<string>; families: Set<string> }
const signals = (): Signals => ({ nets: new Set(), families: new Set() });
const substantial = (group: Signals) => group.nets.size >= 8 || (group.nets.size >= 5 && group.families.size >= 2);
interface DomainEvidence { cpu: string; slot: string | null; bindings: Set<string> }

function domainEvidence(cpu: string, group: Signals): DomainEvidence {
  const slots = new Map<string, number>();
  const bindings = new Set<string>();
  for (const net of group.nets) {
    const path = net.slice(net.indexOf("_") + 1);
    // In SOCAMM6 or DIMM7 the number specifies a socket. In DDR5 it is a generation.
    const slot = /^(?:SOCAMM|(?:SO|LR|R|U)?DIMM)(\d+)_/.exec(path)?.[1];
    if (slot) slots.set(slot, (slots.get(slot) ?? 0) + 1);
    // A missing generation tag is tolerated only while testing for contradictory nets.
    // Retain channel, socket, lane and individual bit numbers in the binding.
    bindings.add(path.replace(/^(DDR|LPDDR|DRAM)\d+[A-Z]?(?=_)/, "$1"));
  }
  const slot = [...slots].find(([, count]) => count >= 5 && count >= .80 * group.nets.size)?.[0] ?? null;
  return { cpu, slot, bindings };
}

// A C prefix on a native memory net identifies the processor. Bare capacitor references,
// footprint suffixes, package balls and unscoped DDR pin names carry no such information.
function memoryNet(token: string) {
  const match = /^C(0|[1-9]\d?)_((SOCAMM|LPDDR|DDR|(?:SO|LR|R|U)?DIMM|DRAM)(?:\d+[A-Z]?)?(?:_[A-Z0-9]+)+)$/.exec(token);
  if (!match) return;
  const signal = /^.+?_(DQ(?:S|M|B)?|CA|CK(?:E)?|CLK|ADDR|COMP|CS|ALERT|RESET|PARITY)(?=\d|_|$)/.exec(match[2]);
  if (!signal) return;
  return {
    cpu: match[1],
    domain: match[3].endsWith("DIMM") ? "DIMM" : match[3],
    family: signal[1],
    net: memoryBinding(token),
  };
}

const labelsOf = (sheet: CircuitPdfSheetIdentity) =>
  sheet.titleAlternatives?.length ? sheet.titleAlternatives : [{ text: sheet.title, source: sheet.titleSource }];
const captionKey = (text: string) => text.toUpperCase().replace(/[_\s]+/g, " ").trim();
const memoryTitle = (text: string) => /\b(?:SOCAMM|DDR|LPDDR|(?:SO|LR|R|U)?DIMM|DRAM)(?:\d+[A-Z]?)?\b|\bMEMORY\b/.test(text);
function cpuLabels(titles: readonly string[]) {
  const ids = new Set<string>();
  for (const title of titles) {
    for (const match of title.matchAll(/\bCPU\s*#?\s*(\d{1,2})(?![A-Z0-9])/g)) ids.add(match[1]);
  }
  return ids;
}

function memoryScope(sheet: CircuitPdfSheetIdentity, headingCounts: Map<string, number>) {
  const labels = labelsOf(sheet);
  const allFields = labels.filter(t => t.source === "field").map(t => captionKey(t.text));
  const fields = allFields.filter(memoryTitle);
  const allHeadings = labels.filter(t => t.source === "heading").map(t => captionKey(t.text)).filter(memoryTitle);
  const headings = allHeadings.filter(title => headingCounts.get(title) === 1);
  // A repeated chapter header and a copied table of contents cannot identify this drawing.
  const physicalTitles = allFields.length ? fields : headings;
  const printedCpus = cpuLabels(physicalTitles);
  // A repeated heading cannot establish identity, but adding another copy to the PDF must
  // never erase an already visible conflict. With no title field, retain it for a veto only.
  const guardTitles = allFields.length ? fields : allHeadings;
  const guardCpus = cpuLabels(guardTitles);

  const nets = new Set<string>();
  const groups = new Map<string, Signals & { domains: Map<string, Signals> }>();
  const genericGroups = new Map<string, Signals>();
  let functionalCount = 0;
  for (const token of new Set(sheet.tokens)) {
    if (token.includes("_")) functionalCount++;
    const item = memoryNet(token);
    if (!item) {
      const generic = genericNet.exec(token);
      if (generic) {
        const group = genericGroups.get(generic[1]) ?? signals();
        group.nets.add(memoryBinding(token));
        group.families.add(generic[2]);
        genericGroups.set(generic[1], group);
      }
      continue;
    }
    nets.add(item.net);
    const group = groups.get(item.cpu) ?? { nets: new Set<string>(), families: new Set<string>(), domains: new Map<string, Signals>() };
    group.nets.add(item.net);
    group.families.add(item.family);
    const domain = group.domains.get(item.domain) ?? { nets: new Set<string>(), families: new Set<string>() };
    domain.nets.add(item.net);
    domain.families.add(item.family);
    group.domains.set(item.domain, domain);
    groups.set(item.cpu, group);
  }

  // Data bits on different banks are still just one signal family, and the P/N
  // prints of a differential signal are just one net for this identity check.
  const sustained = [...groups].filter(([, group]) =>
    group.nets.size >= 5 && group.families.size >= 2 &&
    (guardTitles.length > 0 || (group.nets.size >= 8 && group.nets.size >= .20 * functionalCount)));
  const majority = sustained.length === 1 ? sustained[0] : null;
  // A single incidental opposite-CPU alert must neither assign a CPU nor erase a coherent group.
  const minor = majority ? nets.size - majority[1].nets.size : 0;
  const weakMinority = majority && [...groups].every(([cpu, group]) =>
    cpu === majority[0] || group.families.size < 2 || group.nets.size < 3);
  const dominant = majority && (minor <= 1 || (weakMinority && majority[1].nets.size >= .80 * nets.size));
  const bodyCpu = dominant && printedCpus.size <= 1 ? majority[0] : null;
  const mixed = sustained.length > 1 || (majority !== null && !dominant) || printedCpus.size > 1;
  const printedCpu = printedCpus.size === 1 ? [...printedCpus][0] : null;
  // These per-domain observations can only veto. Eight distinct bits of one bus or five
  // distinct nets across functions do not acquire a positive CPU identity by themselves.
  const dominantRaw = [...groups].find(([, group]) => substantial(group) && group.nets.size >= .80 * nets.size);
  const opposingDomains = new Map<string, DomainEvidence>();
  if (!mixed && dominantRaw) {
    const [cpu, group] = dominantRaw;
    for (const [kind, domain] of group.domains) {
      if (substantial(domain)) opposingDomains.set(kind, domainEvidence(cpu, domain));
    }
  }
  // The unqualified MEM namespace is useful for detecting conflicting CPU labels only.
  // It never enters the positive identity, electrical similarity or review-hint scores.
  if (!mixed && !opposingDomains.size) {
    const total = [...genericGroups.values()].reduce((sum, group) => sum + group.nets.size, 0);
    for (const [cpu, group] of genericGroups) {
      if (substantial(group) && group.nets.size >= .80 * total) opposingDomains.set("MEM", domainEvidence(cpu, group));
    }
  }
  const genericDomain = opposingDomains.get("MEM");
  const bindingCount = Math.max(nets.size, genericDomain?.bindings.size ?? 0);
  const directCpu = !guardTitles.length && opposingDomains.size && bindingCount >= .20 * functionalCount
    ? cpuLabels(allFields) : guardCpus;
  const guardCpu = directCpu.size === 1 ? [...directCpu][0] : null;
  let dispute = "";
  if (guardCpu !== null && bodyCpu !== null && bodyCpu !== guardCpu) {
    dispute = `圖面標示 CPU${guardCpu}，記憶體線路卻指向 CPU${bodyCpu}，請人工核對`;
  } else if (guardCpu !== null && bodyCpu === null && !mixed) {
    // Many labelled bits of one bus can contradict the printed owner but cannot establish
    // an alternative CPU. A pin repeated many times still contributes only one distinct name.
    const otherBus = [...groups].find(([cpu, group]) =>
      cpu !== guardCpu && group.nets.size >= 8 && group.nets.size >= .80 * nets.size);
    if (otherBus) dispute = `圖面標示 CPU${guardCpu}，但同組記憶體線有 ${otherBus[1].nets.size} 個不同的 C${otherBus[0]} 網名，處理器歸屬待核對`;
    else if (genericDomain && genericDomain.cpu !== guardCpu) {
      dispute = `圖面標示 CPU${guardCpu}，但 ${genericDomain.bindings.size} 個 MEM 訊號標有 C${genericDomain.cpu}，請核對處理器`;
    }
  }
  return { nets, printedCpu, guardCpu, bodyCpu, mixed, opposingDomains, dispute, conflict: Boolean(dispute) };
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

const differentCpu = "兩頁記憶體線路所屬的處理器不同，不能以相同的封裝球位配對";
function rejection(a: Scope, b: Scope): string {
  for (const [domain, left] of a.opposingDomains) {
    for (const [other, right] of b.opposingDomains) {
      if (domain !== other && domain !== "MEM" && other !== "MEM") continue;
      if (left.cpu !== right.cpu) return differentCpu;
      if (domain !== other) continue;
      if (left.slot !== null && right.slot !== null && left.slot !== right.slot) {
        return `兩頁主要記憶體插槽不同（${domain}${left.slot}、${domain}${right.slot}），請核對圖面`;
      }
      const [smaller, larger] = left.bindings.size <= right.bindings.size ? [left.bindings, right.bindings] : [right.bindings, left.bindings];
      let shared = 0;
      for (const binding of smaller) if (larger.has(binding)) shared++;
      if (shared < Math.max(3, Math.ceil(smaller.size * .30))) {
        return `兩頁的 ${domain} 記憶體線路只有 ${shared} 個共用網名（較少的一側有 ${smaller.size} 個），請核對插槽與線路`;
      }
    }
  }
  if (a.mixed !== b.mixed) {
    const single = a.mixed ? b : a;
    if (single.bodyCpu !== null || single.printedCpu !== null) return differentCpu;
  }
  if (a.bodyCpu === null && b.bodyCpu === null) return "";
  const left = a.bodyCpu ?? a.printedCpu;
  const right = b.bodyCpu ?? b.printedCpu;
  return left !== null && right !== null && left !== right ? differentCpu : "";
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
    if (!w.conflict || w.bodyCpu === null || i < 0 || base[i].conflict || base[i].bodyCpu !== w.bodyCpu) return null;
    if (reverse[i].index !== j || !decisive(candidate) || !decisive(reverse[i])) return null;
    const score = candidate.best / Math.max(workCoverage[j], baselineCoverage[i], 1);
    if (score < .45) return null;
    const terms = [...w.nets].filter(net => base[i].nets.has(net) && owners.get(net)!.length <= 4);
    if (new Set(terms.map(net => memoryNet(net)?.family)).size < 2) return null;
    return {
      baselinePage: i + 1,
      score,
      reason: `比對版圖名標示 CPU${w.guardCpu}，圖內有 ${candidate.best} 個 CPU${w.bodyCpu} 記憶體訊號與此頁相符（例如 ${terms.slice(0,2).join("、")}）。請核對處理器與圖框`,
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
    rejection: (i: number, j: number) => rejection(base[i], work[j]),
    conflictsWithArtwork(a: CircuitPdfSheetIdentity, b: CircuitPdfSheetIdentity) {
      const left = bySheet.get(a)!, right = bySheet.get(b)!;
      return left.conflict || right.conflict || Boolean(rejection(left, right));
    },
  };
}
