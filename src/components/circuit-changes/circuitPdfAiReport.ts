/**
 * The comparison report of one baseline / working PDF pair (2026-11-19, 「我要的是能出報告」; 2026-12-02 「我比對出來的結果要
 * 讓人家能夠看得懂，而且要能夠出報告」): what every page turned out to be, every finding with its severity, rule, evidence and
 * the reviewer's judgement, columns the reviewer fills in, and what could not be compared and why. Pure rows here, in the
 * words of 線路比對檢查規範 (circuitCheckRules.ts); circuitPdfAiReportExport.ts turns them into the Excel file with crops.
 */
import { hasOldCircuitLocalEvidence, isCircuitLocalReportOutdated, isCircuitReportIdentical, type CircuitPdfAiFinding, type CircuitPdfAiReviewReport } from "./circuitPdfAiReview";
import type { CircuitCropRect } from "./circuitPdf";
import { projectPairEvidence, type CircuitPairEvidence } from "./circuitPdfPairEvidence";
import {
  CIRCUIT_CHECK_RULES, CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_DECISION_LABELS, CIRCUIT_PAGE_RESULTS, CIRCUIT_REPORT_COLUMNS, CIRCUIT_REPORT_PAGE_COLUMNS, CIRCUIT_REPORT_REFERENCE_COLUMNS, CIRCUIT_SEVERITY,
  CIRCUIT_SEVERITY_ORDER, circuitFindingRule, circuitFindingSeverity, circuitFindingText, circuitNeedsFix, countCircuitSeverities, describeCircuitCheckRule, describeCircuitSeverityCounts,
  emptyCircuitSeverityCounts, explainCircuitAiFailure, topCircuitSeverity, type CircuitSeverity, type CircuitSeverityCounts,
} from "./circuitCheckRules";

export interface CircuitAiReportPage {
  workingPage: number;
  officialPage: number | null;
  /** Evidence from the mapping used for this export; older callers can omit it. */
  pairing?: CircuitPairEvidence | null;
  /** The current saved result of the page, when there is one. */
  report?: CircuitPdfAiReviewReport;
  /** Why the page has no result, when the last run failed on it. */
  error?: string;
  /** The kind of that failure (circuitCheckRules CIRCUIT_FAILURES), when the run knew it. */
  failureKind?: string;
}
export type CircuitAiPageOutcome = "identical" | "common" | "different" | "clean" | "unverified" | "failed" | "unmatched" | "pending";
export interface CircuitAiPageView {
  outcome: CircuitAiPageOutcome; label: string; method: string;
  /** Findings of each level still standing (judged 不是錯誤 left out). */
  counts: CircuitSeverityCounts;
  /** The most serious level present, or null. */
  top: CircuitSeverity | null;
  /** The page did not pass 判讀品質 (P2): its wiring is to be checked by eye. */
  poor: boolean;
  /** What to do with the page next, in a few words. */
  action: string;
  /**
   * Something on the page is to be fixed (circuitNeedsFix): a finding still standing that is 必須馬上修正, or one, not an
   * item for reference, that somebody judged 有問題.
   * Only such a page is red (owner 2026-12-04: 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」).
   */
  fix: boolean;
}

const ACTIONS: Record<Exclude<CircuitSeverity, "reference">, string> = { critical: "要馬上改圖", check: "要逐項核對", judge: "要人工判斷" };
const taipei = (value: string) => { const time = Date.parse(value); return Number.isFinite(time) ? new Date(time).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : ""; };

export function allCircuitReportFindings(report: CircuitPdfAiReviewReport) {
  return report.additionalLocalFindings?.length ? [...report.findings, ...report.additionalLocalFindings] : report.findings;
}

/** A box as a share of the whole page, for finding it again: left, top, width, height in per cent. */
export function describeCircuitBox(box: CircuitCropRect | null | undefined) {
  return box ? [box.x, box.y, box.width, box.height].map(value => Number((value * 100).toFixed(4))).join(", ") : "";
}

export function hasUnverifiedCircuitGraphics(report: CircuitPdfAiReviewReport) {
  if (report.local?.fullPaint === "blank" || report.local?.fullPaint === "unavailable") return true;
  // A sheet drawn again and compared by content, or a page that passed, was compared: nothing of its drawing is left open.
  if (report.local?.wiringUnread) return true;
  if (report.local?.byContent || report.local?.passed) return false;
  return report.local?.graphicsComparable === false || Boolean(report.local?.redrawn && report.local.graphicsComparable !== true);
}

export const circuitReportMethod = (report: CircuitPdfAiReviewReport) => report.source === "local" ? "本機比對" : report.local ? "本機比對＋AI" : "只有 AI";

// A stored report never changes in place, so what it turned out to be is worked out once per report object.
const views = new WeakMap<CircuitPdfAiReviewReport, CircuitAiPageView>();
const plainView = (outcome: CircuitAiPageOutcome, label: string, method: string, action: string, counts = emptyCircuitSeverityCounts()): CircuitAiPageView => ({ outcome, label, method, counts, top: null, poor: false, action, fix: false });

/** What a page turned out to be, in the words of 線路比對檢查規範: on its chip, in 各頁結果 and in the report. */
export function describeCircuitAiPage(page: CircuitAiReportPage): CircuitAiPageView {
  if (page.officialPage === null) return plainView("unmatched", "沒有比對：官方版沒有對應的頁", "", "官方版真的沒有這一頁就不用處理；配錯了請在圖面改官方版頁碼");
  const report = page.report;
  if (!report) {
    if (!page.error) return plainView("pending", "還沒比對", "", "還沒比對");
    const failure = explainCircuitAiFailure({ kind: page.failureKind, message: page.error });
    return plainView("failed", `比對失敗：${failure.title}`, "", failure.action);
  }
  const known = views.get(report);
  if (known) return known;
  const view = describeReport(report);
  views.set(report, view);
  return view;
}
function describeReport(report: CircuitPdfAiReviewReport): CircuitAiPageView {
  const plain = plainView;
  const method = circuitReportMethod(report);
  if (report.local?.identical && hasOldCircuitLocalEvidence(report)) return plain("unverified", "舊版判為相同，請重新比對", method, "重新比對這一頁");
  if (isCircuitReportIdentical(report)) return report.local?.picture ? plain("identical", "一版是圖片，沒有逐字比對", method, "不用處理；要核對內容請選 AI 服務再比對")
    // Painted the same point for point: 兩版相同. Same content, drawn or placed another way (which is not compared): 內容相同.
    : plain("identical", report.local?.passed ? "內容相同" : "兩版相同", method, "不用處理");
  const findings = allCircuitReportFindings(report);
  const counts = countCircuitSeverities(findings, report), top = topCircuitSeverity(counts);
  const poor = findings.some(finding => finding.decision !== "dismissed" && circuitFindingRule(finding) === "P2");
  const unverifiedGraphics = hasUnverifiedCircuitGraphics(report);
  if (top) {
    const label = `${poor ? "讀不完整・" : ""}${describeCircuitSeverityCounts(counts)}${unverifiedGraphics ? report.local?.wiringUnread ? "（接線沒比到）" : "（圖形未能完整比對）" : ""}`;
    const fix = findings.some(finding => circuitNeedsFix(circuitFindingSeverity(finding, report), finding));
    return { outcome: "different", label, method, counts, top, poor, action: poor && top === "judge" ? "要人工核對這一頁的接線" : ACTIONS[top], fix };
  }
  const missing = Math.max(0, (report.local?.omitted ?? 0) - (report.additionalLocalFindings?.length ?? 0));
  if (missing) return plain("unverified", `舊報告有 ${missing} 項缺少明細，請重新比對`, method, "重新比對這一頁", counts);
  // A sheet drawn again with no pins to read: its content was compared and is the same, its wiring was not.
  if (report.local?.wiringUnread) return plain("unverified", counts.reference ? `內容沒有差異（參考 ${counts.reference} 項），接線沒比到` : "內容沒有差異，接線沒比到", method, "要看這一頁的接線，或選 AI 服務再比對", counts);
  if (unverifiedGraphics) return plain("unverified", "有地方沒辦法確認：圖形無法疊合比對", method, "要看這一頁的線條與符號", counts);
  const redrawnLocal = report.source === "local" && report.local?.redrawn;
  // An AI that could not confirm a check is said whatever else is listed; with the comparison, a check left unconfirmed
  // only because its items are for reference is not (mergeLocalIntoReport).
  const onlyAi = report.source !== "local" && !report.local;
  if (!redrawnLocal && (onlyAi || !counts.reference) && report.checks.some(check => check.state === "unverifiable")) return plain("unverified", "有地方沒辦法確認，請看這一頁", method, "要看這一頁", counts);
  const dismissed = findings.filter(finding => finding.decision === "dismissed" && circuitFindingSeverity(finding, report) !== "reference").length;
  if (dismissed) return plain("clean", `已判定，沒有要改的地方（${dismissed} 項${CIRCUIT_DECISION_LABELS.dismissed}）`, method, "不用處理", counts);
  if (counts.reference) return plain("common", `沒有差異，只有參考 ${counts.reference} 項`, method, "不用處理", counts);
  return plain("clean", "已比對，沒有差異", method, "不用處理", counts);
}

/** One finding of the report, with what the Excel file needs to crop and colour it. */
export interface CircuitAiReportFindingItem {
  /** The pages the finding's boxes belong to (its report's pages): listed and cropped from these. */
  workingPage: number; officialPage: number;
  finding: CircuitPdfAiFinding;
  severity: CircuitSeverity; rule: string;
  /** A finding beyond the page's summary of 40 (F41…): listed, judged on the site only after a new comparison. */
  readOnly: boolean;
}

export interface CircuitAiReportData {
  title: string;
  summary: Array<[string, string | number]>;
  pageHeader: string[]; pageRows: Array<Array<string | number>>;
  /** The most serious level of each page row (null: none), for colouring 結果. */
  pageLevels: Array<CircuitSeverity | null>;
  /** Per page: something on it is to be fixed, so its result is filled red whatever its top level. */
  pageFix: boolean[];
  pageOutcomes: CircuitAiPageOutcome[];
  /** 問題清單: findings at 必須馬上修正, 必須檢查 and 需要判斷, most serious first; those judged 不是錯誤 last. */
  findingHeader: string[]; findingRows: Array<Array<string | number>>; findingItems: CircuitAiReportFindingItem[];
  /** 參考（不是錯誤）, in page order; referenceItems[i] is the finding of referenceRows[i], cropped like the others. */
  referenceHeader: string[]; referenceRows: Array<Array<string | number>>; referenceItems: CircuitAiReportFindingItem[];
  /** 欄位說明 and 檢查規則. */
  columnRows: Array<[string, string, string]>;
  ruleRows: Array<Array<string>>;
  /** Working pages with at least one finding marked on a drawing, in page order. */
  markedPages: number[];
  totals: Record<CircuitAiPageOutcome, number> & CircuitSeverityCounts & { findings: number; pendingDecisions: number; inputTokens: number; outputTokens: number };
}

const pageList = (pages: number[]) => pages.length ? `（第 ${pages.length > 30 ? `${pages.slice(0, 30).join("、")} 等` : pages.join("、")} 頁）` : "";

export function buildCircuitAiReportData({ officialName, workingName, pages, generatedBy, generatedAt, note }: {
  officialName: string; workingName: string; pages: readonly CircuitAiReportPage[]; generatedBy: string; generatedAt: string;
  /** Why the last run stopped early, when it did. */
  note?: string;
}): CircuitAiReportData {
  const totals = { identical: 0, common: 0, different: 0, clean: 0, unverified: 0, failed: 0, unmatched: 0, pending: 0, ...emptyCircuitSeverityCounts(), findings: 0, pendingDecisions: 0, inputTokens: 0, outputTokens: 0 };
  const decisions = { pending: 0, confirmed: 0, dismissed: 0 };
  const pagesAt: Record<"critical" | "check" | "judge" | "failed" | "poor", number[]> = { critical: [], check: [], judge: [], failed: [], poor: [] };
  let readOnlyCount = 0, missingDetails = 0, failedOverEarlier = 0;
  const models = new Set<string>();
  const pageRows: CircuitAiReportData["pageRows"] = [], pageLevels: CircuitAiReportData["pageLevels"] = [], pageOutcomes: CircuitAiPageOutcome[] = [], pageFix: boolean[] = [];
  const items: Array<CircuitAiReportFindingItem & { index: number }> = [], referenceRows: CircuitAiReportData["referenceRows"] = [], referenceItems: CircuitAiReportFindingItem[] = [], markedPages: number[] = [];
  for (const page of [...pages].sort((left, right) => left.workingPage - right.workingPage)) {
    const view = describeCircuitAiPage(page), report = page.report;
    totals[view.outcome]++;
    if (view.top) pagesAt[view.top].push(page.workingPage);
    if (view.poor) pagesAt.poor.push(page.workingPage);
    // A failure of the last comparison counts even when an earlier result of the page is listed (ChatGPT review, round 3).
    if (page.error && page.officialPage !== null) { pagesAt.failed.push(page.workingPage); if (report) failedOverEarlier++; }
    // A failure is said even when an earlier result of the page is shown (the last run failed on a page compared before).
    const failure = page.error && page.officialPage !== null ? explainCircuitAiFailure({ kind: page.failureKind, message: page.error }) : null;
    // A result made but not saved is this run's own result; any other failure over a result shows an earlier one.
    const shownAs = !report || !failure ? "" : failure.kind === "save" ? "這一頁比好了，但還沒存進系統" : "這次比對失敗，顯示先前結果";
    const failureText = failure ? `${shownAs ? `${shownAs}。` : ""}${failure.title}。${failure.why} 要不要處理：${failure.action}。怎麼處理：${failure.steps.join(" ")}${failure.detail ? `（系統訊息：${failure.detail}）` : ""}` : "";
    const pairing = projectPairEvidence(page.workingPage, page.officialPage, page.pairing);
    pageRows.push([page.workingPage, page.officialPage ?? "無", [shownAs ? `${view.label}（${shownAs}）` : view.label, report && isCircuitLocalReportOutdated(report) ? "舊規則比對的結果，請重新比對" : ""].filter(Boolean).join("；"), shownAs && failure ? `${view.action}；${failure.title}：${failure.action}` : view.action, view.counts.critical, view.counts.check, view.counts.judge, view.counts.reference,
      view.method, report?.summary ?? "", failureText, report ? taipei(report.createdAt) : "", report?.generatedBy ?? "",
      `${pairing.statusText}：${pairing.reasonText}`, pairing.official.title ?? "", pairing.official.printedPage ?? "", pairing.working.title ?? "", pairing.working.printedPage ?? ""].map(value => value ?? ""));
    pageLevels.push(view.top); pageOutcomes.push(view.outcome); pageFix.push(view.fix);
    if (!report) continue;
    models.add(report.modelLabel);
    totals.inputTokens += report.usage?.input ?? 0; totals.outputTokens += report.usage?.output ?? 0;
    const additional = report.additionalLocalFindings?.length ?? 0;
    readOnlyCount += additional;
    missingDetails += Math.max(0, (report.local?.omitted ?? 0) - additional);
    const findings = allCircuitReportFindings(report);
    if (findings.some(finding => finding.decision !== "dismissed" && (finding.officialBox || finding.workingBox))) markedPages.push(page.workingPage);
    for (const [index, finding] of findings.entries()) {
      const readOnly = index >= report.findings.length, severity = circuitFindingSeverity(finding, report), rule = circuitFindingRule(finding);
      // Reference items need no decision: the overview counts what does, as the site does (ChatGPT review 2026-12-02).
      if (!readOnly && severity !== "reference") decisions[finding.decision]++;
      if (finding.decision !== "dismissed") totals[severity]++;
      if (severity === "reference") {
        // The two crop columns are filled by the export.
        referenceRows.push([report.workingPage, report.officialPage, finding.id, describeCircuitCheckRule(rule), circuitFindingText(finding.title), finding.officialEvidence, finding.workingEvidence, finding.suggestion, "", ""]);
        referenceItems.push({ workingPage: report.workingPage, officialPage: report.officialPage, finding, severity, rule, readOnly });
        continue;
      }
      if (finding.decision !== "dismissed") totals.findings++;
      items.push({ workingPage: report.workingPage, officialPage: report.officialPage, finding, severity, rule, readOnly, index });
    }
  }
  totals.pendingDecisions = decisions.pending;
  const rank = (item: CircuitAiReportFindingItem) => (item.finding.decision === "dismissed" ? 10 : 0) + CIRCUIT_SEVERITY_ORDER.indexOf(item.severity);
  items.sort((left, right) => rank(left) - rank(right) || left.workingPage - right.workingPage || left.index - right.index);
  const findingItems = items.map(({ index: _index, ...item }) => item);
  const methods = new Map(pages.flatMap(page => page.report ? [[page.report.workingPage, circuitReportMethod(page.report)] as const] : []));
  const findingRows = findingItems.map(({ workingPage, officialPage, finding, severity, rule, readOnly }) => [
    CIRCUIT_SEVERITY[severity].label, describeCircuitCheckRule(rule), workingPage, officialPage, finding.id, circuitFindingText(finding.title), finding.location,
    finding.officialEvidence, finding.workingEvidence, finding.suggestion, "", "",
    readOnly ? "還沒判定（這一項在摘要以外，網站上只能查看）" : CIRCUIT_DECISION_LABELS[finding.decision],
    [finding.reviewNote, finding.reviewedBy && `${finding.reviewedBy}${finding.reviewedAt ? ` · ${taipei(finding.reviewedAt)}` : ""}`].filter(Boolean).join("\n"),
    "", "", "", "", "", "", "",
    methods.get(workingPage) ?? "",
    [finding.officialBox && `官方版：${describeCircuitBox(finding.officialBox)}`, finding.workingBox && `自己畫的：${describeCircuitBox(finding.workingBox)}`].filter(Boolean).join("\n"),
  ]);
  const compared = totals.identical + totals.common + totals.different + totals.clean + totals.unverified;
  const summary: CircuitAiReportData["summary"] = [
    ["官方版本（基準版）", officialName], ["自己畫的（比對版）", workingName], ["報告產生時間（台北）", taipei(generatedAt)], ["產生報告的人", generatedBy],
    ["檢查規範", `線路比對檢查規範 ${CIRCUIT_CHECK_RULES_VERSION}（每條規則怎麼查，在「檢查規則」工作表）`],
    ["比對版頁數", `${pages.length} 頁`],
    ["已比對", `${compared} 頁（兩版相同 ${totals.identical}、沒有差異 ${totals.clean}、只有參考 ${totals.common}、有問題 ${totals.different}、有地方沒辦法確認 ${totals.unverified}）`],
    ["有「必須馬上修正」的頁", `${pagesAt.critical.length} 頁${pageList(pagesAt.critical)}`],
    ["有「必須檢查」的頁（沒有必修）", `${pagesAt.check.length} 頁${pageList(pagesAt.check)}`],
    ["只有「需要判斷」的頁", `${pagesAt.judge.length} 頁${pageList(pagesAt.judge)}`],
    ["讀不完整的頁（接線要人工核對）", `${pagesAt.poor.length} 頁${pageList(pagesAt.poor)}`],
    ["比對失敗", `${pagesAt.failed.length} 頁${pageList(pagesAt.failed)}${failedOverEarlier ? `（其中 ${failedOverEarlier} 頁這次失敗，列的是先前或還沒存的結果）` : ""}（原因與處理寫在「各頁結果」）`],
    ["還沒比對", `${totals.pending} 頁`], ["沒有比對（官方版沒有對應的頁）", `${totals.unmatched} 頁`],
    ["必須馬上修正", `${totals.critical} 項`], ["必須檢查", `${totals.check} 項`], ["需要判斷", `${totals.judge} 項`],
    ["參考（不是錯誤）", `${totals.reference} 項（列在「參考（不是錯誤）」工作表，不算問題）`],
    ["網站上的判定", `${CIRCUIT_DECISION_LABELS.pending} ${decisions.pending}、${CIRCUIT_DECISION_LABELS.confirmed} ${decisions.confirmed}、${CIRCUIT_DECISION_LABELS.dismissed} ${decisions.dismissed}`],
    ...(readOnlyCount ? [["摘要以外的項目", `${readOnlyCount} 項，逐筆列在「問題清單」或「參考（不是錯誤）」`] as [string, string]] : []),
    ...(missingDetails ? [["舊報告缺少明細", `${missingDetails} 項，重新比對可取得完整清單`] as [string, string]] : []),
    ["比對方式", [...models].join("、") || "尚無結果"],
    ["AI 用量", totals.inputTokens + totals.outputTokens ? `輸入 ${totals.inputTokens.toLocaleString()}、輸出 ${totals.outputTokens.toLocaleString()} tokens（服務商回報的數字；相同的頁沒有送 AI）` : "沒有使用 AI，或服務商沒有回報用量"],
    ...(note ? [["這次比對提早停止", note] as [string, string]] : []),
    ["怎麼看這份報告", `先看「問題清單」：紅色是必須馬上修正；必須檢查和需要判斷是灰色。在網站上判定「有問題」的項目，截圖上的框也是紅色。每一項都附官方版本和自己畫的那一塊截圖（「參考（不是錯誤）」的項目也有），框起來的就是那一項；那一版沒有可以框的位置時，截圖欄會寫明。黃色欄位給主管覆檢填寫。每一欄的意思在「欄位說明」，每條規則怎麼查在「檢查規則」。`],
    ["限制", "程式比的是 PDF 上看得到的文字、線條與零件腳位；電氣連接仍需另行驗證。"],
  ];
  const columnRows: CircuitAiReportData["columnRows"] = [
    ...CIRCUIT_REPORT_COLUMNS.map(column => ["問題清單", `${column.name}${column.review ? "（覆檢，黃色）" : ""}`, column.meaning] as [string, string, string]),
    ...CIRCUIT_REPORT_PAGE_COLUMNS.map(column => ["各頁結果", column.name, column.meaning] as [string, string, string]),
    ...CIRCUIT_REPORT_REFERENCE_COLUMNS.map(column => ["參考（不是錯誤）", column.name, column.meaning] as [string, string, string]),
  ];
  const ruleRows: CircuitAiReportData["ruleRows"] = [
    ...CIRCUIT_SEVERITY_ORDER.map(level => ["嚴重度", CIRCUIT_SEVERITY[level].label, CIRCUIT_SEVERITY[level].meaning, CIRCUIT_SEVERITY[level].action, ""]),
    ...CIRCUIT_CHECK_RULES.map(rule => [`${rule.group}`, `${rule.id} ${rule.name}`, rule.what, rule.how.join("\n"), rule.levels]),
    ...CIRCUIT_PAGE_RESULTS.map(([name, meaning]) => ["各頁結果", name, meaning, "", ""]),
  ];
  return { title: `線路圖比對報告：${workingName}`, summary,
    pageHeader: CIRCUIT_REPORT_PAGE_COLUMNS.map(column => column.name), pageRows, pageLevels, pageOutcomes, pageFix,
    findingHeader: CIRCUIT_REPORT_COLUMNS.map(column => column.name), findingRows, findingItems,
    referenceHeader: CIRCUIT_REPORT_REFERENCE_COLUMNS.map(column => column.name), referenceRows, referenceItems,
    columnRows, ruleRows, markedPages, totals };
}
