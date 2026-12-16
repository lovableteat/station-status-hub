> 集中副本；原始路徑：`docs/autocheck-0510-integration.md`；程式參考基準：`f5012378e1fa2bf5f05526a97655c47bd9de4b9d`。歷史文件保留當時語意，先以 00_閱讀指南.md 與現行手冊判定適用範圍。

# AutoCheck 0.5.1 整合與介面改版

2026-12-16。來源是使用者提供的 0.3.0 完整版與 0.5.1 更新包（2026-12-15）。更新包含全部程式，完整版只用來對照。前一版見 [AutoCheck 2026-12-02 整合](./docs__autocheck-1202-integration.md)。

使用者的要求：更新線上版，桌面版的 UI／UX 與功能都要有，而且線上介面放不下新增的功能，要重新安排。

## 引擎

- 由 0.2.0（2026-12-03）更新為 0.5.1，`engine/manifest.json` 列 71 份檔案，revision `2026-12-15`。桌面安裝、啟動與 Streamlit 畫面的檔案不發布。
- 發布前清除註解裡的人名與內部代號。去除註解後的程式與設定值和來源相同。
- 新規則四條：`CAP_NO_RATING`、`CAP_RATING_CONFLICT`、`SYMBOL_PINS_CHANGED`、`SPEC_SOURCE_CONFLICT`。
- 橋接重接 `cli.write_outputs`（run id、審查庫第二版、檢視器資料、降級快照）。一律在同一個程序內繪圖，`publish=False`。DSN 比對替換的 17 個入口逐一重驗。
- 結果新增選用欄位：`engine051`（輸入檔摘要、輸入辨識、設定快照、降級快照）、`heldRows`（被設定隱藏的列）、`bomLookup`，以及報表鍵 `viewer`、`schematic_clean_a`、`schematic_clean_b`、`bom_compare`。
- 新增請求 `rulepool` 與 `bom_export`，`tracker` 可帶目前的測試點與 Coupon 開關。比對請求可帶 `ruleProfile` 與 `structuredProgress`。

## 結果和上一版不同的地方

| 變化 | 原因 |
| --- | --- |
| P 開頭的 Power 料，零件與 BOM 類結果預設不列 | 桌面版預設，可在 Rule pool 開啟 |
| 「IC 電源只有大電容」一般 IC 從 INFO 改為 WARN | 0.5.1 的調整 |
| 換 symbol 的零件，多支腳位合成一筆 | 改為整顆判定，原本逐腳的回覆列在「沒有對到列的舊回覆」 |

## 介面

- `ComparisonShell.tsx` 提供左側分組選單與工作列，取代原本的標題卡與橫向分頁。1600×900 時，審查頁線路圖由 818 px 移到約 230 px 開始，整頁不捲動。
- 比對檢查分成選檔、執行中、完成總覽。
- 審查追蹤（`ReviewBench.tsx`、`ReviewDrawings.tsx`）：雙圖同步、圖上標籤、跳到項目、同位號收合、批次回覆、接續審查、兩個分頁同時修改的處理。
- 新頁：`ComparisonRules.tsx`（Rule pool）、`ComparisonBom.tsx`（BOM 對照、兩版 BOM 都沒有）。
- 手機的審查頁把篩選與清單放在同一個面板，線路圖留在畫面上半部。

## 和桌面版刻意不同

| 項目 | 網站做法與原因 |
| --- | --- |
| -GP 降級開關 | 固定維持 WARN。合成資料證實同料號的電感由 1 µH 改為 10 µH 也會被降成 INFO |
| 不可停用規則與強制開啟 | 依網站管理員權限，不用密碼。頁面公開，密碼放在前端沒有保護作用 |
| 設定組與比對紀錄 | 依帳號存在瀏覽器（`work-platform:comparison:profiles`）。JSON 與桌面版相容 |
| 資料夾 | 瀏覽器不能用路徑讀檔。支援的瀏覽器可記住資料夾授權，其他情況重新選檔 |
| 接續審查 | 以版本名稱與輸入檔雜湊判斷，不使用資料夾路徑 |
| 0.5.1 以前的回覆 | 桌面版一律要重新確認。網站的舊結果保留每筆原文與設計檔雜湊，所以逐欄比對：設計檔相同就自動接續，內容相同的回覆沿用，內容不同的留作紀錄 |
| 同位號收合 | 兩筆起收合，桌面版為三筆 |
| 備份 | 超過上限時先省略兩份乾淨線路圖，匯入後改用原檢視器 |
| 署名 | 不顯示 |
| 上線時還開著的舊頁面 | 引擎檔名固定，舊頁面會載入新引擎。worker 依網址的 revision 認出舊頁面，回傳舊格式，舊頁面可以繼續比對與存檔 |

## 一致性核對

以合成板比較桌面引擎與網站：parity 板 122 筆、加入 BOM 差異、測試點、Coupon、SKU、金手指與換腳的板子 129 筆、另一組 A／B 板 137 筆發現，逐項比較發現、追蹤列、BOM 快照與 Excel 的所有儲存格。瀏覽器引擎（Pyodide）另外實跑 137 筆那一組，Excel 3,967 格只有時間、識別碼、設定雜湊、PDF 連結與資料夾提示共 5 格不同。四組規則設定的可見列與桌面版逐筆相同，設定組 JSON 可以雙向匯入。

伺服器測試設定 `AUTOCHECK_DESKTOP` 指到桌面版資料夾時，會加跑和桌面引擎的對照。pytest 的暫存資料夾不要放在桌面版旁邊，否則桌面引擎的資料夾提示會寫成相對路徑而比對失敗。

## 升級與大板實測

- 用前一版網站（引擎 0.2.0）比對、填三筆回覆並匯出備份，再以新版開啟同一份瀏覽器資料：結果、回覆與歷程逐項相同，舊備份可以匯入。相同檔案重新比對後自動接續，三筆回覆都保留。
- 合成大板 60 頁、每版 3,000 顆零件、6,033 列：瀏覽器引擎 6 分 16 秒，結果資料約 66 MB，備份 9.6 MB。審查清單超過 200 列時只畫看得到的部分，切到下一筆約 0.4 秒。
- 「上次審到」在停留 0.6 秒後才寫入，連續按下一筆時不會每次重存整份結果。

## 之後再合併新版引擎時

1. 先讀前一份紀錄的同名章節。解壓後和 manifest 逐檔比對，清除註解裡的人名與內部代號，重新產生 manifest，更新 `runtime.ts` 的 worker revision。
2. 重新核對橋接用到的介面：`pipeline.run`、`run_single`、`cli.write_outputs`、`write_single`、`lookup.build`、`bom_xlsx`、`viewer_data`、`downgrade`、`rulepool`、`review.relevel_sheet`、`review_store.fingerprint`。
3. `rulePool.ts`、`refdesGroups.ts`、`bomLookup.ts`、`reviewScope.ts` 是對應 Python 邏輯的前端版本，規則改變時要一起更新。`tests/comparison/engine051.test.mjs` 會用 Python 產生的資料核對。
4. 若新版修正電感的 -GP 降級，先用合成資料確認，再解除 `describe.lockedOptions.gp_keep_warn`。

## 尚未驗證

沒有用真實公司板子驗證。比對伺服器若有人使用，需由管理者更新到相同版本。
