import { Activity, BookOpen, ClipboardCheck, GitCompareArrows, ListX, Network, PackageSearch, PenTool, TableProperties, ToggleRight, Waypoints } from "lucide-react";
import type { ComparisonTab } from "./filters";

export const pages = {
  compare: ["比對檢查", "比對", GitCompareArrows],
  review: ["審查追蹤", "審查", ClipboardCheck],
  bom: ["BOM 對照", "BOM", PackageSearch],
  nobom: ["兩版 BOM 都沒有", "無 BOM", ListX],
  power: ["Power Tree", "Power", Network],
  i2c: ["I²C Map", "I²C", Waypoints],
  control: ["控制訊號", "控制", Activity],
  rules: ["Rule pool", "規則", ToggleRight],
  library: ["I²C 位址庫", "位址庫", BookOpen],
  coupon: ["COUPON_NETLIST", "Coupon", TableProperties],
  diagram: ["圖表編輯器", "圖表", PenTool],
} as const satisfies Record<ComparisonTab, readonly [string, string, typeof Activity]>;

export const groups: [string, ComparisonTab[]][] = [
  ["比對流程", ["compare", "review"]],
  ["查料", ["bom", "nobom"]],
  ["線路圖表", ["power", "i2c", "control"]],
  ["規則與資料庫", ["rules", "library"]],
  ["工具", ["coupon", "diagram"]],
];
