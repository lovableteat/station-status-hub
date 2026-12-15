import JSZip from "jszip";
import { impedanceOf, targetKind, type Target } from "./couponModel";

type Book = {
  source: File;
  path: string;
  linkedPath?: string;
  targets: Target[];
  codeCol: string;
  netCol: string;
  strings: string[];
};
const folded = (s: string) => s.toLowerCase().replace(/[\s_-]/g, "");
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
  return attr(cell,"t") === "s" ? strings[Number(raw)] ?? "" : raw;
}

export async function readCouponBook(source: File): Promise<Book> {
  const zip = await JSZip.loadAsync(await source.arrayBuffer());
  const workbook = await xml(zip,"xl/workbook.xml");
  const links = nodes(await xml(zip,"xl/_rels/workbook.xml.rels"),"Relationship");
  function sheetPath(name: string) {
    const sheet = nodes(workbook,"sheet").find(s => folded(attr(s,"name")) === folded(name));
    if (!sheet) return;
    const id = sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id") ?? sheet.getAttribute("r:id");
    const target = links.find(s => attr(s,"Id") === id)?.getAttribute("Target");
    if (target) return new URL(target,"https://workbook.invalid/xl/").pathname.slice(1);
  }
  const path = sheetPath("Physical Rule");
  if (!path) throw new Error("請選擇包含 Physical Rule 的疊構 Excel。");
  const strings = zip.file("xl/sharedStrings.xml") ? nodes(await xml(zip,"xl/sharedStrings.xml"),"si").map(text) : [];
  const sheet = await xml(zip,path);
  const rows = nodes(sheet,"row").map(row => ({
    row,
    items: nodes(row,"c").map(cell => ({ cell, column: col(attr(cell,"r")), val:value(cell,strings).trim() })),
  }));
  const header = (name: string) => rows.slice(0,40).flatMap(r => r.items).find(item => folded(item.val) === name)?.column;
  const codeCol = header("buscode"), netCol = header("netlist");
  if (!codeCol || !netCol) throw new Error("Physical Rule 需要 BusCode 及 Netlist 欄位。");
  const targets: Target[] = [];
  for (const {row,items} of rows) {
    if (["1","true"].includes(attr(row,"hidden"))) continue;
    const code = items.find(i => i.column === codeCol)?.val ?? "";
    const kind = targetKind(code);
    if (!kind) continue;
    const net = items.find(i => i.column === netCol);
    const existing = net && nodes(net.cell,"f").length ? "原有公式" : net?.val ?? "";
    targets.push({cell:netCol+attr(row,"r"), code, kind, existing, impedance:impedanceOf(code)});
  }
  if (!targets.length) throw new Error("沒有可見的 ImpCoupon 或 ILCoupon 規則列。請檢查模板與 BusCode 公式結果。");
  return { source, path, linkedPath:sheetPath("Impedance_InsertionLoss"), targets, strings, codeCol, netCol };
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
    is.append(t);
    cell.setAttribute("t","inlineStr");
    cell.replaceChildren(is);
    filled.set(rule.code,data);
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
      const match = f.replace(/\$/g,"").match(/^VLOOKUP\(([A-Z]+\d+),'Physical Rule'!([A-Z]+):[A-Z]+,(\d+),(?:FALSE|0)\)$/i);
      if (!match || match[2] !== book.codeCol || Number(match[3]) !== columnNumber(book.netCol)-columnNumber(book.codeCol)+1) continue;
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
