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

/**
 * Every row, whatever the screen is filtered to: the file is the record of the whole comparison. The tick and the note
 * come last; set against the comparison before, since when the group has been there comes after them.
 */
export function bomCompareExportRows(rows: readonly BomCompareRow[], marks: BomCompareMarks = {}, since?: (row: BomCompareRow) => string) {
  return rows.map(row => {
    const mark = bomCompareMarkOf(marks, row);
    return [
      bomCompareVerdictLabel(row.verdict), row.refs.length, row.refs.join(", "), row.summary, row.note ?? "",
      row.own?.partNumber ?? "", row.own?.name ?? "", row.own?.description ?? "", row.own?.mount ?? "", row.own?.maker ?? "", row.own?.mpn ?? "",
      row.nv?.partNumber ?? "", row.nv?.description ?? "", row.nv?.mount ?? "", row.nv?.qty ?? "", row.nv ? sources(row.nv.sources) : "", row.nv?.row ?? "",
      row.compared.join("、"), mark?.ok ? "✓" : "", mark?.note ?? "", ...(since ? [since(row)] : []),
    ];
  });
}

export async function exportBomComparison(result: BomCompareResult, source: BomCompareExportSource, marks: BomCompareMarks = {}) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const head = (sheet: import("exceljs").Worksheet, widths: number[]) => {
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: widths.length } };
    sheet.columns.forEach((column, index) => { column.width = widths[index]; column.alignment = { vertical: "top", wrapText: true }; });
  };

  const since = source.delta?.since, sinceHead = source.delta ? [`和${source.delta.against}比`] : [];
  const main = book.addWorksheet("比對結果");
  main.addRow(["結果", "位號數", "位號", "差在哪", "提示", "我的料號", "我的品名", "我的 Description", "我的安裝方式", "我的廠商", "我的廠商料號",
    "NV 料號", "NV 描述", "NV 安裝方式", "NV 數量", "NV 廠商料號（含替代料）", "NV Excel 列", "比了哪些", "看過沒問題", "留言", ...sinceHead]);
  main.addRows(bomCompareExportRows(result.rows, marks, since));
  head(main, [14, 8, 36, 60, 40, 18, 34, 34, 12, 14, 24, 18, 40, 12, 9, 44, 11, 30, 12, 44, ...(since ? [44] : [])]);

  const each = book.addWorksheet("逐位號");
  each.addRow(["位號", "結果", "差在哪", "我的料號", "我的品名", "NV 料號", "NV 描述", "看過沒問題", "留言", ...sinceHead]);
  for (const row of result.rows) {
    const mark = bomCompareMarkOf(marks, row), when = since ? [since(row)] : [];
    for (const ref of row.refs) each.addRow([ref, bomCompareVerdictLabel(row.verdict), row.summary, row.own?.partNumber ?? "", row.own?.name ?? "", row.nv?.partNumber ?? "", row.nv?.description ?? "", mark?.ok ? "✓" : "", mark?.note ?? "", ...when]);
  }
  head(each, [14, 14, 60, 18, 34, 18, 40, 12, 44, ...(since ? [44] : [])]);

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
    ...result.warnings.map(note => ["提醒", note]),
  ]);
  info.getColumn(1).width = 20; info.getColumn(2).width = 110;
  info.getColumn(2).alignment = { vertical: "top", wrapText: true };

  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = bomCompareExportName(source.boardName, new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" })); anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
