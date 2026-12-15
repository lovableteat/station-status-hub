import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Locate, Spot } from "./couponModel";

type Word = Spot & { text: string };
const key = (s: string) => s.toUpperCase().trim();
const center = (a: Spot) => a.x + a.width / 2;
const distance = (a: Spot, b: Spot) => a.page === b.page ? Math.hypot(center(a)-center(b), a.y-b.y) : Infinity;

function bounds(items: Word[]): Spot {
  const x = Math.min(...items.map(i => i.x)), y = Math.min(...items.map(i => i.y));
  return {
    page: items[0].page, x, y, ohm: items[0].ohm,
    width: Math.max(...items.map(i => i.x + i.width)) - x,
    height: Math.max(...items.map(i => i.y + i.height)) - y,
  };
}

// PDF names may be repeated on different sheets. Rank by proximity to BOTH
// component references rather than selecting the first text search result.
export function makeLocator(pages: Word[][]): Locate {
  const index = new Map<string, Word[]>();
  function add(s: string, w: Word) {
    if (!index.has(s)) index.set(s, []);
    index.get(s)!.push(w);
  }
  for (const words of pages) {
    const titles: Word[] = [];
    for (const word of words) {
      if (!/\bohm[s]?\b|Ω/i.test(word.text)) continue;
      const line = words.filter(w => Math.abs(w.y-word.y) < word.height * .65 && w.x <= word.x && w.x >= word.x - .20)
        .sort((a,b) => a.x - b.x).map(w => w.text).join(" ");
      const value = line.match(/(\d+(?:\.\d+)?)\s*(?:ohms?|Ω)/i);
      if (value && /delta[-_ ]?l|diff|tdr|coupon|\bse\b/i.test(line)) titles.push({ ...word, ohm: value[1] });
    }
    for (const word of words) {
      const above = titles.filter(t => t.y <= word.y);
      word.ohm = above.sort((a,b) => distance(word,a) - distance(word,b))[0]?.ohm;
      const text = key(word.text);
      add(text, word);
      if (/^[A-Z]+\d+[A-Z]$/.test(text)) add(text.slice(0,-1), word);
    }
  }
  return (signals, refs) => {
    const hits = signals.map(signal => {
      const name = key(signal.name);
      return index.get(name) ?? index.get(name.replace(/(_D?[PN])_\d+$/, "$1")) ?? [];
    });
    const refHits = refs.map(ref => index.get(key(ref)) ?? []);
    const starts = hits.find(h => h.length) ?? [];
    const candidates = starts.map(start => {
      const evidence = refHits.map(options => Math.min(...options.map(w => distance(start,w))));
      return { start, count: evidence.filter(d => d < .15).length, score: evidence.reduce((sum,d) => sum+Math.min(d,.2),0) };
    }).sort((a,b) => b.count-a.count || a.score-b.score);
    const best = candidates[0];
    if (!best || (candidates.length > 1 && (!best.count || Math.abs(best.score-candidates[1].score) < .001))) {
      const nearby = refHits[0]?.filter(w => refHits.every(list => list.some(other => distance(w,other) < .2))) ?? [];
      if (nearby.length && nearby.every(w => distance(nearby[0], w) < .15)) {
        return { spot: bounds([nearby[0]]), issue: "僅能依位號定位，請核對原圖線名" };
      }
      return {};
    }
    const located = hits.map(list => list.slice().sort((a,b) => distance(a,best.start)-distance(b,best.start))[0])
      .filter(w => w && distance(w,best.start) < .1);
    const spot = bounds(located);
    let issue: string | undefined;
    if (located.length !== signals.length) issue = "PDF 缺少部分線名";
    else if (best.count < refHits.filter(list => list.length).length) issue = "PDF 線名與位號位置不符";
    return { spot, issue };
  };
}

export async function indexPdf(pdf: PDFDocumentProxy, signal: AbortSignal, progress: (s: string) => void) {
  const pages: Word[][] = [];
  for (let n=1; n<=pdf.numPages; n++) {
    signal.throwIfAborted();
    progress("核對原理圖 " + n + " / " + pdf.numPages + " 頁");
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({scale:1});
    const content = await page.getTextContent();
    const words: Word[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [x,y] = viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
      words.push({ text: item.str.trim(), page:n, x:x/viewport.width, y:(y-item.height)/viewport.height,
        width:item.width/viewport.width, height:item.height/viewport.height });
    }
    pages.push(words);
    page.cleanup();
  }
  return makeLocator(pages);
}
