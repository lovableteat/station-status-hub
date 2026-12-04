/**
 * Writes the comparison report as an Excel file (2026-12-02, owner: 「老闆要的是只截取官方版本的以及我畫的版本的錯誤的地方…
 * 他沒有覆檢的地方，讓我老闆能夠自己手動去調整…Excel資料某些欄位根本看不懂」): 總覽, 問題清單 (each finding with a crop of
 * only that place in the official drawing and in the user's own, its severity in colour, and yellow review columns with
 * choices), 各頁結果, 參考（不是錯誤）, 欄位說明 and 檢查規則. Everything is built in the browser from the saved results and
 * the open PDFs; no whole page is pasted in. Every item is cropped, those of 參考 too, with no cap (owner, the same day:
 * 「截圖最多300項我覺得不行必須全部因為N V要看全部」).
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Cell, Workbook, Worksheet } from "exceljs";
import { unpairedCircuitBaselinePages } from "./circuitPdfAlign";
import type { CircuitCropRect } from "./circuitPdf";
import { buildCircuitAiReportData, type CircuitAiReportData, type CircuitAiReportFindingItem, type CircuitAiReportPage } from "./circuitPdfAiReport";
import { CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_REPORT_COLUMNS, CIRCUIT_REPORT_REFERENCE_COLUMNS, CIRCUIT_REVIEW_VERDICTS, CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER, circuitNeedsFix, type CircuitSeverity } from "./circuitCheckRules";
/** The rendered page's long edge: a small part label is still readable in a crop. */
const PAGE_EDGE = 2400;
/** A crop as shown in the cell (pixels) and as drawn (twice that, so it stays sharp when zoomed in Excel). */
const CROP = { width: 320, height: 180 }, DRAWN = 2, JPEG_QUALITY = 0.86;
/** A row that holds a crop (points): the 180-pixel picture and a little room. */
const CROP_ROW_HEIGHT = 142;
const SIDES = ["official", "working"] as const;
type CircuitReportSide = typeof SIDES[number];
const SIDE_NAMES: Record<CircuitReportSide, string> = { official: "官方版", working: "自己畫的" };
export const CIRCUIT_REPORT_NO_BOX = "（這一版沒有可以框的位置）";
/** A page's renamed lines merged into one line by a comparison before method 15: it kept no place to crop. */
const OLD_RENAMED_LINES = /^不算錯：線名和基準版不一樣、但接到同樣腳位的線 \d+ 條$/;
export const CIRCUIT_REPORT_OLD_RENAMES = "（舊的比對結果把這一頁的改名合成一列，沒有記下位置；勾「比對過的頁也重新比對」再比一次，就會每一條各列一項並附截圖）";
const argb = (hex: string) => `FF${hex.replace("#", "").toUpperCase()}`;
const YELLOW = "FFFFF4C2", HEADER = "FF214B40", REVIEW_HEADER = "FF8A6D00", REFERENCE_HEADER = "FF475569";
/** Where the export is: drawing the crops page by page, then writing the file. */
export type CircuitReportExportStage = "crops" | "file";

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

/**
 * The pixel width a crop is drawn at: the detail the rendered page has in that place, between the cell's width and twice
 * it. A small box shows about 340 pixels of the page; drawing it at 640 added no detail and tripled the file (measured on
 * a dense sheet, 2026-12-02: 26 KB a crop, 3,000 items made a 159 MB file and held 1 GB while it was written).
 */
export function circuitReportCropWidth(plan: CircuitCropPlan) {
  return Math.round(Math.min(CROP.width * DRAWN, Math.max(CROP.width, plan.sw)));
}

/**
 * Draws one crop onto `canvas` (reused for every crop, resized to the crop's detail): the box in the finding's severity
 * colour and its tag (「!F3」). Everything is laid out on a 640 × 360 sheet scaled to the canvas, so the box and the tag
 * look the same at every size.
 */
function drawCrop(canvas: HTMLCanvasElement, page: HTMLCanvasElement, box: CircuitCropRect, severity: CircuitSeverity, tag: string, state: "" | "fix" | "seen" = "") {
  const plan = planCircuitReportCrop(box, page.width, page.height);
  const sheet = { width: CROP.width * DRAWN, height: CROP.height * DRAWN }, width = circuitReportCropWidth(plan);
  canvas.width = width; canvas.height = Math.round(width * CROP.height / CROP.width);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("報告裡的截圖沒有做出來，這台電腦的記憶體可能不夠。請關掉其他分頁或程式後，再按一次「下載報告」。");
  context.setTransform(width / sheet.width, 0, 0, canvas.height / sheet.height, 0, 0);
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, sheet.width, sheet.height);
  const scale = Math.min(sheet.width / plan.sw, sheet.height / plan.sh), dx = (sheet.width - plan.sw * scale) / 2, dy = (sheet.height - plan.sh * scale) / 2;
  context.drawImage(page, plan.sx, plan.sy, plan.sw, plan.sh, dx, dy, plan.sw * scale, plan.sh * scale);
  // As on the drawing: to be fixed, red and a full line whatever its level; judged 只是資訊, green.
  const look = state ? { ...CIRCUIT_SEVERITY[severity], colour: state === "fix" ? CIRCUIT_SEVERITY.critical.colour : "#16a34a", dashed: false } : CIRCUIT_SEVERITY[severity];
  const x = dx + (box.x * page.width - plan.sx) * scale, y = dy + (box.y * page.height - plan.sy) * scale;
  const w = Math.max(10, box.width * page.width * scale), h = Math.max(10, box.height * page.height * scale);
  context.lineWidth = 4; context.strokeStyle = "#ffffff"; context.strokeRect(x - 4, y - 4, w + 8, h + 8);
  context.lineWidth = 3; context.strokeStyle = look.colour; context.setLineDash(look.dashed ? [10, 6] : []); context.strokeRect(x - 4, y - 4, w + 8, h + 8); context.setLineDash([]);
  context.font = "700 22px system-ui, sans-serif"; context.textBaseline = "middle";
  const tagWidth = context.measureText(tag).width + 14, tagX = Math.min(Math.max(0, x - 5), sheet.width - tagWidth), tagY = y - 36 >= 0 ? y - 36 : Math.min(sheet.height - 28, y + h + 8);
  context.fillStyle = look.colour; context.fillRect(tagX, tagY, tagWidth, 28);
  context.fillStyle = "#ffffff"; context.fillText(tag, tagX + 7, tagY + 14);
}

/**
 * The canvas as JPEG bytes. Bytes rather than a base64 text (toDataURL, a third larger, decoded again when the file is
 * zipped) keep a report of thousands of crops smaller in memory, and the browser encodes them without holding up the window.
 */
function jpegBytes(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => { if (blob) blob.arrayBuffer().then(resolve, reject); else reject(new Error("報告裡的截圖沒有做出來，這台電腦的記憶體可能不夠。請關掉其他分頁或程式後，再按一次「下載報告」。")); }, "image/jpeg", JPEG_QUALITY));
}

/** One page at the report's resolution; closing the window (`signal`) stops PDF.js in the middle of the page. */
async function renderPage(pdf: PDFDocumentProxy, pageNumber: number, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  try {
    signal?.throwIfAborted();
    const base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: PAGE_EDGE / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    const task = page.render({ canvas, viewport }), stop = () => task.cancel();
    signal?.addEventListener("abort", stop, { once: true });
    try { await task.promise; } catch (error) { canvas.width = canvas.height = 0; throw error; }
    finally { signal?.removeEventListener("abort", stop); }
    return canvas;
  } finally { page.cleanup(); }
}

/** Pages listed as 第 1、2 頁, at most 40 named. */
const pageNames = (pages: readonly number[]) => `第 ${pages.slice(0, 40).join("、")}${pages.length > 40 ? " 等" : ""} 頁`;

/** One crop of the report: which item, from which drawing and page, into which cell. */
export interface CircuitReportCropTarget {
  sheet: "problems" | "references";
  /** The item's place in its list; its row is one below the header (index + 2). */
  index: number; row: number; column: number;
  side: CircuitReportSide; page: number; box: CircuitCropRect;
  item: CircuitAiReportFindingItem;
}
/**
 * Which crop goes where, for every item of 問題清單 and of 參考（不是錯誤）: grouped by drawing and page (each rendered once,
 * the reference first, page by page), and the cells of items that drawing has no box for.
 */
export function planCircuitReportCrops(data: Pick<CircuitAiReportData, "findingHeader" | "findingItems" | "referenceHeader" | "referenceItems">) {
  const pages = new Map<string, { side: CircuitReportSide; page: number; targets: CircuitReportCropTarget[] }>();
  const noBox: Array<{ sheet: CircuitReportCropTarget["sheet"]; row: number; column: number; text: string }> = [];
  const add = (sheet: CircuitReportCropTarget["sheet"], header: readonly string[], items: readonly CircuitAiReportFindingItem[]) => {
    const columns: Record<CircuitReportSide, number> = { official: header.indexOf("官方版截圖") + 1, working: header.indexOf("自己畫的截圖") + 1 };
    items.forEach((item, index) => {
      for (const side of SIDES) {
        const row = index + 2, column = columns[side], box = side === "official" ? item.finding.officialBox : item.finding.workingBox;
        if (!box) { noBox.push({ sheet, row, column, text: OLD_RENAMED_LINES.test(item.finding.title) ? CIRCUIT_REPORT_OLD_RENAMES : CIRCUIT_REPORT_NO_BOX }); continue; }
        const page = side === "official" ? item.officialPage : item.workingPage, key = `${side}:${page}`;
        const entry = pages.get(key) ?? { side, page, targets: [] };
        entry.targets.push({ sheet, index, row, column, side, page, box, item });
        pages.set(key, entry);
      }
    });
  };
  add("problems", data.findingHeader, data.findingItems);
  add("references", data.referenceHeader, data.referenceItems);
  return { pages: [...pages.values()].sort((left, right) => left.side.localeCompare(right.side) || left.page - right.page), noBox };
}

/**
 * The workbook as bytes. ExcelJS 4.4.0 never settles writeBuffer when its zip step fails (it does not pass JSZip's
 * rejection on; ChatGPT's review, 2026-12-02), which would leave the button on 寫入 Excel… for good. While it writes, a
 * rejection nobody handles that comes from ExcelJS / JSZip or from memory running out ends the wait with a plain error.
 */
export function writeCircuitReportWorkbook(workbook: Workbook, options?: Parameters<Workbook["xlsx"]["writeBuffer"]>[0], signal?: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (then: () => void) => { if (settled) return; settled = true; window.removeEventListener("unhandledrejection", stalled); signal?.removeEventListener("abort", stop); then(); };
    const stalled = (event: PromiseRejectionEvent) => {
      // A plain text reason is read as well; an error by its name, not instanceof, so one made in another realm counts too.
      const reason = event.reason as { name?: unknown; stack?: unknown; message?: unknown } | string | undefined;
      const text = typeof reason === "string" ? reason : `${String(reason?.stack ?? "")} ${String(reason?.message ?? "")}`;
      const writer = /exceljs|jszip|compression|\bzip\b/i.test(text);
      const memory = /allocation|out of memory|array buffer|invalid (?:typed )?array length|invalid string length/i.test(text);
      // Another part of the page failing meanwhile is left alone; only the zip step or memory running out ends the wait.
      if (!writer && !(memory && (typeof reason === "string" || reason?.name === "RangeError"))) return;
      event.preventDefault();
      const message = typeof reason === "string" ? reason : String(reason?.message ?? event.reason);
      finish(() => reject(new Error(`報告沒有寫成 Excel 檔（${message}）。截圖很多時可能是這台電腦的記憶體不夠：請關掉其他分頁或程式後再按一次「下載報告」。`)));
    };
    const stop = () => finish(() => reject(signal!.reason ?? new DOMException("已取消", "AbortError")));
    if (signal?.aborted) { reject(signal.reason ?? new DOMException("已取消", "AbortError")); return; }
    window.addEventListener("unhandledrejection", stalled);
    signal?.addEventListener("abort", stop, { once: true });
    try {
      workbook.xlsx.writeBuffer(options).then(buffer => finish(() => resolve(buffer as ArrayBuffer)), error => finish(() => reject(error)));
    } catch (error) { finish(() => reject(error)); }
  });
}

export interface CircuitReportExportResult {
  fileName: string;
  /** Items of 問題清單 and of 參考（不是錯誤）. */
  findings: number; references: number;
  /** Crops in the file, and crops that could not be drawn (their cells say which page). */
  crops: number; unavailable: number;
}

export async function exportCircuitPdfAiReport({ official, working, pages, userName, note, onProgress, signal }: {
  official: { name: string; pdf: PDFDocumentProxy }; working: { name: string; pdf: PDFDocumentProxy };
  pages: readonly CircuitAiReportPage[]; userName: string; note?: string;
  /** Pages drawn of those holding crops ("crops"), then the file being written ("file"). */
  onProgress?: (done: number, total: number, stage: CircuitReportExportStage) => void; signal?: AbortSignal;
}): Promise<CircuitReportExportResult> {
  if (!pages.some(page => page.report)) throw new Error("還沒有任何比對結果可以放進報告。請先比對，再下載報告。");
  const data = buildCircuitAiReportData({ officialName: official.name, workingName: working.name, pages, generatedBy: userName, generatedAt: new Date().toISOString(), note });
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook(); workbook.creator = "工作平台"; workbook.created = new Date();
  const text = { name: "Calibri", size: 11 };
  const headerStyle = (cell: Cell, fill = HEADER) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } }; cell.font = { ...text, bold: true, color: { argb: "FFFFFFFF" } }; cell.alignment = { vertical: "middle", wrapText: true }; };
  const landscape = (sheet: Worksheet) => { sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } }; };
  const severityFill = (cell: Cell, level: CircuitSeverity) => { const look = CIRCUIT_SEVERITY[level]; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(look.colour) } }; cell.font = { ...text, bold: true, color: { argb: "FFFFFFFF" } }; };

  // The sheets in their order. 總覽 is filled last, when it can say how many crops were drawn.
  const summary = workbook.addWorksheet("總覽");
  const problems = workbook.addWorksheet("問題清單", { views: [{ state: "frozen", ySplit: 1 }] });
  const sheets = workbook.addWorksheet("各頁結果", { views: [{ state: "frozen", ySplit: 1 }] });
  const references = workbook.addWorksheet("參考（不是錯誤）", { views: [{ state: "frozen", ySplit: 1 }] });
  const columns = workbook.addWorksheet("欄位說明");
  const rules = workbook.addWorksheet("檢查規則");

  // 問題清單
  const widths: Record<string, number> = { 嚴重度: 13, 規則: 16, 比對版頁: 8, 官方版頁: 8, 編號: 7, 問題: 40, 位置: 14, 官方版本畫的: 34, 自己畫的: 34, 建議怎麼處理: 36, 官方版截圖: 47, 自己畫的截圖: 47,
    網站上的判定: 14, 網站上的備註: 24, 覆檢結論: 13, 覆檢後嚴重度: 15, 負責人: 12, 期限: 12, 覆檢說明: 30, 覆檢人: 11, 覆檢日期: 12, 比對方式: 13, 圖上位置: 26 };
  problems.columns = data.findingHeader.map(name => ({ width: widths[name] ?? 14 }));
  const header = problems.addRow(data.findingHeader);
  header.height = 34;
  header.eachCell((cell, column) => headerStyle(cell, CIRCUIT_REPORT_COLUMNS[column - 1]?.review ? REVIEW_HEADER : HEADER));
  for (const [index, name] of data.findingHeader.entries()) header.getCell(index + 1).note = CIRCUIT_REPORT_COLUMNS[index]?.meaning ?? name;
  const column = (name: string) => data.findingHeader.indexOf(name) + 1;
  const reviewColumns = CIRCUIT_REPORT_COLUMNS.flatMap((item, index) => item.review ? [index + 1] : []);
  const levelList = `"${CIRCUIT_SEVERITY_ORDER.map(level => CIRCUIT_SEVERITY[level].label).join(",")}"`, verdictList = `"${CIRCUIT_REVIEW_VERDICTS.join(",")}"`;
  for (const [index, values] of data.findingRows.entries()) {
    const item = data.findingItems[index], row = problems.addRow(values);
    row.height = CROP_ROW_HEIGHT;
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

  // 參考（不是錯誤）: the same crops as 問題清單, so renamed nets (N1) and cross-sheet notes (N5) can be seen too.
  references.columns = [9, 9, 7, 18, 50, 40, 40, 50, 47, 47].map(width => ({ width }));
  const referenceHeader = references.addRow(data.referenceHeader);
  referenceHeader.height = 34;
  referenceHeader.eachCell((cell, at) => { headerStyle(cell, REFERENCE_HEADER); cell.note = CIRCUIT_REPORT_REFERENCE_COLUMNS[at - 1]?.meaning ?? String(cell.value ?? ""); });
  for (const [index, values] of data.referenceRows.entries()) {
    const item = data.referenceItems[index], row = references.addRow(values);
    if (item.finding.officialBox || item.finding.workingBox) row.height = CROP_ROW_HEIGHT;
    row.eachCell({ includeEmpty: true }, cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
  }
  if (data.referenceRows.length) references.autoFilter = { from: { row: 1, column: 1 }, to: { row: references.rowCount, column: data.referenceHeader.length } };
  else references.addRow(["沒有參考項目"]);
  landscape(references);
  references.pageSetup.printTitlesRow = "1:1";

  // Crops of only the place of each item, both drawings, for every item of 問題清單 and of 參考（不是錯誤）. Each page is
  // rendered once and released before the next; a page that cannot be drawn is said in its cells and in 總覽.
  const sheetsByName = { problems, references } as const;
  const crops = planCircuitReportCrops(data), plan = crops.pages;
  for (const { sheet, row, column, text: said } of crops.noBox) sheetsByName[sheet].getCell(row, column).value = said;
  const unavailablePages: Record<CircuitReportSide, number[]> = { official: [], working: [] };
  let drawn = 0, unavailable = 0, done = 0;
  onProgress?.(0, plan.length, "crops");
  const canvas = document.createElement("canvas");
  try {
    for (const { side, page, targets } of plan) {
      signal?.throwIfAborted();
      // A page PDF.js cannot draw is said in its cells; closing the window stops the report.
      const rendered = await renderPage(side === "official" ? official.pdf : working.pdf, page, signal).catch(error => { if (signal?.aborted) throw error; return null; });
      let missing = 0;
      try {
        for (const target of targets) {
          signal?.throwIfAborted();
          let bytes: ArrayBuffer | null = null;
          if (rendered) {
            try {
              drawCrop(canvas, rendered, target.box, target.item.severity, `${CIRCUIT_SEVERITY[target.item.severity].symbol}${target.item.finding.id}`, circuitNeedsFix(target.item.severity, target.item.finding) ? "fix" : target.item.finding.decision === "dismissed" ? "seen" : "");
              bytes = await jpegBytes(canvas);
            } catch { bytes = null; }
          }
          const sheet = sheetsByName[target.sheet];
          if (!bytes) { sheet.getCell(target.row, target.column).value = `（${SIDE_NAMES[side]}第 ${page} 頁的截圖畫不出來，這一項請到網站查看）`; missing++; continue; }
          // ExcelJS passes the bytes straight to JSZip, which takes an ArrayBuffer.
          const image = workbook.addImage({ buffer: bytes, extension: "jpeg" });
          sheet.addImage(image, { tl: { col: target.column - 1 + 0.04, row: target.row - 1 + 0.03 }, ext: { width: CROP.width, height: CROP.height }, editAs: "oneCell" });
          drawn++;
        }
      } finally { if (rendered) rendered.width = rendered.height = 0; }
      if (missing) { unavailable += missing; unavailablePages[side].push(page); }
      onProgress?.(++done, plan.length, "crops");
      // Let the window repaint between pages.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } finally { canvas.width = canvas.height = 0; }

  // 總覽
  summary.columns = [{ width: 30 }, { width: 110 }];
  summary.addRow([data.title]); summary.mergeCells("A1:B1");
  summary.getCell("A1").font = { ...text, size: 15, bold: true };
  for (const row of data.summary) summary.addRow(row);
  const unpaired = unpairedCircuitBaselinePages(official.pdf.numPages, pages.map(page => page.officialPage));
  summary.addRow(["官方版沒有配到的頁", unpaired.length ? `${unpaired.length} 頁（第 ${unpaired.slice(0, 60).join("、")}${unpaired.length > 60 ? " 等" : ""} 頁）` : "沒有"]);
  const failedSides = SIDES.filter(side => unavailablePages[side].length).map(side => `${SIDE_NAMES[side]}${pageNames(unavailablePages[side])}`);
  summary.addRow(["截圖", `${drawn} 張：問題清單 ${data.findingItems.length} 項、參考 ${data.referenceItems.length} 項，每一項都截官方版與自己畫的那一塊（那一版沒有可以框的位置時，截圖欄寫明）${unavailable ? `；${unavailable} 張畫不出來（${failedSides.join("，")}），那些項目的截圖欄寫明，請到網站查看` : ""}`]);
  summary.eachRow((row, number) => { if (number === 1) return; row.getCell(1).font = { ...text, bold: true }; row.getCell(2).font = text; row.eachCell(cell => { cell.alignment = { vertical: "top", wrapText: true }; }); });
  summary.addRow([]);
  const legend = summary.addRow(["顏色", "代表什麼"]); legend.eachCell(cell => headerStyle(cell));
  for (const level of CIRCUIT_SEVERITY_ORDER) {
    const look = CIRCUIT_SEVERITY[level], row = summary.addRow([look.label, `${look.meaning} ${look.action}`]);
    severityFill(row.getCell(1), level); row.getCell(2).alignment = { vertical: "top", wrapText: true }; row.getCell(2).font = text;
  }
  landscape(summary);

  // 各頁結果
  const pageWidths = [9, 9, 30, 26, 7, 7, 7, 7, 13, 60, 50, 20, 14, 40, 26, 10, 26, 10];
  sheets.columns = data.pageHeader.map((_, index) => ({ width: pageWidths[index] ?? 14 }));
  sheets.addRow(data.pageHeader).eachCell(cell => headerStyle(cell));
  data.pageRows.forEach((values, index) => {
    const row = sheets.addRow(values), level = data.pageLevels[index], outcome = data.pageOutcomes[index];
    row.eachCell({ includeEmpty: true }, cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    if (level) severityFill(row.getCell(3), data.pageFix[index] ? "critical" : level);
    else if (outcome === "failed") { row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDE68A" } }; row.getCell(3).font = { ...text, bold: true }; }
    else if (outcome === "unverified") row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    else if (outcome === "pending" || outcome === "unmatched") row.getCell(3).font = { ...text, color: { argb: "FF6B7280" } };
  });
  sheets.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheets.rowCount), column: data.pageHeader.length } };
  landscape(sheets); sheets.pageSetup.printTitlesRow = "1:1";

  // 欄位說明
  columns.columns = [{ width: 18 }, { width: 22 }, { width: 100 }];
  columns.addRow(["工作表", "欄位", "意思"]).eachCell(cell => headerStyle(cell));
  for (const values of data.columnRows) {
    const row = columns.addRow(values);
    row.eachCell(cell => { cell.font = text; cell.alignment = { vertical: "top", wrapText: true }; });
    if (values[1].includes("覆檢")) row.getCell(2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: YELLOW } };
  }

  // 檢查規則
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
  onProgress?.(plan.length, plan.length, "file");
  const buffer = await writeCircuitReportWorkbook(workbook, undefined, signal), blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  signal?.throwIfAborted();
  const stamp = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).replace(/-/g, "");
  const fileName = `${working.name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) || "線路圖"}-比對報告-${stamp}.xlsx`;
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName, findings: data.findingItems.length, references: data.referenceItems.length, crops: drawn, unavailable };
}
