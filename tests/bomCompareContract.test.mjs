import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = async (name) => (await readFile(new URL(`../src/components/material-requests/${name}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const page = await read("MaterialRequestPage.tsx");
const dialog = await read("BomCompareDialog.tsx");
const engine = [await read("bomCompare.ts"), await read("bomCompareSources.ts"), await read("bomCompareSpec.ts"), await read("bomCompareExport.ts"), await read("bomCompareReview.ts")].join("\n");
const board = await read("bomCompareBoard.ts");
const storage = await read("bomCompareStorage.ts");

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
  assert.match(page, /\{bomCompareOpen && <Suspense[^\n]*\n\s*\{\/\*[^\n]*\*\/\}\n\s*<BomCompareDialog key=/, "mounted only while it is open");
});

// 2026-12-05: 「不要每次都讓我一直上傳，每個板子都要有自己的這個功能，像是 PDF 比對一樣我可以一直不斷地上傳比對，並且可以讓我匯出」.
test("every board has its own BOM COMPARE, under the same key the PDF 比對 uses", () => {
  const key = "activeVersionInfo?.series.id || activeWorkspace.id";
  const mount = between(page, "<BomCompareDialog key=", "/>");
  assert.ok(mount.startsWith(`<BomCompareDialog key={${key}} open board={{ id: ${key}, name: activeSeriesName }}`), "one window per board, every version of a board shares it");
  assert.match(page, new RegExp(`<CircuitChangesWorkspace[\\s\\S]{0,260}?context=\\{\\{ seriesId: ${key.replace(/[?.|]/g, "\\$&")},`), "the PDF 比對 is kept under the same key");
  assert.match(mount, /userName=\{user\?\.displayName \|\| user\?\.username \|\| ""\} canEdit=\{canEditModuleAccess\}/, "who saves, and whether this account may");
  assert.match(dialog, /const sessions = new Map<string, Session>\(\);/);
  assert.match(dialog, /const \[session\] = useState<Session>\(\(\) => sessions\.get\(boardId\) \?\? newSession\(boardId\)\);/, "closing the window throws nothing away, and one board never shows another's files");
  assert.doesNotMatch(dialog, /lastSession/, "no window-wide memory left that could carry one board's files into another");
});

test("opening the window shows the board's last comparison without uploading anything", () => {
  const load = between(dialog, "    setRecord(\"loading\"); setRecordError(\"\");", "  async function take(");
  assert.match(load, /store\.load\(boardId\)/);
  assert.match(load, /if \(!now\.current\.own && !now\.current\.nv && !request\.current\.own && !request\.current\.nv && stored\.runs\.length\) void openRun\(stored\.runs\[stored\.runs\.length - 1\]\);/, "the newest, and only when nothing was chosen by hand meanwhile");
  assert.match(load, /setRecord\("off"\); setRecordError\(sayBomCompareStoreFailure\(failure, "讀這個板子的比對紀錄"\)\);/, "a board that cannot be read says so and the window still compares");
  const open = between(dialog, "  async function openRun(", "  useEffect(() => {\n    if (!boardId) return;");
  assert.match(open, /const \{ bom, read, layout, found \} = await readRun\(entry\);/);
  const reading = between(dialog, "  async function readRun(", "  const snapKey = ");
  assert.match(reading, /readOwnBomFile\(new File\(\[await store\.getFile\(entry\.own\)\], entry\.own\.name\)\)/, "read again under the names they were chosen with");
  assert.match(reading, /readNvBomFile\(new File\(\[await store\.getFile\(entry\.nv\)\], entry\.nv\.name\)\)/);
  assert.match(reading, /const \[bom, read\] = await Promise\.all\(\[ownOf\(\), nvOf\(\)\]\);/, "both at once");
  assert.match(open, /basis: "saved"/, "the NV table is read the way that comparison read it");
  assert.match(open, /if \(!mine\(\)\) return;/, "a file chosen by hand meanwhile wins");
  assert.match(open, /setOpenError\(\{ text: sayBomCompareStoreFailure\(failure, /);
  assert.match(dialog, /const fetching = !result && \(Boolean\(restoring\) \|\| record === "loading" && !own && !nv\);/);
  assert.match(dialog, /\{fetching \? <><Loader2[^\n]*\{restoring \? "打開這個板子上次的比對，不用重新上傳…" : "讀取這個板子的比對紀錄…"\}<\/>/, "the wait says what is being fetched instead of asking for files");
});

test("a comparison on screen is saved with the board by itself, once, and only the files the board does not hold yet", () => {
  assert.match(dialog, /const savable = record === "ready" && canEdit && Boolean\(result\) && !layoutOpen && !reading\.own && !reading\.nv && !restoring;/, "not while the columns are being adjusted, and never for an account that may only look");
  const save = between(dialog, "  const savable = ", "  // Ticks and notes made on this computer before");
  assert.match(save, /if \(tried\.current === signature\) return;\n    tried\.current = signature;/, "one comparison is handed to the board once");
  assert.match(save, /const twin = findBomCompareRun\(runs, ownHeld\.hash, nvHeld\.hash\);\n    if \(twin && sameBomCompareLayout\(twin\.layout, layout\) && sameBomCompareCounts\(twin\.counts, counts\)\) \{ setRunId\(twin\.id\); setSaving\("saved"\); return; \}/, "the same two files are the same comparison: nothing is written");
  assert.match(save, /held\.stored \?\? findBomCompareFile\(session\.runs, side, held\.hash\) \?\? await store\.putFile\(boardId, side, held\.file!, held\.hash\)/, "a file the board already holds is not uploaded again");
  assert.match(save, /const same = findBomCompareRun\(latest, ownHeld\.hash, nvHeld\.hash\);\n          return same \? \{ \.\.\.same, layout, counts \} : \{ id: bomCompareStamp\(\), createdAt: new Date\(\)\.toISOString\(\), by: userName, /, "decided on the list as it is stored now, with who compared and when");
  assert.match(save, /session\.saves = session\.saves\.then\(async \(\) => \{/, "one save after another, also across a window closed and opened again");
  assert.match(save, /setSaving\("failed"\); setSaveError\(sayBomCompareStoreFailure\(failure, "把這次比對存進這個板子"\)\);/);
  const take = between(dialog, "  async function take(", "  /** A file dropped on a slot goes there");
  assert.equal(take.split("bomCompareFileHash(file)").length - 1, 2, "both files are known by what they hold, not by their name");
  assert.equal(take.split('tried.current = "";').length - 1, 2, "choosing a file again looks the comparison up again");
});

test("the board's row: its name, every comparison newest first, and what is happening with a way to try again", () => {
  const bar = between(dialog, "  const boardBar = ", "  const fetching = ");
  assert.match(bar, /<strong className="bc-board-name" title=\{`[^`]+`\}>\{board\.name\}<\/strong>/);
  assert.match(bar, /<label className="bc-runs"><span>比對紀錄<\/span>\n\s*<select value=\{shownRun \? runId : ""\}[^\n]*data-testid="bom-compare-runs"\n\s*title="[^"]{20,}"/, "a labelled list with a hint of what choosing does");
  assert.match(bar, /onChange=\{event => \{ const entry = runs\.find\(candidate => candidate\.id === event\.target\.value\); if \(entry\) void openRun\(entry\); \}\}/);
  assert.match(bar, /\{\[\.\.\.runs\]\.reverse\(\)\.map\(entry => <option key=\{entry\.id\} value=\{entry\.id\}>\{bomCompareRunLabel\(entry, runNumber\(entry\.id\), runs\[runs\.indexOf\(entry\) - 1\]\)\}<\/option>\)\}/,
    "newest on top, numbered in the order they were made, each saying which file it brought in against the one before");
  assert.match(bar, /<p className="bc-board-status" data-tone=\{status\.tone\} role="status"/);
  assert.match(bar, /\{status\.action && <button type="button" className="bc-link" title=\{status\.action\.hint\} onClick=\{status\.action\.run\}>\{status\.action\.label\}<\/button>\}/);
  const status = between(dialog, "  const status: Status | null = ", "  const boardBar = ");
  for (const label of ["再讀一次", "再開一次", "再存一次"]) assert.ok(status.includes(`label: "${label}"`), `${label}: every failure can be tried again`);
  assert.match(status, /saving === "failed" \? \{ tone: "warn", text: `\$\{saveError\}結果還在畫面上，也可以先匯出 Excel。`/, "a save that failed never takes the result away");
  assert.match(status, /!canEdit \? \{ tone: "info", text: result && !shownRun \? "這個帳號只能看：這次比對不會存進板子/, "an account that may only look is told what it can and cannot do");
  assert.ok(dialog.indexOf("{boardBar}") < dialog.indexOf('<div className="bc-slots">'), "above the two files it explains");
  assert.match(dialog, /boardName: board\?\.name, runRecord: shownRun \? bomCompareRunRecord\(shownRun, runNumber\(shownRun\.id\)\) : undefined, delta: against \}, marks\)/, "the Excel says which board and which comparison it is");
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
  assert.match(dialog, /onClick=\{\(\) => \{ setFilter\(EMPTY_FILTER\); setReview\("all"\); setChangedOnly\(false\); \}\}/, "全部清除 clears the search, the result filter, the tick filter and 「這次才有」 together");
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
  assert.match(head, /<th scope="col" title=\{`[^`]{20,}`\}>留言／看過沒問題<\/th>$/, "the last header, with a hint of what it is for");
  const cell = between(dialog, "function ReviewCell(", "function RowDetail(");
  assert.match(cell, /<input type="checkbox" checked=\{mark\?\.ok \?\? false\} disabled=\{readOnly\} aria-label=\{`\$\{name\} 看過沒問題`\} onChange=\{event => onMark\(\{ ok: event\.target\.checked \}\)\} \/>/);
  assert.match(cell, /<label className="bc-ok" title=\{tick\}>/);
  assert.match(cell, /const tick = readOnly \? [^\n]+\n\s*: mark\?\.ok \? [^\n]+\n\s*: shared \? "[^"]+跟著這個板子存[^"]+"\n\s*: "[^"]+記在這台電腦[^"]+";/, "the tick says what it means: ticked or not, kept with the board or on this computer, or that this account may only look");
  assert.match(cell, /const who = mark\?\.by \? \[mark\.by, bomCompareRunTime\(mark\.at\)\]\.join\("\u3000"\) : "";/, "on a board a tick or a note says whose it is");
  assert.match(cell, /<NoteInput value=\{mark\?\.note \?\? ""\} label=\{`\$\{name\} 的留言`\} who=\{who\} readOnly=\{readOnly\} onCommit=\{note => onMark\(\{ note \}\)\} \/>/);
  assert.ok(cell.indexOf("<NoteInput") < cell.indexOf('className="bc-ok"'), "the tick is the last thing in the row: a widened note never covers it");
  assert.match(cell, /className="bc-review" data-readonly=\{readOnly \? "" : undefined\} onClick=\{event => event\.stopPropagation\(\)\}/, "ticking or typing does not open or close the row");
  assert.match(dialog, /<td className="bc-review-cell" onClick=\{event => event\.stopPropagation\(\)\}><ReviewCell row=\{row\} mark=\{marks\[bomCompareMarkKey\(row\)\]\} shared=\{shared\} readOnly=\{!canMark\} onMark=\{patch => mark\(row, patch\)\} \/><\/td>/);
  assert.match(dialog, /<div className="bc-card-review"><ReviewCell row=\{row\} mark=\{marks\[bomCompareMarkKey\(row\)\]\} shared=\{shared\} readOnly=\{!canMark\} onMark=\{patch => mark\(row, patch\)\} \/><\/div>/, "the phone cards have it too");
  assert.equal(dialog.split("data-ok={marks[bomCompareMarkKey(row)]?.ok ? \"\" : undefined}").length - 1, 2, "a ticked group steps back in both views");
  const css = await read("bomCompare.css");
  assert.match(css, /td\.bc-review-cell \{[^}]*position: sticky; right: 0;/, "it stays in sight when a narrow window scrolls the table sideways");
  assert.match(css, /\.bc-table \.bc-note:focus \{[^}]*position: absolute;[^}]*right: 36px;/, "the note widens to the left of the tick while it is typed in");
  assert.match(css, /\.bc-card-review \.bc-ok \{ width: 44px; height: 44px; \}/, "a thumb-sized tick on the phone");
  assert.match(css, /\.bc-card-review \.bc-note \{[^}]*font-size: 16px;/, "no zoom-in when the phone keyboard opens");
});

test("a note is kept by itself, and a long one can be read without opening it", () => {
  const note = between(dialog, "function NoteInput(", "function ReviewCell(");
  assert.match(note, /maxLength=\{BOM_COMPARE_NOTE_LIMIT\} placeholder=\{readOnly \? "沒有留言" : "留言"\} aria-label=\{label\} readOnly=\{readOnly\}/, "an account that may only look reads the note and cannot type in it");
  assert.match(note, /window\.setTimeout\(flush, \d{3}\)/, "kept a moment after typing stops: no save button");
  assert.match(note, /onBlur=\{\(\) => \{ focused\.current = false; setEditing\(false\); flush\(\); \}\}/, "kept at once when the field is left");
  assert.match(note, /useEffect\(\(\) => flush, \[\]\)/, "kept when the row leaves the list half a second early");
  assert.match(note, /if \(!focused\.current\) setDraft\(value\)/, "what is being typed is never replaced from outside");
  assert.match(note, /event\.key === "Enter" && !event\.nativeEvent\.isComposing/, "Enter keeps it, but not the Enter that picks a Chinese word");
  assert.match(note, /<TooltipPrimitive\.Root open=\{peek && !editing\} onOpenChange=\{next => setPeek\(next && Boolean\(draft\) && \(cut\(\) \|\| Boolean\(who\)\)\)\}>/, "the whole note on hover when it is cut, or to say who wrote it; never while it is typed");
  assert.match(note, /<strong>留言<\/strong><p>\{draft\}<\/p>\{who && <small>\{who\}<\/small>\}/);
  assert.match(note, /<TooltipPrimitive\.Portal>/, "outside the window's scrolling table, so it is never clipped");
  assert.match(dialog, /<TooltipPrimitive\.Provider delayDuration=\{\d{1,3}\} [^>]*>\{table\}<\/TooltipPrimitive\.Provider>/, "shown at once, like the references");
  assert.match(dialog, /active\.matches\("\.bc-note"\)\) \{ event\.preventDefault\(\); active\.blur\(\); \}/, "Esc in a note leaves the note, not the whole window");
});

test("ticks and notes: kept with the board, held on this computer until the board has them, filtered in the same bar, carried into the Excel", async () => {
  assert.match(dialog, /marks: boardId \? \{\} : readBomCompareMarks\(\),/, "a board shows its own marks; only a window without a board starts from this computer's");
  assert.match(dialog, /const shared = Boolean\(boardId\) && record !== "off";\n  const canMark = shared \? canEdit : true;/, "on a board only an account with edit rights ticks or writes");
  const marking = between(dialog, "  function mark(row: BomCompareRow, patch: MarkPatch) {", "  useEffect(() => {\n    live.current = true;");
  assert.match(marking, /if \(!canMark\) return;/);
  assert.match(marking, /setBomCompareMark\(now\.current\.marks, key, patch, at, shared \? userName : ""\)/, "on a board a mark says whose it is");
  assert.match(marking, /const stored = writeBomCompareMarks\(local\);\n    if \(!shared\) \{ setKept\(stored\); return; \}/, "this computer holds it at once, board or not");
  assert.match(marking, /session\.queue\.push\(\{ key, patch, at: at\.toISOString\(\), by: userName \}\);\n    window\.clearTimeout\(flushTimer\.current\); flushTimer\.current = window\.setTimeout\(\(\) => void flushMarks\(\), \d{3}\);/, "sent to the board a moment after the last one: no save button");
  const flush = between(dialog, "  async function flushMarks() {", "  function mark(row: BomCompareRow, patch: MarkPatch) {");
  assert.match(flush, /store\.saveMarks\(boardId, sending\)/, "the changes are sent, not the whole list: a colleague's marks are kept");
  assert.match(flush, /if \(local\[entry\.key\] && local\[entry\.key\]\.at <= entry\.at\) delete local\[entry\.key\];/, "this computer's copy goes only once the board has it");
  assert.match(flush, /session\.queue\.unshift\(\.\.\.sending\);\n      if \(live\.current\) setMarkError\(sayBomCompareStoreFailure\(failure, "把打勾和留言存進這個板子"\)\);/, "what could not be saved stays queued and is said");
  assert.match(dialog, /return \(\) => \{ live\.current = false; void flushMarks\(\); \};/, "what was ticked in the last moment still goes out when the window closes");
  assert.match(dialog, /Promise\.resolve\(session\.flight\)\.then\(\(\) => store\.load\(boardId\)\)/, "the next window reads after that save, never before it");
  assert.match(dialog, /local\[key\]\.at > \(now\.current\.marks\[key\]\?\.at \?\? ""\)/, "marks made on this computer before move to the board once, unless the board's are newer");
  assert.match(dialog, /!shared && !kept && Object\.keys\(marks\)\.length > 0 && <p className="bc-flash" data-tone="warn" role="status">/, "without a board, a browser that will not keep them says so, with what to do");
  assert.match(dialog, /filterBomCompareByReview\(filterBomCompareRows\(result\.rows, filter\), marks, review\)/, "the tick filter narrows the same list as the search and the result filter");
  assert.match(dialog, /className="bc-tabs bc-review-tabs" role="group" aria-label="依打勾與留言篩選"/);
  assert.match(dialog, /aria-pressed=\{review === option\.key\}/);
  assert.match(dialog, /setReview\(current => current === option\.key \? "all" : option\.key\)/, "pressing the same one again goes back to all");
  assert.match(dialog, /review !== "all" && <button type="button" className="bc-chip"[^\n]*?onClick=\{\(\) => setReview\("all"\)\}>打勾：/, "the active tick filter is a chip that clears by itself");
  assert.ok(dialog.indexOf('className="bc-review-tabs') < 0 && dialog.indexOf('bc-review-tabs"') > dialog.indexOf('aria-label="依結果篩選"'), "after the result tabs: search, results, then the review filter");
  assert.match(dialog, /exportBomComparison\(result, \{[^}]*\}, marks\)/);
  const exporter = await read("bomCompareExport.ts");
  // 2026-12-07: the 比對結果 header became a constant (the 提示 column was dropped); the order is the same.
  assert.match(exporter, /"比了哪些", "看過沒問題", "留言"\] as const;/, "比對結果: the tick and the note come last");
  assert.match(exporter, /const mainHead = \[\.\.\.BOM_COMPARE_EXPORT_HEAD, \.\.\.sinceHead\];/, "比對結果: then since when the group has been there");
  assert.match(exporter, /"NV 描述", "看過沒問題", "留言", \.\.\.sinceHead\];/, "逐位號: the same");
  assert.match(exporter, /\["看過沒問題", `打勾 \$\{review\.ok\} 組；/, "讀檔資訊 says how far the review is");
  const review = await read("bomCompareReview.ts");
  assert.match(review, /globalThis\.localStorage\?\.setItem\(BOM_COMPARE_REVIEW_KEY,/);
  assert.doesNotMatch(review, /sessionStorage|indexedDB|document\.cookie/, "one place only");
});

// 2026-12-07: 「我第二次上傳新 BOM，怎麼他還是用第一次的 BOM？我怎麼沒有看到他有做改變？」 then 「你至少要想辦法標記一下，
// 這是哪一版已經有的…直接呈現出來代表我可以不用處理」.
test("a comparison is set against the one before: what changed, and since when every group has been there", async () => {
  assert.match(dialog, /const at = shownRun \? runs\.indexOf\(shownRun\) : runs\.length;\n    return runs\.slice\(0, Math\.max\(0, at\)\)\.reverse\(\);/, "the comparisons before the one on screen, newest first");
  assert.match(dialog, /try \{ snap = await snapshotOf\(entry\); \}/, "each one is worked out again from its own two files");
  assert.match(dialog, /session\.files\.own\.get\(entry\.own\.hash\) \?\? readOwnBomFile/, "a file already read in this window is not fetched again");
  assert.match(dialog, /session\.files\.own\.set\(hash, bom\);/, "a file just chosen counts as read");
  assert.match(dialog, /if \(!alive\.size\) break;/, "it stops going back once no group on screen is still there without a gap");
  assert.match(dialog, /error: sayBomCompareStoreFailure\(failure, `讀第 \$\{runNumber\(entry\.id\)\} 次比對來對照`\)/, "a comparison that cannot be read is said, in plain words");
  assert.match(dialog, />再對照一次<\/button>/, "with a way to try again");
  assert.match(dialog, /bomCompareSince\(result\.rows\.map\(bomCompareMarkKey\),/, "by the fingerprint the ticks are kept by, so a group there before keeps its tick");
  // Every group says where it stands, in the table and on the phone cards.
  assert.match(dialog, /label: `第 \$\{at\} 次就有`, hint: `[^`]*不是這次新出現的[^`]*不用再處理`/, "a group there before says since which comparison, and that it needs nothing new");
  assert.match(dialog, /label: "這次才有", hint: `第 \$\{runNumber\(baseRun\.id\)\} 次沒有這一組，要看：\\n\$\{delta \? bomCompareRowChange\(row, delta\) : ""\}`/, "a new one says why");
  assert.match(dialog, /<span className="bc-since" data-fresh=\{found\.fresh \? "" : undefined\} title=\{found\.hint\} data-testid="bom-compare-since">\{found\.label\}<\/span>/);
  assert.equal(dialog.split("{sinceTag(row)}").length - 1, 2, "in the table and on the phone cards");
  // The filter: in the same bar, a chip of its own, cleared by 全部清除.
  assert.match(dialog, /className="bc-tabs bc-delta-tabs" role="group" aria-label="和上一次比對比較"/);
  assert.match(dialog, /aria-pressed=\{changedOnly\} data-testid="bom-compare-new-only"\n\s*title=\{`[^`]{20,}`\}\n\s*onClick=\{\(\) => setChangedOnly\(current => !current\)\}>這次才有<span>/);
  assert.match(dialog, /changedOn && <button type="button" className="bc-chip"[^\n]*?onClick=\{\(\) => setChangedOnly\(false\)\}>和上次比：這次才有的<X/, "the active filter is a chip that clears by itself");
  assert.match(dialog, /return changedOn && since \? picked\.filter\(row => !since\.has\(bomCompareMarkKey\(row\)\)\) : picked;/, "it narrows the same list as the other filters");
  assert.ok(dialog.indexOf('aria-label="依打勾與留言篩選"') < dialog.indexOf('aria-label="和上一次比對比較"'), "after the tick filter");
  // The sentence: which file is new, what that did, how many groups are new.
  assert.match(dialog, /<p role="status"><strong>和第 \{runNumber\(baseRun\.id\)\} 次比（\{bomCompareRunTime\(baseRun\.createdAt\)\}）<\/strong>/);
  assert.match(dialog, /\{delta \? <span>\{bomCompareDeltaSummary\(delta, replaced\)\}\{newSentence\}<\/span>/);
  assert.match(dialog, /"這次沒有新的組：每一組以前就有，列表上都標著「第幾次就有」，打勾和留言也都跟著。"/, "a new file that changes nothing says so");
  assert.match(dialog, /aria-expanded=\{deltaOpen\} data-testid="bom-compare-delta-toggle"/, "every position behind the sentence one press away");
  assert.ok(dialog.indexOf('data-testid="bom-compare-delta"') > dialog.indexOf('className="bc-summary"') && dialog.indexOf('data-testid="bom-compare-delta"') < dialog.indexOf("{filterBar}"), "under the counts, above the filters");
  // The Excel carries it.
  const exporter = await read("bomCompareExport.ts");
  assert.match(exporter, /const changes = book\.addWorksheet\("和上次的差異"\);\n\s*changes\.addRow\(\["位號", "變化", "說明"\]\);/);
  assert.match(exporter, /\["和上一次比", `和\$\{source\.delta\.against\}比：\$\{source\.delta\.summary\}`\]/, "讀檔資訊 says against which comparison");
  const css = await read("bomCompare.css");
  assert.match(css, /\.bc-since\[data-fresh\] \{/, "a new group stands out; one there before stays quiet");
  assert.match(css, /\.bc-delta-list \{[^}]*max-height: \d+px;[^}]*overflow-y: auto;/, "a long list scrolls inside, the results stay in sight");
});

// Until 2026-12-05 nothing left the browser. Since the per-board request the two files, the list of comparisons and the
// ticks and notes are kept in the 料號申請 file store, and nowhere else.
test("an NV file whose part-number column was not found says so on its own line, phones included", async () => {
  assert.match(dialog, /nv\.mapping\.refs && !nv\.mapping\.partNumber && <p className="bc-read-missing" role="status">\{NV_PART_NUMBER_MISSING\}<\/p>/);
  assert.match(dialog, /NV_PART_NUMBER_MISSING = "沒找到 NV 料號那一欄：結果和匯出的 NV Part Number 會是空的。請按「調整 NV 欄位」指出料號在哪一欄。"/);
  const css = await read("bomCompare.css");
  // Outside the reading line, which is cut to one line on computers and hidden on phones.
  assert.match(css, /\.bc-read-missing \{[^}]*font-weight: 600/);
  assert.doesNotMatch(css, /\.bc-read-missing[^{]*\{[^}]*display: none/);
});

test("no AI service; one module talks to the file store, and nothing goes into a table anyone can read", () => {
  for (const [name, source] of [["BomCompareDialog.tsx", dialog], ["engine", engine], ["bomCompareBoard.ts", board]]) {
    assert.doesNotMatch(source, /nvBomCompareAi/, name);
    assert.doesNotMatch(source, /supabase\b/i, `${name} never reaches the backend itself`);
    assert.doesNotMatch(source, /\bfetch\(/, name);
  }
  assert.doesNotMatch(storage, /nvBomCompareAi|functions\.invoke|\.rpc\(/);
  assert.match(storage, /const files = \(\) => supabase\.storage\.from\(MATERIAL_SPEC_BUCKET\);/, "the private 料號申請 file store");
  assert.equal(storage.split("supabase.").length - 1, 1, "and nothing else of the backend: no table, no function");
  assert.match(storage, /if \(now\.data \|\| now\.error && bomCompareObjectMissing\(now\.error\)\) return now;/, "what is stored now, or the plain answer that nothing is stored yet");
  assert.match(storage, /\n    return files\(\)\.download\(path\);\n/, "the plain download for the files, and as the second way when the link fails");
  assert.match(storage, /files\(\)\.createSignedUrl\(path, 60\)/, "the two lists are read through a link made for that one read");
  assert.match(storage, /fetch\(`\$\{signed\.data\.signedUrl\}&v=\$\{Date\.now\(\)\}-\$\{reads\+\+\}`, \{ cache: "no-store" \}\)/, "so a copy kept along the way never answers");
  // ui_table_preferences can be read without signing in: file names, people's names and notes must never be stored there.
  for (const [name, source] of [["BomCompareDialog.tsx", dialog], ["bomCompareStorage.ts", storage]]) assert.doesNotMatch(source, /ui_table_preferences/, name);
  assert.doesNotMatch(board, /from\(["'`]ui_table_preferences/);
  assert.match(dialog, /import \{ bomCompareStore \} from "\.\/bomCompareStorage";/);
});

test("nothing a board keeps is ever deleted or overwritten by a new comparison", () => {
  for (const [name, source] of [["BomCompareDialog.tsx", dialog], ["bomCompareBoard.ts", board], ["bomCompareStorage.ts", storage]]) assert.doesNotMatch(source, /\.remove\(|\.delete\(\)|deleteObject/, name);
  assert.match(board, /upload\(path, file, \{ contentType: file\.type \|\| "application\/octet-stream", upsert: false, cacheControl: "3600" \}\)/, "a stored file is never replaced");
  assert.equal(board.split("upsert: true").length - 1, 1, "only the two small lists are rewritten, through one function");
  assert.match(board, /upsert: true, cacheControl: "0"/, "and never served from a cache");
  assert.doesNotMatch(dialog, /刪除/, "the window offers no way to delete a comparison");
});
