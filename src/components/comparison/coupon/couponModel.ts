export type CouponKind = "loss" | "impedance";
export type Target = {
  cell: string;
  code: string;
  kind: CouponKind;
  impedance: string;
  existing: string;
  hidden?: boolean;
  note?: string;
  geometry?: { layer: string; width: string; gap: string; unit: string }[];
};
export type Pin = { ref: string; pin: string };
export function targetLabel(t: Target) {
  return t.cell + " · " + (t.kind === "loss" ? "插入損耗" : "阻抗") + " " + (t.impedance ? t.impedance + "Ω" : t.code);
}
export type Signal = { name: string; pins: Pin[] };
export type Spot = { page: number; x: number; y: number; width: number; height: number; ohm?: string };
export type Circuit = {
  id: string;
  kind?: CouponKind;
  family: string;
  impedance: string;
  layer: string;
  length: string;
  signals: Signal[];
  refs: string[];
  ground: string;
  issues: string[];
  spot?: Spot;
  suggested: string;
  missingLayer?: string;
  group: string;
};
export type Locate = (signals: Signal[], refs: string[]) => { spot?: Spot; issue?: string };
export type Plan = { rows: Circuit[]; excluded: string[]; targets: Target[] };

export function impedanceOf(text: string, field = false) {
  const clean = text.normalize("NFKC").toUpperCase().replace(/T[\s_-]*B[O0]/g, "TBO");
  const value = clean.match(/(\d+(?:\.\d+)?)[\s_-]*(?:TBO[\s_-]*)?(?:OHMS?|Ω)/) ??
    (field && clean.trim().match(/^(\d+(?:\.\d+)?)(?:[\s_-]*TBO)?$/));
  return value ? Number(value[1]).toString() + (clean.includes("TBO") ? "_T-BO" : "") : "";
}

export function targetKind(code: string): CouponKind | undefined {
  const token = code.normalize("NFKC").toLowerCase().replace(/[\s_.:/()-]+/g, "");
  if (/^(?:(?:il|insertionloss|deltal|插入損耗)coupon|coupon(?:il|insertionloss|deltal|插入損耗))/.test(token)) return "loss";
  if (/^(?:(?:imp(?:edance)?|tdr|阻抗)coupon|coupon(?:imp(?:edance)?|tdr|阻抗))/.test(token)) return "impedance";
}

export function matchingTargets(targets: Target[], signal: Pick<Circuit, "kind" | "impedance">) {
  return targets.filter(t => !t.hidden && !t.note && signal.kind && signal.impedance &&
    t.kind === signal.kind && t.impedance === signal.impedance);
}

// The PDF index, pin checks and signal groups belong to the drawing. Only
// destinations depend on the selected workbook, even if its name is unchanged.
export function applyTargets(plan: Plan, targets: Target[]): Plan {
  const rows = plan.rows.map(row => {
    const matching = matchingTargets(targets,row);
    const target = matching.length === 1 && !matching[0].existing && !row.issues.length ? matching[0] : undefined;
    const layer = row.layer.replace(/^IN/, "L");
    const layers = target?.geometry?.map(g => g.layer);
    // Require explicit inner layers only when this rule lists usable widths.
    // Never infer the board's bottom layer from a file name.
    const missingLayer = layers?.length && /^L\d+$/.test(layer) && !layers.some(l => l.includes("-")) &&
      !layers.some(l => l.match(/\d+/g)?.includes(layer.slice(1))) ? layer : undefined;
    return { ...row, missingLayer, suggested: target && !missingLayer ? target.cell : "" };
  });
  return { rows, targets, excluded:plan.excluded };
}

export function parseNets(text: string) {
  const nets: Signal[] = [];
  for (const block of text.split(/^[ \t]*NET_NAME\b/im).slice(1)) {
    const name = block.match(/^\s*'([^']+)'/)?.[1];
    if (!name) throw new Error("有無法辨識的 NET_NAME，請檢查 pstxnet.dat。");
    const pins = Array.from(block.matchAll(/^\s*NODE_NAME\s+'?([^\s']+)'?\s+'?([^\s';:]+)/gim), m => ({ ref: m[1], pin: m[2] }));
    nets.push({ name, pins });
  }
  if (!nets.length) throw new Error("pstxnet.dat 中找不到 NET_NAME。");
  return nets;
}

const layerRank = (s: string) => s === "TOP" ? 0 : s === "BTM" ? 1000 : Number(s.replace(/\D/g, "")) || 1001;
const polarity = /_(?:D)?([PN])(?:_\d+)?$/i;
const clean = (name: string) => name.toUpperCase().replace(polarity, "");
const unique = (items: string[]) => Array.from(new Set(items));
const refsOf = (s: Signal) => unique(s.pins.map(p => p.ref)).sort();

// Only check pins declared as ground/signal in the supplied part library.
// A one-pad TDR trace is valid here. Do not infer a missing far-end probe.
function connectionIndex(nets: Signal[], chipList: string) {
  const owners = new Map<string, string[]>();
  for (const net of nets) {
    for (const {ref,pin} of net.pins) {
      const id = ref+"."+pin;
      if (!owners.has(id)) owners.set(id, []);
      owners.get(id)!.push(net.name);
    }
  }
  const chips = new Map<string, Map<string,string>>();
  for (const m of chipList.matchAll(/^\s*primitive\s+'([^']+)'([\s\S]*?)end_primitive\b/gim)) {
    const pins = new Map<string,string>();
    for (const pin of m[2].matchAll(/'([^']+)'\s*:\s*PIN_NUMBER\s*=\s*'\(([^)]+)\)'/gi)) {
      for (const n of pin[2].split(",")) if (n.trim() && n.trim() !== "0") pins.set(n.trim(),pin[1]);
    }
    chips.set(m[1],pins);
  }
  return { owners, chips };
}

function describe(name: string) {
  const raw = clean(name);
  const layer = raw.match(/(?:^|_)(TOP|BTM|BOTTOM|IN\d+|L\d+)(?:_|$)/)?.[1]?.replace("BOTTOM", "BTM") ?? "";
  const length = raw.match(/(?:^|_)(\d+(?:\.\d+)?)_?IN(?:CH)?(?:_|$)/)?.[1] ?? "";
  const impedance = impedanceOf(raw);
  const delta = /^DELTA[_-]?L(?:_|$)/.test(raw);
  const tdr = /^TDR(?:_|$)/.test(raw);
  const kind = delta ? "loss" : tdr ? "impedance" : targetKind(raw);
  const family = delta ? "Delta-L" : tdr ? "TDR" : kind === "loss" ? "IL" : kind ? "Impedance" : "其他";
  return { family, kind, layer, length, impedance };
}

// Allegro may append a different numeric suffix to each leg when a drawing label
// is reused. Group by physical endpoints too, but never strip the exported name.
export function analyze(nets: Signal[], targets: Target[], locate: Locate, partList = "", chipList = ""): Plan {
  const parts = new Map(Array.from(partList.matchAll(/^\s*PART_NAME\s+'?([^\s']+)'?\s+'([^']+)'/gim), m => [m[1], m[2]] as const));
  const {owners, chips} = connectionIndex(nets,chipList);
  const grouped = new Map<string, Signal[]>();
  const labels = new Map<string, number>();
  const excluded: string[] = [];
  for (const net of nets) {
    if (/^(?:[ATDPS]?GND|NC|NOCONNECT)(?:_\d+)?$/i.test(net.name)) {
      excluded.push(net.name);
      continue;
    }
    const key = JSON.stringify([clean(net.name), refsOf(net)]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(net);
    labels.set(net.name, (labels.get(net.name) ?? 0) + 1);
  }
  const rows: Circuit[] = [];
  for (const [id, signals] of grouped) {
    const side = (s: Signal) => s.name.match(polarity)?.[1]?.toUpperCase();
    signals.sort((a, b) => Number(side(b) === "P") - Number(side(a) === "P"));
    const first = signals[0];
    const meta = describe(first.name);
    const refs = refsOf(first);
    const { spot, issue } = locate(signals, refs);
    const issues: string[] = [];
    if (spot?.ohm && meta.impedance && spot.ohm !== meta.impedance.split("_")[0]) {
      issues.push("PDF 標題 " + spot.ohm + "Ω，線名 " + meta.impedance + "Ω");
    }
    if (issue) issues.push(issue);
    if (signals.some(s => /_D?[PN]_\d+$/i.test(s.name))) issues.push("線名帶有數字尾碼，請核對重名");
    if (signals.some(s => labels.get(s.name)! > 1)) issues.push("NET_NAME 重複");
    if (meta.family === "Delta-L" || signals.some(side)) {
      if (signals.length !== 2 || !signals.some(s => side(s) === "P") || !signals.some(s => side(s) === "N")) issues.push("差分對不完整或重複");
    }
    if (signals.some(s => !s.pins.length) || (meta.family === "Delta-L" && (refs.length !== 2 || signals.some(s => s.pins.length !== 2)))) issues.push("請核對兩端接腳");
    if (parts.size && refs.some(ref => !parts.has(ref))) issues.push("零件表找不到對應位號");
    if (chips.size && refs.some(ref => parts.has(ref) && !chips.has(parts.get(ref)!))) issues.push("接腳表缺少元件定義");
    const grounds = new Set<string>();
    const errors = new Set<string>();
    for (const s of signals) {
      for (const {ref,pin} of s.pins) {
        const id = ref+"."+pin;
        if (owners.get(id)?.length !== 1) errors.add(id+" 重複接到多條線");
        const pins = chips.get(parts.get(ref) ?? "");
        if (pins?.size && !pins.has(pin)) errors.add(id+" 未列在元件定義");
        if (/^GND\d*$/i.test(pins?.get(pin) ?? "")) errors.add(id+" 為接地腳，卻接到訊號");
      }
    }
    for (const ref of refs) {
      const pins = chips.get(parts.get(ref) ?? "");
      if (!pins) continue;
      const missing: string[] = [];
      for (const [pin,label] of pins) {
        if (!/^GND\d*$/i.test(label)) continue;
        const names = owners.get(ref+"."+pin);
        if (names?.length === 1 && /GND/i.test(names[0])) grounds.add(names[0]);
        else missing.push(pin);
      }
      if (missing.length) errors.add(ref+" 接地腳待核對（"+missing.join("、")+"）");
    }
    if (grounds.size > 1) errors.add("同組接地網不同，請核對");
    issues.push(...errors);
    if (!spot) issues.push("PDF 未找到唯一位置");
    const group = meta.family + " " + (meta.impedance ? meta.impedance + "Ω" : "未辨識");
    rows.push({ ...meta, id, signals, refs, ground: Array.from(grounds).join(" / "), spot, issues, suggested:"", group });
  }
  rows.sort((a,b) => a.family.localeCompare(b.family) || a.impedance.localeCompare(b.impedance,"en",{numeric:true}) ||
    layerRank(a.layer) - layerRank(b.layer) || Number(a.length) - Number(b.length) || a.id.localeCompare(b.id));
  return applyTargets({ rows, excluded, targets:[] }, targets);
}

export function assignment(row: Circuit, edits: Record<string, string>) {
  return edits[row.id] ?? row.suggested;
}

export function planCells(plan: Plan, edits: Record<string, string>) {
  const cells = new Map<string, string[]>();
  const used = new Set<string>();
  for (const row of plan.rows) {
    const cell = assignment(row, edits);
    if (!cell) continue;
    if (!plan.targets.some(t => t.cell === cell && !t.existing)) throw new Error("目標欄位已經有內容，請重新指定。");
    if (!cells.has(cell)) cells.set(cell, []);
    for (const signal of row.signals) {
      if (used.has(signal.name)) throw new Error("Net 重複指派，請保留一筆 " + signal.name);
      used.add(signal.name);
      cells.get(cell)!.push(signal.name);
    }
  }
  return cells;
}
