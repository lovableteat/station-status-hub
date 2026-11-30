import type { CircuitPdfArtworkSignature } from "./circuitPdfArtworkMatch";
import { findCircuitTitleBlock, type CircuitDiffText } from "./circuitPdfLocalDiff";

export type CircuitPdfSheetText = CircuitDiffText;
export type CircuitSheetTitleSource = "field" | "heading" | "contents";
interface TitleCandidate { text: string; source: CircuitSheetTitleSource; range?: boolean }
interface ContentsEntry { first: number; last: number; title: string }
export interface CircuitPdfSheetIdentity {
  /** Content words outside the identified title block; extracted headings are not counted twice as corroboration. */
  tokens: string[];
  /** Physical PDF page whose text extraction failed twice. An empty but readable text layer has no error. */
  textReadFailedPage?: number;
  artwork?: CircuitPdfArtworkSignature;
  title: string;
  printedPage: number | null;
  printedTotal: number | null;
  isIndex: boolean;
  titleSource?: CircuitSheetTitleSource;
  titleAlternatives?: TitleCandidate[];
  contentsEntries?: ContentsEntry[];
  titleConflict?: boolean;
  /** The drawing has a printed title that disagrees only with its own contents table. */
  contentsDisagreesWithField?: boolean;
  /** Conflicting contents name retained only for tracing, never indexed as a second direct title. */
  disputedContentsTitle?: string;
  /** A direct title on either side of this printed page agrees with this edition's index. */
  contentsCheckedAroundPage?: boolean;
  referenceOnly?: boolean;
}

const noise = /^[\p{P}\p{S}]+$/u;
export function circuitPdfPageTokens(strings: readonly string[]): string[] {
  const tokens = new Set<string>();
  for (const value of strings) for (const raw of String(value).split(/\s+/)) {
    const token = raw.trim().toUpperCase();
    if (token && !noise.test(token)) tokens.add(token);
  }
  return [...tokens];
}

export function circuitSheetTitleKey(text: string) {
  return text.normalize("NFKC").toUpperCase().replace(/[‐‑–−]/g, "-").replace(/[_\s]+/g, " ")
    .replace(/(?:\s+\(?|\()\s*(\d{1,2})\s*(?:\/|OF)\s*(\d{1,2})\s*\)?$/, " PART $1 OF $2")
    .replace(/\s*([/+:#.-])\s*/g, "$1").replace(/\b(CPU|GPU|SOC|CHANNEL|CH|PORT|BANK|SOCKET)\s*#\s*(\d+)/g,"$1$2")
    .replace(/\b(CPU|GPU|DDR|PCIE|USB)\s+(\d+)/g, "$1$2").trim();
}

const titleField = /^(?:(?:SHEET|PAGE|SCHEMATIC|DRAWING)\s+(?:NAME|TITLE)|TITLE|圖紙名稱|頁面名稱|圖名|圖面名稱|標題|页名|頁名)(?=$|[\s:：])\s*[:：]?\s*(.*)$/i;
const numberField = /^(?:SHEET|PAGE)(?:\s+(?:NUMBER|NO\.?))?(?=$|[\s:#：])\s*[:#：]?\s*(.*)$|^(?:頁次|頁碼|图页|頁數|页码)\s*[:：]?\s*(.*)$/i;
const metadata = /^(?:(?:PROJECT|FILE|DESIGN|DOCUMENT|DRAWING|PART)\s*(?:NAME|NO\.?|NUMBER|ID)|P\/N|PROJECT|REV(?:ISION)?|RELEASE|FORMAT|DATE|SIZE|AUTHOR|ENGINEER|DESIGNER|SCALE|COMPANY|DRAWN(?: BY)?|CHECKED(?: BY)?|APPROVED(?: BY)?|TITLE|SHEET|PAGE)(?=$|[\s:：#])|^(?:項目名稱|專案|圖號|版次|日期|設計者|製圖|繪圖|審核|圖名|標題|頁次|頁碼)/i;
const indexName = /^(?:(?:SCHEMATIC|DRAWING|SHEET|PAGE)\s+)*(?:TABLE OF CONTENTS|CONTENTS|INDEX|SHEET LIST|DRAWING LIST|圖紙目錄|圖面目錄|目錄|目录)(?:\s*[-–:(]?\s*\d+\s*\)?)?$/i;
const genericTitle = /^(?:SCHEMATIC(?: DIAGRAM)?|CIRCUIT DIAGRAM|DRAWING|DESIGN|TITLE|SCHEMATIC TITLE|DEFAULT|UNTITLED|SHEET|N\/?A|NONE|\d+(?:\s*\/\s*\d+)?)$/i;
const clean = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim();

function pageNumber(text: string) {
  const match = /^(?:第\s*)?(\d{1,5})\s*(?:頁|页)?\s*(?:(?:OF|\/|共)\s*(\d{1,5})\s*(?:頁|页)?)?$/i.exec(clean(text));
  if (!match) return null;
  const page = Number(match[1]), total = match[2] ? Number(match[2]) : null;
  return page > 0 && (total === null || total >= page) ? { page, total } : null;
}

function plausibleTitle(text: string) {
  if (/^<[^<>]+>$/.test(text) && (genericTitle.test(text.slice(1,-1).trim()) || metadata.test(text.slice(1,-1).trim()))) return false;
  if (indexName.test(text)) return true;
  return text.length >= 3 && text.length <= 150 && /[\p{L}]/u.test(text) && !genericTitle.test(text) && !metadata.test(text) &&
    !/\b(?:COPYRIGHT|CONFIDENTIAL|PROPRIETARY|ALL RIGHTS RESERVED)\b/i.test(text) && !/\.(?:PDF|DSN|BRD|SCH)$/i.test(text);
}

/** Reassemble nearby PDF text runs on the same printed line. Stop before the next table cell. */
function visualLines(items: CircuitDiffText[]): CircuitDiffText[] {
  const sorted = [...items].sort((a,b) => (a.y + a.height / 2) - (b.y + b.height / 2) || a.x-b.x);
  const rows: CircuitDiffText[][] = [];
  for (const item of sorted) {
    const row = rows.at(-1), first = row?.[0];
    if (first && Math.abs((item.y + item.height/2) - (first.y + first.height/2)) <= Math.max(.001, Math.min(item.height,first.height)*.55)) row!.push(item);
    else rows.push([item]);
  }
  return rows.flatMap(row => {
    const cells: CircuitDiffText[] = [];
    for (const item of row.sort((a,b)=>a.x-b.x)) {
      const cell = cells.at(-1), gap = cell ? item.x - cell.x - cell.width : Infinity;
      if (!cell || gap > Math.max(.014, Math.min(cell.height,item.height)*1.6) || gap < -Math.min(cell.width,item.width)*.25 ||
        metadata.test(item.str) || titleField.test(item.str)) {
        cells.push({...item}); continue;
      }
      // CAD can divide a word into individual glyphs or emit each word separately.
      const separated = metadata.test(cell.str) || gap > Math.min(cell.height,item.height)*.12;
      cell.str += (separated ? " " : "") + item.str;
      cell.width = Math.max(cell.width, item.x + item.width - cell.x);
      cell.height = Math.max(cell.height,item.height);
    }
    return cells;
  });
}

function adjacentCells(field: CircuitDiffText, cells: CircuitDiffText[]) {
  const right = cells.filter(item => item !== field && item.x >= field.x + field.width - .003 &&
    item.x - field.x - field.width < .20 && Math.abs((field.y+field.height/2)-(item.y+item.height/2)) < Math.max(.002,field.height*.65)).sort((a,b)=>a.x-b.x);
  const below = cells.filter(item => item !== field && item.y >= field.y + field.height*.6 && item.y-field.y < Math.max(.032, field.height*3.5) &&
    Math.abs(item.x-field.x)<.055).sort((a,b)=>a.y-b.y || Math.abs(a.x-field.x)-Math.abs(b.x-field.x));
  return [right[0], below[0]].filter((item): item is CircuitDiffText => Boolean(item && !metadata.test(item.str)));
}

export function buildCircuitPdfSheetIdentity(input: readonly CircuitPdfSheetText[]): CircuitPdfSheetIdentity {
  const items = input.filter(item => item.str.trim());
  const located = items.filter(item => item.height > 0 && item.width >= 0 && Number.isFinite(item.x + item.y + item.height + item.width));
  const zone = findCircuitTitleBlock(located);
  const inFrame = (item: CircuitDiffText) => Boolean(zone && item.x + item.width/2 >= zone.x && item.y+item.height/2 >= zone.y);
  const inMargin = (item: CircuitDiffText) => inFrame(item) || item.y > .78 || item.y < .18;
  const interior = located.filter(item=>!inMargin(item) && titleField.test(clean(item.str)));
  const margin = located.filter(item=>inMargin(item) || interior.some(anchor=>Math.abs(anchor.x-item.x)<.27 && Math.abs(anchor.y-item.y)<.09));
  const cells = visualLines(margin);
  const alternatives: TitleCandidate[] = [];
  const sources: CircuitDiffText[] = [];
  const frameValues = new Set<string>();
  for (const cell of cells) {
    const key = /^(?:PROJECT(?: NAME)?|FILE(?: NAME)?|DOCUMENT (?:NAME|NUMBER)|PART NUMBER|P\/N|專案名稱|圖號)\s*[:：]?\s*(.*)$/i.exec(clean(cell.str));
    if (!key) continue;
    const value = key[1] || adjacentCells(cell,cells)[0]?.str;
    if (value) frameValues.add(circuitSheetTitleKey(value));
  }
  const add = (text:string, source:TitleCandidate["source"], cell:CircuitDiffText) => {
    text = clean(text);
    if (frameValues.has(circuitSheetTitleKey(text))) return;
    const embedded = source === "field" ? /^(\d{2,4})_+((?=[\s\S]*\p{L})[\p{L}\d].{1,145})$/u.exec(text) : null;
    if (embedded) { numberedTitles.push(Number(embedded[1])); text = embedded[2]; }
    if (!plausibleTitle(text) || alternatives.some(other => circuitSheetTitleKey(other.text) === circuitSheetTitleKey(text))) return;
    alternatives.push({ text, source }); sources.push(cell);
  };
  const numbers: {page:number;total:number|null}[] = [];
  const numberedTitles: number[] = [];
  for (const cell of cells) {
    const field = titleField.exec(cell.str);
    if (field) {
      if (field[1]) add(field[1],"field",cell);
      else for (const next of adjacentCells(cell,cells)) { if (plausibleTitle(next.str)) {add(next.str,"field",next); break;} }
    }
    // The numeric prefix is a drawing's printed identifier only in a sheet caption.
    // Keep the body of titles such as 049_P1V8_MP2333 and distinguish CPU0 / CPU1.
    const numbered = /^(\d{2,4})[_\s]*_\s*((?=[\s\S]*\p{L})[\p{L}\d].{1,145})$/u.exec(clean(cell.str));
    if (numbered && (inFrame(cell) || (cell.y > .77 && cell.x > .50)) && !/\.(?:DSN|PDF|BRD|SCH)$/i.test(numbered[2])) {
      add(numbered[2], "field", cell); numberedTitles.push(Number(numbered[1]));
    }
    const numeric = numberField.exec(cell.str);
    if (numeric) {
      const value = numeric[1] || numeric[2];
      const contents = cells.filter(next=>next.x>=cell.x+cell.width-.001 && next.x-cell.x-cell.width<.20 &&
        Math.abs(next.y-cell.y)<Math.max(.003,cell.height*.65)).sort((a,b)=>a.x-b.x);
      const parts = [];
      for (const next of contents) {
        if (!/^(?:\d+|OF|\/|\d+\s*(?:OF|\/)\s*\d+)$/i.test(next.str)) break;
        parts.push(next.str);
      }
      const number = pageNumber([value,...parts].filter(Boolean).join(" ")) ?? (value ? pageNumber(value) : adjacentCells(cell,cells).map(next => pageNumber(next.str)).find(Boolean));
      if (number) numbers.push(number);
    } else if ((inFrame(cell) || cell.y > .90) && /^(?:\d+\s+of\s+\d+|第\s*\d+\s*[頁页](?:\s*共\s*\d+\s*[頁页])?)$/i.test(cell.str)) {
      const number = pageNumber(cell.str); if (number) numbers.push(number);
    }
  }
  const body = located.filter(item=>!inFrame(item));
  const heights = body.map(item=>item.height).sort((a,b)=>a-b), typical = heights[Math.floor(heights.length/2)] ?? 0;
  const headings = cells.filter(cell => cell.y < .18 && !inFrame(cell) && !/^[A-Z]{0,3}\d+[A-Z]?$/i.test(cell.str) &&
    plausibleTitle(cell.str) && (cell.height >= Math.max(.016, typical*1.28) || indexName.test(cell.str)))
    .sort((a,b)=>b.height-a.height || a.y-b.y);
  for (const cell of headings.slice(0,2)) add(cell.str,"heading",cell);
  const used = (item:CircuitDiffText) => sources.some(cell => Math.abs(item.y-cell.y) <= Math.max(.001,cell.height*.5) &&
    item.x >= cell.x-.001 && item.x+item.width <= cell.x+cell.width+.001);
  const tokens = circuitPdfPageTokens(items.filter(item=>!inFrame(item) && !used(item) && !metadata.test(item.str) &&
    !frameValues.has(circuitSheetTitleKey(item.str))).map(item=>item.str));
  // A page can contain references to several other sheets. Conflicting labels are not a printed page identity.
  if (!numbers.length && numberedTitles.length) numbers.push(...numberedTitles.map(page=>({page,total:null})));
  // CAD may create the static "Sheet" and "of" labels separately and print the two
  // number values in other text objects. Do not use PDF order, or absorb nearby dates/revisions.
  if (!numbers.some(number=>number.total)) {
    const footer = located.filter(item=>inFrame(item) || item.y>.78);
    for (const anchor of footer.filter(item=>/^(?:SHEET|PAGE)(?:\s+(?:NO\.?|NUMBER))?\s*[:#]?\s*(?:\d+)?$/i.test(clean(item.str)))) {
      const right = Math.min(1,anchor.x+.43);
      const nearby = footer.filter(item=>item.x>=anchor.x-.008 && item.x<right && Math.abs(item.y-anchor.y)<Math.max(.032,anchor.height*3));
      for (const entry of nearby.filter(item=>/\bOF\b|\//i.test(item.str))) {
        const line = nearby.filter(item=>Math.abs((item.y+item.height/2)-(entry.y+entry.height/2))<
          Math.max(.003,Math.min(item.height,entry.height)*.88)).sort((a,b)=>a.x-b.x);
        const text = line.map(item=>clean(item.str)).join(" ");
        const explicit = /\b(?:SHEET|PAGE)(?:\s+(?:NO\.?|NUMBER))?\s*[:#]?\s*(\d{1,5})\s*(?:OF|\/)\s*(\d{1,5})(?![\d/])/i.exec(text) ??
          /^\s*(\d{1,5})\s+OF\s+(\d{1,5})\b/i.exec(text);
        const number = explicit ? pageNumber(explicit[1]+" OF "+explicit[2]) : null;
        if (number && (!numbers.length || numbers.some(known=>known.page===number.page))) numbers.push(number);
      }
    }
  }
  const printed = new Set(numbers.map(n=>n.page)).size===1 && new Set(numbers.flatMap(n=>n.total ? [n.total] : [])).size<=1 ? numbers.find(n=>n.total) ?? numbers[0] : null;
  const namedIndex = alternatives.some(candidate=>indexName.test(candidate.text)) || located.some(item=>indexName.test(clean(item.str)) && !inFrame(item) && item.y<.48);
  const headers = located.filter(item => /^(?:PAGE|SHEET|頁碼|頁次)\s*(?:NO\.?|NUMBER)?$/i.test(clean(item.str)) && !inFrame(item));
  const entries = (namedIndex || headers.length >= 2) ? readContentsEntries(located.filter(item=>!inFrame(item)), headers) : [];
  if (namedIndex && !entries.length) {
    // Some CAD indexes print a single caption per entry, e.g. "041_UART_SWITCH".
    for (const row of visualLines(located.filter(item=>!inFrame(item) && item.y<.86))) {
      const caption = /^(\d{2,4})\s*_\s*(.+)$/.exec(clean(row.str));
      if (caption && Number(caption[1]) > 0 && plausibleTitle(caption[2])) {
        entries.push({ first: Number(caption[1]), last: Number(caption[1]), title: caption[2] });
      }
    }
  }
  const isIndex = namedIndex || entries.length >= 4;
  return { tokens, title:alternatives[0]?.text ?? "", titleSource:alternatives[0]?.source,
    printedPage:printed?.page ?? null, printedTotal:printed?.total ?? null, titleAlternatives:alternatives,
    isIndex, ...(isIndex && entries.length ? { contentsEntries:entries } : {}),
    ...(/(?:PLEASE (?:REFER TO|SEE)|TO AVOID LOW RESOLUTION PICTURE)/i.test(tokens.join(" ")) &&
      tokens.filter(token=>/^[A-Z]+\d+_[A-Z\d]|^[A-Z]{1,2}\d{3,}$/.test(token)).length<2 ? {referenceOnly:true} : {}) };
}

function readContentsEntries(items: CircuitDiffText[], headers: CircuitDiffText[]): ContentsEntry[] {
  const columns = headers.flatMap(header => {
    const description = items.filter(item => item.x > header.x && item.x-header.x<.24 &&
      Math.abs(item.y-header.y)<Math.max(.004, header.height*.7) && /^(?:DESCRIPTION|(?:SHEET|PAGE|DRAWING) (?:NAME|TITLE)|TITLE|圖名|說明)$/i.test(clean(item.str)))
      .sort((a,b)=>a.x-b.x)[0];
    return description ? [{header,description}] : [];
  }).sort((a,b)=>a.header.x-b.header.x);
  if (!columns.length) return [];
  const rows: ContentsEntry[] = [];
  for (let col=0; col<columns.length; col++) {
    const {header,description} = columns[col];
    const left = header.x-.018, right = columns[col+1]?.header.x ?? 1;
    const lineItems = items.filter(item=>item.x>=left && item.x<right-.012 && item.y>header.y+header.height*.6);
    for (const cell of lineItems.filter(cell=>cell.x<description.x-.003)) {
      const range = /^(\d{1,5})(?:\s*[-–—~～至]\s*(\d{1,5}))?(?:\s+(.+))?$/.exec(clean(cell.str));
      if (!range) continue;
      const first=Number(range[1]),last=Number(range[2] ?? range[1]);
      if (first<1 || last<first || last-first>3000) continue;
      const sameLine = lineItems.filter(item=>item.x>=description.x-.012 && item.x>cell.x+.002 &&
        Math.abs((item.y+item.height/2)-(cell.y+cell.height/2)) <= Math.max(.002, Math.min(cell.height,item.height)*.6)).sort((a,b)=>a.x-b.x);
      const title=clean([range[3],...sameLine.map(item=>item.str)].filter(Boolean).join(" "));
      if (plausibleTitle(title)) rows.push({first,last,title});
    }
  }
  return rows;
}

/** A contents table describes its own printed sheet IDs. Missing, duplicated or conflicting IDs cannot use its titles. */
export function applyCircuitPdfContentsTitles(pages: readonly CircuitPdfSheetIdentity[]): CircuitPdfSheetIdentity[] {
  interface Catalog {
    total: number | null;
    last: number;
    entries: Map<number, ContentsEntry[]>;
    consistent: number;
    contradictory: number;
    observations: Map<number, boolean>;
    staleNumbers: Set<number>;
    checkedIntervals: Array<[number, number]>;
  }
  const catalogs = new Map<number | null, Catalog>();
  for (const page of pages) {
    if (!page.contentsEntries?.length) continue;
    let catalog = catalogs.get(page.printedTotal);
    if (!catalog) {
      catalog = { total: page.printedTotal, last: 0, entries: new Map(), consistent: 0, contradictory: 0, observations: new Map(), staleNumbers: new Set(), checkedIntervals: [] };
      catalogs.set(page.printedTotal, catalog);
    }
    for (const entry of page.contentsEntries) {
      catalog.last = Math.max(catalog.last, entry.last);
      for (let number = entry.first; number <= entry.last; number++) {
        const group = catalog.entries.get(number) ?? [];
        group.push(entry);
        catalog.entries.set(number, group);
      }
    }
  }
  if (!catalogs.size) return [...pages];
  const counts = new Map<number, number>(), totals = new Map<number,number>();
  for (const page of pages) {
    if (page.printedPage !== null) counts.set(page.printedPage, 1 + (counts.get(page.printedPage) ?? 0));
    if (!page.isIndex && page.printedTotal !== null) totals.set(page.printedTotal, 1 + (totals.get(page.printedTotal) ?? 0));
  }
  const declared = [...totals].sort((a,b)=>b[1]-a[1]);
  // A print total remains valid on a three-page extract of a 374-sheet drawing. PDF file length is never used here.
  const consensusTotal = declared.length && declared[0][1]>=2 && declared[0][1] > [...totals.values()].reduce((sum,count)=>sum+count,0)*.65 ? declared[0][0] : null;
  const samePrinting = (page: CircuitPdfSheetIdentity, catalog: Catalog) => {
    const total = page.printedTotal ?? consensusTotal;
    return total === null || (catalog.last <= total && (catalog.total === null || catalog.total === total));
  };
  for (const page of pages) {
    if (page.isIndex || page.printedPage === null || counts.get(page.printedPage) !== 1) continue;
    const direct = page.titleAlternatives?.find(title => title.source === "field");
    if (!direct) continue;
    for (const catalog of catalogs.values()) {
      const entries = catalog.entries.get(page.printedPage);
      if (!samePrinting(page,catalog) || !entries?.length || entries.some(e=>e.first!==e.last)) continue;
      const agrees = entries.some(entry=>titleKeysEquivalent(entry.title,direct.text));
      catalog.observations.set(page.printedPage,agrees);
      if (agrees) catalog.consistent++; else catalog.contradictory++;
    }
  }
  // A copied contents table from an older edition is not evidence against a directly printed title.
  const credible = [...catalogs.values()].filter(catalog=>catalog.contradictory<3 || catalog.contradictory <= 2*catalog.consistent);
  // A copied index can accurately describe a long identical prefix but be shifted for the rest
  // of the drawing. Only an agreeing observation can end an observed run of disagreements.
  // A sheet without a title supplies no evidence that the index has realigned after an insertion.
  for (const catalog of credible) {
    let run: number[] = [];
    let lastConfirmed: number | null = null;
    const flush = () => {
      if (run.length>=2) {
        const first = run[0], last = run[run.length-1];
        for (const number of catalog.entries.keys()) {
          if (number<first || number>last) continue;
          if (run.length>=3 || !catalog.observations.has(number)) catalog.staleNumbers.add(number);
        }
      }
      run = [];
    };
    for (const [n,agrees] of [...catalog.observations].sort((a,b)=>a[0]-b[0])) {
      if (agrees) {
        flush();
        if (lastConfirmed !== null) catalog.checkedIntervals.push([lastConfirmed,n]);
        lastConfirmed = n;
      } else {
        run.push(n);
        lastConfirmed = null;
      }
    }
    flush();
  }
  return pages.map(page=>{
    if (page.printedPage===null || counts.get(page.printedPage)!==1 || page.isIndex) return page;
    const catalogsForPage = credible.filter(catalog=>samePrinting(page,catalog) && !catalog.staleNumbers.has(page.printedPage!) && catalog.entries.has(page.printedPage!));
    const entries = catalogsForPage.flatMap(catalog=>catalog.entries.get(page.printedPage!) ?? []);
    if (!entries?.length) return page;
    if (new Set(entries.map(entry=>circuitSheetTitleKey(entry.title))).size>1) return {...page,titleConflict:true};
    const entry = entries[0], candidate:TitleCandidate = { text:entry.title, source:"contents", range:entries.every(row=>row.first!==row.last) };
    const existing = page.titleAlternatives?.filter(title=>title.source!=="contents") ?? [];
    const direct = existing.find(title=>title.source==="field");
    if (direct && !titleKeysEquivalent(direct.text,entry.title)) return {...page,titleConflict:true,contentsDisagreesWithField:true,disputedContentsTitle:entry.title};
    const alternatives = direct ? [...existing,candidate] : [candidate,...existing];
    const contentsCheckedAroundPage = catalogsForPage.some(catalog=>catalog.checkedIntervals.some(([first,last])=>first<page.printedPage! && last>page.printedPage!));
    return {...page,title:alternatives[0].text,titleSource:alternatives[0].source,titleAlternatives:alternatives,contentsCheckedAroundPage};
  });
}

export function titleKeysEquivalent(a:string,b:string) {
  const left=circuitSheetTitleKey(a), right=circuitSheetTitleKey(b);
  const section = /^[A-Z]{2,8}:(?=.{5})/;
  // The contents may supply a section prefix absent from the title block (e.g. "GNRL: USB TOPOLOGY").
  return left===right || (section.test(left) && left.replace(section,"")===right) || (section.test(right) && right.replace(section,"")===left);
}
