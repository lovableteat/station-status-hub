import { circuitSheetTitleKey, type CircuitPdfSheetIdentity } from "./circuitPdfSheetIdentity";

const voltage = /^\d+(?:\.\d+)?V\d*$/;
const commonWords = new Set(["AGND","DGND","GND","PGND","VCC","VDD","VSS","SENSE","SENSING","PWR","POWER","RAIL","NET","VOLTAGE","CURRENT","INPUT","OUTPUT","SHARED","DIFF","SIGNAL","TEST"]);
const senseRef = /^[RCULQDJ]\d{1,6}(?:_[A-Z]\d+)?$/;
const rsInterfaces = new Set(["RS232","RS422","RS423","RS449","RS485","RS530"]);
export const isCircuitSenseResistor = (token:string) => /^RS[1-9]\d{0,4}(?:_[A-Z]\d+)?$/.test(token) && !rsInterfaces.has(token.split("_")[0]);

function caption(sheet: CircuitPdfSheetIdentity) {
  if (sheet.isIndex || !sheet.title || sheet.titleSource === "heading") return null;
  const key = circuitSheetTitleKey(sheet.title);
  const words = (sheet.titleSource === "contents" ? key.replace(/^[A-Z]{2,8}:/,"") : key).split(" ");
  if (!words.some(word => word === "SENSE" || word === "SENSING")) return null;
  const rails = words.flatMap(word => word.match(/(?<![A-Z0-9])\d+(?:\.\d+)?V\d*(?![A-Z0-9])/g) ?? []);
  return { words, name: words.filter(word => !voltage.test(word)).join(" "), voltage: rails.join(" ") };
}

function needsSenseProof(b: ReturnType<typeof caption>, w: ReturnType<typeof caption>) {
  return Boolean(b && w && (b.voltage || w.voltage) && (b.name !== w.name || b.voltage !== w.voltage));
}

export function needsVoltageSenseProof(b: CircuitPdfSheetIdentity, w: CircuitPdfSheetIdentity) {
  return needsSenseProof(caption(b), caption(w));
}

function sources(sheets: readonly CircuitPdfSheetIdentity[]) {
  const refs = new Map<string, number>();
  const pairs = new Map<string, number>();
  const pages = sheets.map(sheet => {
    const parts = new Set(sheet.tokens.filter(token => senseRef.test(token) || isCircuitSenseResistor(token)));
    const signals = new Map<string, number>();
    for (const token of sheet.tokens) {
      const sign = /(_P|_N|_POS|_NEG|\+|-)$/.exec(token);
      if (!sign) continue;
      const name = token.slice(0, -sign[0].length);
      const [supply, ...words] = name.split("_");
      if (!voltage.test(supply) || words.filter(word => /^[A-Z][A-Z0-9]*$/.test(word) && !commonWords.has(word)).length < 2) continue;
      // Keep the polarity convention: a "_P" and an unrelated "-"/"_NEG" cannot make a pair.
      const style = sign[0].length === 1 ? "+-" : sign[0].length === 2 ? "PN" : "POSNEG";
      const key = name + "|" + style;
      const mask = /^(?:_P|_POS|\+)$/.test(sign[0]) ? 1 : 2;
      signals.set(key, (signals.get(key) ?? 0) | mask);
    }
    const differential = new Set([...signals].filter(([,mask]) => mask === 3).map(([key]) => key));
    for (const ref of parts) refs.set(ref,(refs.get(ref) ?? 0)+1);
    for (const key of differential) pairs.set(key,(pairs.get(key) ?? 0)+1);
    return { title:caption(sheet), parts, differential };
  });
  return { pages, refs, pairs };
}

// Titles can omit the sensed voltage. The same functional differential pair and independent
// physical parts must identify both drawings even if their catalogues copied the same caption.
export function createCircuitSenseMatcher(baseline: readonly CircuitPdfSheetIdentity[], working: readonly CircuitPdfSheetIdentity[]) {
  const base = sources(baseline), work = sources(working);
  const blank = () => ({ index:-1, best:0, second:0 });
  const baseBest = baseline.map(blank), workBest = working.map(blank);
  const accepted = new Set<number>();
  function rank(row: ReturnType<typeof blank>, i: number, score: number) {
    if (score > row.best) { row.second = row.best; row.best = score; row.index = i; }
    else row.second = Math.max(row.second,score);
  }
  function observe(i:number,j:number,score:number) {
    if (base.pages[i].title) rank(baseBest[i],j,score);
    if (work.pages[j].title) rank(workBest[j],i,score);
  }
  function compare(i:number,j:number) {
    const b=base.pages[i], w=work.pages[j], bt=b.title, wt=w.title;
    if (!bt || !wt || !needsSenseProof(bt, wt)) return undefined;
    if (bt.name !== wt.name || (bt.voltage && wt.voltage)) return "感測功能或圖面標示的電壓不同";
    const specified = bt.voltage || wt.voltage;
    const terms = new Set(wt.words.filter(word=>!voltage.test(word) && !commonWords.has(word)));
    const signal = [...w.differential].some(key => {
      const words = key.split("|")[0].split("_");
      return words[0] === specified && words.slice(1).some(word=>terms.has(word)) &&
        b.differential.has(key) && base.pairs.get(key)===1 && work.pairs.get(key)===1;
    });
    if (!signal) return "缺少兩版各頁獨有、電壓與功能相符的正負感測訊號";
    const anchors = [...w.parts].filter(ref => b.parts.has(ref) && work.refs.get(ref)===1 && base.refs.get(ref)===1);
    if (anchors.length < 3) return "兩版共用且各自獨有的元件位號不足三個";
    accepted.add(j*baseline.length+i);
    return "";
  }
  function separated(i:number,j:number) {
    if (!accepted.has(j*baseline.length+i)) return true;
    const unique = (r:ReturnType<typeof blank>, index:number) => r.index===index && r.best>=.55 && r.best-r.second>=.16;
    return unique(workBest[j],i) && unique(baseBest[i],j);
  }
  return { observe, compare, separated };
}
