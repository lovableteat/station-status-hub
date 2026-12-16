import assert from "node:assert/strict";
import test from "node:test";
import harness from "../support/renderHarness.cjs";
import { bomList, bomModel, defaultMarks, markSignature } from "../../src/components/comparison/bomPage.ts";
import { runToken } from "../../src/components/comparison/filters.ts";

function fixture() {
  const mpn = { strong: ["MODEL"], weak: [], strong_complete: true };
  const side = { rows: [], dsn_read: true, dsn: { Optional: "" }, ni: false, value: "MODEL", reads: [] };
  const part = (refdes, tag, a = {}, b = {}) => ({
    refdes, kind: "", results: [tag], cat: "", reasons: [], in_netlist: { A: true, B: true },
    in_bom: { A: tag !== "NO_BOM", B: tag !== "NO_BOM" }, side: { A: { ...side, ...a }, B: { ...side, ...b } },
    mpn: { A: mpn, B: mpn }, company_pn: { A: "a", B: "b" }, row_keys: [], dup_keys: [],
  });
  const ni = { dsn: { Optional: "NI" }, ni: true };
  const parts = [
    { ...part("U1", "MPN_SAME"), row_keys: ["visible"], dup_keys: ["held"] },
    part("U2", "MPN_SAME"), part("U3", "MPN_CHANGED"),
    { ...part("C1", "SPEC_SAME", { reads: [{ num: 1e-6, unit: "F", value: "1uF", src: "netlist", text: "1uF" }] }), kind: "cap" },
    part("J5", "NO_BOM", ni, ni), part("J2", "NO_BOM", ni), part("J1", "NO_BOM", { dsn: { Optional: "POP" } }),
    part("J3", "NO_BOM", { dsn_read: false }), { ...part("TP4", "NO_BOM"), in_netlist: { A: false, B: true } },
  ];
  const drawing = { dnp: defaultMarks, label: "測試" };
  const sheet = { rows: {}, names: {}, header: [] };
  const bomLookup = { run_id: "run", parts, sides: { A: drawing, B: drawing }, populations: { U_bom: 4 }, bom: { A: sheet, B: sheet } };
  const row = { title: "核對", rule: "PART_ADDED", refdes: ["U1"], severity: "WARN", status: "CHANGE" };
  const result = { bomLookup, rows: [{ ...row, key: "visible" }], heldRows: [{ ...row, key: "held" }],
    engine051: { settings: null, rulePool: {} }, artifacts: [] };
  return { result, id: "example", replies: {} };
}

test("badges and export share original row indices, hidden duplicates and the complete run", () => {
  const { result } = fixture();
  const m = bomModel(result, null, false);
  assert.deepEqual([...m.review.odd], ["U1", "U3"]);
  assert.deepEqual(m.items("U1").map(i => i.n), [1, 2]);
  assert.equal(m.counts.all, 5);
  assert.equal(m.counts.install, 1);
  assert.equal(m.counts.open, 1);
  assert.deepEqual(m.missing.map(x => x.refdes), ["J1", "J2", "J3", "TP4", "J5"]);
  assert.equal(m.missing[0].marks.A[0][1], "install");
  const profile = { disabled_rule_ids: ["PART_ADDED"], profile_id: "one", revision: 3 };
  const changed = bomModel(result, profile, true);
  assert.deepEqual([...changed.review.odd], ["U3"]);
  assert.equal(changed.changed, true);
  assert.deepEqual(changed.items("U1").map(i => i.hidden), ["rule", "rule"]);
  assert.deepEqual(changed.payload.rows, [...result.rows, ...result.heldRows]);
  assert.equal(changed.payload.ruleProfile, profile);
  assert.equal(changed.payload.isAdmin, true);
  assert.equal(changed.payload.bomLookup.parts.length, 9);
  assert.equal(bomModel({ ...result, mode: "single" }, null, false), undefined);
  assert.equal(bomModel({ rows: [] }, null, false), undefined);
});

test("search suspends the active tab and abnormal filter, classification intersects prefix and query", () => {
  const { result, id } = fixture(), m = bomModel(result, null, false);
  const show = (q, tab = "bom") => bomList(m, tab, new URLSearchParams(q), id).parts.map(p => p.refdes);
  assert.deepEqual(show(""), ["U1", "U3"]);
  assert.deepEqual(show("bomSearch=1000nF"), ["C1"]);
  assert.deepEqual(show("bomKind=passive"), []);
  assert.deepEqual(show("bomKind=passive&bomOdd=all"), ["C1"]);
  assert.deepEqual(show("bomSearch=U2&compareSearch=zzz&ctrlSearch=zzz"), ["U2"]);
  assert.deepEqual(show("noBomPrefix=J&noBomPrefix=TP&noBomClass=one_side", "nobom"), ["TP4"]);
  assert.deepEqual(show("noBomPrefix=J&noBomSearch=j5", "nobom"), ["J5"]);
  assert.equal(show("bomKind=all&bomOdd=all").length, 9);
  assert.equal(m.totals.all, 9);
});

test("a part link selects its own tab even outside the list, and refuses wrong runs, sides or parts", () => {
  const { result, id } = fixture(), model = bomModel(result, null, false);
  const locate = (run, s, r) => bomList(model, "bom", new URLSearchParams({ bomRun: run, bomSide: s, bomRef: r }), id);
  for (const run of ["run", runToken(id)]) {
    const x = locate(run, "A", "C1");
    assert.equal(x.invalid, false);
    assert.equal(x.mode, "passive");
    assert.equal(x.target.refdes, "C1");
    assert.equal(x.parts.length, 0);
  }
  assert.ok(locate("different", "B", "U1").invalid);
  assert.ok(locate("run", "x", "U1").invalid);
  assert.ok(locate("run", "A", "U0").invalid);
  assert.equal(markSignature(defaultMarks), markSignature({ ...defaultMarks, values: [" nopop ", "NI", "NI"], install: undefined }));
  assert.notEqual(markSignature(defaultMarks), markSignature({ ...defaultMarks, props: ["Other"] }));
});

test("rendered BOM keeps empty headers, clears all conditions, jumps to the exact review key and opens the missing page", async () => {
  const { React, create, act, browser, loader } = harness;
  const window = browser();
  const load = loader({ window });
  const { ComparisonBom } = load("src/components/comparison/ComparisonBom.tsx");
  const session = fixture(), model = bomModel(session.result, null, false);
  const calls = [];
  let tree;
  const render = () => React.createElement(ComparisonBom, {
    tab: window.location.searchParams.get("comparisonTab") || "bom", session, model, urls: {},
    commit(url) { window.location.href = url.href; tree.update(render()); },
    onReview: key => calls.push(key), onExport: () => calls.push("export"),
  });
  const click = node => act(async () => node.props.onClick({ stopPropagation() {} }));
  const byLabel = label => tree.root.find(n => n.type === "stub" && n.props["aria-label"] === label);
  try {
    await act(async () => { tree = create(render()); });
    await click(tree.root.findAll(n => n.type === "stub" && n.props["aria-label"] === "查看審查項次 #2")[0]);
    assert.deepEqual(calls, ["held"]);
    await act(async () => byLabel("搜尋位號、料號、MPN、值").props.onChange({ target: { value: "zzz" } }));
    assert.equal(tree.root.findAllByType("th").length, 6);
    assert.equal(tree.root.findByType("td").props.colSpan, 6);
    await click(tree.root.find(n => n.type === "stub" && n.children[0] === "全部清除"));
    assert.equal(tree.root.findAll(n => n.type === "tr" && n.props["aria-selected"] !== undefined).length, 9);
    assert.equal(window.location.searchParams.get("project"), "A");
    await click(tree.root.find(n => n.type === "stub" && n.props["data-class"] === "nobom"));
    assert.equal(window.location.searchParams.get("comparisonTab"), "nobom");
    assert.equal(window.location.searchParams.get("compareRun"), runToken(session.id));
    assert.equal(tree.root.findAll(n => n.type === "tr" && n.props["aria-selected"] !== undefined).length, 5);
    await click(tree.root.find(n => n.type === "stub" && n.props.title?.includes("不受篩選影響")));
    assert.deepEqual(calls, ["held", "export"]);
  } finally { await act(async () => tree?.unmount()); }
});
