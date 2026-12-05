import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = async (name) => (await readFile(new URL(`../src/components/material-requests/${name}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const page = await read("MaterialRequestPage.tsx");
const dialog = await read("BomCompareDialog.tsx");
const engine = [await read("bomCompare.ts"), await read("bomCompareSources.ts"), await read("bomCompareSpec.ts"), await read("bomCompareExport.ts")].join("\n");

const between = (source, from, to) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `missing marker ${from}`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `missing marker ${to}`);
  return source.slice(start, end);
};

test("BOM COMPARE sits between 問題收集 and 上傳說明 in the page actions, with its own colour and a hover hint", () => {
  const actions = between(page, 'data-material-zone="actions"', '{collaborationStatus !== "remote" && (');
  const questions = actions.indexOf('data-testid="material-questions-button"');
  const compare = actions.indexOf('data-testid="bom-compare-button"');
  const guide = actions.indexOf('data-testid="material-guide-button"');
  assert.ok(questions >= 0 && compare > questions && guide > compare, "問題收集 → BOM COMPARE → 上傳說明");
  const button = between(actions, 'data-testid="bom-compare-button"', "</Button>");
  assert.match(button, /onClick=\{\(\) => setBomCompareOpen\(true\)\}/);
  assert.match(button, /title="[^"]+"/);
  assert.match(button, /bg-\[hsl\(322_84%_62%\)\]/);
  assert.match(button, />BOM COMPARE\s*$/);
  assert.match(actions, /上傳說明\s*<\/Button>\s*<\/div>\s*<\/div>\s*$/, "上傳說明 stays the last action");
});

test("the phone drawer opens BOM COMPARE too", () => {
  const entry = between(page, 'data-testid="material-mobile-bom-compare"', "</DrawerClose>");
  assert.match(entry, /onClick=\{\(\) => setBomCompareOpen\(true\)\}/);
  assert.match(entry, /BOM COMPARE/);
});

test("the dialog is loaded only when asked for", () => {
  assert.match(page, /const BomCompareDialog = recoverableLazy\(\(\) => import\("\.\/BomCompareDialog"\)\);/);
  assert.doesNotMatch(page, /import [^;]*from "\.\/BomCompareDialog"/, "no eager import");
  assert.match(page, /<BomCompareDialog open onOpenChange=/);
});

test("the result list keeps the filter contract: chips, 全部清除, verdict tabs and the empty text in both views", () => {
  const empty = "目前篩選條件沒有符合的比對結果";
  assert.equal(dialog.split(empty).length - 1, 2, "once in the card list and once in the table");
  assert.match(dialog, /className="bc-cards"[\s\S]*?<p className="bc-empty">目前篩選條件沒有符合的比對結果<\/p>/);
  assert.match(dialog, /<tr className="bc-empty-row"><td colSpan=\{8\}>目前篩選條件沒有符合的比對結果<\/td><\/tr>/, "the table keeps its header and spans every column");
  assert.match(dialog, /aria-label="作用中的篩選條件"/);
  assert.match(dialog, /className="bc-chip"[^\n]*?>搜尋：/);
  assert.match(dialog, /className="bc-chip"[^\n]*?>結果：/);
  assert.match(dialog, />全部清除</);
  assert.match(dialog, /onClick=\{\(\) => setFilter\(EMPTY_FILTER\)\}/);
  assert.match(dialog, /aria-pressed=\{filter\.verdict === option\.key\}/);
  assert.ok(dialog.indexOf('className="bc-filter"') < dialog.indexOf("const table = "), "the filter bar comes before the results it filters");
});

// 2026-12-05, the user on the first real run: 「我的位號一定能全部看到，滑鼠移動上去應該就能看得到」 and 「視窗可以大一點點」.
test("the pointer on a reference cell lists every reference of the group", async () => {
  const cell = between(dialog, "function RefsCell(", "function RowDetail(");
  assert.match(cell, /<HoverCard openDelay=\{\d{1,3}\} /, "shown at once, not after the browser's tooltip wait");
  assert.match(cell, /<HoverCardContent[^>]*className="bc-refs-card"/);
  assert.match(cell, /\{row\.refs\.join\("、"\)\}/, "every reference, never a shortened list");
  assert.match(cell, /位號（\{count\(row\.refs\.length\)\} 個）/);
  assert.match(cell, /onClick=\{event => event\.stopPropagation\(\)\}/, "a click in the card does not open or close the row");
  assert.match(cell, /if \(opened\) return <span/, "an opened row already lists them right underneath");
  assert.match(dialog, /<td><RefsCell row=\{row\} opened=\{opened === row\.id\} \/><\/td>/);
  const css = await read("bomCompare.css");
  assert.match(css, /\.bc-refs-card\.bc-refs-card \{[^}]*max-height:[^;}]+;[^}]*overflow: auto;/, "a very long list scrolls inside the card");
  assert.match(css, /\.bc-refs-card p \{[^}]*user-select: text;/);
  const width = /\.bom-compare-dialog\.bom-compare-dialog \{[^}]*width: min\((\d+)px, calc\(100vw - ([\d.]+)rem\)\)/.exec(css);
  assert.ok(width && Number(width[1]) >= 1760 && Number(width[2]) <= 1.5, "the window uses nearly the whole screen on a desktop monitor");
});

test("the files stay on this computer: no AI service and no database", () => {
  for (const [name, source] of [["BomCompareDialog.tsx", dialog], ["engine", engine]]) {
    assert.doesNotMatch(source, /nvBomCompareAi/, name);
    assert.doesNotMatch(source, /supabase/i, name);
    assert.doesNotMatch(source, /\bfetch\(/, name);
  }
});
