import { NB_ORDER, noBomCounts, noBomRows, prefix, search, stats, view, type BomLookup, type BomPart, type NoBomRow, type Side } from "./bomLookup.ts";
import { profileSignature, switchesOf } from "./ruleProfileModel.ts";
import { selectVariants } from "./liveVariants.ts";
import { liveHidden, liveJudge, type RuleProfile } from "./rulePool.ts";
import { runToken, writeComparisonFilter } from "./filters.ts";
import type { BomExportRequest, ComparisonResult, ComparisonSession } from "./types.ts";

export type BomTab = "bom" | "nobom";
export const sides: Side[] = ["A", "B"];
export const fields = ["value", "size", "rating"] as const;
export type CommitBom = (url: URL, push?: boolean) => void;

export function bomModel(result: ComparisonResult, profile: RuleProfile | null, isAdmin: boolean) {
  const { bomLookup: data, engine051 } = result;
  if (!data || result.mode === "single") return;
  const rows = [...result.rows, ...(result.heldRows ?? [])];
  // ui_bom._settings keeps every review number, including rows absent under the current switches.
  const selected = selectVariants(result, profile);
  const active = selected.rows === selected.all ? undefined : new Set(selected.rows.map(row => row.key));
  const judge = liveJudge(engine051?.downgradeSnapshot, switchesOf(profile));
  const review = view(data, selected.all, row => {
    if (active && !active.has(row.key)) return "state";
    const reason = liveHidden(row, profile, engine051);
    if (reason) return reason;
    const [, lowered] = judge(row);
    return lowered === "TP" || lowered === "Coupon" ? lowered.toLowerCase() : "";
  });
  const missing = noBomRows(data.parts, data.sides, review.odd);
  const counts = noBomCounts(missing);
  const byRef = new Map(data.parts.map(p => [p.refdes, p]));
  const missingByRef = new Map(missing.map(row => [row.refdes, row]));
  const prefixes = new Map<string, number>();
  for (const row of missing) {
    const key = prefix(row.refdes);
    prefixes.set(key, (prefixes.get(key) ?? 0) + 1);
  }
  const items = (r: string) => [...(review.items[r] ?? []), ...(review.dup[r] ?? [])].sort((a, b) => a.n - b.n);
  const payload: BomExportRequest = { bomLookup: data, rows, ruleProfile: profile, engine051, isAdmin };
  return { data, review, missing, counts, byRef, missingByRef, prefixes, items, payload, totals: stats(data),
    changed: !!engine051 && profileSignature(profile) !== profileSignature(engine051.settings) };
}
export type BomModel = NonNullable<ReturnType<typeof bomModel>>;


export type DrawingSettings = BomLookup["sides"]["A"]["dnp"];
const upper = (value: unknown) => String(value ?? "").trim().toUpperCase();
/** lookup.INSTALL: the values that say "install", of a snapshot from before it kept its own list. */
const legacyInstall = ["I", "POP", "MOUNT"];
/** The dnp block of the engine's own config (stuffing.DEFAULT_PROPS / DEFAULT_MAP / DEFAULT_OVERRIDES of engine 0.5.4). */
const builtinDnp = {
  dsn_property: ["Optional", "POP?", "Assembly Option", "Assembly Options", "DNP"],
  value_map: { not_populated: ["NI", "NOPOP", "NONPOP", "NC", "DNP", "DNI", "DNL", "UNMOUNT", "DNF", "NOSTUFF", "NO STUFF", "DNS"],
    populated: ["POP", "MOUNT"], no_bom: ["NOBOM"] },
  property_overrides: { Optional: { populated: ["N/A", "I"] } },
};
const markKinds = [["not_populated", "ni"], ["populated", "on"], ["no_bom", "nobom"]] as const;
const plain = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** stuffing._table: normalised value -> kind. Throws where the engine refuses the table. */
function valueTable(map: unknown): Map<string, string> {
  const table = plain(map), out = new Map<string, string>();
  if (Object.keys(table).some(key => !markKinds.some(([name]) => name === key))) throw new Error("dnp");
  for (const [name, kind] of markKinds) {
    const values = table[name];
    if (values == null) continue;
    if (!Array.isArray(values)) throw new Error("dnp");
    for (const value of values) {
      const v = upper(value);
      if (!v || (out.has(v) && out.get(v) !== kind)) throw new Error("dnp");
      out.set(v, kind);
    }
  }
  return out;
}

/** lookup.dnp_of over stuffing.spec: the drawing marks the engine classifies with now. dnp is the block of an uploaded config,
 * laid over the engine's own as config.load_config does (dictionaries merge, lists replace); none = the built-in settings.
 * Throws when the engine would refuse the block. */
export function marksOf(dnp: Record<string, unknown> = {}, notPopulated?: string[] | null): DrawingSettings {
  const given = dnp.dsn_property;
  const names: unknown[] = given === undefined ? builtinDnp.dsn_property : typeof given === "string" ? [given] : Array.isArray(given) ? given : [];
  const props = new Map<string, string>();        // normalised name -> the name as configured, in the configured order
  for (const name of names) if (upper(name)) props.set(upper(name), String(name).trim());
  const map: Record<string, unknown> = { ...builtinDnp.value_map, ...plain(dnp.value_map) };
  if (Array.isArray(dnp.dsn_values) ? dnp.dsn_values.length : dnp.dsn_values) map.not_populated = dnp.dsn_values;   // the key of 0.5.1 is the list itself
  // stuffing.with_list replaces both value_map.not_populated and the legacy dsn_values, even with an empty list.
  if (notPopulated != null) map.not_populated = notPopulated;
  const values = valueTable(map);
  const merged: Record<string, unknown> = { ...builtinDnp.property_overrides };
  for (const [prop, own] of Object.entries(plain(dnp.property_overrides))) {
    merged[prop] = own && typeof own === "object" && !Array.isArray(own) && merged[prop] ? { ...plain(merged[prop]), ...own } : own;
  }
  const by = new Map<string, Map<string, string>>();
  for (const [prop, own] of Object.entries(merged)) by.set(upper(prop), valueTable(own ?? {}));
  const on = [...values].filter(([, kind]) => kind === "on").map(([value]) => value);
  const base = { props: [...props.values()], values: [...values].filter(([, kind]) => kind === "ni").map(([value]) => value) };
  const own = dnp.dsn_install_values;             // the key of 0.5.1 in a user's own file
  if (own !== undefined && own !== null) {
    if (!Array.isArray(own)) throw new Error("dnp");
    return { ...base, install: own.map(String) };
  }
  const single = [...by.values()].flatMap(table => [...table].filter(([value, kind]) => kind === "on" && value !== "N/A").map(([value]) => value));
  return { ...base, install: [...single, ...on], any: on,
    by: Object.fromEntries([...by].map(([prop, table]) => [prop, Object.fromEntries([...table].filter(([value]) => value !== "N/A"))])) };
}
/** The built-in drawing marks of the engine in use. */
export const defaultMarks = marksOf();

/** lookup.dnp_diff: which lists differ between the settings a compare classified with and the present ones. All three are
 * sets, case ignored; a snapshot without its own install list is read with the legacy one. */
export function marksDiff(then: DrawingSettings, now: DrawingSettings): ("props" | "values" | "install")[] {
  const set = (values: string[] | undefined) => JSON.stringify([...new Set((values ?? []).map(upper))].sort());
  const stable = (by: Record<string, Record<string, string>>) => JSON.stringify(Object.keys(by).sort().map(prop => [prop, Object.entries(by[prop]).sort()]));
  const out = ([["props", then.props, now.props], ["values", then.values, now.values],
    ["install", then.install ?? legacyInstall, now.install ?? legacyInstall]] as const).filter(([, a, b]) => set(a) !== set(b)).map(([name]) => name);
  if (!out.length && then.by && now.by && (stable(then.by) !== stable(now.by) || set(then.any) !== set(now.any))) return ["install"];
  return out;
}

export function clearBomLocation(q: URLSearchParams) {
  for (const k of ["bomRun", "bomSide", "bomRef"]) q.delete(k);
}

export function bomUrl(session: ComparisonSession, tab: BomTab, part?: BomPart, side?: Side) {
  const url = new URL(window.location.href);
  writeComparisonFilter(url, "tab", tab);
  const q = url.searchParams;
  clearBomLocation(q);
  q.set("compareRun", runToken(session.id));
  if (tab === "nobom") {
    for (const k of ["noBomSearch", "noBomClass", "noBomPrefix"]) q.delete(k);
  } else if (part) {
    q.delete("bomSearch");
    q.set("bomKind", part.kind ? "passive" : "active");
    q.set("bomRun", session.result.bomLookup!.run_id);
    q.set("bomSide", side ?? (part.in_netlist.B || part.in_bom.B ? "B" : "A"));
    q.set("bomRef", part.refdes);
  }
  return url;
}

export function bomList(model: BomModel, tab: BomTab, params: URLSearchParams, id: string) {
  const nb = tab === "nobom";
  const query = params.get(nb ? "noBomSearch" : "bomSearch") ?? "";
  const cls = params.get("noBomClass") ?? "";
  const category = NB_ORDER.includes(cls) ? cls : "";
  const pres = [...new Set(params.getAll("noBomPrefix").filter(Boolean))];
  const abnormal = params.get("bomOdd") !== "all";
  const location = ["bomRun", "bomSide", "bomRef"].some(k => params.has(k));
  const run = params.get("bomRun"), side = params.get("bomSide");
  const target = location ? model.byRef.get(params.get("bomRef") ?? "") : undefined;
  const invalid = location && (!target || (run !== model.data.run_id && run !== runToken(id))
    || (side !== "A" && side !== "B") || (nb && !model.missingByRef.has(target.refdes)));
  const kind = params.get("bomKind");
  const mode = nb ? "missing" : query.trim() || kind === "all" ? "all"
    : kind === "passive" || (!kind && target?.kind) ? "passive" : "active";
  let parts: BomPart[], hint = "";
  if (nb) {
    const term = query.trim().toLowerCase();
    const matches = (x: NoBomRow) => [x.refdes, x.value.A, x.value.B].some(v => v.toLowerCase().includes(term));
    parts = model.missing.filter(x => (!category || x.cls === category) && (!pres.length || pres.includes(prefix(x.refdes))) && matches(x)).map(x => x.part);
  } else if (query.trim()) {
    [parts, hint] = search(model.data, query);
  } else {
    parts = model.data.parts.filter(p => (mode === "all" || !!p.kind === (mode === "passive"))
      && model.review.listed(p.refdes, abnormal, false));
  }
  const total = nb ? model.counts.all : model.totals[mode === "missing" ? "all" : mode];
  return { query, category, pres, abnormal, mode, parts, hint, total, target, invalid, side };
}
