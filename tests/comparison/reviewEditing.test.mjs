import assert from "node:assert/strict";
import test from "node:test";
import harness from "../support/renderHarness.cjs";
import { findingSession } from "./fixtures/controlReview.mjs";
import { applyReplyPatches, createReviewQueue } from "../../src/components/comparison/reviewTools.ts";

const { React, act, create, child, loader, deferred, flush } = harness;
const text = node => typeof node === "string" ? node : node.children.map(text).join("");
const click = node => act(async () => node.props.onClick());
const button = (root, label) => root.root.find(n => n.type === "stub" && n.props.onClick && text(n) === label);
const control = (root, label) => root.root.find(n => typeof n.type === "string" && n.props["aria-label"] === label);
const edit = (node, value) => act(async () => node.props.onChange({ target: { value } }));
const mocks = { "@/hooks/use-mobile": { useIsCompactLayout: () => false }, "@/components/layout/mobile": { MobileRecordCard: child },
  "@/components/ui/table": { Table: "table", TableHeader: "thead", TableRow: "tr", TableHead: "th", TableCell: "td", TableBody: "tbody" } };

test("review resumes the folded child, shows details, saves just its edited cells and retains previous history", async () => {
  const load = loader({ mocks, globals: { TextDecoder, requestAnimationFrame: run => run() } });
  const { ComparisonResults } = load("src/components/comparison/ComparisonResults.tsx");
  const { readComparisonFilters } = load("src/components/comparison/filters.ts");
  const filters = readComparisonFilters("?comparisonTab=review");
  let session = findingSession(), root;
  const calls = [];
  const render = (criteria = filters, previousRun = true) => React.createElement(ComparisonResults, { session, filters: criteria, previousRun,
    canEdit: true, busy: false, review: true, onReviewKey: key => assert.equal(key, "pin-two"), update() {}, clear() {}, onRemember: async () => {}, onSaveReplies: async patch => {
      calls.push(structuredClone(patch));
      const before = session.history.length;
      session = applyReplyPatches(session, patch, new Date("2026-12-03T06:05:09Z"));
      return session.history.length - before;
    } });
  try {
    await act(async () => { root = create(render()); });
    assert.equal(control(root, "審查項目").props.value, "pin-two");
    assert.deepEqual(root.root.findAllByProps({ className: "comparison-pdf-message" }).map(text), ["此版本沒有標註線路圖 PDF。", "此版本沒有標註線路圖 PDF。"]);
    const bar = root.root.findByProps({ className: "comparison-filterbar" });
    assert.deepEqual(bar.findAll(n => n.type === "stub" && n.props["aria-label"]).map(n => n.props["aria-label"]),
      ["搜尋比對結果", "狀態", "負責人", "嚴重度", "類別", "檢查規則", "線路圖頁碼", "處置篩選"]);
    const disp = bar.find(n => n.type?.name === "FilterSelect" && n.props.label === "處置篩選");
    assert.deepEqual(Array.from(disp.props.options, o => o.label), ["全部處置", "未填", "已填", "修改", "刻意設計", "誤報", "待討論", "N/A"]);
    assert.match(text(root.root.findByProps({ className: "comparison-review-info" })), /#3 · 目前範圍 3 筆 · WARN · 接腳孤立 · U1 · 頁 A - · 頁 B 3 · 新增問題 · pin-two · A 版：未定位到 PDF 頁面。 · B 版：只定位到這一頁，圖上沒有框。/);
    assert.equal(root.root.findByProps({ className: "comparison-review-evidence" }).props.open, true);
    assert.match(text(root.root), /這是 2026-12-01 13:45 的結果/);
    const history = () => root.root.findByProps({ className: "comparison-history" });
    assert.match(text(history()), /還沒有修改紀錄/);
    assert.equal(button(root, "回上次審到").props.disabled, false);
    await act(async () => root.update(render({ ...filters, query: "outside" })));
    assert.equal(button(root, "回上次審到").props.disabled, true);
    assert.equal(control(root, "審查項目").props.value, "outside");
    await act(async () => root.update(render(filters, false)));
    assert.doesNotMatch(text(root.root), /要看最新的結果/);
    const picker = control(root, "審查項目");
    await edit(picker, "root");
    const kids = root.root.findByProps({ className: "comparison-review-children" });
    assert.deepEqual(kids.findAllByType("th").map(text), ["項次", "嚴重度", "規則", "RefDes", "Net", "處置", "說明", "操作"]);
    assert.deepEqual(kids.findAllByType("td").map(text), ["#3", "WARN", "接腳孤立", "U1", "PAPER_NET", "未填", "請核對測試板的接腳 pin-two", "看 #3"]);
    await click(button(root, "看 #3"));
    const side = root.root.findByProps({ className: "comparison-review-compose" });
    await edit(side.find(n => n.type === "stub" && n.props.id === "side-reply-owner"), "覆核組");
    await edit(side.find(n => n.type === "stub" && n.props.id === "side-reply-note"), "子項獨立回覆");
    await click(button(root, "儲存並下一筆"));
    await act(async () => root.update(render()));
    assert.deepEqual(calls, [{ "pin-two": { owner: "覆核組", note: "子項獨立回覆" } }]);
    assert.equal(control(root, "審查項目").props.value, "pin-two");
    assert.match(text(side), /已儲存 2 格（\d\d:\d\d:\d\d）/);
    const changes = history().findByType("tbody").findAllByType("tr").map(tr => tr.findAllByType("td").map(text));
    assert.match(changes[0][7], /^瀏覽器-[A-F0-9]{8}$/);
    assert.ok(changes.every(cells => cells[6] === "並排瀏覽" && cells[7] === changes[0][7]));
    assert.deepEqual(changes.map(cells => cells.slice(1, 6)), [
      ["#3", "pin-two", "備註", "空白", "子項獨立回覆"], ["#3", "pin-two", "負責人", "空白", "覆核組"],
    ]);
    assert.ok(changes.every(([time]) => time.includes("14:05:09") || time.includes("2:05:09")));
    await click(button(root, "儲存並下一筆"));
    assert.doesNotMatch(text(side), /已儲存.*格/);
    assert.equal(session.history.length, 2);
    assert.deepEqual(session.replies.root, findingSession().replies.root);
    await click(button(root, "結果清單"));
    await click(control(root, "檢視 root"));
    assert.equal(button(root, "並排瀏覽").props["aria-pressed"], true);
    assert.equal(control(root, "審查項目").props.value, "root");
  } finally { await act(async () => root?.unmount()); }
});

test("batch columns, blur and immediate saves, queued edits and retries keep each draft on its key", async () => {
  const load = loader({ mocks });
  const { ComparisonBatchReview } = load("src/components/comparison/ComparisonReviewTools.tsx");
  let session = findingSession(), root, first = true;
  const keys = session.result.rows;
  keys.push(...Array.from({ length: 50 }, (_, i) => ({ ...keys[1], key: "extra-" + i })));
  const pending = deferred(), calls = [];
  const queue = createReviewQueue();
  const save = patches => queue.write(async () => {
    calls.push(structuredClone(patches));
    if (first) { first = false; await pending.promise; }
    const before = session.history.length;
    session = applyReplyPatches(session, patches);
    return session.history.length - before;
  });
  const render = rows => React.createElement(ComparisonBatchReview, { session, rows, canEdit: true, busy: false, onSave: save, onOpen() {} });
  try {
    await act(async () => { root = create(render(keys)); });
    assert.deepEqual(root.root.findAllByType("th").map(text), ["項次", "嚴重度", "規則", "父項", "頁", "RefDes", "說明（工具）", "看圖", "處置", "負責人", "預計版次", "備註", "填寫日期", "Net", "狀態", "細節（工具）", "追蹤 Key"]);
    const cells = root.root.findByType("tbody").findAllByType("tr")[2].findAllByType("td");
    assert.deepEqual(cells.slice(0, 8).map(text), ["#3", "WARN", "接腳孤立", "#2", "7", "U1", "請核對測試板的接腳 pin-two", "看圖"]);
    assert.deepEqual(cells.slice(12).map(text), ["—", "PAPER_NET", "新增問題", "請核對測試板的接腳的測試細節", "pin-two"]);
    await edit(control(root, "#2 備註"), "保留草稿");
    assert.deepEqual(calls, []);
    await act(async () => control(root, "#2 備註").props.onBlur());
    await edit(control(root, "#3 處置"), "待討論");
    await flush();
    assert.deepEqual(calls, [{ root: { note: "保留草稿" } }], "a second save must wait for the pending write");
    await click(button(root, "下一頁"));
    assert.equal(root.root.findByType("tbody").findAllByType("tr").length, 5);
    await act(async () => pending.reject(new Error("模擬寫入失敗")));
    await flush();
    assert.deepEqual(calls, [{ root: { note: "保留草稿" } }, { "pin-two": { disp: "待討論" } }]);
    await act(async () => root.update(render([])));
    assert.equal(root.root.findByType("tbody").findByType("td").props.colSpan, 17);
    await act(async () => root.update(render(keys)));
    await click(button(root, "上一頁"));
    assert.equal(control(root, "#2 備註").props.value, "保留草稿");
    await click(button(root, "儲存全部草稿（1）"));
    await flush();
    assert.deepEqual(calls.at(-1), { root: { note: "保留草稿" } });
    assert.deepEqual(session.history.map(c => [c.key, c.field, c.old, c.value]), [["pin-two", "disp", "", "待討論"], ["root", "note", "保留原備註", "保留草稿"]]);
    assert.equal(session.replies.root.owner, "測試組");
    assert.equal(session.replies.root.target_rev, "B2");
    assert.equal(session.replies.root.disp, "修改");
  } finally { await act(async () => root?.unmount()); }
});

test("a late acknowledgement cannot clear a newer draft with the same value", async () => {
  const load = loader({ mocks });
  const { ComparisonBatchReview } = load("src/components/comparison/ComparisonReviewTools.tsx");
  const gate = deferred(), queue = createReviewQueue(), calls = [];
  let session = findingSession(), root;
  const save = patch => queue.write(async () => {
    calls.push(structuredClone(patch));
    if (calls.length === 1) await gate.promise;
    if (calls.length === 3) throw new Error("第三次寫入失敗");
    const before = session.history.length;
    session = applyReplyPatches(session, patch);
    return session.history.length - before;
  });
  const render = () => React.createElement(ComparisonBatchReview, {
    session, rows: session.result.rows, canEdit: true, busy: false, onSave: save, onOpen() {},
  });
  try {
    await act(async () => { root = create(render()); });
    for (const value of ["修改", "誤報", "修改"]) await edit(control(root, "#3 處置"), value);
    assert.deepEqual(calls, [{ "pin-two": { disp: "修改" } }]);
    await act(async () => { gate.resolve(); await queue.settled(); });
    await act(async () => root.update(render()));
    assert.equal(session.replies["pin-two"].disp, "誤報");
    assert.equal(control(root, "#3 處置").props.value, "修改");
    assert.match(text(root.root), /第三次寫入失敗.*草稿已保留/);
    await click(button(root, "儲存全部草稿（1）"));
    await act(async () => root.update(render()));
    assert.deepEqual(calls, ["修改", "誤報", "修改", "修改"].map(disp => ({ "pin-two": { disp } })));
    assert.deepEqual(session.history.map(c => [c.key, c.field, c.value]),
      ["修改", "誤報", "修改"].map(value => ["pin-two", "disp", value]));
    assert.equal(button(root, "儲存全部草稿（0）").props.disabled, true);
  } finally { await act(async () => root?.unmount()); }
});
