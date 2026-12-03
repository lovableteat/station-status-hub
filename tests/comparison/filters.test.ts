import test from "node:test";
import assert from "node:assert/strict";
import { clearComparisonFilters, filterFindings, filterTrackingRows, readComparisonFilters, readFindings, writeComparisonFilter } from "../../src/components/comparison/filters.ts";

const row = (key: string, severity = "WARN", status = "NEW", page = 1) => ({ key, gid: key, category: "CONN", rule: "PIN_MOVED", severity, status, page, page_title: "Power", refdes: [key], pins: [`${key}.1`], nets: ["P3V3"], title: "接腳移動", detail: "舊版 GND / 新版 P3V3", related: [], dest: key });
const rows = [row("U1"), row("C2", "INFO", "EXISTING", 2), row("R3", "ERROR", "CHANGE")];
const replies = { U1: { disp: "修改", owner: "審查組", target_rev: "PVT", note: "下版修正", filled: "2026-10-12" } };

test("filters actual tracking keys, review disposition and owner together", () => {
  const filters = readComparisonFilters("?compareSearch=p3v3&compareStatus=filled&compareOwner=審查組&compareSeverity=WARN");
  assert.deepEqual(filterTrackingRows(rows, replies, filters).map(row => row.key), ["U1"]);
});

test("unfilled includes absent replies and combines with original revision status", () => {
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareStatus=unfilled&compareSeverity=all")).map(row => row.key), ["C2", "R3"]);
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareStatus=CHANGE&comparePage=1")).map(row => row.key), ["R3"]);
});

test("invalid enum URL values cannot create an invisible condition", () => {
  const filters = readComparisonFilters("?workspace=comparison&compareSeverity=invalid&compareStatus=bogus&comparisonTab=bad");
  assert.equal(filters.severity, "all");
  assert.equal(filters.status, "all");
  assert.equal(filters.tab, "compare");
  assert.equal(filterTrackingRows(rows, replies, filters).length, 3);
});

test("diagram editor deep links retain the tab without changing tracking filters", () => {
  const filters = readComparisonFilters("?workspace=comparison&comparisonTab=diagram&compareSearch=p3v3&compareStatus=filled");
  assert.equal(filters.tab, "diagram");
  assert.equal(filters.query, "p3v3");
  assert.equal(filters.status, "all");
  assert.equal(filters.disposition, "filled");
  assert.deepEqual(filterTrackingRows(rows, replies, filters).map(row => row.key), ["U1"]);
});

test("missing conditions follow each tab; explicit all survives editing, changing tab and clearing", () => {
  const url = new URL("https://paper.test/?workspace=comparison&module=comparison");
  const read = () => readComparisonFilters(url.search);
  assert.deepEqual([read().status, read().severity], ["NEW,CHANGE", "ERROR,WARN"]);
  writeComparisonFilter(url, "query", "U1");
  writeComparisonFilter(url, "tab", "review");
  assert.deepEqual([read().status, read().severity, read().query], ["all", "ERROR,WARN", ""]);
  writeComparisonFilter(url, "tab", "compare");
  assert.equal(read().status, "NEW,CHANGE");
  assert.equal(read().query, "U1");
  clearComparisonFilters(url);
  assert.equal(url.searchParams.get("compareStatus"), "all");
  assert.equal(url.searchParams.get("compareSeverity"), "all");
  assert.equal(url.searchParams.get("module"), "comparison");
  assert.equal(read().query, "");
  assert.deepEqual(filterTrackingRows(rows, replies, read()), rows);
});

test("precise review links include INFO by default and honor each explicitly shared severity or status", () => {
  for (const target of ["compareGroup=paper", "compareKey=C2"]) {
    const search = "?comparisonTab=review&" + target;
    assert.equal(readComparisonFilters(search).severity, "all");
    assert.equal(readComparisonFilters(search).status, "all");
    assert.equal(readComparisonFilters(search + "&compareSeverity=WARN").severity, "WARN");
    assert.equal(readComparisonFilters(search + "&compareStatus=EXISTING").status, "EXISTING");
  }
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareKey=C2")).map(row => row.key), ["C2"]);
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters("?compareKey=C2&compareSeverity=WARN")), []);
});

test("each tab keeps its search through edits and clear, and legacy review searches stay on review", () => {
  const url = new URL("https://paper.test/?workspace=comparison&compareSearch=board");
  const read = () => readComparisonFilters(url.search).query;
  writeComparisonFilter(url, "tab", "review");
  assert.equal(read(), "");
  writeComparisonFilter(url, "query", "reply only");
  assert.equal(url.searchParams.get("compareReviewSearch"), "reply only");
  writeComparisonFilter(url, "tab", "compare");
  assert.equal(read(), "board");
  clearComparisonFilters(url);
  writeComparisonFilter(url, "tab", "review");
  assert.equal(read(), "reply only");

  const old = new URL("https://paper.test/?comparisonTab=review&compareSearch=old+reply");
  assert.equal(readComparisonFilters(old.search).query, "old reply");
  writeComparisonFilter(old, "tab", "compare");
  assert.equal(readComparisonFilters(old.search).query, "");
  writeComparisonFilter(old, "query", "fresh board");
  writeComparisonFilter(old, "tab", "review");
  assert.equal(readComparisonFilters(old.search).query, "old reply");
  clearComparisonFilters(old);
  assert.equal(readComparisonFilters(old.search).query, "");
  writeComparisonFilter(old, "tab", "compare");
  assert.equal(readComparisonFilters(old.search).query, "fresh board");
});

test("legacy status links expose one revision selection and one disposition, including after editing", () => {
  for (const fill of ["unfilled", "filled"]) {
    const url = new URL("https://paper.test/?compareStatus=" + fill + "&compareRevisionStatus=NEW,CHANGE");
    const before = readComparisonFilters(url.search);
    assert.deepEqual([before.tab, before.status, before.disposition], ["review", "NEW,CHANGE", fill]);
    writeComparisonFilter(url, "status", "all");
    assert.equal(url.searchParams.has("compareRevisionStatus"), false);
    assert.equal(readComparisonFilters(url.search).disposition, fill);
    writeComparisonFilter(url, "disposition", "all");
    assert.equal(readComparisonFilters(url.search).disposition, "all");
  }
  const old = readComparisonFilters("?compareStatus=NEW,CHANGE&compareRevisionStatus=CHANGE,EXISTING&compareSearch=R3&compareOwner=unassigned&compareSeverity=ERROR&compareCategory=CONN&comparePage=1&compareRule=PIN_MOVED&compareDisposition=unfilled&compareKey=R3");
  assert.equal(old.status, "CHANGE");
  assert.deepEqual(filterTrackingRows(rows, replies, old), [rows[2]]);
  assert.equal(readComparisonFilters("?compareRevisionStatus=all").status, "all");
  assert.equal(readComparisonFilters("?compareStatus=NEW,CHANGE").status, "NEW,CHANGE");
  assert.equal(readComparisonFilters("?compareStatus=filled&compareDisposition=修改").disposition, "修改");
  const conflict = new URL("https://paper.test/?compareStatus=unfilled&compareDisposition=修改");
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters(conflict.search)), []);
  writeComparisonFilter(conflict, "disposition", "filled");
  assert.deepEqual(filterTrackingRows(rows, replies, readComparisonFilters(conflict.search)), [rows[0]]);
});

test("findings retain engine order and search all refs, pins and the displayed rule name", () => {
  const findings = readFindings(rows.map(r => ({ ...r, id: "F-" + r.key })));
  const defaults = readComparisonFilters("");
  assert.deepEqual(filterFindings(findings, defaults).map(f => f.id), ["F-U1", "F-R3"]);
  for (const query of ["R3.1", "F-R3", "舊版", "接腳調整"]) {
    const selected = filterFindings(findings, { ...defaults, query }, { PIN_MOVED: "接腳調整" });
    assert.ok(selected.some(f => f.id === "F-R3"));
  }
  assert.deepEqual(filterFindings(findings, { ...defaults, page: "2", status: "all", severity: "all" }), [findings[1]]);
  assert.deepEqual(filterFindings(findings, { ...defaults, category: "DRC" }), []);
  assert.deepEqual(filterFindings(findings, { ...defaults, rule: "PART_ADDED" }), []);
});

test("exact group and exact key are independent, clearable and preserve the selected run", () => {
  const url = new URL("https://paper.test/?comparisonTab=review&compareGroup=F-1&compareRun=paper&compareSeverity=all");
  const expanded = rows.map((r, i) => ({ ...r, gid: i === 1 ? "F-10" : "F-1" }));
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), [expanded[0], expanded[2]]);
  writeComparisonFilter(url, "key", "R3");
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), [expanded[2]]);
  writeComparisonFilter(url, "group", "");
  assert.equal(url.searchParams.has("compareGroup"), false);
  assert.equal(url.searchParams.get("compareKey"), "R3");
  clearComparisonFilters(url);
  assert.equal(url.searchParams.get("compareRun"), "paper");
  assert.deepEqual(filterTrackingRows(expanded, {}, readComparisonFilters(url.search)), expanded);
});

test("the link parameter of a saved result is a code that never contains its name", async () => {
  const { runToken } = await import("../../src/components/comparison/filters.ts");
  const id = JSON.stringify(["PAPER BOARD", "EVT", "DVT"]);
  const token = runToken(id);
  assert.match(token, /^r[0-9a-z]{8,16}$/);
  assert.equal(runToken(id), token, "stable for the same result");
  assert.notEqual(runToken(JSON.stringify(["PAPER BOARD", "EVT", "PVT"])), token);
  assert.notEqual(runToken(JSON.stringify(["PAPER BOARE", "EVT", "DVT"])), token);
  for (const part of ["PAPER", "EVT", "DVT"]) assert.ok(!token.toUpperCase().includes(part));
});
