import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { INPUT_ROLES } from "../../src/components/comparison/files.ts";
import { ROLE_PURPOSE, reportPurpose } from "../../src/components/comparison/comparisonHints.ts";
import { liveMark } from "../../src/components/comparison/rulePool.ts";
import { pages, navTitle, needsRun } from "../../src/components/comparison/comparisonNav.ts";

const read = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("every page in the side menu explains where it goes, not just its name again", () => {
  const entries = Object.entries(pages);
  assert.equal(entries.length, 11);
  for (const [id, [name, short, , purpose]] of entries) {
    assert.ok(purpose && purpose.length >= 6, `${id} has a purpose`);
    assert.notEqual(purpose, name, `${id} purpose differs from its name`);
    assert.notEqual(purpose, short, `${id} purpose differs from its short name`);
    const title = navTitle(id as keyof typeof pages, 0, true);
    assert.ok(title.startsWith(name + "：") && title.includes(purpose), `${id} hover text is name：purpose`);
  }
  assert.equal(new Set(entries.map(([, entry]) => entry[3])).size, entries.length, "no two pages share a purpose");
});

test("pages that need a finished comparison say so before there is one", () => {
  for (const id of needsRun) {
    assert.match(navTitle(id, 0, false), /要先完成一次比對/);
    assert.doesNotMatch(navTitle(id, 0, true), /要先完成一次比對/);
  }
  for (const id of ["compare", "rules", "library", "coupon", "diagram"] as const) {
    assert.equal(needsRun.has(id), false);
    assert.doesNotMatch(navTitle(id, 0, false), /要先完成一次比對/);
  }
});

test("each empty file row says what that file is for, for all seven kinds", () => {
  assert.equal(INPUT_ROLES.length, 7);
  for (const role of INPUT_ROLES) assert.ok(ROLE_PURPOSE[role]?.length >= 6, `${role} has a purpose`);
  assert.equal(new Set(INPUT_ROLES.map(role => ROLE_PURPOSE[role])).size, 7);
  return read("src/components/comparison/ComparisonInputs.tsx").then(source => {
    assert.match(source, /className="comparison-file-purpose"[^>]*>\{ROLE_PURPOSE\[role\.key\]\}/);
  });
});

test("開始比對 is never a dead grey button for missing files: it explains what is missing instead", async () => {
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const button = source.split("\n").find(line => line.includes('data-testid="comparison-run"')) ?? "";
  assert.ok(button, "run button found");
  assert.match(button, /disabled=\{!canEdit\}/);
  assert.doesNotMatch(button, /disabled=\{[^}]*blockers/);
  assert.match(button, /if \(blockers\.length\) explainBlocked\(\); else void start\(\);/);
  assert.match(source, /setBlockedMessage\("還不能開始。" \+/);
  // The bottom bar gives the chat launcher its corner only while that launcher exists.
  const css = await read("src/components/comparison/comparisonSetup.css");
  assert.match(css, /body:has\(\[data-chat-launcher\]\) \.comparison-run-actions \{ padding-right: 84px; \}/);
  assert.match(await read("src/components/collaboration/CollaborationCenter.tsx"), /data-chat-launcher="platform"/);
});

test("every report file the engine writes says what it is for, under its name", async () => {
  // The names a full A / B compare leaves in 報表與完整資料 (labels OLD and NEW).
  const names = ["AutoCheck_OLD_vs_NEW.pdf", "AutoCheck_OLD_vs_NEW_schematic_NEW.pdf", "AutoCheck_OLD_vs_NEW_schematic_NEW.annotations.json",
    "AutoCheck_tracker_OLD_vs_NEW.xlsx", "bom_compare_OLD_vs_NEW.json", "cap_table_NEW.csv", "circuit_OLD.txt", "circuit_NEW.txt",
    "findings_OLD_vs_NEW.json", "i2c_block_NEW.drawio", "i2c_block_NEW.html", "i2c_block_OLD_A.drawio", "i2c_block_OLD_A.html",
    "i2c_map_NEW.csv", "i2c_map_NEW.html", "i2c_map_OLD_A.html", "power_tree_NEW.drawio", "power_tree_NEW.html", "power_tree_OLD_A.drawio",
    "power_tree_OLD_A.html", "rail_domain_NEW.csv", "rail_map_todo.csv", "source.json", "volt_source_NEW.csv", "ctrl_pull_NEW.xlsx"];
  const purposes = names.map(reportPurpose);
  for (const [index, purpose] of purposes.entries()) assert.ok(purpose.length >= 8, `${names[index]} has a purpose`);
  // The annotated drawing, its position file and the summary report are three different things.
  assert.equal(new Set(purposes.slice(0, 3)).size, 3);
  assert.match(reportPurpose("volt_source_NEW.csv"), /電壓來源表/);
  assert.match(reportPurpose("rail_map_todo.csv"), /Net 電壓對照 CSV/);
  assert.match(reportPurpose("rail_domain_NEW.csv"), /電源域 CSV/);
  // A drawing the user supplied keeps its own name and gets no made-up description.
  assert.equal(reportPurpose("board_rev_b.pdf"), "");
  const page = await read("src/components/comparison/ComparisonWorkspace.tsx");
  assert.match(page, /reportPurpose\(artifact\.name\) && <small>/);
  assert.match(page, /className="comparison-report-size"/);
  // Those two optional slots carry the names the purposes point to.
  assert.match(page, /label: "Net 電壓對照 CSV"/);
  assert.match(page, /label: "電源域 CSV"/);
});

test("a row the switches lowered to INFO says so in the list, the detail heading, the table and the phone card", async () => {
  assert.equal(liveMark("Power", "WARN"), "〔Power 件，不用回覆；原 WARN〕");
  assert.equal(liveMark("", "WARN"), "");
  const tools = await read("src/components/comparison/ComparisonReviewTools.tsx");
  assert.match(tools, /export function LoweredMark/);
  assert.match(tools, /降為 INFO，不用回覆。要照原本的嚴重度審查，到 Rule pool 的「比對選項」打開/);
  // A Power row the tool itself lists as INFO was not lowered, and its hint does not say it was.
  assert.match(tools, /工具原本就列為 INFO，不用回覆/);
  assert.match(await read("src/components/comparison/ReviewList.tsx"), /<LoweredMark row=\{item\} \/>/);
  assert.match(await read("src/components/comparison/ReviewBench.tsx"), /<LoweredMark row=\{row\} full \/>/);
  const results = await read("src/components/comparison/ComparisonResults.tsx");
  assert.equal(results.match(/<LoweredMark /g)?.length, 2);
  assert.match(results, /Power 件降為 INFO \{liveReview\.lowered\} 筆（原 ERROR \{liveReview\.loweredFrom\.ERROR\}、原 WARN \{liveReview\.loweredFrom\.WARN\}）/);
  // The heading lets the mark drop to its own line on a phone instead of squeezing the level badge.
  assert.match(await read("src/components/comparison/reviewBench.css"), /\.rv-current-heading \{ flex-wrap: wrap;/);
});

test("the Power switch is described as engine 0.5.4 behaves: off lists the rows as INFO, it does not leave them out", async () => {
  const rules = await read("src/components/comparison/ComparisonRules.tsx");
  assert.match(rules, /關：這些結果降為 INFO、標示「Power 件」，不用回覆/);
  assert.doesNotMatch(rules, /這些結果都不列入審查/);
  assert.match(rules, /Power 件 \{impact\.reasons\.Power\}/);
  const page = await read("src/components/comparison/ComparisonWorkspace.tsx");
  assert.match(page, /<PowerLine options=\{rules\.profile\?\.options\} \/> · 測試點/);
  assert.match(page, /Power 料\{part && net \? "列入" : part \|\| net \? "部分列入" : "降為 INFO"\}/);
  assert.match(await read("src/components/comparison/ComparisonGuide.tsx"), /為什麼 Power 料都是 INFO/);
});
