/**
 * Mutation benchmark: how well the product's schematic PDF comparison (料號申請 → 線路修改 → AI 比對新舊版, 用 AI 複查 off)
 * finds one known change. A real page is compared with a copy of itself in which exactly one thing was changed on
 * purpose, and what the product then lists is scored against the truth.
 *
 *   node scripts/circuit-eval/mutation/run.cjs --doc <id> <pdf> <pages> [--doc <id> <pdf> <pages> ...]
 *        [--out tmp/codex-circuit-eval/mutation] [--per 6] [--seed m1] [--kinds a,b,c,d,e,f,g,h,i,j,k,z]
 *        [--workers 4] [--port 5193] [--only proof,plan,run,score,shots] [--shard 1/2] [--limit N] [--fresh]
 *
 *   --doc     a drawing: a short id of your own (letters and digits), the PDF, and its pages: "5,14,40" or "auto:5"
 *             (auto picks that many pages spread from the sparsest to the densest page that has parts)
 *   --per     how many changes of every kind on every page (where the page has that many targets)
 *   --seed    the changes are picked by a seeded generator: the same seed plans the same changes
 *   --kinds   a Ref Des renumbered, b two Ref Des swapped, c value, d line renamed, e line given another line's name,
 *             f two line names swapped, g wire to a pin removed, h wire moved to the next line, i not-fitted mark added,
 *             j two pin numbers swapped, k part removed, z control (the same word or line drawn again: nothing may be found)
 *   --only    stages to do (default all): proof = the unchanged document through the wrapper lists nothing new, and reads
 *             exactly as without it; plan = choose the changes; run = compare; score = judge; shots = pictures of the failures
 *   --shard   i/n: this process plans and runs only every n-th page (for several processes side by side; give each its own --port)
 *   --fresh   forget what an earlier run kept in the output folder
 *
 * Environment: AUDIT_QA_DIR = folder whose node_modules holds playwright (default ../qa-tools);
 *              MUTATION_BROWSER_CHANNEL = chrome (default) | chromium | msedge.
 *
 * Output (under --out, which must lie inside the git-ignored tmp/codex-circuit-eval/): run.log, docs.json, baseline/,
 * proof.json, plan/ (one file a page), raw/ (one file a change), results.json, summary.json, summary.md, failures/*.png.
 * Every file is written whole and then renamed, and a change whose file is there is not run again: a stopped run goes on
 * where it stopped, and two processes on one folder do not spoil each other's files.
 *
 * The PDFs never leave this computer: the page gets them from Playwright (route.fulfill with the file's bytes), every
 * request to another host is refused, and nothing but the output folder is written.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const { scoreAll } = require('./score.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const EVAL_ROOT = path.join(ROOT, 'tmp', 'codex-circuit-eval');
const PAGE_URL = '/__mut/';
const PAGE_MODULE = '/scripts/circuit-eval/mutation/page.ts';
const ALL_KINDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'z'];
const STAGES = ['proof', 'plan', 'run', 'score', 'shots'];

function parseArgs(argv) {
  const options = { docs: [], out: path.join('tmp', 'codex-circuit-eval', 'mutation'), per: 6, seed: 'm1', kinds: ALL_KINDS, workers: 4, port: 5193, only: STAGES, shard: [1, 1], limit: 0, fresh: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index], next = () => { const value = argv[++index]; if (value === undefined) throw new Error(`${arg} needs a value`); return value; };
    if (arg === '--doc') { const id = next(), pdf = next(), pages = next(); if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error(`--doc: the id "${id}" must be letters and digits`); options.docs.push({ id, pdf: path.resolve(pdf), pages }); }
    else if (arg === '--out') options.out = next();
    else if (arg === '--per') options.per = Number(next());
    else if (arg === '--seed') options.seed = next();
    else if (arg === '--kinds') options.kinds = next().split(',').map(kind => kind.trim()).filter(Boolean);
    else if (arg === '--workers') options.workers = Number(next());
    else if (arg === '--port') options.port = Number(next());
    else if (arg === '--only') options.only = next().split(',').map(stage => stage.trim()).filter(Boolean);
    else if (arg === '--shard') { const match = /^(\d+)\/(\d+)$/.exec(next()); if (!match || Number(match[1]) < 1 || Number(match[1]) > Number(match[2])) throw new Error('--shard: write it as 1/2'); options.shard = [Number(match[1]), Number(match[2])]; }
    else if (arg === '--limit') options.limit = Number(next());
    else if (arg === '--fresh') options.fresh = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!options.docs.length) throw new Error('--doc <id> <pdf> <pages> is required at least once');
  if (new Set(options.docs.map(doc => doc.id)).size !== options.docs.length) throw new Error('--doc: every id must be different');
  for (const kind of options.kinds) if (!ALL_KINDS.includes(kind)) throw new Error(`--kinds: there is no kind ${kind}`);
  for (const stage of options.only) if (!STAGES.includes(stage)) throw new Error(`--only: there is no stage ${stage}`);
  if (!(options.per >= 1) || !(options.workers >= 1)) throw new Error('--per and --workers must be 1 or more');
  if (options.port === 5180) throw new Error('port 5180 belongs to the preview server');
  return options;
}

function writeWhole(file, text) {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temporary, text);
  fs.renameSync(temporary, file);
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const hashOf = value => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const pageName = (doc, page) => `${doc}-p${String(page).padStart(3, '0')}`;

/** Pages spread from the sparsest to the densest page that has parts to change. */
function pickPages(baseline, count) {
  const usable = baseline.filter(page => !page.error && page.parts >= 4 && page.pins >= 10 && !(page.problems && (page.problems.base.length || page.problems.work.length))).sort((a, b) => a.pins - b.pins || a.page - b.page);
  const pool = usable.length >= count ? usable : baseline.filter(page => !page.error && page.parts >= 1).sort((a, b) => a.pins - b.pins || a.page - b.page);
  const picked = new Set();
  for (let index = 0; index < count && pool.length; index++) {
    let at = Math.min(pool.length - 1, Math.floor((index + 0.5) / count * pool.length));
    while (picked.has(pool[at].page) && at < pool.length - 1) at++;
    picked.add(pool[at].page);
  }
  return [...picked].sort((a, b) => a - b);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const out = path.resolve(ROOT, options.out);
  if (out !== EVAL_ROOT && !out.startsWith(EVAL_ROOT + path.sep)) throw new Error(`--out must lie inside ${path.relative(ROOT, EVAL_ROOT)} (git-ignored): the results hold real part and line names`);
  for (const doc of options.docs) if (!fs.existsSync(doc.pdf)) throw new Error(`no such PDF: ${doc.pdf}`);
  if (options.fresh) for (const name of ['plan', 'raw', 'failures', 'baseline']) fs.rmSync(path.join(out, name), { recursive: true, force: true });
  for (const name of ['plan', 'raw', 'failures', 'baseline']) fs.mkdirSync(path.join(out, name), { recursive: true });
  const logFile = path.join(out, 'run.log');
  const log = line => { const text = `${new Date().toISOString()} ${line}`; console.log(text); fs.appendFileSync(logFile, text + '\n'); };
  const does = stage => options.only.includes(stage);
  log(`start: docs=${options.docs.map(doc => `${doc.id}:${doc.pages}`).join(' ')} per=${options.per} seed=${options.seed} kinds=${options.kinds.join('')} workers=${options.workers} only=${options.only.join(',')} shard=${options.shard.join('/')} fresh=${options.fresh}`);

  const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR || path.join(ROOT, '../qa-tools'), 'package.json'))('playwright');
  const { createServer } = await import('vite');
  const timing = {}, clock = async (name, work) => { const started = Date.now(); try { return await work(); } finally { timing[name] = (timing[name] ?? 0) + Math.round((Date.now() - started) / 100) / 10; } };
  let server, browser;
  const workers = [];
  try {
    server = await createServer({
      configFile: false, root: ROOT, cacheDir: path.join(EVAL_ROOT, 'vite-cache-mutation'), logLevel: 'warn', clearScreen: false,
      resolve: { alias: [{ find: '@', replacement: path.join(ROOT, 'src') }] },
      worker: { format: 'es' },
      optimizeDeps: { entries: ['scripts/circuit-eval/mutation/page.ts'], include: ['pdfjs-dist'] },
      server: { host: '127.0.0.1', port: options.port, strictPort: true, watch: null, hmr: false, fs: { allow: [ROOT, fs.realpathSync(path.join(ROOT, 'node_modules'))] } },
      plugins: [{ name: 'mutation-rig', configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          const url = new URL(req.url, 'http://mutation.local');
          if (url.pathname === PAGE_URL) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>mutation rig</title><body><script type="module" src="${PAGE_MODULE}"></script></body></html>`);
            return;
          }
          // The pictures the page makes are written here, inside the output folder only.
          if (url.pathname === '/__mut/sink' && req.method === 'POST') {
            const name = url.searchParams.get('name') || '';
            if (!/^[\w.-]+(?:\/[\w.-]+)?$/.test(name) || name.includes('..')) { res.statusCode = 400; res.end('bad name'); return; }
            const chunks = [];
            req.on('data', chunk => chunks.push(chunk));
            req.on('end', () => { try { writeWhole(path.join(out, name), Buffer.concat(chunks)); res.end('ok'); } catch (failure) { res.statusCode = 500; res.end(String(failure)); } });
            return;
          }
          next();
        });
      } }],
    });
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const launch = channel => chromium.launch({ headless: true, ...(channel && channel !== 'chromium' ? { channel } : {}), args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--js-flags=--max-old-space-size=6144'] });
    const channel = process.env.MUTATION_BROWSER_CHANNEL || 'chrome';
    try { browser = await launch(channel); } catch (failure) { log(`browser channel ${channel} did not start (${String(failure.message).split('\n')[0]}); using Playwright's own chromium`); browser = await launch('chromium'); }
    const refused = new Set(), pdfOf = new Map(options.docs.map(doc => [`/__mut/pdf/${doc.id}.pdf`, doc.pdf]));
    const docList = options.docs.map(doc => ({ id: doc.id, url: `/__mut/pdf/${doc.id}.pdf`, name: path.basename(doc.pdf) }));
    let openedInfo = null;

    /** One tab of its own (its own renderer process), with every drawing open; made again when it breaks. */
    const makeWorker = id => ({
      id, context: null, page: null,
      async ready() {
        if (this.page) return;
        this.context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'zh-TW' });
        await this.context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) { refused.add(url.origin); return route.abort(); }
          const pdf = pdfOf.get(url.pathname);
          if (pdf) return route.fulfill({ status: 200, contentType: 'application/pdf', body: fs.readFileSync(pdf) });
          return route.continue();
        });
        const page = await this.context.newPage();
        page.setDefaultTimeout(0);
        page.on('pageerror', error => log(`[w${id}] page error: ${error.message.slice(0, 400)}`));
        page.on('console', message => { if (message.type() === 'error') log(`[w${id}] page console error: ${message.text().slice(0, 400)}`); });
        page.on('crash', () => log(`[w${id}] page crashed`));
        await page.goto(origin + PAGE_URL);
        await page.waitForFunction(() => Boolean(window.mutationRig), null, { timeout: 180_000 });
        openedInfo = await page.evaluate(input => window.mutationRig.open(input), { docs: docList });
        this.page = page;
      },
      async call(method, input) { await this.ready(); return this.page.evaluate(([name, value]) => window.mutationRig[name](value), [method, input]); },
      async reset() { const context = this.context; this.context = null; this.page = null; await context?.close().catch(() => {}); },
    });
    for (let id = 0; id < options.workers; id++) workers.push(makeWorker(id));

    /** Every task done once by whichever tab is free; a task that breaks its tab is tried once more in a new one. */
    async function pool(label, tasks, handler, failed) {
      let next = 0, done = 0;
      const started = Date.now(), step = Math.max(1, Math.round(tasks.length / 20));
      await Promise.all(workers.slice(0, Math.max(1, Math.min(workers.length, tasks.length))).map(async worker => {
        for (;;) {
          const index = next++;
          if (index >= tasks.length) return;
          try { await handler(worker, tasks[index]); }
          catch (failure) {
            log(`[w${worker.id}] ${label}: a task failed (${String(failure?.message ?? failure).split('\n')[0].slice(0, 300)}); trying it once more in a new tab`);
            await worker.reset();
            try { await handler(worker, tasks[index]); }
            catch (again) { await worker.reset(); if (!failed) throw again; failed(tasks[index], String(again?.message ?? again).slice(0, 600)); }
          }
          done++;
          if (done % step === 0 || done === tasks.length) log(`${label}: ${done}/${tasks.length} (${Math.round((Date.now() - started) / 1000)} s)`);
        }
      }));
    }

    // ---- the unchanged documents: the baseline every result is measured against, and the proof that the wrapper adds nothing
    const baselines = {};
    await clock('baselineAndProof', () => pool('baseline', options.docs, async (worker, doc) => {
      const file = path.join(out, 'baseline', `${doc.id}.json`), kept = readJson(file);
      const useKept = kept && kept.pdf === path.basename(doc.pdf) && !does('proof');
      const started = Date.now();
      const pages = useKept ? kept.pages : await worker.call('baseline', { doc: doc.id });
      if (!useKept) writeWhole(file, JSON.stringify({ pdf: path.basename(doc.pdf), ms: Date.now() - started, pages }, null, 1));
      baselines[doc.id] = pages;
      const auto = /^auto:(\d+)$/.exec(doc.pages);
      doc.picked = auto ? pickPages(pages, Number(auto[1])) : doc.pages.split(',').map(Number);
      for (const page of doc.picked) if (!(page >= 1 && page <= pages.length)) throw new Error(`--doc ${doc.id}: page ${page} is outside 1-${pages.length}`);
      const total = pages.reduce((sum, page) => sum + page.ms, 0), withFindings = pages.filter(page => page.findings).length;
      log(`baseline ${doc.id}: ${pages.length} pages${useKept ? ' (kept)' : ` compared with themselves in ${Math.round(total / 1000)} s`}; ${withFindings} pages list something even unchanged (${pages.reduce((sum, page) => sum + page.findings, 0)} findings, ${pages.reduce((sum, page) => sum + page.needsFix, 0)} to fix); pages used: ${doc.picked.join(',')} (parts ${doc.picked.map(page => pages[page - 1].parts).join(',')}; pins ${doc.picked.map(page => pages[page - 1].pins).join(',')})`);
      if (does('proof')) {
        const proof = await worker.call('proof', { doc: doc.id, pages: doc.picked });
        const kept2 = readJson(path.join(out, 'proof.json')) ?? {};
        kept2[doc.id] = proof;
        writeWhole(path.join(out, 'proof.json'), JSON.stringify(kept2, null, 1));
        const same = proof.pages.filter(page => page.sameAsUnwrapped).length, repeat = proof.pages.filter(page => page.sameWhenRepeated).length;
        log(`proof ${doc.id}: through the wrapper ${same}/${proof.pages.length} pages read exactly as without it; read twice, ${repeat}/${proof.pages.length} give the same reading; summarising the unchanged document twice lists the same: ${proof.summaryStable}${same < proof.pages.length ? `; DIFFERENT on pages ${proof.pages.filter(page => !page.sameAsUnwrapped).map(page => page.page).join(',')}` : ''}${repeat < proof.pages.length ? `; not repeatable on pages ${proof.pages.filter(page => !page.sameWhenRepeated).map(page => `${page.page} (${(page.differsWhenRepeated ?? []).join('+')}; without the wrapper the same twice: ${page.unwrappedSameTwice})`).join(',')}` : ''}`);
      }
    }));
    let commit = '';
    try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
    const product = { commit, method: openedInfo?.method, rulesVersion: openedInfo?.rulesVersion, pdfjs: openedInfo?.pdfjs, browser: `${browser.browserType().name()} ${browser.version()}` };
    const docsFile = path.join(out, 'docs.json');
    const saveDocs = () => writeWhole(docsFile, JSON.stringify({ seed: options.seed, per: options.per, kinds: options.kinds, product, timing, docs: options.docs.map(doc => ({ id: doc.id, name: path.basename(doc.pdf), pages: doc.picked, allPages: baselines[doc.id].length })) }, null, 1));
    saveDocs();
    log(`product: commit ${product.commit}, method ${product.method}, rules ${product.rulesVersion}, pdf.js ${product.pdfjs}, ${product.browser}`);

    const allPages = options.docs.flatMap(doc => doc.picked.map(page => ({ doc: doc.id, page })));
    const mine = allPages.filter((_, index) => index % options.shard[1] === options.shard[0] - 1);
    const planFile = task => path.join(out, 'plan', `${pageName(task.doc, task.page)}.json`);
    const planKey = { seed: options.seed, per: options.per, kinds: options.kinds.join('') };

    // ---- plan: the changes of every page, chosen once
    if (does('plan')) await clock('plan', async () => {
      const todo = mine.filter(task => { const kept = readJson(planFile(task)); return !kept || JSON.stringify(kept.key) !== JSON.stringify(planKey); });
      if (todo.length < mine.length) log(`plan: ${mine.length - todo.length} pages are planned already`);
      await pool('plan', todo, async (worker, task) => {
        const planned = await worker.call('plan', { doc: task.doc, page: task.page, kinds: options.kinds, per: options.per, seed: options.seed });
        const mutations = planned.mutations.map(mutation => ({ ...mutation, hash: hashOf([mutation.spec, mutation.truth]) }));
        writeWhole(planFile(task), JSON.stringify({ doc: task.doc, page: task.page, key: planKey, size: planned.size, ms: planned.ms, stats: planned.stats, mutations }, null, 1));
        log(`planned ${pageName(task.doc, task.page)}: ${mutations.length} changes in ${Math.round(planned.ms / 1000)} s (${planned.stats.map(stat => `${stat.kind}${stat.made}${stat.unseen ? `(-${stat.unseen})` : ''}`).join(' ')})`);
      });
    });

    // ---- run: each change compared, what is new against the unchanged document kept
    const plans = mine.map(task => readJson(planFile(task))).filter(Boolean);
    let mutations = plans.flatMap(plan => plan.mutations.map(mutation => ({ ...mutation, size: plan.size })));
    if (options.limit) mutations = mutations.filter((_, index) => index % Math.ceil(mutations.length / options.limit) === 0);
    const rawFile = id => path.join(out, 'raw', `${id}.json`);
    if (does('run')) await clock('run', async () => {
      const todo = mutations.filter(mutation => readJson(rawFile(mutation.id))?.planHash !== mutation.hash);
      log(`run: ${mutations.length} changes planned on ${plans.length} pages, ${mutations.length - todo.length} done already, ${todo.length} to do`);
      await pool('run', todo, async (worker, mutation) => {
        const result = await worker.call('run', { doc: mutation.doc, mutation });
        writeWhole(rawFile(mutation.id), JSON.stringify({ id: mutation.id, planHash: mutation.hash, at: new Date().toISOString(), result }));
      }, (mutation, error) => { writeWhole(rawFile(mutation.id), JSON.stringify({ id: mutation.id, planHash: mutation.hash, at: new Date().toISOString(), result: { id: mutation.id, error } })); log(`run: ${mutation.id} failed twice: ${error.split('\n')[0]}`); });
    });

    // ---- score, then pictures of what was missed or boxed badly
    if (does('score') || does('shots')) {
      saveDocs();
      const scored = await clock('score', async () => scoreAll(out, log));
      if (scored.missing.length) log(`score: ${scored.missing.length} planned changes have no result yet (run again without --only, or the other shards)`);
      if (does('shots')) await clock('shots', async () => {
        const byId = new Map(mutations.map(mutation => [mutation.id, mutation]));
        const wanted = scored.rows.filter(row => ['miss', 'indirect', 'loose-only', 'detected-bad-box', 'control-noise'].includes(row.status) && byId.has(row.id));
        const shotFile = id => path.join(out, 'failures', `${id}.png`), markOf = row => hashOf([byId.get(row.id).hash, row.status, row.findings.map(finding => [finding.title, finding.workingBox, finding.officialBox])]);
        const marks = readJson(path.join(out, 'failures', 'index.json')) ?? {};
        const todo = wanted.filter(row => !fs.existsSync(shotFile(row.id)) || marks[row.id] !== markOf(row));
        // Pictures of changes that are no longer failures are taken away, so the folder shows what fails now.
        for (const name of fs.readdirSync(path.join(out, 'failures'))) if (name.endsWith('.png') && options.shard[1] === 1 && !options.limit && !wanted.some(row => `${row.id}.png` === name)) fs.rmSync(path.join(out, 'failures', name));
        log(`pictures: ${wanted.length} changes missed or boxed badly, ${wanted.length - todo.length} pictures are there already`);
        const label = { miss: '完全沒抓到', indirect: '只列出後果（沒指出改的地方）', 'loose-only': '只在附近（框沒圈到，也沒寫出名字）', 'detected-bad-box': '有抓到，但框不準', 'control-noise': '對照組卻有回報' };
        await pool('pictures', todo, async (worker, row) => {
          const mutation = byId.get(row.id), onPage = row.findings.filter(finding => finding.page === row.page);
          const shown = [...onPage.filter(finding => finding.matched), ...onPage.filter(finding => finding.related), ...onPage.filter(finding => !finding.matched && !finding.related && !finding.standing), ...onPage.filter(finding => finding.standing)].slice(0, 12);
          const boxes = shown.flatMap((finding, index) => [finding.workingBox ? { side: 'work', box: finding.workingBox, tag: String(index + 1), needsFix: finding.needsFix } : null, finding.officialBox ? { side: 'base', box: finding.officialBox, tag: String(index + 1), needsFix: finding.needsFix } : null]).filter(Boolean);
          const lines = [`改了什麼：${row.what}`, ...shown.slice(0, 5).map((finding, index) => `${index + 1}. [${finding.severity}${finding.needsFix ? '・必修' : ''}${finding.matched ? '' : finding.related ? '・後果' : finding.standing ? '・固定項目' : '・無關'}] ${finding.title.slice(0, 150)}`),
            ...(row.findings.length > shown.length || shown.length > 5 ? [`（這一題新的回報共 ${row.findings.length} 項，其中別頁 ${row.findings.filter(finding => finding.page !== row.page).length} 項）`] : [])];
          await worker.call('shots', { doc: mutation.doc, mutation, marks: boxes, name: `failures/${row.id}.png`, status: label[row.status], lines });
          marks[row.id] = markOf(row);
        });
        writeWhole(path.join(out, 'failures', 'index.json'), JSON.stringify(marks));
      });
    }
    saveDocs();
    if (does('score')) scoreAll(out);
    if (refused.size) log(`requests to other hosts refused: ${[...refused].join(', ')}`);
    log(`done; seconds by stage: ${JSON.stringify(timing)}`);
  } finally {
    for (const worker of workers) await worker.reset();
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  }
}

main().catch(failure => { console.error(failure?.stack ?? failure); process.exitCode = 1; });
