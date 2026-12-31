import type { Overview } from "./bom69Overview.ts";
import type { BomCompareDifference, BomCompareRow } from "./bomCompare.ts";
import { otherPartText, valid } from "./bomCompare69Audit.ts";
import type { ComparedLine } from "./bomCompare69Lines.ts";
import { BOM_SPEC_FIELDS, bomSpecFieldLabel } from "./bomCompareSpec.ts";
import { lineRole, type Finding } from "./bomManufacturerEvidence.ts";

export const bucketLabels69 = { diff: "有差異", review: "待確認", single: "單邊位號", pass: "PASS" };
export type Bucket69 = keyof typeof bucketLabels69;
export type QueueResult69 = { bucket: Bucket69; label: string; text: string; detail?: string; focusLine?: number };

function describe(d: BomCompareDifference, item: ComparedLine) {
  // Compare normalized quantities, including powers written as fractions and different SI prefixes.
  const field = BOM_SPEC_FIELDS.find(f => bomSpecFieldLabel(f, item.ownSpec.kind) === d.label);
  const own = field && item.ownSpec[field], nv = field && item.nvSpec[field];
  const direction = typeof own === "number" && typeof nv === "number" ? own < nv ? "較低" : "較高" : "不同";
  return d.label + direction + "，69 為 " + d.own + "，NV 為 " + d.nv;
}

const typo = (f: Finding) => f.category === "name" || f.category === "nv";
const different = (f: Finding) => !f.item.sourceConflict && !typo(f)
  && (f.item.differences.length > 0 || (f.category === "mismatch" && !f.evidence?.quote));

function whyReview(f: Finding, missing: string): string {
  const { item } = f;
  if (item.sourceConflict) return item.sourceConflict;
  if (typo(f)) return (f.category === "name" ? "69 品名" : "NV 描述") + "可能寫錯，" + f.reasons[0];
  if (f.category === "mismatch") return "需核對原廠資料，" + f.reasons[0];
  if (missing) return missing + (item.equal.some(field => !field.startsWith("安裝方式")) ? "，已比對的規格相同" : "，無法確認是否同一顆料");
  if (!valid(item.line.partNumber)) return "69 缺 PEGA 料號";
  if (item.uncertain.length) return item.uncertain[0];
  if (item.match === "maker") return "同一料號的廠牌不同，69 為 " + item.maker + "，NV 為 " + item.nvSource?.manufacturer;
  if (item.match === "suffix") return "料號尾碼不同，69 為 " + item.mpn + "，NV 為 " + item.nvSource?.mpn;
  if (item.match === "missing") return "NV 在這個位號沒列 " + item.maker + " " + item.mpn;
  return f.reasons[0] || f.identity;
}

function reviewLabel(f: Finding, missing: string) {
  const { item } = f;
  if (item.sourceConflict || typo(f) || f.category === "mismatch") return "待確認";
  if (missing || !valid(item.line.partNumber) || item.match === "unknown") return "缺資料";
  if (item.uncertain.length) return item.uncertain[0].includes("無法核對") ? "缺資料" : "待確認";
  if (item.match === "maker") return "廠牌不同";
  if (item.match === "suffix") return "尾碼不同";
  if (item.match === "missing") return "料號未列";
  return "待確認";
}

/** One conclusion per placement. Only the complete local winner in resolve69Groups can pass. */
export function classify69(row: BomCompareRow, lines: Finding[], summary: Overview): QueueResult69 {
  if (row.nvConflict) return { bucket: "review", label: "待確認", text: row.nvConflict };
  const elsewhere = row.audit?.candidates.length ? otherPartText(row.audit.candidates, 1) + "，不能直接換用" : "";
  if (!row.own || !row.nv) return {
    bucket: "single", label: row.own ? "只有 69" : "只有 NV", text: summary.text, detail: row.note || elsewhere || undefined,
  };
  if (row.verdict === "fitted" || row.own.notFitted !== row.nv.notFitted) return {
    bucket: "diff", label: "上件不同", text: row.own.notFitted ? "69 不上件，NV 上件" : "69 上件，NV 不上件",
  };
  if (row.group69?.winner) {
    const winner = row.group69.winner;
    if (winner.rating?.confirmed) return { bucket: "pass", label: "PASS", text: summary.text, detail: winner.rating.note };
    const detail = winner.equal.some(field => !field.startsWith("安裝方式")) ? summary.detail
      : summary.detail + "。廠牌與完整型號相符，沒有可另行核對的電性規格。";
    return { bucket: "pass", label: "PASS", text: summary.text, detail };
  }
  if (!lines.length) return { bucket: "review", label: "缺資料", text: "69 缺少這個位號的主料資料" };

  const { sources } = row.nv;
  const missing = !sources.some(s => valid(s.mpn)) ? "NV 缺廠商料號"
    : !sources.some(s => valid(s.manufacturer)) ? "NV 缺廠牌"
    : !sources.some(s => valid(s.mpn) && valid(s.manufacturer) && !s.ambiguousMaker) ? "NV 的廠牌和料號無法一一對應" : "";
  // An unverified alternative is not proof that all choices differ.
  const unresolved = lines.find(f => f.item.match === "exact" && !different(f)) ?? lines.find(f => !different(f));
  const focus = unresolved ?? lines[0];
  const { item } = focus;
  const diffs = item.differences.map(d => describe(d, item));
  const detail: string[] = [];
  if (elsewhere) detail.push(elsewhere);
  if (unresolved) {
    const main = lines.find(f => f.item.main);
    if (!item.main && main?.item.differences.length) detail.push("主料" + describe(main.item.differences[0], main.item));
    if (item.match === "missing" && item.equal.length && !item.differences.length) detail.push("已比對的項目相同，仍需確認 NV 是否接受這個料號");
    if (missing) detail.push(...item.uncertain.filter(reason => !reason.startsWith("NV")));
    const role = item.main ? "" : lineRole(item) + " " + item.line.partNumber + "，";
    return { bucket: "review", label: reviewLabel(focus, missing), text: role + whyReview(focus, missing),
      detail: detail.join("。") || undefined, focusLine: item.line.line };
  }
  if (missing) detail.push(missing + "，只能比規格");
  if (diffs.length > 1) detail.push(...diffs.slice(1));
  if (item.match === "exact") detail.push("廠牌和料號相同，請核對兩份 BOM 的品名");
  if (lines.length > 1) detail.push("主料和 " + (lines.length - 1) + " 筆替代料都與 NV 有差異");
  return { bucket: "diff", label: "規格不同", text: diffs[0] || focus.reasons[0], detail: detail.join("。") || undefined };
}
