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
| A8 | `types.ts`、`ComparisonInputs.tsx`、`comparison.css`、`ComparisonWorkspace.tsx` | `inputSelection.test.ts` 和 `controlReview.ui.mjs` 核對修改時間、KB、完整理由、同資料夾提醒、手動改選、分類失敗回退與過期回應。Chrome 實際點按兩種處理模式，核對只有點了該邊按鈕才會送分類請求。單板來回沿用相同的 A／B 檔案也遵守此規則；版本名留空時沿用 A 或 B。 |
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
| I2、I3、I缺1 | `ComparisonCharts.tsx`、`comparison.css` | `chart.test.mjs` 核對兩張都有、只剩詳細圖、只剩陽春版與整組都沒有。兩張都有時核對畫面順序與各自的 HTML。陽春版有檔時才在其工具列提供 DRAWIO。`controlReview.ui.mjs` 讀回每份下載的完整內容，並從各圖實際開啟編輯器再返回。 |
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
| A16 發現清單 | `ComparisonResults.tsx`、`filters.ts`、`useComparisonFilters.ts`、`MobileRecordCard.tsx`、`comparison.css` | `tests/auditComparisonResultsCards.integration.cjs` 對十個位號、三個追蹤 Key 的假發現逐格核對九欄、前八個位號、列序、手機卡片與第 51 筆。按「審查」後，`compareGroup` 只選中相同 gid，另一個發現的父項也不會混入。 |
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
| A缺2 | 已對齊 | 同一批有多組獨立板會提示確認，區分小型子電路。 |
| A缺3 | 保留差異 | 缺 BOM 時依上一層完整板、有 DSN 或全部視為上件給提示。上一層只檢查已獲授權的選檔範圍。 |
| A缺4 | 已對齊 | 主頁與位址庫雙向共用同一批 PDF。 |
| A缺5 | 已對齊 | B 沒有標註 PDF 時，結果頁說明補檔或查看解析提示。 |
| A缺6 | 刻意不做 | 公開頁目前只列工具與版本。公開署名及文字由使用者決定。 |
| A1 | 保留差異 | 空版本名採 A／B，專案名可自動產生。同名 A／B 仍會阻擋，帳號內存檔及兩側報表需要可區分的版本識別。 |
| A2 | 已對齊 | 各側三份必要 netlist 即可開始，BOM、DSN、PDF 可各自省略。 |
| A3 | 保留差異 | 完整組預選依原引擎按位號數與路徑排序。保留逐角色手選與混用提示，以支援分開交付的工程檔。 |
| A4 | 已對齊 | 依桌面分類器辨認 BOM 表頭、位號涵蓋及來源優先權。 |
| A5 | 已對齊 | 原理圖 PDF 的排除、回退與預選使用桌面分類器。 |
| A6 | 已對齊 | DSN 預選沿用桌面距離與路徑規則，可明選其他檔。 |
| A7 | 已對齊 | 兩側均盤點 declared CSV。計算採明選檔，其次取 B 側排序第一份。 |
| A8 | 保留差異 | 七角色依序顯示時間至分、大小、相對路徑與選取依據。未選檔時保留欄位入口，方便逐份加入、更換或停用選用檔。 |
| A9 | 保留差異 | 料號、修改時間、大小、路徑按檔名排序。瀏覽器從零份開始，允許追加、遞迴子目錄及逐份移除，方便匯入分層交付的規格書。空目錄或無 PDF 會提示。 |
| A10 | 保留差異 | 四個選用欄依桌面順序，單板省略電源域。選用區預設展開，匯出由瀏覽器下載。規則 YAML 不可改寫 I²C 庫、規格書目錄、Power 元件庫或發布路徑，這些資源受該次工作的隔離範圍約束，設定雜湊也可能不同。 |
| A11 | 保留差異 | 一次工作最多 1000 檔、單檔 64 MiB、合計 128 MiB；規則庫 YAML 2 MiB。位址庫批次逐份送入引擎。上限用於限制瀏覽器記憶體與伺服器請求量。 |
| A12 | 保留差異 | 輸入完整性預設展開；引擎警告集中在「解析與輸出提示」。部分輸出失敗時仍提供成功產物，以便查核。 |
| A13 | 保留差異 | 選檔區可直達位址庫，結果有審查與圖頁入口。全域導覽也能開啟無圖頁，以便選其他結果或開始單板檢查。 |
| A14 | 保留差異 | 嚴重度預設 ERROR 與 WARN。取消最後一項等於不篩，網址可重開全部嚴重度。 |
| A15 | 保留差異 | 首頁預設 NEW 與 CHANGE。清空等於全部，沿用共用篩選列與舊連結的行為。 |
| A16 | 保留差異 | 每個發現一列，按引擎順序顯示八欄與前八個位號。網站另有審查操作、50 筆分頁及手機卡片，以便直達同一發現的追蹤列。 |
| A17 | 已對齊 | 原始 Excel 與含當日回覆 Excel 分開下載；舊備份保留其中實際存入的原檔。 |
| A18 | 保留差異 | 頁首顯示版本，選檔依據、DNP 與 DSN 用途可在輸入區及說明查看。伺服器自動選檔需點按，以免僅瀏覽就傳送工程檔。 |
| R缺1 | 已對齊 | 開啟之前的結果會提示原檢查時間及重跑後保留回覆。 |
| R1 | 保留差異 | 依檢查時間排序。結果選單供所有工作區共用，包含單板，只有一份也顯示，以利辨識目前來源。 |
| R2 | 已對齊 | 子項數及進度依父子關係統計，處置逐 Key 保存。 |
| R3 | 保留差異 | B 缺圖仍可開並排的逐筆表單，逐側說明缺圖，讓可用的一側與回覆繼續工作。 |
| R4 | 保留差異 | 並排與批次共用可分享的網址條件，初始為 ERROR 與 WARN。清空多選等於不篩，切換視圖可延續審查範圍。 |
| R5 | 已對齊 | 單一處置欄含全部、未填、已填及五種實際處置，舊網址可重開。 |
| R6 | 保留差異 | 搜尋另涵蓋頁名、Pin、工具細節、處置與備註，以保留原有查詢與連結。 |
| R7 | 已對齊 | 缺框或框狀態未知的子項預設摺疊，符合條件的子項可帶出父項。 |
| R8 | 已對齊 | 在篩選範圍內還原已摺疊的上次審查項，範圍外不強行帶入。 |
| R9 | 保留差異 | 項次選單有中文規則名，相同 RefDes 可循環跳轉。找不到同位號時加提示，以交代操作結果。 |
| R10 | 保留差異 | 提供三個固定高度，預設「配合螢幕」，兼顧桌面及手機可視高度。 |
| R11 | 保留差異 | 預設 300%，保留四種固定倍率。「符合視窗」按容器繪圖；缺中心座標時用可驗證的頁碼與寬度定位。外開依產物索引提供頁碼，舊索引可嘗試具名目的地。 |
| R12 | 保留差異 | 自動量 A、B 各側容器實際寬度。桌面手選的螢幕寬度不適用於分割視窗與手機旋轉。 |
| R13 | 已對齊 | 目前列可查看規則、位號、版本狀態、Key、兩側定位及展開的工具細節。 |
| R14 | 保留差異 | 子項七欄可核對；所有在範圍內的子項都有跳轉，方便處理第九筆以後的子項。 |
| R15 | 保留差異 | 下方清單可選列同步兩圖，沿用網站的分頁、欄位合併與手機版。完整 Key 在目前列及批次表可查。 |
| R16 | 保留差異 | 未定位保留該側上次成功的圖，第一次未定位顯示說明。舊資料另外嘗試具名目的地，以便開啟早期備份。 |
| R17 | 保留差異 | 負責人及預計版次最多 120 字、備註 10000 字，填寫日依台北時間；與帳號儲存及跨裝置匯出契約一致。 |
| R18 | 已對齊 | 最末筆可儲存並停在原位，回報實際寫入格數及時間。 |
| R19 | 保留差異 | 批次表有 17 欄及高度選項。網站每頁 50 筆，空結果保留表頭與說明，符合持久篩選標準。 |
| R20 | 保留差異 | 「看圖」切入同一 Key 的並排畫面，方便同時核對 A／B 與回覆。批次處置即存、文字離欄後存。 |
| R21 | 保留差異 | 最近 200 筆列時間、完整 Key、欄位及前後值，零筆仍有說明。各審查模式可查看同一歷程。 |
| R22 | 保留差異 | 回覆按帳號、專案及版本識別保存。`BOM_REF_UNRESOLVED` 與 `BOM_ALT_ORPHAN` 使用穩定雜湊，避免 BOM 換序或共用位號造成錯配。這兩類 Key 不直接跨桌面版本互換。 |
| R23 | 已對齊 | 舊結果缺少名稱字典時查隨附中文字典，未知代碼保留。 |
| P1 | 保留差異 | 圖頁可發起單板、沿用 A／B 或選另一板，完成回原頁。輸入及權限檢查共用比對工作區，選檔毋須另寫一套。 |
| P缺1 | 已對齊 | 圖頁的待確認數可直達同次單板的控制審查。 |
| P2 | 保留差異 | 圖頁依已儲存結果與選取版本顯示。缺圖時保留該結果並說明原因，避免無聲跳到另一張板。 |
| P3 | 已對齊 | 放大與縮小採乘除 1.25，範圍 20–400%，可回 100%。 |
| P缺2 | 已對齊 | 符合寬度依容器與原圖寬度計算，上限 150%。 |
| P缺3 | 已對齊 | 圖面支援 Ctrl 加滾輪，每格乘除 1.1。 |
| P缺4 | 已對齊 | 各圖在瀏覽器分別記住倍率。 |
| P4 | 已對齊 | 內部 net 有總數、展開控制與定位，零個時省略控制。 |
| P5 | 已對齊 | 網頁圖與 Excel 使用引擎電壓格式及來源細節，早期缺值圖可依相容資料補顯。 |
| P6 | 保留差異 | 點 RefDes 開正確版本的標註 PDF 實體頁。頁內使用瀏覽器檔案連結，下載稿使用同目錄相對連結。 |
| P缺5 | 已對齊 | 圖頁顯示引擎圖例、Excel 對應及重跑說明。 |
| P缺6 | 已對齊 | 單板及 A 版未產生 Power Tree 各有條件提示。 |
| I1 | 已對齊 | 從 I²C 頁發起單板後回到 I²C 頁，載入本次結果。 |
| I2 | 保留差異 | 詳細圖在前、簡圖在後，各自可縮放。只有一張時仍呈現可用圖，保留部分完成的產物。 |
| I3 | 已對齊 | 陽春版的 DRAWIO 只在有對應簡圖與檔案的區塊提供。 |
| I缺1 | 已對齊 | 只有詳細圖時提示重跑產生簡圖。 |
| I缺2 | 保留差異 | B 版列 declared 檔名及不符數。獨立 A 圖依 A 的 netlist 推導，若有宣告檔則提示到 B 版核對，避免誤標對照來源。 |
| I缺3 | 已對齊 | 可核對 strap、SDA／SCL、規則層級與 Excel 逐列查法。 |
| I缺4 | 已對齊 | 陽春版有接點、跨線、DNP、位址及 RefDes 的讀圖說明。 |
| L1 | 保留差異 | 缺位址表清單取自使用者所選結果，避免按靜態 CSV 修改時間意外選到別張板。 |
| L2 | 保留差異 | 依引擎 bus／裝置逐列，跨 bus 保留兩列。額外顯示 bus，顆數依位號去重，方便辨識重複出現的裝置。 |
| L3 | 保留差異 | 分別說明未執行、停用、失敗、舊資料不足、無 bus 或確實零缺料，避免將未知當成已有答案。 |
| L4 | 保留差異 | 選單按檔名排序、預設第一份，名稱取檔名 stem。支援子目錄，同名才加相對資料夾，以免兩份規格書互相覆蓋。 |
| L5 | 已對齊 | 自填 regex 優先，留空使用引擎從檔名推導的家族規則與邊界。 |
| L6 | 保留差異 | 每份規格書各留一份草稿，可逐份、批次或單獨重試，方便整批核對。切換分頁會保留，整頁重載後清除。 |
| L缺1 | 已對齊 | 所有引擎辨識警告逐條列在候選 YAML 上方。 |
| L7 | 保留差異 | 標題列所有命中頁，原文取前四頁，每頁最多 6000 字。四頁預設全展開，便於逐列核對。 |
| L8 | 保留差異 | 自動驗證、覆蓋提醒與簽核回執已對齊。預填目前帳號顯示名稱，可自行修正，另需勾選已對照 PDF，保留人工簽核門檻。 |
| L9 | 保留差異 | 個別壞項目具名略過。整份 YAML 的格式、安全限制及整庫儲存仍嚴格檢查，避免把壞資料存回使用者庫。 |
| L10 | 保留差異 | 七欄、位址格式及列序對齊引擎。驗證狀態用「已驗證／待核對」文字，保留可見條件標籤與舊網址。 |
| L11 | 保留差異 | 依目前模式顯示瀏覽器處理或收件伺服器主機，符合兩種實際處理位置。失敗紀錄與回報的既有說明見使用指南。 |
| C1 | 保留差異 | 控制頁有單板入口、來源選擇與再跑一張，沿用共用選檔區及返回流程。 |
| C2 | 保留差異 | 結果帶板名、時間及可取得的執行狀態，輸入與引擎提示可到同次比對結果查閱。舊結果無狀態時明示資料不足。 |
| C3 | 保留差異 | 四表沿用引擎欄位與排序，增設搜尋、條件、版本、操作、每頁 50 筆及行動卡片，便於定位與回審。 |
| C4 | 保留差異 | 空表依執行狀態與 GPIO 設定說明，另有清單篩選至零的提示，讓讀者能分辨原因。 |
| C5 | 已對齊 | 比對 B 板也保留完整 GPIO 清單，可與同板單板結果逐格對照。 |
| C6 | 已對齊 | 單板與雙板分別使用對應的標註索引與實體頁碼，區分有框、只有定位與無定位。 |
| C7 | 保留差異 | 控制頁提供 Excel、標註 PDF 下載與缺檔理由，也保留另開 PDF，方便對圖時繼續審查。 |
| C8 | 保留差異 | 八條已知極限預設展開，讓審查時能直接看到。未分類 net 與 rail hits 可在頁面查閱，毋須另外開 Excel。 |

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
| `datasheetBatch.test.mjs`，切換候選並簽核 | 更改整庫 YAML 後等待新一輪驗證。簽核次數僅計入有候選、且非 `validateOnly` 的請求，因為唯讀驗證也帶候選 YAML。仍須恰好儲存一次、只含選定候選、使用最新編輯內容，並新增實際回執的斷言。 |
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
