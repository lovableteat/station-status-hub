/**
 * BOM COMPARE: the own OrCAD BOM against the BOM NV supplies, reference designator by reference designator.
 * The two use different part numbers and describe the same part in different words, so a part is compared by what both
 * state: the electrical figures in the description, and whether the own manufacturer part is one NV lists.
 * Nothing is called different, or the same, on a figure only one side states.
 */
import { electricalDescription69, name69, sources69 } from "./bom69Scope.ts";
import { compareBomSpecs, parseBomSpec, parseOwnBomSpec, bomSpecFieldLabel, bomSpecKindFromRef, type BomSpec, type BomSpecField } from "./bomCompareSpec.ts";
import { compareRefs, individualNvSources, type NvBomItem, type NvBomSource, type OwnBom, type OwnBomPart, type NvBomRead } from "./bomCompareSources.ts";
import { compareModes, lineSignature, type CompanyGroup, type CompanyInfo, type CompareMode } from "./bomCompare69.ts";
import { entryOf, auditCompanySources, auditLabels, type AuditKind, type AuditTotals, type CompanyAudit } from "./bomCompare69Audit.ts";
import type { NvBomSheet } from "./nvBomCompare.ts";
import type { Group69Decision } from "./bom69Decision.ts";

export const BOM_COMPARE_VERDICTS = [
  { key: "spec", label: "規格不同", hint: "兩邊都寫了的數值對不上：容值、阻值、耐壓、尺寸、介質、誤差、功率或安裝方式" },
  { key: "fitted", label: "上件不同", hint: "一邊標不上件，另一邊有上件" },
  { key: "mpn", label: "廠商料號不同", hint: "我的 BOM 寫了廠商料號，但它不在 NV 列的廠商料號裡" },
  { key: "ownOnly", label: "只有我有", hint: "這個位號在我的 BOM 有上件，NV 的 BOM 沒有" },
  { key: "nvOnly", label: "只有 NV 有", hint: "這個位號在 NV 的 BOM 有，我的 BOM 沒有" },
  { key: "unknown", label: "要人工看", hint: "兩邊沒有寫到同一種可以對的資料，系統不判斷" },
  { key: "same", label: "相同", hint: "廠商料號對得上，或兩邊都寫了的數值全部一樣" },
] as const;
const COMPANY_VERDICTS = [
  { key: "part", label: "主料更換", hint: "同一位號的主件料號不同，包含主替料互換" },
  { key: "fitted", label: "上件不同", hint: "A、B 的上件狀態不同" },
  { key: "alternate", label: "替代料異動", hint: "主料相同，替代料有增減或資料變更" },
  { key: "spec", label: "資料變更", hint: "品名、規格、打件方式或承認狀態有變更" },
  { key: "qty", label: "用量不同", hint: "兩邊的組成用量不同" },
  { key: "ownOnly", label: "移除位號", hint: "只有基準 A 有這個位號" },
  { key: "nvOnly", label: "新增位號", hint: "只有新版 B 有這個位號" },
  { key: "unknown", label: "要人工看", hint: "缺少主件料號，無法確認是否換料" },
  { key: "same", label: "相同", hint: "位號、主料、替代料與上件資料一致" },
] as const;
export type BomCompareVerdict = (typeof COMPANY_VERDICTS[number] | typeof BOM_COMPARE_VERDICTS[number])["key"];
export function bomCompareVerdicts(mode: CompareMode = "orcad-nv") {
  return mode === "69-69" ? COMPANY_VERDICTS : BOM_COMPARE_VERDICTS;
}
export const bomCompareVerdictLabel = (verdict: BomCompareVerdict, mode?: CompareMode) =>
  bomCompareVerdicts(mode).find(entry => entry.key === verdict)?.label ?? verdict;

export interface BomCompareDifference { label: string; own: string; nv: string }
export interface BomCompareOwnSide { partNumber: string; name: string; description: string; mount: string; maker: string; mpn: string; notFitted: boolean; optional: string }
export interface BomCompareNvSide { row: number; partNumber: string; description: string; mount: string; qty: string; notFitted: boolean; sources: NvBomSource[] }
export interface BomCompareRow {
  nvConflict?: string;
  /** Present on 69/NV group results. Primary-only comparisons are retained for review identities. */
  group69?: Group69Decision;
  audit?: CompanyAudit;
  mode?: CompareMode;
  companyA?: CompanyGroup;
  companyB?: CompanyGroup;
  id: string;
  verdict: BomCompareVerdict;
  refs: string[];
  own?: BomCompareOwnSide;
  nv?: BomCompareNvSide;
  differences: BomCompareDifference[];
  /** The figures both sides state, by their label. */
  compared: string[];
  /** Keep the actual values and unit ambiguities available for the detailed Excel report. */
  specs?: { own: BomSpec; nv: BomSpec; unsure: BomSpecField[] };
  /** same: an NV part number is written in the own BOM. near: one is the other with a packing suffix. */
  mpn: "same" | "near" | "different" | "none";
  mpnMatch?: string;
  /** One line a person can read without opening the row. */
  summary: string;
  /** Something worth a look that is not a difference between the two BOMs. */
  note?: string;
}
export interface BomCompareResult {
  aml?: NvBomRead["aml"];
  audit?: AuditTotals;
  mode?: CompareMode;
  companyA?: CompanyInfo;
  companyB?: CompanyInfo;
  rows: BomCompareRow[];
  counts: Record<BomCompareVerdict, { rows: number; refs: number }>;
  refs: { own: number; nv: number; both: number };
  /** NV lines without a reference designator (screws, labels, the bare board): they cannot be compared by position. */
  unplaced: NvBomItem[];
  warnings: string[];
}

const key = (value: string) => value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const PACKAGE = /^[A-Z0-9-]{0,4}(?:QFN|DFN|SON|SOT|SOD|SOP|SOIC|BGA|LGA|CSP|SC-?70|QFP|DPAK)(?![A-Z])/;
const isPackage = (value: string) => PACKAGE.test(value.toUpperCase().trim());
const digits = (value: string) => value.replace(/\D/g, "").length;

/** 「ACME/CAP0402X7R104K」 names a maker and a part; 「DEMOCHIP/VQFN-28」 names a maker and a package. */
function ownMakerPart(description: string): { maker: string; mpn: string } {
  const split = /^([^/]{1,30})\/(.+)$/.exec(description.trim());
  if (!split) return { maker: "", mpn: "" };
  const part = split[2].trim();
  return { maker: split[1].trim(), mpn: !isPackage(part) && key(part).length >= 5 && /\d/.test(part) ? part : "" };
}

/** A device type written in the name: 「CLOCK BUFFER DEMO1204REXR」. Passives never carry one there. */
function partInName(name: string) {
  return name.split(/\s+/).find(token => {
    const value = key(token);
    return /^[A-Z]/.test(value) && value.length >= 8 && digits(value) >= 2 && value.length - digits(value) >= 3 && !isPackage(token);
  }) ?? "";
}

// Both NV modes judge the primary part. The 69 source audit runs after verdicts and counts are final.
type PrimaryPart = Omit<OwnBomPart, "company">;
function compareParts(own: PrimaryPart, ownSpec: BomSpec, sources: ReturnType<typeof individualNvSources>): Pick<BomCompareRow, "mpn" | "mpnMatch"> & { ownPart: string; maker: string } {
  const { maker, mpn } = ownMakerPart(own.description);
  const ownPart = mpn || (ownSpec.kind ? "" : partInName(own.name));
  const fields = [key(own.name), key(own.description)];
  const tokens = `${own.name} ${own.description}`.split(/[\s/]+/).map(key).filter(token => token.length >= 6 && /\d/.test(token) && /[A-Z]/.test(token));
  const listed = sources.filter(source => source.mpn);
  const requested = ownPart.trim().toUpperCase();
  const exact = listed.find(s => s.fromList && s.mpn.toUpperCase() === requested);
  if (exact) return { mpn: "same", mpnMatch: exact.mpn, ownPart, maker };
  let near: string | undefined;
  for (const { mpn: part, fromList } of listed) {
    const value = key(part);
    if (value.length < 5 || !/\d/.test(value)) continue;
    // Preserve the historical single-MPN rules. A new list match must identify the entire part.
    const written = fromList && mpn ? value === key(ownPart) :
      fields.some(field => value.length >= 7 ? field.includes(value) : field === value);
    if (written || tokens.includes(value)) return { mpn: "same", mpnMatch: part, ownPart, maker };
    // 「DEMO6408AHK」 for 「DEMO6408AHKX」, 「DEMO1G07GW」 for 「DEMO1G07GW,125」: the same device with a packing suffix.
    if (!near && tokens.some(token => value.startsWith(token) && token.length >= value.length * 0.7)) near = part;
  }
  if (near) return { mpn: "near", mpnMatch: near, ownPart, maker };
  return { mpn: listed.length && ownPart ? "different" : "none", ownPart, maker };
}

const mountKind = (value: string) => /^(?:SMD|SMT)$/i.test(value.trim()) ? "SMT" : /^(?:DIP|THT|TH|PTH|THROUGH[ -]?HOLE)$/i.test(value.trim()) ? "DIP" : "";
const listSources = (sources: NvBomSource[], limit = 3) => {
  const parts = sources.filter(source => source.mpn).map(source => [source.manufacturer, source.mpn].filter(Boolean).join(" "));
  return parts.length > limit ? `${parts.slice(0, limit).join("、")} 等 ${parts.length} 個` : parts.join("、");
};

function judge(refs: string[], own: OwnBomPart, item: NvBomItem, is69 = false): Omit<BomCompareRow, "id" | "refs"> {
  const hint = bomSpecKindFromRef(refs[0]);
  const description = is69 ? electricalDescription69(item.description) : item.description;
  const name = is69 ? name69(own.name) : own.name;
  const ownSpec = parseOwnBomSpec(name, own.description), nvSpec = parseBomSpec(description);
  // A description that names no kind (「0.1U 16V 0402」) is read as what the reference says it is.
  const filled = (spec: BomSpec, source: string) => spec.kind || !hint ? spec : parseBomSpec(`${hint === "capacitor" ? "CAP" : "RES"} ${source}`);
  const left = filled(ownSpec, name), right = filled(nvSpec, description);
  const spec = compareBomSpecs(left, right);
  const kind = left.kind === right.kind ? left.kind : undefined;
  const label = (field: BomSpecField) => bomSpecFieldLabel(field, kind);
  const differences: BomCompareDifference[] = spec.differences.map(difference => ({ label: label(difference.field), own: difference.own, nv: difference.nv }));
  const compared = spec.compared.map(label);
  const ownMount = mountKind(own.mount), nvMount = mountKind(item.mount);
  if (ownMount && nvMount) {
    compared.push("安裝方式");
    if (ownMount !== nvMount) differences.push({ label: "安裝方式", own: own.mount, nv: item.mount });
  }
  const sources = is69 ? sources69(item.sources) : individualNvSources(item.sources);
  const parts = compareParts(own, left, sources);
  if (is69 && own.company && !left.kind) {
    const entry = entryOf(own.company, own.company);
    if (entry.codes.length === 1 && entry.maker) {
      parts.maker = entry.maker;
      parts.ownPart = entry.codes[0];
    }
  }
  // The own BOM states the size twice; when the two disagree neither can be trusted without a look.
  const nameSize = parseBomSpec(name).size, noteSize = parseBomSpec(own.description, { sizeOnly: true }).size;
  const note = nameSize && noteSize && nameSize !== noteSize ? `我的 BOM 自己寫了兩種尺寸：品名 ${nameSize}，Description ${noteSize}` : "";
  const side = {
    ...(note ? { note } : {}),
    own: { partNumber: own.partNumber, name: own.name, description: own.description, mount: own.mount, maker: parts.maker, mpn: parts.ownPart, notFitted: own.notFitted, optional: own.optional },
    nv: { row: item.row, partNumber: item.partNumber, description: item.description, mount: item.mount, qty: item.qty, notFitted: item.notFitted, sources: item.sources },
    differences, compared, specs: { own: left, nv: right, unsure: spec.unsure },
    mpn: parts.mpn, ...(parts.mpnMatch ? { mpnMatch: parts.mpnMatch } : {}),
  };
  if (own.notFitted !== item.notFitted) {
    return { ...side, verdict: "fitted", summary: own.notFitted ? `我標不上件（Optional = ${own.optional}），NV 有上件` : "NV 標不上件，我有上件" };
  }
  const partNote = parts.mpn === "different" ? `我寫的 ${[parts.maker, parts.ownPart].filter(Boolean).join(" ")} 不在 NV 列的廠商料號裡` : "";
  if (differences.length) {
    return { ...side, verdict: "spec", summary: [differences.map(difference => `${difference.label}：我 ${difference.own}，NV ${difference.nv}`).join("；"), partNote, parts.mpn === "same" ? "廠商料號卻相同，請看哪一邊的描述寫錯" : ""].filter(Boolean).join("；") };
  }
  const figures = spec.compared.filter(field => field !== "kind").map(label);
  if (spec.unsure.length) {
    return { ...side, verdict: "unknown", summary: "阻值一邊可能是 mΩ、一邊可能是 MΩ（大寫的 M 兩種都有人用），系統分不出來" };
  }
  if (parts.mpn === "different") {
    return { ...side, verdict: "mpn", summary: `${partNote}（NV：${listSources(item.sources)}）${figures.length ? `；${figures.join("、")}相同` : ""}` };
  }
  if (parts.mpn === "same") return { ...side, verdict: "same", summary: `廠商料號相同（${parts.mpnMatch}）` };
  if (parts.mpn === "near") return { ...side, verdict: "same", summary: `廠商料號是同一顆的不同寫法（NV：${parts.mpnMatch}）` };
  if (spec.compared.includes("value")) return { ...side, verdict: "same", summary: `${figures.join("、")}相同；我的 BOM 沒寫廠商料號，沒比廠商` };
  return { ...side, verdict: "unknown", summary: figures.length
    ? `只對得到${figures.join("、")}（相同），沒有數值也沒有廠商料號可以對`
    : "我的 BOM 沒寫廠商料號，兩邊的描述也沒有可以對的數值" };
}

function judge69(a: CompanyGroup, b: CompanyGroup): Omit<BomCompareRow, "id" | "refs"> {
  const differences: BomCompareDifference[] = [];
  const normalized = (s: string) => s.trim().toUpperCase();
  const diff = (label: string, own: string, nv: string) => {
    if (normalized(own) !== normalized(nv)) differences.push({ label, own: own || "—", nv: nv || "—" });
  };
  const altMap = (g: CompanyGroup) => new Map(g.alternates.map(alt => [normalized(alt.partNumber), alt]));
  const before = altMap(a), after = altMap(b);
  const removed = [...before.keys()].filter(key => !after.has(key)).sort();
  const added = [...after.keys()].filter(key => !before.has(key)).sort();
  const changed = [...before.keys()].filter(key => after.has(key) && lineSignature(before.get(key)!) !== lineSignature(after.get(key)!)).sort();
  const replaced = normalized(a.partNumber) !== normalized(b.partNumber);
  const fitted = a.notFitted !== b.notFitted;
  const missing = !a.partNumber || !b.partNumber;
  const swapped = replaced && before.has(normalized(b.partNumber)) && after.has(normalized(a.partNumber));
  const newAlts = added.filter(key => !swapped || key !== normalized(a.partNumber));
  const lostAlts = removed.filter(key => !swapped || key !== normalized(b.partNumber));
  diff("主件料號", a.partNumber, b.partNumber);
  diff("上件", a.notFitted ? "不上件" : "上件", b.notFitted ? "不上件" : "上件");
  const start = differences.length;
  diff("品名", a.name, b.name);
  diff("規格", a.description, b.description);
  diff("打件方式", a.mount, b.mount);
  diff("承認狀態", a.approval, b.approval);
  const fields = differences.slice(start).map(d => d.label);
  diff("組成用量", a.qty, b.qty);
  if (added.length || removed.length) diff("替代料", removed.join("、"), added.join("、"));
  for (const key of changed) {
    const info = (map: typeof before) => lineSignature(map.get(key)!).split("\t").slice(1).filter(Boolean).join(" · ");
    diff(key, info(before), info(after));
  }
  const verdict = missing ? "unknown" : fitted ? "fitted" : replaced ? "part" :
    added.length || removed.length || changed.length ? "alternate" : fields.length ? "spec" : a.qty !== b.qty ? "qty" : "same";
  const summary = [
    missing ? "缺主件料號" : replaced ? `${swapped ? "主替互換 " : ""}${a.partNumber} → ${b.partNumber}` : "",
    fitted ? a.notFitted ? "不上件 → 上件" : "上件 → 不上件" : "",
    newAlts.length ? "新增替代料 " + newAlts.join("、") : "",
    lostAlts.length ? "移除替代料 " + lostAlts.join("、") : "",
    changed.length ? "替代料資料變更 " + changed.join("、") : "",
    !replaced && fields.length ? fields.join("、") + "變更" : "",
    a.qty !== b.qty ? `用量 ${a.qty || "—"} → ${b.qty || "—"}` : "",
  ].filter(Boolean).join("；") || (before.size ? `主料與 ${before.size} 筆替代料一致` : "主料與用量一致");
  return {
    verdict, summary, differences, compared: ["主件料號", "品名", "規格", "組成用量", "打件方式", "承認狀態", "替代料"], mpn: "none",
    own: { partNumber: a.partNumber, name: a.name, description: a.description, mount: a.mount, notFitted: a.notFitted, optional: a.optional, ...ownMakerPart(a.description) },
    nv: { row: b.line, partNumber: b.partNumber, description: b.name, mount: b.mount, qty: b.qty, notFitted: b.notFitted, sources: [] },
  };
}

/** A move hint never counts as a match. Reuse the 69 audit's exact maker/MPN
 * index instead of comparing every pair of missing positions on large boards. */
function hintCompanyMoves(rows: BomCompareRow[]) {
  const byLine = new Map<number, BomCompareRow>();
  const suffix = new Map<BomCompareRow, string>();
  for (const row of rows) {
    if (row.verdict !== "ownOnly" && row.verdict !== "nvOnly") continue;
    // CPU instances may use the same part at C25_C0P9 and C25_C1P9.
    const endings = new Set(row.refs.map(ref => ref.match(/_.+$/)?.[0] ?? ""));
    if (endings.size !== 1) continue;
    suffix.set(row, [...endings][0]);
    if (row.verdict === "ownOnly" && row.companyA) byLine.set(row.companyA.line, row);
  }
  const pairs = new Map<BomCompareRow, Set<BomCompareRow>>();
  const link = (a: BomCompareRow, b: BomCompareRow) => {
    if (!pairs.has(a)) pairs.set(a, new Set());
    pairs.get(a)!.add(b);
  };
  for (const [right, ending] of suffix) {
    if (right.verdict !== "nvOnly") continue;
    for (const candidate of right.audit?.candidates ?? []) {
      const left = byLine.get(candidate.parent.line);
      if (!left || suffix.get(left) !== ending) continue;
      link(left, right);
      link(right, left);
    }
  }
  for (const [row, matches] of pairs) {
    if (matches.size !== 1) continue;
    const [other] = matches;
    if (pairs.get(other)?.size !== 1) continue;
    const list = other.refs.slice(0, 3).join("、") + (other.refs.length > 3 ? " 等 " + other.refs.length + " 個位號" : "");
    row.note = (row.verdict === "ownOnly" ? "NV 的 " : "69 BOM 的 ") + list + " 也列了相同廠牌和廠商料號，請確認位號是否更改。";
  }
}

export function compareBoms(own: OwnBom, nv: NvBomRead, sheets?: NvBomSheet[]): BomCompareResult {
  const mode: CompareMode = nv.company ? "69-69" : own.company ? "69-nv" : "orcad-nv";
  const verdicts = bomCompareVerdicts(mode);
  const order = new Map<BomCompareVerdict, number>();
  verdicts.forEach((entry, index) => order.set(entry.key, index));
  const nvByRef = new Map<string, NvBomItem>();
  for (const item of nv.items) for (const ref of item.refs) nvByRef.set(ref, item);
  const ownByRef = new Map(own.parts.map(part => [part.ref, part]));
  const groups = new Map<string, { refs: string[]; own?: OwnBomPart; item?: NvBomItem }>();
  const add = (id: string, ref: string, part?: OwnBomPart, item?: NvBomItem) => {
    const group = groups.get(id);
    if (group) group.refs.push(ref); else groups.set(id, { refs: [ref], own: part, item });
  };
  let both = 0, idle = 0;
  for (const part of own.parts) {
    const item = nvByRef.get(part.ref);
    const ownId = part.company ? "69:" + part.line : JSON.stringify([part.partNumber, part.name, part.description, part.mount, part.optional]);
    if (item) { both++; add(`${item.placementKey ?? item.row}|${ownId}`, part.ref, part, item); }
    // Drawn but not fitted, and NV does not list it either: the two agree, there is nothing to show.
    else if (part.notFitted && !nv.company) idle++;
    else add(`own|${ownId}`, part.ref, part);
  }
  for (const item of nv.items) for (const ref of item.refs) if (!ownByRef.has(ref) && (!item.notFitted || nv.company)) add(`nv|${item.placementKey ?? item.row}`, ref, undefined, item);

  const rows: BomCompareRow[] = [];
  const ownOnly: Array<{ row: BomCompareRow; part: OwnBomPart }> = [], nvOnly: Array<{ row: BomCompareRow; item: NvBomItem }> = [];
  for (const [id, group] of groups) {
    const refs = group.refs.sort(compareRefs);
    const company = own.company ? { mode, companyA: group.own?.company, companyB: group.item?.company } : {};
    if (group.item?.conflict) {
      const { row, partNumber, description, mount, qty, notFitted, sources, conflict } = group.item;
      const own = group.own;
      rows.push({ id, refs, ...company, verdict: "unknown", nvConflict: conflict, summary: conflict, mpn: "none",
        differences: [], compared: [], nv: { row, partNumber, description, mount, qty, notFitted, sources },
        own: own && { ...own, ...ownMakerPart(own.description) } });
      continue;
    }
    if (group.own && group.item) {
      const judged = group.own.company && group.item.company ? judge69(group.own.company, group.item.company) : judge(refs, group.own, group.item, mode === "69-nv");
      rows.push({ id, refs, ...company, ...judged }); continue;
    }
    if (group.own) {
      const { maker, mpn } = ownMakerPart(group.own.description);
      const row: BomCompareRow = { id, refs, ...company, verdict: "ownOnly", differences: [], compared: [], mpn: "none", summary: nv.company ? "B 已移除 " + group.own.partNumber : "NV 的 BOM 沒有這個位號",
        own: { partNumber: group.own.partNumber, name: group.own.name, description: group.own.description, mount: group.own.mount, maker, mpn, notFitted: group.own.notFitted, optional: group.own.optional } };
      rows.push(row); ownOnly.push({ row, part: group.own });
      continue;
    }
    const item = group.item!;
    const row: BomCompareRow = { id, refs, ...company, verdict: "nvOnly", differences: [], compared: [], mpn: "none", summary: nv.company ? "B 新增 " + item.partNumber : compareModes[mode].left + " 沒有這個位號",
      nv: { row: item.row, partNumber: item.partNumber, description: item.description, mount: item.mount, qty: item.qty, notFitted: item.notFitted, sources: item.sources } };
    rows.push(row); nvOnly.push({ row, item });
  }
  // One part too many on each side is often the same part under two references (R12 here, R13 there).
  // Said as a hint, and only when each has exactly one such counterpart.
  const alike = (part: OwnBomPart, refs: string[], item: NvBomItem) => {
    const verdict = judge(refs, part, item);
    return verdict.mpn === "same" || verdict.mpn === "near" || verdict.verdict === "same";
  };
  const pairs = mode !== "orcad-nv" ? [] : ownOnly.flatMap(left => nvOnly.filter(right => alike(left.part, left.row.refs, right.item)).map(right => ({ left, right })));
  for (const { left, right } of pairs) {
    if (pairs.filter(pair => pair.left === left).length !== 1 || pairs.filter(pair => pair.right === right).length !== 1) continue;
    const list = (refs: string[]) => refs.length > 3 ? `${refs.slice(0, 3).join("、")} 等 ${refs.length} 個` : refs.join("、");
    left.row.note = `NV 多出來的 ${list(right.row.refs)} 看起來是同一顆料，可能只是位號不同`;
    right.row.note = `我多出來的 ${list(left.row.refs)} 看起來是同一顆料，可能只是位號不同`;
  }
  rows.sort((left, right) => order.get(left.verdict)! - order.get(right.verdict)! || compareRefs(left.refs[0], right.refs[0]));
  const counts = Object.fromEntries(verdicts.map(entry => [entry.key, { rows: 0, refs: 0 }])) as BomCompareResult["counts"];
  for (const row of rows) { counts[row.verdict].rows++; counts[row.verdict].refs += row.refs.length; }
  const warnings = [...own.warnings.map(s => own.company ? compareModes[mode].left + " · " + s : s), ...nv.warnings.map(s => nv.company ? compareModes[mode].right + " · " + s : s)];
  if (idle) warnings.push(`我的 BOM 有 ${idle} 個位號標不上件，NV 也沒有列，兩邊一致，沒有列在結果裡。`);
  const audit = mode === "69-nv" ? auditCompanySources(rows, own, sheets) : undefined;
  if (mode === "69-nv") hintCompanyMoves(rows);
  return { ...(own.company ? { mode, companyA: own.company, companyB: nv.company, audit } : {}), ...(nv.aml && { aml: nv.aml }),
    rows, counts, refs: { own: own.parts.length, nv: nvByRef.size, both }, unplaced: nv.unplaced, warnings };
}

export interface BomCompareFilter { query: string; verdict: BomCompareVerdict | "all" | "different"; audit?: AuditKind | "candidates" }
/** 「different」 is everything a person has to look at: all but 相同. */
export function filterBomCompareRows(rows: readonly BomCompareRow[], filter: BomCompareFilter) {
  const words = filter.query.normalize("NFKC").toUpperCase().split(/\s+/).filter(Boolean);
  // Explicit row queries must not swallow numeric PEGA or NV part numbers.
  const line = /^(69|NV)(?:\s+| *第 *|(?=\d+ *列$))(\d+) *列?$/.exec(words.join(" "));
  return rows.filter(row => {
    if (filter.audit === "candidates" ? !row.audit?.candidates.length : filter.audit && row.audit?.kind !== filter.audit) return false;
    if (filter.verdict === "different" ? row.verdict === "same" : filter.verdict !== "all" && row.verdict !== filter.verdict) return false;
    if (!words.length) return true;
    if (row.audit && line) return line[1] === "NV" ? row.nv?.row === Number(line[2]) || !!row.nv?.sources.some(s => s.row === Number(line[2])) :
      row.companyA?.line === Number(line[2]) || !!row.companyA?.alternates.some(a => a.line === Number(line[2])) ||
      row.audit.candidates.some(c => c.line.line === Number(line[2]) || c.parent.line === Number(line[2]));
    const haystack = [row.refs.join(" "), row.summary, row.note, row.own?.partNumber, row.own?.name, row.own?.description, row.nv?.partNumber, row.nv?.description,
      ...(row.audit ? [auditLabels[row.audit.kind], row.audit.reason, row.audit.action, row.audit.note,
        ...row.audit.candidates.flatMap(c => [c.parent.partNumber, lineSignature(c.line)])] : []),
      row.companyB?.description, ...[row.companyA, row.companyB].flatMap(g => g?.alternates.map(lineSignature) ?? []),
      ...(row.nv?.sources.flatMap(source => [source.manufacturer, source.mpn, source.partNumber]) ?? [])].filter(Boolean).join(" ").toUpperCase();
    return words.every(word => haystack.includes(word));
  });
}

export const bomCompareSourceList = listSources;
