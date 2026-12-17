import { useEffect, useRef, useState } from "react";
import { saveComparisonRecord, type ComparisonRecord } from "./profileStore";
import type { RevisionInput } from "./ComparisonInputs";
import type { ComparisonSession } from "./types";
import { reopenDirectory, sameInputs } from "./comparisonFolders";
import { notifyRuleProfile, type useComparisonRules } from "./useRuleProfile";

type Inputs = { a: RevisionInput; b: RevisionInput; optional: Record<string, File>; datasheets: File[] };
type Rules = ReturnType<typeof useComparisonRules>;
type Recall = { record: ComparisonRecord; repeat?: ComparisonSession };
const blank = () => ({ files: [], selected: {} });

export function useComparisonHistory({ rules, apply, target, message, start, waiting, blocked, inSetup, busy }: {
  rules: Rules; apply: (record: ComparisonRecord, sources: Inputs) => void; target?: ComparisonSession;
  message: (text: string) => void; start: () => void; waiting: boolean; blocked: boolean; inSetup: boolean; busy: boolean;
}) {
  const { accountId, state } = rules;
  const memory = useRef<{ accountId: string; id: string; sources: Inputs }>();
  const [prompt, setPrompt] = useState<Recall>();
  const [pending, setPending] = useState<{ accountId: string; previous: typeof state }>();
  const [reading, setReading] = useState(false);
  const sequence = useRef(0);
  useEffect(() => {
    memory.current = undefined; setPrompt(undefined); setPending(undefined); setReading(false);
    const invalidate = () => { ++sequence.current; };
    return invalidate;
  }, [accountId]);
  const remember = async (saved: ComparisonSession, sources: Inputs, selectedA: RevisionInput["selected"], selectedB: RevisionInput["selected"]) => {
    const mode = saved.result.mode === "single" ? "single" : "compare";
    if (mode === "compare") memory.current = { accountId, id: saved.id, sources };
    const record: ComparisonRecord = { id: saved.id, projectName: saved.projectName, mode, savedAt: saved.savedAt,
      aLabel: saved.result.meta.a.label, bLabel: saved.result.meta.b.label, selectedA, selectedB,
      extraInputs: !!(sources.datasheets.length || Object.values(sources.optional).some(Boolean)),
      aHandle: mode === "compare" ? sources.a.handle : undefined, bHandle: sources.b.handle };
    try { await saveComparisonRecord(accountId, record); }
    catch {
      await saveComparisonRecord(accountId, { ...record, aHandle: undefined, bHandle: undefined });
      message("這個瀏覽器無法記住資料夾，下次請重新選檔。");
    }
    notifyRuleProfile(accountId);
  };
  const load = (record: ComparisonRecord, sources?: Inputs) =>
    apply(record, sources ?? { a: blank(), b: blank(), optional: {}, datasheets: [] });
  const choose = (record: ComparisonRecord, repeat?: ComparisonSession) => {
    load(record);
    if (record.aHandle || record.bHandle) setPrompt({ record, repeat });
    else message((repeat ? "結果還沒更新。" : "已帶入版本名稱。") + "請重新選擇來源檔案與選用設定。");
  };
  /** `saved`: called right after a commit, so wait until the new profile state has been read back. */
  const rerun = (saved = true) => {
    if (!target) return;
    const record = state.records.find(r => r.id === target.id) ?? {
      id: target.id, mode: "compare" as const, projectName: target.projectName, savedAt: target.savedAt,
      aLabel: target.result.meta.a.label, bLabel: target.result.meta.b.label,
    };
    const previous = memory.current;
    if (previous?.accountId === accountId && previous.id === target.id) {
      load(record, previous.sources);
      setPending({ accountId, previous: saved ? state : undefined });
    } else choose(record, target);
  };
  const allow = async () => {
    const { record, repeat } = prompt;
    const current = ++sequence.current;
    setReading(true);
    try {
      const [a, b] = await Promise.all([reopenDirectory(record.aHandle, record.selectedA), reopenDirectory(record.bHandle, record.selectedB)]);
      const manifest = repeat?.result.engine051?.manifest;
      const automatic = repeat && !record.extraInputs && await sameInputs(a, manifest?.a) && await sameInputs(b, manifest?.b);
      if (current !== sequence.current) return;
      load(record, { a, b, optional: {}, datasheets: [] });
      if (automatic) setPending({ accountId, previous: undefined });
      else message((repeat ? "原始輸入可能有變動，請核對後再開始。" : "已讀取可用的資料夾，請核對選檔。")
        + (record.extraInputs ? "請重新加入選用檔案。" : ""));
    } catch {
      if (current === sequence.current) message("無法讀取原資料夾，請重新選擇來源檔案。");
    } finally {
      if (current === sequence.current) { setReading(false); setPrompt(undefined); }
    }
  };
  const launched = useRef<typeof pending>();
  useEffect(() => {
    if (!pending || pending === launched.current || pending.previous === state || waiting || rules.pending || busy) return;
    launched.current = pending;
    setPending(undefined);
    if (pending.accountId !== accountId || !inSetup) return;
    if (blocked || rules.blocker) message("請先處理執行列的提示，再重新比對。");
    else start();
  }, [pending, accountId, state, inSetup, waiting, rules.pending, rules.blocker, busy, blocked, message, start]);
  return { remember, rerun, choose, prompt, allow, reading, dismiss: () => {
    ++sequence.current; setReading(false); setPrompt(undefined); message("請重新選擇來源檔案與選用設定。");
  } };
}
