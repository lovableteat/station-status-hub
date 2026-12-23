/**
 * Hover explanations (title) for the comparison workspace. Each one says what the control does, what a field is for or
 * why it cannot be used right now — never the control's own name again. Page purposes live in comparisonNav.ts.
 */
import type { InputRole } from "./types";

/** The empty file-table row says what that file is for, instead of two dashes. */
export const ROLE_PURPOSE: Record<InputRole, string> = {
  pstxnet: "每條線接到哪些零件腳位",
  pstxprt: "每顆零件用哪個 symbol 與料",
  pstchip: "每種 symbol 的腳位定義",
  bom: "核對料號、上件與替代料；不放就不檢查 BOM",
  dsn: "報表多頁名與修改紀錄；沒有 Netlist 時可只用它比零件",
  pdf: "產生標註線路圖，審查時直接在圖上看位置",
  i2c_declared: "I²C 架構圖的對照表，用來核對線路有沒有照圖接",
};

/** 選用設定: what each optional file does and when it is needed. */
export const OPTIONAL_PURPOSE: Record<string, string> = {
  railMap: "指定各條 net 的電壓（net、voltage 兩欄），讓電容耐壓檢查算得出來；出現「電容未判定（缺電壓）」時才需要",
  railDomain: "上一次比對產出的電源域表（rail_domain CSV），負責人確認後放回來，標成已確認的列會列為 WARN；只在 A／B 比對使用，第一次比對不用放",
  i2cDeclared: "指定 I²C 架構圖對照表，取代 B 版資料夾裡的 i2c_map_declared CSV；資料夾裡沒有或要換一份時才需要",
  powerLibrary: "Power Tree 用來認電源零件的資料庫；要用自己的庫取代內建庫時才放",
  config: "桌面版 AutoCheck 的規則設定檔，套用在這次比對與 Rule pool；沒有特別設定時不用放",
};

export const DISPOSITION_HINTS: Record<string, string> = {
  修改: "下一版要改線路或用料",
  刻意設計: "工具抓到的差異是故意這樣設計，不用改",
  誤報: "工具判斷錯了，實際沒有問題",
  待討論: "還沒有結論，要再和相關的人確認",
  "N/A": "這一筆不適用，不需要處理",
};
/** One line naming every disposition, for the 處置 dropdowns. */
export const dispositionHint = (blank: string) =>
  `選這一筆的處理結論：${Object.entries(DISPOSITION_HINTS).map(([name, text]) => `${name}＝${text}`).join("；")}；${blank}`;

export const RUN_PICKER_EMPTY = "這個瀏覽器還沒有存過比對結果；完成一次比對後會自動存在這裡";
export const runPickerHint = (count: number, current?: string) =>
  `開啟之前存在這個瀏覽器的比對結果（共 ${count} 份）${current ? `。目前開著：${current}` : ""}`;
export const PROFILE_HINT = "這次比對套用的規則設定組。點一下到 Rule pool 調整哪些規則要列入審查";
export const OPTIONS_LINE_HINT = "這三類結果要不要列入審查，在 Rule pool 的比對選項調整";
export const TO_COMPARE_HINT = "到比對檢查選檔並開始比對";
export const EXPORT_HINT = "下載 Excel 追蹤表、PDF 報告、標註線路圖或備份";
export const EXPORT_DISABLED = "完成比對後才能匯出報表與備份";
export const BACKUP_HINT = "可在另一台電腦用「匯入備份」完整還原這份比對與回覆";
export const MORE_HINT = "使用說明、匯入備份、引擎版本與處理位置";

/** What each downloadable report holds and who reads it. */
export const EXPORT_ITEM_HINTS: Record<string, string> = {
  xlsx: "全部審查列加上目前已存的回覆，給負責人逐筆追蹤與回填；目前設定不列入的列會留著，嚴重度寫「不適用」",
  ctrl_pull: "控制訊號上下拉的檢查表：全部訊號一張、待確認一張",
  pdf: "這次比對的摘要報告，可直接寄給相關的人看",
  schematic: "B 版線路圖 PDF，問題位置已框起來並寫上編號",
  schematic_a: "A 版線路圖 PDF，問題位置已框起來並寫上編號",
  bom: "兩版 BOM 逐顆對照：摘要、異常零件、全部零件、兩版都沒有、BOM 原文",
};

/** What each file in 報表與完整資料 is for, by the name the engine gives it; the first match wins. */
const REPORT_PURPOSES: [RegExp, string][] = [
  [/^AutoCheck_tracker_.*\.xlsx$/i, "Excel 追蹤表：全部審查列，給負責人逐筆回覆與追蹤"],
  [/\.annotations\.json$/i, "標註線路圖的框線位置，網站定位用，一般不用下載"],
  [/^AutoCheck_.*_schematic_.*\.pdf$/i, "標註線路圖：問題位置已框起來並寫上編號"],
  [/^AutoCheck_.*\.pdf$/i, "PDF 報告：這次比對的摘要，可直接寄給相關的人看"],
  [/ctrl_pull.*\.xlsx$/i, "控制訊號上下拉的檢查表"],
  [/^bom_compare_.*\.json$/i, "BOM 對照頁用的資料，給網站讀"],
  [/^cap_table_.*\.csv$/i, "電容耐壓表：每顆電容的額定電壓與接到的電壓"],
  [/^circuit_.*\.txt$/i, "這一版線路的文字版，可用文字比對工具看兩版差在哪"],
  [/^findings_.*\.json$/i, "全部檢查結果的原始資料，給程式讀"],
  [/^i2c_block_.*\.drawio$/i, "I²C 方塊圖圖稿，可在「圖表」頁或 draw.io 修改"],
  [/^i2c_block_.*\.html$/i, "I²C 方塊圖（陽春版），用瀏覽器直接開"],
  [/^i2c_map_.*\.csv$/i, "I²C 位址表：每條 bus 上的裝置與位址"],
  [/^i2c_map_.*\.html$/i, "I²C Map，用瀏覽器直接開"],
  [/^power_tree_.*\.drawio$/i, "Power Tree 圖稿，可在「圖表」頁或 draw.io 修改"],
  [/^power_tree_.*\.html$/i, "Power Tree，用瀏覽器直接開"],
  [/^rail_domain_.*\.csv$/i, "電源域表：負責人確認後，下次比對放回「電源域 CSV」"],
  [/^rail_map_todo\.csv$/i, "電壓推不出來的 net：填上電壓後，下次比對放回「Net 電壓對照 CSV」"],
  [/^volt_source_.*\.csv$/i, "電壓來源表：每條 net 的電壓從哪裡得來，或為什麼不知道"],
  [/^source\.json$/i, "這次比對讀了哪些檔案的紀錄"],
];
export const reportPurpose = (name: string) => REPORT_PURPOSES.find(([pattern]) => pattern.test(name))?.[1] ?? "";

export const RULE_SWITCH_HINT = "開：這條規則的結果列入審查。關：只隱藏結果，檢查照常執行";
export const RULE_LOCKED_HINT = "這條規則不可停用，一定列入審查；只有管理員能調整";
export const RULE_SUMMARY_HINT = "展開看這條規則檢查什麼";

/** Review-page filters: every one says what it narrows the list to. */
export const FILTER_HINTS: Record<string, string> = {
  狀態: "只看新增、舊版就有或改版差異的項目，可以複選",
  嚴重度: "只看選取的嚴重度（ERROR、WARN、INFO），可以複選",
  檢查規則: "只看某幾條檢查規則找到的項目，可以複選",
  負責人: "只看某位負責人，或還沒指派負責人的項目",
  類別: "只看某一類的項目，例如連線差異、BOM 差異、電容耐壓",
  線路圖頁碼: "只看出現在線路圖某一頁的項目",
  處置篩選: "只看已填、未填或某一種處置的項目",
};
