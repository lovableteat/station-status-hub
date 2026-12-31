import { electricalDescription69, name69, sources69 } from "./bom69Scope.ts";
import { rating69, type Rating69 } from "./bom69Ratings.ts";
import type { BomCompareDifference, BomCompareRow } from "./bomCompare.ts";
import type { CompanyGroup, CompanyLine } from "./bomCompare69.ts";
import { codeKey, entryOf, fitSuffix, makerKey, sameMaker69, valid } from "./bomCompare69Audit.ts";
import type { NvBomSource } from "./bomCompareSources.ts";
import {
  BOM_SPEC_FIELDS, bomSpecFieldLabel, bomSpecKindFromRef, compareBomSpecs, formatBomSpecField,
  parseBomSpec, parseOwnBomSpec, type BomSpec,
} from "./bomCompareSpec.ts";

export interface ComparedLine {
  line: CompanyLine;
  main: boolean;
  maker: string;
  mpn: string;
  /** Only the manufacturer and full ordering code. Specifications are checked separately. */
  match: "exact" | "missing" | "maker" | "suffix" | "unknown";
  nvSource?: NvBomSource;
  differences: BomCompareDifference[];
  equal: string[];
  ownSpec: BomSpec;
  nvSpec: BomSpec;
  uncertain: string[];
  sourceConflict?: string;
  rating?: Rating69;
}

type Identity = Pick<ComparedLine, "maker" | "mpn" | "match" | "nvSource">;

function identify(group: CompanyGroup, line: CompanyLine, sources: NvBomSource[], uncertain: string[]): Identity {
  const entry = entryOf(group, line);
  // Some ICs have the package in 規格 and the ordering code in 品名. Keep suffixes such as ,125 intact.
  const dimensions = /\s(\d+x\d+)$/i.exec(line.description)?.[1].toUpperCase();
  const maker = !valid(line.description) ? "" : dimensions && entry.maker.endsWith(dimensions)
    ? entry.maker.slice(0, -dimensions.length) : entry.maker;
  const paired = sources.filter(s => valid(s.manufacturer) && valid(s.mpn) && !s.ambiguousMaker);
  const exact = paired.find(s => {
    const code = codeKey(s.mpn);
    return maker && entry.codes.includes(code) && sameMaker69(entry.maker, makerKey(s.manufacturer), code);
  });
  if (exact) return { maker: entry.maker, mpn: codeKey(exact.mpn), match: "exact", nvSource: exact };

  // Never submit a passive's value or a package name as a manufacturer's part number.
  const codes = entry.codes.filter(code => valid(code) && /\d/.test(code) && !/^SC-?\d+[A-Z]?$/i.test(code)
    && !/^[\d.]+(?:[KMG]?OHMS?|[UNP]?F|[KM]?V|W|%)$/i.test(code) && !/[;；|]/.test(code));
  const mpn = codes.length === 1 && valid(line.description) ? codes[0] : "";
  if (!maker) uncertain.push("69 沒填清楚廠牌。");
  if (!mpn) uncertain.push("看不出 69 這顆料的完整廠商料號。");
  if (!paired.length) uncertain.push("NV 沒列出能跟廠牌對上的廠商料號。");
  if (!maker || !mpn || !paired.length) return { maker, mpn, match: "unknown" };

  const conflict = paired.find(s => codeKey(s.mpn) === mpn);
  if (conflict) return { maker, mpn, match: "maker", nvSource: conflict };
  const suffix = paired.find(s => makerKey(s.manufacturer) === maker && (fitSuffix(mpn, codeKey(s.mpn)) || fitSuffix(codeKey(s.mpn), mpn)));
  if (suffix) return { maker, mpn, match: "suffix", nvSource: suffix };
  if (paired.length !== sources.length) {
    uncertain.push("NV 有些廠牌和廠商料號對不起來，無法確認有沒有列這顆料。");
    return { maker, mpn, match: "unknown" };
  }
  return { maker, mpn, match: "missing" };
}

function mountKind(value: string) {
  return /^(?:SMD|SMT)$/i.test(value) ? "SMT" : /^(?:DIP|THT|TH|PTH|THROUGH[ -]?HOLE)$/i.test(value) ? "DIP" : "";
}

// A CPU AML may repeat the same ordering code. Do not let the order of two
// conflicting rows decide whether the part passes, or combine unrelated MPNs.
function repeatedConflict(identity: Identity, sources: NvBomSource[], nv: NonNullable<BomCompareRow["nv"]>,
  readSpec: (name: string) => BomSpec) {
  if (identity.match !== "exact" || sources.length < 2) return;
  const same = sources.filter(s => !s.ambiguousMaker && codeKey(s.mpn) === identity.mpn
    && sameMaker69(identity.maker, makerKey(s.manufacturer), identity.mpn));
  if (same.length < 2) return;
  const distinct = new Map(same.map(s => [JSON.stringify([s.description, s.mount]), s]));
  if (distinct.size < 2) return;
  const rows = [...distinct.values()].map(s => ({ row: s.row, spec: readSpec(s.description || nv.description), mount: mountKind(s.mount || nv.mount) }));
  for (const [i, a] of rows.entries()) {
    for (const b of rows.slice(i + 1)) {
      const d = compareBomSpecs(a.spec, b.spec).differences[0];
      const reason = d ? bomSpecFieldLabel(d.field, a.spec.kind) + "分別為 " + d.own + " 和 " + d.nv
        : a.mount && b.mount && a.mount !== b.mount ? "安裝方式分別為 " + a.mount + " 和 " + b.mount : "";
      if (reason) return `NV 第 ${a.row}、${b.row} 列都列了 ${identity.mpn}，但${reason}。`;
    }
  }
}

/** Keep the primary verdict and review key intact. Each alternate has its own name, specifications and identity. */
export function compare69Lines(row: BomCompareRow): ComparedLine[] {
  if (row.nvConflict) return [];
  const { companyA: group, nv } = row;
  if (row.mode !== "69-nv" || !group || !nv) return [];
  const sources = sources69(nv.sources);
  const hint = bomSpecKindFromRef(row.refs[0] ?? "");
  const readSpec = (name: string, note = "") => {
    const spec = parseOwnBomSpec(name, note);
    return spec.kind || !hint || !name ? spec : parseBomSpec(`${hint === "capacitor" ? "CAP" : "RES"} ${name}`);
  };
  return [group, ...group.alternates].map((line, index) => {
    const uncertain: string[] = [];
    const identity = identify(group, line, sources, uncertain);
    const ownSpec = readSpec(name69(line.name), line.description);
    // Some 69 reports put the tolerance after the manufacturer's ordering code.
    const tolerance = /\/\S+\s+(\d+(?:\.\d+)?)%$/.exec(line.description);
    if (tolerance && ownSpec.kind === "resistor") {
      if (ownSpec.tolerance === undefined) ownSpec.tolerance = Number(tolerance[1]);
      else if (ownSpec.tolerance !== Number(tolerance[1])) uncertain.push("69 的品名和規格寫了兩種誤差。");
    }
    // A listed NV substitute may have different requirements from the primary at this location.
    const source = identity.match === "exact" ? identity.nvSource : undefined;
    const nvText = source?.description || nv.description;
    const nvSpec = readSpec(electricalDescription69(nvText));
    const sourceConflict = repeatedConflict(identity, sources, nv, text => readSpec(electricalDescription69(text)));
    if (sourceConflict) uncertain.push(sourceConflict);
    const rating = source && rating69(identity.maker, identity.mpn, line.name, nvText);
    if (rating && !rating.confirmed) uncertain.push(rating.note);
    const spec = compareBomSpecs(ownSpec, nvSpec);
    const differences: BomCompareDifference[] = spec.differences.map(({ field, own, nv }) => ({
      label: bomSpecFieldLabel(field, ownSpec.kind), own, nv,
    }));
    const equal = spec.compared.filter(field => !spec.unsure.includes(field) && !spec.differences.some(d => d.field === field))
      .map(field => `${bomSpecFieldLabel(field, ownSpec.kind)} ${formatBomSpecField(ownSpec, field)}`);
    if (spec.unsure.length) uncertain.push("阻值的單位看不出是 mΩ 還是 MΩ。");
    if (nvSpec.kind && ownSpec.kind === nvSpec.kind) {
      const missing = BOM_SPEC_FIELDS.filter(f => nvSpec[f] !== undefined && ownSpec[f] === undefined
        && !(f === "tolerance" && ownSpec.kind === "resistor" && ownSpec.value === 0 && nvSpec.value === 0));
      if (missing.length) uncertain.push(`69 品名看不出${missing.map(f => bomSpecFieldLabel(f, nvSpec.kind)).join("、")}，無法核對。`);
    } else if (!ownSpec.kind && nvSpec.kind) uncertain.push("看不出 69 品名的規格，無法核對。");
    else if (ownSpec.kind && !nvSpec.kind) uncertain.push("看不出 NV 品名的規格，無法核對。");

    const mount = line.mount || group.mount;
    const ownMount = mountKind(mount), nvMount = mountKind(source?.mount || nv.mount);
    if (ownMount && nvMount) {
      if (ownMount === nvMount) equal.push(`安裝方式 ${ownMount}`);
      else differences.push({ label: "安裝方式", own: mount, nv: source?.mount || nv.mount });
    } else if (nvMount && !ownMount) uncertain.push("69 沒寫清楚安裝方式，無法核對。");
    if (index && /^(?:NI|DNI|DNP|DNM|NC|NO\s*POP|不上件|不打件)$/i.test(line.mount) && !nv.notFitted) {
      differences.push({ label: "上件", own: "不上件", nv: "上件" });
    }
    return { line, main: index === 0, ...identity, differences, equal, ownSpec, nvSpec, uncertain, ...(rating && { rating }), ...(sourceConflict && { sourceConflict }) };
  });
}
