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

const manualLabels = {
  pn: "PEGA 料號", refs: "位號", name: "品名", spec: "規格", qty: "用量", mount: "安裝方式",
  approval: "承認狀態", fitted: "上件狀態", maker: "廠牌", mpn: "廠商料號",
};
type ManualField = keyof typeof manualLabels;
const manualFields = Object.keys(manualLabels) as ManualField[];
/** Sheet is zero-based. Header row and column numbers follow the original Excel coordinates. */
export type Manual69 = { sheet: number; headerRow: number } & Record<ManualField, number | null>;

// Keep flexible headings confined to manual 69 ↔ NV import. The strict automatic
// recognizer is also used to distinguish a 69 workbook from an NV workbook.
const extraHeaders: Record<ManualField, string[]> = {
  pn: ["PEGA 料號", "PEGA PN", "PEGA P/N", "PEGA Part Number", "Part Number", "Part No", "P/N", "PN", "料号"],
  refs: ["Ref Designator", "Reference Designator", "Part Reference", "Location", "Locations", "位号"],
  name: ["Part Name", "Name", "Description", "Part Description", "品名規格"],
  spec: ["Spec", "Specification", "廠牌/料號", "廠牌/廠商料號", "Manufacturer/MPN"],
  qty: ["Quantity", "數量", "数量"], mount: ["Mount", "Mounting", "S/D"],
  approval: ["Approval", "Approval Status"], fitted: ["Fitted", "Populate", "上件"],
  maker: ["Manufacturer", "Maker", "MFR", "MFG", "Brand", "廠商", "廠牌", "製造商", "製造廠商", "品牌"],
  mpn: ["Manufacturer Part Number", "Manufacturer Part No", "MFR Part Number", "MPN", "廠商料號", "製造商料號", "原廠料號"],
};

function suggestManual(row: string[], sheet: number, headerRow: number): Manual69 {
  const standard = { ...columns(row), maker: -1, mpn: -1 }, headings = row.map(key);
  const mapping = { sheet, headerRow } as Manual69;
  for (const field of manualFields) {
    const index = standard[field] >= 0 ? standard[field]
      : extraHeaders[field].map(label => headings.indexOf(key(label))).find(n => n >= 0);
    mapping[field] = index === undefined ? null : index + 1;
  }
  return mapping;
}

export function guessManual69(book: NvBomFile, sheet?: number, headerRow?: number): Manual69 {
  const automatic = sheet === undefined && headerRow === undefined ? find69Table(book) : null;
  if (automatic) return suggestManual(book.sheets[automatic.sheet].rows[automatic.mapping.headerRow - 1],
    automatic.sheet, automatic.mapping.headerRow);
  let guess = suggestManual([], 0, 1), best = -1;
  book.sheets.forEach(({ rows }, index) => {
    if (sheet !== undefined && sheet !== index) return;
    const from = headerRow === undefined ? 0 : headerRow - 1;
    const end = headerRow ?? Math.min(rows.length, 100);
    for (let i = from; i < end; i++) {
      const suggestion = suggestManual(rows[i] ?? [], index, i + 1);
      const score = (suggestion.refs ? 20 : 0) + (suggestion.pn ? 20 : 0)
        + manualFields.filter(field => suggestion[field] !== null).length + (i + 1 < rows.length ? 0.5 : 0);
      if (score > best) { best = score; guess = suggestion; }
    }
  });
  return guess;
}

function checkedManual(value: unknown, book?: NvBomFile): Manual69 {
  const raw = value as Partial<Manual69> | null;
  const index = raw?.sheet, headerRow = raw?.headerRow;
  if (!raw || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || (book && !book.sheets[index]))
    throw new Error("請重新選擇 69 BOM 工作表。");
  const sheet = book?.sheets[index];
  if (typeof headerRow !== "number" || !Number.isSafeInteger(headerRow) || headerRow < 1 || (sheet && headerRow >= sheet.rows.length))
    throw new Error("請選擇 69 BOM 的表頭列，表頭下方至少要有一列資料。");
  const mapping = { sheet: index, headerRow } as Manual69;
  // A blank heading can precede a valid placement column, particularly in CSV exports.
  const width = sheet?.rows.reduce((max, row) => Math.max(max, row.length), 0) ?? 16384;
  const assigned = new Map<number, string>();
  for (const field of manualFields) {
    const column = raw[field], label = manualLabels[field];
    if (column == null) {
      if (field === "pn" || field === "refs") throw new Error("請選擇 69 BOM 的「" + label + "」欄。");
      mapping[field] = null;
      continue;
    }
    if (!Number.isSafeInteger(column) || column < 1 || column > width)
      throw new Error("69 BOM 的「" + label + "」欄超出範圍，請重新選擇。");
    const previous = assigned.get(column);
    if (previous) throw new Error("69 BOM 的「" + previous + "」和「" + label + "」重複選到同一欄，請分開選擇。");
    assigned.set(column, label);
    mapping[field] = column;
  }
  return mapping;
}

export function normalizeManual69(value: unknown): Manual69 | undefined {
  try { return checkedManual(value); }
  catch { return undefined; }
}

function quantity(value: string) {
  const m = /^\*?\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/.exec(value);
  return m && Number(m[2] ?? 1) > 0 ? String(Number(m[1]) / Number(m[2] ?? 1)) : value;
}

// The ERP tree stores alternatives below their parent, with no placements of their own.
// Keep one shared source record per main row when expanding hundreds of references.
function readGroups(sheet: NvBomSheet, header: number, manual?: Manual69) {
  const col = columns(sheet.rows[header - 1] ?? []);
  if (manual) {
    for (const field of Object.keys(col) as (keyof typeof col)[]) col[field] = (manual[field] ?? 0) - 1;
  }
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
    if (manual && (manual.maker || manual.mpn)) {
      // The legacy reader expects maker/code in description. A separate spec column
      // can instead carry the voltage, tolerance etc. that are missing from the name.
      const maker = cell((manual.maker ?? 0) - 1), mpn = cell((manual.mpn ?? 0) - 1);
      const pair = maker || mpn ? maker + "/" + mpn : "";
      if (entry.description && entry.description !== pair && entry.description !== entry.name)
        entry.name = [entry.name, entry.description].filter(Boolean).join(" ");
      entry.description = pair;
    }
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

function asOwnBom(file: NvBomFile, { groups, warnings, company }: ReturnType<typeof readGroups>): OwnBom {
  const parts: OwnBomPart[] = groups.flatMap(group => group.refs.map(ref => ({
    ref, partNumber: group.partNumber, name: group.name, description: group.description, mount: group.mount,
    optional: group.optional, notFitted: group.notFitted, line: group.line, company: group,
  })));
  return { name: file.name, parts, warnings, company };
}
export function parse69Bom(file: NvBomFile): OwnBom {
  const table = require69Table(file);
  return asOwnBom(file, readGroups(file.sheets[table.sheet], table.mapping.headerRow));
}
export function readManual69(book: NvBomFile, mapping: Manual69): OwnBom {
  const selected = checkedManual(mapping, book);
  return asOwnBom(book, readGroups(book.sheets[selected.sheet], selected.headerRow, selected));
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
