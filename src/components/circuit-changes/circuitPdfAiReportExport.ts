/**
 * Writes the comparison report as an Excel file (2026-12-02, owner: 「老闆要的是只截取官方版本的以及我畫的版本的錯誤的地方…
 * 他沒有覆檢的地方，讓我老闆能夠自己手動去調整…Excel資料某些欄位根本看不懂」): 總覽, 問題清單 (each finding with a crop of
 * only that place in the official drawing and in the user's own, its severity in colour, and yellow review columns with
 * choices), 各頁結果, 參考（不是錯誤）, 欄位說明 and 檢查規則. Everything is built in the browser from the saved results and
 * the open PDFs; no whole page is pasted in.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { unpairedCircuitBaselinePages } from "./circuitPdfAlign";
import type { CircuitCropRect } from "./circuitPdf";
import { buildCircuitAiReportData, CIRCUIT_AI_REPORT_CROP_LIMIT, type CircuitAiReportFindingItem, type CircuitAiReportPage } from "./circuitPdfAiReport";
import { CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_REPORT_COLUMNS, CIRCUIT_REVIEW_VERDICTS, CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER, type CircuitSeverity } from "./circuitCheckRules";
/** The rendered page's long edge: a small part label is still readable in a crop. */
const PAGE_EDGE = 2400;
/** A crop as shown in the cell (pixels) and as drawn (twice that, so it stays sharp when zoomed in Excel). */
const CROP = { width: 320, height: 180 }, DRAWN = 2;
const argb = (hex: string) => `FF${hex.replace("#", "").toUpperCase()}`;
const YELLOW = "FFFFF4C2", HEADER = "FF214B40", REVIEW_HEADER = "FF8A6D00";

export interface CircuitCropPlan { sx: number; sy: number; sw: number; sh: number }
/**
 * The part of a page shown for one box: the box and some of what is around it, in the 16:9 shape of the cell, kept on
 * the page. Pixels of the rendered page.
 */
export function planCircuitReportCrop(box: CircuitCropRect, width: number, height: number): CircuitCropPlan {
  const aspect = CROP.width / CROP.height;
  let sw = Math.max(box.width * width * 2.2 + 48, width * 0.14), sh = Math.max(box.height * height * 2.2 + 48, sw / aspect);
  sw = Math.max(sw, sh * aspect);
  sw = Math.min(sw, width); sh = Math.min(sh, height);
  const cx = (box.x + box.width / 2) * width, cy = (box.y + box.height / 2) * height;
  const sx = Math.min(Math.max(0, cx - sw / 2), width - sw), sy = Math.min(Math.max(0, cy - sh / 2), height - sh);
  return { sx, sy, sw, sh };
}

/** One crop with its box drawn in the finding's severity colour and its tag (「!F3」), as JPEG. */
function drawCrop(page: HTMLCanvasElement, box: CircuitCropRect, severity: CircuitSeverity, tag: string): string {
  const plan = planCircuitReportCrop(box, page.width, page.height);
  const canvas = document.createElement("canvas");
  canvas.width = CROP.width * DRAWN; canvas.height = CROP.height * DRAWN;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("無法建立報告截圖。");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / plan.sw, canvas.height / plan.sh), dx = (canvas.width - plan.sw * scale) / 2, dy = (canvas.height - plan.sh * scale) / 2;
    context.drawImage(page, plan.sx, plan.sy, plan.sw, plan.sh, dx, dy, plan.sw * scale, plan.sh * scale);
    const look = CIRCUIT_SEVERITY[severity];
    const x = dx + (box.x * page.width - plan.sx) * scale, y = dy + (box.y * page.height - plan.sy) * scale;
    const w = Math.max(10, box.width * page.width * scale), h = Math.max(10, box.height * page.height * scale);
    context.lineWidth = 4; context.strokeStyle = "#ffffff"; context.strokeRect(x - 4, y - 4, w + 8, h + 8);
    context.lineWidth = 3; context.strokeStyle = look.colour; context.setLineDash(look.dashed ? [10, 6] : []); context.strokeRect(x - 4, y - 4, w + 8, h + 8); context.setLineDash([]);
    context.font = "700 22px system-ui, sans-serif"; context.textBaseline = "middle";
    const tagWidth = context.measureText(tag).width + 14, tagX = Math.min(Math.max(0, x - 5), canvas.width - tagWidth), tagY = y - 36 >= 0 ? y - 36 : Math.min(canvas.height - 28, y + h + 8);
    context.fillStyle = look.colour; context.fillRect(tagX, tagY, tagWidth, 28);
    context.fillStyle = "#ffffff"; context.fillText(tag, tagX + 7, tagY + 14);
    return canvas.toDataURL("image/jpeg", 0.86).split(",")[1];
  } finally { canvas.width = canvas.height = 0; }
}

async function renderPage(pdf: PDFDocumentProxy, pageNumber: number): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: PAGE_EDGE / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  } finally { page.cleanup(); }
}

export async function exportCircuitPdfAiReport({ official, working, pages, userName, note, onProgress, signal }: {
  official: { name: string; pdf: PDFDocumentProxy }; working: { name: string; pdf: PDFDocumentProxy };
  pages: readonly CircuitAiReportPage[]; userName: string; note?: string;
  onProgress?: (done: number, total: number) => void; signal?: AbortSignal;
}): Promise<{ fileName: string; findings: number; cropped: number }> {
  if (!pages.some(page => page.report)) throw new Error("還沒有任何比對結果可以放進報告。請先比對，再下載報告。");
  const data = buildCircuitAiReportData({ officialName: official.name, workingName: working.name, pages, generatedBy: userName, generatedAt: new Date().toISOString(), note });
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook(); workbook.creator = "工作平台"; workbook.created = new Date();
  const text = { name: "Calibri", size: 11 };
  const headerStyle = (cell: import("exceljs").Cell, fill = HEADER) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } }; cell.font = { ...text, bold: true, color: { argb: "FFFFFFFF" } }; cell.alignment = { vertical: "middle", wrapText: true }; };
  const landscape = (sheet: import("exceljs").Worksheet) => { sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } }; };
  const severityFill = (cell: import("exceljs").Cell, level: CircuitSeverity) => { const look = CIRCUIT_SEVERITY[level]; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(look.colour) } }; cell.font = { ...text, bold: true, color: { argb: "FFFFFFFF" } }; };

  // 總覽
  const summary = workbook.addWorksheet("總覽");
  summary.columns = [{ width: 30 }, { width: 110 }];
  summary.addRow([data.title]); summary.mergeCells("A1:B1");
  summary.getCell("A1").font = { ...text, size: 15, bold: true };
  for (const row of data.summary) summary.addRow(row);
  const unpaired = unpairedCircuitBaselinePages(official.pdf.numPages, pages.map(page => page.officialPage));
  summary.addRow(["官方版沒有配到的頁", unpaired.length ? `${unpaired.length} 頁（第 ${unpaired.slice(0, 60).join("、")}${unpaired.length > 60 ? " 等" : ""} 頁）` : "沒有"]);
  summary.eachRow((row, number) => { if (number === 1) return; row.getCell(1).font = { ...text, bold: true }; row.getCell(2).font = text; row.eachCell(cell => { cell.alignment = { vertical: "top", wrapText: true }; }); });
  summary.addRow([]);
  const legend = summary.addRow(["顏色", "代表什麼"]); legend.eachCell(cell => headerStyle(cell));
  for (const level of CIRCUIT_SEVERITY_ORDER) {
    const look = CIRCUIT_SEVERITY[level], row = summary.addRow([look.label, `${look.meaning} ${look.action}`]);
    severityFill(row.getCell(1), level); row.getCell(2).alignment = { vertical: "top", wrapText: true }; row.getCell(2).font = text;
  }
  landscape(summary);

  // 問題清單
  const problems = workbook.addWorksheet("問題清單", { views: [{ state: "frozen", ySplit: 1 }] });
  const widths: Record<string, number> = { 嚴重度: 13, 規則: 16, 比對版頁: 8, 官方版頁: 8, 編號: 7, 問題: 40, 位置: 14, 官方版本畫的: 34, 自己畫的: 34, 建議怎麼處理: 36, 官方版截圖: 47, 自己畫的截圖: 47,
    網站上的判定: 14, 網站上的備註: 24, 覆檢結論: 13, 覆檢後嚴重度: 15, 負責人: 12, 期限: 12, 覆檢說明: 30, 覆檢人: 11, 覆檢日期: 12, 比對方式: 13, 圖上位置: 26 };
  problems.columns = data.findingHeader.map(name => ({ width: widths[name] ?? 14 }));
  const header = problems.addRow(data.findingHeader);
  header.height = 34;
  header.eachCell((cell, column) => headerStyle(cell, CIRCUIT_REPORT_COLUMNS[column - 1]?.review ? REVIEW_HEADER : HEADER));
  for (const [index, name] of data.findingHeader.entries()) header.getCell(index + 1).note = CIRCUIT_REPORT_COLUMNS[index]?.meaning ?? name;
  const column = (name: string) => data.findingHeader.indexOf(name) + 1;
  const crops = { official: column("官方版截圖"), working: column("自己畫的截圖") };
  const reviewColumns = CIRCUIT_REPORT_COLUMNS.flatMap((item, index) => item.review ? [index + 1] : []);
  const levelList = `"${CIRCUIT_SEVERITY_ORDER.map(level => CIRCUIT_SEVERITY[level].label).join(",")}"`, verdictList = `"${CIRCUIT_REVIEW_VERDICTS.join(",")}"`;
  for (const [index, values] of data.findingRows.entries()) {
    const item = data.findingItems[index], row = problems.addRow(values);
    row.height = 142;
    row.eachCell({ includeEmpty: true }, cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    severityFill(row.getCell(1), item.severity);
    row.getCell(2).font = { ...text, bold: true, color: { argb: argb(CIRCUIT_SEVERITY[item.severity].colour) } };
    for (const at of reviewColumns) { const cell = row.getCell(at); cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: YELLOW } }; cell.border = { left: { style: "thin", color: { argb: "FFD9B300" } }, right: { style: "thin", color: { argb: "FFD9B300" } } }; }
    row.getCell(column("覆檢結論")).dataValidation = { type: "list", allowBlank: true, formulae: [verdictList], showErrorMessage: true, errorTitle: "覆檢結論", error: `請選：${CIRCUIT_REVIEW_VERDICTS.join("、")}` };
    row.getCell(column("覆檢後嚴重度")).dataValidation = { type: "list", allowBlank: true, formulae: [levelList], showErrorMessage: true, errorTitle: "覆檢後嚴重度", error: "請從清單選一個嚴重度" };
    for (const name of ["期限", "覆檢日期"]) { const cell = row.getCell(column(name)); cell.numFmt = "yyyy-mm-dd"; cell.dataValidation = { type: "date", operator: "greaterThan", allowBlank: true, formulae: [new Date(2000, 0, 1)], showErrorMessage: true, errorTitle: name, error: "請填日期，例如 2026-12-31" }; }
    // A finding judged 不是錯誤 on the site stays listed, greyed, after the standing ones.
    if (item.finding.decision === "dismissed") for (const at of [column("問題"), column("網站上的判定")]) row.getCell(at).font = { ...text, color: { argb: "FF6B7280" } };
  }
  problems.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, problems.rowCount), column: data.findingHeader.length } };
  landscape(problems);
  problems.pageSetup.printTitlesRow = "1:1";

  // Crops of only the place of each finding, both drawings, most serious first (rendering each page once).
  const cropped = data.findingItems.slice(0, CIRCUIT_AI_REPORT_CROP_LIMIT);
  const needed = new Map<string, { side: "official" | "working"; page: number; items: Array<{ item: CircuitAiReportFindingItem; row: number }> }>();
  cropped.forEach((item, index) => {
    for (const side of ["official", "working"] as const) {
      const box = side === "official" ? item.finding.officialBox : item.finding.workingBox;
      if (!box) { problems.getCell(index + 2, crops[side]).value = "（這一版沒有可以框的位置）"; continue; }
      const page = side === "official" ? item.officialPage : item.workingPage, key = `${side}:${page}`;
      const entry = needed.get(key) ?? { side, page, items: [] };
      entry.items.push({ item, row: index + 2 }); needed.set(key, entry);
    }
  });
  for (let index = cropped.length; index < data.findingItems.length; index++) for (const side of ["official", "working"] as const) problems.getCell(index + 2, crops[side]).value = `（截圖只放前 ${CIRCUIT_AI_REPORT_CROP_LIMIT} 項，這一項請到網站查看）`;
  let done = 0;
  const total = needed.size;
  onProgress?.(0, total);
  for (const { side, page, items } of needed.values()) {
    signal?.throwIfAborted();
    const canvas = await renderPage(side === "official" ? official.pdf : working.pdf, page);
    try {
      for (const { item, row } of items) {
        const box = (side === "official" ? item.finding.officialBox : item.finding.workingBox)!;
        const tag = `${CIRCUIT_SEVERITY[item.severity].symbol}${item.finding.id}`;
        const image = workbook.addImage({ base64: drawCrop(canvas, box, item.severity, tag), extension: "jpeg" });
        problems.addImage(image, { tl: { col: crops[side] - 1 + 0.04, row: row - 1 + 0.03 }, ext: { width: CROP.width, height: CROP.height }, editAs: "oneCell" });
      }
    } finally { canvas.width = canvas.height = 0; }
    onProgress?.(++done, total);
    // Let the window repaint between pages.
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  // 各頁結果
  const sheets = workbook.addWorksheet("各頁結果", { views: [{ state: "frozen", ySplit: 1 }] });
  const pageWidths = [9, 9, 30, 26, 7, 7, 7, 7, 13, 60, 50, 20, 14, 40, 26, 10, 26, 10];
  sheets.columns = data.pageHeader.map((_, index) => ({ width: pageWidths[index] ?? 14 }));
  sheets.addRow(data.pageHeader).eachCell(cell => headerStyle(cell));
  data.pageRows.forEach((values, index) => {
    const row = sheets.addRow(values), level = data.pageLevels[index], outcome = data.pageOutcomes[index];
    row.eachCell({ includeEmpty: true }, cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    if (level) severityFill(row.getCell(3), level);
    else if (outcome === "failed") { row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDE68A" } }; row.getCell(3).font = { ...text, bold: true }; }
    else if (outcome === "unverified") row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E8FF" } };
    else if (outcome === "pending" || outcome === "unmatched") row.getCell(3).font = { ...text, color: { argb: "FF6B7280" } };
  });
  sheets.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheets.rowCount), column: data.pageHeader.length } };
  landscape(sheets); sheets.pageSetup.printTitlesRow = "1:1";

  // 參考（不是錯誤）
  const references = workbook.addWorksheet("參考（不是錯誤）", { views: [{ state: "frozen", ySplit: 1 }] });
  references.columns = [9, 9, 7, 18, 50, 40, 40, 50].map(width => ({ width }));
  references.addRow(data.referenceHeader).eachCell(cell => headerStyle(cell, "FF475569"));
  for (const values of data.referenceRows) references.addRow(values).eachCell({ includeEmpty: true }, cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
  if (!data.referenceRows.length) references.addRow(["沒有參考項目"]);
  landscape(references);

  // 欄位說明
  const columns = workbook.addWorksheet("欄位說明");
  columns.columns = [{ width: 18 }, { width: 22 }, { width: 100 }];
  columns.addRow(["工作表", "欄位", "意思"]).eachCell(cell => headerStyle(cell));
  for (const values of data.columnRows) {
    const row = columns.addRow(values);
    row.eachCell(cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    if (values[1].includes("覆檢")) row.getCell(2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: YELLOW } };
  }

  // 檢查規則
  const rules = workbook.addWorksheet("檢查規則");
  rules.columns = [{ width: 12 }, { width: 22 }, { width: 60 }, { width: 70 }, { width: 50 }];
  rules.addRow([`線路比對檢查規範 ${CIRCUIT_CHECK_RULES_VERSION}：網站、任何 AI 模型與這份報告都照這份規則檢查。`]); rules.mergeCells("A1:E1");
  rules.getCell("A1").font = { ...text, size: 13, bold: true };
  rules.addRow(["類別", "規則／等級", "檢查什麼／代表什麼", "怎麼查／要怎麼做", "嚴重度怎麼判"]).eachCell(cell => headerStyle(cell));
  for (const values of data.ruleRows) {
    const row = rules.addRow(values);
    row.eachCell(cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    const level = values[0] === "嚴重度" ? CIRCUIT_SEVERITY_ORDER.find(key => CIRCUIT_SEVERITY[key].label === values[1]) : undefined;
    if (level) severityFill(row.getCell(2), level);
  }
  landscape(rules);

  signal?.throwIfAborted();
  const buffer = await workbook.xlsx.writeBuffer(), blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const stamp = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).replace(/-/g, "");
  const fileName = `${working.name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) || "線路圖"}-比對報告-${stamp}.xlsx`;
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName, findings: data.findingItems.length, cropped: cropped.length };
}
