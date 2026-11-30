#!/usr/bin/env node
// Pre-push guard (2026-12-01, owner: 「給我修到好我不想要再看到任何錯誤」). Three "Run failed: Deploy to GitHub Pages"
// mails in one day came from commits that reached main with a lint error or a broken workflow/config contract test;
// GitHub's release gate stopped them, but only after the push. This runs the same kind of checks on this computer
// before anything is pushed to main, so a broken commit never leaves the machine:
//   1. ESLint errors in the files the push changes (the gate's `npm run lint` fails on any error).
//   2. TypeScript errors when the push changes TypeScript or its configuration (the gate's `npm run typecheck`).
//   3. The unit and contract tests that the push changes, or that read a file the push changes (workflows, configs,
//      components); the gate runs all of them through `npm test`.
// Checks and type errors that already fail on this computer for local reasons (older local packages than CI's clean
// install) are recorded once in a local baseline and do not block; anything new does.
//
//   node scripts/prePushCheck.mjs                        what the git hook runs (reads the pushed refs on stdin)
//   node scripts/prePushCheck.mjs --range <from>..<to>   check one commit range by hand
//   node scripts/prePushCheck.mjs --refresh-baseline     record this computer's existing failures (run on a clean,
//                                                        up-to-date main: whatever fails here is allowed afterwards)
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const gitDir = path.resolve(root, git("rev-parse", "--git-common-dir"));
const mainCheckout = path.dirname(gitDir);
const baselineFile = path.join(gitDir, "prepush-baseline.json");
const ZERO = /^0+$/;

// Tools and the QA helper folder come from this worktree when it has them, else from the main checkout.
const nodeModules = [root, mainCheckout].map((dir) => path.join(dir, "node_modules")).find((dir) => existsSync(dir));
const tool = (relative) => (nodeModules ? path.join(nodeModules, relative) : null);
const qaDir = process.env.AUDIT_QA_DIR || [path.resolve(mainCheckout, "../qa-tools"), path.resolve(root, "../qa-tools")].find((dir) => existsSync(dir));
const env = { ...process.env, ...(qaDir ? { AUDIT_QA_DIR: qaDir } : {}) };

const say = (line = "") => process.stderr.write(`${line}\n`);
const run = (args, options = {}) => spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });

function listTests() {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.test\.(mjs|ts)$/.test(entry.name)) found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  for (const dir of ["src", "tests"]) if (existsSync(path.join(root, dir))) walk(path.join(root, dir));
  return found.sort();
}

// Names of failing tests (nested ones included) from node:test's TAP output.
function runTests(files) {
  if (!files.length) return { failed: [], ok: true };
  const result = run(["--test", "--test-reporter=tap", ...files]);
  const failed = new Set();
  for (const line of `${result.stdout}\n${result.stderr}`.split(/\r?\n/)) {
    const match = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(line);
    if (match) failed.add(match[1].trim());
  }
  return { failed: [...failed], ok: result.status === 0, output: result.stdout };
}

function runTypecheck() {
  const tsc = tool("typescript/bin/tsc");
  if (!tsc || !existsSync(tsc)) return { errors: [], skipped: "TypeScript is not installed here" };
  const errors = new Set();
  for (const project of ["tsconfig.app.json", "tsconfig.node.json"]) {
    if (!existsSync(path.join(root, project))) continue;
    const result = run([tsc, "-p", project, "--noEmit"]);
    for (const line of `${result.stdout}\n${result.stderr}`.split(/\r?\n/)) {
      const match = /^(.+?)\(\d+,\d+\): error (TS\d+): (.+)$/.exec(line.trim());
      if (match) errors.add(`${match[1].split("\\").join("/")} | ${match[2]} | ${match[3]}`);
    }
  }
  return { errors: [...errors] };
}

function readBaseline() {
  try { return JSON.parse(readFileSync(baselineFile, "utf8")); } catch { return null; }
}

if (process.argv.includes("--refresh-baseline")) {
  say("Recording this computer's existing test and type failures (this takes a few minutes)...");
  const tests = runTests(listTests());
  const types = runTypecheck();
  const baseline = { recordedAt: new Date().toISOString(), commit: git("rev-parse", "HEAD"), tests: tests.failed.sort(), types: types.errors.sort() };
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
  say(`Baseline saved to ${baselineFile}: ${baseline.tests.length} test(s) and ${baseline.types.length} type error(s) already failing here.`);
  process.exit(0);
}

// Which commits are about to reach main.
const ranges = [];
const rangeArg = process.argv.indexOf("--range");
if (rangeArg > 0) {
  const [from, to] = process.argv[rangeArg + 1].split("..");
  ranges.push({ from, to });
} else {
  const input = readFileSync(0, "utf8");
  for (const line of input.split(/\r?\n/)) {
    const [, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    if (remoteRef !== "refs/heads/main" || !localSha || ZERO.test(localSha)) continue;
    let from = remoteSha;
    if (!from || ZERO.test(from) || spawnSync("git", ["cat-file", "-e", `${from}^{commit}`], { cwd: root }).status !== 0) {
      from = git("merge-base", "origin/main", localSha);
    }
    ranges.push({ from, to: localSha });
  }
}
if (!ranges.length) process.exit(0);

const changed = new Set();
for (const { from, to } of ranges) for (const file of git("diff", "--name-only", "--diff-filter=ACMR", `${from}..${to}`).split(/\r?\n/).filter(Boolean)) changed.add(file);
if (!changed.size) process.exit(0);

say("");
say(`推送前檢查 (pre-push check): ${changed.size} changed file(s) going to main`);
const problems = [];
const baseline = readBaseline();
if (!baseline) say(`  No local baseline yet (${baselineFile}); every failure counts. Run: node scripts/prePushCheck.mjs --refresh-baseline on a clean main.`);

// 1. Lint errors in the changed files.
const lintable = [...changed].filter((file) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file) && existsSync(path.join(root, file)));
const eslint = tool("eslint/bin/eslint.js");
if (lintable.length && eslint && existsSync(eslint)) {
  const result = run([eslint, "--quiet", "--no-warn-ignored", ...lintable]);
  if (result.status !== 0) problems.push(`ESLint errors (the release gate fails on these):\n${(result.stdout || result.stderr).trim()}`);
  else say(`  lint: ${lintable.length} file(s) clean`);
} else if (lintable.length) say("  lint: skipped (ESLint is not installed here)");

// 2. Type errors when TypeScript or its configuration changed.
if ([...changed].some((file) => /\.(ts|tsx|d\.ts)$/.test(file) || /^tsconfig.*\.json$|^vite\.config\.ts$|^package(-lock)?\.json$/.test(file))) {
  const types = runTypecheck();
  if (types.skipped) say(`  types: skipped (${types.skipped})`);
  else {
    const known = new Set(baseline?.types ?? []);
    const fresh = types.errors.filter((error) => !known.has(error));
    if (fresh.length) problems.push(`TypeScript errors (the release gate fails on these):\n  ${fresh.join("\n  ")}`);
    else say(`  types: no new errors${types.errors.length ? ` (${types.errors.length} already failing on this computer)` : ""}`);
  }
}

// 3. Tests that changed, or that read a file that changed.
const tests = listTests();
const needles = [...changed].flatMap((file) => [file, path.posix.basename(file)]).filter((needle) => needle.length > 4);
const related = tests.filter((test) => {
  if (changed.has(test)) return true;
  let source = "";
  try { source = readFileSync(path.join(root, test), "utf8"); } catch { return false; }
  return needles.some((needle) => source.includes(needle));
});
const selected = related.length > 400 ? tests : related;
if (selected.length) {
  const started = Date.now();
  const result = runTests(selected);
  const known = new Set(baseline?.tests ?? []);
  const fresh = result.failed.filter((name) => !known.has(name) && !/^(tests|src)[\\/]/.test(name));
  const freshFiles = result.failed.filter((name) => /^(tests|src)[\\/]/.test(name) && !known.has(name));
  if (fresh.length || freshFiles.length) problems.push(`Tests that fail and did not fail on this computer before:\n  ${[...fresh, ...freshFiles].join("\n  ")}\n  Run them with: node --test ${selected.length <= 12 ? selected.join(" ") : "<the test files above>"}`);
  else say(`  tests: ${selected.length} related test file(s) pass${result.failed.length ? ` (${result.failed.length} already failing on this computer)` : ""} in ${Math.round((Date.now() - started) / 1000)}s`);
} else say("  tests: no test reads the changed files");

if (problems.length) {
  say("");
  say("推送已擋下：這些問題推上去會讓 GitHub 的 Deploy 失敗。修好後再推一次。");
  say("Push blocked: these would fail the release gate on GitHub. Fix them and push again.");
  for (const problem of problems) say(`\n${problem}`);
  say("");
  process.exit(1);
}
say("  推送前檢查通過 (pre-push check passed)");
say("");
