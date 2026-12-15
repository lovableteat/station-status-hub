import { impedanceOf, targetKind, type CouponKind, type Target } from "./couponModel.ts";

export type RuleRow = {
  n: number;
  hidden?: boolean;
  values: Map<string, string>;
  formulas: Set<string>;
};
export type RuleBlock = { codeCol: string; netCol: string; targets: Target[] };
export const folded = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_./:()（）\-*]+/g, "");
const netHeader = /^(?:(?:eechecking|coupon|ee)?(?:netlist|netnames?|netlistnames?)(?:eechecking|ee|網名|線名)?|網路名稱|網名|線名|網表|訊號名稱)$/;
const codeHeader = /^(?:buscode|rulecode|couponcode|匯流排代碼)$/;
const categoryHeader = /^(?:category|類別|分類|阻抗類別)$/;
const kindHeader = /^(?:bus|busname|topology|type|coupontype|testtype|coupon|測試類型|類型|用途|拓撲)$/;
const ohmHeader = /^(?:impedance|阻抗|目標阻抗|targetimpedance|z0|zdiff)(?:ω|ohms?)?$/;
const geometryHeader = /^(width|線寬|differentialspacing|diffspacing|差分間距)$/;
const usable = (s: string) => !/^(?:#.*|-+|n\/?a|0)$/i.test(s);
const get = (row: RuleRow, col: string) => row.values.get(col) || "";

function geometryFields(header: RuleRow[]) {
  const byLayer = new Map<string, { layer: string; width: string; gap: string; unit: string }>();
  const keys = new Set(header.flatMap(r => Array.from(r.values.keys())));
  let group = "";
  let titleRow: RuleRow | undefined;
  for (const col of Array.from(keys).sort((a,b) => a.length-b.length || a.localeCompare(b))) {
    const labels = header.map(row => get(row, col)).filter(Boolean);
    const section = header.find(row => geometryHeader.test(folded(get(row,col))));
    if (section) {
      titleRow = section;
      const next = /^(width|線寬)$/.test(folded(get(section,col))) ? "width" : "gap";
      if (next === "width" && group !== "width") byLayer.clear();
      group = next;
    } else if (titleRow && get(titleRow,col)) group = "";
    const layer = labels.find(x => /^L\d+(?:[\s,/-]*L?\d+)*$/i.test(x));
    if (!layer || !group) continue;
    const unit = labels.find(x => /^(?:mils?|mm|μm|um)$/i.test(x)) || "";
    if (!byLayer.has(layer)) byLayer.set(layer, {layer, width:"", gap:"", unit});
    const entry = byLayer.get(layer)!;
    if (group === "width" && !entry.width) entry.width = col;
    if (group === "gap" && !entry.gap) entry.gap = col;
  }
  return Array.from(byLayer.values()).filter(d => d.width);
}

function kindFromLabel(label: string): CouponKind | undefined {
  const key = folded(label);
  if (/^(?:insertionloss|il|deltal|插入損耗)$/.test(key)) return "loss";
  if (/^(?:impedance|imp|tdr|阻抗|阻抗測試)$/.test(key)) return "impedance";
  return targetKind(label);
}

// Identify the destination by its own header. Rule tables can move, use merged
// Bus cells or have formulas with no last calculated value in the BusCode column.
export function detectRules(rows: RuleRow[], sheetName: string, hiddenSheet = false) {
  const blocks = new Map<string, RuleBlock>();
  const stack: string[] = [];
  const headers: { col: string; n: number }[] = [];
  for (const row of rows) {
    for (const [col,val] of row.values) {
      if (netHeader.test(folded(val))) headers.push({col,n:row.n});
    }
  }
  if (!headers.length) {
    // A manufacturer's Stackup sheet can carry impedance profiles but no
    // Netlist destination. Report what was found, without inventing addresses.
    for (let i=1; i<rows.length; i++) {
      if (!Array.from(rows[i-1].values.values()).some(v => /sim\.?\s*imp|模擬阻抗/i.test(v))) continue;
      for (const [col,val] of rows[i].values) {
        if (!/^(?:width|線寬)$/.test(folded(val))) continue;
        const impedance = impedanceOf(get(rows[i-1],col),true);
        if (impedance && !stack.includes(impedance)) stack.push(impedance);
      }
    }
  }
  for (const {col: netCol, n} of headers) {
    const nearby = rows.filter(row => row.n >= n-6 && row.n <= n+6);
    const columns = (test: RegExp) => Array.from(new Set(nearby.flatMap(row =>
      Array.from(row.values).filter(([,v]) => test.test(folded(v))).map(([c]) => c))));
    const codeCol = columns(codeHeader)[0] || "";
    const kindCols = columns(kindHeader);
    const categories = columns(categoryHeader);
    const ohms = columns(ohmHeader);
    const fields = geometryFields(nearby);
    const next = headers.find(h => h.col === netCol && h.n > n)?.n ?? Infinity;
    const block = blocks.get(netCol) ?? {netCol, codeCol, targets:[] as Target[]};
    for (const row of rows) {
      if (row.n <= n || row.n >= next) continue;
      const items = (cols: string[]) => cols.map(col => get(row,col)).filter(v => v && usable(v));
      const storedCode = get(row,codeCol);
      const code = usable(storedCode) ? storedCode : "";
      const labels = items(kindCols);
      const fallback = !codeCol ? Array.from(row.values).find(([c,v]) => c !== netCol && targetKind(v))?.[1] : undefined;
      const kind = targetKind(code) ?? labels.map(kindFromLabel).find(Boolean) ?? targetKind(fallback || "");
      if (!kind) continue;
      // A normal bus may also have an impedance column. Only Coupon
      // sections or explicitly labelled Coupon rows are writable.
      const coupon = [code, ...labels, fallback, sheetName].some(v => v && /coupon|測試券|測試片/i.test(v));
      if (!coupon) continue;
      const category = items(categories);
      const fromCode = impedanceOf(code) || impedanceOf(fallback || "") || labels.map(v => impedanceOf(v)).find(Boolean);
      const fromCategory = category.map(v => impedanceOf(v,true)).find(Boolean);
      const impedances = items(ohms).map(v => impedanceOf(v,true)).filter(Boolean);
      const impedance = fromCode || fromCategory || impedances.at(-1) || "";
      const note = fromCode && fromCategory && fromCode !== fromCategory ? "BusCode 與類別阻抗不一致" :
        !impedance ? "未辨識阻抗" : undefined;
      const geometry = fields.map(({layer,width,gap,unit}) => ({
        layer, width:get(row,width), gap:get(row,gap), unit,
      })).filter(g => g.width && usable(g.width));
      block.targets.push({
        cell: netCol + row.n, kind, impedance, code: code || fallback || [...labels, ...category].join(" · "),
        existing: row.formulas.has(netCol) ? "原有公式" : get(row, netCol),
        hidden: hiddenSheet || !!row.hidden, note, geometry,
      });
    }
    if (block.targets.length) blocks.set(netCol,block);
  }
  return { blocks:Array.from(blocks.values()), stack, hasNetlist:!!headers.length };
}
