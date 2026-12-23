import type { TrackRow } from "./types.ts";

// Desktop lookup labels and rules that link a BOM part to review rows.
export const TAG_ZH: Record<string, string> = {"SPEC_SAME": "規格相同", "SPEC_DIFF": "規格不同", "RATING_LOWER": "耐壓變低", "MPN_SAME": "MPN 相同", "MPN_CHANGED": "MPN 不同", "MPN_SET_CHANGED": "MPN 清單有變", "MPN_SUSPECT": "MPN 疑似不同", "MPN_UNVERIFIED_SIDE": "MPN 相同（一側清單未確認）", "SOURCE_CONFLICT": "來源矛盾", "UNKNOWN": "無法判定", "ONLY_A": "只在 A 版 BOM", "ONLY_B": "只在 B 版 BOM", "NO_BOM": "兩版 BOM 都沒有"};
export const KIND_ZH: Record<string, string> = {"": "主動件與其他", "res": "電阻", "ind": "電感", "cap": "電容"};
export const SRC_ZH: Record<string, string> = {"netlist": "Netlist VALUE", "BOM": "BOM 描述", "BOM spec": "BOM 規格欄", "DSN": "DSN 屬性", "footprint": "Footprint"};
export const FIELD_ZH: Record<string, string> = {"value": "值", "size": "尺寸", "rating": "耐壓"};
export const FIELD_RESULT_ZH: Record<string, string> = {"differ": "不同", "same": "相同", "open": "換一個來源結果就不同，未判定", "unread": "有一側讀不到，沒有比", "by_mpn": "相同（依 MPN）"};
export const RATING_RESULT_ZH: Record<string, string> = {"differ": "B 版較低", "same": "沒有變低"};
export const SKIP_ZH: Record<string, string> = {"size": "這是零件尺寸，不是值", "old": "換料前的舊符號文字，料號已改用 BOM 這一顆"};
export const ROLE_ZH: Record<string, string> = {"main": "主料", "alt": "替代料", "maker": "廠商列", "cont": "續列", "spare": "未採用"};
export const CAT_ZH: Record<string, string> = {"mech": "機構件", "tp": "測試點", "power": "電源區", "": "一般零件"};
export const NB_ORDER: string[] = ["neither", "one", "no_data", "one_side", "both"];
export const NB_ZH: Record<string, string> = {"neither": "兩版皆未標不上件", "one": "只有一版標", "no_data": "圖面資料不足", "one_side": "僅一版有此零件", "both": "兩版都標不上件"};
export const NB_SHORT: Record<string, string> = {"neither": "兩版皆未標", "one": "只有一版標", "no_data": "圖面資料不足", "one_side": "僅一版有", "both": "兩版都標"};
export const M_ABSENT: string = "本版無此零件";
export const M_NO_DATA: string = "圖面資料不足";
export const M_NO_MARK: string = "無不上件標記";
export const M_BLANK: string = "空白";
export const M_OUT: string = "不在不上件標記設定內";
export const M_INSTALL: string = "圖面標上件，兩版 BOM 皆無";
export const M_OPEN: string = "有的那版未標不上件";
export const H_VALUE: string = "依數值比對（單位相同、數值相等）";
export const H_MID: string = "此寫法依電阻值判讀";
export const H_BOTH: string = "依數值比對，同時比對文字";
export const H_TEXT: string = "未判讀為數值，依文字比對";
const keyRules = new Set(["BOM_ALT_CHANGED", "BOM_DUP_REFDES", "BOM_MPN_NOT_FOUND", "BOM_NETLIST_MISMATCH", "BOM_NI_CONFLICT", "BOM_PN_CHANGED", "BOM_REF_NOT_IN_NETLIST", "BOM_VALUE_MISMATCH", "PART_ADDED", "PART_REMOVED", "PART_SYMBOL_CHANGED", "SPEC_SOURCE_CONFLICT", "STUFF_CHANGED", "STUFF_MARK_CONFLICT"]);

export type Side = "A" | "B";
type Pair<T> = Record<Side, T>;
const sides: Side[] = ["A", "B"];
export interface BomSide {
  label: string; bom_file: string; bom_format: string; dsn_given: boolean;
  rows: number; rows_with_mpn: number; parts: number; netlist_parts: number; coverage_state: string;
  missing_parts: string[]; extra_parts: string[]; unverified_parts: string[]; value_not_read: string[];
  limits: { code: string; note: string }[];
  /** Engine 0.5.4 adds by (value kind per property) and any (values that say install in every property). */
  dnp: { values: string[]; props: string[]; install?: string[]; by?: Record<string, Record<string, string>>; any?: string[] };
  /** Engine 0.5.4: the SKU column the compare used; empty or absent = none. */
  sku?: string;
  [field: string]: unknown;
}
export interface PartSide {
  rows: [number, string, number][];
  row: number | null; desc: string; remark: string; value: string;
  primitive: string; footprint: string; stuffed: boolean | null;
  dsn: Record<string, string>; ni: boolean; dsn_read: boolean;
  reads?: { unit: string; num: number | null; src: string; text: string; skip: string; value: string; size: string; rating: string }[];
  conflict_rec?: { field: string; src: string; other_src: string; v: string; other: string }[];
}
export interface BomSpec {
  value?: { v: string | null; src: string };
  size?: { v: string | null; src: string };
  rating?: { v: number | null; src: string };
  conflicts?: string[];
}
export interface BomPart {
  refdes: string; kind: string; cat: string; results: string[];
  power_part: boolean; reasons: Record<string, unknown>[]; finding_keys: string[]; value_by_mpn?: boolean;
  row_keys: string[]; dup_keys: string[]; all_finding_keys: string[];
  in_netlist: Pair<boolean>; in_bom: Pair<boolean>; company_pn: Pair<string>;
  side: Pair<PartSide>;
  mpn: Pair<{ strong: string[]; weak: string[]; side_conflict: boolean; strong_complete: boolean; main_alt_known: boolean }>;
  spec?: Pair<BomSpec>;
  fields?: Record<string, string>;
}
export interface BomLookup {
  schema: 3; run_id: string; compare: string; generated: string; cross_design: boolean;
  sides: Pair<BomSide>;
  populations: { U_bom: number; U_all: number; U_net: number };
  parts: BomPart[];
  bom: Pair<{ header: string[]; names: Record<string, number>; rows: Record<string, string[]> }>;
}
export interface ReviewItem { n: number; key: string; rule: string; title: string; hidden: string }
export function view(data: BomLookup, rows: TrackRow[], hidden: (row: TrackRow) => string = () => "") {
  const by = new Map<string, ReviewItem>();
  rows.forEach((row, i) => {
    if (keyRules.has(row.rule)) by.set(row.key, { n: i + 1, key: row.key, rule: row.rule,
      title: row.wording?.title ?? row.title, hidden: hidden(row) || "" });
  });
  const items: Record<string, ReviewItem[]> = Object.create(null);
  const dup: Record<string, ReviewItem[]> = Object.create(null);
  const odd = new Set<string>(), no_bom = new Set<string>();
  const related = (keys: string[]) => keys.flatMap(k => by.get(k) ?? []).sort((a, b) => a.n - b.n);
  for (const p of data.parts) {
    const r = p.refdes, found = related(p.row_keys), duplicates = related(p.dup_keys);
    if (found.length) items[r] = found;
    if (duplicates.length) dup[r] = duplicates;
    if (p.results.some(t => !["SPEC_SAME", "MPN_SAME", "NO_BOM"].includes(t))
        || [...found, ...duplicates].some(i => !i.hidden)) odd.add(r);
    if (p.results.includes("NO_BOM")) no_bom.add(r);
  }
  return { items, dup, odd, no_bom, listed: (r: string, abnormal: boolean, missing: boolean) =>
    (!abnormal && !missing) || (abnormal && odd.has(r)) || (missing && no_bom.has(r)) };
}
export function stats(data: BomLookup) {
  const tags: Record<string, number> = {};
  for (const p of data.parts) for (const t of p.results) tags[t] = (tags[t] ?? 0) + 1;
  const all = data.parts.length, active = data.parts.filter(p => !p.kind).length;
  return { all, both: data.populations.U_bom, ONLY_A: tags.ONLY_A ?? 0, ONLY_B: tags.ONLY_B ?? 0,
    NO_BOM: tags.NO_BOM ?? 0, tags, active, passive: all - active };
}
export function mpns(p: BomPart, side: Side) {
  const { strong, weak } = p.mpn[side];
  return [...strong, ...weak.filter(x => !strong.includes(x)).map(x => x + "（線路圖）")];
}
export function specOf(p: BomPart, side: Side, field: string) {
  if (field !== "value" && field !== "size" && field !== "rating") return "";
  const value = p.spec?.[side]?.[field]?.v || "";
  return typeof value === "number" ? Number(value.toPrecision(6)) + "V" : value;
}
export function conflictText(p: BomPart, label: Pair<string>) {
  if (!p.kind) return sides.filter(s => p.mpn[s].side_conflict).map(s =>
    label[s] + " 版 MPN：BOM " + p.mpn[s].strong.join("、") + "，線路圖 " + p.mpn[s].weak.join("、"));
  return sides.flatMap(s => (p.side[s].conflict_rec ?? []).map(c =>
    label[s] + " 版" + FIELD_ZH[c.field] + "：" + (SRC_ZH[c.src] ?? c.src) + " " + c.v + "，" + (SRC_ZH[c.other_src] ?? c.other_src) + " " + c.other));
}
const used = ["pn", "desc", "cname", "spec", "mfr", "mpn", "value"];
export function rawRows(data: BomLookup, p: BomPart, side: Side) {
  const x = p.side[side], { names, header, rows } = data.bom[side];
  return x.rows.map(([row, role, item]) => {
    const cells = rows[row] ?? [];
    const at = (k: string) => cells[names[k]] ?? "";
    const done = new Set(used.map(k => names[k]));
    const pn = at("pn").replace(/^\|.*?(?:-S-|---)/, "").trim();
    if (pn !== at("pn").trim()) done.delete(names.pn);
    const maker = ["spec", "mfr", "mpn", "value"].filter(at).map(k => k === "spec" ? at(k) : header[names[k]] + "＝" + at(k));
    return { row, role, item, used: row === x.row, pn, desc: [...new Set([at("desc"), at("cname")].filter(Boolean))].join("；"),
      maker: maker.join("；"), alt: ["main", "spare"].includes(role) ? "" : (ROLE_ZH[role] ?? role) + "，主料在第 " + item + " 列",
      remark: role === "spare" ? "未採用" : row === x.row ? x.remark : "",
      other: header.flatMap((h, i) => !done.has(i) && cells[i]?.trim() ? [[h || "第 " + (i + 1) + " 欄", cells[i]]] : []) };
  });
}

function natural(a: string, b: string) {
  const x = a.split(/(\d+)/), y = b.split(/(\d+)/);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const diff = i % 2 ? Number(x[i]) - Number(y[i]) : x[i] < y[i] ? -1 : x[i] > y[i] ? 1 : 0;
    if (diff) return diff;
  }
  return x.length - y.length;
}
const units: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, "": 1, k: 1e3, M: 1e6 };
const si = (p: string) => p === "M" ? p : p.toLowerCase();
type Query = ["value" | "both" | "text", [string, number][], string];
export function parseQuery(q: string): Query {
  const full = /^(\d+(?:\.\d+)?)\s*([pnuµμmkKM]?)(F|H|Ω|ohm)$/iu.exec(q);
  if (full) {
    const pre = si(full[2]), unit = /^[fh]$/i.test(full[3]) ? full[3].toUpperCase() : "ohm";
    if ((unit === "ohm" ? ["", "k", "m", "M"] : ["", "p", "n", "u", "µ", "μ", "m"]).includes(pre)) {
      return ["value", [[unit, Number(full[1]) * units[pre]]], H_VALUE];
    }
  }
  const mid = /^(\d+)([RKMrkm])(\d+)$/.exec(q);
  if (mid) return ["value", [["ohm", Number(mid[1] + "." + mid[3]) * units[si(mid[2]).replace("r", "")]]], H_MID];
  const bare = /^(\d+(?:\.\d+)?)([kKMunpµμUNP])$/.exec(q);
  if (bare) {
    const pre = si(bare[2]);
    return ["both", [[["k", "M"].includes(pre) ? "ohm" : "F", Number(bare[1]) * units[pre]]], H_BOTH];
  }
  return ["text", [], H_TEXT];
}
const fold = (x: string) => x.toLowerCase().replaceAll("ß", "ss").replaceAll("µ", "μ").replaceAll("ς", "σ");
function indexPart(data: BomLookup, p: BomPart) {
  const texts = [p.refdes], numbers: [string, number][] = [];
  for (const s of sides) {
    const x = p.side[s], b = data.bom[s];
    for (const [no] of x.rows) for (const k of used) texts.push(b.rows[no]?.[b.names[k]]);
    texts.push(p.company_pn[s], x.desc, x.value, x.dsn.Component_Name, ...p.mpn[s].strong, ...p.mpn[s].weak);
    for (const q of x.reads ?? []) if (q.num != null) numbers.push([q.unit, q.num]);
  }
  return { text: [...new Set(texts.filter(Boolean).map(fold))].join("\n"), numbers };
}
const indexes = new WeakMap<BomLookup, ReturnType<typeof indexPart>[]>();
export function search(data: BomLookup, query: string): [BomPart[], string] {
  const q = query.trim();
  if (!q) return [[], ""];
  const t = fold(q), exact = data.parts.find(p => fold(p.refdes) === t);
  const [mode, want, hint]: Query = exact ? ["text", [], ""] : parseQuery(q);
  let index = indexes.get(data);
  if (!index) {
    index = data.parts.map(p => indexPart(data, p));
    indexes.set(data, index);
  }
  const parts = data.parts.filter((p, i) => {
    const { text, numbers } = index[i];
    return p !== exact && ((mode !== "value" && text.includes(t)) || (mode !== "text" &&
      want.some(([w, v]) => numbers.some(([u, n]) => w === u && Math.abs(n - v) <= 1e-6 * Math.max(Math.abs(n), Math.abs(v))))));
  }).sort((a, b) => natural(a.refdes, b.refdes));
  return [exact ? [exact, ...parts] : parts, hint];
}

type Mark = [text: string, kind: "state" | "set" | "install" | "other" | "blank" | "warn" | "note"];
export function nbClass(p: BomPart) {
  if (!sides.every(s => p.in_netlist[s])) return "one_side";
  if (!sides.every(s => p.side[s].dsn_read)) return "no_data";
  return ["neither", "one", "both"][sides.filter(s => p.side[s].ni).length];
}
/** lookup._mark_kind: one value read for its own property, as the engine does. A snapshot before engine 0.5.4 has one list for all. */
function markKind(dnp: BomSide["dnp"], prop: string, value: string): Mark[1] {
  const upper = (s: string) => s.trim().toUpperCase();
  const v = upper(value);
  if (!v) return "blank";
  const own = dnp.by ? (Object.prototype.hasOwnProperty.call(dnp.by, upper(prop)) ? dnp.by[upper(prop)] : undefined) : undefined;
  const kind = own && Object.prototype.hasOwnProperty.call(own, v) ? own[v] : "";
  if (kind) return kind === "ni" ? "set" : kind === "on" ? "install" : "other";
  if (dnp.values.map(upper).includes(v)) return "set";
  return (dnp.by ? dnp.any ?? [] : dnp.install ?? ["I", "POP", "MOUNT"]).map(upper).includes(v) ? "install" : "other";
}
export function marks(p: BomPart, s: Side, side: BomSide): Mark[] {
  if (!p.in_netlist[s]) return [[M_ABSENT, "state"]];
  const x = p.side[s];
  if (!x.dsn_read) return [[M_NO_DATA, "state"]];
  const upper = (s: string) => s.trim().toUpperCase();
  // Property names: case and outer blanks ignored, as the engine reads them. The SKU column of the compare comes last.
  const at = new Map<string, string>();
  for (const key of Object.keys(x.dsn)) if (!at.has(upper(key))) at.set(upper(key), key);
  const out: Mark[] = [];
  for (const key of [...side.dnp.props, ...(side.sku ? [side.sku] : [])]) {
    const found = at.get(upper(key));
    if (found === undefined) continue;
    const v = String(x.dsn[found] ?? "").trim();
    out.push([key + "=" + (v || M_BLANK), markKind(side.dnp, key, v)]);
  }
  if (!out.length) return [[M_NO_MARK, "state"]];
  if (out.some(([, k]) => k === "install")) out.push([M_INSTALL, "warn"]);
  if (out.some(([, k]) => k === "other")) out.push([M_OUT, "note"]);
  return out;
}
export function markText(chips: Mark[]) {
  return chips.filter(([, k]) => !["note", "warn"].includes(k)).map(([t, k]) =>
    t + (k === "install" ? "（" + M_INSTALL + "）" : k === "other" ? "（" + M_OUT + "）" : "")).join("；");
}
export function clsText(row: { cls: string; open: boolean }) {
  return NB_ZH[row.cls] + (row.open ? "（" + M_OPEN + "）" : "");
}
export function noBomRows(parts: BomPart[], info: Pair<BomSide>, odd: ReadonlySet<string>) {
  return parts.filter(p => p.results.includes("NO_BOM")).map(part => {
    const cls = nbClass(part), side: Side = part.in_netlist.A ? "A" : "B";
    const mk = { A: marks(part, "A", info.A), B: marks(part, "B", info.B) };
    const val = (s: Side) => part.in_netlist[s] ? part.side[s].value : "";
    return { refdes: part.refdes, cls, cat: part.cat ?? "", marks: mk, value: { A: val("A"), B: val("B") },
      odd: odd.has(part.refdes), other: part.results.filter(t => t !== "NO_BOM"), side, part,
      open: cls === "one_side" && !part.side[side].ni, install: sides.some(s => mk[s].some(([, k]) => k === "install")) };
  }).sort((a, b) => NB_ORDER.indexOf(a.cls) - NB_ORDER.indexOf(b.cls) || Number(b.open) - Number(a.open) || natural(a.refdes, b.refdes));
}
export type NoBomRow = ReturnType<typeof noBomRows>[number];
export function noBomCounts(rows: NoBomRow[]) {
  return { all: rows.length, ...Object.fromEntries(NB_ORDER.map(c => [c, rows.filter(x => x.cls === c).length])),
    odd: rows.filter(x => x.odd).length, open: rows.filter(x => x.open).length, install: rows.filter(x => x.install).length };
}
export function prefix(r: string) { return /^[A-Za-z]+/.exec(r)?.[0] || "?"; }
export { noBomRows as no_bom_rows, noBomCounts as no_bom_counts, specOf as spec_of, rawRows as raw_rows, conflictText as conflict_text };
