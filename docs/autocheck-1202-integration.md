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

## 2026-12-03 輸入與選檔對齊桌面版

五組合成板都由伺服器原引擎產生 PDF 報表、Excel 追蹤表和 JSON。組合涵蓋兩邊只有三份 netlist、只有 B 有線路圖 PDF、只有 A 有 PDF、有 DSN 沒 BOM，以及兩邊有 PDF 但沒有 DSN 或 BOM。測試逐側核對標註檔與 B 的標註紀錄；另用 worker 的驗證與寫檔流程核對相同五組輸入。

| 稽核項次 | 改動檔案 | 可重現的測試 |
| --- | --- | --- |
| A1、A2 | `files.ts`、`ComparisonInputs.tsx`、`ComparisonWorkspace.tsx`、`browser_bridge.py`、`storage.ts` | `inputSelection.test.ts`、`data.test.ts`、`reviewTools.test.ts` 驗證三個必要角色、版本名 80 字、同名原因、自動名稱與單板板名。`server/tests/test_api.py` 的 `test_compare_optional_input_matrix` 讀回報表，`python-runtime.test.mjs` 逐側檢查 worker 收到的檔案。 |
| A缺2、A缺3 | `files.ts`、`ComparisonInputs.tsx`、`browser_bridge.py` | `inputSelection.test.ts` 以桌面原句核對四種提示。上一層提示須由引擎在已選範圍確認完整 netlist 與可辨識的 BOM，選擇「不使用」仍可查到原候選。 |
| A3–A7 | `autocheck.worker.js`、`browser_bridge.py`、`server/autocheck_api/engine.py`、`runtime.ts`、`files.ts` | `test_classify_matches_desktop_and_run_uses_the_selected_sources` 將七個角色的相對路徑、原始理由逐一對照 `classify_report(files_in(folder))`。再以引擎記錄的 SHA-256 驗證自動與手選來源，以 I²C Map 的來源檔核對另行指定的 CSV。Pyodide 也實際執行 `classify`。 |
| A8 | `types.ts`、`ComparisonInputs.tsx`、`comparison.css`、`ComparisonWorkspace.tsx` | `inputSelection.test.ts` 和 `controlReview.ui.mjs` 核對修改時間、KB、完整理由、同資料夾提醒、手動改選、分類失敗回退與過期回應。Chrome 實際點按兩種處理模式，核對選檔按鈕會送出該側分類請求；現行版本也會在直接按開始時先完成尚未做的分類。單板來回沿用相同的 A／B 檔案也遵守此規則；版本名留空時沿用 A 或 B。 |
| A缺5、A12、A13、A18 | `ComparisonWorkspace.tsx`、`ComparisonEngineVersion.tsx`、`types.ts`、`storage.ts`、`browser_bridge.py` | `ui.test.mjs`、`controlReview.ui.mjs` 驗證無 B 圖說明、輸入提醒展開與收合、規格書旁跳到位址庫，以及進入工作區時單獨載入 manifest。`hasSchematicPdfB` 是選用欄位，可辨別已提供 PDF 但標註失敗。舊結果仍可開啟及備份還原。 |
| 使用說明 | `ComparisonGuide.tsx`、`UI設計風格與互動規則.md` §8、`系統功能與使用手冊.md` 4.1 | 三處都列出必要、強烈建議與選用檔案，並說明名稱、處理位置、預選與手動選檔。 |

分類先檢查一邊候選檔的原始大小與路徑。完整組的 `pstxprt` 與 BOM 候選需要內容；其餘 netlist、PDF、DSN 和圖對照 CSV 以同路徑空檔提供。正式比對再讀取實際選用的完整檔案。各次工作維持 1000 份、單檔 64 MiB、合計 128 MiB。原引擎的理由表沒有 I²C 對照理由，網站於多份對照檔旁另說明依路徑排序取第一份。

自訂比對名稱維持 120 字。兩個 80 字版本名組成的預設名稱最多 163 字，儲存驗證只接受與兩個版本名稱完整相符的長名稱。`data.test.ts` 驗證這種結果，以及有、無新欄位的備份來回。Pyodide 測試可用本機 Git 的 `238902ad` 產生舊版結果並交給新版開啟。

### 舊斷言的規格變更

- `data.test.ts` 的略過數從 2 改為 1，並直接核對原先被略過的 declared CSV 現在進入專屬角色。必要進度原本會因 BOM、PDF 有無而出現 3／5、4／5、5／5，現在三份 netlist 齊全都須為 3／3。缺任一必要 netlist 的拒絕斷言仍逐檔執行。
- 同一檔案中，缺 BOM／PDF、主動選擇不使用及多份選用候選尚未指定，原本都預期拒絕。現在驗證可開始，並逐項核對引擎輸入確實省略該檔；有明選時仍須使用指定來源。`reviewTools.test.ts` 原先預期 A／B 比單板多兩個缺檔錯誤，現在核對兩種模式都讀入相同三個路徑。
- `ui.test.mjs` 原先檢查名稱空白的警示外觀、必填標記和「請填寫比對名稱」。現在檢查選填標籤、動態預設名稱，以及名稱驗證仍發生在交給引擎之前。原先純 WARN 預期收合，現在要求所有嚴重度都展開，並保留可手動收合的 summary。
- `diagram-navigation.test.mjs` 的工作區測試改用實際檔案選擇函式，供新的名稱與來源邏輯使用；帳號切換、權限及導覽斷言照原樣執行。`controlReview.ui.mjs` 的離線頁面提供本機 manifest，並另外測試輸入區。

### 本輪複驗

從儲存庫根目錄執行。將 `AUDIT_QA_DIR` 指向桌面的 `qa-tools`，將 `AUTOCHECK_PYTHON` 指向有原生引擎套件的 Python，將 `AUTOCHECK_PYODIDE_WHEELS` 指向離線 wheels。Pyodide 的執行環境與套件需已在本機。伺服器測試使用有 `server/requirements-dev.txt` 相依套件的 Python。Windows 本機用 `npx.cmd`。

```powershell
$env:npm_config_offline = 'true'
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:AUDIT_QA_DIR = Join-Path (Split-Path (Get-Location)) 'qa-tools'
$env:AUTOCHECK_PYODIDE = '1'
$env:AUTOCHECK_TEST_238902AD = '1'
$changed = @(git -c core.quotePath=false diff --name-only --diff-filter=ACMRT)
$added = @(git ls-files --others --exclude-standard -- src/components/comparison tests/comparison)
$lintFiles = @(($changed + $added) | Where-Object { $_ -match '\.(tsx?|mjs|cjs|js)$' } | Sort-Object -Unique)
npx.cmd tsc --noEmit -p tsconfig.app.json
npx.cmd eslint @lintFiles
node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs
& $env:AUTOCHECK_PYTHON -m pytest -q -p no:cacheprovider server/tests --basetemp "$(Join-Path $env:TEMP ('comparison-pytest-'+[guid]::NewGuid()))"
node --test tests/comparison/python-runtime.test.mjs
node --test tests/comparison/controlReview.ui.mjs
node scripts/run-unit-tests.mjs
```

本輪離線實測結果如下。TypeScript 通過，所有改動的 JavaScript 與 TypeScript 檔案通過 ESLint，零警告。指定的 Node 測試 239／239 通過，伺服器 pytest 26／26 通過，真實 Pyodide 7／7 通過，Chrome 點按 6／6 通過，全套單元測試 3258／3258 通過，均無略過。pytest 另列一則 Starlette 測試客戶端相依套件的棄用提示。`238902ad` 的假板比對結果已實際開啟、匯出備份及還原。

Chrome 使用 1440 × 900 桌面視窗與 390 × 844 的手機模擬，手機輸入欄取得焦點後另將可視高度縮到 500 像素。點按測試控制 worker 與本機 HTTP 的回應時間，驗證手選不被覆蓋、失敗回退與是否送出請求。引擎選檔及實際報表由 pytest 與 Pyodide 驗證。未使用實體手機。

在這個 Windows 沙箱直接跑全套時，既有 Router 測試的 esbuild 讀取儲存庫上層目錄遇到權限限制。實測先用 `subst.exe V: (Get-Location).Path` 將同一個工作區映射到空閒的 `V:`，在映射的根目錄執行原指令 `node scripts/run-unit-tests.mjs`，保留 `AUDIT_QA_DIR` 的實際絕對路徑。回到原目錄後以 `subst.exe V: /D` 移除映射。

## 2026-12-03 Power Tree 與 I²C Map 圖頁

| 稽核項次 | 改動位置 | 可重現的驗收 |
| --- | --- | --- |
| P3、P缺2–P缺4 | `diagramZoom.ts`、`ComparisonCharts.tsx`、`comparison.css` | `chart.test.mjs` 逐步核對乘除 1.25、20% 與 400% 邊界、符合寬度、圖面內外的 Ctrl＋滾輪、三種倍率重新載入，以及瀏覽器拒絕儲存的情況。`controlReview.ui.mjs` 在 Chrome 點按工具並量測縮放後的圖寬。 |
| P4 | `diagramViews.ts`、`ComparisonCharts.tsx` | `fixtures/diagram_reports.py` 以兩個轉換元件生成內部 net 各 2 個與 1 個的圖，也生成零個的圖。`chart.test.mjs` 核對全圖總數 3、展開定位及零個時沒有開關。總數採引擎總開關的數字，較舊的雙圖檔若沒有總數才加總收合圖的標記。 |
| P5 | `power_tree_compat.py`、`server/tests/test_api.py`、`python-runtime.test.mjs` | API 測試把紙板的 `P12V` 指定為 12.345，從實際回應取 HTML 與追蹤表，對照獨立載入的原版 renderer。另一個測試逐一列出下表的相容差異，再比較每個方框的每行文字、SVG 提示、Excel 儲存格及註解。真實 Pyodide 也會產生兩份檔案，分別核對框內與儲存格顯示 12.35 V，註解保有原始 12.345 V。 |
| P缺5、P缺6、I缺2–I缺4 | `diagramViews.ts`、`ComparisonCharts.tsx`、`browser_bridge.py` | `chart.test.mjs` 將引擎每段說明和每項圖例逐字對到所屬圖，包括缺 A、單板、宣告檔兩列不符、沒有宣告檔與 strap 說明。另測含 script、事件屬性與 foreignObject 的假圖。A 版依 netlist 推導。有宣告檔時，A 版提示到 B 版查看逐列對照，沒有時直接說明。兩種情境都由 API 測試核對。舊圖檔有附文字就讀出原文。 |
| I2、I3、I缺1 | `ComparisonCharts.tsx`、`comparison.css` | `chart.test.mjs` 核對兩張都有、只剩詳細圖、只剩陽春版與整組都沒有。兩張都有時核對畫面順序與各自的 HTML。陽春版有檔時才在其工具列提供 DRAWIO。`controlReview.ui.mjs` 讀回每份下載的完整內容，並從有對應 DRAWIO 的圖開啟編輯器再返回。 |
| P1、P缺1、I1 | `ComparisonWorkspace.tsx`、`ComparisonInputs.tsx`、`files.ts` | `diagram-navigation.test.mjs` 從兩個圖頁各執行單板檢查，核對引擎收到的名稱、儲存結果、返回分頁、待確認筆數及進入控制訊號的結果身分。選好的電源域 CSV 在單板不列入容量、讀取或請求；切回比對後再執行，逐位元組核對原檔。 |
| 使用說明 | `ComparisonGuide.tsx`、`系統功能與使用手冊.md` 4.3、`public/comparison/README.md` | 說明兩圖的位置、可下載的檔案、圖例、Excel 對應分頁與單板回程。 |

### 電壓轉接層的逐項調查

比對基準為 12 月 2 日的 `checks/power_tree.py`、`report/power_tree_diagram.py` 和 `report/xlsx_tracker.py`。瀏覽器 worker 與伺服器都載入同一份轉接層。

| 舊轉接行為 | 引擎提供的內容與本輪處理 |
| --- | --- |
| 最多三位小數，並用方框物件上的電壓重寫第二行 | 引擎從 rail 決定框內電壓，以四位有效數字顯示，缺值顯示 `? V`。現行方框全部交回引擎。例如 `12.345` 顯示為 `12.35 V`，候選來源仍保有自己的數值。 |
| 自訂中文來源名稱、隱藏「名稱」後綴、二極體估值與衝突警示 | 引擎的 `V_LABEL`、`_vline` 及電壓判定已有來源、`≈`、未扣 Vf、`⚠`。引擎也會把二極體經過的路徑與未扣 Vf 記入候選來源。移除重複的全域改寫與重複提示。 |
| 先將候選電壓四捨五入再分組，另行拼接次數、首筆來源與衝突文字 | 引擎的 `_vhover` 依原始來源與數值分組，保留次數、首筆細節與衝突原文。網站沿用相同順序與精度。測試涵蓋兩筆 1.8 V 與另筆 1.8004 V，不會合成三筆。 |
| A 版已移除的方框 | **保留**。引擎只列原轉換元件、上下游與可用的頁碼。網站另從 A 版的同一條 rail 取得原電壓、候選來源與衝突，交由引擎格式化，加在 SVG 提示與 Excel 註解。框內各行與桌面版一致。 |
| 舊 rail 只有來源，或只在來源字串記錄估算 | **保留**。缺少候選清單時，原版提示沒有該來源，網站仍顯示已知來源。舊資料只記 `≈diode` 時，用同一個引擎格式還原估值標記。缺候選時，提示亦保留估算與未扣 Vf 說明。已有完整旗標與候選的現行圖使用引擎原文。 |

舊轉接層也曾略過格式錯誤的候選項、替無效電壓輸出問號，並另補衝突訊息的前綴。現行引擎的 `add` 用數值、來源及細節建立候選，已有完整的衝突訊息。網站直接使用引擎的缺值表示與衝突原文。開啟舊結果時讀取已經存好的 HTML 與 Excel，不會重新計算它們。

圖頁直接從所選結果的 HTML 讀取圖例與條件訊息，以 React 文字節點顯示。只有經 SVG 清理的圖形進入圖面。倍率是這個瀏覽器的偏好，單板回程是這次操作的狀態，兩者都不需要修改結果或備份格式。

### 本輪調整的既有斷言

- `chart.test.mjs` 原先逐次檢查「詳細圖／簡圖」的按下狀態與切換後的 SVG。現在檢查同時存在的兩張 SVG、上下順序、各區的 HTML 內容、新結果替換詳細圖，以及缺圖的四種組合。原先切到簡圖再下載的斷言改為分別操作兩個工具列，另檢查 DRAWIO 的唯一位置。
- 同檔原先以完整按鈕名稱「顯示 converter 內部 net」檢查開關。現在完整名稱須含總數，另驗證實際引擎圖的兩處標記，以及零個時整個開關消失。點按、Enter、空白鍵、焦點、捲動、舊圖與 PDF 頁碼界限仍有原驗收。
- `diagram-navigation.test.mjs` 的工具列測試改掛載新的單圖元件，沿用原本對圖種、唯讀權限和編輯回呼的斷言。`chart.test.mjs` 的互動改用 React DOM 配合 jsdom 實際派發事件。兩者的測試範圍均保留。

### 本輪離線複驗

以下指令從儲存庫根目錄執行。使用本機 Python 3.12、已備妥的引擎與伺服器套件、Pyodide runtime 和 wheels。`AUTOCHECK_PYTHON` 指向這個 Python，`AUTOCHECK_PYODIDE_WHEELS` 指向本機 wheel 目錄。`AUDIT_QA_DIR` 設為 儲存庫旁邊的 `qa-tools` 資料夾，`AUTOCHECK_PYODIDE=1` 與 `AUTOCHECK_TEST_238902AD=1` 均啟用。Windows 的 `npx.cmd` 使用離線模式。下列 `@lintFiles` 依上節 PowerShell 指令從已改動與新增的檔案產生，本次共 12 個 JS／TS 檔。

| 實際指令 | 結果 |
| --- | --- |
| `npx.cmd tsc --noEmit -p tsconfig.app.json` | 通過。 |
| `npx.cmd eslint @lintFiles` | 通過，零警告。 |
| `node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs` | 246／246 通過。 |
| `& $env:AUTOCHECK_PYTHON -m pytest -q -p no:cacheprovider server/tests --basetemp (Join-Path $env:TEMP ('diagram-pytest-'+[guid]::NewGuid()))` | 29／29 通過。Starlette 的測試客戶端回報一則既有的 httpx 棄用提示。 |
| `node --test tests/comparison/python-runtime.test.mjs` | 真實 Pyodide 7／7 通過，並成功開啟、匯出及還原 `238902ad` 的假板結果。 |
| `node --test tests/comparison/controlReview.ui.mjs` | 離線 Chrome 9／9 通過。 |
| `node scripts/run-unit-tests.mjs` | 3265／3265 通過。直接從桌面路徑執行時，既有 Router 測試的 esbuild 無權列出工作區的上層目錄。依上節方法把同一工作區暫時映射為磁碟根目錄，保留所有斷言重跑成功。 |

本輪圖頁驗收全部使用自編假板，以上各組均無略過。`fixtures/diagramReports.mjs` 呼叫 `fixtures/diagram_reports.py`，以 12 月 2 日引擎產生實際 HTML 與 DRAWIO。Chrome 以 1440 × 900 與 390 × 844 驗證點按、返回、圖例、下載檔內容及縮放後的實際 SVG 尺寸。手機輸入版本名稱時另將可視高度縮至 500 像素。手機尺寸由瀏覽器模擬，沒有使用實體裝置。編輯器測到頁面與 iframe 開啟及返回，外部 draw.io 服務全程由離線測試頁替代。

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

## 檢查結果清單與審查追蹤對齊桌面版

比對檢查按引擎的 `findings` 順序呈現每個發現。審查以該次比對的完整追蹤 Key 為儲存單位。畫面項次、排序位置與發現 ID 都不作為回覆的儲存索引。這一輪沿用原有資料庫版本、備份格式與引擎檔案。

| 稽核項目 | 改動檔案 | 可重現的驗收 |
| --- | --- | --- |
| A16 發現清單 | `ComparisonResults.tsx`、`filters.ts`、`useComparisonFilters.ts`、`MobileRecordCard.tsx`、`comparison.css` | `tests/auditComparisonResultsCards.integration.cjs` 對十個位號、三個追蹤 Key 的假發現逐格核對九欄、前八個位號、列序、手機卡片與第 51 筆。按「審查」後，`compareGroup` 選中相同 gid 的發現，審查會帶出其跨發現的同根因父項及全部子項。 |
| A14、A15、R4、R5 預設與舊網址 | `filters.ts`、`useComparisonFilters.ts`、`ComparisonResults.tsx`、`pages/Index.tsx` | `tests/comparison/filters.test.ts`、卡片測試及 `reviewEditing.test.mjs` 核對單一狀態控制項、八個處置選項、各分頁預設、每個選值的標籤、清除、舊值對應。控制訊號仍以 `compareKey` 精確選列。重新整理及瀏覽器返回、前進由 `controlReview.ui.mjs` 點按驗證。 |
| A17 原始及含回覆 Excel | `ComparisonWorkspace.tsx`、`ComparisonControlSignals.tsx`、`public/comparison/browser_bridge.py` | `server/tests/test_api.py` 將時間固定在 UTC 跨入台北隔日的時刻，將輸入的追蹤列倒序，核對回覆寫在相同 Key、原始檔名與空白回覆、兩版所有公式、PDF 連結及其基準檔名。 `tests/comparison/python-runtime.test.mjs` 在 Pyodide 另行驗證。 |
| R1、R缺1 已存結果 | `ComparisonWorkspace.tsx`、`reviewTools.ts`、`storage.ts` | `reviewTools.test.ts` 比較原檢查時間與較晚的回覆時間。瀏覽器測試建立兩份假比對，在較早的結果填回覆、重開、檢查選單次序。這次開頁產生的結果沒有舊結果提醒，重新整理後會顯示。舊檔只有日期時會明示未記錄時分。 |
| R2、R7、R8 同根因與續審 | `reviewTools.ts`、`ComparisonResults.tsx`、`ComparisonReviewTools.tsx`、`ComparisonWorkspace.tsx` | `reviewTools.test.ts` 驗證有框、無框、未知、缺 sidecar、續審摺疊子項及範圍外的 Key。 `reviewEditing.test.mjs` 核對選中項次與「回上次審到」的可用狀態。進度略過同根因子項，各 Key 個別填處置。 |
| R13、R14、R16、R18 並排瀏覽 | `ComparisonReviewTools.tsx`、`ComparisonPdfViewer.tsx`、`comparison.css` | `reviewEditing.test.mjs` 核對資訊列、差異詳情、子項表與逐列跳轉、末筆儲存、實際寫入格數與時間、零改動。瀏覽器測試驗證首次未定位側沒有索引頁，已定位過則保留上次頁面。 |
| R19、R21 批次填寫與紀錄 | `ComparisonReviewTools.tsx`、`ComparisonResults.tsx`、`ComparisonWorkspace.tsx`、`reviewTools.ts`、`storage.ts`、`comparison.css` | `reviewEditing.test.mjs` 核對 17 欄、即選即存、離開欄位才存、寫入中排隊、失敗草稿跨頁與篩選後重試、空與多筆修改紀錄。瀏覽器測試從兩個分頁改同一 Key 的不同欄位，再讀備份逐格核對歷程。 |
| R3、R6、R15、R17、R20 延續行為 | 上述清單與檢視器元件 | 沒有 B 標註檔時仍可審查，並排下方的清單可選列。搜尋、回覆欄位、填寫日期及批次看圖沿用網站操作方式，測試共用 `tests/comparison/fixtures/controlReview.mjs` 的自編板子。操作說明同步於 `ComparisonGuide.tsx`、手冊 4.2 與 `docs/filter-ui-audit.md`。 |

發現與控制訊號的審查連結另外帶 `compareRun`，讓有多份結果的瀏覽器能重開原本那一份。`compareRun` 是那份結果的短代碼（`filters.ts` 的 `runToken`），不是比對名稱或版本名稱：重新整理時網址會送到網站主機，名稱不放進網址。清除篩選保留這個上下文。舊網址仍可用 `compareRevisionStatus` 選擇版本狀態，或用 `compareStatus=filled`、`unfilled` 選處置。含回覆 Excel 用台北日期命名。新匯出的備份分別保存原報表、回覆和紀錄。早期備份若已把回覆填進唯一的 Excel，「下載原始檔」會忠實下載該備份所附的檔案。

### 刻意保留與桌面版不同

- **搜尋範圍較廣。** 除位號與 Net，也能用規則中文名稱、代碼、Pin、頁名及說明找資料。在審查還能搜尋 Key、處置、負責人與備註，延續舊連結與日常查詢。
- **多選清空等於不篩。** 取消最後一項即可看全部，在網址明寫 `all`。使用者重新整理後仍能查看 INFO 或既有問題。
- **PDF 自動量寬，預設高度「配合螢幕」。** 檢視器依各側可用空間繪圖，手機可切換 A／B，桌面可調高度，兩者都能保留閱讀位置。
- **批次「看圖」先切到並排。** 在同一工作區選中原 Key，方便對照兩版線路圖、細節及回覆，也讓使用者在手機繼續操作。
- **兩種 BOM 追蹤 Key 使用雜湊。** `BOM_REF_UNRESOLVED` 與 `BOM_ALT_ORPHAN` 依來源識別、位號及接腳產生穩定的 Key。後者略去匯入列號，避免 BOM 換序或共用位號時把回覆配到別筆。原有其他 Key 沿用引擎規則，本輪沒有重算舊資料。

### 既有測試斷言調整

- 手機卡片原先建立兩個追蹤列，現在建立三個發現與五個追蹤列。預設仍斷言兩張卡，並核對每張是符合條件的發現。保留 ERROR 與 CHANGE 的樣式斷言。
- 原 RefDes 的局部文字比對改為完整核對前八個位號及其順序。原「處置／負責人」已填與未填的兩個斷言改為核對類別、頁、RefDes，並確認發現卡沒有回覆欄位。已填與未填的處置仍在審查測試核對。
- 原「檢視」情境改為點按「審查」，核對卡片標題、副標、`compareGroup`、全部三個 Key、重開與個別／全部清除。卡片模式有結果時仍不掛載表格，仍保留呈現方式切換。零筆保留原文，另核對九欄表頭與跨欄位置。桌面仍核對有表格、沒有卡片，新增九欄內容與列序斷言。
- `filters.test.ts` 的舊未填連結加上 `compareSeverity=all` 以涵蓋 INFO，另測沒有參數時的預設。原 `filters.status === "filled"` 改驗處置為已填及狀態為全部，原追蹤 Key 集合仍相同。
- `reviewTools.test.ts` 將無 sidecar 時顯示所有子項的斷言改為只顯示父項，另測明確有框與指定續審子項。舊版狀態值無效時，改核對合併後的 `status` 欄。
- `controlSignals.test.ts` 的三次狀態更新接線改驗一次帶入精確 Key 和比對識別的導覽。 `comparisonWorkspaceNavigation.test.mjs` 增列工作區切換應移除的網址參數。 `diagram-navigation.test.mjs` 的工作區替身補上選擇比對、讀取單份存檔與儲存結果的介面，原有斷言保留。
- 伺服器追蹤表測試原先要求回覆版沿用原檔名，現在分別核對原始檔名與帶台北日期的回覆檔名。原本逐欄搜尋任意符合值，現在核對該 Key 的回覆、其他列與兩份 Excel 的全部公式。測試中的負責人使用虛構組別。

### 本輪驗收方式與離線指令

批次測試另將同一個空白處置連續選成「修改、誤報、修改」，暫停第一筆寫入並使第三筆失敗。驗收時資料庫應保有第二個值，畫面應保有第三個值且可重試。重試後，這個 Key 的紀錄應依序出現三個成功寫入的值，各一次。並排瀏覽另以真實 IndexedDB 模擬寫入失敗、返回比對分頁再回來重試。跨分頁案例同時改同一個 Key 的兩個欄位，最後重新打開匯出的備份核對原值、新值與未動的欄位。另模擬資料庫暫時無法讀取，核對畫面有說明，且仍能從目前載入的結果匯出可還原的備份。

從儲存庫根目錄執行。使用預先備妥的 Python 3.12、伺服器套件、Pyodide、wheels、Chrome 與 QA 工具。`AUTOCHECK_PYTHON` 指向 Python 執行檔，`AUTOCHECK_PYODIDE_WHEELS` 指向本機 wheel 目錄。下列命令使用 PowerShell。

```powershell
$env:npm_config_offline = 'true'
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:AUTOCHECK_PYODIDE = '1'
$env:AUTOCHECK_TEST_238902AD = '1'
$env:AUDIT_QA_DIR = (Resolve-Path '../qa-tools').Path
$changedScripts = @((git -c core.quotePath=false -c core.safecrlf=false diff --name-only) + (git -c core.quotePath=false ls-files --others --exclude-standard -- tests/comparison)) | Where-Object { $_ -match '\.(tsx?|[cm]?js)$' }

npx.cmd tsc --noEmit -p tsconfig.app.json
npx.cmd eslint @changedScripts
& $env:AUTOCHECK_PYTHON -m pytest -q -p no:cacheprovider server/tests --basetemp (Join-Path $env:TEMP ('review-parity-pytest-'+[guid]::NewGuid()))
$env:PYTHONPATH = Join-Path $env:AUTOCHECK_PYODIDE_WHEELS 'pypdf-6.1.1-py3-none-any.whl'
node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs
node --test tests/comparison/python-runtime.test.mjs
node --test tests/comparison/controlReview.ui.mjs
node scripts/run-unit-tests.mjs
```

若 Windows 沙箱禁止 esbuild 列出儲存庫上層，全套測試可沿用前節的暫時磁碟映射，在同一工作區的根目錄執行最後一行。測試結束後移除映射。

| 已執行的驗證 | 結果 |
| --- | --- |
| TypeScript 與改動檔案 ESLint | TypeScript 通過。ESLint 檢查 22 個 JS／TS 檔，零錯誤。一則 Fast Refresh 警告來自 `src/pages/Index.tsx` 原有的 `prepareInitialWorkspace` 匯出，改動前版本以同一 ESLint 指令亦有此警告。 |
| 比對單元、元件、卡片與工作區導覽 | 256／256 通過。 |
| 伺服器 pytest | 30／30 通過。Starlette 測試客戶端有一則既有的 httpx 棄用提示。 |
| 真實 Pyodide | 7／7 通過。包含舊版 `238902ad` 引擎的自編板子結果開啟、匯出與還原。 |
| 離線 Chrome 操作 | 12／12 通過。桌面 1440 × 900、手機模擬 390 × 844，另縮至 500 像素可視高度操作回覆欄及儲存。 |
| 全套單元測試 | 3,274／3,274 通過。在暫時映射的工作區根目錄執行，所有斷言均啟用。 |

各組均無略過。瀏覽器測試使用自編假板和本機帶入的資源，實際操作控制項、返回、重開及下載，並檢查表格只在區塊內捲動。手機驗收使用 Chrome 模擬尺寸，未使用實體手機。

## I²C 位址庫與輸入區選用工具

比對與位址庫共用同一批檔案。工作區只在記憶體保留檔案、目前選取的 PDF 與每份草稿。候選編輯使用 `library` 工作的 `validateOnly: true`，只回傳錯誤與提醒。簽核請求會重新驗證，簽核回執使用引擎實際寫入的名稱、簽核人與日期。比對時，轉接層把合格項目交給引擎查庫，將不合格項目的原筆次、名稱、原因帶入結果。原 YAML 可完整匯出。此次沒有資料格式遷移。

| 工作項 | 改動位置 | 審查者可重現的檢查 |
| --- | --- | --- |
| 1．辨識警告 | `ComparisonLibrary.tsx` | `server/tests/test_api.py` 的 `test_datasheet_matches_desktop_draft` 用 ReportLab 生成三份規格書。檢查相同 strap 不同位址、8-bit 除二、佔位腳名與無成對資料。`datasheetBatch.test.mjs` 核對每則文字在 YAML 之前，Chrome 以同一批 PDF 核對畫面。 |
| 2．名稱、家族規則與排序 | `datasheetSelection.ts`、`ComparisonLibrary.tsx`、`DatasheetFiles.tsx` | 同一個 pytest 把橋接結果與 `draft_from_pdf(pdf, name=stem, mpn="")` 逐項比較。假料號可命中其他尾碼，前綴與數字邊界不符時不命中。元件測試另查覆寫規則、同名不同路徑及混合大小寫的順序。 |
| 3．PDF 頁碼 | `ComparisonLibrary.tsx` | 自編 PDF 在第 3、7、12、15、20 頁命中。pytest 逐頁比對四段原文，元件與 Chrome 核對標題的五個頁碼、四個展開項目及無命中時的「?」。 |
| 4．即時驗證與簽核 | `browser_bridge.py`、`ComparisonLibrary.tsx` | `test_library_preview_never_writes_and_signature_has_receipt` 核對預覽前後檔案內容、整庫儲存被拒後的原檔、壞 YAML、缺欄、同名與回執。`datasheetBatch.test.mjs` 以可控制的計時器及延遲回應確認舊結果不能解鎖按鈕。另測編輯中的整庫漏掉已存名稱時仍提醒覆蓋，以及缺少簽核回執時維持未儲存。Chrome 實際改字、離開欄位、勾選、簽核，再修改同名規則。 |
| 5．目前的庫 | `browser_bridge.py`、`ComparisonLibrary.tsx` | `test_library_five_address_formats_and_lookup_priority` 用假內建庫及假使用者庫核對五種字串、十六進位補零、接腳別名第一項及三段優先序。`ui.test.mjs` 與 Chrome 核對七欄順序。Chrome 另測舊網址、個別及全部清除條件、零筆保留表頭，以及讀取錯誤後重新載入已儲存的規則。 |
| 6．壞項目 | `browser_bridge.py` | `test_library_skips_only_bad_rows_during_analysis` 以同一塊假板跑單板與雙板。U1 實際解出已簽規則的 0x4C，第二至四筆分別因位址越界、時脈格式無效及欄位含無法寫入結果的非有限數值而略過。整份 YAML 的解析、容量、深度或別名檢查失敗時拒絕執行。整庫儲存仍要求全部合格。Pyodide 另跑一次真實雙板比對。`diagram-navigation.test.mjs` 核對兩種結果的「解析與輸出提示」都已展開，並逐條顯示壞規則名稱。 |
| 7．共用規格書與草稿 | `ComparisonWorkspace.tsx`、`ComparisonLibrary.tsx`、`DatasheetFiles.tsx`、`datasheetSelection.ts`、`files.ts`、`comparison.css` | `controlReview.ui.mjs` 由主頁選三份、到位址庫核對料號／時間／大小／路徑，改草稿、進審查再返回。從位址庫移除、加入及清空後，主頁同步。重新整理後，草稿清除且已簽規則仍可搜尋。 |
| 8．目前處理位置 | `ComparisonWorkspace.tsx`、`ComparisonLibrary.tsx`、`ComparisonGuide.tsx` | Chrome 分別開啟瀏覽器與伺服器設定，核對位址庫及使用說明的文字。伺服器情境還檢查傳給指定主機的 multipart 請求。兩種情境均從記憶體回應，全程離線。 |
| 9．選用欄位 | `ComparisonWorkspace.tsx` | 同一個 Chrome 測試核對雙板四欄及單板三欄，逐欄點選檔案、檢查檔名，再移除。 |
| 10．使用手冊與差異表 | `docs/系統功能與使用手冊.md` 4.3、`ComparisonGuide.tsx`、`public/comparison/README.md` 與本節 | 以下總表逐列使用稽核第 2 節原編號，另列原報告的四項未編號平台差異。對照來源為 `tmp/codex-parity/audit-report.md`。 |

### 與桌面版的差異總表

原稽核列出 18 項「缺少」、69 項「不同」。以下涵蓋 87 個編號。「保留差異」列出最終網站行為及原因，也包含部分已對齊的項目。其餘列記錄可在網站核對的結果。歷次程式與測試位置見本文件各輪的驗收表。

| 稽核編號 | 處理結果 | 網站行為與理由 |
| --- | --- | --- |
| A缺1 | 不適用 | 不提供各側最近十個資料夾的路徑清單。瀏覽器需要使用者重新選檔或授權，路徑字串不足以再次讀檔。 |
| A缺2 | 已對齊 | 瀏覽器分類完成才可執行。伺服器直接開始會先分類，再檢查多組板的提示。手動選擇保留，預選說明會標明來源。 |
| A缺3 | 保留差異 | 找不到 BOM 時只查已選範圍的上一層，接著依 DSN 或全部視為上件說明。手動選「不使用」會明說已停用 BOM，並列出對 DNP 的影響。 |
| A缺4 | 已對齊 | 主頁與位址庫雙向共用同一批 PDF。 |
| A缺5 | 已對齊 | B 有提供 PDF 但標註失敗時，顯示檔名、原因與重匯建議。未提供時說明如何補檔。舊結果未記錄選檔時，顯示原始來源未知。 |
| A缺6 | 刻意不做 | 公開頁目前只列工具與版本。公開署名及文字由使用者決定。 |
| A1 | 保留差異 | 空名沿用 A／B。網站拒絕 Windows 無效字元、尾點、尾空白與不分大小寫的同名，即使當次沒放 PDF 亦適用。相同標籤無法替兩版下載檔建立可區分的檔名。 |
| A2 | 已對齊 | 各側三份必要 netlist 即可開始，BOM、DSN、PDF 可各自省略。 |
| A3 | 保留差異 | 先依引擎選完整組，允許手動跨目錄搭配三個角色，顯示混用提醒。分開交付的三檔可由使用者指定，同一批手選檔案可能與桌面的完整組不同。 |
| A4 | 已對齊 | 開始前完成分類，BOM 以分類器的表頭、位號與優先序決定。一般 notes.txt 不會因為是唯一文字檔就當成預選 BOM。手動改選仍優先。 |
| A5 | 已對齊 | 使用分類器的 PDF 排除、回退及距離規則。直接執行也會採用已分類的 PDF，多份候選不會整批漏送。 |
| A6 | 已對齊 | 分類完成後沿用桌面的 DSN 預選，手動選其他檔或「不使用」會保留至執行。 |
| A7 | 保留差異 | 明選 declared CSV 優先，否則取 B 側排序第一份。Windows 與瀏覽器執行環境對大小寫不同的子目錄排序有別，多檔時應以選用欄指定要比對的檔案。 |
| A8 | 保留差異 | 輸入區用七個檔案槽以便逐檔補件。列上顯示時間、容量、狀態與檔名，部分完整相對路徑需查看提示或候選選單；桌面六欄一覽的資訊密度不同。 |
| A9 | 保留差異 | 允許追加與遞迴選取規格書，九份以上先收合，容量分級顯示。子目錄的 PDF 也計入已提供的規格書，所以會改變引擎的缺檔提示。 |
| A10 | 保留差異 | 規則檔中的外部庫、發布與資料夾路徑在執行時會改用本次工作目錄；網站目前沒有上傳自訂 Power 元件庫的入口，使用此設定時可能產生不同結果。指紋只涵蓋實際採用的規則與庫內容。 |
| A11 | 保留差異 | 一次工作最多 1000 檔、單檔 64 MiB、合計 128 MiB；規則庫 YAML 2 MiB。位址庫批次逐份送入引擎。上限用於限制瀏覽器記憶體與伺服器請求量。 |
| A12 | 保留差異 | 解析及輸出提示預設可見。部分輸出仍可下載，同名有舊結果時另存；畫面說明缺哪份報表、原檔與另存結果的名稱。桌面會將報表例外列為執行失敗。 |
| A13 | 保留差異 | 各發現可直達審查，圖頁與一般審查入口在固定導覽。零發現或缺少圖稿也可切頁選其他結果，結果內沒有桌面的整排圖頁捷徑。 |
| A14 | 保留差異 | 首頁預選 ERROR、WARN。手動取消最後一項會顯示全部，與共用篩選列和舊分享網址一致；桌面此時顯示零列。 |
| A15 | 保留差異 | 首頁預選新增及改版差異。手動全部取消會顯示所有版本狀態，保留網址 all 的語意。桌面清空時顯示零列。 |
| A16 | 保留差異 | 每個發現一列，保留引擎原序和前八個位號。網站使用中文類別與規則名稱，桌面顯示原碼；手機卡未逐列列出全部代碼。另提供每頁 50 筆與審查入口。 |
| A17 | 保留差異 | 原始 Excel 是當次引擎產物，原先回覆保存在該帳號的工作紀錄。「含回覆」檔才按 Key 寫入，桌面重跑時可能直接預填原始檔。兩種下載均保留統計公式。 |
| A18 | 保留差異 | 規則依據與 DNP／DSN 說明分布在選檔區和指南。手機將引擎版本移入工具，以完整顯示標題。伺服器按選檔或開始才送檔。 |
| R缺1 | 已對齊 | 重開先前結果時標出原檢查時間、看圖使用該次標註檔，以及重新比對保留逐筆回覆。 |
| R1 | 保留差異 | 選單依檢查時間排序，包含單板且一份也顯示。進入審查仍沿用目前板子；若為單板，使用者需選另一份雙板結果才會出現比對審查列。 |
| R2 | 已對齊 | 進度排除同根因子項，列出子項數。各子項仍以自己的 Key 填寫及儲存處置。 |
| R3 | 保留差異 | B 缺圖也可使用 A 圖與回覆。缺檔理由在逐筆側欄；批次、關閉圖面或零列時沒有桌面的整頁缺 B 警告。 |
| R4 | 保留差異 | 並排與批次共用審查條件，清空顯示全部。精確跳轉臨時放行 INFO，首頁的預設嚴重度、版本狀態及搜尋字各自保留；桌面兩組審查視圖的條件獨立。 |
| R5 | 已對齊 | 單一處置欄含全部、未填、已填及五種實際處置，舊網址可重開。 |
| R6 | 保留差異 | 審查也搜尋中文規則、頁名、Pin、群組、工具細節及回覆欄位。只命中備註的列仍能找到，結果數可多於桌面。 |
| R7 | 已對齊 | 找不到框或舊框狀態未知時可摺疊。從發現進入審查，符合條件的子項也能帶出其他發現的同根因父項。 |
| R8 | 已對齊 | 可回到符合條件的已摺子項，也可回到因子項而可見的父項。真正不在目前範圍的 Key 維持停用。 |
| R9 | 保留差異 | 項次選單有中文規則名，相同 RefDes 可循環跳轉。找不到同位號時加提示，以交代操作結果。 |
| R10 | 保留差異 | 預設高度是配合螢幕，固定 460、740、1090 像素仍可選。桌面起始為 740 像素，兩者首次可見的列數會不同。 |
| R11 | 保留差異 | 預設倍率 300%。網站在有實體頁碼時優先開該頁，沒有中心時依容器寬度繪圖；桌面的 FitR／XYZ 目的地可保留更細的框與偏移。 |
| R12 | 保留差異 | 以 A、B 即時容器寬度算水平位置，會跟隨手機旋轉。桌面的四種固定螢幕寬度沒有網頁選項，因此無法用同一估計寬度重現偏移。 |
| R13 | 已對齊 | 兩側依實體頁、boxed 與 found 顯示框到 net、相關料、只有頁、未定位或沒有框資訊；兩側可各自查看位號、Key 與工具細節。 |
| R14 | 保留差異 | 七欄列出同一根因的所有子項，包含其他發現；每筆都能依自己的完整 Key 跳轉，桌面僅提供前八筆快捷入口。 |
| R15 | 保留差異 | 逐筆清單每頁 50 筆，合併規則與說明、處置與負責人，Key 在選中列與批次表可見。需跨列同時核對完整 Key 時使用批次表。 |
| R16 | 保留差異 | 未定位保留該側上次成功的圖，第一次未定位顯示說明。舊資料另外嘗試具名目的地，以便開啟早期備份。 |
| R17 | 保留差異 | 負責人及版次 120 字、備註 10000 字，使用台北日界。這是網站既有欄位及匯出選擇；桌面未限制這些長度，執行端日期也可能相差一天。 |
| R18 | 已對齊 | 最末筆可儲存並停在原位，回報實際寫入格數及時間。 |
| R19 | 保留差異 | 批次 17 欄、三種高度、每頁 50 筆，空表留表頭。「說明」用追蹤列標題；桌面會在此欄列子項數、項號與根因關係，網站須進並排區查看。 |
| R20 | 保留差異 | 批次「看圖」進入同一 Key 的並排表單，無 B 或未定位也能開 A 與處置。桌面的同名動作只對可定位的 B 開 PDF。處置即存、文字離欄後存。 |
| R21 | 保留差異 | 最近 200 筆列時間、完整 Key、欄位及前後值，零筆仍有說明。各審查模式可查看同一歷程。 |
| R22 | 保留差異 | 同帳號、同工作依 Key 保留回覆。兩種特殊 BOM 規則使用穩定雜湊辨識；原始桌面 Key 沒有一對一映射。重開舊備份會保存原鍵和值，不能保證跨兩種鍵制重新配對。 |
| R23 | 已對齊 | 舊結果缺少名稱字典時查隨附中文字典，未知代碼保留。 |
| P1 | 保留差異 | 單板從圖頁進共用選檔區，確認來源後開始，完成返回原頁。桌面可直接從來源執行。切換已存結果會清除上一份工作的檔案。 |
| P缺1 | 已對齊 | 圖頁的待確認數可直達同次單板的控制審查。 |
| P2 | 保留差異 | 選單包含同帳號所有已儲存工作，依檢查時間排序，即使只存一份或沒有該圖也保留。目前圖稿的版本與產生時間另由引擎 HTML 標題顯示。 |
| P3 | 已對齊 | 放大與縮小採乘除 1.25，範圍 20–400%，可回 100%。 |
| P缺2 | 已對齊 | 符合寬度依容器與原圖寬度計算，上限 150%。 |
| P缺3 | 已對齊 | Ctrl＋滾輪每格乘除 1.1，純水平滾輪也會縮小一格。一般滾動保留原操作。 |
| P缺4 | 已對齊 | 各圖在瀏覽器分別記住倍率。 |
| P4 | 已對齊 | 點選內部 net 的 ×N 會展開、置中並標示目標框約 1.6 秒。減少動態時只改靜態框線。全圖的總數為零時省略開關。 |
| P5 | 已對齊 | 網頁圖與 Excel 使用引擎電壓格式及來源細節，早期缺值圖可依相容資料補顯。 |
| P6 | 保留差異 | 雙板 A、B 三種圖各用本版 PDF 的實體頁對應，舊 A 圖也可依已存模型及 A 頁索引在畫面補連結；只有單側 PDF 時另一側無連結。獨立單板原圖沒有節點連結，網站接受的頁碼上限為 10000，桌面可處理更高頁碼。 |
| P缺5 | 保留差異 | 圖例、Excel 對應、重跑說明與 BOM 提醒在圖上方。網站只取引擎的文字說明及淨化 SVG，未重製桌面 HTML 圖例的七個色塊及虛實框線樣本。 |
| P缺6 | 已對齊 | 單板及 A 版未產生 Power Tree 各有條件提示。 |
| I1 | 已對齊 | 從 I²C 頁發起單板後回到 I²C 頁，載入本次結果。 |
| I2 | 保留差異 | 詳細圖在前、簡圖在後，各自可縮放。只有一張時仍呈現可用圖，保留部分完成的產物。 |
| I3 | 已對齊 | 詳細圖不提供編輯簡圖的入口；陽春版提供自己的編輯入口與對應 DRAWIO 下載。 |
| I缺1 | 已對齊 | 只有詳細圖時提示重跑產生簡圖。 |
| I缺2 | 保留差異 | B 版列 declared 檔名及不符數。獨立 A 圖依 A 的 netlist 推導，若有宣告檔則提示到 B 版核對，避免誤標對照來源。 |
| I缺3 | 已對齊 | 可核對 strap、SDA／SCL、規則層級與 Excel 逐列查法。 |
| I缺4 | 保留差異 | 簡圖上方列出接點、跨線、DNP、位址與 RefDes 的讀圖說明。圖例使用引擎文字；桌面在圖例另畫線色、接點與衝突框的樣本。 |
| L1 | 保留差異 | 缺料清單跟隨選中的 B 板或單板。桌面依最新發布 CSV，兩張板子有不同執行順序時，預設清單可能不同。 |
| L2 | 保留差異 | 有投影用原列序；舊結果逐 bus 逐裝置還原，同一顆跨 bus 保留兩列，總顆數以位號去重。沒有 bus 清單才改掃裝置表；即使沒有可列出的裝置，也在表頭上方標明順序未知。 |
| L3 | 保留差異 | 分辨停用、失敗、缺執行紀錄、無 bus、裝置資料不足與引擎未列缺料。未被列為缺料也可能是免查位址的裝置，因此只說明清單結果。 |
| L4 | 保留差異 | 網站遞迴選取、依檔名排序後預選第一份，子目錄可能改變第一個選到的料。相同檔名各有獨立草稿，簽核出處保存相對路徑。 |
| L5 | 已對齊 | 自填 regex 優先，留空使用引擎從檔名推導的家族規則與邊界。 |
| L6 | 保留差異 | 每份 PDF 有獨立候選草稿，能逐份或批次辨識。只改名稱／料號規則會保留手改 YAML，按產生才更新。切頁保留草稿，整頁重載時只保留已存規則。 |
| L缺1 | 已對齊 | 所有引擎辨識警告逐條列在候選 YAML 上方。 |
| L7 | 保留差異 | 標題列所有命中頁，原文各取前四頁、每頁最多 6000 字，網站四段皆預設展開；桌面只展第一段。 |
| L8 | 保留差異 | 須人工核對、勾選並簽核。以最後已存庫增補同名規則，整庫未存草稿保留並另行提示；遇其他分頁改同名規則須重新核對。 |
| L9 | 保留差異 | 執行時略過整份壞庫或超過限制的庫，繼續用內建規則並說明原因。個別不合規則的項目另具名提示。整庫編輯與儲存仍嚴格驗證；桌面可接受的部分未簽條目在網站可能被略過。 |
| L10 | 保留差異 | 七欄、位址格式及列序對齊引擎。驗證狀態用「已驗證／待核對」文字，保留可見條件標籤與舊網址。 |
| L11 | 保留差異 | 頁面說明目前的引擎處理位置。正式帳號啟用既有失敗回報時，符合權限的檔名及部分失敗預覽另有回報流程；瀏覽器模式只描述引擎執行位置。此輪未連正式帳號。 |
| C1 | 保留差異 | 控制訊號從共用選檔頁開始再回控制頁，沒有桌面的單步直接執行。切板後須重新選取該板的來源。 |
| C2 | 保留差異 | 有資料時顯示板名、時間及引擎狀態；舊結果沒狀態時明說缺少計算紀錄。完全無表時用共用結果區呈現檢查資訊，控制區不另列板名列。 |
| C3 | 保留差異 | 四表依引擎欄序與排序，另有篩選、版本、操作與 50 筆分頁。沒有追蹤 Key 的表格列可能加註由其他規則報告，手機卡也會省略空欄。 |
| C4 | 保留差異 | 空表依執行狀態與 GPIO 設定說明，另有清單篩選至零的提示，讓讀者能分辨原因。 |
| C5 | 已對齊 | 新的比對結果保留 B 板完整 GPIO 清單。舊清單不完整時，頁首「GPIO 列出」數字旁及清單內均標示部分。 |
| C6 | 已對齊 | 控制、審查兩處共用五種圖面證據的判斷。實際框到零件時列出零件，舊結果缺少 boxed 欄位會標明紀錄不足。 |
| C7 | 保留差異 | 單板控制頁可下載 Excel 和標註 PDF 並說明缺檔理由。雙板 B 的下載在共用報表區，輸入 PDF 的來源說明在比對分頁，控制分頁沒有獨立的雙板缺檔說明。 |
| C8 | 保留差異 | 八條引擎限制預設展開，桌面預設收合。未分類 net 與 rail hits 另可展開，不改引擎值。 |

稽核另有四列「不適用」，原報告沒有編號。

| 原項目 | 網站處理及理由 |
| --- | --- |
| A／B 原生路徑、輸出目錄、鎖檔改名與本機開啟 | 網頁使用選檔、拖放、瀏覽器儲存及下載，檔案授權及下載位置由瀏覽器管理。 |
| 發布網址、桌面服務保持開啟及 Chrome 閱讀器設定 | 網頁開啟該份結果的 Blob，下載使用相對名稱。無須操作桌面版的靜態發布服務。 |
| 審查頁本機 `review.db` 與靜態伺服器網址 | 審查紀錄按帳號存入瀏覽器，可匯出及還原工作階段。 |
| 位址庫建立預設資料夾及顯示兩個 YAML 絕對路徑 | 網頁以使用者選取的檔案、帳號內位址庫及 YAML 匯出入承接，不會建立主機上的預設資料夾。 |

### 本輪調整的既有斷言與測試步驟

| 位置與情境 | 調整原因與仍須通過的條件 |
| --- | --- |
| `datasheetBatch.test.mjs`，批次中有一份辨識失敗 | 清單改用檔名排序後，先在下拉選回要核對的 `IC/first.pdf`。仍核對原始送件順序、一次一份、前後兩個成功結果、逐檔錯誤與只重試失敗檔。 |
| `datasheetBatch.test.mjs`，工作取消而引擎回報拒絕 | 選回被取消的 `pending.pdf` 再檢查中斷提示。仍要求後一份從未讀取、未送出且未儲存。 |
| `datasheetBatch.test.mjs`，切換候選並簽核 | 候選的驗證以最後已存的整庫 YAML 為基礎。簽核次數僅計入有候選、且非 `validateOnly` 的請求，因為唯讀驗證也帶候選 YAML。仍須恰好儲存一次、只含選定候選、保留未儲存的整庫草稿，並核對實際回執。 |
| `ui.test.mjs`，載入失敗與重新載入 | 舊斷言逐個搜尋五個合併欄名。現在直接比較七個表頭的完整文字與順序，另保留錯誤可見、重試可按與回復資料的斷言。 |
| `mobileShell.test.mjs`，手機工具面板 | 使用說明元件新增處理位置參數。來源結構斷言改為比對含該參數的元件，繼續檢查說明與意見收集的相鄰關係。桌面與手機瀏覽器另實際開啟說明。 |

其他測試改動為加入案例、讓測試元件提供共用選檔狀態與計時器，以及提供離線瀏覽器需要的原有圖檔。舊結果、備份與 YAML 的儲存格式沿用原契約。

### 本輪離線重現指令

從儲存庫根目錄執行。使用已安裝的 Node 相依套件、Chrome、本機 Python 虛擬環境與 Pyodide wheel 快取。`AUTOCHECK_PYTHON` 指向已安裝伺服器測試相依套件及 ReportLab 的 Python，`AUTOCHECK_PYODIDE_WHEELS` 指向已備妥的 wheel 目錄。

```powershell
$env:npm_config_offline = 'true'
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:AUDIT_QA_DIR = (Resolve-Path '../qa-tools').Path
$env:AUTOCHECK_PYODIDE = '1'
$env:AUTOCHECK_TEST_238902AD = '1'
$env:PYTHONPATH = Join-Path $env:AUTOCHECK_PYODIDE_WHEELS 'pypdf-6.1.1-py3-none-any.whl'

$changed = @(git -c core.quotePath=false -c core.safecrlf=false diff --name-only)
$added = @(git -c core.quotePath=false ls-files --others --exclude-standard -- src/components/comparison tests/comparison)
$lintFiles = @(($changed + $added) | Where-Object { $_ -match '\.(tsx?|[cm]?js)$' } | Sort-Object -Unique)
npx.cmd tsc --noEmit -p tsconfig.app.json
npx.cmd eslint @lintFiles
node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs
& $env:AUTOCHECK_PYTHON -m pytest -q -p no:cacheprovider server/tests --basetemp (Join-Path $env:TEMP ('library-pytest-'+[guid]::NewGuid()))
node --test tests/comparison/python-runtime.test.mjs
node --test tests/comparison/controlReview.ui.mjs
node scripts/run-unit-tests.mjs
```

Chrome 的規格書案例使用 `tests/comparison/fixtures/library_datasheets.py` 即時產生 PDF。兩種處理模式都在記憶體轉交本機 Python 橋接層，伺服器模式另核對實際編碼的 multipart 內容。Pyodide 命令獨立執行瀏覽器使用的 Python 引擎。個別操作重現可執行 `node --test --test-name-pattern="shared datasheets" tests/comparison/controlReview.ui.mjs`。測試輸出會列出當次截圖在 `$env:TEMP` 下的資料夾。

| 實際執行 | 結果 |
| --- | --- |
| TypeScript 與 ESLint | TypeScript 通過。ESLint 檢查 13 個改動的 JS／TS 檔案，零錯誤、零警告。 |
| 比對、元件、工作區導覽與結果卡片 | 265／265 通過，包含候選驗證的過期回應、同名覆蓋、缺回執、共用草稿及單板／雙板的略過提示。 |
| 伺服器 pytest | 37／37 通過。第一次使用 pytest 預設暫存目錄時有 8 個案例無法建立目錄，改用上述 `--basetemp` 後全部通過。Starlette 測試客戶端有一則既有的 httpx 棄用提示。 |
| 真實 Pyodide | 7／7 通過，含簽核與唯讀驗證、合格規則實際套用，以及舊版 `238902ad` 結果的開啟與備份還原。 |
| 離線 Chrome | 完整瀏覽器測試 15／15 通過。桌面為 1440 × 900，手機模擬為 390 × 844，另縮短至 500 像素可視高度，實際操作簽核人欄、勾選與儲存。一次手機複驗在同步等待本機 Python 時點按逾時。測試改為非同步等待 Python，沿用原本的 15 秒點按時限與斷言，整組重跑通過。沒有使用實體手機、系統鍵盤或外部比對伺服器。 |
| 全套單元測試 | 3,283／3,283 通過。Windows 沙箱使用前節的暫時磁碟映射執行原來的 `node scripts/run-unit-tests.mjs`，執行完即移除。 |
| 稽核總表與變更範圍 | 原稽核第 2 節的 87 個編號與總表逐項比對，遺漏及重複都是 0，另列 4 個未編號項目。各組測試皆無略過。`git diff --check` 通過，`public/comparison/engine/` 和 `storage.ts` 沒有變更。 |

## 57549e8d 驗收後的續作交付

接手時先看工作樹狀態與統計，再逐檔核對修改、呼叫端和測試。第 10 項已完成，有程式及測試，本輪直接複驗。第 1、3、4、6、7、9、12、13、14 項做到一半，其中第 4 項的分類與手選流程已能運作，仍要補上分類啟動前的空窗及實收檔案驗證。第 2、5、8、11、15、16 項的核心修正還沒做，已有部分紅測或測資可沿用。下表的修前結果取自以 `57549e8d` 建立的隔離副本，保留本次驗收測資；「接手」欄另記工作區上一輪做到哪裡。

元件檔位於 `src/components/comparison/`，橋接與 worker 位於 `public/comparison/`，下表未加路徑的測試檔位於 `tests/comparison/`。所有測資都是合成板與自編料號。離線 Chrome 以記憶體導向測試請求，接到原生模式時真正執行 Python 伺服器引擎；未使用遠端服務。

| 項目與接手狀態 | 修前重現 | 本輪完成及主要檔案 | 可重現的測試與修後結果 |
| --- | --- | --- | --- |
| 1 來源歸屬，半成品 | X 選檔後開已存 Y，原版能把 X 重跑成 Y。三個單板入口都可觸發。 | 上一輪已有清空兩側及單板來源的邏輯。本輪補齊共用 Datasheet、選用檔、切回原板及非同步作業的歸屬檢查。`ComparisonWorkspace.tsx`、`ComparisonInputs.tsx`。 | `sourceLifecycle.ui.mjs` 點三個入口、匯入、新比對及 X→Y→X。切板後開始鍵停用；同次成功重跑保有來源。逐一比對原報表名稱與 SHA-256、控制列、Key、回覆及歷程。 |
| 2 單筆簽核，原有測資 | 已存 A、B，在整庫草稿刪 B 再簽第三筆，重開後 B 消失。 | `ComparisonLibrary.tsx` 分開已存 YAML 與整庫草稿；`storage.ts` 在一次交易核對版本並寫入。`browser_bridge.py` 回傳同名舊規則的識別值，避免兩個分頁互相蓋掉。 | `datasheetBatch.test.mjs`、`controlReview.ui.mjs`、`server/tests/test_api.py`。預覽不寫入，核對與勾選後只簽第三筆；重載三筆都在，簽核當下草稿及提醒可見。 |
| 3 空檔、解析與部分輸出，半成品 | 空 netlist、零件數為零、假 PDF 都可能產出結果；同名重跑缺報表會覆寫原檔。極端 PDF 在原生 pypdf 會先於尺寸驗證拋錯。 | 沿用上一輪 `files.ts` 和 `browser_compat.py` 的輸入檢查及例外轉譯。本輪補上首次部分結果命名、缺失產物判斷及原工作保護。`ComparisonWorkspace.tsx`、`storage.ts`、`types.ts`、`browser_bridge.py`。 | `sourceLifecycle.ui.mjs`、`browser-compat.test.mjs`、`python-runtime.test.mjs`、伺服器 pytest。0 bytes、零顆與假 PDF 均阻擋。有效檔頭但標註失敗時列出側別、檔名、原因及重匯建議。沒有舊檔時保留原名，撞名另存並可逐位元組核對原報表。 |
| 4 等待分類，半成品，主要流程與測試已在 | 人為延遲分類時原版仍可開始；伺服器直接開始會漏 PDF 或把 notes.txt 當 BOM。 | 保留上一輪分類、手選覆寫及來源失效處理。補齊新來源尚未收到分類狀態的短暫空窗，以及真實伺服器收件驗證。`ComparisonInputs.tsx`、`ComparisonWorkspace.tsx`、`files.ts`。 | `sourceLifecycle.ui.mjs`、`inputSelection.test.ts`。慢回覆時禁止開始，改檔後舊回覆不生效。伺服器含兩份 PDF、BOM 與 notes.txt 時，實收預選的圖與 BOM；另驗手選 PDF 和停用 DSN。 |
| 5 Excel 統計，原有紅測 | 原始及含回覆 Excel 的 F 欄 COUNTIFS 加總存成字串。 | `browser_bridge.py` 使用 openpyxl 的 `Token` 常數核對既有統計公式白名單。 | 伺服器 `test_original_and_reply_workbooks_retain_every_writer_formula_and_literal_net`、`python-runtime.test.mjs`。兩種檔的 F3:F11 及引擎其他統計公式都是公式；輸入的 `=1+1` 保持文字。 |
| 6 版名，半成品 | 大小寫同名、Windows 保留符號與尾點可通過並產生有衝突的檔名。 | 延續上一輪的檔名字元及長度檢查，統一未裁切原值、控制字元及大小寫檢查。`files.ts`、`browser_bridge.py`。 | `sourceLifecycle.ui.mjs`、伺服器 `test_report_labels_validate_before_normalizing`。EVT／evt、EVT<1、DVT&#124;2、EVT.、尾空白等在兩層均得到具體原因。 |
| 7 圖上框到什麼，半成品 | 原版把框到 J1 說成框到 net；未定位與舊結果也可能得到肯定說法。 | 沿用上一輪 `reviewTools.ts` 的五態判斷與 `ComparisonControlSignals.tsx` 的顯示；本輪把 `ComparisonReviewTools.tsx` 的 A、B 資訊列接上同一判斷。 | `reviewTools.test.ts`、`controlPage.test.mjs`、`reviewEditing.test.mjs`。分別驗 net、相關零件、只有頁、未定位及無框選紀錄。 |
| 8 圖上 RefDes，原有測資 | A 三張圖的 U1 沒有連結，B 有；詳細圖的編輯按鈕開了陽春版。 | `browser_bridge.py` 用 A 的標註檔和頁對應產出 A 圖。`diagramViews.ts`、`ComparisonWorkspace.tsx`、`ComparisonCharts.tsx` 選對 PDF，舊 A 圖有完整頁證據時在顯示時補連結，並將 I²C 編輯入口留在陽春版。 | `fixtures/diagram_reports.py`、`chart.test.mjs`、`diagram-navigation.test.mjs`、`controlReview.ui.mjs`。同一 U1 在 A、B 是不同實體頁；六張圖各點一次。另測單側有圖、都無圖及舊 HTML 原始位元組。 |
| 9 舊結果的資料缺口，半成品 | 舊 I²C 四列丟成三列，bus 名消失；缺狀態仍承諾重跑可算，GPIO 部分數量未顯示於頁首。 | 上一輪已補 GPIO 頁首標記。本輪在 `controlSignals.ts`、`ComparisonControlSignals.tsx`、`ComparisonLibrary.tsx`、`ComparisonWorkspace.tsx` 補回 bus 順序、資料不足及舊 B 圖來源未知的文字。 | `controlSignals.test.ts`、`controlPage.test.mjs`、`datasheetBatch.test.mjs`。跨 bus 同位號留兩列；只有裝置表會提示缺少順序。缺裝置、執行狀態或 GPIO 完整性時均標明。 |
| 10 同一份 netlist，接手時已完成 | 原版只說比對不會有差異，容易誤解 BOM 也相同。 | 沿用上一輪 `ComparisonWorkspace.tsx` 的指定提醒文字。 | `sourceLifecycle.ui.mjs` 逐字核對完整提示，並確認可開始比對。BOM 等其他檔仍會參與。 |
| 11 精確審查，原有紅測 | 精確跳轉把 all 留到首頁，搜尋互相干擾，跨發現的父項或子項不見。 | `filters.ts`、`useComparisonFilters.ts`、`ComparisonResults.tsx`、`ComparisonReviewTools.tsx` 及 `src/pages/Index.tsx`。新增審查搜尋參數，舊網址仍可開；以全體追蹤列計算根因關係。 | `filters.test.ts`、`reviewNavigation.test.mjs`、`tests/auditComparisonResultsCards.integration.cjs`、`controlReview.ui.mjs`。INFO 可達，返回首頁恢復原預設，各自保留搜尋字；點其他發現的子項改用其 Key。 |
| 12 手機遮擋，半成品 | 390 × 844 的原版標題在本機只分到 0 px，文字需 85.6 px；原驗收量到 9 px，兩者均截斷。設定展開時攔到 B 切換鍵。 | 沿用上一輪把版本移到工具面板的 `ComparisonWorkspace.tsx` 修改。`comparison.css` 將手機圖面設定放回正常排版，展開時向下推開內容。 | `controlReview.ui.mjs` 在 Chrome 手機模擬量標題與實際文字寬、工具鍵高度、B 中心命中元素，再實際依序點 A、展開設定、點 B 與 A。 |
| 13 相對路徑與指紋，半成品 | 原版相同輸入兩次得到不同設定指紋，來源與報表含工作暫存路徑。 | 沿用上一輪 `browser_bridge.py` 的有效設定及來源正規化，本輪修復直接呼叫端傳入既有工程檔時的相對路徑處理。 | 伺服器 `test_native_reports_keep_selected_relative_paths_and_a_stable_settings_fingerprint` 連跑兩次，比對 Excel 版本資訊、來源、findings、工作簿、JSON、CSV、TXT、HTML 及 DRAWIO。另變更規則／位址庫，確認指紋隨設定內容改變。 |
| 14 壞位址庫，半成品 | `devices: [` 或超限舊庫阻擋整次檢查。 | 上一輪已有橋接層回退。本輪補齊 `autocheck.worker.js`、`runtime.ts`、`server/autocheck_api/engine.py`、`storage.ts` 及 `ComparisonWorkspace.tsx`，執行時能到達回退流程；整庫編輯仍嚴格驗證。 | `remoteRuntime.test.ts`、`python-runtime.test.mjs`、伺服器 pytest 驗證雙板及單板、內建規則作用、原因提示與嚴格儲存。 |
| 15 圖頁，原有測資 | 同一警示可看到兩次；先看到圖才看到讀圖提示；圖區限高、×N 缺少可識別的短暫標示，純水平 Ctrl 滾輪漏算。 | `diagramViews.ts`、`ComparisonCharts.tsx`、`ComparisonWorkspace.tsx`、`comparison.css`。讀取引擎原標題、版本與時間，圖例和提醒放在圖前，全高顯示，保留水平捲動。 | `chart.test.mjs`、`controlReview.ui.mjs` 驗證段落只出現一次、圖例預設展開可收合、元素順序、縮放與定位目標。桌面實際滑過方框會加粗；減少動態時量測靜態框線、零動畫時間及零筆進行中動畫。 |
| 16 位址庫頁，原有測資 | 原版先顯示庫；只改名稱會丟掉手改 YAML；不同子資料夾同名 PDF 的簽核出處相同。 | `ComparisonLibrary.tsx`、`datasheetSelection.ts`、`browser_bridge.py`。調整四區順序，新增料號搜尋範圍及重產說明，保留草稿，簽核出處含所選相對路徑。 | `datasheetBatch.test.mjs`、`controlReview.ui.mjs`、伺服器 pytest 核對四區、改名不丟草稿、明確再產生、同名兩檔及重新整理後的出處。 |

上方的 87 項差異總表保留原稽核編號。對原先標成「已對齊」但仍有不同分支的項目，A7、A17、P缺5 與 I缺4 已改列保留差異；其餘逐項寫明已修正的條件。兩份驗收另提到，完整 DRAWIO 切換至快速繪圖時的離線圖稿交接，以及單板引擎的 findings／追蹤列投影，均超出這 16 項。本輪維持既有圖稿與單板控制表契約，這兩點仍為差異。

新產物在寫報表前即轉為所選相對路徑。開啟舊結果只做相容顯示；先前產生的原檔與備份保留當時的位元組，因此舊檔原有的路徑也會保留。舊 A 圖缺模型頁或缺該版標註索引時，沒有足夠資料建立節點連結。

### 本次調整的既有斷言

- `inputSelection.test.ts` 分別驗證自動選檔找不到 BOM、手動不使用 BOM、DSN 後備及可見的上一層。手動停用已有 BOM 時，舊斷言要求顯示「這個資料夾沒有 BOM」，現改驗明確停用及實際 DNP 行為。
- `ui.test.mjs` 依來源身分與非同步選檔路徑驗證檔案增減；`sourceLifecycle.ui.mjs` 保留原先的開始與回覆斷言，另比對送件及已存位元組。PDF 不屬於解析後的 netlist/BOM 來源統計，另以 multipart、分類結果及實際標註輸出查核 PDF。
- `python-runtime.test.mjs` 與伺服器測試將「假的 PDF 也可完成」改為起跑前擋下；另用有 PDF 檔頭的截斷檔及極端頁面驗證部分輸出。伺服器路徑斷言原會把 HTTPS 中的字串當成磁碟機，現逐次擷取真實暫存根，另檢查 Windows、POSIX 及序列化形式。
- 原始及含回覆 Excel 逐格比對改用同版引擎寫出的公式。另以合成 net 的中性對照檔判定哪些儲存格應為公式，保留對惡意公式前綴及衍生說明欄的文字型別檢查。
- `controlSignals.test.ts`、`controlPage.test.mjs`、`reviewTools.test.ts` 與 `fixtures/controlReview.mjs` 將「有頁即有框」細分為五態。舊資料、GPIO、無位址及無執行狀態都另外測試；確實有框的 fixture 提供引擎實際記錄的 `found`。缺少 bus 順序的警語改驗在表上方；已知為零的資料則仍驗證六欄空列內的原說明。
- `filters.test.ts`、`reviewEditing.test.mjs`、卡片整合與瀏覽器測試將「只可見同一發現」改驗精確發現連同同根因父項；跳子項核對目標 Key。舊搜尋網址與首頁返回後的預設也分別斷言。
- `chart.test.mjs`、`diagram-navigation.test.mjs` 將 I²C 詳細圖的編輯入口改驗為零個，同時核對陽春版編輯、下載及權限。圖例與提醒改驗在圖前、只出現一次，原始下載內容仍逐位元組核對。
- `datasheetBatch.test.mjs` 與瀏覽器簽核案例改驗已存庫、未存草稿及回執三者；原文前四段檢查只數真正的 PDF 原文段落，以免把新展開的整個候選區算成一頁。伺服器斷言改驗相對出處，並分別驗證壞庫的分析與儲存行為。

### 續作驗證環境與指令

所有測試組依序執行。最後複驗為 Node 程序配置單一可用 CPU，讓原指令逐檔執行。Windows 以暫存磁碟代號執行全套，結束即解除映射。npm 設定為離線模式，Python 使用已安裝的原生 pypdf 6.19.0，Pyodide 使用既有 wheel 快取。原版重現使用同一批假板、同一套測試與獨立的原版程式副本。

| 驗證 | 實際指令或選項 | 結果 |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit -p tsconfig.app.json` | 通過。 |
| 改動檔 ESLint | `npx eslint` 加上本次改動及新增的 39 個 JS／TS／TSX 檔 | 0 錯誤，1 項既有 Fast Refresh 警告，位於 `src/pages/Index.tsx` 原有匯出 `prepareInitialWorkspace`。 |
| 比對及導覽 | `node --test tests/comparison/*.test.ts tests/comparison/*.test.mjs tests/comparisonWorkspaceNavigation.test.mjs tests/auditComparisonResultsCards.integration.cjs` | 281／281，無略過。 |
| 真實 Chrome 介面 | `node --test tests/comparison/controlReview.ui.mjs` | 18／18，無略過。桌面 1440 × 900、手機模擬 390 × 844；輸入時另縮短可視高度。實點 A、B 各三張圖、簽核、重開、工具面板及圖面設定，並量測框線、標題及按鈕命中位置。 |
| 來源與資料保全 | `node --test tests/comparison/sourceLifecycle.ui.mjs`，設定 `AUTOCHECK_PYTHON` | 13／13，無略過。對原始報表逐檔計算 SHA-256，也逐欄核對控制表、回覆、Key 及歷程。 |
| 原生伺服器 | `python -m pytest server/tests -q`，用 `--basetemp` 指向專用暫存目錄 | 57／57。Starlette 測試客戶端有 1 項既有棄用警告。 |
| 原生 PDF 與 DRAWIO | 設定 `AUTOCHECK_PYTHON` 後執行 `node --test tests/comparison/browser-compat.test.mjs tests/comparison/drawio-engine.test.mjs` | 7／7，無略過。 |
| 真實 Pyodide | 設定 `AUTOCHECK_PYODIDE=1`、`AUTOCHECK_TEST_238902AD=1` 與本機 wheel 快取，執行 `node --test tests/comparison/python-runtime.test.mjs` | 7／7，含舊 worker 實際產出、備份和還原。 |
| 全專案單元與契約 | `node scripts/run-unit-tests.mjs` | 3,299／3,299，無略過。 |

Chrome 測得全站減少動態樣式仍保留一個極短的 transition，新圖框第一次讀取時仍是原線寬。圖頁現在明確關閉減少動態下方框的 transition。複驗讀到懸停 2.5 px、定位 3 px、零段進行中動畫，定位提示隨後解除。手機為桌面 Chrome 的觸控模擬，沒有使用實體手機或系統鍵盤。所有登入及網路服務皆使用本地替身；遠端部署與外部圖稿服務未列入這次驗證。

交付工作樹以 `57549e8d` 為基準，`git diff --check` 通過。`public/comparison/engine/` 沒有新增或修改，既有 87 個稽核編號各出現一次。這次僅交付本機工作樹及文件，沒有提交、推送、登入或部署。
