import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import ts from "typescript";

const source = ts.transpileModule(fs.readFileSync(new URL("./circuitPdfDeadline.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { withinCircuitLimit } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
const never = new Promise(() => {});

test("work that never answers ends at its limit, and at once when stopped; work that answers is handed on", async () => {
  await assert.rejects(withinCircuitLimit(never, 5, () => new Error("late")), /late/);
  const stop = new AbortController(), waiting = withinCircuitLimit(never, 60_000, () => new Error("late"), stop.signal);
  stop.abort(new Error("stopped"));
  await assert.rejects(waiting, /stopped/);
  await assert.rejects(withinCircuitLimit(never, 60_000, () => new Error("late"), stop.signal), /stopped/);
  assert.equal(await withinCircuitLimit(Promise.resolve(7), 1000, () => new Error("late")), 7);
  await assert.rejects(withinCircuitLimit(Promise.reject(new Error("broken")), 1000, () => new Error("late")), /broken/);
});

test("a request that is sent each time somebody waits for it (a database query) is sent once", async () => {
  let sent = 0;
  const query = { then: (done, failed) => { sent++; return Promise.resolve("row").then(done, failed); } };
  assert.equal(await withinCircuitLimit(query, 1000, () => new Error("late")), "row");
  assert.equal(sent, 1);
});
