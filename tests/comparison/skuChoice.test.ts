import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  SKU_KEEP, SKU_NONE, SKU_STORAGE_KEY, bothSidesNote, columnOf, dsnIdentity, loadRemembered, noneHint, noneLabel, openPartsText, openToggleLabel,
  optionHint, optionLabel, parseSkuAnswer, readRemembered, remember, rememberedFor, runSkuValue, saveRemembered, selectValue, sideSku, skuNotes, type SkuPeek,
} from "../../src/components/comparison/skuChoice.ts";

const read = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const column = (name: string, ni = 0, extra: Partial<SkuPeek["columns"][number]> = {}) => ({ name, ni, on: 0, blank: 0, unknown: 0, missing: 0, ...extra });
const peek = (over: Partial<SkuPeek> = {}): SkuPeek => ({
  available: true, columns: [column("SKU_A", 2), column("SKU_B", 1), column("SKU_C")], general: ["Optional", "POP?"], sku: "", how: "none", why: "many",
  bomDecides: false, open: [], openCount: 0, openMissing: 0, openOdd: 0, conflicts: [], conflictCount: 0, ...over,
});

test("the engine's answer is used only when it has the whole shape; anything else means no picker", () => {
  const good = peek();
  assert.deepEqual(parseSkuAnswer(JSON.parse(JSON.stringify(good))), good);
  assert.deepEqual(parseSkuAnswer({ available: false }), { available: false });
  assert.deepEqual(parseSkuAnswer({ available: false, error: "讀不到 DSN 的 SKU 欄位（OSError: x）。" }), { available: false, error: "讀不到 DSN 的 SKU 欄位（OSError: x）。" });
  for (const broken of [null, "x", 3, {}, { ...good, columns: [] }, { ...good, columns: [{ name: "SKU_A" }] }, { ...good, sku: 1 },
    { ...good, open: [{ refdes: "R1" }] }, { ...good, openCount: -1 }, { ...good, bomDecides: "no" }, { ...good, conflicts: [1] }, { ...good, general: null }]) {
    assert.deepEqual(parseSkuAnswer(broken), { available: false }, JSON.stringify(broken));
  }
  // Unknown fields from a later engine are dropped, not kept.
  assert.equal("extra" in parseSkuAnswer({ ...good, extra: 1 }), false);
});

test("option labels say which column and how many parts it leaves out, with the desktop's words", () => {
  assert.equal(noneLabel(true), "未指定（依 BOM 判定）");
  assert.equal(noneLabel(false), "未指定（依通用欄位判定）");
  assert.equal(optionLabel(column("SKU_A", 3)), "SKU_A（不上件 3 顆）");
  assert.match(noneHint(true), /BOM/);
  assert.match(noneHint(false), /通用欄/);
  assert.match(optionHint(column("SKU_B", 4)), /SKU_B.*4 顆/);
  assert.equal(selectValue(""), SKU_NONE);
  assert.equal(selectValue("SKU_A"), "SKU_A");
  assert.equal(columnOf(SKU_NONE), "");
  assert.equal(columnOf("SKU_A"), "SKU_A");
});

test("the notes follow ui_sku.block() line by line", () => {
  // two columns with marks, nothing picked, no BOM: the warning says why and what not choosing means
  assert.deepEqual(skuNotes(peek()), [
    { kind: "note", text: "偵測到 SKU_A、SKU_B（另有 1 欄沒有不上件標記）　通用欄位：Optional、POP?" },
    { kind: "warning", text: "有標不上件的 SKU 欄不只一欄，請選這次要看哪一個。不選也能比對，但 SKU 欄不會參與上件判定，可能出現實際產品不會有的問題。" },
  ]);
  // no column carries a mark, no general column
  assert.deepEqual(skuNotes(peek({ columns: [column("SKU_A"), column("SKU_B")], general: [], why: "none" })), [
    { kind: "note", text: "偵測到 SKU_A、SKU_B，都沒有不上件標記　未找到 Optional、POP? 等通用欄位" },
  ]);
  // picked by itself
  assert.deepEqual(skuNotes(peek({ columns: [column("SKU_A", 2), column("SKU_B")], sku: "SKU_A", how: "auto", why: "one" }))[1],
    { kind: "note", text: "只有 SKU_A 有不上件標記，已自動選用。其他 SKU 欄都沒有標記，若有其他組態請手選。" });
  // a deciding BOM: its line, and no warning for not choosing
  assert.deepEqual(skuNotes(peek({ bomDecides: true })).map(n => n.text), ["偵測到 SKU_A、SKU_B（另有 1 欄沒有不上件標記）　通用欄位：Optional、POP?", "有 BOM：上件依 BOM，SKU 只做交叉比對。"]);
  // a reason the desktop has no text for
  assert.match(skuNotes(peek({ why: "odd" }))[1].text, /^目前沒有指定 SKU。不選也能比對/);
  // one marked column but unknown words elsewhere: a warning while a column is in use, a plain note when none is
  assert.equal(skuNotes(peek({ columns: [column("SKU_A", 1), column("SKU_B", 0, { unknown: 1 })], why: "one_but_unknown" }))[1].kind, "warning");
  assert.deepEqual(skuNotes(peek({ columns: [column("SKU_A", 0, { unknown: 2 })], why: "none_but_unknown" }))[1],
    { kind: "note", text: "SKU 欄裡沒有不上件標記，只有認不得的文字，請確認。" });
  // a column chosen by hand: no warning about not choosing
  assert.equal(skuNotes(peek({ sku: "SKU_B", how: "manual", why: "" })).length, 1);
});

test("parts without a readable mark and conflicting marks are warned about, worded for a deciding BOM or not", () => {
  const open = peek({ sku: "SKU_A", how: "manual", why: "", open: [{ refdes: "R1", why: "missing", raw: "" }, { refdes: "R5", why: "unknown", raw: "MAYBE" }],
    openCount: 2, openMissing: 1, openOdd: 1, conflicts: ["C1_A", "TP1"], conflictCount: 2 });
  const notes = skuNotes(open);
  assert.deepEqual(notes.slice(1), [
    { kind: "warning", open: true, text: "1 顆零件缺少 SKU_A 屬性、1 顆零件的 SKU_A 文字認不得，依預設上件處理。本次結果不代表該 SKU 的正式上件審查結論。" },
    { kind: "warning", text: "2 顆零件的上件標示互相矛盾，每條規則會各取最壞的情況，結果不是正式審查結論：C1_A、TP1" },
  ]);
  const withBom = skuNotes({ ...open, bomDecides: true });
  assert.equal(withBom.at(-1)?.text, "1 顆零件缺少 SKU_A 屬性、1 顆零件的 SKU_A 文字認不得，這幾顆沒辦法跟 BOM 核對。");
  assert.ok(!withBom.some(n => n.text.includes("互相矛盾")), "a deciding BOM settles conflicting marks");
  assert.equal(skuNotes({ ...open, openOdd: 0, openCount: 1, open: open.open.slice(0, 1) })[1].text.startsWith("1 顆零件缺少 SKU_A 屬性，"), true);
  assert.equal(openToggleLabel(open), "查看未確認上件零件（2 顆）");
  assert.equal(openPartsText(open), "R1、R5（MAYBE）");
  assert.equal(openPartsText({ ...open, openCount: 900 }), "R1、R5（MAYBE）…等 900 顆，其餘請看比對結果");
  const many = Array.from({ length: 12 }, (_, i) => `TP${i + 1}`);
  assert.match(skuNotes(peek({ conflicts: many, conflictCount: 40 })).at(-1)!.text, /^40 顆.*：TP1、TP2、TP3、TP4、TP5、TP6、TP7、TP8、TP9、TP10$/);
});

test("the line under the two panels appears only when the two sides are judged differently", () => {
  assert.equal(bothSidesNote("SKU_A", "SKU_A"), "");
  assert.equal(bothSidesNote("", ""), "");
  assert.equal(bothSidesNote("SKU_A", ""), "A 版 SKU_A、B 版 未指定：比對結果同時含改版與 SKU 差異。");
  assert.equal(bothSidesNote("", "SKU_B"), "A 版 未指定、B 版 SKU_B：比對結果同時含改版與 SKU 差異。");
});

test("a choice is remembered per DSN file, newest first, at most 30, and bad storage is ignored", () => {
  const id = dsnIdentity({ path: "Kit/board.dsn", lastModified: 1700000000000, size: 2048 });
  assert.equal(id, "Kit/board.dsn|1700000000000|2048");
  let list = remember([], id, "SKU_A");
  assert.deepEqual(list, [[id, "SKU_A"]]);
  list = remember(list, "other|1|2", "");
  list = remember(list, id, "SKU_B");
  assert.deepEqual(list, [[id, "SKU_B"], ["other|1|2", ""]]);
  assert.equal(rememberedFor(list, "other|1|2"), "");
  assert.equal(rememberedFor(list, "missing|1|2"), undefined);
  for (let i = 0; i < 40; i += 1) list = remember(list, `f${i}|1|1`, "SKU_A");
  assert.equal(list.length, SKU_KEEP);
  assert.equal(list[0][0], "f39|1|1");
  assert.equal(rememberedFor(list, id), undefined, "the oldest entries fall off");
  for (const raw of [null, "", "{", "{}", "3", JSON.stringify([["a"], [1, "x"], ["", "x"], "x", null])]) assert.deepEqual(readRemembered(raw), [], String(raw));
  assert.deepEqual(readRemembered(JSON.stringify([["a|1|1", "SKU_A"], ["a|1|1", "SKU_B"], ["b|1|1", ""], ["c|1|1", 5]])), [["a|1|1", "SKU_A"], ["b|1|1", ""]]);
  assert.equal(readRemembered(JSON.stringify(Array.from({ length: 50 }, (_, i) => [`x${i}`, ""]))).length, SKU_KEEP);
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
  saveRemembered([[id, "SKU_A"]], storage);
  assert.equal(store.get(SKU_STORAGE_KEY), JSON.stringify([[id, "SKU_A"]]));
  assert.deepEqual(loadRemembered(storage), [[id, "SKU_A"]]);
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
  assert.deepEqual(loadRemembered(blocked), []);
  assert.doesNotThrow(() => saveRemembered([[id, ""]], blocked));
  assert.deepEqual(loadRemembered(undefined), []);
});

test("the compare gets a column only when it was chosen by hand and this DSN still has it", () => {
  const answer = peek();
  assert.equal(runSkuValue(answer, undefined), undefined, "nothing chosen: the engine picks");
  assert.equal(runSkuValue(answer, "SKU_B"), "SKU_B");
  assert.equal(runSkuValue(answer, ""), "", "not specified by hand is sent as such");
  assert.equal(runSkuValue(answer, "SKU_Z"), undefined, "a column the DSN no longer has is ignored, as on the desktop");
  assert.equal(runSkuValue({ available: false }, "SKU_A"), undefined, "no picker: the engine picks");
  assert.equal(runSkuValue(undefined, "SKU_A"), undefined);
});

test("while the DSN is still being read, a column chosen earlier for this very file already counts", () => {
  assert.deepEqual(sideSku(undefined, false, "SKU_B", true), { shown: "SKU_B", send: "SKU_B" }, "a compare started at once keeps the choice");
  assert.deepEqual(sideSku(undefined, false, "", true), { shown: "", send: "" }, "not specified by hand is a choice too");
  assert.deepEqual(sideSku(undefined, false, undefined, true), {}, "nothing chosen for this file: the tool picks");
  assert.deepEqual(sideSku(undefined, false, "SKU_B", false), {}, "no DSN, or the files are still being picked: nothing is sent");
  assert.deepEqual(sideSku({ available: false }, false, "SKU_B", false), {}, "the engine has no picker: the tool picks");
  assert.deepEqual(sideSku({ available: false }, false, "SKU_B", true), {}, "an answer of no picker wins over an earlier choice");
  // Once read: the engine's own answer, and only a choice this DSN still has is sent.
  assert.deepEqual(sideSku(peek({ sku: "SKU_A", how: "auto" }), true, undefined, false), { shown: "SKU_A", send: undefined }, "the tool picked: shown, not sent");
  assert.deepEqual(sideSku(peek({ sku: "SKU_B", how: "manual" }), true, "SKU_B", false), { shown: "SKU_B", send: "SKU_B" });
  assert.deepEqual(sideSku(peek({ sku: "SKU_A", how: "manual" }), false, "SKU_B", false), { shown: "SKU_B", send: "SKU_B" }, "a new choice shows at once while it is read again");
  assert.deepEqual(sideSku(peek({ sku: "", how: "none" }), true, "SKU_Z", false), { shown: "", send: undefined }, "a column this DSN no longer has is not sent");
});

test("the picker sits under each side's file table, keeps its hint while disabled and stays out of every saved shape", async () => {
  const inputs = await read("src/components/comparison/ComparisonInputs.tsx");
  assert.ok(inputs.indexOf("<SkuPicker ") > inputs.indexOf('className="comparison-input-inventory"'));
  assert.ok(inputs.indexOf("<SkuPicker ") < inputs.indexOf("{hints && [hints.pick"));
  const picker = await read("src/components/comparison/ComparisonSkuPicker.tsx");
  assert.match(picker, /<SelectTrigger id=\{id\} title=\{SKU_HINT\} aria-busy=/);
  assert.match(picker, /<summary title=\{SKU_OPEN_HINT\}>/);
  assert.match(picker, /SelectItem value=\{SKU_NONE\} title=/);
  assert.match(picker, /runtime\.request<unknown>\("sku", payload\)/);
  // A disabled select is a button: the shell keeps pointer events on disabled buttons so the hint still shows.
  assert.match(await read("src/components/comparison/comparisonShell.css"), /\.ac-shell button:disabled \{ pointer-events: auto;/);
  for (const path of ["src/components/comparison/storage.ts", "src/components/comparison/files.ts"]) {
    assert.doesNotMatch(await read(path), /skuChoice|SkuSideState|SkuPicker|sku-choice|skuSides/, `${path} carries nothing of the picker`);
  }
  const page = await read("src/components/comparison/ComparisonWorkspace.tsx");
  assert.match(page, /\.\.\.\(skuA !== undefined && \{ skuA \}\), \.\.\.\(skuB !== undefined && \{ skuB \}\)/);
  assert.match(page, /<SkuBothNote a=\{skuSides\.A\} b=\{skuSides\.B\} \/>/);
  const css = await read("src/components/comparison/comparisonSetup.css");
  assert.match(css, /@media \(max-width: 767px\) \{\n {2}\.comparison-sku-pick \{[^}]*\}\n {2}\.comparison-sku-select \{ width: 100%; height: auto; min-height: 44px; \}/);
});
