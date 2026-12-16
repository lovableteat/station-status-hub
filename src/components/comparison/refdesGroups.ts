import type { ReviewReply, TrackRow } from "./types.ts";

/** n is the original 1-based tracker position, even when the list is filtered. */
export type GroupRow = Pick<TrackRow, "key" | "severity" | "refdes" | "rule" | "parent" | "children"> &
  { n: number; reply?: Partial<ReviewReply>; source?: string };
export type Groups = Record<string, string[]>;
export type LayoutRow = [id: string, kind: "row" | "group" | "child", depth: 0 | 1];
export const MIN_GROUP = 3;
export const gid = (rd: string) => "G|" + rd;
export const isGroup = (id?: string | null) => !!id?.startsWith("G|");
export const rdOf = (id: string) => id.slice(2);
export function singleRefdes(row: GroupRow) {
  const refs = row.refdes.join(", ").split(/[\s,;]+/).filter(Boolean);
  return refs.length === 1 ? refs[0] : null;
}
export const inRootcause = (row: GroupRow) => !!(row.parent || row.children?.length);
export function groups(rows: GroupRow[], min = MIN_GROUP): Groups {
  const by = new Map<string, GroupRow[]>();
  for (const row of rows) {
    const rd = singleRefdes(row);
    if (!rd || inRootcause(row)) continue;
    if (!by.has(rd)) by.set(rd, []);
    by.get(rd)!.push(row);
  }
  return Object.fromEntries([...by].filter(([, list]) => list.length >= min)
    .map(([rd, list]) => [rd, list.sort((a, b) => a.n - b.n).map(d => d.key)]));
}
export function memberOf(grp: Groups): Record<string, string> {
  return Object.fromEntries(Object.entries(grp).flatMap(([r, keys]) => keys.map(k => [k, r])));
}
export function topSev(rows: GroupRow[]) {
  const rank = ["INFO", "WARN", "ERROR"];
  return rows.reduce((s, r) => rank.indexOf(r.severity) > rank.indexOf(s) ? r.severity : s, rows[0]?.severity ?? "INFO");
}
export function layout(view: GroupRow[], grp: Groups, expanded: ReadonlySet<string>): LayoutRow[] {
  const mem = new Map(Object.entries(memberOf(grp))), visible = new Map<string, string[]>();
  for (const row of view) {
    const rd = mem.get(row.key);
    if (!rd) continue;
    if (!visible.has(rd)) visible.set(rd, []);
    visible.get(rd)!.push(row.key);
  }
  const out: LayoutRow[] = [];
  for (const { key } of view) {
    const rd = mem.get(key);
    if (!rd) out.push([key, "row", 0]);
    else if (visible.has(rd)) {
      out.push([gid(rd), "group", 0]);
      if (expanded.has(rd)) for (const child of visible.get(rd)!) out.push([child, "child", 1]);
      visible.delete(rd);
    }
  }
  return out;
}
export function parentInfo(rd: string, grp: Groups, byKey: Record<string, GroupRow>, visible: ReadonlySet<string>,
  filled: (d: GroupRow) => boolean = d => !!d.reply?.disp) {
  const kids = grp[rd].map(k => byKey[k]).filter(Boolean), n = kids.length;
  const m = kids.filter(d => visible.has(d.key)).length, k = new Set(kids.map(d => d.rule)).size;
  const done = kids.filter(filled).length;
  return { rd, n, m, k, sev: topSev(kids), done, first: Math.min(...kids.map(d => d.n)), disp: "已回 " + done + "/" + n,
    text: rd + " 共 " + n + " 筆審查項（" + k + " 種規則）" + (m === n ? "" : "，目前顯示 " + m + " 筆") };
}
export function tri(keys: string[], checked: ReadonlySet<string>) {
  const n = keys.filter(k => checked.has(k)).length;
  return n === 0 ? "none" : n === keys.length ? "all" : "some";
}
export function toggleGroup(keys: string[], checked: ReadonlySet<string>) {
  const out = new Set(checked), remove = tri(keys, checked) === "all";
  for (const k of keys) if (remove) out.delete(k); else out.add(k);
  return out;
}
export const prune = (checked: ReadonlySet<string>, visible: ReadonlySet<string>) => new Set([...checked].filter(k => visible.has(k)));
export const sourceZh = (row: GroupRow) => !row.reply?.disp ? "未填" : row.source === "BATCH" ? "批次" : "個別";
export function summary(rows: GroupRow[]) {
  function count(by: (row: GroupRow) => string) {
    const map = new Map<string, number>();
    for (const row of rows) map.set(by(row), (map.get(by(row)) ?? 0) + 1);
    return Object.fromEntries(map);
  }
  const has = rows.filter(d => d.reply?.disp).length;
  return { n: rows.length, parts: count(d => singleRefdes(d) || d.refdes.join(", ").trim() || "(無)"),
    rules: count(d => d.rule), sevs: count(d => d.severity), has, blank: rows.length - has };
}
export function plan(rows: GroupRow[], fields: Partial<ReviewReply>, overwrite = false): Record<string, Partial<ReviewReply>> {
  const changes = new Map<string, Partial<ReviewReply>>();
  for (const { key, reply } of rows) {
    if (!overwrite && reply?.disp) continue;
    const patch: Partial<ReviewReply> = {};
    for (const field of Object.keys(fields) as (keyof ReviewReply)[]) {
      const value = fields[field]?.trim();
      if (value && (overwrite || !reply?.[field]) && reply?.[field] !== value) patch[field] = value;
    }
    if (Object.keys(patch).length) changes.set(key, patch);
  }
  return Object.fromEntries(changes);
}
