import assert from "node:assert/strict";
import test from "node:test";
import { dnpWarnings } from "../../src/components/comparison/dnpGrowth.ts";
import { encodeRequest, type EngineRuntime } from "../../src/components/comparison/runtime.ts";

const side = (name: "A" | "B") => {
  const files = ["old.dsn", "board.dsn", "board.pdf", "pstxprt.dat", "assembly.csv"].map(path => new File(["x"], path));
  return { side: name, label: name, files, inputs: files.map(file => ({ path: file.name, bytes: file })),
    selected: { dsn: "board.dsn" }, choice: name === "A" ? "" : "SKU_B" };
};
const growth = { default: 0, now: 1, added: ["OMIT"], more: ["R2"], sku: "SKU_B" };

test("DNP checks use the selected DSN, BOM, applicable part list and per-side SKU only", async () => {
  const calls: Record<string, unknown>[] = [];
  const engine: EngineRuntime = {
    generation: 0, cancel() {},
    async request<T>(type: string, body: unknown) {
      assert.equal(type, "dnp");
      const { form } = encodeRequest(type, body);
      const request = JSON.parse(String(form.get("request")));
      calls.push(request);
      assert.equal(request.dsn.path, "board.dsn");
      assert.equal(request.bom.path, "assembly.csv");
      assert.ok(!JSON.stringify(request).includes("board.pdf"));
      assert.deepEqual(request.options, { config: "dnp: {}", isAdmin: false });
      return { growth: request.choice === "SKU_B" ? growth : null } as T;
    },
  };
  const config = new File(["dnp: {}"], "options.yml");
  assert.deepEqual(await dnpWarnings(engine, [side("A"), side("B")], false, { isAdmin: false, ruleFile: "unused" }, config),
    [{ ...growth, side: "B", label: "B" }]);
  assert.deepEqual(calls.map(c => c.choice), ["", "SKU_B"]);
  assert.deepEqual(calls[0].pstxprt, { path: "pstxprt.dat", part: "f1" });
  await dnpWarnings(engine, [side("A")], true, { isAdmin: false }, config);
  assert.equal(calls[2].pstxprt, undefined);
});

test("a missing or incomplete DNP reply cannot silently authorize the comparison", async () => {
  for (const result of [{}, { growth: { ...growth, more: [] } }]) {
    const engine = { generation: 0, cancel() {}, async request<T>() { return result as T; } };
    await assert.rejects(dnpWarnings(engine, [side("A")], true, {}), /核對失敗/);
  }
});
