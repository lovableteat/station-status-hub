/**
 * BOM COMPARE: the own OrCAD BOM against the BOM NV supplies, reference designator by reference designator.
 * The two use different part numbers and describe the same part in different words, so a part is compared by what both
 * state: the electrical figures in the description, and whether the own manufacturer part is one NV lists.
 * Nothing is called different, or the same, on a figure only one side states.
 */
import { compareBomSpecs, parseBomSpec, parseOwnBomSpec, bomSpecFieldLabel, bomSpecKindFromRef, type BomSpec, type BomSpecField } from "./bomCompareSpec.ts";
import { compareRefs, type NvBomItem, type NvBomSource, type OwnBom, type OwnBomPart, type NvBomRead } from "./bomCompareSources.ts";

export const BOM_COMPARE_VERDICTS = [
  { key: "spec", label: "規格不同", hint: "兩邊都寫了的數值對不上：容值、阻值、耐壓、尺寸、介質、誤差、功率或安裝方式" },
  { key: "fitted", label: "上件不同", hint: "一邊標不上件，另一邊有上件" },
  { key: "mpn", label: "廠商料號不同", hint: "我的 BOM 寫了廠商料號，但它不在 NV 列的廠商料號裡" },
  { key: "ownOnly", label: "只有我有", hint: "這個位號在我的 BOM 有上件，NV 的 BOM 沒有" },
  { key: "nvOnly", label: "只有 NV 有", hint: "這個位號在 NV 的 BOM 有，我的 BOM 沒有" },
  { key: "unknown", label: "要人工看", hint: "兩邊沒有寫到同一種可以對的資料，系統不判斷" },
  { key: "same", label: "相同", hint: "廠商料號對得上，或兩邊都寫了的數值全部一樣" },
] as const;
export type BomCompareVerdict = typeof BOM_COMPARE_VERDICTS[number]["key"];
export const bomCompareVerdictLabel = (verdict: BomCompareVerdict) => BOM_COMPARE_VERDICTS.find(entry => entry.key === verdict)!.label;

export interface BomCompareDifference { label: string; own: string; nv: string }
export interface BomCompareOwnSide { partNumber: string; name: string; description: string; mount: string; maker: string; mpn: string; notFitted: boolean; optional: string }
export interface BomCompareNvSide { row: number; partNumber: string; description: string; mount: string; qty: string; notFitted: boolean; sources: NvBomSource[] }
export interface BomCompareRow {
  id: string;
  verdict: BomCompareVerdict;
  refs: string[];
  own?: BomCompareOwnSide;
  nv?: BomCompareNvSide;
  differences: BomCompareDifference[];
  /** The figures both sides state, by their label. */
  compared: string[];
  /** same: an NV part number is written in the own BOM. near: one is the other with a packing suffix. */
  mpn: "same" | "near" | "different" | "none";
  mpnMatch?: string;
  /** One line a person can read without opening the row. */
  summary: string;
  /** Something worth a look that is not a difference between the two BOMs. */
  note?: string;
}
export interface BomCompareResult {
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

function compareParts(own: OwnBomPart, ownSpec: BomSpec, sources: NvBomSource[]): Pick<BomCompareRow, "mpn" | "mpnMatch"> & { ownPart: string; maker: string } {
  const { maker, mpn } = ownMakerPart(own.description);
  const ownPart = mpn || (ownSpec.kind ? "" : partInName(own.name));
  const fields = [key(own.name), key(own.description)];
  const tokens = `${own.name} ${own.description}`.split(/[\s/]+/).map(key).filter(token => token.length >= 6 && /\d/.test(token) && /[A-Z]/.test(token));
  const listed = sources.map(source => source.mpn).filter(Boolean);
  let near: string | undefined;
  for (const part of listed) {
    const value = key(part);
    if (value.length < 5 || !/\d/.test(value)) continue;
    if (fields.some(field => value.length >= 7 ? field.includes(value) : field === value) || tokens.includes(value)) return { mpn: "same", mpnMatch: part, ownPart, maker };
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

function judge(refs: string[], own: OwnBomPart, item: NvBomItem): Omit<BomCompareRow, "id" | "refs"> {
  const hint = bomSpecKindFromRef(refs[0]);
  const ownSpec = parseOwnBomSpec(own.name, own.description), nvSpec = parseBomSpec(item.description);
  // A description that names no kind (「0.1U 16V 0402」) is read as what the reference says it is.
  const filled = (spec: BomSpec, source: string) => spec.kind || !hint ? spec : parseBomSpec(`${hint === "capacitor" ? "CAP" : "RES"} ${source}`);
  const left = filled(ownSpec, own.name), right = filled(nvSpec, item.description);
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
  const parts = compareParts(own, left, item.sources);
  // The own BOM states the size twice; when the two disagree neither can be trusted without a look.
  const nameSize = parseBomSpec(own.name).size, noteSize = parseBomSpec(own.description, { sizeOnly: true }).size;
  const note = nameSize && noteSize && nameSize !== noteSize ? `我的 BOM 自己寫了兩種尺寸：品名 ${nameSize}，Description ${noteSize}` : "";
  const side = {
    ...(note ? { note } : {}),
    own: { partNumber: own.partNumber, name: own.name, description: own.description, mount: own.mount, maker: parts.maker, mpn: parts.ownPart, notFitted: own.notFitted, optional: own.optional },
    nv: { row: item.row, partNumber: item.partNumber, description: item.description, mount: item.mount, qty: item.qty, notFitted: item.notFitted, sources: item.sources },
    differences, compared, mpn: parts.mpn, ...(parts.mpnMatch ? { mpnMatch: parts.mpnMatch } : {}),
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

const VERDICT_ORDER = new Map(BOM_COMPARE_VERDICTS.map((entry, index) => [entry.key, index]));

export function compareBoms(own: OwnBom, nv: NvBomRead): BomCompareResult {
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
    const ownId = JSON.stringify([part.partNumber, part.name, part.description, part.mount, part.optional]);
    if (item) { both++; add(`${item.row}|${ownId}`, part.ref, part, item); }
    // Drawn but not fitted, and NV does not list it either: the two agree, there is nothing to show.
    else if (part.notFitted) idle++;
    else add(`own|${ownId}`, part.ref, part);
  }
  for (const item of nv.items) for (const ref of item.refs) if (!ownByRef.has(ref) && !item.notFitted) add(`nv|${item.row}`, ref, undefined, item);

  const rows: BomCompareRow[] = [];
  const ownOnly: Array<{ row: BomCompareRow; part: OwnBomPart }> = [], nvOnly: Array<{ row: BomCompareRow; item: NvBomItem }> = [];
  for (const [id, group] of groups) {
    const refs = group.refs.sort(compareRefs);
    if (group.own && group.item) { rows.push({ id, refs, ...judge(refs, group.own, group.item) }); continue; }
    if (group.own) {
      const { maker, mpn } = ownMakerPart(group.own.description);
      const row: BomCompareRow = { id, refs, verdict: "ownOnly", differences: [], compared: [], mpn: "none", summary: "NV 的 BOM 沒有這個位號",
        own: { partNumber: group.own.partNumber, name: group.own.name, description: group.own.description, mount: group.own.mount, maker, mpn, notFitted: false, optional: group.own.optional } };
      rows.push(row); ownOnly.push({ row, part: group.own });
      continue;
    }
    const item = group.item!;
    const row: BomCompareRow = { id, refs, verdict: "nvOnly", differences: [], compared: [], mpn: "none", summary: "我的 BOM 沒有這個位號",
      nv: { row: item.row, partNumber: item.partNumber, description: item.description, mount: item.mount, qty: item.qty, notFitted: item.notFitted, sources: item.sources } };
    rows.push(row); nvOnly.push({ row, item });
  }
  // One part too many on each side is often the same part under two references (R12 here, R13 there).
  // Said as a hint, and only when each has exactly one such counterpart.
  const alike = (part: OwnBomPart, refs: string[], item: NvBomItem) => {
    const verdict = judge(refs, part, item);
    return verdict.mpn === "same" || verdict.mpn === "near" || verdict.verdict === "same";
  };
  const pairs = ownOnly.flatMap(left => nvOnly.filter(right => alike(left.part, left.row.refs, right.item)).map(right => ({ left, right })));
  for (const { left, right } of pairs) {
    if (pairs.filter(pair => pair.left === left).length !== 1 || pairs.filter(pair => pair.right === right).length !== 1) continue;
    const list = (refs: string[]) => refs.length > 3 ? `${refs.slice(0, 3).join("、")} 等 ${refs.length} 個` : refs.join("、");
    left.row.note = `NV 多出來的 ${list(right.row.refs)} 看起來是同一顆料，可能只是位號不同`;
    right.row.note = `我多出來的 ${list(left.row.refs)} 看起來是同一顆料，可能只是位號不同`;
  }
  rows.sort((left, right) => VERDICT_ORDER.get(left.verdict)! - VERDICT_ORDER.get(right.verdict)! || compareRefs(left.refs[0], right.refs[0]));
  const counts = Object.fromEntries(BOM_COMPARE_VERDICTS.map(entry => [entry.key, { rows: 0, refs: 0 }])) as BomCompareResult["counts"];
  for (const row of rows) { counts[row.verdict].rows++; counts[row.verdict].refs += row.refs.length; }
  const warnings = [...own.warnings, ...nv.warnings];
  if (idle) warnings.push(`我的 BOM 有 ${idle} 個位號標不上件，NV 也沒有列，兩邊一致，沒有列在結果裡。`);
  return { rows, counts, refs: { own: own.parts.length, nv: nvByRef.size, both }, unplaced: nv.unplaced, warnings };
}

export interface BomCompareFilter { query: string; verdict: BomCompareVerdict | "all" | "different" }
/** 「different」 is everything a person has to look at: all but 相同. */
export function filterBomCompareRows(rows: readonly BomCompareRow[], filter: BomCompareFilter) {
  const words = filter.query.normalize("NFKC").toUpperCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (filter.verdict === "different" ? row.verdict === "same" : filter.verdict !== "all" && row.verdict !== filter.verdict) return false;
    if (!words.length) return true;
    const haystack = [row.refs.join(" "), row.summary, row.note, row.own?.partNumber, row.own?.name, row.own?.description, row.nv?.partNumber, row.nv?.description,
      ...(row.nv?.sources.flatMap(source => [source.manufacturer, source.mpn, source.partNumber]) ?? [])].filter(Boolean).join(" ").toUpperCase();
    return words.every(word => haystack.includes(word));
  });
}

export const bomCompareSourceList = listSources;
