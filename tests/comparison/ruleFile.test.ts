import assert from "node:assert/strict";
import test from "node:test";
import { activeRuleFile, readRuleFile, selectRuleFile, type RuleFileHistory } from "../../src/components/comparison/ruleFile.ts";

test("rollback keeps the previous file and refuses a reused version even after eviction", () => {
  const file = (version: string) => ({ version, rules: 1, file_sha256: "hash" + version, name: version, raw: version });
  let state: RuleFileHistory | undefined;
  for (let n = 1; n <= 5; n++) state = selectRuleFile(state, file(String(n)));
  state = selectRuleFile(state, file("1"));
  state = selectRuleFile(state, file("6"));
  assert.equal(state.previous, "hash1");
  assert.equal(activeRuleFile(state)?.version, "6");
  assert.deepEqual(state.versions.map(v => v.version), ["6", "5", "4", "3", "2", "1"]);
  state = selectRuleFile(state, null);
  assert.equal(activeRuleFile(state), undefined);
  assert.equal(state.versions.length, 5);
  assert.throws(() => selectRuleFile(state, { ...file("1"), file_sha256: "changed" }), /版號/);
});

test("a rule file round-trips its original BOM and line endings and rejects oversized or malformed input", async () => {
  const raw = "\uFEFF{\r\n}\r\n";
  assert.equal(await readRuleFile(new File([raw], "original.json")), raw);
  await assert.rejects(readRuleFile(new File([new Uint8Array([0xff])], "bad.json")), /UTF-8/);
  await assert.rejects(readRuleFile(new File([new Uint8Array(8 * 1024 ** 2 + 1)], "large.json")), /8 MiB/);
});
