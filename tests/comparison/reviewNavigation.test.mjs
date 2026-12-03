import assert from "node:assert/strict";
import test from "node:test";
import harness from "../support/renderHarness.cjs";
import { findingSession } from "./fixtures/controlReview.mjs";

const { React, act, browser, create, loader } = harness;
const text = node => typeof node === "string" ? node : node.children.map(text).join("");
const click = node => act(async () => node.props.onClick());
const button = (node, label) => node.find(item => item.type === "stub" && item.props.onClick && text(item) === label);

async function mount() {
  const window = browser();
  window.location.search = "?workspace=comparison&module=comparison";
  const session = findingSession();
  const load = loader({ window, globals: { TextDecoder, requestAnimationFrame: run => run() }, mocks: {
    "@/hooks/use-mobile": { useIsCompactLayout: () => false }, "@/components/layout/mobile": { MobileRecordCard: harness.child },
  } });
  const { useComparisonFilters } = load("src/components/comparison/useComparisonFilters.ts");
  const { ComparisonResults } = load("src/components/comparison/ComparisonResults.tsx");
  let navigate, root;
  function Page() {
    navigate = useComparisonFilters();
    return React.createElement(ComparisonResults, { session, ...navigate, review: navigate.filters.tab === "review",
      busy: false, canEdit: true, onSaveReplies: async () => 0, onRemember: async () => {},
      onReviewGroup: group => navigate.openReview("group", group, session.id), onReviewKey: key => navigate.openReview("key", key, session.id),
    });
  }
  await act(async () => { root = create(React.createElement(Page)); });
  return { root, window, session, navigate: () => navigate,
    picker: () => root.root.find(node => node.type === "select" && node.props["aria-label"] === "審查項目") };
}

test("exact review jumps from control or a finding show INFO and leave the compare defaults and query intact", async () => {
  const { root, window, session, navigate, picker } = await mount();
  try {
    for (const [kind, value] of [["key", "info"], ["group", "F-20"]]) {
      await act(async () => navigate().update("query", "board search"));
      await act(async () => navigate().openReview(kind, value, session.id));
      assert.equal(window.location.searchParams.has("compareSeverity"), false);
      assert.equal(window.location.searchParams.has("compareStatus"), false);
      assert.equal(picker().props.value, "info");
      await act(async () => navigate().update("query", "reply only"));
      await act(async () => navigate().update("tab", "compare"));
      assert.equal(navigate().filters.query, "board search");
      assert.equal(navigate().filters.severity, "ERROR,WARN");
      assert.equal(navigate().filters.status, "NEW,CHANGE");
      await act(async () => navigate().update("tab", "review"));
      assert.equal(navigate().filters.query, "reply only");
      await act(async () => navigate().update("tab", "compare"));
    }
  } finally { await act(async () => root.unmount()); }
});

test("a finding shows its cross-finding parent and every child links to its own exact tracking key", async () => {
  const { root, window, session, navigate, picker } = await mount();
  try {
    await act(async () => navigate().openReview("group", "F-10", session.id));
    assert.equal(picker().props.value, "outside");
    const children = root.root.findByProps({ className: "comparison-review-children" });
    assert.match(text(children), /同根因子項 · 1 筆/);
    const child = button(children, "看 #4");
    assert.equal(child.props.disabled, false);
    await click(child);
    assert.equal(window.location.searchParams.get("compareKey"), "cross");
    assert.equal(window.location.searchParams.has("compareGroup"), false);
    assert.deepEqual(picker().findAllByType("option").map(n => n.props.value), ["outside", "cross"]);
    assert.equal(picker().props.value, "cross");
    await click(button(root.root, "查看根因 #1"));
    assert.equal(picker().props.value, "outside");
    session.lastReviewKey = "outside";
    await act(async () => navigate().openReview("group", "F-1", session.id));
    const resume = button(root.root, "回上次審到");
    assert.equal(Boolean(resume.props.disabled), false);
    await click(resume);
    assert.equal(picker().props.value, "outside");
    assert.deepEqual(picker().findAllByType("option").map(n => n.props.value), ["outside", "root", "pin-two", "cross"]);
  } finally { await act(async () => root.unmount()); }
});
