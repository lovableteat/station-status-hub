// Proof that the Node reading (readPdf.mjs) is the reading the product makes in a browser: the same pages are read in
// Chromium through Vite, with the product's own openCircuitPdf and readCircuitPdfNetlist, and every pin, line and name is
// compared with the saved Node reading.
// usage: AUDIT_QA_DIR=<folder with playwright> node scripts/circuit-eval/answer-key/browserCheck.mjs --pdf <file.pdf>
//          --reading <folder written by readPdf.mjs> --pages 21,36 --out <result.json> [--port 5192] [--browser chrome|msedge|<path>]
// The PDF is handed to the page by the browser driver from this computer's disk; nothing leaves the machine.
// The server and the browser are closed before the script ends.
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "vite";
import { parseArgs, pageFile } from "./readPdf.mjs";
import { repoRoot } from "./buildReader.mjs";

/** One reading written as plain lines, the same way on both sides. */
export const digest = netlist => ({
  stats: netlist.stats,
  roles: netlist.roles,
  pins: netlist.pins.map(pin => `${pin.ref}.${pin.pin} L${pin.net}${pin.guessed ? " guessed" : ""}${pin.noConnect ? " open" : ""}${pin.copy ? ` copy${pin.copy}` : ""} @${pin.box.x.toFixed(4)},${pin.box.y.toFixed(4)}`).sort(),
  names: netlist.names.map(line => `L${line.net}: ${[...line.names].sort().join(" / ")}`).sort(),
});

const PAGE = pages => `<!doctype html><meta charset="utf-8"><title>answer-key check</title><script type="module">
const digest = ${digest.toString()};
try {
  const [{ openCircuitPdf }, { readCircuitPdfNetlist }] = await Promise.all([import("/src/components/circuit-changes/pdfRender.ts"), import("/src/components/circuit-changes/circuitPdfNetlistReader.ts")]);
  const pdf = await openCircuitPdf(await (await fetch("/__answer-key/file.pdf")).arrayBuffer());
  const out = [];
  for (const page of ${JSON.stringify(pages)}) out.push({ page, ...digest(await readCircuitPdfNetlist(pdf, page)) });
  window.__answerKey = { ok: true, pages: out, agent: navigator.userAgent };
} catch (error) { window.__answerKey = { ok: false, error: String(error?.stack ?? error) }; }
</script>`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.reading || !args.pages || !args.out) { console.error("usage: see the top of browserCheck.mjs"); process.exit(2); }
  const port = Number(args.port ?? 5192), pages = String(args.pages).split(",").map(Number), out = path.resolve(args.out);
  const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || "../qa-tools", "package.json"))("playwright");
  const bytes = await readFile(path.resolve(args.pdf));
  const server = await createServer({ configFile: false, root: repoRoot, logLevel: "warn", cacheDir: path.join(repoRoot, "tmp/codex-circuit-eval/vite-cache-key"),
    resolve: { alias: { "@": path.join(repoRoot, "src") } }, optimizeDeps: { include: ["pdfjs-dist"] }, server: { port, strictPort: true, host: "127.0.0.1", hmr: false, watch: null } });
  let browser = null, result;
  try {
    await server.listen();
    // The browser the driver ships with; when that one is not installed here, the Chrome or Edge of this computer (a
    // fresh, empty profile each time). --browser <channel or path to the program> names one outright.
    const choices = args.browser ? [/[\/]|\.exe$/i.test(String(args.browser)) ? { executablePath: String(args.browser) } : { channel: String(args.browser) }] : [{}, { channel: "chrome" }, { channel: "msedge" }];
    let used = null, failure = null;
    for (const choice of choices) { try { browser = await chromium.launch({ headless: true, ...choice }); used = choice.channel ?? choice.executablePath ?? "the driver's own Chromium"; break; } catch (error) { failure = error; } }
    if (!browser) throw failure;
    const page = await browser.newPage(), base = `http://127.0.0.1:${port}`;
    await page.route("**/__answer-key/check.html", route => route.fulfill({ contentType: "text/html", body: PAGE(pages) }));
    await page.route("**/__answer-key/file.pdf", route => route.fulfill({ contentType: "application/pdf", body: bytes }));
    await page.goto(`${base}/__answer-key/check.html`);
    const seen = await (await page.waitForFunction(() => window.__answerKey, null, { timeout: 240000 })).jsonValue();
    if (!seen.ok) throw new Error(`the page failed: ${seen.error}`);
    result = { tool: "Vite dev server + Chromium (Playwright)", port, browser: `${used} ${browser.version()}`, agent: seen.agent, pages: [] };
    for (const inBrowser of seen.pages) {
      const inNode = digest(JSON.parse(await readFile(pageFile(path.resolve(args.reading), inBrowser.page), "utf8")).netlist);
      const same = { stats: JSON.stringify(inNode.stats) === JSON.stringify(inBrowser.stats), roles: JSON.stringify(inNode.roles) === JSON.stringify(inBrowser.roles),
        pins: JSON.stringify(inNode.pins) === JSON.stringify(inBrowser.pins), names: JSON.stringify(inNode.names) === JSON.stringify(inBrowser.names) };
      const firstDifference = same.pins ? null : inNode.pins.find((line, index) => line !== inBrowser.pins[index]) ?? inBrowser.pins[inNode.pins.length];
      result.pages.push({ page: inBrowser.page, identical: Object.values(same).every(Boolean), same,
        node: { parts: inNode.stats.parts, pinsDrawn: inNode.stats.pins, wires: inNode.stats.wires, pinsRead: inNode.pins.length, namedLines: inNode.names.length },
        browser: { parts: inBrowser.stats.parts, pinsDrawn: inBrowser.stats.pins, wires: inBrowser.stats.wires, pinsRead: inBrowser.pins.length, namedLines: inBrowser.names.length }, firstDifference });
    }
    result.identical = result.pages.every(page => page.identical);
  } finally {
    await browser?.close();
    await server.close();
  }
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(result, null, 1));
  await appendFile(path.join(path.dirname(out), "run.log"), `${new Date().toISOString()} browserCheck pages ${pages.join(",")}: ${result.identical ? "identical" : "DIFFERENT"}\n`);
  console.log(JSON.stringify(result, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
