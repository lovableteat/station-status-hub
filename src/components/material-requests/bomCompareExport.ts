import { BOM_COMPARE_VERDICTS, bomCompareVerdictLabel, type BomCompareResult, type BomCompareRow } from "./bomCompare.ts";
import { bomCompareMarkOf, countBomCompareReview, type BomCompareMarks } from "./bomCompareReview.ts";
import type { NvBomSource } from "./bomCompareSources.ts";

export interface BomCompareExportSource {
  ownName: string; nvName: string; nvSheet: string; nvHeaderRow: number; nvColumns: Array<[label: string, heading: string]>;
  /** The board this comparison is kept with, and which of its comparisons it is. */
  boardName?: string; runRecord?: string;
  /** Set against the comparison before (2026-12-07): which one, what changed, position by position, and since when each group has been there. */
  delta?: { against: string; summary: string; rows: Array<[ref: string, change: string, detail: string]>; since: (row: BomCompareRow) => string };
}

/** The board's name as part of a file name: what Windows does not take in one is left out, and a board named after its BOM file loses that file's ending. */
export const bomCompareExportName = (boardName: string | undefined, day: string) =>
  ["BOM_COMPARE", [...(boardName ?? "")].map(letter => letter < " " || '\\/:*?"<>|'.includes(letter) ? " " : letter).join("").replace(/\s+/g, " ").trim()
    .replace(/\.(xlsx|xlsm|xls|csv|tsv|bom|txt)$/i, "").slice(0, 60).trim().replace(/[. ]+$/, ""), day].filter(Boolean).join("_") + ".xlsx";

/** The first lines of 讀檔資訊: which board, which comparison, which two files. */
export const bomCompareExportOrigin = (source: BomCompareExportSource): Array<[string, string | number]> => [
  ...(source.boardName ? [["板子", source.boardName] as [string, string]] : []), ...(source.runRecord ? [["比對紀錄", source.runRecord] as [string, string]] : []),
  ["我的 BOM", source.ownName], ["NV 的 BOM", source.nvName], ["NV 工作表", source.nvSheet], ["NV 表頭列", source.nvHeaderRow],
  ...(source.delta ? [["和上一次比", `和${source.delta.against}比：${source.delta.summary}`] as [string, string]] : []),
];

const sources = (list: NvBomSource[]) => list.filter(source => source.mpn || source.manufacturer)
  .map(source => `${[source.manufacturer, source.mpn].filter(Boolean).join(" ")}${source.alternate ? "（替代料）" : ""}`).join("\n");

/** 差在哪 with the comparison's own remark under it (2026-12-07: the separate 提示 column was dropped, as on screen). */
const differenceText = (row: BomCompareRow) => row.note ? `${row.summary}\n⚠ ${row.note}` : row.summary;

/** The columns of 比對結果, in order; the tick and the note come last. */
export const BOM_COMPARE_EXPORT_HEAD = ["結果", "位號數", "位號", "差在哪", "我的料號", "我的品名", "我的 Description", "我的安裝方式", "我的廠商", "我的廠商料號",
  "NV 料號", "NV 描述", "NV 安裝方式", "NV 數量", "NV 廠商料號（含替代料）", "NV Excel 列", "比了哪些", "看過沒問題", "留言"] as const;

/**
 * Colours of the export (2026-12-07): header row, the 比對結果 tab, a result that is not 相同, a row ticked 看過沒問題.
 * The ticked row was yellow-green at first; asked for a deeper green the same day, it is Excel's standard green, black
 * letters stay (about 7:1 on it, white would be under 3:1).
 */
export const BOM_COMPARE_EXPORT_COLOURS = { head: "FF1F4E78", headText: "FFFFFFFF", tab: "FF00FF00", differs: "FFC00000", differsText: "FFFFFFFF", ok: "FF00B050", okText: "FF000000" } as const;
const TICK_PROMPT = "選 ✓，整列就變綠色；刪掉 ✓ 就恢復。";

/**
 * Every row, whatever the screen is filtered to: the file is the record of the whole comparison. The tick and the note
 * come last; set against the comparison before, since when the group has been there comes after them.
 */
export function bomCompareExportRows(rows: readonly BomCompareRow[], marks: BomCompareMarks = {}, since?: (row: BomCompareRow) => string) {
  return rows.map(row => {
    const mark = bomCompareMarkOf(marks, row);
    return [
      bomCompareVerdictLabel(row.verdict), row.refs.length, row.refs.join(", "), differenceText(row),
      row.own?.partNumber ?? "", row.own?.name ?? "", row.own?.description ?? "", row.own?.mount ?? "", row.own?.maker ?? "", row.own?.mpn ?? "",
      row.nv?.partNumber ?? "", row.nv?.description ?? "", row.nv?.mount ?? "", row.nv?.qty ?? "", row.nv ? sources(row.nv.sources) : "", row.nv?.row ?? "",
      row.compared.join("、"), mark?.ok ? "✓" : "", mark?.note ?? "", ...(since ? [since(row)] : []),
    ];
  });
}

type Sheet = import("exceljs").Worksheet;
const solid = (argb: string) => ({ type: "pattern", pattern: "solid", fgColor: { argb } }) as const;

/** A header row that stands out, frozen, with the filter buttons; every column wraps at the top. */
function head(sheet: Sheet, widths: number[]) {
  const { head: fill, headText } = BOM_COMPARE_EXPORT_COLOURS;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: widths.length } };
  sheet.columns.forEach((column, index) => { column.width = widths[index]; column.alignment = { vertical: "top", wrapText: true }; });
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: headText } };
    cell.fill = solid(fill);
    cell.alignment = { vertical: "middle", wrapText: true };
  });
}

/**
 * A result that is not 相同: red with white letters. 看過沒問題: a ✓ from the list (or anything typed there) turns the
 * whole row green, the result cell included; deleting it brings the colours back.
 */
function markRows(sheet: Sheet, resultColumn: number, tickColumn: number, rows: number, columns: number) {
  const { differs, differsText, ok, okText } = BOM_COMPARE_EXPORT_COLOURS;
  for (let line = 2; line <= rows + 1; line++) {
    const result = sheet.getCell(line, resultColumn);
    if (result.value !== bomCompareVerdictLabel("same")) {
      result.fill = solid(differs);
      result.font = { bold: true, color: { argb: differsText } };
    }
    const tick = sheet.getCell(line, tickColumn);
    tick.alignment = { horizontal: "center", vertical: "top" };
    tick.dataValidation = { type: "list", allowBlank: true, formulae: ['"✓"'], showInputMessage: true, promptTitle: "看過沒問題", prompt: TICK_PROMPT, showErrorMessage: false };
  }
  if (!rows) return;
  const letter = sheet.getColumn(tickColumn).letter, last = sheet.getColumn(columns).letter;
  sheet.addConditionalFormatting({
    ref: `A2:${last}${rows + 1}`,
    rules: [{ type: "expression", priority: 1, formulae: [`LEN(TRIM($${letter}2))>0`],
      style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: ok } }, font: { color: { argb: okText } } } }],
  });
}

/** The whole file; kept apart from the download so it can be read back in a test. */
export async function buildBomComparisonWorkbook(result: BomCompareResult, source: BomCompareExportSource, marks: BomCompareMarks = {}) {
  const excelModule = await import("exceljs");
  const ExcelJS: typeof excelModule = (excelModule as unknown as { default?: typeof excelModule }).default ?? excelModule;
  const book = new ExcelJS.Workbook();

  const since = source.delta?.since, sinceHead = source.delta ? [`和${source.delta.against}比`] : [];
  const main = book.addWorksheet("比對結果", { properties: { tabColor: { argb: BOM_COMPARE_EXPORT_COLOURS.tab } } });
  const mainHead = [...BOM_COMPARE_EXPORT_HEAD, ...sinceHead];
  main.addRow(mainHead);
  main.addRows(bomCompareExportRows(result.rows, marks, since));
  head(main, [17, 8, 36, 60, 18, 34, 34, 12, 14, 24, 18, 40, 12, 9, 44, 11, 30, 15, 44, ...(since ? [44] : [])]);
  markRows(main, 1, mainHead.indexOf("看過沒問題") + 1, result.rows.length, mainHead.length);

  const each = book.addWorksheet("逐位號");
  const eachHead = ["位號", "結果", "差在哪", "我的料號", "我的品名", "NV 料號", "NV 描述", "看過沒問題", "留言", ...sinceHead];
  each.addRow(eachHead);
  let refs = 0;
  for (const row of result.rows) {
    const mark = bomCompareMarkOf(marks, row), when = since ? [since(row)] : [];
    for (const ref of row.refs) {
      each.addRow([ref, bomCompareVerdictLabel(row.verdict), differenceText(row), row.own?.partNumber ?? "", row.own?.name ?? "", row.nv?.partNumber ?? "", row.nv?.description ?? "", mark?.ok ? "✓" : "", mark?.note ?? "", ...when]);
      refs++;
    }
  }
  head(each, [14, 17, 60, 18, 34, 18, 40, 15, 44, ...(since ? [44] : [])]);
  markRows(each, 2, eachHead.indexOf("看過沒問題") + 1, refs, eachHead.length);

  if (source.delta?.rows.length) {
    const changes = book.addWorksheet("和上次的差異");
    changes.addRow(["位號", "變化", "說明"]);
    changes.addRows(source.delta.rows);
    head(changes, [14, 26, 90]);
  }

  if (result.unplaced.length) {
    const loose = book.addWorksheet("NV 沒有位號的項目");
    loose.addRow(["NV Excel 列", "NV 料號", "NV 描述", "數量", "廠商料號（含替代料）"]);
    for (const item of result.unplaced) loose.addRow([item.row, item.partNumber, item.description, item.qty, sources(item.sources)]);
    head(loose, [11, 20, 44, 9, 44]);
  }

  const info = book.addWorksheet("讀檔資訊");
  const review = countBomCompareReview(result.rows, marks), toLook = result.rows.length - result.counts.same.rows;
  info.addRows([
    ...bomCompareExportOrigin(source),
    ...source.nvColumns.map(([label, heading]) => [`${label.startsWith("NV") ? label : `NV ${label}`}欄`, heading]),
    ["我的位號數", result.refs.own], ["NV 的位號數", result.refs.nv], ["兩邊都有的位號", result.refs.both],
    ...BOM_COMPARE_VERDICTS.map(entry => [entry.label, `${result.counts[entry.key].rows} 組，${result.counts[entry.key].refs} 個位號`]),
    ["看過沒問題", `打勾 ${review.ok} 組；要看的 ${toLook} 組裡打勾 ${review.okToLook} 組，還有 ${toLook - review.okToLook} 組；有留言 ${review.noted} 組`],
    ["怎麼比", "以位號對位號。兩邊都寫了的數值（容值、阻值、耐壓、尺寸、介質、誤差、功率、安裝方式）逐項比；我的 BOM 寫了廠商料號時，看它在不在 NV 列的廠商料號（含替代料）裡。只有一邊寫的資料不比。"],
    ["顏色", `結果不是「相同」的用紅底白字。在「看過沒問題」那一欄${TICK_PROMPT}在這個檔案裡打的 ✓ 只留在這個檔案，不會回到網站。`],
    ...result.warnings.map(note => ["提醒", note]),
  ]);
  info.getColumn(1).width = 20; info.getColumn(2).width = 110;
  info.getColumn(2).alignment = { vertical: "top", wrapText: true };
  return book;
}

export async function exportBomComparison(result: BomCompareResult, source: BomCompareExportSource, marks: BomCompareMarks = {}) {
  const book = await buildBomComparisonWorkbook(result, source, marks);
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = bomCompareExportName(source.boardName, new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" })); anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
