import type { ComparisonResult } from "./types.ts";
export type Side = "a" | "b";
export const sides = ["a", "b"] as const;
export type Box = [number, number, number, number];
type Pin = { st: "pin" | "sec" | "cand" | "none"; p: number; box: Box; rd: string; sec: string; why: string };
type Place = { p: number; box?: Box; boxed: boolean; pin?: Pin; why?: string };
export type ViewerRow = { k: string; n: number; sev: string; rd: string; t: string } & Partial<Record<Side, Place | null>>;
export type DrawingInfo = { label: string; sheet: Record<string, number | string>; sha256: string; bytes: number;
  sections?: Record<string, [number, Box, string][]> };
export type ViewerData = { run_id: string; rows: ViewerRow[]; sides: Record<Side, DrawingInfo> };

export function linkedPage(from: DrawingInfo, to: DrawingInfo, page: number) {
  const number = from.sheet[page];
  const hits = number ? Object.keys(to.sheet).filter(k => to.sheet[k] === number) : [];
  return hits.length === 1 ? Number(hits[0]) : null;
}

export function locate(raw: Place | null | undefined, side: DrawingInfo) {
  const pin = raw?.pin;
  if (!raw) return { message: "這一版找不到位置，圖停在原處" };
  const unsure = pin?.st === "cand" || pin?.st === "none";
  const sections = unsure ? side.sections?.[pin.rd] ?? [] : [];
  const at = pin?.st === "pin" || pin?.st === "sec" ? pin : raw;
  const boxes = sections.filter(([p]) => p === at.p).map(([, b]) => b);
  const box: Box | undefined = boxes.length ? [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])),
    Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))] : at.box;
  const message = unsure ? "腳位定位未確認，虛線為可能的分段。" + (pin.why || "")
    : pin?.st === "sec" ? "只確認到 " + pin.sec + " 這一段，腳位位置未確認。" + (pin.why || "")
    : !box ? raw.why || "這一筆只定位到這一頁，圖上沒有框。" : "";
  return { p: at.p, box, message, sections, whole: unsure || pin?.st === "sec", unsure };
}

export function drawingSpots(rows: ViewerRow[], side: Side) {
  const spots = new Map<string, { page: number; box: Box; rows: ViewerRow[] }>();
  for (const row of rows) {
    const raw = row[side];
    const pin = raw?.pin?.st === "pin";
    const at = pin ? raw.pin : raw;
    if (!raw?.boxed || !at?.box) continue;
    const id = [pin, at.p, ...at.box.map(v => v.toFixed(1))].join("|");
    const spot = spots.get(id) ?? { page: at.p, box: at.box, rows: [] };
    spot.rows.push(row);
    spots.set(id, spot);
  }
  return [...spots.values()];
}

const validBox = (b: unknown) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite);
export async function readDrawings(result: ComparisonResult) {
  const file = (key: string) => result.artifacts.find(a => a.key === key)?.bytes;
  const bytes = file("viewer");
  if (!bytes || !result.engine051 || bytes.byteLength > 64 * 1024 * 1024) throw new Error("缺少雙圖定位資料");
  const data: ViewerData = JSON.parse(new TextDecoder().decode(bytes));
  // The drawing job writes its own short id to the annotation sidecar. It is
  // independent of the review database UUID in engine051.
  const annotation = file("annotations") ?? file("annotations_a");
  const job = annotation && JSON.parse(new TextDecoder().decode(annotation)).run_id;
  if (!data.run_id || data.run_id !== (job || result.engine051.runId) || !Array.isArray(data.rows)
    || data.rows.length !== result.rows.length || data.rows.some((row, index) => row.k !== result.rows[index].key || row.n !== index + 1))
    throw new Error("圖面與追蹤項目不符");
  const pdf = { a: file("schematic_clean_a")!, b: file("schematic_clean_b")! };
  await Promise.all(sides.map(async side => {
    const info = data.sides[side];
    if (!pdf[side] || !info.sheet || typeof info.label !== "string" || info.bytes !== pdf[side].byteLength
      || Object.values(info.sheet).some(n => !["number", "string"].includes(typeof n))
      || Object.values(info.sections ?? {}).some(list => list.some(([p, b]) => !Number.isInteger(p) || !validBox(b)))) throw new Error("圖面資料不完整");
    for (const row of data.rows) {
      const at = row[side], pin = at?.pin;
      if (typeof row.k !== "string" || typeof row.t !== "string" || !Number.isInteger(row.n) || typeof row.rd !== "string"
        || (at && (!Number.isInteger(at.p) || at.p < 1 || (at.box && !validBox(at.box)) || (at.why != null && typeof at.why !== "string")))
        || (pin && ["pin", "sec"].includes(pin.st) && (!Number.isInteger(pin.p) || !validBox(pin.box)))) throw new Error("圖面定位資料不完整");
    }
    const hash = await crypto.subtle.digest("SHA-256", pdf[side]);
    if (Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("") !== info.sha256)
      throw new Error("線路圖與比對記錄不符");
  }));
  return { data, pdf };
}
