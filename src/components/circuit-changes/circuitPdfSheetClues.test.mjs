import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const { loader } = require("../../../tests/support/renderHarness.cjs");
const { circuitSheetClueRows, circuitSheetClueColumns } = loader()("src/components/circuit-changes/circuitPdfSheetClues.ts");
const value = (row, header) => row[circuitSheetClueColumns.findIndex(([name]) => name === header)];
const drawing = { title: "SPI boot", titleSource: "field", printedPage: 43, printedTotal: 180, isIndex: false,
  titleAlternatives: [{ source: "heading", text: "Boot flash" }, { source: "field", text: "SPI boot" }],
  tokens: ["COMMON_CLK", "FLASH_CS_N", "U3400", "R4423", "R4424", "C9762", "C12345", "U3400", "GND", "B2", "A1", "PRIVATE-WORD", "https://example.invalid"] };

test("sheet clues distinguish native, contents and heading data, expose only five representative labels and keep unknown images separate from zero", () => {
  const index = { title: "Contents", titleSource: "field", printedPage: 2, printedTotal: 180, isIndex: true,
    contentsEntries: [{first: 43, last: 43, title: "Different SPI"}], tokens: ["COMMON_CLK"] };
  const unread = { ...drawing, title: "", titleSource: undefined, printedPage: null, titleAlternatives: [], tokens: [] };
  const digest = "d".repeat(64);
  const raw = [drawing, index, unread];
  const effective = [{...drawing, contentsDisagreesWithField: true}, index, unread];
  const images = [{page: 1, state: "read", images: [{width: 400, height: 300,
    box: {x: .1, y: .2, width: .3, height:.4}, sha256:digest, kind:"rgba"}]},
    {page: 2, state: "read", images: []}, {page: 3, state: "unavailable", images: []}];
  const evidence = {page:null,reason:"ambiguous",candidateDiagnostic:{baselinePage:27,score:.57,margin:0,reason:"候選重複"},
    candidateAlternatives:[{baselinePage:31,score:.55,reason:"分數接近"}]};
  const [a, b, c] = circuitSheetClueRows("比對版", raw, effective, images, () => evidence);
  assert.equal(value(a, "直接圖名"), "SPI boot");
  assert.equal(value(a, "頁首圖名"), "Boot flash");
  assert.equal(value(a, "目錄圖名"), "Different SPI");
  assert.equal(value(a, "目錄核對"), "目錄與本頁圖框不一致");
  assert.equal(value(a, "工程線索數"), 7);
  const sample = value(a, "代表工程線索（最多 5 個）").split("、");
  assert.equal(sample.length, 5);
  assert.ok(sample.includes("FLASH_CS_N") && !sample.includes("COMMON_CLK"));
  assert.equal(value(a, "主插圖 SHA-256"), digest);
  assert.equal(value(a, "排除候選（基準版 PDF 頁）"), 27);
  assert.equal(value(a, "與次名分差"), 0);
  assert.match(value(a, "其他候選與原因"), /第 31 頁.*分數接近/);
  assert.equal(value(b, "主插圖數"), 0);
  assert.equal(value(c, "圖上頁碼"), null);
  assert.equal(value(c, "主插圖數"), null);
  assert.equal(value(c, "主插圖讀取狀態"), "無法讀取");
  assert.doesNotMatch(JSON.stringify([a,b,c]), /example\.invalid|PRIVATE-WORD/);
  for (const role of ["比對版", "基準版"]) {
    const [matched] = circuitSheetClueRows(role, raw, effective, images, () => ({...evidence, page: role === "基準版" ? null : 27}));
    assert.equal(value(matched, "排除候選（基準版 PDF 頁）"), null);
    assert.equal(value(matched, "其他候選與原因"), "");
  }
});
