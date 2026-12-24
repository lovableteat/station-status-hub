/**
 * 線路比對檢查規範 (2026-12-02, owner: 「你要確定你這些最後都能夠形成一個固定的檢查規則不然的話使用者在教其他的API來進來
 * 檢查的時候他們檢查不到規則一定要非常的明確怎麼操作怎麼檢查…這是一個很嚴肅的科學分析流程」).
 *
 * The one list of how a comparison is run, what each page check looks for, how serious each finding is, what each page
 * result and each failure means, and what the report's columns say. It is used everywhere these show: the local
 * comparison's findings are filed under the rules by their titles (circuitFindingRule), any AI model is sent the same
 * rules (circuitCheckRulesPrompt), the report and the in-app rules page print them, and docs/線路比對檢查規範.md is rendered
 * from here (scripts/export-circuit-check-rules.mjs; a test keeps the file equal to renderCircuitCheckRulesMarkdown()).
 * Change a rule here, never in one of those places alone.
 */
import type { AiFailureKind } from "../api-management/aiRequestRecovery";
import { circuitTokenType, isCircuitReferenceFinding } from "./circuitPdfLocalDiff";

export const CIRCUIT_CHECK_RULES_VERSION = "1.7（2026-12-24）";

/**
 * How serious a finding is (owner 2026-12-02: 「location畫錯這種非常嚴重…用一個顏色代表這個東西就是必須要解決，而且是要
 * 馬上解決…有一些是必須檢查的，有些是要判斷的」). The colours are exact; circuitPdfMarks.css, the file the site palette
 * leaves alone, repeats them for the drawing (a test keeps the two equal).
 */
export type CircuitSeverity = "critical" | "check" | "judge" | "reference";
export const CIRCUIT_SEVERITY_ORDER: readonly CircuitSeverity[] = ["critical", "check", "judge", "reference"];
export const CIRCUIT_SEVERITY: Record<CircuitSeverity, { label: string; short: string; meaning: string; action: string; colour: string; tint: string; symbol: string; dashed: boolean }> = {
  critical: { label: "必須馬上修正", short: "必修", colour: "#e11d48", tint: "#ffe4ea", symbol: "!", dashed: false,
    meaning: "程式已經證實位號或接法和官方版本不同：零件的腳接到別的地方、整顆零件接法都不同、位號少畫或多畫、同一個位置的位號改了、線名接到別條線、匯流排或差動對對調、電阻電容沒有第 1、2 腳。",
    action: "馬上改圖，改好後重新比對這一頁確認。" },
  check: { label: "必須檢查", short: "檢查", colour: "#64748b", tint: "#f1f5f9", symbol: "", dashed: false,
    meaning: "兩版確實不一樣，但不一定是錯：數值、上件狀態、只有一版有的腳或線名、腳的不接標記（X）、符號不同、公司標準、改了的文字或線條。",
    action: "逐項核對：是故意改的就判定「只是資訊」，不是就判定「有問題」再改圖。" },
  judge: { label: "需要判斷", short: "判斷", colour: "#64748b", tint: "#f1f5f9", symbol: "?", dashed: true,
    meaning: "程式讀不清楚或只有線索沒有證據：這一頁讀得不夠完整、另一版沒讀完整、可能畫到別頁、其他頁沒有一起比對、只有 AI 看到的地方。",
    action: "打開兩版圖面用眼睛確認，再判定。" },
  reference: { label: "參考（不是錯誤）", short: "參考", colour: "#64748b", tint: "#f1f5f9", symbol: "", dashed: true,
    meaning: "改名但接法相同、標題欄（公司、作者、日期）、只是搬位置、多頁共通的變更、零件框裡的腳名稱、接法照腳位比過的字或畫法差異、AI 的補充說明。",
    action: "不用處理，只是讓你知道。" },
};

/**
 * What a person decides about one finding. The same words on the card of a mark, in the review, on the drawing and in the
 * report (owner 2026-12-04: 「判定狀態可以有三種第一種是有問題，然後我要填寫內容另外一種是他只是資訊我可以直接勾選，這第三種是
 * 他疑似有問題需要判定就勾選待判定，然後填寫內容」). Until that day the first two read 確認要改 and 不是錯誤; what is stored
 * (confirmed, dismissed, pending) is the same.
 */
export const CIRCUIT_DECISION_LABELS = { pending: "待判定", confirmed: "有問題", dismissed: "只是資訊" } as const;
/** The order the three answers are offered in, as the owner listed them. */
export const CIRCUIT_DECISION_ORDER = ["confirmed", "dismissed", "pending"] as const;
export const CIRCUIT_DECISION_HINTS = {
  pending: "疑似有問題，還要再查：選這個，再在備註寫下要查什麼",
  confirmed: "兩版真的不一樣，是問題：選這個，再在備註寫下狀況；選了以後圖上的框變成紅色（參考項目維持灰色）",
  dismissed: "看過了，只是資訊（故意改的、讀錯的或不影響線路），不用改：選了以後圖上的框變成綠色",
} as const;
/**
 * The answer a person gave to a finding; "" while nobody has judged it. Every finding is stored as 待判定 from the start,
 * so 待判定 is an answer only once somebody chose it or wrote about the finding (who and when are then stored with it).
 */
export const circuitFindingAnswer = (finding: { decision?: string; reviewedAt?: string }): "" | "pending" | "confirmed" | "dismissed" =>
  finding.decision === "confirmed" || finding.decision === "dismissed" ? finding.decision : finding.decision === "pending" && finding.reviewedAt ? "pending" : "";
/**
 * Is a finding of this level, answered this way, to be fixed: the one thing shown in red, on its box, its card, its rows,
 * its page and in the report (owner 2026-12-04: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」).
 * It is 必須馬上修正 and nobody judged it 只是資訊, or somebody judged it 有問題. An item for reference never is, whatever
 * was chosen on it: by its rule it is not an error.
 */
export const circuitNeedsFix = (severity: CircuitSeverity, finding: { decision?: string; reviewedAt?: string }): boolean => {
  const answer = circuitFindingAnswer(finding);
  return severity !== "reference" && answer !== "dismissed" && (severity === "critical" || answer === "confirmed");
};
/** 覆檢 answers offered in the report's review columns: the same three words as on the site. */
export const CIRCUIT_REVIEW_VERDICTS = ["有問題", "只是資訊", "待判定"] as const;

export interface CircuitCheckRule {
  /** P = 前置, C = 零件, N = 線名, V = 數值, S = 公司標準, T/G = 文字與圖形, R = 參考, A = AI. */
  id: string;
  group: string;
  name: string;
  /** What is checked, in one sentence. */
  what: string;
  /** How, step by step, so another person or model checks it the same way. */
  how: readonly string[];
  /** The usual level of what this rule finds; null for a rule that sorts pages rather than finding anything. */
  level: CircuitSeverity | null;
  /** When it is which level, in words (the code below applies exactly this). */
  levels: string;
  /** Titles that take another level than the usual one (checked on the title without its 參考／不算錯 prefix). */
  refine?: ReadonlyArray<{ match: RegExp; level: CircuitSeverity }>;
  /** A finding the comparison marks unclear (待確認) is 需要判斷. */
  unclearIsJudge?: boolean;
}

export const CIRCUIT_CHECK_RULES: readonly CircuitCheckRule[] = [
  { id: "P1", group: "前置", name: "頁面配對", level: null,
    what: "先確定比對版（自己畫的）每一頁要和官方版本的哪一頁比。",
    how: ["依兩頁的內容自動配對（圖名、頁碼欄、位號、線名與主要符號）。",
      "兩份圖頁數相同、認得出來的頁（至少一半）全部是同一個頁碼時，其餘的頁照頁碼配對，並寫明「依頁碼推定」；兩頁的零件與線名幾乎沒有一個相同的不配，圖名或內容不太一樣的會提醒你看一下。",
      "可以在圖面上官方版的頁碼欄手動指定，從那一頁起照指定的對應。",
      "對不到的頁列為「沒有比對：官方版沒有對應的頁」，不比對，也不算沒有差異。"],
    levels: "不產生問題項目；對不到的頁在各頁結果寫明。" },
  { id: "P2", group: "前置", name: "判讀品質", level: "judge",
    what: "每一頁先確認讀得夠不夠完整；讀不好的頁不比腳位接法。",
    how: ["兩版畫出來逐點相同的頁不用檢查判讀品質。", "兩版在這一頁讀不好的地方完全一樣（例如連接器走線示意頁、螺絲孔頁，兩版都有同樣幾個編號對不到零件）：那是這一頁的畫法，不是兩版的差異，只列一行參考，這一頁不算需要判斷；接線沒有用腳位逐支比，零件編號、線名與數值照樣比。", "畫成線路圖的頁（150 段以上的線、40 個以上的字、3 個以上的接點）要分得出導線與零件的腳。",
      "圖上印的零件編號，對不到零件的不超過 2 成，或少於 3 個。同一個編號已經配給零件、又印在線上當線名（例如線用測試點的編號命名）的那一個，不算對不到。", "零件的腳，讀不到腳號的不超過 2 成，或少於 5 支。", "兩支腳以上的零件讀不到編號時，它們的腳合計不超過整頁的 2 成，或少於 5 支。",
      "兩版任何一版不符合任何一條：這一頁不比腳位接法、只比文字與圖形，並列一項「判讀有問題」，寫出是哪一版的哪一條。",
      "個別零件有腳沒讀到腳號時，整頁列一行參考，寫出是哪幾顆、各幾支腳；那幾支腳的接線沒有比。兩版都讀不出腳位的頁，結果寫「接線沒比到」，不算兩版相同。",
      "一版是貼上的圖片（圖片佔整頁 5% 以上、沒有零件的腳、標題欄以外幾乎沒有字），或讀到的字比另一版少很多（三分之一以下，另一版至少 15 段；例如字被轉成線條）：這一頁有一版是圖片，不逐字比對，也不列任何項目（不列「判讀有問題」、不列「只有一版有」的字、不列圖形與影像的不同）；有選 AI 服務時，這一頁交給 AI 讀圖比對內容。"],
    levels: "需要判斷：這一頁的接線要人工核對。" },
  { id: "C1", group: "零件", name: "位號（location）", level: "critical",
    what: "每一顆零件的位號（Ref Des）兩版都要有，而且畫在同一個位置；一個位號只能給一顆零件。",
    how: ["比對這一頁兩版讀到的位號（零件編號）。",
      "位號重複：同一份 PDF 裡有兩顆以上的零件標成同一個位號（複製零件後沒有重新編號最常見），不論另一版怎麼畫都列出，同一頁與不同頁都查；每一顆在哪一頁、哪個位置都寫出來。同一頁的幾顆畫得分開時，每一顆各列一項、各自框出（標題寫「這一頁的第幾顆」），圖上一眼看得到全部；靠得很近的合成一項、一個框。兩顆畫出同樣的腳才算兩顆零件（腳號有六成以上相同；兩支腳的零件要兩支都相同；沒有腳號的零件看腳數）；一顆零件分成幾段畫（連接器分頁、晶片的各個單元，各段的腳不同）不算。同一頁裡位號相同的零件分不出哪一顆是哪一顆，它們的接法不比對，項目裡會寫明。",
      "位號不同的同一顆零件：比對接法、數值與上件狀態之前，先認出兩版哪些零件是同一顆，位號相同只是線索，不是證明（比對版把位號整串往後挪時，同一個位號在兩版是不同的零件）。認的依據是每支腳接的線：線名相同的線是同一條線；每認出一顆零件，它其餘的腳接的線也跟著確定。兩版位號相同、沒有任何一支腳接到別條已知的線，而且有兩支腳接的線相同（或一支腳接在分得出零件的線上：線上最多 6 支腳，地與電源不算）：是同一顆。其餘的零件（只有一版有這個位號，或另一版同位號的零件接法對不起來）：同一種零件（英文字相同）、腳號相同（電阻電容不分方向）、每支已知的腳接的線都相同、而且沒有別的零件同樣符合，才算同一顆。",
      "認出位號不同的同一顆零件後：列一項「位號改了：舊 → 新」（每顆一項），這顆零件照樣逐腳比接法、比數值與上件狀態，項目標題寫兩個位號（例如「C2（比對版C102） 第 2 腳接的地方不一樣」）。",
      "接法不同的零件也要認得出來：只有一版有這個位號的零件，每支腳不是接同一條線、就是兩版都接到同一顆鄰近零件（例如電容從晶片第 3 腳改接第 4 腳）、至少一支腳接同一條線，而且另一版沒有任何零件和它逐腳相同，才當成同一顆；四支腳以上的零件有一半以上的腳接的線相同也算。沒有重畫的頁，只有一版有的同一種零件畫在旁邊（3% 頁寬內、彼此最近）是挪了位置又改號；同一個位置的位號被改掉（原本的「位號改了」）也是。",
      "位號對不上：兩版都有這個位號、但接的線對不起來，而且另一版對應的是哪一顆認不出來（例如有兩顆並聯的電容都符合）：列「位號對不上：基準版（或比對版）的 X 在另一版對不到同一顆零件」，這顆零件的接法與數值沒有比對，要人工核對。",
      "認不出來的維持原樣：沒有線名可以分辨的幾組相同電路、同時有兩顆以上都符合的零件，列為只有一版有的零件（或照位號比對）。",
      "零件旁邊印的型號或封裝字長得像位號（例如每個測試點的位號旁都印 TPD30T）不是位號：這種字在一頁印了不只一次、大多緊貼著一顆另有自己位號的零件，而且這一頁沒有別的位號用同樣的英文字開頭。", "同一個位號（或線名）這一頁兩版印的次數一樣、只是換了位置，不論搬多遠，都不算差異，不列出（文字只比內容，見 T1）。", "同一個位號在同一頁印了兩次（零件旁一次、線上當線名一次）而兩處都不見了：只列一項，另一處寫在證據裡。",
      "零件在兩版畫在不同頁，而整塊板比過每支腳都接得一樣：整頁合成一行參考，不算少了或多了。",
      "只在一版有的位號，到另一份 PDF 在這個視窗讀過、而且讀得到文字的其他頁找；別頁有同名標示，就可能是畫到別頁。",
      "另一份 PDF 的每一頁都在這個視窗讀過、讀得到文字，才算「找不到」。有頁沒讀過（只比對部分頁、只比對這一頁、官方版比自己畫的多出沒有配對的頁）或讀不到文字（掃描圖）時，結果會寫「其他頁這次沒有一起比對」。",
      "版面沒有重畫的頁，同一個位置的字改了、兩版都讀到它是零件的編號（這顆零件的腳就在它旁邊，而且是離它最近的零件），寫成「位號改了：舊 → 新」；同一顆零件的分段（U4401A → U4401B）不算。",
      "同一個位置的字改了、兩邊都像位號，但程式沒讀到它是零件的編號（可能是腳位或球腳的名稱，例如 A1），寫成「字改了：舊 → 新」。",
      "兩個位號在同一位置互換（「同一位置的標示互換」）：程式說不準是零件對調還是只換了標示；零件真的對調時，接法比對（C3）會另外列出。",
      "位號只是換了位置（字一樣）不算，也不列出；句子裡剛好有像位號的字（圖名、備註）算 T1。",
      "零件框裡印的字（三支腳以上零件的腳名稱，例如 INA1、OUTY1）不是位號，列在 R1。"],
    levels: "必須馬上修正：另一份 PDF 每一頁都讀過也找不到、「位號改了」，或比對版有位號重複（基準版也重複時照樣要改）。必須檢查：「字改了」但沒讀到是零件的編號，或版面沒重畫的頁少了、多了位號（沒有到別頁找）。需要判斷：別頁有同名標示、其他頁這次沒有一起比對、同一位置的標示互換，只有基準版有位號重複，或位號對不上。",
    refine: [{ match: /^位號重複：基準版/, level: "judge" }, { match: /^位號對不上：/, level: "judge" }, { match: /頁才?有同名標示/, level: "judge" }, { match: /^(?:比對版(?:少|多)了|字改了)：/, level: "check" }], unclearIsJudge: true },
  { id: "C2", group: "零件", name: "腳位接法", level: "critical",
    what: "兩版都有的零件、同一支腳，要接在同一條線上（線名可以不同）。",
    how: ["每一條線讀出它接到哪些「零件編號＋腳號」。", "圖上只框有差異的那幾支腳；這幾支腳分散在零件各處時框第一支，其餘寫在說明裡，不把整顆零件連同半頁一起框起來。",
      "用兩版都有的零件腳位投票：官方版的一條線和比對版的一條線，彼此都是對方最多腳位落在的那一條，就算同一條線。兩條線票數一樣時取先讀到的那一條，可能配錯，列出的腳位清單看得出來，請人工核對。",
      "一支腳在比對版所在的線，不是它在官方版那條線的對應線，就是接法不同；兩版都沒接任何東西的腳不算。",
      "一支腳在一版接在有線名的線上、在另一版什麼都沒接（接到線名或跨頁符號的那一段線不見了）：算接法不同，照樣列出（2026-12-24 起）。",
      "只拿兩版都有的零件來比：一支腳原本接的零件在另一版拿掉了（例如測試點拿掉、改接跨頁符號），列在 C1（位號少了或多了）與線名（N6），不另列 C2。",
      "全部頁面一起比對時，兩版各把每一頁讀到的零件腳位接成一整塊板再比：線名相同的線是同一條。零件或連接器的一段畫到別頁，接法一樣就不算差異；在整塊板上接得不一樣的，列在比對版畫它的那一頁，並寫出基準版在第幾頁。",
      "兩條各有線名的線，在一版畫成接在一起（腳直接畫在同一段線上，兩個線名都還印在這條線上），在另一版是分開的兩條：接在一起的那幾支腳照接法不同列出；一條線被切成兩條、兩段各留一個線名也一樣（2026-12-24 起）。只靠同一個線名連起來、線本身沒有畫在一起的不算；其中一個線名不見了的，照線名（N2）列出。",
      "電阻、電容（位號 R、C、PR、PC 開頭）哪一端叫第 1 腳不比，兩端對調不算錯（2026-12-04 起）；但兩端各接到哪一條線要一樣（2026-12-17 起）：有一端從一條線換到另一條線，而且兩條線都認得出來（兩版對得上的線、另一版也印這個線名的線，或印了線名而且線上還接著別的腳；例如下拉畫成上拉、電源接到別組電壓、線名改成另一條線的名字），列「有一端接到別條線：基準版 A，比對版 B」。其中一條線沒讀出來、不能確定的，整頁合成一行參考。電阻電容有第 3 支以上的腳（例如四腳量測電阻）接法不同時，照一般零件列出。",
      "電感、磁珠、保險絲等其他兩腳零件不分方向比；圖上沒印腳號時寫「一端／兩端」，仍然算接法不同。", "不同就列出這支腳兩版各接到哪些零件腳位與線名。",
      "三顆以上的零件，不同的腳都在基準版的同一條線、比對版的同一條線上（兩邊都有線名）：合成一項，寫出這條線兩版各叫什麼、接了哪些腳；原因多半是線名標錯或兩條線接在一起。零件另有別的腳接法不同時，那顆零件仍然自己列一項。這一項說的是線，線上是電阻電容也照樣列。"],
    levels: "必須馬上修正。標明「待確認」的：需要判斷。電阻電容不能確定的那一行：參考。", unclearIsJudge: true },
  { id: "C3", group: "零件", name: "整顆零件接法都不同", level: "critical",
    what: "一顆零件每一支腳在兩版都接到不同地方。",
    how: ["和 C2 一樣比，但這顆零件沒有任何一支腳接得一樣，而且不只一支腳不同。", "多半是兩顆零件的位號對調，或整顆接錯。"],
    levels: "必須馬上修正。" },
  { id: "C4", group: "零件", name: "只有一版有的腳", level: "check",
    what: "兩版都有的零件，有腳只有一版讀到（符號畫法不同，或其中一版有腳沒讀到）。",
    how: ["接法只比兩版都讀得到的同一支腳（C2）。只有一版讀到的腳沒有東西可以比，不算差異。",
      "一頁只列一行參考：哪幾顆零件、各是哪幾支腳、那支腳在讀到的那一版接到哪裡。需要時打開兩版看。",
      "（2026-12-02 以前每顆零件列一項「第 N 腳只有某一版有」；在使用者的板子上 26 項沒有一項是真的差異：反相腳的小圓圈、分開畫的閘極、多畫幾個焊墊的符號。）"],
    levels: "參考：不算差異，不計入頁面的差異數。", unclearIsJudge: true },
  { id: "C5", group: "零件", name: "符號腳位不同", level: "check",
    what: "同一顆零件兩版用了不同的符號：腳的名稱或數量不同（四腳量測電阻畫成兩腳），或整顆的腳號寫法不同（連接器一版寫 1A、1B，另一版寫 1_1、1_2）。",
    how: ["腳的數量不同：只有一版有的那支腳所在的線，旁邊零件的接法會跟著不同；這些差異算在這顆零件上，列出兩版各有哪些腳與受影響的零件。和那支腳無關的接法差異照 C2 另外列。",
      "腳號是推測的兩腳零件（一版印 1／3、另一版沒印腳號），自己的腳接法不同也算在這裡，標明「待確認」。",
      "腳號寫法完全不同（三支腳以上、兩版沒有任何一個相同的腳號）：沒辦法一支一支對，改用接的線對照。先用其他零件找出兩版哪一條線是同一條（三支腳以上零件的腳優先，其次同名的線），再比每一條線上接了幾支這顆零件的腳。",
      "每條線的支數都一樣：列一行參考（哪一支對哪一支仍要對照規格書）。有線的支數不同：列一項，寫出是哪幾條線、兩版各是哪幾支腳，標明「待確認」。"],
    levels: "必須檢查。標明「待確認」的：需要判斷。腳號寫法不同但每條線支數一樣：參考。", unclearIsJudge: true },
  { id: "C6", group: "零件", name: "腳的不接標記", level: "check",
    what: "兩版都有的零件、同一支腳，一版在腳的末端打叉（No Connect，刻意不接），另一版沒有打叉、也沒有接線。",
    how: ["讀每支腳末端的小叉：兩筆交叉的短斜線（約 2–6 pt），中心在腳的外端。零件上的大叉是不上件（V2），不是這一條。",
      "兩版這支腳都沒有接任何東西時，比對有沒有打叉；有一版接了線的，由 C2 列接法不同。",
      "官方版有打叉、比對版沒有的一律列出；比對版多打的叉，只在官方版這一頁也有打叉時列出（官方版整頁都不打叉是畫法不同）。",
      "每顆零件列一項，寫出是哪幾支腳，兩版都框出那幾支腳。"],
    levels: "必須檢查：確定不接就補上叉，應該要接就把線補上。" },
  { id: "C7", group: "零件", name: "二極體的第 1、2 腳相反", level: "critical",
    what: "二極體、LED 有方向性：兩支腳接的兩條線和基準版一樣，但第 1、2 腳互換。",
    how: ["位號 D、DS、LED、CR、ZD、TVS 開頭、兩版都是兩支腳的零件：先照接的線對起來，再看腳號有沒有互換。",
      "比對版的二極體大多都和基準版相反（互換的有 3 顆以上，而且是沒互換的兩倍以上）：多半是兩邊零件庫的編號習慣不同（陰極是 1 或陽極是 1），每顆仍然列出，等級降為需要判斷；核對一次零件庫第 1 腳與 footprint 就好。",
      "除了互換，還有一端接到別條線的，照 C2 列那一端。"],
    levels: "必須馬上修正。整份圖大多都相反（編號習慣不同）：需要判斷。", unclearIsJudge: true },
  { id: "N1", group: "線名", name: "線名改名", level: "reference",
    what: "同一條線（接到同樣的零件腳位）兩版名字不同。",
    how: ["名字可以和官方版不同，只要接法一樣。", "新名字不能是另一版別條線的名字，那是 N2。",
      "每一條改名的線各列一項，寫出兩版的名字，框出兩版印這個線名的地方；找不到線名時，框這條線的一支腳。"],
    levels: "參考（不是錯誤）。" },
  { id: "N2", group: "線名", name: "線名接到別條線", level: "critical",
    what: "一個線名在另一版是別條線的名字，或同一個名字在不同頁配到不同的線。",
    how: ["沿著線跨頁追到另一端的零件腳位，證實兩版不是同一條線才算。",
      "也算證實：比對版把這條線改叫另一條線的名字，而那條線在兩版都還叫這個名字（例如把一條電源改成另一條電源的名字），線名一樣就會接在一起，兩條線變成一條；只換一個名字、另一個名字兩版都有時也一樣。",
      "只有名字、沒有另一端可以追：標題前加「參考：」，提醒人工確認。"],
    levels: "必須馬上修正：追到另一端證實，或名字證實兩條線被接成一條。需要判斷：只照這次讀過的頁證實、另外的頁沒有一起比對（那些頁可能把線接起來），標題後寫「（其他頁這次沒有一起比對，可能在別頁接起來）」。參考：無法證實。", unclearIsJudge: true },
  { id: "N3", group: "線名", name: "匯流排與差動對對調", level: "critical",
    what: "I2C 的 SCL／SDA、SPI 的 MOSI／MISO 與 SCK／CS、UART 的 TX／RX、差動對的 P／N 互換。",
    how: ["追到另一端的零件腳位，證實互換才算。", "追不到另一端：標題前加「參考：」，提醒人工確認。"],
    levels: "必須馬上修正：證實互換。需要判斷：只照這次讀過的頁證實、另外的頁沒有一起比對。參考：無法追到另一端。", unclearIsJudge: true },
  { id: "N4", group: "線名", name: "差動對完整", level: "check",
    what: "官方版這一頁成對畫的差動線（P／N），比對版兩條都要有。",
    how: ["比對版有差動對的一條（例如 USB_DP），但這個視窗讀過的頁都找不到另一條（USB_DN）的名字時才檢查。",
      "看官方版另一條線上、比對版也讀得到的零件腳位（至少一支）：在比對版都接在同一條線上、沒有接法不同，而且不是和這一條接在一起，就算另一條有畫（只是改了名）；否則列出。比對版讀不到的腳位不算進來。",
      "另一條的名字找得到時，兩條線的接法由 C2、N2、N3 比，這一條不重複列。"],
    levels: "必須檢查。" },
  { id: "N5", group: "線名", name: "跨頁符號", level: "reference",
    what: "比對版跨頁符號旁印的頁碼，那一頁要找得到同一個線名。",
    how: ["那一頁找不到這個線名，或那一頁的這條線有問題，在這一頁一起列出。", "同一頁有兩個以上同一種項目時，合成一行參考（寫出有幾個和前幾個是哪些），不在圖上一個一個框。", "跨頁符號旁印的頁碼照官方版的頁序對：比對版 PDF 裡頁的順序和官方版不同時，以頁面配對為準（頁碼 N 指的是和官方版第 N 頁配對的那一頁）。",
      "跨頁符號旁的頁碼改了（例如 3 → 8），或只有一版印頁碼：不是這一頁的接線改了，整頁合成一行參考「N 個跨頁符號旁的頁碼改了」，寫出是哪些。離零件的腳很近的數字是腳號，不算頁碼，照文字差異列出。"],
    levels: "參考：主要問題算在那一頁。" },
  { id: "N6", group: "線名", name: "只有一版有的線名", level: "check",
    what: "一個線名只在一版讀到，腳位比對也沒有對到是哪一條線改了名。",
    how: ["先用腳位比對：同一條線改了名字的列在 N1，不列在這裡。", "全部頁面一起比、而且這條線上的腳都比過時，名字只有一版寫不影響接線：整頁合成一行參考「只有一版寫的線名 N 個」。", "兩版這一頁都有這個線名、只是一版多印了幾次（例如多畫一個電源符號）：不算只有一版有，整頁每個線名一行參考「X 這一頁兩版都有，比對版多印 N 次」。", "結尾是逗號、分號或冒號的字（例如備註句子裡的「VCCB,」）是句子裡的字，不是線名；有箭頭（--> 或 <--）的字是註記，不是線名。","到另一份 PDF 在這個視窗讀過、讀得到文字的其他頁找；別頁有同名標示，就可能是畫到別頁。",
      "另一份 PDF 有頁沒讀過或讀不到文字時，結果會寫「其他頁這次沒有一起比對」。"],
    levels: "必須檢查。需要判斷：別頁有同名標示，或其他頁這次沒有一起比對。",
    refine: [{ match: /頁才?有同名標示/, level: "judge" }], unclearIsJudge: true },
  { id: "V1", group: "數值", name: "零件數值", level: "check",
    what: "同一個位號的數值（電阻值、電容值）兩版要一樣。電阻與電容只比三件事：位號、數值、上件或不上件（NI）。",
    how: ["數值只和它自己那顆零件比：先看編號正下方同一欄的字，再看整張圖每顆零件的數值都印在符號的哪個位置，最後才看距離；兩版都不上件的零件數值不同，列為需要判斷。", "寫法不同但數值相同不算不同（10KR2F-2-GP 等於 10KOhm，SCD1U16V2KX-3GP 等於 0.1UF/16V 0402 X7R）。",
      "封裝尺寸（0402、0603）、以封裝尺寸組成的 footprint 名稱、材質（X7R、X5R、C0G）、誤差（1%、+/-20%）、電阻的功率（1/16W）與電容的耐壓（16V、25V）都不比，也不列出；用斜線連在一起的這些字（X6S/+/-20%）也一樣。", "標示離位號太遠、對不到零件時，寫出是哪幾個標示：數量不多時每個標示各列一項、各自框出。",
      "同一組的兩條線（SCL／SDA、MOSI／MISO、TX／RX、差動對的 P／N）上的同一種零件會一起看：一顆的數值改了，另一條線上對應的那顆沒有一起列出改了，就列出來核對，寫出兩版各讀到什麼。"],
    levels: "必須檢查。同一組另一顆要一起核對的、兩版都不上件的、寫在備註句子裡的：需要判斷。",
    refine: [{ match: /^\S+ 的數值要和同一組的 \S+ 一起核對：|^\S+ 的數值不一樣（兩版都不上件）：|^備註裡寫的 /, level: "judge" }] },
  { id: "V2", group: "數值", name: "上件狀態", level: "check",
    what: "NOPOP、NI、NO STUFF 與零件上打叉都表示不上件；兩版要一致。測試點沒有零件要上，它的不上件標示不列為問題。",
    how: ["逐顆對到位號；寫在備註句裡的字（例如 NOTE NO STUFF REQUIRED）不算。",
      "測試點（位號 TP 開頭）只是板子上的一個焊墊，沒有零件要上：只有一版在它旁邊標不上件（或打叉）時不列為問題（2026-12-04 起），這一頁合成一行參考，寫出是哪幾個測試點、哪一版有標，不計入要處理的項目。測試點的數值與腳位接法照一般零件比。"],
    levels: "必須檢查。測試點不上件標示的那一行：參考。" },
  { id: "S1", group: "公司標準", name: "電源符號", level: "reference",
    what: "電源符號畫成三角形或圓形都算對，不列為問題（2026-12-04 起：公司裡兩種都有人用）。",
    how: ["比對不檢查電源符號的形狀與名字的顏色：三角形、圓形都可以，不列任何項目。",
      "電源符號的名字就是線名，照樣比：改了名（N1）、接到別條線（N2）、只有一版有（N6）都會列出。",
      "2026-12-04 以前的比對結果裡「電源符號不是公司標準的三角形」的項目原樣保留（存好的結果不改寫），只當參考，不計入要處理的項目。"],
    levels: "參考：不算問題。" },
  { id: "S2", group: "公司標準", name: "電阻電容的第 1、2 腳", level: "critical",
    what: "比對版的每一顆電阻、電容（位號 R、C、PR、PC 開頭），兩支腳旁邊都要印出腳號 1 和 2；沒有就是拉錯零件來源（2026-12-17 起）。",
    how: ["只看比對版，不管基準版怎麼畫：官方的圖可以不印。", "逐顆看兩支腳旁邊有沒有腳號：兩支都沒有，或只有一支有，每顆列一項、框出那顆零件。不上件的零件一樣要有。",
      "附近 12 點內有 1 或 2、但分不出是哪一支腳的：標明不確定，請放大看。",
      "同一頁 8 顆以上、八成以上都沒有：整頁合成一項。只比對單獨一頁而且整頁都沒有時，可能是匯出 PDF 關掉了腳號，列為需要判斷。",
      "整份圖都不印腳號的（例如拿官方的兩個版本互比）：每頁一行參考，不逐顆列。基準版只有少數幾顆沒印時，也是一行參考。"],
    levels: "必須馬上修正。不確定是不是它的腳號，或只比一頁而整頁都沒有：需要判斷。整份圖都不印：參考。", unclearIsJudge: true },
  { id: "T1", group: "文字與圖形", name: "文字差異", level: "check",
    what: "兩版的文字改了、少了或多了（零件編號與線名以外的字）。文字只比寫的內容對不對，不比放在哪裡。",
    how: ["同樣的字，一版印成一段（例如「TP1 料號」連在一起）、另一版分成兩段印，算相同，不列；一句說明在兩版斷在不同的地方也一樣。", "整頁的字當成一袋字來比：一段字只有在兩版印的次數不同時才算差異。字搬到別的位置（不論多遠）、或只是和另一段兩版都有的字換了位置，都不是差異，完全不列出、不框；整頁只有這種不同時，這一頁算過關（兩版相同）。",
      "同一個位置的字改了（例如 A → B），而且兩段字都只有一版有，寫成「字改了：A → B」；只有一段是一版才有的，照「比對版少了」或「比對版多了」列出那一段。",
      "寫法不同但其實相同的名字、標題欄的字：列為參考。", "電阻、電容的封裝尺寸（0402）、材質（X7R）、誤差（1%）只多、只少或只改這些字的：不是差異，不列出（V1）。",
      "分成好幾段的字、同一位置的標示互換：程式說不準是哪一個，標明待確認。",
      "整頁重新排過的頁（字的位置大多不同）：零件編號與線名照名字比對，各列一項；其他字（料號、型號、尺寸、腳名稱、備註）合成一行參考「其他字不一樣 N 個」，寫出是哪些字。",
      "兩個字以上、沒有零件編號、線名或數值的說明文字（圖上的標題、備註）多了、少了或改了：整頁合成一行參考「說明文字不一樣 N 段」，不影響接線。PDF 把一段說明一個字一個字分開存時（同一行、彼此相鄰的單字），一行算一段。",
      "零件符號上印的腳位名稱或腳號（IO、GND、K、1 這類）只在一版有：整頁合成一行參考「符號上的腳位名稱或腳號只在一邊印 N 個」。",
      "腳號（零件腳旁的數字）只是換了位置：不比，不列出；兩個腳號在同一位置互換仍列出（標示互換）。",
      "以接法為準：兩版都照零件腳位讀得出來的頁，接法已經一支一支比過；不是位號、也不是任何一條線線名的字（料號、備註）不影響接法，列為參考，標題後面寫「（接法照腳位比過）」，不用判定。"],
    levels: "必須檢查。標明待確認的：需要判斷。兩版都照零件腳位讀得出來的頁，不是位號也不是線名的字：參考。", unclearIsJudge: true },
  { id: "G1", group: "文字與圖形", name: "圖形差異", level: "check",
    what: "兩版疊在一起，線、接點或符號不一樣的地方（文字已排除）。",
    how: ["線、接點、符號或影像的不同，本身不列成項目，也不在圖上框（本機比對第 22 版起，每一種頁都一樣）。圖形的不同真正改到的東西——多了或少了零件、線名不同、數值不同、某支腳接到別的地方——由那些規則各自列出；只是畫法或位置不同的不報。下面各點說明程式把哪些不同看成只是畫法或位置。", "同一個地方只比一次、只列一次：字已經照內容比過，字的筆畫不再拿來當圖片比；整頁影像（顏色、圖片）的比對先扣掉兩版整頁的平移、一個點以內的偏移和很淡的顏色差，已經列出線、字或零件的地方（和它旁邊一小圈）不再列「框內影像不同」；不到 64 個像素的零星小點（接點、框角每次畫出來略有不同）不列。",
      "線只是畫得不太一樣的不列出：符號或線只差一點點位置（不到約 1.5 點）、內容整片平移後留在原地的圖框、跟著一塊字（8 段以上、彼此相距不到頁面的 4%）一起搬走或重畫的線。有人畫的彩色框列為不算錯。", "兩個方向都不到約 1 點（約頁面的千分之一點五）的雜點不列；細長的一段線仍列出。","兩版無法逐點疊合的區域、只有影像不同：程式說不出差在哪，列為需要判斷。",
      "兩版整頁畫出來的點不完全一樣，但不同的都是上面這些不比、不列的：這一頁算過關（兩版相同），不列任何項目。",
      "以接法為準：兩版都照零件腳位讀得出來的頁，線或符號的不同一律不列出：接法已經照腳位一支一支比過（有接錯由 C2–C6 列出），只有一版有的零件由 C1 列出，不再重複列它旁邊的線。讀不出腳位的頁，線的不同是唯一的線索，照常列出。",
      "一版的字大多讀不到的頁（見 P2，例如一版是圖片、一版是文字）：圖形與影像的不同不列出。", "整頁重新排過或重畫的頁：每一條線都在別的位置，線條與影像不比位置、不列出；這一頁照零件編號、線名、數值與讀得到的腳位接法比對，沒有不同就過關（兩版相同），有不同照各自的規則列出。", "重畫的頁如果兩版都讀不到可以逐支比的零件腳位：零件編號、線名與數值照樣比對，但接線沒有比到，頁面結果寫「內容沒有差異，接線沒比到」，不寫兩版相同；有選 AI 服務時，這一頁交給 AI 看接線。"],
    levels: "不列出（第 22 版起）。舊報告裡留下的圖形項目：必須檢查；無法疊合或只有影像不同的：需要判斷。",
    refine: [{ match: /圖形位置或畫法不同|框內影像不同/, level: "judge" }] },
  { id: "R1", group: "參考", name: "不算錯的地方", level: "reference",
    what: "標題欄（公司、作者、日期）、多頁共通的變更、有人畫的彩色框、零件框裡印的腳名稱（每顆零件一項）。",
    how: ["列出來讓人知道，不算在問題數量裡。"],
    levels: "參考（不是錯誤）。" },
  { id: "A1", group: "AI", name: "AI 補充", level: "reference",
    what: "選了 AI 服務時，AI 看兩版圖面，補充程式沒有列到的線索。",
    how: ["AI 不取代上面的程式比對，也不能改寫程式找到的項目。", "AI 每一項的標題開頭寫規則編號，例如「[C2]」；沒寫的由程式依類別補上（接線 G1、線名 N6、其他 T1）。",
      "程式也比過的頁，AI 補充的項目列為參考；但兩版圖形無法疊合、AI 有框出位置的接線疑點，照 AI 寫的保留，最高只到需要判斷。",
      "程式讀不出來、只有 AI 看過的頁，AI 列的項目最高只到需要判斷。"],
    levels: "參考；兩版圖形無法疊合時 AI 框出的接線疑點、只有 AI 看過的頁：最高需要判斷。" },
];
const RULES = new Map(CIRCUIT_CHECK_RULES.map(rule => [rule.id, rule]));
export const circuitCheckRule = (id: string) => RULES.get(id) ?? RULES.get("T1")!;
export const describeCircuitCheckRule = (id: string) => `${id} ${circuitCheckRule(id).name}`;

/** How a comparison is run, in order (the same steps for a person or a program). */
export const CIRCUIT_CHECK_STEPS: readonly string[] = [
  "準備兩份 PDF：官方版本（基準版）與自己畫的（比對版）。兩份都要能選取文字；只看 PDF，不需要接線表（netlist）。",
  "在圖面確認頁面配對（P1）：每一頁比對版旁邊會寫它對到官方版第幾頁，不對就在官方版頁碼欄改。",
  "在「AI 比對新舊版」選比對範圍：只比對這一頁、指定頁碼或全部頁面。AI 服務可以不選，只用本機比對（不花錢、不用網路）。",
  "比對時每一頁依規則順序檢查：P2 判讀品質 → C 零件 → N 線名 → V 數值 → S 公司標準 → T／G 文字與圖形 → A1 AI 補充（有選 AI 才有）。",
  "看結果：每一頁都會寫出結果（見「各頁結果怎麼看」）；這次沒有選的頁保留先前的結果，並標明「先前比對」。",
  "逐項判定：有問題、只是資訊，或待判定；點圖上的框就能直接選、直接寫備註，判定與備註會留下人名與時間，不改變程式找到的證據。",
  "下載報告交給主管覆檢：報告只截取兩版出問題的那一塊，每一項都有（參考項目也有；那一版沒有可以框的位置時寫明），主管在 Excel 的黃色覆檢欄位填寫結論。",
];

/** Principles every check follows. */
export const CIRCUIT_CHECK_PRINCIPLES: readonly string[] = [
  "每一項都要有兩版各自的證據：零件編號、腳號、線名，以及在兩版圖上的位置。沒有證據不能說「相同」，也不能說「有錯」。",
  "讀不清楚就列「需要判斷」並寫出缺什麼，不猜。",
  "「沒有差異」只用在這一頁真的比過（兩版逐點相同，或判讀品質通過），而且沒有任何必修、檢查或判斷項目。",
  "跨頁的檢查（位號或線名畫到別頁、線名接到別條線、跨頁符號）只用這個視窗裡讀過的頁（這次和之前在同一個視窗比對過的頁都算；關掉視窗就重新算）。有頁沒讀過或讀不到文字時，找不到的位號與線名列為需要判斷並寫明；所以同一頁先比全部頁面和只比這一頁，結果可能不同，以全部頁面比對為準。",
  "嚴重度由程式依規則判定，任何 AI 都不能把自己看到的東西列成必須馬上修正或必須檢查。",
  "以接法為準（線路圖要比的是接線，不是長相）：兩版都照零件腳位讀得出來的頁，每支腳接到哪裡已經一支一支比過，要你判定的只有跟電路有關的項目（零件、腳位接法、不接標記、線名接錯或對調、數值與上件、公司標準）；不影響接法的字、畫法、零件框裡的腳名稱與改名的線列為參考，不用判定。",
];

/** What each page result means: the words on the page chips, in 各頁結果 and in the report. */
export const CIRCUIT_PAGE_RESULTS: ReadonlyArray<readonly [string, string]> = [
  ["兩版相同", "兩版這一頁畫出來的圖逐點相同，不需要再看。"],
  ["內容相同", "兩版畫出來的點不完全一樣，但不同的只有不比對的地方：字只是位置不同、線或符號只是畫法不同，或整頁重畫而零件、線名、數值與每支腳的接法都相同。不需要再看。"],
  ["一版是圖片，沒有逐字比對", "這一頁有一版是圖片（字選不起來），沒有逐字比對，也不列項目；要核對內容請選 AI 服務再比對這一頁。"],
  ["內容沒有差異，接線沒比到", "整頁重畫的頁：零件編號、線名與數值相同，但讀不到可以逐支比的零件腳位，接線沒有比到；請看一次接線，或選 AI 服務再比對。"],
  ["已比對，沒有差異", "判讀品質通過、逐項比過，沒有必修、檢查或判斷項目。"],
  ["沒有差異，只有參考", "只有參考（不是錯誤）的項目，例如標題欄、改名但接法相同。"],
  ["必修 N・檢查 N・判斷 N", "列出還沒判定「只是資訊」的項目各幾項。有必修（或你判定「有問題」）的頁才是紅色；只有檢查、判斷或參考的頁維持灰色。"],
  ["讀不完整", "判讀品質（P2）沒有通過，接線要人工核對；其他項目照樣列出。"],
  ["有地方沒辦法確認", "圖形無法疊合比對，或 AI 說有項目無法確認；請看這一頁。"],
  ["比對失敗", "這一頁沒有結果；會寫出原因、要不要處理和怎麼處理。"],
  ["沒有比對", "官方版沒有對應的頁，所以不比對。"],
  ["還沒比對", "這一頁還沒有任何結果。"],
];
/** Where a page's result came from in the run on screen (owner: 「我沒有辦法分辨我這一次比對的出來的結果到底是有沒有比」). */
export const CIRCUIT_RUN_LABELS = { fresh: "這次新比對", reused: "沿用先前結果", earlier: "先前比對（這次沒有選）", none: "這次沒有選" } as const;

export type CircuitFailureKind = AiFailureKind | "answer" | "local-read" | "no-ai" | "local-report" | "save" | "discarded" | "unknown";
export type CircuitFailureAction = "馬上處理" | "稍後再試" | "不用處理";
/** Why a page failed, in words anyone can act on (owner: 「比對失敗的時候寫的那些內容很不夠直觀…到底是要不要處理」). */
export const CIRCUIT_FAILURES: Record<CircuitFailureKind, { title: string; why: string; action: CircuitFailureAction; steps: readonly string[] }> = {
  "local-read": { title: "這一頁在本機讀不出來", action: "馬上處理", why: "PDF 這一頁打不開或讀取時出錯（檔案損壞、這一頁是掃描的圖片沒有文字，或電腦記憶體不足）。",
    steps: ["在圖面翻到這一頁，確認兩份 PDF 都看得到。", "這一頁是掃描的圖片：選一個 AI 服務，按「只比對這一頁」。", "還是失敗：按「複製錯誤細節」交給管理者，這一頁先人工核對。"] },
  "no-ai": { title: "這一頁在本機讀不出來，也沒有選 AI 服務", action: "馬上處理", why: "本機讀不到這一頁的文字或線條，又沒有 AI 可以看圖。",
    steps: ["在「AI 服務」選一個服務並勾選「用 AI 複查」，再按「只比對這一頁」。", "沒有 AI 服務：這一頁請人工核對。"] },
  "local-report": { title: "這一頁的比對結果整理失敗", action: "馬上處理", why: "本機讀到了這一頁，但整理成結果時程式出錯。",
    steps: ["按「只比對這一頁」再試一次。", "還是失敗：按「複製錯誤細節」交給管理者。"] },
  save: { title: "結果已經比好，但存不進系統", action: "馬上處理", why: "比對已完成，儲存時網路或系統沒有回應；結果還留在這個視窗。",
    steps: ["網路恢復後按「繼續未完成頁面」，會直接儲存，不會再用 AI。", "沒有存就關閉視窗：這一頁要重新比對（本機比對不花錢）。"] },
  discarded: { title: "已捨棄這一頁還沒儲存的結果", action: "不用處理", why: "按了「捨棄未儲存結果」。",
    steps: ["要結果就再比對這一頁。"] },
  auth: { title: "AI 服務不能用（停用、到期或沒有權限）", action: "馬上處理", why: "AI 服務商拒絕這把金鑰；還沒比的頁也一起停下來了。",
    steps: ["請管理者在「API 管理」更新或啟用這個 AI 服務。", "或改選另一個 AI 服務；也可以取消「用 AI 複查」只用本機比對。"] },
  billing: { title: "AI 服務的帳戶沒有餘額", action: "馬上處理", why: "AI 服務商說帳戶餘額不足；還沒比的頁也一起停下來了。",
    steps: ["請管理者到 AI 服務商儲值，或改選另一個 AI 服務。", "取消「用 AI 複查」可以只用本機比對。"] },
  "daily-quota": { title: "AI 服務今天的額度用完了", action: "稍後再試", why: "這個 AI 服務今天能用的量已經用完；還沒比的頁也一起停下來了。",
    steps: ["明天額度恢復後按「繼續未完成頁面」。", "急的話改選另一個 AI 服務，或取消「用 AI 複查」只用本機比對。"] },
  "model-access": { title: "這個 AI 模型不能用", action: "馬上處理", why: "這個模型沒有使用權限，或不能看圖片。",
    steps: ["改選另一個能看圖片的 AI 服務，再按「繼續未完成頁面」。"] },
  busy: { title: "AI 服務忙碌", action: "稍後再試", why: "AI 服務商暫時忙不過來。",
    steps: ["過幾分鐘按「繼續未完成頁面」；已完成的頁都已儲存。"] },
  "minute-quota": { title: "AI 服務每分鐘的用量到了", action: "稍後再試", why: "短時間內送了太多頁給 AI。",
    steps: ["等一分鐘後按「繼續未完成頁面」。"] },
  timeout: { title: "AI 太久沒有回應", action: "稍後再試", why: "等了兩分鐘 AI 還沒有回答。",
    steps: ["按「繼續未完成頁面」再試；一直逾時就改選另一個 AI 服務。"] },
  network: { title: "網路或系統連線中斷", action: "稍後再試", why: "連不上網路或這個系統。",
    steps: ["網路恢復時會自動繼續；沒有繼續就按「繼續未完成頁面」。已完成的頁都已儲存。"] },
  tracking: { title: "網路或系統連線中斷", action: "稍後再試", why: "連不上這個系統的 AI 用量紀錄。",
    steps: ["網路恢復後按「繼續未完成頁面」。已完成的頁都已儲存。"] },
  invalid: { title: "AI 沒有完整回答", action: "馬上處理", why: "AI 的回答被截斷或拒絕回答，再問一次通常一樣。",
    steps: ["改選另一個 AI 服務再比對這一頁。", "或取消「用 AI 複查」，這一頁只用本機比對。"] },
  answer: { title: "AI 的回答看不懂", action: "馬上處理", why: "AI 回來的內容不是約定的格式。",
    steps: ["按「只比對這一頁」再試；還是一樣就改選另一個 AI 服務。", "或取消「用 AI 複查」，這一頁只用本機比對。"] },
  unknown: { title: "這一頁沒有比成功，原因還不清楚", action: "馬上處理", why: "程式遇到沒有預料到的狀況，還不知道是什麼造成的。",
    steps: ["按「只比對這一頁」再試。", "還是失敗：按「複製錯誤細節」交給管理者，這一頁先人工核對。"] },
};
// The messages of failures that carry no kind (an answer that failed validation, older pages), by their words.
const FAILURE_WORDS: ReadonlyArray<[RegExp, CircuitFailureKind]> = [
  [/已捨棄/, "discarded"], [/選擇 AI 服務後再試/, "no-ai"], [/無法在本機比對|這台電腦上(?:沒有讀出來|讀不出來)/, "local-read"], [/報告產生失敗|結果沒有整理出來/, "local-report"],
  [/尚未儲存|沒有儲存|還沒存進系統|沒有存進系統|沒有存進去/, "save"],
  // The sentences since 2026-12-04 say what the answer lacked; the earlier wording stays for results told before that.
  [/只寫到一半|拒絕回答/, "invalid"], [/^AI 的回答/, "answer"], [/資料不完整|不是可以讀取的格式|分析失敗/, "answer"], [/太忙/, "busy"], [/等了很久/, "timeout"],
  [/今日額度|今天的額度/, "daily-quota"], [/每分鐘/, "minute-quota"], [/逾時/, "timeout"], [/繁忙|忙碌/, "busy"], [/停用|到期|權限/, "auth"],
  [/餘額|帳單|billing/i, "billing"], [/連線|網路/, "network"], [/未完整|截斷|拒絕/, "invalid"], [/格式/, "answer"],
];
export function circuitFailureKind(kind: string | undefined, message?: string): CircuitFailureKind {
  if (kind && kind in CIRCUIT_FAILURES) return kind as CircuitFailureKind;
  for (const [pattern, guess] of FAILURE_WORDS) if (message && pattern.test(message)) return guess;
  return "unknown";
}
/** One failure in plain words: what happened, what was read, whether to act, and how. */
export function explainCircuitAiFailure({ kind, message, localRead = false }: { kind?: string; message?: string; localRead?: boolean }) {
  const resolved = circuitFailureKind(kind, message), item = CIRCUIT_FAILURES[resolved];
  const read = resolved === "save" ? "這一頁已經比對完成，只是還沒存進系統。"
    : resolved === "discarded" ? "這一頁的結果沒有保留。"
    : localRead && resolved !== "local-read" && resolved !== "no-ai" && resolved !== "local-report" ? "本機已經讀過這一頁，是交給 AI 複查這一步失敗；這一頁還沒有存結果。可以取消「用 AI 複查」，只用本機比對這一頁。"
    : "這一頁還沒有任何結果；其他頁不受影響，已完成的頁都已儲存。";
  return { kind: resolved, title: item.title, why: item.why, read, action: item.action, steps: item.steps, detail: message?.trim() ?? "" };
}

/**
 * The report's 問題清單 columns, in order, with what each says (owner: 「你的Excel資料某些欄位根本看不懂到底在說什麼」).
 * `review` columns are for the reviewer to fill in (yellow in the file).
 */
export const CIRCUIT_REPORT_COLUMNS: ReadonlyArray<{ name: string; meaning: string; review?: boolean }> = [
  { name: "嚴重度", meaning: "必須馬上修正（紅）、必須檢查與需要判斷（灰）。依「檢查規則」工作表的規則判定。" },
  { name: "規則", meaning: "找到這一項的規則編號與名稱，例如「C2 腳位接法」；怎麼查的寫在「檢查規則」工作表。" },
  { name: "比對版頁", meaning: "自己畫的 PDF 的頁碼。" },
  { name: "官方版頁", meaning: "官方版本 PDF 對應的頁碼。" },
  { name: "編號", meaning: "這一頁的項目編號（F1、F2…），和網站上、圖上框旁的編號一樣。" },
  { name: "問題", meaning: "一句話說明兩版哪裡不一樣。" },
  { name: "位置", meaning: "在圖上的大概位置（例如左上、中間偏右）。" },
  { name: "官方版本畫的", meaning: "官方版本這裡畫的內容（零件編號、腳號、線名）。" },
  { name: "自己畫的", meaning: "比對版這裡畫的內容。" },
  { name: "建議怎麼處理", meaning: "要怎麼核對或修改。" },
  { name: "官方版截圖", meaning: "只截官方版本出問題的那一塊，框起來的就是這一項。沒有截圖時，格子裡寫原因。" },
  { name: "自己畫的截圖", meaning: "只截比對版出問題的那一塊。沒有截圖時，格子裡寫原因：那一版沒有可以框的位置（例如那一版沒有這個東西），或那一頁的圖畫不出來（寫明是哪一版第幾頁）。" },
  { name: "網站上的判定", meaning: "在網站上判定的結果：有問題、只是資訊、待判定。" },
  { name: "網站上的備註", meaning: "在網站上判定時寫的備註，以及判定人和時間。" },
  { name: "覆檢結論", meaning: "主管填：有問題、只是資訊或待判定（下拉選）。", review: true },
  { name: "覆檢後嚴重度", meaning: "主管認為的嚴重度（下拉選）；和程式判的不同時填。", review: true },
  { name: "負責人", meaning: "誰去改。", review: true },
  { name: "期限", meaning: "什麼時候改好（日期）。", review: true },
  { name: "覆檢說明", meaning: "為什麼這樣判、要怎麼改。", review: true },
  { name: "覆檢人", meaning: "填覆檢的人。", review: true },
  { name: "覆檢日期", meaning: "覆檢的日期。", review: true },
  { name: "比對方式", meaning: "本機比對（程式比的）、本機比對＋AI，或只有 AI 看過。" },
  { name: "圖上位置", meaning: "框在整張圖上的位置（左、上、寬、高，佔整頁的百分比），找不到時用來定位。" },
];

/**
 * The report's 參考（不是錯誤） columns, in order (2026-12-02, owner: 「截圖最多300項我覺得不行必須全部因為N V要看全部」:
 * renamed nets (N1) and cross-sheet notes (N5) land here, so every reference item is cropped too).
 */
export const CIRCUIT_REPORT_REFERENCE_COLUMNS: ReadonlyArray<{ name: string; meaning: string }> = [
  { name: "比對版頁", meaning: "自己畫的 PDF 的頁碼。" },
  { name: "官方版頁", meaning: "官方版本 PDF 對應的頁碼。" },
  { name: "編號", meaning: "這一頁的項目編號（F1、F2…），和網站上、圖上框旁的編號一樣。" },
  { name: "規則", meaning: "找到這一項的規則編號與名稱，例如「N1 線名改名」；怎麼查的寫在「檢查規則」工作表。" },
  { name: "內容", meaning: "一句話說明兩版哪裡不一樣，以及為什麼不算錯。" },
  { name: "官方版本畫的", meaning: "官方版本這裡畫的內容（零件編號、腳號、線名）。" },
  { name: "自己畫的", meaning: "比對版這裡畫的內容。" },
  { name: "說明", meaning: "要不要再確認、怎麼確認。" },
  { name: "官方版截圖", meaning: "只截官方版本這一項的那一塊，框起來的就是這一項（線名改名框的是印線名的地方）。沒有截圖時，格子裡寫原因。" },
  { name: "自己畫的截圖", meaning: "只截比對版這一項的那一塊。沒有截圖時，格子裡寫原因：那一版沒有可以框的位置（例如跨頁符號只在比對版），或那一頁的圖畫不出來（寫明是哪一版第幾頁）。" },
];

/** The report's 各頁結果 columns, in order, with what each says. */
export const CIRCUIT_REPORT_PAGE_COLUMNS: ReadonlyArray<{ name: string; meaning: string }> = [
  { name: "比對版頁", meaning: "自己畫的 PDF 的頁碼。" },
  { name: "官方版頁", meaning: "官方版本 PDF 對應的頁碼；「無」表示官方版沒有對應的頁。" },
  { name: "結果", meaning: "這一頁比出來是什麼（見「檢查規則」工作表的各頁結果）。" },
  { name: "要不要處理", meaning: "這一頁接下來要做什麼。" },
  { name: "必修", meaning: "必須馬上修正的項目數（判定「只是資訊」的不算）。" },
  { name: "檢查", meaning: "必須檢查的項目數。" },
  { name: "判斷", meaning: "需要判斷的項目數。" },
  { name: "參考", meaning: "參考（不是錯誤）的項目數，列在「參考（不是錯誤）」工作表。" },
  { name: "比對方式", meaning: "本機比對、本機比對＋AI，或只有 AI 看過。" },
  { name: "這一頁的說明", meaning: "比對時寫下的摘要。" },
  { name: "失敗原因與處理", meaning: "比對失敗的頁：為什麼、要不要處理、怎麼處理，以及系統訊息。" },
  { name: "比對時間（台北）", meaning: "這一頁的結果是什麼時候比的。" },
  { name: "比對的人", meaning: "按比對的人。" },
  { name: "頁面配對", meaning: "這一頁怎麼對到官方版那一頁（依內容自動配對或手動指定）。" },
  { name: "官方版圖名", meaning: "官方版那一頁圖框上的圖名，照原文。" },
  { name: "官方版圖上頁碼", meaning: "官方版那一頁圖框上印的頁碼。" },
  { name: "自己畫的圖名", meaning: "自己畫的這一頁圖框上的圖名，照原文。" },
  { name: "自己畫的圖上頁碼", meaning: "自己畫的這一頁圖框上印的頁碼。" },
];

// Which rule a finding was found by, from its title. The local comparison writes its titles in fixed forms (matched here
// from the start of the title, so a cross-sheet note quoting another sheet's problem is not taken for that problem; the
// test table in circuitCheckRules.test.mjs holds every form); an AI model is asked to start each title with its rule in
// brackets ("[C2] …"). A title in none of these forms in a report an AI also read is the model's (stored before the tags).
// Reports already stored keep their exact bytes, so nothing is added to them.
const TITLE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/^判讀有問題：/, "P2"],
  [/^跨頁(?:符號|線) /, "N5"],
  [/^線名和基準版不一樣、但接到同樣腳位的線 /, "N1"],
  [/^線名對不上：/, "N2"],
  [/^差動對正負(?:可能)?接反：|^\S+ 訊號(?:可能)?接反：/, "N3"],
  [/^差動對少一條：/, "N4"],
  [/^電源符號不是公司標準的三角形：/, "S1"],
  [/^這一頁還是基準版的原圖/, "S1"],
  [/^兩版這一頁都一樣讀不出零件腳位/, "P2"],
  [/^本頁只在.{3}讀到的零件編號：/, "C1"],
  [/^本頁只在.{3}讀到的線路名稱：/, "N6"],
  [/^位號改了：/, "C1"],
  [/^位號重複：/, "C1"],
  [/^位號對不上：/, "C1"],
  [/^\S+ 兩版接到的地方都不一樣/, "C3"],
  [/^\S+ (?:兩端|有一端)接到別條線/, "C2"],
  [/^\S+ 的第 1、2 腳和基準版相反/, "C7"],
  [/^\S+ (?:沒有第 1、2 腳|只有第 [12] 腳，沒有第 [12] 腳)|^這一頁 \d+ 顆電阻、電容都沒有第 1、2 腳：|^比對版整份圖的電阻、電容都不印第 1、2 腳|^基準版有 \d+ 顆電阻、電容沒有印第 1、2 腳/, "S2"],
  [/^\d+ 顆零件兩版畫在不同頁，接線整塊板比過都一樣/, "C1"],
  [/^(?:只有一版寫的線名 \d+ 個|這一頁是方塊圖、表格或說明，沒有零件的腳可以比)/, "N6"],
  [/^備註裡寫的 \S+ 數值不一樣：|^\S+ 的數值不一樣（兩版都不上件）：/, "V1"],
  [/^\S+ (?:第 .+?腳|兩端|有一端)接的地方不一樣/, "C2"],
  [/^\S+ 第 .+?腳只有(?:基準版|比對版)有/, "C4"],
  [/^\d+ 顆零件接在同一條線上，這條線兩版不一樣：/, "C2"],
  [/^\S+ 兩版畫的腳不一樣/, "C5"],
  [/^\S+ 兩版的腳號寫法不同/, "C5"],
  [/^\d+ 顆零件兩版讀到的腳不一樣多/, "C4"],
  [/^\d+ 顆零件有腳沒讀到腳號，這些腳的接線沒有比/, "P2"],
  [/^\d+ 顆電阻、電容的腳接的地方和基準版不一樣/, "C2"],
  [/^\S+ 的不接標記（X）不一樣：/, "C6"],
  [/^(?:\S+ 的|\d+ 顆\S*的)數值不一樣：|^[^\s：]{1,12}的標示數量不一樣（沒有對到同一個零件編號）：|^\S+ 的數值要和同一組的 \S+ 一起核對：/, "V1"],
  [/^(?:\S+ 的|\d+ 顆零件的)上件狀態不一樣：|^\d+ 個不上件標示（NOPOP／NI）放的位置|^\d+ 個測試點的不上件標示/, "V2"],
  [/^(?:分段文字可能是 |數字標示 \S+ 的位置改變|本頁只在.{3}讀到的其他字：|\d+ 個腳號只是換了位置|說明文字不一樣 \d+ 段|符號上的腳位名稱或腳號只在一邊印 \d+ 個)/, "T1"],
  [/^(?:\d+ 段字內容一樣，只是位置不同|字的內容、線和符號都一樣，只差不到一個點的位置或很淡的顏色|這一塊整塊搬到別的位置或重畫，線跟著不一樣|\S+ 這一頁兩版都有，(?:基準版|比對版)多印 \d+ 次)/, "R1"],
  [/^\d+ 個跨頁符號旁的頁碼改了/, "N5"],
  [/^(?:兩版的線或符號不同|比對版(?:多|少)了一段線或符號|此區圖形位置或畫法不同|框內影像不同|這裡的線有一點點不一樣|這一塊的線或符號不一樣|這裡的線或符號不一樣)/, "G1"],
  [/^\S+ 零件裡印的字和另一版不同 /, "R1"],
  [/^(?:標題欄|很多頁的同一個地方都改了|這一塊整個搬走或重畫了|\d+ 段字一樣，只是換了位置|(?:基準版|比對版)多了彩色的框線或註記|\d+ 處符號或線只差一點點位置|整頁內容和圖框的相對位置不一樣|其他字不一樣|寫法不一樣、其實是同一個的名字|\S+ 在這一塊畫的次數不一樣|換了位置：|多頁共通：|圖框／標題欄文字不同|其他文字不同|零件位號換頁：|網路名稱換頁：)/, "R1"],
];
const TAG = /^\[([PCNVSTGRA]\d)\]\s*/;
const PREFIX = /^(?:不算錯：|參考：)(?:AI 補充：)?/;
/** The title without its 參考／不算錯／AI 補充 prefix and rule tag. */
export const circuitFindingText = (title: string) => title.replace(PREFIX, "").replace(TAG, "");
/** The title as written, without the rule tag an AI model was asked to put in front («參考：AI 補充：[C2] R5…» → «參考：AI 補充：R5…»). */
export const circuitFindingTitle = (title: string) => { const prefix = PREFIX.exec(title)?.[0] ?? ""; return prefix + title.slice(prefix.length).replace(TAG, ""); };
/**
 * An AI model's finding kept as it wrote it in a report the comparison also read (a page whose drawings cannot be overlaid):
 * given a rule tag when it has none, so it is still known as the model's and never graded above 需要判斷.
 */
export function tagCircuitAiFinding<T extends { title: string; category?: string }>(finding: T): T {
  if (TAG.test(finding.title.replace(PREFIX, ""))) return finding;
  const rule = finding.category === "connectivity" ? "G1" : finding.category === "net-name" ? "N6" : "T1";
  return { ...finding, title: `[${rule}] ${finding.title}`.slice(0, 300) };
}
const isAiAddition = (title: string) => /^參考：AI 補充：/.test(title);
const isTagged = (title: string) => TAG.test(title.replace(PREFIX, ""));
/**
 * A text finding is about a part (C1) or a line (N6) only when what changed is that name alone on each side («R101 → R110»);
 * a sentence that merely contains a part-like word (a sheet title «CON2A A1 - page 2») is a text change (T1). Both sides
 * of a rewrite must be part-like: «TP1 → GND» is a label that changed kind, a text change.
 */
function textRule(text: string) {
  const sides = text.split(" → ").map(side => side.trim().split(/\s+/).filter(Boolean));
  if (sides.some(words => words.length !== 1)) return "T1";
  const types = sides.map(([word]) => circuitTokenType(word));
  return types.every(type => type === "refdes") ? "C1" : types.every(type => type === "net") ? "N6" : "T1";
}

/** The rule of a finding, and whether its title is one the local comparison writes (or an AI model's tag). */
function classify(finding: { title: string; category?: string }): { rule: string; known: boolean } {
  if (isAiAddition(finding.title)) return { rule: "A1", known: true };
  const bare = finding.title.replace(PREFIX, ""), tagged = TAG.exec(bare)?.[1];
  if (tagged && RULES.has(tagged)) return { rule: tagged, known: true };
  const text = /^(?:字改了：|比對版少了：|比對版多了：)(.+)$/.exec(bare);
  // The doubt said after the words (「（其他頁這次沒有一起比對…）」) is not part of them.
  if (text) return { rule: textRule(text[1].replace(/（[^（）]*）$/, "")), known: true };
  const swap = /^同一位置的標示互換：(.+)$/.exec(bare);
  if (swap) return { rule: textRule(swap[1]) === "C1" ? "C1" : "T1", known: true };
  if (/^(?:本頁未對到 \S+，(?:基準版|比對版)第 .+ 頁有同名標示|這一頁只有(?:基準版|比對版)有 \S+，(?:基準版|比對版)第 .+ 頁才有同名標示)$/.test(bare)) return { rule: finding.category === "net-name" ? "N6" : "C1", known: true };
  for (const [pattern, rule] of TITLE_RULES) if (pattern.test(bare)) return { rule, known: true };
  // The same rule an untagged AI finding is given when it is kept (tagCircuitAiFinding): wiring G1, line names N6, else T1.
  return { rule: finding.category === "connectivity" ? "G1" : finding.category === "net-name" ? "N6" : "T1", known: false };
}
export const circuitFindingRule = (finding: { title: string; category?: string }) => classify(finding).rule;

/** Rules about one part: a title an AI model tagged with one of them and began with a Ref Des is about that part. */
const PART_RULES = new Set(["C1", "C2", "C3", "C4", "C5", "C6", "C7", "V1", "V2", "S2"]);
const NAME = "[^\\s（），、：]+";
/** «R5 第 2 腳…», «R5（比對版R6） 的數值…»: the forms the comparison writes about one part, its Ref Des first. */
const PART_FIRST = new RegExp(`^(${NAME})(?:（比對版(${NAME})）)? (?:第 .+?腳(?:接的地方不一樣|只有(?:基準版|比對版)有)|(?:兩端|有一端)接(?:到別條線|的地方不一樣)|兩版(?:接到的地方都不一樣|畫的腳不一樣|的腳號寫法不同)|沒有第 1、2 腳|只有第 [12] 腳，沒有第 [12] 腳|零件裡印的字和另一版不同|的(?:第 1、2 腳和基準版相反|不接標記（X）不一樣|數值不一樣|數值要和同一組的|上件狀態不一樣))`);
const RENAMED = new RegExp(`^位號改了：(${NAME}) → (${NAME})`);
const NUMBERED_TWICE = new RegExp(`^位號重複：(基準版|比對版)有 \\d+ 顆零件都標成 (${NAME})(?:.*?（這一頁的第 (\\d+) 顆)?`);
const ON_ONE_DRAWING = [new RegExp(`^位號對不上：(基準版|比對版)的 (${NAME}) 在`), new RegExp(`^本頁只在(基準版|比對版)讀到的零件編號：(${NAME})`)];
const ON_ANOTHER_SHEET = new RegExp(`^這一頁只有(基準版|比對版)有 (${NAME})，`);
const IN_A_NOTE = new RegExp(`^備註裡寫的 (${NAME}) 數值不一樣`);
export interface CircuitFindingPart { base?: string; work?: string }
const parts = new WeakMap<object, CircuitFindingPart | null>();
/**
 * The part a finding is about, by its Ref Des on each drawing (2026-12-24, owner: 「改成只合併同一顆零件的」): boxes on a
 * drawing are drawn as one only when they are about the same part there (circuitPdfMarkGroups.ts). Read from the title, as
 * the rule is, so nothing is stored for it. A renumbered part has two names («R5（比對版R6） …», «位號改了：R5 → R6»): R5 on
 * the reference drawing, R6 on the checked one, never one name for both (on a renumbered board the same number is another
 * part on the other drawing). A finding that names a part only one drawing has says so for that drawing alone. Findings
 * about several parts, a line, a word or the drawing itself have none, and neither has a title in a form not known here:
 * not knowing only leaves a box on its own. A new title form about one part is added here and to the test table.
 */
export function circuitFindingPart(finding: { title: string; category?: string }): CircuitFindingPart | null {
  // Findings are never changed in place (see `levels` below), and the panel asks for every mark on every render.
  const known = parts.get(finding);
  if (known !== undefined) return known;
  const part = readCircuitFindingPart(finding.title);
  parts.set(finding, part);
  return part;
}
function readCircuitFindingPart(title: string): CircuitFindingPart | null {
  const bare = title.replace(PREFIX, ""), tagged = TAG.exec(bare)?.[1], text = bare.replace(TAG, "");
  const both = (base: string, work = base) => ({ base: base.toUpperCase(), work: work.toUpperCase() });
  const one = (side: string, name: string) => side === "基準版" ? { base: name.toUpperCase() } : { work: name.toUpperCase() };
  if (tagged) {
    // An AI model's title: its rule says whether it is about a part, and then the Ref Des it begins with is the part.
    const first = /^([A-Za-z][\w.-]*)(?![\w.-])/.exec(text)?.[1];
    return first && PART_RULES.has(tagged) && circuitTokenType(first) === "refdes" ? both(first) : null;
  }
  const renamed = RENAMED.exec(text);
  if (renamed) return both(renamed[1], renamed[2]);
  const twice = NUMBERED_TWICE.exec(text);
  if (twice) {
    // Parts of one number drawn apart on the page are each their own part on the drawing that has them (the number alone
    // does not tell them apart); the other drawing has one part of that number, unless it is said to be the same there.
    const name = twice[2].toUpperCase(), copy = twice[3] ? `${name} 第 ${twice[3]} 顆` : name, mine = twice[1] === "比對版";
    return { base: !mine || /，基準版也一樣/.test(text) ? copy : name, work: mine ? copy : name };
  }
  const unmatched = ON_ONE_DRAWING[0].exec(text) ?? ON_ONE_DRAWING[1].exec(text);
  if (unmatched) return one(unmatched[1], unmatched[2]);
  const elsewhere = ON_ANOTHER_SHEET.exec(text);
  if (elsewhere) return circuitTokenType(elsewhere[2]) === "refdes" ? one(elsewhere[1], elsewhere[2]) : null;
  const words = /^(字改了|同一位置的標示互換|比對版少了|比對版多了)：(.+)$/.exec(text);
  if (words) {
    // The same reading as the rule (textRule): a Ref Des alone on each side, the doubt said after the words left off.
    const said = words[2].replace(/（[^（）]*）$/, "");
    if (textRule(said) !== "C1") return null;
    const [left, right] = said.split(" → ").map(side => side.trim());
    return words[1] === "比對版少了" ? one("基準版", left) : words[1] === "比對版多了" ? one("比對版", left) : right ? both(left, right) : null;
  }
  const noted = IN_A_NOTE.exec(text);
  if (noted) return both(noted[1]);
  const first = PART_FIRST.exec(text);
  return first ? both(first[1], first[2]) : null;
}

/** A report no local comparison read: only an AI model looked at it (or it was saved before 2026-11-19). */
const aiOnly = (report?: { source?: string; local?: unknown } | null) => Boolean(report && report.source !== "local" && !report.local);
/** A report the local comparison and an AI model both read: a title in none of the comparison's forms is the model's. */
const aiAlsoRead = (report?: { source?: string; local?: unknown } | null) => Boolean(report && report.source !== "local" && report.local);

// Findings and reports are never changed in place (a judgement makes a new object), so a level worked out once is kept per
// object: a run of 185 pages re-renders every page's result on each progress step.
const levels = new WeakMap<object, { report: unknown; level: CircuitSeverity }>();
export function circuitFindingSeverity(finding: { title: string; category?: string; certainty?: string }, report?: { source?: string; local?: unknown } | null): CircuitSeverity {
  const known = levels.get(finding);
  if (known && known.report === (report ?? null)) return known.level;
  const level = gradeCircuitFinding(finding, report);
  levels.set(finding, { report: report ?? null, level });
  return level;
}
function gradeCircuitFinding(finding: { title: string; category?: string; certainty?: string }, report?: { source?: string; local?: unknown } | null): CircuitSeverity {
  if (isCircuitReferenceFinding(finding)) return "reference";
  const { rule: id, known } = classify(finding), rule = circuitCheckRule(id), bare = circuitFindingText(finding.title);
  let level: CircuitSeverity = rule.level ?? "check";
  for (const step of rule.refine ?? []) if (step.match.test(bare)) { level = step.level; break; }
  // Two labels swapped in place: whether the parts swapped is for C3 to say (the wiring), so this one is to judge.
  if (/^同一位置的標示互換：/.test(bare)) level = "judge";
  if (rule.unclearIsJudge && finding.certainty === "unclear" && level !== "reference") level = "judge";
  // Only what the comparison proved is 必須馬上修正 or 必須檢查; what only a model saw is a lead to judge.
  const model = isTagged(finding.title) || aiOnly(report) || (aiAlsoRead(report) && !known);
  if (model && (level === "critical" || level === "check")) level = "judge";
  return level;
}

export type CircuitSeverityCounts = Record<CircuitSeverity, number>;
export const emptyCircuitSeverityCounts = (): CircuitSeverityCounts => ({ critical: 0, check: 0, judge: 0, reference: 0 });
/** How many findings of each level still stand (one judged 不是錯誤 is no longer counted). */
export function countCircuitSeverities(findings: ReadonlyArray<{ title: string; category?: string; certainty?: string; decision?: string }>, report?: { source?: string; local?: unknown } | null): CircuitSeverityCounts {
  const counts = emptyCircuitSeverityCounts();
  for (const finding of findings) if (finding.decision !== "dismissed") counts[circuitFindingSeverity(finding, report)]++;
  return counts;
}
/** 「必修 1・檢查 2」 for the levels present (reference left out unless asked). */
export function describeCircuitSeverityCounts(counts: CircuitSeverityCounts, withReference = false) {
  return CIRCUIT_SEVERITY_ORDER.filter(level => counts[level] > 0 && (withReference || level !== "reference")).map(level => `${CIRCUIT_SEVERITY[level].short} ${counts[level]}`).join("・");
}
export const topCircuitSeverity = (counts: CircuitSeverityCounts): CircuitSeverity | null => CIRCUIT_SEVERITY_ORDER.find(level => level !== "reference" && counts[level] > 0) ?? null;
/** Sorts findings most serious first, keeping the page order within a level. */
export function sortCircuitFindingsBySeverity<T extends { title: string; category?: string; certainty?: string }>(findings: readonly T[], report?: { source?: string; local?: unknown } | null): T[] {
  const rank = (finding: T) => CIRCUIT_SEVERITY_ORDER.indexOf(circuitFindingSeverity(finding, report));
  return findings.map((finding, index) => ({ finding, index, rank: rank(finding) })).sort((left, right) => left.rank - right.rank || left.index - right.index).map(entry => entry.finding);
}

/** The rules as an AI model is told them: the same list, so any model checks the same way and files each finding under a rule. */
export function circuitCheckRulesPrompt() {
  const rules = CIRCUIT_CHECK_RULES.filter(rule => rule.id !== "P1").map(rule => `[${rule.id}] ${rule.name}：${rule.what} 做法：${rule.how.join(" ")} 等級：${rule.levels}`).join("\n");
  const levels = CIRCUIT_SEVERITY_ORDER.map(level => `${CIRCUIT_SEVERITY[level].label}：${CIRCUIT_SEVERITY[level].meaning}`).join("\n");
  return `線路比對檢查規範 ${CIRCUIT_CHECK_RULES_VERSION}。照下面的規則檢查。每一筆 finding 的 title 開頭用方括號寫規則編號，例如「[C2] R5 第 2 腳兩版接到不同的腳位」；找不到適用的規則就用 [T1]（文字）或 [G1]（圖形）。不是錯誤、只是讓人知道的，title 開頭寫「參考：」。
你只看得到這一對頁面：需要別頁證據的判斷（位號或線名畫到別頁、線名接到別條線、匯流排或差動對對調要追到另一端、跨頁符號）只能當線索，certainty 一律用 unclear，並寫出要到哪裡核對。
原則：
${CIRCUIT_CHECK_PRINCIPLES.map((line, index) => `${index + 1}. ${line}`).join("\n")}
規則：
${rules}
嚴重度（程式依規則判定，你只要寫對規則編號與 certainty）：
${levels}`;
}

/** docs/線路比對檢查規範.md: the same rules for people, rendered here so the file never drifts from the code. */
export function renderCircuitCheckRulesMarkdown() {
  const lines = [
    "# 線路比對檢查規範",
    "",
    `版本：${CIRCUIT_CHECK_RULES_VERSION}。本文件由 \`src/components/circuit-changes/circuitCheckRules.ts\` 產生；修改規則請改那個檔案，再執行 \`node scripts/export-circuit-check-rules.mjs\`，測試會確認兩者一致。料號申請 → 線路修改 → AI 比對新舊版的本機比對、交給任何 AI 模型的提示、報告與畫面上的「檢查規則」都使用同一份規則。`,
    "",
    "## 操作流程",
    "",
    ...CIRCUIT_CHECK_STEPS.map((line, index) => `${index + 1}. ${line}`),
    "",
    "## 原則",
    "",
    ...CIRCUIT_CHECK_PRINCIPLES.map(line => `- ${line}`),
    "",
    "## 嚴重度與顏色",
    "",
    "| 等級 | 顏色 | 圖上標記 | 代表什麼 | 要怎麼做 |",
    "| --- | --- | --- | --- | --- |",
    ...CIRCUIT_SEVERITY_ORDER.map(level => { const item = CIRCUIT_SEVERITY[level]; return `| ${item.label} | ${item.colour} | ${item.dashed ? "虛線框" : "實線框"}${item.symbol ? `，編號前加「${item.symbol}」` : ""} | ${item.meaning} | ${item.action} |`; }),
    "",
    `每一項的判定：${CIRCUIT_DECISION_ORDER.map(decision => CIRCUIT_DECISION_LABELS[decision]).join("、")}，點圖上的框就能直接選，並寫下備註。紅色只給必須馬上修正的項目；必須檢查、需要判斷與參考都是灰色（2026-12-04 起）。判定「${CIRCUIT_DECISION_LABELS.confirmed}」的項目變成紅色（參考項目除外），編號後加 ✓；選了「${CIRCUIT_DECISION_LABELS.pending}」或寫了備註還沒決定的，編號後加「待」；判定「${CIRCUIT_DECISION_LABELS.dismissed}」的項目在圖上變成綠色（已看過），不算在數量裡。三種判定和備註都寫進報告與紀錄。`,
    "",
    "## 規則",
    "",
  ];
  let group = "";
  for (const rule of CIRCUIT_CHECK_RULES) {
    if (rule.group !== group) { group = rule.group; lines.push(`### ${group}`, ""); }
    lines.push(`#### ${rule.id} ${rule.name}`, "", `檢查什麼：${rule.what}`, "", "怎麼查：", "", ...rule.how.map(step => `- ${step}`), "", `等級：${rule.levels}`, "");
  }
  lines.push("## 各頁結果怎麼看", "", "| 結果 | 意思 |", "| --- | --- |", ...CIRCUIT_PAGE_RESULTS.map(([name, meaning]) => `| ${name} | ${meaning} |`), "",
    `每一頁也會寫這個結果是從哪裡來的：${Object.values(CIRCUIT_RUN_LABELS).join("、")}。只比對部分頁時，其他頁保留先前的結果。`, "",
    "## 比對失敗時怎麼看", "", "| 畫面上寫的 | 為什麼 | 要不要處理 | 怎麼處理 |", "| --- | --- | --- | --- |",
    ...[...new Set(Object.values(CIRCUIT_FAILURES))].map(item => `| ${item.title} | ${item.why} | ${item.action} | ${item.steps.join(" ")} |`), "",
    "## 報告與覆檢", "",
    "- 下載的 Excel 有：總覽、問題清單、各頁結果、參考（不是錯誤）、欄位說明、檢查規則。",
    "- 問題清單依嚴重度排序，每一項只截取兩版出問題的那一塊並排（官方版本、自己畫的），不放整頁截圖。",
    "- 每一項都附截圖，沒有數量上限；參考（不是錯誤）的項目（例如線名改名、跨頁符號）也一樣。那一版沒有可以框的位置時截圖欄寫明；那一頁的圖畫不出來時，截圖欄寫明是哪一版第幾頁，總覽也會列出。",
    `- 黃色欄位給主管覆檢，覆檢結論可選：${CIRCUIT_REVIEW_VERDICTS.join("、")}。`, "",
    "問題清單的欄位：", "", "| 欄位 | 意思 |", "| --- | --- |", ...CIRCUIT_REPORT_COLUMNS.map(column => `| ${column.name}${column.review ? "（覆檢）" : ""} | ${column.meaning} |`), "",
    "各頁結果的欄位：", "", "| 欄位 | 意思 |", "| --- | --- |", ...CIRCUIT_REPORT_PAGE_COLUMNS.map(column => `| ${column.name} | ${column.meaning} |`), "",
    "參考（不是錯誤）的欄位：", "", "| 欄位 | 意思 |", "| --- | --- |", ...CIRCUIT_REPORT_REFERENCE_COLUMNS.map(column => `| ${column.name} | ${column.meaning} |`), "");
  return lines.join("\n");
}
