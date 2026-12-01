#!/usr/bin/env node
// Writes docs/線路比對檢查規範.md from src/components/circuit-changes/circuitCheckRules.ts, the one list of the circuit
// comparison rules (2026-12-02). `--check` only says whether the file is current; a unit test runs the same comparison.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { buildSync } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "docs", "線路比對檢查規範.md");
const bundle = buildSync({ entryPoints: [resolve(root, "src/components/circuit-changes/circuitCheckRules.ts")], bundle: true, format: "cjs", platform: "node", write: false, logLevel: "silent" });
const module = { exports: {} };
new Function("module", "exports", "require", bundle.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const markdown = module.exports.renderCircuitCheckRulesMarkdown();
const current = await readFile(target, "utf8").catch(() => "");
if (process.argv.includes("--check")) {
  if (current.replace(/\r\n/g, "\n") !== markdown) { console.error(`${target} is out of date: run node scripts/export-circuit-check-rules.mjs`); process.exit(1); }
  console.log("docs/線路比對檢查規範.md is current");
} else {
  await writeFile(target, markdown, "utf8");
  console.log(`wrote ${target}`);
}
