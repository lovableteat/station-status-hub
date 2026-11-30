import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

interface RailBank {
  scope: string;
  refs: Set<string>;
  groups: Map<string, Set<string>>;
  rail: string;
  powerCaption: boolean;
  railIssue: string;
}

// CAD titles put the VDD prefix either before or after its domain. Preserve voltage,
// polarity and qualifiers such as VDDP vs VDDQ, while removing a component-count caption.
function railKey(text: string, scope: string) {
  const title = text.normalize("NFKC").toUpperCase().trim().replace(/\s*[:;,]?\s*\d+\s*X\s+\d{4}\b.*$/, "");
  const prefix = /^([A-Z]{1,5}\d+)[_ ]+(.+)$/.exec(title);
  const value = prefix?.[1] === scope ? prefix[2] : title;
  if (value.trim().split(/\s+/).length > 2) return "";
  const label = value.replace(/[_\s]+/g, "");
  if (!/^[A-Z\d.+/-]{4,28}$/.test(label) || label.match(/VDD|VCC|VSS/g)?.length !== 1) return "";
  return label.replace(/^(.+)(VDD|VCC|VSS)$/, "$2$1");
}

export function circuitRailBank(sheet: CircuitPdfSheetIdentity): RailBank | null {
  if (sheet.isIndex) return null;
  const groups = new Map<string, Set<string>>();
  for (const token of sheet.tokens) {
    const match = /^[CRL]\d{1,6}_([A-Z]{1,5}\d{1,3})$/.exec(token);
    if (!match) continue;
    const refs = groups.get(match[1]) ?? new Set<string>();
    refs.add(token);
    groups.set(match[1], refs);
  }
  const largest = [...groups].sort((a,b)=>b[1].size-a[1].size)[0];
  if (!largest) return null;
  const [scope, refs] = largest;
  // Eight refs can still come within the winner margin of a twelve-ref bank.
  // Keep such sheets as competitors even though they can never be confirmed here.
  if (refs.size < 8) return null;
  const titles = sheet.titleAlternatives?.length ? sheet.titleAlternatives : [{ text: sheet.title, source: sheet.titleSource }];
  const fields = titles.filter(t => t.source === "field");
  const headings = titles.filter(t => t.source === "heading");
  const contradictoryScope = [...fields, ...headings].some(t => {
    const mark = /^([CGS]\d+)[_ ]/i.exec(t.text.trim());
    if (mark && mark[1].toUpperCase() !== scope) return true;
    // An explicit CPU1, GPU1 or SOC1 belongs to its respective reference family.
    // For example, bare C11_C0 cannot confirm a CPU1 page that copied the CPU0 bank.
    const chip = /\b(CPU|GPU|SOC)[ #]*(\d+)(?=[ _-]|$)/i.exec(t.text);
    return chip && scope[0] === chip[1][0].toUpperCase() && scope !== scope[0] + chip[2];
  });
  const keys = (values: typeof titles) => new Set(values.map(t => railKey(t.text, scope)).filter(Boolean));
  const headingRails = keys(headings);
  // Prefer the caption on the physical drawing. A stale catalogue may use the wrong rail name.
  const rails = fields.length ? keys(fields) : headingRails.size ? headingRails : keys(titles);
  const physicalConflict = fields.length && [...headingRails].some(heading => !rails.has(heading));
  const ambiguousName = [...fields, ...headings].some(t => (t.text.toUpperCase().match(/VDD|VCC|VSS/g)?.length ?? 0) > 1);
  let railIssue = "";
  if (groups.size > 1) railIssue = "元件位號分屬不同晶片實例";
  else if (contradictoryScope) railIssue = "圖面標示的晶片實例與位號尾碼不同";
  else if (physicalConflict || ambiguousName || rails.size > 1) railIssue = "電源名稱互相衝突或同頁含多條電源軌";
  else if (!rails.size) railIssue = "沒有可確認的電源軌名稱";
  // A named USB/flash drawing may mention VDD in a corner or an outdated contents entry.
  // Only its declared title can classify that drawing as a power rail.
  const primary = fields.length ? fields : titles;
  const namesSeveralRails = primary.some(t => (t.text.toUpperCase().match(/VDD|VCC|VSS/g)?.length ?? 0) > 1);
  return { scope, refs, groups, rail: railIssue ? "" : [...rails][0], railIssue,
    powerCaption: rails.size > 0 || namesSeveralRails };
}

export function isRailBankPair(a: RailBank | null, b: RailBank | null) {
  return Boolean(a && b && (a.powerCaption || b.powerCaption));
}

interface BestBank { index: number; score: number; next: number; shared: number }
function considerBank(best: BestBank, index: number, score: number, shared: number) {
  if (score > best.score) {
    best.next = best.score;
    best.score = score;
    best.index = index;
    best.shared = shared;
  } else {
    best.next = Math.max(best.next, score);
  }
}

// Keep competitors even if their captions disagree. Copied footprints or names cannot break a tie.
export function identifyCircuitRailBanks(base: Array<RailBank | null>, work: Array<RailBank | null>) {
  const blank = (): BestBank => ({ index: -1, score: 0, next: 0, shared: 0 });
  const baseBest = base.map(blank), workBest = work.map(blank);
  const owners = new Map<string, number[]>();
  for (const [i, b] of base.entries()) if (b) {
    for (const group of b.groups.values()) for (const ref of group) {
      const pages = owners.get(ref) ?? [];
      pages.push(i);
      owners.set(ref, pages);
    }
  }
  for (const [j, w] of work.entries()) {
    if (!w) continue;
    // Mixed-scope drawings cannot be confirmed, but a complete copied bank on such a page
    // competes against each single-scope drawing that it could have been copied from.
    const competition = new Map<number, { score: number; shared: number }>();
    for (const [scope, group] of w.groups) {
      const counts = new Map<number, number>();
      for (const ref of group) for (const i of owners.get(ref) ?? []) counts.set(i, (counts.get(i) ?? 0) + 1);
      for (const [i, shared] of counts) {
        const score = shared / Math.max(12, group.size, base[i]!.groups.get(scope)!.size);
        if (score > (competition.get(i)?.score ?? 0)) competition.set(i, { score, shared });
      }
    }
    for (const [i, {score, shared}] of competition) {
      considerBank(workBest[j], i, score, shared);
      considerBank(baseBest[i], j, score, shared);
    }
  }
  const unique = (best: BestBank) => best.shared >= 12 && best.score >= .80 && best.score - best.next >= .18;
  const pages = workBest.map((best, j) => {
    const i = best.index;
    if (!unique(best) || baseBest[i].index !== j || !unique(baseBest[i])) return null;
    const rail = work[j]?.rail;
    return rail && rail === base[i]?.rail ? i : null;
  });
  function rejection(i: number, j: number): string {
    const w = work[j]!, b = base[i]!;
    if (w.scope !== b.scope) return `元件實例不同，比對版 ${w.scope}、基準版 ${b.scope}`;
    if (w.railIssue) return "比對版" + w.railIssue;
    if (b.railIssue) return "基準版" + b.railIssue;
    if (w.rail !== b.rail) return `電源軌不同，比對版 ${w.rail}、基準版 ${b.rail}`;
    let shared = 0;
    for (const ref of w.refs) if (b.refs.has(ref)) shared++;
    const ratio = shared / Math.max(w.refs.size, b.refs.size);
    if (shared < 12 || ratio < .80) return `相同實例位號 ${shared} 個，佔較大陣列 ${Math.round(ratio*100)}%，不足以確認同頁`;
    if (workBest[j].index !== i || !unique(workBest[j])) return "另有基準頁共用相近的元件位號，無法唯一定位";
    return "另有比對頁共用相近的元件位號，無法唯一定位";
  }
  return { pages, rejection };
}
