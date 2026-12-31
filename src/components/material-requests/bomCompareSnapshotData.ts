import { sources69 } from "./bom69Scope.ts";
import { bomCompareVerdictLabel, type BomCompareResult, type BomCompareRow } from "./bomCompare.ts";
import type { CompanyGroup, CompanyLine } from "./bomCompare69.ts";
import type { SourceMatch } from "./bomCompare69Audit.ts";
import { compare69Lines, type ComparedLine } from "./bomCompare69Lines.ts";
import { resolve69Groups } from "./bom69Decision.ts";
import { classify69 } from "./bom69Queue.ts";
import { overviewFor } from "./bom69Overview.ts";
import { differenceText } from "./bomCompareExplanation.ts";
import { individualNvSources } from "./bomCompareSources.ts";
import { explainLine, type Finding } from "./bomManufacturerEvidence.ts";

// A main line is also a CompanyGroup at runtime. Never spread it into its checks
// or candidate links: each of those would carry the full reference and part tree.
function companyLine({ line, partNumber, name, description, approval, mount }: CompanyLine) {
  return { line, partNumber, name, description, approval, mount };
}

function companySide(group: CompanyGroup) {
  return {
    ...companyLine(group), qty: group.qty, notFitted: group.notFitted, optional: group.optional,
    alternates: group.alternates.map(companyLine),
  };
}

// parentLine joins back to own.line in the same run, even when the parent
// has been split into multiple rows because NV lists different AMLs.
function sourceLink({ line, parent, source, caution }: SourceMatch) {
  return {
    line: line.line, partNumber: line.partNumber, main: parent.line === line.line,
    parentLine: parent.line, parentPartNumber: parent.partNumber, firstRef: parent.refs[0],
    nvRow: source.row, manufacturer: source.manufacturer, mpn: source.mpn, caution,
  };
}

function partIdentity({ line, main, maker, mpn, nvSource }: ComparedLine) {
  return { line: line.line, partNumber: line.partNumber, main, maker, mpn, nvRow: nvSource?.row ?? null };
}

function lineCheck({ item, category, title, identity, reasons, facts, pending, evidence }: Finding) {
  return {
    ...partIdentity(item), match: item.match, equal: item.equal, differences: item.differences,
    uncertain: item.uncertain, category, title, identity, reasons, facts, pending,
    ...(evidence && { evidence }),
  };
}

function snapshotRow(row: BomCompareRow, findings?: ReadonlyMap<string, Finding[]>) {
  const { own, nv, group69, audit } = row;
  const checks = row.mode === "69-nv"
    ? findings?.get(row.id) ?? compare69Lines(row).map(line => explainLine(line))
    : undefined;
  const overview = checks && classify69(row, checks, overviewFor(row, checks));
  const winner = group69?.winner;
  const reason = winner ? group69.reason : overview
    ? [overview.text, overview.detail].filter(Boolean).join("。")
    : differenceText(row);
  return {
    id: row.id, refs: row.refs, verdict: row.verdict,
    label: overview?.label ?? bomCompareVerdictLabel(row.verdict, row.mode), reason,
    ...(row.note && { note: row.note }),
    ...(row.nvConflict && { nvConflict: row.nvConflict }),
    own: row.companyA ? companySide(row.companyA) : own ?? null,
    nv: row.companyB ? companySide(row.companyB) : nv ? { ...nv, sources: (row.mode === "69-nv" ? sources69 : individualNvSources)(nv.sources) } : null,
    // For alternate passes, retain the primary mismatch on that line, not on the winning group.
    differences: winner?.differences ?? row.differences, compared: winner?.equal ?? row.compared,
    ...(group69 ? {
      primaryVerdict: group69.primaryVerdict, winner: winner ? partIdentity(winner) : null,
      alternatives: group69.alternatives, checks: checks?.map(lineCheck) ?? [],
    } : row.mode !== "69-69" && { mpn: row.mpn, mpnMatch: row.mpnMatch ?? null, specs: row.specs ?? null }),
    ...(audit && { audit: {
      kind: audit.kind, reason: audit.reason, action: audit.action,
      ...(audit.note && { note: audit.note }),
      matches: audit.matches.map(sourceLink), candidates: audit.candidates.map(sourceLink),
    } }),
  };
}

/** Persist the full comparison, independent of the current view, search, page and personal review marks. */
export function buildComparisonSnapshot(result: BomCompareResult, findings?: ReadonlyMap<string, Finding[]>) {
  const full = resolve69Groups(result, findings);
  const rows = full.rows.map(row => snapshotRow(row, findings));
  const same = full.counts.same.rows;
  const summary = {
    version: 1, mode: full.mode ?? "orcad-nv", groups: rows.length, same, review: rows.length - same,
    counts: full.counts, refs: full.refs, warnings: full.warnings, unplaced: full.unplaced.length,
    ...(full.unplaced.length && { unplacedRows: full.unplaced }),
    ...(full.aml && { aml: full.aml }),
    ...(full.audit && { audit: full.audit }),
    ...(full.companyA && { companyA: full.companyA }),
    ...(full.companyB && { companyB: full.companyB }),
  };
  return { rows, summary };
}

export type ComparisonSnapshot = ReturnType<typeof buildComparisonSnapshot>;
