import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// 2026-11-25: 「一路修到全部完成，我要百分之百正確」 — the rules found by reading the real E1.S pair (公版 E1.S_V16 against the
// user's own 1121y26) page by page as an answer key, each pinned here with the case it came from.
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const load = loader();
const diffs = () => load("src/components/circuit-changes/circuitPdfLocalDiff.ts");
const reader = () => load("src/components/circuit-changes/circuitPdfLocalDiffReader.ts");
const item = (str, x, y, width = 0.03, height = 0.006) => ({ str, x, y, width, height });
const plain = value => JSON.parse(JSON.stringify(value));

test("numbered CPU signals retain their identity on a redrawn sheet", () => {
  const k = diffs();
  const signal = token => item(token, 0.2, 0.4);
  const { changes } = k.diffCircuitPageContents([signal("CPU_RESET")], [signal("CPU_RESET_1")]);
  assert.deepEqual(plain(changes.filter(change => !change.alias).map(change => change.token)), ["CPU_RESET", "CPU_RESET_1"]);
});

test("a section of an explicitly sectioned CPU symbol can disappear while the rest of the chip remains", () => {
  const k = diffs();
  const shared = item("U42A", 0.2, 0.4), removed = item("U42B", 0.6, 0.4);
  const { changes, contents } = k.diffCircuitPageContents([shared, removed], [shared]);
  assert.deepEqual(plain(changes.map(({ token, side, item }) => [token, side, item.x])), [["U42B", "base", 0.6]]);
  assert.ok(contents.base.includes("U42B") && !contents.work.includes("U42B"), "a section can also be looked up across pages");
  assert.ok(contents.work.includes("U42"), "an unsectioned chip can still be looked up");
  const bare = item("U42", 0.5, 0.1);
  assert.deepEqual(plain(k.diffCircuitPageContents([bare, shared, removed], [bare, shared]).changes.map(change => change.token)), ["U42B"], "a repeated bare label cannot hide a unit exclusive to one page");
});

test("a longer numbered identifier in place is not an ordering suffix", () => {
  const k = diffs();
  for (const [before, after] of [["R12345", "R12345A"], ["GPIO12", "GPIO123"], ["CPUCLK1", "CPUCLK12"]]) {
    const { changes } = k.diffCircuitPageTexts([item(before, 0.2, 0.4)], [item(after, 0.2, 0.4)]);
    assert.deepEqual(plain(changes.map(change => change.kind)), ["changed"], before);
  }
});

test("a Ref Des split across touching PDF text runs matches its complete spelling in the other drawing", () => {
  const k = diffs(), whole = item("U4200", 0.2, 0.4, 0.015);
  const pieces = [item("U", 0.2, 0.4, 0.003), item("42", 0.203, 0.4, 0.006), item("00", 0.209, 0.4, 0.006)];
  const known = k.circuitRefdesWords([whole]);
  const joined = k.splitCircuitLabels(pieces, known);
  assert.deepEqual(plain(joined.map(entry => entry.str)), ["U4200"]);
  assert.ok(Math.abs(joined[0].width - whole.width) < 1e-8);
  assert.equal(k.diffCircuitPageContents([whole], joined).changes.length, 0);
  const reconstructed=k.diffCircuitPageTexts([whole],joined).changes;
  assert.equal(reconstructed.length,1);
  assert.equal(reconstructed[0].checkPlacement,"inferred-ref");
  const reconstructedSummary=k.summarizeCircuitLocalDiff({textComparable:true,graphicsComparable:true,sizeChanged:false,textChanges:reconstructed,regions:[]});
  assert.match(reconstructedSummary.findings[0].workingEvidence,/U、42、00/);
  assert.equal(reconstructedSummary.findings[0].certainty,"unclear");
  for (const different of [item("00", 0.22, 0.4, 0.006), item("00", 0.209, 0.405, 0.006)]) {
    assert.equal(k.splitCircuitLabels([...pieces.slice(0, 2), different], known).length, 3, "nearby separate labels stay separate");
  }
  assert.equal(k.splitCircuitLabels(pieces, new Set()).length, 3, "requires the complete spelling on the other sheet");
  const printed = [item("K1", .2, .4, .006), item("2", .206, .4, .003)];
  const other = [item("K12", .2, .4, .009)];
  const separate = k.splitCircuitLabels(printed, k.circuitRefdesWords(other));
  assert.deepEqual(plain(separate.map(part => part.str)), ["K1", "2"], "a complete K1 and a terminal 2 cannot be inferred to be K12");
  assert.ok(k.diffCircuitPageContents(other, separate).changes.some(change => change.token === "K1" && !change.alias));
  assert.deepEqual(plain(k.splitCircuitLabels(pieces, new Set(["U42", "U4200"])).map(part => part.str)), ["U", "42", "00"], "competing complete spellings are ambiguous");
});

test("wire and terminal label swaps stay actionable with evidence at the two original slots", () => {
  const k = diffs();
  for (const [old, next] of [["24V_1","24V_2"],["L1","L2"],["W101","W102"]]) {
    assert.equal(k.diffCircuitPageTexts([item(old,.2,.4)],[item(next,.2,.4)]).changes[0]?.kind,"changed");
    assert.deepEqual(plain(k.diffCircuitPageContents([item(old,.2,.4)],[item(next,.2,.4)]).changes.filter(change=>!change.alias).map(change=>change.token)),[old,next]);
  }
  for (const [first, second, separation] of [["13", "14", .012], ["L1", "L2", .003], ["101", "102", .02]]) {
    const before = [item(first, .2, .3, .009), item(second, .2, .3 + separation, .009)];
    const after = [{ ...before[0], str: second }, { ...before[1], str: first }];
    const diff = k.diffCircuitPageTexts(before, after);
    const input = {textComparable:true,graphicsComparable:true,sizeChanged:false,textChanges:diff.changes,regions:[]};
    for (const page of [input, {...input, redrawn:"layout",contentChanges:[],graphicsComparable:false}]) {
      const findings = k.summarizeCircuitLocalDiff(page).findings.filter(finding => !k.isCircuitReferenceFinding(finding));
      assert.equal(findings.length, 2, first);
      assert.ok(findings.every(finding => finding.officialBox && finding.workingBox && finding.title.includes("位置")));
    }
  }
  // A pin number that only moved, even along a wire, is the same words: nothing is listed and the page passes (owner
  // 2026-12-02: 「如果他只是位置不一樣，不用顯示就當作他是過關」). Which pin it numbers is the pins' comparison.
  for (const [x,y] of [[.2,.33],[.23,.30]]) {
    const changes=k.diffCircuitPageTexts([item("101",.2,.30)],[item("101",x,y)]).changes;
    const result=k.summarizeCircuitLocalDiff({textComparable:true,graphicsComparable:true,sizeChanged:false,textChanges:changes,regions:[],fullPaint:{state:"different",width:800,height:600}});
    assert.equal(result.findings.length, 0, result.findings.map(finding=>finding.title).join(" | "));
    assert.equal(result.hidden, 1); assert.equal(result.passed, true);
  }
});

test("a value written as a part code and as a value is one value; a different value is not", () => {
  const k = diffs();
  const same = [["10KR2F-2-GP", "10KOhm"], ["4K7R2F-GP", "4.7Kohm"], ["0R2J-25-GP", "0ohm"], ["D005R3F-11-GP", "5mohm"], ["1MR2F-GP", "1MOHM"], ["2K21R2F-7-GP", "2.21Kohm"],
    ["SCD1U16V2KX-1", "0.1uF/16V"], ["SC4D7U6D3V2MX-18-GP", "4.7uF/6.3V"], ["SC10P50V2JN-20-GP", "10PF/50V"], ["SC22U25V5MX-14-GP", "22uF/25V"],
    ["NOPOP", "NI"], ["XTAL-24MHZ-289-GP", "24MHZ"], ["TS3USB221RSER-GP-U1", "TS3USB221RSER"], ["MBR0530L-TP-GP", "MBR0530L-TP-HF"], ["BSS123W-7-F-1-GP", "BSS123W-7-F"]];
  for (const [code, value] of same) assert.equal(k.circuitLabelKey(code), k.circuitLabelKey(value), `${code} = ${value}`);
  assert.notEqual(k.circuitLabelKey("9K1R2F-1-GP"), k.circuitLabelKey("4.7Kohm"));
  // Owner 2026-12-02 (「你要檢查的是他的location以及他的電阻電容值以及他是N I或者是正常的就這樣就好」): a capacitor is compared
  // by its capacitance; the voltage rating, like the package and the dielectric, is not. Before, 25 V against 16 V was a change.
  assert.equal(k.circuitLabelKey("SC1U25V2KX-10-GP"), k.circuitLabelKey("1uF/16V"), "only the capacitance is compared");
  assert.equal(k.circuitLabelKey("0.1UF"), k.circuitLabelKey("SCD1U16V2KX-1"), "a capacitance written without its rating is read");
  assert.notEqual(k.circuitLabelKey("SC1U25V2KX-10-GP"), k.circuitLabelKey("0.1uF/25V"), "another capacitance is another value");
  // 1 K pF in a part code is 1000 pF (read as no value on the E1.S sheets, 2026-12-02).
  assert.equal(k.circuitLabelKey("SC1KP50V2KX-1-GP"), k.circuitLabelKey("1000PF/50V"));
  assert.equal(k.circuitLabelKey("SC1KP50V2KX-1-GP"), "C:1000");
  assert.equal(k.circuitLabelKey("P3V3_UART"), "P3V3_UART", "names stay as written");
  assert.deepEqual(["R:2210", "C:100000", "C:100000/16V", "R:0.005", "DNP"].map(k.describeCircuitValue), ["2.21KΩ", "0.1µF", "0.1µF/16V", "5mΩ", "不上件（NOPOP／NI）"]);
});

test("a label rewritten in place is no change, part-number lines only count when both drawings print them, a new value does", () => {
  const k = diffs();
  const before = [item("SC22U25V5MX-14-GP", 0.3, 0.3), item("032-1700-000", 0.3, 0.31), item("9K1R2F-1-GP", 0.5, 0.5), item("PCA6408AHKX-GP", 0.7, 0.2)];
  const after = [item("22uF/25V", 0.3, 0.3), item("4.7Kohm", 0.5, 0.5), item("PCA6408AHK", 0.7, 0.2)];
  const { changes } = k.diffCircuitPageTexts(before, after);
  assert.deepEqual(plain(changes.map(change => [change.kind, change.before?.str, change.after?.str])), [["changed", "9K1R2F-1-GP", "4.7Kohm"]]);
});

test("NO STUFF is one not-fitted mark however the PDF splits it, but not inside a note (ChatGPT review 2026-12-02)", () => {
  const k = diffs();
  const part = (name, x, y) => item(name, x, y, 0.011, 0.005);
  const label = (text, x, y) => item(text, x, y + 0.006, 0.03, 0.005);
  const refs = ["R951", "R952", "R953", "R954", "R955", "R956", "R957"], xs = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.95];
  const before = refs.flatMap((ref, i) => [part(ref, xs[i], 0.1), label("10KR2F-2-GP", xs[i], 0.1)]);
  const after = [
    part("R951", 0.1, 0.1), label("10Kohm", 0.1, 0.1), item("NO STUFF", 0.1, 0.118, 0.022, 0.005),
    part("R952", 0.25, 0.1), label("10Kohm", 0.25, 0.1), item("NO", 0.25, 0.118, 0.006, 0.005), item("STUFF", 0.257, 0.118, 0.012, 0.005),
    // The Ref Des and NO typed as one text, STUFF the next.
    item("R953 NO", 0.4, 0.1, 0.018, 0.005), item("STUFF", 0.419, 0.1, 0.012, 0.005), label("10Kohm", 0.4, 0.1),
    // A note under a part is no mark, also written NOSTUFF.
    part("R954", 0.55, 0.1), label("10Kohm", 0.55, 0.1), item("NOTE NO STUFF REQUIRED", 0.55, 0.118, 0.06, 0.005),
    part("R955", 0.7, 0.1), label("10Kohm", 0.7, 0.1), item("NOTE NOSTUFF REQUIRED", 0.7, 0.118, 0.06, 0.005),
    // NO, then STUFF and a value in the next text.
    item("R956 NO", 0.85, 0.1, 0.018, 0.005), item("STUFF COMMON", 0.869, 0.1, 0.03, 0.005), label("10Kohm", 0.85, 0.1),
    // CHECK beside it makes a note.
    part("R957", 0.95, 0.1), label("10Kohm", 0.95, 0.1), item("CHECK NOSTUFF", 0.95, 0.118, 0.03, 0.005)];
  const changes = k.diffCircuitPartValues(before, after).filter(change => !change.unsure);
  assert.deepEqual(plain(changes.map(change => [change.refdes, change.before, change.after])), [["R951", [], ["DNP"]], ["R952", [], ["DNP"]], ["R953", [], ["DNP"]], ["R956", [], ["DNP"]]]);
});

test("values are compared part by part, a label between two parts is left out, and fitted or not needs a sure answer", () => {
  const k = diffs();
  const part = (name, x, y) => item(name, x, y, 0.011, 0.005);
  const label = (text, x, y) => item(text, x, y + 0.006, 0.03, 0.005);
  const before = [part("R3410", 0.1, 0.1), label("2K21R2F-7-GP", 0.1, 0.1), part("C3402", 0.3, 0.1), label("SC1U25V2KX-10-GP", 0.3, 0.1),
    part("R2701", 0.5, 0.1), label("10KR2F-2-GP", 0.5, 0.1), item("NOPOP", 0.5, 0.118, 0.012, 0.005), part("R4111", 0.7, 0.1), label("10KR2F-2-GP", 0.7, 0.1)];
  const after = [part("R3410", 0.1, 0.1), label("100KOHM", 0.1, 0.1), part("C3402", 0.3, 0.1), label("1uF/16V", 0.3, 0.1),
    // The redraw prints NI right under the value, nearer to the transistor below than to the resistor: it belongs to the
    // value above it, so R2701 did not change.
    part("R2701", 0.5, 0.1), label("10KOhm", 0.5, 0.1), part("Q2701", 0.5, 0.128), item("NI", 0.5, 0.1175, 0.006, 0.005),
    part("R4111", 0.7, 0.1), label("10Kohm", 0.7, 0.1), item("NI", 0.7, 0.118, 0.006, 0.005)];
  const changes = k.diffCircuitPartValues(before, after).filter(change => !change.unsure);
  // C3402 is 1 µF on both sides; only its rating differs (25 V / 16 V), which is no longer compared (owner 2026-12-02).
  assert.deepEqual(plain(changes.map(change => [change.refdes, change.before, change.after])), [["R3410", ["R:2210"], ["R:100000"]], ["R4111", [], ["DNP"]]]);
  assert.equal(changes[1].fitted, "work", "R4111 is marked not fitted only in the redraw");
  // The value of a part printed under the next one is not taken for it (C4602 was given its neighbour's 100nF).
  const crowded = [part("C4602", 0.2, 0.5), item("SC10U6D3V2MX-40-GP", 0.203, 0.507, 0.004, 0.06), part("C4603", 0.18, 0.455), item("SCD1U16V2KX-28-GP", 0.183, 0.462, 0.004, 0.056)];
  assert.deepEqual(plain(k.diffCircuitPartValues(crowded, [part("C4602", 0.2, 0.5), label("10uF/6.3V", 0.2, 0.5), part("C4603", 0.18, 0.455), label("0.1uF/16V", 0.18, 0.455)])), []);
});

test("how many more not-fitted marks one side prints is how many parts differ, with the likely parts named", () => {
  const k = diffs();
  const page = { textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges: [{ refdes: "R1418、R1419", before: ["DNP", "DNP"], after: [], fitted: "base", unsure: true }], valueCounts: [{ side: "base", token: "DNP", type: "other", count: 2, value: true }] };
  const summary = k.summarizeCircuitLocalDiff(page);
  assert.deepEqual(plain(summary.findings.map(finding => finding.title)), ["2 顆零件的上件狀態不一樣：基準版多 2 個不上件標示（NOPOP／NI），可能是 R1418、R1419"]);
  assert.equal(summary.own, 1);
});

test("a clean swap of values no part explains is counted with how many parts; anything else is for reference", () => {
  const k = diffs();
  const page = (valueChanges, valueCounts) => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges, valueCounts });
  const swap = k.summarizeCircuitLocalDiff(page(
    [{ refdes: "R2104", before: ["R:9100"], after: ["R:4700"] }, { refdes: "R2107", before: ["R:9100"], after: ["R:4700"] }],
    [{ side: "base", token: "R:9100", type: "other", count: 3, value: true }, { side: "work", token: "R:4700", type: "other", count: 3, value: true }]));
  assert.deepEqual(plain(swap.findings.map(finding => finding.title)), ["R2104 的數值不一樣：9.1KΩ → 4.7KΩ", "R2107 的數值不一樣：9.1KΩ → 4.7KΩ", "1 顆電阻的數值不一樣：9.1KΩ → 4.7KΩ（標示離零件編號太遠，沒有逐顆對到）"]);
  assert.equal(swap.own, 3);
  // Beads and chokes printed as part codes on one side and as values on the other are not values that changed.
  const unread = k.summarizeCircuitLocalDiff(page([], [{ side: "work", token: "R:120", type: "other", count: 7, value: true }, { side: "work", token: "R:90", type: "other", count: 4, value: true }]));
  assert.equal(unread.own, 1);
  assert.equal(unread.findings[0].certainty, "unclear");
  assert.match(unread.findings[0].title, /^電阻的標示數量不一樣/);
});

test("marks someone drew, a frame the content moved against, a symbol a little off, moved text and pin names are never counted", () => {
  const k = diffs();
  const region = (kind, x) => ({ box: { x, y: 0.4, width: 0.1, height: 0.1 }, base: false, work: true, ...(kind ? { kind } : {}) });
  const summary = k.summarizeCircuitLocalDiff({ textComparable: true, graphicsComparable: true, sizeChanged: false,
    textChanges: [{ kind: "moved", before: item("Power Map", 0.1, 0.03), after: item("Power Map", 0.11, 0.035) }, { kind: "added", after: item("IO", 0.5, 0.6, 0.01) }, { kind: "added", after: item("GND", 0.52, 0.6, 0.01) }],
    regions: [region("annotation", 0.1), region("frame", 0.3), region("nudged", 0.5), region(undefined, 0.7), region(undefined, 0.72)] });
  const titles = plain(summary.findings.map(finding => finding.title));
  assert.equal(summary.own, 0, titles.join(" | "));
  assert.ok(!titles.some(title => title.includes("線或符號不一樣")), "drawing differences are no findings by themselves (method 22)");
  for (const words of ["不算錯：比對版多了彩色的框線或註記 1 處", "參考：符號上的腳位名稱或腳號只在一邊印 2 個（IO（只在比對版）、GND（只在比對版））"]) assert.ok(titles.some(title => title.startsWith(words)), `${words} in ${titles.join(" | ")}`);
  // The frame a shifted sheet left behind, a symbol a point off and the words that moved are not listed (owner 2026-12-02).
  assert.ok(!titles.some(title => /圖框的相對位置|只差一點點位置|位置不同/.test(title)), titles.join(" | "));
  assert.equal(summary.hidden, 5);
});

test("a page drawn again with a few pixels in another shade paints the same; a short line recoloured does not (method 28)", () => {
  // 2026-12-04: Chrome drew one page with one to three pixels of another shade from one drawing to the next, and the pair
  // was 相同 in one comparison and 影像不同 in the next.
  const r = reader(), width = 200, height = 100;
  const sheet = () => new Uint8ClampedArray(width * height * 4).fill(255);
  const dot = (pixels, x, y, [red, green, blue]) => { const at = 4 * (y * width + x); pixels[at] = red; pixels[at + 1] = green; pixels[at + 2] = blue; };
  const line = (pixels, x0, x1, y, colour = [0, 0, 0]) => { for (let x = x0; x < x1; x++) for (let t = 0; t < 2; t++) dot(pixels, x, y + t, colour); };
  const compare = (a, b) => r.compareCircuitPaint(a, b, width, height, [], [], { dx: 0, dy: 0 });
  const base = sheet(); line(base, 20, 180, 30); line(base, 20, 180, 70, [66, 0, 255]);
  const wobble = base.slice(); dot(wobble, 120, 29, [203, 203, 203]); dot(wobble, 121, 29, [246, 246, 246]); dot(wobble, 60, 70, [67, 0, 254]);
  assert.equal(compare(base, wobble).fullPaint.state, "equal", "a page's own drawing wobble is not a difference");
  assert.equal(compare(base, wobble).regions.length, 0);
  // Eleven pixels still wobble; twelve are a difference (a stub of a line six pixels long, two thick, in another colour).
  const eleven = base.slice(); for (let x = 0; x < 11; x++) dot(eleven, 40 + 3 * x, 31, [255, 255, 250]);
  assert.equal(compare(base, eleven).fullPaint.state, "equal");
  const stub = base.slice(); line(stub, 100, 106, 70, [220, 30, 30]);
  assert.equal(compare(base, stub).fullPaint.state, "different", "a line recoloured is never called the same");
  // A blank page beside a drawn one stays blank, whatever the count.
  assert.equal(compare(sheet(), base).fullPaint.state, "blank");
});

test("pictures in a PDF reach the drawing as plain pixels, never as browser image bitmaps (method 28)", async () => {
  const { readFile } = await import("node:fs/promises");
  const render = load("src/components/circuit-changes/pdfRender.ts");
  assert.deepEqual(plain(render.CIRCUIT_PDF_REPRODUCIBLE_IMAGES), { isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
  const source = await readFile(new URL("./pdfRender.ts", import.meta.url), "utf8");
  const opening = source.slice(source.indexOf("export async function openCircuitPdf"), source.indexOf("export async function isPdfFile"));
  assert.match(opening, /getDocument\(\{[^}]*\.\.\.CIRCUIT_PDF_REPRODUCIBLE_IMAGES\s*\}\)/s, "every circuit PDF is opened with the reproducible picture options");
});

test("the paint of a page is looked at once per place: after the shift, never on the words, never where a difference is listed", () => {
  // Owner 2026-12-02: 「有的是只有圖有的是只有文字，你就不要給我重複比對」.
  const r = reader(), width = 200, height = 100;
  const sheet = () => new Uint8ClampedArray(width * height * 4).fill(255);
  const dot = (pixels, x, y, [red, green, blue]) => { const at = 4 * (y * width + x); pixels[at] = red; pixels[at + 1] = green; pixels[at + 2] = blue; pixels[at + 3] = 255; };
  const line = (pixels, x0, x1, y, colour = [0, 0, 0]) => { for (let x = x0; x < x1; x++) for (let t = 0; t < 2; t++) dot(pixels, x, y + t, colour); };
  const compare = (a, b, covered = [], texts = [], shift = { dx: 0, dy: 0 }) => r.compareCircuitPaint(a, b, width, height, covered, texts, shift);
  const base = sheet(); line(base, 20, 180, 30); line(base, 20, 180, 70);
  assert.equal(compare(base, base.slice()).fullPaint.state, "equal");
  // The whole drawing shifted by 4 pixels: different pixels, but the shift taken out leaves nothing to list.
  const shifted = sheet(); line(shifted, 24, 184, 30); line(shifted, 24, 184, 70);
  const moved = compare(base, shifted, [], [], { dx: 4 / width, dy: 0 });
  assert.equal(moved.fullPaint.state, "different", "pixels that differ are never called the same");
  assert.equal(moved.regions.length, 0);
  assert.equal(moved.fullPaint.nudged, "lines");
  // A line that turned red: a spot of its own, boxed where it is.
  const red = sheet(); line(red, 20, 180, 30); line(red, 60, 120, 70, [220, 30, 30]); line(red, 20, 60, 70); line(red, 120, 180, 70);
  const coloured = compare(base, red);
  assert.equal(coloured.regions.length, 1);
  assert.ok(coloured.regions[0].paintOnly && coloured.regions[0].box.x >= 0.29 && coloured.regions[0].box.x + coloured.regions[0].box.width <= 0.61, JSON.stringify(coloured.regions[0].box));
  // The same change inside a difference already listed, or on words (compared by content): not listed again.
  const listed = [{ x: 0.25, y: 0.6, width: 0.4, height: 0.2 }];
  assert.equal(compare(base, red, listed).regions.length, 0);
  const onWords = compare(base, red, [], listed);
  assert.equal(onWords.regions.length, 0);
  assert.equal(onWords.fullPaint.nudged, "words");
  // A line drawn one pixel lower and a faint grey change of colour: not differences of the drawing.
  const offset = sheet(); line(offset, 20, 180, 31); line(offset, 20, 180, 70, [30, 30, 30]);
  assert.equal(compare(base, offset).regions.length, 0);
});

test("drawn again sharp: a speck is gone, a junction dot stays, a box or a dashed line around what is there is a mark", () => {
  const r = reader();
  const width = 120, height = 80, margin = 4, baseWidth = width + 2 * margin;
  const blank = () => new Uint8Array(width * height), blankBase = () => new Uint8Array(baseWidth * (height + 2 * margin));
  const put = (mask, w, x, y) => { mask[y * w + x] = 1; };
  const wire = (mask, w, offset = 0) => { for (let x = 10; x < 110; x++) for (let t = 0; t < 2; t++) put(mask, w, x + offset, 40 + t + offset); };
  const base = blankBase(), work = blank();
  wire(base, baseWidth, margin); wire(work, width);
  assert.equal(r.cropDifference(base, baseWidth, margin, work, width, height, 2, [{ dx: 0, dy: 0 }]).count, 0, "the same wire");
  const dotted = blank(); wire(dotted, width);
  for (let y = 35; y < 47; y++) for (let x = 55; x < 67; x++) if ((x - 61) ** 2 + (y - 41) ** 2 <= 30) put(dotted, width, x, y);
  assert.ok(r.cropDifference(base, baseWidth, margin, dotted, width, height, 2, [{ dx: 0, dy: 0 }]).count >= 12, "a junction dot is not a speck");
  // A box around the wire, solid or dashed.
  const boxed = blank(), dashed = blank();
  for (let x = 5; x < 115; x++) for (const y of [5, 6, 74, 75]) { put(boxed, width, x, y); if (x % 8 < 5) put(dashed, width, x, y); }
  for (let y = 5; y < 76; y++) for (const x of [5, 6, 113, 114]) { put(boxed, width, x, y); if (y % 8 < 5) put(dashed, width, x, y); }
  assert.equal(r.onlyAnOutline(boxed, width, height), true);
  assert.equal(r.onlyDashedLines(dashed, width, height), true);
  // A new solid wire is neither.
  const newWire = blank(); for (let x = 10; x < 110; x++) put(newWire, width, x, 20);
  assert.equal(r.onlyDashedLines(newWire, width, height), false);
  assert.equal(r.onlyAnOutline(newWire, width, height), false);
  // The same symbol (an L) two pixels off is found where it moved to.
  const corner = (mask, w, offset) => { for (let x = 30; x < 60; x++) put(mask, w, x + offset, 20 + offset); for (let y = 20; y < 50; y++) put(mask, w, 30 + offset, y + offset); };
  const lBase = blankBase(), lWork = blank(); corner(lBase, baseWidth, margin); corner(lWork, width, 2);
  const left = r.cropDifference(lBase, baseWidth, margin, lWork, width, height, 0, [{ dx: 0, dy: 0 }]).unmatched;
  assert.deepEqual(plain(r.bestAlignment(lBase, baseWidth, margin, lWork, width, height, 4, left)), { dx: 2, dy: 2 });
  assert.equal(r.cropDifference(lBase, baseWidth, margin, lWork, width, height, 0, [{ dx: 0, dy: 0 }, { dx: 2, dy: 2 }]).count, 0);
});

// 2026-11-25: 「明明上一頁同一的地方有標但下一頁卻沒掃出來」 — sheet 21 marked its four 9.1K → 4.7K pull-ups, sheet 22 (the same
// circuit) marked one and only counted the other three. Every case below is the geometry of the real E1.S pair.
test("a stack of parts with each value in its own row pairs up row by row, however near the next row is (sheets 21 and 22)", () => {
  const k = diffs();
  const part = (name, x, y) => item(name, x, y, 0.0114, 0.0054);
  // The reference: Ref Des above, value right under it.
  const pulls = [["R2201", 0.6563, 0.0179, "4K7R2F-GP"], ["R2202", 0.6777, 0.03, "4K7R2F-GP"], ["R2203", 0.6991, 0.0421, "9K1R2F-1-GP"], ["R2204", 0.7248, 0.0542, "4K7R2F-GP"]]
    .flatMap(([name, x, y, value]) => [part(name, x, y), item(value, x - 0.0086, y + 0.0061, 0.0245, 0.0054)]);
  const caps = (value, down, width) => Array.from({ length: 9 }, (_, index) => [part(`C22${10 + index}`, 0.1 + index * 0.05, 0.5), item(value, 0.1 + index * 0.05, 0.5 + down, width, 0.0054)]).flat();
  // The redraw: four pull-ups stacked 0.65 % apart, each value 2.85 % to the right in its own row, farther than two and a
  // half times the usual gap of the sheet (the capacitors print theirs 1.1 % under the Ref Des).
  const redraw = [0.0288, 0.0355, 0.0421, 0.0482].flatMap((y, index) => [part(`R220${index + 1}`, 0.6717, y), item("4.7Kohm", 0.7116, y, 0.0155, 0.0054)]);
  const result = k.matchCircuitPartValues([...pulls, ...caps("SCD1U16V2KX-1", 0.0061, 0.03)], [...redraw, ...caps("0.1uF/16V", 0.0166, 0.0197)]);
  assert.deepEqual(plain(result.changes.map(change => [change.refdes, change.before, change.after, change.baseItem.str, change.workItem.y])), [["R2203", ["R:9100"], ["R:4700"], "9K1R2F-1-GP", 0.0421]]);
  assert.deepEqual(plain(result.leftovers), { base: [], work: [] }, "every label has its part");
});

test("a not-fitted mark under a tall symbol, in line with its Ref Des, is that part's and not the resistor's below it (sheets 35, 36 and 45)", () => {
  const k = diffs();
  const part = (name, x, y) => item(name, x, y, 0.0114, 0.0054), mark = (x, y) => item("NOPOP", x, y, 0.0137, 0.0054), ni = (x, y) => item("NI", x, y, 0.0038, 0.0054);
  // The reference prints NOPOP under the choke symbol, 5.5 % below its Ref Des; the resistor under it is 1.4 % away.
  const chokes = [part("L3609", 0.3977, 0.0361), mark(0.3977, 0.0966), part("R3634", 0.3805, 0.1147), item("0R2F-1-GP", 0.4169, 0.1147, 0.0198, 0.0054),
    part("L3611", 0.3977, 0.154), mark(0.3977, 0.2145), part("R3632", 0.3784, 0.2326), item("0R2F-1-GP", 0.4148, 0.2326, 0.0198, 0.0054)];
  const pulls = [0.4231, 0.4866, 0.5531].flatMap((y, index) => [part(`R36${18 + index * 2}`, 0.7183, y), mark(0.7333, y)]);
  const redraw = [part("L3609", 0.3908, 0.0482), item("90ohm", 0.3908, 0.0554, 0.0125, 0.0054), part("R3634", 0.3929, 0.1177), item("0ohm", 0.44, 0.1177, 0.01, 0.0054),
    part("L3611", 0.3912, 0.18), item("90ohm", 0.3912, 0.1872, 0.0125, 0.0054), part("R3632", 0.3917, 0.2496), item("0ohm", 0.44, 0.2496, 0.01, 0.0054),
    ...[0.4231, 0.4866, 0.5531].flatMap((y, index) => [part(`R36${18 + index * 2}`, 0.7183, y), ni(0.7213, y + 0.0157)])];
  const changes = k.diffCircuitPartValues([...chokes, ...pulls], redraw);
  assert.deepEqual(plain(changes.map(change => [change.refdes, change.fitted, Boolean(change.unsure), change.baseItem.str, change.workItem.str])), [["L3609", "base", false, "NOPOP", "L3609"], ["L3611", "base", false, "NOPOP", "L3611"]]);
  // The only mark of a sheet (sheet 35): nothing to learn from, the Ref Des above it is still the part.
  assert.deepEqual(plain(k.diffCircuitPartValues(chokes.slice(0, 4), redraw.slice(0, 4)).map(change => [change.refdes, change.fitted])), [["L3609", "base"]]);
  // The redraw marks the chokes too, right under their Ref Des (sheet 45): the same parts, nothing changed.
  assert.deepEqual(plain(k.diffCircuitPartValues([...chokes, ...pulls], [...redraw, ni(0.3942, 0.0626), ni(0.3946, 0.1944)]).filter(change => !change.unsure)), []);
});

test("a mark that overlaps the next part's upright value still belongs to the Ref Des it lies under (sheets 23 to 26)", () => {
  const k = diffs();
  const part = (name, x, y) => item(name, x, y, 0.0114, 0.0054);
  const before = [part("R2304", 0.5623, 0.2115), item("4K7R2F-GP", 0.5767, 0.2056, 0.0038, 0.0298), item("NOPOP", 0.5537, 0.2236, 0.0137, 0.0054),
    part("R2305", 0.5837, 0.2175), item("4K7R2F-GP", 0.5981, 0.2056, 0.0038, 0.0298), item("NOPOP", 0.5794, 0.2236, 0.0137, 0.0054),
    part("R2306", 0.605, 0.2175), item("4K7R2F-GP", 0.6195, 0.2056, 0.0038, 0.0298)];
  const after = [part("R2304", 0.5648, 0.1988), item("4.7Kohm", 0.5648, 0.206, 0.0155, 0.0054), item("NI", 0.5678, 0.2145, 0.0038, 0.0054),
    part("R2305", 0.5901, 0.2), item("4.7Kohm", 0.5901, 0.2072, 0.0155, 0.0054), item("NI", 0.5931, 0.2157, 0.0038, 0.0054),
    part("R2306", 0.8663, 0.2072), item("4.7Kohm", 0.8663, 0.2144, 0.0155, 0.0054)];
  const result = k.matchCircuitPartValues(before, after);
  assert.deepEqual(plain(result.changes.filter(change => !change.unsure)), [], "R2304 and R2305 are marked on both sides");
  assert.deepEqual(plain(result.leftovers), { base: [], work: [] });
});

test("every value or fitted difference is marked on the drawing, and one named part never hides another label", () => {
  const k = diffs();
  const page = extra => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges: [], valueLeftovers: { base: [], work: [] }, ...extra });
  const old = item("9K1R2F-1-GP", 0.5, 0.5), now = item("4.7Kohm", 0.5, 0.5), old2 = item("9K1R2F-1-GP", 0.7, 0.5), now2 = item("4.7Kohm", 0.7, 0.5);
  // Two values rewritten in place and one part named: the other keeps its own finding, and is not counted a second time.
  const named = k.summarizeCircuitLocalDiff(page({ textChanges: [{ kind: "changed", before: old, after: now }, { kind: "changed", before: old2, after: now2 }],
    valueChanges: [{ refdes: "R1", before: ["R:9100"], after: ["R:4700"], baseItem: old, workItem: now }], valueLeftovers: { base: [{ key: "R:9100", item: old2 }], work: [{ key: "R:4700", item: now2 }] } }));
  assert.deepEqual(plain(named.findings.map(finding => finding.title)), ["字改了：9K1R2F-1-GP → 4.7Kohm", "R1 的數值不一樣：9.1KΩ → 4.7KΩ"]);
  assert.equal(named.own, 2);
  assert.equal(named.findings[0].workingBox.x > 0.6, true, "the finding that stays is the label nobody named");
  // Marks no part explains: one finding per mark, each boxed where it is.
  const marks = k.summarizeCircuitLocalDiff(page({ valueLeftovers: { base: [{ key: "DNP", item: item("NOPOP", 0.2, 0.2) }, { key: "DNP", item: item("NOPOP", 0.4, 0.6) }], work: [] } }));
  assert.equal(marks.own, 2);
  assert.ok(marks.findings.every(finding => finding.title.startsWith("1 顆零件的上件狀態不一樣：基準版這裡多 1 個不上件標示") && finding.officialBox && !finding.workingBox));
  // A swap no part explains: one finding per pair of labels, in the order they lie on the sheet.
  const swap = k.summarizeCircuitLocalDiff(page({ valueLeftovers: { base: [{ key: "R:9100", item: old2 }, { key: "R:9100", item: old }], work: [{ key: "R:4700", item: now }, { key: "R:4700", item: now2 }] } }));
  assert.deepEqual(plain(swap.findings.map(finding => [finding.title, finding.officialBox.x < 0.6, finding.workingBox.x < 0.6])),
    [["1 顆電阻的數值不一樣：9.1KΩ → 4.7KΩ（旁邊對不到零件編號）", true, true], ["1 顆電阻的數值不一樣：9.1KΩ → 4.7KΩ（旁邊對不到零件編號）", false, false]]);
  // The same part marked on both sides, the marks placed differently: one line for reference, never counted.
  const placed = k.summarizeCircuitLocalDiff(page({ valueChanges: [{ refdes: "R2701", before: ["DNP"], after: ["DNP"], fitted: "base", unsure: true, baseItem: item("NOPOP", 0.5, 0.118), workItem: item("NI", 0.5, 0.1175) }] }));
  assert.equal(placed.own, 0);
  assert.match(placed.findings[0].title, /^參考：1 個不上件標示（NOPOP／NI）放的位置和另一版不一樣，應該是同一顆：R2701/);
});

test("labels typed against each other are read apart: a value with its not-fitted mark, a Ref Des with its value (the user's 0001.pdf)", () => {
  const k = diffs();
  const words = (items, known) => plain(k.splitCircuitLabels(items, new Set(known ?? [])).map(piece => piece.str));
  assert.deepEqual(words([item("4.7KohmNI", 0.8774, 0.3608, 0.0188, 0.0054), item("0ohmNI", 0.5, 0.5), item("0.1uF/16VNOPOP", 0.6, 0.6)]), ["4.7Kohm", "NI", "0ohm", "NI", "0.1uF/16V", "NOPOP"]);
  assert.deepEqual(words([item("X450150MHZ", 0.4755, 0.7497, 0.0238, 0.0054)], ["X4501"]), ["X4501", "50MHZ"], "split where the other drawing has that Ref Des");
  // Names that only start like a part, a mark on its own, a value with a space before the mark, and an unknown Ref Des stay as they are.
  for (const text of ["P12V_STBY", "NI", "DNI", "MINI", "4.7Kohm NI", "X450150MHZ", "N1_I2C_MCU_R_SCL"]) assert.deepEqual(words([item(text, 0.1, 0.1)], ["P12V", "N1"]), [text]);
  // Each piece has its share of the box, so the mark is boxed where it is.
  const [value, mark] = k.splitCircuitLabels([item("4.7KohmNI", 0.8, 0.3, 0.018, 0.0054)]);
  assert.deepEqual(plain([value.x, Number(value.width.toFixed(4)), Number(mark.x.toFixed(4)), Number(mark.width.toFixed(4))]), [0.8, 0.014, 0.814, 0.004]);
  // R3629 on sheet 36: NOPOP in the reference, 「4.7KohmNI」 in the redraw. The same part, not fitted on both sides.
  const part = (name, x, y) => item(name, x, y, 0.0114, 0.0054);
  const before = [part("R3629", 0.8402, 0.275), item("4K7R2F-GP", 0.8766, 0.275, 0.0211, 0.0054), item("NOPOP", 0.8573, 0.281, 0.0137, 0.0054)];
  const after = [part("R3629", 0.8406, 0.3614), item("4.7KohmNI", 0.8774, 0.3608, 0.0188, 0.0054)];
  assert.equal(k.diffCircuitPartValues(before, after).filter(change => !change.unsure).length, 1, "unread, the glued label hides both the value and the mark");
  const result = k.matchCircuitPartValues(k.splitCircuitLabels(before, k.circuitRefdesWords(after)), k.splitCircuitLabels(after, k.circuitRefdesWords(before)));
  assert.deepEqual(plain(result.changes.filter(change => !change.unsure)), []);
  assert.deepEqual(plain(result.leftovers), { base: [], work: [] });
  // The exposed pad pins of a library symbol are pin names, never nets.
  assert.deepEqual(["E-Pad_1", "E-PAD_17", "EPAD"].map(k.circuitTokenType), ["other", "other", "other"]);
});

test("a resistor or capacitor is compared by its Ref Des, its value and fitted or not; package, dielectric and tolerance words are never a difference", () => {
  // Owner 2026-12-02: 「如果某個零件他可能是電容或是電阻不用去檢查他那個0402或者是x7r這種東西你要檢查的是他的location以及他的電阻電容值以及他是N I或者是正常的就這樣就好」.
  const k = diffs();
  assert.deepEqual(["0402", "0603", "X7R", "x5r", "C0G", "COG", "NPO", "1%", "±5%", "tp_c0805_t01_h40"].map(k.isCircuitPartAttribute), Array(10).fill(true));
  assert.deepEqual(["5V", "3.3V", "R12", "P3V3", "0.1UF", "10KOHM", "NI"].map(k.isCircuitPartAttribute), Array(7).fill(false), "a bare voltage can be a rail's name");
  assert.deepEqual(["R2010", "C1206", "C0805", "R0402"].map(k.isCircuitPartAttribute), Array(4).fill(false), "a Ref Des numbered like a package size is still a part");
  const page = textChanges => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, regions: [], textChanges });
  const titles = textChanges => k.summarizeCircuitLocalDiff(page(textChanges)).findings.map(finding => finding.title);
  const noise = [
    { kind: "added", after: item("X7R", 0.3, 0.3) }, { kind: "removed", before: item("0402", 0.4, 0.3) },
    { kind: "changed", before: item("0402", 0.5, 0.3), after: item("0603", 0.5, 0.3) },
    { kind: "changed", before: item("0.1UF/16V 0402", 0.6, 0.3), after: item("0.1UF/25V X7R", 0.6, 0.3) },
    { kind: "moved", before: item("X5R", 0.7, 0.3), after: item("X5R", 0.72, 0.3) },
  ];
  assert.deepEqual(plain(titles(noise)), [], "none of these is a difference");
  // What is compared stays: another value in the same string, a part renamed, a word that is not a construction word.
  const kept = titles([...noise, { kind: "changed", before: item("0.1UF/16V 0402", 0.2, 0.5), after: item("1UF/16V 0402", 0.2, 0.5) },
    { kind: "changed", before: item("R12", 0.3, 0.5), after: item("R13", 0.3, 0.5) }, { kind: "added", after: item("NET_EXTRA", 0.4, 0.5) }]);
  assert.equal(kept.length, 3, kept.join(" | "));
  assert.ok(kept.some(title => title.includes("R12") && title.includes("R13")) && kept.some(title => title.includes("1UF")) && kept.some(title => title.includes("NET_EXTRA")), kept.join(" | "));
  // A redrawn sheet: a construction word only one side prints is not even listed among the other words.
  const redrawn = k.summarizeCircuitLocalDiff({ ...page([]), graphicsComparable: false, redrawn: "layout", contentChanges: [
    { side: "work", type: "other", token: "X7R", count: 3, item: item("X7R", 0.3, 0.3) }, { side: "work", type: "other", token: "MOUNT_NOTE", count: 1, item: item("MOUNT_NOTE", 0.5, 0.5) }] });
  const words = redrawn.findings.map(finding => `${finding.title} ${finding.workingEvidence}`).join(" | ");
  assert.ok(!words.includes("X7R"), words);
  assert.ok(words.includes("MOUNT_NOTE"), words);
});

test("a name the page both loses and gains moved; a name never turns into a number; a word ending in a comma is no line name", () => {
  // Cross-check with another AI on the user's riser sheets, 2026-12-02.
  const k = diffs();
  const page = (textChanges, extra = {}) => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, regions: [], textChanges, ...extra });
  const titles = diff => k.summarizeCircuitLocalDiff(diff).findings.map(finding => finding.title);
  // A test point's wire label carried 15 % across: its old place paired with a sheet number there, its new place «added».
  const moved = titles(page([{ kind: "changed", before: item("TP71", 0.78, 0.43), after: item("8", 0.78, 0.43) }, { kind: "added", after: item("TP71", 0.63, 0.43) }]));
  assert.ok(!moved.some(title => /TP71 → 8|比對版多了：TP71|本頁只在比對版讀到的零件編號：TP71/.test(title)), moved.join(" | "));
  assert.ok(!moved.some(title => /TP71|位置不同/.test(title)), `a name that only moved is not listed: ${moved.join(" | ")}`);
  // A line renamed in place, the PDF pairing each name with a pin number beside it.
  const renamed = titles(page([{ kind: "changed", before: item("NET_X", 0.3, 0.5), after: item("1", 0.3, 0.5) }, { kind: "changed", before: item("1", 0.36, 0.5), after: item("NET_X_OUT", 0.301, 0.5) }]));
  assert.ok(renamed.includes("字改了：NET_X → NET_X_OUT"), renamed.join(" | "));
  assert.ok(!renamed.some(title => /NET_X → 1|1 → NET_X_OUT/.test(title)), renamed.join(" | "));
  assert.deepEqual(["VCCB,", "GND;", "P3V3:"].map(k.circuitTokenType), ["other", "other", "other"]);
  assert.equal(k.circuitTokenType("VCCB"), "net");
  // A sheet laid out again as a whole: every pin number moved with its part; where words sit is not compared (method 19).
  const terminals = ["1", "2", "3"].map((pin, index) => ({ kind: "moved", checkPlacement: "terminal", before: item(pin, 0.2, 0.3 + index * 0.01), after: item(pin, 0.15, 0.25 + index * 0.01) }));
  const laidOut = titles(page(terminals, { graphicsComparable: false, redrawn: "layout", contentChanges: [] }));
  assert.deepEqual(plain(laidOut.filter(title => /腳號|數字標示|位置/.test(title))), []);
});

test("words are compared by content: words that traded places or moved far are no difference, a word printed more often is", () => {
  // Owner 2026-12-02: 「文字比對你只需要比對他寫的對不對？不需要給我去比他的位置」.
  const k = diffs();
  const page = (before, after) => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, regions: [], textChanges: k.diffCircuitPageTexts(before, after).changes });
  const titles = diff => plain(k.summarizeCircuitLocalDiff(diff).findings.map(finding => finding.title));
  // Two notes that traded places: each spot reads «rewritten», but both pages print both notes.
  const fixed = Array.from({ length: 12 }, (_, index) => item(`R${300 + index}`, 0.1 + index * 0.06, 0.9));
  const traded = titles(page([...fixed, item("LOAD SWITCH", 0.2, 0.3), item("POWER GOOD", 0.6, 0.3)], [...fixed, item("POWER GOOD", 0.2, 0.3), item("LOAD SWITCH", 0.6, 0.3)]));
  assert.deepEqual(traded, [], "nothing is listed for words that traded places");
  // A value moved across the sheet and a part number moved next to it: the same words.
  const far = titles(page([...fixed, item("NET_PWR_EN", 0.1, 0.1), item("U17", 0.15, 0.12)], [...fixed, item("NET_PWR_EN", 0.8, 0.6), item("U17", 0.85, 0.62)]));
  assert.deepEqual(far, []);
  // One word really rewritten among words that moved: only it is listed, as it is written.
  const edited = titles(page([...fixed, item("NET_A", 0.2, 0.3), item("NET_B", 0.6, 0.3)], [...fixed, item("NET_B", 0.2, 0.3), item("NET_C", 0.6, 0.3)]));
  assert.ok(edited.some(title => /^(?:字改了：NET_A → NET_C|比對版少了：NET_A)/.test(title)), edited.join(" | "));
  assert.ok(edited.some(title => /NET_C/.test(title)), edited.join(" | "));
  assert.ok(!edited.some(title => /NET_B/.test(title.replace(/^不算錯：.*/, ""))), `NET_B is on both pages: ${edited.join(" | ")}`);
  // The same word printed twice on one page and once on the other is a difference, wherever it sits.
  const twice = titles(page([...fixed, item("TP5", 0.3, 0.5)], [...fixed, item("TP5", 0.7, 0.2), item("TP5", 0.3, 0.5)]));
  assert.ok(twice.some(title => title.startsWith("比對版多了：TP5")), twice.join(" | "));
  // A line name both pages print, printed once more on one: one reference line, not a line only one side has.
  const withNames = (before, after) => ({ ...page(before, after), contents: k.diffCircuitPageContents(before, after).contents });
  const rail = titles(withNames([...fixed, item("NET_RAIL_A", 0.3, 0.5)], [...fixed, item("NET_RAIL_A", 0.3, 0.5), item("NET_RAIL_A", 0.7, 0.2)]));
  assert.ok(rail.includes("參考：NET_RAIL_A 這一頁兩版都有，比對版多印 1 次"), rail.join(" | "));
  assert.ok(!rail.some(title => title.startsWith("比對版多了")), rail.join(" | "));
  // A note the PDF stores word by word, on one line: one 說明文字 line; pin numbers side by side stay pin numbers.
  const sentence = ["The", "switch", "has", "an", "internal", "pull-up"].map((word, index) => item(word, 0.1 + index * 0.03, 0.6, 0.025, 0.008));
  const noted = titles(page(fixed, [...fixed, ...sentence, item("1", 0.5, 0.7, 0.005, 0.008), item("2", 0.508, 0.7, 0.005, 0.008)]));
  assert.ok(noted.includes("參考：說明文字不一樣 1 段（The switch has an internal pull-up（只在比對版））"), noted.join(" | "));
  assert.ok(!noted.some(title => /^比對版多了：(The|has|an)$/.test(title)), noted.join(" | "));
  assert.ok(noted.some(title => title.startsWith("參考：符號上的腳位名稱或腳號只在一邊印 2 個")), noted.join(" | "));
});

test("one name gone from two places is one item; sheet numbers, captions and specks are one reference line or none", () => {
  // Cross-check with another AI on the user's riser sheets, 2026-12-02 (round 2 fixes).
  const k = diffs();
  const pinAt = (ref, pin, x, y) => ({ ref, pin, net: 1, box: { x, y, width: 0.01, height: 0.01 } });
  const netlist = pins => ({ page: 3, roles: { wire: "#w", pin: "#p", body: "#b", name: null }, pins, names: [], stats: { wires: 1, pins: pins.length, parts: 1, unnamedParts: 0, unnumberedPins: 0, dots: 0 } });
  const page = (textChanges, extra = {}) => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, regions: [], textChanges, ...extra });
  const titles = diff => k.summarizeCircuitLocalDiff(diff).findings.map(finding => finding.title);
  // A test point's number and a wire label of the same name, both gone: one item.
  const twice = titles(page([{ kind: "removed", before: item("TP91", 0.5, 0.4) }, { kind: "removed", before: item("TP91", 0.8, 0.4) }]));
  assert.equal(twice.filter(title => title.includes("TP91")).length, 1, twice.join(" | "));
  // With pages of the other PDF not read in this run, a name only one side prints here may be on one of them: said so.
  const partial = k.summarizeCircuitLocalDiff(page([{ kind: "removed", before: item("TP91", 0.5, 0.4) }]), null, 40, { base: new Map(), work: new Map(), partial: true }).findings.map(finding => finding.title);
  assert.deepEqual(plain(partial), ["比對版少了：TP91（其他頁這次沒有一起比對，可能畫在別頁）"]);
  // Sheet numbers far from every pin: one reference line; a pin's own number stays to check.
  const netlists = { base: netlist([pinAt("U1", "4", 0.6, 0.6)]), work: netlist([pinAt("U1", "4", 0.6, 0.6)]) };
  const sheets = titles(page([{ kind: "changed", before: item("4", 0.2, 0.3, 0.003), after: item("8", 0.19, 0.3, 0.003) }, { kind: "changed", before: item("3,5", 0.2, 0.4, 0.006), after: item("3", 0.2, 0.4, 0.003) },
    { kind: "changed", before: item("4", 0.605, 0.6, 0.003), after: item("8", 0.605, 0.6, 0.003) }], { netlists }));
  assert.ok(sheets.includes("參考：2 個跨頁符號旁的頁碼改了（4 → 8、3,5 → 3）"), sheets.join(" | "));
  assert.ok(sheets.includes("字改了：4 → 8"), "the number beside U1's pin is that pin's, still to check");
  // A caption of plain words: one reference line, nothing to check.
  const caption = titles(page([{ kind: "added", after: item("POWER INPUT STAGE", 0.1, 0.9, 0.08) }]));
  assert.deepEqual(plain(caption), ["參考：說明文字不一樣 1 段（POWER INPUT STAGE（只在比對版））"]);
  // A speck half a point across is not listed; a short line is.
  const specks = titles(page([], { regions: [{ box: { x: 0.4, y: 0.4, width: 0.0004, height: 0.0005 }, base: true, work: true }, { box: { x: 0.5, y: 0.5, width: 0.0004, height: 0.012 }, base: false, work: true }] }));
  assert.equal(specks.length, 0, specks.join(" | "));
  // An arrow makes a note, never a line name.
  assert.deepEqual(["GPIO7_X-->I2C_Y", "TX-->BOARD", "A<-B"].map(k.circuitTokenType), ["other", "other", "other"]);
});

// 2026-12-02, the E1.S pair read item by item: what the redraw prints beside a bead is its impedance in ohms, where the
// reference prints the maker's part code. Counted as resistor values, eleven such labels on one sheet were listed as
// resistors only one drawing has.
test("an ohm label beside a bead or a coil is its impedance, not a resistor's value", () => {
  const k = diffs();
  const sheet = bead => [item("L31", 0.20, 0.30), item(bead, 0.26, 0.30), item("R32", 0.20, 0.50), item("10Kohm", 0.26, 0.50)];
  const { changes, leftovers } = k.matchCircuitPartValues(sheet("BEAD121-RL-15-GP"), sheet("120ohm"));
  assert.deepEqual(plain(changes), []);
  assert.deepEqual(plain([leftovers.base, leftovers.work].map(list => list.map(label => label.key))), [[], []]);
  // A resistor's own value still changes.
  const changed = k.matchCircuitPartValues(sheet("120ohm"), [item("L31", 0.20, 0.30), item("120ohm", 0.26, 0.30), item("R32", 0.20, 0.50), item("4.7Kohm", 0.26, 0.50)]).changes;
  assert.deepEqual(plain(changed.map(change => [change.refdes, change.before, change.after])), [["R32", ["R:10000"], ["R:4700"]]]);
});

// A round mounting hole with its not-fitted word under the symbol, nearer the next hole's number than its own: one revision
// of the riser board also crossed the hole's middle, and the hole was listed as fitted in the other revision.
test("a part crossed out in one drawing with a not-fitted word at its symbol in the other is not fitted in both", () => {
  const k = diffs();
  const holes = [item("H1", 0.13, 0.20), item("NI", 0.132, 0.285, 0.01), item("H2", 0.13, 0.318), item("NI", 0.132, 0.403, 0.01)];
  const crossed = { base: new Map([["H1", { x: 0.144, y: 0.237, width: 0.017, height: 0.024 }]]), work: new Map() };
  const symbols = [{ ref: "H1", box: { x: 0.132, y: 0.212, width: 0.042, height: 0.059 } }, { ref: "H2", box: { x: 0.132, y: 0.331, width: 0.042, height: 0.059 } }];
  const listed = given => k.matchCircuitPartValues(holes, holes, crossed, given).changes.filter(change => change.refdes === "H1" && change.crossed);
  assert.equal(listed({ base: symbols, work: symbols }).length, 0, "the word under H1's symbol says so in the other drawing");
  assert.equal(listed(undefined).length, 1, "without the symbols the cross is all there is to go by");
  // No word at the symbol in the other drawing: fitted there, crossed out here.
  const bare = [item("H1", 0.13, 0.20), item("H2", 0.13, 0.318)];
  assert.equal(k.matchCircuitPartValues(bare, bare, crossed, { base: symbols, work: symbols }).changes.filter(change => change.crossed).length, 1);
});

// 2026-12-04, owner: 「有問題有被框的頁面，才需要標紅色為什麼一大堆都被莫名其妙框起來點進去根本都沒有問題」. On their E1.S pair the
// checked drawing prints NI beside every test pad and the reference does not: 146 of 267 findings, seven pages red for
// nothing else.
test("a not-fitted mark only one drawing puts on a test point is one reference line a page, never a finding of its own", () => {
  const k = diffs();
  const at = (str, x, y) => item(str, x, y, 0.02, 0.006);
  const mark = (refdes, side, y, extra = {}) => ({ refdes, before: side === "base" ? ["DNP"] : [], after: side === "work" ? ["DNP"] : [], fitted: side,
    baseItem: at(side === "base" ? "NI" : refdes, 0.4, y), workItem: at(side === "work" ? "NI" : refdes, 0.4, y), ...extra });
  const pads = [mark("TP2", "work", 0.52), mark("TP10", "base", 0.56), mark("TP1", "work", 0.5), mark("TP3A", "work", 0.54, { crossed: "work" })];
  const part = mark("R5", "work", 0.7), value = { refdes: "TP4", before: ["R:0"], after: ["R:100"], baseItem: at("0R", 0.6, 0.5), workItem: at("100R", 0.6, 0.5) };
  const line = "參考：4 個測試點的不上件標示（NOPOP／NI）只有一版有（測試點沒有零件要上，不列為問題）：TP1、TP2、TP3A、TP10";
  // Every label was given to its part: nothing is left over to count by kind.
  const laidOut = valueChanges => ({ textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges, valueLeftovers: { base: [], work: [] } });
  const redrawn = valueChanges => ({ ...laidOut(valueChanges), graphicsComparable: false, redrawn: "layout", contentChanges: [] });
  for (const [name, page] of [["same layout", laidOut], ["redrawn", redrawn]]) {
    const summary = k.summarizeCircuitLocalDiff(page([...pads, part, value]));
    const all = [...summary.findings, ...summary.additionalFindings], standing = all.filter(finding => !k.isCircuitReferenceFinding(finding));
    assert.deepEqual(plain(standing.map(finding => finding.title).sort()), ["R5 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標", "TP4 的數值不一樣：0Ω → 100Ω"], name);
    const quiet = all.filter(finding => finding.title.includes("測試點"));
    assert.deepEqual(plain(quiet.map(finding => finding.title)), [line], name);
    assert.equal(quiet[0].officialEvidence, "基準版：TP10 標了不上件", name);
    assert.equal(quiet[0].workingEvidence, "比對版：TP1、TP2、TP3A（打叉） 標了不上件", name);
    assert.ok(quiet[0].officialBox && quiet[0].workingBox, `${name}: the first test point can be shown with 參考框`);
    assert.equal(summary.own, 2, `${name}: the line is not one of the page's own findings`);
    assert.equal(summary.counts.changed, 2, `${name}: and is not counted`);
    // A page whose only difference is such marks has nothing to handle.
    const only = k.summarizeCircuitLocalDiff(page(pads));
    assert.equal(only.own, 0, name);
    assert.equal(only.counts.changed, 0, name);
    assert.ok([...only.findings, ...only.additionalFindings].every(finding => k.isCircuitReferenceFinding(finding)), name);
  }
  // Only a Ref Des of TP and digits is a test point; a mark both drawings carry at different places stays the look-at line it was.
  for (const refdes of ["TPM1", "TPS5", "T1", "JTP2", "TP"]) {
    const titles = k.summarizeCircuitLocalDiff(laidOut([mark(refdes, "work", 0.5)])).findings.map(finding => finding.title);
    assert.deepEqual(plain(titles), [`${refdes} 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標`], refdes);
  }
});
