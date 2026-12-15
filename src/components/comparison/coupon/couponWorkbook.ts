import JSZip from "jszip";
import { detectRules, folded, type RuleBlock, type RuleRow } from "./couponRules.ts";

export type Book = RuleBlock & {
  source: File;
  path: string;
  sheetName: string;
  linkedPath?: string;
  strings: string[];
};
const nodes = (parent: Document | Element, name: string) => Array.from(parent.getElementsByTagNameNS("*",name));
const attr = (node: Element, name: string) => node.getAttribute(name) ?? "";
const col = (addr: string) => addr.replace(/\d+$/, "");
const number = (addr: string) => Number(addr.match(/\d+$/)?.[0]);
function columnNumber(column: string) {
  return Array.from(column).reduce((n,c) => n*26+c.charCodeAt(0)-64,0);
}

async function xml(zip: JSZip, path: string) {
  const data = await zip.file(path)?.async("string");
  if (!data) throw new Error("Excel 找不到 " + path);
  const doc = new DOMParser().parseFromString(data,"application/xml");
  if (nodes(doc,"parsererror").length) throw new Error("無法解析 Excel 工作表。");
  return doc;
}
const text = (item: Element) => nodes(item,"t").map(n => n.textContent).join("");
function value(cell: Element, strings: string[]) {
  const raw = nodes(cell,"v")[0]?.textContent ?? "";
  if (attr(cell,"t") === "inlineStr") return text(cell);
  return attr(cell,"t") === "s" && raw ? strings[Number(raw)] ?? "" : raw;
}

function readRows(sheet: Document, strings: string[]) {
  const rows = new Map<number, RuleRow>();
  for (const row of nodes(sheet,"row")) {
    const n = Number(attr(row,"r"));
    const values = new Map<string,string>();
    const formulas = new Set<string>();
    for (const cell of nodes(row,"c")) {
      const column = col(attr(cell,"r"));
      const val = value(cell,strings).trim();
      if (val) values.set(column,val);
      if (nodes(cell,"f").length) formulas.add(column);
    }
    if (n && (values.size || formulas.size)) rows.set(n,{ n, values, formulas, hidden: /^(1|true)$/.test(attr(row,"hidden")) });
  }
  for (const merge of nodes(sheet,"mergeCell")) {
    const [a,b] = attr(merge,"ref").split(":");
    if (!b || col(a) !== col(b) || number(a) === number(b)) continue;
    const val = rows.get(number(a))?.values.get(col(a));
    // Only propagate merged grouping labels. Do not duplicate a merged header
    // or content in a destination cell.
    if (!val || !/coupon|測試片|測試券/i.test(val)) continue;
    for (const row of rows.values()) if (row.n > number(a) && row.n <= number(b)) row.values.set(col(a),val);
  }
  return Array.from(rows.values());
}

export async function readCouponBooks(source: File, signal?: AbortSignal): Promise<Book[]> {
  const zip = await JSZip.loadAsync(await source.arrayBuffer()).catch(() => {
    throw new Error("無法開啟檔案，請用 Excel 另存未加密的 .xlsx 或 .xlsm 後再選取。");
  });
  const [workbook, rels, shared] = await Promise.all([
    xml(zip,"xl/workbook.xml"), xml(zip,"xl/_rels/workbook.xml.rels"),
    zip.file("xl/sharedStrings.xml") ? xml(zip,"xl/sharedStrings.xml") : undefined,
  ]);
  const links = nodes(rels,"Relationship");
  const strings = shared ? nodes(shared,"si").map(text) : [];
  const sheets = nodes(workbook,"sheet").flatMap(sheet => {
    const id = sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id") ?? sheet.getAttribute("r:id");
    const link = links.find(s => attr(s,"Id") === id);
    if (!link || !attr(link,"Type").endsWith("/worksheet")) return [];
    const path = new URL(attr(link,"Target"),"https://workbook.invalid/xl/").pathname.slice(1);
    return [{sheetName:attr(sheet,"name"),path,hidden:/hidden/i.test(attr(sheet,"state"))}];
  });
  const linkedPath = sheets.find(s => folded(s.sheetName) === "impedanceinsertionloss")?.path;
  const choices: Book[] = [];
  const profiles = new Set<string>();
  const netSheets: string[] = [];
  for (const {path,sheetName,hidden} of sheets) {
    signal?.throwIfAborted();
    const sheet = await xml(zip,path);
    const { blocks, stack, hasNetlist } = detectRules(readRows(sheet,strings), sheetName, hidden);
    if (hasNetlist) netSheets.push(sheetName);
    if (/stack|疊構|層疊/i.test(sheetName)) stack.forEach(z => profiles.add(z+"Ω"));
    for (const block of blocks) choices.push({...block,source,path,sheetName,linkedPath,strings});
  }
  if (!choices.length) {
    if (netSheets.length) throw new Error("「"+netSheets.join("、")+"」有 Netlist 欄，找不到阻抗或插入損耗 Coupon 列。請選含 Coupon 規則的 Layout Guide。");
    const read = profiles.size ? "讀到疊構 "+[...profiles].join("、") : "已讀取 "+sheets.length+" 張工作表";
    throw new Error(read+"，但沒有可填的 Netlist 欄。請改選含 Coupon 規則的 Layout Guide。");
  }
  const rank = (b: Book) => (b.targets.every(t => t.hidden) ? 2 : 0) + Number(folded(b.sheetName) !== "physicalrule");
  return choices.sort((a,b) => rank(a) - rank(b));
}

function writeXml(zip: JSZip, path: string, doc: Document) {
  // Some browsers serialize a Document including the XML prolog, others omit it.
  zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(doc.documentElement));
}

// Preserve the original container, VBA, styles and every unrelated package
// part. Each export starts from the input, including after a reassignment.
export async function fillCouponBook(book: Book, cells: Map<string,string[]>, separator: string) {
  const zip = await JSZip.loadAsync(await book.source.arrayBuffer());
  const sheet = await xml(zip,book.path);
  const rows = new Map(nodes(sheet,"row").map(r => [Number(attr(r,"r")),r]));
  const filled = new Map<string,string>();
  for (const [addr,names] of cells) {
    const rule = book.targets.find(t => t.cell === addr);
    const row = rows.get(number(addr));
    if (!row || !rule || rule.existing || !names.length) throw new Error("無法填寫 " + addr);
    const data = names.join(separator);
    if (data.length > 32767) throw new Error(addr+" 超過 Excel 單格 32,767 字限制。請先分配至其他規則。");
    const columns = nodes(row,"c");
    let cell = columns.find(c => attr(c,"r") === addr);
    if (!cell) {
      cell = sheet.createElementNS(row.namespaceURI,"c");
      cell.setAttribute("r",addr);
      row.insertBefore(cell,columns.find(c => columnNumber(col(attr(c,"r"))) > columnNumber(book.netCol)) ?? null);
    }
    if (nodes(cell,"f").length || value(cell,book.strings).trim()) throw new Error(addr+" 已有內容，保留原值。");
    const is = sheet.createElementNS(cell.namespaceURI,"is");
    const t = sheet.createElementNS(cell.namespaceURI,"t");
    t.textContent = data;
    is.appendChild(t);
    cell.setAttribute("t","inlineStr");
    while (cell.firstChild) cell.removeChild(cell.firstChild);
    cell.appendChild(is);
    if (book.codeCol && book.targets.filter(t => t.code === rule.code).length === 1) filled.set(rule.code,data);
  }
  writeXml(zip,book.path,sheet);
  // Refresh only cached values for the template's exact NetName lookup.
  // Keep all formulas live, including in Excel viewers without recalculation.
  if (book.linkedPath) {
    const linked = await xml(zip,book.linkedPath);
    const index = new Map(nodes(linked,"c").map(c => [attr(c,"r"),c]));
    let changed = false;
    for (const cell of index.values()) {
      const f = nodes(cell,"f")[0]?.textContent ?? "";
      const match = f.replace(/\$/g,"").match(/^VLOOKUP\(([A-Z]+\d+),(?:'((?:[^']|'')+)'|([^'!]+))!([A-Z]+):[A-Z]+,(\d+),(?:FALSE|0)\)$/i);
      if (!match || (match[2]?.replaceAll("''","'") ?? match[3]) !== book.sheetName ||
        match[4] !== book.codeCol || Number(match[5]) !== columnNumber(book.netCol)-columnNumber(book.codeCol)+1) continue;
      const source = index.get(match[1]);
      const data = source && filled.get(value(source,book.strings).trim());
      if (!data) continue;
      const cached = nodes(cell,"v")[0] ?? cell.appendChild(linked.createElementNS(cell.namespaceURI,"v"));
      cached.textContent = data;
      cell.setAttribute("t","str");
      changed = true;
    }
    if (changed) writeXml(zip,book.linkedPath,linked);
  }
  const ext = book.source.name.split(".").pop()!.toLowerCase();
  const mimeType = ext === "xlsm" ? "application/vnd.ms-excel.sheet.macroEnabled.12" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return {
    blob: await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:3},mimeType}),
    filename: book.source.name.replace(/\.(xlsm|xlsx)$/i,"") + "_COUPON_NETLIST." + ext,
  };
}
