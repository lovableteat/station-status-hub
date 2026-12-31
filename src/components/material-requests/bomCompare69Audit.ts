import { electricalDescription69, name69, sources69 } from "./bom69Scope.ts";
import type { BomCompareRow } from "./bomCompare.ts";
import type { CompanyGroup, CompanyLine } from "./bomCompare69.ts";
import type { NvBomSource, OwnBom } from "./bomCompareSources.ts";
import type { NvBomSheet } from "./nvBomCompare.ts";
import { bomSpecFieldLabel, compareBomSpecs, parseBomSpec, parseOwnBomSpec } from "./bomCompareSpec.ts";

// Keep the original verdict (part of the shared review key) separate from the source audit.
export const auditLabels = {
  placement: "位號或上件不同",
  missing: "找不到符合的料",
  elsewhere: "只在別的位號找到",
  altCheck: "替代料要再確認",
  verify: "查規格或料號結尾",
  approval: "查料號或核准狀態",
  maker: "查廠牌",
  incomplete: "資料不夠",
  other: "電路板或其他物品",
  alternate: "替代料符合 NV",
  main: "主料符合 NV",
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
const makerName = (s: string) => normalized(s).replace(/[\s.-]/g, "");
const aliasKey = (key: string) => key.replace(/,(?=LTD$)/, "");
// The CPU AML uses legal names where 69 uses brand codes. Match only complete,
// known names. A common prefix or website is not evidence of the same maker.
const makerAliases = new Map([
  ["Aces Electronic Co., Ltd.", "ACES"],
  ["AVX Corporation", "AVX"],
  ["Cyntec Co., Ltd.", "CYNTEC"],
  ["Darfon Electronic Corp", "DARFON"],
  ["Foxconn Interconnect Technology (USA), Inc.", "FIT"],
  ["Guangdong Viiyong Electronic Technology Co., Ltd.", "VIIYONG"],
  ["Guangdong Viiyong Electronics Technology Co., Ltd.", "VIIYONG"],
  ["Holy Stone Enterprise (Hong Kong) Co., Ltd.", "HOLYSTONE"],
  ["Infineon Technologies North America Corp.", "INFINEON"],
  ["Integrated Silicon Solution, Inc.", "ISSI"],
  ["Kemet Corporation", "KEMET"],
  ["KOA Corporation", "KOA"],
  ["Kyocera Corporation", "KYOCERA"],
  ["Lite-On Technology Corporation", "LITEON"],
  ["Molex-Japan Co., Ltd", "MOLEX"],
  ["Monolithic Power Systems, Inc.", "MPS"],
  ["Murata Manufacturing", "MURATA"],
  ["Murata Manufacturing Co., Ltd.", "MURATA"],
  ["NIC Components Corp.", "NIC"],
  ["ON Semiconductor Corporation", "ONSEMI"],
  ["Panasonic Corporation", "PANASONIC"],
  ["Panjit Semiconductor", "PANJIT"],
  ["Pulse Electronics", "PULSE"],
  ["Ralec Electronic Corporation", "RALEC"],
  ["Rohm Co., Ltd.", "ROHM"],
  ["Samsung Electro-Mechanics", "SAMSUNG"],
  ["Samsung Electro-Mechanics Co., Ltd.", "SAMSUNG"],
  ["Seiko Epson Corporation", "EPSON"],
  ["Silicon Laboratories Inc.", "SILABS"],
  ["STMicroelectronics", "ST"],
  ["Superworld Electronics (S) Pte Ltd", "SUPERWORLD"],
  ["TA-I Technology Co., Ltd.", "TAI"],
  ["Taiyo Yuden", "TAIYO"],
  ["Taiyo Yuden Co., Ltd.", "TAIYO"],
  ["Taiyo Yuden (U.S.A.) Inc.", "TAIYO"],
  ["TDK Corporation", "TDK"],
  ["TDK Corporation of America", "TDK"],
  ["Texas Instruments, Inc.", "TI"],
  ["Thin Film Technology Corporation", "TFT"],
  ["TXC Corporation", "TXC"],
  ["Vishay Americas Inc.", "VISHAY"],
  ["Vishay Companies Inc.", "VISHAY"],
  ["Vishay Intertechnology, Inc.", "VISHAY"],
  ["Walsin Technology", "WALSIN"],
  ["Walsin Technology Corporation", "WALSIN"],
  ["Walsin Technology Corporation USA", "WALSIN"],
  ["Wieson America Inc.", "WIESON"],
  ["Yageo Corporation", "YAGEO"],
].map(([name, code]) => [aliasKey(makerName(name)), code] as const));
function makerKey(s: string) {
  const key = makerName(s);
  return makerAliases.get(aliasKey(key)) ?? key;
}
// Only this full ordering code establishes the DII abbreviation. Keep original
// manufacturer labels for evidence and never extend the alias to related parts.
const diodesNames = new Set(["DII", "DIODES", "DIODESINCORPORATED"]);
export function sameMaker69(own: string, nv: string, code: string) {
  return own === nv || (code === "PI3USB221AZUAEX" && diodesNames.has(own) && diodesNames.has(nv));
}
// Keep punctuation and ordering suffixes. "MFG/X123-4" and "MFG/X1234" can be different parts.
const codeKey = (s: string) => normalized(s).replace(/\s+/g, "");
const valid = (s: string) => !!s && !/^(?:N\/?A|TBD|NONE|UNKNOWN|未提供|[-?]+)$/.test(normalized(s));
const pkg = /^(?:[A-Z]{0,4}(?:QFN|DFN|SON|SOT|SOD|SOP|SOIC|BGA|LGA|CSP|QFP)|PG-TSNP|SC-?70|DPAK)(?![A-Z])/i;

function makerWithoutCode(text: string) {
  const words = text.split(",")[0].split(/\s+/);
  const at = words.findIndex(word => pkg.test(word));
  // "DII UQFN-10 USB2.0 1:2" ends in an interface and channel ratio. Keep any
  // unknown trailing words so they cannot silently turn into a known maker.
  if (at > 0 && words.slice(at + 1).every(word => /^(?:USB\d+(?:\.\d+)?|\d+:\d+)$/.test(word))) {
    return words.slice(0, at).join(" ");
  }
  return words.filter(word => !pkg.test(word)).join(" ");
}

function entryOf(group: CompanyGroup, line: CompanyLine): Entry {
  const text = normalized(line.description).replace(/(?:\s*<G>|\s+[\d.]+%)+$/, "");
  const slash = text.indexOf("/");
  const suffix = slash < 0 ? "" : text.slice(slash + 1).trim();
  const maker = slash >= 0 ? text.slice(0, slash).trim() : makerWithoutCode(text);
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

const specText = (label: string, own: string, nv: string) => `${label}不同，69 寫 ${own}，NV 寫 ${nv}`;

function cautionFor(entry: Entry, nvDescription: string, nvMount: string) {
  const { line, group } = entry;
  const flags: string[] = [];
  if (!line.partNumber) flags.push("沒填 PEGA 料號");
  if (!/^(?:完全承認|已承認|APPROVED)$/i.test(line.approval)) flags.push(line.approval ? "公司在「承認狀態」填了「" + line.approval + "」" : "沒填是否已核准");
  if (group.notFitted) flags.push("原來的位號標了「不上件」");
  const left = parseOwnBomSpec(name69(line.name), line.description), right = parseBomSpec(electricalDescription69(nvDescription));
  const spec = compareBomSpecs(left, right);
  for (const diff of spec.differences) flags.push(specText(bomSpecFieldLabel(diff.field, left.kind), diff.own, diff.nv));
  if (spec.unsure.length) flags.push("看不出電阻單位是 mΩ 還是 MΩ");
  const mount = (s: string) => /^(SMT|SMD)$/i.test(s) ? "SMT" : /^(DIP|TH|THT|PTH|THROUGH[ -]?HOLE)$/i.test(s) ? "DIP" : "";
  const ownMount = mount(line.mount || group.mount);
  if (ownMount && mount(nvMount) && ownMount !== mount(nvMount)) flags.push(specText("安裝方式", line.mount || group.mount, nvMount));
  return flags.join("。");
}

export const auditCodes = (matches: SourceMatch[]) =>
  [...new Set(matches.map(match => match.line.partNumber).filter(Boolean))];
export const auditPartNumbers = (matches: SourceMatch[]) => auditCodes(matches).join("、");

export const positionText = (refs: readonly string[], beforeWord = false) =>
  refs.length > 2 ? `${refs[0]} 等 ${refs.length} 個位置` :
    refs.length ? refs.join("、") + (beforeWord ? " " : "") : "這個位置";

/** Keep each PEGA number next to the position(s) that actually list it, even for an alternate. */
export function otherPartText(matches: SourceMatch[], limit = 2) {
  const shown = matches.slice(0, Math.max(0, limit)).map(({ parent, line, source }) => {
    const where = parent.refs.length ? positionText(parent.refs, true) : `第 ${parent.line} 列`;
    const part = line.partNumber ? `PEGA ${line.partNumber}` : `第 ${line.line} 列沒填 PEGA 料號`;
    const role = line.line === parent.line ? "主料" : "替代料";
    return `NV 列的 ${source.mpn}，69 BOM 把它列為 ${where}的${role}（${part}${parent.notFitted ? "，標示不上件" : ""}）`;
  });
  if (matches.length > shown.length) shown.push(`另有 ${matches.length - shown.length} 筆`);
  return shown.join("。\n");
}

const fitSuffix = (a: string, b: string) =>
  a.length >= 5 && b.length > a.length && b.length - a.length <= 6 && b.startsWith(a);
export { entryOf, valid, makerKey, codeKey, fitSuffix };
const auxiliary = /(?:\b(?:LABEL|STICKER|SCREW|WASHER|CARTON|PACKAGING|BARE BOARD|BARE PCB|PCB(?!A))\b|標籤|螺絲|裸板|包材)/i;

function inspect(row: BomCompareRow, index: ReturnType<typeof buildIndex>, mcuNote?: string): CompanyAudit {
  if (row.nvConflict) return { kind: "incomplete", reason: row.nvConflict, action: "請核對 NV 原表的子組件及位號。", matches: [], candidates: [] };
  const { nv, companyA: group } = row;
  const local = group ? index.byGroup.get(group.line) ?? [] : [];
  const matches: SourceMatch[] = [], candidates: SourceMatch[] = [];
  const seen = new Set<number>();
  let suffix = "", makerConflict = "";
  const listed = sources69(nv?.sources ?? []).filter(source => valid(source.mpn));
  const paired = listed.filter(s => valid(s.manufacturer) && !s.ambiguousMaker);
  for (const source of paired) {
    const code = codeKey(source.mpn), maker = makerKey(source.manufacturer);
    if (!maker || !code) continue;
    for (const candidate of index.byCode.get(code) ?? []) {
      if (!sameMaker69(candidate.maker, maker, code) || seen.has(candidate.line.line)) continue;
      seen.add(candidate.line.line);
      const dest = candidate.group.line === group?.line ? matches : candidates;
      dest.push({ line: candidate.line, parent: candidate.group, source,
        caution: cautionFor(candidate, source.description || nv!.description, source.mount || nv!.mount) });
    }
    for (const entry of local) {
      if (!makerConflict && !sameMaker69(entry.maker, maker, code) && entry.codes.includes(code)) {
        const part = entry.line.partNumber ? "PEGA " + entry.line.partNumber : `69 第 ${entry.line.line} 列`;
        makerConflict = `${part} 和 NV 都寫了廠商料號 ${source.mpn}。廠牌這一欄，69 ${entry.maker ? "寫 " + entry.maker : "沒填"}，NV 寫 ${source.manufacturer}。`;
      }
      if (entry.maker !== maker || suffix) continue;
      const short = entry.codes.find(c => fitSuffix(c, code) || fitSuffix(code, c));
      if (short) suffix = `${entry.line === group ? "主料" : "替代料"}${entry.line.partNumber ? " " + entry.line.partNumber : ""} 的廠商料號結尾不同。69 寫 ${short}，NV 寫 ${source.mpn}。`;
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
  const diff = row.differences.map(d => specText(d.label, d.own, d.nv)).join("。");
  const atTarget = positionText(row.refs, true);
  const other = auxiliary.test(nv?.description ?? "") || auxiliary.test(group?.name ?? "");
  if (row.verdict === "fitted") return answer("placement",
    row.own?.notFitted ? "69 寫不用裝這顆料，NV 寫要裝。" : "69 寫要裝這顆料，NV 寫不用裝。",
    "先看電路圖，確認這個位號到底要不要裝這顆料。");
  if (!group || !nv) {
    const reason = group ? "只有 69 列出這個位號，NV 沒列。" : "只有 NV 列出這個位號，69 沒列。";
    return other ? answer("other", reason, "請看電路板、螺絲或包材是不是列在另一份清單裡。")
      : answer("placement", reason, "請看電路圖，確認這個位號是新增、刪除，還是改了編號。");
  }
  const main = matches.find(m => m.line.line === group.line);
  const alternate = matches.filter(m => m !== main);
  if (main) {
    const reason = "主料的廠牌和完整廠商料號都跟 NV 一樣。";
    if (diff || row.note || row.verdict === "unknown") return answer("verify", reason + (diff || row.note || "規格還要再確認") + "。", "請看原廠規格書，確認兩邊的品名和規格有沒有寫錯。");
    if (!main.line.partNumber || (main.line.approval && main.caution)) return answer("approval", reason + main.caution + "。", "請查 PEGA 料號，並確認公司有沒有核准這顆料。");
    return answer("main", reason + (main.caution ? main.caution + "。" : ""), "請看備料單，確認要用的料已經核准。");
  }
  if (alternate.length) {
    const clean = alternate.filter(m => !m.caution);
    const why = diff || row.note || (row.verdict === "unknown" ? row.summary : "") ||
      (!clean.length ? alternate[0].caution : "");
    if (why) return answer("altCheck", "替代料的廠牌和廠商料號跟 NV 一樣。" + (diff ? "主料的" : "") + why + "。", "請再查替代料的規格，以及公司有沒有核准這個位號用它。");
    return answer("alternate", `${atTarget}的主料跟 NV 清單不符。已核准的替代料中，有 ${clean.length} 顆的廠牌和料號都跟 NV 一樣，包括 ${clean[0].source.mpn}（PEGA ${clean[0].line.partNumber}）。`,
      `請看備料單，確認 ${atTarget}準備的是不是 NV 列的替代料（PEGA ${auditPartNumbers(clean)}）。`);
  }
  const needed = note || (mcu && /\bFW\b/i.test(nv.description)) ? "請確認這顆晶片由誰提供、是否要先燒錄程式，再查料號和韌體版本。" :
    /\bASR\b/i.test(nv.description) ? "除了阻值，也要查 NV 指定的廠牌、料號和 ASR 要求。" : "請確認 NV 有沒有核准用這顆料，或請負責人找 NV 清單上的料。";
  const specs = diff ? diff + "。" : "";
  if (other) return answer("other", "這項可能是電路板、標籤、螺絲或包材，跟 NV 沒對上。" + specs, "請查這項的料號，以及它在哪一份清單裡。");
  if (candidates.length) {
    const localParts = group.alternates.length ? "主料和替代料" : "主料";
    const why = `查過 ${atTarget}的${localParts}，沒找到廠牌和完整料號都跟 NV 一樣的料。`;
    return answer("elsewhere", why + specs + "\n" + otherPartText(candidates) + "。",
      `先查規格，再確認公司有沒有核准把料用在 ${positionText(row.refs)}。確認前不能直接換。`);
  }
  if (makerConflict) return answer("maker", makerConflict, "請查廠牌的全名，確認兩邊寫的是不是同一家。");
  if (suffix) return answer("verify", suffix, "請看原廠規格書，查料號最後幾個字代表什麼，確認封裝和等級是否一樣。");
  if (!paired.length || paired.length !== listed.length || !local.every(e => e.maker && e.codes.length)) {
    return answer("incomplete", "有些廠牌或廠商料號沒填完整，或看不出哪個料號是哪一家做的。" + specs, "請看 69 的品名和規格，再查 NV 的廠牌和廠商料號有沒有一一對上。");
  }
  const options = paired.slice(0, 2).map(s => s.manufacturer + " " + s.mpn).join("、") + (paired.length > 2 ? ` 等 ${paired.length} 筆` : "");
  return answer("missing", `NV 在 ${atTarget}列了 ${options}。整份 69 BOM 都找不到廠牌和廠商料號跟 NV 一樣的料。` + specs, needed);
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
