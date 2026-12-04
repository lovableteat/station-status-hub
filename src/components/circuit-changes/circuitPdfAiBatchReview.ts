import { AiRequestFailure } from "../api-management/aiRequestRecovery";
import type { CircuitFailureKind } from "./circuitCheckRules";
import type { CircuitPdfAiReviewReport } from "./circuitPdfAiReview";

export const CIRCUIT_PDF_AI_BATCH_CONCURRENCY = 3;
/**
 * How a batch behaves when something goes wrong (2026-11-19). Before, any failure other than a short provider wait
 * marked the page failed at once: a network drop failed every remaining page within seconds and each had to be retried
 * by hand, while a page that kept failing was paid for again and again.
 */
export interface CircuitPdfAiBatchPolicy {
  /** AI requests per page, the first one included. */
  attempts: number;
  /** The same, when the provider answered but the answer could not be used: each such request was paid for. */
  answerAttempts: number;
  /** Wait before the second, third… request of a page; a provider's own Retry-After wins when it is longer. */
  backoffMs: readonly number[];
  /** Waits while the network (or this system's own backend) cannot be reached; when they run out the batch pauses. */
  networkWaitsMs: readonly number[];
  /** Pages failing one after another (each after all its attempts) before the batch stops, so no more tokens are spent. */
  stopAfterFailures: number;
  /** Waits between attempts to store a finished page. */
  saveBackoffMs: readonly number[];
  /** A provider wait longer than this is not waited for; the page fails over to the next attempt or fails. */
  maxProviderWaitMs: number;
}
export const CIRCUIT_PDF_AI_BATCH_POLICY: CircuitPdfAiBatchPolicy = {
  attempts: 3, answerAttempts: 2, backoffMs: [2_000, 8_000], networkWaitsMs: [5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 120_000, 120_000, 300_000, 300_000],
  stopAfterFailures: 3, saveBackoffMs: [1_500, 5_000], maxProviderWaitMs: 60_000,
};
/** Failures no retry can cure: the key, the account's money or the day's quota. */
const providerWideFailures = new Set(["daily-quota", "billing", "auth", "model-access"]);
/** The request never reached the provider: this system's backend or the network is unreachable. */
const unreachableFailures = new Set(["network", "tracking"]);

/** Why a batch stopped by itself with pages left. */
export class CircuitPdfAiBatchStop extends Error {
  constructor(message: string, public reason: "failures" | "network" | "provider") { super(message); this.name = "CircuitPdfAiBatchStop"; }
}

export interface CircuitPdfAiBatchPage {
  workingPage: number;
  officialPage: number | null;
  /** checking: 本機比對 is reading the page (before any AI request). */
  status: "pending" | "checking" | "analysing" | "saving" | "complete" | "failed" | "unsaved" | "unmatched";
  report?: CircuitPdfAiReviewReport;
  error?: string;
  /** Why the page failed, for the explanation in plain words (circuitCheckRules CIRCUIT_FAILURES). */
  failureKind?: CircuitFailureKind;
  /** AI requests made for this page in the current run. */
  attempts?: number;
  /**
   * Part of the run on screen. false: a page the run left as it was (a run of chosen pages); undefined: no run has
   * started in this window yet (the pages were restored from storage), treated as part of a resumed run.
   */
  inRun?: boolean;
  /** The result was made by the run on screen, not taken over from an earlier run. */
  fresh?: boolean;
}
export const isCircuitPageInRun = (page: Pick<CircuitPdfAiBatchPage, "inRun">) => page.inRun !== false;

/**
 * The pages of a new run (2026-12-02, owner: 「第二次比對的時候是部分的，但是呢我之前比對的紀錄其他的頁面會直接消失直留下
 * 我最近比對的那個部分」): every working page stays listed. The chosen pages (all of them when none are named) start this
 * run; every other page keeps what it had in the window (an earlier result, a failure, or nothing yet), marked as not part
 * of it. A page keeps its earlier answer only for the same baseline page: the page match may have changed since.
 */
export function planCircuitPdfAiBatchRun(previous: readonly CircuitPdfAiBatchPage[], plan: readonly CircuitPdfAiBatchPage[], chosen?: readonly number[]): CircuitPdfAiBatchPage[] {
  const picked = chosen ? new Set(chosen) : null, before = new Map(previous.map(page => [page.workingPage, page]));
  return plan.map(page => {
    if (!picked || picked.has(page.workingPage)) return { ...page, inRun: true, fresh: false };
    const kept = before.get(page.workingPage);
    if (!kept || kept.officialPage !== page.officialPage) return { ...page, inRun: false, fresh: false };
    // Nothing is under way for a page outside the run.
    const settled = kept.status === "checking" || kept.status === "analysing" || kept.status === "saving" ? { status: kept.report ? "complete" as const : "pending" as const } : {};
    return { ...kept, ...settled, inRun: false, fresh: false };
  });
}

/** What the batch is waiting for, shown instead of a silent pause. */
export interface CircuitPdfAiBatchWait { kind: "network" | "provider" | "retry"; until: number; page?: number }

export function parseCircuitPdfAiPageSelection(input: string, workingCount: number): { pages: number[]; error?: never } | { error: string; pages?: never } {
  const normalized = input.normalize("NFKC").replace(/、/g, ",").replace(/[–—−]/g, "-").trim();
  if (!normalized) return { pages: [] };
  const pages = new Set<number>();
  for (const item of normalized.split(",")) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(item.trim());
    if (!match) return { error: `${item.trim() ? `「${item.trim().slice(0, 12)}」看不懂` : "有一格是空的"}。請填頁碼或範圍，用逗號隔開，例如 2, 5–8, 11。` };
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1 || start > workingCount || end > workingCount) {
      return { error: `比對版只有 ${workingCount} 頁，請填 1 到 ${workingCount} 之間的頁碼。` };
    }
    if (start > end) return { error: `「${start}-${end}」寫反了。範圍要從小的頁碼寫到大的，例如 ${end}–${start}。` };
    for (let page = start; page <= end; page++) pages.add(page);
  }
  return { pages: [...pages].sort((a, b) => a - b) };
}

/** Keep requested working pages visible, including pages without an official counterpart. */
/** `officialOffset`: one offset for every page, or the baseline page for each working page (0 when it has none). */
export function buildCircuitPdfAiBatchPages(officialCount: number, workingCount: number, officialOffset: number | ((workingPage: number) => number), selectedPages?: readonly number[]): CircuitPdfAiBatchPage[] {
  const count = Number.isInteger(workingCount) && workingCount > 0 ? workingCount : 0;
  const pages = selectedPages ?? Array.from({ length: count }, (_, index) => index + 1);
  return pages.map(workingPage => {
    const officialPage = typeof officialOffset === "function" ? officialOffset(workingPage) : workingPage + officialOffset;
    const matched = Number.isInteger(officialPage) && officialPage > 0 && officialPage <= officialCount;
    return { workingPage, officialPage: matched ? officialPage : null, status: matched ? "pending" : "unmatched" };
  });
}

/** History remains in storage. Only the exact version and page pair is a result of the current mapping. */
export function restoreCircuitPdfAiBatchPages(
  officialCount: number, workingCount: number, officialPageFor: (workingPage: number) => number,
  reports: readonly CircuitPdfAiReviewReport[], key: (officialPage: number, workingPage: number) => string,
): CircuitPdfAiBatchPage[] {
  const latest = new Map<string, CircuitPdfAiReviewReport>();
  for (const report of reports) {
    const known = latest.get(report.key);
    if (!known || report.createdAt > known.createdAt) latest.set(report.key, report);
  }
  return buildCircuitPdfAiBatchPages(officialCount, workingCount, officialPageFor).map(page => {
    const exact = page.officialPage === null ? undefined : latest.get(key(page.officialPage, page.workingPage));
    return exact ? { ...page, status: "complete" as const, report: exact } : page;
  });
}

function failureMessage(failure: unknown, fallback: string): string {
  return failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string" && failure.message.trim()
    ? failure.message : fallback;
}

const realPause = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted || ms <= 0) { resolve(); return; }
  const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
  const timer = setTimeout(finish, ms);
  signal.addEventListener("abort", finish, { once: true });
});

/**
 * Runs the pages a few at a time and stores each one as soon as it is finished.
 * - A page with a ready report (`unsaved`: settled by 本機比對, or an AI answer whose save failed) is only stored.
 * - A failed AI request is tried again after a wait, up to `policy.attempts`; an answer that cannot be read counts too.
 * - When the network or this system's backend cannot be reached, nothing fails: the batch waits and tries again, and
 *   pauses with every unfinished page still pending when the waits run out.
 * - Pages failing one after another stop the batch (止損), as do failures no retry can cure. What is finished stays stored.
 */
export async function runCircuitPdfAiBatchReview({ pages, signal, analyse, save, onUpdate, onCooldown, onWait, policy = CIRCUIT_PDF_AI_BATCH_POLICY, pause = realPause }: {
  pages: CircuitPdfAiBatchPage[];
  signal: AbortSignal;
  analyse: (page: CircuitPdfAiBatchPage, attemptNumber: number) => Promise<CircuitPdfAiReviewReport>;
  save: (report: CircuitPdfAiReviewReport) => Promise<void>;
  onUpdate: (page: CircuitPdfAiBatchPage) => void;
  onCooldown?: (retryAt: number) => void;
  onWait?: (wait: CircuitPdfAiBatchWait | null) => void;
  policy?: CircuitPdfAiBatchPolicy;
  pause?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const retrySave = (page: CircuitPdfAiBatchPage) => page.status === "unsaved" && Boolean(page.report);
  // A page a run of chosen pages left is never sent, whatever the caller passes (ChatGPT review 2026-12-02).
  const queue = pages.filter(page => isCircuitPageInRun(page) && page.status !== "complete" && page.status !== "unmatched" && page.officialPage !== null)
    .sort((a, b) => Number(retrySave(b)) - Number(retrySave(a)));
  // Waits end when the user stops the batch or the batch stops itself.
  const stopWaiting = new AbortController();
  const waitSignal = stopWaiting.signal;
  const stopOnAbort = () => stopWaiting.abort();
  if (signal.aborted) stopOnAbort(); else signal.addEventListener("abort", stopOnAbort, { once: true });
  let next = 0;
  let retryAt = 0;
  let halted: Error | undefined;
  let failuresInARow = 0;
  let unreachable = 0;
  /** AI requests under way; after a failure no new page starts until these have answered (see worker). */
  let inFlight = 0;

  const halt = (reason: Error) => { if (!halted) { halted = reason; stopWaiting.abort(); } };
  async function waitForProvider() {
    while (!signal.aborted && !halted && retryAt > Date.now()) await pause(retryAt - Date.now(), waitSignal);
  }
  /** Everyone waits together: a provider that is busy for one page is busy for all of them. */
  async function holdAll(ms: number, wait: CircuitPdfAiBatchWait["kind"], page: number) {
    const until = Date.now() + ms;
    if (until > retryAt) { retryAt = until; onCooldown?.(retryAt); onWait?.({ kind: wait, until, page }); }
    await waitForProvider();
    if (retryAt <= Date.now()) onWait?.(null);
  }

  async function processPage(source: CircuitPdfAiBatchPage) {
    const page: CircuitPdfAiBatchPage = { ...source, error: undefined, failureKind: undefined };
    let report = source.status === "unsaved" ? source.report : undefined;
    if (!report) {
      let attempt = 0;
      const analysing: CircuitPdfAiBatchPage = { ...page, status: "analysing", report: undefined };
      onUpdate(analysing);
      inFlight++;
      try {
      while (!report && !signal.aborted && !halted) {
        let releaseAbort = () => {};
        try {
          attempt++;
          report = await new Promise<CircuitPdfAiReviewReport | undefined>((resolve, reject) => {
            const cancel = () => resolve(undefined);
            releaseAbort = () => signal.removeEventListener("abort", cancel);
            signal.addEventListener("abort", cancel, { once: true });
            // Observe late results without allowing a cancelled request to save.
            analyse({ ...analysing, attempts: attempt }, attempt).then(resolve, reject);
          });
          if (report) { failuresInARow = 0; unreachable = 0; }
          break;
        } catch (failure) {
          if (signal.aborted) break;
          const kind = failure instanceof AiRequestFailure ? failure.kind : "answer";
          if (unreachableFailures.has(kind)) {
            // Nothing was spent and nothing is wrong with the page: wait for the connection instead of failing it.
            attempt--;
            // The pages in flight all fail together; they share one wait instead of using up three.
            if (retryAt > Date.now()) { await waitForProvider(); continue; }
            const wait = policy.networkWaitsMs[unreachable];
            if (wait === undefined) { halt(new CircuitPdfAiBatchStop("等了好幾次，網路或系統還是連不上，所以比對先停下來。已經比完的頁都存好了；連線恢復後按「繼續未完成頁面」，會從還沒比的頁接著比。", "network")); break; }
            unreachable++;
            await holdAll(wait, "network", page.workingPage);
            continue;
          }
          if (providerWideFailures.has(kind)) {
            halt(failure as Error);
            onUpdate({ ...page, status: "failed", report: undefined, attempts: attempt, failureKind: kind as CircuitFailureKind, error: failureMessage(failure, "這一頁沒有比成功，原因還不清楚。請再比一次這一頁。") });
            return;
          }
          const providerWait = failure instanceof AiRequestFailure ? failure.retryAfterMs : 0;
          if ((kind === "busy" || kind === "minute-quota") && providerWait > policy.maxProviderWaitMs) {
            // The provider asks for a long pause: every page would fail the same way, so the batch stops here.
            halt(failure as Error);
            onUpdate({ ...page, status: "pending", report: undefined });
            return;
          }
          // A malformed request (kind "invalid") fails the same way every time; everything else may pass on another try.
          const again = kind !== "invalid" && attempt < (kind === "answer" ? policy.answerAttempts : policy.attempts);
          if (!again) {
            onUpdate({ ...page, status: "failed", report: undefined, attempts: attempt, failureKind: kind as CircuitFailureKind, error: failureMessage(failure, "這一頁沒有比成功，原因還不清楚。請再比一次這一頁。") });
            if (++failuresInARow >= policy.stopAfterFailures) halt(new CircuitPdfAiBatchStop(`已經連續 ${failuresInARow} 頁沒有比成功，所以先自動停下來，免得白白花掉 AI 的用量。已經比完的頁都存好了，可以先按「下載報告」；看一下那幾頁寫的原因，處理好再按「繼續未完成頁面」。`, "failures"));
            return;
          }
          const delay = Math.max(providerWait, policy.backoffMs[Math.min(attempt, policy.backoffMs.length) - 1] ?? 0);
          if (kind === "busy" || kind === "minute-quota") await holdAll(delay, "provider", page.workingPage);
          else { onWait?.({ kind: "retry", until: Date.now() + delay, page: page.workingPage }); await pause(delay, waitSignal); if (retryAt <= Date.now()) onWait?.(null); }
        } finally {
          releaseAbort();
        }
      }
      } finally { inFlight--; }
      if (!report) {
        // Stopped or paused before an answer: the page waits for the next run, nothing is marked failed.
        onUpdate({ ...page, status: "pending", report: undefined });
        return;
      }
    }
    onUpdate({ ...page, status: "saving", report });
    for (let attempt = 0; ; attempt++) {
      try {
        // Once a save starts, observe its outcome even when the queue is cancelled.
        await save(report);
        unreachable = 0;
        onUpdate({ ...page, status: "complete", report, fresh: true });
        return;
      } catch (failure) {
        if (failure instanceof AiRequestFailure && unreachableFailures.has(failure.kind) && !signal.aborted && !halted) {
          // The answer is in hand and only the connection is missing: wait for it like a request would, then store again.
          attempt--;
          if (retryAt > Date.now()) { await waitForProvider(); continue; }
          const networkWait = policy.networkWaitsMs[unreachable];
          if (networkWait !== undefined) { unreachable++; await holdAll(networkWait, "network", page.workingPage); continue; }
          halt(new CircuitPdfAiBatchStop("等了好幾次，網路或系統還是連不上，所以比對先停下來。已經比完的頁都存好了；連線恢復後按「繼續未完成頁面」，會從還沒比的頁接著比。", "network"));
        }
        const wait = policy.saveBackoffMs[attempt];
        if (wait === undefined || signal.aborted || halted) {
          // The paid answer is kept on the page; the next run stores it without asking the provider again.
          onUpdate({ ...page, status: "unsaved", report, failureKind: "save", error: failureMessage(failure, "這一頁比好了，但還沒存進系統，原因還不清楚。按「繼續未完成頁面」會再存一次，不會再用 AI。") });
          return;
        }
        await pause(wait, waitSignal);
        // Stopped while waiting: the answer stays on the page, nothing more is sent.
        if (signal.aborted || halted) { onUpdate({ ...page, status: "unsaved", report, failureKind: "save", error: failureMessage(failure, "這一頁比好了，但還沒存進系統，原因還不清楚。按「繼續未完成頁面」會再存一次，不會再用 AI。") }); return; }
      }
    }
  }

  async function worker() {
    while (!signal.aborted && next < queue.length) {
      const source = queue[next];
      if (!retrySave(source)) {
        if (halted) return;
        if (retryAt > Date.now()) { await waitForProvider(); continue; }
        // After a page has failed, the next one is a single probe: the pages still under way answer first, so a
        // provider that is failing everything costs at most the requests already sent.
        if (failuresInARow > 0 && inFlight > 0) { await pause(50, waitSignal); continue; }
      }
      next++;
      await processPage(source);
    }
  }

  await Promise.all(Array.from({ length: Math.min(queue.length, CIRCUIT_PDF_AI_BATCH_CONCURRENCY) }, worker));
  signal.removeEventListener("abort", stopOnAbort);
  if (queue.length) onWait?.(null);
  if (halted && !signal.aborted) throw halted;
}
