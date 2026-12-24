> 集中副本；原始路徑：`docs/autocheck-0540-integration.md`；程式參考基準：`c3234f7af9c5a9390c207e0e856e6676b4d6b5fd`。歷史文件保留當時語意，先以 00_閱讀指南.md 與現行手冊判定適用範圍。

# AutoCheck 0.5.4 整合

2026-12-23。來源是使用者提供的 0.5.4 更新包，內容包含 0.5.2、0.5.3、0.5.4 三次的變更。前一版見 [AutoCheck 0.5.1 整合](./docs__autocheck-0510-integration.md)。

## 引擎

- 由 0.5.1 更新為 0.5.4。`engine/manifest.json` 列 75 份檔案，revision `2026-12-23`。`sourceSha256` 是更新包裡可攜版壓縮檔的雜湊。桌面安裝、啟動與 Streamlit 畫面的檔案不發布。
- 新增四份檔案：`livestate.py`（-GP 與 PC 電容兩種設定都算好，審查頁可以直接切換）、`stuffing.py`（上件標示與 SKU 欄）、`checks/pinswap.py`（兩腳零件翻面）、`checks/voltsrc.py`（電壓來源表）。橋接程式會用到這四份，所以都發布。
- 發布前清除註解裡的人名與內部代號。去除註解後的程式與設定值和來源相同。
- 新規則五條：`STUFF_MARK_CONFLICT`（線路圖的上件標示互相矛盾）、`RAIL_VOLT_SKU`（選定 SKU 下電源的電壓推不出來）、`GND_WORD_NONZERO`、`TIE_VOLT_MISMATCH`、`VOLT_TRACE_CONFLICT`。後三條是電壓推算的警告。
- 新輸出：電壓來源表，列出名稱是地的 net、名稱不足以判斷電壓的 net，以及因 `NI_` 字首改變電壓的 net，各自的電壓從哪裡推來。板子有這類 net 時，Excel 追蹤表多一張「電壓來源表」分頁；`volt_source_<B 版名稱>.csv`（報表鍵 `volt_src`）每次都產生。只用 DSN 比對時不產生。`server/tests/test_engine051.py` 的 `test_the_voltage_source_table_reaches_the_result` 檢查兩者都到網站結果。
- 新設定：`equiv_swap_prefixes`（哪些兩腳零件翻面不算改線），設定組選項 `not_populated`（自己的「不上件」寫法）。電容耐壓規則改為額定電壓至少是工作電壓的 1.2 倍，直接比較，不再先進位到常用規格。

### 網站自己的兩項修正

| 修正 | 0.5.4 的處理 |
| --- | --- |
| 數值變更誤降（`checks/gp_suffix.py` 的 `known_difference`、`checks/diff.py`） | 上游沒有這項修正，三方合併後保留，沒有衝突 |
| 內建設定的 Power 料（`pipeline.py`、`rulepool.py`） | 上游 0.5.2 改成 Power 料一律列出、降為 INFO 並標「Power 件」，內建設定也一樣。`pipeline.py` 改用上游版本；`rulepool.live_hidden` 保留網站的那一行，只對 0.5.2 以前的比對結果生效 |

### 介面變更與橋接的調整

| 引擎變更 | 調整 |
| --- | --- |
| `pipeline.build_design` 多了 SKU 欄兩個參數 | 橋接的檢查包裝與 DSN 轉接層接收並傳下去。使用者沒有手選時用「自動選用」，手選的欄位見「比對前選上件組合（SKU）」 |
| `loader.apply_ni` 移除，改由 `stuffing.apply` 讀上件標示 | `dsn_only.py` 改用 `stuffing.apply`，不上件寫法改讀 `stuffing.not_populated` |
| `downgrade.LiveJudge`、`state_line` 多了 Power 開關與 Power 範圍 | `tracker` 請求可帶 `switches.power`（兩個是非值：零件與 BOM、接線與電壓）和 `switches.scope`。沒帶時照比對當時 |
| 降級快照多了 `power` 區塊 | `bom_export` 把整份快照交給 `rulepool.live_hidden`，0.5.4 的比對不再收起 Power 料 |
| 新規則 `RAIL_VOLT_SKU` 需要線路圖 | 只用 DSN 比對時另外替換 `checks.capv.sku_rails`，替換入口由 17 個變成 18 個 |

結果裡新增的欄位都是選用：快照的 `power` 區塊、追蹤列 `dgReason` 的 `Power`、BOM 對照每版的 `sku` 與 `dnp.by`、`dnp.any`。`storage.ts` 接受這些欄位，沒有的舊結果照常開啟。報表鍵沒有重複。

## 結果和上一版不同的地方

| 變化 | 原因 |
| --- | --- |
| Power 料（位號 PC、PR、PL、PU、PQ 等）列出來，降為 INFO 並標「Power 件」，不再收起 | 上游 0.5.2。Rule pool 打開 Power 料時照原本的嚴重度 |
| Power 料的判斷字樣變嚴格，PB、PJ、PCIE 這類不算 | 上游 0.5.2 依真實檔案調整 |
| 電容耐壓要求變低。例：6.3V 電容接 12V，要求由 25V 改為 14.4V，另寫建議規格 16V | 上游 0.5.4 改為 1.2 倍直接比較。這一列內容視為已變，舊回覆留作紀錄 |
| DSN 有 SKU 欄時自動選用，「BOM 與線路圖的 NI 標示不一致」可能多出來 | 上游 0.5.2 讀所有上件屬性與 SKU 欄 |
| 等值的兩腳零件（電阻、電容等）翻面不再列為改線 | 上游 0.5.4 |
| 腳名 `\NAME\` 的反斜線還原 | 上游 0.5.4 |
| 線路圖索引頁、PDF 報告與 Excel「版本資訊」的開關那一行多了「Power 件：…」 | 上游 0.5.2 |

## 網站前端的對應

- `rulePool.ts`：`liveJudge` 照桌面版先判斷 Power 料，再判斷測試點與 Coupon；`liveHidden` 對有 Power 區塊的比對不再收起 Power 料；新增 `powerTest`、`powerSwitches`、`liveMark`；`defaultOptions` 加上 `not_populated`。
- `ruleProfileModel.ts`：`switchesOf` 帶 Power 開關與 Power 範圍；`ruleImpact` 多一個 `Power` 計數；0.5.4 的比對存了兩種 Power 範圍，切換「自訂 Power 範圍」不用重新比對。
- `bomLookup.ts`：圖面上件標示照引擎逐個屬性判讀（Optional=I 是上件，POP?=I 不算），並列出這次用的 SKU 欄。
- `ruleNames.ts`：五條新規則的中文名稱。
- `tests/comparison/engine051.test.mjs` 用 Python 產生的資料核對以上邏輯，包括 Power 開關各種組合、Power 範圍、舊比對、上件標示與標記文字。

## 畫面的對應（已完成）

第一版文件把下面幾項列為「還需要的修改」，實際上都已經做在畫面上：

| 位置 | 現在的做法 |
| --- | --- |
| 工作列的設定摘要（`ComparisonWorkspace.tsx`） | 寫「Power 料列入／部分列入／降為 INFO」 |
| Rule pool 影響筆數（`ComparisonRules.tsx`） | 含 `impact.reasons.Power`。只算從 ERROR、WARN 降下來的列，工具原本就列為 INFO 的 Power 列不算 |
| 審查清單與項目說明 | `LoweredMark` 顯示「Power 件／測試點／Coupon」，明細標題顯示完整的「〔Power 件，不用回覆；原 WARN〕」 |
| 審查頁的 Power 筆數說明（`ComparisonResults.tsx`） | 「Power 件降為 INFO n 筆（原 ERROR a、原 WARN b）」，算法同桌面版 |
| 匯出選單（`ComparisonShell.tsx`） | 報表清單有電壓來源表（`volt_src`） |

## 和桌面版刻意不同

| 項目 | 網站做法與原因 |
| --- | --- |
| -GP、PC 電容的另一種設定 | 桌面版兩種都算好存在審查資料庫，可以直接切換。網站沒有保存另一種，仍要重新比對 |
| SKU 欄 | 和桌面版一樣，每一版的檔案表下方有「上件組合（SKU）」選單（單板檢查也有）。桌面版把選擇記在偏好設定檔；網站記在這台電腦這個瀏覽器的 `localStorage`，換電腦或清除瀏覽資料就要重選。比對伺服器模式下，要先按「依桌面版規則自動選檔」讓伺服器選過這一版的檔案才會出現選單，網站不會自己上傳 DSN；沒有選單時照自動選用比對 |
| 下載含回覆的 Excel | 和桌面版一樣跟著目前的設定組重寫（見「下載的 Excel 跟著目前設定」）。只有 -GP、PC 電容這兩個開關網站跟不上，列還是比對當時的，版本資訊多一行「尚未套用的設定」寫明。上線前就開著的舊頁面沒有送設定組，照舊只套測試點、Coupon、Power 開關 |
| 上線時還開著的 0.5.1 頁面 | worker 依網址的 revision（`2026-12-17.2` 以前）認出舊頁面，把 Power 件的列還原成原本的嚴重度、拿掉 Power 區塊，舊頁面照它自己的設定收起 Power 料，可以繼續比對與存檔。更早的頁面另外沿用 0.5.1 的處理 |
| 比對伺服器 | 伺服器不知道頁面版本，沒有舊頁面的處理。伺服器更新到 0.5.4 前，請使用者重新整理網頁 |

## 一致性核對

以合成板比較桌面引擎（0.5.4 原版，未加網站修正）與網站橋接，共四塊：

| 板子 | 內容 | 結果 |
| --- | --- | --- |
| parity | 基本板 | 122 筆、Excel 12 張分頁 3,718 格 |
| extended | 加入 BOM 差異、測試點、Coupon、SKU、金手指與換腳 | 130 筆、4,043 格 |
| features | 0.5.2 到 0.5.4 的新功能，有公司 BOM | 39 筆、13 張分頁（含電壓來源表）2,174 格 |
| features_nobom | 同一塊板子沒有 BOM，由線路圖的上件標示決定 | 47 筆、12 張分頁 2,416 格 |

四塊的發現、追蹤列、BOM 對照資料、Excel 每一格都相同。兩邊同名的報表檔也逐一比對：CSV 與文字檔逐位元組相同，Power tree、I²C 的網頁與 draw.io 檔除了桌面版自己的本機檢視器連結與產生時間以外相同。

新功能板（`tests/comparison/fixtures/board_054.py`）實際觸發的內容：地字 net 接到電源（`GND_WORD_NONZERO`）、弱名稱經 0 Ω 等電位、經串聯電阻的上界、沒有上游、兩個來源衝突（`VOLT_TRACE_CONFLICT`）、電源樹上的電壓衝突、等效兩腳對調（`PIN_SWAP_EQUIV`）與不等效的對調、反斜線腳名還原、Power 件降為 INFO（原 WARN 與原 INFO 都有）、1.2 倍耐壓直接比；沒有 BOM 時再加上通用欄與 SKU 欄的上件標示、零件值寫不上件、上件標示互相矛盾（`STUFF_MARK_CONFLICT`）與三則警告。`TIE_VOLT_MISMATCH`、`RAIL_VOLT_SKU` 這兩條規則的板子還沒做出來。

對照的基準是桌面版自己寫出的檔案。先前測試腳本拿記憶體裡的發現清單當基準，少了 Power 件的兩個欄位，板子一有 Power 件就會誤報不同，已改成讀桌面版寫出的 `findings_*.json`。

瀏覽器引擎（Pyodide）另外實跑雙版比對、單板、位址庫與規格書流程。

伺服器測試設定 `AUTOCHECK_DESKTOP` 指到桌面版資料夾時，會加跑和桌面引擎的對照；沒有設定時（雲端檢查）是網站引擎自己對自己，只能擋住橋接改壞，擋不住引擎和桌面版不同。合併新版引擎時一定要在本機指到原版跑一次。pytest 的暫存資料夾不要放在桌面版旁邊。

`server/tests/test_api.py` 的 `test_1203_desktop_and_api_agree_...` 對照的是 2026-12-03 那一版桌面工具（0.2.0），資料夾不在時會略過；本機有那個資料夾時必然失敗，和 0.5.4 無關。

## 升級核對

- 用 0.5.1 產生的結果（含 3 筆被收起的 Power 料）在新版開啟、匯出再匯入備份，內容相同。
- 同一組檔案用 0.5.4 重新比對：132 筆舊追蹤列中 131 筆的指紋相同，回覆會接續；只有電容耐壓那一筆內容已變。3 筆 Power 料現在列為 INFO 並標「Power 件」。
- 0.5.4 的結果經過 worker 的舊頁面處理後，0.5.1 頁面的檢查可以接受並存檔；沒有經過處理的結果會被舊頁面拒絕，所以這一層必須保留。

## 之後再合併新版引擎時

1. 先讀前兩份紀錄的同名章節。解壓後和 manifest 逐檔比對，清除註解裡的人名與內部代號，重新產生 manifest，更新 `runtime.ts` 的 worker revision，並在 `autocheck.worker.js` 為上一版的頁面加一層舊格式處理。
2. 重新核對橋接用到的介面：`pipeline.run`、`run_single`、`build_design`、`stuffing.apply`、`cli.write_outputs`、`write_single`、`cli._downgrade`、`lookup.build`、`bom_xlsx`、`viewer_data`、`downgrade.LiveJudge`、`state_line`、`rulepool.live_hidden`、`review.relevel_sheet`、`review_store.fingerprint`。
3. `dsn_only.py` 的 18 個替換入口逐一重驗；入口改名時 `_override` 會直接報錯。
4. `rulePool.ts`、`refdesGroups.ts`、`bomLookup.ts`、`reviewScope.ts` 是對應 Python 邏輯的前端版本，規則改變時要一起更新。
5. 確認新版仍包含數值變更修正（`test_a_known_value_change_is_never_lowered`）。

## 第二次檢查（2026-12-23）找到並修正的問題

上線後重新檢查，把桌面版 0.5.4 的每一頁和網站逐項對照，並補做新功能板的引擎對照。以下是 0.5.4 帶進來、第一次沒有發現的錯誤，都已修正並加上測試：

| 問題 | 修正 |
| --- | --- |
| 審查頁只要有任何上件提示就固定顯示「未指定 SKU 組態…」，但 0.5.4 的提示可能是上件標示互相矛盾、零件值寫不上件，或只是兩版 SKU 不同 | 改成逐則顯示引擎自己的警告（`installAlerts`）。橋接只把警告級的提示放進 `alerts` 與 `skuAlert`，資訊級的留在輸入摘要的一般行 |
| 輸入摘要把同一則警告顯示兩到三次（引擎的 `lines` 開頭就是警告，`skuAlert` 又是全部警告接起來） | `inputSummary` 每則只說一次 |
| 「兩版 BOM 都沒有」頁對每一份 0.5.4 的結果都顯示「上件與不上件標記設定已變更」 | 網站還在用 0.5.1 的預設（兩個屬性、兩種寫法）比對。改成照引擎現在的設定（`marksOf`，對應 `lookup.dnp_of`），並說出哪一部分不同。`tests/comparison/fixtures/dnp_marks.json` 由引擎產生，前端與伺服器測試都對它 |
| BOM 對照頁少一條規則：`STUFF_MARK_CONFLICT` 會列在匯出的 Excel，頁面卻不列，也不算異常零件 | `bomLookup.ts` 補上，並加測試讓頁面的規則清單跟著引擎 |
| 電源軌電壓衝突時，網站的 Power tree 比桌面版多一行「電壓來源: 電壓衝突」 | `power_tree_compat.py` 不再對這種電源軌補字 |
| 「Power 件降為 INFO n 筆」把工具原本就列為 INFO 的 Power 列也算進去，滑鼠提示也說它「降為 INFO」 | 只算原本是 ERROR、WARN 的列並分開寫；原本就是 INFO 的提示改成「工具原本就列為 INFO」 |
| 文字還在講 0.5.1：「DNP 改用 Optional=NI 判斷」、「P 開頭零件」、「請確認使用 0.5.1 版引擎」、標籤說明的滑鼠提示寫成 NEW／CHANGE／EXISTING | 都改成 0.5.4 的實際行為 |
| 單板檢查沒有指定 SKU 時，引擎的句子叫使用者去用指令列 | 橋接把那一句換成網站的說法 |

## 和桌面版的差異清單（尚未補上）

逐頁對照後，桌面版有而網站還沒有的項目，都是畫面上的說明與操作。原本的第一項（下載的 Excel 沒有「目前設定適用」欄）已在 2026-12-23 補上，見下方專節。

1. **-GP、PC 電容不能直接切換**：引擎每次比對都把另一種設定也算了一遍（`live_state`），網站沒有保存，所以切換後要重新比對。
2. **不上件寫法清單**：Rule pool 不能編輯 `not_populated`，也沒有比對前的確認（清單多標很多零件時）與「和比對當時不同」的提示。
3. **涵蓋缺口**：桌面版 0.5.2 起不再擋比對，改成暫時照開啟處理並提供「照舊關閉」；網站仍然先擋住。
4. **審查頁的說明行**：目前設定和輸出檔不同時點名是哪幾項、-GP 分級統計、Coupon 認定數量、比對時的設定讀不到的提示、Power 件筆數可以點來只看那幾筆、被設定收起的列說出原因、設定改變後沒存的草稿。
5. **審查頁的表格**：並排瀏覽的欄位較少（沒有狀態、規則、父項、負責人、A／B、圖頁），選到同一顆零件的群組時沒有摘要面板，「先前回覆」只顯示一份，修改紀錄沒有途徑與電腦兩欄，檢視器便條的文字不跟著目前設定更新。
6. **Rule pool 頁**：改 Power 開關不會提示重新比對（只看測試點與 Coupon）、沒有「復原」、強制開啟未生效不說原因、匯入後不會直接啟用、沒有「儲存後切換」。
7. **BOM 頁**：「兩版 BOM 都沒有」的表沒有「其他結果」「審查項次」兩欄與上件組合，統計卡少兩行小計。
8. **主頁**：工作列的設定摘要沒有 -GP、PC 電容與關閉的規則數。

## 比對前選上件組合（2026-12-23）

桌面版主頁的「上件組合（SKU）」（`ui_sku.py`）搬到網站。桌面版那份檔案用 Streamlit，橋接不載入它，改用引擎 `stuffing.py` 的同一組函式重寫它的判斷：

- **新的工作 `sku`**：頁面在比對前送一版的 DSN，有零件清單（pstxprt）與 BOM 時一起送，加上 `choice`（沒有 = 讓工具自己選；`""` = 手選「未指定」；欄名 = 手選那一欄）與比對會用的設定（規則設定 YAML、設定組）。橋接的 `_sku` 照桌面版 `choice()`、`block()` 回答：SKU 欄與各欄不上件顆數、通用欄位、目前用哪一欄與原因、BOM 是否決定上件、未確認上件的零件（最多列 500 顆，另附總數）、互相矛盾的零件（前 10 顆與總數）。DSN 沒有 SKU 欄時回 `{available: false}`，不顯示選單；讀不到 DSN 時另附一行原因。worker 與比對伺服器都收這個工作，檔案放在 `sku/` 底下，結果是一般 JSON。
- **比對帶入選擇**：`run` 的 `skuA`／`skuB`、`single` 的 `skuB`，只在使用者替目前這份 DSN 手選過、而且這份 DSN 還有那一欄時才送；沒送就是自動選用，和以前一樣。DSN 只比對（沒有 Netlist）也照樣帶入。
- **記住選擇**：每份 DSN（路徑、修改時間、大小）一筆，存在瀏覽器 `localStorage` 的 `autocheck:sku-choice:v1`，最新的在前，最多 30 筆。DSN 重新匯出就是新的一份，重新判斷。記住的欄位在新 DSN 裡沒有時不算數，改回自動選用，和桌面版一樣。這些資料不放進比對紀錄、輸入草稿或備份，舊分頁讀得到的儲存格式不變。
- **舊的 worker 或伺服器**：不認得 `sku` 會回錯誤，頁面當成沒有選單，照自動選用比對，不顯示錯誤。worker 網址的 `inputs` 參數改成 4，讓瀏覽器重新下載 worker。
- 單板檢查原本把引擎「請用指令列 autocheck diagram --sku」的句子改成「網站的單板檢查還不能指定 SKU」，現在改成「要看某一個 SKU，請在上方的「上件組合（SKU）」選擇」。有選單的頁面在單板檢查一定會帶 `skuB`（沒手選就是 `null`）；沒帶的是選單上線前就開著的舊分頁，那裡的句子改成請先重新整理頁面。同一份 DSN 之前手選過時，即使還沒讀完 DSN 就按開始，也照那次的選擇比對。
- 測試：`server/tests/test_engine051.py` 拿 `stuffing.peek`／`apply` 直接算的結果核對 `sku` 的回答（自動、手選一欄、手選未指定、記住的欄位已不存在），新增 `features_sku` 案例拿手選 SKU 的比對和桌面版 `pipeline.run(..., sku_a=..., sku_b=...)` 逐列、逐格核對，另測單板檢查帶 `skuB`；`server/tests/test_api.py` 測 HTTP 上傳；`tests/comparison/skuChoice.test.ts` 測選單文字、每一種說明行與記住的清單。

## 下載的 Excel 跟著目前設定（2026-12-23）

桌面版審查頁下載 Excel 時，把頁面的即時清單（`livestate.LiveView`）交給 `review.relevel_sheet`。網站原本只交嚴重度判斷器，所以關掉規則後，那些列在下載的 Excel 裡還是原本的嚴重度。現在兩邊一樣：

- **頁面多送三樣**：目前使用的設定組（`ruleProfile`，內建設定組是 `null`）、是不是管理員（`isAdmin`）、比對當時就被設定收起的列（`heldRows`）。讀得到設定組就送，舊版引擎的結果也送，這樣 Excel 和頁面的審查清單是同一份。
- **橋接 `_tracker`**：有 `ruleProfile` 這個欄位時，用比對存下的快照、當時的規則摘要與 Power 料設定建立 `LiveView`，照桌面版審查頁的規則處理：目前設定和輸出檔一樣（`behind()` 是空的）就原樣交出存檔時的 Excel，只填回覆；不一樣才改寫。
- **改寫後的 Excel**：追蹤表多一欄「目前設定適用」（是／否）。被目前設定收起的列留在表裡，嚴重度寫「不適用」，統計頁的公式不算它們。版本資訊的「審核開關」寫出測試點、Coupon、Power 件、-GP、PC 電容的狀態與下載時間；另有一行「目前設定適用」，寫有幾列不適用、審查頁另有幾筆不在這份 Excel（比對當時被收起、現在打開的列，要重新比對才會進 Excel）。列數、項次與連結不變。
- **步驟順序**：先改寫再填回覆，和 `review.export_xlsx` 一樣，新欄位才會排在「回覆來源」「批次編號」前面，和桌面版同一格。
- **-GP、PC 電容**：網站沒有保存另一種設定的結果，橋接把這兩個開關標成「這次比對跟不上」，狀態取自結果本身（有 -GP 分級紀錄就是分級；輸入辨識摘要第一行寫著 PC 電容開或關），沒有時才看比對用的設定組。目前設定和比對當時不同時，列還是比對當時的，版本資訊多一行「尚未套用的設定」說明哪一個開關、現在是什麼、要重新比對。這一行是網站才有的。
- **改寫不了時**：追蹤表和比對資料對不起來（少欄位、Key 重複或不在資料裡）就不交出檔案，訊息是「下載的 Excel 沒辦法照目前的設定重寫（原因），請重新比對一次」，和桌面版同一句。
- **舊分頁**：沒有送 `ruleProfile` 的請求照舊處理（只套測試點、Coupon、Power 開關，不加欄位），既有測試不變。儲存的比對結果、草稿與備份格式都沒有新增欄位。
- 測試：`server/tests/test_engine051.py` 的 `test_the_downloaded_copy_follows_the_set_in_use`（設定沒變、關一條規則、比對時就關掉的規則再打開、測試點與 Coupon、-GP 與 PC 電容、舊版引擎的結果、三種拒絕）；`test_the_downloaded_copy_is_the_desktop_download` 用 `tests/comparison/fixtures/direct_download.py` 照桌面版審查頁的寫法下載同一次比對，在六種設定組、兩種比對（內建設定組、關掉一條規則）下逐格比對每一個分頁，只略過兩邊各自的時間與桌面版的「下載說明」那一行。`tests/comparison/python-runtime.test.mjs` 用瀏覽器版引擎實際下載（需 `AUTOCHECK_PYODIDE=1`），另測 worker 與比對伺服器的請求不會丟掉 `null` 的設定組。

## 尚未驗證

沒有用真實公司板子驗證。登入後的正式站畫面只能由使用者查看。比對伺服器若有人使用，需由管理者更新到相同版本。
