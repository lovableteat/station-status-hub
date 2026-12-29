import type { BomCompareResult } from "./bomCompare.ts";
import type { CompareMode } from "./bomCompare69.ts";
import type { Finding } from "./bomManufacturerEvidence.ts";
import { bomCompareFileHash, type BomCompareRun } from "./bomCompareBoard.ts";
import { buildComparisonSnapshot, type ComparisonSnapshot } from "./bomCompareSnapshotData.ts";

export type BoardRef = { id: string; name: string };
export type ArchiveInput = {
  board: BoardRef; mode: CompareMode; run: BomCompareRun; number: number;
  result: BomCompareResult; findings?: ReadonlyMap<string, Finding[]>;
  source: "comparison" | "recalculated";
};
type PageInfo = {
  boardName: string; runNumber: number; comparedAt: string;
  ownName: string; ownHash: string; nvName: string; nvHash: string;
  layout: BomCompareRun["layout"]; summary: ComparisonSnapshot["summary"]; source: ArchiveInput["source"];
};
export type ArchivePage = {
  board_id: string; mode: CompareMode; run_id: string; revision: string;
  page_index: number; page_count: number; items: ComparisonSnapshot["rows"]; info: PageInfo | null;
};
export interface ArchiveStore {
  saved(board: string, mode: CompareMode, run?: string, revision?: string): Promise<{ run_id: string; revision: string }[]>;
  append(page: ArchivePage): Promise<void>;
}

// Size pages by encoded bytes, not group count. An unusually large group stays together.
// Include the page boundaries in the fingerprint to allow retrying after a change to the limit.
export async function archivePages(input: ArchiveInput, limit = 768 * 1024): Promise<ArchivePage[]> {
  const { board, mode, run, result, findings } = input;
  const { summary, rows } = buildComparisonSnapshot(result, findings);
  if (summary.mode !== mode || !board.id || !run.id || input.number < 1) throw new Error("無法確認比對紀錄");
  const meta = {
    boardName: board.name, runNumber: input.number, comparedAt: run.createdAt,
    ownName: run.own.name, ownHash: run.own.hash, nvName: run.nv.name, nvHash: run.nv.hash,
    layout: run.layout, summary,
  };
  const pages: ComparisonSnapshot["rows"][] = [[]];
  const encoder = new TextEncoder();
  let size = encoder.encode(JSON.stringify(meta)).length;
  for (const row of rows) {
    const length = encoder.encode(JSON.stringify(row)).length + 1;
    if (size && size + length > limit) { pages.push([]); size = 0; }
    pages[pages.length - 1].push(row);
    size += length;
  }
  const revision = await bomCompareFileHash(new Blob([JSON.stringify([meta, pages])]));
  return pages.map((items, page_index) => ({
    board_id: board.id, mode, run_id: run.id, revision, page_index, page_count: pages.length, items,
    info: page_index ? null : { ...meta, source: input.source },
  }));
}

// Retrying a partial write only fills missing pages. Publish the header last and
// check the database's complete-only view before telling the user it was saved.
export async function archiveComparison(store: ArchiveStore, input: ArchiveInput) {
  const pages = await archivePages(input);
  const { board_id, mode, run_id, revision } = pages[0];
  const complete = async () => (await store.saved(board_id, mode, run_id, revision)).length > 0;
  if (await complete()) return;
  for (const page of pages.reverse()) await store.append(page);
  if (!await complete()) throw new Error("雲端尚未收到所有明細");
}
