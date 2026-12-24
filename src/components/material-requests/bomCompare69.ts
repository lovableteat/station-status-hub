import { readNvBomFile, type NvBomFile, type NvBomSheet } from "./nvBomCompare.ts";
import { expandBomRefs, type NvBomRead, type NvBomTableGuess, type OwnBom, type OwnBomPart } from "./bomCompareSources.ts";

export const compareModes = {
  "orcad-nv": { title: "OrCAD ↔ NV", left: "我的 BOM", right: "NV 的 BOM", a: "我", b: "NV" },
  "69-nv": { title: "69 BOM ↔ NV", left: "公司 69 BOM", right: "NV 的 BOM", a: "69", b: "NV" },
  "69-69": { title: "69 BOM ↔ 69 BOM", left: "69 BOM A（基準）", right: "69 BOM B（新版）", a: "A", b: "B" },
} as const;
export type CompareMode = keyof typeof compareModes;

// Leave the original board index untouched. The other modes each keep their own runs, marks and previous comparison.
export const compareBoardId = (id: string, mode: CompareMode) =>
  !id || mode === "orcad-nv" ? id : id + "--bom-" + mode;

export interface CompanyLine {
  line: number; partNumber: string; name: string; description: string; approval: string; mount: string;
}
export interface CompanyGroup extends CompanyLine {
  qty: string; refs: string[]; alternates: CompanyLine[]; optional: string; notFitted: boolean;
}
export interface CompanyInfo {
  sheet: string; header: number; root: string; mains: number; alternates: number;
}

const clean = (s = "") => s.normalize("NFKC").trim().replace(/\s+/g, " ");
const key = (s: string) => clean(s).toUpperCase().replace(/[\s_()*.]/g, "");
const columns = (row: string[]) => {
  const header = row.map(key);
  const index = (...labels: string[]) => labels.map(key).map(label => header.indexOf(label)).find(n => n >= 0) ?? -1;
  return {
    pn: index("主件料號", "料件料號", "料號", "主件料号"), name: index("品名", "料件名稱"),
    spec: index("規格", "规格", "Part Spec"), refs: index("插件位置", "零件位置", "位號", "Ref Des", "Reference"),
    qty: index("組成用量", "组成用量", "用量", "Qty"), mount: index("打件方式", "安裝方式", "SMT/DIP"),
    approval: index("承認狀態", "承认状态"), fitted: index("上件狀態", "Optional", "Population"),
  };
};

export function find69Table(file: NvBomFile): NvBomTableGuess | null {
  let pick: NvBomTableGuess | null = null, best = -1;
  file.sheets.forEach((sheet, index) => {
    const at = sheet.rows.findIndex(row => {
      if (!row.some(value => /料[號号]/.test(value))) return false;
      const c = columns(row);
      return c.pn >= 0 && c.refs >= 0 && c.name >= 0 && c.spec >= 0;
    });
    if (at < 0) return;
    const c = columns(sheet.rows[at]);
    const used = sheet.rows.slice(at + 1).filter(row => clean(row[c.refs]) && clean(row[c.pn])).length;
    if (used <= best) return;
    best = used;
    pick = { sheet: index, basis: "header", mapping: { headerRow: at + 1, partNumber: c.pn + 1,
      description: c.name + 1, refs: c.refs + 1, qty: c.qty + 1 || null, manufacturer: null, mpn: null } };
  });
  return pick;
}

export function require69Table(file: NvBomFile) {
  const table = find69Table(file);
  if (!table) throw new Error("「" + file.name + "」找不到 69 BOM 的主件料號、品名、規格和插件位置。請選公司匯出的 69 BOM。");
  return table;
}

function quantity(value: string) {
  const m = /^\*?\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/.exec(value);
  return m && Number(m[2] ?? 1) > 0 ? String(Number(m[1]) / Number(m[2] ?? 1)) : value;
}

// The ERP tree stores alternatives below their parent, with no placements of their own.
// Keep one shared source record per main row when expanding hundreds of references.
function readGroups(sheet: NvBomSheet, header: number) {
  const col = columns(sheet.rows[header - 1] ?? []);
  const groups: CompanyGroup[] = [], warnings: string[] = [];
  const seen = new Map<string, number>();
  const parents = new Map<number, CompanyGroup>();
  let root = "", last: CompanyGroup | undefined;
  let skipped = 0, alternates = 0;
  for (let i = header; i < sheet.rows.length; i++) {
    const row = sheet.rows[i], line = i + 1;
    const cell = (n: number) => clean(row[n]);
    const raw = cell(col.pn);
    if (!raw && !cell(col.refs)) continue;
    const tree = /^((?:\|\s*)*)(---|-\s*S\s*-)\s*/i.exec(raw);
    const depth = tree?.[1].match(/\|/g)?.length ?? 0;
    const partNumber = raw.slice(tree?.[0].length ?? 0).trim();
    const entry = { partNumber, name: cell(col.name), description: cell(col.spec), line,
      mount: cell(col.mount), approval: cell(col.approval) };
    if (tree && /S/i.test(tree[2])) {
      const parent = depth ? parents.get(depth - 1) : last;
      if (!parent || !partNumber) { warnings.push("第 " + line + " 列替代料未找到對應主料，未列入位號。"); continue; }
      parent.alternates.push(entry);
      alternates++;
      continue;
    }
    for (const n of parents.keys()) if (n >= depth) parents.delete(n);
    last = undefined;
    const value = cell(col.refs);
    if (!value) {
      if (!root && /^69-/i.test(partNumber)) root = partNumber;
      if (entry.mount) skipped++;
      continue;
    }
    const expanded = expandBomRefs(value);
    if (expanded.odd.length) warnings.push("第 " + line + " 列無法辨識的插件位置：" + expanded.odd.join("、"));
    const refs = expanded.refs.filter(ref => {
      const previous = seen.get(ref);
      if (previous) { warnings.push(ref + " 重複出現在第 " + previous + "、" + line + " 列，採用第 " + previous + " 列。"); return false; }
      seen.set(ref, line);
      return true;
    });
    if (!refs.length) continue;
    const qty = quantity(cell(col.qty));
    const optional = [cell(col.fitted), entry.mount, qty].find(s => /^(?:0|NI|DNI|DNP|DNM|NC|NO\s*POP|不上件|不打件)$/i.test(s)) ?? "";
    if (qty && !optional && Number(qty) !== expanded.refs.length) {
      warnings.push("第 " + line + " 列 " + partNumber + " 用量 " + qty + "，插件位置有 " + expanded.refs.length + " 個，依位號比對。");
    }
    if (!partNumber) warnings.push("第 " + line + " 列未填主件料號。");
    last = { ...entry, qty, refs, alternates: [], notFitted: !!optional, optional };
    parents.set(depth, last);
    groups.push(last);
  }
  if (!groups.length) throw new Error("「" + sheet.name + "」有 69 BOM 表頭，但插件位置沒有可比對的位號。");
  if (skipped) warnings.push(skipped + " 列有打件方式但沒有插件位置，無法逐位號比對。");
  return { groups, warnings, company: { sheet: sheet.name, header, root, mains: groups.length, alternates } };
}

export function parse69Bom(file: NvBomFile): OwnBom {
  const table = require69Table(file);
  const { groups, warnings, company } = readGroups(file.sheets[table.sheet], table.mapping.headerRow);
  const parts: OwnBomPart[] = groups.flatMap(group => group.refs.map(ref => ({
    ref, partNumber: group.partNumber, name: group.name, description: group.description, mount: group.mount,
    optional: group.optional, notFitted: group.notFitted, line: group.line, company: group,
  })));
  return { name: file.name, parts, warnings, company };
}
export const read69BomFile = async (file: File) => parse69Bom(await readNvBomFile(file));

export function read69Right(sheet: NvBomSheet, header: number): NvBomRead {
  const { groups, warnings, company } = readGroups(sheet, header);
  return { warnings, company, unplaced: [], items: groups.map(group => ({
    row: group.line, partNumber: group.partNumber, refs: group.refs, qty: group.qty, description: group.name,
    mount: group.mount, notFitted: group.notFitted, sources: [], company: group,
  })) };
}

export const lineSignature = (part: CompanyLine) =>
  [part.partNumber, part.name, part.description, part.mount, part.approval].map(s => clean(s).toUpperCase()).join("\t");
export const groupSignature = (group: CompanyGroup) =>
  JSON.stringify([lineSignature(group), group.qty, group.notFitted, [...new Set(group.alternates.map(lineSignature))].sort()]);
export const companySources = (part?: CompanyGroup) => part?.alternates
  .map(a => [a.partNumber, a.description || a.name].filter(Boolean).join(" ")).join("、") ?? "";
