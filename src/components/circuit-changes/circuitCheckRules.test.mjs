import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

// 線路比對檢查規範 (2026-12-02): one list of rules, filed and graded the same way on the site, in the AI prompt, in the
// report and in docs/線路比對檢查規範.md.
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const load = loader();
const k = load("src/components/circuit-changes/circuitCheckRules.ts");
const local = { source: "local", local: { method: 14 } }, merged = { source: "ai", local: { method: 14 } }, aiOnly = { source: "ai" };

// Every kind of title the local comparison writes (circuitPdfLocalDiff.ts), with the rule and level it is filed under.
// A sixth column names the part the finding is about (2026-12-24, 「改成只合併同一顆零件的」: only one part's boxes are drawn
// as one): its Ref Des, «基準版的>比對版的» when the drawings call it differently, one side left empty when only the other
// drawing has it. No column: several parts, a line, a word or the drawing itself.
const TITLES = [
  ["判讀有問題：基準版 4 個零件編號對不到零件（共 12 個）", "connectivity", "unclear", "P2", "judge"],
  ["判讀有問題：比對版 88 支腳的零件讀不到編號（共 120 支）", "connectivity", "unclear", "P2", "judge"],
  ["參考：兩版這一頁都一樣讀不出零件腳位（6 個零件編號對不到零件（共 6 個）），接線沒有用腳位比", "connectivity", "unclear", "P2", "reference"],
  ["U1618 第 2 腳接的地方不一樣", "connectivity", "suspected", "C2", "critical", "U1618"],
  ["4 顆零件接在同一條線上，這條線兩版不一樣：基準版 RAIL_A，比對版 RAIL_B（C1、C2、R3、U4）", "connectivity", "suspected", "C2", "critical"],
  ["L21 有一端接的地方不一樣", "connectivity", "suspected", "C2", "critical", "L21"],
  ["U3 兩版接到的地方都不一樣（可能是零件編號換了）", "connectivity", "suspected", "C3", "critical", "U3"],
  // Since 2026-12-04 pins 1 and 2 of a resistor or capacitor are not a finding: one reference line a page, and the titles of
  // reports saved before read as reference under the rule they had.
  ["參考：2 顆電阻、電容的腳接的地方和基準版不一樣（電阻電容的第 1、2 腳不列為問題）：C7、R5", "connectivity", "unclear", "C2", "reference"],
  ["R90618 第 2 腳接的地方不一樣", "connectivity", "suspected", "C2", "reference", "R90618"],
  ["R12 第 1 腳接的地方不一樣", "connectivity", "suspected", "C2", "reference", "R12"],
  ["C21 有一端接的地方不一樣", "connectivity", "suspected", "C2", "reference", "C21"],
  ["C2（比對版C102） 第 2 腳接的地方不一樣", "connectivity", "suspected", "C2", "reference", "C2>C102"],
  ["R7 兩版接到的地方都不一樣（可能是零件編號換了）", "connectivity", "suspected", "C3", "reference", "R7"],
  ["U3 第 1 腳接的地方不一樣", "connectivity", "suspected", "C2", "critical", "U3"],
  ["R12 第 3 腳接的地方不一樣", "connectivity", "suspected", "C2", "critical", "R12"],
  ["C5 第 2 腳只有基準版有", "connectivity", "suspected", "C4", "check", "C5"],
  ["C5 第 2 腳只有比對版有（另一版只讀到這顆的一支腳，待確認）", "connectivity", "unclear", "C4", "judge", "C5"],
  ["參考：2 顆零件兩版讀到的腳不一樣多（符號畫法不同，或有腳沒讀到），只比兩版都有的腳：C30、U7", "connectivity", "unclear", "C4", "reference"],
  ["參考：J1 兩版的腳號寫法不同（基準版 1A、1B、2A…，比對版 1_1、1_2、2_1…），改用接的線對照：28 支腳接的線都一樣", "connectivity", "unclear", "C5", "reference", "J1"],
  ["J1 兩版的腳號寫法不同（基準版 1A、1B、2A…，比對版 1_1、1_2、2_1…），改用接的線對照，有 2 條線接的腳數不一樣（待確認）", "connectivity", "unclear", "C5", "judge", "J1"],
  ["R7 兩版畫的腳不一樣，旁邊的接法跟著不同（R8、R9）", "connectivity", "suspected", "C5", "check", "R7"],
  ["R7 兩版畫的腳不一樣，旁邊的接法跟著不同（有腳號是推測的，待確認）", "connectivity", "unclear", "C5", "judge", "R7"],
  ["不算錯：線名和基準版不一樣、但接到同樣腳位的線 3 條", "net-name", "unclear", "N1", "reference"],
  // 以接法為準 (2026-12-02): the words inside a part, a word or drawing difference the pins decided, a page read sparsely.
  ["不算錯：U2 零件裡印的字和另一版不同 3 處（腳名稱等）", "label-name", "unclear", "R1", "reference", "U2"],
  ["參考：字改了：QMX4410NV-GP → QMX4410NV_REV2_B（接法照腳位比過）", "label-name", "unclear", "T1", "reference"],
  ["參考：這裡的線或符號不一樣（接法照腳位比過）", "connectivity", "unclear", "G1", "reference"],
  ["參考：此區圖形位置或畫法不同，請對照兩版（這一頁有一版的字讀不到）", "connectivity", "unclear", "G1", "reference"],
  ["判讀有問題：比對版這一頁讀到的字比基準版少很多（6 段，基準版 40 段）", "label-name", "unclear", "P2", "judge"],
  // Since method 16 (2026-12-02): a pin open in both drawings, marked no-connect in one only.
  ["CONN2E 的不接標記（X）不一樣：第 E9 腳基準版打叉（不接）、比對版沒有", "connectivity", "suspected", "C6", "check", "CONN2E"],
  ["U7 的不接標記（X）不一樣：第 3 腳基準版打叉（不接）、比對版沒有；第 5 腳比對版打叉（不接）、基準版沒有", "connectivity", "suspected", "C6", "check", "U7"],
  // Since method 15 (2026-12-02) one finding per renamed line, both names in the title.
  ["不算錯：線名和基準版不一樣、但接到同樣腳位的線 P3V3_STBY → 3V3_SB", "net-name", "unclear", "N1", "reference"],
  ["不算錯：線名和基準版不一樣、但接到同樣腳位的線 PCIE_RX0_P／PCIE_RX0P → SSD_RX0_P", "net-name", "unclear", "N1", "reference"],
  ["線名對不上：基準版 SMB_SCL，比對版 SMB_SDA", "connectivity", "suspected", "N2", "critical"],
  ["線名對不上：基準版 NET_A，比對版 NET_A_OUT（其他頁這次沒有一起比對，可能在別頁接起來）", "connectivity", "unclear", "N2", "judge"],
  ["比對版少了：TP9（其他頁這次沒有一起比對，可能畫在別頁）", "label-name", "unclear", "C1", "judge", "TP9>"],
  ["比對版多了：NET_B（其他頁這次沒有一起比對，可能畫在別頁）", "net-name", "unclear", "N6", "judge"],
  ["參考：線名對不上：基準版 A，比對版 B", "connectivity", "unclear", "N2", "reference"],
  ["差動對正負接反：基準版 PCIE_TX_P，比對版 PCIE_TX_N", "connectivity", "suspected", "N3", "critical"],
  ["I2C 訊號接反：基準版 SCL，比對版 SDA", "connectivity", "suspected", "N3", "critical"],
  ["參考：SPI 訊號可能接反：基準版 MOSI，比對版 MISO", "connectivity", "unclear", "N3", "reference"],
  ["差動對少一條：比對版有 USB_DP，找不到 USB_DN", "connectivity", "suspected", "N4", "check"],
  ["參考：跨頁符號 PWR_EN 寫著接到第 7 頁，但第 7 頁找不到 PWR_EN", "connectivity", "suspected", "N5", "reference"],
  ["參考：跨頁線 PWR_EN 接到的第 7 頁有問題：R5 第 1 腳接的地方不一樣", "connectivity", "suspected", "N5", "reference"],
  ["本頁只在基準版讀到的零件編號：R99", "label-name", "suspected", "C1", "critical", "R99>"],
  ["本頁只在比對版讀到的零件編號：R99（其他頁這次沒有一起比對，可能畫在別頁）", "label-name", "unclear", "C1", "judge", ">R99"],
  ["本頁未對到 R99，比對版第 6 頁有同名標示", "label-name", "unclear", "C1", "judge"],
  ["這一頁只有基準版有 R99，比對版第 6 頁才有同名標示", "label-name", "unclear", "C1", "judge", "R99>"],
  ["這一頁只有比對版有 NEW_NET，基準版第 2 頁才有同名標示", "net-name", "unclear", "N6", "judge"],
  ["本頁只在比對版讀到的線路名稱：NEW_NET", "net-name", "suspected", "N6", "check"],
  ["本頁未對到 NEW_NET，基準版第 2 頁有同名標示", "net-name", "unclear", "N6", "judge"],
  // A Ref Des rewritten in place is 必須馬上修正 only when both drawings read it as a part's (位號改了); a part-like word
  // nobody's pins hang on may be a pin or ball name (A1), so it is 必須檢查 (ChatGPT review 2026-12-02).
  ["位號改了：R101 → R110", "label-name", "suspected", "C1", "critical", "R101>R110"],
  ["位號重複：比對版有 2 顆零件都標成 R12", "label-name", "suspected", "C1", "critical", "R12"],
  ["位號重複：比對版有 2 顆零件都標成 R12（第 3、7 頁）", "label-name", "suspected", "C1", "critical", "R12"],
  ["位號重複：比對版有 4 顆零件都標成 TP1（這一頁的第 2 顆，共 4 顆）", "label-name", "suspected", "C1", "critical", "TP1>TP1 第 2 顆"],
  ["位號重複：基準版有 3 顆零件都標成 TP1（這一頁的第 3 顆，共 3 顆）", "label-name", "unclear", "C1", "judge", "TP1 第 3 顆>TP1"],
  ["位號重複：比對版有 2 顆零件都標成 R12，基準版也一樣", "label-name", "suspected", "C1", "critical", "R12"],
  ["位號重複：比對版這一頁有 9 個位號各標在不只一顆零件上：R1、R2、R3、R4、R5、R6、R7、R8 等", "label-name", "suspected", "C1", "critical"],
  ["位號重複：基準版有 2 顆零件都標成 R12", "label-name", "unclear", "C1", "judge", "R12"],
  ["位號對不上：基準版的 C55 在比對版對不到同一顆零件", "label-name", "unclear", "C1", "judge", "C55>"],
  ["位號對不上：比對版的 C55 在基準版對不到同一顆零件", "label-name", "unclear", "C1", "judge", ">C55"],
  ["U2（比對版U102） 第 2 腳接的地方不一樣", "connectivity", "suspected", "C2", "critical", "U2>U102"],
  ["R2（比對版R102） 的數值不一樣：33Ω → 51Ω", "label-name", "suspected", "V1", "check", "R2>R102"],
  ["C2（比對版C102） 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標", "label-name", "suspected", "V2", "check", "C2>C102"],
  ["字改了：R101 → R110", "label-name", "suspected", "C1", "check", "R101>R110"],
  ["字改了：A1 → A2", "label-name", "suspected", "C1", "check", "A1>A2"],
  ["字改了：TP1 → GND", "label-name", "suspected", "T1", "check"],
  ["比對版少了：R101", "label-name", "suspected", "C1", "check", "R101>"],
  ["比對版多了：GPIO_RESET", "net-name", "suspected", "N6", "check"],
  ["字改了：USB_DP → USB_D_P", "net-name", "suspected", "N6", "check"],
  ["字改了：10K → 4.7K", "label-name", "suspected", "T1", "check"],
  // A sentence that only contains a part-like word is a text change, not a part (found on the AI review fixture's sheet titles).
  ["字改了：QA schematic - CON2A A1 - page 2 → QA schematic - CON2A A1 - page 1", "label-name", "suspected", "T1", "check"],
  ["比對版少了：R5 10K", "label-name", "suspected", "T1", "check"],
  ["R90410 的數值不一樣：2.21KΩ → 100KΩ", "label-name", "suspected", "V1", "check", "R90410"],
  ["2 顆電阻的數值不一樣：10KΩ → 4.7KΩ（標示離零件編號太遠，沒有逐顆對到）", "label-name", "suspected", "V1", "check"],
  ["電阻的標示數量不一樣（沒有對到同一個零件編號）：基準版 10KΩ 多 2 個；比對版沒有多的", "label-name", "unclear", "V1", "check"],
  ["1 顆電阻的數值不一樣：基準版這裡標 0Ω，另一版沒有對到同樣的數值（旁邊對不到零件編號）", "label-name", "unclear", "V1", "check"],
  ["R12 的數值要和同一組的 R11 一起核對：R11 0Ω → 51Ω，R12 基準版讀到 0Ω、比對版沒有讀到數值", "label-name", "unclear", "V1", "judge", "R12"],
  ["R12 的數值要和同一組的 R11 一起核對：R11 0Ω → 51Ω，R12 兩版都讀到 0Ω", "label-name", "unclear", "V1", "judge", "R12"],
  // 2026-12-17: the whole board compared, the ends of resistors and capacitors, diodes turned round, pins 1 and 2 printed.
  ["R23 有一端接到別條線：基準版 RAIL_A，比對版 RAIL_B", "connectivity", "suspected", "C2", "critical", "R23"],
  ["C2（比對版C22） 有一端接到別條線", "connectivity", "suspected", "C2", "critical", "C2>C22"],
  ["R1 兩端接到別條線：基準版 A／B，比對版 C／D", "connectivity", "suspected", "C2", "critical", "R1"],
  ["參考：2 顆電阻、電容的腳接的地方和基準版不一樣（有線沒讀出來，不能確定）：C7、R5", "connectivity", "unclear", "C2", "reference"],
  ["D2 的第 1、2 腳和基準版相反", "connectivity", "suspected", "C7", "critical", "D2"],
  ["D2 的第 1、2 腳和基準版相反（比對版的二極體大多這樣編號）", "connectivity", "unclear", "C7", "judge", "D2"],
  ["R45 沒有第 1、2 腳，可能拉錯零件來源", "label-name", "suspected", "S2", "critical", "R45"],
  ["C3 只有第 1 腳，沒有第 2 腳，可能拉錯零件來源", "label-name", "suspected", "S2", "critical", "C3"],
  ["R2 沒有第 1、2 腳（旁邊有腳號，但離得太遠，不確定是不是它的）", "label-name", "unclear", "S2", "judge", "R2"],
  ["這一頁 12 顆電阻、電容都沒有第 1、2 腳：C1、C2", "label-name", "unclear", "S2", "judge"],
  ["參考：比對版整份圖的電阻、電容都不印第 1、2 腳，這一頁沒有逐顆檢查", "label-name", "unclear", "S2", "reference"],
  ["參考：基準版有 1 顆電阻、電容沒有印第 1、2 腳：R2", "label-name", "unclear", "S2", "reference"],
  ["R38 的數值不一樣（兩版都不上件）：4.99KΩ → 49.9KΩ", "label-name", "unclear", "V1", "judge", "R38"],
  ["備註裡寫的 C5 數值不一樣：22nF → 47nF", "label-name", "unclear", "V1", "judge", "C5"],
  ["不算錯：3 顆零件兩版畫在不同頁，接線整塊板比過都一樣（U1、U2、U3）", "label-name", "unclear", "C1", "reference"],
  ["參考：只有一版寫的線名 5 個（RAIL_A、VIN）", "net-name", "unclear", "N6", "reference"],
  ["R12 的上件狀態不一樣：基準版標了 NOPOP，比對版沒有標", "label-name", "suspected", "V2", "check", "R12"],
  // A test point is a bare pad (2026-12-04): the line a new comparison writes, and the title reports saved before carry.
  ["參考：4 個測試點的不上件標示（NOPOP／NI）只有一版有（測試點沒有零件要上，不列為問題）：TP1、TP2、TP3A、TP10", "label-name", "unclear", "V2", "reference"],
  ["TP12 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標", "label-name", "suspected", "V2", "reference", "TP12"],
  ["TP12 的數值不一樣：0Ω → 100Ω", "label-name", "suspected", "V1", "check", "TP12"],
  ["1 顆零件的上件狀態不一樣：比對版這裡多 1 個不上件標示（NOPOP／NI），旁邊對不到零件編號", "label-name", "unclear", "V2", "check"],
  // Since 2026-12-04 a round power symbol is right too (S1 is reference): the title of a report saved before is read as reference.
  ["電源符號不是公司標準的三角形：P3V3、P5V（這頁 4 個）", "net-name", "suspected", "S1", "reference"],
  ["參考：這一頁還是基準版的原圖（標題欄相同，還沒重畫）；重畫時電源符號要用公司標準的三角形，不是圓形：P3V3、P5V（這頁 4 個）", "net-name", "unclear", "S1", "reference"],
  ["參考：跨頁符號 3 個寫的頁碼，在那一頁找不到同名的線（PWR_EN→第 7 頁、PWR_OK→第 7 頁、RST_N→第 9 頁）", "connectivity", "suspected", "N5", "reference"],
  ["參考：跨頁線 2 條接到的頁有問題（PWR_EN→第 7 頁：R5 第 1 腳接的地方不一樣、RST_N→第 9 頁：線名對不上（基準版叫 RST））", "connectivity", "suspected", "N5", "reference"],
  ["分段文字可能是 R12，請核對零件編號", "label-name", "unclear", "T1", "judge"],
  // Two Ref Des swapped in place: whether the parts swapped is for the wiring (C3) to say.
  ["同一位置的標示互換：R1 → R2", "label-name", "unclear", "C1", "judge", "R1>R2"],
  ["同一位置的標示互換：13 → 14", "label-name", "unclear", "T1", "judge"],
  ["數字標示 12 的位置改變", "label-name", "unclear", "T1", "judge"],
  ["參考：35 個腳號只是換了位置（1、2、3）（接法照腳位比過）", "label-name", "unclear", "T1", "reference"],
  ["參考：說明文字不一樣 1 段（POWER INPUT（只在比對版））", "label-name", "unclear", "T1", "reference"],
  ["參考：13 個跨頁符號旁的頁碼改了（NET_A：3 → 8）", "net-name", "unclear", "N5", "reference"],
  ["參考：符號上的腳位名稱或腳號只在一邊印 2 個（IO（只在比對版）、GND（只在比對版））", "label-name", "unclear", "T1", "reference"],
  ["不算錯：14 段字內容一樣，只是位置不同（文字只比內容，不比位置）", "label-name", "unclear", "R1", "reference"],
  ["不算錯：字的內容、線和符號都一樣，只差不到一個點的位置或很淡的顏色", "label-name", "unclear", "R1", "reference"],
  ["參考：這一塊整塊搬到別的位置或重畫，線跟著不一樣（2 處；字的內容照字比過）", "connectivity", "unclear", "R1", "reference"],
  ["參考：P3V3 這一頁兩版都有，比對版多印 1 次", "net-name", "unclear", "R1", "reference"],
  ["兩版的線或符號不同", "connectivity", "suspected", "G1", "check"],
  ["比對版多了一段線或符號", "connectivity", "suspected", "G1", "check"],
  ["這裡的線或符號不一樣", "connectivity", "unclear", "G1", "check"],
  ["這一塊的線或符號不一樣（3 處）", "connectivity", "unclear", "G1", "check"],
  ["這裡的線有一點點不一樣（接點或線的長短）", "connectivity", "unclear", "G1", "check"],
  ["此區圖形位置或畫法不同，請對照兩版", "connectivity", "unclear", "G1", "judge"],
  ["框內影像不同，請核對符號、線條與顏色", "connectivity", "unclear", "G1", "judge"],
  ["不算錯：標題欄不一樣（公司、作者、日期等 3 處）", "label-name", "unclear", "R1", "reference"],
  ["不算錯：很多頁的同一個地方都改了（SHEET 1 → SHEET 2）", "label-name", "unclear", "R1", "reference"],
  ["參考：這一塊整個搬走或重畫了：12 段字的位置不一樣，零件和線路名稱都一樣", "connectivity", "unclear", "R1", "reference"],
  ["參考：12 段字一樣，只是換了位置或是符號上的腳位名稱（A、B）", "label-name", "unclear", "R1", "reference"],
  ["不算錯：比對版多了彩色的框線或註記 2 處（不是線路）", "connectivity", "unclear", "R1", "reference"],
  ["參考：3 處符號或線只差一點點位置，形狀一樣（不到一支腳的距離）", "connectivity", "unclear", "R1", "reference"],
  ["參考：其他字不一樣 4 個（數值、腳位名稱或備註）", "label-name", "unclear", "R1", "reference"],
  ["參考：AI 補充：[C2] R5 第 2 腳可能接到 R6", "connectivity", "suspected", "A1", "reference", "R5"],
];

test("every kind of finding the comparison writes is filed under its rule and graded as the rulebook says", () => {
  for (const [title, category, certainty, rule, level] of TITLES) {
    const finding = { title, category, certainty };
    assert.equal(k.circuitFindingRule(finding), rule, title);
    assert.equal(k.circuitFindingSeverity(finding, local), level, title);
  }
  // Every rule that finds something is reached by some title.
  for (const rule of k.CIRCUIT_CHECK_RULES.filter(item => item.level)) assert.ok(TITLES.some(row => row[3] === rule.id), rule.id);
});

test("the part a finding is about is read from its title, by the name each drawing gives it", () => {
  const plain = value => JSON.parse(JSON.stringify(value)), about = (title, category) => plain(k.circuitFindingPart({ title, category }));
  let named = 0;
  for (const [title, category, , , , part] of TITLES) {
    const [base, work = base] = (part ?? "").split(">");
    assert.deepEqual(about(title, category), part ? { ...(base && { base }), ...(work && { work }) } : null, title);
    named += part ? 1 : 0;
  }
  assert.ok(named >= 50, `${named} titles name one part`);
  // The same number written in small letters is the same part.
  assert.deepEqual(about("r5 第 2 腳接的地方不一樣"), { base: "R5", work: "R5" });
  // An AI model's title: its tag says whether it is about a part at all, and the Ref Des it begins with is the part.
  assert.deepEqual(about("[V1] R5的數值和官方版不同"), { base: "R5", work: "R5" });
  assert.equal(about("[N3] I2C 訊號接反"), null, "a rule about lines");
  assert.equal(about("[C2] 這一塊的接法不同"), null, "no Ref Des first");
  assert.equal(about("[C2] P3V3 接到別的地方"), null, "a line name first");
  // A form not known here names no part (the box is then drawn on its own): never a guess from a word in the middle.
  assert.equal(about("跨頁線 PWR_EN 接到的第 7 頁有問題：R5 第 1 腳接的地方不一樣"), null);
  assert.equal(about("R5 和 R6 的位置對調"), null);
  // Asked again for the same finding, the answer is the one already worked out.
  const finding = { title: "位號改了：R101 → R110" };
  assert.equal(k.circuitFindingPart(finding), k.circuitFindingPart(finding));
});

test("what only an AI model saw is never more than 需要判斷, and its rule comes from the tag it was asked to write", () => {
  const tagged = { title: "[C2] R5 第 2 腳兩版接到不同的腳位", category: "connectivity", certainty: "suspected" };
  assert.equal(k.circuitFindingRule(tagged), "C2");
  assert.equal(k.circuitFindingSeverity(tagged, merged), "judge", "kept as the model wrote it on a page the comparison could not overlay");
  assert.equal(k.circuitFindingSeverity(tagged, aiOnly), "judge");
  assert.equal(k.circuitFindingSeverity({ title: "接點是否實際連通無法確認", category: "connectivity" }, aiOnly), "judge", "an untagged old answer too");
  assert.equal(k.circuitFindingSeverity({ title: "[N1] 改名但接法相同", category: "net-name" }, aiOnly), "reference");
  assert.equal(k.circuitFindingSeverity({ title: "參考：AI 補充：[C2] R5", category: "connectivity" }, merged), "reference");
  assert.equal(k.circuitFindingText("參考：AI 補充：[C2] R5 第 2 腳"), "R5 第 2 腳");
  // A local finding on a page an AI also read keeps the level the rules give it.
  assert.equal(k.circuitFindingSeverity({ title: "U5 第 2 腳接的地方不一樣", category: "connectivity", certainty: "suspected" }, merged), "critical");
  // A report saved before the tags kept some of the model's wiring leads as written: a title in none of the comparison's
  // forms is the model's, never above 需要判斷, even when it uses the comparison's words (ChatGPT review 2026-12-02).
  assert.equal(k.circuitFindingSeverity({ title: "下方水平線中央有空隙", category: "connectivity" }, merged), "judge");
  assert.equal(k.circuitFindingSeverity({ title: "R5 和 R6 接的地方不一樣，請核對", category: "connectivity" }, merged), "judge");
  assert.equal(k.circuitFindingSeverity({ title: "下方水平線中央有空隙", category: "connectivity" }, local), "check", "in a local report every title is the comparison's");
  // A cross-sheet note quoting the other sheet's problem stays a cross-sheet note.
  assert.equal(k.circuitFindingRule({ title: "參考：跨頁線 EN 接到的第 7 頁有問題：R5 第 1 腳接的地方不一樣" }), "N5");
});

test("a part not found while other pages were not read with this one is said with that doubt (C1: 需要判斷, not 必須馬上修正)", () => {
  const d = load("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const item = (str, x, y) => ({ str, x, y, width: 0.05, height: 0.012 });
  const diff = { textComparable: true, graphicsComparable: false, sizeChanged: false, textChanges: [], regions: [], redrawn: "layout", pages: { base: 7, work: 7 }, contents: { base: [], work: [] },
    contentChanges: [{ side: "base", token: "R99", type: "refdes", count: 1, item: item("R99", 0.5, 0.5) }] };
  const find = cross => d.summarizeCircuitLocalDiff(diff, null, 40, cross).findings.find(finding => finding.title.includes("R99"));
  const everyPage = find({ base: new Map(), work: new Map() });
  assert.equal(everyPage.title, "本頁只在基準版讀到的零件編號：R99");
  assert.equal(k.circuitFindingSeverity(everyPage, local), "critical");
  const somePages = find({ base: new Map(), work: new Map(), partial: true });
  assert.equal(somePages.title, "本頁只在基準版讀到的零件編號：R99（其他頁這次沒有一起比對，可能畫在別頁）");
  assert.equal(somePages.certainty, "unclear");
  assert.match(somePages.suggestion, /全部頁面比對/);
  assert.equal(k.circuitFindingSeverity(somePages, local), "judge");
  // Per PDF (ChatGPT review, round 3): every page of the redraw read, but the reference has pages paired with nothing.
  // A part only the reference has was looked for in the whole redraw: proven missing. A part only the redraw has may be on
  // an unread reference page: to judge.
  const referenceUnread = { base: new Map(), work: new Map(), partial: { base: true, work: false } };
  assert.equal(find(referenceUnread).title, "本頁只在基準版讀到的零件編號：R99");
  const extra = { ...diff, contentChanges: [{ side: "work", token: "R77", type: "refdes", count: 1, item: item("R77", 0.5, 0.5) }] };
  const extraTitle = d.summarizeCircuitLocalDiff(extra, null, 40, referenceUnread).findings.find(finding => finding.title.includes("R77"));
  assert.equal(extraTitle.title, "本頁只在比對版讀到的零件編號：R77（其他頁這次沒有一起比對，可能畫在別頁）");
  assert.equal(k.circuitFindingSeverity(extraTitle, local), "judge");
});

test("a Ref Des rewritten in place says 位號改了 only when both drawings read it as a part's (its pins hang on it)", () => {
  const d = load("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const item = (str, x, y) => ({ str, x, y, width: 0.05, height: 0.012 });
  const page = { textComparable: true, graphicsComparable: true, fullPaint: { state: "different", width: 800, height: 600 }, sizeChanged: false, regions: [],
    textChanges: [{ kind: "changed", before: item("R101", 0.3, 0.3), after: item("R110", 0.3, 0.3) }] };
  const titles = diff => d.summarizeCircuitLocalDiff(diff, null, 40).findings.map(finding => finding.title);
  assert.ok(titles(page).includes("字改了：R101 → R110"), "no pins read: it may be a pin or ball name");
  const pin = (ref, number) => ({ ref, pin: String(number), net: number, box: { x: 0.3, y: 0.32, width: 0.01, height: 0.01 } });
  const netlist = ref => ({ page: 1, pins: [pin(ref, 1), pin(ref, 2)], names: [], stats: { segments: 0, texts: 0, dots: 0, refWords: 1, refsRead: 1, unnumberedPins: 0 }, roles: {} });
  const proved = titles({ ...page, netlists: { base: netlist("R101"), work: netlist("R110") } });
  assert.ok(proved.includes("位號改了：R101 → R110"), proved.join(" | "));
  assert.equal(k.circuitFindingSeverity({ title: "位號改了：R101 → R110", category: "label-name", certainty: "suspected" }, local), "critical");
  // Only one side read as a part: not proven.
  assert.ok(titles({ ...page, netlists: { base: netlist("R101"), work: netlist("R999") } }).includes("字改了：R101 → R110"));
  // A part of that name elsewhere on the sheet does not make this label its Ref Des (a ball name inside a BGA that a
  // capacitor elsewhere also bears), and one part drawn in sections is one part (ChatGPT review 2026-12-02).
  const far = (ref, x) => ({ ...netlist(ref), pins: [{ ...pin(ref, 1), box: { x, y: 0.9, width: 0.01, height: 0.01 } }, { ...pin(ref, 2), box: { x: x + 0.02, y: 0.9, width: 0.01, height: 0.01 } }] });
  assert.ok(titles({ ...page, netlists: { base: far("R101", 0.8), work: far("R110", 0.8) } }).includes("字改了：R101 → R110"));
  const sections = { ...page, textChanges: [{ kind: "changed", before: item("U4401A", 0.3, 0.3), after: item("U4401B", 0.3, 0.3) }] };
  assert.ok(titles({ ...sections, netlists: { base: netlist("U4401"), work: netlist("U4401") } }).includes("字改了：U4401A → U4401B"));
  // The part nearest the label must be that part (round 3): a name printed beside another part is not this part's.
  // R101's pins are within reach of the label (as in the proved case above), but a pin of U9 is nearer to it.
  const beside = ref => ({ ...netlist(ref), pins: [...netlist(ref).pins, { ...pin("U9", 1), box: { x: 0.32, y: 0.3, width: 0.01, height: 0.01 } }] });
  assert.ok(titles({ ...page, netlists: { base: beside("R101"), work: beside("R110") } }).includes("字改了：R101 → R110"));
  // Only the nearest-part rule stops it: without U9 the same pins prove it.
  assert.ok(titles({ ...page, netlists: { base: netlist("R101"), work: netlist("R110") } }).includes("位號改了：R101 → R110"));
});

test("titles stay filed when a part has many pins, and only the comparison's own forms are taken as its", () => {
  // A BGA with 200 pins joined elsewhere: the title lists twelve and says how many, so what it is never falls off the end.
  assert.equal(k.circuitFindingRule({ title: "U1 第 A1、A2、A3、A4、A5、A6、A7、A8、A9、A10、A11、A12 等 200 支腳接的地方不一樣", category: "connectivity" }), "C2");
  assert.equal(k.circuitFindingRule({ title: "U1 第 A1、A2 等 40 支腳只有基準版有", category: "connectivity" }), "C4");
  // An old model title that quotes the comparison's words in the middle is not the comparison's.
  const quoted = { title: "AI 看到：電阻的標示數量不一樣（沒有對到同一個零件編號）：請核對", category: "label-name" };
  assert.equal(k.circuitFindingSeverity(quoted, merged), "judge");
  assert.equal(k.circuitFindingRule({ title: "電阻的標示數量不一樣（沒有對到同一個零件編號）：基準版 10KΩ 多 2 個；比對版沒有多的", category: "label-name" }), "V1");
  // An untagged line-name item is N6, the rule a kept AI finding is given too.
  assert.equal(k.circuitFindingRule({ title: "SCL 名稱和官方版不同", category: "net-name" }), "N6");
  assert.equal(k.circuitFindingSeverity({ title: "SCL 名稱和官方版不同", category: "net-name" }, aiOnly), "judge");
});

test("a page beside a scanned sheet still has its own names searched, so its PDF counts as read (round 4)", () => {
  const d = load("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const item = (str, x, y) => ({ str, x, y, width: 0.05, height: 0.012 });
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(d.circuitPageNames([item("R5 10K", 0.4, 0.4), item("NET_A", 0.5, 0.5)])), ["R5", "NET_A"]);
  const compared = { pages: { base: 1, work: 1 }, textComparable: true, contents: { base: ["R1"], work: ["R1"] } };
  const besideScan = { pages: { base: 2, work: 2 }, textComparable: false, indexNames: { work: ["R5", "NET_A"] } };
  const index = d.indexCircuitPageContents([compared, besideScan]);
  assert.deepEqual(plain(index.work.get("R5")), [2]);
  assert.equal(index.base.get("R5"), undefined);
  assert.equal(d.circuitSideIndexed(besideScan, "work"), true, "the drawn side was searched");
  assert.equal(d.circuitSideIndexed(besideScan, "base"), false, "the scanned side was not");
  assert.equal(d.circuitSideIndexed(compared, "base"), true);
});

test("counts leave out findings judged 不是錯誤, and sorting puts the most serious first", () => {
  const findings = [
    { title: "字改了：10K → 4.7K", category: "label-name" },
    { title: "U5 第 2 腳接的地方不一樣", category: "connectivity" },
    { title: "不算錯：標題欄不一樣（公司 1 處）", category: "label-name" },
    { title: "U6 第 1 腳接的地方不一樣", category: "connectivity", decision: "dismissed" },
  ];
  assert.deepEqual({ ...k.countCircuitSeverities(findings, local) }, { critical: 1, check: 1, judge: 0, reference: 1 });
  assert.equal(k.describeCircuitSeverityCounts(k.countCircuitSeverities(findings, local)), "必修 1・檢查 1");
  assert.equal(k.topCircuitSeverity(k.countCircuitSeverities(findings, local)), "critical");
  assert.deepEqual(k.sortCircuitFindingsBySeverity(findings, local).map(item => item.title.slice(0, 4)), ["U5 第", "U6 第", "字改了：", "不算錯："]);
});

test("the three answers have one name each, are offered in the owner's order, and an untouched finding has none (2026-12-04)", () => {
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(k.CIRCUIT_DECISION_LABELS), { pending: "待判定", confirmed: "有問題", dismissed: "只是資訊" });
  assert.deepEqual(plain(k.CIRCUIT_DECISION_ORDER), ["confirmed", "dismissed", "pending"]);
  assert.deepEqual(plain(k.CIRCUIT_REVIEW_VERDICTS), plain(k.CIRCUIT_DECISION_ORDER.map(decision => k.CIRCUIT_DECISION_LABELS[decision])), "the reviewer's words are the site's words in the same order");
  assert.deepEqual(Object.keys(k.CIRCUIT_DECISION_HINTS).sort(), ["confirmed", "dismissed", "pending"]);
  assert.match(k.CIRCUIT_DECISION_HINTS.dismissed, /綠色/);
  // Since 2026-12-04 a finding judged 有問題 turns red on the drawing, whatever its level, except an item for reference.
  assert.match(k.CIRCUIT_DECISION_HINTS.confirmed, /；選了以後圖上的框變成紅色（參考項目維持灰色）$/);
  assert.doesNotMatch(k.renderCircuitCheckRulesMarkdown(), /保留原來的顏色/);
  assert.match(k.renderCircuitCheckRulesMarkdown(), /判定「有問題」的項目.{0,20}變成紅色（參考項目除外）/);
  for (const hint of Object.values(k.CIRCUIT_DECISION_HINTS)) assert.doesNotMatch(hint, /確認要改|不是錯誤|待查/);
  const at = "2026-12-04T01:00:00.000Z";
  for (const [finding, answer] of [
    [{ decision: "pending", reviewedAt: "" }, ""],
    [{ decision: "pending" }, ""],
    [{}, ""],
    [{ decision: "pending", reviewedAt: at }, "pending"],
    [{ decision: "confirmed", reviewedAt: at }, "confirmed"],
    [{ decision: "confirmed", reviewedAt: "" }, "confirmed"],
    [{ decision: "dismissed", reviewedAt: at }, "dismissed"],
    [{ decision: "dismissed" }, "dismissed"],
    [{ decision: "something else", reviewedAt: at }, ""],
  ]) assert.equal(k.circuitFindingAnswer(finding), answer, JSON.stringify(finding));
  // The rulebook, its steps and its report columns say the new words only.
  const docs = k.renderCircuitCheckRulesMarkdown();
  assert.match(docs, /每一項的判定：有問題、只是資訊、待判定，點圖上的框就能直接選/);
  assert.match(docs, /判定「只是資訊」的項目在圖上變成綠色（已看過）/);
  for (const text of [docs, ...k.CIRCUIT_CHECK_STEPS, ...k.CIRCUIT_REPORT_COLUMNS.map(column => column.meaning)]) assert.doesNotMatch(text, /確認要改|判定「不是錯誤」|待查/);
  assert.equal(k.CIRCUIT_CHECK_RULES_VERSION, "1.7（2026-12-24）");
});

test("one rule says what is to be fixed (red): 必須馬上修正 not judged 只是資訊, or anything but reference judged 有問題 (2026-12-04)", () => {
  const at = "2026-12-04T01:00:00.000Z";
  const answers = {
    untouched: { decision: "pending", reviewedAt: "" },
    older: { decision: "pending" },
    pending: { decision: "pending", reviewedAt: at },
    confirmed: { decision: "confirmed", reviewedAt: at },
    dismissed: { decision: "dismissed", reviewedAt: at },
  };
  const expected = {
    critical: { untouched: true, older: true, pending: true, confirmed: true, dismissed: false },
    check: { untouched: false, older: false, pending: false, confirmed: true, dismissed: false },
    judge: { untouched: false, older: false, pending: false, confirmed: true, dismissed: false },
    reference: { untouched: false, older: false, pending: false, confirmed: false, dismissed: false },
  };
  for (const level of k.CIRCUIT_SEVERITY_ORDER) for (const [name, finding] of Object.entries(answers)) {
    assert.equal(k.circuitNeedsFix(level, finding), expected[level][name], `${level} × ${name}`);
  }
  assert.deepEqual(Object.keys(expected).sort(), [...k.CIRCUIT_SEVERITY_ORDER].sort(), "every level is in the table");
});

test("a failure says what happened, whether to act and how, from its kind or from the words of an older message", () => {
  const timeout = k.explainCircuitAiFailure({ kind: "timeout", message: "選用的 AI 模型回應逾時，請稍後重試。", localRead: true });
  assert.equal(timeout.title, "AI 太久沒有回應");
  assert.equal(timeout.action, "稍後再試");
  assert.match(timeout.read, /本機已經讀過這一頁/);
  assert.equal(timeout.detail, "選用的 AI 模型回應逾時，請稍後重試。");
  assert.equal(k.explainCircuitAiFailure({ message: "已捨棄未儲存結果" }).action, "不用處理");
  assert.equal(k.explainCircuitAiFailure({ message: "這一頁無法在本機比對，請選擇 AI 服務後再試。" }).kind, "no-ai");
  assert.equal(k.explainCircuitAiFailure({ kind: "auth" }).action, "馬上處理");
  assert.equal(k.explainCircuitAiFailure({ message: "something odd" }).kind, "unknown");
  // An answer that failed validation carries no kind; its words say what it was (seen on 只比對這一頁).
  assert.equal(k.explainCircuitAiFailure({ message: "AI 初審資料不完整，原有結果未變更。請重試或改用其他模型。" }).title, "AI 的回答看不懂");
  assert.equal(k.explainCircuitAiFailure({ message: "AI 的回覆不是可以讀取的格式，原有結果未變更。" }).kind, "answer");
  // The same failures in the words a person reads since 2026-12-04 classify the same way.
  for (const [message, kind] of [
    ["AI 的回答不能用：缺了總結、三項檢查或問題清單，或是問題列了超過 40 項。這次不採用，這一頁原本的結果沒有被動到。可以再比一次，或換一個 AI 服務。", "answer"],
    ["AI 的回答不是約定的樣子，程式讀不出來。這次不採用，這一頁原本的結果沒有被動到。可以再比一次，或換一個 AI 服務。", "answer"],
    ["AI 的回答只寫到一半，或它拒絕回答這一頁。這次不採用，這一頁原本的結果沒有被動到。再問一次多半一樣，請換一個 AI 服務。", "invalid"],
    ["這一頁在這台電腦上沒有讀出來，原因還不清楚。請找管理者。", "local-read"],
    ["這一頁讀到了，但結果沒有整理出來，原因還不清楚。再比一次這一頁；還是不行的話，請找管理者。", "local-report"],
    ["比對版第 3 頁的結果還沒存進系統，因為現在連不上系統，網路可能斷了。", "save"],
    ["等了很久，這個 AI 還是沒有回答這一頁。過一下再比；一直這樣就換一個 AI 服務。", "timeout"],
    ["這個 AI 服務現在太忙，沒有接這一頁。過幾分鐘再比，或換一個 AI 服務。", "busy"],
  ]) assert.equal(k.explainCircuitAiFailure({ message }).kind, kind, message);
  for (const [kind, item] of Object.entries(k.CIRCUIT_FAILURES)) {
    assert.ok(item.title && item.why && item.steps.length, kind);
    assert.ok(["馬上處理", "稍後再試", "不用處理"].includes(item.action), kind);
  }
});

test("any AI model is told every rule and to start each title with its rule", () => {
  const prompt = k.circuitCheckRulesPrompt();
  for (const rule of k.CIRCUIT_CHECK_RULES.filter(item => item.id !== "P1")) assert.ok(prompt.includes(`[${rule.id}] ${rule.name}`), rule.id);
  assert.match(prompt, /title 開頭用方括號寫規則編號/);
  assert.match(prompt, /必須馬上修正：/);
});

test("docs/線路比對檢查規範.md is the rulebook rendered from the code (node scripts/export-circuit-check-rules.mjs)", async () => {
  const file = await readFile(new URL("../../../docs/線路比對檢查規範.md", import.meta.url), "utf8");
  assert.equal(file.replace(/\r\n/g, "\n"), k.renderCircuitCheckRulesMarkdown());
});

test("the drawing marks use the rulebook's exact colours", async () => {
  const css = await readFile(new URL("./circuitPdfMarks.css", import.meta.url), "utf8");
  for (const level of ["critical", "judge", "reference"]) assert.match(css, new RegExp(`\\.circuit-pdf-ai-mark\\[data-severity="${level}"\\] \\{ --mark: ${k.CIRCUIT_SEVERITY[level].colour};`), level);
  assert.match(css, new RegExp(`\\.circuit-pdf-ai-mark \\{ --mark: ${k.CIRCUIT_SEVERITY.check.colour};`));
  assert.match(css, new RegExp(`\\.circuit-severity\\[data-severity="critical"\\] \\{ --severity: ${k.CIRCUIT_SEVERITY.critical.colour}; \\}`));
  // 只是資訊 (2026-12-04): looked at, a green box whatever its level, the number on a darker green.
  assert.match(css, /\.circuit-pdf-ai-mark\[data-seen\] \{ --mark: #16a34a; --tint: transparent;/);
  assert.match(css, /\.circuit-pdf-ai-mark\[data-seen\]::before \{ border: 2px solid #16a34a;/);
  assert.match(css, /\.circuit-pdf-ai-mark\[data-seen\] > span \{ background: #15803d; \}/);
  assert.match(css, /\.circuit-severity-swatch\[data-seen\] \{ --mark: #16a34a;/);
  // The same green in 放大檢視, for the one finding it was opened on (2026-12-26): box, number, 跳到差異 and the words.
  assert.match(css, /\.circuit-pdf-ai-annotation-box\[data-seen\] \{ --mark: #16a34a; --tint: transparent; \}/);
  assert.match(css, /\.circuit-pdf-ai-annotation-box\[data-seen\]::before \{ border: 2px solid #16a34a; background: transparent;/);
  assert.match(css, /\.circuit-pdf-ai-annotation-box\[data-seen\] > span \{ background: #15803d; \}/);
  assert.match(css, /\.circuit-pdf-ai-zoom-findings button\[data-seen\] \{ --edge: #15803d; \}/);
  assert.match(css, /\.circuit-pdf-ai-zoom-detail\[data-seen\] \{ box-shadow: inset 4px 0 0 #16a34a; \}/);
  assert.ok(css.indexOf(".circuit-pdf-ai-annotation-box[data-seen] {") > css.indexOf(".circuit-pdf-ai-annotation-box[data-fix] {"), "looked at is green after the levels and the red");
  // Red is only what must be fixed (2026-12-04, owner: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」):
  // 必須馬上修正 keeps the red, 必須檢查 and 需要判斷 take the grey of 參考.
  assert.equal(k.CIRCUIT_SEVERITY.critical.colour, "#e11d48");
  assert.equal(k.CIRCUIT_SEVERITY.critical.tint, "#ffe4ea");
  for (const level of ["check", "judge", "reference"]) {
    assert.equal(k.CIRCUIT_SEVERITY[level].colour, "#64748b", level);
    assert.equal(k.CIRCUIT_SEVERITY[level].tint, "#f1f5f9", level);
  }
  for (const selector of ["circuit-pdf-ai-annotation-box", "circuit-finding-card", "circuit-finding-card-item", "circuit-severity-swatch", "circuit-severity", "circuit-severity-filter"]) {
    assert.match(css, new RegExp(`\\.${selector} \\{ --[a-z-]+: #64748b;`), `${selector}: the default colour is grey`);
    assert.match(css, new RegExp(`\\.${selector}\\[data-severity="judge"\\] \\{ --[a-z-]+: #64748b;`), `${selector}: 需要判斷 is grey`);
  }
  // A level badge, swatch, filter and a box on the drawing still name 必須馬上修正 in red by its level.
  for (const selector of ["circuit-pdf-ai-mark", "circuit-pdf-ai-annotation-box", "circuit-severity-swatch", "circuit-severity", "circuit-severity-filter"]) {
    assert.match(css, new RegExp(`\\.${selector}\\[data-severity="critical"\\] \\{ --[a-z-]+: #e11d48;`), `${selector}: 必須馬上修正 is red`);
  }
  // A card, a card item and a review row are red only through data-fix (a 必須馬上修正 judged 只是資訊 is green, not red).
  for (const selector of ["circuit-finding-card", "circuit-finding-card-item", "circuit-pdf-ai-finding"]) {
    assert.doesNotMatch(css, new RegExp(`\\.${selector}\\[data-severity="critical"\\][^{}]*\\{[^}]*#e11d48`), `${selector}: no red by level`);
  }
  // No level but 必須馬上修正 is given red anywhere in the file.
  for (const level of ["check", "judge", "reference"]) assert.doesNotMatch(css, new RegExp(`\\[data-severity="${level}"\\][^{}]*\\{[^}]*#e11d48`), `${level} is never red`);
  // Red is otherwise only given by data-fix (circuitNeedsFix); a judged 有問題 answer alone (data-confirmed) styles nothing,
  // so an item for reference judged 有問題 stays grey.
  assert.ok(!css.includes("[data-confirmed]"), "data-confirmed gives no colour");
  const has = rule => assert.ok(css.includes(rule), rule);
  has(".circuit-pdf-ai-mark[data-fix] { --mark: #e11d48; --tint: #e11d4814; }");
  has(".circuit-pdf-ai-mark[data-fix]::before { border-style: solid; }");
  has(".circuit-pdf-ai-annotation-box[data-fix] { --mark: #e11d48; --tint: #e11d4814; }");
  has(".circuit-pdf-ai-annotation-box[data-fix]::before { border-style: solid; }");
  has(".circuit-finding-card[data-fix] { --edge: #e11d48; }");
  has(".circuit-finding-card-item[data-fix] { --item-edge: #e11d48; }");
  has(".circuit-pdf-ai-finding[data-fix] { --edge: #e11d48; --crop-edge: #e11d48; }");
  has(".circuit-pdf-ai-finding[data-seen] { --edge: #16a34a; --crop-edge: #16a34a; }");
  has("border: 2px solid var(--crop-edge, #64748b);");
  has(".circuit-pdf-ai-batch-pages [data-fix] { --edge: #e11d48; }");
  has(".circuit-pdf-ai-run-list [data-fix] { --edge: #e11d48; }");
  has(".circuit-pdf-ai-result-label[data-fix] { --edge: #e11d48; }");
  has(".circuit-pdf-ai-zoom-findings button[data-fix] { --edge: #e11d48; }");
  // The fix rule sets only the line style; the width stays the level's (必須馬上修正 3 px).
  assert.ok(!/\[data-fix\]::before \{[^}]*border-width/.test(css), "data-fix does not change the width");
  has('.circuit-pdf-ai-mark[data-severity="critical"]::before { border-width: 3px; }');
  // Judged 只是資訊 wins over to-be-fixed on a card (green after red in the file).
  assert.ok(css.indexOf(".circuit-finding-card[data-seen] {") > css.indexOf(".circuit-finding-card[data-fix] {"), "a card all looked at is green");
  // The page overview: the only red rule is a page with something to fix (data-fix). No overview rule is keyed on a level
  // or on a page that could not be confirmed; those keep the grey of the row. Green is a page with nothing listed.
  assert.match(css, /\.circuit-pdf-strip > \[data-fix\]:not\(\[data-current\]\) \{ background: #e11d48; \}/);
  const strip = css.match(/\.circuit-pdf-strip[^{}]*\{[^}]*\}/g) ?? [];
  assert.deepEqual(strip.filter(rule => /#e11d48/.test(rule)), [".circuit-pdf-strip > [data-fix]:not([data-current]) { background: #e11d48; }"], "the only red overview rule is data-fix");
  assert.ok(strip.length >= 2, "the overview rules were found");
  for (const rule of strip) {
    assert.doesNotMatch(rule.split("{")[0], /data-severity/, `no overview rule is keyed on a level: ${rule}`);
    assert.doesNotMatch(rule.split("{")[0], /unverified/, `no overview rule is keyed on unverified: ${rule}`);
  }
  assert.match(css, /\.circuit-pdf-strip > \[data-ai="clear"\]:not\(\[data-current\]\), \.circuit-pdf-strip > \[data-ai="confirmed"\]:not\(\[data-current\]\) \{ box-shadow: none; background: #16a34a; \}/);
  // Among the pages of a run, green is only identical and clean; a page with only reference items is not green any more.
  assert.match(css, /\.circuit-pdf-ai-batch-pages \[data-outcome="identical"\], \.circuit-pdf-ai-batch-pages \[data-outcome="clean"\] \{ box-shadow: inset 4px 0 0 #16a34a; \}/);
  assert.doesNotMatch(css, /\[data-outcome="common"\][^{}]*\{[^}]*#16a34a/, "a page with only reference items is not green");
  assert.doesNotMatch(css, /unverified"\][^{}]*\{[^}]*#e11d48/, "no rule paints a page that only could not be confirmed red");
  assert.doesNotMatch(css, /unverified"\][^{}]*\{[^}]*--warning/, "nor in the warning colour");
  // A failed page stays red among the pages of a run.
  assert.match(css, /\.circuit-pdf-ai-batch-pages \[data-outcome="failed"\] \{ box-shadow: inset 4px 0 0 #e11d48; \}/);
});

test("the overview and the page status take no colour from a level or from unverified outside circuitPdfMarks.css", async () => {
  const pdf = await readFile(new URL("./circuitPdf.css", import.meta.url), "utf8");
  for (const rule of pdf.match(/\.circuit-pdf-strip > \[data-ai[^{}]*\{[^}]*\}/g) ?? []) {
    assert.doesNotMatch(rule.split("{")[0], /"(diff|unverified|confirmed|clear|reference)"/, `circuitPdf.css colours the overview only for new and current: ${rule}`);
  }
  // The status chip is red only for a page with something to fix.
  assert.match(pdf, /\.circuit-pdf-ai-status\[data-fix\] \{ color: #ff9a9e; \}/);
  assert.doesNotMatch(pdf, /\.circuit-pdf-ai-status\[data-kind="(diff|unverified)"\]/);
});

test("the report explains every column, and the reviewer's columns are marked", () => {
  assert.ok(k.CIRCUIT_REPORT_COLUMNS.every(column => column.name && column.meaning));
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(k.CIRCUIT_REPORT_COLUMNS.filter(column => column.review).map(column => column.name)), ["覆檢結論", "覆檢後嚴重度", "負責人", "期限", "覆檢說明", "覆檢人", "覆檢日期"]);
  // Since 2026-12-04 the reviewer picks from the same three words as the site.
  assert.deepEqual(plain(k.CIRCUIT_REVIEW_VERDICTS), ["有問題", "只是資訊", "待判定"]);
  // 參考（不是錯誤） is explained column by column and cropped like 問題清單 (2026-12-02: 「必須全部因為N V要看全部」).
  assert.ok(k.CIRCUIT_REPORT_REFERENCE_COLUMNS.every(column => column.name && column.meaning));
  assert.deepEqual(plain(k.CIRCUIT_REPORT_REFERENCE_COLUMNS.slice(-2).map(column => column.name)), ["官方版截圖", "自己畫的截圖"]);
});

test("the report crops every item, with no cap, and says so wherever it is described", () => {
  const docs = k.renderCircuitCheckRulesMarkdown();
  assert.match(docs, /每一項都附截圖，沒有數量上限；參考（不是錯誤）的項目（例如線名改名、跨頁符號）也一樣/);
  assert.match(docs, /參考（不是錯誤）的欄位：/);
  assert.match(k.CIRCUIT_CHECK_STEPS.at(-1), /每一項都有（參考項目也有/);
  for (const text of [docs, ...k.CIRCUIT_CHECK_STEPS]) assert.doesNotMatch(text, /最多放|300 項|其餘寫明到網站/);
});
