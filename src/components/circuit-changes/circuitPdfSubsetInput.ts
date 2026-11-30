export const MAX_SUBSET_PAGES = 20;
export function parseSubsetPages(input: string, count: number): { pages: number[]; error?: never } | { error: string; pages?: never } {
  const parts = input.normalize("NFKC").split(/[,、]/).map(value => value.trim());
  if (!input.trim()) return { error: "請輸入比對版 PDF 實體頁，例如 13,2,7。" };
  if (parts.length > MAX_SUBSET_PAGES) return { error: `最多可指定 ${MAX_SUBSET_PAGES} 頁。` };
  const pages: number[] = [];
  for (const [i, text] of parts.entries()) {
    if (!/^\d+$/.test(text)) return { error: `第 ${i + 1} 項請填單一頁碼，以逗號分隔。` };
    const page = Number(text);
    if (page < 1 || page > count) return { error: `第 ${i + 1} 項超出範圍（1–${count}）。` };
    if (pages.includes(page)) return { error: `第 ${page} 頁重複，請只填一次。` };
    pages.push(page);
  }
  return { pages };
}
