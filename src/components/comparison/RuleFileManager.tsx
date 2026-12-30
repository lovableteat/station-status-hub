import { useRef, useState } from "react";
import { Download, FileJson, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadLocal } from "./downloads";
import { readRuleFile, refusal, selectRuleFile, type RuleFilePreview } from "./ruleFile";
import type { ProfileState, applyProfileEdit } from "./profileStore";
import type { useComparisonRules } from "./useRuleProfile";

type Rules = ReturnType<typeof useComparisonRules>;
type Preview = { data: RuleFilePreview; raw: string; name: string; request: Rules["request"] };
type Save = (edit: Parameters<typeof applyProfileEdit>[2], message: string) => Promise<void>;

export function RuleFileManager({ rules, disabled, state, commit }: {
  rules: Rules; disabled: boolean; state: ProfileState; commit: Save;
}) {
  const { activeFile, editorProfile, request } = rules;
  const history = state.ruleFiles;
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [ticks, setTicks] = useState<number[]>([]);
  const reset = () => { setPreview(undefined); setError(""); setTicks([]); };
  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); }
    catch (e) { setError(e instanceof Error ? e.message : "無法更新，原本的規則檔仍然保留。"); }
    finally { setBusy(false); }
  };
  const inspect = async (name: string, raw: string) => {
    reset();
    const data = await request<RuleFilePreview>({ action: "preview", profile: editorProfile, candidate: raw });
    if (!data.entry || !Array.isArray(data.must_confirm)) throw new Error("無法取得預覽，請更新比對引擎。");
    setPreview({ name, raw, data, request });
  };
  const data = preview?.data;
  const refused = preview && (preview.request !== request ? "設定已變更，請重新預覽。" : refusal(history, preview.data));
  const locked = busy || disabled;
  const apply = async (next?: Preview) => {
    const file = next ? { ...next.data.entry, raw: next.raw, name: next.name } : null;
    await commit({ activeId: state.activeId, draft: state.draft, confirmations: next?.data.confirmations,
      ruleFiles: selectRuleFile(history, file) }, file ? "下次比對使用規則檔 " + file.version + "。已完成的比對維持原結果。" : "已停用規則檔，下次比對只用內建規則。");
    reset(); setOpen(false);
  };
  return <>
    <Button variant="outline" title="匯入、匯出或換回先前的 JSON 規則檔" onClick={() => { reset(); setOpen(true); }}>
      <FileJson />規則檔{activeFile ? " · " + activeFile.version : " · 未使用"}
    </Button>
    <Dialog open={open} onOpenChange={on => { if (!busy) setOpen(on); }}>
      <DialogContent className="rp-dialog rf-manager">
        <DialogHeader>
          <DialogTitle>{data ? "預覽規則檔 " + data.entry.version : "規則檔"}</DialogTitle>
          <DialogDescription>{data ? preview.name + " · " + data.entry.rules + " 條規則" : "規則檔提供額外的檢查內容。設定組決定要開啟哪些檢查。"}</DialogDescription>
        </DialogHeader>
        <div className="rf-body">
          {preview && data ? <>
            <p>{activeFile ? "目前使用 " + activeFile.version : "目前沒有使用規則檔"}。套用後，下次比對才會生效。</p>
            {refused ? <p role="alert" className="rp-warning">{refused}</p> : <>
              {([["added", "新增"], ["removed", "移除"], ["changed", "內容變更"], ["renamed", "只改名稱"]] as const).map(([key, label]) =>
                data[key].length ? <details key={key} open={key === "changed" || key === "removed"}>
                  <summary>{label} {data[key].length} 條</summary>
                  {key === "changed" && <p>原來的回覆會保留在「先前回覆」，請重新確認。</p>}
                  {data[key].map(item => <p key={item.id}>{item.was && item.was + " → "}{item.severity} · {item.name}（{item.id}）
                    {editorProfile?.disabled_rule_ids.includes(item.id) && " · 設定組已關閉"}</p>)}
                </details> : <p key={key} className="ac-muted">{label} 0 條</p>)}
              <p>內建規則有 {data.builtin.tune} 項調整、{data.builtin.exceptions} 個例外、{data.builtin.replaces} 條被取代。</p>
              {data.tuneEffects?.map(t => <div key={t.id}><strong>控制訊號名稱 · {t.id}</strong>
                {([["added", "加進檢查"], ["removed", "移出檢查"], ["present", "已經在清單裡"],
                  ["absent", "原本就不在清單裡"], ["last", "不能移除最後一項，保留"]] as const)
                  .map(([key, label]) => t[key]?.length ? <p key={key}>{label}「{t[key].join("、")}」</p> : null)}
              </div>)}
              {[...data.not_running, ...data.not_applied].map(({ why }, i) => <p key={i} className="rp-warning">{why}</p>)}
              {data.must_confirm.map((msg, i) => <label className="rp-warning" key={i}>
                <input type="checkbox" checked={ticks.includes(i)} disabled={locked}
                  onChange={e => setTicks(e.target.checked ? [...ticks, i] : ticks.filter(n => n !== i))} />{msg}
              </label>)}
            </>}
          </> : <>
            <div className="rf-current">
              <strong>{activeFile ? "使用中 · " + activeFile.version + " · " + activeFile.rules + " 條" : "目前只用內建規則"}</strong>
              {activeFile && <p>{activeFile.name}</p>}
              <div className="ac-row">
                <Button disabled={locked} onClick={() => input.current?.click()}><Upload />匯入規則檔</Button>
                <input hidden type="file" ref={input} accept=".json,application/json" aria-label="匯入規則檔 JSON" onChange={e => {
                  const file = e.target.files?.[0]; e.target.value = "";
                  if (file) void act(async () => inspect(file.name, await readRuleFile(file)));
                }} />
                {activeFile && <Button disabled={busy} variant="outline" onClick={() => downloadLocal(activeFile.raw, activeFile.name, "application/json")}><Download />匯出使用中版本</Button>}
              </div>
            </div>
            <p className="ac-muted">這個瀏覽器會依帳號保留最近 5 版，另保留使用中和上一版。切換版本後，請重新比對。</p>
            {history?.versions.filter(v => v !== activeFile).map(v => <div className="rf-version" key={v.file_sha256}>
              <div><strong>{v.version} · {v.rules} 條</strong><p className="ac-muted">{v.name}</p></div>
              <Button variant="outline" disabled={locked} onClick={() => void act(() => inspect(v.name, v.raw))}>改用這一版</Button>
            </div>)}
          </>}
        </div>
        {busy && <p role="status">正在處理規則檔…</p>}
        {error && <p className="rp-warning" role="alert">{error}</p>}
        <div className="ac-row">
          {preview ? <>
            <Button variant="outline" disabled={busy} onClick={reset}>返回</Button>
            {!refused && <Button disabled={locked || ticks.length !== preview.data.must_confirm.length} onClick={() => void act(() => apply(preview))}>套用規則檔</Button>}
          </> : <>
            {activeFile && <Button variant="ghost" disabled={locked} onClick={() => void act(() => apply())}>不使用規則檔</Button>}
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>關閉</Button>
          </>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
