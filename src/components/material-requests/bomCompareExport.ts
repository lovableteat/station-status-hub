import { companySources, compareModes, type CompanyGroup, type CompareMode } from "./bomCompare69.ts";
import { auditKinds, auditLabels, auditPartNumbers } from "./bomCompare69Audit.ts";
import { bomCompareVerdicts, bomCompareVerdictLabel, type BomCompareResult, type BomCompareRow, type BomCompareVerdict } from "./bomCompare.ts";
import { bomCompareMarkOf, countBomCompareReview, type BomCompareMarks } from "./bomCompareReview.ts";
import { differenceText } from "./bomCompareExplanation.ts";
import type { NvBomSource } from "./bomCompareSources.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { explainLine, lineRole, summaryFor, type Finding } from "./bomManufacturerEvidence.ts";
import { summarize69 } from "./bom69Overview.ts";
import { bucketLabels69, type Bucket69 } from "./bom69Queue.ts";
import { resolve69Groups } from "./bom69Decision.ts";

export interface BomCompareExportSource {
  lineChecks?: ReadonlyMap<string, Finding[]>;
  ownName: string; nvName: string; nvSheet: string; nvHeaderRow: number; nvColumns: Array<[label: string, heading: string]>;
  /** The board this comparison is kept with, and which of its comparisons it is. */
  boardName?: string; runRecord?: string;
  /** Set against the comparison before (2026-12-07): which one, what changed, position by position, and since when each group has been there. */
  delta?: { against: string; summary: string; rows: Array<[ref: string, change: string, detail: string]>; since: (row: BomCompareRow) => string };
}

/** The board's name as part of a file name: what Windows does not take in one is left out, and a board named after its BOM file loses that file's ending. */
export const bomCompareExportName = (boardName: string | undefined, day: string, kind?: string) =>
  ["BOM_COMPARE", kind, [...(boardName ?? "")].map(letter => letter < " " || '\\/:*?"<>|'.includes(letter) ? " " : letter).join("").replace(/\s+/g, " ").trim()
    .replace(/\.(xlsx|xlsm|xls|csv|tsv|bom|txt)$/i, "").slice(0, 60).trim().replace(/[. ]+$/, ""), day].filter(Boolean).join("_") + ".xlsx";

/** The first lines of 讀檔資訊: which board, which comparison, which two files. */
export const bomCompareExportOrigin = (source: BomCompareExportSource, mode: CompareMode = "orcad-nv"): Array<[string, string | number]> => [
  ...(source.boardName ? [["板子", source.boardName] as [string, string]] : []), ...(source.runRecord ? [["比對紀錄", source.runRecord] as [string, string]] : []),
  [compareModes[mode].left, source.ownName], [compareModes[mode].right, source.nvName],
  [compareModes[mode].b + " 工作表", source.nvSheet], [compareModes[mode].b + " 表頭列", source.nvHeaderRow],
  ...(source.delta ? [["和上一次比", `和${source.delta.against}比：${source.delta.summary}`] as [string, string]] : []),
];

/** In one line, joined by 、 (2026-12-07: one line each made a row with many alternates several lines taller than its text). */
const sources = (list: NvBomSource[]) => list.filter(source => source.mpn || source.manufacturer)
  .map(source => `${[source.manufacturer, source.mpn].filter(Boolean).join(" ")}${source.alternate ? "（替代料）" : ""}`).join("、");

/** The columns of 比對結果, in order; the tick and the note come last. */
export const BOM_COMPARE_EXPORT_HEAD = ["結果", "位號數", "位號", "差在哪", "我的料號", "我的品名", "我的 Description", "我的安裝方式", "我的廠商", "我的廠商料號",
  "NV 料號", "NV 描述", "NV 安裝方式", "NV 數量", "NV 廠商料號（含替代料）", "NV Excel 列", "比了哪些", "看過沒問題", "留言"] as const;

export const BOM_COMPARE_EXPORT_COLOURS = { head: "FF1F4E78", headText: "FFFFFFFF", tab: "FF00FF00" } as const;

// Match the verdict hues in bomCompare.css on a light worksheet. Only the label uses the darker ink.
const red = { fill: "FFFCE2E1", text: "FF9F2026" };
const orange = { fill: "FFFFE4C7", text: "FF93420E" };
const gold = { fill: "FFFFF0BF", text: "FF795400" };
const grey = { fill: "FFE6EAF0", text: "FF3D4B61" };
const verdictColours: Record<BomCompareVerdict, { fill: string; text: string } | null> = {
  spec: red, part: red,
  fitted: orange, qty: orange,
  mpn: gold, alternate: gold,
  ownOnly: { fill: "FFD9EEFC", text: "FF105B88" },
  nvOnly: { fill: "FFEDE1FB", text: "FF6B339C" },
  unknown: grey,
  same: null,
};
const TICK_PROMPT = "✓ 代表已核對，原始比對結果及差異標示會保留。";

const sourceColumns = ["廠牌和料號比對", "符合 NV 的替代料", "其他位號列的 PEGA 料號", "為什麼", "接下來怎麼做"];
function sourceCells(row: BomCompareRow) {
  if (row.mode !== "69-nv") return [];
  const audit = row.audit;
  if (!audit) return sourceColumns.map(() => "");
  return [auditLabels[audit.kind], row.group69?.alternatives.join("、") ?? auditPartNumbers(audit.matches.filter(m => m.line.line !== m.parent.line)),
    auditPartNumbers(audit.candidates), [audit.reason, audit.note].filter(Boolean).join("\n"), audit.action];
}

function companyHead(mode: CompareMode) {
  const fields = (prefix: string) => ["料號", "品名", "規格", "打件方式", "用量", "承認狀態", "替代料", "Excel 列"].map(name => prefix + " " + name);
  return [...BOM_COMPARE_EXPORT_HEAD.slice(0, 4), ...fields(compareModes[mode].a),
    ...(mode === "69-69" ? fields("B") : [...BOM_COMPARE_EXPORT_HEAD.slice(10, 16), ...sourceColumns]),
    ...BOM_COMPARE_EXPORT_HEAD.slice(-3)];
}

const companyCells = (group?: CompanyGroup) => [group?.partNumber ?? "", group?.name ?? "", group?.description ?? "",
  group?.mount ?? "", group?.qty ?? "", group?.approval ?? "", companySources(group), group?.line ?? ""];

/**
 * Every row, whatever the screen is filtered to: the file is the record of the whole comparison. The tick and the note
 * come last; set against the comparison before, since when the group has been there comes after them.
 */
export function bomCompareExportRows(rows: readonly BomCompareRow[], marks: BomCompareMarks = {}, since?: (row: BomCompareRow) => string) {
  return rows.map(row => {
    const mark = bomCompareMarkOf(marks, row);
    const pass = row.mode === "69-nv" && row.verdict === "same" ? row.group69 : undefined;
    const winner = pass?.winner;
    return [
      pass ? "PASS" : bomCompareVerdictLabel(row.verdict, row.mode), row.refs.length, row.refs.join(", "), pass?.reason ?? differenceText(row),
      ...(row.mode ? companyCells(row.companyA) : [row.own?.partNumber ?? "", row.own?.name ?? "", row.own?.description ?? "", row.own?.mount ?? "", row.own?.maker ?? "", row.own?.mpn ?? ""]),
      ...(row.mode === "69-69" ? companyCells(row.companyB) : [row.nv?.partNumber ?? "", row.nv?.description ?? "", row.nv?.mount ?? "", row.nv?.qty ?? "", row.nv ? sources(row.nv.sources) : "", winner?.nvSource?.row ?? row.nv?.row ?? ""]),
      ...sourceCells(row),
      winner ? ["廠牌", "完整廠商料號", ...winner.equal].join("、") : row.compared.join("、"),
      mark?.ok ? "✓" : "", mark?.note ?? "", ...(since ? [since(row)] : []),
    ];
  });
}

type Sheet = import("exceljs").Worksheet;
const solid = (argb: string) => ({ type: "pattern", pattern: "solid", fgColor: { argb } }) as const;

/*
 * Column layout (2026-12-07, 「能不能自動排列整齊一點」): every column is as wide as its longest line, so part numbers,
 * names and descriptions stay on one line instead of losing their last letter to a second one; only the columns that
 * hold long text stop at a cap and wrap there. A header always fits on one line beside its filter button.
 */
/**
 * Every cell of every sheet is written in 新細明體 11 and framed on all four sides (2026-12-07: borders 「所有框線都拉起來」;
 * the same night, after checking the file against NV's, 「不要用標楷體…所有的網頁都使用新細明體」).
 */
export const BOM_COMPARE_EXPORT_FONT = { name: "新細明體", size: 11 } as const;
const THIN = { style: "thin" } as const;
const ALL_BORDERS = { top: THIN, left: THIN, bottom: THIN, right: THIN };
/**
 * About how many of Excel's column units a line takes. Measured with Excel's own AutoFit on 40-letter samples in 新細明體 11:
 * a Chinese, full-width or other non-ASCII letter 2.39, a capital 1.47, a digit 1.1, a small letter 1.0, a sign or space 0.8;
 * bold adds 0.16 a letter. A little is added to each so a line never just misses.
 */
const letterWidth = (letter: string) =>
  letter > "\u007f" ? 2.45 : /[A-Z]/.test(letter) ? 1.5 : /\d/.test(letter) ? 1.15 : /[a-z]/.test(letter) ? 1.05 : 0.9;
export const bomCompareTextWidth = (text: string, bold = false) =>
  [...text].reduce((total, letter) => total + letterWidth(letter) + (bold ? 0.17 : 0), 0);
/** The columns that may wrap, and how wide they get first; every other column is capped at 60. */
export const BOM_COMPARE_COLUMN_CAPS: Readonly<Record<string, number>> = {
  "位號": 56, "差在哪": 80, "說明": 90, "NV 描述": 60, "NV 廠商料號（含替代料）": 70, "廠商料號（含替代料）": 70, "比了哪些": 50, "留言": 44,
};
/**
 * NV's alternates stay on one line: wrapped, a list of five or six made its row several lines taller than the text the
 * row is about. The whole list is in the cell (formula bar), and on its own sheet the column is the last one, free to run on.
 */
const ONE_LINE = new Set(["NV 廠商料號（含替代料）", "廠商料號（含替代料）"]);
/** Room to type a note in Excel even when nobody wrote one on the website. */
const COLUMN_MINIMUMS: Readonly<Record<string, number>> = { "留言": 24 };
const OTHER_CAP = 60, FILTER_BUTTON = 4, CELL_PADDING = 2;
const CENTRED = new Set(["位號數", "NV 數量", "數量", "NV Excel 列", "看過沒問題"]);
/** The part descriptions, both sides, in both exports: their text is bold (2026-12-07, 「零件描述裡面的字用粗體」). */
export const BOM_COMPARE_DESCRIPTION_COLUMNS: ReadonlySet<string> = new Set(["我的品名", "我的 Description", "NV 描述", "NV Part Description", "Pega Part Description"]);
/** Written in bold: the header, a result that is not 相同, and the part descriptions. */
const BOLD = new Set(["結果", ...BOM_COMPARE_DESCRIPTION_COLUMNS]);
const widest = (values: readonly unknown[], bold = false) =>
  Math.max(0, ...values.flatMap(value => value == null ? [] : String(value).split("\n")).map(line => bomCompareTextWidth(line, bold)));

interface HeadLook { fill: string; text: string }
interface HeadOptions {
  /** The row the column names are on; the rows above it are left alone (the NV format keeps row 1 for its version). */
  headerRow?: number;
  /** A header colour per column (0-based) instead of the one colour of every sheet. */
  look?: (index: number) => HeadLook;
}

/** A header row that stands out, frozen, with the filter buttons; each column as wide as it needs, wrapping only past its cap. */
function head(sheet: Sheet, caps: Record<string, number> = {}, { headerRow = 1, look }: HeadOptions = {}) {
  const { head: fill, headText } = BOM_COMPARE_EXPORT_COLOURS;
  const header = sheet.getRow(headerRow);
  sheet.views = [{ state: "frozen", ySplit: headerRow }];
  sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: header.cellCount } };
  sheet.columns.forEach((column, index) => {
    const name = String(header.getCell(index + 1).value ?? "");
    const values: unknown[] = [];
    column.eachCell({ includeEmpty: false }, (cell, line) => { if (line > headerRow) values.push(cell.value); });
    const cap = caps[name] ?? BOM_COMPARE_COLUMN_CAPS[name] ?? OTHER_CAP;
    column.width = Math.ceil(Math.max(bomCompareTextWidth(name, true) + FILTER_BUTTON, COLUMN_MINIMUMS[name] ?? 0,
      Math.min(widest(values, BOLD.has(name)) + CELL_PADDING, cap)));
    column.alignment = { vertical: "top", wrapText: !ONE_LINE.has(name), ...(CENTRED.has(name) ? { horizontal: "center" as const } : {}) };
    if (BOM_COMPARE_DESCRIPTION_COLUMNS.has(name) || /^(69|A|B) (品名|規格)$/.test(name)) column.eachCell({ includeEmpty: false }, (cell, line) => { if (line > headerRow) cell.font = { ...cell.font, bold: true }; });
  });
  header.eachCell((cell, at) => {
    const colours = look?.(at - 1) ?? { fill, text: headText };
    cell.font = { ...BOM_COMPARE_EXPORT_FONT, bold: true, color: { argb: colours.text } };
    cell.fill = solid(colours.fill);
    cell.alignment = { vertical: "middle", wrapText: true, ...(CENTRED.has(String(cell.value)) ? { horizontal: "center" as const } : {}) };
  });
}

/** 新細明體 and all four borders on every cell of the table, the empty ones included, so a note typed later matches. */
function frame(sheet: Sheet, columns: number, from = 1) {
  for (let line = from; line <= sheet.rowCount; line++) {
    for (let at = 1; at <= columns; at++) {
      const cell = sheet.getCell(line, at);
      cell.font = { ...cell.font, ...BOM_COMPARE_EXPORT_FONT };
      cell.border = ALL_BORDERS;
    }
  }
}

function shadeVerdict(row: import("exceljs").Row, verdict: BomCompareVerdict, resultColumn: number) {
  const colours = verdictColours[verdict];
  if (!colours) return;
  const fill = solid(colours.fill);
  row.eachCell({ includeEmpty: true }, cell => { cell.fill = fill; });
  const label = row.getCell(resultColumn);
  label.font = { ...label.font, bold: true, color: { argb: colours.text } };
}

/** Review ticks are independent of the comparison verdict and its colour. */
function markRows(sheet: Sheet, headers: readonly string[], verdicts: readonly BomCompareVerdict[]) {
  const resultColumn = headers.indexOf("結果") + 1, tickColumn = headers.indexOf("看過沒問題") + 1;
  verdicts.forEach((verdict, index) => {
    const row = sheet.getRow(index + 2);
    shadeVerdict(row, verdict, resultColumn);
    const tick = row.getCell(tickColumn);
    tick.alignment = { horizontal: "center", vertical: "top" };
    tick.dataValidation = { type: "list", allowBlank: true, formulae: ['"✓"'], showInputMessage: true, promptTitle: "看過沒問題", prompt: TICK_PROMPT, showErrorMessage: false };
  });
}

/** The whole file; kept apart from the download so it can be read back in a test. */
export async function buildBomComparisonWorkbook(result: BomCompareResult, source: BomCompareExportSource, marks: BomCompareMarks = {}) {
  const book = await newBook();
  const grouped69 = result.mode === "69-nv" && result.rows.every(row => row.group69);

  const since = source.delta?.since, sinceHead = source.delta ? [`和${source.delta.against}比`] : [];
  const main = book.addWorksheet("比對結果", { properties: { tabColor: { argb: BOM_COMPARE_EXPORT_COLOURS.tab } } });
  const { a, b } = compareModes[result.mode ?? "orcad-nv"];
  const mainHead = [...BOM_COMPARE_EXPORT_HEAD, ...sinceHead];
  if (result.mode) mainHead.splice(0, BOM_COMPARE_EXPORT_HEAD.length, ...companyHead(result.mode));
  main.addRow(mainHead);
  const groups = main.addRows(bomCompareExportRows(result.rows, marks, since));
  const detailColumn = mainHead.indexOf("差在哪") + 1;
  const displayVerdicts = result.rows.map(row => row.verdict);
  const checks = result.rows.map(row => row.mode !== "69-nv" ? [] :
    source.lineChecks?.get(row.id) ?? compare69Lines(row).map(item => explainLine(item)));
  const analysis = grouped69 ? summarize69(result.rows, new Map(result.rows.map((row, i) => [row.id, checks[i]]))).analysis : null;
  result.rows.forEach((row, index) => {
    if (row.mode !== "69-nv") return;
    const lines = checks[index];
    // A PASS is based on the named winner. Preserve the other parts' discrepancies on 逐顆查證 only.
    if (analysis) {
      const info = analysis.byId.get(row.id)!;
      groups[index].getCell(1).value = info.label;
      if (info.bucket === "pass") return;
      const detail = groups[index].getCell(detailColumn);
      detail.value = [info.text, info.detail, detail.value].filter(Boolean).join("\n");
      if (info.bucket === "review") displayVerdicts[index] = ["料號未列", "廠牌不同", "尾碼不同"].includes(info.label) ? "mpn" : "unknown";
      else if (info.bucket === "diff") displayVerdicts[index] = info.label === "上件不同" ? "fitted" : "spec";
      return;
    }
    const summary = summaryFor(lines);
    if (summary) {
      const detail = groups[index].getCell(detailColumn);
      detail.value = "【逐顆查證】" + summary + "\n" + detail.value;
      if (row.verdict === "same") groups[index].getCell(1).value = "主料相同";
    }
  });
  const sinceCap = Object.fromEntries(sinceHead.map(name => [name, 44]));
  head(main, sinceCap);
  frame(main, mainHead.length);
  markRows(main, mainHead, displayVerdicts);

  const each = book.addWorksheet("逐位號");
  const eachHead = ["位號", "結果", "差在哪", result.mode ? a + " 料號" : "我的料號", result.mode ? a + " 品名" : "我的品名", b + " 料號", result.mode === "69-69" ? "B 品名" : "NV 描述", "看過沒問題", "留言", ...sinceHead];
  if (result.mode === "69-nv") eachHead.splice(eachHead.indexOf("看過沒問題"), 0, ...sourceColumns);
  each.addRow(eachHead);
  const refVerdicts: BomCompareVerdict[] = [];
  for (const [index, row] of result.rows.entries()) {
    const mark = bomCompareMarkOf(marks, row), when = since ? [since(row)] : [];
    const audit = sourceCells(row);
    const detail = groups[index].getCell(detailColumn).value;
    for (const ref of row.refs) {
      each.addRow([ref, groups[index].getCell(1).value, detail, row.own?.partNumber ?? "", row.own?.name ?? "", row.nv?.partNumber ?? "", row.nv?.description ?? "", ...audit, mark?.ok ? "✓" : "", mark?.note ?? "", ...when]);
      refVerdicts.push(displayVerdicts[index]);
    }
  }
  head(each, sinceCap);
  frame(each, eachHead.length);
  markRows(each, eachHead, refVerdicts);

  if (result.audit) {
    const parts = book.addWorksheet("逐顆查證");
    const headings = ["位號", "用途", "PEGA 料號", "廠牌", "廠商料號", "判斷", "NV 有沒有列", "差異", "相同", "判斷依據", "原廠規格",
      "原廠連結", "查證日期", "資料來源", "69 Excel 列", "69 品名", "承認狀態", "NV Excel 列", "NV 料號", "NV 描述", "NV 廠商料號（含替代料）", "比對結果列"];
    parts.addRow(headings);
    const tones: BomCompareVerdict[] = [];
    checks.forEach((lines, index) => {
      const { refs, nv } = result.rows[index];
      for (const { item, category, title, identity, differences, reasons, facts, evidence } of lines) {
        const sourceRow = item.match === "exact" ? item.nvSource : undefined;
        parts.addRow([refs.join(", "), lineRole(item), item.line.partNumber, item.maker, item.mpn, title, identity,
          differences.join("\n"), item.equal.join("、"), [...reasons, ...item.uncertain].join("\n"), facts.join("、"),
          evidence ? { text: item.maker + " 原廠資料", hyperlink: evidence.url } : "", evidence?.checked ?? "",
          evidence ? evidence.quote ? "AI 搜尋摘錄，請點原文核對\n" + evidence.quote : evidence.note || "已核對原廠資料" : "",
          item.line.line, item.line.name, item.line.approval, sourceRow?.row ?? nv?.row, sourceRow?.partNumber || nv?.partNumber,
          sourceRow?.description || nv?.description, nv ? sources(nv.sources) : "", index + 2]);
        tones.push(category === "mismatch" ? "spec" : category === "ok" ? "same" : category === "review" ? "unknown" : "mpn");
      }
    });
    head(parts, { 判斷依據: 55, 原廠規格: 52, 原廠連結: 26, 資料來源: 50 });
    frame(parts, headings.length);
    tones.forEach((tone, i) => {
      const row = parts.getRow(i + 2);
      shadeVerdict(row, tone, headings.indexOf("判斷") + 1);
      const link = row.getCell(headings.indexOf("原廠連結") + 1);
      if (link.value) link.font = { ...link.font, underline: true, color: { argb: "FF18558D" } };
    });
    const sheet = book.addWorksheet("料源明細");
    const columns = ["比對結果列", "本組位號", "廠牌和料號比對", "在哪裡找到", "PEGA 料號", "廠牌", "完整廠商料號", "承認狀態", "注意事項",
      "69 Excel 列", "所屬主料", "所屬主料列", "NV 料號", "NV Excel 列", "69 BOM 哪些位號列了這顆料"];
    sheet.addRow(columns);
    result.rows.forEach(({ refs, audit }, i) => {
      if (!audit) return;
      for (const { line, parent, source: nv, caution } of [...audit.matches, ...audit.candidates]) {
        const role = (result.rows[i].companyA?.line === parent.line ? "這個位號的" : "其他位號的") + (line.line === parent.line ? "主料" : "替代料");
        sheet.addRow([i + 2, refs.join(", "), auditLabels[audit.kind], role, line.partNumber, nv.manufacturer, nv.mpn,
          line.approval, caution, line.line, parent.partNumber, parent.line, nv.partNumber, nv.row, parent.refs.join(", ")]);
      }
    });
    head(sheet);
    frame(sheet, columns.length);
  }

  if (source.delta?.rows.length) {
    const changes = book.addWorksheet("和上次的差異");
    changes.addRow(["位號", "變化", "說明"]);
    changes.addRows(source.delta.rows);
    head(changes);
    frame(changes, 3);
  }

  if (result.unplaced.length) {
    const loose = book.addWorksheet("NV 沒有位號的項目");
    loose.addRow(["NV Excel 列", "NV 料號", "NV 描述", "數量", "廠商料號（含替代料）"]);
    for (const item of result.unplaced) loose.addRow([item.row, item.partNumber, item.description, item.qty, sources(item.sources)]);
    head(loose);
    frame(loose, 5);
  }

  const info = book.addWorksheet("讀檔資訊");
  const review = countBomCompareReview(result.rows, marks), toLook = result.rows.length - result.counts.same.rows;
  info.addRows([
    ...bomCompareExportOrigin(source, result.mode),
    ...(result.aml ? [["NV 格式", "多階 BOM（AML）｜按完整位號合併廠商清單，略過 " + result.aml.skipped + " 列子組件與文件。"]] : []),
    ...(result.companyA ? [["比對方式", compareModes[result.mode!].title], [a + " 工作表", result.companyA.sheet], [a + " 表頭列", result.companyA.header]] : []),
    ...[result.companyA, result.companyB].flatMap((group, i) => group ? [[(i ? b : a) + " 內容", [group.root, group.mains + " 組主料", group.alternates + " 筆替代料"].filter(Boolean).join(" · ")]] : []),
    ...(result.mode === "69-69" ? [] : source.nvColumns).map(([label, heading]) => [`${label.startsWith("NV") ? label : `NV ${label}`}欄`, heading]),
    [result.mode ? a + " 位號數" : "我的位號數", result.refs.own], [result.mode ? b + " 位號數" : "NV 的位號數", result.refs.nv], ["兩邊都有的位號", result.refs.both],
  ]);
  if (analysis) {
    const tones: Record<Bucket69, BomCompareVerdict> = { diff: "spec", review: "unknown", single: "ownOnly", pass: "same" };
    const countRow = (label: string, rows: number, refs: number, tone: BomCompareVerdict) =>
      shadeVerdict(info.addRow([label, `${rows} 組，${refs} 個位號`]), tone, 1);
    countRow("全部", result.rows.length, refVerdicts.length, "same");
    for (const key of Object.keys(bucketLabels69) as Bucket69[]) {
      countRow(bucketLabels69[key], analysis.counts[key], analysis.refs[key], tones[key]);
    }
    const details = new Map<string, { rows: number; refs: number; tone: BomCompareVerdict }>();
    result.rows.forEach((row, i) => {
      const answer = analysis.byId.get(row.id)!;
      if (answer.bucket === "pass") return;
      const stat = details.get(answer.label) ?? { rows: 0, refs: 0, tone: displayVerdicts[i] };
      stat.rows++;
      stat.refs += row.refs.length;
      details.set(answer.label, stat);
    });
    if (details.size) info.addRow(["結果細項", "以下依「比對結果」欄位統計，已包含在上方各類中。"]);
    for (const [label, stat] of details) {
      countRow(label === "待確認" ? "待確認（明細）" : label, stat.rows, stat.refs, stat.tone);
    }
  } else {
    for (const { key, label } of bomCompareVerdicts(result.mode)) {
      const count = result.counts[key];
      const row = info.addRow([label, `${count.rows} 組，${count.refs} 個位號`]);
      shadeVerdict(row, key, 1);
    }
  }
  info.addRows([
    ...auditKinds.flatMap(key => {
      const stat = result.audit?.[key];
      return stat?.rows ? [["料源 · " + auditLabels[key], `${stat.rows} 組，${stat.refs} 個位號`]] : [];
    }),
    ["看過沒問題", `打勾 ${review.ok} 組；要看的 ${toLook} 組裡打勾 ${review.okToLook} 組，還有 ${toLook - review.okToLook} 組；有留言 ${review.noted} 組`],
    ["怎麼比", grouped69 ? "同一組位號的主料或替代料只要有一筆完整符合 NV，整組就標為 PASS。符合的 PEGA 料號與廠商料號見「差在哪」，其他料的差異保留在「逐顆查證」。" :
      result.mode === "69-69" ? "以 A 為基準，依插件位置對照 B 的主料、用量、上件、規格和替代料。替代料順序不影響結果。" :
      "逐位號核對上件狀態、雙方都有的規格與安裝方式，並比對主料的廠商料號和 NV 所列來源（含替代料）。" +
      (result.mode === "69-nv" ? "主料和 OrCAD 用同一套規則比。其他位號列了 NV 要的料，不代表這裡可以直接換。請看「料源明細」確認料號和位號。" : "")],
    ["顏色", `差異依「結果」整列標色，顏色對照上方統計。「${grouped69 ? "PASS" : "相同"}」維持白底。${TICK_PROMPT}在 Excel 內變更勾選只影響這份檔案。`],
    ...result.warnings.map(note => ["提醒", note]),
  ]);
  const [labels, texts] = [info.getColumn(1), info.getColumn(2)];
  labels.width = Math.ceil(widest(labels.values) + CELL_PADDING);
  texts.width = Math.ceil(Math.min(widest(texts.values) + CELL_PADDING, 110));
  labels.alignment = { vertical: "top" };
  texts.alignment = { vertical: "top", wrapText: true };
  frame(info, 2);
  return book;
}

/**
 * NV's own layout for the parts the two BOMs differ on (2026-12-07, the columns of NV's request, in its order and words).
 * A second export beside the full one, which stays as it is.
 */
export const BOM_COMPARE_NV_HEAD = ["NV Part Number", "NV Part Description", "Manufacturer", "Manufacturer Part Number",
  "Pega Part Description", "Manufacturer", "Manufacturer Part Number", "Location"] as const;

/**
 * A Pega part that names no maker and no maker part is on a Pega virtual part number: one number for a package of parts
 * from several companies, so there is no single maker to give (2026-12-10, 「有些用的是我們自己公司的虛擬料號，他一整包
 * 裡面會有不同的公司…這邊幫我填上使用Pega自己的料號，描述清楚這件事」). Written in English like the rest of NV's sheet.
 */
export const BOM_COMPARE_NV_VIRTUAL_MAKER = "Multiple manufacturers";
export const bomCompareNvVirtualPart = (partNumber: string) => `Pega P/N ${partNumber} (virtual P/N covering several manufacturers)`;

/**
 * Every group that is not 相同, one row each, in the order of the comparison. NV's makers and maker parts (alternates
 * included, the main one first) one per line and in the same order, so line N of one belongs to line N of the other.
 * The Pega side is my BOM's part name (its description), maker and maker part, or the Pega part number when the part is
 * on a virtual one; Location is the group's positions.
 */
export function bomCompareNvFormatRows(rows: readonly BomCompareRow[]) {
  return rows.filter(row => row.verdict !== "same").map(row => {
    const listed = row.nv?.sources.filter(source => source.mpn || source.manufacturer) ?? [];
    const pega = row.own, virtual = Boolean(pega && !pega.maker && !pega.mpn && pega.partNumber);
    return [
      row.nv?.partNumber ?? "", row.nv?.description ?? "", listed.map(source => source.manufacturer ?? "").join("\n"), listed.map(source => source.mpn ?? "").join("\n"),
      pega ? pega.name || pega.description || "" : "",
      virtual ? BOM_COMPARE_NV_VIRTUAL_MAKER : pega?.maker ?? "", virtual ? bomCompareNvVirtualPart(pega!.partNumber) : pega?.mpn ?? "",
      row.refs.join(", "),
    ];
  });
}

async function newBook() {
  const excelModule = await import("exceljs");
  const ExcelJS: typeof excelModule = (excelModule as unknown as { default?: typeof excelModule }).default ?? excelModule;
  return new ExcelJS.Workbook();
}

/**
 * The NV format's own look (2026-12-10): row 1 holds the NV BOM version, a label and an empty yellow cell to type it in
 * (「要在Excel的第一列有地方填他對應的nv版本」); the column names move to row 2, NV's four columns in NV green, the Pega
 * side and Location in orange (「NV的部分跟我們自己的部分用兩種不同的顏色」), black letters on both.
 */
export const BOM_COMPARE_NV_VERSION_LABEL = "NV BOM Version";
export const BOM_COMPARE_NV_LOOK = { nv: { fill: "FF76B900", text: "FF000000" }, pega: { fill: "FFED7D31", text: "FF000000" }, versionInput: "FFFFF2CC" } as const;
const NV_SIDE_COLUMNS = 4;

/** NV's layout: one sheet, 新細明體, bold descriptions, all borders, widths from content, the version row on top. */
export async function buildBomComparisonNvWorkbook(result: BomCompareResult) {
  const book = await newBook();
  const sheet = book.addWorksheet("BOM 差異料");
  const { nv, pega, versionInput } = BOM_COMPARE_NV_LOOK;
  sheet.addRow([BOM_COMPARE_NV_VERSION_LABEL, ""]);
  sheet.addRow([...BOM_COMPARE_NV_HEAD]);
  sheet.addRows(bomCompareNvFormatRows(result.rows));
  head(sheet, { Location: 56 }, { headerRow: 2, look: index => index < NV_SIDE_COLUMNS ? nv : pega });
  frame(sheet, BOM_COMPARE_NV_HEAD.length, 2);
  const [label, input] = [sheet.getCell(1, 1), sheet.getCell(1, 2)];
  label.font = { ...BOM_COMPARE_EXPORT_FONT, bold: true, color: { argb: nv.text } };
  label.fill = solid(nv.fill);
  label.alignment = { vertical: "middle" };
  input.font = { ...BOM_COMPARE_EXPORT_FONT };
  input.fill = solid(versionInput);
  input.alignment = { vertical: "middle" };
  for (const cell of [label, input]) cell.border = ALL_BORDERS;
  // The rest of row 1 is empty but typed-in text there is 新細明體 too (「所有的文字全部改成新細明體」).
  for (let at = 3; at <= BOM_COMPARE_NV_HEAD.length; at++) sheet.getCell(1, at).font = { ...BOM_COMPARE_EXPORT_FONT };
  const first = sheet.getColumn(1);
  first.width = Math.max(first.width ?? 0, Math.ceil(bomCompareTextWidth(BOM_COMPARE_NV_VERSION_LABEL, true) + CELL_PADDING));
  return book;
}

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
async function download(book: import("exceljs").Workbook, name: string) {
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportBomComparison(result: BomCompareResult, source: BomCompareExportSource, marks: BomCompareMarks = {}) {
  result = resolve69Groups(result, source.lineChecks);
  await download(await buildBomComparisonWorkbook(result, source, marks), bomCompareExportName(source.boardName, today(), result.mode));
}

/** The NV layout; returns how many rows it holds. */
export async function exportBomComparisonNv(result: BomCompareResult, boardName?: string) {
  result = resolve69Groups(result);
  await download(await buildBomComparisonNvWorkbook(result), bomCompareExportName(boardName, today(), "NV格式"));
  return bomCompareNvFormatRows(result.rows).length;
}
