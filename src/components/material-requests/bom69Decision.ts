import type { BomCompareResult, BomCompareRow, BomCompareVerdict } from "./bomCompare.ts";
import { compare69Lines, type ComparedLine } from "./bomCompare69Lines.ts";
import { explainLine, lineRole, type Finding } from "./bomManufacturerEvidence.ts";
import { valid, type CompanyAudit } from "./bomCompare69Audit.ts";

export interface Group69Decision {
  primaryVerdict: BomCompareVerdict;
  winner?: ComparedLine;
  alternatives: string[];
  reason: string;
}

// Check a complete 69 line against its own paired NV source. Never combine different
// alternatives, use another reference's candidate, or treat a partial MPN as exact.
export function complete({ item, category, pending }: Finding) {
  return item.match === "exact" && !!item.nvSource && valid(item.line.partNumber)
    && !item.differences.length && !item.uncertain.length && !pending && category === "ok";
}

function decide(row: BomCompareRow, findings: Finding[]): BomCompareRow {
  const primaryVerdict = row.verdict;
  const unchanged: Group69Decision = { primaryVerdict, reason: "", alternatives: [] };
  if (!row.own || !row.nv || row.own.notFitted !== row.nv.notFitted || primaryVerdict === "fitted") {
    return { ...row, group69: unchanged };
  }

  const matches = findings.filter(complete).map(f => f.item);
  const winner = matches.find(item => item.main) ?? matches[0];
  if (!winner) {
    // The primary comparison alone also accepts near MPNs or shared spec values.
    // Those are useful clues, but don't prove there is a complete match in this group.
    const main = findings.find(f => f.item.main);
    let verdict = primaryVerdict;
    if (verdict === "same") {
      if (main?.item.differences.length || main?.category === "nv" || main?.category === "name") verdict = "spec";
      else if (main && main.item.match !== "exact" && main.item.match !== "unknown") verdict = "mpn";
      else verdict = "unknown";
    }
    const audit = row.audit?.kind === "main" || row.audit?.kind === "alternate"
      ? { ...row.audit, kind: "verify" as const, reason: "NV 有列相同的廠牌與料號，但還沒找到規格也能確認的用料。", action: "請核對展開明細裡的差異或缺少的資料。" }
      : row.audit;
    return { ...row, audit, verdict, group69: unchanged };
  }

  const reason = lineRole(winner) + " " + winner.line.partNumber + " 符合 NV（" + winner.maker + " " + winner.mpn + "）"
    + (winner.rating?.confirmed ? "。" + winner.rating.note : "");
  const approval = winner.line.approval;
  const action = !approval || !/^(?:完全承認|已承認|APPROVED)$/i.test(approval)
    ? "公司承認狀態為「" + (approval || "未填") + "」，採用前請確認是否已核准。"
    : "實際備料時請核對廠牌及完整料號。";
  const audit: CompanyAudit | undefined = row.audit && {
    ...row.audit, kind: winner.main ? "main" : "alternate", reason, action,
  };
  const alternatives = [...new Set(matches.filter(item => !item.main).map(item => item.line.partNumber))];
  return { ...row, verdict: "same", audit, group69: { primaryVerdict, winner, reason, alternatives } };
}

/** Convert primary-only comparisons into the per-position results used in 69 ↔ NV review,
 * history and downloads. Keep the input and its annotation keys intact. */
export function resolve69Groups(result: BomCompareResult, findings?: ReadonlyMap<string, Finding[]>): BomCompareResult {
  if (result.mode !== "69-nv" || !result.rows.length || result.rows[0].group69) return result;
  const counts = structuredClone(result.counts);
  const audit = structuredClone(result.audit);
  const rows = result.rows.map(row => {
    const resolved = decide(row, findings?.get(row.id) ?? compare69Lines(row).map(item => explainLine(item)));
    if (row.verdict !== resolved.verdict) {
      counts[row.verdict].rows--;
      counts[row.verdict].refs -= row.refs.length;
      counts[resolved.verdict].rows++;
      counts[resolved.verdict].refs += row.refs.length;
    }
    if (audit && row.audit && resolved.audit && row.audit.kind !== resolved.audit.kind) {
      audit[row.audit.kind].rows--;
      audit[row.audit.kind].refs -= row.refs.length;
      audit[resolved.audit.kind].rows++;
      audit[resolved.audit.kind].refs += row.refs.length;
    }
    return resolved;
  });
  rows.sort((a, b) => Number(a.verdict === "same") - Number(b.verdict === "same"));
  return { ...result, rows, counts, audit };
}
