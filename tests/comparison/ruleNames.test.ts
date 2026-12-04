import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { RULE_NAMES, ruleName } from "../../src/components/comparison/ruleNames.ts";
import { CONTROL_INTRO } from "../../src/components/comparison/controlSignals.ts";

const engine = (file: string) => readFile(new URL("../../public/comparison/engine/autocheck/" + file, import.meta.url), "utf8");

test("every frontend rule name equals RULES[code][2] in the shipped desktop dictionary, plus the one DSN-only rule the bridge adds", async () => {
  const source = await engine("rules_zh.py");
  const entries = source.split("RULES = OrderedDict([")[1].split("\n])")[0];
  const rows = entries.split("\n").filter(line => line.trimStart().startsWith("("));
  const expected = Object.fromEntries(rows.map(line => {
    const match = /^\s*\('([^']+)', \('[^']+', '[^']+', '([^']+)',/.exec(line);
    assert.ok(match, line);
    return [match[1], match[2]];
  }));
  assert.deepEqual(RULE_NAMES, { ...expected, DSN_PROP_CHANGED: "零件屬性變更（DSN）" });
  assert.equal(ruleName("CTRL_PULL_NONE"), "控制訊號沒有上下拉");
  assert.equal(ruleName("CTRL_PULL_NONE", { CTRL_PULL_NONE: "測試規則名稱" }), "測試規則名稱");
  assert.equal(ruleName("TEST_UNKNOWN"), "TEST_UNKNOWN");
  assert.equal(ruleName("constructor", {}), "constructor");
});

test("the first-run control introduction matches ui_ctrl_pull.INTRO in full", async () => {
  const source = await engine("ui_ctrl_pull.py");
  const declaration = source.match(/^INTRO = \(([\s\S]*?)\)\r?\n\r?\n/m);
  assert.ok(declaration);
  assert.equal(CONTROL_INTRO, declaration[1].trim().split(/\r?\n/).map(line => JSON.parse(line.trim())).join(""));
});
