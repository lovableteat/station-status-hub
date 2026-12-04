import type { ComparisonResult, ControlSignalResult, ControlSignalRow, ControlSignalView, EngineCheck, MissingAddressPart } from "./types";

// Also shown before the first run. A parity test compares this text to ui_ctrl_pull.INTRO.
export const CONTROL_INTRO = "列出 net 名像控制訊號 (PRSNT、EN、RST、PG、ALERT、INT ... ) 的訊號在這塊板子上有沒有上件的上下拉。"
  + "「待確認」= 訊號經 connector 出板而本板沒有上件的上下拉：是請人確認的候選，不是判定設計錯誤。"
  + "對接板、模組或 IC 內建的上下拉，以及各電源狀態下是否有效，工具看不到。";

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
  warn: "第一欄是標註線路圖的項次。有定位時，「頁」顯示 PDF 的實體頁碼。沒有編號可能是已由其他規則報告、沒有線路圖 PDF，或沒有定位到這條訊號。IC 連接端點只列出相連的腳位，驅動端與接收端需自行確認。",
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

export function missingControlNote(check?: EngineCheck): string {
  if (!check) return "這份結果沒有記錄控制訊號的計算狀態，無法確認當時是否執行。";
  if (check.status === "skipped") return "這次沒有 Netlist，控制訊號沒有檢查。補上兩版的 Netlist 三份再比一次。";
  if (check.status === "disabled") return "規則設定把 CTRL_PULL 關掉了。請在設定中啟用這條規則，再執行檢查。";
  if (check.status === "failed") return `這次計算失敗：${check.reason}`;
  return "這次已執行 CTRL_PULL，結果中沒有控制訊號表。";
}

export function incompleteGpioList(data: ControlSignalResult): boolean {
  return !(data.gpioComplete ?? data.single);
}

export function controlEmptyText(data: ControlSignalResult, view: ControlSignalView): string {
  if (view === "gpio") {
    if (data.listTokensEmpty ?? (data.listTokens.length === 0)) return "規則設定沒有列出要辨識的 GPIO 字樣（list_tokens）。";
    if (incompleteGpioList(data)) return "這份結果沒有保存完整的 GPIO 清單。";
  }
  return CONTROL_EMPTY[view];
}

interface MissingAddressSummary {
  rows: MissingAddressPart[];
  count: number | null;
  message: string;
  missingBusOrder?: boolean;
}
export function missingAddressSummary(result?: Partial<Pick<ComparisonResult, "engineNotes" | "i2cMap" | "i2cMissing">>): MissingAddressSummary {
  const unavailable = (message: string) => ({ rows: [] as MissingAddressPart[], count: null, message });
  if (!result) return unavailable("請先執行比對或單板檢查，這裡會列出缺位址表的料。");
  const check = result.engineNotes?.i2c;
  if (check?.status === "skipped") return unavailable("這次沒有 Netlist，I²C 沒有檢查。");
  if (check?.status === "disabled") return unavailable("規則設定把 I²C 檢查關掉了。");
  if (check?.status === "failed") return unavailable(`I²C 這次計算失敗：${check.reason}`);
  const buses = result.i2cMap?.buses;
  const details = result.i2cMissing === undefined ? legacyMissingParts(result.i2cMap) : { rows: result.i2cMissing, incomplete: false };
  const { rows, incomplete } = details;
  const count = new Set(rows.map(row => row.refdes)).size;
  const insufficient = "這份舊結果的裝置資料不足，無法確認每顆料的位址表。";
  if (result.i2cMissing === undefined && !Array.isArray(buses)) {
    if (!result.i2cMap?.devices) return unavailable("這份結果沒有保存 I²C bus 的計算紀錄。");
    return { rows, count: count || null, missingBusOrder: true,
      message: "這份舊結果沒有保存 bus 順序。這裡依已保存的裝置列出。" + (incomplete ? insufficient : "") };
  }
  if (incomplete) return { rows, count: count || null, message: insufficient };
  if (!rows.length && !Array.isArray(buses)) return unavailable("這份結果沒有保存 I²C bus 的計算紀錄。");
  return { rows, count, message: rows.length ? "" : Array.isArray(buses) && buses.length
    ? "依這次檢查的缺料規則，沒有列出缺位址表的料。" : "這次檢查沒有找到 I²C bus。" };
}

function legacyMissingParts(map?: Record<string, unknown>) {
  const rows: MissingAddressPart[] = [];
  const devices = map?.devices && typeof map.devices === "object" && !Array.isArray(map.devices)
    ? map.devices as Record<string, Record<string, unknown> | undefined> : {};
  let incomplete = false;
  function inspect(bus: string, refdes: string) {
    const device = devices[refdes];
    if (!device || typeof device.addr_note !== "string") { incomplete = true; return; }
    const reason = device.addr_note;
    if (reason !== "庫裡還沒有位址表" && reason !== "料號不在 I2C 庫") return;
    rows.push({ bus, refdes, symbol: cell(device.symbol), bom: cell(device.bom),
      states: Array.isArray(device.pin_states) ? device.pin_states.map(cell).join(" ") : cell(device.states), note: reason });
  }
  if (Array.isArray(map?.buses)) {
    for (const bus of map.buses) {
      if (!Array.isArray(bus?.devices) || !bus.devices.length) { incomplete = true; continue; }
      for (const ref of bus.devices) inspect(cell(bus.bid), ref);
    }
  } else {
    for (const ref of Object.keys(devices).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) inspect("", ref);
  }
  return { rows, incomplete };
}

export function missingAddressParts(i2cMap: Record<string, unknown> | undefined, projected?: MissingAddressPart[]): MissingAddressPart[] {
  return projected ?? legacyMissingParts(i2cMap).rows;
}
