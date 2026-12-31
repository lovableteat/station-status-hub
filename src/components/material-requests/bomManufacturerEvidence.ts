import { compare69Lines, type ComparedLine } from "./bomCompare69Lines.ts";
import type { BomCompareRow } from "./bomCompare.ts";
import { BOM_SPEC_FIELDS, bomSpecFieldLabel, compareBomSpecs, formatBomSpecField, parseBomSpec, type BomSpec, type BomSpecField } from "./bomCompareSpec.ts";
import { manufacturerDomains } from "./bomManufacturerDomains.ts";
import { verifiedManufacturerParts } from "./verifiedManufacturerParts.ts";

export type Lookup = { maker: string; mpn: string; domains: string[] };
export type Citation = { url: string; quote: string };
export type Evidence = { url: string; checked: string; spec: BomSpec; note?: string; quote?: string };
export type Status = Evidence | "none" | "error" | "pending" | "conflict";
export type Sources = ReadonlyMap<string, Status>;
export const partKey = ({ maker, mpn }: Pick<Lookup, "maker" | "mpn">) => maker + "|" + mpn;
const verified = new Map(verifiedManufacturerParts.map(fact => [partKey(fact), fact]));

function officialUrl(url: string, domains: readonly string[]) {
  try {
    const { protocol, hostname, port, username, password } = new URL(url);
    return protocol === "https:" && !username && !password && !port &&
      domains.some(domain => hostname === domain || hostname.endsWith("." + domain));
  } catch { return false; }
}

export function needsCheck(line: ComparedLine) {
  return line.differences.length > 0 || line.match !== "exact" || line.uncertain.length > 0;
}

export function lookupFor(line: ComparedLine): Lookup | undefined {
  const { maker, mpn } = line;
  const domains = Object.prototype.hasOwnProperty.call(manufacturerDomains, maker) && manufacturerDomains[maker];
  if (line.rating?.evidence || !domains || !needsCheck(line) || verified.has(partKey(line)) || !/^[A-Z0-9][A-Z0-9._+/#,()-]{2,79}$/.test(mpn)
    || !/\d/.test(mpn) || mpn === line.line.partNumber.toUpperCase()) return;
  return { maker, mpn, domains };
}

// Accept a single ordering code and explicit units. Never infer values from a family or a suffix.
function citedSpec(quote: string, mpn: string): BomSpec | undefined {
  const text = quote.trim().normalize("NFKC").replace(/[μµ]/g, "u").replace(/Ω/g, "Ω");
  const body = text.slice(mpn.length);
  if (!text.toUpperCase().startsWith(mpn) || !/^[\s:|]/.test(body) ||
    /\b(?:range|typical|maximum|minimum|up to|from .+ to|example|similar|other models)\b|[~～]|\d\s*[-–]\s*\d/i.test(body) ||
    /\b[A-Z]{1,6}\d{2,}[A-Z]+\d+[A-Z0-9-]{2,}\b/i.test(body)) return;
  const spec: BomSpec = {};
  const parts = body.match(/(?<![a-z0-9.])(?:\d+\s*\/\s*\d+\s*W|\d+(?:\.\d+)?\s*(?:[kMm]?\s*(?:Ω|ohms?)|[unp]F|[umn]H|[kM]?Hz|m?W|V(?:DC)?|%)|X[5678][RSTL]|C0G|NP0|0201|0402|0603|0805|1206|1210|1812|2512)(?![A-Z0-9])/gi) ?? [];
  for (const part of parts) {
    const value = part.replace(/\s+/g, "");
    const kind = /Ω|ohm/i.test(value) ? "resistor" : /F$/i.test(value) ? "capacitor" :
      /H$/i.test(value) ? "inductor" : /Hz$/i.test(value) ? "crystal" : undefined;
    const unit = kind || (/W$/i.test(value) ? "resistor" : "capacitor");
    if (kind && spec.kind && spec.kind !== kind) return;
    if (kind) spec.kind = kind;
    const parsed: BomSpec = /mW$/.test(value) ? { power: parseFloat(value) / 1000 } : parseBomSpec(unit + " " + value);
    if (parsed.valueUnsure) return;
    for (const key of BOM_SPEC_FIELDS) {
      if (parsed[key] === undefined) continue;
      if (spec[key] !== undefined && spec[key] !== parsed[key]) return;
      Object.assign(spec, { [key]: parsed[key] });
    }
  }
  if (!spec.kind) {
    if (spec.dielectric) spec.kind = "capacitor";
    else if (/\bresistor\b/i.test(body)) spec.kind = "resistor";
    else if (/\b(?:capacitor|mlcc)\b/i.test(body)) spec.kind = "capacitor";
  }
  if (spec.kind !== "capacitor") { delete spec.voltage; delete spec.dielectric; }
  if (spec.kind !== "resistor") delete spec.power;
  // An IC or connector can have an exact catalogue entry without an electrical field we can compare.
  if (!spec.kind || !BOM_SPEC_FIELDS.some(field => spec[field] !== undefined)) return {};
  return spec;
}

export function readCitations(request: Lookup, results: Citation[]): Evidence | "none" | "conflict" {
  let best: Evidence | undefined;
  const all: BomSpec = {};
  for (const { url, quote } of results) {
    if (!officialUrl(url, request.domains)) continue;
    const spec = citedSpec(quote, request.mpn);
    if (!spec) continue;
    if (compareBomSpecs(all, spec).differences.length || (all.kind && all.kind !== spec.kind)) return "conflict";
    Object.assign(all, spec);
    if (!best || Object.keys(spec).length > Object.keys(best.spec).length)
      best = { url, quote, spec, checked: new Date().toISOString().slice(0, 10) };
  }
  return best ?? "none";
}

const listed = {
  exact: "NV 有列這個廠牌和料號", missing: "NV 在這個位號沒列這顆料", maker: "料號一樣，廠牌不同",
  suffix: "廠商料號的尾碼不同", unknown: "資料不全，無法確認 NV 有沒有列這顆料",
};
export const categories = { mismatch: "料的規格與 NV 不同", name: "69 品名可能寫錯", nv: "NV 描述可能寫錯",
  review: "還要確認", unlisted: "查到的規格相同，料號仍要確認", ok: "未發現差異" };
type Category = keyof typeof categories;
export type Finding = {
  item: ComparedLine; category: Category; title: string; identity: string; differences: string[]; reasons: string[];
  evidence?: Evidence; facts: string[]; pending: boolean;
};

export function explainLine(item: ComparedLine, sources?: Sources): Finding {
  const { nvSpec, ownSpec, match, nvSource } = item;
  const identity = listed[match] + (nvSource && (match === "maker" || match === "suffix") ? "，NV 寫 " + nvSource.manufacturer + " " + nvSource.mpn : "");
  const differences = item.differences.map(d => d.label + "　69 寫 " + d.own + "，NV 寫 " + d.nv);
  const reasons: string[] = [], facts: string[] = [];
  const citation = item.rating?.evidence;
  const found = citation ? { ...citation, spec: {} } : verified.get(partKey(item)) ?? sources?.get(partKey(item));
  const evidence: Evidence | undefined = typeof found === "object" ? found : undefined;
  const finish = (category: Category): Finding => ({
    item, category, title: (evidence?.quote && category === "mismatch" ? "疑似" : "") + categories[category],
    identity, differences, reasons, facts, evidence, pending: found === "pending",
  });
  if (item.rating && citation) {
    facts.push(citation.note);
    if (item.rating.confirmed) reasons.push(item.rating.note);
    return finish(needsCheck(item) ? "review" : "ok");
  }
  if (!needsCheck(item) && !evidence) {
    if (!ownSpec.kind && !nvSpec.kind) reasons.push("已核對完整廠商料號。品名裡的電氣規格尚未逐項確認。");
    return finish("ok");
  }
  if (!evidence) {
    const states = { pending: "正在查原廠。", error: "原廠查詢失敗。", none: "找不到原廠明確列出這個完整料號的規格。",
      conflict: "查到的原廠資料互相矛盾，請核對規格書版本。" };
    reasons.push(found && typeof found === "string" ? states[found] : lookupFor(item) ? "尚未查原廠。" :
      !item.mpn || !item.maker ? "缺少完整的廠牌或廠商料號。" : "尚無法確認此廠牌的查詢來源，請核對規格書。");
    return finish("review");
  }
  const { spec } = evidence;
  if (!spec.kind) {
    reasons.push("找到了這顆料的原廠資料，還無法自動判讀規格。請點連結核對。");
    return finish("review");
  }
  const label = (field: BomSpecField) => bomSpecFieldLabel(field, spec.kind);
  for (const field of BOM_SPEC_FIELDS) if (spec[field] !== undefined) facts.push(label(field) + " " + formatBomSpecField(spec, field));
  // Some catalogues round 62.5 mW to 63 mW. Preserve the original figure for the link and display.
  const rating = (bom: BomSpec) => compareBomSpecs(spec.power === 0.063 && bom.power === 1 / 16 ? { ...spec, power: 1 / 16 } : spec, bom);
  const vsNv = rating(nvSpec), vsOwn = rating(ownSpec);
  const nvConflict = vsNv.differences, ownConflict = vsOwn.differences;
  const aligns = (comparison: typeof vsNv, field: BomSpecField) => comparison.compared.includes(field)
    && !comparison.unsure.includes(field) && !comparison.differences.some(d => d.field === field);
  for (const d of ownConflict) reasons.push("原廠" + label(d.field) + "是 " + d.own + "，69 寫 " + d.nv + (aligns(vsNv, d.field) ? "。原廠與 NV 相同。" : "。"));
  for (const d of nvConflict) reasons.push("原廠" + label(d.field) + "是 " + d.own + "，NV 寫 " + d.nv + "。");
  const unresolved = item.differences.filter(d => ![...nvConflict, ...ownConflict].some(c => label(c.field) === d.label));
  if (unresolved.length) reasons.push("原廠資料還無法確認" + unresolved.map(d => d.label).join("、") + "。");
  if (nvConflict.length) {
    if (nvConflict.some(d => d.field === "kind") || vsNv.unsure.length) {
      reasons.push("無法確認零件種類或單位，請先核對原廠規格書。");
      return finish("review");
    }
    if (match === "exact") {
      reasons.push("兩份 BOM 都列這顆料，請先核對 NV 對此料號的要求。");
      return finish(!unresolved.length && nvConflict.every(d => aligns(vsOwn, d.field)) ? "nv" : "review");
    }
    reasons.push("請先確認 NV 是否允許用這顆料。BOM 無法證明板子實際裝了哪顆。");
    return finish("mismatch");
  }
  if (unresolved.length || vsNv.unsure.length || vsOwn.unsure.length) return finish("review");
  if (ownConflict.length) return finish(ownConflict.every(d => aligns(vsNv, d.field)) ? "name" : "review");
  if (!vsNv.compared.length) { reasons.push("NV 和原廠沒有可直接對照的數值。"); return finish("review"); }
  reasons.push("只確認了" + vsNv.compared.map(label).join("、") + "。");
  if (match !== "exact") return finish("unlisted");
  return finish(item.uncertain.length ? "review" : "ok");
}

export const lineRole = (item: ComparedLine) => item.main ? "主料" : "替代料";
export function summaryFor(lines: Finding[]) {
  return lines.filter(line => line.category !== "ok").map(({ item, category, title, differences, identity }) => {
    const number = item.line.partNumber || "69 第 " + item.line.line + " 列";
    const reasons = [category !== "review" && title, ...differences, item.match !== "exact" && identity, ...item.uncertain].filter(Boolean);
    return lineRole(item) + " " + number + "　" + (reasons.join("、") || title);
  }).join("\n");
}

export function checkGroups(rows: readonly BomCompareRow[]) {
  const groups = new Map<string, ComparedLine[]>(), requests = new Map<string, Lookup>();
  for (const row of rows) {
    const items = compare69Lines(row);
    if (items.length) groups.set(row.id, items);
  }
  for (const item of [...groups.values()].flat().sort((a, b) => b.differences.length - a.differences.length)) {
    const request = lookupFor(item);
    if (request) requests.set(partKey(item), request);
  }
  return { groups, requests };
}
