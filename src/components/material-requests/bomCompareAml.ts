import type { AmlScope, NvBomItem, NvBomRead } from "./bomCompareSources.ts";

// This is the structure of a multi-level AML report, independent of board name,
// worksheet, header position and the presence of Find # / Primary.
const key = (s = "") => s.normalize("NFKC").trim().toUpperCase();
const heading = (s: string) => key(s).replace(/[\s_.-]+/g, "");

export function amlColumns(header: string[]) {
  const names = header.map(heading);
  const column = (...aliases: string[]) => names.findIndex(name => aliases.includes(name));
  const level = column("LEVEL", "LVL", "BOMLEVEL"), type = column("ITEMTYPE", "PARTTYPE");
  if (level < 0 || type < 0 || column("NUMBER", "PARTNUMBER", "NVPN", "NVPARTNUMBER") < 0) return null;
  // Parent / Location PLM exports use A-level continuation rows instead of repeated AML placements.
  if (column("PARENTNUMBER", "PARENTPARTNUMBER", "PARENTPN") >= 0 && column("LOCATION", "LOCATIONS") >= 0) return null;
  return { level, type, find: column("FIND#", "FINDNUMBER", "FINDNUM", "FINDNO"), primary: column("PRIMARY", "ISPRIMARY") };
}

type Columns = NonNullable<ReturnType<typeof amlColumns>>;
type Entry = { item: NvBomItem; scope: string; find: string; alternate: boolean };
type Row = { item: NvBomItem; odd: string[]; cells: string[]; fittedSpecified?: boolean };
type Assembly = Omit<AmlScope, "refs"> & { level: number; refs: Set<string> };

function combine(entries: Entry[]): NvBomItem {
  const base = entries.find(e => !e.alternate) ?? entries[0];
  const first = base.item;
  const item: NvBomItem = { ...first, refs: [], sources: [] };
  const scopes = new Set(entries.map(e => e.scope));
  const finds = new Set(entries.map(e => e.find).filter(Boolean));
  const differentPart = entries.some(e => key(e.item.partNumber) !== key(first.partNumber)
    && !(e.alternate && e.find && e.find === base.find && !base.alternate));
  const differentFit = entries.some(e => e.item.notFitted !== first.notFitted);
  if (scopes.size > 1 || finds.size > 1 || differentPart || differentFit) {
    const reason = scopes.size > 1 ? "不同子組件用了同一個位號" : differentFit ? "同一位號的上件狀態不同" : "同一位號列了不同的料";
    const lines = entries.map(e => e.item.row).join("、");
    item.conflict = "NV " + reason + "，請核對第 " + lines + " 列。";
    item.partNumber = [...new Set(entries.map(e => e.item.partNumber))].join("、");
    item.description = "";
    item.qty = item.mount = "";
    item.notFitted = false;
    return item;
  }
  for (const { item: line, alternate } of entries) {
    for (const source of line.sources) {
      item.sources.push({ ...source, alternate: alternate || source.alternate,
        ...(line.description && line.description !== first.description ? { description: source.description || line.description } : {}),
        ...(line.mount && line.mount !== first.mount ? { mount: source.mount || line.mount } : {}),
      });
    }
  }
  return item;
}

/** Repeated manufacturer rows describe which parts are valid at each individual
 * reference. A partially overlapping list must not give its sources to other refs. */
export function readAml(rows: Iterable<Row>, columns: Columns, compareRefs: (a: string, b: string) => number,
  company?: { scope?: string }): NvBomRead {
  const parents: Assembly[] = [], assemblies: Assembly[] = [];
  const selected = company?.scope;
  const included = (id: string) => !selected || id === selected || id.startsWith(selected + "/");
  const placements: Entry[] = [], unplaced: NvBomItem[] = [], warnings: string[] = [];
  let previous: Entry | undefined, skipped = 0, oddRefs = 0;
  for (const { item, cells, odd, fittedSpecified } of rows) {
    const type = heading(cells[columns.type]), depth = key(cells[columns.level]);
    const find = key(cells[columns.find]), primary = key(cells[columns.primary]);
    const adjacent = previous && previous.item.row === item.row - 1 ? previous : undefined;
    const explicitAlt = /^(A|ALT|ALTERNATE|SUB|SUBSTITUTE)$/.test(depth) || /^(NO|N|FALSE|0)$/.test(primary);
    const numeric = depth && Number.isFinite(Number(depth)) ? Number(depth) : undefined;
    const document = /^(DOCUMENT|DOCUMENTATION|ATTACHMENT|DRAWING)$/.test(type) ||
      (company && /^(PROJECTDOCUMENT|DOCUMENTPART)$/.test(type));
    const assembly = (type === "PROJECTPART" && (!item.refs.length || numeric === 0)) ||
      (!item.refs.length && odd.some(ref => /^SBOM/i.test(ref))) ||
      (company && /^(ASSEMBLY|SUBASSEMBLY|SUBBOM|SBOM)$/.test(type));
    // A missing level on a sub-BOM header must still end the previous sub-BOM.
    const level = numeric ?? (company && assembly ? 1 : undefined);
    if (level !== undefined) while (parents.length && parents[parents.length - 1].level >= level) parents.pop();
    if (assembly || document) {
      if (assembly && level !== undefined && !(company && document)) {
        // A row path distinguishes repeated subassemblies with the same part number or title.
        const id = [...parents.map(p => p.row), item.row].join("/");
        const name = [item.partNumber, item.description].filter(Boolean).join(" · ") || odd[0] || "未命名子板";
        const parent = { id, name, row: item.row, level, refs: new Set<string>() };
        parents.push(parent);
        if (company) assemblies.push(parent);
      }
      if (included(parents[parents.length - 1]?.id ?? "")) skipped++;
      previous = undefined;
      continue;
    }
    const scope = parents[parents.length - 1]?.id ?? "";
    const sameContext = adjacent && scope === adjacent.scope && (!find || !adjacent.find || find === adjacent.find);
    const hasMpn = item.sources.some(s => s.mpn);
    if (!item.partNumber && !item.description && !hasMpn) {
      if (sameContext && item.refs.length && !type) {
        adjacent.item.refs.push(...item.refs);
        if (company) for (const p of parents) for (const ref of item.refs) p.refs.add(ref);
      }
      continue;
    }
    const continuation = sameContext && (!item.qty || item.qty === adjacent.item.qty) &&
      (!item.partNumber || key(item.partNumber) === key(adjacent.item.partNumber));
    if (!item.refs.length && sameContext && hasMpn && !odd.length &&
      (continuation || (explicitAlt && find && find === adjacent.find))) {
      item.refs = adjacent.item.refs;
      item.partNumber ||= adjacent.item.partNumber;
      item.description ||= adjacent.item.description;
      item.mount ||= adjacent.item.mount;
      if (company && !fittedSpecified) item.notFitted = adjacent.item.notFitted;
      for (const source of item.sources) source.partNumber ||= item.partNumber;
    }
    if (!item.refs.length) {
      if (included(scope)) unplaced.push(item);
      previous = undefined;
      continue;
    }
    // Count every placement once per ancestor. Keep the picker usable after a scope change.
    if (company) for (const p of parents) for (const ref of item.refs) p.refs.add(ref);
    previous = { item, scope, find, alternate: explicitAlt };
    if (!included(scope)) continue;
    if (odd.length) oddRefs++;
    placements.push(previous);
  }

  if (selected && !assemblies.some(p => p.id === selected && p.refs.size)) {
    throw new Error("目前工作表找不到選取的子板位號，請重新選擇子板或查看整份 NV BOM。");
  }
  const byRef = new Map<string, Entry[]>(), mismatch = new Set<string>();
  for (const entry of placements) {
    const { item } = entry;
    const refs = new Set(item.refs);
    const qty = Number(item.qty.replace(/,/g, ""));
    if (item.qty && Number.isFinite(qty) && qty !== refs.size) mismatch.add("第 " + item.row + " 列數量 " + item.qty + "、位號 " + refs.size + " 個");
    for (const ref of refs) {
      const list = byRef.get(ref);
      if (list) list.push(entry);
      else byRef.set(ref, [entry]);
    }
  }
  if (!byRef.size) throw new Error("NV 多階 BOM 沒有可比對的零件位號。請檢查工作表和 Ref Des 欄。");
  const groups = new Map<string, NvBomItem>();
  for (const [ref, entries] of byRef) {
    const id = entries.map(e => e.item.row).join(",");
    let group = groups.get(id);
    if (!group) {
      group = combine(entries);
      groups.set(id, group);
    }
    group.refs.push(ref);
  }
  const items = [...groups.values()];
  const seen = new Set<number>();
  for (const item of items) {
    item.refs.sort(compareRefs);
    if (seen.has(item.row)) item.placementKey = item.row + ":" + item.refs[0];
    seen.add(item.row);
    if (item.conflict) warnings.push(item.refs.slice(0, 3).join("、") + " · " + item.conflict);
  }
  if (mismatch.size) warnings.push("NV 數量和位號個數不同，依位號比對。" + [...mismatch].slice(0, 5).join("、"));
  if (oddRefs) warnings.push("NV 有 " + oddRefs + " 列包含無法辨識的位號，請核對 Ref Des。");
  const multipleRoots = assemblies.filter(p => p.level === 0 && p.refs.size).length > 1;
  const scopes = assemblies.filter(p => p.refs.size && (p.level > 0 || multipleRoots))
    .map(({ id, name, row, refs }) => ({ id, name, row, refs: refs.size }));
  return { items, unplaced, warnings, aml: { skipped, rows: placements.length,
    ...(company && { scopes }), ...(selected && { selectedScope: selected }) } };
}
