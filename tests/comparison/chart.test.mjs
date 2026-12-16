import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import createPurifier from "dompurify";
import * as zoom from "../../src/components/comparison/diagramZoom.ts";
import { engineReports } from "./fixtures/diagramReports.mjs";

const require = createRequire(import.meta.url);
const qa = createRequire(path.resolve(process.env.AUDIT_QA_DIR || "../qa-tools", "package.json"));
const { JSDOM } = qa("jsdom");
const dom = new JSDOM("<body></body>", { url: "https://paper.test/" });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;

const source = await readFile(new URL("../../src/components/comparison/ComparisonCharts.tsx", import.meta.url), "utf8");
const helperSource = await readFile(new URL("../../src/components/comparison/diagramViews.ts", import.meta.url), "utf8");
const compile = value => ts.transpileModule(value, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const views = { exports: {}, DOMParser: window.DOMParser, TextDecoder, require: () => ({ default: createPurifier(window) }) };
vm.runInNewContext(compile(helperSource), views);
const fromHtml = (name, html) => ({ name, mime: "text/html", bytes: new TextEncoder().encode(html).buffer });
function artifact(name, compact, expanded = "") {
  const svg = id => '<svg width="800" height="400" data-view="' + id + '"><g data-key="converter-1"></g><g data-key="converter&quot;[x]"></g></svg>';
  return fromHtml(name, expanded ? '<label><input id="showint"> 顯示 converter 內部 net (3)</label><div id="v-c">' + svg(compact) + '</div><div id="v-e">' + svg(expanded) + '</div>' : svg(compact));
}

function chartHarness(initial) {
  const opened = [], downloaded = [], scrolled = [], focused = [], edits = [];
  const Button = ({ asChild, children, variant, size, ...attrs }) => asChild ? children : React.createElement("button", attrs, children);
  const context = {
    exports: {}, window,
    require(name) {
      if (name === "react" || name === "react/jsx-runtime") return require(name);
      if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
      if (name === "@/components/ui/button") return { Button };
      if (name === "./diagramZoom") return zoom;
      if (name === "./diagramViews") return views.exports;
      if (name === "./downloads") return { downloadLocal: (...args) => downloaded.push(args) };
      throw new Error(name);
    },
  };
  vm.runInNewContext(compile(source), context);
  const props = { kind: "power", pdfUrl: "/known.pdf", schematicName: "known.pdf", canEdit: true, onEdit: kind => edits.push(kind), ...initial };
  const el = document.createElement("div");
  document.body.append(el);
  let root = createRoot(el);
  const render = () => flushSync(() => root.render(React.createElement(context.exports.ComparisonCharts, props)));
  const reload = () => { flushSync(() => root.unmount()); root = createRoot(el); render(); };
  const close = () => { flushSync(() => root.unmount()); el.remove(); };
  const button = (label, region = el) => Array.from(region.querySelectorAll("button")).find(b => (b.getAttribute("aria-label") || b.textContent) === label);
  const click = control => flushSync(() => control.click());
  const dispatch = (type, node, key) => {
    el.querySelector("svg").append(node);
    const event = key ? new window.KeyboardEvent(type, { bubbles: true, cancelable: true, key }) : new window.MouseEvent(type, { bubbles: true, cancelable: true });
    flushSync(() => node.dispatchEvent(event));
    return event;
  };
  window.open = (...args) => opened.push(args);
  window.SVGElement.prototype.scrollIntoView = function () { scrolled.push(this.getAttribute("data-key")); };
  window.SVGElement.prototype.focus = function () { focused.push(this.getAttribute("data-key")); };
  render();
  return { el, render, reload, close, button, click, dispatch, props, opened, downloaded, scrolled, focused, edits,
    html: () => el.querySelector("svg")?.getAttribute("data-view") };
}

test("legacy single-SVG reports remain visible without controls for unavailable views", () => {
  const h = chartHarness({ artifact: artifact("legacy.html", "legacy-svg") });
  assert.equal(h.html(), "legacy-svg");
  assert.doesNotMatch(h.el.textContent, /顯示 converter 內部 net|簡圖/);
  h.close();
});

function internalNode(key) {
  const link = document.createElementNS("http://www.w3.org/2000/svg", "a");
  link.setAttribute("data-pdf-page", "7");
  const text = document.createElementNS(link.namespaceURI, "text");
  text.setAttribute("data-diagram-internal", "true");
  text.setAttribute("data-key", key);
  link.append(text);
  return link;
}

test("power diagrams toggle the expanded SVG and internal-net links expand and locate without opening their PDF parent", () => {
  for (const [type, key] of [["click"], ["keydown", "Enter"], ["keydown", " "]]) {
    const h = chartHarness({ artifact: artifact("power.html", "compact-svg", "expanded-svg") });
    assert.equal(h.html(), "compact-svg");
    const link = internalNode('converter"[x]');
    h.el.querySelector("svg").append(link);
    const event = key ? new window.KeyboardEvent(type, { key, cancelable: true, bubbles: true }) : new window.MouseEvent(type, { cancelable: true, bubbles: true });
    flushSync(() => link.firstChild.dispatchEvent(event));
    assert.equal(event.defaultPrevented, true);
    assert.equal(h.html(), "expanded-svg");
    const toggle = h.button("顯示 converter 內部 net（3）");
    assert.equal(toggle.getAttribute("aria-pressed"), "true");
    assert.deepEqual(h.scrolled, ['converter"[x]']);
    assert.deepEqual(h.focused, ['converter"[x]']);
    assert.equal(h.el.querySelector("g[data-diagram-located]").getAttribute("data-key"), 'converter"[x]');
    assert.deepEqual(h.opened, []);
    h.click(toggle);
    assert.equal(h.html(), "compact-svg");
    h.close();
  }
});

test("I2C switches between detail and block, scopes downloads and editing, and handles every missing-artifact combination", () => {
  const detail = artifact("detail.html", "detailed-svg"), block = artifact("block.html", "simple-svg");
  const h = chartHarness({ kind: "i2c", artifact: detail, blockArtifact: block, drawioArtifact: artifact("simple.drawio", "") });
  const regions = () => [...h.el.querySelectorAll("section")];
  const ids = () => [...h.el.querySelectorAll("svg")].map(node => node.getAttribute("data-view"));
  assert.deepEqual(ids(), ["detailed-svg", "simple-svg"]);
  assert.deepEqual(regions().map(panel => panel.hidden), [false, true]);
  h.click(h.button("陽春版", regions()[0]));
  assert.deepEqual(regions().map(panel => panel.hidden), [true, false]);
  h.click(h.button("詳細圖", regions()[1]));
  assert.deepEqual(regions().map(panel => panel.hidden), [false, true]);
  assert.deepEqual(regions().map(r => r.getAttribute("aria-label")), ["I²C Map", "I²C map 陽春版"]);
  for (const region of regions()) h.click(h.button("下載 HTML", region));
  assert.equal(h.button("編輯此圖", regions()[0]), undefined);
  h.click(h.button("編輯此圖", regions()[1]));
  assert.equal(h.button("下載 DRAWIO", regions()[0]), undefined);
  h.click(h.button("下載 DRAWIO", regions()[1]));
  assert.deepEqual(h.downloaded.map(args => args[1]), ["detail.html", "block.html", "simple.drawio"]);
  assert.deepEqual(h.edits, ["i2c"]);
  h.props.artifact = artifact("detail.html", "new-detailed-svg"); h.render();
  assert.deepEqual(ids(), ["new-detailed-svg", "simple-svg"]);
  h.props.blockArtifact = undefined; h.render();
  assert.deepEqual(ids(), ["new-detailed-svg"]);
  assert.match(regions()[1].textContent, /這份結果沒有可開啟的陽春版。/);
  assert.equal(h.button("下載 DRAWIO"), undefined);
  h.props.artifact = fromHtml("empty.html", "<body data-autocheck-no-i2c='1'><h3>新假板</h3><p>沒有 I2C map 可以畫。</p><p>這塊板沒有 bus。</p></body>");
  h.props.sourceLabel = "來源資料夾：Paper/Next";
  h.props.blockArtifact = block; h.render();
  assert.deepEqual(ids(), []);
  assert.match(regions()[0].textContent, /來源資料夾：Paper\/Next.*沒有 I2C map 可以畫。/);
  assert.match(regions()[1].textContent, /這次沒有 I2C map，所以也沒有陽春版。/);
  assert.equal(h.button("下載 DRAWIO"), undefined);
  h.props.artifact = undefined; h.props.blockArtifact = block; h.render();
  assert.deepEqual(ids(), ["simple-svg"]);
  assert.match(regions()[0].textContent, /沒有 I²C 詳細圖/);
  assert.ok(h.button("下載 DRAWIO", regions()[1]));
  h.props.blockArtifact = undefined; h.render();
  assert.deepEqual(ids(), []);
  assert.equal(h.el.querySelectorAll(".comparison-diagram-tools").length, 0);
  assert.match(h.el.textContent, /沒有 I²C 詳細圖/);
  h.close();
});

test("a different power report starts compact and does not inherit a previous report's focus target", () => {
  const h = chartHarness({ artifact: artifact("power.html", "first-compact", "first-expanded") });
  h.dispatch("click", internalNode("converter-1").firstChild);
  assert.equal(h.scrolled.length, 1);
  h.props.artifact = artifact("power.html", "new-compact", "new-expanded");
  h.render();
  assert.equal(h.html(), "new-compact");
  h.click(h.button("顯示 converter 內部 net（3）"));
  assert.equal(h.html(), "new-expanded");
  assert.equal(h.scrolled.length, 1, "manual toggle must not scroll to a stale report's converter");
  h.close();
});

test("diagram keyboard navigation opens only bounded integer pages of the known local PDF", () => {
  const h = chartHarness({ artifact: artifact("power.html", "svg") });
  const target = page => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", "a");
    if (page !== null) node.setAttribute("data-pdf-page", page);
    return node;
  };
  for (const page of [null, "", "0", "-1", "1.5", "9007199254740992", "Infinity", "javascript:alert(1)"]) h.dispatch("click", target(page));
  assert.equal(h.opened.length, 0);
  for (const key of ["Enter", " "]) assert.equal(h.dispatch("keydown", target("2"), key).defaultPrevented, true);
  assert.deepEqual(h.opened, [["/known.pdf#page=2", "_blank", "noopener,noreferrer"], ["/known.pdf#page=2", "_blank", "noopener,noreferrer"]]);
  assert.equal(h.dispatch("keydown", target("2"), "Escape").defaultPrevented, false);
  assert.equal(h.opened.length, 2);
  h.dispatch("click", target("10001"));
  assert.equal(h.opened.at(-1)[0], "/known.pdf#page=10001");
  h.close();
});

class SvgNode {
  constructor(tag, attributes = {}) { this.tag = tag; this.attributes = { ...attributes }; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}
class SvgFixture extends SvgNode {
  constructor(id, children = []) { super("svg"); this.id = id; this.children = children; }
  querySelectorAll(selector) {
    if (selector === "*") return this.children;
    if (selector === "a") return this.children.filter(node => node.tag === "a");
    if (selector === ".intl[data-key]") return this.children.filter(node => node.attributes.class === "intl" && node.getAttribute("data-key") !== null);
    assert.fail(`unexpected SVG selector: ${selector}`);
  }
  get outerHTML() { return JSON.stringify({ id: this.id, children: this.children.map(node => node.attributes) }); }
}
function extractionHarness({ compact, expanded, legacy } = {}) {
  const sanitized = [], selectors = [];
  const context = {
    exports: {}, TextDecoder,
    DOMParser: class {
      parseFromString(_html, type) {
        assert.equal(type, "text/html");
        return { querySelectorAll: () => [], querySelector(selector) {
          selectors.push(selector);
          return selector === "#v-c svg" ? compact : selector === "#v-e svg" ? expanded : selector === "svg" ? legacy : null;
        } };
      }
    },
    require(name) {
      assert.equal(name, "dompurify");
      return { default: { sanitize(html, options) { sanitized.push({ html, options }); return `sanitized-${JSON.parse(html).id}`; } } };
    },
  };
  vm.runInNewContext(compile(helperSource), context);
  return { extract: context.exports.readDiagramViews, sanitized, selectors };
}

test("new report extraction sanitizes each SVG independently and converts only exact known PDF links and internal controls", () => {
  const valid = new SvgNode("a", { href: "known.pdf#page=2" });
  const external = new SvgNode("a", { href: "https://example.test/known.pdf#page=3", "data-pdf-page": "999" });
  const prefixOnly = new SvgNode("a", { href: "known.pdf.evil#page=4" });
  const invalidPage = new SvgNode("a", { href: "known.pdf#page=9007199254740992" });
  const internal = new SvgNode("text", { class: "intl", "data-key": "converter-1" });
  const forged = new SvgNode("text", { "data-diagram-internal": "true", "data-pdf-page": "1" });
  const compact = new SvgFixture("compact", [valid, external, prefixOnly, invalidPage, internal, forged]);
  compact.setAttribute("data-pdf-page", "888");
  compact.setAttribute("data-diagram-internal", "true");
  const expanded = new SvgFixture("expanded");
  const harness = extractionHarness({ compact, expanded });
  const result = harness.extract(artifact("power.html", ""), "known.pdf", "power");
  assert.equal(result.compact, "sanitized-compact");
  assert.equal(result.expanded, "sanitized-expanded");
  assert.equal(valid.getAttribute("data-pdf-page"), "2");
  for (const name of ["tabindex", "role", "aria-label"]) assert.ok(valid.getAttribute(name));
  for (const node of [external, prefixOnly, invalidPage, forged]) assert.equal(node.getAttribute("data-pdf-page"), null);
  assert.equal(forged.getAttribute("data-diagram-internal"), null);
  assert.equal(compact.getAttribute("data-pdf-page"), null);
  assert.equal(compact.getAttribute("data-diagram-internal"), null);
  assert.equal(internal.getAttribute("role"), "button");
  assert.equal(internal.getAttribute("tabindex"), "0");
  assert.equal(internal.getAttribute("data-diagram-internal"), "true");
  assert.equal(harness.sanitized.length, 2);
  for (const { options } of harness.sanitized) {
    assert.deepEqual(Array.from(options.FORBID_TAGS), ["foreignObject", "style", "script"]);
    assert.deepEqual(Array.from(options.FORBID_ATTR), ["href", "xlink:href"]);
    assert.equal(options.USE_PROFILES.svg, true);
    assert.equal(options.USE_PROFILES.svgFilters, true);
  }
});

test("old report extraction falls back to one SVG and does not invent an expanded view", () => {
  const legacy = new SvgFixture("legacy", [new SvgNode("text", { class: "intl", "data-key": "converter-1" })]);
  const harness = extractionHarness({ legacy });
  const result = harness.extract(artifact("legacy.html", ""), undefined, "power");
  assert.equal(result.compact, "sanitized-legacy");
  assert.equal(result.expanded, "");
  assert.equal(legacy.children[0].getAttribute("data-diagram-internal"), null);
  assert.equal(harness.sanitized.length, 1);
});

test("special characters in a local schematic filename still select its exact PDF page", () => {
  const name = "A&1_B#2%20.pdf";
  const literal = new SvgNode("a", { href: name + "#page=2" }); // previously saved report
  const encoded = new SvgNode("a", { href: "A&1_B%232%2520.pdf#page=3" });
  const other = new SvgNode("a", { href: "A&1_B%232%20.pdf#page=3" });
  const harness = extractionHarness({ compact: new SvgFixture("compact", [literal, encoded, other]) });
  harness.extract(artifact("power.html", ""), name);
  assert.deepEqual([literal, encoded, other].map(node => node.getAttribute("data-pdf-page")), ["2", "3", null]);
});

test("zoom sequences, limits and fit width follow the desktop formula", () => {
  let value = 1;
  for (const expected of [1.25, 1.5625, 1.953125, 2.44140625, 3.0517578125, 3.814697265625, 4, 4]) {
    value = zoom.stepZoom(value, true);
    assert.equal(value, expected);
  }
  value = 1;
  for (const expected of [.8, .64, .512, .4096, .32768, .262144, .2097152, .2, .2]) {
    value = zoom.stepZoom(value, false);
    assert.ok(Math.abs(value - expected) < 1e-12);
  }
  assert.equal(zoom.fitDiagramWidth(808, 1000), .8);
  assert.equal(zoom.fitDiagramWidth(1358, 1000), 1.35);
  assert.equal(zoom.fitDiagramWidth(4, 800), .2);
  assert.equal(zoom.fitDiagramWidth(2000, 300), 1.5);
});

test("fit measures the current compact or expanded SVG at its original size and scales both dimensions", () => {
  window.localStorage.clear();
  const html = '<label><input id="showint"> 顯示 converter 內部 net (1)</label>' +
    '<div id="v-c"><svg width="800" height="400"></svg></div>' +
    '<div id="v-e"><svg width="1000" height="800"></svg></div>';
  const h = chartHarness({ artifact: fromHtml("paper.html", html) });
  Object.defineProperty(h.el.querySelector(".comparison-diagram-scroll"), "clientWidth", { value: 408 });
  const size = () => {
    const svg = h.el.querySelector("svg");
    return [svg.getAttribute("width"), svg.getAttribute("height"), svg.getAttribute("viewBox")];
  };
  h.click(h.button("放大圖表"));
  h.click(h.button("符合寬度"));
  assert.deepEqual(size(), ["400", "200", "0 0 800 400"]);
  h.click(h.button("顯示 converter 內部 net（1）"));
  assert.deepEqual(size(), ["500", "400", "0 0 1000 800"]);
  h.click(h.button("符合寬度"));
  assert.deepEqual(size(), ["400", "320", "0 0 1000 800"]);
  h.click(h.button("100%"));
  assert.deepEqual(size(), ["1000", "800", "0 0 1000 800"]);
  h.close();
});

test("three diagrams remember distinct zooms after reload and cancel only Ctrl-wheel inside the drawing", () => {
  window.localStorage.clear();
  const h = chartHarness({ artifact: artifact("power.html", "power") });
  const percentages = () => [...h.el.querySelectorAll('[aria-label="目前倍率"]')].map(n => n.textContent);
  h.click(h.button("放大圖表"));
  assert.deepEqual(percentages(), ["125%"]);
  h.props.kind = "i2c"; h.props.artifact = artifact("detail.html", "detail"); h.props.blockArtifact = artifact("block.html", "block"); h.render();
  const [detail, block] = h.el.querySelectorAll("section");
  h.click(h.button("縮小圖表", detail));
  const wheel = (target, ctrlKey, deltaY, deltaX = 0) => {
    const event = new window.WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey, deltaY, deltaX });
    flushSync(() => target.dispatchEvent(event));
    return event.defaultPrevented;
  };
  assert.equal(wheel(block.querySelector("svg"), true, -120), true);
  assert.deepEqual(percentages(), ["80%", "110%"]);
  assert.equal(wheel(block.querySelector("h2"), true, -1), false);
  assert.equal(wheel(block.querySelector("svg"), false, -1), false);
  assert.deepEqual(percentages(), ["80%", "110%"]);
  assert.equal(wheel(block.querySelector("svg"), true, 1), true);
  assert.deepEqual(percentages(), ["80%", "100%"]);
  assert.equal(wheel(block.querySelector("svg"), true, 0, 80), true);
  assert.deepEqual(percentages(), ["80%", "91%"]);
  h.click(h.button("100%", block));
  wheel(block.querySelector("svg"), true, -1);
  h.reload();
  assert.deepEqual(percentages(), ["80%", "110%"]);
  h.props.kind = "power"; h.render(); h.reload();
  assert.deepEqual(percentages(), ["125%"]);
  h.click(h.button("100%"));
  assert.deepEqual(percentages(), ["100%"]);
  h.close();
});

test("storage failures and invalid saved zooms still leave a usable chart", () => {
  for (const broken of ["NaN", "Infinity", "-1", ""]) {
    window.localStorage.setItem("autocheck_pt_zoom", broken);
    assert.equal(zoom.readDiagramZoom("power"), 1);
  }
  const desc = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("storage blocked"); } });
  try {
    const h = chartHarness({ artifact: artifact("power.html", "power") });
    assert.equal(h.el.querySelector('[aria-label="目前倍率"]').textContent, "100%");
    h.click(h.button("放大圖表"));
    assert.equal(h.el.querySelector('[aria-label="目前倍率"]').textContent, "125%");
    h.close();
  } finally { Object.defineProperty(window, "localStorage", desc); }
});

test("only sanitized SVG and plain guide text reach the DOM", () => {
  const html = '<p onclick="PAPER_HANDLER">讀取<b>紙板</b><script>PAPER_SCRIPT</script></p>' +
    '<div><span class="lg" onclick="PAPER_HANDLER"><i>標記</i></span></div>' +
    '<p class="warn"><a href="#paper" onmouseover="PAPER_HANDLER">紙板條件</a></p>' +
    '<div id="v-c"><svg width="400" height="200" onload="PAPER_HANDLER"><g onclick="PAPER_HANDLER"><text>紙板電壓</text>' +
    '<script>PAPER_SCRIPT</script><foreignObject><button>未授權控制項</button></foreignObject></g></svg></div>';
  const h = chartHarness({ artifact: fromHtml("paper.html", html), pdfUrl: undefined });
  assert.deepEqual([...h.el.querySelectorAll(".comparison-report-hints p, .comparison-report-hints li")].map(n => n.textContent), ["讀取紙板", "標記"]);
  assert.equal(h.el.querySelector(".comparison-notice").textContent, "紙板條件");
  assert.equal(h.el.querySelectorAll("details p *, details li *, .comparison-notice *, script, iframe, foreignObject, [onclick], [onload], [onmouseover]").length, 0);
  assert.equal(h.el.querySelector("svg text").textContent, "紙板電壓");
  assert.doesNotMatch(h.el.innerHTML, /PAPER_SCRIPT|PAPER_HANDLER|未授權控制項/);
  h.close();
});

test("real engine reports retain every legend and paragraph in its own panel, with conditions above the SVG", { skip: !process.env.AUTOCHECK_PYTHON }, () => {
  const reports = engineReports();
  for (const [name, report] of Object.entries(reports)) {
    const h = chartHarness({ artifact: fromHtml("power.html", report.ptree_html) });
    const verify = (panel, html, declared) => {
      const source = new window.DOMParser().parseFromString(html, "text/html");
      const guide = panel.querySelector("details"), drawing = panel.querySelector(".comparison-diagram-scroll"), tools = panel.querySelector('[role="group"]');
      assert.equal(guide.open, false);
      guide.querySelector("summary").click();
      assert.equal(guide.open, true);
      assert.equal(guide.querySelector("summary").textContent, "圖例與讀圖說明");
      assert.equal(panel.querySelector("h2").textContent, panel.getAttribute("aria-label"));
      assert.equal(panel.querySelector(".comparison-diagram-subtitle").textContent, source.querySelector("h1").textContent);
      assert.ok(guide.compareDocumentPosition(tools) & window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.ok(tools.compareDocumentPosition(drawing) & window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.deepEqual([...guide.querySelectorAll("li")].map(n => n.textContent), [...source.querySelectorAll(".lg")].map(n => n.textContent));
      for (const [index, p] of [...source.querySelectorAll("body > p")].entries()) {
        const expected = p.textContent.trim();
        if (p.matches(".warn") || declared && index === 1) {
          const note = [...panel.querySelectorAll(".comparison-notice")].find(n => n.textContent === expected);
          assert.ok(note, expected);
          assert.ok(guide.compareDocumentPosition(note) & window.Node.DOCUMENT_POSITION_FOLLOWING);
          assert.ok(note.compareDocumentPosition(tools) & window.Node.DOCUMENT_POSITION_FOLLOWING);
        } else if (declared && expected.includes("單板圖")) {
          const single = "單板圖 (沒有比對對象，不標新增 / 變更)";
          assert.equal(panel.textContent.split(single).length - 1, 1);
          assert.ok([...guide.querySelectorAll("p")].some(n => n.textContent === expected.replace(single + "；", "")));
        } else assert.ok([...guide.querySelectorAll("p")].some(n => n.textContent === expected), expected);
      }
    };
    verify(h.el.querySelector("section"), report.ptree_html, false);
    const toggle = h.button("顯示 converter 內部 net（3）");
    if (name === "compare") {
      assert.ok(toggle);
      assert.deepEqual([...h.el.querySelectorAll("svg .intl")].map(n => n.textContent).sort(), ["內部 net ×1  (點開)", "內部 net ×2  (點開)"]);
      h.click(toggle);
      assert.ok(h.el.querySelector("svg").textContent.includes("BIAS2"));
    } else assert.doesNotMatch(h.el.querySelector('[role="group"]').textContent, /內部 net/);
    assert.match(h.el.querySelector(".comparison-notice").textContent, name === "compare" ? /紙板甲 的 power tree 沒有算出來/ : /單板圖 \(沒有比對對象\)/);
    assert.match(h.el.textContent, /Excel 追蹤表的「Power tree 圖」分頁/);
    h.props.kind = "i2c"; h.props.artifact = fromHtml("detail.html", report.i2c_html); h.props.blockArtifact = fromHtml("block.html", report.i2c_block_html); h.render();
    const [detail, block] = h.el.querySelectorAll("section");
    verify(detail, report.i2c_html, true); verify(block, report.i2c_block_html, false);
    assert.match(detail.textContent, /測試狀態，規則全部 INFO/);
    assert.match(detail.textContent, /「I2C map」分頁，內含逐列對照/);
    const conditions = [...detail.querySelectorAll(".comparison-notice")].map(n => n.textContent).join(" ");
    assert.match(conditions, name === "compare" ? /paper-declared.csv，2 列不符/ : /單板圖.*沒有比對對象.*只顯示 netlist 推出的 map/);
    h.close();
  }
});

test("the three chart files link U1 to its physical page in each revision's annotated PDF", { skip: !process.env.AUTOCHECK_PYTHON }, () => {
  for (const available of ["ab", "a", "b", ""]) {
    const { artifacts, pages, power, i2c } = engineReports(available);
    const files = new Map(artifacts.map(file => [file.key, file]));
    for (const side of ["a", "b"]) {
      const suffix = side === "a" ? "_a" : "";
      const pdf = files.get("schematic" + suffix);
      assert.equal(Boolean(pdf), available.includes(side));
      for (const chart of ["ptree_html", "i2c_html", "i2c_block_html"]) {
        const html = Buffer.from(files.get(chart + suffix).base64, "base64").toString("utf8");
        const doc = new window.DOMParser().parseFromString(html, "text/html");
        const nodes = [...doc.querySelectorAll("#v-c svg a")].filter(anchor => /\bU1\b/.test(anchor.textContent));
        if (pdf) {
          assert.equal(nodes.length, 1, side + " " + chart);
          assert.equal(nodes[0].getAttribute("href"), pdf.name + "#page=" + pages[side]);
          if (side === "a" && available === "ab") {
            const index = files.get("annotations_a");
            const legacy = views.exports.legacyDiagramPages({ bytes: Buffer.from(index.base64, "base64") }, power, i2c);
            for (const anchor of doc.querySelectorAll("svg a")) anchor.replaceWith(...anchor.childNodes);
            const saved = fromHtml("legacy.html", doc.documentElement.outerHTML);
            const original = Buffer.from(saved.bytes).toString("base64");
            const kind = { ptree_html: "power", i2c_html: "i2c", i2c_block_html: "i2c-block" }[chart];
            const shown = views.exports.readDiagramViews(saved, pdf.name, kind, legacy);
            const previous = new window.DOMParser().parseFromString(shown.compact, "text/html");
            const restored = [...previous.querySelectorAll("[data-pdf-page]")].filter(node => /\bU1\b/.test(node.textContent));
            assert.equal(restored.length, 1, "saved A " + kind);
            assert.equal(restored[0].getAttribute("data-pdf-page"), String(pages.a));
            assert.equal(Buffer.from(saved.bytes).toString("base64"), original);
          }
        } else assert.equal(doc.querySelectorAll("svg a").length, 0);
      }
    }
  }
});
