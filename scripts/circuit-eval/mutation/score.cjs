/**
 * Mutation benchmark, the scoring. Reads what run.cjs kept (plan/ = every planned change with its truth, raw/ = what the
 * product listed for it that it did not list for the unchanged document) and writes results.json, summary.json and
 * summary.md. Nothing here reads a PDF or compares anything: it only judges the product's findings against the truth,
 * so the judging can be done again without running the comparison again.
 *
 *   node scripts/circuit-eval/mutation/score.cjs [--out tmp/codex-circuit-eval/mutation]
 *
 * Detected (as the task defines it): a finding the unchanged document did not have, and either its box on the checked
 * drawing is on the change (strict: the middle of a changed thing lies inside the box, or the box lies inside the changed
 * thing; loose: within 3 % of the page), or its title or evidence names the changed Ref Des or line name.
 * Counted apart: "indirect" = nothing sits on the change or names its part, but a new finding names a line the change
 * touched (a consequence is listed, the change itself is not); "standing" = a line the page lists as soon as anything on
 * it differs (the control changes, which change nothing, bring the same line), which is not held against the change.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const EVAL_ROOT = path.join(ROOT, 'tmp', 'codex-circuit-eval');
const LOOSE = 0.03, GROW = 0.01, COARSE_AREA = 0.02;
const PREFIX = /^(?:不算錯：|參考：)(?:AI 補充：)?/;
const SEVERITIES = ['critical', 'check', 'judge', 'reference'];
const LOST = { data: '讀出來的資料裡有這個不同（字、數值或腳位），但沒有列成項目', picture: '只有畫面比對看到這裡的線條不一樣，照規則不列', nothing: '比對的資料裡完全沒有這個不同' };
const SEVERITY_LABEL = { critical: '必須馬上修正', check: '必須檢查', judge: '需要判斷', reference: '參考', '': '（沒有）' };
const STATUS_LABEL = { miss: '完全沒抓到', indirect: '只列出後果（沒指出改的地方）', 'loose-only': '只在附近', 'detected-bad-box': '有抓到但框不準', error: '執行失敗', detected: '有抓到' };
const KIND_NAMES = {
  a: '位號改成沒用過的號碼', b: '相鄰兩顆同種零件位號互換', c: '電阻／電容數值改掉', d: '線名改成沒用過的新名字', e: '線名改成同頁另一條線的名字', f: '兩條線的線名互換',
  g: '拿掉接到零件腳的一段線', h: '線頭改接到隔壁那條線', i: '兩腳零件旁加不上件標示', j: '多腳零件兩個腳號互換', k: '整顆零件拿掉', z: '對照組（沒有改任何東西）',
};

const centre = box => [box.x + box.width / 2, box.y + box.height / 2];
const inside = (point, box, edge = 0) => point[0] >= box.x - edge && point[0] <= box.x + box.width + edge && point[1] >= box.y - edge && point[1] <= box.y + box.height + edge;
const grow = (box, by) => ({ x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by });
const union = boxes => { const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y)), x1 = Math.max(...boxes.map(b => b.x + b.width)), y1 = Math.max(...boxes.map(b => b.y + b.height)); return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }; };
const area = box => Math.max(0, box.width) * Math.max(0, box.height);
function iou(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / (area(a) + area(b) - shared);
}
const round = (value, digits = 4) => value === null || value === undefined || Number.isNaN(value) ? null : Number(value.toFixed(digits));
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokenTest = token => new RegExp(`(?<![A-Za-z0-9_])${escape(token)}(?![A-Za-z0-9_])`);
const plain = text => String(text ?? '').replaceAll('ˍ', '_');
const percent = (part, whole) => whole ? `${Math.round(part / whole * 100)}%` : '—';
const quantile = (values, q) => { if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]; };
const tally = (map, key) => { map[key] = (map[key] ?? 0) + 1; return map; };

/** The level the rulebook gives this change (circuitCheckRules.ts 1.5), and the rule it comes from. */
function expected(mutation) {
  const { kind, truth } = mutation, detail = truth.detail ?? {};
  if (kind === 'a') return { level: 'critical', rule: 'C1 位號改了' };
  if (kind === 'b') return detail.equivalent ? { level: 'judge', rule: 'C1 同一位置的標示互換（兩顆接同樣的線、同樣的數值，接法比不出不同）' }
    // Two parts on the same lines with different values: the wiring is the same, each number now stands by the other value.
    : detail.sameLines ? { level: 'check', rule: 'V1 零件數值（兩顆接同樣的線，位號互換後只有數值跟著換）' }
      : { level: 'critical', rule: 'C3 整顆零件接法都不同（位號對調）；只列「標示互換」時是需要判斷' };
  if (kind === 'c') return detail.notFitted ? { level: 'judge', rule: 'V1 零件數值（兩版都不上件：需要判斷）' } : { level: 'check', rule: 'V1 零件數值' };
  if (kind === 'd') return detail.crossPage ? { level: 'critical', rule: 'C2 全部頁面一起比：別頁同名的線不再和這一頁相連' } : { level: 'reference', rule: 'N1 線名改名（接法相同，只列參考）' };
  if (kind === 'e') return { level: 'critical', rule: 'N2 線名接到別條線（兩條線被接成一條）' };
  // Two names printed on this page only, exchanged: every pin is on the line it was on, the two lines are only called by
  // each other's name. Nothing to fix by the wiring; someone has to judge it.
  if (kind === 'f' && detail.crossPage === false) return { level: 'judge', rule: 'C1 同一位置的標示互換（兩個線名都只在這一頁，互換後接法相同）' };
  if (kind === 'f') return { level: 'critical', rule: detail.pair === '相鄰' ? 'N2 線名接到別條線' : 'N3 匯流排與差動對對調' };
  if (kind === 'g') {
    if (detail.readerAfter && detail.readerAfter !== '腳還在、變成沒接') return { level: 'reference', rule: `C4 只有一版讀到的腳（拿掉線以後${detail.readerAfter}）：規範只列一行參考` };
    return detail.partKind === '電阻電容' ? { level: 'reference', rule: 'C2 電阻電容有一端的線沒讀出來：規範只列一行參考' } : { level: 'critical', rule: 'C2 腳位接法' };
  }
  if (kind === 'h') return { level: 'critical', rule: 'C2 腳位接法（電阻電容：有一端接到別條線）' };
  if (kind === 'i') return { level: 'check', rule: 'V2 上件狀態' };
  if (kind === 'j') return { level: 'critical', rule: 'C2 腳位接法（兩支腳接的線對調）' };
  if (kind === 'k') return { level: 'check', rule: 'C1 版面沒重畫的頁少了位號：規範定為必須檢查（重畫的頁同一件事是必須馬上修正）' };
  return { level: '', rule: '對照組：不該有任何結果' };
}

/** Whether a finding says what was really changed, by the kind of change and the form of the title: right, partly or other. */
function described(mutation, finding, has) {
  const { kind, truth } = mutation, detail = truth.detail ?? {}, title = plain(finding.title).replace(PREFIX, '');
  const [first, second] = truth.names, ref = truth.refs[0], anyRef = truth.refs.some(has), anyName = truth.names.some(has);
  if (kind === 'a') return /^位號改了：/.test(title) && has(first) && has(second) ? 'right' : (anyName && /^(字改了：|位號對不上：|比對版[少多]了：|本頁只在)|可能是零件編號換了|標示互換/.test(title)) ? 'partly' : 'other';
  if (kind === 'b') return anyRef && /^位號改了：|標示互換|位號.*(互換|對調)|可能是零件編號換了/.test(title) ? 'right' : anyRef ? 'partly' : 'other';
  if (kind === 'c') return /數值不一樣/.test(title) && (has(ref) || (has(detail.from) && has(detail.to))) ? 'right' : /^字改了：|標示數量不一樣|一起核對|數值/.test(title) ? 'partly' : 'other';
  if (kind === 'd' || kind === 'e' || kind === 'f') {
    const family = kind === 'f' ? /線名對不上|正負接反|訊號接反|標示互換|^字改了：|線名和基準版不一樣/ : /線名對不上|^字改了：|線名和基準版不一樣|接在同一條線上|這條線兩版不一樣/;
    return family.test(title) && has(first) && has(second) ? 'right' : anyName ? 'partly' : 'other';
  }
  if (kind === 'g' || kind === 'h') return anyRef && /接的地方不一樣|接到的地方都不一樣|有一端接到別條線|腳接的地方和基準版不一樣|腳不一樣多|不接標記|這條線兩版不一樣|兩版畫的腳不一樣/.test(title) ? 'right' : anyRef ? 'partly' : 'other';
  if (kind === 'i') return /上件狀態不一樣/.test(title) ? 'right' : /不上件標示|^比對版多了：/.test(title) ? 'partly' : 'other';
  if (kind === 'j') return (anyRef && /腳接的地方不一樣|相反|腳號|接到的地方都不一樣|兩版畫的腳不一樣|這條線兩版不一樣/.test(title)) || /標示互換/.test(title) ? 'right' : anyRef || /^字改了：/.test(title) ? 'partly' : 'other';
  if (kind === 'k') return anyRef && /^比對版少了：|位號對不上：基準版|只在基準版讀到的零件編號|少了/.test(title) ? 'right' : anyRef ? 'partly' : 'other';
  return 'other';
}

/** A title with the names taken out, so the same kind of sentence counts as one form. */
function shapeOf(title) {
  const text = plain(title), prefix = PREFIX.exec(text)?.[0] ?? '', body = text.slice(prefix.length);
  const head = body.split('：')[0].replace(/[A-Za-z+#][A-Za-z0-9_+#./-]*/g, 'X').replace(/\d+/g, 'N').replace(/X(?:[、，]\s*X)+/g, 'X…').replace(/\s+/g, ' ').trim();
  return prefix + head.slice(0, 60);
}
const standingKey = finding => `${finding.page}｜${plain(finding.title)}`;

function scoreOne(mutation, raw, standing) {
  const { truth, page } = mutation, expect = expected(mutation), aspect = mutation.size ? mutation.size.height / mutation.size.width : 0.707, detail = truth.detail ?? {};
  const base = { id: mutation.id, doc: mutation.doc, page, kind: mutation.kind, what: truth.what, truth: { boxes: truth.boxes, baseBoxes: truth.baseBoxes, refs: truth.refs, names: truth.names, detail: truth.detail }, expected: expect.level, expectedRule: expect.rule };
  if (!raw || raw.error) return { ...base, status: 'error', error: raw?.error ?? 'no result', detected: { strict: false, loose: false, boxStrict: false, boxLoose: false, named: false, indirect: false }, findings: [], indirect: { count: 0, needsFix: 0, titles: [] }, collateral: { count: 0, needsFix: 0, otherPages: 0, titles: [] }, standing: 0 };
  const useNames = ['a', 'b', 'd', 'e', 'f'].includes(mutation.kind) ? truth.names : [];
  const tokens = [...new Set([...truth.refs, ...useNames])].filter(Boolean).map(tokenTest);
  // The lines a change of the wiring touched: a finding that names one of them lists a consequence of the change.
  const lineNames = [...new Set([...(detail.lineNames ?? []), ...(detail.fromNames ?? []), ...(detail.toNames ?? []), ...((detail.lines ?? []).flat())])].filter(Boolean).map(tokenTest);
  const workCentres = truth.boxes.map(centre), baseCentres = truth.baseBoxes.map(centre);
  const truthArea = [...truth.boxes.map(box => grow(box, GROW)), grow(union(truth.boxes), GROW)];
  const judged = raw.findings.map(finding => {
    const text = plain([finding.title, finding.location, finding.officialEvidence, finding.workingEvidence].join('\n')), has = token => Boolean(token) && tokenTest(String(token)).test(text);
    const samePage = finding.page === page, work = samePage ? finding.workingBox : null, official = samePage ? finding.officialBox : null;
    // On the change: the middle of a changed thing lies inside the box, or (a box smaller than the changed thing) the middle of the box lies inside the changed thing.
    const on = (box, centres, boxes, edge) => Boolean(box && (centres.some(point => inside(point, box, edge)) || boxes.some(target => inside(centre(box), target, edge))));
    const workStrict = on(work, workCentres, truth.boxes, 0), workLoose = on(work, workCentres, truth.boxes, LOOSE);
    const baseStrict = on(official, baseCentres, truth.baseBoxes, 0), baseLoose = on(official, baseCentres, truth.baseBoxes, LOOSE);
    // A finding with no box on the checked drawing (something only the reference has) is placed by its box on the reference.
    const strict = workStrict || (!work && baseStrict), loose = workLoose || (!work && baseLoose);
    const named = tokens.some(token => token.test(text)), matched = strict || loose || named;
    const related = !matched && lineNames.some(token => token.test(text));
    const box = work ?? official, centres = work ? workCentres : baseCentres;
    const distance = box && centres.length ? Math.min(...centres.map(point => { const [cx, cy] = centre(box); return Math.hypot(cx - point[0], (cy - point[1]) * aspect); })) : null;
    return { page: finding.page, title: plain(finding.title), severity: finding.severity, needsFix: finding.needsFix, rule: finding.rule, listed: finding.listed, reference: finding.reference,
      officialBox: finding.officialBox, workingBox: finding.workingBox, location: plain(finding.location), officialEvidence: plain(finding.officialEvidence).slice(0, 300), workingEvidence: plain(finding.workingEvidence).slice(0, 300),
      match: { strict, loose, named, workStrict, workLoose, baseStrict, baseLoose, matched, related, standing: !matched && !related && standing.has(standingKey(finding)) },
      described: matched ? described(mutation, finding, has) : 'other',
      box: box ? { side: work ? 'work' : 'base', distance: round(distance), area: round(area(box), 6), iou: work ? round(Math.max(...truthArea.map(target => iou(work, target)))) : null } : null,
      referenceBox: !samePage ? 'other-page' : !official ? 'none' : baseStrict ? 'same' : baseLoose ? 'near' : 'elsewhere' };
  });
  const matched = judged.filter(finding => finding.match.matched), related = judged.filter(finding => finding.match.related), fixed = judged.filter(finding => finding.match.standing);
  const others = judged.filter(finding => !finding.match.matched && !finding.match.related && !finding.match.standing);
  const rank = finding => [(finding.match.strict || finding.match.named) ? 0 : 1, { right: 0, partly: 1, other: 2 }[finding.described], SEVERITIES.indexOf(finding.severity), finding.match.strict ? 0 : 1, finding.box?.distance ?? 9];
  const ordered = [...matched].sort((a, b) => { const ra = rank(a), rb = rank(b); for (let index = 0; index < ra.length; index++) if (ra[index] !== rb[index]) return ra[index] - rb[index]; return 0; });
  const best = ordered[0] ?? null;
  const detected = { strict: matched.some(finding => finding.match.strict || finding.match.named), loose: matched.length > 0,
    boxStrict: matched.some(finding => finding.match.strict), boxLoose: matched.some(finding => finding.match.loose), named: matched.some(finding => finding.match.named), indirect: !matched.length && related.length > 0 };
  // The box a reader would look at for this change: of the findings that name it or sit on it, the one closest to it.
  const boxed = matched.filter(finding => finding.box).sort((a, b) => a.box.distance - b.box.distance)[0] ?? null;
  const coarse = Boolean(boxed && boxed.box.area >= COARSE_AREA);
  const badBox = detected.loose && mutation.kind !== 'z' && (!detected.boxStrict || coarse);
  const status = mutation.kind === 'z' ? (judged.length ? 'control-noise' : 'control-clean') : !detected.loose ? (detected.indirect ? 'indirect' : 'miss') : !detected.strict ? 'loose-only' : badBox ? 'detected-bad-box' : 'detected';
  const stages = raw.stages ?? {};
  const seen = { text: (stages.textChanges ?? []).length, value: (stages.valueChanges ?? []).length, pins: (stages.pinDifferences ?? []).length, renumbered: (stages.renumbered ?? []).length, regions: (stages.regions ?? []).length, content: (stages.contentChanges ?? []).length };
  const topSeverity = SEVERITIES.find(level => matched.some(finding => finding.severity === level)) ?? '';
  const titleLine = finding => `p${finding.page} [${finding.severity}] ${finding.title.slice(0, 140)}`;
  return { ...base, status, detected,
    best: best ? { title: best.title, severity: best.severity, needsFix: best.needsFix, rule: best.rule, described: best.described, listed: best.listed, shape: shapeOf(best.title) } : null,
    topSeverity, severityAsExpected: best ? best.severity === expect.level : false,
    // Shown lighter than the rulebook asks (a change the rulebook calls 必須馬上修正 with nothing red on it), or heavier (red on a change the rulebook does not call so).
    underRated: detected.loose && expect.level === 'critical' && !matched.some(finding => finding.needsFix), overRated: detected.loose && expect.level !== 'critical' && matched.some(finding => finding.needsFix),
    anyNeedsFix: matched.some(finding => finding.needsFix), describedRight: matched.some(finding => finding.described === 'right'), describedPartly: matched.some(finding => finding.described !== 'other'),
    box: boxed ? { ...boxed.box, strict: boxed.match.strict, referenceBox: boxed.referenceBox, coarse } : null, matchedFindings: matched.length,
    pageBefore: raw.before?.label ?? '', pageAfter: raw.after?.label ?? '', pageTurnsRed: Boolean(raw.after?.fix) && !raw.before?.fix,
    indirect: { count: related.length, needsFix: related.filter(finding => finding.needsFix).length, titles: related.slice(0, 6).map(titleLine) },
    collateral: { count: others.length, needsFix: others.filter(finding => finding.needsFix).length, otherPages: others.filter(finding => finding.page !== page).length, titles: others.slice(0, 8).map(titleLine) },
    standing: fixed.length,
    gone: (raw.gone ?? []).length, changedPages: raw.changedPages ?? [],
    // Findings the unchanged page already had but did not show (a page painted the same shows 兩版相同 and nothing else): the change brings them into view.
    revealedBaseline: raw.before?.identical && !raw.after?.identical ? raw.before.findings ?? 0 : 0,
    seenInReading: seen, lostAt: !['miss', 'indirect'].includes(status) ? '' : stages.readFailed ? '這一頁變成讀不出來' : (seen.text || seen.value || seen.pins || seen.renumbered || seen.content) ? LOST.data : seen.regions ? LOST.picture : LOST.nothing,
    stages, ms: raw.ms,
    findings: judged.map(finding => ({ page: finding.page, title: finding.title, severity: finding.severity, needsFix: finding.needsFix, rule: finding.rule, matched: finding.match.matched, strict: finding.match.strict, loose: finding.match.loose, named: finding.match.named,
      related: finding.match.related, standing: finding.match.standing, described: finding.described, box: finding.box, referenceBox: finding.referenceBox, officialBox: finding.officialBox, workingBox: finding.workingBox,
      location: finding.location, officialEvidence: finding.officialEvidence, workingEvidence: finding.workingEvidence })) };
}

function tallyGroup(rows) {
  const real = rows.filter(row => row.status !== 'error'), n = real.length, hit = real.filter(row => row.detected.loose), strict = real.filter(row => row.detected.strict);
  const boxes = hit.filter(row => row.box), distances = boxes.map(row => row.box.distance), areas = boxes.map(row => row.box.area), ious = boxes.filter(row => row.box.iou !== null).map(row => row.box.iou);
  const severity = {}, top = {}, expectedLevels = {};
  for (const row of hit) { tally(severity, row.best.severity); tally(top, row.topSeverity); }
  for (const row of real) tally(expectedLevels, row.expected);
  const shouldBeRed = real.filter(row => row.expected === 'critical'), sum = pick => real.reduce((total, row) => total + pick(row), 0);
  return {
    n, errors: rows.length - n, detectedStrict: strict.length, detectedLoose: hit.length, indirect: real.filter(row => row.status === 'indirect').length, missed: real.filter(row => row.status === 'miss').length,
    boxStrict: real.filter(row => row.detected.boxStrict).length, boxLoose: real.filter(row => row.detected.boxLoose).length, namedOnly: real.filter(row => row.detected.named && !row.detected.boxLoose).length,
    needsFix: hit.filter(row => row.anyNeedsFix).length, pageTurnsRed: real.filter(row => row.pageTurnsRed).length, bestSeverity: severity, topSeverity: top, expectedLevels,
    shouldBeRed: shouldBeRed.length, shouldBeRedAndIs: shouldBeRed.filter(row => row.anyNeedsFix).length, underRated: real.filter(row => row.underRated).length, overRated: real.filter(row => row.overRated).length,
    severityAsExpected: hit.filter(row => row.severityAsExpected).length, describedRight: hit.filter(row => row.describedRight).length, describedPartly: hit.filter(row => row.describedPartly && !row.describedRight).length,
    badBox: real.filter(row => row.status === 'detected-bad-box' || row.status === 'loose-only').length, coarseBox: boxes.filter(row => row.box.coarse).length,
    referenceBoxSame: boxes.filter(row => row.box.referenceBox === 'same').length, referenceBoxNone: boxes.filter(row => row.box.referenceBox === 'none').length, referenceBoxElsewhere: boxes.filter(row => ['near', 'elsewhere'].includes(row.box.referenceBox)).length,
    distance: { median: round(quantile(distances, 0.5)), p90: round(quantile(distances, 0.9)), max: round(quantile(distances, 1)) },
    area: { median: round(quantile(areas, 0.5), 6), p90: round(quantile(areas, 0.9), 6), max: round(quantile(areas, 1), 6) },
    iou: { median: round(quantile(ious, 0.5)), p10: round(quantile(ious, 0.1)) },
    matchedFindings: { total: sum(row => row.matchedFindings ?? 0), perDetected: hit.length ? round(hit.reduce((total, row) => total + row.matchedFindings, 0) / hit.length, 2) : 0, max: Math.max(0, ...hit.map(row => row.matchedFindings)) },
    collateral: { total: sum(row => row.collateral.count), needsFix: sum(row => row.collateral.needsFix), withAny: real.filter(row => row.collateral.count).length, withNeedsFix: real.filter(row => row.collateral.needsFix).length, perMutation: n ? round(sum(row => row.collateral.count) / n, 2) : 0 },
    consequences: { total: sum(row => row.indirect.count), needsFix: sum(row => row.indirect.needsFix) }, standing: sum(row => row.standing),
    revealedBaseline: { mutations: real.filter(row => row.revealedBaseline).length, findings: sum(row => row.revealedBaseline ?? 0) },
    lostAt: real.filter(row => ['miss', 'indirect'].includes(row.status)).reduce((map, row) => tally(map, row.lostAt), {}),
  };
}

function tableRow(name, g) {
  const levels = SEVERITIES.map(level => g.bestSeverity[level] ?? 0).join('／'), share = value => value === null ? '—' : (value * 100).toFixed(2) + '%';
  return `| ${name} | ${g.n} | ${percent(g.detectedStrict, g.n)} | ${percent(g.detectedLoose, g.n)} | ${percent(g.boxStrict, g.n)} | ${g.namedOnly} | ${g.indirect} | ${g.missed} | ${percent(g.needsFix, g.detectedLoose)} | ${levels} | ${percent(g.severityAsExpected, g.detectedLoose)} | ${g.shouldBeRed ? `${g.shouldBeRedAndIs}／${g.shouldBeRed}` : '—'} | ${g.overRated} | ${percent(g.describedRight, g.detectedLoose)} | ${g.distance.median ?? '—'}／${g.distance.p90 ?? '—'}／${g.distance.max ?? '—'} | ${share(g.area.median)}／${share(g.area.p90)}／${share(g.area.max)} | ${g.iou.median ?? '—'} | ${percent(g.referenceBoxSame, g.detectedLoose)} | ${g.collateral.perMutation}（必修 ${g.collateral.needsFix}） |`;
}
const TABLE_HEAD = ['| 分組 | 題數 | 抓到（嚴格） | 抓到（寬鬆） | 框真的圈到 | 只靠名字 | 只列後果 | 完全沒抓到 | 抓到的裡面有標必修 | 最貼切那一項的等級（必修／檢查／判斷／參考） | 等級和規範一致 | 規範說必修的題目：真的有紅色／題數 | 規範不算必修卻標紅 | 講對是什麼問題 | 框中心離真正位置（中位／第 90 百分位／最大，頁寬比例） | 框的面積佔整頁（中位／第 90 百分位／最大） | 和真正位置的重疊（IoU 中位） | 基準版的框也在同一處 | 每題多報幾項無關的 |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];

function scoreAll(out, log = () => {}) {
  const planDir = path.join(out, 'plan'), rawDir = path.join(out, 'raw');
  const plans = fs.existsSync(planDir) ? fs.readdirSync(planDir).filter(name => name.endsWith('.json')).sort().map(name => JSON.parse(fs.readFileSync(path.join(planDir, name), 'utf8'))) : [];
  const docs = fs.existsSync(path.join(out, 'docs.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'docs.json'), 'utf8')) : { docs: [] };
  const proof = fs.existsSync(path.join(out, 'proof.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'proof.json'), 'utf8')) : {};
  const wanted = new Map(docs.docs.map(doc => [doc.id, new Set(doc.pages)]));
  const loaded = [], missing = [], planStats = [];
  for (const plan of plans) {
    if (wanted.size && !wanted.get(plan.doc)?.has(plan.page)) continue;
    planStats.push({ doc: plan.doc, page: plan.page, ms: plan.ms, stats: plan.stats });
    for (const mutation of plan.mutations) {
      const file = path.join(rawDir, `${mutation.id}.json`);
      const raw = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      if (!raw || raw.planHash !== mutation.hash) { missing.push(mutation.id); continue; }
      loaded.push({ mutation: { ...mutation, size: plan.size }, raw: raw.result });
    }
  }
  // What a page lists as soon as anything on it differs: what its control changes (which change nothing) bring.
  const standing = new Map();
  for (const { mutation, raw } of loaded) if (mutation.kind === 'z' && !raw.error) { const key = `${mutation.doc} p${mutation.page}`, set = standing.get(key) ?? new Set(); for (const finding of raw.findings) set.add(standingKey(finding)); standing.set(key, set); }
  const rows = loaded.map(({ mutation, raw }) => scoreOne(mutation, raw, mutation.kind === 'z' ? new Set() : standing.get(`${mutation.doc} p${mutation.page}`) ?? new Set()));

  const real = rows.filter(row => row.kind !== 'z'), control = rows.filter(row => row.kind === 'z');
  const kinds = [...new Set(real.map(row => row.kind))].sort(), docIds = [...new Set(rows.map(row => row.doc))];
  const byKind = Object.fromEntries(kinds.map(kind => [kind, tallyGroup(real.filter(row => row.kind === kind))]));
  const byDoc = Object.fromEntries(docIds.map(doc => [doc, tallyGroup(real.filter(row => row.doc === doc))]));
  const byPage = {}; for (const row of real) (byPage[`${row.doc} p${row.page}`] ??= []).push(row);
  const byKindDoc = {}; for (const kind of kinds) for (const doc of docIds) { const group = real.filter(row => row.kind === kind && row.doc === doc); if (group.length) byKindDoc[`${kind} ${doc}`] = tallyGroup(group); }
  const shapes = new Map(), collateralShapes = new Map(), consequenceShapes = new Map();
  const count = (map, key, row) => { const entry = map.get(key) ?? { count: 0, kinds: {}, examples: [] }; entry.count++; tally(entry.kinds, row.kind); if (entry.examples.length < 3 && !entry.examples.includes(row.id)) entry.examples.push(row.id); map.set(key, entry); };
  for (const row of real) {
    if (row.best) count(shapes, `${row.kind}｜${row.best.shape}｜${row.best.severity}`, row);
    for (const finding of row.findings) {
      if (finding.related) count(consequenceShapes, `${shapeOf(finding.title)}｜${finding.severity}`, row);
      else if (!finding.matched && !finding.standing) count(collateralShapes, `${shapeOf(finding.title)}｜${finding.severity}`, row);
    }
  }
  const listed = map => [...map].sort((a, b) => b[1].count - a[1].count).map(([key, entry]) => { const parts = key.split('｜'); return { shape: parts.at(-2), severity: parts.at(-1), ...(parts.length === 3 ? { kind: parts[0] } : {}), ...entry }; });
  const standingLines = [...standing].map(([page, set]) => ({ page, lines: [...set].map(key => key.split('｜').slice(1).join('｜')) })).filter(entry => entry.lines.length);
  const times = rows.filter(row => row.ms).map(row => row.ms.compare + row.ms.finish);
  const failing = ['miss', 'indirect', 'loose-only', 'detected-bad-box', 'error'];
  const summary = {
    kind: 'mutation-benchmark-summary', madeAt: new Date().toISOString(), product: docs.product ?? null, seed: docs.seed ?? null, per: docs.per ?? null,
    docs: docs.docs, mutations: real.length, controls: control.length, notScoredYet: missing.length,
    overall: tallyGroup(real), byKind, byDoc, byKindDoc, byPage: Object.fromEntries(Object.entries(byPage).map(([key, group]) => [key, tallyGroup(group)])),
    control: { n: control.length, clean: control.filter(row => row.status === 'control-clean').length, noisy: control.filter(row => row.status === 'control-noise').map(row => ({ id: row.id, what: row.what, titles: row.findings.map(finding => `[${finding.severity}] ${finding.title}`).slice(0, 4) })) },
    standingLines, proof,
    expectedReferenceOnly: { n: real.filter(row => row.expected === 'reference').length, detected: real.filter(row => row.expected === 'reference' && row.detected.loose).length, rules: real.filter(row => row.expected === 'reference').reduce((map, row) => tally(map, row.expectedRule), {}) },
    expectedByRule: real.reduce((map, row) => { (map[row.kind] ??= {}); tally(map[row.kind], `${row.expected}｜${row.expectedRule}`); return map; }, {}),
    bestTitleForms: listed(shapes), consequenceTitleForms: listed(consequenceShapes).slice(0, 30), collateralTitleForms: listed(collateralShapes).slice(0, 40),
    plan: planStats, timing: { perMutationMs: { n: times.length, median: quantile(times, 0.5), p90: quantile(times, 0.9), max: quantile(times, 1), total: times.reduce((sum, ms) => sum + ms, 0) }, planMs: planStats.reduce((sum, plan) => sum + (plan.ms ?? 0), 0), stages: docs.timing ?? null },
    failures: real.filter(row => failing.includes(row.status)).map(row => ({ id: row.id, kind: row.kind, status: row.status, what: row.what, best: row.best?.title ?? row.indirect?.titles?.[0] ?? '', lostAt: row.lostAt })),
    underRated: real.filter(row => row.underRated).map(row => ({ id: row.id, kind: row.kind, what: row.what, best: row.best?.title ?? '', severity: row.topSeverity })),
  };
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ kind: 'mutation-benchmark-results', madeAt: summary.madeAt, product: summary.product, seed: summary.seed, docs: docs.docs, results: rows }, null, 1));
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1));

  const md = [], overall = summary.overall;
  md.push('# 改一處測驗（mutation benchmark）結果', '', `產生時間：${summary.madeAt}；題目種子：${summary.seed}；每頁每種最多 ${summary.per} 題；程式版本 ${summary.product?.commit ?? '?'}，比對方法第 ${summary.product?.method ?? '?'} 版，規範 ${summary.product?.rulesVersion ?? '?'}。`, '',
    `共 ${real.length} 題（另有對照組 ${control.length} 題），來自 ${docs.docs.map(doc => `${doc.id}（${doc.name}）第 ${doc.pages.join('、')} 頁`).join('；')}。`, '',
    '每一題：拿一頁真的圖，和「只改了一個地方的同一頁」比（整份圖一起比，沒有用 AI 複查），看程式有沒有抓到、框有沒有圈在改的地方、等級對不對、講的是不是真的問題。', '',
    '- 「抓到（嚴格）」＝有一項新的回報，它在比對版上的框圈住改動處，或標題／說明寫出被改的位號或線名。「寬鬆」＝框在改動處 3% 頁面以內也算。「框真的圈到」＝只看框，不看名字。',
    '- 「只列後果」＝沒有任何一項圈到改的地方、也沒寫出那顆零件，只有別的項目提到被影響的線名。', '- 「等級和規範一致」＝最貼切那一項的等級，和線路比對檢查規範對這種改動定的等級相同。', '');
  md.push('## 依改動種類', '', ...TABLE_HEAD, ...kinds.map(kind => tableRow(`${kind} ${KIND_NAMES[kind]}`, byKind[kind])), tableRow('**全部**', overall), '');
  md.push('## 依圖', '', ...TABLE_HEAD, ...docIds.map(doc => tableRow(doc, byDoc[doc])), '');
  md.push('## 依頁', '', '| 頁 | 題數 | 抓到（嚴格） | 抓到（寬鬆） | 框真的圈到 | 只列後果 | 完全沒抓到 | 規範說必修：真的有紅色／題數 | 每題多報 |', '|---|---|---|---|---|---|---|---|---|',
    ...Object.entries(summary.byPage).map(([key, g]) => `| ${key} | ${g.n} | ${percent(g.detectedStrict, g.n)} | ${percent(g.detectedLoose, g.n)} | ${percent(g.boxStrict, g.n)} | ${g.indirect} | ${g.missed} | ${g.shouldBeRedAndIs}／${g.shouldBeRed} | ${g.collateral.perMutation} |`), '');
  md.push('## 種類 × 圖（抓到嚴格／題數，括號內是框真的圈到）', '', `| 種類 | ${docIds.join(' | ')} |`, `|---|${docIds.map(() => '---').join('|')}|`,
    ...kinds.map(kind => `| ${kind} ${KIND_NAMES[kind]} | ${docIds.map(doc => { const g = byKindDoc[`${kind} ${doc}`]; return g ? `${g.detectedStrict}／${g.n}（框 ${g.boxStrict}）` : '—'; }).join(' | ')} |`), '');
  md.push('## 規範對每一種改動定的等級（這次題目的分佈）', '', '| 種類 | 規範的等級 | 依據 | 題數 |', '|---|---|---|---|',
    ...kinds.flatMap(kind => Object.entries(summary.expectedByRule[kind] ?? {}).map(([key, n]) => { const [level, rule] = key.split('｜'); return `| ${kind} ${KIND_NAMES[kind]} | ${SEVERITY_LABEL[level]} | ${rule} | ${n} |`; })), '');
  md.push('## 規範說必須馬上修正、畫面上卻沒有紅色的題目', '', `${overall.underRated} 題（規範定為必須馬上修正的共 ${overall.shouldBeRed} 題，其中 ${overall.shouldBeRedAndIs} 題有紅色）。`, '', '| 種類 | 題數 | 例子（題號：程式列的最貼切項目） |', '|---|---|---|',
    ...kinds.filter(kind => byKind[kind].underRated).map(kind => `| ${kind} ${KIND_NAMES[kind]} | ${byKind[kind].underRated} | ${summary.underRated.filter(row => row.kind === kind).slice(0, 3).map(row => `${row.id}：[${SEVERITY_LABEL[row.severity]}] ${row.best.slice(0, 60)}`).join('；')} |`), '');
  md.push('## 對照組與基準', '', `- ${control.length} 題把字或線換成一模一樣的（經過同一套改圖工具），其中 ${summary.control.clean} 題沒有任何新回報。`,
    ...(summary.control.noisy.length ? [`- 有新回報的 ${summary.control.noisy.length} 題：${summary.control.noisy.map(entry => `${entry.id}（${entry.titles.join('；').slice(0, 110)}）`).join('、')}`] : []),
    ...(standingLines.length ? ['- 下面這些是「這一頁只要有任何地方不一樣就會出現」的固定項目（對照組也會帶出來），評分時不算在多報裡：', ...standingLines.map(entry => `  - ${entry.page}：${entry.lines.map(line => line.slice(0, 120)).join('；')}`)] : []),
    ...Object.entries(proof).map(([doc, entry]) => `- ${doc}：沒改任何東西時，經過改圖工具包裝的頁和沒包裝的頁讀出來完全一樣的有 ${entry.pages.filter(page => page.sameAsUnwrapped).length}／${entry.pages.length} 頁${entry.pages.filter(page => !page.sameAsUnwrapped).map(page => `；第 ${page.page} 頁不一樣（不一樣的部分：${(page.differsFromUnwrapped ?? []).join('、') || '?'}；這一頁不包裝連讀兩次${page.unwrappedSameTwice === false ? '也不一樣，是程式自己每次讀的結果不同' : '是一樣的'}）`).join('')}。`), '');
  md.push('## 沒抓到的題目，是在哪一步不見的', '', '| 種類 | 沒抓到＋只列後果 | 讀出來的資料裡有（字、數值或腳位），但沒列成項目 | 只有畫面比對看到線條不一樣，照規則不列 | 比對的資料裡完全沒有 | 其他 |', '|---|---|---|---|---|---|',
    ...kinds.map(kind => { const g = byKind[kind], lost = g.lostAt, data = lost[LOST.data] ?? 0, picture = lost[LOST.picture] ?? 0, none = lost[LOST.nothing] ?? 0, all = g.missed + g.indirect; return `| ${kind} ${KIND_NAMES[kind]} | ${all} | ${data} | ${picture} | ${none} | ${all - data - picture - none} |`; }), '');
  md.push('## 原本就有、平常看不到的項目', '', `沒改任何東西時，有些頁已經有回報（例如位號重複），但因為兩版畫得一模一樣，總覽只寫「兩版相同」。一改動這一頁，這些舊項目就會跟著出現在清單裡：${overall.revealedBaseline.mutations} 題遇到，共 ${overall.revealedBaseline.findings} 項（不算在「多報」裡）。`, '');
  md.push('## 規範本來就只列參考的題目', '', `${summary.expectedReferenceOnly.n} 題照規範只會列一行參考（不算問題），其中 ${summary.expectedReferenceOnly.detected} 題有被列出來。`, ...Object.entries(summary.expectedReferenceOnly.rules).map(([rule, n]) => `- ${rule}：${n} 題`), '');
  md.push('## 抓到時最貼切那一項的標題樣子', '', '| 種類 | 標題樣子 | 等級 | 次數 | 例子 |', '|---|---|---|---|---|', ...summary.bestTitleForms.slice(0, 70).map(form => `| ${form.kind} | ${form.shape} | ${SEVERITY_LABEL[form.severity] ?? form.severity} | ${form.count} | ${form.examples.join('、')} |`), '');
  md.push('## 只列出後果的項目（提到被影響的線名，但沒指出改的地方）', '', '| 標題樣子 | 等級 | 次數 | 出現在哪些種類 | 例子 |', '|---|---|---|---|---|', ...summary.consequenceTitleForms.map(form => `| ${form.shape} | ${SEVERITY_LABEL[form.severity] ?? form.severity} | ${form.count} | ${Object.entries(form.kinds).map(([kind, n]) => `${kind}×${n}`).join(' ')} | ${form.examples.join('、')} |`), '');
  md.push('## 多報的無關項目（標題樣子）', '', `全部 ${real.length} 題裡，${overall.collateral.withAny} 題多報了無關的項目，共 ${overall.collateral.total} 項；其中標成必修的 ${overall.collateral.needsFix} 項（${overall.collateral.withNeedsFix} 題）。`, '', '| 標題樣子 | 等級 | 次數 | 出現在哪些種類 | 例子 |', '|---|---|---|---|---|', ...summary.collateralTitleForms.slice(0, 30).map(form => `| ${form.shape} | ${SEVERITY_LABEL[form.severity] ?? form.severity} | ${form.count} | ${Object.entries(form.kinds).map(([kind, n]) => `${kind}×${n}`).join(' ')} | ${form.examples.join('、')} |`), '');
  md.push('## 出題情形', '', '| 頁 | 種類 | 要幾題 | 出了幾題 | 候選 | 試了 | 讀取器沒看到改動而放棄 | 備註 |', '|---|---|---|---|---|---|---|---|',
    ...planStats.flatMap(plan => plan.stats.map(stat => `| ${plan.doc} p${plan.page} | ${stat.kind} | ${stat.wanted} | ${stat.made} | ${stat.candidates} | ${stat.tried} | ${stat.unseen} | ${stat.note} |`)), '');
  md.push('## 花多久', '', `每一題（重比一頁＋整份重新彙整）中位 ${summary.timing.perMutationMs.median} 毫秒、第 90 百分位 ${summary.timing.perMutationMs.p90} 毫秒、最久 ${summary.timing.perMutationMs.max} 毫秒；全部題目合計 ${Math.round(summary.timing.perMutationMs.total / 1000)} 秒（單線計）；出題合計 ${Math.round(summary.timing.planMs / 1000)} 秒。`, summary.timing.stages ? `各階段實際經過秒數：${JSON.stringify(summary.timing.stages)}` : '', '');
  md.push('## 沒抓到與框不準的題目', '', '每一題的圖在 failures/<題號>.png（左：基準版；右：改過的比對版；藍框＝真正改的地方；紅框＝程式標成必修的框；灰色虛線框＝其他等級的框）。', '', '| 題號 | 狀況 | 改了什麼 | 最貼切的回報 | 沒抓到時是在哪一步不見 |', '|---|---|---|---|---|',
    ...summary.failures.map(failure => `| ${failure.id} | ${STATUS_LABEL[failure.status]} | ${failure.what.slice(0, 90)} | ${failure.best.slice(0, 90)} | ${failure.lostAt} |`), '');
  fs.writeFileSync(path.join(out, 'summary.md'), md.join('\n'));
  log(`scored ${real.length} changes (+${control.length} controls): detected strict ${overall.detectedStrict}, loose ${overall.detectedLoose}, box on it ${overall.boxStrict}, only a consequence ${overall.indirect}, missed ${overall.missed}; should be red ${overall.shouldBeRedAndIs}/${overall.shouldBeRed}; controls clean ${summary.control.clean}/${control.length}; not run yet ${missing.length}`);
  return { summary, rows, missing };
}

module.exports = { scoreAll, KIND_NAMES, STATUS_LABEL };

if (require.main === module) {
  const at = process.argv.indexOf('--out'), out = path.resolve(ROOT, at >= 0 ? process.argv[at + 1] : path.join('tmp', 'codex-circuit-eval', 'mutation'));
  if (out !== EVAL_ROOT && !out.startsWith(EVAL_ROOT + path.sep)) throw new Error('--out must lie inside tmp/codex-circuit-eval');
  scoreAll(out, line => console.log(line));
}
