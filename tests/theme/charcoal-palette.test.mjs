import assert from "node:assert/strict";
import test from "node:test";
import postcss from "postcss";

import charcoalPalette, { recolorCssValue } from "../../scripts/postcss-charcoal-palette.mjs";
import { readFile } from 'node:fs/promises';

test('selected AI model retains its authored accent after the charcoal palette pass',async()=>{
  const source=await readFile(new URL('../../src/index.css',import.meta.url),'utf8');
  const css=source.match(/\.ai-selected-model\s*\{[^}]+\}/)?.[0];
  assert.ok(css);
  const authored=postcss.parse(css).first;
  const compiled=(await postcss([charcoalPalette()]).process(css,{from:undefined})).root.first;
  for(const prop of ['background','color','border-color'])assert.equal(compiled.nodes.find(node=>node.prop===prop).value,authored.nodes.find(node=>node.prop===prop).value);
});

test("generated utility colors keep their opacity while changing to the charcoal palette", () => {
  assert.equal(
    recolorCssValue("rgb(37 99 235 / var(--tw-bg-opacity))", "background-color"),
    "rgb(79 196 179 / var(--tw-bg-opacity))",
  );
  assert.equal(recolorCssValue("#2a526f", "border-color"), "#3a3941");
  assert.equal(recolorCssValue("hsl(var(--primary) / 0.2)", "background"), "hsl(var(--primary) / 0.2)");
});

test("a declaration is recolored once and pale interface text stays neutral", async () => {
  const result = await postcss([charcoalPalette()]).process(
    `.admin-workspace { --admin-accent-blue: #4f8cff; color: #e8f3fb; }`,
    { from: undefined },
  );
  assert.match(result.css, /--admin-accent-blue: #62cbbb/);
  assert.match(result.css, /color: #f2f2ef/);
  assert.doesNotMatch(result.css, /#c99b5e/);
});

test("hover, open dialog, and mobile rules receive the same palette without changing print output", async () => {
  const css = `
    .button:hover { background: #2563eb; }
    [data-state="open"].dialog { background-color: rgb(7 21 34 / 95%); border-color: #2a526f; }
    @media (max-width: 640px) { .dock[aria-current="page"] { background: #4f8cff; } }
    @media print { .report { background: #ffffff; color: #2563eb; } }
  `;
  const result = await postcss([charcoalPalette()]).process(css, { from: undefined });
  assert.match(result.css, /\.button:hover \{ background: #/);
  assert.doesNotMatch(result.css.split("@media print")[0], /#2563eb|#4f8cff|#2a526f/);
  assert.match(result.css, /@media print \{ \.report \{ background: #ffffff; color: #2563eb; \} \}/);
});

test("warning and error retain distinct semantic colors", () => {
  const warning = recolorCssValue("#fbbf24", "background-color");
  const error = recolorCssValue("#fb7185", "background-color");
  const accent = recolorCssValue("#3b82f6", "background-color");
  assert.notEqual(warning, error);
  assert.notEqual(warning, accent);
  assert.notEqual(error, accent);
  assert.equal(recolorCssValue("#f78ea0", "color"), "#e9aab0");
});

test("AI marks on the schematic keep their exact colours; the rest of 線路修改 still takes the palette (2026-11-24)", async () => {
  const marks = await readFile(new URL("../../src/components/circuit-changes/circuitPdfMarks.css", import.meta.url), "utf8");
  const kept = await postcss([charcoalPalette()]).process(marks, { from: "src/components/circuit-changes/circuitPdfMarks.css" });
  assert.equal(kept.css, marks);
  // 2026-12-02: the marks take the colours of 線路比對檢查規範. Since 2026-12-04 red is only what must be fixed (owner:
  // 「如果是必修的幫我用紅色框，如果只是參考的或者不確定的那你就保持灰色就好」): 必須馬上修正 and whatever was judged 有問題 are red,
  // every other level keeps the grey default; a page with nothing listed is green, one with only reference items is not.
  assert.match(marks, /\.circuit-pdf-ai-mark \{ --mark: #64748b;/);
  assert.doesNotMatch(marks, /\.circuit-pdf-ai-mark \{ --mark: #e11d48;/);
  assert.doesNotMatch(marks, /#c2410c|#9333ea/, "no orange or purple level colours are left");
  assert.match(marks, /\[data-outcome="identical"\], \.circuit-pdf-ai-batch-pages \[data-outcome="clean"\] \{ box-shadow: inset 4px 0 0 #16a34a; \}/);
  assert.doesNotMatch(marks, /\[data-outcome="common"\][^{}]*\{[^}]*#16a34a/);
  assert.match(marks, /\.circuit-pdf-ai-mark\[data-severity="critical"\] \{ --mark: #e11d48;/);
  assert.match(marks, /\.circuit-pdf-ai-mark\[data-fix\] \{ --mark: #e11d48;/);
  assert.doesNotMatch(marks, /\[data-confirmed\]/, "a judged answer alone gives no colour; data-fix does");
  // Recoloured, the severity colours would become the site's own palette and no longer tell the levels apart.
  const recoloured = await postcss([charcoalPalette()]).process(marks, { from: "src/components/circuit-changes/circuitPdf.css" });
  assert.doesNotMatch(recoloured.css, /--mark: #e11d48;/);
  for (const name of ["circuitPdf.css", "circuitPdfAiReview.css"]) {
    const css = await readFile(new URL(`../../src/components/circuit-changes/${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(css, /--mark:/, `${name}: mark colours live in circuitPdfMarks.css only`);
  }
});

test("diagram editor preserves its requested Apple palette without changing the surrounding site", async () => {
  const css = `.comparison-diagram-editor { background: #f5f5f7; color: #1d1d1f; --diagram-accent: #0071e3; }`;
  const editor = await postcss([charcoalPalette()]).process(css, { from: "src/components/comparison/diagramEditor.css" });
  assert.equal(editor.css, css);
  const surrounding = await postcss([charcoalPalette()]).process(css, { from: "src/index.css" });
  assert.notEqual(surrounding.css, css);
});

test("all Maintenance Center tabs use the platform surfaces after compilation", async () => {
  const from = new URL("../../src/components/maintenance/maintenancePalette.css", import.meta.url);
  const css = await readFile(from, "utf8");
  const compiled = await postcss([charcoalPalette()]).process(css, { from: from.pathname });
  assert.equal(compiled.css, css);
  assert.match(compiled.css, /--mf-panel: hsl\(var\(--card\)\)/);
  assert.match(compiled.css, /background-color: hsl\(var\(--background\)\)/);
  assert.match(compiled.css, /--mf-teal: hsl\(var\(--primary\)\)/);
  assert.match(compiled.css, /--sidebar-accent-foreground: var\(--primary\)/);
  assert.doesNotMatch(css.replace(/\/\*[^]*?\*\//g, ""), /data-module=|data-mobile-maintenance-module=/, "no rule may depend on which tab is open");
  const index = await readFile(new URL("../../src/pages/Index.tsx", import.meta.url), "utf8");
  assert.match(index, /import "@\/components\/maintenance\/maintenancePalette\.css";/, "loaded with the shell, whatever tab opens first");
  // Legacy tools and their portalled dialogs still use arbitrary color utilities.
  const tools = (await Promise.all(["ToolsManagement", "CodeStorageManager", "CommandLibrary", "FileUploadDialog"]
    .map((name) => readFile(new URL(`../../src/components/tools/${name}.tsx`, import.meta.url), "utf8")))).join("\n");
  const navy = [...new Set(tools.match(/(?:hover:)?(?:bg|border)-\[#(?:0[0-9a-f]|1[0-2]|2[0-9a-f]|3[0-9a-f])[0-9a-f]{4}\](?!\/)/gi) ?? [])]
    .filter((utility) => !/#(?:38d7ff|3c4c45)/i.test(utility));
  const escape = (utility) => `.${utility.replace(/[:[\]#]/g, (char) => `\\${char}`)}`;
  for (const utility of navy) assert.ok(css.includes(escape(utility)), `${utility} is mapped to the palette`);
  assert.ok(navy.length >= 15, `found the tools tab's navy utilities (${navy.length})`);
  for (const name of ["CodeStorageManager", "CommandLibrary", "FileUploadDialog"]) {
    const source = await readFile(new URL(`../../src/components/tools/${name}.tsx`, import.meta.url), "utf8");
    assert.match(source, /<DialogContent[^>]*className="[^"]*\bmf-tool-dialog\b/, `${name}: its dialog takes the palette`);
  }
  const fault = await readFile(new URL("../../src/components/maintenance/maintenanceFaultLayout.css", import.meta.url), "utf8");
  assert.doesNotMatch(fault, /--mf-panel:|\.maintenance-shell:has/, "the fault tab no longer has a palette of its own");
});

test("maintenance faults and statistics use shared surfaces with distinct status colors", async () => {
  const fault = new URL("../../src/components/maintenance/maintenanceFaultLayout.css", import.meta.url);
  const stats = new URL("../../src/components/maintenance/maintenanceOverviewLayout.css", import.meta.url);
  const [faultCss, statsCss] = await Promise.all([fault, stats].map(async (from) =>
    (await postcss([charcoalPalette()]).process(await readFile(from, "utf8"), { from: from.pathname })).css
  ));
  assert.match(faultCss, /\.mf-page-head\s*\{[^}]*background: var\(--mf-panel\)/);
  assert.match(faultCss, /\.mf-list-heading\s*\{[^}]*background: var\(--mf-input\)/);
  assert.match(faultCss, /\.mf-fault-unresolved\[data-open="true"\]\s*\{ color: hsl\(var\(--danger\)\)/);
  assert.match(statsCss, /\[data-tone="open"\] strong\s*\{ color: hsl\(var\(--danger\)\)/);
  assert.match(statsCss, /\[data-tone="closed"\] strong\s*\{ color: var\(--mf-teal\)/);
});

test("solid action and destructive fills keep readable text across hover states", async () => {
  const result = await postcss([charcoalPalette()]).process(`
    .bg-blue-600 { background-color: #2563eb; }
    .bg-rose-500 { background-color: #fb7185; }
    .hover\\:bg-rose-400:hover { background-color: #fb7185; }
    .bg-rose-500\\/20 { background-color: rgb(251 113 133 / .2); }
    .text-white { color: #fff; }
  `, { from: undefined });
  assert.match(result.css, /\.bg-blue-600\[class\] \{ color: hsl\(var\(--primary-foreground\)\); \}/);
  assert.match(result.css, /\.bg-rose-500\[class\] \{ color: hsl\(var\(--primary-foreground\)\); \}/);
  assert.match(result.css, /\.hover\\:bg-rose-400:hover\[class\] \{ color: hsl\(var\(--primary-foreground\)\); \}/);
  assert.doesNotMatch(result.css, /\.bg-rose-500\\\/20\[class\]/);
});

test("Power Tree and I²C legend samples keep the engine diagrams' own colours after the palette pass (2026-12-04)", async () => {
  const from = new URL("../../src/components/comparison/comparisonLegend.css", import.meta.url);
  const legend = await readFile(from, "utf8");
  const compiled = await postcss([charcoalPalette()]).process(legend, { from: from.pathname });
  assert.equal(compiled.css, legend);
  const engine = async name => readFile(new URL(`../../public/comparison/engine/autocheck/report/${name}`, import.meta.url), "utf8");
  const power = await engine("power_tree_diagram.py");
  const i2c = await engine("i2c_block_diagram.py");
  const fill = key => power.match(new RegExp(`"${key}": "(#[0-9A-F]{6})"`))[1].toLowerCase();
  const constant = (source, pattern) => source.match(pattern)[1].toLowerCase();
  const sample = selector => {
    const rule = postcss.parse(legend).nodes.find(node => node.type === "rule" && node.selector === selector);
    assert.ok(rule, selector);
    return Object.fromEntries(rule.nodes.map(node => [node.prop, node.value.toLowerCase()]));
  };
  assert.equal(sample(".comparison-legend-sample.added").background, fill("new"));
  assert.equal(sample(".comparison-legend-sample.changed").background, fill("changed"));
  assert.equal(sample(".comparison-legend-sample.removed").background, fill("removed"));
  assert.notEqual(fill("changed"), fill("removed"));
  assert.equal(sample(".comparison-legend-sample.orphan").background, fill("orphan"));
  assert.equal(sample(".comparison-legend-sample.dnp").background, fill("dnp"));
  assert.match(sample(".comparison-legend-sample.dnp").border, /dashed #808080/);
  assert.equal(sample(".comparison-legend-sample.i2c-dnp").background, fill("dnp"));
  assert.equal(sample(".comparison-legend-sample.i2c-dnp").border, `1px dashed ${constant(i2c, /^GREY = "(#[0-9A-F]{6})"/m)}`);
  assert.match(sample(".comparison-legend-sample.removed").border, /dashed #c00000/);
  assert.equal(sample(".comparison-legend-sample.sda::before, .comparison-legend-sample.scl::before").background, constant(i2c, /"SDA": "(#[0-9A-F]{6})"/));
  assert.equal(sample(".comparison-legend-sample.scl::before").background, constant(i2c, /"SCL": "(#[0-9A-F]{6})"/));
  assert.equal(sample(".comparison-legend-sample.junction").background, constant(i2c, /^DOT = "(#[0-9A-F]{6})"/m));
  assert.match(sample(".comparison-legend-sample.orphan, .comparison-legend-sample.conflict").border, new RegExp(`2px solid ${constant(i2c, /^RED = "(#[0-9A-F]{6})"/m)}`));
  assert.equal(sample(".comparison-legend-sample.resistor-dnp").color, constant(i2c, /^RED = "(#[0-9A-F]{6})"/m));
  // Recoloured, the samples would no longer match the diagrams; the rest of the comparison styles still take the palette.
  const recoloured = await postcss([charcoalPalette()]).process(legend, { from: "src/components/comparison/comparison.css" });
  assert.notEqual(recoloured.css, legend);
  const comparison = await readFile(new URL("../../src/components/comparison/comparison.css", import.meta.url), "utf8");
  assert.doesNotMatch(comparison, /comparison-legend-sample/, "legend samples live in comparisonLegend.css only");
});
