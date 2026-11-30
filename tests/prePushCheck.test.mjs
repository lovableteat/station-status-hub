import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// 2026-12-01: three "Run failed: Deploy to GitHub Pages" mails came from commits that reached main with a lint error or a
// broken workflow/config contract; the pre-push guard runs those checks on this computer before main is pushed.
test("the pre-push hook runs the guard, falling back to the main checkout's copy in older worktrees", () => {
  const hook = read(".githooks/pre-push");
  assert.match(hook, /^#!\/bin\/sh\n/);
  assert.match(hook, /scripts\/prePushCheck\.mjs/);
  assert.match(hook, /--git-common-dir/);
  assert.match(hook, /exec node "\$script" "\$@"/);
});

test("the guard checks only pushes to main and blocks on lint errors, new type errors and new test failures", () => {
  const guard = read("scripts/prePushCheck.mjs");
  assert.match(guard, /remoteRef !== "refs\/heads\/main"/);
  assert.match(guard, /"--quiet", "--no-warn-ignored"/, "lint blocks on errors, as the release gate does");
  assert.match(guard, /"tsconfig\.app\.json", "tsconfig\.node\.json"/, "the same two projects as npm run typecheck");
  assert.match(guard, /\/\\\.test\\\.\(mjs\|ts\)\$\//, "the same test files as npm test");
  assert.match(guard, /prepush-baseline\.json/, "failures that already happen on this computer are recorded once and allowed");
  assert.match(guard, /process\.exit\(1\)/);
});
