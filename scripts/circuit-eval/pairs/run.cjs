/**
 * Pair runner: the product's schematic PDF comparison (料號申請 → 線路修改 → AI 比對新舊版, with 用 AI 複查 off) run on
 * two local PDFs without the site, and what a user would get written to disk, with pictures for checking by eye.
 *
 *   node scripts/circuit-eval/pairs/run.cjs --base <pdf> --work <pdf> --out tmp/codex-circuit-eval/pairs/<name>
 *        [--pages 1,2,5 | --all] [--self] [--shots | --shots=all] [--trace] [--fresh] [--port 5191]
 *
 *   --base    the reference drawing (基準版 / 官方版本)
 *   --work    the drawing being checked (比對版); pages are listed by this PDF's page numbers
 *   --self    compare --base with itself (no --work needed)
 *   --pages   only these working pages (as 指定頁面 in the window); default is every page (全部頁面比對)
 *   --shots   pictures for every pair that has findings (=all: for every pair)
 *   --trace   what the reader read on each drawing, per pair
 *   --fresh   forget what an earlier, interrupted run of the same job kept in the output folder
 *
 * Environment: AUDIT_QA_DIR = folder whose node_modules holds playwright (default ../qa-tools);
 *              PAIRS_BROWSER_CHANNEL = chrome (default) | chromium | msedge;
 *              PAIRS_KEEP_CACHE = 1 keeps cache/ after a whole run;
 *              PAIRS_BROWSER_ARGS = extra browser switches, space separated (for example --disable-gpu, to see whether a result depends on how the canvas is painted).
 *
 * Output (under --out, which must lie inside tmp/codex-circuit-eval/): findings.json, summary.json, run.log, and per pair
 * a folder w<working page>-b<reference page>/ with trace.json, near.json, overlay-base.png, overlay-work.png and
 * f<n>-base.png / f<n>-work.png. cache/ keeps each page's reading so an interrupted run goes on where it stopped.
 *
 * The PDFs never leave this computer: the page gets them from Playwright (route.fulfill with the file's bytes), every
 * request to another host is refused, and nothing but the output folder is written.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const EVAL_ROOT = path.join(ROOT, 'tmp', 'codex-circuit-eval');
const PAGE_URL = '/__pairs/';
const PAGE_MODULE = '/scripts/circuit-eval/pairs/page.ts';

function parseArgs(argv) {
  const options = { base: '', work: '', out: '', pages: '', all: false, self: false, shots: '', trace: false, fresh: false, port: 5191 };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index], next = () => { const value = argv[++index]; if (value === undefined) throw new Error(`${arg} needs a value`); return value; };
    if (arg === '--base') options.base = next();
    else if (arg === '--work') options.work = next();
    else if (arg === '--out') options.out = next();
    else if (arg === '--pages') options.pages = next();
    else if (arg === '--port') options.port = Number(next());
    else if (arg === '--all') options.all = true;
    else if (arg === '--self') options.self = true;
    else if (arg === '--trace') options.trace = true;
    else if (arg === '--fresh') options.fresh = true;
    else if (arg === '--shots') options.shots = 'findings';
    else if (arg === '--shots=all') options.shots = 'all';
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!options.base) throw new Error('--base <pdf> is required');
  if (options.self) options.work = options.base;
  if (!options.work) throw new Error('--work <pdf> is required (or --self)');
  if (!options.out) throw new Error('--out <folder under tmp/codex-circuit-eval/> is required');
  if (options.pages && options.all) throw new Error('give --pages or --all, not both');
  return options;
}

function parsePages(text, max) {
  const pages = new Set();
  for (const part of text.split(',')) {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if (!match) throw new Error(`--pages: cannot read "${part}"`);
    const from = Number(match[1]), to = Number(match[2] ?? match[1]);
    if (from < 1 || to > max || from > to) throw new Error(`--pages: ${part} is outside 1-${max}`);
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

const pairKey = (basePage, workPage) => `w${String(workPage).padStart(3, '0')}-b${String(basePage).padStart(3, '0')}`;
const median = values => { if (!values.length) return 0; const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1; return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2); };
const tally = (map, key, by = 1) => { map[key] = (map[key] ?? 0) + by; };

function summarize(result) {
  const bySeverity = {}, byRule = {}, byRuleSeverity = {}, shapes = new Map(), outcomes = {}, labels = {}, pairedBy = {};
  let total = 0, listed = 0, needsFix = 0, reference = 0;
  const notIdentical = [], readingProblems = [], failed = [], wouldAskAi = [], fixPages = [];
  for (const pair of result.pairs) {
    tally(outcomes, pair.outcome); tally(labels, pair.result); tally(pairedBy, pair.pairedBy.reason || pair.pairedBy.source || '?');
    if (!(pair.identical && pair.findings.length === 0)) notIdentical.push({ workPage: pair.workPage, basePage: pair.basePage, result: pair.result, findings: pair.findings.length });
    // A page whose report could not be made shows as failed and lists nothing: how many findings its summary held, and whether the
    // summary's own count of the items past the first 40 agrees with the list of them (a report is only kept when it does).
    if (pair.error) failed.push({ workPage: pair.workPage, basePage: pair.basePage, kind: pair.failureKind, error: pair.error, findingsNotShown: (pair.notStored || []).length, summaryCounts: pair.summaryCounts || null });
    if (pair.wouldAskAi) wouldAskAi.push(pair.workPage);
    if (pair.fix) fixPages.push(pair.workPage);
    const problems = pair.readingProblems;
    if (problems && (problems.base.length || problems.work.length)) readingProblems.push({ workPage: pair.workPage, basePage: pair.basePage, base: problems.base, work: problems.work });
    for (const finding of pair.findings) {
      total++; if (finding.listed) listed++; if (finding.needsFix) needsFix++; if (finding.reference) reference++;
      tally(bySeverity, finding.severity); tally(byRule, finding.rule); tally(byRuleSeverity, `${finding.rule} ${finding.severity}`);
      const shape = shapes.get(finding.shape) ?? { shape: finding.shape, count: 0, rule: finding.rule, severity: {}, needsFix: 0, pages: new Set() };
      shape.count++; tally(shape.severity, finding.severity); if (finding.needsFix) shape.needsFix++; shape.pages.add(pair.workPage);
      shapes.set(finding.shape, shape);
    }
  }
  const times = result.pairs.filter(pair => !pair.fromCache).map(pair => pair.ms), slowest = [...result.pairs].sort((a, b) => b.ms - a.ms)[0];
  return {
    base: result.base, work: result.work, pages: result.pages, sameFile: result.sameFile, scope: result.scope,
    paired: result.pairs.length, unpairedBasePages: result.unpairedBasePages, unpairedWorkPages: result.unpairedWorkPages.map(row => row.workPage), pairedBy,
    results: { byOutcome: outcomes, byLabel: labels, pagesToFix: fixPages, pagesNotIdentical: notIdentical.length },
    findings: { total, listed, pastTheListOf40: total - listed, needsFix, reference, bySeverity, byRule, byRuleSeverity,
      byShape: [...shapes.values()].sort((a, b) => b.count - a.count).map(shape => ({ shape: shape.shape, count: shape.count, rule: shape.rule, severity: shape.severity, needsFix: shape.needsFix, pages: shape.pages.size })) },
    notIdentical, readingProblems, failed, wouldAskAi,
    timing: { openMs: result.timing.openMs, pairingMs: result.timing.pairingMs, crossMs: result.cross?.ms ?? 0,
      compareMs: { pages: times.length, total: times.reduce((sum, ms) => sum + ms, 0), mean: times.length ? Math.round(times.reduce((sum, ms) => sum + ms, 0) / times.length) : 0, median: median(times), max: slowest?.ms ?? 0, maxPage: slowest?.workPage ?? 0 },
      reportMs: result.pairs.reduce((sum, pair) => sum + (pair.reportMs ?? 0), 0), fromCache: result.pairs.filter(pair => pair.fromCache).length },
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const out = path.resolve(ROOT, options.out), basePath = path.resolve(options.base), workPath = path.resolve(options.work);
  if (out !== EVAL_ROOT && !out.startsWith(EVAL_ROOT + path.sep)) throw new Error(`--out must lie inside ${path.relative(ROOT, EVAL_ROOT)} (git-ignored): the results hold real part and line names`);
  for (const file of [basePath, workPath]) if (!fs.existsSync(file)) throw new Error(`no such PDF: ${file}`);
  fs.mkdirSync(path.join(out, 'cache'), { recursive: true });
  const logFiles = [path.join(out, 'run.log'), path.join(EVAL_ROOT, 'pairs', 'runs.log')];
  fs.mkdirSync(path.join(EVAL_ROOT, 'pairs'), { recursive: true });
  const log = line => { const text = `${new Date().toISOString()} [${path.basename(out)}] ${line}`; console.log(text); for (const file of logFiles) fs.appendFileSync(file, text + '\n'); };
  const names = { base: path.basename(basePath), work: path.basename(workPath) };
  log(`start: base=${names.base} work=${names.work}${options.self ? ' (self)' : ''} pages=${options.pages || 'all'} shots=${options.shots || 'no'} trace=${options.trace} fresh=${options.fresh}`);
  if (options.fresh) for (const file of fs.readdirSync(path.join(out, 'cache'))) fs.rmSync(path.join(out, 'cache', file));

  const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || path.join(ROOT, '../qa-tools'), 'package.json'))('playwright');
  const { createServer } = await import('vite');
  const cacheDir = path.join(EVAL_ROOT, 'vite-cache-pairs');
  let server, browser;
  try {
    server = await createServer({
      configFile: false, root: ROOT, cacheDir, logLevel: 'warn', clearScreen: false,
      resolve: { alias: [{ find: '@', replacement: path.join(ROOT, 'src') }] },
      worker: { format: 'es' },
      optimizeDeps: { entries: ['scripts/circuit-eval/pairs/page.ts'], include: ['pdfjs-dist'] },
      server: { host: '127.0.0.1', port: options.port, strictPort: true, watch: null, hmr: false, fs: { allow: [ROOT, fs.realpathSync(path.join(ROOT, 'node_modules'))] } },
      plugins: [{ name: 'pairs-rig', configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          const url = new URL(req.url, 'http://pairs.local');
          if (url.pathname === PAGE_URL) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>pairs rig</title><body><script type="module" src="${PAGE_MODULE}"></script></body></html>`);
            return;
          }
          // What the page made (pictures, traces, each page's reading) is written here, inside the output folder only.
          if (url.pathname === '/__pairs/sink' && req.method === 'POST') {
            const name = url.searchParams.get('name') || '';
            if (!/^[\w.-]+(?:\/[\w.-]+)?$/.test(name) || name.includes('..')) { res.statusCode = 400; res.end('bad name'); return; }
            const chunks = [];
            req.on('data', chunk => chunks.push(chunk));
            req.on('end', () => {
              try { const file = path.join(out, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat(chunks)); res.end('ok'); }
              catch (failure) { res.statusCode = 500; res.end(String(failure)); }
            });
            return;
          }
          next();
        });
      } }],
    });
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const extraBrowserArgs = (process.env.PAIRS_BROWSER_ARGS || '').split(/\s+/).filter(Boolean);
    const launch = channel => chromium.launch({ headless: true, ...(channel && channel !== 'chromium' ? { channel } : {}), args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--js-flags=--max-old-space-size=6144', ...extraBrowserArgs] });
    const channel = process.env.PAIRS_BROWSER_CHANNEL || 'chrome';
    if (extraBrowserArgs.length) log('extra browser arguments: ' + extraBrowserArgs.join(' '));
    try { browser = await launch(channel); } catch (failure) { log(`browser channel ${channel} did not start (${String(failure.message).split('\n')[0]}); using Playwright's own chromium`); browser = await launch('chromium'); }
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'zh-TW' });
    const refused = new Set();
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { refused.add(url.origin); return route.abort(); }
      if (url.pathname === '/__pairs/pdf/base.pdf') return route.fulfill({ status: 200, contentType: 'application/pdf', body: fs.readFileSync(basePath) });
      if (url.pathname === '/__pairs/pdf/work.pdf') return route.fulfill({ status: 200, contentType: 'application/pdf', body: fs.readFileSync(workPath) });
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(0);
    page.on('pageerror', error => log(`page error: ${error.message}`));
    page.on('console', message => { if (message.type() === 'error') log(`page console error: ${message.text().slice(0, 500)}`); });
    page.on('crash', () => log('page crashed'));
    await page.goto(origin + PAGE_URL);
    await page.waitForFunction(() => Boolean(window.pairsRig), null, { timeout: 120_000 });

    const opened = await page.evaluate(input => window.pairsRig.open(input), { baseUrl: '/__pairs/pdf/base.pdf', workUrl: '/__pairs/pdf/work.pdf', baseName: names.base, workName: names.work });
    log(`opened: base ${opened.basePages} pages, work ${opened.workPages} pages, sameFile=${opened.sameFile}, method ${opened.method}, rules ${opened.rulesVersion}, pdf.js ${opened.pdfjs} (${opened.ms} ms)`);
    const selected = options.pages ? parsePages(options.pages, opened.workPages) : undefined;
    const findingsFile = path.join(out, 'findings.json');
    let result = !options.fresh && fs.existsSync(findingsFile) ? JSON.parse(fs.readFileSync(findingsFile, 'utf8')) : null;
    const sameJob = result && result.base === names.base && result.work === names.work && JSON.stringify(result.scope.pages ?? null) === JSON.stringify(selected ?? null);
    const tracesThere = result && result.pairs.every(pair => fs.existsSync(path.join(out, pairKey(pair.basePage, pair.workPage), 'trace.json')));
    if (result && (!sameJob || (options.trace && !tracesThere))) result = null;

    if (result) log('findings.json of this job is already there: the comparison is not run again (use --fresh to run it again)');
    else {
      const pairing = await page.evaluate(() => window.pairsRig.pair());
      const matched = pairing.rows.filter(row => row.basePage);
      log(`paired: ${matched.length} of ${opened.workPages} working pages have a reference page; reference pages left over: ${pairing.unpairedBase.join(',') || 'none'} (${pairing.ms} ms)`);
      if (pairing.matcherSelfCheck) log(`matcher on the file against itself: ${pairing.matcherSelfCheck.length ? `${pairing.matcherSelfCheck.length} pages not matched to themselves: ${JSON.stringify(pairing.matcherSelfCheck)}` : 'every page matched to itself'}`);
      const run = matched.filter(row => !selected || selected.includes(row.workPage));
      let done = 0;
      for (const row of run) {
        const key = pairKey(row.basePage, row.workPage), cacheFile = path.join(out, 'cache', `diff-${key}.json`);
        const traceWanted = options.trace;
        let outcome;
        if (fs.existsSync(cacheFile)) outcome = { ...(await page.evaluate(input => window.pairsRig.restore(input), { workPage: row.workPage, json: fs.readFileSync(cacheFile, 'utf8'), trace: traceWanted })), kept: true };
        else outcome = await page.evaluate(input => window.pairsRig.compare(input), { workPage: row.workPage, trace: traceWanted, cache: true });
        done++;
        log(`compared ${done}/${run.length}: work p${row.workPage} with base p${row.basePage} ${outcome.ok ? 'ok' : 'FAILED'} ${outcome.ms} ms${outcome.kept ? ' (kept from the interrupted run)' : ''}${outcome.error ? ` ${outcome.error.split('\n')[0]}` : ''}`);
      }
      const finished = await page.evaluate(input => window.pairsRig.finish(input), { selected });
      let commit = '';
      try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
      result = { kind: 'pairs-rig-findings', madeAt: new Date().toISOString(), base: names.base, work: names.work, sameFile: opened.sameFile, pages: { base: opened.basePages, work: opened.workPages },
        scope: { pages: selected ?? null, ai: false }, product: { commit, method: opened.method, rulesVersion: opened.rulesVersion, pdfjs: opened.pdfjs, browser: `${browser.browserType().name()} ${browser.version()}`, devicePixelRatio: opened.devicePixelRatio },
        pairing: { rows: pairing.rows, textReadFailed: pairing.textReadFailed, artworkRead: pairing.artwork, matcherSelfCheck: pairing.matcherSelfCheck },
        timing: { openMs: opened.ms, pairingMs: pairing.ms }, cross: finished.cross,
        pairs: finished.pairs, notInRun: finished.notInRun, unpairedBasePages: finished.unpairedBasePages, unpairedWorkPages: finished.unpairedWorkPages };
      fs.writeFileSync(findingsFile, JSON.stringify(result, null, 1));
      // The comparison is whole: the kept readings are not needed any more (PAIRS_KEEP_CACHE=1 keeps them, for checking that a resumed run says the same).
      if (process.env.PAIRS_KEEP_CACHE !== '1') for (const file of fs.readdirSync(path.join(out, 'cache'))) fs.rmSync(path.join(out, 'cache', file));
    }
    const summary = summarize(result);
    fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1));
    log(`result: ${summary.paired} pairs; outcomes ${JSON.stringify(summary.results.byOutcome)}; findings ${summary.findings.total} (to fix ${summary.findings.needsFix}; ${JSON.stringify(summary.findings.bySeverity)}); not identical ${summary.notIdentical.length}; failed ${summary.failed.length}; compare ${summary.timing.compareMs.mean} ms mean, ${summary.timing.compareMs.median} ms median, ${summary.timing.compareMs.max} ms max (p${summary.timing.compareMs.maxPage})`);

    if (options.shots) {
      const wanted = result.pairs.filter(pair => options.shots === 'all' || pair.findings.length);
      let made = 0, shotMs = 0;
      for (const pair of wanted) {
        const dir = path.join(out, pairKey(pair.basePage, pair.workPage)), mark = path.join(dir, 'shots.done');
        if (!options.fresh && fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').trim() === String(pair.findings.length)) { made++; continue; }
        const findings = pair.findings.map(finding => ({ n: finding.n, id: finding.id, tag: finding.tag, severity: finding.severity, needsFix: finding.needsFix, officialBox: finding.officialBox, workingBox: finding.workingBox }));
        const shot = await page.evaluate(input => window.pairsRig.shots(input), { basePage: pair.basePage, workPage: pair.workPage, findings });
        fs.writeFileSync(mark, String(pair.findings.length));
        made++; shotMs += shot.ms;
        log(`pictures ${made}/${wanted.length}: work p${pair.workPage} / base p${pair.basePage}: ${shot.files} files, ${shot.ms} ms, text shift ${shot.textShift.dx},${shot.textShift.dy}${shot.textShift.used ? ' (used)' : ''}`);
      }
      log(`pictures done for ${made} pairs (${shotMs} ms this run)`);
    }
    if (refused.size) log(`requests to other hosts refused: ${[...refused].join(', ')}`);
    log('done');
  } finally {
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  }
}

main().catch(failure => { console.error(failure?.stack ?? failure); process.exitCode = 1; });
