import { useEffect, useRef, useState } from "react";
import { archiveComparison, type ArchiveInput, type ArchiveStore, type BoardRef } from "./bomCompareArchive";
import type { BomCompareResult } from "./bomCompare";
import type { BomCompareRun } from "./bomCompareBoard";
import type { CompareMode } from "./bomCompare69";

type Params = {
  store?: ArchiveStore; board?: BoardRef; mode: CompareMode; runs: BomCompareRun[];
  active?: BomCompareRun; result?: BomCompareResult; findings?: ArchiveInput["findings"];
  historyBusy: boolean; readHistory: (entry: BomCompareRun) => Promise<{ result: BomCompareResult }>;
};

export function useBomCompareArchive({ store, board, mode, runs, active, result, findings, historyBusy, readHistory }: Params) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"saving" | "saved" | "failed">("saving");
  const [missing, setMissing] = useState<number[]>([]);
  const [filling, setFilling] = useState(false);
  const latestRead = useRef(readHistory);
  latestRead.current = readHistory;
  const id = board?.id, name = board?.name;
  // The index can finish after the dialog closes. Hand off the captured pair then,
  // and reuse that promise if the same result is still on screen.
  const last = useRef<{ result: BomCompareResult; key: string; job: Promise<void>; source: ArchiveInput["source"]; attempt: number }>();
  function save(run: BomCompareRun, list: BomCompareRun[], source: ArchiveInput["source"]) {
    if (!store || !id || !name || !result) return Promise.resolve();
    const number = list.findIndex(entry => entry.id === run.id) + 1;
    const key = JSON.stringify([id, name, mode, run.id, number, run.layout]);
    if (last.current?.result === result && last.current.key === key) {
      if (last.current.attempt === attempt) return last.current.job;
      source = last.current.source;
    }
    const job = archiveComparison(store, { board: { id, name }, mode, run, number, result, findings, source });
    last.current = { result, key, job, source, attempt };
    return job;
  }

  useEffect(() => {
    if (!store || !id || !name || !active || !result) return;
    let current = true;
    setState("saving");
    void save(active, runs, "recalculated").then(
      () => { if (current) setState("saved"); },
      () => { if (current) setState("failed"); },
    );
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save captures the specified run, layout and unfiltered result
  }, [store, id, name, mode, active, runs, result, findings, attempt]);

  // Backfill this board and mode only. Reuse the history reader's parsed files,
  // never launch manufacturer searches, and never replace earlier versions.
  const runId = active?.id;
  useEffect(() => {
    setMissing([]); setFilling(false);
    if (!store || !id || !name || !runId || historyBusy || runs.length < 2) return;
    let current = true;
    const fill = async () => {
      const saved = new Set((await store.saved(id, mode)).map(entry => entry.run_id));
      const failed: number[] = [];
      for (let i = runs.length - 1; i >= 0; i--) {
        const run = runs[i];
        if (run.id === runId || saved.has(run.id)) continue;
        if (!current) return;
        setFilling(true);
        try {
          const old = await latestRead.current(run);
          if (!current) return;
          await archiveComparison(store, { board: { id, name }, mode, run, number: i + 1, result: old.result, source: "recalculated" });
        } catch { failed.push(i + 1); }
      }
      if (current) setMissing(failed);
    };
    void fill().catch(() => { if (current) setMissing([0]); }).finally(() => { if (current) setFilling(false); });
    return () => { current = false; };
  }, [store, id, name, mode, runId, runs, historyBusy, attempt]);

  const retry = () => setAttempt(n => n + 1);
  const error = state === "failed" ? "原檔已保存，這次的比對明細還沒存到雲端。" :
    missing.length ? missing[0] ? "第 " + missing.join("、") + " 次的舊紀錄尚未補存明細。" : "無法確認舊紀錄是否已補存明細。" : "";
  return { save, retry, error, state, filling };
}
