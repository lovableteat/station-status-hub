> 集中副本；原始路徑：`docs/autocheck-0540-integration.md`；程式參考基準：`478908dcaf942bc21bfaef9e646a058264b2e0e7`。歷史文件保留當時語意，先以 00_閱讀指南.md 與現行手冊判定適用範圍。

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
| `pipeline.build_design` 多了 SKU 欄兩個參數 | 橋接的檢查包裝與 DSN 轉接層接收並傳下去。網站一律用「自動選用」 |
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

## 畫面還需要的修改

資料都已備好，畫面由介面負責人調整：

| 位置 | 需要的修改 |
| --- | --- |
| 工作列的設定摘要（`ComparisonWorkspace.tsx`） | 目前寫「Power 料列入／不列」。0.5.4 的意思是「列入審查／降為 INFO」，可用 `switchesOf(profile).power` |
| Rule pool 影響筆數（`ComparisonRules.tsx`） | 加上 `impact.reasons.Power`（標「Power 件」的筆數） |
| Rule pool 重新比對的原因（`ComparisonRules.tsx`） | Power 開關改變時，Excel 與標註 PDF 也和比對當時不同，可考慮列入 |
| 審查清單與項目說明 | `dgReason` 是 `Power` 的列可用 `liveMark(dgReason, toolSeverity)` 顯示「〔Power 件，不用回覆；原 WARN〕」 |
| 審查頁的 Power 筆數說明（`ComparisonResults.tsx`） | 0.5.4 的比對收起的 Power 料是 0 筆，改寫標「Power 件」的筆數 |
| 匯出選單（`ComparisonShell.tsx`） | 若要讓使用者下載電壓來源表 CSV，加上報表鍵 `volt_src`。Excel 裡已有同樣的分頁 |

## 和桌面版刻意不同

| 項目 | 網站做法與原因 |
| --- | --- |
| -GP、PC 電容的另一種設定 | 桌面版兩種都算好存在審查資料庫，可以直接切換。網站沒有保存另一種，仍要重新比對 |
| SKU 欄 | 網站一律自動選用，沒有手動指定的畫面 |
| 下載含回覆的 Excel | 照頁面目前的測試點、Coupon、Power 開關重寫。舊頁面沒送 Power 開關時照比對當時 |
| 上線時還開著的 0.5.1 頁面 | worker 依網址的 revision（`2026-12-17.2` 以前）認出舊頁面，把 Power 件的列還原成原本的嚴重度、拿掉 Power 區塊，舊頁面照它自己的設定收起 Power 料，可以繼續比對與存檔。更早的頁面另外沿用 0.5.1 的處理 |
| 比對伺服器 | 伺服器不知道頁面版本，沒有舊頁面的處理。伺服器更新到 0.5.4 前，請使用者重新整理網頁 |

## 一致性核對

以合成板比較桌面引擎（0.5.4 原版，未加網站修正）與網站橋接：parity 板 122 筆、加入 BOM 差異、測試點、Coupon、SKU、金手指與換腳的板子 130 筆，發現、追蹤列、BOM 對照資料、Excel 12 張分頁的每一格（3,718 格與 4,043 格）都相同。這兩塊板子沒有會進電壓來源表的 net，所以沒有那張分頁。瀏覽器引擎（Pyodide）另外實跑雙版比對、單板、位址庫與規格書流程。

伺服器測試設定 `AUTOCHECK_DESKTOP` 指到桌面版資料夾時，會加跑和桌面引擎的對照。pytest 的暫存資料夾不要放在桌面版旁邊。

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

## 尚未驗證

沒有用真實公司板子驗證。畫面上的 Power 件標記與筆數尚未調整（見「畫面還需要的修改」）。比對伺服器若有人使用，需由管理者更新到相同版本。
