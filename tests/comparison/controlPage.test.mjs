import assert from "node:assert/strict";
import test from "node:test";
import harness from "../support/renderHarness.cjs";
import { shortKey, longKey, reviewSession } from "./fixtures/controlReview.mjs";
import { readComparisonFilters, filterTrackingRows } from "../../src/components/comparison/filters.ts";
import { rootCauseView } from "../../src/components/comparison/reviewTools.ts";

const { React, create, act, browser, loader } = harness;
function loadPage(compact) {
  const window = browser();
  const hooks = { "@/hooks/use-mobile": { useIsCompactLayout: () => compact } };
  const mobile = loader({ mocks: hooks })("src/components/layout/mobile/MobileRecordCard.tsx");
  const load = loader({ window, mocks: { ...hooks, "@/components/layout/mobile": mobile }, globals: { TextDecoder } });
  return load("src/components/comparison/ComparisonControlSignals.tsx");
}
const byText = (root, label) => root.root.find(node => node.type === "stub" && node.children.includes(label));
const description = root => JSON.stringify(root.toJSON());

test("the first-run and saved control pages start single-board input, and PDF download receives the saved artifact", async () => {
  const { ControlSignalsStart, ComparisonControlSignals } = loadPage(false);
  let starts = 0, downloaded, root;
  const onSingle = () => { starts++; };
  const session = reviewSession(true);
  try {
    await act(async () => { root = create(React.createElement(ControlSignalsStart, { onSingle })); });
    assert.match(description(root), /對接板、模組或 IC 內建的上下拉/);
    const start = byText(root, "開始單板檢查");
    assert.ok(start.props.title && start.props.title !== "開始單板檢查");
    await act(async () => start.props.onClick());
    assert.equal(starts, 1);
    await act(async () => root.update(React.createElement(ComparisonControlSignals, {
      session, pdfUrl: "blob:synthetic", canEdit: true, onSingle, onDownload: artifact => { downloaded = artifact; },
    })));
    await act(async () => byText(root, "檢查另一張板子").props.onClick());
    assert.equal(starts, 2);
    assert.equal(root.root.findByProps({ href: "blob:synthetic" }).props.target, "_blank");
    await act(async () => byText(root, "下載標註線路圖").props.onClick());
    assert.equal(downloaded, session.result.artifacts[0]);
  } finally { await act(async () => root?.unmount()); }
});

for (const compact of [false, true]) {
  test((compact ? "phone cards" : "desktop rows") + " distinguish a box, a page alone, and a table-only signal", async () => {
    const { ComparisonControlSignals } = loadPage(compact);
    let root, reviewed;
    try {
      await act(async () => { root = create(React.createElement(ComparisonControlSignals, {
        session: reviewSession(), pdfUrl: "blob:synthetic", canEdit: true, onReview: key => { reviewed = key; },
      })); });
      const links = root.root.findAll(node => node.type === "a" && node.props.href?.includes("#page="));
      assert.deepEqual(links.map(link => link.props.href), ["blob:synthetic#page=2", "blob:synthetic#page=3"]);
      assert.match(links[0].props.title, /net 名已框/);
      assert.match(links[1].props.title, /只定位到這一頁，圖上沒有框/);
      assert.match(description(root), /只列在表裡：已由其他規則報告/);
      const review = root.root.findAll(node => node.type === "stub" && node.props["aria-label"]?.startsWith("審查 "));
      assert.deepEqual(review.map(button => button.props["aria-label"]), ["審查 CARD_RST", "審查 CARD_RST_N"]);
      await act(async () => review[0].props.onClick());
      assert.equal(reviewed, shortKey);
      const rows = reviewSession().result.rows;
      const filters = readComparisonFilters("?compareKey=" + encodeURIComponent(reviewed));
      assert.deepEqual(filterTrackingRows(rows, {}, filters).map(row => row.key), [shortKey]);
      assert.deepEqual(filterTrackingRows(rows, {}, { ...filters, key: "" }).map(row => row.key), [shortKey, longKey]);
      const [child, parent] = rows;
      child.parent = parent.key;
      const matches = filterTrackingRows(rows, {}, filters);
      assert.deepEqual(rootCauseView(rows, matches, true, new Map([[child.key, { boxed: false }]]), matches[0].key), [child, parent]);
      const gpio = root.root.find(node => node.type === "stub" && node.props.title?.startsWith("名稱含 GPIO"));
      await act(async () => gpio.props.onClick());
      assert.ok(!root.root.findAllByProps({ className: "comparison-control-note" }).length);
      assert.match(description(root), /這塊板沒有名稱含 GPIO 的訊號/);
    } finally { await act(async () => root?.unmount()); }
  });
}
