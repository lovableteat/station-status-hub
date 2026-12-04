import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// The card of a mark judges its finding on the spot (2026-12-04): three answers in the owner's order, nothing pressed on a
// finding nobody touched, a note, and 放大看兩版 for the review. View-only accounts only read.
const require = createRequire(import.meta.url);
const { React, create, act, loader } = require("../../../tests/support/renderHarness.cjs");
const load = loader({ mocks: { "./pdfAiReviewStorage": {} } });
const { CircuitFindingCard } = load("src/components/circuit-changes/CircuitFindingCard.tsx");
const { circuitMarkLook } = load("src/components/circuit-changes/circuitPdfMarkTags.ts");
const AT = "2026-12-04T01:00:00.000Z";
const report = { source: "local", local: { method: 14 } };
const finding = (id, extra = {}) => ({ id, category: "connectivity", priority: "high", title: `U5 第 ${id.slice(1)} 腳接的地方不一樣`, location: "", officialEvidence: "QA_NET_1", workingEvidence: "QA_NET_2",
  suggestion: "核對 U5", certainty: "suspected", officialBox: null, workingBox: { x: .1, y: .1, width: .05, height: .02 }, decision: "pending", reviewNote: "", reviewedBy: "", reviewedAt: "", ...extra });
const item = value => ({ finding: value, look: circuitMarkLook(value, report) });
const text = node => typeof node === "string" ? node : !node ? "" : Array.isArray(node) ? node.map(text).join("") : text(node.children);

async function render(props) {
  const calls = { saves: [], opened: [] };
  const judging = props.judging === undefined ? { why: () => "", drafts: new Map(), save: async (id, judgement) => { calls.saves.push([id, judgement]); } } : props.judging || undefined;
  let root;
  await act(async () => {
    root = create(React.createElement(CircuitFindingCard, { side: "working", place: "bottom", onOpen: id => calls.opened.push(id), onClose: () => {}, ...props, judging }),
      { createNodeMock: () => ({ focus() {}, contains: () => false }) });
  });
  const group = id => root.root.findAll(node => node.type === "div" && node.props.role === "group" && node.props["aria-label"] === `${id} 判定`);
  const answers = id => group(id)[0].findAllByType("button").map(button => ({ label: text(button.children).trim(), pressed: button.props["aria-pressed"], decision: button.props["data-decision"], button }));
  return { root, calls, group, answers, all: () => text(root.toJSON()) };
}

test("an untouched finding offers 有問題, 只是資訊, 待判定 with none pressed; one click saves the answer with the note", async () => {
  const card = await render({ items: [item(finding("F1"))] });
  const answers = card.answers("F1");
  assert.deepEqual(answers.map(({ label, pressed, decision }) => [label, pressed, decision]), [["有問題", false, "confirmed"], ["只是資訊", false, "dismissed"], ["待判定", false, "pending"]]);
  const note = card.root.root.findAll(node => node.props["aria-label"] === "F1 判定備註");
  assert.ok(note.length > 0, "a note field labelled for the finding");
  assert.match(card.all(), /還沒有人判定這一項/);
  assert.match(card.all(), /放大看兩版/);
  assert.doesNotMatch(card.all(), /看兩版並判定/);
  await act(async () => { answers[1].button.props.onClick(); });
  assert.deepEqual(JSON.parse(JSON.stringify(card.calls.saves)), [["F1", { decision: "dismissed", reviewNote: "" }]]);
  // 放大看兩版 opens the review at the finding.
  const zoom = card.root.root.findAll(node => node.props["data-circuit-tone"] === "view" && text(node.props.children) === "放大看兩版");
  assert.equal(zoom.length > 0, true);
  await act(async () => { zoom[0].props.onClick(); });
  assert.deepEqual(card.calls.opened, ["F1"]);
});

test("the answer given shows pressed, with who judged it", async () => {
  for (const [decision, label] of [["confirmed", "有問題"], ["dismissed", "只是資訊"], ["pending", "待判定"]]) {
    const card = await render({ items: [item(finding("F2", { decision, reviewNote: "QA 備註", reviewedBy: "Alice", reviewedAt: AT }))] });
    const answers = card.answers("F2");
    assert.deepEqual(answers.filter(answer => answer.pressed).map(answer => answer.label), [label], decision);
    assert.match(card.all(), /Alice · /, decision);
  }
});

test("a card of several lists each finding with its own answers, those already looked at last", async () => {
  const seen = finding("F1", { decision: "dismissed", reviewedBy: "Alice", reviewedAt: AT });
  const card = await render({ items: [item(seen), item(finding("F2")), item(finding("F3"))] });
  for (const id of ["F1", "F2", "F3"]) assert.equal(card.group(id).length, 1, id);
  const order = card.root.root.findAll(node => node.type === "li").map(node => node.props.className.includes("circuit-finding-card-item") && node.findAll(inner => inner.props.role === "group")[0].props["aria-label"]);
  assert.deepEqual(order, ["F2 判定", "F3 判定", "F1 判定"]);
  const looked = card.root.root.findAll(node => node.type === "li" && node.props["data-seen"]);
  assert.equal(looked.length, 1);
});

test("a card is red when any item is to be fixed and green only when every item was looked at (2026-12-04)", async () => {
  const net = (id, extra = {}) => finding(id, { category: "net-name", priority: "medium", title: `字改了：QA_NET_${id.slice(1)} → QA_NET_${id.slice(1)}B`, ...extra });
  const section = card => card.root.root.findAll(node => node.type === "section" && node.props.className === "circuit-finding-card")[0];
  const items = card => Object.fromEntries(card.root.root.findAll(node => node.type === "li" && String(node.props.className).includes("circuit-finding-card-item"))
    .map(node => [node.findAll(inner => inner.props.role === "group")[0].props["aria-label"].split(" ")[0], { fix: Boolean(node.props["data-fix"]), seen: Boolean(node.props["data-seen"]) }]));
  // The first item dismissed, another judged 有問題: the card is red, not green.
  const mixed = await render({ items: [item(net("F1", { decision: "dismissed", reviewedBy: "QA", reviewedAt: AT })), item(net("F2", { decision: "confirmed", reviewedBy: "QA", reviewedAt: AT }))] });
  assert.equal(section(mixed).props["data-fix"], true);
  assert.equal(section(mixed).props["data-seen"], undefined);
  assert.deepEqual(items(mixed), { F1: { fix: false, seen: true }, F2: { fix: true, seen: false } });
  // Only 必須檢查 untouched: grey (neither red nor green).
  const grey = await render({ items: [item(net("F3"))] });
  assert.equal(section(grey).props["data-fix"], undefined);
  assert.equal(section(grey).props["data-seen"], undefined);
  // 必須馬上修正 untouched is red; judged 只是資訊 it is green, not red.
  assert.equal(section(await render({ items: [item(finding("F4"))] })).props["data-fix"], true);
  const dismissed = section(await render({ items: [item(finding("F5", { decision: "dismissed", reviewedBy: "QA", reviewedAt: AT }))] }));
  assert.equal(dismissed.props["data-fix"], undefined);
  assert.equal(dismissed.props["data-seen"], true);
  // Every item looked at: green.
  const all = await render({ items: [item(net("F6", { decision: "dismissed", reviewedBy: "QA", reviewedAt: AT })), item(finding("F7", { decision: "dismissed", reviewedBy: "QA", reviewedAt: AT }))] });
  assert.equal(section(all).props["data-seen"], true);
  assert.equal(section(all).props["data-fix"], undefined);
});

test("a view-only account reads the judgement and cannot answer", async () => {
  const card = await render({ items: [item(finding("F1", { decision: "confirmed", reviewNote: "QA 要改", reviewedBy: "Alice", reviewedAt: AT }))], judging: null });
  assert.equal(card.group("F1").length, 0, "no answers to press");
  assert.match(card.all(), /這個帳號在這裡只能看，不能判定。/);
  assert.match(card.all(), /判定：有問題/);
  assert.match(card.all(), /QA 要改/);
  // A finding the page cannot judge says why.
  const outside = await render({ items: [item(finding("F41"))], judging: { why: () => "這一項在摘要以外，只能查看，不能判定。", drafts: new Map(), save: async () => { throw new Error("never"); } } });
  assert.equal(outside.group("F41").length, 0);
  assert.match(outside.all(), /這一項在摘要以外，只能查看，不能判定。/);
  assert.match(outside.all(), /還沒有人判定這一項/);
});
