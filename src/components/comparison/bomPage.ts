import { NB_ORDER, noBomCounts, noBomRows, prefix, search, stats, view, type BomLookup, type BomPart, type NoBomRow, type Side } from "./bomLookup.ts";
import { defaultOptions, liveHidden, type RuleProfile } from "./rulePool.ts";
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
  const review = view(data, rows, row => liveHidden(row, profile, engine051));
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

function profileSignature(p: RuleProfile | null) {
  return p && JSON.stringify([p.profile_id, p.revision, [...p.disabled_rule_ids].sort(), [...p.force_on ?? []].sort(),
    { ...defaultOptions, ...p.options }]);
}

export const defaultMarks = { props: ["Optional", "POP?"], values: ["NI", "NOPOP"], install: ["I", "POP", "MOUNT"] };
export type DrawingSettings = BomLookup["sides"]["A"]["dnp"];
export function markSignature(d: DrawingSettings) {
  const values = (v: string[]) => [...new Set(v.map(s => s.trim().toUpperCase()))].sort();
  return JSON.stringify([d.props.map(s => s.trim()), values(d.values), values(d.install ?? defaultMarks.install)]);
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
