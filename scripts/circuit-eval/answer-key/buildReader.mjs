// Bundles the product's schematic reader for plain Node, without touching src/.
// usage: node scripts/circuit-eval/answer-key/buildReader.mjs [outDir]
//   outDir defaults to tmp/codex-circuit-eval/answer-key/build (git-ignored).
// The only change from what the site ships: "pdfjs-dist" resolves to its Node build (pdfjs-dist/legacy/build/pdf.mjs),
// which is the same library compiled for a runtime without a browser. The reader takes nothing but OPS from it.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../../..");
export const defaultBuildDir = path.join(repoRoot, "tmp/codex-circuit-eval/answer-key/build");

export async function buildReader(outDir = defaultBuildDir) {
  await mkdir(outDir, { recursive: true });
  const outfile = path.join(outDir, "reader.mjs");
  await build({
    entryPoints: [path.join(here, "productEntry.ts")],
    outfile, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "warning",
    alias: { "pdfjs-dist": "pdfjs-dist/legacy/build/pdf.mjs" },
    external: ["pdfjs-dist/legacy/build/pdf.mjs"],
  });
  return outfile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outfile = await buildReader(process.argv[2] ? path.resolve(process.argv[2]) : defaultBuildDir);
  console.log(`built ${path.relative(repoRoot, outfile)}`);
}
