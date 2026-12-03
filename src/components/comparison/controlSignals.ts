import type { ControlSignalResult, ControlSignalRow, ControlSignalView } from "./types";

/** 控制訊號 PU／PD 審查 (AutoCheck 2026-12-02): the four lists of the desktop page, in its order. */
export const CONTROL_VIEWS: { key: ControlSignalView; label: string; title: string }[] = [
  { key: "warn", label: "待確認", title: "訊號經 connector 出板，而本板沒有上件的上下拉：請人確認的候選" },
  { key: "unknown", label: "無法判定", title: "網路上有工具讀不懂的零件，不能確認有沒有上下拉" },
  { key: "gpio", label: "GPIO", title: "名稱含 GPIO 的訊號全部列出現況，不出 WARN" },
  { key: "all", label: "全部", title: "每個命中控制字樣的訊號一列" },
];

/** Column names are the engine's (autocheck/ui_ctrl_pull.py); the page only fixes their order. */
export const CONTROL_COLUMNS: Record<ControlSignalView, string[]> = {
  warn: ["#", "Net", "本板上下拉", "出板位置", "IC 連接端點", "頁", "請確認", "備註"],
  unknown: ["Net", "原因", "有畫未上件", "出板位置", "IC 連接端點", "頁"],
  gpio: ["Net", "狀態", "電位", "上件上拉", "上件下拉", "有畫未上件", "出板位置", "IC 連接端點", "已列待確認", "node 內 net", "頁"],
  all: ["Net", "狀態", "分級", "電位", "上件上拉", "上件下拉", "有畫未上件", "出板位置", "IC 連接端點", "備註", "頁"],
};

export const CONTROL_VIEW_NOTES: Record<ControlSignalView, string> = {
  warn: "第一欄的編號 = 標註線路圖上框旁的 #n，有編號的列「頁」是標註線路圖 PDF 的頁碼（沒有編號 = 已由 open-drain 規則涵蓋，或沒有線路圖 PDF）。IC 連接端點：工具不知道哪一支是驅動、哪一支是接收。",
  unknown: "網路上有工具讀不懂的零件（阻值寫法、電阻陣列等），不能確認有沒有上下拉；不算「沒有」，請人工看。",
  gpio: "名稱含 GPIO 的訊號全部列出現況，不出 WARN（等 GPIO table 才能分級）。「已列待確認」= 同時命中控制字樣且在待確認清單裡。",
  all: "每個命中控制字樣的訊號一列：PU／PD／DIVIDER／NONE／無法判定由上件電阻網路決定，不判斷該拉高或拉低。",
};

export const CONTROL_EMPTY: Record<ControlSignalView, string> = {
  warn: "沒有「出板且本板沒有上件上下拉」的控制訊號",
  unknown: "沒有無法判定的訊號",
  gpio: "這塊板沒有名稱含 GPIO 的訊號",
  all: "沒有命中控制字樣的訊號",
};
export const CONTROL_FILTERED_EMPTY = "目前篩選條件沒有符合的控制訊號";

export const CONTROL_STATES = ["NONE", "無法判定", "DIVIDER", "PU", "PD"] as const;
export const CONTROL_STATUS_LABELS: Record<string, string> = Object.assign(Object.create(null), { NEW: "新增問題", EXISTING: "既有問題", 單板: "單板" });

export interface ControlFilters { view: ControlSignalView; query: string; state: string; status: string }
export const controlFilterKeys = { view: "ctrlView", query: "ctrlSearch", state: "ctrlState", status: "ctrlStatus" } as const;

export function readControlFilters(search: string): ControlFilters {
  const params = new URLSearchParams(search);
  const view = params.get(controlFilterKeys.view) ?? "warn";
  const state = params.get(controlFilterKeys.state) ?? "all";
  const status = params.get(controlFilterKeys.status) ?? "all";
  return {
    view: CONTROL_VIEWS.some(item => item.key === view) ? view as ControlSignalView : "warn",
    query: (params.get(controlFilterKeys.query) ?? "").slice(0, 200),
    state: (CONTROL_STATES as readonly string[]).includes(state) ? state : "all",
    status: status === "NEW" || status === "EXISTING" ? status : "all",
  };
}

function cell(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

/** 狀態 reads "NONE" or "NONE (經 FET 開關)"; the filter matches the class in front. */
export function controlState(row: ControlSignalRow): string {
  return cell(row["狀態"]).split(" (")[0];
}

/** 上下拉狀態 exists on the GPIO and 全部 lists only; 版本狀態 only when the rows come from an A／B comparison. */
export function controlFilterFields(view: ControlSignalView, single: boolean): { state: boolean; status: boolean } {
  return { state: view === "gpio" || view === "all", status: !single && (view === "warn" || view === "all") };
}

export function filterControlRows(rows: ControlSignalRow[], filters: ControlFilters, single: boolean): ControlSignalRow[] {
  const fields = controlFilterFields(filters.view, single);
  const query = filters.query.trim().toLocaleLowerCase();
  return rows.filter(row => {
    if (fields.state && filters.state !== "all" && controlState(row) !== filters.state) return false;
    if (fields.status && filters.status !== "all" && cell(row._status) !== filters.status) return false;
    return !query || Object.entries(row).some(([key, value]) => key !== "_status" && cell(value).toLocaleLowerCase().includes(query));
  });
}

function count(coverage: Record<string, unknown>, key: string): number {
  const value = coverage[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** The four counts above the lists, as on the desktop page. */
export function controlCounts(data: ControlSignalResult): { checked: number; warn: number; unknown: number; gpio: number; all: number } {
  return { checked: count(data.coverage, "hit_nodes"), warn: data.tables.warn.length, unknown: data.tables.unknown.length, gpio: data.tables.gpio.length, all: data.tables.all.length };
}

/** One line of how the checked signals were classified and which connectors the engine recognised. */
export function controlBreakdown(coverage: Record<string, unknown>): string {
  const connectors = coverage.connectors && typeof coverage.connectors === "object" && !Array.isArray(coverage.connectors)
    ? Object.entries(coverage.connectors as Record<string, unknown>).map(([prefix, total]) => `${prefix} x${cell(total)}`).join("、") : "";
  return `PU ${count(coverage, "PU")}／PD ${count(coverage, "PD")}／DIVIDER ${count(coverage, "DIVIDER")}／NONE ${count(coverage, "NONE")}／無法判定 ${count(coverage, "無法判定")}`
    + ` ｜ NONE 分級：出板 N1 ${count(coverage, "N1")}、板內有 IC 端點 N2 ${count(coverage, "N2")}、沒有端點 N3 ${count(coverage, "N3")}`
    + ` ｜ 本次認到的 connector：${connectors || "（無）"}`;
}

/** Names the engine listed but did not classify (shown under the lists, as at the end of the Excel sheet). */
export function controlLeftOut(coverage: Record<string, unknown>): { near: string[]; rails: string[] } {
  const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return { near: list(coverage.near_miss), rails: list(coverage.rail_hits) };
}

/** Why a single-board result with waiting rows has no annotated schematic (the desktop page's wording). */
export function missingSchematicNote(data: ControlSignalResult, hasAnnotated: boolean): string {
  if (!data.single || hasAnnotated || !data.tables.warn.length) return "";
  return `沒有標註線路圖：${data.hasPdf ? "待確認的列都已由 open-drain 規則涵蓋，或標註失敗（見解析與輸出提示）。" : "這次沒有放線路圖 PDF；把 PDF 一起放進單板資料再檢查，就會另出只框待確認訊號的線路圖。"}`;
}

/** Parts on an I²C bus the address library cannot decode yet (the desktop 位址庫 page, section 1). */
export function missingAddressParts(i2cMap: Record<string, unknown> | undefined): { refdes: string; symbol: string; bom: string; strap: string; reason: string }[] {
  const devices = i2cMap?.devices;
  if (!devices || typeof devices !== "object" || Array.isArray(devices)) return [];
  const rows = [];
  for (const [refdes, value] of Object.entries(devices as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const device = value as Record<string, unknown>;
    const reason = cell(device.addr_note);
    if (reason !== "庫裡還沒有位址表" && reason !== "料號不在 I2C 庫") continue;
    rows.push({ refdes, symbol: cell(device.symbol), bom: cell(device.bom), strap: Array.isArray(device.pin_states) ? device.pin_states.map(cell).join(" ") : cell(device.states), reason });
  }
  return rows.sort((a, b) => a.refdes.localeCompare(b.refdes, "en", { numeric: true }));
}
