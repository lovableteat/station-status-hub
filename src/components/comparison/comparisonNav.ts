import { Activity, BookOpen, ClipboardCheck, GitCompareArrows, ListX, Network, PackageSearch, PenTool, TableProperties, ToggleRight, Waypoints } from "lucide-react";
import type { ComparisonTab } from "./filters";

/** Each page: name, short name for the slim rail, icon, and what the page is for (shown on hover). */
export const pages = {
  compare: ["比對檢查", "比對", GitCompareArrows, "選兩版的檔案、開始比對，完成後在這裡看總覽"],
  review: ["審查追蹤", "審查", ClipboardCheck, "逐筆看比對找到的問題，對照線路圖並填回覆"],
  bom: ["BOM 對照", "BOM", PackageSearch, "逐顆零件對照兩版 BOM 的料號與規格"],
  nobom: ["兩版 BOM 都沒有", "無 BOM", ListX, "線路圖上有、但兩版 BOM 都沒列的零件"],
  power: ["Power Tree", "Power", Network, "電源從哪裡來、供給哪些零件的樹狀圖"],
  i2c: ["I²C Map", "I²C", Waypoints, "每條 I²C 匯流排接了哪些裝置與位址"],
  control: ["控制訊號", "控制", Activity, "PRSNT、EN、RST 這類控制訊號有沒有上件的上下拉"],
  rules: ["Rule pool", "規則", ToggleRight, "決定哪些檢查規則的結果要列入審查"],
  library: ["I²C 位址庫", "位址庫", BookOpen, "各顆 IC 的 I²C 位址表，缺的可以從規格書補"],
  coupon: ["COUPON_NETLIST", "Coupon", TableProperties, "把阻抗測試線的線名自動填進疊構 Excel"],
  diagram: ["圖表編輯器", "圖表", PenTool, "用 draw.io 畫或修改方塊圖"],
} as const satisfies Record<ComparisonTab, readonly [string, string, typeof Activity, string]>;

/** Pages that only show something after a comparison has finished. */
export const needsRun: ReadonlySet<ComparisonTab> = new Set<ComparisonTab>(["review", "bom", "nobom", "power", "i2c", "control"]);

/** The three chart pages can also start from one board, without an A／B comparison. */
const singleBoardStart: Partial<Record<ComparisonTab, string>> = { power: "只畫單板圖", i2c: "只畫單板圖", control: "開始單板檢查" };

/** The navigation hover text: page name, its purpose, the count and, before any result exists, what is still needed. */
export function navTitle(id: ComparisonTab, amount: number | undefined, hasResult: boolean) {
  const [name, , , purpose] = pages[id];
  return `${name}：${purpose}${amount === undefined ? "" : ` · ${amount} 筆`}${!hasResult && needsRun.has(id) ? `（要先完成一次比對${singleBoardStart[id] ? `，或在這頁按「${singleBoardStart[id]}」` : ""}）` : ""}`;
}

export const groups: [string, ComparisonTab[]][] = [
  ["比對流程", ["compare", "review"]],
  ["查料", ["bom", "nobom"]],
  ["線路圖表", ["power", "i2c", "control"]],
  ["規則與資料庫", ["rules", "library"]],
  ["工具", ["coupon", "diagram"]],
];
