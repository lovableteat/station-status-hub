/**
 * BOM COMPARE reads two files. The own BOM is the fixed tab-separated report OrCAD Capture writes, one line per
 * reference designator. The NV BOM is a workbook whose layout changes from one delivery to the next, so its table is
 * found by header names first, then by what the cells contain, and the reading can always be corrected by hand.
 */
import { placementRefs, type NvBomFile, type NvBomMapping, type NvBomSheet } from "./nvBomCompare.ts";
import { inferNvBomMappingAt, validateNvBomHeaderMapping } from "./nvBomMapping.ts";
import { amlColumns, readAml } from "./bomCompareAml.ts";
import type { CompanyGroup, CompanyInfo } from "./bomCompare69.ts";

const text = (value: unknown) => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
const upper = (value: unknown) => text(value).toUpperCase();
const order = new Intl.Collator("zh-TW", { numeric: true, sensitivity: "base" });
export const compareRefs = (left: string, right: string) => order.compare(left, right);

// ---------------------------------------------------------------------------------------------------- own BOM

export interface OwnBomPart {
  company?: CompanyGroup;
  ref: string; partNumber: string; name: string; description: string; mount: string;
  /** The Optional property as written; 「NI」 means the part is drawn but not fitted. */
  optional: string; notFitted: boolean; line: number;
}
export interface OwnBom { name: string; parts: OwnBomPart[]; warnings: string[]; company?: CompanyInfo }

const OWN_COLUMNS = { ref: "PARTREFERENCE", partNumber: "PARTNUMBER", name: "COMPONENTNAME", description: "DESCRIPTION", mount: "PACKAGETYPE", optional: "OPTIONAL" } as const;
const NOT_FITTED = new Set(["NI", "DNI", "DNP", "DNM", "NOPOP", "NO POP", "NC"]);
const columnName = (value: string) => value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]+/g, "");

function splitDelimited(line: string, delimiter: string) {
  if (delimiter === "\t" || !line.includes('"')) return line.split(delimiter);
  const cells: string[] = [];
  let cell = "", quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { cell += '"'; index++; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { cells.push(cell); cell = ""; } else cell += char;
  }
  cells.push(cell);
  return cells;
}

export function parseOwnBomText(source: string, name: string): OwnBom {
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const first = lines.findIndex(line => line.trim());
  const delimiter = first >= 0 && lines[first].includes("\t") ? "\t" : ",";
  const header = first >= 0 ? splitDelimited(lines[first], delimiter).map(columnName) : [];
  const column = Object.fromEntries(Object.entries(OWN_COLUMNS).map(([key, label]) => [key, header.indexOf(label)])) as Record<keyof typeof OWN_COLUMNS, number>;
  if (column.ref < 0 || column.partNumber < 0) {
    const seen = first >= 0 ? text(lines[first]).slice(0, 120) : "";
    throw new Error(`這不是 OrCAD 匯出的 BOM：第一列要有「Part Reference」和「Part Number」兩欄。${seen ? `這份的第一列是「${seen}」。` : "這份檔案是空的。"}如果這是 NV 的 Excel，請放到右邊。`);
  }
  const parts: OwnBomPart[] = [], warnings: string[] = [], seen = new Map<string, number>();
  const repeated: string[] = [];
  let blank = 0;
  for (let index = first + 1; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    const cells = splitDelimited(lines[index], delimiter);
    const cell = (key: keyof typeof OWN_COLUMNS) => column[key] < 0 ? "" : text(cells[column[key]]);
    // The report writes one reference per line; a grouped export lists several, and each is still one part.
    const refs = upper(cell("ref")).split(/[\s,;]+/).filter(Boolean);
    if (!refs.length) { blank++; continue; }
    const optional = cell("optional");
    for (const ref of refs) {
      if (seen.has(ref)) { repeated.push(ref); continue; }
      seen.set(ref, index + 1);
      parts.push({ ref, partNumber: cell("partNumber"), name: cell("name"), description: cell("description"), mount: cell("mount"), optional, notFitted: NOT_FITTED.has(optional.toUpperCase()), line: index + 1 });
    }
  }
  if (!parts.length) throw new Error("這份 BOM 的表頭對了，但下面沒有任何一列有位號（Part Reference）。請確認匯出的是整份 BOM。");
  if (blank) warnings.push(`我的 BOM 有 ${blank} 列沒有位號，沒有列入比對。`);
  if (repeated.length) warnings.push(`我的 BOM 有 ${repeated.length} 個位號重複出現（例如 ${repeated.slice(0, 5).join("、")}），只用第一次出現的那一列。`);
  return { name, parts, warnings };
}

function decode(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("big5").decode(bytes); }
}

export async function readOwnBomFile(file: File): Promise<OwnBom> {
  if (/\.(xlsx?|xlsm|pdf|zip|docx?)$/i.test(file.name)) throw new Error(`「${file.name}」不是 OrCAD 匯出的 BOM 文字檔（.BOM）。如果這是 NV 的 Excel，請放到右邊。`);
  if (file.size > 20_000_000) throw new Error(`「${file.name}」超過 20 MB，不像一份 BOM 文字檔，沒有讀取。`);
  return parseOwnBomText(decode(new Uint8Array(await file.arrayBuffer())), file.name);
}

/** A dropped file is the own BOM when it is text that starts with the OrCAD header. */
export async function looksLikeOwnBom(file: File) {
  if (/\.(xlsx?|xlsm)$/i.test(file.name)) return false;
  if (/\.bom$/i.test(file.name)) return true;
  const head = columnName(decode(new Uint8Array(await file.slice(0, 600).arrayBuffer())).split(/\r\n|\n|\r/).find(line => line.trim()) ?? "");
  // 「Component_Name」 is OrCAD's own word: an NV table saved as CSV may well have the other two.
  return head.includes(OWN_COLUMNS.ref) && head.includes(OWN_COLUMNS.partNumber) && head.includes(OWN_COLUMNS.name);
}

// ----------------------------------------------------------------------------------------------------- NV BOM

export interface NvBomSource {
  partNumber: string; manufacturer: string; mpn: string; row: number; alternate: boolean; ambiguousMaker?: boolean;
  /** Repeated or alternate rows can specify ratings different from the first row. */
  description?: string; mount?: string;
}
export interface NvBomItem {
  company?: CompanyGroup;
  /** Two subsets of the same row may be covered by different AML lists. */
  placementKey?: string;
  conflict?: string;
  row: number; partNumber: string; description: string; qty: string; mount: string;
  refs: string[]; sources: NvBomSource[]; notFitted: boolean;
}
export interface AmlScope { id: string; name: string; refs: number; row: number }
export interface NvBomRead {
  items: NvBomItem[];
  unplaced: NvBomItem[];
  warnings: string[];
  company?: CompanyInfo;
  aml?: { skipped: number; rows: number; scopes?: AmlScope[]; selectedScope?: string };
}

const META = {
  level: ["LEVEL", "LVL", "BOM LEVEL"],
  mount: ["S/D", "MOUNT METHOD", "MOUNTING TYPE", "MOUNT TYPE", "SMT/DIP", "PROCESS"],
  population: ["POPULATION", "POPULATION STATUS", "MOUNT STATUS", "FIT STATUS", "DNP", "DNI", "DNM", "DO NOT POPULATE", "DO NOT MOUNT", "DO NOT INSTALL", "STUFF", "STUFF OPTION"],
} as const;
const ALTERNATE_LEVEL = /^(?:A|ALT|ALTERNATE|SUB|SUBSTITUTE)$/;
const isPlacement = (ref: string) => /^[A-Z][A-Z0-9_]*\d[A-Z0-9_]*$/.test(ref) && !ref.startsWith("SBOM");

/** 「C1-C5」, 「C1~5」 and 「R10..R12」 are ranges; anything else is taken as written. */
export function expandBomRefs(value: string): { refs: string[]; odd: string[] } {
  const joined = upper(value).replace(/\s*(?:~|–|—|\.\.|(?<=\d)-(?=[A-Z]*\d+(?:[\s,;，；、]|$)))\s*/g, "~");
  const refs: string[] = [], odd: string[] = [];
  for (const token of joined.split(/[\s,，;；、]+/).filter(Boolean)) {
    const range = /^([A-Z][A-Z_]*)(\d+)~(?:\1)?(\d+)$/.exec(token);
    if (range) {
      const start = Number(range[2]), end = Number(range[3]);
      if (end > start && end - start <= 2000) { for (let index = start; index <= end; index++) refs.push(`${range[1]}${index}`); continue; }
    }
    (isPlacement(token) ? refs : odd).push(token);
  }
  return { refs: [...new Set(refs)], odd };
}

const splitList = (value: string) => value.split(/[;；|\r\n]+/).map(entry => text(entry)).filter(Boolean);
/** 「000-0000-000$AA(1234567)」 carries a vendor code after the part number. */
const cleanMpn = (value: string) => value.replace(/\(\d{4,}\)$/, "").trim();

/** A single NV manufacturer slot can contain several complete MPNs. Pair makers first:
 * commas in "Co., Ltd." and packing suffixes such as ",125" are part of their fields.
 * Leave the original slots intact for the source columns, comparisons with history and review keys. */
export function individualNvSources(sources: readonly NvBomSource[]): Array<NvBomSource & { fromList?: true }> {
  return sources.flatMap(source => {
    if (!/[,，]/.test(source.mpn)) return [source];
    const codes = source.mpn.split(/[,，]\s*(?=[A-Za-z0-9._+/-]{5,}(?:\s*[,，]|\s*$))/).map(s => s.trim());
    if (codes.length < 2 || !codes.every(code => /^[\w.+/-]{5,}(?:,\d{1,4})?$/.test(code) && /\d/.test(code))) return [source];
    return codes.map(mpn => ({ ...source, mpn, fromList: true as const }));
  });
}

function rowSources(partNumber: string, manufacturer: string, mpn: string, row: number, alternate: boolean): NvBomSource[] {
  const makers = splitList(manufacturer), numbers = splitList(mpn).map(cleanMpn);
  if (!numbers.length) return partNumber || makers.length ? [{ partNumber, manufacturer: makers.join("; "), mpn: "", row, alternate }] : [];
  // Leave the original display intact, but do not certify pairs after a missing/shifted cell.
  const ambiguous = (makers.length > 1 && makers.length !== numbers.length) || [manufacturer, mpn].some(s => /(?:^|[;；|])\s*[;；|]/.test(s));
  return numbers.map((number, index) => ({ partNumber, manufacturer: makers.length === numbers.length ? makers[index] : makers.length === 1 ? makers[0] : makers[index] ?? "", mpn: number, row, alternate,
    ...(ambiguous ? { ambiguousMaker: true } : {}) }));
}

function metaColumns(header: string[]) {
  const headings = header.map(upper);
  const find = (labels: readonly string[]) => headings.findIndex(label => labels.includes(label));
  return { level: find(META.level), mount: find(META.mount), population: find(META.population), populationLabel: headings[find(META.population)] ?? "" };
}

function isNotFitted(cells: string[], meta: ReturnType<typeof metaColumns>) {
  const population = meta.population >= 0 ? upper(cells[meta.population]) : "";
  const flagColumn = /^(?:DNP|DNI|DNM|DO NOT )/.test(meta.populationLabel);
  return /^(?:DNP|DNI|DNM|NI|NOPOP|NO POP|NOT FITTED|NOT POPULATED|UNPOPULATED|DO NOT (?:POPULATE|MOUNT|INSTALL))$/.test(population)
    || flagColumn && /^(?:TRUE|YES|Y|1|X|✓)$/.test(population);
}

/** Only the 69 ↔ NV workflow supplies the third argument, even when showing the whole board. */
export function readNvBomItems(sheet: NvBomSheet, mapping: NvBomMapping, company?: { scope?: string }): NvBomRead {
  if (!mapping.refs) throw new Error("還不知道 NV BOM 的位號在哪一欄。請在「調整欄位」指出位號（Ref Des／Location）那一欄。");
  const header = sheet.rows[mapping.headerRow - 1] ?? [];
  const meta = metaColumns(header);
  const aml = amlColumns(header);
  if (company?.scope && !aml) throw new Error("目前工作表沒有多階 BOM 的子板資料，請重新選擇工作表或清除子板。");
  const mapped = (["partNumber", "mpn", "manufacturer", "description", "qty", "refs"] as const).flatMap(key => mapping[key] ? [mapping[key]! - 1] : []);
  function* decodedRows() {
    for (let row = mapping.headerRow; row < sheet.rows.length; row++) {
      const cells = sheet.rows[row];
      if (!cells.some(value => text(value)) || mapped.every(column => upper(cells[column]) === upper(header[column]))) continue;
      const cell = (key: "partNumber" | "mpn" | "manufacturer" | "description" | "qty" | "refs") => {
        const column = mapping[key];
        if (!column) return "";
        let raw = String(cells[column - 1] ?? "").trim();
        // AML ordering codes can be separated by a comma and a hard line break.
        if (aml && key === "mpn") raw = raw.replace(/[,，][ \t]*\r?\n(?=\s*[\w.+/-]{5,})/g, "\n");
        return text(key === "mpn" || key === "manufacturer" ? raw.replace(/([;；|])\s*\r?\n/g, "$1").replace(/\r\n?|\n/g, ";") : raw);
      };
      const { refs, odd } = expandBomRefs(cell("refs"));
      const partNumber = cell("partNumber"), mpn = cell("mpn"), manufacturer = cell("manufacturer");
      const item: NvBomItem = { row: row + 1, partNumber, description: cell("description"), qty: cell("qty"), refs,
        mount: meta.mount >= 0 ? text(cells[meta.mount]) : "", sources: rowSources(partNumber, manufacturer, mpn, row + 1, false),
        notFitted: isNotFitted(cells, meta) };
      yield { cells, row, item, odd, mpn, fittedSpecified: meta.population >= 0 && !!text(cells[meta.population]) };
    }
  }
  if (aml) return readAml(decodedRows(), aml, compareRefs, company);
  const items: NvBomItem[] = [], unplaced: NvBomItem[] = [], warnings: string[] = [];
  let current: NvBomItem | undefined, previousRow = -1, assumed = 0, oddRefs = 0;
  const quantityMismatch: string[] = [];
  for (const { cells, row, item, odd, mpn } of decodedRows()) {
    const { partNumber, description, qty, refs, mount } = item;
    const level = meta.level >= 0 ? upper(cells[meta.level]) : "";
    if (!partNumber && !mpn && !description) {
      // A long reference list sometimes runs over onto lines of its own.
      if (refs.length && current && previousRow === row - 1) { current.refs.push(...refs); previousRow = row; }
      continue;
    }
    // A table with a level column that says something else here is a footer (「Green Factor」, 「Total」).
    if (meta.level >= 0 && level && !/^\d+(?:\.\d+)*$/.test(level) && !ALTERNATE_LEVEL.test(level)) continue;
    // Without a level that says so, a line with no references and no quantity right under a part is one more source
    // of that part: an approved-manufacturer line, or an alternate.
    const sameItem = Boolean(current) && (!partNumber || partNumber.toUpperCase() === current!.partNumber.toUpperCase());
    const alternate = ALTERNATE_LEVEL.test(level) || !refs.length && !qty && Boolean(current) && previousRow === row - 1 && (meta.level < 0 || sameItem);
    if (alternate && current) {
      if (!ALTERNATE_LEVEL.test(level) && !sameItem) assumed++;
      current.sources.push(...item.sources.map(source => ({
        ...source, alternate: true, ...(description && description !== current!.description ? { description } : {}),
        ...(mount && mount !== current!.mount ? { mount } : {}),
      })));
      previousRow = row;
      continue;
    }
    if (odd.length) oddRefs++;
    current = item;
    (refs.length ? items : unplaced).push(current);
    previousRow = row;
  }

  // A report with one line per approved manufacturer repeats the part and its references on every line.
  const merged: NvBomItem[] = [], byPlacement = new Map<string, NvBomItem>();
  for (const item of items) {
    const key = item.partNumber ? JSON.stringify([item.partNumber.toUpperCase(), [...item.refs].sort()]) : "";
    const prior = key ? byPlacement.get(key) : undefined;
    if (prior) {
      prior.sources.push(...item.sources.map(source => ({ ...source, alternate: false,
        ...(item.description && item.description !== prior.description ? { description: source.description || item.description } : {}),
        ...(item.mount && item.mount !== prior.mount ? { mount: source.mount || item.mount } : {}),
      })));
      continue;
    }
    if (key) byPlacement.set(key, item);
    merged.push(item);
  }
  const owner = new Map<string, NvBomItem>(), repeated: string[] = [];
  for (const item of merged) {
    item.refs = [...new Set(item.refs)].filter(ref => {
      if (!owner.has(ref)) { owner.set(ref, item); return true; }
      repeated.push(`${ref}（第 ${owner.get(ref)!.row}、${item.row} 列）`);
      return false;
    }).sort(compareRefs);
    const count = Number(item.qty.replace(/,/g, ""));
    if (item.qty && Number.isFinite(count) && item.refs.length && Math.abs(count - item.refs.length) > 1e-9) quantityMismatch.push(`第 ${item.row} 列數量 ${item.qty}、位號 ${item.refs.length} 個`);
  }
  if (mapping.refs && expandBomRefs(text(header[mapping.refs - 1])).refs.length) warnings.push(`NV BOM 第 ${mapping.headerRow} 列被當成表頭，但它的位號欄寫的是「${text(header[mapping.refs - 1]).slice(0, 30)}」，看起來像資料。如果這份沒有表頭列，這一列的料沒有被比到。`);
  if (!merged.length) throw new Error("在 NV BOM 指定的位號欄裡，找不到任何像 R1、C12 這樣的位號。請在「調整欄位」確認位號是哪一欄、表頭在第幾列。");
  if (repeated.length) warnings.push(`NV BOM 有 ${repeated.length} 個位號出現在兩筆料：${repeated.slice(0, 5).join("、")}${repeated.length > 5 ? "…" : ""}。只用第一筆比對。`);
  if (quantityMismatch.length) warnings.push(`NV BOM 有 ${quantityMismatch.length} 列的數量和位號個數對不上：${quantityMismatch.slice(0, 5).join("；")}${quantityMismatch.length > 5 ? "…" : ""}。`);
  if (assumed) warnings.push(`NV BOM 有 ${assumed} 列沒有位號也沒有數量，緊接在一筆料下面，當成那筆料的替代料。`);
  if (oddRefs) warnings.push(`NV BOM 有 ${oddRefs} 列的位號欄夾著不像位號的字（例如「ME」），那些字沒有列入比對。`);
  return { items: merged.filter(item => item.refs.length), unplaced, warnings };
}

// ------------------------------------------------------------------------------------------- finding the table

export interface NvBomTableGuess { sheet: number; mapping: NvBomMapping; /** How the table was found, in the reader's words. */ basis: "remembered" | "header" | "content" }
const FIELD_KEYS = ["partNumber", "mpn", "manufacturer", "description", "qty", "refs"] as const;
const signature = (row: readonly string[]) => { const cells = row.map(upper); while (cells.length && !cells[cells.length - 1]) cells.pop(); return cells.join("\u001f"); };
const MEMORY_KEY = "bom-compare:nv-layouts:v1";

function memory(): Record<string, Omit<NvBomMapping, "headerRow">> {
  try { return JSON.parse(globalThis.localStorage?.getItem(MEMORY_KEY) ?? "{}") ?? {}; } catch { return {}; }
}

/** A layout corrected by hand is remembered by its header line only: no part data is stored. */
export function rememberNvBomLayout(sheet: NvBomSheet, mapping: NvBomMapping) {
  try {
    const { headerRow, ...columns } = mapping;
    const saved = Object.entries({ ...memory(), [signature(sheet.rows[headerRow - 1] ?? [])]: columns }).slice(-40);
    globalThis.localStorage?.setItem(MEMORY_KEY, JSON.stringify(Object.fromEntries(saved)));
  } catch { /* Private browsing: the layout is simply asked for again next time. */ }
}

/** The share of a column's filled cells, below a row, that hold nothing but reference designators. */
function referenceColumn(sheet: NvBomSheet, belowRow: number, taken: Set<number>) {
  const width = Math.max(0, ...sheet.rows.slice(belowRow, belowRow + 400).map(row => row.length));
  let best = { column: -1, hits: 0 };
  for (let column = 0; column < width; column++) {
    if (taken.has(column)) continue;
    let filled = 0, hits = 0, several = 0;
    for (const row of sheet.rows.slice(belowRow, belowRow + 400)) {
      const value = text(row[column]);
      if (!value) continue;
      filled++;
      const found = expandBomRefs(value);
      // Manufacturer part numbers are letters and digits too; a reference is a short prefix and a number.
      if (found.refs.length && !found.odd.length && found.refs.every(ref => /^[A-Z]{1,7}_?\d{1,5}[A-Z]?(?:_[A-Z0-9]+)*$/.test(ref))) { hits++; if (found.refs.length > 1) several++; }
    }
    // A real reference column also lists several per cell, or is long.
    if (hits >= 3 && hits >= filled * 0.8 && (several || hits >= 20) && hits > best.hits) best = { column, hits };
  }
  return best.column;
}

function fillFromContent(sheet: NvBomSheet, mapping: NvBomMapping) {
  const taken = new Set(FIELD_KEYS.flatMap(key => mapping[key] ? [mapping[key]! - 1] : []));
  if (!mapping.refs) {
    const column = referenceColumn(sheet, mapping.headerRow, taken);
    if (column >= 0) { mapping.refs = column + 1; taken.add(column); }
  }
  const rows = sheet.rows.slice(mapping.headerRow, mapping.headerRow + 400);
  const width = Math.max(0, ...rows.map(row => row.length));
  if (mapping.refs && !mapping.qty) {
    for (let column = 0; column < width && !mapping.qty; column++) {
      if (taken.has(column)) continue;
      let both = 0, agree = 0;
      for (const row of rows) {
        const refs = placementRefs(text(row[mapping.refs - 1])), count = Number(text(row[column]).replace(/,/g, ""));
        if (!refs.length || !text(row[column])) continue;
        both++; if (count === refs.length) agree++;
      }
      if (both >= 3 && agree >= both * 0.8) { mapping.qty = column + 1; taken.add(column); }
    }
  }
  if (mapping.refs && !mapping.description) {
    let best = { column: -1, length: 0 };
    for (let column = 0; column < width; column++) {
      if (taken.has(column)) continue;
      const values = rows.map(row => text(row[column])).filter(Boolean);
      const spaced = values.filter(value => value.includes(" ")).length;
      const average = values.reduce((total, value) => total + value.length, 0) / (values.length || 1);
      if (values.length >= 3 && spaced >= values.length * 0.5 && average >= 12 && average > best.length) best = { column, length: average };
    }
    if (best.column >= 0) mapping.description = best.column + 1;
  }
  return mapping;
}

const usable = (mapping: NvBomMapping) => Boolean(mapping.refs && (mapping.partNumber || mapping.mpn || mapping.description));

/** Header names other suppliers' exports use for the same six things, tried for whatever the exact names left open. */
/** Compared without spaces and punctuation, so 「Mfr P/N」, 「MFR PN」 and 「Mfr. P/N」 are one name. */
const headingName = (value: string) => upper(value).replace(/[^\p{L}\p{N}#]+/gu, "");
/** Most telling name first: a line that has both 「Customer P/N」 and 「P/N」 means the first. 「Item」 is left out on purpose — it is usually the line number. */
const OTHER_NAMES = Object.fromEntries(Object.entries({
  refs: ["LOCATION", "LOCATIONS", "DESIGNATOR", "DESIGNATORS", "REFERENCE", "REFERENCES", "PART REFERENCE", "REFDES LIST", "REF DES LIST", "POSITION", "零件位置", "插件位置", "位號", "位置"],
  partNumber: ["NVPN", "NV P/N", "CUSTOMER P/N", "CUSTOMER PART NUMBER", "CUSTOMER PART NO", "CUST P/N", "CPN", "ODM P/N", "ODM PART NUMBER", "INTERNAL P/N", "P/N", "品號", "料號"],
  mpn: ["MFG P/N", "MFR P/N", "MFG PART", "MFR PART", "MFG PART NUMBER", "MFR PART NUMBER", "MFG PART NO", "MFR PART NO", "VENDOR P/N", "VENDOR PART NUMBER", "MAKER P/N", "MAKER PART NUMBER", "AVL P/N", "製造商編號", "製造商料號", "廠商料號"],
  manufacturer: ["MFG", "MFR", "MFG NAME", "MFR NAME", "MAKER", "BRAND", "SUPPLIER", "SUPPLIER NAME", "AVL", "製造商", "廠商"],
  description: ["COMMENT", "VALUE", "SPEC", "SPECIFICATION", "PART SPEC", "規格", "規格說明", "品名規格"],
  qty: ["QTY", "QNTY", "USAGE", "COUNT", "PER BOARD", "QTY PER BOARD", "用量", "數量"],
}).map(([key, names]) => [key, names.map(headingName)])) as Record<typeof FIELD_KEYS[number], string[]>;

/** What one header line says by its names alone: the exact names, then the other names. */
function nameNvBomLayoutAt(sheet: NvBomSheet, headerRow: number): NvBomMapping {
  const mapping = inferNvBomMappingAt(sheet, headerRow);
  const header = (sheet.rows[headerRow - 1] ?? []).map(headingName);
  if (!mapping.partNumber && amlColumns(header) && header.indexOf("NUMBER") === header.lastIndexOf("NUMBER")) {
    mapping.partNumber = header.indexOf("NUMBER") + 1 || null;
  }
  const taken = new Set(FIELD_KEYS.flatMap(key => mapping[key] ? [mapping[key]! - 1] : []));
  for (const key of FIELD_KEYS) {
    if (mapping[key]) continue;
    for (const name of OTHER_NAMES[key]) {
      const column = header.findIndex((label, index) => !taken.has(index) && label === name);
      if (column >= 0) { mapping[key] = column + 1; taken.add(column); break; }
    }
  }
  return mapping;
}

/** How one header line reads: by its names, then, for what no name gave, by what the cells below hold. */
export function readNvBomLayoutAt(sheet: NvBomSheet, headerRow: number): NvBomMapping {
  return fillFromContent(sheet, nameNvBomLayoutAt(sheet, headerRow));
}

/** The best reading of every sheet; `null` when no sheet holds a table with references. */
export function findNvBomTable(file: NvBomFile): NvBomTableGuess | null {
  const saved = memory();
  let best: (NvBomTableGuess & { score: number }) | null = null;
  for (const [index, sheet] of file.sheets.entries()) {
    const limit = Math.min(60, sheet.rows.length - 1);
    for (let headerRow = 1; headerRow <= limit; headerRow++) {
      const remembered = saved[signature(sheet.rows[headerRow - 1])];
      if (remembered) {
        try {
          const mapping = validateNvBomHeaderMapping({ headerRow, ...remembered }, sheet);
          if (usable(mapping) && (!best || best.basis !== "remembered")) best = { sheet: index, mapping, basis: "remembered", score: 1000 };
        } catch { /* The header line matches but the columns moved: read it afresh. */ }
      }
      const exact = inferNvBomMappingAt(sheet, headerRow);
      const names = FIELD_KEYS.filter(key => exact[key]).length;
      // A line is a header candidate when it names at least one of the six things, exactly or by another name.
      const header = sheet.rows[headerRow - 1].map(headingName);
      if (!names && !FIELD_KEYS.some(key => header.some(label => OTHER_NAMES[key].includes(label)))) continue;
      const named = nameNvBomLayoutAt(sheet, headerRow);
      // 「header」 when the reference column was named; 「content」 when it had to be found by what its cells hold.
      const basis = named.refs ? "header" as const : "content" as const;
      const mapping = fillFromContent(sheet, named);
      if (!usable(mapping)) continue;
      // A real header line has a label over every column that was found; a title line above the table does not.
      const aml = amlColumns(header);
      const hasParts = aml && sheet.rows.slice(headerRow, headerRow + 100).some(row =>
        headingName(row[aml.type]) === "LIBRARYPART" && expandBomRefs(text(row[mapping.refs! - 1])).refs.length);
      const score = (hasParts ? 20 : 0) + names + FIELD_KEYS.reduce((total, key) => total + (!mapping[key] ? 0 : header[mapping[key]! - 1] ? 10 : 3), 0);
      if (!best || score > best.score) best = { sheet: index, mapping, basis, score };
    }
    if (best) continue;
    // No header name is known on this sheet: look for the reference column itself, and take the line above it as the header.
    const column = referenceColumn(sheet, 0, new Set());
    if (column < 0) continue;
    const firstRow = sheet.rows.findIndex(row => { const found = expandBomRefs(text(row[column])); return found.refs.length > 0 && !found.odd.length; });
    const headerRow = Math.max(1, firstRow);
    const mapping = fillFromContent(sheet, { headerRow, partNumber: null, mpn: null, manufacturer: null, description: null, qty: null, refs: column + 1 });
    if (usable(mapping)) best = { sheet: index, mapping, basis: "content", score: 1 };
  }
  return best && { sheet: best.sheet, mapping: best.mapping, basis: best.basis };
}
