/**
 * How the PDF comparison says that something did not work (owner, 2026-12-04: 「跳錯誤的時候他的描述非常的不人性化，你跟人講話
 * 會這樣嗎？要告訴別人錯誤在哪裡的時候會這樣講話嗎」). A message is said the way a colleague would say it at the desk:
 *   1. what did not happen, named with the words on the screen (which file, which page, which button);
 *   2. why, when that is known, and 「原因還不清楚」 when it is not: never a guess;
 *   3. whether anything was lost;
 *   4. what to do now.
 * No words of the program (識別碼, 回應不完整, 格式無效, 欄位) and no 「失敗」 or 「無效」 standing alone.
 *
 * The server's and the browser's own wording is never the sentence. When the cause is one of those below, the person
 * reads the cause; otherwise the original wording follows at the end, marked for whoever looks into it.
 */
export type CircuitFailureCause = "offline" | "timeout" | "signed-out" | "forbidden" | "too-large" | "gone" | "server" | "unknown";

const HAN = /[㐀-鿿]/;
const words = (value: unknown) => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const fields = (failure: unknown) => (failure && typeof failure === "object" ? failure : {}) as Record<string, unknown>;

/** The wait this workspace gave up on itself, as opposed to an answer that came back. */
export const CIRCUIT_NO_ANSWER = { name: "TimeoutError" } as const;

/** Which of the known causes a failure from the browser, the database or the file store is. */
export function circuitFailureCause(failure: unknown, online = typeof navigator === "undefined" || navigator.onLine !== false): CircuitFailureCause {
  if (!online) return "offline";
  const item = fields(failure), name = words(item.name), status = Number(item.status ?? item.statusCode) || 0;
  const said = `${name} ${words(item.code)} ${words(item.error)} ${words(item.message) || words(failure)}`;
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed|err_internet|err_network|err_connection/i.test(said)) return "offline";
  if (name === "TimeoutError" || name === "AbortError" || status === 408 || status === 504 || /timed? ?out|timeout/i.test(said)) return "timeout";
  if (status === 401 || /jwt|not authenticated|refresh token|session (has )?expired|session (is )?missing|PGRST301/i.test(said)) return "signed-out";
  if (status === 403 || /42501|row-level security|permission denied|not authorized|unauthorized|forbidden/i.test(said)) return "forbidden";
  if (status === 413 || /maximum allowed size|too large/i.test(said)) return "too-large";
  if (status === 404 || /not found|does not exist/i.test(said)) return "gone";
  if (status >= 500 || /internal server error|bad gateway|service unavailable|upstream/i.test(said)) return "server";
  return "unknown";
}

/** A sentence this workspace already wrote for the person, as opposed to the wording of a server or a browser. */
function ownSentence(failure: unknown) {
  const message = words(fields(failure).message) || words(failure);
  return HAN.test(message) ? message.trim() : "";
}
/** What a failure was before a layer below put it into words. */
const source = (failure: unknown) => "circuitCause" in fields(failure) ? fields(failure).circuitCause : failure;

/**
 * One failure in the words of a colleague. `what` says what did not happen and stands on its own (「PDF 清單沒有讀到」);
 * `kept` is a whole sentence saying what is still safe (「你的標記還留在畫面上。」); `again` is what to do (「再試一次」,
 * 「按「重試」」), or "" when `kept` already says it.
 *
 * The layer that calls this knows best what the person was doing, so a failure a layer below already put into words is
 * said again from what it was, with this layer's `what`: marking a page as seen that could not be saved is told as the
 * mark not being saved, not as the list not being read. A sentence written for one particular case (two people saving
 * at once, a password on the PDF) is complete as it is and is returned unchanged, so nothing is ever wrapped twice.
 */
export function sayCircuitFailure(what: string, failure: unknown, { kept = "", again = "再試一次" }: { kept?: string; again?: string } = {}): string {
  const raw = source(failure), own = ownSentence(raw);
  if (own) return own;
  const then = (lead: string) => again ? `${lead}${again}。` : "";
  const cause = circuitFailureCause(raw);
  if (cause === "offline") return `${what}，因為現在連不上系統，網路可能斷了。${kept}${then("網路恢復後")}`;
  if (cause === "timeout") return `${what}，因為等了很久系統都沒有回應。${kept}${then("過一下")}`;
  if (cause === "signed-out") return `${what}，因為登入已經過期。${kept}請重新登入${again ? `，然後${again}` : ""}。`;
  if (cause === "forbidden") return `${what}，因為這個帳號沒有這項權限。${kept}需要的話，請管理者幫你開權限。`;
  if (cause === "too-large") return `${what}，因為檔案超過系統能收的大小。${kept}`;
  if (cause === "gone") return `${what}，因為系統裡找不到這個檔，可能已經被刪掉了。${kept}`;
  if (cause === "server") return `${what}，是系統那邊出了狀況，不是你的操作造成的。${kept}${then("過幾分鐘")}`;
  const item = fields(raw), told = (words(item.message) || words(raw)).replace(/\s+/g, " ").trim().slice(0, 200);
  return `${what}，原因還不清楚。${kept}${again ? `${again}；還是不行的話，` : ""}${told ? `把後面這段交給管理者：${told}` : "請找管理者。"}`;
}

/** The same, as an Error to throw; what the failure was stays with it for the layer above and for whoever looks into it. */
export function circuitFailure(what: string, failure: unknown, options?: { kept?: string; again?: string }) {
  const raw = source(failure);
  return Object.assign(new Error(sayCircuitFailure(what, failure, options)), { cause: raw }, ownSentence(raw) ? {} : { circuitCause: raw ?? null });
}

/**
 * A sentence about 「這份 PDF」 said about the file by name (「「A.pdf」設了密碼…」), where several files are on screen.
 * A sentence that already begins with the file's name is about that file and says so itself: the name is said once.
 * Any other sentence follows `what` (「「A.pdf」沒有打開」).
 */
export function nameCircuitFailure(name: string, what: string, sentence: string) {
  if (sentence.startsWith("這份 PDF")) return `「${name}」${sentence.slice("這份 PDF".length).trimStart()}`;
  return sentence.startsWith(`「${name}」`) ? sentence : `${what}。${sentence}`;
}
