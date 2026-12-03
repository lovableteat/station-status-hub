# AutoCheck 2026-12-02 整合與功能對照

來源是使用者提供的 `AutoCheck.7z`（2026-12-03 交付），SHA-256：
`1107e1f19a565639f1e2ec264a2b3f8e654ece3df81926b97b0e84517fe23dc6`。

使用者的要求：「合併進網站的比對系統，而且我的網站很多功能都不像他完整，以這個為基準幫我改我的網站比對系統」。做法是先逐頁盤點桌面版（Streamlit）與網站，列出差距，再合併引擎、補齊缺的功能。前一次整合見 [AutoCheck 2026-11-04 整合](autocheck-1104-integration.md)。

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
| 清單裡的規則顯示中文名稱（`rules_zh`） | 只顯示規則代碼 | 結果表、審查並排、批次填寫與規則篩選都優先使用結果保存的中文名稱，舊結果可用隨附字典，未知代碼照原樣顯示 |
| 位址庫頁第 1 段「最近一次比對缺位址表的料」 | 沒有 | 位址庫最上面列出目前這份結果缺位址表的料 |
| 審查回覆頁的進度：ERROR＋WARN（不含子項）、已填、未填、修改 | 只有 ERROR／WARN／已回覆 | 「審查追蹤」多一行審查進度 |

首次整合時，網站已有 A／B 比對、並排瀏覽、根因摺疊、批次填寫、Power Tree、I²C Map 詳細／簡圖與 DRAWIO、位址庫簽核、報表及備份。後續修正記在下方的稽核紀錄。桌面版的絕對路徑、資料夾對話框、Streamlit 伺服器、本機 `review.db` 與 `pages/9_spike.py` 實驗頁不搬。

## 網站上的位置

- **控制訊號分頁**（`ComparisonControlSignals.tsx`、`controlSignals.ts`）：
  - 初次開啟可讀控制訊號介紹，按「開始單板檢查」選擇資料。已有結果時，可按「檢查另一張板子」回到單板輸入。
  - 單板檢查提供四張表和「下載控制訊號表」（`ctrl_pull_<標籤>.xlsx`）。產生標註線路圖時，可以直接開啟或下載 `ctrl_pull_<標籤>_schematic.pdf`。
  - A／B 比對顯示 B 版的四張表，含完整 GPIO 清單。待確認與全部訊號另有版本狀態。有追蹤 Key 的列可按「審查」，網址的 `compareKey` 會精確選中同一筆項目，也能從條件標籤清除。「看圖」依 B 版標註紀錄開啟實體頁，只有紀錄標示 `boxed` 時才提示 net 名已框。
  - 搜尋、上下拉狀態、版本狀態三個條件遵守篩選清單標準：緊貼表格上方、chip 可個別清除與全部清除、寫入網址（`ctrlView`、`ctrlSearch`、`ctrlState`、`ctrlStatus`）、空結果保留表頭。
  - 「已知極限」預設展開（收合時同事找不到，和報表清單同一個理由）。
  - 四張表的欄位與列文字使用引擎的 `ui_ctrl_pull` 表格函式。橋接逐列加上追蹤 Key 與版本狀態，再按桌面順序組表。待確認先排編號、再排 Net，未編號列在最後。GPIO 先列 NONE、再按狀態與 Net 排列。全部訊號依分類、分級及 Net 排列，無法判定保留引擎列序。
- **橋接**（`public/comparison/browser_bridge.py`、`browser_compat.py`）會回傳控制表、兩項檢查的執行狀態及依 bus 排列的缺位址表清單。比對結果另帶規則名稱。單板 Excel 把公式樣式的 net 名存為文字。兩種模式的主要標註紀錄都用 `annotations` 提供。
- **儲存與備份**沿用原格式。舊結果有控制表時，仍直接開啟原表。缺少控制表也缺少執行紀錄時，頁面說明這是舊結果。新結果可以分辨規則關閉、引擎失敗及已計算但零筆。
- **意見收集與失敗紀錄**：雲端函式只認原本五個分頁，「控制訊號」和圖表編輯器一樣記在「比對檢查」，比對名稱後面加註頁面名稱。

## 沒有做、要知道的

- 兩塊板子的對接檢查（確認對面板子有沒有上下拉）桌面版也還沒做；N1 是「請確認」，不是判定錯誤。
- 桌面版交接文件提到的實板結果（主板、PDB 等）沒有用網站重跑：網站沒有、也不應該有那些公司檔案。這次的驗證都用自編的合成資料。

## 2026-12-03 稽核修正與複驗

| 稽核項次 | 修正與可重現的檢查 |
| --- | --- |
| 1、2 | 報表使用輸出函式回傳的 B 標註檔。輸出中斷時只復原預期的 B 檔。伺服器測試讀回兩側 PDF、B 標註紀錄、控制表和 Excel「版本資訊」B5，並解析三份 HTML 和兩份 DRAWIO 的連結。假版本名涵蓋 `_schematic_`、`&`、`%` 和 `#`。 |
| 3 | 相容層在該次 B 圖保留引擎算好的 GPIO 列。Pyodide 測試用同一張假板跑單板及比對，再去掉版本狀態，逐列比對所有儲存格。 |
| 4、5 | 有 Key 的控制列可精確跳至並排審查。表內另外標出由其他規則報告的列與只有頁碼的定位。元件與瀏覽器測試涵蓋相近的兩個 Key、有框、只有頁碼、沒有 Key、重新整理及清除條件。 |
| 6、7 | CTRL_PULL 與 I²C 各自記錄成功、停用或失敗原因。GPIO 另記清單是否完整及設定有無列舉字樣。缺位址表沿用引擎的 bus 與裝置順序，同一裝置跨 bus 分列，顆數依 RefDes 去重。伺服器與選文案測試涵蓋零筆、無 bus、缺料、停用、失敗及舊資料。 |
| 8、9 | 儲存驗證逐表核對欄位、資料型別、計數與單板模式。備份測試涵蓋舊結果，以及 25,000 字的「node 內 net」逐字匯出再匯入。 |
| 10、11 | 規則名稱依序採用結果自帶名稱、桌面版中文字典及原代碼。測試核對整份字典與控制訊號介紹，並操作項次下拉、首次單板入口、檢查另一張板子與下載 PDF。 |

在儲存庫根目錄執行下列指令即可複驗。Python API 測試由 `server` 目錄執行，設定 `PYTHONUTF8=1`。本機 Git 含有 `238902ad` 時，設定 `AUTOCHECK_TEST_238902AD=1` 會另外用該版本的 worker 和轉接層產生假板比對結果，再由新版開啟、備份及還原。離線 Pyodide 測試使用 `AUTOCHECK_PYODIDE_WHEELS` 指定本機 wheel 資料夾，版本依 `autocheck.worker.js`。完整 Node 測試還可用 `AUTOCHECK_PYTHON` 指定本機 Python。若該環境的 pypdf 版本不同，可把同資料夾的 `pypdf-6.1.1-py3-none-any.whl` 加到這次 Node 測試的 `PYTHONPATH`，讓原生 PDF 相容性測試採用與 worker 相同的版本。瀏覽器測試使用本機 Chrome 和共用 QA 目錄的 Playwright，測試資料和網頁資源都從本機讀取。

```powershell
$env:npm_config_offline = 'true'
$env:PYTHONUTF8 = '1'
$env:AUTOCHECK_PYODIDE = '1'
$env:AUTOCHECK_TEST_238902AD = '1'
$modified = @(git diff --name-only --diff-filter=ACMRT)
$added = @(git ls-files --others --exclude-standard -- src/components/comparison tests/comparison)
$lintFiles = @(($modified + $added) | Where-Object { $_ -match '\.(tsx?|mjs|cjs|js)$' } | Sort-Object -Unique)
npx.cmd tsc --noEmit -p tsconfig.app.json
npx.cmd eslint @lintFiles
node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs
node --test tests/comparison/controlReview.ui.mjs
node --test tests/comparison/python-runtime.test.mjs
# 從 server 目錄，用伺服器虛擬環境的 Python 執行
python -m pytest -q -p no:cacheprovider tests
```

本輪在本機離線驗證。指定 Node 測試 231 項通過，含真實 Pyodide 測試 6 項，另跑伺服器測試 19 項通過。`238902ad` 的 worker 實際產出了含控制訊號與規則名稱的假板結果，新版成功開啟並完成備份來回。Chrome 在 1440 × 900 及模擬手機 390 × 844 都完成點按、重新整理、清除條件與下載。手機鍵盤情境以輸入框取得焦點後縮短可視高度到 500 像素驗證。

## 初次整合的驗證紀錄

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
