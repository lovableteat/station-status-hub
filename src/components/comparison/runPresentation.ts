import type { ComparisonResult, InputFile, RunSource } from "./types";

export const latestChartTabs = ["power", "i2c"];

export function selectedNetlistFolder(files: InputFile[], useDsn = false) {
  const netlist = !useDsn && files.find(file => /pstxnet[^/]*\.dat$/i.test(file.path.split("/").at(-1) ?? ""))?.path;
  const path = netlist || files.find(file => /\.dsn$/i.test(file.path))?.path;
  if (!path) return "";
  return path.slice(0, Math.max(0, path.lastIndexOf("/"))) || ".";
}

export function dsnScopeNotice(result: ComparisonResult) {
  return result.scope?.kind === "dsn" ? result.inputIssues[0][1] + " 補上兩版的 Netlist 三份再比一次，就會完整檢查。" : "";
}

/** Why a side has no annotated schematic, in the words the bridge wrote; the old general hint when no reason was kept. */
export function annotationFailure(warnings: readonly string[], side: "A" | "B") {
  return warnings.find(message => message.startsWith(`${side} 版電路圖 PDF（`) && message.includes("無法標註")) ?? "";
}

export function annotationFailureNotice(warnings: readonly string[], side: "A" | "B") {
  const reason = annotationFailure(warnings, side);
  return reason ? `這次沒有產生 ${side} 版的框選標註檔。${reason}` : `這次未能產生 ${side} 版的框選標註檔。請查看下方的解析與輸出提示。`;
}

const DSN_PROPERTY_TITLE = /^.+? 的零件屬性有變更：(.+)$/;

/** How many parts each property changed on, in a DSN run (most first), from the rule's own titles. */
export function dsnPropertyBreakdown(rows: readonly { rule: string; title: string }[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const names = row.rule === "DSN_PROP_CHANGED" ? DSN_PROPERTY_TITLE.exec(row.title)?.[1] : undefined;
    for (const name of names?.split("、") ?? []) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}

export function changedRunSources(previous?: Pick<RunSource, "a" | "b">, current?: Pick<RunSource, "a" | "b">) {
  return (["a", "b"] as const).flatMap(side => {
    const was = previous?.[side], now = current?.[side];
    return was && now && was !== "." && now !== "." && was !== now
      ? [`${side.toUpperCase()} 版這個標籤上次用的是另一個資料夾（${was}），這次是 ${now}。不同板子建議用不同的版本名稱。`]
      : [];
  });
}

/** Desktop autocheck/ui_results.py render(): the caption under the severity / status pills, word for word. */
export const FINDING_TAG_GUIDE = "標籤：【請修改】證據充分，要改線路或文件；【請確認】工具無法判定，請 RD 看一下；【備查】看過就好，不必回覆。"
  + "嚴重度是風險高低，標籤是要不要動作，兩者分開看。提示 (INFO) 不等於沒問題。";

const SEVERITY_SHORT: [string, string][] = [["ERROR", "錯誤"], ["WARN", "警告"], ["INFO", "提示"]];
const STATUS_SHORT: [string, string][] = [["NEW", "新增"], ["CHANGE", "改版差異"], ["EXISTING", "舊版就有"]];

/** Desktop ui_results.render() when the pills leave no row: only the classes that have findings, in desktop order. */
export function findingFilterEmptyText(total: number, severity: ReadonlyMap<string, number>, status: ReadonlyMap<string, number>) {
  if (!total) return "這次沒有任何檢查結果。";
  const list = (pairs: [string, string][], counts: ReadonlyMap<string, number>) =>
    pairs.filter(([key]) => counts.get(key)).map(([key, short]) => `${short} ${counts.get(key)}`).join("、");
  return `目前的篩選沒有結果。全部共 ${total} 筆：${list(SEVERITY_SHORT, severity)}；${list(STATUS_SHORT, status)}。請點上面的按鈕把它們加進來。`;
}

/** Desktop autocheck/ui_nav.py run_source(): the same line on both drawing pages. The website has no local folder, so
 * it fills the folder the upload had (relative path) or, for files picked one by one, the netlist's file name. */
export function diagramSourceLabel(result: ComparisonResult) {
  if (!result.source) return "來源資料夾：沒有紀錄 (2026-12-03 以前產生的圖；標籤相同的不同板子會互相覆蓋，重跑一次就會記錄)";
  const label = (key: "a" | "b") => {
    const folder = result.source?.[key];
    if (folder && folder !== ".") return folder;
    if (folder !== ".") return "";
    const netlist = result.meta[key].sources.find(file => file.role === (result.scope?.kind === "dsn" ? "dsn" : "pstxnet"))?.path
      ?? result.meta[key].sources.find(file => file.role === "dsn")?.path;
    return typeof netlist === "string" ? netlist : "";
  };
  const a = result.mode === "single" ? "" : label("a"), b = label("b");
  return "來源資料夾：" + (a ? `A = ${a}\u3000B = ${b}` : b || "(未知)");
}

/** Desktop ui_nav.single_board_panel(): success line, summary line, input issues and warnings of the run, one block. */
export function singleRunMessages(result: ComparisonResult) {
  const label = result.meta.b.label;
  const names = result.artifacts.map(file => file.name).sort().join(", ");
  return {
    ok: `${label} 的圖已產生：單板_${label}\u3000(${names})`,
    summary: singleDrawingSummary(result),
    issues: result.inputIssues,
    /** The website's Chinese reading of the engine's "no BOM" issue, shown under the issue itself. */
    bomNotice: singleBomNotice(result.inputIssues),
    warnings: result.warnings,
  };
}

/** Chinese font of the PDF report and the annotated index, as the bridge reported it. */
export function pdfFontNotice(result: Pick<ComparisonResult, "pdfWording" | "pdfFont">) {
  if (result.pdfFont === "none" || result.pdfWording === "no-cjk") {
    return { kind: "notice", text: "這次處理環境沒有可用的中文字型（內嵌字型與後備字型都無法使用），PDF 報告與標註索引的說明改用工具原文，其中的中文字會顯示成「?」。網站結果和 Excel 仍使用中文說明。" };
  }
  if (result.pdfWording !== "zh") return undefined;
  if (result.pdfFont === "cid") {
    return { kind: "notice", text: "PDF 報告與標註索引的中文使用後備字型，字型沒有內嵌在 PDF 裡；少數閱讀器若所在電腦沒有中文字型，可能無法顯示中文。" };
  }
  if (result.pdfFont === "embedded") return { kind: "help", text: "PDF 報告與標註索引的中文字型已內嵌在 PDF 裡。" };
  return undefined;
}

export function singleDrawingSummary(result: ComparisonResult) {
  const { rails, rows } = result.powerTree;
  const railCount = rails && typeof rails === "object" ? Object.keys(rails).length : 0;
  const converters = Array.isArray(rows) ? rows.length : 0;
  const buses = Array.isArray(result.i2cMap.buses) ? result.i2cMap.buses.length : 0;
  const power = railCount || converters ? `power tree ${railCount} 個 rail / ${converters} 個轉換器` : "power tree 沒有可畫的 rail (圖會是空的)";
  const i2c = buses ? `I2C bus ${buses} 條` : "沒有 I2C bus (I2C map 頁只會有說明文字)";
  const time = result.meta.generated.match(/\d\d:\d\d:\d\d/)?.[0];
  return `${result.meta.b.label} 畫完了${time ? ` (${time})` : ""}：${power}；${i2c}。`;
}

export function singleBomNotice(issues: ComparisonResult["inputIssues"]) {
  const message = issues.find(([, issue]) => issue.includes(": no BOM found."))?.[1];
  if (message?.includes("every part treated as stuffed")) return "沒有 BOM，每顆零件都當成上件。";
  if (message?.includes("DNP taken from the DSN only")) return "沒有 BOM，DNP 依 DSN 的 NI 標記判定。";
  return "";
}

export function omitsUnavailableDrawing(result: ComparisonResult, key: string) {
  if (/^circuit_preview_[ab]$/.test(key)) return true;
  if (result.scope?.kind === "dsn" && /^(?:caps|todo|domains|circuit_[ab]|i2c_html(?:_a)?)$/.test(key)) return true;
  if (!result.source) return false;
  if (/^(?:i2c_csv|i2c_block_html(?:_a)?|i2c_drawio_[ab])$/.test(key)) {
    const map = key.endsWith("_a") ? result.i2cMapA : result.i2cMap;
    return !Array.isArray(map.buses) || !map.buses.length;
  }
  if (/^(?:ptree_html(?:_a)?|power_drawio_[ab])$/.test(key)) {
    return !Array.isArray((key.endsWith("_a") ? result.powerTreeA : result.powerTree).edges);
  }
  return false;
}

export type RunProgress = string | {
  message: string; step: number; percent: number;
  sides?: { label: string; page: number; pages: number; phase: string }[];
};

type SummaryResult = ComparisonResult & {
  engine051?: { inputNotes?: { lines?: string[]; alerts?: string[]; skuAlert?: string | boolean } };
};

/** What the install state of a compare rests on, one warning each (input_notes.boxes of engine 0.5.4, which joins them into
 * skuAlert). A result of engine 0.5.1 knows one sentence about an unspecified SKU. */
export function installAlerts(result: SummaryResult): string[] {
  const notes = result.engine051?.inputNotes;
  const joined = typeof notes?.skuAlert === "string" ? notes.skuAlert : "";
  const own = notes?.alerts ?? [];
  return !joined ? [] : own.length && own.join("；") === joined ? own : [joined];
}

export function inputSummary(result: SummaryResult) {
  const notes = result.engine051?.inputNotes;
  const own = notes?.alerts ?? [];
  const alerts = [...own, ...result.warnings];
  // skuAlert repeats warnings that are already listed one by one; only a sentence of its own is added.
  const sku: unknown = notes?.skuAlert;
  if (typeof sku === "string" ? sku && sku !== own.join("；") : sku) alerts.push(typeof sku === "string" ? sku : "請核對 SKU 組態與上件狀態。");
  // The engine's lines begin with its own warnings: here each is said once, as a warning.
  const lines = (notes?.lines ?? []).filter(line => !alerts.includes(line));
  for (const [level, message] of result.inputIssues) (level === "INFO" ? lines : alerts).push(message);
  for (const side of result.mode === "single" ? ["b"] as const : ["a", "b"] as const) {
    const { label, sources } = result.meta[side];
    const files = (sources ?? []).map(source => String(source.path || source.file || source.name || "").replaceAll("\\", "/").split("/").pop()).filter(Boolean);
    lines.push((result.mode === "single" ? "單板" : side.toUpperCase()) + " · " + label + "　" + (files.join("、") || "沒有記錄輸入檔名"));
  }
  const said = new Set(alerts);
  return { lines: [...new Set(lines)].filter(line => !said.has(line)), alerts: [...said] };
}
