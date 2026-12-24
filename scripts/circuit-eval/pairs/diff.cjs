/**
 * Runs of the pair runner on the same two PDFs must say the same on every page. This lists every page where they do not.
 *
 *   node scripts/circuit-eval/pairs/diff.cjs <findings.json of run A> <findings.json of run B> [more runs ...] [--out <file under tmp/codex-circuit-eval/>]
 *
 * Compared per page pair: which reference page it was paired with, the result label, the flags and counts (the number of
 * differences left out as noise among them), and every finding (title, rule, severity, to-fix flag, evidence, both boxes).
 * Times are not compared. With more than two runs every run is held against the first, and each page says which runs
 * gave each of its variants. Exit code 1 when any page differs or the pairing does.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const EVAL_ROOT = path.join(ROOT, 'tmp', 'codex-circuit-eval');
const args = process.argv.slice(2), outAt = args.indexOf('--out');
const outFile = outAt >= 0 ? path.resolve(ROOT, args[outAt + 1] || '') : '';
const files = args.filter((_, index) => outAt < 0 || (index !== outAt && index !== outAt + 1));
if (files.length < 2) { console.error('usage: node scripts/circuit-eval/pairs/diff.cjs <findings A> <findings B> [more ...] [--out <file>]'); process.exit(2); }
if (outFile && !outFile.startsWith(EVAL_ROOT + path.sep)) { console.error('--out must lie inside tmp/codex-circuit-eval/'); process.exit(2); }

const runs = files.map(file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')));
const box = value => value ? [value.x, value.y, value.width, value.height].map(number => Number(number).toFixed(5)).join(',') : '-';
const findingKey = finding => [finding.title, finding.rule, finding.severity, finding.needsFix, finding.reference, finding.category, finding.priority, finding.certainty, finding.location, finding.officialEvidence, finding.workingEvidence, finding.suggestion, box(finding.officialBox), box(finding.workingBox)].join(' | ');
const head = pair => JSON.stringify({ basePage: pair.basePage, result: pair.result, outcome: pair.outcome, identical: pair.identical, passed: pair.passed, fix: pair.fix, counts: pair.counts, hidden: pair.hidden, readingProblems: pair.readingProblems, error: pair.error ? 'failed' : '' });
const signature = pair => pair ? `${head(pair)}\n${pair.findings.map(findingKey).join('\n')}` : 'not in this run';
/** What of the page's result is not the same, key by key (counts.local.moved: 2 / 3). */
const headDifferences = (left, right) => {
  const flat = (value, prefix, out) => { if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) flat(inner, prefix ? `${prefix}.${key}` : key, out); else out[prefix] = value; return out; };
  const a = flat(JSON.parse(head(left)), '', {}), b = flat(JSON.parse(head(right)), '', {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => a[key] !== b[key]).map(key => `${key}: ${JSON.stringify(a[key])} / ${JSON.stringify(b[key])}`);
};

const pages = runs.map(run => new Map(run.pairs.map(pair => [pair.workPage, pair])));
const allPages = [...new Set(pages.flatMap(map => [...map.keys()]))].sort((x, y) => x - y);
const differing = [];
for (const workPage of allPages) {
  const signatures = pages.map(map => signature(map.get(workPage)));
  if (new Set(signatures).size === 1) continue;
  const variants = [...new Set(signatures)].map(text => ({ runs: signatures.flatMap((value, index) => value === text ? [index + 1] : []) }));
  const other = signatures.findIndex(text => text !== signatures[0]), left = pages[0].get(workPage), right = pages[other].get(workPage);
  const why = [];
  let onlyA = [], onlyB = [];
  if (!left || !right) why.push(left ? `not in run ${other + 1}` : 'not in run 1');
  else {
    const changed = headDifferences(left, right);
    if (changed.length) why.push(`page result differs (run 1 / run ${other + 1}): ${changed.join('; ')}`);
    const keysA = left.findings.map(findingKey), keysB = right.findings.map(findingKey);
    onlyA = keysA.filter(key => !keysB.includes(key)); onlyB = keysB.filter(key => !keysA.includes(key));
    if (onlyA.length || onlyB.length) why.push(`findings differ: ${onlyA.length} only in run 1, ${onlyB.length} only in run ${other + 1}`);
    else if (keysA.join('\n') !== keysB.join('\n')) why.push('the same findings in another order');
  }
  differing.push({ workPage, basePage: left?.basePage ?? right?.basePage ?? null, variants, why, onlyA: onlyA.slice(0, 20), onlyB: onlyB.slice(0, 20) });
}
const pairing = run => JSON.stringify((run.pairing?.rows ?? []).map(row => [row.workPage, row.basePage, row.reason]));
const unpaired = run => JSON.stringify([run.unpairedBasePages, (run.unpairedWorkPages ?? []).map(row => row.workPage)]);
const report = {
  kind: 'pairs-rig-run-diff', runs: files.map(file => path.resolve(file)),
  pagesCompared: allPages.length, pagesDiffering: differing.length,
  samePairing: runs.every(run => pairing(run) === pairing(runs[0])), sameUnpaired: runs.every(run => unpaired(run) === unpaired(runs[0])),
  findings: runs.map(run => run.pairs.reduce((sum, pair) => sum + pair.findings.length, 0)),
  differing,
};
if (outFile) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(report, null, 1)); }
console.log(`runs: ${runs.length}; pages compared: ${report.pagesCompared}; pages that differ between runs: ${report.pagesDiffering}; same pairing: ${report.samePairing}; findings per run: ${report.findings.join(' / ')}`);
for (const page of differing) console.log(`  work p${page.workPage}: ${page.variants.map(variant => `runs ${variant.runs.join(',')}`).join(' | ')}: ${page.why.map(text => text.slice(0, 300)).join('; ')}`);
process.exitCode = differing.length || !report.samePairing || !report.sameUnpaired ? 1 : 0;
