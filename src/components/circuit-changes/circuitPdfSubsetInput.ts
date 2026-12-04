export const MAX_SUBSET_PAGES = 20;
export function parseSubsetPages(input: string, count: number): { pages: number[]; error?: never } | { error: string; pages?: never } {
  const parts = input.normalize("NFKC").split(/[,、]/).map(value => value.trim());
  if (!input.trim()) return { error: "還沒有填頁碼。請填比對版 PDF 的第幾頁，用逗號隔開，例如 13,2,7。" };
  if (parts.length > MAX_SUBSET_PAGES) return { error: `一次最多查 ${MAX_SUBSET_PAGES} 頁，你填了 ${parts.length} 頁。請分幾次查。` };
  const pages: number[] = [];
  for (const [i, text] of parts.entries()) {
    if (!/^\d+$/.test(text)) return { error: `第 ${i + 1} 個${text ? `「${text.slice(0, 12)}」不是頁碼` : "是空的"}。每一個只填一個頁碼數字，用逗號隔開，例如 13,2,7。` };
    const page = Number(text);
    if (page < 1 || page > count) return { error: `比對版只有 ${count} 頁，沒有第 ${page} 頁。請填 1 到 ${count} 之間的頁碼。` };
    if (pages.includes(page)) return { error: `第 ${page} 頁填了兩次，留一個就好。` };
    pages.push(page);
  }
  return { pages };
}
