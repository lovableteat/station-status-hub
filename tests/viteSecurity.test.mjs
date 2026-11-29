import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";

const readJson = (url) => readFile(url, "utf8").then(JSON.parse);
const rootPackageUrl = new URL("../package.json", import.meta.url);
const lockfileUrl = new URL("../package-lock.json", import.meta.url);
const viteConfigUrl = new URL("../vite.config.ts", import.meta.url);
// The installed copy Node loads from this checkout: its own node_modules, or the nearest parent's when the checkout is
// a git worktree without one. Found by folder, because some packages hide package.json behind their "exports" map.
const require = createRequire(import.meta.url);
const installedManifest = (packageName) => {
  const folder = require.resolve.paths(packageName).find((path) => existsSync(join(path, packageName, "package.json")));
  assert.ok(folder, `${packageName} is not installed where Node would load it from this checkout`);
  return join(folder, packageName, "package.json");
};

test("pins the supported patched Vite and Rollup graph with integrity", async () => {
  const [manifest, lockfile, vitePackage, rollupPackage, reactSwcPackage, taggerPackage] =
    await Promise.all([
      readJson(rootPackageUrl),
      readJson(lockfileUrl),
      readJson(installedManifest("vite")),
      readJson(installedManifest("rollup")),
      readJson(installedManifest("@vitejs/plugin-react-swc")),
      readJson(installedManifest("lovable-tagger")),
    ]);

  assert.equal(manifest.devDependencies.vite, "6.4.6");
  assert.equal(manifest.devDependencies["@vitejs/plugin-react-swc"], "3.7.2");
  assert.equal(manifest.devDependencies["lovable-tagger"], "1.1.10");
  assert.equal(manifest.devDependencies.picomatch, "4.0.7");
  assert.equal(manifest.overrides?.rollup, "4.59.0");
  assert.equal(lockfile.packages[""].devDependencies.vite, "6.4.6");
  assert.equal(lockfile.packages[""].devDependencies["@vitejs/plugin-react-swc"], "3.7.2");
  assert.equal(lockfile.packages[""].devDependencies["lovable-tagger"], "1.1.10");
  assert.equal(lockfile.packages[""].devDependencies.picomatch, "4.0.7");
  assert.deepEqual(
    [vitePackage.version, rollupPackage.version, reactSwcPackage.version, taggerPackage.version],
    ["6.4.6", "4.59.0", "3.7.2", "1.1.10"],
  );

  for (const packageName of [
    "vite",
    "rollup",
    "@vitejs/plugin-react-swc",
    "lovable-tagger",
    "picomatch",
  ]) {
    assert.match(
      lockfile.packages[`node_modules/${packageName}`].integrity,
      /^sha512-[A-Za-z0-9+/]+={0,2}$/,
    );
  }
});

test("gives fdir a compatible picomatch without removing version 2 consumers", async () => {
  const lockfile = await readJson(lockfileUrl);
  const requireFromFdir = createRequire(installedManifest("fdir"));
  const fdirPicomatch = await readJson(requireFromFdir.resolve("picomatch/package.json"));
  const legacyPicomatchLocations = Object.entries(lockfile.packages)
    .filter(([packagePath, metadata]) => (
      packagePath.endsWith("node_modules/picomatch") && /^2\./.test(metadata.version)
    ))
    .map(([packagePath]) => packagePath);

  assert.equal(fdirPicomatch.version, "4.0.7");
  assert.ok(
    legacyPicomatchLocations.length > 0,
    "picomatch 2 must remain nested for Tailwind's existing dependency graph",
  );
});

test("retains the intended Vite server, Pages, build, worker, and plugin source contract", async () => {
  const source = await readFile(viteConfigUrl, "utf8");

  // The site keeps its address; only the redesign preview build sets SITE_BASE (/station-status-hub/next/).
  assert.match(source, /base:\s*process\.env\.SITE_BASE \|\| "\/station-status-hub\/"/);
  assert.match(source, /server:\s*\{\s*host:\s*"::",\s*port:\s*8080,\s*\}/s);
  assert.match(source, /worker:\s*\{\s*format:\s*"es",\s*\}/s);
  assert.match(source, /optimizeDeps:\s*\{\s*exclude:\s*\["occt-wasm"\],\s*\}/s);
  assert.match(source, /build:\s*\{\s*target:\s*"es2020",\s*\}/s);
  // 2026-11-21 (load speed): index.html preloads the signed-in shell, and chunks are laid out so a deploy renames only
  // changed files. Both plugins are this repository's own files (scripts/), not packages; nothing else may join.
  assert.match(source, /plugins:\s*\[react\(\),\s*mode === "development" && componentTagger\(\),\s*bootPreloadPlugin\(\),\s*stableChunksPlugin\(\)\]\.filter\(Boolean\)/);
  assert.match(source, /import \{ bootPreloadPlugin \} from "\.\/scripts\/bootPreloadPlugin\.ts";/);
  assert.match(source, /import \{ stableChunksPlugin \} from "\.\/scripts\/stableChunks\.ts";/);
  assert.deepEqual((source.match(/^import .*$/gm) ?? []).map((line) => line.match(/from "([^"]+)"/)[1]),
    ["vite", "@vitejs/plugin-react-swc", "path", "lovable-tagger", "./scripts/bootPreloadPlugin.ts", "./scripts/stableChunks.ts"]);
});
