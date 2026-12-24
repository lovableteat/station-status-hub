import type { BomCompareRow } from "./bomCompare.ts";
import type { CompanyGroup, CompanyLine } from "./bomCompare69.ts";
import { individualNvSources, type NvBomSource, type OwnBom } from "./bomCompareSources.ts";
import type { NvBomSheet } from "./nvBomCompare.ts";
import { bomSpecFieldLabel, compareBomSpecs, parseBomSpec, parseOwnBomSpec } from "./bomCompareSpec.ts";

// Keep the original verdict (part of the shared review key) separate from the source audit.
export const auditLabels = {
  placement: "上件／位號",
  missing: "無符合來源",
  elsewhere: "僅他組有料",
  altCheck: "替代料待核",
  verify: "規格／尾碼",
  approval: "承認待核",
  maker: "廠牌待核",
  incomplete: "資料不足",
  other: "板材／其他",
  alternate: "替代料符合",
  main: "主料相符",
} as const;
export type AuditKind = keyof typeof auditLabels;
export const auditKinds = Object.keys(auditLabels) as AuditKind[];

interface Entry {
  line: CompanyLine;
  group: CompanyGroup;
  maker: string;
  codes: string[];
}
export interface SourceMatch {
  line: CompanyLine;
  parent: CompanyGroup;
  source: NvBomSource;
  caution: string;
}
export interface CompanyAudit {
  kind: AuditKind;
  reason: string;
  action: string;
  matches: SourceMatch[];
  candidates: SourceMatch[];
  note?: string;
}
export type AuditTotals = Record<AuditKind, { rows: number; refs: number }>;

const normalized = (s: string) => s.normalize("NFKC").trim().toUpperCase();
const makerKey = (s: string) => normalized(s).replace(/[\s.-]/g, "");
// Keep punctuation and ordering suffixes. "MFG/X123-4" and "MFG/X1234" can be different parts.
const codeKey = (s: string) => normalized(s).replace(/\s+/g, "");
const valid = (s: string) => !!s && !/^(?:N\/?A|TBD|NONE|UNKNOWN|未提供|[-?]+)$/.test(normalized(s));
const pkg = /^(?:[A-Z]{0,4}(?:QFN|DFN|SON|SOT|SOD|SOP|SOIC|BGA|LGA|CSP|QFP)|SC-?70|DPAK)(?![A-Z])/i;

function entryOf(group: CompanyGroup, line: CompanyLine): Entry {
  const text = normalized(line.description).replace(/(?:\s*<G>|\s+[\d.]+%)+$/, "");
  const slash = text.indexOf("/");
  const suffix = slash < 0 ? "" : text.slice(slash + 1).trim();
  const maker = slash >= 0 ? text.slice(0, slash).trim() : text.split(",")[0].split(/\s+/).filter(word => !pkg.test(word)).join(" ");
  // An IC often has MANUFACTURER/PACKAGE in 規格 and its ordering code in 品名.
  const codes = valid(suffix) && !pkg.test(suffix) ? [codeKey(suffix)] :
    normalized(line.name).split(/\s+/).filter(word => word.length >= 5 && /[A-Z]/.test(word) && /\d/.test(word) && !pkg.test(word));
  return { line, group, maker: valid(maker) ? makerKey(maker) : "", codes };
}

function buildIndex(own: OwnBom) {
  const byCode = new Map<string, Entry[]>(), byGroup = new Map<number, Entry[]>();
  for (const { company: group } of own.parts) {
    if (!group || byGroup.has(group.line)) continue;
    const entries = [group, ...group.alternates].map(line => entryOf(group, line));
    byGroup.set(group.line, entries);
    for (const entry of entries) for (const code of new Set(entry.codes)) {
      const bucket = byCode.get(code);
      if (bucket) bucket.push(entry);
      else byCode.set(code, [entry]);
    }
  }
  return { byCode, byGroup };
}

function cautionFor(entry: Entry, nvDescription: string, nvMount: string) {
  const { line, group } = entry;
  const flags: string[] = [];
  if (!line.partNumber) flags.push("缺 PEGA 料號");
  if (!/^(?:完全承認|已承認|APPROVED)$/i.test(line.approval)) flags.push(line.approval ? "承認狀態「" + line.approval + "」" : "承認欄空白");
  if (group.notFitted) flags.push("原料組不上件");
  const left = parseOwnBomSpec(line.name, line.description), right = parseBomSpec(nvDescription);
  const spec = compareBomSpecs(left, right);
  for (const diff of spec.differences) flags.push(`${bomSpecFieldLabel(diff.field, left.kind)} ${diff.own} → NV ${diff.nv}`);
  if (spec.unsure.length) flags.push("阻值單位待核");
  const mount = (s: string) => /^(SMT|SMD)$/i.test(s) ? "SMT" : /^(DIP|TH|THT|PTH|THROUGH[ -]?HOLE)$/i.test(s) ? "DIP" : "";
  const ownMount = mount(line.mount || group.mount);
  if (ownMount && mount(nvMount) && ownMount !== mount(nvMount)) flags.push("安裝方式不同");
  return flags.join("、");
}

export const auditCodes = (matches: SourceMatch[]) =>
  [...new Set(matches.map(match => match.line.partNumber).filter(Boolean))];
export const auditPartNumbers = (matches: SourceMatch[]) => auditCodes(matches).join("、");
const fitSuffix = (a: string, b: string) =>
  a.length >= 5 && b.length > a.length && b.length - a.length <= 6 && b.startsWith(a);
const auxiliary = /(?:\b(?:LABEL|STICKER|SCREW|WASHER|CARTON|PACKAGING|BARE BOARD|BARE PCB|PCB(?!A))\b|標籤|螺絲|裸板|包材)/i;

function inspect(row: BomCompareRow, index: ReturnType<typeof buildIndex>, mcuNote?: string): CompanyAudit {
  const { nv, companyA: group } = row;
  const local = group ? index.byGroup.get(group.line) ?? [] : [];
  const matches: SourceMatch[] = [], candidates: SourceMatch[] = [];
  const seen = new Set<number>();
  let suffix = "", makerConflict = "";
  const listed = individualNvSources(nv?.sources ?? []).filter(source => valid(source.mpn));
  const paired = listed.filter(s => valid(s.manufacturer) && !s.ambiguousMaker);
  for (const source of paired) {
    const code = codeKey(source.mpn), maker = makerKey(source.manufacturer);
    if (!maker || !code) continue;
    for (const candidate of index.byCode.get(code) ?? []) {
      if (candidate.maker !== maker || seen.has(candidate.line.line)) continue;
      seen.add(candidate.line.line);
      const dest = candidate.group.line === group?.line ? matches : candidates;
      dest.push({ line: candidate.line, parent: candidate.group, source,
        caution: cautionFor(candidate, nv!.description, nv!.mount) });
    }
    for (const entry of local) {
      if (!makerConflict && entry.maker !== maker && entry.codes.includes(code)) {
        makerConflict = `${entry.line.partNumber} 的 ${source.mpn} 相同，廠牌 ${entry.maker || "未填"} 與 NV ${source.manufacturer} 未對上`;
      }
      if (entry.maker !== maker || suffix) continue;
      const short = entry.codes.find(c => fitSuffix(c, code) || fitSuffix(code, c));
      if (short) suffix = `${entry.line === group ? "主料" : "替代料"} ${entry.line.partNumber} 的 ${short} 與 NV ${source.mpn} 尾碼不同`;
    }
  }
  const priority = (a: SourceMatch, b: SourceMatch) => Number(!!a.caution) - Number(!!b.caution) || a.line.line - b.line.line;
  matches.sort(priority);
  candidates.sort(priority);
  const mcu = nv && (/\bMCU\b/i.test(nv.description) || row.refs.some(ref => /^MCU\d/.test(ref)));
  const note = mcu ? mcuNote : undefined;
  const answer = (kind: AuditKind, reason: string, action: string): CompanyAudit => ({
    kind, reason, action, matches, candidates, note,
  });
  const diff = row.differences.map(d => `${d.label} ${d.own} → NV ${d.nv}`).join("、");
  const other = auxiliary.test(nv?.description ?? "") || auxiliary.test(group?.name ?? "");
  if (row.verdict === "fitted") return answer("placement", row.summary, "先核對上件狀態，來源相符也不能消除上件差異。");
  if (!group || !nv) {
    return other ? answer("other", row.summary, "核對板材、機構或包材 BOM 的管理層級，避免重複列料。")
      : answer("placement", row.summary, "核對是否新增、移除或改位號。其他位置的料不能直接補到此處。");
  }
  const main = matches.find(m => m.line.line === group.line);
  const alternate = matches.filter(m => m !== main);
  if (main) {
    if (diff || row.note || row.verdict === "unknown") return answer("verify", "主料廠牌與 MPN 相符，" + (diff || row.note || "規格待確認"), "核對受控規格與品名，先不要換料。");
    if (!main.line.partNumber || (main.line.approval && main.caution)) return answer("approval", main.caution, "核對公司料號和承認狀態。");
    return answer("main", "主料廠牌及完整 MPN 相符" + (main.caution ? "，" + main.caution : ""), "實際用料仍依承認及備料紀錄確認。");
  }
  if (alternate.length) {
    const clean = alternate.filter(m => !m.caution);
    const why = diff || row.note || (row.verdict === "unknown" ? row.summary : "") ||
      (!clean.length ? alternate[0].caution : "");
    if (why) return answer("altCheck", "替代料廠牌與 MPN 相符，" + why, "先核對差異與該替代料的承認狀態，再確認實際用料。");
    return answer("alternate", listed.length === 1 ? "NV 僅列一個來源，請指定相符替代料" : `主料未對上，${clean.length} 顆替代料已承認且符合 NV`,
      "核對備料單是否使用 " + auditPartNumbers(clean) + "。其他來源需另查核准。");
  }
  const needed = note || (mcu && /\bFW\b/i.test(nv.description)) ? "確認客供範圍、預燒錄料號與韌體版本。" :
    /\bASR\b/i.test(nv.description) ? "核對 ASR 要求及 NV 指定來源，請勿只看阻值。" : "查核准替用紀錄，或補入 NV 列名的來源。";
  if (other) return answer("other", diff || "板材、標籤或機構料的來源未對上", "核對物料類別、料號及組裝層級。");
  if (candidates.length) return answer("elsewhere", diff || "本組主替料未對上，其他料組有相符來源",
    "只核對本組位號。候選尚未掛到本組，請確認規格、承認及分組後再採用。");
  if (makerConflict) return answer("maker", makerConflict, "核對廠牌全名與別名，同碼不代表同一廠牌。");
  if (suffix) return answer("verify", suffix, "查原廠完整訂購碼、封裝與等級，不能忽略尾碼。");
  if (!paired.length || paired.length !== listed.length || !local.every(e => e.maker && e.codes.length)) {
    return answer("incomplete", diff || "廠牌或完整 MPN 缺漏，無法確認全部來源", "核對 69 的品名與規格、NV 廠牌與 MPN 欄位及排列順序。");
  }
  const target = paired.slice(0, 2).map(s => s.manufacturer + " " + s.mpn).join("、") + (paired.length > 2 ? ` 等 ${paired.length} 個來源` : "");
  return answer("missing", diff || (note ? "MCU 來源未對上，需確認預燒錄" : "未對上 NV " + target), needed);
}

export function auditCompanySources(rows: BomCompareRow[], own: OwnBom, sheets: NvBomSheet[] = []): AuditTotals {
  const index = buildIndex(own);
  const totals = Object.fromEntries(auditKinds.map(k => [k, { rows: 0, refs: 0 }])) as AuditTotals;
  const notes = sheets.find(s => /^(?:notes?|備註|說明)$/i.test(s.name.trim()));
  const at = notes?.rows.findIndex(r => r.some(s => /\bMCU\b/i.test(s) && /pre[- ]?program|燒錄/i.test(s))) ?? -1;
  const mcuNote = notes && at >= 0 ? `${notes.name} 第 ${at + 1} 列 · ${notes.rows[at].filter(Boolean).join(" ")}` : undefined;
  for (const row of rows) {
    row.audit = inspect(row, index, mcuNote);
    const total = totals[row.audit.kind];
    total.rows++;
    total.refs += row.refs.length;
  }
  return totals;
}
