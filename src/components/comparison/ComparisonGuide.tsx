import { useState, type ReactNode } from "react";
import { ChevronDown, CircleHelp, ClipboardCheck, Download, FolderOpen, Info, ListChecks, PenLine, Play, TriangleAlert, Undo2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * First-use guide for AutoCheck. Every statement mirrors behaviour in this
 * module (files.ts, ComparisonInputs, ComparisonWorkspace, ComparisonResults,
 * backup.ts, storage.ts, the library and feedback panels) or the engine under
 * public/comparison (worker limits, pipeline input issues, DRC status tags).
 * Each claim was checked against that source; update the text when the
 * behaviour moves.
 */

type Note = { tone: "warn" | "info"; text: string };
type FlowStep = {
  icon: LucideIcon;
  title: ReactNode;
  sub?: string;
  notes?: Note[];
  /** Label on the arrow coming into this step. */
  via?: string;
  phase: "before" | "after";
  shape?: "terminal";
};

const PREPARE: FlowStep[] = [
  { icon: PenLine, title: "確認比對名稱（選填）", sub: "留空時會用欄位內提示的名稱。", phase: "before", shape: "terminal", notes: [{ tone: "info", text: "剛跑完可沿用來源重跑。切換已存結果、匯入備份或按「新比對」後，請為目前這份工作重新選檔。" }] },
  { icon: FolderOpen, title: "選 A 舊版、B 新版", sub: "完整檢查請每版選同一資料夾的三份 Netlist。沒有 Netlist 時，兩版各放一份 DSN 可比零件與屬性。", phase: "before", notes: [{ tone: "info", text: "版本名稱留空時使用 A、B。兩版即使只有大小寫不同也算同名。請避開檔名禁用符號，結尾不能是句點或空白。" }, { tone: "info", text: "瀏覽器選檔完成後就能開始。伺服器模式可先按自動選檔查看結果，也可以直接按開始，讓伺服器先選檔再比對。" }, { tone: "info", text: "檔案不在同一個資料夾，就用各列的「選擇檔案」逐份放入，已選的會保留" }, { tone: "warn", text: "重選資料夾會整版換掉" }] },
];

const RUN: FlowStep[] = [
  { icon: Play, title: "按「開始比對」", sub: "比過的會顯示「重新比對」", via: "可以", phase: "before", notes: [{ tone: "warn", text: "輸入檔相同會自動接續回覆。檔案有變時先選要接續哪一次。輸出不完整時會另存一份。" }] },
  { icon: ListChecks, title: "看完成總覽", sub: "依序前往審查、BOM 異常、未列入 BOM 的零件與控制訊號", via: "比完", phase: "after" },
  { icon: ClipboardCheck, title: "並排看圖或批次填回覆", sub: "逐筆按儲存，勾選兩筆以上可一次回覆", phase: "after" },
  { icon: Download, title: "匯出備份", sub: "下載 .autocheck.zip", phase: "after", shape: "terminal", notes: [{ tone: "warn", text: "換電腦要接續審查，請先下載完整備份" }] },
];

const FILE_CHIPS: Array<{ level: "required" | "suggested" | "optional"; label: string; files: string[] }> = [
  { level: "required", label: "完整檢查必要", files: ["Netlist 三份 .dat"] },
  { level: "suggested", label: "強烈建議", files: ["BOM 用料表"] },
  { level: "optional", label: "選用", files: ["電路圖 PDF", "DSN 設計原檔", "I²C 圖對照 CSV", "IC Datasheet 規格書", "進階規則設定"] },
];

const FILE_RULES: Array<[string, string]> = [
  ["Netlist 連線資料（完整檢查必要）", "pstxnet.dat：記錄哪些接腳連在同一條線上"],
  ["Netlist 零件資料（完整檢查必要）", "pstxprt.dat：記錄元件名稱與零件資料"],
  ["Netlist 接腳資料（完整檢查必要）", "pstchip.dat：記錄元件接腳定義"],
  ["零件用料表 BOM（強烈建議）", "引擎會辨識 .xls、.xlsx、.htm、.html、.csv、.bom、.txt 的表頭格式。"],
  ["電路圖 PDF（選用）", "每一版可放入從 OrCAD 匯出的線路圖 PDF。若標註失敗，請到「解析與輸出提示」查看版本、檔名及原因。"],
  ["I²C 圖對照 CSV（選用）", "使用 i2c_map_declared 開頭的 CSV。B 版有多份時依路徑排序取第一份，也可以在選用工具另行指定。"],
  ["電路設計原檔 DSN（選用）", "OrCAD .dsn 提供頁面標題與變更紀錄。兩版只放 DSN 時，也可比零件增減與屬性。"],
];

const STATUS_MEANINGS: Array<[string, string]> = [
  ["改版差異", "A 到 B 之間元件、BOM、連線的變動"],
  ["新增問題", "新版才有的規則問題"],
  ["既有問題", "舊版就有的問題，一樣要看"],
];

const TABS: Array<[string, string]> = [
  ["比對檢查／審查追蹤", "先看每個發現，再按「審查」查看該發現的追蹤列。可選並排瀏覽、批次填寫或結果清單。"],
  ["BOM 對照", "逐顆看兩版 BOM 的料號、值、尺寸與耐壓。預設只列異常零件，搜尋會查全部零件。"],
  ["兩版 BOM 都沒有", "圖上有、兩版 BOM 都沒列的零件，依圖面的不上件標示分類。這只表示 BOM 沒有列入。"],
  ["Rule pool", "調整規則開關、I²C／SMBus 速度，或匯入 JSON 規則檔。設定組保存開關與比對選項，可獨立匯出。"],
  ["Power Tree", "沿著方框查看電源上下游。內部 net 開關旁會顯示全圖總數。點框內的數字可展開並定位該轉換元件。B 版圖也收在 Excel「Power tree 圖」分頁。"],
  ["I²C Map", "用工具列切換詳細圖與陽春版。詳細圖可查看 strap、位址及宣告檔的對照結果，陽春版用來看 bus、裝置與電阻。兩張圖可分別縮放及下載，陽春版也可下載 DRAWIO。I²C 目前是測試狀態，規則全部 INFO。Excel「I2C map」分頁可逐列核對。"],
  ["位址庫", "與比對檢查共用所選的規格書。逐份核對 PDF、修正候選規則，再簽核並重新比對。"],
];

const FAQ: Array<[string, string]> = [
  ["圖太大或看不清楚怎麼辦？", "按「符合寬度」調整圖面，或用放大與縮小按鈕在 20% 到 400% 間查看。游標放在圖面時也能按住 Ctrl 滾動滾輪。「100%」會還原原始大小。三種圖各自記住倍率。讀圖說明在右上角的「圖例」。"],
  ["如何只看一張板子的圖？", "在 Power Tree 或 I²C Map 按「只畫單板圖」選資料。版本名稱留空會使用資料夾名稱，只有個別檔案時使用 BOARD。完成後停在單板的完成總覽，可前往三張圖與控制訊號。電源域 CSV 只在 A／B 比對時使用。"],
  ["改了規則開關，清單卻沒有變", "這次比對沒有命中規則時，筆數不會變。切換 -GP 時，改名項目可能只改變嚴重度，請勾選 INFO 查看。切換 PC 電容會立即更新去耦檢查。舊結果沒有保存另一種設定的資料，或強制開啟了當時未執行的規則時，Rule pool 頁尾會提示「重新比對」。"],
  ["為什麼 Power 料都是 INFO", "電源件（位號 PC、PR、PL、PU、PQ、PD 等，稱為 Power 料）預設降為 INFO，標示「Power 件」，不用回覆。到 Rule pool 的「比對選項」打開「Power 料」後會回到原本的嚴重度，清單立刻更新。0.5.4 以前的結果是不列出，打開後才出現。"],
  ["電容耐壓怎麼算", "額定電壓要大於等於跨壓的 1.2 倍，直接比，不再往上取整。例如 12V 的線需要 14.4V，建議用 16V。電壓讀不出來的線會列在 Excel 的「電壓來源表」與 volt_source CSV，寫出電壓從哪裡來或為什麼不知道。"],
  ["關掉規則後，檢查還會跑嗎", "會。關掉規則只是不列入審查，打開後不用重新比對就會出現。標註 PDF、報告和原始 Excel 維持比對當時的設定，要更新請重新比對。"],
  ["上次選的資料夾可以直接用嗎", "Chrome 和 Edge 可以。用「選擇資料夾」選過後，到「選檔紀錄」載入，允許讀取即可。零散檔案、其他瀏覽器或內容已變的資料夾要重新選。"],
  ["重新比對會蓋掉什麼", "每次執行都會另存一筆，比對名稱和版本相同也不會覆蓋。上方「已儲存的比對結果」可依編號、名稱或時間找回。輸入檔相同時可接續審查，輸入有變時請依提示確認。"],
  ["沒有 Netlist，只有 DSN 和電路圖 PDF 可以比嗎？", "可以。兩版各放一份 DSN，可比零件增減與屬性。兩版都有 BOM 時也比用料差異，有電路圖 PDF 就能標註。線路連接、基本 DRC、電容耐壓、短路／開路、BOM 與線路的一致性、Power Tree、I²C Map、控制訊號 PU／PD 都沒有檢查。"],
  ["少了 BOM 或電路圖 PDF 還能比對嗎？", "可以。兩版各有完整 Netlist，或各有可讀的 DSN 就能比對。選為電路圖的檔案必須是 PDF。缺 BOM 時會略過用料表檢查，有 DSN 就改看零件屬性（Optional、POP? 等通用欄位與 SKU 欄）判斷不上件。缺 B 版線路圖 PDF 時仍會產生比對報表。"],
  ["Excel 裡填的回覆能匯回來嗎", "請在審查追蹤填寫回覆。到「報表與完整資料」下載（預設展開），可選原始 Excel 或附台北日期的含回覆副本。"],
  ["換電腦後位址規則不見了", "匯入備份不會帶回位址庫。換電腦前先到「位址庫」→「使用者位址庫 YAML／匯入匯出」按「匯出 YAML」，到新電腦匯入後按「驗證並儲存」。"],
  ["舊頁面打不開新的備份", "2026-12-16 以後匯出的備份要用新版頁面開啟，請重新整理網頁。之前匯出的備份仍可匯入。"],
  ["右上角寫「唯讀」", "這個帳號沒有編輯權限：能看這個瀏覽器存過的比對、能匯出備份，不能比對、回覆或匯入。"],
  ["比對引擎載入失敗", "看到「無法載入比對引擎」或 Failed to fetch，多半是連不到 cdn.jsdelivr.net 或 PyPI，確認網路後重新整理。"],
  ["比對失敗了，要把 LOG 傳給誰", "不用傳。比對、單板檢查、下載 Excel 追蹤表、匯出或匯入備份失敗時，畫面會直接說明原因，系統同時把原因、檔名、讀不出來那份檔案的開頭幾行和引擎訊息自動記到後台。管理員在「意見收集 → 回報管理」把來源選「自動失敗紀錄」，就看得到每個人的每一次失敗。連不上後台時紀錄先留在這台電腦，之後自動補送。"],
  ["「本機處理」是什麼", "比對預設在這台電腦的瀏覽器裡算，第一次會下載執行套件。從「更多」選單可以改成「送到比對伺服器處理」：填入公司架好的 AutoCheck 比對伺服器位址（需要的話加 API token）、按「測試連線」再儲存，之後檔案會上傳到那台伺服器計算，瀏覽器只收結果，不必下載套件。比對結果的保存方式由「私人雲端保存結果與 PDF、Excel」決定。"],
];

function FlowNotes({ notes }: { notes?: Note[] }) {
  if (!notes?.length) return <div className="comparison-flow-notes" />;
  return <div className="comparison-flow-notes">
    {notes.map(note => <p key={note.text} className="comparison-flow-note" data-tone={note.tone}>
      {note.tone === "warn" ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />}
      <span>{note.text}</span>
    </p>)}
  </div>;
}

function FlowRow({ step, number }: { step: FlowStep; number: number }) {
  const Icon = step.icon;
  return <li className="comparison-flow-row" data-phase={step.phase}>
    {step.via && <span className="comparison-flow-via">{step.via}</span>}
    <div className="comparison-flow-node" data-shape={step.shape}>
      <span className="comparison-flow-number" aria-hidden="true">{number}</span>
      <div><strong>{step.title}</strong>{step.sub && <small>{step.sub}</small>}</div>
      <Icon className="comparison-flow-icon" aria-hidden="true" />
    </div>
    <FlowNotes notes={step.notes} />
  </li>;
}

export function ComparisonGuide({ processing }: { processing: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" className="comparison-guide-trigger" title="使用說明：怎麼準備檔案、怎麼看結果" onClick={() => setOpen(true)}><CircleHelp />使用說明</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="comparison-guide-dialog">
        <DialogHeader>
          <DialogTitle>AutoCheck 使用說明</DialogTitle>
          <DialogDescription>比對兩版工程檔，在檢查結果選一個發現，再到審查追蹤逐筆回覆。</DialogDescription>
        </DialogHeader>

        <section className="comparison-guide-examples" aria-label="新增操作說明">
          <h3>各頁怎麼用</h3>
          <p><strong>找頁面</strong>：電腦版用左側選單，分成比對流程、查料、線路圖表、規則與資料庫、工具。手機用最上方的頁面選擇鈕。工作列可切換已儲存的比對、查看審查進度、匯出與開始新比對。</p>
          <p>在 <strong>Rule pool</strong> 用「規則檔」匯入 JSON，預覽新增、移除和修改的內容後再套用。雙板比對時可勾「這次不帶規則檔」。更換檔案後要重新比對，原先的紀錄會保留。</p>
          <p>設定組會記住規則開關和 I²C／SMBus 速度。可能漏掉檢查的變更會先請你確認，確認前保留原檢查。關閉測試點或 Coupon 後，仍保留 ERROR 和受保護的項目。</p>
          <p>規則檔缺少判斷所需的資料時，審查頁會另外顯示「無法判定」的筆數。展開即可查看原因，這些項目不計入待回覆。若規則內容改過，請查看先前回覆後重新確認。</p>
          <p><strong>BOM 對照</strong>：按一顆零件，右邊列出兩版規格、資料來源、BOM 原文與相關審查項次。按「匯出 Excel」可下載五張表。0.5.1 以前的結果沒有這些資料，重新比對後可用。</p>
          <p><strong>單板檢查</strong>：在比對檢查選「單板檢查」，選三份 Netlist .dat 後按「開始單板檢查」，會畫出 Power Tree、I²C Map，並列出控制訊號的上下拉現況。BOM、DSN 與 PDF 選用；沒有 BOM 的結果會保留輸入提醒。可沿用已選 A／B 資料，不必先完成兩版比對。</p>
          <p><strong>控制訊號 PU／PD</strong>：「控制訊號」分頁列出名稱像 PRSNT、EN、RST、PG、ALERT、INT 的訊號在板子上有沒有上件的上下拉。「待確認」是經 connector 出板、而本板沒有上件上下拉的訊號，是請人確認的候選，不是判定設計錯誤；另有「無法判定」「GPIO」「全部」三張清單。電腦版右邊會列出選中訊號的全部資料。單板有產生標註圖時，「看圖」會說明找到 net 名、相關零件、只有頁碼或未定位。舊圖若缺少框選紀錄，會顯示資料不足。舊結果的 GPIO 數字若標「部分」，表示只保存了部分清單。A／B 比對顯示 B 版的結果，有追蹤 Key 的列可以按「審查」前往同一筆項目填寫處置。</p>
          <p><strong>I²C 位址庫</strong>與「比對檢查」共用規格書。{processing} 清單按檔名排序，顯示料號、修改時間、大小及路徑。規則名稱預設用檔名，同名時才加上資料夾。料號規則用來搜尋 symbol VALUE、BOM 主料及替代料，請填得夠明確。改名稱或規則後，手改的 YAML 會保留，按「產生這份候選規則」才會重新產生。</p>
          <p>產生候選後，先讀 YAML 上方的辨識警告。標題列出全部命中頁，前四頁原文會展開。修改 YAML 會自動驗證，錯誤及同名覆蓋提醒列在下方。核對 PDF、勾選確認並填寫簽核人，再按「簽核並儲存」。這個動作只把該筆規則加入已存的位址庫。整庫 YAML 編輯器的草稿需另按「驗證並儲存」。回執會列出規則名稱、簽核人與日期，回到比對重新執行後生效。切換分頁會保留草稿，重新整理網頁會清除草稿。</p>
          <p>比對遇到個別壞規則會略過，筆次及名稱列在「解析與輸出提示」。整份已存 YAML 無法解析或超出限制時，會使用內建位址庫繼續，並在同一處說明原因。位址庫的「驗證並儲存」要求每筆合格。</p>
          <p><strong>檢查結果</strong>每個發現一列，最多列出前 8 個 RefDes。預設顯示 ERROR、WARN 的新增問題與改版差異。按「審查」後，可用「發現」標籤確認目前追蹤哪一組。直接開啟審查時預選 ERROR 和 WARN。從發現或追蹤 Key 跳入時可以查看該筆 INFO。兩個分頁各自保留搜尋字。「全部清除」會從網址同步移除限制，重新整理也能看見全部。</p>
          <p><strong>已儲存的比對</strong>依檢查時間排序。開啟舊結果時可核對提醒中的時間，查看的圖也是那次產生的。手機的引擎版本與修訂日期在「AutoCheck 工具」裡。輸入檔相同時重新比對，已填的回覆與修改紀錄會保留。</p>
          <p><strong>並排瀏覽</strong>：A／B 依相同追蹤項次跳到標註位置，預設 300%。兩張圖一起縮放與移動，可關閉「同步移動」和「翻頁連動」分開看。按圖上的標籤可跳到該筆。「跳到項目」可輸入 #編號或 RefDes。「版面」可調整清單寬度與圖高，手機收在「工具」裡。存到最後一筆會停在原位。</p>
          <p><strong>批次填寫</strong>：可在表格內左右捲動查看 17 欄。處置選好就存，負責人、預計版次與備註離開欄位後儲存。失敗會保留草稿，可按「儲存全部草稿」重試。兩種方式寫入同一份回覆，保留填寫日期和修改歷史，匯出的 Excel 也會更新。</p>
          <p><strong>同根因與篩選</strong>：沒有框或框選狀態未知的子項預設摺疊。子項表會列出同根因的所有子項。即使屬於別的發現，也能按「看 #項次」跳到該筆。子項不計入進度。狀態、嚴重度與規則可以複選，處置可選未填、已填或指定處置。</p>
          <p><strong>兩版圖稿</strong>：切換 A、B 後，有標註連結的 RefDes 會開啟該版 PDF 的對應頁。各圖可下載 HTML。要編輯 Power Tree 或 I²C 陽春圖，請按該圖的「編輯此圖」。單板結果只顯示這張板子。</p>
        </section>
        <section className="comparison-guide-examples" aria-label="檔案準備範例圖">
          <h3>照這樣準備兩個版本的檔案</h3>
          <p>依資料夾與檔案截圖整理的範例；資料夾名稱可以不同，系統會依內容與檔案路徑選檔。點圖可放大。</p>
          <div className="comparison-guide-example-grid">
            <figure><a href={`${import.meta.env.BASE_URL}comparison/guides/revision-folders.svg`} target="_blank" rel="noopener noreferrer" aria-label="放大版本資料夾範例圖"><img src={`${import.meta.env.BASE_URL}comparison/guides/revision-folders.svg`} width="640" height="360" alt="EVT 版本資料夾內放 BOM、Netlist、Schematic 子資料夾，分別準備用料表、三份 DAT、電路圖 PDF。" /></a><figcaption>每版各選一個資料夾。完整檢查需要三份 Netlist，只比零件與屬性可各放一份 DSN。強烈建議另放 BOM。</figcaption></figure>
            <figure><a href={`${import.meta.env.BASE_URL}comparison/guides/netlist-files.svg`} target="_blank" rel="noopener noreferrer" aria-label="放大 Netlist 檔案範例圖"><img src={`${import.meta.env.BASE_URL}comparison/guides/netlist-files.svg`} width="640" height="360" alt="Netlist 必須包含 pstxnet.dat 連線資料、pstxprt.dat 零件資料、pstchip.dat 接腳資料。" /></a><figcaption>完整檢查要放齊 Netlist 三份 .dat；元件規格書 IC Datasheet 是選用。</figcaption></figure>
          </div>
        </section>

        <section className="comparison-flow-wrap" aria-label="操作流程">
          <ol className="comparison-flow">
            {PREPARE.map((step, index) => <FlowRow key={index} step={step} number={index + 1} />)}
            <li className="comparison-flow-row is-decision" data-phase="before">
              <div className="comparison-flow-node" data-shape="decision">
                <span className="comparison-flow-diamond" aria-hidden="true" />
                <div><strong>比對按鈕能按嗎？</strong></div>
              </div>
              <div className="comparison-flow-branch">
                <span className="comparison-flow-branch-arrow">不能</span>
                <div className="comparison-flow-branch-box">
                  <p><strong>看按鈕旁那行字</strong>照著改</p>
                  <small><Undo2 aria-hidden="true" />改好就能按</small>
                </div>
              </div>
            </li>
            {RUN.map((step, index) => <FlowRow key={index} step={step} number={PREPARE.length + index + 1} />)}
          </ol>

          <div className="comparison-flow-files">
            <span className="comparison-flow-files-title">要放的檔案</span>
            {FILE_CHIPS.map(group => <span key={group.level} className="comparison-flow-file-group" data-level={group.level}>
              <em>{group.label}</em>
              {group.files.map(file => <code key={file}>{file}</code>)}
            </span>)}
          </div>
        </section>

        <details className="comparison-guide-more">
          <summary>詳細說明與常見問題<ChevronDown aria-hidden="true" /></summary>
          <div className="comparison-guide-grid">
            <section aria-label="會抓哪些檔案">
              <h3>會抓哪些檔案</h3>
              <dl className="comparison-guide-pairs">
                {FILE_RULES.map(([role, rule]) => <div key={role}><dt>{role}</dt><dd>{rule}</dd></div>)}
              </dl>
              <p className="comparison-guide-note">引擎會從同資料夾的完整 netlist 中選零件數最多的一組，依表頭與位號比對選 BOM，並依檔名及路徑選 PDF、DSN。每列列出修改時間、大小與選檔理由。可用下拉選單或「更換」手動指定。新增、移除或更換來源會重新選檔。伺服器模式可按各版的「依桌面版規則自動選檔」，直接開始則先送出候選檔來選檔。兩種方式都保留手動指定的檔案。自動選檔時，只有檔名的候選檔不占傳輸額度。正式比對合計 A、B、選用工具與 Datasheet 的實際輸入。每次最多 1000 份，單檔 5 GiB，合計 16 GiB。</p>
            </section>

            <section aria-label="結果怎麼看">
              <h3>結果怎麼看</h3>
              <dl className="comparison-guide-pairs">
                {TABS.map(([tab, purpose]) => <div key={tab}><dt>{tab}</dt><dd>{purpose}</dd></div>)}
              </dl>
              <dl className="comparison-guide-pairs comparison-guide-status">
                {STATUS_MEANINGS.map(([status, meaning]) => <div key={status}><dt>{status}</dt><dd>{meaning}</dd></div>)}
              </dl>
            </section>

            <section aria-label="存檔與備份">
              <h3>存檔與備份</h3>
              <ul>
                <li><strong>自動存檔</strong> 每次完成會在此瀏覽器保留獨立紀錄。正式登入後，預設也會把新比對的明細、異常、回覆及產生的 PDF 和 Excel 同步到私人雲端。原始工程檔和匯入的備份不會加入。</li>
                <li><strong>跨裝置查閱</strong> 從上方開啟「已儲存的比對結果」，選「私人雲端」，用編號搜尋並下載當次報表。回覆會另外更新，原始報表保持不變。顯示「待補傳」時請在原瀏覽器連線重試，保留本機資料直到顯示「雲端已存」。</li>
                <li><strong>匯出備份</strong>：下載 .autocheck.zip，結果、回覆、原始報表都在裡面。</li>
                <li><strong>匯入備份</strong>：讀回 .autocheck.zip。名稱重複會另存成「（匯入 …）」，不會蓋掉現有的，回覆也不會合併。</li>
                <li><strong>新比對</strong>：清空畫面重來。之前存的比對都還在，從「已儲存的比對」切回去就好。</li>
              </ul>
            </section>
          </div>

          <section className="comparison-guide-faq" aria-label="常見問題">
            <h3>常見問題</h3>
            <dl className="comparison-guide-pairs">
              {FAQ.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}
            </dl>
          </section>

          <section className="comparison-guide-extra" aria-label="其他功能">
            <h3>其他功能</h3>
            <p><strong>DRAWIO 完整圖形庫</strong>：圖表編輯器可直接使用 draw.io 的一般、流程圖、箭頭與電路圖形，並用「更多圖形」加入其他圖庫；可編輯群組、圖層與多頁。按「開啟 .drawio」載入原始圖稿，完成後按「下載 .drawio」可在其他 draw.io 工具繼續編輯。編輯器需要連線載入 diagrams.net，圖稿依帳號保存在目前瀏覽器；已修改的圖稿請另外下載備份。</p>
            <p><strong>比對圖轉 DRAWIO</strong>：更新版比對會產生 A／B 版的 Power Tree 與 I²C DRAWIO 圖稿，原始圖稿包含在比對備份中；新版結果按「編輯此圖」可直接開啟，不會修改原始結果。舊的快速繪圖仍可使用，從其「檔案 → 在 DRAWIO 編輯副本」帶入圖形，或匯出 DRAWIO 檔；曲線會轉為可編輯的近似路徑。</p>
            <p><strong>圖表編輯器</strong>：可從空白圖稿畫 Block Diagram／流程圖，或在 Power Tree、I²C 陽春版按「編輯此圖」帶入比對資料。預設使用深色模式，右上角太陽／月亮按鈕可切換，這個瀏覽器會記住偏好。點選圖形可修改名稱、說明與顏色，拖曳調整位置；從圖形庫點選或拖入新圖形。選取物件或使用「連線」時會開啟屬性面板；窄螢幕會顯示於畫布下方。按右上角可展開全畫布。</p>
            <p><strong>畫箭頭</strong>：按工具列「箭頭」或快捷鍵 A，直接拖曳畫布即可畫線；靠近圖形會自動吸附，按住 Shift 可畫水平或垂直箭頭。按「選取工具」或 V 回到編輯，點箭頭後拖動兩端，即可改接其他圖形或移到空白處。屬性面板可選直線、折線、曲線、單向／雙向／無箭頭、線寬與虛線，也能反轉方向。Esc 取消目前的繪製或端點拖曳。也可點兩個連接點，或按「連線」選起點／終點。</p>
            <p><strong>電路符號與 Net Name</strong>：圖形庫可直接放置電阻、電容、接地與 Net Name 標籤。電阻與電容可在「名稱／說明」填 R1、10k 等資訊；「符號方向」可轉 90°，接線會跟著轉。Net Name 可改成 VCC_3V3 等名稱，也能在連線文字中標記。選取圖形或連線後，可用色盤或 #RRGGBB 色碼改線條／框線顏色；方框與標籤的填色可分開選，或恢復自動填色。</p>
            <p><strong>雙箭頭與跨線</strong>：工具列「雙箭頭」可直接畫雙向箭頭。繪製時可先選路徑、箭頭方向、線色與跨線方式；新連線預設顯示拱橋，既有連線可在屬性面板切換。拱橋表示兩條線交叉而沒有相連，共用端點不加拱橋。畫布與 SVG／PNG／PDF 匯出會保留相同的跨線表示。</p>
            <p><strong>圖稿存檔與匯出</strong>：可匯出 SVG、PNG、PDF，皆使用白底方便閱讀與列印；要保留編輯能力，請另存可編輯圖稿 JSON。圖稿會依帳號自動存於目前瀏覽器。換電腦或分享時，請另外匯出「可編輯圖稿 JSON」，再從「檔案 → 開啟圖稿檔」讀回；圖稿不包含在上方的 .autocheck.zip 備份中。改圖會保留原始比對結果。</p>
            <p><strong>選用工具：IC Datasheet 與進階設定</strong>：在「開始比對」按鈕下方按「選擇 Datasheet 資料夾」，只讀取所選資料夾這一層的 PDF，並略過子資料夾。也能繼續加入其他資料夾，非 PDF 會略過。本次比對的 A、B、選用工具與 Datasheet 合計上限 16 GiB／1000 份。較大的資料夾可到位址庫按「批次產生候選規則」，逐份處理、核對與簽核。可從規格書旁的「前往位址庫」核對位址規則。四欄依序為 Net 電壓對照 CSV、電源域 CSV、I²C Block Diagram 對照 CSV 與規則設定 YAML。單板檢查只顯示適用的三欄。</p>
            <p><strong>意見收集</strong>：回報問題或建議，可以截圖、選圖片或直接貼上，最多 5 張。這個會上傳到伺服器給管理員看，送出後自己刪不掉，截圖前確認畫面上沒有不能外流的線路圖。</p>
          </section>
        </details>
      </DialogContent>
    </Dialog>
  </>;
}
