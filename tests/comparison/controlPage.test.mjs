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
const text = node => typeof node === "string" ? node : node.children.map(text).join("");

function selectDesktopRow(root, net) {
  const row = root.root.find(node => node.type === "stub" && node.props["data-signal-current"] !== undefined
    && node.findAll(button => button.type === "button" && text(button) === net).length === 1);
  row.props.onClick();
}

const annotationCases = [
  { net: "SYN_EN_N", sidecar: { pdf_page: 2, boxed: true, found: ["J1"] }, expected: /相關零件.*J1/ },
  { net: "SYN_EN", sidecar: { pdf_page: 2, boxed: true, found: ["SYN_EN"] }, expected: /net 名已框/ },
  { net: "SYN_RST", sidecar: { pdf_page: 3, boxed: false, found: ["SYN_RST"] }, expected: /只定位到這一頁，圖上沒有框/ },
  { net: "SYN_PG", sidecar: { pdf_page: null, boxed: false }, expected: /未定位到 PDF 頁面/ },
  { net: "SYN_INT", sidecar: { pdf_page: 3, found: ["SYN_INT"] }, expected: /標框狀態未知/ },
];

function annotationSession() {
  const session = reviewSession();
  const warning = session.result.ctrlPull.tables.warn[0], track = session.result.rows[0];
  const key = net => "CTRL_PULL_NONE|" + net;
  session.result.ctrlPull.tables.warn = annotationCases.map(({ net }) => ({ ...warning, Net: net, _key: key(net) }));
  session.result.rows = annotationCases.map(({ net }) => ({ ...track, nets: [net], title: net, key: key(net) }));
  session.result.artifacts[1].bytes = new TextEncoder().encode(JSON.stringify({
    rows: Object.fromEntries(annotationCases.map(({ net, sidecar }) => [key(net), sidecar])),
  })).buffer;
  return session;
}

for (const compact of [false, true]) {
  test((compact ? "mobile" : "desktop") + " control rows distinguish all five annotation outcomes from the actual sidecar", async () => {
    const { ComparisonControlSignals } = loadPage(compact);
    let root;
    try {
      await act(async () => { root = create(React.createElement(ComparisonControlSignals, {
        session: annotationSession(), pdfUrl: "blob:diagram", canEdit: true,
      })); });
      const review = net => root.root.find(n => n.type === "stub" && n.props["aria-label"] === "審查 " + net);
      for (const { net, sidecar, expected } of annotationCases) {
        if (!compact) await act(async () => selectDesktopRow(root, net));
        const actions = review(net).parent.parent;
        const links = actions.findAll(n => n.type === "a" && n.props["aria-label"] === "看圖 " + net);
        assert.equal(links.length, sidecar.pdf_page ? 1 : 0, net);
        if (sidecar.pdf_page) {
          assert.equal(links[0].props.href, "blob:diagram#page=" + sidecar.pdf_page);
          assert.match(links[0].props.title, expected, net);
        }
        assert.match(text(actions), expected, net);
      }
    } finally { await act(async () => root?.unmount()); }
  });
}

test("side-by-side review describes the same five annotation outcomes as the control table", async () => {
  const { ComparisonResults } = loader({ globals: { TextDecoder }, mocks: {
    "@/hooks/use-mobile": { useIsCompactLayout: () => false }, "@/components/layout/mobile": { MobileRecordCard: harness.child },
  } })("src/components/comparison/ComparisonResults.tsx");
  const session = annotationSession();
  let root;
  try {
    for (const { net, expected } of annotationCases) {
      const key = "CTRL_PULL_NONE|" + net;
      const element = React.createElement(ComparisonResults, {
        session, filters: readComparisonFilters("?compareKey=" + encodeURIComponent(key)), review: true,
        update() {}, clear() {}, canEdit: false, busy: false,
      });
      await act(async () => { if (root) root.update(element); else root = create(element); });
      assert.match(text(root.root.findByProps({ className: "comparison-review-info" })), expected, net);
    }
  } finally { await act(async () => root?.unmount()); }
});

test("the initial waiting tab marks an older comparison's GPIO total as partial", async () => {
  const { ComparisonControlSignals } = loadPage(false);
  const session = reviewSession();
  delete session.result.ctrlPull.gpioComplete;
  let root;
  try {
    await act(async () => { root = create(React.createElement(ComparisonControlSignals, { session })); });
    assert.match(text(root.root.findByProps({ "aria-label": "控制訊號統計" })), /GPIO.*部分/);
  } finally { await act(async () => root?.unmount()); }
});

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
      const readLinks = () => root.root.findAll(node => node.type === "a" && node.props.href?.includes("#page=")).map(link => ({ props: link.props }));
      const reviewButtons = () => root.root.findAll(node => node.type === "stub" && node.props["aria-label"]?.startsWith("審查 "));
      const links = readLinks();
      const labels = reviewButtons().map(button => button.props["aria-label"]);
      if (!compact) {
        const pick = async net => act(async () => selectDesktopRow(root, net));
        await pick("CARD_RST_N");
        links.push(...readLinks()); labels.push(...reviewButtons().map(button => button.props["aria-label"]));
        await pick("FAN_EN");
        assert.equal(readLinks().length, 0);
        assert.equal(reviewButtons().length, 0);
        await pick("CARD_RST");
      }
      assert.deepEqual(links.map(link => link.props.href), ["blob:synthetic#page=2", "blob:synthetic#page=3"]);
      assert.match(links[0].props.title, /net 名已框/);
      assert.match(links[1].props.title, /只定位到這一頁，圖上沒有框/);
      assert.doesNotMatch(description(root), /只列在表裡：已由其他規則報告/);
      const review = root.root.findAll(node => node.type === "stub" && node.props["aria-label"]?.startsWith("審查 "));
      assert.deepEqual(labels, ["審查 CARD_RST", "審查 CARD_RST_N"]);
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
