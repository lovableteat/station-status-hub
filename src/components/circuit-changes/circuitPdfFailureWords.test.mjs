import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");

const words = loader()("src/components/circuit-changes/circuitPdfFailureWords.ts");
const HAN = /[㐀-鿿]/;

test("a failure is told by its cause, never in the server's or the browser's own words", () => {
  const cases = [
    [new TypeError("Failed to fetch"), "offline"], [new TypeError("NetworkError when attempting to fetch resource."), "offline"], [new TypeError("Load failed"), "offline"],
    [{ name: "TimeoutError", message: "signal timed out" }, "timeout"], [words.CIRCUIT_NO_ANSWER, "timeout"], [{ message: "Gateway Timeout", status: 504 }, "timeout"],
    [{ message: "JWT expired", code: "PGRST301" }, "signed-out"], [{ message: "Invalid Refresh Token: Refresh Token Not Found" }, "signed-out"], [{ message: "jwt expired", statusCode: "400", error: "Unauthorized" }, "signed-out"],
    [{ message: "new row violates row-level security policy for table \"objects\"", code: "42501" }, "forbidden"], [{ message: "new row violates row-level security policy", statusCode: "403", error: "Unauthorized" }, "forbidden"],
    [{ message: "permission denied for table ui_table_preferences" }, "forbidden"],
    [{ message: "The object exceeded the maximum allowed size", statusCode: "413" }, "too-large"], [{ message: "Object not found", statusCode: "404" }, "gone"],
    [{ message: "Internal Server Error", status: 500 }, "server"], [{ message: "upstream connect error or disconnect/reset before headers" }, "server"],
    [{ message: "duplicate key value violates unique constraint" }, "unknown"], [new Error("something odd"), "unknown"], [undefined, "unknown"],
  ];
  for (const [failure, cause] of cases) {
    assert.equal(words.circuitFailureCause(failure, true), cause, JSON.stringify(failure?.message ?? failure));
    const said = words.sayCircuitFailure("PDF 清單沒有讀到", failure);
    assert.ok(said.startsWith("PDF 清單沒有讀到，"), said);
    // The original wording appears only when the cause is not known, and then it is marked for the administrator.
    const raw = typeof failure?.message === "string" && !HAN.test(failure.message) ? failure.message.slice(0, 20) : "";
    if (cause === "unknown") { assert.match(said, /原因還不清楚/); if (raw) assert.ok(said.includes("交給管理者：" + raw), said); }
    else if (raw) assert.ok(!said.includes(raw), "the cause is said in words, not quoted: " + said);
    assert.doesNotMatch(said, /失敗|無效|錯誤碼|undefined|null|\[object/, said);
  }
  assert.equal(words.circuitFailureCause(new Error("anything"), false), "offline", "with the browser offline every failure is the missing network");
});

test("the sentence says what did not happen, why, what is safe and what to do, in that order", () => {
  assert.equal(words.sayCircuitFailure("剛剛的進度還沒存進系統", new TypeError("Failed to fetch"), { kept: "你的標記還留在畫面上，下次儲存會一起送出。" }),
    "剛剛的進度還沒存進系統，因為現在連不上系統，網路可能斷了。你的標記還留在畫面上，下次儲存會一起送出。網路恢復後再試一次。");
  assert.equal(words.sayCircuitFailure("「A.pdf」沒有下載下來", words.CIRCUIT_NO_ANSWER, { again: "按「重試」" }), "「A.pdf」沒有下載下來，因為等了很久系統都沒有回應。過一下按「重試」。");
  assert.equal(words.sayCircuitFailure("官方版本沒有存進去", { message: "JWT expired" }), "官方版本沒有存進去，因為登入已經過期。請重新登入，然後再試一次。");
  assert.equal(words.sayCircuitFailure("「A.pdf」沒有傳上去", { message: "new row violates row-level security policy", statusCode: "403" }), "「A.pdf」沒有傳上去，因為這個帳號沒有這項權限。需要的話，請管理者幫你開權限。");
  assert.equal(words.sayCircuitFailure("這一頁的畫筆沒有讀到", { status: 503, message: "Service Unavailable" }), "這一頁的畫筆沒有讀到，是系統那邊出了狀況，不是你的操作造成的。過幾分鐘再試一次。");
  assert.equal(words.sayCircuitFailure("比對結果沒有讀到", new Error("relation does not match   the\nexpected shape")), "比對結果沒有讀到，原因還不清楚。再試一次；還是不行的話，把後面這段交給管理者：relation does not match the expected shape");
  assert.equal(words.sayCircuitFailure("比對結果沒有讀到", null), "比對結果沒有讀到，原因還不清楚。再試一次；還是不行的話，請找管理者。");
  assert.ok(words.sayCircuitFailure("x", new Error("y".repeat(900))).length < 260, "a long original wording is cut");
});

test("when what is safe already says what to do, nothing is added after it", () => {
  const kept = "你畫的都還留在這台電腦上，按這則訊息右邊的重試鈕再存一次。";
  assert.equal(words.sayCircuitFailure("畫筆還沒存進系統", new TypeError("Failed to fetch"), { kept, again: "" }), `畫筆還沒存進系統，因為現在連不上系統，網路可能斷了。${kept}`);
  assert.equal(words.sayCircuitFailure("畫筆還沒存進系統", words.CIRCUIT_NO_ANSWER, { kept, again: "" }), `畫筆還沒存進系統，因為等了很久系統都沒有回應。${kept}`);
  assert.equal(words.sayCircuitFailure("畫筆還沒存進系統", { message: "JWT expired" }, { kept, again: "" }), `畫筆還沒存進系統，因為登入已經過期。${kept}請重新登入。`);
  assert.equal(words.sayCircuitFailure("畫筆還沒存進系統", new Error("odd"), { kept, again: "" }), `畫筆還沒存進系統，原因還不清楚。${kept}把後面這段交給管理者：odd`);
});

test("a sentence written for one case is passed on as it is; a worded failure is said again by the layer that knows more", () => {
  const own = "同一時間有好幾個人在更新這份 PDF 清單，這次沒有存進去。你的變更還留在畫面上，下一次儲存時會一起送出。";
  assert.equal(words.sayCircuitFailure("PDF 清單和進度還沒存進系統", new Error(own), { kept: "不會再說一次。" }), own, "never wrapped twice");
  assert.equal(words.circuitFailure("PDF 清單和進度還沒存進系統", new Error(own)).message, own);

  const below = words.circuitFailure("PDF 清單沒有讀到", new TypeError("Failed to fetch"));
  assert.equal(below.message, "PDF 清單沒有讀到，因為現在連不上系統，網路可能斷了。網路恢復後再試一次。");
  assert.equal(below.cause?.message, "Failed to fetch", "the original failure stays reachable for whoever looks into it");
  // The person marked a page as seen: what they are told is that the mark was not saved, with what is still safe.
  assert.equal(words.sayCircuitFailure("PDF 清單和進度還沒存進系統", below, { kept: "你的變更還留在畫面上，下一次儲存時會一起送出。", again: "" }),
    "PDF 清單和進度還沒存進系統，因為現在連不上系統，網路可能斷了。你的變更還留在畫面上，下一次儲存時會一起送出。");
  const above = words.circuitFailure("「A.pdf」沒有打開", below, { again: "按下面的「重試」" });
  assert.equal(above.message, "「A.pdf」沒有打開，因為現在連不上系統，網路可能斷了。網路恢復後按下面的「重試」。");
  assert.equal(above.cause?.message, "Failed to fetch", "said twice, the failure underneath is still the first one");
  assert.equal(words.sayCircuitFailure("x", words.circuitFailure("y", null)), "x，原因還不清楚。再試一次；還是不行的話，請找管理者。");
});

test("a sentence about 這份 PDF is said about the file by name", () => {
  assert.equal(words.nameCircuitFailure("A.pdf", "「A.pdf」沒有打開", "這份 PDF 設了密碼，這裡打不開。請另存一份沒有密碼的 PDF 再上傳。"), "「A.pdf」設了密碼，這裡打不開。請另存一份沒有密碼的 PDF 再上傳。");
  assert.equal(words.nameCircuitFailure("A.pdf", "「A.pdf」沒有打開", "「A.pdf」沒有打開，因為登入已經過期。請重新登入，然後按下面的「重試」。"), "「A.pdf」沒有打開，因為登入已經過期。請重新登入，然後按下面的「重試」。");
  assert.equal(words.nameCircuitFailure("A.pdf", "「A.pdf」沒有打開", "系統裡記的官方版本資料不完整。"), "「A.pdf」沒有打開。系統裡記的官方版本資料不完整。");
  // A sentence that names the file itself is not given the name a second time (「「A.pdf」沒有傳上去。「A.pdf」的副檔名是…」 was).
  const own = "「A.pdf」沒有上傳：副檔名是 .pdf，但裡面不是 PDF 的內容，可能是別種檔案改了檔名，或檔案壞了。請重新輸出一次 PDF 再上傳。";
  assert.equal(words.nameCircuitFailure("A.pdf", "「A.pdf」沒有傳上去", own), own);
  assert.equal(words.nameCircuitFailure("A.pdf", "「A.pdf」沒有傳上去", "「B.pdf」有 900 頁。"), "「A.pdf」沒有傳上去。「B.pdf」有 900 頁。", "another file's name is not this file's");
});
