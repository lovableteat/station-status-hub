import type { CircuitPdfSheetMatch } from "./circuitPdfAlign";
import { circuitTokenType } from "./circuitPdfLocalDiff";
import type { CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";
import { circuitArtworkTooLarge, type CircuitPdfSheetImageEvidence } from "./circuitPdfSheetImages";

export const circuitSheetClueColumns = [
  ["版本", 12], ["PDF 實體頁", 15], ["圖上頁碼", 13], ["圖上總頁數", 15],
  ["直接圖名", 48], ["直接圖名來源", 18], ["頁首圖名", 48], ["目錄圖名", 48],
  ["工程線索數", 15], ["代表工程線索（最多 5 個）", 68], ["目錄核對", 34],
  ["主插圖讀取狀態", 22], ["主插圖數", 14], ["主插圖像素尺寸", 25],
  ["主插圖位置（左、上、寬、高；頁面比例）", 45], ["主插圖 SHA-256", 72],
  ["排除候選（基準版 PDF 頁）", 26], ["排除原因", 48],
  ["候選分數", 14], ["與次名分差", 14], ["其他候選與原因", 68], ["文字讀取狀態", 22],
] as const;

export type CircuitPdfSheetClue = (string | number | null)[];
type Role = "基準版" | "比對版";

function isEngineeringClue(word: string) {
  if (word.length > 96 || !/^[A-Z\d_+#.-]+$/.test(word) || /^(?:[A-Z]\d{1,2}|[AVD]?GND|VCC|VDD|VSS)$/.test(word)) return false;
  const type = circuitTokenType(word);
  return type === "refdes" || type === "net";
}

/** One physical page per row. Keep only a handful of labels that best distinguish the page within its PDF. */
export function circuitSheetClueRows(role: Role, raw: readonly CircuitPdfSheetIdentity[], effective: readonly CircuitPdfSheetIdentity[],
  imageEvidence: readonly CircuitPdfSheetImageEvidence[], matchFor?: (page: number) => CircuitPdfSheetMatch | undefined): CircuitPdfSheetClue[] {
  const words = raw.map(sheet => [...new Set(sheet.tokens.filter(isEngineeringClue))]);
  const frequency = new Map<string, number>();
  for (const list of words) for (const word of list) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const imagesByPage = new Map(imageEvidence.map(item => [item.page, item]));
  const catalogEntries = raw.flatMap(sheet => sheet.isIndex ? sheet.contentsEntries ?? [] : []);
  return raw.map((sheet, index) => {
    const page = index + 1, enriched = effective[index];
    const names = sheet.titleAlternatives ?? [];
    const heading = names.find(name => name.source === "heading")?.text ?? (sheet.titleSource === "heading" ? sheet.title : "");
    const catalog = enriched?.titleAlternatives?.find(name => name.source === "contents")?.text ?? "";
    const printed = sheet.printedPage;
    const catalogCandidates = !catalog && !sheet.isIndex && printed !== null
      ? [...new Set(catalogEntries.filter(entry => entry.first <= printed && printed <= entry.last).map(entry => entry.title))] : [];
    const imaging = imagesByPage.get(page);
    const state = imaging?.state ?? "unavailable";
    const images = imaging?.images ?? [];
    const match = role === "比對版" ? matchFor?.(page) : undefined;
    const declined = match?.page === null ? match : undefined;
    const candidate = declined?.candidateDiagnostic;
    const otherCandidates = declined?.candidateAlternatives?.filter(item => item.baselinePage !== candidate?.baselinePage) ?? [];
    const samples = words[index].sort((a, b) => frequency.get(a)! - frequency.get(b)!).slice(0, 5);
    const rows = images.slice(0, 3);
    return [
      role, page, sheet.printedPage, sheet.printedTotal, sheet.title, sheet.titleSource === "field" ? "圖框" : sheet.titleSource === "heading" ? "頁首" : "",
      heading, catalog || catalogCandidates.slice(0, 3).join("／"), words[index].length, samples.join("、"),
      enriched?.contentsDisagreesWithField ? "目錄與本頁圖框不一致" : enriched?.titleConflict ? "圖名線索有衝突" :
        catalog ? "採用此目錄線索" : catalogCandidates.length ? "目錄列出的候選，未採用" : "",
      state === "read" ? (images.length > rows.length ? `已檢查，列出前 ${rows.length} 幅` : "已檢查") : state === "skipped" ? "略過此頁" : "無法讀取",
      state === "read" || images.length ? images.length : null,
      rows.map(image => `${image.width} × ${image.height}`).join("\n"),
      rows.map(({ box }) => [box.x, box.y, box.width, box.height].map(value => value.toFixed(4)).join(", ")).join("\n"),
      rows.map(image => image.sha256 ?? (circuitArtworkTooLarge(image.width, image.height) ? "圖太大，不取指紋" : "無法取得")).join("\n"),
      candidate?.baselinePage ?? null, candidate?.reason ?? "", candidate?.score ?? null, candidate?.margin ?? null,
      otherCandidates.slice(0, 3).map(item => `第 ${item.baselinePage} 頁 · ${item.reason}（${Number(item.score.toFixed(3))}）`).join("\n"),
      sheet.textReadFailedPage ? "重讀後仍失敗" : "已讀取",
    ];
  });
}
