> 集中副本；原始路徑：`docs/autocheck-1202-integration.md`；程式參考基準：`238902adb0a65f7d55bb37a9d33d88501ede608b`。歷史文件保留當時語意，先以 00_閱讀指南.md 與現行手冊判定適用範圍。

# AutoCheck 2026-12-02 整合與功能對照

來源是使用者提供的 `AutoCheck.7z`（2026-12-03 交付），SHA-256：
`1107e1f19a565639f1e2ec264a2b3f8e654ece3df81926b97b0e84517fe23dc6`。

使用者的要求：「合併進網站的比對系統，而且我的網站很多功能都不像他完整，以這個為基準幫我改我的網站比對系統」。做法是先逐頁盤點桌面版（Streamlit）與網站，列出差距，再合併引擎、補齊缺的功能。前一次整合見 [AutoCheck 2026-11-04 整合](./docs__autocheck-1104-integration.md)。

## 引擎差異

以 main `fe3925cf` 為基底。和網站上的 2026-11-04 引擎逐檔比較：

- 改動 11 份：`checks/netrules.py`、`cli.py`、`findings.py`、`pipeline.py`、`report/pdf_annotate.py`、`report/xlsx_tracker.py`、`ruleinject.py`、`rules_zh.py`、`tracking.py`、`ui_nav.py`、`config/default.yaml`。
- 新增 1 份：`autocheck/ui_ctrl_pull.py`（控制訊號頁的四張表；網站直接呼叫它的表格函式）。
- 其餘 41 份完全相同。`engine/manifest.json` 現在列 53 份檔案，revision `2026-12-02`。
- 內容是新規則 CTRL_PULL（控制訊號 PU／PD）：net 名像控制訊號（PRSNT、EN、RST、PG、ALERT、INT…）的訊號，整個上件電阻網路有沒有接到電源或 GND。新發現 `CTRL_PULL_NONE`：經 connector 出板而本板沒有上件上下拉 = WARN（N1），只有板內 IC 接收端 = INFO（N2），沒有接收端只進表（N3）。同時調整全域前綴（零件 `CON`／`PU`、電阻 `PR`、出板 `CN`／`CON` 與 `J_xxx`）。
- 壓縮檔內的公司資料、回覆資料庫、報表、虛擬環境與偏好檔不發布，只取引擎原始碼與設定。`config/default.yaml` 有三行註解寫了同事的名字；本儲存庫是公開的，所以發布的版本把名字拿掉（只改註解，設定值不變），manifest 記的是發布檔案的雜湊。

## 盤點：桌面版有、網站原本沒有的

| 桌面版 | 網站原本 | 這次 |
| --- | --- | --- |
| 「控制訊號 PU／PD 審查」頁：四個數字、待確認／無法判定／GPIO／全部四張表、下載、已知極限 | 沒有 | 新增「控制訊號」分頁 |
| 單板模式一併算控制訊號，資料夾有線路圖 PDF 時另出只框待確認訊號的線路圖 | 單板只畫圖，畫面寫「單板不產生審查項目」 | 單板改名「單板檢查」，結果含控制訊號表、Excel、標註線路圖 |
| 比對的 Excel 追蹤表有「控制訊號 PU_PD」分頁與統計區塊 | 引擎舊，沒有 | 合併引擎後就有；網站另外把 B 版的結果直接顯示在「控制訊號」分頁 |
| 清單裡的規則顯示中文名稱（`rules_zh`） | 只顯示規則代碼 | 結果表、審查並排、批次填寫、規則篩選都顯示中文名稱，代碼留在後面 |
| 位址庫頁第 1 段「最近一次比對缺位址表的料」 | 沒有 | 位址庫最上面列出目前這份結果缺位址表的料 |
| 審查回覆頁的進度：ERROR＋WARN（不含子項）、已填、未填、修改 | 只有 ERROR／WARN／已回覆 | 「審查追蹤」多一行審查進度 |

其餘功能（A／B 比對、並排瀏覽、根因摺疊、批次填寫、Power Tree、I²C Map 詳細／簡圖與 DRAWIO、位址庫簽核、報表、備份）逐項對過，網站已經有，維持原樣。桌面版的絕對路徑、資料夾對話框、Streamlit 伺服器、本機 `review.db` 與 `pages/9_spike.py` 實驗頁不搬。

## 網站上的位置

- **控制訊號分頁**（`ComparisonControlSignals.tsx`、`controlSignals.ts`）：
  - 單板檢查的結果：四張表、「下載控制訊號表」（`ctrl_pull_<標籤>.xlsx`）、「開啟標註線路圖」（`ctrl_pull_<標籤>_schematic.pdf`，只框待確認的 net 名）。
  - A／B 比對的結果：顯示 B 版的表，多一欄版本狀態（新增問題／既有問題）；待確認的列按「審查」會帶著追蹤 Key 跳到審查追蹤（條件寫在網址，是看得到、可清除的搜尋條件），「看圖」開標註線路圖的那一頁。完整 GPIO 清單與只框待確認訊號的線路圖是單板檢查的輸出，頁面上有「改用單板檢查」。
  - 搜尋、上下拉狀態、版本狀態三個條件遵守篩選清單標準：緊貼表格上方、chip 可個別清除與全部清除、寫入網址（`ctrlView`、`ctrlSearch`、`ctrlState`、`ctrlStatus`）、空結果保留表頭。
  - 「已知極限」預設展開（收合時同事找不到，和報表清單同一個理由）。
  - 四張表的欄位、文字與排序由引擎的 `ui_ctrl_pull.warn_table`／`unknown_table`／`gpio_table`／`all_table` 產生，網站不另寫一套規則。
- **橋接**（`public/comparison/browser_bridge.py`）：`single` 與 `run` 的結果多 `ctrlPull`；`run` 另有 `ruleNames`。單板的 `ctrl_pull` Excel 沒有自己的公式，內容像公式的儲存格（例如 net 名 `=1+1`）一律存成文字。單板標註線路圖的 sidecar 以 `annotations` 提供。
- **儲存與備份**：`ctrlPull`、`ruleNames` 是選用欄位，有結構檢查；舊結果與舊備份照常開啟，「控制訊號」分頁會說明要重新執行一次。
- **意見收集與失敗紀錄**：雲端函式只認原本五個分頁，「控制訊號」和圖表編輯器一樣記在「比對檢查」，比對名稱後面加註頁面名稱。

## 沒有做、要知道的

- 兩塊板子的對接檢查（確認對面板子有沒有上下拉）桌面版也還沒做；N1 是「請確認」，不是判定錯誤。
- A／B 比對的結果沒有完整 GPIO 清單：引擎的比對流程不輸出它，只有單板流程有。
- 桌面版交接文件提到的實板結果（主板、PDB 等）沒有用網站重跑：網站沒有、也不應該有那些公司檔案。這次的驗證都用自編的合成資料。

## 驗證紀錄

- 壓縮檔自己的 Python 測試（`uv sync --frozen --python 3.12` 後 pytest）：399 通過、30 略過（略過的需要公司實板資料或另外設定）。
- 伺服器模式（`server/tests`）：10 項通過，含新增的單板控制訊號測試。
- 真實 Pyodide（`AUTOCHECK_PYODIDE=1 node --test tests/comparison/python-runtime.test.mjs`）：6 項通過。新增內容：單板與比對各跑一次合成的控制訊號板子，核對四張表、標註線路圖、sidecar、Excel 分頁與「公式樣的 net 名留成文字」。
- 單元測試 `tests/comparison/controlSignals.test.ts`：篩選、統計、缺位址表清單、儲存檢查、備份來回、工作區接線。
- 瀏覽器實際操作（開發伺服器、合成資料）：單板檢查 → 控制訊號四張表、搜尋與條件標籤、下載與看圖；A／B 比對 → 版本狀態、「審查」跳到審查追蹤、規則中文名稱、位址庫缺料清單、審查進度；手機寬度 375 的卡片畫面（瀏覽器模擬，不是實機）。
- 用 openpyxl 讀回 Excel：比對追蹤表有「控制訊號 PU_PD」分頁與統計區塊，原有公式與 PDF 連結公式保留；單板 Excel 兩個分頁、沒有公式。

## 之後再合併新版引擎時

1. 解壓（不要 `.venv`），和 manifest 逐檔比對；複製後重新產生 `manifest.json`（來源雜湊、檔案數、revision），改 `runtime.ts` 的 worker `?revision=`。
2. 檢查註解裡有沒有人名或公司資料再發布。
3. 對一次橋接用到的引擎介面：`pipeline.run`／`run_single`、`cli.write_outputs`／`write_single`、`tracking.expand_rows`／`link_root_causes`、`ui_ctrl_pull` 的四個表格函式與 `_numbers`、`netrules.ctrl_pull_summary`、`xlsx_tracker.CTRL_LIMITS`／`COL`／`BASE_URL_CELL`、`rules_zh.RULES`。
4. 更新寫死版本的測試：`python-runtime.test.mjs`、`drawio-engine.test.mjs`、`server/tests/test_api.py`、`controlSignals.test.ts`。
