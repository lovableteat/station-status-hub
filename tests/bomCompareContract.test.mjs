import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = async (name) => (await readFile(new URL(`../src/components/material-requests/${name}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const page = await read("MaterialRequestPage.tsx");
const dialog = await read("BomCompareDialog.tsx");
const engine = [await read("bomCompare.ts"), await read("bomCompareSources.ts"), await read("bomCompareSpec.ts"), await read("bomCompareExport.ts"), await read("bomCompareReview.ts")].join("\n");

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
  assert.match(dialog, /<tr className="bc-empty-row"><td colSpan=\{9\}>目前篩選條件沒有符合的比對結果<\/td><\/tr>/, "the table keeps its header and spans every column");
  assert.equal(between(dialog, "<table className=\"bc-table\">", "</tr></thead>").split("<th scope=\"col\"").length - 1, 9, "nine columns, so the empty row and the opened row span nine");
  assert.match(dialog, /className="bc-detail-row"><td colSpan=\{9\}>/);
  assert.match(dialog, /aria-label="作用中的篩選條件"/);
  assert.match(dialog, /className="bc-chip"[^\n]*?>搜尋：/);
  assert.match(dialog, /className="bc-chip"[^\n]*?>結果：/);
  assert.match(dialog, />全部清除</);
  assert.match(dialog, /onClick=\{\(\) => \{ setFilter\(EMPTY_FILTER\); setReview\("all"\); \}\}/, "全部清除 clears the search, the result filter and the tick filter together");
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

// 2026-12-05: 「最後面新增一欄看過後讓我打勾代表這些沒問題，並且讓我能可以留言的功能」.
test("the last column: a note and a tick for 看過沒問題, on every group, in the table and on the phone cards", async () => {
  const head = between(dialog, "<table className=\"bc-table\">", "</tr></thead>");
  assert.match(head, /<th scope="col" title="[^"]{20,}">留言／看過沒問題<\/th>$/, "the last header, with a hint of what it is for");
  const cell = between(dialog, "function ReviewCell(", "function RowDetail(");
  assert.match(cell, /<input type="checkbox" checked=\{mark\?\.ok \?\? false\} aria-label=\{`\$\{name\} 看過沒問題`\} onChange=\{event => onMark\(\{ ok: event\.target\.checked \}\)\} \/>/);
  assert.match(cell, /<label className="bc-ok" title=\{mark\?\.ok \? "[^"]+" : "[^"]+"\}>/, "the tick says what it means, ticked or not");
  assert.match(cell, /<NoteInput value=\{mark\?\.note \?\? ""\} label=\{`\$\{name\} 的留言`\} onCommit=\{note => onMark\(\{ note \}\)\} \/>/);
  assert.ok(cell.indexOf("<NoteInput") < cell.indexOf('className="bc-ok"'), "the tick is the last thing in the row: a widened note never covers it");
  assert.match(cell, /className="bc-review" onClick=\{event => event\.stopPropagation\(\)\}/, "ticking or typing does not open or close the row");
  assert.match(dialog, /<td className="bc-review-cell" onClick=\{event => event\.stopPropagation\(\)\}><ReviewCell row=\{row\} mark=\{marks\[bomCompareMarkKey\(row\)\]\} onMark=\{patch => mark\(row, patch\)\} \/><\/td>/);
  assert.match(dialog, /<div className="bc-card-review"><ReviewCell row=\{row\} mark=\{marks\[bomCompareMarkKey\(row\)\]\} onMark=\{patch => mark\(row, patch\)\} \/><\/div>/, "the phone cards have it too");
  assert.equal(dialog.split("data-ok={marks[bomCompareMarkKey(row)]?.ok ? \"\" : undefined}").length - 1, 2, "a ticked group steps back in both views");
  const css = await read("bomCompare.css");
  assert.match(css, /td\.bc-review-cell \{[^}]*position: sticky; right: 0;/, "it stays in sight when a narrow window scrolls the table sideways");
  assert.match(css, /\.bc-table \.bc-note:focus \{[^}]*position: absolute;[^}]*right: 36px;/, "the note widens to the left of the tick while it is typed in");
  assert.match(css, /\.bc-card-review \.bc-ok \{ width: 44px; height: 44px; \}/, "a thumb-sized tick on the phone");
  assert.match(css, /\.bc-card-review \.bc-note \{[^}]*font-size: 16px;/, "no zoom-in when the phone keyboard opens");
});

test("a note is kept by itself, and a long one can be read without opening it", () => {
  const note = between(dialog, "function NoteInput(", "function ReviewCell(");
  assert.match(note, /maxLength=\{BOM_COMPARE_NOTE_LIMIT\} placeholder="留言" aria-label=\{label\}/);
  assert.match(note, /window\.setTimeout\(flush, \d{3}\)/, "kept a moment after typing stops: no save button");
  assert.match(note, /onBlur=\{\(\) => \{ focused\.current = false; setEditing\(false\); flush\(\); \}\}/, "kept at once when the field is left");
  assert.match(note, /useEffect\(\(\) => flush, \[\]\)/, "kept when the row leaves the list half a second early");
  assert.match(note, /if \(!focused\.current\) setDraft\(value\)/, "what is being typed is never replaced from outside");
  assert.match(note, /event\.key === "Enter" && !event\.nativeEvent\.isComposing/, "Enter keeps it, but not the Enter that picks a Chinese word");
  assert.match(note, /<TooltipPrimitive\.Root open=\{peek && !editing\} onOpenChange=\{next => setPeek\(next && cut\(\)\)\}>/, "the whole note on hover, only when it is cut and not being typed");
  assert.match(note, /<TooltipPrimitive\.Portal>/, "outside the window's scrolling table, so it is never clipped");
  assert.match(dialog, /<TooltipPrimitive\.Provider delayDuration=\{\d{1,3}\} [^>]*>\{table\}<\/TooltipPrimitive\.Provider>/, "shown at once, like the references");
  assert.match(dialog, /active\.matches\("\.bc-note"\)\) \{ event\.preventDefault\(\); active\.blur\(\); \}/, "Esc in a note leaves the note, not the whole window");
});

test("ticks and notes: kept on this computer, filtered in the same bar, carried into the Excel", async () => {
  assert.match(dialog, /useState<BomCompareMarks>\(\(\) => lastSession\?\.marks \?\? readBomCompareMarks\(\)\)/);
  assert.match(dialog, /useEffect\(\(\) => \{ setKept\(writeBomCompareMarks\(marks\)\); \}, \[marks\]\)/, "written every time they change");
  assert.match(dialog, /setMarks\(current => setBomCompareMark\(current, bomCompareMarkKey\(row\), patch\)\)/);
  assert.match(dialog, /!kept && Object\.keys\(marks\)\.length > 0 && <p className="bc-flash" data-tone="warn" role="status">/, "a browser that will not keep them says so, with what to do");
  assert.match(dialog, /filterBomCompareByReview\(filterBomCompareRows\(result\.rows, filter\), marks, review\)/, "the tick filter narrows the same list as the search and the result filter");
  assert.match(dialog, /className="bc-tabs bc-review-tabs" role="group" aria-label="依打勾與留言篩選"/);
  assert.match(dialog, /aria-pressed=\{review === option\.key\}/);
  assert.match(dialog, /setReview\(current => current === option\.key \? "all" : option\.key\)/, "pressing the same one again goes back to all");
  assert.match(dialog, /review !== "all" && <button type="button" className="bc-chip"[^\n]*?onClick=\{\(\) => setReview\("all"\)\}>打勾：/, "the active tick filter is a chip that clears by itself");
  assert.ok(dialog.indexOf('className="bc-review-tabs') < 0 && dialog.indexOf('bc-review-tabs"') > dialog.indexOf('aria-label="依結果篩選"'), "after the result tabs: search, results, then the review filter");
  assert.match(dialog, /exportBomComparison\(result, \{[^}]*\}, marks\)/);
  const exporter = await read("bomCompareExport.ts");
  assert.match(exporter, /"比了哪些", "看過沒問題", "留言"\]\);/, "比對結果: the last two columns");
  assert.match(exporter, /"NV 描述", "看過沒問題", "留言"\]\);/, "逐位號: the last two columns");
  assert.match(exporter, /\["看過沒問題", `打勾 \$\{review\.ok\} 組；/, "讀檔資訊 says how far the review is");
  const review = await read("bomCompareReview.ts");
  assert.match(review, /globalThis\.localStorage\?\.setItem\(BOM_COMPARE_REVIEW_KEY,/);
  assert.doesNotMatch(review, /sessionStorage|indexedDB|document\.cookie/, "one place only");
});

test("the files stay on this computer: no AI service and no database", () => {
  for (const [name, source] of [["BomCompareDialog.tsx", dialog], ["engine", engine]]) {
    assert.doesNotMatch(source, /nvBomCompareAi/, name);
    assert.doesNotMatch(source, /supabase/i, name);
    assert.doesNotMatch(source, /\bfetch\(/, name);
  }
});
